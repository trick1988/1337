-- =====================================================================
-- Trick2 · Objektbuch (Raumbuch, Leistungsverzeichnis, Wochenplan, Kalkulation)
-- Nach 0001–0041 im SQL Editor ausführen. Kann mehrfach laufen.
--
-- Für Facility Management und Reinigung: pro Objekt ein Objektbuch mit den Angaben vor Ort (Kontakt, Zutritt, Reinigungszeiten,
-- Entsorgung, Putzraum), dem Raumbuch (Geschoss, Raum, Raumart, Fläche, Bodenbelag) und den Leistungen mit Intervall
-- (z. B. täglich Mo–Fr, 2× pro Woche, 1× pro Monat, 2× pro Jahr). Eine Leistung gilt für einen Raum, für alle Räume einer Raumart
-- oder für das ganze Objekt. Zeit pro Ausführung: feste Minuten und/oder Leistungswert in m² pro Stunde.
-- Stunden pro Monat, Wochenplan und Preis rechnet die App (src/modules/objektbuch/objektbuch.ts).
--
-- Rechte:
--   Zugriff: Objektbücher, Räume, Leistungen und Wochenplan lesen (ohne Preise).
--   Bearbeiten: Objektbücher, Räume und Leistungen erfassen und ändern; Kalkulation (Stundensatz, Zuschlag, Preis) sehen und ändern.
--   Löschen: ganze Objektbücher löschen.
--
-- Das Modul bekommen nur Firmen, die bisher alle Module hatten (wie 0027). Der Superadmin schaltet es sonst frei.
-- =====================================================================

-- ---------- 1) Modul ----------
do $$
declare
  v_total int;
  v_full  uuid[];
begin
  if exists (select 1 from public.modules where key = 'objektbuch') then return; end if;
  select count(*) into v_total from public.modules;
  select coalesce(array_agg(c.id), '{}') into v_full from public.companies c
  where (select count(*) from public.company_modules cm where cm.company_id = c.id) = v_total;
  insert into public.modules (key, label, short_label, sort) values ('objektbuch', 'Objektbuch', 'Objektbuch', 42);
  insert into public.company_modules (company_id, module_key)
  select x, 'objektbuch' from unnest(v_full) x
  on conflict do nothing;
end $$;

