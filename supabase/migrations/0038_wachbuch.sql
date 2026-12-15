-- =====================================================================
-- Trick2 · Wachbuch
-- Nach 0001–0037 im SQL Editor ausführen. Kann mehrfach laufen.
--
-- Für Sicherheitsdienste (Objektschutz, Revierdienst, Empfang, Bewachung), Facility Management und Hauswartungen: Das digitale
-- Wachbuch hält fest, was auf einem Objekt geschieht: Vorkommnisse, Feststellungen, Informationen, Dienstbeginn und Dienstende
-- sowie Schichtübergaben. Die Zeit der Erfassung setzt die Datenbank. Ein Eintrag lässt sich danach weder ändern noch löschen:
-- Ergänzungen kommen als Nachtrag dazu, ein falscher Eintrag wird mit Grund storniert und bleibt sichtbar. Übergaben bestätigt die
-- nächste Schicht mit «Gelesen». Pro Objekt gibt es Dienstanweisungen; wer sie gelesen hat, bestätigt die aktuelle Fassung.
--
-- Rechte:
--   Zugriff: Wachbuch lesen, Einträge erfassen (mit Fotos), Nachträge schreiben, Übergaben und Dienstanweisungen bestätigen,
--            eigene Einträge in den ersten 30 Minuten stornieren.
--   Bearbeiten: jeden Eintrag stornieren, Einträge im Kundenbericht zeigen oder ausblenden, Dienstanweisungen verfassen und ändern.
--   Löschen: Dienstanweisungen löschen. Wachbuch-Einträge löscht niemand.
--
-- Das Modul bekommen nur Firmen, die bisher alle Module hatten (wie 0027). Der Superadmin schaltet es sonst frei.
-- =====================================================================

-- ---------- 1) Modul ----------
do $$
declare
  v_total int;
  v_full  uuid[];
begin
  if exists (select 1 from public.modules where key = 'wachbuch') then return; end if;
  select count(*) into v_total from public.modules;
  select coalesce(array_agg(c.id), '{}') into v_full from public.companies c
  where (select count(*) from public.company_modules cm where cm.company_id = c.id) = v_total;
  insert into public.modules (key, label, short_label, sort) values ('wachbuch', 'Wachbuch', 'Wachbuch', 38);
  insert into public.company_modules (company_id, module_key)
  select x, 'wachbuch' from unnest(v_full) x
  on conflict do nothing;
end $$;

-- ---------- 2) Tabellen ----------
create table if not exists public.guard_entries (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null default public.my_company() references public.companies(id) on delete cascade,
  -- fortlaufende Nummer pro Firma (W-1, W-2 …), setzt die Datenbank; eine Nummer wird nie zweimal vergeben
  no               int not null default 0,
  kind             text not null default 'vorkommnis'
                   check (kind in ('vorkommnis', 'feststellung', 'info', 'uebergabe', 'dienstbeginn', 'dienstende')),
  category         text not null default '' check (length(category) <= 60),
  priority         text not null default 'normal' check (priority in ('normal', 'wichtig', 'kritisch')),
  title            text not null check (length(btrim(title)) between 3 and 120),
  body             text not null default '' check (length(body) <= 4000),
  customer_id      uuid references public.customers(id) on delete set null,
  site_id          uuid references public.sites(id) on delete set null,
  -- Objekt als Text: bleibt lesbar, auch wenn Kunde oder Einsatzort später gelöscht werden
  object_name      text not null default '' check (length(object_name) <= 250),
  -- wann es geschehen ist (höchstens 7 Tage zurück); erfasst ist der Eintrag immer um created_at
  occurred_at      timestamptz not null default now(),
  -- beigezogen: Polizei, Feuerwehr, Sanität
  services         text[] not null default '{}' check (services <@ array['polizei', 'feuerwehr', 'sanitaet']::text[]),
  lat              double precision check (lat is null or lat between 45.7 and 47.9),
  lng              double precision check (lng is null or lng between 5.9 and 10.6),
  -- erscheint im Bericht für den Kunden
  customer_visible boolean not null default true,
  created_by       uuid references public.profiles(id) on delete set null,
  person_name      text not null default '',
  created_at       timestamptz not null default now(),
  voided_at        timestamptz,
  voided_by        uuid references public.profiles(id) on delete set null,
  void_reason      text not null default '' check (length(void_reason) <= 500),
  check ((lat is null) = (lng is null))
);
create index if not exists guard_entries_company_idx on public.guard_entries (company_id, occurred_at desc);
create index if not exists guard_entries_customer_idx on public.guard_entries (customer_id, occurred_at desc);
create unique index if not exists guard_entries_no_idx on public.guard_entries (company_id, no);

