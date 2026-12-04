-- =====================================================================
-- Trick2 · Etappe 2 · Grundgerüst
-- Firmen (Mandanten), Lizenzen, Mitarbeiter, Rechte pro Modul, Superadmin
-- Läuft im Supabase SQL-Editor (Gratis-Stufe). Idempotent nicht garantiert:
-- auf einem leeren Projekt einmal ausführen.
-- =====================================================================


-- ---------- Typen ----------
create type public.app_role as enum ('superadmin', 'admin', 'mitarbeiter');
create type public.company_status as enum ('test', 'aktiv', 'gesperrt');

-- ---------- Module (Katalog, vom Superadmin gepflegt) ----------
create table public.modules (
  key         text primary key,
  label       text not null,
  short_label text not null,
  sort        int  not null
);

insert into public.modules (key, label, short_label, sort) values
  ('einsatzplanung',     'Einsatzplanung',           'Einsatzplanung',  10),
  ('monitoring',         'Monitoringpläne & Karten', 'Monitoring',      20),
  ('kunden',             'Kunden',                   'Kunden',          30),
  ('zeiterfassung',      'Zeiterfassung',            'Zeiterfassung',   40),
  ('lager',              'Lagerverwaltung',          'Lager',           50),
  ('fahrzeuge',          'Fahrzeugverwaltung',       'Fahrzeuge',       60),
  ('maschinen',          'Maschinenverwaltung',      'Maschinen',       70),
  ('nachrichten',        'Interne Nachrichten',      'Nachrichten',     80),
  ('mitarbeiterbereich', 'Mitarbeiterbereich',       'Meine Dokumente', 90),
  ('buchhaltung',        'Buchhaltung',              'Buchhaltung',    100);

-- ---------- Firmen ----------
create table public.companies (
  id                 uuid primary key default gen_random_uuid(),
  name               text not null,
  branch             text,
  address            text,
  status             public.company_status not null default 'test',
  license_count      int  not null default 1 check (license_count >= 0),
  price_per_license  numeric(10,2) not null default 40.00,
  subscription_until date,
  created_at         timestamptz not null default now()
);

-- Welche Module eine Firma gebucht hat (Superadmin schaltet frei)
create table public.company_modules (
  company_id uuid not null references public.companies(id) on delete cascade,
  module_key text not null references public.modules(key) on delete cascade,
  primary key (company_id, module_key)
);

-- ---------- Benutzerprofile (1:1 zu auth.users) ----------
create table public.profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  company_id uuid references public.companies(id) on delete cascade,
  role       public.app_role not null default 'mitarbeiter',
  full_name  text not null,
  email      text not null,
  job_title  text,
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  constraint company_required check (role = 'superadmin' or company_id is not null)
);
create index profiles_company_idx on public.profiles(company_id);

-- ---------- Rechte pro Modul ----------
-- Zeile vorhanden = Zugriff (sehen). can_edit = darf bearbeiten.
-- Admins brauchen keine Zeilen: sie haben alle gebuchten Module.
create table public.permissions (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  module_key text not null references public.modules(key) on delete cascade,
  can_edit   boolean not null default false,
  primary key (profile_id, module_key)
);

-- ---------- Protokoll ----------
create table public.audit_log (
  id         bigint generated always as identity primary key,
  company_id uuid references public.companies(id) on delete set null,
  actor_id   uuid,
  actor_name text,
  action     text not null,
  created_at timestamptz not null default now()
);
create index audit_company_idx on public.audit_log(company_id, created_at desc);

-- =====================================================================
-- Hilfsfunktionen (security definer: umgehen RLS, nur lesend)
-- =====================================================================
create or replace function public.my_role() returns public.app_role
language sql stable security definer set search_path = public as $$
  select role from profiles where id = auth.uid() and active
$$;

create or replace function public.is_superadmin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role = 'superadmin' from profiles where id = auth.uid() and active), false)
$$;

-- Firma des angemeldeten Benutzers, egal welcher Status (zum Anzeigen "gesperrt")
create or replace function public.my_company_any() returns uuid
language sql stable security definer set search_path = public as $$
  select company_id from profiles where id = auth.uid()
$$;

-- Firma des angemeldeten Benutzers, nur wenn Benutzer aktiv und Firma nicht gesperrt
create or replace function public.my_company() returns uuid
language sql stable security definer set search_path = public as $$
  select p.company_id from profiles p join companies c on c.id = p.company_id
  where p.id = auth.uid() and p.active and c.status <> 'gesperrt'
