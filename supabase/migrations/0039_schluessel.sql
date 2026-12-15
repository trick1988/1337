-- =====================================================================
-- Trick2 · Schlüssel (Schlüsselverwaltung)
-- Nach 0001–0038 im SQL Editor ausführen. Kann mehrfach laufen.
--
-- Für Facility Management, Hauswartungen, Reinigungen und Sicherheitsdienste: Schlüssel, Bunde, Badges, Karten und Fernbedienungen
-- der Kunden pro Objekt. Jeder Schlüssel bekommt eine neutrale Nummer (S-1, S-2 …) für das Etikett, ohne Adresse. Wer ihn hat, steht
-- jederzeit fest: im Tresor, ausgegeben (an Mitarbeitende oder eine externe Person, mit Rückgabe bis), verloren oder beim Kunden.
-- Ausgabe, Rückgabe, Übergabe, Verlust, Übernahme vom Kunden und Rückgabe an den Kunden laufen nur über die Funktionen unten und
-- stehen lückenlos im Verlauf; mit Unterschrift entsteht daraus eine Schlüsselquittung. Die Inventur bestätigt, was im Tresor liegt.
--
-- Rechte:
--   Zugriff: Schlüssel sehen, eigene Schlüssel an Kolleginnen und Kollegen übergeben, zurücklegen und als verloren melden.
--   Bearbeiten: Schlüssel erfassen und ändern, ausgeben, zurücknehmen, gefunden melden, vom Kunden übernehmen, dem Kunden
--               zurückgeben, Inventur.
--   Löschen: Schlüssel löschen, die niemand ausgeliehen hat (mit dem ganzen Verlauf).
--
-- Das Modul bekommen nur Firmen, die bisher alle Module hatten (wie 0027). Der Superadmin schaltet es sonst frei.
-- =====================================================================

-- ---------- 1) Modul ----------
do $$
declare
  v_total int;
  v_full  uuid[];
begin
  if exists (select 1 from public.modules where key = 'schluessel') then return; end if;
  select count(*) into v_total from public.modules;
  select coalesce(array_agg(c.id), '{}') into v_full from public.companies c
  where (select count(*) from public.company_modules cm where cm.company_id = c.id) = v_total;
  insert into public.modules (key, label, short_label, sort) values ('schluessel', 'Schlüssel', 'Schlüssel', 39);
  insert into public.company_modules (company_id, module_key)
  select x, 'schluessel' from unnest(v_full) x
  on conflict do nothing;
end $$;