-- höchstens 6 Fotos pro Eintrag, nur von der Person, die ihn erfasst hat, in der ersten Stunde; niemand entfernt sie
create table if not exists public.guard_entry_photos (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  entry_id    uuid not null references public.guard_entries(id) on delete cascade,
  path        text not null check (length(path) <= 300),
  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists guard_entry_photos_entry_idx on public.guard_entry_photos (entry_id, created_at);

-- Verlauf eines Eintrags: Nachtrag, Storno, Kundenbericht an/aus, Gelesen. Schreiben nur die Funktionen; niemand ändert oder löscht.
create table if not exists public.guard_entry_notes (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  entry_id    uuid not null references public.guard_entries(id) on delete cascade,
  profile_id  uuid references public.profiles(id) on delete set null,
  person_name text not null default '',
  kind        text not null check (kind in ('nachtrag', 'storno', 'kunde_an', 'kunde_aus', 'gelesen')),
  text        text not null default '' check (length(text) <= 2000),
  created_at  timestamptz not null default now()
);
create index if not exists guard_entry_notes_entry_idx on public.guard_entry_notes (entry_id, created_at);
create unique index if not exists guard_entry_notes_read_idx on public.guard_entry_notes (entry_id, profile_id) where kind = 'gelesen';

-- Dienstanweisungen pro Objekt (Kunde, wahlweise ein Einsatzort). Jede Änderung von Titel, Text oder Anhang gibt eine neue Fassung.
create table if not exists public.guard_orders (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null default public.my_company() references public.companies(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  site_id     uuid references public.sites(id) on delete cascade,
  title       text not null check (length(btrim(title)) between 3 and 120),
  body        text not null default '' check (length(body) <= 20000),
  file_path   text check (file_path is null or length(file_path) <= 300),
  file_name   text check (file_name is null or length(file_name) <= 200),
  version     int not null default 1,
  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_by  uuid references public.profiles(id) on delete set null,
  updated_at  timestamptz not null default now(),
  check ((file_path is null) = (file_name is null))
);
create index if not exists guard_orders_customer_idx on public.guard_orders (company_id, customer_id);

-- «Gelesen und verstanden» pro Person und Fassung
create table if not exists public.guard_order_acks (
  order_id    uuid not null references public.guard_orders(id) on delete cascade,
  company_id  uuid not null references public.companies(id) on delete cascade,
  profile_id  uuid not null references public.profiles(id) on delete cascade,
  version     int not null,
  person_name text not null default '',
  acked_at    timestamptz not null default now(),
  primary key (order_id, profile_id, version)
);

-- Laufnummer pro Firma (wie defect_counters): nur die Datenbank schreibt hier
create table if not exists public.guard_counters (
  company_id uuid primary key references public.companies(id) on delete cascade,
  last_no    integer not null default 0
);
alter table public.guard_counters enable row level security;
revoke all on public.guard_counters from anon, authenticated;

-- ---------- 3) Regeln ----------
create or replace function public.guard_person() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select full_name from profiles where id = auth.uid()), '')
$$;
revoke all on function public.guard_person() from public, anon, authenticated;

create or replace function public.guard_entries_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_cust text;
  v_site text;
  v_c    uuid;
  v_s    uuid;
  v_cb   uuid;
  v_vb   uuid;
  v_va   timestamptz;
  v_vr   text;
  v_vis  boolean;
