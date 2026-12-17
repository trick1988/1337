-- Trick2 · 0047: QR-Code pro Falle bzw. Objekt im Monitoringplan, neuer QR-Code für einen Meldepunkt (Mängel)
--
-- Fallen: Pro Punkt im Plan (Falle, Köderbox, Fahrzeug, Maschine …) lässt sich ein QR-Code erstellen, neu erzeugen (das alte
-- Etikett gilt dann nicht mehr) oder löschen. Der QR-Code enthält nur die Adresse trick2.com/#/f/<CODE>: Wer ihn scannt, muss
-- sich anmelden und sieht die Falle nur in der eigenen Firma mit Zugriff auf «Monitoringpläne» (Regeln items_read von plan_items).
-- Erstellen, erneuern und löschen nur mit «bearbeiten». Den Code setzen nur die Funktionen unten (nicht frei wählbar).
--
-- Meldepunkte (0046_qr_meldung.sql): «Neuer QR-Code» erzeugt einen neuen Schlüssel, das alte Plakat funktioniert danach nicht mehr.
--
-- Ohne Zugriff (nicht angemeldet, andere Firma, kein Recht): Weiterleitung auf die Website der Firma, die den QR-Code erstellt hat.
-- Die Adresse legt der Admin unter Einstellungen fest («Weiterleitung für QR-Codes», leer = Website der Firma). qr_landing verrät
-- nur Firmenname und diese Adresse, nie Falle, Plan, Kunde oder Ort. Gilt für Fallen (#/f/), Kontrollpunkte (#/k/),
-- Schlüssel (#/s/) und Messstellen (#/z/).
-- Läuft auch mehrfach ohne Fehler.

-- ---------- 1) Code pro Punkt im Plan ----------
alter table public.plan_items add column if not exists qr_code text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'plan_items_qr_code_check') then
    alter table public.plan_items add constraint plan_items_qr_code_check check (qr_code is null or qr_code ~ '^[A-HJ-NP-Z2-9]{10}$');
  end if;
end $$;
create unique index if not exists plan_items_qr_uq on public.plan_items (qr_code) where qr_code is not null;

-- Code nur über plan_item_qr / plan_qr_all: beim Anlegen leer, beim Ändern unverändert
create or replace function public.plan_items_qr_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_setting('trick2.plan_item_qr', true) is distinct from 'on' then
    if tg_op = 'INSERT' then new.qr_code := null; else new.qr_code := old.qr_code; end if;
  end if;
  return new;
end $$;
drop trigger if exists plan_items_qr_guard on public.plan_items;
create trigger plan_items_qr_guard before insert or update on public.plan_items
  for each row execute function public.plan_items_qr_guard();

-- Zufälliger Code mit 10 Zeichen ohne verwechselbare Zeichen (ohne I, O, 0, 1; wie patrol_new_code), eindeutig
create or replace function public.plan_item_new_qr() returns text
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
    exit when not exists (select 1 from plan_items where qr_code = r);
  end loop;
  return r;
end $$;

-- p_action: 'erstellen' (bestehender Code bleibt), 'neu' (neuer Code, altes Etikett ungültig), 'loeschen'
create or replace function public.plan_item_qr(p_item uuid, p_action text) returns text
language plpgsql security definer set search_path = public as $$
declare
  it public.plan_items;
  v text;
begin
  if p_action is null or p_action not in ('erstellen', 'neu', 'loeschen') then raise exception 'Ungültige Anfrage.'; end if;
  if not public.has_module('monitoring', true) then raise exception 'Keine Berechtigung für die Monitoringpläne.'; end if;
  select * into it from plan_items where id = p_item and company_id = public.my_company() for update;
  if not found then raise exception 'Falle nicht gefunden.'; end if;
  if p_action = 'erstellen' and it.qr_code is not null then return it.qr_code; end if;
  v := case when p_action = 'loeschen' then null else public.plan_item_new_qr() end;
  perform set_config('trick2.plan_item_qr', 'on', true);
  update plan_items set qr_code = v where id = p_item;
  perform set_config('trick2.plan_item_qr', 'off', true);
  return v;
end $$;

-- Alle Punkte eines Plans ohne Code erhalten einen (für «Etiketten für alle»); Anzahl neuer Codes
create or replace function public.plan_qr_all(p_plan uuid) returns int
language plpgsql security definer set search_path = public as $$
declare
  r record;
  n int := 0;
