-- =====================================================================
-- Trick2 · Rechte pro Person: wer sieht, bearbeitet und löscht wessen Einträge
-- Nach 0001–0017 im SQL Editor ausführen. Kann mehrfach laufen.
--
-- Pro Modul legt der Admin fest (Tabelle permissions):
--   Zeile vorhanden   Zugriff: die Person öffnet das Modul (wie bisher)
--   scope             wessen Einträge sie sieht: 'eigene', 'personen' (die ausgewählten Personen) oder 'alle'
--   people            die ausgewählten Personen bei 'personen'
--   can_edit          bearbeiten
--   can_delete        löschen (neu: eigenes Recht, getrennt von «bearbeiten»)
--
-- «Wessen Einträge» gilt in den Modulen mit persönlichen Einträgen:
--   einsatzplanung      Aufträge, bei denen die Person selbst oder eine sichtbare Person eingeteilt ist
--                       (Aufträge ohne Einteilung sieht, wer Aufträge bearbeiten darf; die Buchhaltung sieht alle)
--   zeiterfassung       Zeiten                 eigene: erfassen, korrigieren, löschen wie bisher
--   spesen              Spesen                 bearbeiten = freigeben (nie die eigenen, ausser Admin)
--   personalplanung     Schichten              die Teamleitung über Gruppen bleibt wie bisher
--   fahrzeuge           Fahrzeuge der sichtbaren Personen (Fahrer/in oder «freigegeben für») und ihre Tankbelege
--   maschinen           Maschinen der sichtbaren Personen (verantwortlich oder «freigegeben für»)
--   mitarbeiterbereich  Dokumente
-- In den übrigen Modulen gilt die ganze Firma (Kunden, Offerten, Lager …): dort zählen Zugriff, bearbeiten, löschen.
-- Admins sehen, bearbeiten und löschen alles in den gebuchten Modulen.
--
-- Beim ersten Lauf behalten bestehende Rechte ihr bisheriges Verhalten:
--   löschen = bearbeiten (ausser Spesen: fremde löschte nur der Admin); wer bisher alle sah, bekommt 'alle' (Zeiten, Dokumente, Spesen und Maschinen mit «bearbeiten»,
--   alle Aufträge, Fahrzeuge mit «bearbeiten» oder «Alle Fahrzeugbelege sehen»); bisherige Leser der Fahrzeuge und
--   Maschinen werden den vorhandenen Fahrzeugen und Maschinen zugeteilt («freigegeben für»).
-- Neue Rechte beginnen mit «nur eigene» und ohne Löschen.
-- =====================================================================

-- ---------- 1) Neue Spalten ----------
-- scope und can_delete zuerst ohne Vorgabe: leer = noch nicht umgestellt (so stellt nur der erste Lauf um)
alter table public.permissions add column if not exists can_delete boolean;
alter table public.permissions add column if not exists scope text;
alter table public.permissions add column if not exists people uuid[] not null default '{}';
alter table public.vehicles add column if not exists shared_with uuid[] not null default '{}';
alter table public.machines add column if not exists shared_with uuid[] not null default '{}';

-- ---------- 2) Hilfsfunktionen ----------
-- Module mit persönlichen Einträgen
create or replace function public.person_module(m text) returns boolean
language sql immutable as $$
  select m in ('einsatzplanung', 'zeiterfassung', 'spesen', 'personalplanung', 'fahrzeuge', 'maschinen', 'mitarbeiterbereich')
$$;

-- Text zu uuid, sonst leer (Ordnernamen in Dateipfaden)
create or replace function public.try_uuid(t text) returns uuid
language sql immutable as $$
  select case when t ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then t::uuid end
$$;