begin
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtext('guard_entries:' || new.company_id::text));
    insert into guard_counters as c (company_id, last_no)
      values (new.company_id, coalesce((select max(no) from guard_entries where company_id = new.company_id), 0) + 1)
      on conflict (company_id) do update set last_no = greatest(c.last_no, coalesce((select max(no) from guard_entries where company_id = new.company_id), 0)) + 1
      returning last_no into new.no;
    new.created_by := auth.uid();
    new.person_name := public.guard_person();
    new.created_at := now();
    new.voided_at := null; new.voided_by := null; new.void_reason := '';
    new.occurred_at := coalesce(new.occurred_at, now());
    if new.occurred_at > now() + interval '5 minutes' then
      raise exception 'Der Zeitpunkt liegt in der Zukunft. Bitte prüfen.';
    end if;
    if new.occurred_at < now() - interval '7 days' then
      raise exception 'Der Zeitpunkt darf höchstens 7 Tage zurückliegen.';
    end if;
    new.title := btrim(new.title);
    new.body := btrim(new.body);
    new.category := btrim(new.category);
    select coalesce(array_agg(distinct s order by s), '{}') into new.services from unnest(new.services) s;
    if new.customer_id is not null then
      select name into v_cust from customers where id = new.customer_id and company_id = new.company_id;
      if v_cust is null then raise exception 'Kunde nicht gefunden.'; end if;
    end if;
    if new.site_id is not null then
      select name into v_site from sites where id = new.site_id and company_id = new.company_id and customer_id = new.customer_id;
      if v_site is null then raise exception 'Einsatzort nicht gefunden.'; end if;
    end if;
    new.object_name := left(concat_ws(' · ', v_cust, nullif(btrim(v_site), '')), 250);
    return new;
  end if;
  -- Fremdschlüssel (Kunde, Einsatzort oder Person gelöscht → leer): nur das zulassen
  if pg_trigger_depth() > 1 and current_setting('trick2.guard_change', true) is distinct from 'on' then
    v_c := new.customer_id; v_s := new.site_id; v_cb := new.created_by; v_vb := new.voided_by;
    new := old;
    new.customer_id := v_c; new.site_id := v_s; new.created_by := v_cb; new.voided_by := v_vb;
    return new;
  end if;
  -- Storno und Kundenbericht nur über guard_void() und guard_visible()
  if current_setting('trick2.guard_change', true) is distinct from 'on' then
    raise exception 'Wachbuch-Einträge lassen sich nicht ändern. Schreiben Sie einen Nachtrag.';
  end if;
  v_va := new.voided_at; v_vb := new.voided_by; v_vr := new.void_reason; v_vis := new.customer_visible;
  new := old;
  new.voided_at := v_va; new.voided_by := v_vb; new.void_reason := v_vr; new.customer_visible := v_vis;
  return new;
end $$;
drop trigger if exists guard_entries_guard on public.guard_entries;
create trigger guard_entries_guard before insert or update on public.guard_entries
  for each row execute function public.guard_entries_guard();

create or replace function public.guard_entries_nodelete() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- Löschen der ganzen Firma (Fremdschlüssel) bleibt möglich, sonst nie
  if pg_trigger_depth() > 1 then return old; end if;
  raise exception 'Wachbuch-Einträge lassen sich nicht löschen. Stornieren Sie den Eintrag mit Grund.';
end $$;
drop trigger if exists guard_entries_nodelete on public.guard_entries;
create trigger guard_entries_nodelete before delete on public.guard_entries
  for each row execute function public.guard_entries_nodelete();

create or replace function public.guard_entry_photos_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare e guard_entries;
begin
  select * into e from guard_entries where id = new.entry_id;
  if not found then raise exception 'Eintrag nicht gefunden.'; end if;
  new.company_id := e.company_id;
  new.created_by := auth.uid();
  new.created_at := now();
  if not public.file_in_company(e.company_id, new.path) then raise exception 'Ungültiges Foto.'; end if;
  if (select count(*) from guard_entry_photos where entry_id = e.id) >= 6 then
    raise exception 'Höchstens 6 Fotos pro Eintrag.';
  end if;
  return new;
end $$;
drop trigger if exists guard_entry_photos_guard on public.guard_entry_photos;
create trigger guard_entry_photos_guard before insert on public.guard_entry_photos
  for each row execute function public.guard_entry_photos_guard();

create or replace function public.guard_orders_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.version := 1;
    new.created_by := auth.uid();
    new.created_at := now();
  else
    new.company_id := old.company_id;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    -- Fremdschlüssel (Person gelöscht → leer): nichts weiter
    if pg_trigger_depth() > 1 then return new; end if;
    new.version := old.version + case when new.title is distinct from old.title or new.body is distinct from old.body
                                        or new.file_path is distinct from old.file_path then 1 else 0 end;
  end if;
  new.updated_by := auth.uid();
  new.updated_at := now();
  new.title := btrim(new.title);
  new.body := btrim(new.body);
  if not exists (select 1 from customers where id = new.customer_id and company_id = new.company_id) then
    raise exception 'Kunde nicht gefunden.';
  end if;
  if new.site_id is not null and not exists (select 1 from sites where id = new.site_id and company_id = new.company_id and customer_id = new.customer_id) then
    raise exception 'Einsatzort nicht gefunden.';
  end if;
  if new.file_path is not null and new.file_path is distinct from (case when tg_op = 'UPDATE' then old.file_path end)
     and not public.file_in_company(new.company_id, new.file_path) then
    raise exception 'Ungültige Datei.';
  end if;
  return new;
