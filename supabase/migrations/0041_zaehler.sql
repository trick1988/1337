-- =====================================================================
-- Trick2 · Zählerstände (Messstellen und Ablesungen)
-- Nach 0001–0040 im SQL Editor ausführen. Kann mehrfach laufen.
--
-- Für Facility Management und Hauswartungen: Messstellen pro Objekt (Strom, Wasser, Warmwasser, Gas, Wärme, Kälte, PV-Produktion,
-- Heizöltank …) mit neutraler Nummer (Z-1, Z-2 …) für das Etikett mit QR-Code. Mitarbeitende lesen vor Ort ab, auf Wunsch mit Foto.
-- Die Datenbank prüft jeden Stand: ein Zählwerk läuft nie rückwärts (sonst «Zählerwechsel» wählen), keine Ablesung in der Zukunft,
-- keine zwei Ablesungen zum selben Zeitpunkt. Beim Heizöltank (Füllstand) zählen Lieferungen dazu. Den letzten Stand jeder Messstelle
-- führt die Datenbank nach. Verbrauch, Ausreisser, Fälligkeit und Eichfrist rechnet die App (src/modules/zaehler/zaehler.ts).
--
-- Rechte:
--   Zugriff: Messstellen sehen, ablesen, Lieferungen erfassen; eigene Ablesungen 24 Stunden lang korrigieren oder löschen.
--   Bearbeiten: Messstellen erfassen, ändern und stilllegen, Zählerwechsel, alle Ablesungen korrigieren.
--   Löschen: Messstellen (mit allen Ablesungen) und einzelne Ablesungen löschen.
--
-- Das Modul bekommen nur Firmen, die bisher alle Module hatten (wie 0027). Der Superadmin schaltet es sonst frei.
-- =====================================================================

-- ---------- 1) Modul ----------
do $$
declare
  v_total int;
  v_full  uuid[];
begin
  if exists (select 1 from public.modules where key = 'zaehler') then return; end if;
  select count(*) into v_total from public.modules;
  select coalesce(array_agg(c.id), '{}') into v_full from public.companies c
  where (select count(*) from public.company_modules cm where cm.company_id = c.id) = v_total;
  insert into public.modules (key, label, short_label, sort) values ('zaehler', 'Zählerstände', 'Zählerstände', 41);
  insert into public.company_modules (company_id, module_key)
  select x, 'zaehler' from unnest(v_full) x
  on conflict do nothing;
end $$;