-- ---------- 2) Tabellen ----------
create table if not exists public.obj_books (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null default public.my_company() references public.companies(id) on delete cascade,
  title        text not null default 'Unterhaltsreinigung' check (length(btrim(title)) between 2 and 120),
  customer_id  uuid references public.customers(id) on delete set null,
  site_id      uuid references public.sites(id) on delete set null,
  -- Objekt als Text: bleibt lesbar, auch wenn Kunde oder Einsatzort später gelöscht werden
  object_name  text not null default '' check (length(object_name) <= 250),
  -- Angaben vor Ort (für den Arbeitsplan der Mitarbeitenden)
  contact      text not null default '' check (length(contact) <= 500),
  access       text not null default '' check (length(access) <= 1000),
  work_hours   text not null default '' check (length(work_hours) <= 300),
  waste        text not null default '' check (length(waste) <= 1000),
  storage      text not null default '' check (length(storage) <= 500),
  notes        text not null default '' check (length(notes) <= 4000),
  active       boolean not null default true,
  created_by   uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists obj_books_company_idx on public.obj_books (company_id, active);
create index if not exists obj_books_customer_idx on public.obj_books (customer_id);

create table if not exists public.obj_rooms (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null default public.my_company() references public.companies(id) on delete cascade,
  book_id      uuid not null references public.obj_books(id) on delete cascade,
  floor        text not null default '' check (length(floor) <= 40),
  name         text not null check (length(btrim(name)) between 1 and 120),
  kind         text not null default 'buero'
               check (kind in ('buero', 'sitzung', 'empfang', 'korridor', 'treppe', 'lift', 'sanitaer', 'garderobe', 'kueche', 'aufenthalt',
                               'lager', 'technik', 'schule', 'praxis', 'wohnen', 'aussen', 'garage', 'andere')),
  -- Fläche in m² (leer = unbekannt)
  area         numeric check (area is null or (area > 0 and area < 1000000)),
  cover        text not null default '' check (cover in ('', 'teppich', 'elastisch', 'stein', 'holz', 'beton', 'andere')),
  notes        text not null default '' check (length(notes) <= 500),
  sort         integer not null default 0,
  created_at   timestamptz not null default now()
);
create index if not exists obj_rooms_book_idx on public.obj_rooms (book_id, sort);

create table if not exists public.obj_tasks (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null default public.my_company() references public.companies(id) on delete cascade,
  book_id      uuid not null references public.obj_books(id) on delete cascade,
  -- Geltungsbereich: ein Raum, alle Räume einer Raumart oder (beides leer) das ganze Objekt
  room_id      uuid references public.obj_rooms(id) on delete cascade,
  room_kind    text check (room_kind is null or room_kind in ('buero', 'sitzung', 'empfang', 'korridor', 'treppe', 'lift', 'sanitaer', 'garderobe',
                 'kueche', 'aufenthalt', 'lager', 'technik', 'schule', 'praxis', 'wohnen', 'aussen', 'garage', 'andere')),
  title        text not null check (length(btrim(title)) between 2 and 200),
  -- Intervall: times Mal pro Woche/Monat/Quartal/Jahr, alle «every» Perioden; bei «woche» die Wochentage (1 = Montag … 7 = Sonntag)
  freq         text not null default 'woche' check (freq in ('woche', 'monat', 'quartal', 'jahr', 'bedarf')),
  times        integer not null default 1 check (times between 1 and 31),
  every        integer not null default 1 check (every between 1 and 12),
  days         smallint[] not null default '{}',
  -- Zeit pro Ausführung: feste Minuten (bei einer Raumart je Raum) und/oder Leistungswert in m² pro Stunde
  minutes      numeric not null default 0 check (minutes >= 0 and minutes <= 6000),
  perf         numeric check (perf is null or (perf > 0 and perf <= 100000)),
  notes        text not null default '' check (length(notes) <= 500),
  sort         integer not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint obj_tasks_scope check (room_id is null or room_kind is null)
);
create index if not exists obj_tasks_book_idx on public.obj_tasks (book_id, sort);
create index if not exists obj_tasks_room_idx on public.obj_tasks (room_id);

-- Kalkulation: nur wer das Objektbuch bearbeiten darf, sieht sie (Mitarbeitende sehen keine Preise)
create table if not exists public.obj_calc (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null default public.my_company() references public.companies(id) on delete cascade,
  book_id      uuid not null unique references public.obj_books(id) on delete cascade,
  -- Stundensatz in Franken, Zuschlag in Prozent (Verwaltung, Gewinn …), Material und Pauschalen in Franken pro Monat
  rate         numeric not null default 0 check (rate >= 0 and rate <= 1000),
  extra_pct    numeric not null default 0 check (extra_pct >= -50 and extra_pct <= 300),
  material     numeric not null default 0 check (material >= 0 and material <= 1000000),
  notes        text not null default '' check (length(notes) <= 1000),
  updated_by   uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- ---------- 3) Regeln ----------
create or replace function public.obj_books_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_cust text;
  v_site text;
  v_c    uuid;
  v_s    uuid;
  v_cb   uuid;
begin
  if tg_op = 'UPDATE' then
    -- Fremdschlüssel (Kunde, Einsatzort oder Person gelöscht → leer): nur das zulassen
    if pg_trigger_depth() > 1 then
      v_c := new.customer_id; v_s := new.site_id; v_cb := new.created_by;
      new := old;
      new.customer_id := v_c; new.site_id := v_s; new.created_by := v_cb;
      return new;
    end if;
    new.company_id := old.company_id; new.created_by := old.created_by; new.created_at := old.created_at;
    new.object_name := old.object_name;
  else
    new.created_by := auth.uid();
    new.created_at := now();
  end if;
  new.updated_at := now();
  new.title := btrim(new.title);
  new.contact := btrim(new.contact);
  new.access := btrim(new.access);
  new.work_hours := btrim(new.work_hours);
  new.waste := btrim(new.waste);
  new.storage := btrim(new.storage);
  new.notes := btrim(new.notes);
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
drop trigger if exists obj_books_guard on public.obj_books;
create trigger obj_books_guard before insert or update on public.obj_books
  for each row execute function public.obj_books_guard();

-- Raum: Firma vom Objektbuch; das Objektbuch lässt sich nicht wechseln
create or replace function public.obj_rooms_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  b obj_books;
begin
  if tg_op = 'UPDATE' then
    new.book_id := old.book_id; new.company_id := old.company_id; new.created_at := old.created_at;
  end if;
  select * into b from obj_books where id = new.book_id and company_id = public.my_company();
  if not found then raise exception 'Objektbuch nicht gefunden.'; end if;
  new.company_id := b.company_id;
  if tg_op = 'INSERT' then new.created_at := now(); end if;
  new.floor := btrim(new.floor);
  new.name := btrim(new.name);
  new.notes := btrim(new.notes);
  return new;
end $$;
drop trigger if exists obj_rooms_guard on public.obj_rooms;
create trigger obj_rooms_guard before insert or update on public.obj_rooms
  for each row execute function public.obj_rooms_guard();

-- Leistung: Firma vom Objektbuch; der Raum gehört zum selben Objektbuch; Wochentage bereinigen
create or replace function public.obj_tasks_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  b obj_books;
begin
  if tg_op = 'UPDATE' then
    new.book_id := old.book_id; new.company_id := old.company_id; new.created_at := old.created_at;
  end if;
  select * into b from obj_books where id = new.book_id and company_id = public.my_company();
  if not found then raise exception 'Objektbuch nicht gefunden.'; end if;
  new.company_id := b.company_id;
  if tg_op = 'INSERT' then new.created_at := now(); end if;
  new.updated_at := now();
  new.title := btrim(new.title);
  new.notes := btrim(new.notes);
  if new.room_id is not null then
    if not exists (select 1 from obj_rooms r where r.id = new.room_id and r.book_id = new.book_id) then
      raise exception 'Raum nicht gefunden.';
    end if;
    new.room_kind := null;
  end if;
  if new.days is null then new.days := '{}'; end if;
  if exists (select 1 from unnest(new.days) d where d is null or d < 1 or d > 7) then
    raise exception 'Ungültiger Wochentag.';
  end if;
  if new.freq = 'woche' then
    new.days := coalesce((select array_agg(distinct d order by d) from unnest(new.days) d), '{}');
    if cardinality(new.days) > 0 then new.times := cardinality(new.days); end if;
    if new.times > 7 then raise exception 'Höchstens 7 Mal pro Woche.'; end if;
  else
    new.days := '{}';
  end if;
  if new.freq = 'bedarf' then new.times := 1; new.every := 1; end if;
  return new;
end $$;
drop trigger if exists obj_tasks_guard on public.obj_tasks;
create trigger obj_tasks_guard before insert or update on public.obj_tasks
  for each row execute function public.obj_tasks_guard();

-- Kalkulation: Firma vom Objektbuch, wer zuletzt geändert hat
create or replace function public.obj_calc_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  b obj_books;
  v_u uuid;
begin
  if tg_op = 'UPDATE' then
    -- Fremdschlüssel (Person gelöscht → leer): nur das zulassen
    if pg_trigger_depth() > 1 then
      v_u := new.updated_by;
      new := old;
      new.updated_by := v_u;
      return new;
    end if;
    new.book_id := old.book_id; new.company_id := old.company_id; new.created_at := old.created_at;
  end if;
  select * into b from obj_books where id = new.book_id and company_id = public.my_company();
  if not found then raise exception 'Objektbuch nicht gefunden.'; end if;
  new.company_id := b.company_id;
  if tg_op = 'INSERT' then new.created_at := now(); end if;
  new.updated_by := auth.uid();
  new.updated_at := now();
  new.notes := btrim(new.notes);
  return new;
end $$;
drop trigger if exists obj_calc_guard on public.obj_calc;
create trigger obj_calc_guard before insert or update on public.obj_calc
  for each row execute function public.obj_calc_guard();

-- ---------- 4) Zugriff ----------
alter table public.obj_books enable row level security;
alter table public.obj_rooms enable row level security;
alter table public.obj_tasks enable row level security;
alter table public.obj_calc enable row level security;
grant select, insert, update, delete on public.obj_books, public.obj_rooms, public.obj_tasks, public.obj_calc to authenticated;