-- Darf die angemeldete Person in diesem Modul löschen? Admin: immer (gebuchtes Modul).
create or replace function public.has_module_del(m text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_module(m) and exists (
    select 1 from profiles p where p.id = auth.uid()
      and (p.role = 'admin' or exists (select 1 from permissions pe where pe.profile_id = p.id and pe.module_key = m and pe.can_delete)))
$$;

-- Sieht (bzw. bearbeitet, löscht) die angemeldete Person in diesem Modul die Einträge von pid?
-- need: 'sehen', 'bearbeiten' oder 'loeschen'. Admin: alle Personen der Firma.
create or replace function public.can_person(m text, pid uuid, need text default 'sehen') returns boolean
language sql stable security definer set search_path = public as $$
  select pid is not null and public.has_module(m) and exists (
    select 1 from profiles p
    join profiles o on o.id = pid and o.company_id = p.company_id and o.role <> 'superadmin'
    where p.id = auth.uid()
      and (p.role = 'admin' or exists (
        select 1 from permissions pe where pe.profile_id = p.id and pe.module_key = m
          and (need = 'sehen' or (need = 'bearbeiten' and pe.can_edit) or (need = 'loeschen' and pe.can_delete))
          and (pe.scope = 'alle' or pid = p.id or (pe.scope = 'personen' and pid = any(pe.people))))))
$$;

-- Sieht die angemeldete Person in diesem Modul die Einträge aller?
create or replace function public.scope_all(m text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_module(m) and exists (
    select 1 from profiles p where p.id = auth.uid()
      and (p.role = 'admin' or exists (select 1 from permissions pe where pe.profile_id = p.id and pe.module_key = m and pe.scope = 'alle')))
$$;

-- Fahrzeug oder Maschine: sichtbar, wenn die zuständige Person oder eine aus «freigegeben für» sichtbar ist
create or replace function public.asset_visible(m text, owner uuid, shared uuid[]) returns boolean
language sql stable security definer set search_path = public as $$
  select public.scope_all(m) or public.can_person(m, owner)
    or exists (select 1 from unnest(coalesce(shared, '{}'::uuid[])) s where public.can_person(m, s))
$$;

-- Auftrag: sichtbar, wenn die verantwortliche oder eine weitere eingeteilte Person sichtbar ist.
-- Aufträge ohne Einteilung sieht, wer Aufträge bearbeiten darf (zum Einplanen).
create or replace function public.job_visible(a uuid, t uuid[]) returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_module('einsatzplanung') and (
    public.scope_all('einsatzplanung')
    or public.can_person('einsatzplanung', a)
    or exists (select 1 from unnest(coalesce(t, '{}'::uuid[])) x where public.can_person('einsatzplanung', x))
    or (a is null and public.has_module('einsatzplanung', true)))
$$;

-- Bisherige Funktion «Alle Fahrzeugbelege sehen»: jetzt «Fahrzeuge: alle»
create or replace function public.can_fleet_all() returns boolean
language sql stable security definer set search_path = public as $$
  select public.scope_all('fahrzeuge')
$$;

do $$
declare f text;
begin
  foreach f in array array['person_module(text)', 'try_uuid(text)', 'has_module_del(text)', 'can_person(text, uuid, text)',
                           'scope_all(text)', 'asset_visible(text, uuid, uuid[])', 'job_visible(uuid, uuid[])', 'can_fleet_all()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end $$;

-- ---------- 3) Rechte prüfen und protokollieren ----------
create or replace function public.guard_permission() returns trigger
language plpgsql security definer set search_path = public as $$
declare c uuid;
begin
  select company_id into c from profiles where id = new.profile_id;
  if not exists (select 1 from company_modules cm where cm.company_id = c and cm.module_key = new.module_key) then
    raise exception 'Dieses Modul ist für die Firma nicht freigeschaltet.';
  end if;
  new.can_delete := coalesce(new.can_delete, false);
  if public.person_module(new.module_key) then
    new.scope := coalesce(new.scope, 'eigene');
    if new.scope not in ('eigene', 'personen', 'alle') then raise exception 'Unbekannte Auswahl: %', new.scope using errcode = '22023'; end if;
    if new.scope = 'personen' then
      new.people := coalesce((select array_agg(distinct x order by x) from unnest(new.people) x where x is not null and x <> new.profile_id), '{}');
      if cardinality(new.people) > 300 then raise exception 'Höchstens 300 Personen.' using errcode = '22023'; end if;
      if exists (select 1 from unnest(new.people) x
                 where not exists (select 1 from profiles o where o.id = x and o.company_id = c and o.role <> 'superadmin')) then
        raise exception 'Diese Person gehört nicht zur Firma.' using errcode = '22023';
      end if;
    else
      new.people := '{}';
    end if;
  else
    -- Module ohne persönliche Einträge: ganze Firma
    new.scope := 'alle'; new.people := '{}';
  end if;
  return new;
end $$;

create or replace function public.log_permission() returns trigger
language plpgsql security definer set search_path = public as $$
declare r public.permissions; m text; txt text;
begin
  r := coalesce(new, old);
  if tg_op = 'UPDATE' and (new.can_edit, new.can_delete, new.scope, new.people) is not distinct from (old.can_edit, old.can_delete, old.scope, old.people) then
    return null;
  end if;
  select label into m from modules where key = r.module_key;
  if tg_op = 'DELETE' then
    txt := 'kein Zugriff';
  else
    txt := 'sehen';
    if public.person_module(r.module_key) then
      txt := txt || case r.scope
        when 'alle' then ' (alle)'
        when 'personen' then ' (' || coalesce(left((select string_agg(full_name, ', ' order by full_name) from profiles where id = any(r.people)), 300), 'nur eigene') || ')'
        else ' (nur eigene)' end;
    end if;
    if r.can_edit then txt := txt || ', bearbeiten'; end if;
    if r.can_delete then txt := txt || ', löschen'; end if;
  end if;
  insert into audit_log(company_id, actor_id, actor_name, action)
  select p.company_id, auth.uid(), actor_name(), 'Rechte ' || p.full_name || ': ' || m || ' ' || txt
  from profiles p where p.id = r.profile_id;
  return null;
end $$;

-- Gelöschte Person: aus den Auswahllisten entfernen
create or replace function public.people_forget() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update permissions set people = array_remove(people, old.id) where old.id = any(people);
  update vehicles set shared_with = array_remove(shared_with, old.id) where old.id = any(shared_with);
  update machines set shared_with = array_remove(shared_with, old.id) where old.id = any(shared_with);
  return old;
end $$;
revoke all on function public.people_forget() from public, anon, authenticated;
drop trigger if exists people_forget on public.profiles;
create trigger people_forget before delete on public.profiles for each row execute function public.people_forget();

-- Früherer Schalter «Alle Fahrzeugbelege sehen» (profiles.fleet_all, nicht mehr in der App): stellt die Auswahl bei den Fahrzeugen um
create or replace function public.fleet_all_sync() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update permissions set scope = case when new.fleet_all then 'alle' else 'eigene' end, people = '{}'
  where profile_id = new.id and module_key = 'fahrzeuge';
  return null;
end $$;
revoke all on function public.fleet_all_sync() from public, anon, authenticated;
drop trigger if exists profiles_fleet_all on public.profiles;
create trigger profiles_fleet_all after update of fleet_all on public.profiles
  for each row when (new.fleet_all is distinct from old.fleet_all) execute function public.fleet_all_sync();

-- ---------- 4) Fahrzeuge und Maschinen zuteilen ----------
-- «freigegeben für»: ohne Doppelte, ohne die zuständige Person, nur Personen der Firma.
-- Zuteilen und umteilen darf, wer alle Fahrzeuge (bzw. Maschinen) sieht; wer nur eigene oder ausgewählte sieht,
-- legt neue nur für sich oder sichtbare Personen an und ändert die Zuteilung nicht.
create or replace function public.asset_assign_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  m text := case tg_table_name when 'vehicles' then 'fahrzeuge' else 'maschinen' end;
  col text := case tg_table_name when 'vehicles' then 'driver_id' else 'assignee_id' end;
  what text := case tg_table_name when 'vehicles' then 'Fahrzeuge' else 'Maschinen' end;
  owner_new uuid := (to_jsonb(new) ->> col)::uuid;
  x uuid;
begin
  new.shared_with := coalesce((select array_agg(distinct s order by s) from unnest(new.shared_with) s
                               where s is not null and s is distinct from owner_new), '{}');
  if cardinality(new.shared_with) > 100 then raise exception 'Höchstens 100 Personen.' using errcode = '22023'; end if;
  if exists (select 1 from unnest(new.shared_with) s where not public.person_in(new.company_id, s)) then
    raise exception 'Diese Person gehört nicht zur Firma.' using errcode = '22023';
  end if;
  -- Service-Rolle, Superadmin (Personen löschen) und wer alle sieht: keine weitere Prüfung
  if auth.uid() is null or public.is_superadmin() or public.scope_all(m) then return new; end if;
  if tg_op = 'UPDATE' then
    if owner_new is distinct from (to_jsonb(old) ->> col)::uuid or new.shared_with is distinct from old.shared_with then
      raise exception 'Zuteilen dürfen der Admin und Personen, die alle % sehen.', what using errcode = '42501';
    end if;
    return new;
  end if;
  foreach x in array array_prepend(owner_new, new.shared_with) loop
    if x is not null and not public.can_person(m, x) then
      raise exception 'Zuteilen können Sie nur an sich selbst oder an Personen, deren % Sie sehen.', what using errcode = '42501';
    end if;
  end loop;
  if not public.asset_visible(m, owner_new, new.shared_with) then
    raise exception 'Bitte sich selbst zuteilen (oder eine Person, deren % Sie sehen).', what using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.asset_assign_guard() from public, anon, authenticated;
drop trigger if exists vehicles_assign on public.vehicles;
create trigger vehicles_assign before insert or update on public.vehicles for each row execute function public.asset_assign_guard();
drop trigger if exists machines_assign on public.machines;
create trigger machines_assign before insert or update on public.machines for each row execute function public.asset_assign_guard();

-- ---------- 5) Aufträge: neu eingeteilte Personen müssen sichtbar sein ----------
-- Läuft nach jobs_team_norm (Namensreihenfolge). Bestehende Einteilungen bleiben unberührt.
create or replace function public.jobs_scope_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare x uuid; before uuid[] := '{}';
begin
  if auth.uid() is null or public.is_superadmin() or public.scope_all('einsatzplanung') then return new; end if;
  if tg_op = 'UPDATE' then before := array_prepend(old.assignee_id, coalesce(old.team_ids, '{}')); end if;
  foreach x in array array_prepend(new.assignee_id, coalesce(new.team_ids, '{}')) loop
    if x is not null and not (x = any(before)) and not public.can_person('einsatzplanung', x) then
      raise exception 'Einteilen können Sie nur sich selbst und Personen, deren Aufträge Sie sehen.' using errcode = '42501';
    end if;
  end loop;
  return new;
