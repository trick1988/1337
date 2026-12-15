-- =====================================================================
-- Trick2 · Mängelmeldungen
-- Nach 0001–0036 im SQL Editor ausführen. Kann mehrfach laufen.
--
-- Für Gemeinden und Werkhöfe, Facility Management, Hauswartungen, Sicherheitsdienste und Handwerk: Wer einen Mangel sieht
-- (Schlagloch, defekte Lampe, Graffiti, tropfender Hahn, beschädigtes Rolltor …), meldet ihn mit Foto und Standort. Das Büro
-- teilt ihn einer Person zu, setzt eine Frist und plant bei Bedarf einen Auftrag. Erledigt wird mit Bemerkung und Foto «nachher».
-- Jede Änderung steht im Verlauf der Meldung.
--
-- Rechte:
--   Zugriff: Mängel sehen, neue Mängel melden (mit Fotos), kommentieren. Wem ein Mangel zugeteilt ist, setzt ihn auf
--   «in Arbeit» oder «erledigt» (mit Fotos).
--   Bearbeiten: alles ändern, zuteilen, Frist und Priorität setzen, ablehnen, wieder öffnen, Kategorien verwalten.
--   Löschen: Meldungen löschen.
-- Aus einem Kontrollrundgang (0036) wird ein Mangel mit einem Klick zur Meldung (mit Foto und Ort des Kontrollpunkts).
--
-- Das Modul bekommen nur Firmen, die bisher alle Module hatten (wie 0027). Der Superadmin schaltet es sonst frei.
-- =====================================================================

-- ---------- 1) Modul ----------
do $$
declare
  v_total int;
  v_full  uuid[];
begin
  if exists (select 1 from public.modules where key = 'maengel') then return; end if;
  select count(*) into v_total from public.modules;
  select coalesce(array_agg(c.id), '{}') into v_full from public.companies c
  where (select count(*) from public.company_modules cm where cm.company_id = c.id) = v_total;
  insert into public.modules (key, label, short_label, sort) values ('maengel', 'Mängelmeldungen', 'Mängel', 37);
  insert into public.company_modules (company_id, module_key)
  select x, 'maengel' from unnest(v_full) x
  on conflict do nothing;
end $$;

