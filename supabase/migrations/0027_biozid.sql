-- =====================================================================
-- Trick2 · Biozid-Nachweis und Fachbewilligungen
-- Nach 0001–0026 im SQL Editor ausführen. Kann mehrfach laufen.
--
-- Neues Modul «Biozid-Nachweis» (biozid):
--   Mittel            Biozidprodukte mit Zulassungsnummer, Wirkstoff, Produktart und Sicherheitsdatenblatt.
--                     Optional mit einem Artikel im Lager verknüpft: dann bucht jeder Einsatz die Menge
--                     automatisch aus dem Lager aus (und beim Löschen wieder zurück).
--   Einsätze          Welches Mittel, wie viel, wann, wo (Kunde, Einsatzort, Einsatzstelle), gegen welchen
--                     Schädling und von wem. Mittel, Zulassungsnummer, Ort und Anwender/in werden beim Erfassen
--                     festgehalten, damit der Nachweis auch nach dem Löschen eines Mittels oder Kunden stimmt.
--   Fachbewilligungen Fachbewilligungen, Schulungen und Ausweise der Mitarbeitenden mit Ablaufdatum.
--
-- Rechte:
--   Zugriff           Mittel und Einsätze der Firma sehen, eigene Einsätze erfassen, eigene Bewilligungen pflegen;
--                     dazu Kunden und Einsatzorte lesen (zum Auswählen beim Erfassen).
--                     Eigene Einsätze lassen sich am selben Tag (24 Stunden) wieder löschen, z. B. bei einem Tippfehler.
--   bearbeiten        Mittel pflegen, Einsätze aller erfassen und ändern, Bewilligungen aller sehen und pflegen.
--   löschen           Mittel, Einsätze und Bewilligungen anderer löschen.
-- Wie alle Module gilt auch dieses nur, wenn der Superadmin es der Firma freigeschaltet hat (0024, 0025).
--
-- Das Modul bekommen nur Firmen, die bisher alle Module hatten. Firmen mit einzelnen Modulen (Abo, z. B. nur
-- Zeiterfassung) erhalten es nicht von selbst; der Superadmin schaltet es bei Bedarf frei.
-- =====================================================================

-- ---------- 1) Modul ----------
do $$
declare
  v_total int;
  v_full  uuid[];
begin
  if exists (select 1 from public.modules where key = 'biozid') then return; end if;
  select count(*) into v_total from public.modules;
  select coalesce(array_agg(c.id), '{}') into v_full from public.companies c
  where (select count(*) from public.company_modules cm where cm.company_id = c.id) = v_total;
  insert into public.modules (key, label, short_label, sort) values ('biozid', 'Biozid-Nachweis', 'Biozid', 25);
  insert into public.company_modules (company_id, module_key)
  select x, 'biozid' from unnest(v_full) x
  on conflict do nothing;
end $$;

-- ---------- 2) Tabellen ----------
create table if not exists public.biocides (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null default public.my_company() references public.companies(id) on delete cascade,
  name             text not null check (length(btrim(name)) between 1 and 120),
  approval_no      text check (approval_no is null or length(approval_no) <= 40),             -- Zulassungsnummer (z. B. CHZB1234)
  active_substance text check (active_substance is null or length(active_substance) <= 200),  -- Wirkstoff und Gehalt
  product_type     text check (product_type is null or length(product_type) <= 80),          -- Produktart (z. B. PT14 Rodentizide)
  unit             text not null default 'g' check (length(btrim(unit)) between 1 and 20),
  stock_item_id    uuid references public.stock_items(id) on delete set null,                -- Artikel im Lager (Menge wird mitgebucht)
  sds_path         text check (sds_path is null or length(sds_path) <= 300),                 -- Sicherheitsdatenblatt
  sds_name         text check (sds_name is null or length(sds_name) <= 200),
  sds_date         date,                                                                      -- Stand des Sicherheitsdatenblatts
  notes            text check (notes is null or length(notes) <= 500),
  active           boolean not null default true,
  created_at       timestamptz not null default now()
);
create unique index if not exists biocides_name_uq on public.biocides (company_id, lower(btrim(name)));