end $$;
drop trigger if exists guard_orders_guard on public.guard_orders;
create trigger guard_orders_guard before insert or update on public.guard_orders
  for each row execute function public.guard_orders_guard();

-- ---------- 4) Funktionen ----------
-- Nachtrag (alle mit Zugriff, auch zu stornierten Einträgen)
create or replace function public.guard_note(p_id uuid, p_text text) returns void
language plpgsql security definer set search_path = public as $$
declare e guard_entries;
begin
  select * into e from guard_entries where id = p_id and company_id = public.my_company();
  if not found or not public.has_module('wachbuch') then raise exception 'Eintrag nicht gefunden.'; end if;
  if length(btrim(coalesce(p_text, ''))) < 2 then raise exception 'Bitte den Nachtrag eingeben.'; end if;
  if length(p_text) > 2000 then raise exception 'Der Nachtrag ist zu lang (höchstens 2000 Zeichen).'; end if;
  insert into guard_entry_notes (company_id, entry_id, profile_id, person_name, kind, text)
  values (e.company_id, e.id, auth.uid(), public.guard_person(), 'nachtrag', btrim(p_text));
end $$;

-- Stornieren mit Grund: mit «bearbeiten» jeden Eintrag, sonst den eigenen in den ersten 30 Minuten. Der Eintrag bleibt sichtbar.
create or replace function public.guard_void(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare e guard_entries;
begin
  select * into e from guard_entries where id = p_id and company_id = public.my_company();
  if not found or not public.has_module('wachbuch') then raise exception 'Eintrag nicht gefunden.'; end if;
  if e.voided_at is not null then raise exception 'Dieser Eintrag ist schon storniert.'; end if;
  if not public.has_module('wachbuch', true)
     and not (e.created_by = auth.uid() and e.created_at > now() - interval '30 minutes') then
    raise exception 'Eigene Einträge lassen sich nur in den ersten 30 Minuten stornieren. Schreiben Sie einen Nachtrag oder wenden Sie sich an die Einsatzleitung.';
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Bitte den Grund für das Stornieren angeben.'; end if;
  if length(p_reason) > 500 then raise exception 'Der Grund ist zu lang (höchstens 500 Zeichen).'; end if;
  perform set_config('trick2.guard_change', 'on', true);
  update guard_entries set voided_at = now(), voided_by = auth.uid(), void_reason = btrim(p_reason) where id = e.id;
  perform set_config('trick2.guard_change', 'off', true);
  insert into guard_entry_notes (company_id, entry_id, profile_id, person_name, kind, text)
  values (e.company_id, e.id, auth.uid(), public.guard_person(), 'storno', btrim(p_reason));
end $$;

-- Im Bericht für den Kunden zeigen oder ausblenden (mit «bearbeiten»)
create or replace function public.guard_visible(p_id uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
declare e guard_entries;
begin
  select * into e from guard_entries where id = p_id and company_id = public.my_company();
  if not found or not public.has_module('wachbuch') then raise exception 'Eintrag nicht gefunden.'; end if;
  if not public.has_module('wachbuch', true) then raise exception 'Das darf nur, wer das Wachbuch bearbeiten darf.'; end if;
  if e.customer_visible = coalesce(p_on, false) then return; end if;
  perform set_config('trick2.guard_change', 'on', true);
  update guard_entries set customer_visible = coalesce(p_on, false) where id = e.id;
  perform set_config('trick2.guard_change', 'off', true);
  insert into guard_entry_notes (company_id, entry_id, profile_id, person_name, kind, text)
  values (e.company_id, e.id, auth.uid(), public.guard_person(), case when p_on then 'kunde_an' else 'kunde_aus' end, '');
end $$;

-- Übergabe (oder anderen Eintrag) als gelesen bestätigen, einmal pro Person; nicht den eigenen
create or replace function public.guard_read(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare e guard_entries;
begin
  select * into e from guard_entries where id = p_id and company_id = public.my_company();
  if not found or not public.has_module('wachbuch') then raise exception 'Eintrag nicht gefunden.'; end if;
  if e.created_by = auth.uid() then raise exception 'Den eigenen Eintrag müssen Sie nicht bestätigen.'; end if;
  insert into guard_entry_notes (company_id, entry_id, profile_id, person_name, kind, text)
  values (e.company_id, e.id, auth.uid(), public.guard_person(), 'gelesen', '')
  on conflict (entry_id, profile_id) where kind = 'gelesen' do nothing;
end $$;

-- Dienstanweisung in der aktuellen Fassung bestätigen
create or replace function public.guard_order_ack(p_id uuid) returns int
language plpgsql security definer set search_path = public as $$
declare o guard_orders;
begin
  select * into o from guard_orders where id = p_id and company_id = public.my_company();
  if not found or not public.has_module('wachbuch') then raise exception 'Dienstanweisung nicht gefunden.'; end if;
  insert into guard_order_acks (order_id, company_id, profile_id, version, person_name)
  values (o.id, o.company_id, auth.uid(), o.version, public.guard_person())
  on conflict do nothing;
  return o.version;
end $$;

revoke all on function public.guard_note(uuid, text), public.guard_void(uuid, text), public.guard_visible(uuid, boolean),
  public.guard_read(uuid), public.guard_order_ack(uuid) from public, anon;
grant execute on function public.guard_note(uuid, text), public.guard_void(uuid, text), public.guard_visible(uuid, boolean),
  public.guard_read(uuid), public.guard_order_ack(uuid) to authenticated;

-- ---------- 5) Zugriff ----------
alter table public.guard_entries enable row level security;
alter table public.guard_entry_photos enable row level security;
alter table public.guard_entry_notes enable row level security;
alter table public.guard_orders enable row level security;
alter table public.guard_order_acks enable row level security;
grant select, insert on public.guard_entries to authenticated;
grant select, insert on public.guard_entry_photos to authenticated;
grant select on public.guard_entry_notes to authenticated;
grant select, insert, update, delete on public.guard_orders to authenticated;
grant select on public.guard_order_acks to authenticated;

drop policy if exists guard_entries_read on public.guard_entries;
create policy guard_entries_read on public.guard_entries for select to authenticated
  using (company_id = public.my_company() and public.has_module('wachbuch'));
drop policy if exists guard_entries_ins on public.guard_entries;
create policy guard_entries_ins on public.guard_entries for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('wachbuch'));
-- kein update, kein delete: nur über die Funktionen

drop policy if exists guard_entry_photos_read on public.guard_entry_photos;
create policy guard_entry_photos_read on public.guard_entry_photos for select to authenticated
  using (company_id = public.my_company() and public.has_module('wachbuch'));
drop policy if exists guard_entry_photos_ins on public.guard_entry_photos;
create policy guard_entry_photos_ins on public.guard_entry_photos for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('wachbuch') and exists (
    select 1 from public.guard_entries e where e.id = entry_id and e.company_id = public.my_company()
      and e.created_by = auth.uid() and e.voided_at is null and e.created_at > now() - interval '1 hour'));