-- ---------- 2) Tabellen ----------
create table if not exists public.meters (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null default public.my_company() references public.companies(id) on delete cascade,
  -- Nummer pro Firma für das Etikett (Z-1, Z-2 …), setzt die Datenbank; eine Nummer wird nie zweimal vergeben
  no           int not null default 0,
  label        text not null check (length(btrim(label)) between 2 and 120),
  kind         text not null default 'strom'
               check (kind in ('strom', 'wasser', 'warmwasser', 'gas', 'oel', 'waerme', 'kaelte', 'pv', 'andere')),
  -- zaehler = Zählwerk, das nur steigt; bestand = Füllstand (z. B. Heizöltank), sinkt beim Verbrauch, steigt mit Lieferungen
  mode         text not null default 'zaehler' check (mode in ('zaehler', 'bestand')),
  unit         text not null default 'kWh' check (length(btrim(unit)) between 1 and 12),
  -- Wandler- oder Multiplikationsfaktor: Verbrauch = Differenz × Faktor
  factor       numeric not null default 1 check (factor > 0 and factor <= 100000),
  meter_no     text not null default '' check (length(meter_no) <= 60),
  customer_id  uuid references public.customers(id) on delete set null,
  site_id      uuid references public.sites(id) on delete set null,
  -- Objekt als Text: bleibt lesbar, auch wenn Kunde oder Einsatzort später gelöscht werden
  object_name  text not null default '' check (length(object_name) <= 250),
  location     text not null default '' check (length(location) <= 120),
  -- wie oft ablesen: woche, monat, quartal, halbjahr, jahr oder keins (nur bei Bedarf)
  cycle        text not null default 'monat' check (cycle in ('woche', 'monat', 'quartal', 'halbjahr', 'jahr', 'keins')),
  -- Tankinhalt (nur Füllstand), für die Anzeige in Prozent
  capacity     numeric check (capacity is null or (capacity > 0 and capacity < 1e9)),
  -- Eichung bzw. Beglaubigung gültig bis
  calib_until  date,
  notes        text not null default '' check (length(notes) <= 2000),
  active       boolean not null default true,
  -- letzter Stand (Ablesung oder Startstand nach dem Zählerwechsel), führt die Datenbank nach
  last_value   numeric,
  last_at      timestamptz,
  created_by   uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists meters_company_idx on public.meters (company_id, active);
create index if not exists meters_customer_idx on public.meters (customer_id);
create unique index if not exists meters_no_idx on public.meters (company_id, no);

create table if not exists public.meter_readings (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null default public.my_company() references public.companies(id) on delete cascade,
  meter_id     uuid not null references public.meters(id) on delete cascade,
  -- ablesung = Stand; wechsel = neuer Zähler (value = Startstand, old_value = Endstand des alten); lieferung = Menge (Füllstand)
  kind         text not null default 'ablesung' check (kind in ('ablesung', 'wechsel', 'lieferung')),
  read_at      timestamptz not null default now(),
  value        numeric not null check (value >= 0 and value < 1e12),
  old_value    numeric check (old_value is null or (old_value >= 0 and old_value < 1e12)),
  new_meter_no text not null default '' check (length(new_meter_no) <= 60),
  photo_path   text check (photo_path is null or length(photo_path) <= 300),
  note         text not null default '' check (length(note) <= 500),
  profile_id   uuid references public.profiles(id) on delete set null,
  person_name  text not null default '',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz
);
create index if not exists meter_readings_meter_idx on public.meter_readings (meter_id, read_at);
create index if not exists meter_readings_company_idx on public.meter_readings (company_id, read_at desc);

-- Laufnummer pro Firma (wie key_counters): nur die Datenbank schreibt hier
create table if not exists public.meter_counters (
  company_id uuid primary key references public.companies(id) on delete cascade,
  last_no    integer not null default 0
);
alter table public.meter_counters enable row level security;
revoke all on public.meter_counters from anon, authenticated;

-- ---------- 3) Regeln ----------
create or replace function public.meter_person() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select full_name from profiles where id = auth.uid()), '')
$$;
revoke all on function public.meter_person() from public, anon, authenticated;

-- Zahl für Fehlermeldungen wie in der App: 12’345.6
create or replace function public.meter_num(v numeric) returns text
language sql immutable set search_path = public as $$
  select rtrim(replace(to_char(round(v, 3), 'FM999,999,999,990.999'), ',', '’'), '.')
$$;
revoke all on function public.meter_num(numeric) from public, anon, authenticated;