end $$;
revoke all on function public.jobs_scope_guard() from public, anon, authenticated;
drop trigger if exists jobs_zscope on public.jobs;
create trigger jobs_zscope before insert or update on public.jobs for each row execute function public.jobs_scope_guard();

-- ---------- 6) Bestehende Rechte umstellen (nur beim ersten Lauf) ----------
alter table public.permissions disable trigger permissions_log;

-- Bisherige Leser ohne «alle» behalten die vorhandenen Fahrzeuge und Maschinen («freigegeben für»)
update public.vehicles v set shared_with = (
  select coalesce(array_agg(distinct pe.profile_id), '{}') from public.permissions pe join public.profiles p on p.id = pe.profile_id
  where p.company_id = v.company_id and p.role = 'mitarbeiter' and pe.module_key = 'fahrzeuge' and pe.scope is null
    and not pe.can_edit and not p.fleet_all) || v.shared_with
where exists (select 1 from public.permissions pe join public.profiles p on p.id = pe.profile_id
              where p.company_id = v.company_id and pe.module_key = 'fahrzeuge' and pe.scope is null);
update public.machines x set shared_with = (
  select coalesce(array_agg(distinct pe.profile_id), '{}') from public.permissions pe join public.profiles p on p.id = pe.profile_id
  where p.company_id = x.company_id and p.role = 'mitarbeiter' and pe.module_key = 'maschinen' and pe.scope is null
    and not pe.can_edit) || x.shared_with
