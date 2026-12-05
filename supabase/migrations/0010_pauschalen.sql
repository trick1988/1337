-- =====================================================================
-- Trick2 · Pauschalbeträge nach dem Einsatz
-- Nach 0001–0009 im SQL Editor ausführen. Kann mehrfach laufen.
--
--   flat_rates                   Pauschalen der Firma (pflegt der Admin): interner Name, Text auf der Rechnung, Preis.
--                                Ohne Preis trägt eine berechtigte Person den Preis beim Abschluss ein, sonst das Büro in der Rechnung.
--                                Beispiel: «Wespennest (klein)» Fr. 290 und «Wespennest (gross)» Fr. 350, der Kunde sieht nur «Wespennest».
--   company_settings.bill_mode   Standard nach dem Einsatz: 'pauschal' (Pauschalbetrag) oder 'stunden' (Stundensatz und Anfahrt)
--   jobs.bill_mode               Abrechnung dieses Auftrags, leer = Standard der Firma. Beim Abschluss umschaltbar.
--   profiles.price_free          Vom Admin berechtigte Person trägt Preise selbst ein (Admins immer):
--                                leere Pauschalen ausfüllen, Preise anpassen, eigene Pauschalen erfassen.
--   complete_job(…, bill)        Rechnungsentwurf mit Pauschalen oder nach Stundensatz. Ohne bill wie bisher (Stundensatz).
-- =====================================================================

