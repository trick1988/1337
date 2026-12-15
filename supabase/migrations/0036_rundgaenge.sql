-- =====================================================================
-- Trick2 · Kontrollrundgänge mit QR-Codes
-- Nach 0001–0035 im SQL Editor ausführen. Kann mehrfach laufen.
--
-- Für Sicherheitsdienste, Facility Management und Hauswartungen: An jedem Kontrollpunkt (Türe, Technikraum, Notausgang …)
-- hängt ein QR-Code. Ein Rundgang ist eine Liste von Kontrollpunkten (wahlweise in fester Reihenfolge). Wer den Rundgang
-- läuft, scannt jeden Punkt mit dem Handy; Trick2 hält fest, wer welchen Punkt wann kontrolliert hat, und daraus entsteht
-- das Protokoll (PDF) für die Kundin oder den Kunden.
--
-- Beweiskraft:
--   Die Zeit jedes Scans setzt die Datenbank (now()), nicht das Handy. Scans und Durchführungen entstehen nur über die
--   Funktionen unten (patrol_start, patrol_scan, patrol_finish), nie direkt: So lässt sich nichts nachträglich einfügen,
--   umdatieren oder verschieben. Nachträglich ergänzen lassen sich nur Ergebnis, Bemerkung und Foto, solange der
--   Rundgang läuft.
--   Die Codes der Kontrollpunkte liegen in einer eigenen Tabelle, die nur lesen darf, wer das Modul bearbeiten darf
--   (zum Drucken der Etiketten). Wer nur Rundgänge läuft, kennt die Codes nicht und kann Scans nicht vortäuschen.
--   Ist ein Code beschädigt, bestätigt man den Punkt «manuell» mit Grund; das steht so im Protokoll.
--
-- Rechte (wie Spesen, pro Person):
--   Zugriff: Rundgänge starten und die eigenen Protokolle sehen. Mit «Ausgewählte Personen» oder «Alle» auch die
--   Protokolle anderer. Bearbeiten: Kontrollpunkte und Rundgänge verwalten, Etiketten drucken, laufende Rundgänge
--   anderer abbrechen. Löschen: Protokolle löschen.
--
-- Das Modul bekommen nur Firmen, die bisher alle Module hatten (wie 0027). Der Superadmin schaltet es sonst frei.
-- =====================================================================

-- ---------- 1) Modul ----------
do $$
declare
  v_total int;
  v_full  uuid[];
begin
  if exists (select 1 from public.modules where key = 'rundgaenge') then return; end if;
  select count(*) into v_total from public.modules;
  select coalesce(array_agg(c.id), '{}') into v_full from public.companies c
  where (select count(*) from public.company_modules cm where cm.company_id = c.id) = v_total;
  insert into public.modules (key, label, short_label, sort) values ('rundgaenge', 'Kontrollrundgänge', 'Rundgänge', 36);
  insert into public.company_modules (company_id, module_key)
  select x, 'rundgaenge' from unnest(v_full) x
  on conflict do nothing;
end $$;

-- Protokolle sind persönliche Einträge: Rechte pro Person (nur eigene, ausgewählte Personen, alle), wie Spesen
create or replace function public.person_module(m text) returns boolean
language sql immutable as $$
  select m in ('einsatzplanung', 'zeiterfassung', 'spesen', 'personalplanung', 'fahrzeuge', 'maschinen', 'mitarbeiterbereich', 'rundgaenge')
$$;