where exists (select 1 from public.permissions pe join public.profiles p on p.id = pe.profile_id
              where p.company_id = x.company_id and pe.module_key = 'maschinen' and pe.scope is null);

update public.permissions pe set
  -- Spesen: wer bisher freigab, löschte fremde Spesen nicht (nur der Admin)
  can_delete = coalesce(pe.can_delete, pe.can_edit and pe.module_key <> 'spesen'),
  scope = case
    when pe.module_key in ('zeiterfassung', 'mitarbeiterbereich', 'spesen', 'maschinen') and pe.can_edit then 'alle'
    when pe.module_key = 'einsatzplanung' then 'alle'                         -- bisher sahen alle mit Zugriff alle Aufträge
    when pe.module_key = 'fahrzeuge' and (pe.can_edit or p.fleet_all) then 'alle'
    when public.person_module(pe.module_key) then 'eigene'
    else 'alle' end
from public.profiles p
where p.id = pe.profile_id and (pe.scope is null or pe.can_delete is null);

alter table public.permissions enable trigger permissions_log;

alter table public.permissions alter column can_delete set default false;
alter table public.permissions alter column can_delete set not null;
alter table public.permissions alter column scope set default 'eigene';
alter table public.permissions alter column scope set not null;
alter table public.permissions drop constraint if exists permissions_scope_check;
alter table public.permissions add constraint permissions_scope_check check (scope in ('eigene', 'personen', 'alle'));

-- ---------- 7) Zeilensicherheit ----------
-- Aufträge
drop policy if exists jobs_read on public.jobs;
create policy jobs_read on public.jobs for select to authenticated
  using (company_id = public.my_company() and (public.has_module('buchhaltung') or public.job_visible(assignee_id, team_ids)));
drop policy if exists jobs_ins on public.jobs;
create policy jobs_ins on public.jobs for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('einsatzplanung', true)
    and (assignee_id is null or public.in_my_company(assignee_id)) and public.job_visible(assignee_id, team_ids));
drop policy if exists jobs_upd on public.jobs;
create policy jobs_upd on public.jobs for update to authenticated
  using (company_id = public.my_company() and (
    (public.has_module('einsatzplanung', true) and public.job_visible(assignee_id, team_ids))
    or ((assignee_id = auth.uid() or auth.uid() = any(team_ids)) and public.has_module('einsatzplanung'))))
  with check (company_id = public.my_company() and (assignee_id is null or public.in_my_company(assignee_id)));