-- ---------- Standard und Auftrag ----------
alter table public.company_settings add column if not exists bill_mode text not null default 'pauschal';
alter table public.jobs add column if not exists bill_mode text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'company_settings_bill_mode_check') then
    alter table public.company_settings add constraint company_settings_bill_mode_check check (bill_mode in ('pauschal','stunden'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'jobs_bill_mode_check') then
    alter table public.jobs add constraint jobs_bill_mode_check check (bill_mode is null or bill_mode in ('pauschal','stunden'));
  end if;
end $$;

-- ---------- Wer trägt Preise selbst ein? ----------
alter table public.profiles add column if not exists price_free boolean not null default false;

create or replace function public.can_price_free() returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_module('einsatzplanung')
    and exists (select 1 from profiles where id = auth.uid() and active and (role = 'admin' or price_free))
$$;
grant execute on function public.can_price_free() to authenticated;

-- ---------- Pauschalen ----------
create table if not exists public.flat_rates (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  name text not null check (length(name) between 1 and 80),                 -- intern, z. B. «Wespennest (klein)»
  label text check (label is null or length(label) between 1 and 80),       -- auf der Rechnung, leer = Name ohne Klammern
  price numeric check (price is null or price between 0 and 1000000),       -- leer = Preis beim Abschluss eintragen
  sort int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists flat_rates_company_idx on public.flat_rates (company_id, sort);

-- Text für den Kunden: eigener Text oder der Name ohne Klammern («Wespennest (klein)» → «Wespennest»)
create or replace function public.flat_label(n text, l text) returns text
language sql immutable as $$
  select coalesce(nullif(trim(l), ''),
                  nullif(trim(regexp_replace(regexp_replace(n, '\s*\([^)]*\)', '', 'g'), '\s+', ' ', 'g')), ''),
                  trim(n))
$$;
grant execute on function public.flat_label(text, text) to authenticated;

create or replace function public.flat_rates_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then new.company_id := old.company_id; new.created_at := old.created_at; end if;
  new.name := trim(regexp_replace(coalesce(new.name, ''), '\s+', ' ', 'g'));
  new.label := nullif(trim(regexp_replace(coalesce(new.label, ''), '\s+', ' ', 'g')), '');
  if new.name = '' or length(new.name) > 80 then raise exception 'Bitte einen Namen angeben (höchstens 80 Zeichen).'; end if;
  if new.label is not null and length(new.label) > 80 then raise exception 'Der Text auf der Rechnung ist zu lang (höchstens 80 Zeichen).'; end if;
  if new.price is not null and (new.price < 0 or new.price > 1000000) then raise exception 'Bitte den Preis prüfen.'; end if;
  if exists (select 1 from flat_rates where company_id = new.company_id and id <> new.id and lower(name) = lower(new.name)) then
    raise exception 'Die Pauschale «%» gibt es schon.', new.name;
  end if;
  if tg_op = 'INSERT' and (select count(*) from flat_rates where company_id = new.company_id) >= 200 then
    raise exception 'Höchstens 200 Pauschalen pro Firma.';
  end if;
  return new;
end $$;
drop trigger if exists flat_rates_guard on public.flat_rates;
create trigger flat_rates_guard before insert or update on public.flat_rates
  for each row execute function public.flat_rates_guard();

alter table public.flat_rates enable row level security;
grant select, insert, update, delete on public.flat_rates to authenticated;
drop policy if exists flat_rates_read on public.flat_rates;
drop policy if exists flat_rates_write on public.flat_rates;
-- Lesen: wer Einsätze abschliesst oder Rechnungen schreibt; pflegen nur Admins
create policy flat_rates_read on public.flat_rates for select to authenticated
  using (company_id = my_company() and (is_company_admin(company_id) or has_module('einsatzplanung') or has_module('buchhaltung')));
create policy flat_rates_write on public.flat_rates for all to authenticated
  using (company_id = my_company() and is_company_admin(company_id))
  with check (company_id = my_company() and is_company_admin(company_id));

-- ---------- Ohne «bearbeiten» bleibt auch die Abrechnungsart des Auftrags fix ----------
create or replace function public.jobs_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.has_module('einsatzplanung', true) then
    if (new.title, new.customer_id, new.site_id, new.contact_name, new.contact_email, new.contact_phone, new.assignee_id, new.team_ids,
        new.date, new.start_time, new.end_time, new.notes, new.billing, new.bill_mode, new.created_by)
       is distinct from
       (old.title, old.customer_id, old.site_id, old.contact_name, old.contact_email, old.contact_phone, old.assignee_id, old.team_ids,
        old.date, old.start_time, old.end_time, old.notes, old.billing, old.bill_mode, old.created_by) then
      raise exception 'Nur Status und Rapport dürfen geändert werden.';
    end if;
  end if;
  return new;
end $$;

-- ---------- Einsatz abschliessen: Pauschalbetrag oder Stundensatz ----------
-- bill = {"mode": "pauschal"|"stunden", "items": [{"rate": uuid|null, "text": "…", "qty": 1, "price": 290|null}], "travel": bool, "material": bool}
--   pauschal  Je Pauschale eine Zeile mit dem Text für den Kunden. Den Preis der Pauschale übernimmt die Datenbank;
--             einen eigenen Preis oder eine eigene Pauschale nur mit dem Recht «Preise selbst eintragen».
--             Ohne Preis bleibt er offen (0) und das Büro trägt ihn in der Rechnung ein. Anfahrt und Material nur auf Wunsch.
--   stunden   Arbeitszeit pro Person mal Stundenansatz, Anfahrtspauschale und gebuchtes Material (wie bisher).
drop function if exists public.complete_job(uuid, text, text, text, text, text);
create or replace function public.complete_job(j uuid, rep text, t_start text, t_end text, path text, fname text, bill jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c uuid := public.my_company(); jb jobs; st company_settings; site sites; doc uuid; inv uuid; num text;
  mins int; crew int; lines jsonb := '[]'; title text; m record;
  mode text; it jsonb; r flat_rates; free boolean; txt text; price numeric; qty numeric; open boolean := false;
begin
  select * into jb from jobs where id = j and company_id = c;
  if jb.id is null then raise exception 'Auftrag nicht gefunden.'; end if;
  if not (public.has_module('einsatzplanung', true)
          or ((jb.assignee_id = auth.uid() or auth.uid() = any(jb.team_ids)) and public.has_module('einsatzplanung'))) then
    raise exception 'Nicht erlaubt.';
  end if;
  if path is not null and split_part(path, '/', 1) <> c::text then raise exception 'Ungültige Datei.'; end if;
  if bill is not null and jsonb_typeof(bill) <> 'object' then raise exception 'Ungültige Abrechnung.'; end if;
  update jobs set status = 'erledigt', report = nullif(trim(rep), ''), done_at = now() where id = j;

  select * into site from sites where id = jb.site_id;
  title := 'Rapport ' || coalesce(nullif(trim(site.street), ''), site.name, jb.title) || ' – ' || to_char(jb.date, 'DD.MM.YYYY');
  if jb.customer_id is not null and path is not null then
    insert into customer_documents (company_id, customer_id, site_id, job_id, kind, title, file_path, file_name)
    values (c, jb.customer_id, jb.site_id, j, 'rapport', title, path, coalesce(fname, 'rapport.pdf')) returning id into doc;
  end if;

  if jb.billing = 'rechnung' and jb.customer_id is not null and not exists (select 1 from invoices where job_id = j and kind = 'rechnung') then
    select * into st from company_settings where company_id = c;
    mode := coalesce(bill->>'mode', 'stunden');
    if mode not in ('pauschal', 'stunden') then raise exception 'Unbekannte Abrechnung.'; end if;

    if mode = 'stunden' then
      mins := greatest(15, coalesce(
        (split_part(t_end, ':', 1)::int * 60 + split_part(t_end, ':', 2)::int) - (split_part(t_start, ':', 1)::int * 60 + split_part(t_start, ':', 2)::int), 60));
      crew := 1 + cardinality(jb.team_ids);
      lines := lines || jsonb_build_object('text', 'Arbeitszeit ' || jb.title || ' (' || t_start || '–' || t_end
          || case when crew > 1 then ', ' || crew || ' Mitarbeitende' else '' end || ')',
        'qty', round(mins / 60.0 * crew, 2), 'unit', 'Std.', 'price', coalesce(st.hourly_rate, 120));
    else
      if jsonb_typeof(bill->'items') is distinct from 'array' or jsonb_array_length(bill->'items') = 0 then
        raise exception 'Bitte mindestens eine Pauschale wählen oder auf «Stundensatz» umschalten.';
      end if;
      if jsonb_array_length(bill->'items') > 20 then raise exception 'Höchstens 20 Pauschalen pro Einsatz.'; end if;
      free := public.can_price_free();
      for it in select * from jsonb_array_elements(bill->'items') loop
        if jsonb_typeof(it) <> 'object' then raise exception 'Ungültige Pauschale.'; end if;
        if coalesce(it->>'qty', '1') !~ '^[0-9]{1,3}([.][0-9]{1,2})?$' or coalesce(it->>'price', '0') !~ '^[0-9]{1,7}([.][0-9]{1,2})?$' then
          raise exception 'Bitte Anzahl und Preis prüfen.';
        end if;
        qty := coalesce((it->>'qty')::numeric, 1);
        price := (it->>'price')::numeric;
        if qty <= 0 then raise exception 'Bitte Anzahl und Preis prüfen.'; end if;
        if price > 1000000 then raise exception 'Bitte Anzahl und Preis prüfen.'; end if;
        if nullif(it->>'rate', '') is not null then
          if (it->>'rate') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then raise exception 'Pauschale nicht gefunden.'; end if;
          select * into r from flat_rates where id = (it->>'rate')::uuid and company_id = c;
          if r.id is null then raise exception 'Pauschale nicht gefunden.'; end if;
          txt := public.flat_label(r.name, r.label);
          -- Ohne Recht gilt immer der Preis der Pauschale
          if not free or price is null then price := r.price; end if;
        else
          if not free then raise exception 'Eigene Pauschalen nur mit dem Recht «Preise selbst eintragen».'; end if;
          txt := trim(regexp_replace(coalesce(it->>'text', ''), '\s+', ' ', 'g'));
          if length(txt) < 1 or length(txt) > 120 then raise exception 'Bitte die Pauschale benennen (höchstens 120 Zeichen).'; end if;
          if price is null then raise exception 'Bitte einen Preis für «%» eintragen.', txt; end if;
        end if;
        if price is null then open := true; price := 0; end if;
        lines := lines || jsonb_build_object('text', txt, 'qty', qty, 'unit', 'Pauschal', 'price', price);
      end loop;
    end if;

    if coalesce(st.travel_fee, 0) > 0 and (mode = 'stunden' or bill->'travel' = 'true'::jsonb) then
      lines := lines || jsonb_build_object('text', 'Anfahrtspauschale', 'qty', 1, 'unit', 'Pauschal', 'price', st.travel_fee);
    end if;
    if mode = 'stunden' or bill->'material' = 'true'::jsonb then
      for m in select i.name, i.unit, coalesce(i.sale_price, 0) as price, -sum(sm.qty) as qty
               from stock_moves sm join stock_items i on i.id = sm.item_id
               where sm.job_id = j group by i.name, i.unit, i.sale_price having -sum(sm.qty) > 0 loop
        lines := lines || jsonb_build_object('text', m.name, 'qty', m.qty, 'unit', m.unit, 'price', m.price);
      end loop;
    end if;
    num := public.next_invoice_number('rechnung');
    insert into invoices (company_id, kind, number, title, customer_id, job_id, date, due_date, status, lines, vat_rate, notes)
    values (c, 'rechnung', num, jb.title || coalesce(', ' || nullif(trim(site.street), ''), ''), jb.customer_id, j, current_date,
      current_date + coalesce(st.payment_days, 30), 'entwurf', lines, coalesce(st.vat_rate, 8.1), title)
    returning id into inv;
  end if;
  return jsonb_build_object('document_id', doc, 'invoice_id', inv, 'invoice_number', num, 'price_open', open);
end $$;
grant execute on function public.complete_job(uuid, text, text, text, text, text, jsonb) to authenticated;

-- ---------- Protokoll: auch das Recht «Preise selbst eintragen» ----------
create or replace function public.log_profile() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    -- Anlegen über die Edge Function protokolliert die Function selbst (mit Namen der handelnden Person)
    if auth.uid() is not null then
      insert into audit_log(company_id, actor_id, actor_name, action)
      values (new.company_id, auth.uid(), actor_name(), 'Benutzer angelegt: ' || new.full_name);
    end if;
  elsif new.active is distinct from old.active then
    insert into audit_log(company_id, actor_id, actor_name, action)
    values (new.company_id, auth.uid(), actor_name(),
      'Benutzer ' || case when new.active then 'aktiviert: ' else 'deaktiviert: ' end || new.full_name);
  elsif new.role is distinct from old.role then
    insert into audit_log(company_id, actor_id, actor_name, action)
    values (new.company_id, auth.uid(), actor_name(), 'Rolle geändert: ' || new.full_name || ' ist jetzt ' || new.role);
  elsif new.payroll is distinct from old.payroll then
    insert into audit_log(company_id, actor_id, actor_name, action)
    values (new.company_id, auth.uid(), actor_name(),
      'Löhne verwalten ' || new.full_name || ': ' || case when new.payroll then 'erlaubt' else 'nicht mehr erlaubt' end);
  elsif new.fleet_all is distinct from old.fleet_all then
    insert into audit_log(company_id, actor_id, actor_name, action)
    values (new.company_id, auth.uid(), actor_name(),
      'Alle Fahrzeugbelege sehen ' || new.full_name || ': ' || case when new.fleet_all then 'erlaubt' else 'nicht mehr erlaubt' end);
  elsif new.price_free is distinct from old.price_free then
    insert into audit_log(company_id, actor_id, actor_name, action)
    values (new.company_id, auth.uid(), actor_name(),
      'Preise selbst eintragen ' || new.full_name || ': ' || case when new.price_free then 'erlaubt' else 'nicht mehr erlaubt' end);
  end if;
  return new;
end $$;