create table if not exists public.biocide_uses (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null default public.my_company() references public.companies(id) on delete cascade,
  date             date not null default current_date,
  biocide_id       uuid references public.biocides(id) on delete set null,
  product          text not null default '' check (length(product) <= 120),                  -- beim Erfassen festgehalten
  approval_no      text check (approval_no is null or length(approval_no) <= 40),
  active_substance text check (active_substance is null or length(active_substance) <= 200),
  qty              numeric not null check (qty > 0 and qty <= 1000000),
  unit             text not null default '' check (length(unit) <= 20),
  job_id           uuid references public.jobs(id) on delete set null,
  customer_id      uuid references public.customers(id) on delete set null,
  site_id          uuid references public.sites(id) on delete set null,
  place            text check (place is null or length(place) <= 300),                       -- Kunde und Einsatzort beim Erfassen
  location         text check (location is null or length(location) <= 200),                -- Einsatzstelle (z. B. Küche, Köderstation 3)
  pest             text check (pest is null or length(pest) <= 100),                         -- Zielorganismus (z. B. Hausmaus)
  method           text check (method is null or length(method) <= 100),                     -- Ausbringung (z. B. Köderstation, Gel)
  profile_id       uuid references public.profiles(id) on delete set null,                   -- Anwender/in
  applicator       text check (applicator is null or length(applicator) <= 120),             -- Name beim Erfassen
  note             text check (note is null or length(note) <= 300),
  stock_move_id    uuid references public.stock_moves(id) on delete set null,
  created_by       uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at       timestamptz not null default now()
);
create index if not exists biocide_uses_date_idx on public.biocide_uses (company_id, date);
create index if not exists biocide_uses_customer_idx on public.biocide_uses (customer_id, date);
create index if not exists biocide_uses_job_idx on public.biocide_uses (job_id);
create index if not exists biocide_uses_biocide_idx on public.biocide_uses (biocide_id);

create table if not exists public.qualifications (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null default public.my_company() references public.companies(id) on delete cascade,
  profile_id  uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  kind        text not null default 'fachbewilligung' check (kind in ('fachbewilligung', 'schulung', 'ausweis', 'andere')),
  title       text not null check (length(btrim(title)) between 1 and 150),
  number      text check (number is null or length(number) <= 60),                           -- Nummer der Bewilligung oder des Ausweises
  issued_on   date,
  valid_until date,
  file_path   text check (file_path is null or length(file_path) <= 300),
  file_name   text check (file_name is null or length(file_name) <= 200),
  note        text check (note is null or length(note) <= 300),
  created_at  timestamptz not null default now(),
  check (valid_until is null or issued_on is null or valid_until >= issued_on)
);
create index if not exists qualifications_profile_idx on public.qualifications (profile_id, valid_until);
create index if not exists qualifications_company_idx on public.qualifications (company_id, valid_until);

-- ---------- 3) Prüfungen ----------
-- Datei im Ordner der eigenen Firma (wie bei den anderen Dateien)
create or replace function public.file_in_company(c uuid, p text) returns boolean
language sql immutable as $$
  select p is null or (p like c::text || '/%' and p not like '%..%')
$$;

create or replace function public.biocides_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_unit text;
begin
  if tg_op = 'UPDATE' then new.company_id := old.company_id; new.created_at := old.created_at; end if;
  new.name := btrim(new.name);
  new.unit := btrim(new.unit);
  new.approval_no := nullif(upper(btrim(new.approval_no)), '');
  new.active_substance := nullif(btrim(new.active_substance), '');
  new.product_type := nullif(btrim(new.product_type), '');
  new.notes := nullif(btrim(new.notes), '');
  if new.stock_item_id is not null then
    select unit into v_unit from stock_items where id = new.stock_item_id and company_id = new.company_id;
    if v_unit is null then raise exception 'Lagerartikel nicht gefunden.'; end if;
    new.unit := v_unit;  -- gleiche Einheit wie im Lager, damit die Buchung stimmt
  end if;
  if not public.file_in_company(new.company_id, new.sds_path) then raise exception 'Ungültige Datei.'; end if;
  if new.sds_path is null then new.sds_name := null; new.sds_date := null; end if;
  if new.sds_date is not null and (new.sds_date < date '1990-01-01' or new.sds_date > current_date + 1) then
    raise exception 'Bitte das Datum des Sicherheitsdatenblatts prüfen.';
  end if;
  return new;
end $$;
drop trigger if exists biocides_guard on public.biocides;
create trigger biocides_guard before insert or update on public.biocides for each row execute function public.biocides_guard();