drop policy if exists jobs_del on public.jobs;
create policy jobs_del on public.jobs for delete to authenticated
  using (company_id = public.my_company() and public.has_module_del('einsatzplanung') and public.job_visible(assignee_id, team_ids));

-- Zeiten: eigene wie bisher; andere nach Auswahl; die Lohnverwaltung liest alle
drop policy if exists time_all on public.time_entries;
drop policy if exists time_payroll_read on public.time_entries;
drop policy if exists time_read on public.time_entries;
create policy time_read on public.time_entries for select to authenticated
  using (company_id = public.my_company() and (
    (profile_id = auth.uid() and public.has_module('zeiterfassung')) or public.can_person('zeiterfassung', profile_id) or public.can_payroll()));
drop policy if exists time_ins on public.time_entries;
create policy time_ins on public.time_entries for insert to authenticated
  with check (company_id = public.my_company() and public.in_my_company(profile_id) and (
    (profile_id = auth.uid() and public.has_module('zeiterfassung')) or public.can_person('zeiterfassung', profile_id, 'bearbeiten')));
drop policy if exists time_upd on public.time_entries;
create policy time_upd on public.time_entries for update to authenticated
  using (company_id = public.my_company() and (
    (profile_id = auth.uid() and public.has_module('zeiterfassung')) or public.can_person('zeiterfassung', profile_id, 'bearbeiten')))
  with check (company_id = public.my_company() and public.in_my_company(profile_id) and (
    (profile_id = auth.uid() and public.has_module('zeiterfassung')) or public.can_person('zeiterfassung', profile_id, 'bearbeiten')));
drop policy if exists time_del on public.time_entries;
create policy time_del on public.time_entries for delete to authenticated
  using (company_id = public.my_company() and (
    (profile_id = auth.uid() and public.has_module('zeiterfassung')) or public.can_person('zeiterfassung', profile_id, 'loeschen')));

-- Dokumente im Mitarbeiterbereich
drop policy if exists docs_all on public.documents;
drop policy if exists docs_read on public.documents;
create policy docs_read on public.documents for select to authenticated
  using (company_id = public.my_company() and (
    (profile_id = auth.uid() and public.has_module('mitarbeiterbereich')) or public.can_person('mitarbeiterbereich', profile_id)));
drop policy if exists docs_ins on public.documents;
create policy docs_ins on public.documents for insert to authenticated
  with check (company_id = public.my_company() and public.in_my_company(profile_id) and (
    (profile_id = auth.uid() and public.has_module('mitarbeiterbereich')) or public.can_person('mitarbeiterbereich', profile_id, 'bearbeiten')));
drop policy if exists docs_upd on public.documents;
create policy docs_upd on public.documents for update to authenticated
  using (company_id = public.my_company() and (
    (profile_id = auth.uid() and public.has_module('mitarbeiterbereich')) or public.can_person('mitarbeiterbereich', profile_id, 'bearbeiten')))
  with check (company_id = public.my_company() and public.in_my_company(profile_id) and (
    (profile_id = auth.uid() and public.has_module('mitarbeiterbereich')) or public.can_person('mitarbeiterbereich', profile_id, 'bearbeiten')));
drop policy if exists docs_del on public.documents;
create policy docs_del on public.documents for delete to authenticated
  using (company_id = public.my_company() and (
    (profile_id = auth.uid() and public.has_module('mitarbeiterbereich')) or public.can_person('mitarbeiterbereich', profile_id, 'loeschen')));

-- Schichten: eigene sehen; Teamleitung über Gruppen wie bisher; dazu die ausgewählten Personen.
-- Sich selbst plant nur, wer Mitglied einer eigenen Gruppe ist (wie bisher), oder der Admin.
drop policy if exists sh_read on public.shifts;
create policy sh_read on public.shifts for select to authenticated
  using (company_id = public.my_company() and public.has_module('personalplanung') and (
    profile_id = auth.uid() or public.is_company_admin(company_id)
    or (public.has_module('personalplanung', true) and public.leads_person(profile_id))
    or public.can_person('personalplanung', profile_id)));
drop policy if exists sh_write on public.shifts;
drop policy if exists sh_ins on public.shifts;
create policy sh_ins on public.shifts for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('personalplanung', true)
    and (public.is_company_admin(company_id) or public.leads_person(profile_id) or (profile_id <> auth.uid() and public.can_person('personalplanung', profile_id, 'bearbeiten')))
    and public.active_in_my_company(profile_id)
    and (type_id is null or exists (select 1 from public.shift_types t where t.id = type_id and t.company_id = public.my_company())));