drop policy if exists guard_entry_notes_read on public.guard_entry_notes;
create policy guard_entry_notes_read on public.guard_entry_notes for select to authenticated
  using (company_id = public.my_company() and public.has_module('wachbuch'));

drop policy if exists guard_orders_read on public.guard_orders;
create policy guard_orders_read on public.guard_orders for select to authenticated
  using (company_id = public.my_company() and public.has_module('wachbuch'));
drop policy if exists guard_orders_ins on public.guard_orders;
create policy guard_orders_ins on public.guard_orders for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('wachbuch', true));
drop policy if exists guard_orders_upd on public.guard_orders;
create policy guard_orders_upd on public.guard_orders for update to authenticated
  using (company_id = public.my_company() and public.has_module('wachbuch', true))
  with check (company_id = public.my_company() and public.has_module('wachbuch', true));
drop policy if exists guard_orders_del on public.guard_orders;
create policy guard_orders_del on public.guard_orders for delete to authenticated
  using (company_id = public.my_company() and public.has_module_del('wachbuch'));

drop policy if exists guard_order_acks_read on public.guard_order_acks;
create policy guard_order_acks_read on public.guard_order_acks for select to authenticated
  using (company_id = public.my_company() and public.has_module('wachbuch'));

-- Wer Einträge einem Objekt zuordnet, liest Kunden und Einsatzorte auch mit diesem Modul (wie 0037)
drop policy if exists customers_read on public.customers;
create policy customers_read on public.customers for select to authenticated using (company_id = public.my_company() and
  (public.has_module('kunden') or public.has_module('einsatzplanung') or public.has_module('monitoring') or public.has_module('buchhaltung')
   or public.has_module('anfragen') or public.has_module('vertraege') or public.has_module('biozid') or public.has_module('rundgaenge')
   or public.has_module('maengel') or public.has_module('wachbuch')));
