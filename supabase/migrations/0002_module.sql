-- =====================================================================
-- Trick2 · Etappe 3: Tabellen der Module
-- Jede Zeile gehört einer Firma (company_id). Zugriff nur, wenn das Modul
-- für die Firma gebucht ist und die Person Zugriff (bzw. "Darf bearbeiten") hat.
-- Im SQL Editor nach 0001_grundgeruest.sql ausführen.
-- =====================================================================

-- Darf die angemeldete Person dieses Modul nutzen (bzw. bearbeiten)?
-- Admins: alle gebuchten Module. Gesperrte Firma oder deaktivierter Zugang: nie.
create or replace function public.has_module(m text, need_edit boolean default false) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from profiles p
    join companies c on c.id = p.company_id
    join company_modules cm on cm.company_id = p.company_id and cm.module_key = m
    where p.id = auth.uid() and p.active and c.status <> 'gesperrt'
      and (p.role = 'admin' or exists (
        select 1 from permissions pe where pe.profile_id = p.id and pe.module_key = m and (not need_edit or pe.can_edit)))
  )
$$;

-- Gehört die Person (profile_id) zur eigenen Firma?
create or replace function public.in_my_company(pid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = pid and company_id = public.my_company())
$$;

-- ---------- Kunden & Einsatzorte ----------
create table public.customers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  -- liegenschaft = Liegenschaftskunde (Verwaltung, Eigentümer mit mehreren Liegenschaften)
  kind text not null default 'firma' check (kind in ('liegenschaft','privat','firma')),
  contact text, street text, zip text, city text, email text, phone text, notes text,
  created_at timestamptz not null default now()
);
-- Keinen Kunden doppelt anlegen: gleicher Name (ohne Gross/Klein, Leerzeichen) am gleichen PLZ
create unique index customers_no_duplicate on public.customers
  (company_id, lower(regexp_replace(trim(name), '\s+', ' ', 'g')), coalesce(zip, ''));
create table public.sites (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  name text not null, street text, zip text, city text,
  contact_name text, contact_phone text, contact_email text, notes text,
  created_at timestamptz not null default now()
);

-- ---------- Aufträge / Einsätze ----------
create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  title text not null,
  customer_id uuid references public.customers(id) on delete set null,   -- Rechnungsnehmer
  site_id uuid references public.sites(id) on delete set null,           -- Einsatzort
  contact_name text, contact_email text, contact_phone text,             -- Kontaktperson vor Ort
  assignee_id uuid references public.profiles(id) on delete set null,
  date date not null, start_time text not null default '08:00', end_time text not null default '09:00',
  status text not null default 'geplant' check (status in ('geplant','unterwegs','erledigt','abgesagt')),
  notes text, report text,
  billing text not null default 'rechnung' check (billing in ('rechnung','ohne')),  -- Rapport mit/ohne Rechnung
  done_at timestamptz,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.jobs (company_id, date);

-- ---------- Monitoringpläne & Karten ----------
create table public.plans (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete set null,
  site_id uuid references public.sites(id) on delete set null,
  name text not null, kind text not null default 'plan' check (kind in ('plan','karte')),
  file_path text not null, width int not null, height int not null,
  created_at timestamptz not null default now()
);
create table public.plan_items (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  plan_id uuid not null references public.plans(id) on delete cascade,
  article text not null, code text not null,
  x real not null, y real not null, lx real not null default 40, ly real not null default -40,
  note text, status text check (status in ('ok','befall','defekt')), checked_at timestamptz,
  created_at timestamptz not null default now()
);
create table public.plan_areas (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  plan_id uuid not null references public.plans(id) on delete cascade,
  name text not null, color text not null default '#2563EB',
  points jsonb not null, note text,
  created_at timestamptz not null default now()
);

-- ---------- Zeiterfassung ----------
create table public.time_entries (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  profile_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  date date not null, start_time text not null, end_time text, break_min int not null default 0,
  job_id uuid references public.jobs(id) on delete set null, note text,
  created_at timestamptz not null default now()
);
create index on public.time_entries (company_id, date);