drop policy if exists sh_upd on public.shifts;
create policy sh_upd on public.shifts for update to authenticated
  using (company_id = public.my_company() and public.has_module('personalplanung', true)
    and (public.is_company_admin(company_id) or public.leads_person(profile_id) or (profile_id <> auth.uid() and public.can_person('personalplanung', profile_id, 'bearbeiten'))))
  with check (company_id = public.my_company() and public.has_module('personalplanung', true)
    and (public.is_company_admin(company_id) or public.leads_person(profile_id) or (profile_id <> auth.uid() and public.can_person('personalplanung', profile_id, 'bearbeiten')))
    and public.active_in_my_company(profile_id)
    and (type_id is null or exists (select 1 from public.shift_types t where t.id = type_id and t.company_id = public.my_company())));
drop policy if exists sh_del on public.shifts;
create policy sh_del on public.shifts for delete to authenticated
  using (company_id = public.my_company() and public.has_module_del('personalplanung')
    and (public.is_company_admin(company_id) or public.leads_person(profile_id) or (profile_id <> auth.uid() and public.can_person('personalplanung', profile_id, 'loeschen'))));

-- Spesen: eigene erfassen; sehen, freigeben und löschen nach Auswahl; die Lohnverwaltung liest alle
drop policy if exists claims_read on public.expense_claims;
create policy claims_read on public.expense_claims for select to authenticated
  using (company_id = public.my_company() and (
    (public.has_module('spesen') and (profile_id = auth.uid() or public.can_person('spesen', profile_id))) or public.can_payroll()));
drop policy if exists claims_upd on public.expense_claims;
create policy claims_upd on public.expense_claims for update to authenticated
  using (company_id = public.my_company() and public.has_module('spesen')
    and (profile_id = auth.uid() or public.can_person('spesen', profile_id, 'bearbeiten')))
  with check (company_id = public.my_company());
drop policy if exists claims_del on public.expense_claims;
create policy claims_del on public.expense_claims for delete to authenticated
  using (company_id = public.my_company() and public.has_module('spesen') and (
    (profile_id = auth.uid() and status in ('offen', 'abgelehnt'))
    or (payslip_id is null and (public.is_company_admin(company_id) or public.can_person('spesen', profile_id, 'loeschen')))));

-- Freigeben (Status ändern) nur bei Spesen, die man bearbeiten darf: claims_upd lässt nur diese Zeilen zu,
-- expense_claims_guard verlangt dazu «Spesen bearbeiten» (can_spesen_approve) und verbietet die eigenen.
create or replace function public.claim_file_ok(p text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from expense_claims c where c.file_path = p and c.company_id = public.my_company()
    and ((public.has_module('spesen') and public.can_person('spesen', c.profile_id)) or public.can_payroll()))
$$;
revoke all on function public.claim_file_ok(text) from public, anon;
grant execute on function public.claim_file_ok(text) to authenticated;

-- Fahrzeuge
drop policy if exists vehicles_read on public.vehicles;
create policy vehicles_read on public.vehicles for select to authenticated
  using (company_id = public.my_company() and public.has_module('fahrzeuge') and public.asset_visible('fahrzeuge', driver_id, shared_with));
drop policy if exists vehicles_write on public.vehicles;
drop policy if exists vehicles_ins on public.vehicles;
create policy vehicles_ins on public.vehicles for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('fahrzeuge', true));
drop policy if exists vehicles_upd on public.vehicles;
create policy vehicles_upd on public.vehicles for update to authenticated
  using (company_id = public.my_company() and public.has_module('fahrzeuge', true) and public.asset_visible('fahrzeuge', driver_id, shared_with))
  with check (company_id = public.my_company() and public.has_module('fahrzeuge', true));
drop policy if exists vehicles_del on public.vehicles;
create policy vehicles_del on public.vehicles for delete to authenticated
  using (company_id = public.my_company() and public.has_module_del('fahrzeuge') and public.asset_visible('fahrzeuge', driver_id, shared_with));

-- Maschinen
drop policy if exists machines_read on public.machines;
create policy machines_read on public.machines for select to authenticated
  using (company_id = public.my_company() and public.has_module('maschinen') and public.asset_visible('maschinen', assignee_id, shared_with));
drop policy if exists machines_write on public.machines;
drop policy if exists machines_ins on public.machines;
create policy machines_ins on public.machines for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('maschinen', true));
drop policy if exists machines_upd on public.machines;
create policy machines_upd on public.machines for update to authenticated
  using (company_id = public.my_company() and public.has_module('maschinen', true) and public.asset_visible('maschinen', assignee_id, shared_with))
  with check (company_id = public.my_company() and public.has_module('maschinen', true));
drop policy if exists machines_del on public.machines;
create policy machines_del on public.machines for delete to authenticated
  using (company_id = public.my_company() and public.has_module_del('maschinen') and public.asset_visible('maschinen', assignee_id, shared_with));