-- Lagerbuchung zu einem Einsatz (nur mit verknüpftem Artikel und gebuchtem Modul «Lager»); gibt die Buchung zurück
create or replace function public.biocide_book(p_company uuid, p_biocide uuid, p_qty numeric, p_job uuid, p_note text, p_profile uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_item uuid; v_move uuid;
begin
  select b.stock_item_id into v_item from biocides b where b.id = p_biocide and b.company_id = p_company;
  if v_item is null or not exists (select 1 from company_modules where company_id = p_company and module_key = 'lager') then return null; end if;
  insert into stock_moves (company_id, item_id, qty, job_id, note, profile_id)
  values (p_company, v_item, -p_qty, p_job, left(p_note, 300), p_profile)
  returning id into v_move;
  return v_move;
end $$;

-- Gegenbuchung (Einsatz geändert oder gelöscht)
create or replace function public.biocide_unbook(p_move uuid, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare m record;
begin
  if p_move is null then return; end if;
  select * into m from stock_moves where id = p_move;
  if m.id is null or not exists (select 1 from stock_items where id = m.item_id) or not exists (select 1 from companies where id = m.company_id) then return; end if;
  insert into stock_moves (company_id, item_id, qty, job_id, note, profile_id)
  values (m.company_id, m.item_id, -m.qty, m.job_id, left(p_note, 300), coalesce(auth.uid(), m.profile_id));
end $$;

create or replace function public.biocide_uses_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  b    record;
  v_cu uuid;
  v_si uuid;
  v_cn text;
  v_sn text;
  v_note text;
begin
  if tg_op = 'UPDATE' then
    new.company_id := old.company_id; new.created_at := old.created_at;
    -- Verweise nicht von Hand ändern; leer werden dürfen sie nur, wenn der Datensatz dahinter gelöscht wurde
    if new.created_by is distinct from old.created_by and (new.created_by is not null or exists (select 1 from profiles where id = old.created_by)) then
      new.created_by := old.created_by;
    end if;
    if new.stock_move_id is distinct from old.stock_move_id and (new.stock_move_id is not null or exists (select 1 from stock_moves where id = old.stock_move_id)) then
      new.stock_move_id := old.stock_move_id;
    end if;
  else
    if auth.uid() is not null then new.created_by := auth.uid(); end if;
    new.profile_id := coalesce(new.profile_id, auth.uid());
    new.stock_move_id := null;
    if new.biocide_id is null then raise exception 'Bitte ein Mittel wählen.'; end if;
  end if;

  -- Mittel: Name, Zulassung, Wirkstoff und Einheit festhalten (bleiben, wenn das Mittel später gelöscht wird)
  if new.biocide_id is not null and (tg_op = 'INSERT' or new.biocide_id is distinct from old.biocide_id) then
    select * into b from biocides where id = new.biocide_id and company_id = new.company_id;
    if b.id is null then raise exception 'Mittel nicht gefunden.'; end if;
    new.product := b.name; new.approval_no := b.approval_no; new.active_substance := b.active_substance; new.unit := b.unit;
  elsif tg_op = 'UPDATE' then
    new.product := old.product; new.approval_no := old.approval_no; new.active_substance := old.active_substance; new.unit := old.unit;
  end if;

  -- Auftrag: Kunde und Einsatzort übernehmen
  if new.job_id is not null and (tg_op = 'INSERT' or new.job_id is distinct from old.job_id) then
    select customer_id, site_id into v_cu, v_si from jobs where id = new.job_id and company_id = new.company_id;
    if not found then raise exception 'Auftrag nicht gefunden.'; end if;
    new.customer_id := coalesce(new.customer_id, v_cu);
    new.site_id := coalesce(new.site_id, v_si);
  end if;
  if new.site_id is not null and (tg_op = 'INSERT' or new.site_id is distinct from old.site_id) then
    select customer_id into v_cu from sites where id = new.site_id and company_id = new.company_id;
    if v_cu is null then raise exception 'Einsatzort nicht gefunden.'; end if;
    if new.customer_id is null then new.customer_id := v_cu;
    elsif new.customer_id <> v_cu then raise exception 'Der Einsatzort gehört nicht zu diesem Kunden.'; end if;
  elsif new.site_id is not null and new.customer_id is not null and new.customer_id is distinct from old.customer_id then
    if exists (select 1 from sites where id = new.site_id and customer_id <> new.customer_id) then
      raise exception 'Der Einsatzort gehört nicht zu diesem Kunden.';
    end if;
  end if;
  if new.customer_id is not null and (tg_op = 'INSERT' or new.customer_id is distinct from old.customer_id) then
    if not exists (select 1 from customers where id = new.customer_id and company_id = new.company_id) then raise exception 'Kunde nicht gefunden.'; end if;
  end if;
  -- Ort festhalten (Kunde, Einsatzort mit Adresse), solange beides vorhanden ist
  if new.customer_id is not null and (tg_op = 'INSERT' or new.customer_id is distinct from old.customer_id or new.site_id is distinct from old.site_id) then
    select name into v_cn from customers where id = new.customer_id;
    select concat_ws(', ', nullif(s.name, s.street), s.street, nullif(btrim(concat_ws(' ', s.zip, s.city)), '')) into v_sn from sites s where s.id = new.site_id;
    new.place := left(concat_ws(', ', v_cn, nullif(v_sn, '')), 300);
  elsif tg_op = 'UPDATE' then
    new.place := old.place;
  end if;

  -- Anwender/in
  if new.profile_id is not null and (tg_op = 'INSERT' or new.profile_id is distinct from old.profile_id) then
    if not public.person_in(new.company_id, new.profile_id) then raise exception 'Diese Person gehört nicht zur Firma.'; end if;
    select full_name into new.applicator from profiles where id = new.profile_id;
  elsif tg_op = 'UPDATE' then
    new.applicator := old.applicator;
  end if;

  new.location := nullif(btrim(new.location), '');
  new.pest := nullif(btrim(new.pest), '');
  new.method := nullif(btrim(new.method), '');
  new.note := nullif(btrim(new.note), '');
  if tg_op = 'INSERT' and new.customer_id is null and new.location is null then
    raise exception 'Bitte einen Kunden oder die Einsatzstelle angeben.';
  end if;
  if new.date < date '2000-01-01' or new.date > current_date + 1 then raise exception 'Bitte das Datum prüfen.'; end if;

  -- Lager: Menge aus- bzw. umbuchen
  v_note := 'Biozid-Nachweis' || coalesce(': ' || new.location, '');
  if tg_op = 'INSERT' then
    new.stock_move_id := public.biocide_book(new.company_id, new.biocide_id, new.qty, new.job_id, v_note, coalesce(auth.uid(), new.profile_id));
  elsif new.qty is distinct from old.qty or (new.biocide_id is not null and new.biocide_id is distinct from old.biocide_id) then
    perform public.biocide_unbook(old.stock_move_id, 'Korrektur Biozid-Nachweis');
    new.stock_move_id := public.biocide_book(new.company_id, new.biocide_id, new.qty, new.job_id, v_note, coalesce(auth.uid(), new.profile_id));
  elsif new.job_id is distinct from old.job_id and old.stock_move_id is not null then
    update stock_moves set job_id = new.job_id where id = old.stock_move_id;
  end if;
  return new;
end $$;
drop trigger if exists biocide_uses_guard on public.biocide_uses;
create trigger biocide_uses_guard before insert or update on public.biocide_uses for each row execute function public.biocide_uses_guard();

-- Gelöschter Einsatz: Menge ins Lager zurückbuchen
create or replace function public.biocide_uses_undo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.biocide_unbook(old.stock_move_id, 'Storno Biozid-Nachweis');
  return old;
end $$;
drop trigger if exists biocide_uses_undo on public.biocide_uses;
create trigger biocide_uses_undo before delete on public.biocide_uses for each row execute function public.biocide_uses_undo();

create or replace function public.qualifications_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    new.company_id := old.company_id; new.profile_id := old.profile_id; new.created_at := old.created_at;
  else
    new.profile_id := coalesce(new.profile_id, auth.uid());
    if not public.person_in(new.company_id, new.profile_id) then raise exception 'Diese Person gehört nicht zur Firma.'; end if;
  end if;
  new.title := btrim(new.title);
  new.number := nullif(btrim(new.number), '');
  new.note := nullif(btrim(new.note), '');
  if not public.file_in_company(new.company_id, new.file_path) then raise exception 'Ungültige Datei.'; end if;
  if new.file_path is null then new.file_name := null; end if;
  if new.issued_on is not null and (new.issued_on < date '1950-01-01' or new.issued_on > current_date + 1) then raise exception 'Bitte das Ausstellungsdatum prüfen.'; end if;
  if new.valid_until is not null and new.valid_until < date '1950-01-01' then raise exception 'Bitte das Ablaufdatum prüfen.'; end if;
  return new;
end $$;
drop trigger if exists qualifications_guard on public.qualifications;
create trigger qualifications_guard before insert or update on public.qualifications for each row execute function public.qualifications_guard();

do $$
declare f text;
begin
  foreach f in array array['biocides_guard()', 'biocide_uses_guard()', 'biocide_uses_undo()', 'qualifications_guard()',
                           'biocide_book(uuid, uuid, numeric, uuid, text, uuid)', 'biocide_unbook(uuid, text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
end $$;

-- ---------- 4) Regeln ----------
alter table public.biocides enable row level security;
alter table public.biocide_uses enable row level security;
alter table public.qualifications enable row level security;
grant select, insert, update, delete on public.biocides, public.biocide_uses, public.qualifications to authenticated;

drop policy if exists biocides_read on public.biocides;
create policy biocides_read on public.biocides for select to authenticated
  using (company_id = public.my_company() and public.has_module('biozid'));
drop policy if exists biocides_ins on public.biocides;
create policy biocides_ins on public.biocides for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('biozid', true));
drop policy if exists biocides_upd on public.biocides;
create policy biocides_upd on public.biocides for update to authenticated
  using (company_id = public.my_company() and public.has_module('biozid', true))
  with check (company_id = public.my_company() and public.has_module('biozid', true));
drop policy if exists biocides_del on public.biocides;
create policy biocides_del on public.biocides for delete to authenticated
  using (company_id = public.my_company() and public.has_module_del('biozid'));

drop policy if exists buses_read on public.biocide_uses;
create policy buses_read on public.biocide_uses for select to authenticated
  using (company_id = public.my_company() and public.has_module('biozid'));
drop policy if exists buses_ins on public.biocide_uses;
create policy buses_ins on public.biocide_uses for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('biozid')
              and (profile_id = auth.uid() or public.has_module('biozid', true)));
