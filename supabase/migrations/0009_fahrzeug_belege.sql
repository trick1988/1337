-- =====================================================================
-- Trick2 · Tankbelege und Quittungen bei den Fahrzeugen
-- Nach 0001–0008 im SQL Editor ausführen. Kann mehrfach laufen.
--
--   vehicle_receipts    Tankkarten-Belege und Quittungen als Foto oder PDF, mit Datum, Kilometerstand und Betrag.
--                       Jede Person mit Zugriff auf «Fahrzeuge» lädt eigene Belege hoch und sieht ihre eigenen.
--   profiles.fleet_all  Vom Admin berechtigte Person sieht die Belege aller Mitarbeitenden (Admins immer).
--
-- Die Bilder liegen im persönlichen Ordner der Person (<firma>/personal/<person>/…).
-- Wer alle Belege sehen darf, liest genau diese Dateien über eine eigene Regel, sonst keine persönlichen Dateien.
-- Der Kilometerstand eines Belegs erhöht den Kilometerstand des Fahrzeugs (nie tiefer).
-- =====================================================================

-- ---------- Wer sieht alle Belege? ----------
alter table public.profiles add column if not exists fleet_all boolean not null default false;

create or replace function public.can_fleet_all() returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_module('fahrzeuge')
    and exists (select 1 from profiles where id = auth.uid() and active and (role = 'admin' or fleet_all))
$$;
grant execute on function public.can_fleet_all() to authenticated;

-- ---------- Belege ----------
create table if not exists public.vehicle_receipts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  vehicle_id uuid references public.vehicles(id) on delete set null,
  plate text not null default '' check (length(plate) <= 40),   -- Kennzeichen beim Erfassen (bleibt, wenn das Fahrzeug gelöscht wird)
  profile_id uuid default auth.uid() references public.profiles(id) on delete set null,
  kind text not null default 'tankkarte' check (kind in ('tankkarte','tanken','quittung')), -- Tankkarte, selbst bezahlt getankt, andere Quittung
  date date not null,
  km int not null check (km between 0 and 3000000),
  amount numeric check (amount is null or amount between 0 and 100000),
  note text check (note is null or length(note) <= 300),
  file_path text not null check (length(file_path) <= 300),
  file_name text check (file_name is null or length(file_name) <= 200),
  created_at timestamptz not null default now()
);
create index if not exists vehicle_receipts_vehicle_idx on public.vehicle_receipts (vehicle_id, date);
create index if not exists vehicle_receipts_company_idx on public.vehicle_receipts (company_id, date);
create index if not exists vehicle_receipts_file_idx on public.vehicle_receipts (file_path);

create or replace function public.vehicle_receipts_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_plate text;
begin
  if tg_op = 'UPDATE' then
    new.company_id := old.company_id; new.profile_id := old.profile_id; new.file_path := old.file_path; new.created_at := old.created_at;
    if new.vehicle_id is not distinct from old.vehicle_id then new.plate := old.plate; end if;
  else
    -- Immer der eigene Beleg (die Service-Rolle gibt die Person selbst an)
    if auth.uid() is not null then new.profile_id := auth.uid(); end if;
    if new.profile_id is null or not public.person_in(new.company_id, new.profile_id) then
      raise exception 'Diese Person gehört nicht zur Firma.';
    end if;
    -- Nur eine Datei aus dem persönlichen Ordner dieser Person
    if new.file_path not like new.company_id::text || '/personal/' || new.profile_id::text || '/%' or new.file_path like '%..%' then
      raise exception 'Ungültige Datei.';
    end if;
  end if;
  if new.vehicle_id is not null and (tg_op = 'INSERT' or new.vehicle_id is distinct from old.vehicle_id) then
    select plate into v_plate from vehicles where id = new.vehicle_id and company_id = new.company_id;
    if v_plate is null then raise exception 'Fahrzeug nicht gefunden.'; end if;
    new.plate := v_plate;
  elsif new.vehicle_id is null and tg_op = 'INSERT' then
    raise exception 'Bitte ein Fahrzeug wählen.';
  end if;
  if new.date < date '2000-01-01' or new.date > current_date + 1 then raise exception 'Bitte das Datum prüfen.'; end if;
  new.note := nullif(btrim(new.note), '');
  return new;
end $$;
drop trigger if exists vehicle_receipts_guard on public.vehicle_receipts;
create trigger vehicle_receipts_guard before insert or update on public.vehicle_receipts
  for each row execute function public.vehicle_receipts_guard();

-- Kilometerstand des Fahrzeugs nachführen (auch für Personen ohne «bearbeiten»)
create or replace function public.vehicle_receipts_km() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.vehicle_id is not null then
    update vehicles set km = new.km where id = new.vehicle_id and company_id = new.company_id and (km is null or km < new.km);
  end if;
  return new;
end $$;
drop trigger if exists vehicle_receipts_km on public.vehicle_receipts;
create trigger vehicle_receipts_km after insert or update of km, vehicle_id on public.vehicle_receipts
  for each row execute function public.vehicle_receipts_km();

-- ---------- Zugriff ----------
alter table public.vehicle_receipts enable row level security;
grant select, insert, update, delete on public.vehicle_receipts to authenticated;

drop policy if exists vreceipts_read on public.vehicle_receipts;
drop policy if exists vreceipts_ins on public.vehicle_receipts;
drop policy if exists vreceipts_upd on public.vehicle_receipts;
drop policy if exists vreceipts_del on public.vehicle_receipts;
create policy vreceipts_read on public.vehicle_receipts for select to authenticated
  using (company_id = my_company() and has_module('fahrzeuge') and (profile_id = auth.uid() or can_fleet_all()));
create policy vreceipts_ins on public.vehicle_receipts for insert to authenticated
  with check (company_id = my_company() and has_module('fahrzeuge') and profile_id = auth.uid());
-- Ändern und löschen: die Person selbst oder ein Admin (wer alle sehen darf, sieht nur)
create policy vreceipts_upd on public.vehicle_receipts for update to authenticated
  using (company_id = my_company() and has_module('fahrzeuge') and (profile_id = auth.uid() or is_company_admin(company_id)))
  with check (company_id = my_company());
create policy vreceipts_del on public.vehicle_receipts for delete to authenticated
  using (company_id = my_company() and has_module('fahrzeuge') and (profile_id = auth.uid() or is_company_admin(company_id)));

-- Belegbilder: lesen, wer alle Belege sehen darf; löschen (beim Entfernen des Belegs) ein Admin
create or replace function public.receipt_file_ok(p text, need_admin boolean default false) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from vehicle_receipts r
    where r.file_path = p and r.company_id = public.my_company()
      and (case when need_admin then public.is_company_admin(r.company_id) else public.can_fleet_all() end)
  )
$$;
grant execute on function public.receipt_file_ok(text, boolean) to authenticated;

drop policy if exists files_read_receipts on storage.objects;
create policy files_read_receipts on storage.objects for select to authenticated using (
  bucket_id = 'files' and (storage.foldername(name))[1] = public.my_company()::text and public.receipt_file_ok(name));
drop policy if exists files_delete_receipts on storage.objects;
create policy files_delete_receipts on storage.objects for delete to authenticated using (
  bucket_id = 'files' and (storage.foldername(name))[1] = public.my_company()::text and public.receipt_file_ok(name, true));

-- ---------- Protokoll: auch die Sonderrechte «Löhne verwalten» und «Alle Fahrzeugbelege sehen» ----------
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
  end if;
  return new;
end $$;
