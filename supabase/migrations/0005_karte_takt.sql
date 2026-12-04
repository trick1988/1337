-- =====================================================================
-- Trick2 · Tageskarte, 15-Minuten-Takt und Reihenfolge der Mitarbeitenden in der Einsatzplanung
-- Nach 0001 bis 0004 im SQL Editor ausführen. Darf mehrmals laufen.
--
-- 1. Einsatzorte erhalten Koordinaten für die Karte. Die App sucht sie über die
--    amtliche Adresssuche (geo.admin.ch) und speichert sie hier. Ändert sich die
--    Adresse, werden die Koordinaten gelöscht und beim nächsten Anzeigen neu gesucht.
-- 2. Termine beginnen und enden immer auf einer Viertelstunde (…:00, :15, :30, :45).
--    Bestehende Termine werden dafür auf die Viertelstunde gerundet
--    (Beginn abgerundet, Ende aufgerundet).
-- 3. Jede Person (z. B. die Disposition) legt die Reihenfolge der Mitarbeitenden im Plan
--    selbst fest (Namen gedrückt halten und nach oben oder unten ziehen). Gespeichert pro Person.
-- =====================================================================

-- 1. Koordinaten der Einsatzorte
alter table public.sites add column if not exists lat double precision;
alter table public.sites add column if not exists lng double precision;
-- ungefähr = Adresse nicht genau gefunden, Punkt in der Ortsmitte
alter table public.sites add column if not exists geo_approx boolean not null default false;
alter table public.sites drop constraint if exists sites_coords_check;
alter table public.sites add constraint sites_coords_check
  check ((lat is null) = (lng is null) and (lat is null or (lat between -90 and 90 and lng between -180 and 180)));

create or replace function public.sites_coords_reset() returns trigger
language plpgsql set search_path = public as $$
begin
  -- Neue Adresse ohne neue Koordinaten: alte Koordinaten passen nicht mehr
  if (new.street, new.zip, new.city) is distinct from (old.street, old.zip, old.city)
     and (new.lat, new.lng) is not distinct from (old.lat, old.lng) then
    new.lat := null; new.lng := null; new.geo_approx := false;
  end if;
  return new;
end $$;
drop trigger if exists sites_coords_reset on public.sites;
create trigger sites_coords_reset before update on public.sites
  for each row execute function public.sites_coords_reset();

-- 2. 15-Minuten-Takt für Termine
alter table public.jobs drop constraint if exists jobs_quarter_hour;
-- Der Schutz «nur Status und Rapport» gilt für Personen, nicht für diese einmalige Rundung
alter table public.jobs disable trigger jobs_guard;
with x as (
  select id,
    split_part(start_time, ':', 1)::int * 60 + coalesce(nullif(split_part(start_time, ':', 2), ''), '0')::int as s,
    split_part(end_time, ':', 1)::int * 60 + coalesce(nullif(split_part(end_time, ':', 2), ''), '0')::int as e
  from public.jobs
  where start_time !~ '^([01][0-9]|2[0-3]):(00|15|30|45)$' or end_time !~ '^([01][0-9]|2[0-3]):(00|15|30|45)$'
)
update public.jobs j set
  start_time = to_char(make_interval(mins => least(1425, (x.s / 15) * 15)), 'HH24:MI'),
  end_time   = to_char(make_interval(mins => least(1425, greatest(least(1425, (x.s / 15) * 15) + 15, ((x.e + 14) / 15) * 15))), 'HH24:MI')
from x where j.id = x.id;
alter table public.jobs enable trigger jobs_guard;
alter table public.jobs add constraint jobs_quarter_hour check (
  start_time ~ '^([01][0-9]|2[0-3]):(00|15|30|45)$' and end_time ~ '^([01][0-9]|2[0-3]):(00|15|30|45)$');

-- 3. Eigene Reihenfolge der Mitarbeitenden im Plan (nur für sich selbst sichtbar und änderbar)
create table if not exists public.planner_prefs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default public.my_company() references public.companies(id) on delete cascade,
  profile_id uuid not null default auth.uid() unique references public.profiles(id) on delete cascade,
  people_order jsonb not null default '[]'::jsonb check (jsonb_typeof(people_order) = 'array' and jsonb_array_length(people_order) <= 500),
  created_at timestamptz not null default now()
);
alter table public.planner_prefs enable row level security;
grant select, insert, update, delete on public.planner_prefs to authenticated;
drop policy if exists planner_prefs_own on public.planner_prefs;
create policy planner_prefs_own on public.planner_prefs for all to authenticated
  using (profile_id = auth.uid() and company_id = public.my_company())
  with check (profile_id = auth.uid() and company_id = public.my_company());
