-- Trick2 · Flächen (Zonen) einer Person zuweisen, Zonenplan als PDF in ihre Dokumente
-- Wer im Monitoring eine Fläche zeichnet, kann eine Person der Firma als zuständig wählen (oder wie bisher nur einen
-- Namen eintragen). Die App erstellt dann den Plan mit allen Markierungen als PDF und legt ihn über zone_plan_deliver
-- bei allen zuständigen Personen unter «Dokumente» ab (Art «Zonenplan»), auch wenn die zeichnende Person die
-- Dokumente der anderen sonst nicht sieht. Pro Plan und Person gibt es immer nur den neuesten Zonenplan.
-- Ohne zuständige Person bleibt alles wie bisher.

-- ---------- Zuständige Person einer Fläche ----------
alter table public.plan_areas add column if not exists assignee_id uuid references public.profiles(id) on delete set null;
create index if not exists plan_areas_assignee_idx on public.plan_areas (assignee_id) where assignee_id is not null;

-- Nur aktive Personen der eigenen Firma (eine später deaktivierte Person bleibt eingetragen, bis man sie ändert)
create or replace function public.plan_area_assignee_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.assignee_id is not null and (tg_op = 'INSERT' or new.assignee_id is distinct from old.assignee_id)
     and not exists (select 1 from profiles p where p.id = new.assignee_id and p.company_id = new.company_id
                       and p.active and p.role <> 'superadmin') then
    raise exception 'Diese Person ist nicht aktiv in Ihrer Firma.';
  end if;
  return new;
end $$;
drop trigger if exists plan_area_assignee_guard on public.plan_areas;
create trigger plan_area_assignee_guard before insert or update on public.plan_areas
  for each row execute function public.plan_area_assignee_guard();

-- ---------- Zonenpläne bei den Dokumenten ----------
alter table public.documents add column if not exists plan_id uuid references public.plans(id) on delete cascade;
alter table public.documents drop constraint if exists documents_kind_check;
alter table public.documents add constraint documents_kind_check
  check (kind in ('betreibung', 'strafregister', 'fuehrerausweis', 'vertrag', 'andere', 'zonenplan'));
create index if not exists documents_plan_idx on public.documents (plan_id) where plan_id is not null;

-- Zonenpläne entstehen nur über zone_plan_deliver (nicht von Hand hochgeladen oder umgestellt)
create or replace function public.documents_zone_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if coalesce(current_setting('trick2.zone_plan', true), '') <> 'on' and (
       (tg_op = 'INSERT' and (new.kind = 'zonenplan' or new.plan_id is not null))
    or (tg_op = 'UPDATE' and (new.plan_id is distinct from old.plan_id
          or (new.kind is distinct from old.kind and 'zonenplan' in (new.kind, old.kind))))) then
    raise exception 'Zonenpläne legt Trick2 selbst ab (Monitoring: Fläche einer Person zuweisen).';
  end if;
  return new;
end $$;
drop trigger if exists documents_zone_guard on public.documents;
create trigger documents_zone_guard before insert or update on public.documents
  for each row execute function public.documents_zone_guard();

-- ---------- Zonenplan an die zuständigen Personen verteilen ----------
-- p_file: das eben hochgeladene PDF (eigene Datei im Firmenordner «shared», jünger als ein Tag).
-- Ersetzt bei allen zuständigen Personen des Plans den bisherigen Zonenplan; wer keine Fläche mehr hat, verliert ihn.
-- p_file null: alle Zonenpläne des Plans zurückziehen (keine Zuständigen mehr, Plan wird gelöscht).
-- Liefert {"sent": [{"id", "name", "docs"}], "old": [Pfade, die nicht mehr gebraucht werden]};
-- docs = false: die Person sieht «Dokumente» nicht (ohne Zugriff auf den Mitarbeiterbereich).
create or replace function public.zone_plan_deliver(p_plan uuid, p_file text default null, p_name text default null) returns json
language plpgsql security definer set search_path = public, storage as $$
declare
  c uuid := public.my_company();
  v_plan plans%rowtype;
  v_old text[];
  v_sent json;
  v_name text := left(btrim(coalesce(p_name, '')), 200);
begin
  if c is null or not public.has_module('monitoring', true) then
    raise exception 'Keine Berechtigung für das Monitoring.';
  end if;
  select * into v_plan from plans where id = p_plan and company_id = c;
  if not found then raise exception 'Plan nicht gefunden.'; end if;

  if p_file is not null then
    if v_name = '' or v_name !~* '\.pdf$' then raise exception 'Ungültiger Dateiname.'; end if;
    if p_file not like c::text || '/shared/%' or not exists (
         select 1 from storage.objects o where o.bucket_id = 'files' and o.name = p_file
           and o.owner_id = auth.uid()::text and o.created_at > now() - interval '1 day') then
      raise exception 'Ungültige Datei.';
    end if;
  end if;

  select coalesce(array_agg(distinct d.file_path), '{}') into v_old
    from documents d where d.plan_id = p_plan and d.kind = 'zonenplan';

  perform set_config('trick2.zone_plan', 'on', true);
  delete from documents d where d.plan_id = p_plan and d.kind = 'zonenplan';

  if p_file is not null then
    with who as (
      select p.id, p.full_name, p.role,
             string_agg(a.name, ', ' order by a.name) as zones
        from plan_areas a join profiles p on p.id = a.assignee_id
       where a.plan_id = p_plan and p.company_id = c and p.active and p.role <> 'superadmin'
       group by p.id, p.full_name, p.role
    ), ins as (
      insert into documents (company_id, profile_id, kind, file_path, file_name, note, plan_id)
      select c, w.id, 'zonenplan', p_file, v_name, left('Plan «' || v_plan.name || '» · Ihre Flächen: ' || w.zones, 500), p_plan
        from who w
      returning profile_id
    )
    select coalesce(json_agg(json_build_object('id', w.id, 'name', w.full_name,
             'docs', exists (select 1 from company_modules cm where cm.company_id = c and cm.module_key = 'mitarbeiterbereich')
                     and (w.role = 'admin' or exists (select 1 from permissions pe where pe.profile_id = w.id and pe.module_key = 'mitarbeiterbereich')))
             order by w.full_name), '[]'::json)
      into v_sent
      from who w where w.id in (select profile_id from ins);
  end if;
  perform set_config('trick2.zone_plan', '', true);

  return json_build_object('sent', coalesce(v_sent, '[]'::json),
    'old', coalesce((select json_agg(f) from unnest(v_old) f where f is distinct from p_file and not public.file_in_use(f)), '[]'::json));
end $$;
revoke all on function public.zone_plan_deliver(uuid, text, text) from public, anon;
grant execute on function public.zone_plan_deliver(uuid, text, text) to authenticated;

notify pgrst, 'reload schema';
