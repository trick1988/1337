-- =====================================================================
-- Trick2 · Mängel per QR-Code melden (ohne Anmeldung)
-- Nach 0001–0045 im SQL Editor ausführen. Kann mehrfach laufen.
--
-- Mieterinnen, Nutzer, Besucher oder der Hauswart vor Ort melden einen Schaden, ohne ein Konto zu haben: Sie scannen den
-- QR-Code am Objekt (Treppenhaus, Waschküche, Lift, Spielplatz …) mit der Handykamera, beschreiben den Mangel, hängen
-- bis zu 3 Fotos an und senden ab. Die Meldung landet als «neu» in den Mängelmeldungen der Firma, mit Kunde, Ort und
-- Kategorie des Meldepunkts. Name und Telefon/E-Mail der meldenden Person sind freiwillig.
--
-- Kein neues Modul: Meldepunkte (QR-Codes) sehen alle mit «Mängelmeldungen», anlegen und ändern dürfen sie, wer die
-- Mängelmeldungen bearbeiten darf, löschen, wer dort löschen darf.
--
-- Ohne Login schreibt nur die Edge Function trick2-meldung (Service-Rolle) über defect_qr_form() und defect_qr_report();
-- es gibt keinen direkten Zugriff auf die Datenbank. Schutz gegen Missbrauch: höchstens 5 Meldungen pro Stunde und
-- Absender (nur eine Prüfsumme der IP-Adresse wird gespeichert, nach 2 Tagen gelöscht), 30 pro Tag und Meldepunkt,
-- 200 pro Tag und Firma. Ein Meldepunkt lässt sich abschalten; der Link verrät weder Firma noch Adresse.
-- =====================================================================

-- ---------- 1) Meldepunkte ----------
-- Zufälliger Schlüssel im Link (16 Zeichen, ohne verwechselbare Zeichen): trick2.com/melden/<schluessel>
create or replace function public.defect_point_token() returns text
language plpgsql volatile set search_path = public as $$
declare
  a text := 'abcdefghjkmnpqrstuvwxyz23456789';
  b bytea;
  r text;
  i int;
begin
  loop
    -- gen_random_uuid() ist kryptografisch zufällig; die Bytes 6 und 8 tragen Version und Variante und bleiben weg
    b := decode(replace(gen_random_uuid()::text, '-', ''), 'hex') || decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
    r := '';
    foreach i in array array[0, 1, 2, 3, 4, 5, 7, 9, 10, 11, 12, 13, 14, 15, 16, 17] loop
      r := r || substr(a, (get_byte(b, i) % 31) + 1, 1);
    end loop;
    exit when not exists (select 1 from public.defect_points where token = r);
  end loop;
  return r;
end $$;

create table if not exists public.defect_points (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null default public.my_company() references public.companies(id) on delete cascade,
  token       text not null unique,
  -- was die meldende Person oben im Formular sieht, z. B. «Wohnüberbauung Lindenhof – Haus A»
  name        text not null check (length(btrim(name)) between 2 and 80),
  customer_id uuid references public.customers(id) on delete set null,
  site_id     uuid references public.sites(id) on delete set null,
  -- kommt in jede Meldung als Ort (Adresse, Gebäude, Eingang)
  place       text not null default '' check (length(place) <= 200),
  lat         double precision check (lat is null or lat between 45.7 and 47.9),
  lng         double precision check (lng is null or lng between 5.9 and 10.6),
  -- vorgewählte Kategorie im Formular (leer = die meldende Person wählt)
  category    text not null default '' check (length(category) <= 60),
  active      boolean not null default true,
  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check ((lat is null) = (lng is null))
);
-- den Schlüssel setzt der Trigger (die Funktion ist für angemeldete Personen nicht aufrufbar)
alter table public.defect_points alter column token drop default;
create index if not exists defect_points_company_idx on public.defect_points (company_id, name);