-- ---------- 2) Tabellen ----------
create table if not exists public.checkpoints (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null default public.my_company() references public.companies(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete set null,
  name        text not null check (length(btrim(name)) between 2 and 120),
  -- wo der Code hängt (für das Etikett und den Rundgang)
  place       text not null default '' check (length(place) <= 200),
  -- was dort zu prüfen ist
  task        text not null default '' check (length(task) <= 1000),
  active      boolean not null default true,
  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists checkpoints_company_idx on public.checkpoints (company_id, name);

-- Code auf dem Etikett: 10 Zeichen ohne verwechselbare (kein I, O, 0, 1), etwa 50 Bit Zufall
create table if not exists public.checkpoint_codes (
  checkpoint_id uuid primary key references public.checkpoints(id) on delete cascade,
  company_id    uuid not null references public.companies(id) on delete cascade,
  code          text not null unique check (code ~ '^[A-HJ-NP-Z2-9]{10}$'),
  created_at    timestamptz not null default now()
);

create table if not exists public.patrol_routes (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null default public.my_company() references public.companies(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete set null,
  name        text not null check (length(btrim(name)) between 2 and 120),
  notes       text not null default '' check (length(notes) <= 1000),
  -- Kontrollpunkte in der Reihenfolge des Rundgangs
  points      uuid[] not null default '{}',
  -- true = die Punkte müssen in dieser Reihenfolge gescannt werden
  in_order    boolean not null default false,
  -- Sollzeit in Minuten (für das Protokoll)
  minutes     int check (minutes between 1 and 1440),
  active      boolean not null default true,
  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists patrol_routes_company_idx on public.patrol_routes (company_id, name);

create table if not exists public.patrol_runs (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id) on delete cascade,
  route_id      uuid references public.patrol_routes(id) on delete set null,
  route_name    text not null,
  customer_id   uuid references public.customers(id) on delete set null,
  customer_name text,
  profile_id    uuid references public.profiles(id) on delete set null,
  person_name   text not null default '',
  -- Kontrollpunkte beim Start: [{id, name, place, task}]
  plan          jsonb not null default '[]',
  in_order      boolean not null default false,
  minutes       int,
  started_at    timestamptz not null default now(),
  finished_at   timestamptz,
  status        text not null default 'laeuft' check (status in ('laeuft', 'abgeschlossen', 'abgebrochen')),
  note          text not null default '' check (length(note) <= 2000),
  closed_by     uuid references public.profiles(id) on delete set null
);
create index if not exists patrol_runs_company_idx on public.patrol_runs (company_id, started_at desc);
-- pro Person höchstens ein laufender Rundgang
create unique index if not exists patrol_runs_open on public.patrol_runs (profile_id) where status = 'laeuft';

create table if not exists public.patrol_scans (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id) on delete cascade,
  run_id        uuid not null references public.patrol_runs(id) on delete cascade,
  checkpoint_id uuid references public.checkpoints(id) on delete set null,
  cp_name       text not null,
  cp_place      text not null default '',
  -- Zeit der Datenbank, nicht des Handys
  scanned_at    timestamptz not null default now(),
  -- qr = gescannt, code = Code vom Etikett eingetippt, manuell = ohne Code bestätigt (mit Grund)
  method        text not null check (method in ('qr', 'code', 'manuell')),
  reason        text not null default '' check (length(reason) <= 500),
  result        text not null default 'ok' check (result in ('ok', 'mangel')),
  note          text not null default '' check (length(note) <= 1000),
  photo_path    text check (photo_path is null or length(photo_path) <= 300),
  unique (run_id, checkpoint_id)
);
create index if not exists patrol_scans_run_idx on public.patrol_scans (run_id, scanned_at);

-- ---------- 3) Regeln beim Speichern ----------
create or replace function public.patrol_new_code() returns text
language plpgsql volatile set search_path = public as $$
declare
  a text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  b bytea;
  r text;
  i int;
begin
  loop
    -- gen_random_uuid() ist kryptografisch zufällig; die Bytes 6 und 8 tragen Version und Variante und bleiben weg
    b := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
    r := '';
    foreach i in array array[0, 1, 2, 3, 4, 5, 9, 10, 11, 12] loop
      r := r || substr(a, (get_byte(b, i) % 32) + 1, 1);
    end loop;
    exit when not exists (select 1 from checkpoint_codes where code = r);
  end loop;
  return r;
end $$;
revoke all on function public.patrol_new_code() from public, anon, authenticated;

create or replace function public.checkpoints_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.created_at := now();
  else
    new.company_id := old.company_id;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  new.name := btrim(new.name);
  new.place := btrim(new.place);
  new.task := btrim(new.task);
  if new.customer_id is not null and not exists (select 1 from customers where id = new.customer_id and company_id = new.company_id) then
    raise exception 'Kunde nicht gefunden.';
  end if;
  return new;
end $$;
drop trigger if exists checkpoints_guard on public.checkpoints;
create trigger checkpoints_guard before insert or update on public.checkpoints
  for each row execute function public.checkpoints_guard();

-- Jeder neue Kontrollpunkt bekommt sofort seinen Code
create or replace function public.checkpoints_code() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into checkpoint_codes (checkpoint_id, company_id, code) values (new.id, new.company_id, public.patrol_new_code());
  return null;
end $$;
drop trigger if exists checkpoints_code on public.checkpoints;
create trigger checkpoints_code after insert on public.checkpoints
  for each row execute function public.checkpoints_code();

-- Gelöschte Kontrollpunkte verschwinden aus den Rundgängen (Protokolle behalten Name und Ort)
create or replace function public.checkpoints_unlink() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update patrol_routes set points = array_remove(points, old.id) where company_id = old.company_id and old.id = any(points);
  return null;
end $$;
drop trigger if exists checkpoints_unlink on public.checkpoints;
create trigger checkpoints_unlink after delete on public.checkpoints
  for each row execute function public.checkpoints_unlink();

create or replace function public.patrol_routes_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.created_at := now();
  else
    new.company_id := old.company_id;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  new.name := btrim(new.name);
  new.points := coalesce(new.points, '{}');
  if new.customer_id is not null and not exists (select 1 from customers where id = new.customer_id and company_id = new.company_id) then
    raise exception 'Kunde nicht gefunden.';
  end if;
  if cardinality(new.points) > 200 then raise exception 'Höchstens 200 Kontrollpunkte pro Rundgang.'; end if;
  if array_position(new.points, null) is not null
     or cardinality(new.points) <> (select count(distinct x) from unnest(new.points) x) then
    raise exception 'Jeder Kontrollpunkt darf nur einmal im Rundgang vorkommen.';
  end if;
  if exists (select 1 from unnest(new.points) x where not exists (select 1 from checkpoints c where c.id = x and c.company_id = new.company_id)) then
    raise exception 'Kontrollpunkt nicht gefunden.';
  end if;
  return new;
end $$;
drop trigger if exists patrol_routes_guard on public.patrol_routes;
create trigger patrol_routes_guard before insert or update on public.patrol_routes
  for each row execute function public.patrol_routes_guard();

-- ---------- 4) Rundgang laufen ----------
-- Starten: hält die aktiven Kontrollpunkte des Rundgangs fest (spätere Änderungen am Rundgang ändern das Protokoll nicht)
create or replace function public.patrol_start(p_route uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  r      patrol_routes;
  v_plan jsonb;
  v_id   uuid;
begin
  if not public.has_module('rundgaenge') then raise exception 'Kein Zugriff auf die Kontrollrundgänge.'; end if;
  select * into r from patrol_routes where id = p_route and company_id = public.my_company();
  if not found then raise exception 'Rundgang nicht gefunden.'; end if;
  if not r.active then raise exception 'Dieser Rundgang ist ausgeschaltet.'; end if;
  if exists (select 1 from patrol_runs where profile_id = auth.uid() and status = 'laeuft') then
    raise exception 'Sie haben schon einen Rundgang gestartet. Schliessen Sie ihn zuerst ab.';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'place', c.place, 'task', c.task) order by u.n), '[]'::jsonb)
    into v_plan
  from unnest(r.points) with ordinality u(id, n) join checkpoints c on c.id = u.id and c.active;
  if jsonb_array_length(v_plan) = 0 then raise exception 'Dieser Rundgang hat keine aktiven Kontrollpunkte.'; end if;
  insert into patrol_runs (company_id, route_id, route_name, customer_id, customer_name, profile_id, person_name, plan, in_order, minutes)
  values (r.company_id, r.id, r.name, r.customer_id, (select name from customers where id = r.customer_id),
          auth.uid(), coalesce((select full_name from profiles where id = auth.uid()), ''), v_plan, r.in_order, r.minutes)
  returning id into v_id;
  return v_id;