-- ---------- 2) Tabellen ----------
create table if not exists public.key_items (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null default public.my_company() references public.companies(id) on delete cascade,
  -- Nummer pro Firma für das Etikett (S-1, S-2 …), setzt die Datenbank; eine Nummer wird nie zweimal vergeben
  no           int not null default 0,
  label        text not null check (length(btrim(label)) between 2 and 120),
  kind         text not null default 'schluessel'
               check (kind in ('schluessel', 'bund', 'badge', 'karte', 'fernbedienung', 'code', 'andere')),
  qty          int not null default 1 check (qty between 1 and 99),
  customer_id  uuid references public.customers(id) on delete set null,
  site_id      uuid references public.sites(id) on delete set null,
  -- Objekt als Text: bleibt lesbar, auch wenn Kunde oder Einsatzort später gelöscht werden
  object_name  text not null default '' check (length(object_name) <= 250),
  -- wo der Schlüssel liegt, wenn er im Tresor ist (z. B. «Schlüsseltresor Büro, Fach 12»)
  storage      text not null default '' check (length(storage) <= 120),
  notes        text not null default '' check (length(notes) <= 2000),
  photo_path   text check (photo_path is null or length(photo_path) <= 300),
  -- da = im Tresor, aus = ausgegeben, verloren, kunde = beim Kunden (zurückgegeben); nur die Funktionen ändern das
  status       text not null default 'da' check (status in ('da', 'aus', 'verloren', 'kunde')),
  holder_id    uuid references public.profiles(id) on delete set null,
  holder_name  text not null default '' check (length(holder_name) <= 160),
  out_at       timestamptz,
  due_at       timestamptz,
  -- zuletzt in der Inventur als vorhanden bestätigt
  checked_at   timestamptz,
  created_by   uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists key_items_company_idx on public.key_items (company_id, status);
create index if not exists key_items_customer_idx on public.key_items (customer_id);
create index if not exists key_items_holder_idx on public.key_items (holder_id) where status = 'aus';
create unique index if not exists key_items_no_idx on public.key_items (company_id, no);

-- Verlauf: schreiben nur die Funktionen; niemand ändert oder löscht einzelne Einträge
create table if not exists public.key_moves (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  key_id      uuid not null references public.key_items(id) on delete cascade,
  -- gleiche Nummer für alle Schlüssel einer Übergabe (eine Quittung)
  batch       uuid,
  kind        text not null check (kind in ('neu', 'geaendert', 'ausgabe', 'rueckgabe', 'uebergabe', 'verloren', 'gefunden',
                                            'vom_kunden', 'an_kunde', 'kontrolle')),
  to_id       uuid references public.profiles(id) on delete set null,
  to_name     text not null default '' check (length(to_name) <= 160),
  from_name   text not null default '' check (length(from_name) <= 160),
  due_at      timestamptz,
  note        text not null default '' check (length(note) <= 1000),
  sign_path   text check (sign_path is null or length(sign_path) <= 300),
  signer      text not null default '' check (length(signer) <= 120),
  profile_id  uuid references public.profiles(id) on delete set null,
  person_name text not null default '',
  created_at  timestamptz not null default now()
);
create index if not exists key_moves_key_idx on public.key_moves (key_id, created_at);
create index if not exists key_moves_batch_idx on public.key_moves (batch) where batch is not null;
create index if not exists key_moves_company_idx on public.key_moves (company_id, created_at desc);

-- Laufnummer pro Firma (wie guard_counters): nur die Datenbank schreibt hier
create table if not exists public.key_counters (
  company_id uuid primary key references public.companies(id) on delete cascade,
  last_no    integer not null default 0
);
alter table public.key_counters enable row level security;
revoke all on public.key_counters from anon, authenticated;

-- ---------- 3) Regeln ----------
create or replace function public.key_person() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select full_name from profiles where id = auth.uid()), '')
$$;
revoke all on function public.key_person() from public, anon, authenticated;

-- Darf diese Person Schlüssel erhalten? Aktiv, in der eigenen Firma, mit dem Modul
create or replace function public.key_can_hold(p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from profiles pr
    where pr.id = p and pr.company_id = public.my_company() and pr.active and pr.closed_at is null
      and (pr.role = 'admin' or exists (select 1 from permissions pe where pe.profile_id = pr.id and pe.module_key = 'schluessel')))
$$;
revoke all on function public.key_can_hold(uuid) from public, anon, authenticated;

create or replace function public.key_log(k key_items, p_kind text, p_batch uuid, p_to uuid, p_to_name text, p_from text,
  p_due timestamptz, p_note text, p_sign text, p_signer text) returns void
language sql security definer set search_path = public as $$
  insert into key_moves (company_id, key_id, batch, kind, to_id, to_name, from_name, due_at, note, sign_path, signer, profile_id, person_name)
  values (k.company_id, k.id, p_batch, p_kind, p_to, left(coalesce(p_to_name, ''), 160), left(coalesce(p_from, ''), 160), p_due,
          left(btrim(coalesce(p_note, '')), 1000), p_sign, left(btrim(coalesce(p_signer, '')), 120), auth.uid(), public.key_person())
$$;
revoke all on function public.key_log(key_items, text, uuid, uuid, text, text, timestamptz, text, text, text) from public, anon, authenticated;

create or replace function public.key_items_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_cust text;
  v_site text;
  v_c    uuid;
  v_s    uuid;
  v_h    uuid;
  v_cb   uuid;
  v_st   text;
  v_hn   text;
  v_oa   timestamptz;
  v_da   timestamptz;
  v_ca   timestamptz;
  v_what text[] := '{}';