-- ---------- 2) Tabellen ----------
create table if not exists public.defects (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null default public.my_company() references public.companies(id) on delete cascade,
  -- fortlaufende Nummer pro Firma (M-1, M-2 …), setzt die Datenbank
  no             int not null default 0,
  title          text not null check (length(btrim(title)) between 3 and 120),
  description    text not null default '' check (length(description) <= 2000),
  category       text not null default '' check (length(category) <= 60),
  priority       text not null default 'normal' check (priority in ('tief', 'normal', 'hoch', 'dringend')),
  status         text not null default 'neu' check (status in ('neu', 'in_arbeit', 'erledigt', 'abgelehnt')),
  customer_id    uuid references public.customers(id) on delete set null,
  -- wo: Adresse oder Beschreibung und wahlweise ein Punkt auf der Karte (Schweiz und Liechtenstein)
  place          text not null default '' check (length(place) <= 200),
  lat            double precision check (lat is null or lat between 45.7 and 47.9),
  lng            double precision check (lng is null or lng between 5.9 and 10.6),
  assignee_id    uuid references public.profiles(id) on delete set null,
  due_on         date,
  -- intern = in Trick2 gemeldet, rundgang = aus einem Kontrollrundgang
  source         text not null default 'intern' check (source in ('intern', 'rundgang')),
  patrol_scan_id uuid unique references public.patrol_scans(id) on delete set null,
  job_id         uuid references public.jobs(id) on delete set null,
  -- erledigt oder abgelehnt: Bemerkung bzw. Grund
  done_note      text not null default '' check (length(done_note) <= 2000),
  done_at        timestamptz,
  done_by        uuid references public.profiles(id) on delete set null,
  created_by     uuid references public.profiles(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  check ((lat is null) = (lng is null))
);
create index if not exists defects_company_idx on public.defects (company_id, status, created_at desc);
create index if not exists defects_assignee_idx on public.defects (assignee_id) where status in ('neu', 'in_arbeit');
create unique index if not exists defects_no_idx on public.defects (company_id, no);

-- Fotos: «meldung» = vorher, «erledigt» = nachher; höchstens 6 pro Art und Meldung
create table if not exists public.defect_photos (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  defect_id   uuid not null references public.defects(id) on delete cascade,
  path        text not null check (length(path) <= 300),
  phase       text not null default 'meldung' check (phase in ('meldung', 'erledigt')),
  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists defect_photos_defect_idx on public.defect_photos (defect_id, created_at);

-- Verlauf: schreiben nur die Datenbank (Trigger) und defect_comment(); niemand ändert oder löscht Einträge
create table if not exists public.defect_events (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  defect_id   uuid not null references public.defects(id) on delete cascade,
  profile_id  uuid references public.profiles(id) on delete set null,
  person_name text not null default '',
  kind        text not null check (kind in ('erfasst', 'status', 'zuteilung', 'kommentar', 'auftrag', 'frist', 'prioritaet')),
  text        text not null default '' check (length(text) <= 2000),
  created_at  timestamptz not null default now()
);
create index if not exists defect_events_defect_idx on public.defect_events (defect_id, created_at);

-- Kategorien pro Firma (frei änderbar mit «bearbeiten»)
create table if not exists public.defect_settings (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null unique default public.my_company() references public.companies(id) on delete cascade,
  created_at  timestamptz not null default now(),
  categories  text[] not null default array['Gebäude', 'Haustechnik', 'Elektro / Beleuchtung', 'Sanitär / Wasser', 'Strasse / Weg',
    'Grünanlage', 'Abfall / Littering', 'Spielplatz', 'Vandalismus / Graffiti', 'Sicherheit', 'Winterdienst', 'Sonstiges'],
  updated_at  timestamptz not null default now()
);

-- ---------- 3) Regeln ----------
create or replace function public.defect_person() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select full_name from profiles where id = auth.uid()), '')
$$;
revoke all on function public.defect_person() from public, anon, authenticated;

-- Laufnummer pro Firma: Die Nummer einer gelöschten Meldung wird nie wieder vergeben. Nur die Datenbank schreibt hier
-- (Zeilenschutz an, keine Regel für Benutzer).
create table if not exists public.defect_counters (
  company_id uuid primary key references public.companies(id) on delete cascade,
  last_no    integer not null default 0
);
alter table public.defect_counters enable row level security;
revoke all on public.defect_counters from anon, authenticated;

create or replace function public.defects_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_edit boolean := public.has_module('maengel', true) or auth.uid() is null;
begin
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtext('defects:' || new.company_id::text));
    insert into defect_counters as c (company_id, last_no)
      values (new.company_id, coalesce((select max(no) from defects where company_id = new.company_id), 0) + 1)
      on conflict (company_id) do update set last_no = greatest(c.last_no, coalesce((select max(no) from defects where company_id = new.company_id), 0)) + 1
      returning last_no into new.no;
    new.created_by := auth.uid();
    new.created_at := now();
    new.done_at := null; new.done_by := null; new.done_note := '';
    -- Nur über defect_from_scan() entsteht eine Meldung aus einem Rundgang
    if current_setting('trick2.defect_from_scan', true) is distinct from 'on' then
      new.source := 'intern'; new.patrol_scan_id := null;
    end if;
    if not v_edit then
      -- Melden mit «Zugriff»: Das Büro teilt zu und setzt Frist und Auftrag
      new.status := 'neu'; new.assignee_id := null; new.due_on := null; new.job_id := null;
    elsif new.status in ('erledigt', 'abgelehnt') then
      new.status := 'neu';
    end if;
  elsif pg_trigger_depth() > 1 then
    -- Fremdschlüssel (Kunde, Person, Auftrag oder Scan gelöscht → leer): nur das zulassen, nichts zurücksetzen
    new.updated_at := now();
    return new;
  else
    new.company_id := old.company_id;
    new.no := old.no;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.source := old.source;
    new.patrol_scan_id := old.patrol_scan_id;
    -- Status, Erledigt-Angaben: nur über defect_status() (setzt trick2.defect_status)
    if current_setting('trick2.defect_status', true) is distinct from 'on' then
      new.status := old.status; new.done_at := old.done_at; new.done_by := old.done_by; new.done_note := old.done_note;
    end if;
  end if;
  new.updated_at := now();
  new.title := btrim(new.title);
  new.description := btrim(new.description);
  new.category := btrim(new.category);
  new.place := btrim(new.place);
  if new.customer_id is not null and not exists (select 1 from customers where id = new.customer_id and company_id = new.company_id) then
    raise exception 'Kunde nicht gefunden.';
  end if;
  if new.assignee_id is not null and new.assignee_id is distinct from (case when tg_op = 'UPDATE' then old.assignee_id end)
     and not exists (select 1 from profiles where id = new.assignee_id and company_id = new.company_id and active) then
    raise exception 'Diese Person gibt es in Ihrer Firma nicht (mehr).';
  end if;
  if new.job_id is not null and new.job_id is distinct from (case when tg_op = 'UPDATE' then old.job_id end)
     and not exists (select 1 from jobs where id = new.job_id and company_id = new.company_id) then
    raise exception 'Auftrag nicht gefunden.';
  end if;
  return new;
