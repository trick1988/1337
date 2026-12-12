-- Trick2 · Branchenpakete (nach 0032). Vorlagen für den Superadmin, keine
-- laufenden Abos: Änderungen und Löschen wirken nie auf bestehende Firmen.
create or replace function public.validate_module_package() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  new.name := regexp_replace(new.name, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  if new.name is null or char_length(new.name) not between 1 and 80 then
    raise exception 'Bitte einen Paketnamen mit 1 bis 80 Zeichen eingeben.';
  end if;
  -- Die Anzahl der Katalogtreffer stimmt nur ohne Duplikate, NULL oder fremde Schlüssel.
  if coalesce(cardinality(new.modules), 0) = 0 or array_ndims(new.modules) <> 1
     or cardinality(new.modules) <> (select count(*) from public.modules where key = any(new.modules)) then
    raise exception 'Bitte mindestens ein gültiges Modul wählen, jedes nur einmal.';
  end if;
  return new;
end $$;
revoke all on function public.validate_module_package() from public, anon, authenticated;

-- Nur beim Anlegen befüllen. Auch umbenannte oder entfernte Vorlagen bleiben
-- bei erneutem Ausführen unverändert. Spätere Module kommen nicht automatisch dazu.
do $$
declare
  v_keys text[] := array['anfragen','einsatzplanung','monitoring','biozid','kunden','vertraege',
    'zeiterfassung','spesen','personalplanung','lager','fahrzeuge','maschinen','nachrichten',
    'mitarbeiterbereich','buchhaltung','cockpit'];
begin
  if to_regclass('public.module_packages') is not null then return; end if;
  create table public.module_packages (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    modules text[] not null,
    created_at timestamptz not null default now()
  );
  alter table public.module_packages enable row level security;
  create unique index module_packages_name_uq on public.module_packages (lower(name));
  create trigger module_packages_validate before insert or update on public.module_packages
    for each row execute function public.validate_module_package();

  insert into public.module_packages (name, modules, created_at)
  select p.name, array(select k from unnest(v_keys) k where k <> all(p.omit)),
         now() - (5 - p.pos) * interval '1 millisecond'
  from (values
    (1, 'Schädlingsbekämpfung', array['maschinen']),
    (2, 'Facility Management', array['biozid','anfragen']),
    (3, 'Transport & Logistik', array['biozid','monitoring','maschinen','vertraege']),
    (4, 'Handwerksbetriebe', array['biozid','monitoring']),
    (5, 'Sicherheitsdienst', array['maschinen','biozid'])
  ) p(pos, name, omit);
end $$;

drop policy if exists module_packages_owner on public.module_packages;
create policy module_packages_owner on public.module_packages for all to authenticated
  using ((select public.is_superadmin())) with check ((select public.is_superadmin()));
revoke all on public.module_packages from public, anon, authenticated;
grant select, insert, update, delete on public.module_packages to authenticated;

-- Sperren und Abgleich mit der Vorschau vor jeder Änderung. Die vorhandene
-- Funktion (0024) ändert nur die Differenz und protokolliert sie.
create or replace function public.apply_module_package(
  p_company uuid, p_package uuid, p_expected text[], p_previous text[], p_replace boolean
) returns int
language plpgsql security invoker set search_path = '' as $$
declare
  v_modules text[];
  v_current text[];
begin
  if not public.is_superadmin() then raise exception 'Nur der Superadmin darf Pakete anwenden.'; end if;
  if p_replace is null then raise exception 'Bitte Ergänzen oder Ersetzen wählen.'; end if;

  select modules into v_modules from public.module_packages where id = p_package for share;
  if not found then raise exception 'Paket nicht gefunden. Bitte neu laden.'; end if;
  if p_expected is null or not (v_modules @> p_expected and v_modules <@ p_expected) then
    raise exception 'Das Paket wurde inzwischen geändert. Bitte neu laden.';
  end if;

  perform 1 from public.companies where id = p_company for update;
  if not found then raise exception 'Firma nicht gefunden.'; end if;
  v_current := array(select module_key from public.company_modules
                     where company_id = p_company order by module_key for update);
  if p_previous is null or not (v_current @> p_previous and v_current <@ p_previous) then
    raise exception 'Die Module der Firma wurden inzwischen geändert. Bitte neu laden.';
  end if;

  if not p_replace then v_modules := v_current || v_modules; end if;
  return public.set_company_modules(p_company, v_modules);
end $$;
revoke all on function public.apply_module_package(uuid, uuid, text[], text[], boolean) from public, anon;
grant execute on function public.apply_module_package(uuid, uuid, text[], text[], boolean) to authenticated;