begin
  if tg_op = 'UPDATE' then
    -- Fremdschlüssel (Kunde, Einsatzort oder Person gelöscht → leer): nur das zulassen
    if pg_trigger_depth() > 1 and current_setting('trick2.key_change', true) is distinct from 'on' then
      v_c := new.customer_id; v_s := new.site_id; v_h := new.holder_id; v_cb := new.created_by;
      new := old;
      new.customer_id := v_c; new.site_id := v_s; new.holder_id := v_h; new.created_by := v_cb;
      return new;
    end if;
    -- Ausgabe, Rückgabe, Verlust, Inventur: nur über die Funktionen
    if current_setting('trick2.key_change', true) = 'on' then
      v_st := new.status; v_h := new.holder_id; v_hn := new.holder_name; v_oa := new.out_at; v_da := new.due_at; v_ca := new.checked_at;
      new := old;
      new.status := v_st; new.holder_id := v_h; new.holder_name := v_hn; new.out_at := v_oa; new.due_at := v_da; new.checked_at := v_ca;
      new.updated_at := now();
      return new;
    end if;
    -- Bearbeiten: nur Angaben zum Schlüssel, nie wer ihn hat
    new.company_id := old.company_id; new.no := old.no;
    new.status := old.status; new.holder_id := old.holder_id; new.holder_name := old.holder_name;
    new.out_at := old.out_at; new.due_at := old.due_at; new.checked_at := old.checked_at;
    new.created_by := old.created_by; new.created_at := old.created_at;
    new.object_name := old.object_name;
    new.updated_at := now();
  else
    perform pg_advisory_xact_lock(hashtext('key_items:' || new.company_id::text));
    insert into key_counters as c (company_id, last_no)
      values (new.company_id, coalesce((select max(no) from key_items where company_id = new.company_id), 0) + 1)
      on conflict (company_id) do update set last_no = greatest(c.last_no, coalesce((select max(no) from key_items where company_id = new.company_id), 0)) + 1
      returning last_no into new.no;
    new.status := 'da'; new.holder_id := null; new.holder_name := '';
    new.out_at := null; new.due_at := null; new.checked_at := null;
    new.created_by := auth.uid();
    new.created_at := now();
    new.updated_at := now();
  end if;
  new.label := btrim(new.label);
  new.storage := btrim(new.storage);
  new.notes := btrim(new.notes);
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
  if new.photo_path is not null and new.photo_path is distinct from (case when tg_op = 'UPDATE' then old.photo_path end)
     and not public.file_in_company(new.company_id, new.photo_path) then
    raise exception 'Ungültiges Foto.';
  end if;
  if tg_op = 'UPDATE' then
    if new.label is distinct from old.label then v_what := v_what || ('Bezeichnung: ' || old.label || ' → ' || new.label); end if;
    if new.object_name is distinct from old.object_name then
      v_what := v_what || ('Objekt: ' || coalesce(nullif(old.object_name, ''), 'ohne') || ' → ' || coalesce(nullif(new.object_name, ''), 'ohne'));
    end if;
    if new.storage is distinct from old.storage then
      v_what := v_what || ('Aufbewahrung: ' || coalesce(nullif(old.storage, ''), 'ohne') || ' → ' || coalesce(nullif(new.storage, ''), 'ohne'));
    end if;
    if new.qty is distinct from old.qty then v_what := v_what || ('Anzahl: ' || old.qty || ' → ' || new.qty); end if;
    if new.kind is distinct from old.kind then v_what := v_what || 'Art geändert'::text; end if;
    if new.photo_path is distinct from old.photo_path then v_what := v_what || 'Foto geändert'::text; end if;
    if cardinality(v_what) > 0 then
      perform public.key_log(new, 'geaendert', null, null, '', '', null, array_to_string(v_what, '; '), null, '');
    end if;
  end if;
  return new;
end $$;
drop trigger if exists key_items_guard on public.key_items;
create trigger key_items_guard before insert or update on public.key_items
  for each row execute function public.key_items_guard();

create or replace function public.key_items_created() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.key_log(new, 'neu', null, null, '', '', null, '', null, '');
  return null;
end $$;
drop trigger if exists key_items_created on public.key_items;
create trigger key_items_created after insert on public.key_items
  for each row execute function public.key_items_created();