end $$;
drop trigger if exists defects_guard on public.defects;
create trigger defects_guard before insert or update on public.defects
  for each row execute function public.defects_guard();

-- Verlauf: was sich geändert hat, mit Person und Zeit der Datenbank
create or replace function public.defects_log() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_who text := public.defect_person();
  v_lbl text;
begin
  if tg_op = 'INSERT' then
    insert into defect_events (company_id, defect_id, profile_id, person_name, kind, text)
    values (new.company_id, new.id, auth.uid(), v_who, 'erfasst', case new.source when 'rundgang' then 'aus einem Kontrollrundgang' else '' end);
    if new.assignee_id is not null then
      insert into defect_events (company_id, defect_id, profile_id, person_name, kind, text)
      values (new.company_id, new.id, auth.uid(), v_who, 'zuteilung', coalesce((select full_name from profiles where id = new.assignee_id), ''));
    end if;
    if new.due_on is not null then
      insert into defect_events (company_id, defect_id, profile_id, person_name, kind, text)
      values (new.company_id, new.id, auth.uid(), v_who, 'frist', to_char(new.due_on, 'DD.MM.YYYY'));
    end if;
    return null;
  end if;
  if new.status is distinct from old.status then
    v_lbl := case new.status when 'neu' then 'Wieder geöffnet' when 'in_arbeit' then 'In Arbeit' when 'erledigt' then 'Erledigt' else 'Abgelehnt' end;
    insert into defect_events (company_id, defect_id, profile_id, person_name, kind, text)
    values (new.company_id, new.id, auth.uid(), v_who, 'status',
            v_lbl || case when new.status in ('erledigt', 'abgelehnt') and new.done_note <> '' then ': ' || new.done_note else '' end);
  end if;
  if new.assignee_id is distinct from old.assignee_id then
    insert into defect_events (company_id, defect_id, profile_id, person_name, kind, text)
    values (new.company_id, new.id, auth.uid(), v_who, 'zuteilung',
            coalesce((select full_name from profiles where id = new.assignee_id), 'Niemand zugeteilt'));
  end if;
  if new.due_on is distinct from old.due_on then
    insert into defect_events (company_id, defect_id, profile_id, person_name, kind, text)
    values (new.company_id, new.id, auth.uid(), v_who, 'frist', coalesce(to_char(new.due_on, 'DD.MM.YYYY'), 'Keine Frist'));
  end if;
  if new.priority is distinct from old.priority then
    insert into defect_events (company_id, defect_id, profile_id, person_name, kind, text)
    values (new.company_id, new.id, auth.uid(), v_who, 'prioritaet',
            case new.priority when 'tief' then 'Tief' when 'normal' then 'Normal' when 'hoch' then 'Hoch' else 'Dringend' end);
  end if;
  if new.job_id is not null and new.job_id is distinct from old.job_id then
    insert into defect_events (company_id, defect_id, profile_id, person_name, kind, text)
    select new.company_id, new.id, auth.uid(), v_who, 'auftrag', to_char(j.date, 'DD.MM.YYYY') || ' ' || coalesce(j.start_time::text, '') || ' · ' || j.title
    from jobs j where j.id = new.job_id;
  end if;
  return null;