-- Letzten Stand der Messstelle nachführen (Ablesung oder Zählerwechsel; beim Füllstand nur Ablesungen)
create or replace function public.meter_sync(p_meter uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  r meter_readings;
begin
  select * into r from meter_readings
  where meter_id = p_meter and kind in ('ablesung', 'wechsel')
  order by read_at desc, created_at desc limit 1;
  perform set_config('trick2.meter_sync', 'on', true);
  update meters set last_value = r.value, last_at = r.read_at where id = p_meter;
  perform set_config('trick2.meter_sync', 'off', true);
end $$;
revoke all on function public.meter_sync(uuid) from public, anon, authenticated;

create or replace function public.meters_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_cust text;
  v_site text;
  v_c    uuid;
  v_s    uuid;
  v_cb   uuid;
  v_lv   numeric;
  v_la   timestamptz;
  v_no   text;
begin
  if tg_op = 'UPDATE' then
    -- letzter Stand und Zählernummer nach einem Zählerwechsel: nur von der Datenbank
    if current_setting('trick2.meter_sync', true) = 'on' then
      v_lv := new.last_value; v_la := new.last_at; v_no := new.meter_no;
      new := old;
      new.last_value := v_lv; new.last_at := v_la; new.meter_no := v_no;
      return new;
    end if;
    -- Fremdschlüssel (Kunde, Einsatzort oder Person gelöscht → leer): nur das zulassen
    if pg_trigger_depth() > 1 then
      v_c := new.customer_id; v_s := new.site_id; v_cb := new.created_by;
      new := old;
      new.customer_id := v_c; new.site_id := v_s; new.created_by := v_cb;
      return new;
    end if;
    new.company_id := old.company_id; new.no := old.no;
    new.last_value := old.last_value; new.last_at := old.last_at;
    new.created_by := old.created_by; new.created_at := old.created_at;
    new.object_name := old.object_name;
    -- Zählwerk oder Füllstand lässt sich nach der ersten Ablesung nicht mehr umstellen
    if new.mode is distinct from old.mode and exists (select 1 from meter_readings where meter_id = old.id) then
      raise exception 'Zählwerk oder Füllstand lässt sich nach der ersten Ablesung nicht mehr umstellen.';
    end if;
    new.updated_at := now();
  else
    perform pg_advisory_xact_lock(hashtext('meters:' || new.company_id::text));
    insert into meter_counters as c (company_id, last_no)
      values (new.company_id, coalesce((select max(no) from meters where company_id = new.company_id), 0) + 1)
      on conflict (company_id) do update set last_no = greatest(c.last_no, coalesce((select max(no) from meters where company_id = new.company_id), 0)) + 1
      returning last_no into new.no;
    new.last_value := null; new.last_at := null;
    new.created_by := auth.uid();
    new.created_at := now();
    new.updated_at := now();
  end if;
  new.label := btrim(new.label);
  new.unit := btrim(new.unit);
  new.meter_no := btrim(new.meter_no);
  new.location := btrim(new.location);
  new.notes := btrim(new.notes);
  if new.mode = 'zaehler' then new.capacity := null; end if;
  if new.site_id is not null and new.customer_id is null then
    select customer_id into new.customer_id from sites where id = new.site_id and company_id = new.company_id;
  end if;
  if new.customer_id is not null then
    select name into v_cust from customers where id = new.customer_id and company_id = new.company_id;
    if v_cust is null then raise exception 'Kunde nicht gefunden.'; end if;
  end if;
  if new.site_id is not null then
    select name into v_site from sites where id = new.site_id and company_id = new.company_id and customer_id = new.customer_id;
    if v_site is null then raise exception 'Einsatzort nicht gefunden.'; end if;
  end if;
  if tg_op = 'INSERT' or new.customer_id is distinct from old.customer_id or new.site_id is distinct from old.site_id then
    new.object_name := left(concat_ws(' · ', v_cust, nullif(btrim(v_site), '')), 250);
  end if;
  return new;
end $$;
drop trigger if exists meters_guard on public.meters;
create trigger meters_guard before insert or update on public.meters
  for each row execute function public.meters_guard();

-- Ablesung prüfen: Firma und Person von der Datenbank; Zählwerk nie rückwärts; Zeitpunkt nicht in der Zukunft und nicht doppelt
create or replace function public.meter_readings_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  m     meters;
  prev  meter_readings;
  nxt   meter_readings;
  v_base numeric;
  v_p   uuid;
begin
  if tg_op = 'UPDATE' then
    -- Fremdschlüssel (Person gelöscht → leer): nur das zulassen
    if pg_trigger_depth() > 1 then
      v_p := new.profile_id;
      new := old;
      new.profile_id := v_p;
      return new;
    end if;
    new.company_id := old.company_id; new.meter_id := old.meter_id;
    new.profile_id := old.profile_id; new.person_name := old.person_name; new.created_at := old.created_at;
    if new.kind is distinct from old.kind then raise exception 'Die Art der Ablesung lässt sich nicht ändern.'; end if;
    new.updated_at := now();
  end if;
  select * into m from meters where id = new.meter_id and company_id = public.my_company();
  if not found or not public.has_module('zaehler') then raise exception 'Messstelle nicht gefunden.'; end if;
  if tg_op = 'INSERT' then
    new.company_id := m.company_id;
    new.profile_id := auth.uid();
    new.person_name := public.meter_person();
    new.created_at := now();
    new.updated_at := null;
    if not m.active then raise exception 'Diese Messstelle ist stillgelegt.'; end if;
  end if;
  new.note := btrim(new.note);
  new.new_meter_no := btrim(new.new_meter_no);
  if new.read_at is null then new.read_at := now(); end if;
  if new.read_at > now() + interval '10 minutes' then raise exception 'Der Zeitpunkt der Ablesung liegt in der Zukunft.'; end if;
  if new.read_at < timestamptz '2000-01-01' then raise exception 'Bitte einen gültigen Zeitpunkt angeben.'; end if;
  if new.photo_path is not null and new.photo_path is distinct from (case when tg_op = 'UPDATE' then old.photo_path end)
     and not public.file_in_company(new.company_id, new.photo_path) then
    raise exception 'Ungültiges Foto.';
  end if;
  -- Lieferung und Ablesung dürfen denselben Zeitpunkt haben (Füllstand gleich nach der Lieferung), zwei Ablesungen nicht
  if exists (select 1 from meter_readings x where x.meter_id = new.meter_id and x.read_at = new.read_at and x.id <> new.id
             and (x.kind = 'lieferung') = (new.kind = 'lieferung')) then
    raise exception 'Für diesen Zeitpunkt gibt es schon eine Ablesung.';
  end if;

  if new.kind = 'lieferung' then
    if m.mode <> 'bestand' then raise exception 'Lieferungen gibt es nur bei einem Füllstand (z. B. Heizöltank).'; end if;
    if new.value <= 0 then raise exception 'Bitte die gelieferte Menge angeben.'; end if;
    new.old_value := null; new.new_meter_no := '';
    return new;
  end if;

  if new.kind = 'wechsel' then
    if not public.has_module('zaehler', true) then raise exception 'Einen Zählerwechsel erfasst nur, wer die Zählerstände bearbeiten darf.'; end if;
    if m.mode <> 'zaehler' then raise exception 'Einen Zählerwechsel gibt es nur bei einem Zählwerk.'; end if;
    if new.old_value is null then raise exception 'Bitte den Endstand des alten Zählers angeben.'; end if;
  else
    new.old_value := null; new.new_meter_no := '';
  end if;

  -- Füllstand: darf steigen und sinken
  if m.mode = 'bestand' then return new; end if;

  -- Zählwerk: der Stand (beim Wechsel der Endstand des alten Zählers) ist nicht kleiner als der vorherige
  select * into prev from meter_readings x
  where x.meter_id = new.meter_id and x.kind in ('ablesung', 'wechsel') and x.read_at < new.read_at and x.id <> new.id
  order by x.read_at desc limit 1;
  if found then
    v_base := case when new.kind = 'wechsel' then new.old_value else new.value end;
    if v_base < prev.value then
      raise exception '%', format('Der Stand %s ist kleiner als die Ablesung vom %s (%s). Ein Zählwerk läuft nicht rückwärts. Bei einem neuen Zähler «Zählerwechsel» wählen.',
        public.meter_num(v_base), to_char(prev.read_at at time zone 'Europe/Zurich', 'DD.MM.YYYY HH24:MI'), public.meter_num(prev.value));
    end if;
  end if;
  -- … und nicht grösser als eine spätere Ablesung (nachträglich erfasst)
  select * into nxt from meter_readings x
  where x.meter_id = new.meter_id and x.kind in ('ablesung', 'wechsel') and x.read_at > new.read_at and x.id <> new.id
  order by x.read_at asc limit 1;
  if found and new.value > (case when nxt.kind = 'wechsel' then nxt.old_value else nxt.value end) then
    raise exception '%', format('Der Stand %s ist grösser als die spätere Ablesung vom %s (%s).',
      public.meter_num(new.value), to_char(nxt.read_at at time zone 'Europe/Zurich', 'DD.MM.YYYY HH24:MI'),
      public.meter_num(case when nxt.kind = 'wechsel' then nxt.old_value else nxt.value end));
  end if;
  return new;
end $$;
drop trigger if exists meter_readings_guard on public.meter_readings;
create trigger meter_readings_guard before insert or update on public.meter_readings
  for each row execute function public.meter_readings_guard();

-- Nach jeder Änderung: letzten Stand nachführen; nach einem Zählerwechsel die neue Zählernummer übernehmen
create or replace function public.meter_readings_after() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    perform public.meter_sync(old.meter_id);
    return null;
  end if;
  perform public.meter_sync(new.meter_id);
  if tg_op = 'INSERT' and new.kind = 'wechsel' and new.new_meter_no <> '' then
    perform set_config('trick2.meter_sync', 'on', true);
    update meters set meter_no = new.new_meter_no where id = new.meter_id;
    perform set_config('trick2.meter_sync', 'off', true);
  end if;
  return null;
end $$;
drop trigger if exists meter_readings_after on public.meter_readings;
create trigger meter_readings_after after insert or update or delete on public.meter_readings
  for each row execute function public.meter_readings_after();

-- ---------- 4) Zugriff ----------
alter table public.meters enable row level security;
alter table public.meter_readings enable row level security;
grant select, insert, update, delete on public.meters to authenticated;
grant select, insert, update, delete on public.meter_readings to authenticated;

