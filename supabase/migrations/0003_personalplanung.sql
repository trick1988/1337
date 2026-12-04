-- =====================================================================
-- Trick2 · Modul Personalplanung (Schichtplan) und Schutz für den Superadmin
-- Im SQL Editor nach 0001_grundgeruest.sql und 0002_module.sql ausführen.
--
-- Rollen in der Personalplanung:
--   Admin der Firma        plant alle Mitarbeitenden, verwaltet alle Gruppen
--   Teamleiter/in          = Recht «Personalplanung: Darf bearbeiten»; plant nur die
--                            Mitarbeitenden der Gruppen, die sie/er leitet
--   Mitarbeiter/in         = Recht «Personalplanung: Zugriff»; sieht nur den eigenen Plan
-- Eingeplant werden nur aktive Zugänge der eigenen Firma (mit Login und Lizenz).
-- =====================================================================

insert into public.modules (key, label, short_label, sort)
values ('personalplanung', 'Personalplanung', 'Personalplanung', 45)
on conflict (key) do nothing;

-- Alle Module sind im Lizenzpreis enthalten: bestehende Firmen erhalten das neue Modul gleich dazu.
-- Der Superadmin kann es pro Firma wieder ausschalten.
insert into public.company_modules (company_id, module_key)
select id, 'personalplanung' from public.companies
on conflict do nothing;

-- ---------- Tabellen ----------
create table public.shift_groups (
  id         uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  name       text not null check (length(trim(name)) between 1 and 60),
  color      text not null default '#2563EB' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  leader_id  uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (company_id, name)
);