end $$;
drop trigger if exists defects_log on public.defects;
create trigger defects_log after insert or update on public.defects
  for each row execute function public.defects_log();

create or replace function public.defect_photos_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare d defects;
begin
  select * into d from defects where id = new.defect_id;
  if not found then raise exception 'Meldung nicht gefunden.'; end if;
  new.company_id := d.company_id;
  new.created_by := auth.uid();
  new.created_at := now();
  if not public.file_in_company(d.company_id, new.path) then raise exception 'Ungültiges Foto.'; end if;
  if (select count(*) from defect_photos where defect_id = d.id and phase = new.phase) >= 6 then
    raise exception 'Höchstens 6 Fotos pro Meldung (und 6 beim Erledigen).';
  end if;
  return new;
end $$;
drop trigger if exists defect_photos_guard on public.defect_photos;
create trigger defect_photos_guard before insert on public.defect_photos
  for each row execute function public.defect_photos_guard();

create or replace function public.defect_settings_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then new.company_id := old.company_id; new.created_at := old.created_at; end if;
  new.updated_at := now();
  -- trimmen, leere und doppelte entfernen, Reihenfolge behalten
  select coalesce(array_agg(c order by o), '{}') into new.categories
    from (select btrim(x) c, min(o) o from unnest(new.categories) with ordinality u(x, o) where btrim(x) <> '' group by btrim(x)) s;
  if cardinality(new.categories) > 40 then raise exception 'Höchstens 40 Kategorien.'; end if;
  if exists (select 1 from unnest(new.categories) x where length(x) > 60) then raise exception 'Eine Kategorie hat höchstens 60 Zeichen.'; end if;
  return new;
end $$;
drop trigger if exists defect_settings_guard on public.defect_settings;
create trigger defect_settings_guard before insert or update on public.defect_settings
  for each row execute function public.defect_settings_guard();

-- ---------- 4) Funktionen ----------
-- Status setzen. Mit «bearbeiten» alles; wem die Meldung zugeteilt ist: «in Arbeit» und «erledigt».
-- Ablehnen verlangt einen Grund. Wieder öffnen (neu) löscht die Erledigt-Angaben, der Verlauf bleibt.
create or replace function public.defect_status(p_id uuid, p_status text, p_note text default '') returns void
language plpgsql security definer set search_path = public as $$
declare d defects;
begin
  select * into d from defects where id = p_id and company_id = public.my_company();
  if not found or not public.has_module('maengel') then raise exception 'Meldung nicht gefunden.'; end if;
  if p_status not in ('neu', 'in_arbeit', 'erledigt', 'abgelehnt') then raise exception 'Ungültiger Status.'; end if;
  if not public.has_module('maengel', true)
     and not (d.assignee_id = auth.uid() and p_status in ('in_arbeit', 'erledigt') and d.status in ('neu', 'in_arbeit')) then
    raise exception 'Diesen Status darf nur setzen, wer die Mängelmeldungen bearbeiten darf.';
  end if;
  if p_status = d.status then return; end if;
  if p_status = 'abgelehnt' and length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'Bitte den Grund für die Ablehnung angeben.'; end if;
  if length(coalesce(p_note, '')) > 2000 then raise exception 'Die Bemerkung ist zu lang (höchstens 2000 Zeichen).'; end if;
  perform set_config('trick2.defect_status', 'on', true);
  update defects set status = p_status,
    done_note = case when p_status in ('erledigt', 'abgelehnt') then btrim(coalesce(p_note, '')) else '' end,
    done_at = case when p_status in ('erledigt', 'abgelehnt') then now() end,
    done_by = case when p_status in ('erledigt', 'abgelehnt') then auth.uid() end
  where id = d.id;
  perform set_config('trick2.defect_status', 'off', true);