create or replace function public.key_items_nodelete() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- Löschen der ganzen Firma (Fremdschlüssel) bleibt möglich
  if pg_trigger_depth() > 1 then return old; end if;
  if old.status = 'aus' then
    raise exception 'Der Schlüssel ist ausgegeben (%). Nehmen Sie ihn zuerst zurück.', old.holder_name;
  end if;
  return old;
end $$;
drop trigger if exists key_items_nodelete on public.key_items;
create trigger key_items_nodelete before delete on public.key_items
  for each row execute function public.key_items_nodelete();

-- ---------- 4) Funktionen ----------
-- Schlüssel der eigenen Firma laden und sperren; mit Fehlermeldung, wenn es ihn nicht gibt
create or replace function public.key_get(p_id uuid) returns key_items
language plpgsql security definer set search_path = public as $$
declare k key_items;
begin
  select * into k from key_items where id = p_id and company_id = public.my_company() for update;
  if not found or not public.has_module('schluessel') then raise exception 'Schlüssel nicht gefunden.'; end if;
  return k;
end $$;
revoke all on function public.key_get(uuid) from public, anon, authenticated;

create or replace function public.key_set(p_id uuid, p_status text, p_holder uuid, p_name text, p_out timestamptz, p_due timestamptz) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('trick2.key_change', 'on', true);
  update key_items set status = p_status, holder_id = p_holder, holder_name = left(coalesce(p_name, ''), 160), out_at = p_out, due_at = p_due
  where id = p_id;
  perform set_config('trick2.key_change', 'off', true);
end $$;
revoke all on function public.key_set(uuid, text, uuid, text, timestamptz, timestamptz) from public, anon, authenticated;

-- Unterschrift prüfen: Datei der eigenen Firma, nur zusammen mit einem Namen
create or replace function public.key_sign_ok(p_sign text, p_signer text) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if p_sign is null then return; end if;
  if length(p_sign) > 300 or not public.file_in_company(public.my_company(), p_sign) then raise exception 'Ungültige Unterschrift.'; end if;
  if length(btrim(coalesce(p_signer, ''))) < 2 then raise exception 'Bitte den Namen der Person angeben, die unterschreibt.'; end if;
end $$;
revoke all on function public.key_sign_ok(text, text) from public, anon, authenticated;

-- Ausgeben (mit «bearbeiten»): an Mitarbeitende mit dem Modul (p_to) oder an eine externe Person (p_name). Nur Schlüssel im Tresor.
-- Liefert die Nummer der Übergabe für die Quittung.
create or replace function public.key_out(p_ids uuid[], p_to uuid, p_name text, p_due timestamptz, p_note text,
  p_sign text default null, p_signer text default '') returns uuid
language plpgsql security definer set search_path = public as $$
declare
  k       key_items;
  v_batch uuid := gen_random_uuid();
  v_name  text;
  v_id    uuid;
begin
  if not public.has_module('schluessel', true) then raise exception 'Ausgeben darf nur, wer die Schlüssel bearbeiten darf.'; end if;
  if coalesce(cardinality(p_ids), 0) = 0 then raise exception 'Bitte mindestens einen Schlüssel wählen.'; end if;
  if cardinality(p_ids) > 50 then raise exception 'Höchstens 50 Schlüssel auf einmal.'; end if;
  if p_to is not null then
    if not public.key_can_hold(p_to) then raise exception 'Diese Person kann keine Schlüssel erhalten (kein Zugriff auf die Schlüssel).'; end if;
    select full_name into v_name from profiles where id = p_to;
  else
    v_name := btrim(coalesce(p_name, ''));
    if length(v_name) < 2 then raise exception 'Bitte angeben, wer den Schlüssel erhält.'; end if;
    if length(v_name) > 160 then raise exception 'Der Name ist zu lang.'; end if;
  end if;
  if p_due is not null and p_due < now() - interval '5 minutes' then raise exception 'Die Rückgabe liegt in der Vergangenheit. Bitte prüfen.'; end if;
  if p_due is not null and p_due > now() + interval '400 days' then raise exception 'Die Rückgabe liegt zu weit in der Zukunft.'; end if;
  if length(coalesce(p_note, '')) > 1000 then raise exception 'Die Notiz ist zu lang (höchstens 1000 Zeichen).'; end if;
  perform public.key_sign_ok(p_sign, p_signer);
  foreach v_id in array (select array_agg(distinct x) from unnest(p_ids) x) loop
    k := public.key_get(v_id);
    if k.status = 'aus' then raise exception 'S-% ist schon ausgegeben (%).', k.no, k.holder_name; end if;
    if k.status <> 'da' then raise exception 'S-% ist nicht im Tresor.', k.no; end if;
    perform public.key_set(k.id, 'aus', p_to, v_name, now(), p_due);
    perform public.key_log(k, 'ausgabe', v_batch, p_to, v_name, '', p_due, p_note, p_sign, p_signer);
  end loop;
  return v_batch;