drop policy if exists obj_books_read on public.obj_books;
create policy obj_books_read on public.obj_books for select to authenticated
  using (company_id = public.my_company() and public.has_module('objektbuch'));
drop policy if exists obj_books_ins on public.obj_books;
create policy obj_books_ins on public.obj_books for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('objektbuch', true));
drop policy if exists obj_books_upd on public.obj_books;
create policy obj_books_upd on public.obj_books for update to authenticated
  using (company_id = public.my_company() and public.has_module('objektbuch', true))
  with check (company_id = public.my_company() and public.has_module('objektbuch', true));
drop policy if exists obj_books_del on public.obj_books;
create policy obj_books_del on public.obj_books for delete to authenticated
  using (company_id = public.my_company() and public.has_module_del('objektbuch'));

-- Räume und Leistungen: lesen mit Zugriff, ändern und entfernen mit «bearbeiten»
drop policy if exists obj_rooms_read on public.obj_rooms;
create policy obj_rooms_read on public.obj_rooms for select to authenticated
  using (company_id = public.my_company() and public.has_module('objektbuch'));
drop policy if exists obj_rooms_write on public.obj_rooms;
create policy obj_rooms_write on public.obj_rooms for all to authenticated
  using (company_id = public.my_company() and public.has_module('objektbuch', true))
  with check (company_id = public.my_company() and public.has_module('objektbuch', true));