drop policy if exists buses_upd on public.biocide_uses;
create policy buses_upd on public.biocide_uses for update to authenticated
  using (company_id = public.my_company() and public.has_module('biozid', true))
  with check (company_id = public.my_company() and public.has_module('biozid', true));
drop policy if exists buses_del on public.biocide_uses;
create policy buses_del on public.biocide_uses for delete to authenticated
  using (company_id = public.my_company() and (public.has_module_del('biozid')
         or (public.has_module('biozid') and created_by = auth.uid() and created_at > now() - interval '1 day')));

drop policy if exists quals_read on public.qualifications;
create policy quals_read on public.qualifications for select to authenticated
  using (company_id = public.my_company() and public.has_module('biozid')
         and (profile_id = auth.uid() or public.has_module('biozid', true)));
drop policy if exists quals_ins on public.qualifications;
create policy quals_ins on public.qualifications for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('biozid')
              and (profile_id = auth.uid() or public.has_module('biozid', true)));
drop policy if exists quals_upd on public.qualifications;
create policy quals_upd on public.qualifications for update to authenticated
  using (company_id = public.my_company() and public.has_module('biozid')
         and (profile_id = auth.uid() or public.has_module('biozid', true)))
  with check (company_id = public.my_company() and public.has_module('biozid')
              and (profile_id = auth.uid() or public.has_module('biozid', true)));