-- ---------- Lager ----------
create table public.stock_items (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  name text not null, sku text, unit text not null default 'Stk.',
  qty numeric not null default 0, min_qty numeric not null default 0,
  location text, price numeric, sale_price numeric, notes text,
  created_at timestamptz not null default now()
);
create table public.stock_moves (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  item_id uuid not null references public.stock_items(id) on delete cascade,
  qty numeric not null check (qty <> 0), note text,
  job_id uuid references public.jobs(id) on delete set null,
  profile_id uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
-- Buchung verändert den Bestand (auch für Personen mit Zugriff ohne "bearbeiten")
create or replace function public.apply_stock_move() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update stock_items set qty = qty + new.qty where id = new.item_id and company_id = new.company_id;
  return new;
end $$;
create trigger stock_moves_apply after insert on public.stock_moves for each row execute function public.apply_stock_move();

-- ---------- Fahrzeuge & Maschinen ----------
create table public.vehicles (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  plate text not null, make text, model text,
  driver_id uuid references public.profiles(id) on delete set null,
  mfk_date date, service_date date, km int, insurance text, notes text, doc_path text,
  created_at timestamptz not null default now()
);
create table public.machines (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  name text not null, kind text, serial text, location text,
  assignee_id uuid references public.profiles(id) on delete set null,
  service_date date, interval_months int check (interval_months between 1 and 120), notes text, doc_path text,
  created_at timestamptz not null default now()
);
-- Wartungs- und Prüfprotokoll (Service, MFK, Reparatur, Prüfung) für Fahrzeuge und Maschinen
create table public.service_logs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  vehicle_id uuid references public.vehicles(id) on delete cascade,
  machine_id uuid references public.machines(id) on delete cascade,
  kind text not null check (kind in ('service','mfk','reparatur','pruefung')),
  date date not null default current_date, km int, cost numeric check (cost >= 0), note text,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  check (num_nonnulls(vehicle_id, machine_id) = 1)
);

-- ---------- Mitarbeiterbereich ----------
create table public.documents (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  profile_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('betreibung','strafregister','fuehrerausweis','vertrag','andere')),
  file_path text not null, file_name text not null, valid_until date, note text,
  created_at timestamptz not null default now()
);

-- ---------- Interne Nachrichten ----------
create table public.channels (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  kind text not null check (kind in ('firma','gruppe','direkt')),
  name text, created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create table public.channel_members (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  channel_id uuid not null references public.channels(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  last_read timestamptz not null default now(),
  unique (channel_id, profile_id)
);
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  channel_id uuid not null references public.channels(id) on delete cascade,
  sender_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  body text not null check (length(trim(body)) > 0),
  created_at timestamptz not null default now()
);
create index on public.messages (channel_id, created_at);

create or replace function public.is_member(ch uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from channel_members where channel_id = ch and profile_id = auth.uid())
$$;
create or replace function public.channel_kind(ch uuid) returns text
language sql stable security definer set search_path = public as $$ select kind from channels where id = ch $$;

-- ---------- Buchhaltung: Offerten & Rechnungen ----------
create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  kind text not null check (kind in ('offerte','rechnung')),
  number text not null, title text,
  customer_id uuid references public.customers(id) on delete set null,
  job_id uuid references public.jobs(id) on delete set null,
  date date not null default current_date, due_date date,
  status text not null default 'entwurf' check (status in ('entwurf','versendet','angenommen','abgelehnt','bezahlt')),
  lines jsonb not null default '[]', vat_rate numeric not null default 8.1, notes text,
  sent_at date, paid_at date,
  created_at timestamptz not null default now(),
  unique (company_id, number)
);
-- Angaben der Firma für Rechnungen (Admin pflegt sie)
create table public.company_settings (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null unique default public.my_company() references public.companies(id) on delete cascade,
  iban text, email text, phone text, vat_no text, website text, invoice_text text, payment_days int not null default 30,
  weekly_hours numeric not null default 42 check (weekly_hours between 0 and 80),
  report_invoice boolean not null default true,      -- Standard: nach dem Einsatz Rapport MIT Rechnung
  hourly_rate numeric not null default 120, travel_fee numeric not null default 0, vat_rate numeric not null default 8.1
);

