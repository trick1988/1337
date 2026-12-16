-- =====================================================================
-- Trick2 · Qualitätskontrolle (Reinigung prüfen, Wohnungsabnahme, Objektkontrolle)
-- Nach 0001–0042 im SQL Editor ausführen. Kann mehrfach laufen.
--
-- Für Facility Management, Reinigung und Hauswartung: eine Kontrolle prüft pro Raum oder Bereich jedes Kriterium
-- (z. B. Boden, Oberflächen, Sanitär, Abfall) mit «in Ordnung», «leichter Mangel», «schwerer Mangel» oder «nicht vorhanden».
-- Mängel bekommen eine Bemerkung und auf Wunsch ein Foto. Die Bewertung in Prozent: in Ordnung = 1, leichter Mangel = ½,
-- schwerer Mangel = 0; «nicht vorhanden» zählt nicht. Beim Abschliessen rechnet die Datenbank die Bewertung selbst und hält sie
-- fest; der Kunde kann auf dem Gerät unterschreiben. Danach ist die Kontrolle gesperrt (nur «Wieder öffnen» mit «bearbeiten»).
-- Nacharbeit plant man als Auftrag in der Einsatzplanung (kein eigenes Aufgabenmodul); die Kontrolle merkt sich den Auftrag.
-- Vorlagen (z. B. Unterhaltsreinigung, Sanitär, Wohnungsabnahme) geben Räume, Kriterien und den Zielwert vor.
-- Die Bewertungen einer Kontrolle liegen gesammelt in items (JSON), damit das Antippen vor Ort schnell bleibt:
--   [{ "name": "Büro 1", "rows": [{ "c": "Boden", "r": "ok" | "leicht" | "schwer" | "na" | null, "n": "Bemerkung", "p": "Foto" | null }] }]
--
-- Rechte:
--   Zugriff: Kontrollen und Vorlagen sehen, selbst Kontrollen durchführen, eigene Kontrollen bewerten und abschliessen,
--            eigene offene Kontrollen verwerfen.
--   Bearbeiten: Vorlagen verwalten, alle Kontrollen bewerten, abgeschlossene Kontrollen wieder öffnen.
--   Löschen: Kontrollen und Vorlagen löschen.
--
-- Das Modul bekommen nur Firmen, die bisher alle Module hatten (wie 0027). Der Superadmin schaltet es sonst frei.
-- =====================================================================

-- ---------- 1) Modul ----------
do $$
declare
  v_total int;
  v_full  uuid[];
begin
  if exists (select 1 from public.modules where key = 'qualitaet') then return; end if;
  select count(*) into v_total from public.modules;
  select coalesce(array_agg(c.id), '{}') into v_full from public.companies c
  where (select count(*) from public.company_modules cm where cm.company_id = c.id) = v_total;
  insert into public.modules (key, label, short_label, sort) values ('qualitaet', 'Qualitätskontrolle', 'Qualitätskontrolle', 43);
  insert into public.company_modules (company_id, module_key)
  select x, 'qualitaet' from unnest(v_full) x
  on conflict do nothing;
end $$;