drop policy if exists quals_del on public.qualifications;
create policy quals_del on public.qualifications for delete to authenticated
  using (company_id = public.my_company() and public.has_module('biozid')
         and (profile_id = auth.uid() or public.has_module_del('biozid')));

-- Wer Einsätze erfasst, wählt den Kunden und den Einsatzort: Kunden und Einsatzorte lesen auch mit diesem Modul (wie 0014)
drop policy if exists customers_read on public.customers;
create policy customers_read on public.customers for select to authenticated using (company_id = public.my_company() and
  (public.has_module('kunden') or public.has_module('einsatzplanung') or public.has_module('monitoring') or public.has_module('buchhaltung')
   or public.has_module('anfragen') or public.has_module('vertraege') or public.has_module('biozid')));
drop policy if exists sites_read on public.sites;
create policy sites_read on public.sites for select to authenticated using (company_id = public.my_company() and
  (public.has_module('kunden') or public.has_module('einsatzplanung') or public.has_module('monitoring') or public.has_module('buchhaltung')
   or public.has_module('anfragen') or public.has_module('vertraege') or public.has_module('biozid')));

-- ---------- 5) Dateien (wie 0026): Sicherheitsdatenblätter und Bewilligungen dazu ----------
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
    or exists (select 1 from public.qualifications x where x.file_path = p))
$$;
revoke all on function public.file_visible(text) from public, anon;
grant execute on function public.file_visible(text) to authenticated;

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
    or exists (select 1 from qualifications x where x.file_path = p))
$$;
revoke all on function public.file_in_use(text) from public, anon;
grant execute on function public.file_in_use(text) to authenticated;