end $$;

-- Einen Punkt erfassen. p_method: 'qr' oder 'code' mit p_code, 'manuell' mit p_checkpoint und Grund (p_reason).
-- Liefert {scan, again, name, place, task, at, done, total}; again = dieser Punkt war in diesem Rundgang schon erfasst.
create or replace function public.patrol_scan(p_run uuid, p_method text, p_code text default null, p_checkpoint uuid default null,
  p_reason text default '') returns json
language plpgsql security definer set search_path = public as $$
declare
  r      patrol_runs;
  c      checkpoints;
  s      patrol_scans;
  v_cp   uuid;
  v_next jsonb;
  v_done int;
  v_again boolean := true;
begin
  select * into r from patrol_runs where id = p_run for update;
  if not found or r.profile_id is distinct from auth.uid() or r.company_id is distinct from public.my_company() then
    raise exception 'Rundgang nicht gefunden.';
  end if;
  if not public.has_module('rundgaenge') then raise exception 'Kein Zugriff auf die Kontrollrundgänge.'; end if;
  if r.status <> 'laeuft' then raise exception 'Dieser Rundgang ist schon abgeschlossen.'; end if;

  if p_method in ('qr', 'code') then
    select cc.checkpoint_id into v_cp from checkpoint_codes cc
    where cc.company_id = r.company_id and cc.code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
    if v_cp is null then raise exception 'Unbekannter Code: Er gehört zu keinem Kontrollpunkt Ihrer Firma.'; end if;
  elsif p_method = 'manuell' then
    v_cp := p_checkpoint;
    if length(btrim(coalesce(p_reason, ''))) < 3 then
      raise exception 'Bitte angeben, warum der Code nicht gescannt werden kann.';
    end if;
  else
    raise exception 'Ungültige Art der Erfassung.';
  end if;

  select * into c from checkpoints where id = v_cp and company_id = r.company_id;
  if not found then raise exception 'Kontrollpunkt nicht gefunden.'; end if;
  if not exists (select 1 from jsonb_array_elements(r.plan) e where e->>'id' = c.id::text) then
    raise exception '«%» gehört nicht zu diesem Rundgang.', c.name;
  end if;

  select * into s from patrol_scans where run_id = r.id and checkpoint_id = c.id;
  if not found then
    if r.in_order then
      -- nächster offener Punkt (gelöschte Kontrollpunkte zählen nicht)
      select e into v_next from jsonb_array_elements(r.plan) with ordinality x(e, n)
      where exists (select 1 from checkpoints z where z.id::text = e->>'id')
        and not exists (select 1 from patrol_scans y where y.run_id = r.id and y.checkpoint_id::text = e->>'id')
      order by n limit 1;
      if v_next is not null and v_next->>'id' <> c.id::text then
        raise exception 'Bitte die Reihenfolge einhalten: Als Nächstes ist «%» an der Reihe.', v_next->>'name';
      end if;
    end if;
    insert into patrol_scans (company_id, run_id, checkpoint_id, cp_name, cp_place, method, reason)
    values (r.company_id, r.id, c.id, c.name, c.place, p_method, case when p_method = 'manuell' then left(btrim(p_reason), 500) else '' end)
    returning * into s;
    v_again := false;
  end if;
  select count(*) into v_done from patrol_scans where run_id = r.id;
  return json_build_object('scan', s.id, 'again', v_again, 'name', c.name, 'place', c.place, 'task', c.task,
    'at', s.scanned_at, 'done', v_done, 'total', jsonb_array_length(r.plan));