-- ---------- 2) Tabellen ----------
create table if not exists public.qc_templates (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null default public.my_company() references public.companies(id) on delete cascade,
  name         text not null check (length(btrim(name)) between 2 and 120),
  -- reinigung = Reinigungskontrolle, abnahme = Wohnungs- oder Objektabnahme, allgemein = andere Kontrolle
  kind         text not null default 'reinigung' check (kind in ('reinigung', 'abnahme', 'allgemein')),
  -- Räume oder Bereiche als Vorschlag für eine neue Kontrolle (dürfen fehlen, z. B. wenn die Räume aus dem Objektbuch kommen)
  areas        text[] not null default '{}' check (cardinality(areas) <= 80),
  criteria     text[] not null default '{}' check (cardinality(criteria) <= 30),
  -- Zielwert in Prozent: darunter gilt die Kontrolle als «Ziel verfehlt»
  target       integer not null default 85 check (target between 50 and 100),
  notes        text not null default '' check (length(notes) <= 1000),
  active       boolean not null default true,
  created_by   uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists qc_templates_company_idx on public.qc_templates (company_id, active);

create table if not exists public.qc_checks (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null default public.my_company() references public.companies(id) on delete cascade,
  template_id   uuid references public.qc_templates(id) on delete set null,
  title         text not null check (length(btrim(title)) between 2 and 120),
  kind          text not null default 'reinigung' check (kind in ('reinigung', 'abnahme', 'allgemein')),
  customer_id   uuid references public.customers(id) on delete set null,
  site_id       uuid references public.sites(id) on delete set null,
  -- Objekt als Text: bleibt lesbar, auch wenn Kunde oder Einsatzort später gelöscht werden
  object_name   text not null default '' check (length(object_name) <= 250),
  checked_on    date not null default current_date,
  inspector_id  uuid references public.profiles(id) on delete set null,
  inspector_name text not null default '',
  -- Anwesend (z. B. Hauswart, Kundin, Mieter)
  present       text not null default '' check (length(present) <= 200),
  target        integer not null default 85 check (target between 50 and 100),
  items         jsonb not null default '[]',
  status        text not null default 'offen' check (status in ('offen', 'abgeschlossen')),
  -- Bewertung in Prozent, rechnet die Datenbank beim Abschliessen
  score         numeric check (score is null or (score >= 0 and score <= 100)),
  note          text not null default '' check (length(note) <= 2000),
  signer_name   text not null default '' check (length(signer_name) <= 120),
  sign_path     text check (sign_path is null or length(sign_path) <= 300),
  closed_at     timestamptz,
  closed_by     uuid references public.profiles(id) on delete set null,
  -- Nacharbeit als Auftrag in der Einsatzplanung
  job_id        uuid references public.jobs(id) on delete set null,
  created_by    uuid references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists qc_checks_company_idx on public.qc_checks (company_id, checked_on desc);
create index if not exists qc_checks_customer_idx on public.qc_checks (customer_id);

-- ---------- 3) Regeln ----------
-- Liste bereinigen: ohne Leerzeichen am Rand, ohne leere Einträge, jeder Eintrag nur einmal (Reihenfolge bleibt)
create or replace function public.qc_list(p text[], p_what text) returns text[]
language plpgsql immutable set search_path = public as $$
declare
  v text[];
begin
  select coalesce(array_agg(x order by i), '{}') into v
  from (select btrim(x) x, min(i) i from unnest(coalesce(p, '{}')) with ordinality u(x, i) where btrim(x) <> '' group by btrim(x)) s;
  if exists (select 1 from unnest(v) x where length(x) > 120) then
    raise exception '%', format('%s: höchstens 120 Zeichen pro Eintrag.', p_what);
  end if;
  return v;
end $$;
revoke all on function public.qc_list(text[], text) from public, anon, authenticated;

-- Bewertung in Prozent (eine Stelle nach dem Komma); null, solange kein Punkt bewertet ist
create or replace function public.qc_score(p_items jsonb) returns numeric
language sql immutable set search_path = public as $$
  select case when count(*) = 0 then null
    else round(100.0 * sum(case r when 'ok' then 1 when 'leicht' then 0.5 else 0 end) / count(*), 1) end
  from (select x ->> 'r' r from jsonb_array_elements(coalesce(p_items, '[]')) a, jsonb_array_elements(coalesce(a -> 'rows', '[]')) x) t
  where r in ('ok', 'leicht', 'schwer')
$$;
revoke all on function public.qc_score(jsonb) from public, anon;
grant execute on function public.qc_score(jsonb) to authenticated;

-- Räume und Bewertungen prüfen und bereinigen (nur bekannte Felder); neue Fotos nur aus dem Ordner der Firma
create or replace function public.qc_clean_items(p_company uuid, p_items jsonb, p_old jsonb) returns jsonb
language plpgsql stable set search_path = public as $$
declare
  a      jsonb;
  x      jsonb;
  v_rows jsonb;
  v_out  jsonb := '[]';
  v_name text;
  v_c    text;
  v_r    text;
  v_n    text;
  v_p    text;
  v_all  int := 0;
  v_old  text[];
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' then raise exception 'Ungültige Bewertung.'; end if;
  if jsonb_array_length(p_items) > 80 then raise exception 'Höchstens 80 Räume oder Bereiche pro Kontrolle.'; end if;
  -- Fotos, die schon in der Kontrolle waren, bleiben gültig
  select coalesce(array_agg(r ->> 'p'), '{}') into v_old
  from jsonb_array_elements(case when jsonb_typeof(p_old) = 'array' then p_old else '[]' end) o,
       jsonb_array_elements(case when jsonb_typeof(o -> 'rows') = 'array' then o -> 'rows' else '[]' end) r
  where jsonb_typeof(r -> 'p') = 'string';
  for a in select * from jsonb_array_elements(p_items) loop
    if jsonb_typeof(a) <> 'object' or jsonb_typeof(a -> 'name') <> 'string' or jsonb_typeof(a -> 'rows') <> 'array' then
      raise exception 'Ungültige Bewertung.';
    end if;
    v_name := btrim(a ->> 'name');
    if length(v_name) not between 1 and 120 then raise exception 'Jeder Raum braucht einen Namen (höchstens 120 Zeichen).'; end if;
    if jsonb_array_length(a -> 'rows') = 0 then raise exception '%', format('Raum «%s»: mindestens ein Kriterium.', v_name); end if;
    if jsonb_array_length(a -> 'rows') > 40 then raise exception '%', format('Raum «%s»: höchstens 40 Kriterien.', v_name); end if;
    v_rows := '[]';
    for x in select * from jsonb_array_elements(a -> 'rows') loop
      if jsonb_typeof(x) <> 'object' or jsonb_typeof(x -> 'c') <> 'string' then raise exception 'Ungültige Bewertung.'; end if;
      v_c := btrim(x ->> 'c');
      if length(v_c) not between 1 and 120 then raise exception 'Jedes Kriterium braucht einen Namen (höchstens 120 Zeichen).'; end if;
      v_r := case when jsonb_typeof(x -> 'r') = 'string' then x ->> 'r' end;
      if v_r is not null and v_r not in ('ok', 'leicht', 'schwer', 'na') then raise exception 'Ungültige Bewertung.'; end if;
      v_n := case when jsonb_typeof(x -> 'n') = 'string' then btrim(x ->> 'n') else '' end;
      if length(v_n) > 500 then raise exception 'Bemerkung: höchstens 500 Zeichen.'; end if;
      v_p := case when jsonb_typeof(x -> 'p') = 'string' then x ->> 'p' end;
      if v_p is not null and (length(v_p) > 300 or (not (v_p = any(v_old)) and not public.file_in_company(p_company, v_p))) then
        raise exception 'Ungültiges Foto.';
      end if;
      v_rows := v_rows || jsonb_build_object('c', v_c, 'r', v_r, 'n', v_n, 'p', v_p);
    end loop;
    v_all := v_all + jsonb_array_length(v_rows);
    v_out := v_out || jsonb_build_object('name', v_name, 'rows', v_rows);
  end loop;
  if v_all > 1500 then raise exception 'Höchstens 1500 Punkte pro Kontrolle.'; end if;
  return v_out;
end $$;
revoke all on function public.qc_clean_items(uuid, jsonb, jsonb) from public, anon, authenticated;

create or replace function public.qc_templates_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_cb uuid;
begin
  if tg_op = 'UPDATE' then
    -- Fremdschlüssel (Person gelöscht → leer): nur das zulassen
    if pg_trigger_depth() > 1 then
      v_cb := new.created_by;
      new := old;
      new.created_by := v_cb;
      return new;
    end if;
    new.company_id := old.company_id; new.created_by := old.created_by; new.created_at := old.created_at;
  else
    new.created_by := auth.uid();
    new.created_at := now();
  end if;
  new.name := btrim(new.name);
  new.notes := btrim(new.notes);
  new.areas := public.qc_list(new.areas, 'Räume');
  new.criteria := public.qc_list(new.criteria, 'Kriterien');
  if cardinality(new.criteria) = 0 then raise exception 'Bitte mindestens ein Kriterium angeben.'; end if;
  if cardinality(new.criteria) > 30 then raise exception 'Höchstens 30 Kriterien pro Vorlage.'; end if;
  if cardinality(new.areas) > 80 then raise exception 'Höchstens 80 Räume pro Vorlage.'; end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists qc_templates_guard on public.qc_templates;
create trigger qc_templates_guard before insert or update on public.qc_templates
  for each row execute function public.qc_templates_guard();

create or replace function public.qc_checks_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_cust  text;
  v_site  text;
  v_job   uuid;
  v_t     uuid; v_c uuid; v_s uuid; v_i uuid; v_cl uuid; v_cb uuid;
  v_open  int;
begin
  if tg_op = 'UPDATE' then
    -- Fremdschlüssel (Vorlage, Kunde, Einsatzort, Auftrag oder Person gelöscht → leer): nur das zulassen
    if pg_trigger_depth() > 1 then
      v_t := new.template_id; v_c := new.customer_id; v_s := new.site_id;
      v_job := new.job_id; v_i := new.inspector_id; v_cl := new.closed_by; v_cb := new.created_by;
      new := old;
      new.template_id := v_t; new.customer_id := v_c; new.site_id := v_s; new.job_id := v_job;
      new.inspector_id := v_i; new.closed_by := v_cl; new.created_by := v_cb;
      return new;
    end if;
    if old.status = 'abgeschlossen' then
      v_job := new.job_id;
      if new.status = 'offen' then
        -- Wieder öffnen: nur mit «bearbeiten»; Bewertung und Unterschrift gelten dann nicht mehr
        if not public.has_module('qualitaet', true) then
          raise exception 'Eine abgeschlossene Kontrolle öffnet nur, wer die Qualitätskontrolle bearbeiten darf.';
        end if;
        new := old;
        new.status := 'offen'; new.score := null; new.closed_at := null; new.closed_by := null;
        new.sign_path := null; new.signer_name := '';
      else
        -- Abgeschlossen: gesperrt, nur die Nacharbeit (Auftrag) lässt sich verknüpfen
        new := old;
      end if;
      if v_job is distinct from old.job_id and v_job is not null
         and not exists (select 1 from jobs where id = v_job and company_id = old.company_id) then
        raise exception 'Auftrag nicht gefunden.';
      end if;
      new.job_id := v_job;
      new.updated_at := now();
      return new;
    end if;
    new.company_id := old.company_id; new.created_by := old.created_by; new.created_at := old.created_at;
    new.inspector_id := old.inspector_id; new.inspector_name := old.inspector_name;
    new.template_id := old.template_id; new.kind := old.kind; new.object_name := old.object_name;
    new.job_id := old.job_id;
  else
    new.created_by := auth.uid();
    new.inspector_id := auth.uid();
    new.inspector_name := coalesce((select full_name from profiles where id = auth.uid()), '');
    new.created_at := now();
    new.job_id := null;
    if new.template_id is not null and not exists (select 1 from qc_templates where id = new.template_id and company_id = new.company_id) then
      raise exception 'Vorlage nicht gefunden.';
    end if;
  end if;
  new.title := btrim(new.title);
  new.present := btrim(new.present);
  new.note := btrim(new.note);
  new.signer_name := btrim(new.signer_name);
  if new.checked_on is null then new.checked_on := current_date; end if;
  if new.checked_on < date '2000-01-01' or new.checked_on > current_date + 366 then raise exception 'Bitte ein gültiges Datum angeben.'; end if;
  -- Objekt: Kunde und Einsatzort derselben Firma; ohne Kunde gilt der Kunde des Einsatzorts
  if new.site_id is not null and new.customer_id is null then
    select customer_id into new.customer_id from sites where id = new.site_id and company_id = new.company_id;
  end if;
  if new.customer_id is not null then
    select name into v_cust from customers where id = new.customer_id and company_id = new.company_id;
    if v_cust is null then raise exception 'Kunde nicht gefunden.'; end if;
  end if;
  if new.site_id is not null then
    select name into v_site from sites where id = new.site_id and company_id = new.company_id and customer_id = new.customer_id;
    if v_site is null then raise exception 'Einsatzort nicht gefunden.'; end if;
  end if;
  if tg_op = 'INSERT' or new.customer_id is distinct from old.customer_id or new.site_id is distinct from old.site_id then
    new.object_name := left(concat_ws(' · ', v_cust, nullif(btrim(v_site), '')), 250);
  end if;
  new.items := public.qc_clean_items(new.company_id, new.items, case when tg_op = 'UPDATE' then old.items end);

  if new.status = 'abgeschlossen' then
    select count(*) into v_open
    from jsonb_array_elements(new.items) a, jsonb_array_elements(a -> 'rows') x where x ->> 'r' is null;
    if jsonb_array_length(new.items) = 0 then raise exception 'Die Kontrolle hat noch keine Räume.'; end if;
    if v_open > 0 then raise exception '%', format('Bitte zuerst alle Punkte bewerten (%s offen).', v_open); end if;
    new.score := public.qc_score(new.items);
    if new.score is null then raise exception 'Mindestens ein Punkt muss bewertet sein (nicht alles «nicht vorhanden»).'; end if;
    if new.sign_path is not null then
      if not public.file_in_company(new.company_id, new.sign_path) then raise exception 'Ungültige Unterschrift.'; end if;
      if new.signer_name = '' then raise exception 'Bitte den Namen der Person angeben, die unterschreibt.'; end if;
    else
      new.signer_name := '';
    end if;
    new.closed_at := now();
    new.closed_by := auth.uid();
  else
    new.score := null; new.closed_at := null; new.closed_by := null;
    new.sign_path := null; new.signer_name := '';
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists qc_checks_guard on public.qc_checks;
create trigger qc_checks_guard before insert or update on public.qc_checks
  for each row execute function public.qc_checks_guard();

-- ---------- 4) Zugriff ----------
alter table public.qc_templates enable row level security;
alter table public.qc_checks enable row level security;
grant select, insert, update, delete on public.qc_templates, public.qc_checks to authenticated;