drop policy if exists meters_read on public.meters;
create policy meters_read on public.meters for select to authenticated
  using (company_id = public.my_company() and public.has_module('zaehler'));
drop policy if exists meters_ins on public.meters;
create policy meters_ins on public.meters for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('zaehler', true));
drop policy if exists meters_upd on public.meters;
create policy meters_upd on public.meters for update to authenticated
  using (company_id = public.my_company() and public.has_module('zaehler', true))
  with check (company_id = public.my_company() and public.has_module('zaehler', true));
drop policy if exists meters_del on public.meters;
create policy meters_del on public.meters for delete to authenticated
  using (company_id = public.my_company() and public.has_module_del('zaehler'));

drop policy if exists meter_readings_read on public.meter_readings;
create policy meter_readings_read on public.meter_readings for select to authenticated
  using (company_id = public.my_company() and public.has_module('zaehler'));
drop policy if exists meter_readings_ins on public.meter_readings;
create policy meter_readings_ins on public.meter_readings for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('zaehler') and profile_id = auth.uid());
-- Korrigieren: mit «bearbeiten» alle, sonst die eigene Ablesung in den ersten 24 Stunden
drop policy if exists meter_readings_upd on public.meter_readings;
create policy meter_readings_upd on public.meter_readings for update to authenticated
  using (company_id = public.my_company() and (public.has_module('zaehler', true)
    or (public.has_module('zaehler') and profile_id = auth.uid() and created_at > now() - interval '24 hours')))
  with check (company_id = public.my_company());