create table public.shift_group_members (
  id         uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  group_id   uuid not null references public.shift_groups(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (group_id, profile_id)
);
create index on public.shift_group_members (profile_id);

-- Pausen: [{"start":"12:00","minutes":30}, …] – höchstens 6 pro Schicht, je 5 bis 240 Minuten
create or replace function public.valid_breaks(b jsonb) returns boolean
language sql immutable as $$
  select jsonb_typeof(b) = 'array' and jsonb_array_length(b) <= 6 and not exists (
    select 1 from jsonb_array_elements(b) e
    where jsonb_typeof(e) <> 'object'
       or coalesce(e->>'start', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
       or case when coalesce(e->>'minutes', '') ~ '^[0-9]{1,3}$' then (e->>'minutes')::int not between 5 and 240 else true end)
$$;

-- Schichtarten (Vorlagen), z. B. F = Frühschicht 06:00–14:30
create table public.shift_types (
  id         uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  name       text not null check (length(trim(name)) between 1 and 40),
  code       text not null check (code ~ '^[A-Za-z0-9ÄÖÜäöü]{1,3}$'),
  start_time time not null,
  end_time   time not null,
  color      text not null default '#2563EB' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  breaks     jsonb not null default '[]' check (public.valid_breaks(breaks)),
  created_at timestamptz not null default now(),
  unique (company_id, code),
  check (start_time <> end_time)
);

-- Eine Schicht = eine Person an einem Tag. Endet sie vor dem Beginn, geht sie über Mitternacht.
create table public.shifts (
  id         uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  type_id    uuid references public.shift_types(id) on delete set null,
  date       date not null,
  start_time time not null,
  end_time   time not null,
  label      text check (label is null or length(label) <= 40),
  note       text check (note is null or length(note) <= 500),
  breaks     jsonb not null default '[]' check (public.valid_breaks(breaks)),
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  check (start_time <> end_time)
);
create index on public.shifts (company_id, date);
create index on public.shifts (profile_id, date);

-- ---------- Hilfsfunktionen (security definer: keine Schleifen in den Regeln) ----------
-- Aktiver Zugang der eigenen Firma (hat Login und belegt eine Lizenz)
create or replace function public.active_in_my_company(pid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = pid and company_id = public.my_company() and active and role <> 'superadmin')
$$;
-- Leitet die angemeldete Person diese Gruppe?
create or replace function public.leads_group(g uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from shift_groups where id = g and leader_id = auth.uid() and company_id = public.my_company())
$$;
-- Leitet die angemeldete Person eine Gruppe, in der pid Mitglied ist?
create or replace function public.leads_person(pid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from shift_group_members m join shift_groups g on g.id = m.group_id
    where m.profile_id = pid and g.leader_id = auth.uid() and g.company_id = public.my_company())
$$;
create or replace function public.in_shift_group(g uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from shift_group_members where group_id = g and profile_id = auth.uid())
$$;
create or replace function public.group_in_my_company(g uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from shift_groups where id = g and company_id = public.my_company())
$$;

-- ---------- Schicht prüfen: Pausen innerhalb der Schicht, niemand doppelt eingeplant ----------
create or replace function public.shifts_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  s int := extract(epoch from new.start_time)::int / 60;
  e int := extract(epoch from new.end_time)::int / 60;
  total int;
begin
  if e <= s then e := e + 1440; end if; -- über Mitternacht
  if not public.valid_breaks(new.breaks) then raise exception 'Die Pausen sind ungültig.'; end if;
  select coalesce(sum((b->>'minutes')::int), 0) into total from jsonb_array_elements(new.breaks) b;
  if total >= e - s then raise exception 'Die Pausen sind länger als die Schicht.'; end if;
  if exists (
    select 1 from jsonb_array_elements(new.breaks) b,
      lateral (select split_part(b->>'start', ':', 1)::int * 60 + split_part(b->>'start', ':', 2)::int as bs, (b->>'minutes')::int as bm) x
    where not ((x.bs >= s and x.bs + x.bm <= e) or (x.bs + 1440 >= s and x.bs + 1440 + x.bm <= e))
  ) then raise exception 'Eine Pause liegt ausserhalb der Schicht.'; end if;
  if exists (
    select 1 from shifts x,
      lateral (select extract(epoch from x.start_time)::int / 60 as xs,
                      extract(epoch from x.end_time)::int / 60 + case when x.end_time <= x.start_time then 1440 else 0 end as xe) t
    where x.profile_id = new.profile_id and x.id <> new.id and (
         (x.date = new.date and s < t.xe and t.xs < e)                -- gleicher Tag
      or (x.date = new.date - 1 and t.xe > 1440 and s < t.xe - 1440)  -- Nachtschicht vom Vortag
      or (x.date = new.date + 1 and e > 1440 and t.xs + 1440 < e))    -- eigene Nachtschicht in den Folgetag
  ) then raise exception 'Diese Person ist zu dieser Zeit schon eingeplant.'; end if;
  return new;
end $$;
create trigger shifts_check before insert or update on public.shifts for each row execute function public.shifts_guard();

-- ---------- Row Level Security ----------
do $$ declare t text; begin
  foreach t in array array['shift_groups', 'shift_group_members', 'shift_types', 'shifts'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

-- Gruppen: Admin alle; Teamleiter die eigenen; Mitarbeitende die, in denen sie sind
create policy sg_read on public.shift_groups for select to authenticated using (company_id = my_company() and has_module('personalplanung')
  and (is_company_admin(company_id) or leader_id = auth.uid() or in_shift_group(id)));
create policy sg_ins on public.shift_groups for insert to authenticated with check (company_id = my_company() and has_module('personalplanung', true)
  and (is_company_admin(company_id) or leader_id = auth.uid()) and (leader_id is null or active_in_my_company(leader_id)));
create policy sg_upd on public.shift_groups for update to authenticated
  using (company_id = my_company() and has_module('personalplanung', true) and (is_company_admin(company_id) or leader_id = auth.uid()))
  with check (company_id = my_company() and (is_company_admin(company_id) or leader_id = auth.uid()) and (leader_id is null or active_in_my_company(leader_id)));
create policy sg_del on public.shift_groups for delete to authenticated
  using (company_id = my_company() and has_module('personalplanung', true) and (is_company_admin(company_id) or leader_id = auth.uid()));

-- Mitglieder: Mitarbeitende sehen nur ihre eigene Zuteilung
create policy sgm_read on public.shift_group_members for select to authenticated using (company_id = my_company() and has_module('personalplanung')
  and (profile_id = auth.uid() or is_company_admin(company_id) or leads_group(group_id)));
create policy sgm_ins on public.shift_group_members for insert to authenticated with check (company_id = my_company() and has_module('personalplanung', true)
  and (is_company_admin(company_id) or leads_group(group_id)) and group_in_my_company(group_id) and active_in_my_company(profile_id));
create policy sgm_del on public.shift_group_members for delete to authenticated
  using (company_id = my_company() and has_module('personalplanung', true) and (is_company_admin(company_id) or leads_group(group_id)));

-- Schichtarten: alle mit Zugriff sehen sie, Admin und Teamleiter pflegen sie
create policy st_read on public.shift_types for select to authenticated using (company_id = my_company() and has_module('personalplanung'));
create policy st_write on public.shift_types for all to authenticated
  using (company_id = my_company() and has_module('personalplanung', true))
  with check (company_id = my_company() and has_module('personalplanung', true));

-- Schichten: Mitarbeitende sehen nur ihre eigenen; Teamleiter die ihrer Gruppen; Admin alle
create policy sh_read on public.shifts for select to authenticated using (company_id = my_company() and has_module('personalplanung')
  and (profile_id = auth.uid() or is_company_admin(company_id) or (has_module('personalplanung', true) and leads_person(profile_id))));
create policy sh_write on public.shifts for all to authenticated
  using (company_id = my_company() and has_module('personalplanung', true) and (is_company_admin(company_id) or leads_person(profile_id)))
  with check (company_id = my_company() and has_module('personalplanung', true) and (is_company_admin(company_id) or leads_person(profile_id))
    and active_in_my_company(profile_id)
    and (type_id is null or exists (select 1 from shift_types t where t.id = type_id and t.company_id = my_company())));

-- =====================================================================
-- Superadmin: es muss immer mindestens ein aktiver Superadmin bestehen bleiben
-- (sonst könnte sich der Softwareinhaber aussperren)
-- =====================================================================
create or replace function public.keep_one_superadmin() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.role = 'superadmin' and old.active
     and (tg_op = 'DELETE' or new.role <> 'superadmin' or not new.active)
     and not exists (select 1 from profiles where role = 'superadmin' and active and id <> old.id) then
    raise exception 'Mindestens ein aktiver Superadmin muss bestehen bleiben.';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger profiles_keep_superadmin before update or delete on public.profiles
  for each row execute function public.keep_one_superadmin();