drop policy if exists qc_templates_read on public.qc_templates;
create policy qc_templates_read on public.qc_templates for select to authenticated
  using (company_id = public.my_company() and public.has_module('qualitaet'));
drop policy if exists qc_templates_ins on public.qc_templates;
create policy qc_templates_ins on public.qc_templates for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('qualitaet', true));
drop policy if exists qc_templates_upd on public.qc_templates;
create policy qc_templates_upd on public.qc_templates for update to authenticated
  using (company_id = public.my_company() and public.has_module('qualitaet', true))
  with check (company_id = public.my_company() and public.has_module('qualitaet', true));
drop policy if exists qc_templates_del on public.qc_templates;
create policy qc_templates_del on public.qc_templates for delete to authenticated
  using (company_id = public.my_company() and public.has_module_del('qualitaet'));

drop policy if exists qc_checks_read on public.qc_checks;
create policy qc_checks_read on public.qc_checks for select to authenticated
  using (company_id = public.my_company() and public.has_module('qualitaet'));
drop policy if exists qc_checks_ins on public.qc_checks;
create policy qc_checks_ins on public.qc_checks for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('qualitaet'));
-- Bewerten: mit «bearbeiten» alle Kontrollen, sonst die eigenen
drop policy if exists qc_checks_upd on public.qc_checks;
create policy qc_checks_upd on public.qc_checks for update to authenticated
  using (company_id = public.my_company() and (public.has_module('qualitaet', true)
    or (public.has_module('qualitaet') and created_by = auth.uid())))
  with check (company_id = public.my_company() and public.has_module('qualitaet'));