end $$;

-- Ergebnis, Bemerkung und Foto eines Scans ergänzen (nur die eigene Person, solange der Rundgang läuft; die Zeit bleibt)
create or replace function public.patrol_scan_set(p_scan uuid, p_result text, p_note text, p_photo text default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  s patrol_scans;
  r patrol_runs;
begin
  select * into s from patrol_scans where id = p_scan;
  if found then select * into r from patrol_runs where id = s.run_id; end if;
  if s.id is null or r.profile_id is distinct from auth.uid() or r.company_id is distinct from public.my_company()
     or not public.has_module('rundgaenge') then
    raise exception 'Scan nicht gefunden.';
  end if;
  if r.status <> 'laeuft' then raise exception 'Dieser Rundgang ist schon abgeschlossen.'; end if;
  if p_result not in ('ok', 'mangel') then raise exception 'Ungültiges Ergebnis.'; end if;
  if p_result = 'mangel' and length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'Bitte den Mangel kurz beschreiben.'; end if;
  if length(coalesce(p_note, '')) > 1000 then raise exception 'Die Bemerkung ist zu lang (höchstens 1000 Zeichen).'; end if;
  if p_photo is not null and not public.file_in_company(r.company_id, p_photo) then raise exception 'Ungültiges Foto.'; end if;
  update patrol_scans set result = p_result, note = btrim(coalesce(p_note, '')), photo_path = p_photo where id = s.id;
end $$;

-- Abschliessen (p_abort = false) oder abbrechen (mit Grund). Die eigene Person; mit «bearbeiten» auch Rundgänge anderer.
create or replace function public.patrol_finish(p_run uuid, p_abort boolean default false, p_note text default '') returns void
language plpgsql security definer set search_path = public as $$
declare
  r patrol_runs;
begin
  select * into r from patrol_runs where id = p_run for update;
  if not found or r.company_id is distinct from public.my_company()
     or not (r.profile_id = auth.uid() and public.has_module('rundgaenge')
             or public.has_module('rundgaenge', true) and (r.profile_id is null or public.can_person('rundgaenge', r.profile_id, 'bearbeiten'))) then
    raise exception 'Rundgang nicht gefunden.';
  end if;
  if r.status <> 'laeuft' then raise exception 'Dieser Rundgang ist schon abgeschlossen.'; end if;
  if p_abort and length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'Bitte den Grund für den Abbruch angeben.'; end if;
  if length(coalesce(p_note, '')) > 2000 then raise exception 'Die Bemerkung ist zu lang.'; end if;
  update patrol_runs set status = case when p_abort then 'abgebrochen' else 'abgeschlossen' end, finished_at = now(),
    note = btrim(coalesce(p_note, '')), closed_by = auth.uid()
  where id = r.id;
end $$;

-- Code scannen ohne laufenden Rundgang (z. B. mit der Handykamera): welcher Punkt, in welchen Rundgängen?
create or replace function public.patrol_lookup(p_code text) returns json
language plpgsql stable security definer set search_path = public as $$
declare
  c checkpoints;
begin
  if not public.has_module('rundgaenge') then raise exception 'Kein Zugriff auf die Kontrollrundgänge.'; end if;
  select k.* into c from checkpoint_codes cc join checkpoints k on k.id = cc.checkpoint_id
  where cc.company_id = public.my_company() and cc.code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  if not found then return null; end if;
  return json_build_object('id', c.id, 'name', c.name, 'place', c.place, 'task', c.task, 'active', c.active,
    'routes', coalesce((select json_agg(json_build_object('id', r.id, 'name', r.name) order by r.name) from patrol_routes r
                        where r.company_id = c.company_id and r.active and c.id = any(r.points)), '[]'::json));
end $$;

-- Neuer Code für einen Kontrollpunkt (z. B. Etikett beschädigt oder abfotografiert): der alte gilt sofort nicht mehr
create or replace function public.checkpoint_new_code(p_id uuid) returns text
language plpgsql security definer set search_path = public as $$
declare
  v text;
begin
  if not public.has_module('rundgaenge', true) then raise exception 'Keine Berechtigung für die Kontrollrundgänge.'; end if;
  if not exists (select 1 from checkpoints where id = p_id and company_id = public.my_company()) then
    raise exception 'Kontrollpunkt nicht gefunden.';
  end if;
  v := public.patrol_new_code();
  insert into checkpoint_codes (checkpoint_id, company_id, code) values (p_id, public.my_company(), v)
  on conflict (checkpoint_id) do update set code = excluded.code, created_at = now();
  return v;
end $$;

revoke all on function public.patrol_start(uuid), public.patrol_scan(uuid, text, text, uuid, text), public.patrol_scan_set(uuid, text, text, text),
  public.patrol_finish(uuid, boolean, text), public.patrol_lookup(text), public.checkpoint_new_code(uuid) from public, anon;
grant execute on function public.patrol_start(uuid), public.patrol_scan(uuid, text, text, uuid, text), public.patrol_scan_set(uuid, text, text, text),
  public.patrol_finish(uuid, boolean, text), public.patrol_lookup(text), public.checkpoint_new_code(uuid) to authenticated;

-- ---------- 5) Zugriff ----------
alter table public.checkpoints enable row level security;
alter table public.checkpoint_codes enable row level security;
alter table public.patrol_routes enable row level security;
alter table public.patrol_runs enable row level security;
alter table public.patrol_scans enable row level security;
grant select, insert, update, delete on public.checkpoints, public.patrol_routes to authenticated;
-- Codes, Durchführungen und Scans schreiben nur die Funktionen oben
grant select on public.checkpoint_codes, public.patrol_scans to authenticated;
grant select, delete on public.patrol_runs to authenticated;