drop policy if exists obj_tasks_read on public.obj_tasks;
create policy obj_tasks_read on public.obj_tasks for select to authenticated
  using (company_id = public.my_company() and public.has_module('objektbuch'));
drop policy if exists obj_tasks_write on public.obj_tasks;
create policy obj_tasks_write on public.obj_tasks for all to authenticated
  using (company_id = public.my_company() and public.has_module('objektbuch', true))
  with check (company_id = public.my_company() and public.has_module('objektbuch', true));

-- Kalkulation: nur mit «bearbeiten» (auch lesen)
drop policy if exists obj_calc_all on public.obj_calc;
create policy obj_calc_all on public.obj_calc for all to authenticated
  using (company_id = public.my_company() and public.has_module('objektbuch', true))
  with check (company_id = public.my_company() and public.has_module('objektbuch', true));

-- Wer ein Objektbuch einem Objekt zuordnet, liest Kunden und Einsatzorte auch mit diesem Modul (wie 0041)
drop policy if exists customers_read on public.customers;
create policy customers_read on public.customers for select to authenticated using (company_id = public.my_company() and
  (public.has_module('kunden') or public.has_module('einsatzplanung') or public.has_module('monitoring') or public.has_module('buchhaltung')
   or public.has_module('anfragen') or public.has_module('vertraege') or public.has_module('biozid') or public.has_module('rundgaenge')
   or public.has_module('maengel') or public.has_module('wachbuch') or public.has_module('schluessel') or public.has_module('zaehler')
   or public.has_module('objektbuch')));
drop policy if exists sites_read on public.sites;
create policy sites_read on public.sites for select to authenticated using (company_id = public.my_company() and
  (public.has_module('kunden') or public.has_module('einsatzplanung') or public.has_module('monitoring') or public.has_module('buchhaltung')
   or public.has_module('anfragen') or public.has_module('vertraege') or public.has_module('biozid') or public.has_module('rundgaenge')
   or public.has_module('maengel') or public.has_module('wachbuch') or public.has_module('schluessel') or public.has_module('zaehler')
   or public.has_module('objektbuch')));