-- Löschen: mit «löschen» alle, sonst die eigene, noch offene Kontrolle verwerfen
drop policy if exists qc_checks_del on public.qc_checks;
create policy qc_checks_del on public.qc_checks for delete to authenticated
  using (company_id = public.my_company() and (public.has_module_del('qualitaet')
    or (public.has_module('qualitaet') and created_by = auth.uid() and status = 'offen')));

-- Wer Kontrollen einem Objekt zuordnet, liest Kunden und Einsatzorte auch mit diesem Modul (wie 0042)
drop policy if exists customers_read on public.customers;
create policy customers_read on public.customers for select to authenticated using (company_id = public.my_company() and
  (public.has_module('kunden') or public.has_module('einsatzplanung') or public.has_module('monitoring') or public.has_module('buchhaltung')
   or public.has_module('anfragen') or public.has_module('vertraege') or public.has_module('biozid') or public.has_module('rundgaenge')
   or public.has_module('maengel') or public.has_module('wachbuch') or public.has_module('schluessel') or public.has_module('zaehler')
   or public.has_module('objektbuch') or public.has_module('qualitaet')));
drop policy if exists sites_read on public.sites;
create policy sites_read on public.sites for select to authenticated using (company_id = public.my_company() and
  (public.has_module('kunden') or public.has_module('einsatzplanung') or public.has_module('monitoring') or public.has_module('buchhaltung')
   or public.has_module('anfragen') or public.has_module('vertraege') or public.has_module('biozid') or public.has_module('rundgaenge')
   or public.has_module('maengel') or public.has_module('wachbuch') or public.has_module('schluessel') or public.has_module('zaehler')
   or public.has_module('objektbuch') or public.has_module('qualitaet')));