end $$;

-- Zurück in den Tresor: mit «bearbeiten» jeden, sonst den eigenen Schlüssel
create or replace function public.key_back(p_id uuid, p_note text default '') returns void
language plpgsql security definer set search_path = public as $$
declare k key_items;
begin
  k := public.key_get(p_id);
  if k.status <> 'aus' then raise exception 'S-% ist nicht ausgegeben.', k.no; end if;
  if not public.has_module('schluessel', true) and k.holder_id is distinct from auth.uid() then
    raise exception 'Zurücklegen darf nur, wer den Schlüssel hat, oder wer die Schlüssel bearbeiten darf.';
  end if;
  if length(coalesce(p_note, '')) > 1000 then raise exception 'Die Notiz ist zu lang (höchstens 1000 Zeichen).'; end if;
  perform public.key_set(k.id, 'da', null, '', null, null);
  perform public.key_log(k, 'rueckgabe', null, null, '', k.holder_name, null, p_note, null, '');
end $$;

-- Übergeben an eine Kollegin oder einen Kollegen (z. B. beim Schichtwechsel): wer den Schlüssel hat, oder mit «bearbeiten».
-- Die Rückgabe bis bleibt.
create or replace function public.key_pass(p_ids uuid[], p_to uuid, p_note text default '') returns uuid
language plpgsql security definer set search_path = public as $$
declare
  k       key_items;
  v_batch uuid := gen_random_uuid();
  v_name  text;
  v_id    uuid;
begin
  if coalesce(cardinality(p_ids), 0) = 0 then raise exception 'Bitte mindestens einen Schlüssel wählen.'; end if;
  if cardinality(p_ids) > 50 then raise exception 'Höchstens 50 Schlüssel auf einmal.'; end if;
  if p_to is null or not public.key_can_hold(p_to) then raise exception 'Diese Person kann keine Schlüssel erhalten (kein Zugriff auf die Schlüssel).'; end if;
  if length(coalesce(p_note, '')) > 1000 then raise exception 'Die Notiz ist zu lang (höchstens 1000 Zeichen).'; end if;
  select full_name into v_name from profiles where id = p_to;
  foreach v_id in array (select array_agg(distinct x) from unnest(p_ids) x) loop
    k := public.key_get(v_id);
    if k.status <> 'aus' then raise exception 'S-% ist nicht ausgegeben. Schlüssel aus dem Tresor gibt die Einsatzleitung aus.', k.no; end if;
    if not public.has_module('schluessel', true) and k.holder_id is distinct from auth.uid() then
      raise exception 'Übergeben darf nur, wer den Schlüssel hat, oder wer die Schlüssel bearbeiten darf.';
    end if;
    if k.holder_id = p_to then raise exception 'S-% hat diese Person schon.', k.no; end if;
    perform public.key_set(k.id, 'aus', p_to, v_name, now(), k.due_at);
    perform public.key_log(k, 'uebergabe', v_batch, p_to, v_name, k.holder_name, k.due_at, p_note, null, '');
  end loop;
  return v_batch;
end $$;