-- Dokumente pro Kunde (Rapporte nach jedem Einsatz, Verträge, Offerten …)
create table public.customer_documents (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  site_id uuid references public.sites(id) on delete set null,
  job_id uuid references public.jobs(id) on delete set null,
  kind text not null default 'andere' check (kind in ('rapport','vertrag','offerte','rechnung','andere')),
  title text not null, file_path text not null, file_name text not null,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.customer_documents (customer_id, created_at);
create index on public.service_logs (vehicle_id, date);
create index on public.service_logs (machine_id, date);

-- =====================================================================
-- Row Level Security
-- =====================================================================
do $$ declare t text; begin
  foreach t in array array['customers','sites','jobs','plans','plan_items','plan_areas','time_entries','stock_items',
    'stock_moves','vehicles','machines','documents','channels','channel_members','messages','invoices','company_settings',
    'customer_documents','service_logs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

-- Kunden & Einsatzorte: lesen alle, die sie für ihre Arbeit brauchen
create policy customers_read on public.customers for select to authenticated using (company_id = my_company() and
  (has_module('kunden') or has_module('einsatzplanung') or has_module('monitoring') or has_module('buchhaltung')));
create policy customers_ins on public.customers for insert to authenticated with check (company_id = my_company() and
  (has_module('kunden', true) or has_module('einsatzplanung', true) or has_module('buchhaltung', true)));
create policy customers_upd on public.customers for update to authenticated using (company_id = my_company() and has_module('kunden', true))
  with check (company_id = my_company());
create policy customers_del on public.customers for delete to authenticated using (company_id = my_company() and has_module('kunden', true));

create policy sites_read on public.sites for select to authenticated using (company_id = my_company() and
  (has_module('kunden') or has_module('einsatzplanung') or has_module('monitoring') or has_module('buchhaltung')));
create policy sites_ins on public.sites for insert to authenticated with check (company_id = my_company() and
  (has_module('kunden', true) or has_module('einsatzplanung', true)));
create policy sites_upd on public.sites for update to authenticated using (company_id = my_company() and
  (has_module('kunden', true) or has_module('einsatzplanung', true))) with check (company_id = my_company());
create policy sites_del on public.sites for delete to authenticated using (company_id = my_company() and has_module('kunden', true));

-- Aufträge: Einsatzplanung sehen; Dispo bearbeitet; zugeteilte Person meldet Status/Rapport
create policy jobs_read on public.jobs for select to authenticated using (company_id = my_company() and
  (has_module('einsatzplanung') or has_module('buchhaltung')));
create policy jobs_ins on public.jobs for insert to authenticated with check (company_id = my_company() and has_module('einsatzplanung', true)
  and (assignee_id is null or in_my_company(assignee_id)));
create policy jobs_upd on public.jobs for update to authenticated using (company_id = my_company() and
  (has_module('einsatzplanung', true) or (assignee_id = auth.uid() and has_module('einsatzplanung'))))
  with check (company_id = my_company() and (assignee_id is null or in_my_company(assignee_id)));
create policy jobs_del on public.jobs for delete to authenticated using (company_id = my_company() and has_module('einsatzplanung', true));

-- Monitoring
create policy plans_read on public.plans for select to authenticated using (company_id = my_company() and has_module('monitoring'));
create policy plans_write on public.plans for all to authenticated using (company_id = my_company() and has_module('monitoring', true))
  with check (company_id = my_company() and has_module('monitoring', true));
create policy items_read on public.plan_items for select to authenticated using (company_id = my_company() and has_module('monitoring'));
create policy items_write on public.plan_items for all to authenticated using (company_id = my_company() and has_module('monitoring', true))
  with check (company_id = my_company() and has_module('monitoring', true));
create policy areas_read on public.plan_areas for select to authenticated using (company_id = my_company() and has_module('monitoring'));
create policy areas_write on public.plan_areas for all to authenticated using (company_id = my_company() and has_module('monitoring', true))
  with check (company_id = my_company() and has_module('monitoring', true));

-- Zeiterfassung: eigene Zeiten mit Zugriff; alle Zeiten der Firma mit "bearbeiten"
create policy time_all on public.time_entries for all to authenticated
  using (company_id = my_company() and ((profile_id = auth.uid() and has_module('zeiterfassung')) or has_module('zeiterfassung', true)))
  with check (company_id = my_company() and in_my_company(profile_id)
    and ((profile_id = auth.uid() and has_module('zeiterfassung')) or has_module('zeiterfassung', true)));

-- Lager: Zugriff = sehen und Material buchen; bearbeiten = Artikel pflegen
create policy stock_read on public.stock_items for select to authenticated using (company_id = my_company() and has_module('lager'));
create policy stock_write on public.stock_items for all to authenticated using (company_id = my_company() and has_module('lager', true))
  with check (company_id = my_company() and has_module('lager', true));
create policy moves_read on public.stock_moves for select to authenticated using (company_id = my_company() and has_module('lager'));
create policy moves_ins on public.stock_moves for insert to authenticated with check (company_id = my_company() and has_module('lager')
  and profile_id = auth.uid());
create policy moves_del on public.stock_moves for delete to authenticated using (company_id = my_company() and has_module('lager', true));

-- Fahrzeuge & Maschinen
create policy vehicles_read on public.vehicles for select to authenticated using (company_id = my_company() and has_module('fahrzeuge'));
create policy vehicles_write on public.vehicles for all to authenticated using (company_id = my_company() and has_module('fahrzeuge', true))
  with check (company_id = my_company() and has_module('fahrzeuge', true));
create policy machines_read on public.machines for select to authenticated using (company_id = my_company() and has_module('maschinen'));
create policy machines_write on public.machines for all to authenticated using (company_id = my_company() and has_module('maschinen', true))
  with check (company_id = my_company() and has_module('maschinen', true));
-- Protokoll: wer das Fahrzeug bzw. die Maschine sieht, sieht das Protokoll; schreiben mit «bearbeiten».
-- Die Unterabfragen laufen mit den Rechten der Person: fremde Fahrzeuge/Maschinen sind unsichtbar.
create policy slog_read on public.service_logs for select to authenticated using (company_id = my_company() and (
  (vehicle_id is not null and has_module('fahrzeuge')) or (machine_id is not null and has_module('maschinen'))));
create policy slog_write on public.service_logs for all to authenticated
  using (company_id = my_company() and (
    (vehicle_id is not null and has_module('fahrzeuge', true)) or (machine_id is not null and has_module('maschinen', true))))
  with check (company_id = my_company() and (
    (vehicle_id is not null and has_module('fahrzeuge', true) and exists (select 1 from vehicles v where v.id = vehicle_id))
    or (machine_id is not null and has_module('maschinen', true) and exists (select 1 from machines m where m.id = machine_id))));

-- Mitarbeiterbereich: eigene Dokumente; mit "bearbeiten" (Personalwesen) und als Admin alle
create policy docs_all on public.documents for all to authenticated
  using (company_id = my_company() and ((profile_id = auth.uid() and has_module('mitarbeiterbereich')) or has_module('mitarbeiterbereich', true)))
  with check (company_id = my_company() and in_my_company(profile_id)
    and ((profile_id = auth.uid() and has_module('mitarbeiterbereich')) or has_module('mitarbeiterbereich', true)));

-- Nachrichten: nur Mitglieder lesen; Admin verwaltet Firmenchat und Gruppen; Direktchats startet jede Person
create policy ch_read on public.channels for select to authenticated using (company_id = my_company() and has_module('nachrichten')
  and (is_member(id) or (kind <> 'direkt' and is_company_admin(company_id))));
create policy ch_ins on public.channels for insert to authenticated with check (company_id = my_company()
  and kind <> 'direkt' and is_company_admin(company_id));
create policy ch_upd on public.channels for update to authenticated using (company_id = my_company() and kind <> 'direkt' and is_company_admin(company_id))
  with check (company_id = my_company());
create policy ch_del on public.channels for delete to authenticated using (company_id = my_company() and kind <> 'direkt' and is_company_admin(company_id));

create policy cm_m_read on public.channel_members for select to authenticated using (company_id = my_company() and has_module('nachrichten')
  and (is_member(channel_id) or is_company_admin(company_id)));
create policy cm_m_ins on public.channel_members for insert to authenticated with check (company_id = my_company() and in_my_company(profile_id)
  and channel_kind(channel_id) <> 'direkt' and is_company_admin(company_id));
create policy cm_m_upd on public.channel_members for update to authenticated using (profile_id = auth.uid())
  with check (profile_id = auth.uid());
create policy cm_m_del on public.channel_members for delete to authenticated using (company_id = my_company()
  and channel_kind(channel_id) <> 'direkt' and is_company_admin(company_id));

create policy msg_read on public.messages for select to authenticated using (company_id = my_company() and has_module('nachrichten') and is_member(channel_id));
create policy msg_ins on public.messages for insert to authenticated with check (company_id = my_company() and has_module('nachrichten')
  and is_member(channel_id) and sender_id = auth.uid());
create policy msg_del on public.messages for delete to authenticated using (sender_id = auth.uid());

-- Buchhaltung
create policy inv_read on public.invoices for select to authenticated using (company_id = my_company() and has_module('buchhaltung'));
create policy inv_write on public.invoices for all to authenticated using (company_id = my_company() and has_module('buchhaltung', true))
  with check (company_id = my_company() and has_module('buchhaltung', true));
create policy cs_read on public.company_settings for select to authenticated using (company_id = my_company());
create policy cs_write on public.company_settings for all to authenticated using (is_company_admin(company_id))
  with check (is_company_admin(company_id));

-- Neue Firma: Firmenchat automatisch anlegen, neue Mitarbeitende kommen hinein
create or replace function public.company_chat() returns trigger
language plpgsql security definer set search_path = public as $$
declare ch uuid;
begin
  select id into ch from channels where company_id = new.company_id and kind = 'firma' limit 1;
  if ch is null then
    insert into channels (company_id, kind, name, created_by) values (new.company_id, 'firma', 'Firmenchat', null) returning id into ch;
  end if;
  insert into channel_members (company_id, channel_id, profile_id) values (new.company_id, ch, new.id) on conflict do nothing;
  return new;
end $$;
create trigger profiles_company_chat after insert on public.profiles for each row
  when (new.company_id is not null) execute function public.company_chat();

-- Direktchat mit einer Kollegin / einem Kollegen öffnen (bestehenden wiederverwenden)
create or replace function public.start_direct_chat(other uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare ch uuid; c uuid := public.my_company();
begin
  if c is null or not public.has_module('nachrichten') then raise exception 'Nicht erlaubt.'; end if;
  if other = auth.uid() or not public.in_my_company(other) then raise exception 'Nicht erlaubt.'; end if;
  select m1.channel_id into ch from channel_members m1
    join channel_members m2 on m2.channel_id = m1.channel_id and m2.profile_id = other
    join channels k on k.id = m1.channel_id and k.kind = 'direkt'
    where m1.profile_id = auth.uid() limit 1;
  if ch is null then
    insert into channels (company_id, kind, created_by) values (c, 'direkt', auth.uid()) returning id into ch;
    insert into channel_members (company_id, channel_id, profile_id) values (c, ch, auth.uid()), (c, ch, other);
  end if;
  return ch;
end $$;
grant execute on function public.start_direct_chat(uuid) to authenticated;

-- Kundendokumente: sehen wer Kunden sieht; hochladen/löschen mit Kunden «bearbeiten». Rapporte entstehen über complete_job().
create policy cdocs_read on public.customer_documents for select to authenticated using (company_id = my_company() and
  (has_module('kunden') or has_module('einsatzplanung', true) or has_module('buchhaltung')));
create policy cdocs_ins on public.customer_documents for insert to authenticated with check (company_id = my_company() and has_module('kunden', true));
create policy cdocs_del on public.customer_documents for delete to authenticated using (company_id = my_company() and has_module('kunden', true));

-- Zugeteilte Person ohne «bearbeiten» darf am Auftrag nur Status und Rapport ändern (nicht Abrechnung, Kunde, Zeit …)
create or replace function public.jobs_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_module('einsatzplanung', true) then
    if (new.title, new.customer_id, new.site_id, new.contact_name, new.contact_email, new.contact_phone, new.assignee_id,
        new.date, new.start_time, new.end_time, new.notes, new.billing, new.created_by)
       is distinct from
       (old.title, old.customer_id, old.site_id, old.contact_name, old.contact_email, old.contact_phone, old.assignee_id,
        old.date, old.start_time, old.end_time, old.notes, old.billing, old.created_by) then
      raise exception 'Nur Status und Rapport dürfen geändert werden.';
    end if;
  end if;
  return new;
end $$;
create trigger jobs_guard before update on public.jobs for each row execute function public.jobs_guard();

-- Nächste Nummer für Rechnung (R-2026-001) oder Offerte (O-2026-001), ohne Doppelvergabe
create or replace function public.next_invoice_number(k text) returns text
language plpgsql security definer set search_path = public as $$
declare c uuid := public.my_company(); pre text; n int;
begin
  if c is null or k not in ('rechnung','offerte') then raise exception 'Nicht erlaubt.'; end if;
  perform pg_advisory_xact_lock(hashtext(c::text || k));
  pre := case k when 'rechnung' then 'R-' else 'O-' end || extract(year from current_date)::int || '-';
  select coalesce(max(substring(number from length(pre) + 1)::int), 0) + 1 into n
    from invoices where company_id = c and number like pre || '%' and substring(number from length(pre) + 1) ~ '^\d+$';
  return pre || lpad(n::text, 3, '0');
end $$;
grant execute on function public.next_invoice_number(text) to authenticated;

-- Einsatz abschliessen: Status erledigt, Rapport beim Kunden ablegen, je nach Abrechnung Rechnungsentwurf erstellen.
-- Darf die zugeteilte Person oder wer Einsatzplanung bearbeiten darf.
create or replace function public.complete_job(j uuid, rep text, t_start text, t_end text, path text, fname text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c uuid := public.my_company(); jb jobs; st company_settings; site sites; doc uuid; inv uuid; num text;
  mins int; lines jsonb := '[]'; title text; m record;
begin
  select * into jb from jobs where id = j and company_id = c;
  if jb.id is null then raise exception 'Auftrag nicht gefunden.'; end if;
  if not (public.has_module('einsatzplanung', true) or (jb.assignee_id = auth.uid() and public.has_module('einsatzplanung'))) then
    raise exception 'Nicht erlaubt.';
  end if;
  if path is not null and split_part(path, '/', 1) <> c::text then raise exception 'Ungültige Datei.'; end if;
  update jobs set status = 'erledigt', report = nullif(trim(rep), ''), done_at = now() where id = j;

  select * into site from sites where id = jb.site_id;
  title := 'Rapport ' || coalesce(nullif(trim(site.street), ''), site.name, jb.title) || ' – ' || to_char(jb.date, 'DD.MM.YYYY');
  if jb.customer_id is not null and path is not null then
    insert into customer_documents (company_id, customer_id, site_id, job_id, kind, title, file_path, file_name)
    values (c, jb.customer_id, jb.site_id, j, 'rapport', title, path, coalesce(fname, 'rapport.pdf')) returning id into doc;
  end if;

  if jb.billing = 'rechnung' and jb.customer_id is not null and not exists (select 1 from invoices where job_id = j and kind = 'rechnung') then
    select * into st from company_settings where company_id = c;
    mins := greatest(15, coalesce(
      (split_part(t_end, ':', 1)::int * 60 + split_part(t_end, ':', 2)::int) - (split_part(t_start, ':', 1)::int * 60 + split_part(t_start, ':', 2)::int), 60));
    lines := lines || jsonb_build_object('text', 'Arbeitszeit ' || jb.title || ' (' || t_start || '–' || t_end || ')',
      'qty', round(mins / 60.0, 2), 'unit', 'Std.', 'price', coalesce(st.hourly_rate, 120));
    if coalesce(st.travel_fee, 0) > 0 then
      lines := lines || jsonb_build_object('text', 'Anfahrtspauschale', 'qty', 1, 'unit', 'Pauschal', 'price', st.travel_fee);
    end if;
    for m in select i.name, i.unit, coalesce(i.sale_price, 0) as price, -sum(sm.qty) as qty
             from stock_moves sm join stock_items i on i.id = sm.item_id
             where sm.job_id = j group by i.name, i.unit, i.sale_price having -sum(sm.qty) > 0 loop
      lines := lines || jsonb_build_object('text', m.name, 'qty', m.qty, 'unit', m.unit, 'price', m.price);
    end loop;
    num := public.next_invoice_number('rechnung');
    insert into invoices (company_id, kind, number, title, customer_id, job_id, date, due_date, status, lines, vat_rate, notes)
    values (c, 'rechnung', num, jb.title || coalesce(', ' || nullif(trim(site.street), ''), ''), jb.customer_id, j, current_date,
      current_date + coalesce(st.payment_days, 30), 'entwurf', lines, coalesce(st.vat_rate, 8.1), title)
    returning id into inv;
  end if;
  return jsonb_build_object('document_id', doc, 'invoice_id', inv, 'invoice_number', num);
end $$;
grant execute on function public.complete_job(uuid, text, text, text, text, text) to authenticated;

-- Bestehende Firmen: Firmenchat nachträglich anlegen
insert into public.channels (company_id, kind, name, created_by)
select c.id, 'firma', 'Firmenchat', null from public.companies c
where not exists (select 1 from public.channels ch where ch.company_id = c.id and ch.kind = 'firma');
insert into public.channel_members (company_id, channel_id, profile_id)
select p.company_id, ch.id, p.id from public.profiles p
join public.channels ch on ch.company_id = p.company_id and ch.kind = 'firma'
on conflict do nothing;

-- =====================================================================
-- Dateien (Supabase Storage, Bucket "files", privat)
-- Pfade: <firma>/shared/<datei>  ·  <firma>/personal/<person>/<datei>
-- Persönliche Dokumente sehen nur die Person selbst, Admins und das Personalwesen.
-- =====================================================================
insert into storage.buckets (id, name, public, file_size_limit)
values ('files', 'files', false, 10485760) on conflict (id) do nothing;

create policy files_read on storage.objects for select to authenticated using (
  bucket_id = 'files' and (storage.foldername(name))[1] = public.my_company()::text
  and ((storage.foldername(name))[2] = 'shared'
    or ((storage.foldername(name))[2] = 'personal'
      and ((storage.foldername(name))[3] = auth.uid()::text or public.has_module('mitarbeiterbereich', true)))));
create policy files_write on storage.objects for insert to authenticated with check (
  bucket_id = 'files' and (storage.foldername(name))[1] = public.my_company()::text
  and ((storage.foldername(name))[2] = 'shared'
    or ((storage.foldername(name))[2] = 'personal'
      and ((storage.foldername(name))[3] = auth.uid()::text or public.has_module('mitarbeiterbereich', true)))));
create policy files_delete on storage.objects for delete to authenticated using (
  bucket_id = 'files' and (storage.foldername(name))[1] = public.my_company()::text
  and ((storage.foldername(name))[2] = 'shared'
    or ((storage.foldername(name))[3] = auth.uid()::text or public.has_module('mitarbeiterbereich', true))));