drop policy if exists checkpoints_read on public.checkpoints;
create policy checkpoints_read on public.checkpoints for select to authenticated
  using (company_id = public.my_company() and public.has_module('rundgaenge'));
drop policy if exists checkpoints_ins on public.checkpoints;
create policy checkpoints_ins on public.checkpoints for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('rundgaenge', true));
drop policy if exists checkpoints_upd on public.checkpoints;
create policy checkpoints_upd on public.checkpoints for update to authenticated
  using (company_id = public.my_company() and public.has_module('rundgaenge', true))
  with check (company_id = public.my_company() and public.has_module('rundgaenge', true));
drop policy if exists checkpoints_del on public.checkpoints;
create policy checkpoints_del on public.checkpoints for delete to authenticated
  using (company_id = public.my_company() and public.has_module_del('rundgaenge'));

drop policy if exists checkpoint_codes_read on public.checkpoint_codes;
create policy checkpoint_codes_read on public.checkpoint_codes for select to authenticated
  using (company_id = public.my_company() and public.has_module('rundgaenge', true));

drop policy if exists patrol_routes_read on public.patrol_routes;
create policy patrol_routes_read on public.patrol_routes for select to authenticated
  using (company_id = public.my_company() and public.has_module('rundgaenge'));
drop policy if exists patrol_routes_ins on public.patrol_routes;
create policy patrol_routes_ins on public.patrol_routes for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('rundgaenge', true));
drop policy if exists patrol_routes_upd on public.patrol_routes;
create policy patrol_routes_upd on public.patrol_routes for update to authenticated
  using (company_id = public.my_company() and public.has_module('rundgaenge', true))
  with check (company_id = public.my_company() and public.has_module('rundgaenge', true));