drop policy if exists sites_read on public.sites;
create policy sites_read on public.sites for select to authenticated using (company_id = public.my_company() and
  (public.has_module('kunden') or public.has_module('einsatzplanung') or public.has_module('monitoring') or public.has_module('buchhaltung')
   or public.has_module('anfragen') or public.has_module('vertraege') or public.has_module('biozid') or public.has_module('rundgaenge')
   or public.has_module('maengel') or public.has_module('wachbuch')));

-- ---------- 6) Dateien (wie 0037): Fotos der Einträge, Anhänge der Dienstanweisungen ----------
create or replace function public.file_visible(p text) returns boolean
language sql stable security invoker set search_path = public as $$
  select p is not null and (
       exists (select 1 from public.customer_documents x where x.file_path = p)
    or exists (select 1 from public.plans x where x.file_path = p)
    or exists (select 1 from public.plan_item_photos x where x.file_path = p)
    or exists (select 1 from public.vehicles x where x.doc_path = p)
    or exists (select 1 from public.machines x where x.doc_path = p)
    or exists (select 1 from public.company_settings x where x.logo_path = p)
    or exists (select 1 from public.documents x where x.file_path = p)
    or exists (select 1 from public.leads x where p = any(x.photos))
    or exists (select 1 from public.invoices x where x.layout is not null and strpos(x.layout::text, p) > 0)
    or exists (select 1 from public.vehicle_receipts x where x.file_path = p)
    or exists (select 1 from public.expenses x where x.file_path = p)
    or exists (select 1 from public.expense_claims x where x.file_path = p)
    or exists (select 1 from public.biocides x where x.sds_path = p)
    or exists (select 1 from public.qualifications x where x.file_path = p)
    or exists (select 1 from public.doc_templates x where x.layout is not null and strpos(x.layout::text, p) > 0)
    or exists (select 1 from public.patrol_scans x where x.photo_path = p)
    or exists (select 1 from public.defect_photos x where x.path = p)
    or exists (select 1 from public.guard_entry_photos x where x.path = p)
    or exists (select 1 from public.guard_orders x where x.file_path = p))
$$;

create or replace function public.file_in_use(p text) returns boolean
language sql stable security definer set search_path = public as $$
  select p is not null and (
       exists (select 1 from customer_documents x where x.file_path = p)
    or exists (select 1 from plans x where x.file_path = p)
    or exists (select 1 from plan_item_photos x where x.file_path = p)
    or exists (select 1 from vehicles x where x.doc_path = p)
    or exists (select 1 from machines x where x.doc_path = p)
    or exists (select 1 from company_settings x where x.logo_path = p)
    or exists (select 1 from documents x where x.file_path = p)
    or exists (select 1 from leads x where p = any(x.photos))
    or exists (select 1 from invoices x where x.layout is not null and strpos(x.layout::text, p) > 0)
    or exists (select 1 from vehicle_receipts x where x.file_path = p)
    or exists (select 1 from expenses x where x.file_path = p)
    or exists (select 1 from expense_claims x where x.file_path = p)
    or exists (select 1 from biocides x where x.sds_path = p)
    or exists (select 1 from qualifications x where x.file_path = p)
    or exists (select 1 from doc_templates x where x.layout is not null and strpos(x.layout::text, p) > 0)
    or exists (select 1 from patrol_scans x where x.photo_path = p)
    or exists (select 1 from defect_photos x where x.path = p)
    or exists (select 1 from guard_entry_photos x where x.path = p)
    or exists (select 1 from guard_orders x where x.file_path = p))
$$;
revoke all on function public.file_in_use(text) from public, anon;
grant execute on function public.file_in_use(text) to authenticated;

notify pgrst, 'reload schema';