-- Service- und Wartungseinträge: nur bei sichtbaren Fahrzeugen und Maschinen (die Unterabfrage beachtet deren Regeln)
drop policy if exists slog_read on public.service_logs;
create policy slog_read on public.service_logs for select to authenticated
  using (company_id = public.my_company() and (
    (vehicle_id is not null and exists (select 1 from public.vehicles v where v.id = service_logs.vehicle_id))
    or (machine_id is not null and exists (select 1 from public.machines m where m.id = service_logs.machine_id))));
drop policy if exists slog_write on public.service_logs;
create policy slog_write on public.service_logs for all to authenticated
  using (company_id = public.my_company() and (
    (vehicle_id is not null and public.has_module('fahrzeuge', true) and exists (select 1 from public.vehicles v where v.id = service_logs.vehicle_id))
    or (machine_id is not null and public.has_module('maschinen', true) and exists (select 1 from public.machines m where m.id = service_logs.machine_id))))
  with check (company_id = public.my_company() and (
    (vehicle_id is not null and public.has_module('fahrzeuge', true) and exists (select 1 from public.vehicles v where v.id = service_logs.vehicle_id))
    or (machine_id is not null and public.has_module('maschinen', true) and exists (select 1 from public.machines m where m.id = service_logs.machine_id))));

-- Tankbelege und Quittungen: eigene wie bisher; andere nach Auswahl
drop policy if exists vreceipts_read on public.vehicle_receipts;
create policy vreceipts_read on public.vehicle_receipts for select to authenticated
  using (company_id = public.my_company() and public.has_module('fahrzeuge')
    and (profile_id = auth.uid() or public.can_person('fahrzeuge', profile_id)));
drop policy if exists vreceipts_ins on public.vehicle_receipts;
create policy vreceipts_ins on public.vehicle_receipts for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('fahrzeuge') and profile_id = auth.uid()
    and (vehicle_id is null or exists (select 1 from public.vehicles v where v.id = vehicle_receipts.vehicle_id)));
drop policy if exists vreceipts_upd on public.vehicle_receipts;
create policy vreceipts_upd on public.vehicle_receipts for update to authenticated
  using (company_id = public.my_company() and public.has_module('fahrzeuge')
    and (profile_id = auth.uid() or public.can_person('fahrzeuge', profile_id, 'bearbeiten')))
  with check (company_id = public.my_company()
    and (vehicle_id is null or exists (select 1 from public.vehicles v where v.id = vehicle_receipts.vehicle_id)));
drop policy if exists vreceipts_del on public.vehicle_receipts;
create policy vreceipts_del on public.vehicle_receipts for delete to authenticated
  using (company_id = public.my_company() and public.has_module('fahrzeuge')
    and (profile_id = auth.uid() or public.can_person('fahrzeuge', profile_id, 'loeschen')));

create or replace function public.receipt_file_ok(p text, need_admin boolean default false) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from vehicle_receipts r
    where r.file_path = p and r.company_id = public.my_company()
      and public.can_person('fahrzeuge', r.profile_id, case when need_admin then 'loeschen' else 'sehen' end))
$$;
revoke all on function public.receipt_file_ok(text, boolean) from public, anon;
grant execute on function public.receipt_file_ok(text, boolean) to authenticated;

-- Module der ganzen Firma: löschen mit dem eigenen Recht
drop policy if exists customers_del on public.customers;
create policy customers_del on public.customers for delete to authenticated
  using (company_id = public.my_company() and public.has_module_del('kunden'));
drop policy if exists sites_del on public.sites;
create policy sites_del on public.sites for delete to authenticated
  using (company_id = public.my_company() and public.has_module_del('kunden'));
drop policy if exists cdocs_del on public.customer_documents;
create policy cdocs_del on public.customer_documents for delete to authenticated
  using (company_id = public.my_company() and public.has_module_del('kunden'));
drop policy if exists contracts_del on public.contracts;
create policy contracts_del on public.contracts for delete to authenticated
  using (company_id = public.my_company() and public.has_module_del('vertraege'));
drop policy if exists leads_del on public.leads;
create policy leads_del on public.leads for delete to authenticated
  using (company_id = public.my_company() and public.has_module_del('anfragen'));
drop policy if exists expenses_del on public.expenses;
create policy expenses_del on public.expenses for delete to authenticated
  using (company_id = public.my_company() and public.has_module_del('cockpit'));
drop policy if exists moves_del on public.stock_moves;
create policy moves_del on public.stock_moves for delete to authenticated
  using (company_id = public.my_company() and public.has_module_del('lager'));