-- ---------- 5) Dateien (wie 0041): Fotos der Mängel und Unterschrift ----------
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
    or exists (select 1 from public.defect_photos x where x.path = p)
    or exists (select 1 from public.guard_entry_photos x where x.path = p)
    or exists (select 1 from public.guard_orders x where x.file_path = p)
    or exists (select 1 from public.key_items x where x.photo_path = p)
    or exists (select 1 from public.key_moves x where x.sign_path = p)
    or exists (select 1 from public.meter_readings x where x.photo_path = p)
    or exists (select 1 from public.qc_checks x where x.sign_path = p or strpos(x.items::text, p) > 0))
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
    or exists (select 1 from defect_photos x where x.path = p)
    or exists (select 1 from guard_entry_photos x where x.path = p)
    or exists (select 1 from guard_orders x where x.file_path = p)
    or exists (select 1 from key_items x where x.photo_path = p)
    or exists (select 1 from key_moves x where x.sign_path = p)
    or exists (select 1 from meter_readings x where x.photo_path = p)
    or exists (select 1 from qc_checks x where x.sign_path = p or strpos(x.items::text, p) > 0))
$$;
revoke all on function public.file_in_use(text) from public, anon;
grant execute on function public.file_in_use(text) to authenticated;

notify pgrst, 'reload schema';
