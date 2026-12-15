-- =====================================================================
-- Trick2 · Monitoringplan: Fahrzeuge und Maschinen anpinnen
-- Nach 0001–0034 im SQL Editor ausführen. Kann mehrfach laufen.
--
-- Im Plan lässt sich neben den eigenen Artikeln auch ein Fahrzeug aus der Fahrzeugverwaltung
-- oder eine Maschine aus der Maschinenverwaltung setzen (z. B. Parkplatz eines Fahrzeugs,
-- Standort eines Kompressors). Ein Punkt verweist dann auf das Fahrzeug bzw. die Maschine:
--   plan_items.article  = '_fz' (Fahrzeug) oder '_ma' (Maschine)
--   plan_items.vehicle_id / machine_id = das Fahrzeug bzw. die Maschine
--   plan_items.ref_name = Name für die Beschriftung (Kennzeichen und Marke bzw. Name der Maschine).
--     Die Datenbank setzt ihn selbst und führt ihn nach, wenn das Fahrzeug oder die Maschine umbenannt wird.
--     So sehen auch Personen ohne Zugriff auf die Fahrzeugverwaltung die Beschriftung im Plan.
-- Setzen darf man nur Fahrzeuge und Maschinen, die man selbst sieht. Jedes Fahrzeug und jede Maschine
-- steht höchstens einmal im selben Plan. Wird ein Fahrzeug oder eine Maschine gelöscht, bleibt der Punkt
-- mit seinem Namen im Plan (samt Fotos und Bemerkung); man kann ihn dort entfernen.
-- Bei Fahrzeugen und Maschinen gibt es die Kontrolle OK oder Defekt, keinen Befall.
-- =====================================================================

alter table public.plan_items add column if not exists vehicle_id uuid references public.vehicles(id) on delete set null;
alter table public.plan_items add column if not exists machine_id uuid references public.machines(id) on delete set null;
alter table public.plan_items add column if not exists ref_name text;

alter table public.plan_items drop constraint if exists plan_items_ref_kind;
alter table public.plan_items add constraint plan_items_ref_kind check (
  (vehicle_id is null or article = '_fz') and (machine_id is null or article = '_ma')
);
create unique index if not exists plan_items_vehicle_uq on public.plan_items (plan_id, vehicle_id) where vehicle_id is not null;
create unique index if not exists plan_items_machine_uq on public.plan_items (plan_id, machine_id) where machine_id is not null;
create index if not exists plan_items_vehicle_idx on public.plan_items (vehicle_id) where vehicle_id is not null;
create index if not exists plan_items_machine_idx on public.plan_items (machine_id) where machine_id is not null;

-- Name eines Fahrzeugs bzw. einer Maschine für die Beschriftung
create or replace function public.vehicle_label(v public.vehicles) returns text
language sql immutable set search_path = public as $$
  select left(btrim(v.plate || coalesce(' · ' || nullif(btrim(concat_ws(' ', v.make, v.model)), ''), '')), 120)
$$;
create or replace function public.machine_label(m public.machines) returns text
language sql immutable set search_path = public as $$
  select left(btrim(m.name), 120)
$$;

-- ---------- Punkte im Plan: Plan, Artikel bzw. Fahrzeug oder Maschine der eigenen Firma ----------
create or replace function public.plan_items_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v public.vehicles;
  m public.machines;
begin
  if tg_op = 'INSERT' or new.plan_id is distinct from old.plan_id then
    if not exists (select 1 from plans where id = new.plan_id and company_id = new.company_id) then
      raise exception 'Plan nicht gefunden.';
    end if;
  end if;
  if tg_op = 'INSERT' or new.article is distinct from old.article then
    if tg_op = 'UPDATE' and (new.article in ('_fz', '_ma') or old.article in ('_fz', '_ma')) then
      raise exception 'Fahrzeuge und Maschinen lassen sich nicht in einen Artikel umwandeln. Entfernen Sie den Punkt und setzen Sie ihn neu.';
    elsif new.article = '_fz' then
      if new.vehicle_id is null then raise exception 'Bitte ein Fahrzeug wählen.'; end if;
    elsif new.article = '_ma' then
      if new.machine_id is null then raise exception 'Bitte eine Maschine wählen.'; end if;
    elsif not exists (select 1 from plan_articles where company_id = new.company_id and key = new.article) then
      raise exception 'Unbekannter Artikel.';
    end if;
  end if;
  if new.vehicle_id is not null and new.machine_id is not null then
    raise exception 'Ein Punkt ist entweder ein Fahrzeug oder eine Maschine.';
  end if;

  -- Fahrzeug: neu gewählt → muss zur Firma gehören und für die Person sichtbar sein
  if new.vehicle_id is not null then
    select * into v from vehicles where id = new.vehicle_id and company_id = new.company_id;
    if not found then raise exception 'Fahrzeug nicht gefunden.'; end if;
    if (tg_op = 'INSERT' or new.vehicle_id is distinct from old.vehicle_id) and auth.uid() is not null
       and not (has_module('fahrzeuge') and asset_visible('fahrzeuge', v.driver_id, v.shared_with)) then
      raise exception 'Fahrzeug nicht gefunden.';
    end if;
    new.ref_name := vehicle_label(v);
  elsif new.machine_id is not null then
    select * into m from machines where id = new.machine_id and company_id = new.company_id;
    if not found then raise exception 'Maschine nicht gefunden.'; end if;
    if (tg_op = 'INSERT' or new.machine_id is distinct from old.machine_id) and auth.uid() is not null
       and not (has_module('maschinen') and asset_visible('maschinen', m.assignee_id, m.shared_with)) then
      raise exception 'Maschine nicht gefunden.';
    end if;
    new.ref_name := machine_label(m);
  elsif tg_op = 'UPDATE' and new.article in ('_fz', '_ma') then
    -- Fahrzeug oder Maschine wurde gelöscht: der Name bleibt, wie er war
    new.ref_name := old.ref_name;
  else
    new.ref_name := null;
  end if;

  if new.article in ('_fz', '_ma') and new.status = 'befall' then
    raise exception 'Bei Fahrzeugen und Maschinen gibt es OK oder Defekt, keinen Befall.';
  end if;
  -- Beschriftung: frei, auch ausserhalb des Plans, aber nicht beliebig weit weg
  if abs(new.lx) > 20000 or abs(new.ly) > 20000 then
    raise exception 'Die Beschriftung liegt zu weit vom Plan entfernt.';
  end if;
  return new;
end $$;
drop trigger if exists plan_items_guard on public.plan_items;
create trigger plan_items_guard before insert or update on public.plan_items for each row execute function public.plan_items_guard();

-- Umbenannt: Beschriftung in allen Plänen nachführen (der Guard holt den neuen Namen selbst)
create or replace function public.plan_ref_sync() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'vehicles' then
    if public.vehicle_label(new) is distinct from public.vehicle_label(old) then
      update plan_items set ref_name = null where vehicle_id = new.id;
    end if;
  elsif public.machine_label(new) is distinct from public.machine_label(old) then
    update plan_items set ref_name = null where machine_id = new.id;
  end if;
  return null;
end $$;
drop trigger if exists vehicles_plan_ref on public.vehicles;
create trigger vehicles_plan_ref after update of plate, make, model on public.vehicles for each row execute function public.plan_ref_sync();
drop trigger if exists machines_plan_ref on public.machines;
create trigger machines_plan_ref after update of name on public.machines for each row execute function public.plan_ref_sync();