end $$;

-- Kommentar in den Verlauf (alle mit Zugriff)
create or replace function public.defect_comment(p_id uuid, p_text text) returns void
language plpgsql security definer set search_path = public as $$
declare d defects;
begin
  select * into d from defects where id = p_id and company_id = public.my_company();
  if not found or not public.has_module('maengel') then raise exception 'Meldung nicht gefunden.'; end if;
  if length(btrim(coalesce(p_text, ''))) < 1 then raise exception 'Bitte einen Kommentar eingeben.'; end if;
  if length(p_text) > 2000 then raise exception 'Der Kommentar ist zu lang (höchstens 2000 Zeichen).'; end if;
  insert into defect_events (company_id, defect_id, profile_id, person_name, kind, text)
  values (d.company_id, d.id, auth.uid(), public.defect_person(), 'kommentar', btrim(p_text));
end $$;

-- Mangel aus einem Kontrollrundgang als Meldung übernehmen (einmal pro Scan): Titel, Bemerkung, Ort, Kunde und Foto
create or replace function public.defect_from_scan(p_scan uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  s patrol_scans;
  r patrol_runs;
  v_id uuid;
begin
  if not public.has_module('maengel') then raise exception 'Kein Zugriff auf die Mängelmeldungen.'; end if;
  select * into s from patrol_scans where id = p_scan and company_id = public.my_company();
  if found then select * into r from patrol_runs where id = s.run_id; end if;
  -- sehen darf man den Scan, wenn man das Protokoll sehen darf (wie patrol_scans_read)
  if s.id is null or not public.has_module('rundgaenge')
     or not (public.can_person('rundgaenge', r.profile_id) or (r.profile_id is null and public.scope_all('rundgaenge'))) then
    raise exception 'Scan nicht gefunden.';
  end if;
  if s.result <> 'mangel' then raise exception 'An diesem Kontrollpunkt wurde kein Mangel festgehalten.'; end if;
  select id into v_id from defects where patrol_scan_id = s.id;
  if v_id is not null then return v_id; end if;
  perform set_config('trick2.defect_from_scan', 'on', true);
  insert into defects (company_id, title, description, place, customer_id, source, patrol_scan_id, priority)
  values (s.company_id, left('Mangel bei «' || s.cp_name || '»', 120),
          btrim(s.note || E'\n\nKontrollrundgang «' || r.route_name || '» vom ' || to_char(s.scanned_at at time zone 'Europe/Zurich', 'DD.MM.YYYY HH24:MI') || ' Uhr, ' || r.person_name),
          left(s.cp_place, 200), case when exists (select 1 from customers where id = r.customer_id) then r.customer_id end, 'rundgang', s.id, 'normal')
  returning id into v_id;
  perform set_config('trick2.defect_from_scan', 'off', true);
  if s.photo_path is not null then
    insert into defect_photos (company_id, defect_id, path, phase) values (s.company_id, v_id, s.photo_path, 'meldung');
  end if;
  return v_id;
end $$;

revoke all on function public.defect_status(uuid, text, text), public.defect_comment(uuid, text), public.defect_from_scan(uuid) from public, anon;
grant execute on function public.defect_status(uuid, text, text), public.defect_comment(uuid, text), public.defect_from_scan(uuid) to authenticated;

-- ---------- 5) Zugriff ----------
alter table public.defects enable row level security;
alter table public.defect_photos enable row level security;
alter table public.defect_events enable row level security;
alter table public.defect_settings enable row level security;
grant select, insert, update, delete on public.defects to authenticated;
grant select, insert, delete on public.defect_photos to authenticated;
grant select on public.defect_events to authenticated;
grant select, insert, update on public.defect_settings to authenticated;

drop policy if exists defects_read on public.defects;
create policy defects_read on public.defects for select to authenticated
  using (company_id = public.my_company() and public.has_module('maengel'));