-- Als verloren melden (mit Grund): wer ihn hat, oder mit «bearbeiten» (auch aus dem Tresor)
create or replace function public.key_lost(p_id uuid, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare k key_items;
begin
  k := public.key_get(p_id);
  if k.status = 'verloren' then raise exception 'S-% ist schon als verloren gemeldet.', k.no; end if;
  if k.status = 'kunde' then raise exception 'S-% ist beim Kunden.', k.no; end if;
  if not public.has_module('schluessel', true) and not (k.status = 'aus' and k.holder_id = auth.uid()) then
    raise exception 'Verloren melden darf nur, wer den Schlüssel hat, oder wer die Schlüssel bearbeiten darf.';
  end if;
  if length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'Bitte kurz beschreiben, wann und wo der Schlüssel verloren ging.'; end if;
  if length(p_note) > 1000 then raise exception 'Die Notiz ist zu lang (höchstens 1000 Zeichen).'; end if;
  perform public.key_set(k.id, 'verloren', null, '', null, null);
  perform public.key_log(k, 'verloren', null, null, '', k.holder_name, null, p_note, null, '');
end $$;

-- Gefunden (mit «bearbeiten»): zurück in den Tresor
create or replace function public.key_found(p_id uuid, p_note text default '') returns void
language plpgsql security definer set search_path = public as $$
declare k key_items;
begin
  if not public.has_module('schluessel', true) then raise exception 'Das darf nur, wer die Schlüssel bearbeiten darf.'; end if;
  k := public.key_get(p_id);
  if k.status <> 'verloren' then raise exception 'S-% ist nicht als verloren gemeldet.', k.no; end if;
  if length(coalesce(p_note, '')) > 1000 then raise exception 'Die Notiz ist zu lang (höchstens 1000 Zeichen).'; end if;
  perform public.key_set(k.id, 'da', null, '', null, null);
  perform public.key_log(k, 'gefunden', null, null, '', '', null, p_note, null, '');
end $$;

-- Vom Kunden übernehmen ('vom': Schlüssel im Tresor oder wieder vom Kunden) oder dem Kunden zurückgeben ('an': aus dem Tresor),
-- mit «bearbeiten», auf Wunsch mit Unterschrift für die Schlüsselquittung. Liefert die Nummer der Übergabe.
create or replace function public.key_customer(p_ids uuid[], p_dir text, p_note text default '', p_sign text default null,
  p_signer text default '') returns uuid
language plpgsql security definer set search_path = public as $$
declare
  k       key_items;
  v_batch uuid := gen_random_uuid();
  v_id    uuid;
  v_who   text;
begin
  if not public.has_module('schluessel', true) then raise exception 'Das darf nur, wer die Schlüssel bearbeiten darf.'; end if;
  if p_dir not in ('vom', 'an') then raise exception 'Ungültige Richtung.'; end if;
  if coalesce(cardinality(p_ids), 0) = 0 then raise exception 'Bitte mindestens einen Schlüssel wählen.'; end if;
  if cardinality(p_ids) > 50 then raise exception 'Höchstens 50 Schlüssel auf einmal.'; end if;
  if length(coalesce(p_note, '')) > 1000 then raise exception 'Die Notiz ist zu lang (höchstens 1000 Zeichen).'; end if;
  perform public.key_sign_ok(p_sign, p_signer);
  v_who := btrim(coalesce(p_signer, ''));
  foreach v_id in array (select array_agg(distinct x) from unnest(p_ids) x) loop
    k := public.key_get(v_id);
    if p_dir = 'vom' then
      if k.status not in ('da', 'kunde') then raise exception 'S-% ist nicht beim Kunden und nicht im Tresor.', k.no; end if;
      perform public.key_set(k.id, 'da', null, '', null, null);
      perform public.key_log(k, 'vom_kunden', v_batch, null, '', v_who, null, p_note, p_sign, p_signer);
    else
      if k.status <> 'da' then raise exception 'S-% ist nicht im Tresor.', k.no; end if;
      perform public.key_set(k.id, 'kunde', null, v_who, now(), null);
      perform public.key_log(k, 'an_kunde', v_batch, null, v_who, '', null, p_note, p_sign, p_signer);
    end if;
  end loop;
  return v_batch;
end $$;

-- Inventur (mit «bearbeiten»): Schlüssel im Tresor als vorhanden bestätigen. Liefert die Anzahl.
create or replace function public.key_check(p_ids uuid[]) returns int
language plpgsql security definer set search_path = public as $$
declare
  k     key_items;
  v_id  uuid;
  v_n   int := 0;
  v_b   uuid := gen_random_uuid();
begin
  if not public.has_module('schluessel', true) then raise exception 'Die Inventur darf nur, wer die Schlüssel bearbeiten darf.'; end if;
  if coalesce(cardinality(p_ids), 0) = 0 then raise exception 'Bitte mindestens einen Schlüssel bestätigen.'; end if;
  if cardinality(p_ids) > 2000 then raise exception 'Zu viele Schlüssel auf einmal.'; end if;
  foreach v_id in array (select array_agg(distinct x) from unnest(p_ids) x) loop
    k := public.key_get(v_id);
    if k.status <> 'da' then raise exception 'S-% ist nicht im Tresor.', k.no; end if;
    perform set_config('trick2.key_change', 'on', true);
    update key_items set checked_at = now() where id = k.id;
    perform set_config('trick2.key_change', 'off', true);
    perform public.key_log(k, 'kontrolle', v_b, null, '', '', null, '', null, '');
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

revoke all on function public.key_out(uuid[], uuid, text, timestamptz, text, text, text), public.key_back(uuid, text),
  public.key_pass(uuid[], uuid, text), public.key_lost(uuid, text), public.key_found(uuid, text),
  public.key_customer(uuid[], text, text, text, text), public.key_check(uuid[]) from public, anon;
grant execute on function public.key_out(uuid[], uuid, text, timestamptz, text, text, text), public.key_back(uuid, text),
  public.key_pass(uuid[], uuid, text), public.key_lost(uuid, text), public.key_found(uuid, text),
  public.key_customer(uuid[], text, text, text, text), public.key_check(uuid[]) to authenticated;

-- ---------- 5) Zugriff ----------
alter table public.key_items enable row level security;
alter table public.key_moves enable row level security;
grant select, insert, update, delete on public.key_items to authenticated;
grant select on public.key_moves to authenticated;