create or replace function public.defect_points_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare sc uuid;
begin
  if tg_op = 'INSERT' then
    new.token := public.defect_point_token();
    new.created_by := auth.uid();
    new.created_at := now();
  else
    new.company_id := old.company_id;
    new.token := old.token;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  new.name := btrim(new.name);
  new.place := btrim(new.place);
  new.category := btrim(new.category);
  if pg_trigger_depth() > 1 then return new; end if;   -- Kunde oder Einsatzort gelöscht: Verweis leeren lassen
  if new.site_id is not null then
    select customer_id into sc from sites where id = new.site_id and company_id = new.company_id;
    if not found then raise exception 'Einsatzort nicht gefunden.'; end if;
    if new.customer_id is null then new.customer_id := sc;
    elsif sc is distinct from new.customer_id then raise exception 'Der Einsatzort gehört nicht zu diesem Kunden.';
    end if;
  end if;
  if new.customer_id is not null and not exists (select 1 from customers where id = new.customer_id and company_id = new.company_id) then
    raise exception 'Kunde nicht gefunden.';
  end if;
  return new;
end $$;
drop trigger if exists defect_points_guard on public.defect_points;
create trigger defect_points_guard before insert or update on public.defect_points
  for each row execute function public.defect_points_guard();

alter table public.defect_points enable row level security;
grant select, insert, update, delete on public.defect_points to authenticated;
drop policy if exists defect_points_read on public.defect_points;
create policy defect_points_read on public.defect_points for select to authenticated
  using (company_id = public.my_company() and public.has_module('maengel'));
drop policy if exists defect_points_ins on public.defect_points;
create policy defect_points_ins on public.defect_points for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('maengel', true));
drop policy if exists defect_points_upd on public.defect_points;
create policy defect_points_upd on public.defect_points for update to authenticated
  using (company_id = public.my_company() and public.has_module('maengel', true))
  with check (company_id = public.my_company() and public.has_module('maengel', true));
drop policy if exists defect_points_del on public.defect_points;
create policy defect_points_del on public.defect_points for delete to authenticated
  using (company_id = public.my_company() and public.has_module_del('maengel'));

-- ---------- 2) Meldungen: Herkunft «qr», Meldepunkt und meldende Person ----------
alter table public.defects add column if not exists point_id uuid references public.defect_points(id) on delete set null;
alter table public.defects add column if not exists reporter_name text not null default '';
alter table public.defects add column if not exists reporter_contact text not null default '';
alter table public.defects drop constraint if exists defects_source_check;
alter table public.defects add constraint defects_source_check check (source in ('intern', 'rundgang', 'qr'));
alter table public.defects drop constraint if exists defects_reporter_len;
alter table public.defects add constraint defects_reporter_len check (length(reporter_name) <= 80 and length(reporter_contact) <= 120);
create index if not exists defects_point_idx on public.defects (point_id) where point_id is not null;

-- Wie 0037, dazu: Herkunft «qr», Meldepunkt und meldende Person setzt nur defect_qr_report() (trick2.defect_from_qr)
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
    if current_setting('trick2.defect_from_qr', true) is not distinct from 'on' and auth.uid() is null then
      -- aus dem QR-Formular (nur Service-Rolle, ohne Login): immer neu, ohne Zuteilung, Frist und Auftrag
      new.source := 'qr'; new.patrol_scan_id := null;
      new.status := 'neu'; new.assignee_id := null; new.due_on := null; new.job_id := null;
    else
      new.point_id := null; new.reporter_name := ''; new.reporter_contact := '';
      -- Nur über defect_from_scan() entsteht eine Meldung aus einem Rundgang
      if current_setting('trick2.defect_from_scan', true) is distinct from 'on' then
        new.source := 'intern'; new.patrol_scan_id := null;
      end if;
    end if;
    if not v_edit then
      -- Melden mit «Zugriff»: Das Büro teilt zu und setzt Frist und Auftrag
      new.status := 'neu'; new.assignee_id := null; new.due_on := null; new.job_id := null;
    elsif new.status in ('erledigt', 'abgelehnt') then
      new.status := 'neu';
    end if;
  elsif pg_trigger_depth() > 1 then
    -- Fremdschlüssel (Kunde, Person, Auftrag, Scan oder Meldepunkt gelöscht → leer): nur das zulassen, nichts zurücksetzen
    new.updated_at := now();
    return new;
  else
    new.company_id := old.company_id;
    new.no := old.no;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.source := old.source;
    new.patrol_scan_id := old.patrol_scan_id;
    new.point_id := old.point_id;
    new.reporter_name := old.reporter_name;
    new.reporter_contact := old.reporter_contact;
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
  if new.point_id is not null and tg_op = 'INSERT' and not exists (select 1 from defect_points where id = new.point_id and company_id = new.company_id) then
    raise exception 'Meldepunkt nicht gefunden.';
  end if;
  return new;