drop policy if exists meter_readings_del on public.meter_readings;
create policy meter_readings_del on public.meter_readings for delete to authenticated
  using (company_id = public.my_company() and (public.has_module_del('zaehler')
    or (public.has_module('zaehler') and profile_id = auth.uid() and created_at > now() - interval '24 hours')));

-- Wer Messstellen einem Objekt zuordnet, liest Kunden und Einsatzorte auch mit diesem Modul (wie 0039)
drop policy if exists customers_read on public.customers;
create policy customers_read on public.customers for select to authenticated using (company_id = public.my_company() and
  (public.has_module('kunden') or public.has_module('einsatzplanung') or public.has_module('monitoring') or public.has_module('buchhaltung')
   or public.has_module('anfragen') or public.has_module('vertraege') or public.has_module('biozid') or public.has_module('rundgaenge')
   or public.has_module('maengel') or public.has_module('wachbuch') or public.has_module('schluessel') or public.has_module('zaehler')));
drop policy if exists sites_read on public.sites;
create policy sites_read on public.sites for select to authenticated using (company_id = public.my_company() and
  (public.has_module('kunden') or public.has_module('einsatzplanung') or public.has_module('monitoring') or public.has_module('buchhaltung')
   or public.has_module('anfragen') or public.has_module('vertraege') or public.has_module('biozid') or public.has_module('rundgaenge')
   or public.has_module('maengel') or public.has_module('wachbuch') or public.has_module('schluessel') or public.has_module('zaehler')));

-- ---------- 5) Dateien (wie 0039): Fotos der Ablesungen ----------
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
    or exists (select 1 from public.guard_orders x where x.file_path = p)
    or exists (select 1 from public.key_items x where x.photo_path = p)
    or exists (select 1 from public.key_moves x where x.sign_path = p)
    or exists (select 1 from public.meter_readings x where x.photo_path = p))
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
    or exists (select 1 from guard_orders x where x.file_path = p)
    or exists (select 1 from key_items x where x.photo_path = p)
    or exists (select 1 from key_moves x where x.sign_path = p)
    or exists (select 1 from meter_readings x where x.photo_path = p))
$$;
revoke all on function public.file_in_use(text) from public, anon;
grant execute on function public.file_in_use(text) to authenticated;

notify pgrst, 'reload schema';