drop policy if exists key_items_read on public.key_items;
create policy key_items_read on public.key_items for select to authenticated
  using (company_id = public.my_company() and public.has_module('schluessel'));
drop policy if exists key_items_ins on public.key_items;
create policy key_items_ins on public.key_items for insert to authenticated
  with check (company_id = public.my_company() and public.has_module('schluessel', true));
drop policy if exists key_items_upd on public.key_items;
create policy key_items_upd on public.key_items for update to authenticated
  using (company_id = public.my_company() and public.has_module('schluessel', true))
  with check (company_id = public.my_company() and public.has_module('schluessel', true));
drop policy if exists key_items_del on public.key_items;
create policy key_items_del on public.key_items for delete to authenticated
  using (company_id = public.my_company() and public.has_module_del('schluessel'));

drop policy if exists key_moves_read on public.key_moves;
create policy key_moves_read on public.key_moves for select to authenticated
  using (company_id = public.my_company() and public.has_module('schluessel'));

-- Wer Schlüssel einem Objekt zuordnet, liest Kunden und Einsatzorte auch mit diesem Modul (wie 0038)
drop policy if exists customers_read on public.customers;
create policy customers_read on public.customers for select to authenticated using (company_id = public.my_company() and
  (public.has_module('kunden') or public.has_module('einsatzplanung') or public.has_module('monitoring') or public.has_module('buchhaltung')
   or public.has_module('anfragen') or public.has_module('vertraege') or public.has_module('biozid') or public.has_module('rundgaenge')
   or public.has_module('maengel') or public.has_module('wachbuch') or public.has_module('schluessel')));
drop policy if exists sites_read on public.sites;
create policy sites_read on public.sites for select to authenticated using (company_id = public.my_company() and
  (public.has_module('kunden') or public.has_module('einsatzplanung') or public.has_module('monitoring') or public.has_module('buchhaltung')
   or public.has_module('anfragen') or public.has_module('vertraege') or public.has_module('biozid') or public.has_module('rundgaenge')
   or public.has_module('maengel') or public.has_module('wachbuch') or public.has_module('schluessel')));

-- ---------- 6) Dateien (wie 0038): Fotos der Schlüssel, Unterschriften der Quittungen ----------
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
    or exists (select 1 from public.key_moves x where x.sign_path = p))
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
    or exists (select 1 from key_moves x where x.sign_path = p))
$$;
revoke all on function public.file_in_use(text) from public, anon;
grant execute on function public.file_in_use(text) to authenticated;

notify pgrst, 'reload schema';