$$;

create or replace function public.is_company_admin(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from profiles p join companies co on co.id = p.company_id
    where p.id = auth.uid() and p.role = 'admin' and p.active
      and p.company_id = c and co.status <> 'gesperrt'
  )
$$;

create or replace function public.actor_name() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select full_name from profiles where id = auth.uid()), 'System')
$$;

-- =====================================================================
-- Regeln, die immer gelten (Trigger)
-- =====================================================================

-- 1) Nie mehr aktive Benutzer als Lizenzen
create or replace function public.enforce_license() returns trigger
language plpgsql security definer set search_path = public as $$
declare used int; lic int;
begin
  if new.role = 'superadmin' or not new.active then return new; end if;
  if tg_op = 'UPDATE' and old.active and old.company_id = new.company_id then return new; end if;
  select count(*) into used from profiles
    where company_id = new.company_id and active and role <> 'superadmin' and id <> new.id;
  select license_count into lic from companies where id = new.company_id;
  if used + 1 > coalesce(lic, 0) then
    raise exception 'Keine freie Lizenz: % von % Lizenzen sind vergeben.', used, lic
      using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger profiles_license before insert or update on public.profiles
  for each row execute function public.enforce_license();

-- 2) Nur der Superadmin darf Rollen "superadmin" vergeben oder Firmen wechseln
create or replace function public.guard_profile() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.is_superadmin() then return new; end if; -- Service-Rolle / Superadmin
  if new.role = 'superadmin' then raise exception 'Nicht erlaubt.'; end if;
  if tg_op = 'UPDATE' then
    if new.id <> old.id then raise exception 'Nicht erlaubt.'; end if;
    if new.company_id is distinct from old.company_id then raise exception 'Firma kann nicht gewechselt werden.'; end if;
    if new.id = auth.uid() and (new.role <> old.role or not new.active) then
      raise exception 'Sie können Ihre eigene Rolle nicht ändern oder sich selbst deaktivieren.';
    end if;
    if new.email <> old.email then raise exception 'Die Login-E-Mail ändert nur der Support.'; end if;
  end if;
  return new;
end $$;
create trigger profiles_guard before insert or update on public.profiles
  for each row execute function public.guard_profile();

-- 3) Lizenzen nie unter die Zahl aktiver Benutzer senken
create or replace function public.guard_company() returns trigger
language plpgsql security definer set search_path = public as $$
declare used int;
begin
  select count(*) into used from profiles where company_id = new.id and active and role <> 'superadmin';
  if new.license_count < used then
    raise exception 'Es sind % Benutzer aktiv. Bitte zuerst Benutzer deaktivieren.', used;
  end if;
  return new;
end $$;
create trigger companies_guard before update of license_count on public.companies
  for each row execute function public.guard_company();

-- 4) Rechte nur für gebuchte Module
create or replace function public.guard_permission() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (
    select 1 from company_modules cm join profiles p on p.company_id = cm.company_id
    where p.id = new.profile_id and cm.module_key = new.module_key
  ) then
    raise exception 'Dieses Modul ist für die Firma nicht freigeschaltet.';
  end if;
  return new;
end $$;
create trigger permissions_guard before insert or update on public.permissions
  for each row execute function public.guard_permission();

-- 5) Protokoll automatisch schreiben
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
  end if;
  return new;
end $$;
create trigger profiles_log after insert or update on public.profiles
  for each row execute function public.log_profile();

create or replace function public.log_permission() returns trigger
language plpgsql security definer set search_path = public as $$
declare r public.permissions; m text; txt text;
begin
  r := coalesce(new, old);
  select label into m from modules where key = r.module_key;
  txt := case
    when tg_op = 'DELETE' then 'kein Zugriff'
    when new.can_edit then 'bearbeiten'
    else 'sehen' end;
  insert into audit_log(company_id, actor_id, actor_name, action)
  select p.company_id, auth.uid(), actor_name(), 'Rechte ' || p.full_name || ': ' || m || ' ' || txt
  from profiles p where p.id = r.profile_id;
  return null;
end $$;
create trigger permissions_log after insert or update or delete on public.permissions
  for each row execute function public.log_permission();