drop policy if exists plans_write on public.plans;
drop policy if exists plans_ins on public.plans;
create policy plans_ins on public.plans for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('monitoring', true));
drop policy if exists plans_upd on public.plans;
create policy plans_upd on public.plans for update to authenticated
  using (company_id = public.my_company() and public.has_module('monitoring', true))
  with check (company_id = public.my_company() and public.has_module('monitoring', true));
drop policy if exists plans_del on public.plans;
create policy plans_del on public.plans for delete to authenticated
  using (company_id = public.my_company() and public.has_module_del('monitoring'));

drop policy if exists stock_write on public.stock_items;
drop policy if exists stock_ins on public.stock_items;
create policy stock_ins on public.stock_items for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('lager', true));
drop policy if exists stock_upd on public.stock_items;
create policy stock_upd on public.stock_items for update to authenticated
  using (company_id = public.my_company() and public.has_module('lager', true))
  with check (company_id = public.my_company() and public.has_module('lager', true));
drop policy if exists stock_del on public.stock_items;
create policy stock_del on public.stock_items for delete to authenticated
  using (company_id = public.my_company() and public.has_module_del('lager'));

drop policy if exists inv_write on public.invoices;
drop policy if exists inv_ins on public.invoices;
create policy inv_ins on public.invoices for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('buchhaltung', true));
drop policy if exists inv_upd on public.invoices;
create policy inv_upd on public.invoices for update to authenticated
  using (company_id = public.my_company() and public.has_module('buchhaltung', true))
  with check (company_id = public.my_company() and public.has_module('buchhaltung', true));
drop policy if exists inv_del on public.invoices;
create policy inv_del on public.invoices for delete to authenticated
  using (company_id = public.my_company() and public.has_module_del('buchhaltung'));

-- ---------- 8) Dateien im persönlichen Ordner ----------
-- Wie bisher: der eigene Ordner. Dazu die Ordner der Personen, deren Dokumente man sieht (bearbeitet, löscht).
drop policy if exists files_read on storage.objects;
create policy files_read on storage.objects for select to authenticated using (
  bucket_id = 'files' and (storage.foldername(name))[1] = public.my_company()::text
  and ((storage.foldername(name))[2] = 'shared'
    or ((storage.foldername(name))[2] = 'personal'
      and ((storage.foldername(name))[3] = auth.uid()::text
        or public.can_person('mitarbeiterbereich', public.try_uuid((storage.foldername(name))[3]))))));
drop policy if exists files_write on storage.objects;
create policy files_write on storage.objects for insert to authenticated with check (
  bucket_id = 'files' and (storage.foldername(name))[1] = public.my_company()::text
  and ((storage.foldername(name))[2] = 'shared'
    or ((storage.foldername(name))[2] = 'personal'
      and ((storage.foldername(name))[3] = auth.uid()::text
        or public.can_person('mitarbeiterbereich', public.try_uuid((storage.foldername(name))[3]), 'bearbeiten')))));
drop policy if exists files_delete on storage.objects;
create policy files_delete on storage.objects for delete to authenticated using (
  bucket_id = 'files' and (storage.foldername(name))[1] = public.my_company()::text
  and ((storage.foldername(name))[2] = 'shared'
    or ((storage.foldername(name))[2] = 'personal'
      and ((storage.foldername(name))[3] = auth.uid()::text
        or public.can_person('mitarbeiterbereich', public.try_uuid((storage.foldername(name))[3]), 'loeschen'))))
  and (public.is_company_admin(public.my_company())
    or not exists (select 1 from public.company_settings s where s.logo_path = storage.objects.name))
  and not public.claim_file_locked(name));

-- ---------- 9) Einsatz abschliessen: nur sichtbare Aufträge ----------
create or replace function public.complete_job(j uuid, rep text, t_start text, t_end text, path text, fname text, bill jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  c uuid := public.my_company(); jb jobs; st company_settings; site sites; doc uuid; inv uuid; num text;
  mins int; crew int; lines jsonb := '[]'; title text; m record;
  mode text; it jsonb; r flat_rates; free boolean; txt text; price numeric; qty numeric; open boolean := false;
begin
  select * into jb from jobs where id = j and company_id = c;
  if jb.id is null then raise exception 'Auftrag nicht gefunden.'; end if;
  if not ((public.has_module('einsatzplanung', true) and public.job_visible(jb.assignee_id, jb.team_ids))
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
end $function$;
revoke all on function public.complete_job(uuid, text, text, text, text, text, jsonb) from public, anon;
grant execute on function public.complete_job(uuid, text, text, text, text, text, jsonb) to authenticated;

-- Ohne Anmeldung kein Zugriff
revoke all on public.permissions, public.vehicles, public.machines from anon;

select public.refs_gone_install();