drop policy if exists patrol_routes_del on public.patrol_routes;
create policy patrol_routes_del on public.patrol_routes for delete to authenticated
  using (company_id = public.my_company() and public.has_module_del('rundgaenge'));

drop policy if exists patrol_runs_read on public.patrol_runs;
create policy patrol_runs_read on public.patrol_runs for select to authenticated
  using (company_id = public.my_company()
         and (public.can_person('rundgaenge', profile_id) or (profile_id is null and public.scope_all('rundgaenge'))));
drop policy if exists patrol_runs_del on public.patrol_runs;
create policy patrol_runs_del on public.patrol_runs for delete to authenticated
  using (company_id = public.my_company() and status <> 'laeuft'
         and (public.can_person('rundgaenge', profile_id, 'loeschen') or (profile_id is null and public.has_module_del('rundgaenge') and public.scope_all('rundgaenge'))));

drop policy if exists patrol_scans_read on public.patrol_scans;
create policy patrol_scans_read on public.patrol_scans for select to authenticated
  using (company_id = public.my_company() and exists (select 1 from public.patrol_runs r where r.id = run_id));

-- Wer Kontrollpunkte und Rundgänge einem Kunden zuordnet, liest Kunden und Einsatzorte auch mit diesem Modul (wie 0027)
drop policy if exists customers_read on public.customers;
create policy customers_read on public.customers for select to authenticated using (company_id = public.my_company() and
  (public.has_module('kunden') or public.has_module('einsatzplanung') or public.has_module('monitoring') or public.has_module('buchhaltung')
   or public.has_module('anfragen') or public.has_module('vertraege') or public.has_module('biozid') or public.has_module('rundgaenge')));
drop policy if exists sites_read on public.sites;
create policy sites_read on public.sites for select to authenticated using (company_id = public.my_company() and
  (public.has_module('kunden') or public.has_module('einsatzplanung') or public.has_module('monitoring') or public.has_module('buchhaltung')
   or public.has_module('anfragen') or public.has_module('vertraege') or public.has_module('biozid') or public.has_module('rundgaenge')));

-- ---------- 6) Dateien (wie 0028): Fotos zu Mängeln auf dem Rundgang ----------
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
    or exists (select 1 from public.qualifications x where x.file_path = p)
    or exists (select 1 from public.doc_templates x where x.layout is not null and strpos(x.layout::text, p) > 0)
    or exists (select 1 from public.patrol_scans x where x.photo_path = p))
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
    or exists (select 1 from qualifications x where x.file_path = p)
    or exists (select 1 from doc_templates x where x.layout is not null and strpos(x.layout::text, p) > 0)
    or exists (select 1 from patrol_scans x where x.photo_path = p))
$$;
revoke all on function public.file_in_use(text) from public, anon;
grant execute on function public.file_in_use(text) to authenticated;

notify pgrst, 'reload schema';