-- Melden mit «Zugriff» (der Trigger setzt Status, Zuteilung und Frist zurück)
drop policy if exists defects_ins on public.defects;
create policy defects_ins on public.defects for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('maengel'));
drop policy if exists defects_upd on public.defects;
create policy defects_upd on public.defects for update to authenticated
  using (company_id = public.my_company() and public.has_module('maengel', true))
  with check (company_id = public.my_company() and public.has_module('maengel', true));
drop policy if exists defects_del on public.defects;
create policy defects_del on public.defects for delete to authenticated
  using (company_id = public.my_company() and public.has_module_del('maengel'));

drop policy if exists defect_photos_read on public.defect_photos;
create policy defect_photos_read on public.defect_photos for select to authenticated
  using (company_id = public.my_company() and public.has_module('maengel'));
-- Fotos dazu: mit «bearbeiten», wer gemeldet hat, solange neu, oder wem die Meldung zugeteilt ist (vor dem Erledigen)
drop policy if exists defect_photos_ins on public.defect_photos;
create policy defect_photos_ins on public.defect_photos for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('maengel') and exists (
    select 1 from public.defects d where d.id = defect_id and d.company_id = public.my_company()
      and (public.has_module('maengel', true)
           or (d.created_by = auth.uid() and d.status = 'neu' and phase = 'meldung')
           or (d.assignee_id = auth.uid() and d.status in ('neu', 'in_arbeit')))));
drop policy if exists defect_photos_del on public.defect_photos;
create policy defect_photos_del on public.defect_photos for delete to authenticated
  using (company_id = public.my_company() and public.has_module('maengel')
         and (public.has_module('maengel', true) or (created_by = auth.uid() and exists (
           select 1 from public.defects d where d.id = defect_id and d.status in ('neu', 'in_arbeit')))));

drop policy if exists defect_events_read on public.defect_events;
create policy defect_events_read on public.defect_events for select to authenticated
  using (company_id = public.my_company() and public.has_module('maengel'));

drop policy if exists defect_settings_read on public.defect_settings;
create policy defect_settings_read on public.defect_settings for select to authenticated
  using (company_id = public.my_company() and public.has_module('maengel'));
drop policy if exists defect_settings_ins on public.defect_settings;
create policy defect_settings_ins on public.defect_settings for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('maengel', true));
drop policy if exists defect_settings_upd on public.defect_settings;
create policy defect_settings_upd on public.defect_settings for update to authenticated
  using (company_id = public.my_company() and public.has_module('maengel', true))
  with check (company_id = public.my_company() and public.has_module('maengel', true));

-- Wer Mängel einem Kunden (Objekt) zuordnet, liest Kunden und Einsatzorte auch mit diesem Modul (wie 0036)
drop policy if exists customers_read on public.customers;
create policy customers_read on public.customers for select to authenticated using (company_id = public.my_company() and
  (public.has_module('kunden') or public.has_module('einsatzplanung') or public.has_module('monitoring') or public.has_module('buchhaltung')
   or public.has_module('anfragen') or public.has_module('vertraege') or public.has_module('biozid') or public.has_module('rundgaenge')
   or public.has_module('maengel')));
drop policy if exists sites_read on public.sites;
create policy sites_read on public.sites for select to authenticated using (company_id = public.my_company() and
  (public.has_module('kunden') or public.has_module('einsatzplanung') or public.has_module('monitoring') or public.has_module('buchhaltung')
   or public.has_module('anfragen') or public.has_module('vertraege') or public.has_module('biozid') or public.has_module('rundgaenge')
   or public.has_module('maengel')));

-- ---------- 6) Dateien (wie 0036): Fotos der Mängelmeldungen ----------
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
    or exists (select 1 from public.patrol_scans x where x.photo_path = p)
    or exists (select 1 from public.defect_photos x where x.path = p))
$$;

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
    or exists (select 1 from patrol_scans x where x.photo_path = p)
    or exists (select 1 from defect_photos x where x.path = p))
$$;
revoke all on function public.file_in_use(text) from public, anon;
grant execute on function public.file_in_use(text) to authenticated;

notify pgrst, 'reload schema';