end $$;

-- ---------- 3) Schutz gegen Missbrauch (nur die Edge Function) ----------
create table if not exists public.defect_qr_rate (
  id         bigint generated always as identity primary key,
  company_id uuid not null references public.companies(id) on delete cascade,
  point_id   uuid not null references public.defect_points(id) on delete cascade,
  ip_hash    text not null check (length(ip_hash) between 8 and 64),
  created_at timestamptz not null default now()
);
create index if not exists defect_qr_rate_point_idx on public.defect_qr_rate (point_id, created_at);
create index if not exists defect_qr_rate_company_idx on public.defect_qr_rate (company_id, created_at);
alter table public.defect_qr_rate enable row level security;   -- keine Policy: kein Login liest oder schreibt die Tabelle
revoke all on public.defect_qr_rate from anon, authenticated;

-- ---------- 4) Formular und Meldung (nur Service-Rolle) ----------
-- Meldepunkt zum Link: nur wenn eingeschaltet, die Firma nicht gesperrt ist und die Mängelmeldungen hat. Sonst null.
create or replace function public.defect_qr_form(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  pt defect_points;
  co companies;
begin
  if p_token is null or p_token !~ '^[a-z2-9]{16}$' then return null; end if;
  select * into pt from defect_points where token = p_token and active;
  if not found then return null; end if;
  select * into co from companies where id = pt.company_id;
  if co.status = 'gesperrt' or not exists (select 1 from company_modules where company_id = pt.company_id and module_key = 'maengel') then
    return null;
  end if;
  -- company_id nur für die Edge Function (Logo); sie gibt die Kennung nicht ans Formular weiter
  return jsonb_build_object(
    'company_id', co.id,
    'company', co.name,
    'name', pt.name,
    'place', pt.place,
    'category', pt.category,
    'categories', to_jsonb(coalesce((select categories from defect_settings where company_id = pt.company_id),
      array['Gebäude', 'Haustechnik', 'Elektro / Beleuchtung', 'Sanitär / Wasser', 'Strasse / Weg', 'Grünanlage', 'Abfall / Littering',
            'Spielplatz', 'Vandalismus / Graffiti', 'Sicherheit', 'Winterdienst', 'Sonstiges'])));
end $$;

-- Neue Meldung aus dem QR-Formular. Gibt Firma, Meldung und Nummer zurück (für die Fotos und die Bestätigung).
create or replace function public.defect_qr_report(p_token text, p_ip_hash text, p_title text, p_description text default '',
  p_category text default '', p_room text default '', p_name text default '', p_contact text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  f jsonb := public.defect_qr_form(p_token);
  pt defect_points;
  v_title text := btrim(regexp_replace(coalesce(p_title, ''), '\s+', ' ', 'g'));
  v_desc text := btrim(coalesce(p_description, ''));
  v_cat text := btrim(coalesce(p_category, ''));
  v_room text := btrim(regexp_replace(coalesce(p_room, ''), '\s+', ' ', 'g'));
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  v_contact text := btrim(regexp_replace(coalesce(p_contact, ''), '\s+', ' ', 'g'));
  v_place text;
  d defects;
begin
  if f is null then raise exception 'Dieser QR-Code ist nicht (mehr) aktiv.'; end if;
  select * into pt from defect_points where token = p_token;
  if coalesce(length(p_ip_hash), 0) not between 8 and 64 then raise exception 'Ungültige Anfrage.'; end if;
  if length(v_title) < 3 then raise exception 'Bitte kurz beschreiben, was defekt ist.'; end if;
  if length(v_title) > 120 then raise exception 'Der Titel ist zu lang (höchstens 120 Zeichen).'; end if;
  if length(v_desc) > 2000 then raise exception 'Die Beschreibung ist zu lang (höchstens 2000 Zeichen).'; end if;
  if length(v_room) > 80 then raise exception 'Die Angabe zum Ort ist zu lang (höchstens 80 Zeichen).'; end if;
  if length(v_name) > 80 then raise exception 'Der Name ist zu lang (höchstens 80 Zeichen).'; end if;
  if length(v_contact) > 120 then raise exception 'Telefon oder E-Mail ist zu lang (höchstens 120 Zeichen).'; end if;
  -- nur bekannte Kategorien (sonst die des Meldepunkts)
  if v_cat = '' or not (f -> 'categories' ? v_cat or v_cat = pt.category) then v_cat := pt.category; end if;

  -- höchstens 5 pro Stunde und Absender, 30 pro Tag und Meldepunkt, 200 pro Tag und Firma
  perform pg_advisory_xact_lock(hashtext('defect_qr:' || pt.company_id::text));
  delete from defect_qr_rate where created_at < now() - interval '2 days';
  if (select count(*) from defect_qr_rate where company_id = pt.company_id and ip_hash = p_ip_hash and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'Sie haben in der letzten Stunde schon mehrere Meldungen gesendet. Bitte später erneut versuchen.';
  end if;
  if (select count(*) from defect_qr_rate where point_id = pt.id and created_at > now() - interval '1 day') >= 30
     or (select count(*) from defect_qr_rate where company_id = pt.company_id and created_at > now() - interval '1 day') >= 200 then
    raise exception 'Heute sind hier schon sehr viele Meldungen eingegangen. Bitte morgen erneut versuchen oder die Verwaltung direkt kontaktieren.';
  end if;
  insert into defect_qr_rate (company_id, point_id, ip_hash) values (pt.company_id, pt.id, p_ip_hash);

  v_place := left(concat_ws(' – ', nullif(pt.place, ''), nullif(v_room, '')), 200);
  if v_place = '' then v_place := left(pt.name, 200); end if;
  perform set_config('trick2.defect_from_qr', 'on', true);
  insert into defects (company_id, title, description, category, priority, customer_id, place, lat, lng, point_id, reporter_name, reporter_contact)
  values (pt.company_id, v_title, v_desc, v_cat, 'normal', pt.customer_id, v_place, pt.lat, pt.lng, pt.id, v_name, v_contact)
  returning * into d;
  perform set_config('trick2.defect_from_qr', 'off', true);
  -- Verlauf: wer (falls angegeben) und über welchen QR-Code
  update defect_events set person_name = coalesce(nullif(v_name, ''), 'Ohne Namen'), text = 'per QR-Code «' || pt.name || '»'
  where defect_id = d.id and kind = 'erfasst';
  return jsonb_build_object('company_id', d.company_id, 'id', d.id, 'no', d.no);
end $$;

-- Foto einer QR-Meldung eintragen (höchstens 3, nur in den ersten 10 Minuten, nur Dateien der Firma)
create or replace function public.defect_qr_photo(p_defect uuid, p_path text) returns void
language plpgsql security definer set search_path = public as $$
declare d defects;
begin
  select * into d from defects where id = p_defect and source = 'qr';
  if not found or d.created_at < now() - interval '10 minutes' then raise exception 'Meldung nicht gefunden.'; end if;
  if p_path is null or p_path !~ ('^' || d.company_id::text || '/shared/[0-9a-f-]{36}-[A-Za-z0-9_.-]{1,80}$') then
    raise exception 'Ungültiges Foto.';
  end if;
  if (select count(*) from defect_photos where defect_id = d.id) >= 3 then raise exception 'Höchstens 3 Fotos pro Meldung.'; end if;
  insert into defect_photos (company_id, defect_id, path, phase) values (d.company_id, d.id, p_path, 'meldung');
end $$;

revoke all on function public.defect_point_token(), public.defect_qr_form(text),
  public.defect_qr_report(text, text, text, text, text, text, text, text), public.defect_qr_photo(uuid, text) from public, anon, authenticated;
grant execute on function public.defect_qr_form(text), public.defect_qr_report(text, text, text, text, text, text, text, text),
  public.defect_qr_photo(uuid, text) to service_role;