create or replace function public.log_company() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into audit_log(company_id, actor_id, actor_name, action)
    values (new.id, auth.uid(), actor_name(), 'Firma angelegt: ' || new.name || ' (' || new.license_count || ' Lizenzen)');
  else
    if new.status is distinct from old.status then
      insert into audit_log(company_id, actor_id, actor_name, action)
      values (new.id, auth.uid(), actor_name(), new.name || ': Status ' || new.status);
    end if;
    if new.license_count is distinct from old.license_count then
      insert into audit_log(company_id, actor_id, actor_name, action)
      values (new.id, auth.uid(), actor_name(), new.name || ': Lizenzen ' || old.license_count || ' → ' || new.license_count);
    end if;
  end if;
  return null;
end $$;
create trigger companies_log after insert or update on public.companies
  for each row execute function public.log_company();

-- 6) Modul abbestellt: Rechte dafür entfernen
create or replace function public.cleanup_module_perms() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from permissions pe using profiles p
  where pe.profile_id = p.id and p.company_id = old.company_id and pe.module_key = old.module_key;
  return null;
end $$;
create trigger company_modules_cleanup after delete on public.company_modules
  for each row execute function public.cleanup_module_perms();

-- =====================================================================
-- Funktionen für die App (RPC)
-- =====================================================================

-- Firmen-Admin ändert die Anzahl Lizenzen (Abrechnung folgt in späterer Etappe)
create or replace function public.set_license_count(p_company uuid, p_count int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (public.is_superadmin() or public.is_company_admin(p_company)) then
    raise exception 'Nicht erlaubt.';
  end if;
  if p_count < 1 or p_count > 500 then raise exception 'Bitte 1 bis 500 Lizenzen wählen.'; end if;
  update companies set license_count = p_count where id = p_company;
end $$;

-- =====================================================================
-- Row Level Security
-- =====================================================================
alter table public.modules         enable row level security;
alter table public.companies       enable row level security;
alter table public.company_modules enable row level security;
alter table public.profiles        enable row level security;
alter table public.permissions     enable row level security;
alter table public.audit_log       enable row level security;

-- Module: alle Angemeldeten lesen, Superadmin pflegt
create policy modules_read  on public.modules for select to authenticated using (true);
create policy modules_write on public.modules for all    to authenticated using (public.is_superadmin()) with check (public.is_superadmin());

-- Firmen: eigene Firma lesen (auch gesperrt, damit die App es anzeigen kann); Superadmin alles
create policy companies_read  on public.companies for select to authenticated
  using (public.is_superadmin() or id = public.my_company_any());
create policy companies_write on public.companies for all to authenticated
  using (public.is_superadmin()) with check (public.is_superadmin());

-- Gebuchte Module
create policy cm_read  on public.company_modules for select to authenticated
  using (public.is_superadmin() or company_id = public.my_company_any());
create policy cm_write on public.company_modules for all to authenticated
  using (public.is_superadmin()) with check (public.is_superadmin());

-- Profile: sich selbst immer; Kolleg/innen der aktiven Firma; Admin bearbeitet eigene Firma
create policy profiles_read on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_superadmin() or company_id = public.my_company());
create policy profiles_update on public.profiles for update to authenticated
  using (public.is_superadmin() or public.is_company_admin(company_id))
  with check (public.is_superadmin() or public.is_company_admin(company_id));
create policy profiles_delete on public.profiles for delete to authenticated
  using (public.is_superadmin());
-- Neue Benutzer entstehen nur über die Edge Function "trick2-admin" (Service-Rolle).

-- Rechte: eigene lesen; Admin der Firma liest und setzt
create policy permissions_read on public.permissions for select to authenticated
  using (
    profile_id = auth.uid() or public.is_superadmin()
    or exists (select 1 from public.profiles p where p.id = profile_id and public.is_company_admin(p.company_id))
  );
create policy permissions_write on public.permissions for all to authenticated
  using (
    public.is_superadmin()
    or exists (select 1 from public.profiles p where p.id = profile_id and p.role <> 'admin' and public.is_company_admin(p.company_id))
  )
  with check (
    public.is_superadmin()
    or exists (select 1 from public.profiles p where p.id = profile_id and p.role <> 'admin' and public.is_company_admin(p.company_id))
  );

-- Protokoll: Superadmin alles, Firmen-Admin die eigene Firma. Geschrieben wird nur per Trigger.
create policy audit_read on public.audit_log for select to authenticated
  using (public.is_superadmin() or public.is_company_admin(company_id));

-- Rechte für die Rollen von Supabase
grant usage on schema public to anon, authenticated;
grant select on public.modules to authenticated;
grant select, insert, update, delete on public.companies, public.company_modules, public.profiles, public.permissions to authenticated;
grant select on public.audit_log to authenticated;
grant execute on function public.set_license_count(uuid, int) to authenticated;