begin
  if not public.has_module('monitoring', true) then raise exception 'Keine Berechtigung für die Monitoringpläne.'; end if;
  if not exists (select 1 from plans where id = p_plan and company_id = public.my_company()) then raise exception 'Plan nicht gefunden.'; end if;
  perform set_config('trick2.plan_item_qr', 'on', true);
  for r in select id from plan_items where plan_id = p_plan and company_id = public.my_company() and qr_code is null order by created_at for update loop
    update plan_items set qr_code = public.plan_item_new_qr() where id = r.id;
    n := n + 1;
  end loop;
  perform set_config('trick2.plan_item_qr', 'off', true);
  return n;
end $$;

-- ---------- 2) Meldepunkt: neuer QR-Code ----------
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
    -- neuer Schlüssel nur über defect_point_new_token
    if current_setting('trick2.defect_point_token', true) is distinct from 'on' then new.token := old.token; end if;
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

create or replace function public.defect_point_new_token(p_id uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v text;
begin
  if not public.has_module('maengel', true) then raise exception 'Keine Berechtigung für die Mängelmeldungen.'; end if;
  if not exists (select 1 from defect_points where id = p_id and company_id = public.my_company()) then raise exception 'Meldepunkt nicht gefunden.'; end if;
  v := public.defect_point_token();
  perform set_config('trick2.defect_point_token', 'on', true);
  update defect_points set token = v where id = p_id;
  perform set_config('trick2.defect_point_token', 'off', true);
  return v;
end $$;

-- ---------- 3) Weiterleitung ohne Zugriff ----------
alter table public.company_settings add column if not exists qr_url text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'company_settings_qr_url_check') then
    alter table public.company_settings add constraint company_settings_qr_url_check
      check (qr_url is null or (char_length(qr_url) <= 300 and qr_url ~* '^https?://[^\s<>"]+$'));
  end if;
end $$;

-- Adresse für die Weiterleitung: eigene Angabe, sonst die Website (ohne https:// erfasst: ergänzen); nur http(s)
create or replace function public.qr_target_url(p_company uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when nullif(btrim(s.qr_url), '') is not null then btrim(s.qr_url)
    when btrim(coalesce(s.website, '')) ~* '^https?://[^\s<>"]+$' then btrim(s.website)
    when btrim(coalesce(s.website, '')) ~* '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,63}(/[^\s<>"]*)?$' then 'https://' || btrim(s.website)
  end
  from company_settings s where s.company_id = p_company
$$;

-- p_kind: 'f' Falle, 'k' Kontrollpunkt, 's' Schlüssel, 'z' Messstelle. Ergebnis: {company, url} oder null (unbekannter Code)
create or replace function public.qr_landing(p_kind text, p_code text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  co uuid;
  c text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
begin
  if p_kind = 'f' and c ~ '^[A-HJ-NP-Z2-9]{10}$' then
    select company_id into co from plan_items where qr_code = c;
  elsif p_kind = 'k' and c ~ '^[A-HJ-NP-Z2-9]{10}$' then
    select company_id into co from checkpoint_codes where code = c;
  elsif p_kind = 's' then
    select company_id into co from key_items where id = public.try_uuid(btrim(p_code));
  elsif p_kind = 'z' then
    select company_id into co from meters where id = public.try_uuid(btrim(p_code));
  end if;
  if co is null then return null; end if;
  return jsonb_build_object('company', (select name from companies where id = co), 'url', public.qr_target_url(co));
end $$;

-- ---------- 4) Rechte der Funktionen ----------
revoke all on function public.plan_item_new_qr() from public, anon, authenticated;
revoke all on function public.plan_items_qr_guard() from public, anon, authenticated;
revoke all on function public.qr_target_url(uuid) from public, anon, authenticated;
revoke all on function public.qr_landing(text, text) from public;
grant execute on function public.qr_landing(text, text) to anon, authenticated;
revoke all on function public.plan_item_qr(uuid, text), public.plan_qr_all(uuid), public.defect_point_new_token(uuid) from public, anon;
grant execute on function public.plan_item_qr(uuid, text), public.plan_qr_all(uuid), public.defect_point_new_token(uuid) to authenticated;
