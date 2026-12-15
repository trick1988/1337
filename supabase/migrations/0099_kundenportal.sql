-- =====================================================================
-- Trick2 · Kundenportal
-- Nach 0001–0037 im SQL Editor ausführen. Kann mehrfach laufen.
--
-- Kundinnen und Kunden einer Firma melden sich mit eigenem Login auf trick2.com an und sehen dort nur ihre eigenen
-- Angaben: nächste Termine, erledigte Einsätze, Rapporte und Dokumente, Rechnungen (mit PDF), Offerten (annehmen oder
-- ablehnen), Monitoringpläne mit dem Stand der letzten Kontrolle und eingesetzte Biozide. Dazu eine Anfrage für einen
-- neuen Auftrag (landet bei den Anfragen, Quelle «Kundenportal»).
--
-- Sicherheit:
--   Ein Login des Kundenportals hat KEIN Profil (profiles): Alle bisherigen Regeln (my_company, has_module …) geben
--   für diese Logins nichts frei. Gelesen wird nur über die Funktionen unten (security definer); sie prüfen jedes Mal,
--   dass der Zugang aktiv ist, die Firma nicht gesperrt und das Modul «Kundenportal» freigeschaltet ist, und liefern
--   nur Datensätze genau dieses Kunden. Jeder Bereich zusätzlich nur, wenn die Firma das zugehörige Modul hat.
--   Dateien (Dokumente, Pläne, Fotos, Logo, Bilder von Offerten) liest ein Kundenlogin nur, wenn sie zu einem dieser
--   Datensätze gehören (Regel files_portal_read).
--   Ein Login gehört immer nur zu einer Firma (auch wenn es mehrere Kunden dieser Firma sieht). So kann keine Firma
--   ein Login anlegen, mit dem sie später Daten einer anderen Firma sieht.
--   Logins des Kundenportals zählen nicht als Lizenz.
--
-- Zugänge einrichten, Passwort neu setzen und entfernen: Admin oder Kundenportal «bearbeiten», über die Edge Function
-- trick2-admin (Logins anlegen geht nur mit der Service-Rolle). Aktivieren und deaktivieren: portal_user_set.
-- Dokumente eines Kunden sind im Portal sichtbar, ausser man blendet sie aus (customer_documents.in_portal).
--
-- Das Modul bekommen nur Firmen, die bisher alle Module hatten (wie 0027). Der Superadmin schaltet es sonst frei.
-- =====================================================================

-- ---------- 1) Modul ----------
do $$
declare
  v_total int;
  v_full  uuid[];
begin
  if exists (select 1 from public.modules where key = 'kundenportal') then return; end if;
  select count(*) into v_total from public.modules;
  select coalesce(array_agg(c.id), '{}') into v_full from public.companies c
  where (select count(*) from public.company_modules cm where cm.company_id = c.id) = v_total;
  insert into public.modules (key, label, short_label, sort) values ('kundenportal', 'Kundenportal', 'Kundenportal', 35);
  insert into public.company_modules (company_id, module_key)
  select x, 'kundenportal' from unnest(v_full) x
  on conflict do nothing;
end $$;

-- ---------- 2) Zugänge ----------
create table if not exists public.portal_users (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  name        text not null check (length(btrim(name)) between 2 and 120),
  email       text not null check (length(email) between 3 and 200),
  active      boolean not null default true,
  -- mit einem Startpasswort angelegt: beim ersten Anmelden ein eigenes festlegen
  must_change boolean not null default true,
  last_seen   timestamptz,
  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  unique (user_id, customer_id)
);
create index if not exists portal_users_company_idx on public.portal_users (company_id, customer_id);
create index if not exists portal_users_user_idx on public.portal_users (user_id);

-- Ein Login gehört zu genau einer Firma und nie zugleich zu Mitarbeitenden
create or replace function public.portal_users_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    new.company_id := old.company_id; new.customer_id := old.customer_id; new.user_id := old.user_id;
    new.created_by := old.created_by; new.created_at := old.created_at;
  end if;
  new.name := btrim(regexp_replace(coalesce(new.name, ''), '\s+', ' ', 'g'));
  new.email := lower(btrim(coalesce(new.email, '')));
  if not exists (select 1 from customers where id = new.customer_id and company_id = new.company_id) then
    raise exception 'Kunde nicht gefunden.';
  end if;
  if exists (select 1 from profiles where id = new.user_id) then
    raise exception 'Dieses Login gehört zu Mitarbeitenden und kann nicht für das Kundenportal verwendet werden.';
  end if;
  if exists (select 1 from portal_users where user_id = new.user_id and company_id <> new.company_id) then
    raise exception 'Diese E-Mail wird schon für das Kundenportal einer anderen Firma verwendet.';
  end if;
  return new;
end $$;
drop trigger if exists portal_users_guard on public.portal_users;
create trigger portal_users_guard before insert or update on public.portal_users
  for each row execute function public.portal_users_guard();

-- Umgekehrt: kein Profil für ein Login des Kundenportals
create or replace function public.profiles_portal_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from portal_users where user_id = new.id) then
    raise exception 'Dieses Login gehört zum Kundenportal und kann nicht für Mitarbeitende verwendet werden.';
  end if;
  return new;
end $$;
drop trigger if exists profiles_portal_guard on public.profiles;
create trigger profiles_portal_guard before insert on public.profiles
  for each row execute function public.profiles_portal_guard();

alter table public.portal_users enable row level security;
drop policy if exists portal_users_read on public.portal_users;
create policy portal_users_read on public.portal_users for select to authenticated
  using (company_id = public.my_company() and (public.has_module('kundenportal') or public.has_module('kunden')));
revoke insert, update, delete on public.portal_users from anon, authenticated;
grant select on public.portal_users to authenticated;

-- ---------- 3) Dokumente ausblenden, Antwort auf Offerten, Push ----------
alter table public.customer_documents add column if not exists in_portal boolean not null default true;
alter table public.invoices add column if not exists portal_answer_at timestamptz;
alter table public.invoices add column if not exists portal_answer_by text check (portal_answer_by is null or length(portal_answer_by) <= 120);
alter table public.invoices add column if not exists portal_answer_note text check (portal_answer_note is null or length(portal_answer_note) <= 1000);

alter table public.push_outbox drop constraint if exists push_outbox_kind_check;
alter table public.push_outbox add constraint push_outbox_kind_check check (kind in ('job', 'shift', 'zone', 'test', 'portal'));
alter table public.push_outbox drop constraint if exists push_outbox_op_check;
alter table public.push_outbox add constraint push_outbox_op_check
  check (op in ('new', 'moved', 'changed', 'removed', 'cancelled', 'test', 'accepted', 'declined', 'request'));

-- Anfragen aus dem Portal: erfasst von einem Login ohne Profil (created_by bleibt leer). Sonst wie in 0013.
create or replace function public.leads_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  c uuid;
  p text;
begin
  if tg_op = 'UPDATE' then
    new.company_id := old.company_id; new.created_at := old.created_at; new.created_by := old.created_by;
  else
    -- Leer = über das Formular (Edge Function mit Service-Rolle) oder aus dem Kundenportal
    new.created_by := (select id from profiles where id = auth.uid());
  end if;
  c := new.company_id;
  new.name := btrim(regexp_replace(coalesce(new.name, ''), '\s+', ' ', 'g'));
  new.problem := btrim(regexp_replace(coalesce(new.problem, ''), '\s+', ' ', 'g'));
  new.org := nullif(btrim(new.org), '');
  new.phone := nullif(btrim(new.phone), '');
  new.email := nullif(lower(btrim(new.email)), '');
  new.street := nullif(btrim(new.street), '');
  new.zip := nullif(btrim(new.zip), '');
  new.city := nullif(btrim(new.city), '');
  new.wish := nullif(btrim(new.wish), '');
  new.description := nullif(btrim(new.description), '');
  new.note := nullif(btrim(new.note), '');
  new.source_detail := nullif(btrim(new.source_detail), '');
  new.lost_reason := nullif(btrim(new.lost_reason), '');
  new.photos := coalesce(new.photos, '{}');

  -- Fotos nur aus dem eigenen Firmenordner, höchstens 6
  if coalesce(array_length(new.photos, 1), 0) > 6 then raise exception 'Höchstens 6 Fotos pro Anfrage.'; end if;
  foreach p in array new.photos loop
    if p is null or length(p) > 300 or p not like c::text || '/shared/%' or p like '%..%' then
      raise exception 'Ungültiges Foto.';
    end if;
  end loop;

  -- Verknüpfungen nur innerhalb der Firma und nur mit Zugriff auf das andere Modul
  if new.customer_id is not null and (tg_op = 'INSERT' or new.customer_id is distinct from old.customer_id)
     and not exists (select 1 from customers where id = new.customer_id and company_id = c) then
    raise exception 'Kunde nicht gefunden.';
  end if;
  if new.invoice_id is not null and (tg_op = 'INSERT' or new.invoice_id is distinct from old.invoice_id) then
    if not exists (select 1 from invoices where id = new.invoice_id and company_id = c)
       or (auth.uid() is not null and not public.has_module('buchhaltung')) then
      raise exception 'Offerte nicht gefunden.';
    end if;
    new.value := greatest(0, least(public.invoice_total(new.invoice_id), 100000000));
  end if;
  if new.job_id is not null and (tg_op = 'INSERT' or new.job_id is distinct from old.job_id)
     and (not exists (select 1 from jobs where id = new.job_id and company_id = c)
          or (auth.uid() is not null and not public.has_module('einsatzplanung'))) then
    raise exception 'Termin nicht gefunden.';
  end if;

  -- Stufe: Zeitpunkt merken, «Gewonnen» mit Datum, Grund nur bei «Verloren»
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    new.status_at := now();
    if new.status = 'gewonnen' then new.won_at := coalesce(new.won_at, now()); end if;
  end if;
  if new.status <> 'gewonnen' then new.won_at := null; end if;
  if new.status <> 'verloren' then new.lost_reason := null; end if;
  return new;
end $$;

-- ---------- 4) Wer ist angemeldet? ----------
-- Zugänge der angemeldeten Person: aktiv, Firma nicht gesperrt, Modul freigeschaltet, kein Profil
create or replace function public.portal_scope() returns setof public.portal_users
language sql stable security definer set search_path = public as $$
  select pu.* from portal_users pu join companies c on c.id = pu.company_id
   where pu.user_id = auth.uid() and pu.active and c.status <> 'gesperrt'
     and exists (select 1 from company_modules cm where cm.company_id = pu.company_id and cm.module_key = 'kundenportal')
     and not exists (select 1 from profiles p where p.id = auth.uid())
$$;
revoke all on function public.portal_scope() from public, anon;

create or replace function public.portal_access(p uuid) returns public.portal_users
language plpgsql stable security definer set search_path = public as $$
declare r portal_users;
begin
  select * into r from public.portal_scope() s where s.id = p;
  if r.id is null then raise exception 'Kein Zugang zum Kundenportal.' using errcode = '42501'; end if;
  return r;
end $$;
revoke all on function public.portal_access(uuid) from public, anon;

create or replace function public.co_has(c uuid, m text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from company_modules where company_id = c and module_key = m)
$$;
revoke all on function public.co_has(uuid, text) from public, anon;

-- Einsatzorte eines Kunden
create or replace function public.portal_site_ok(a public.portal_users, s uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select s is not null and exists (select 1 from sites where id = s and company_id = a.company_id and customer_id = a.customer_id)
$$;
revoke all on function public.portal_site_ok(public.portal_users, uuid) from public, anon;

-- Plan gehört dem Kunden (direkt oder über einen seiner Einsatzorte)
create or replace function public.portal_plan_ok(a public.portal_users, p public.plans) returns boolean
language sql stable security definer set search_path = public as $$
  select p.company_id = a.company_id and (p.customer_id = a.customer_id or public.portal_site_ok(a, p.site_id))
$$;
revoke all on function public.portal_plan_ok(public.portal_users, public.plans) from public, anon;

-- Liste der Zugänge (mehrere Kunden derselben Firma möglich)
create or replace function public.portal_me() returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object(
      'id', s.id, 'name', s.name, 'email', s.email, 'must_change', s.must_change,
      'company_id', s.company_id, 'company_name', c.name, 'customer_id', s.customer_id, 'customer_name', k.name,
      'logo_path', cs.logo_path)
    order by k.name), '[]'::json)
  from public.portal_scope() s
  join companies c on c.id = s.company_id
  join customers k on k.id = s.customer_id
  left join company_settings cs on cs.company_id = s.company_id
$$;
revoke all on function public.portal_me() from public, anon;
grant execute on function public.portal_me() to authenticated;

-- ---------- 5) Daten für das Portal ----------
create or replace function public.portal_data(p_access uuid) returns json
language plpgsql security definer set search_path = public as $$
declare
  a portal_users;
  today date := (now() at time zone 'Europe/Zurich')::date;
  m_kunden boolean; m_jobs boolean; m_buch boolean; m_mon boolean; m_bio boolean; m_anf boolean;
  r json;
begin
  a := public.portal_access(p_access);
  m_kunden := public.co_has(a.company_id, 'kunden');
  m_jobs := public.co_has(a.company_id, 'einsatzplanung');
  m_buch := public.co_has(a.company_id, 'buchhaltung');
  m_mon := public.co_has(a.company_id, 'monitoring');
  m_bio := public.co_has(a.company_id, 'biozid');
  m_anf := public.co_has(a.company_id, 'anfragen');
  -- zuletzt gesehen (höchstens alle 10 Minuten schreiben)
  update portal_users set last_seen = now() where id = a.id and (last_seen is null or last_seen < now() - interval '10 minutes');

  select json_build_object(
    'access', json_build_object('id', a.id, 'name', a.name, 'email', a.email, 'must_change', a.must_change),
    'modules', json_build_object('dokumente', m_kunden, 'termine', m_jobs, 'rechnungen', m_buch, 'monitoring', m_mon, 'biozid', m_bio, 'anfrage', m_anf),
    'company', (select json_build_object('id', c.id, 'name', c.name, 'address', c.address) from companies c where c.id = a.company_id),
    -- nur, was auf Belegen steht (keine Einstellungen für Mail, Löhne usw.)
    'settings', (select json_build_object('iban', s.iban, 'email', s.email, 'phone', s.phone, 'vat_no', s.vat_no, 'website', s.website,
        'invoice_text', s.invoice_text, 'payment_days', s.payment_days, 'vat_rate', s.vat_rate, 'logo_path', s.logo_path)
      from company_settings s where s.company_id = a.company_id),
    'customer', (select json_build_object('id', k.id, 'name', k.name, 'kind', k.kind, 'contact', k.contact, 'street', k.street, 'zip', k.zip,
        'city', k.city, 'email', k.email, 'phone', k.phone) from customers k where k.id = a.customer_id),
    'sites', coalesce((select json_agg(json_build_object('id', s.id, 'name', s.name, 'street', s.street, 'zip', s.zip, 'city', s.city) order by s.name)
      from sites s where s.company_id = a.company_id and s.customer_id = a.customer_id), '[]'::json),
    'jobs', case when m_jobs then coalesce((select json_agg(x order by x.date desc, x.start_time desc) from (
        select j.id, j.title, j.date, j.start_time, j.end_time, j.status, j.site_id, j.done_at
          from jobs j
         where j.company_id = a.company_id and j.customer_id = a.customer_id
           and ((j.status in ('geplant', 'unterwegs') and j.date >= today)
             or (j.status = 'erledigt' and j.date >= today - 730))
         order by j.date desc limit 200) x), '[]'::json) else '[]'::json end,
    'docs', case when m_kunden then coalesce((select json_agg(x order by x.created_at desc) from (
        select d.id, d.kind, d.title, d.file_path, d.file_name, d.site_id, d.job_id, d.created_at
          from customer_documents d
         where d.company_id = a.company_id and d.customer_id = a.customer_id and d.in_portal
         order by d.created_at desc limit 300) x), '[]'::json) else '[]'::json end,
    'invoices', case when m_buch then coalesce((select json_agg(x order by x.date desc, x.number desc) from (
        select i.id, i.kind, i.number, i.title, i.customer_id, i.job_id, i.date, i.due_date, i.status, i.lines, i.vat_rate, i.notes,
               i.sent_at, i.paid_at, i.layout, i.company_id, i.created_at, i.portal_answer_at, i.portal_answer_by, i.portal_answer_note,
               (select j.site_id from jobs j where j.id = i.job_id and j.company_id = a.company_id) as site_id,
               coalesce((select sum(p.amount) from payments p where p.invoice_id = i.id and p.company_id = a.company_id), 0) as paid
          from invoices i
         where i.company_id = a.company_id and i.customer_id = a.customer_id
           and ((i.kind = 'rechnung' and i.status in ('versendet', 'bezahlt'))
             or (i.kind = 'offerte' and i.status in ('versendet', 'angenommen', 'abgelehnt')))
         order by i.date desc limit 300) x), '[]'::json) else '[]'::json end,
    'plans', case when m_mon then coalesce((select json_agg(x order by x.name) from (
        select p.id, p.name, p.kind, p.site_id, p.width, p.height, p.file_path,
               (select count(*) from plan_items i where i.plan_id = p.id) as items,
               (select count(*) from plan_items i where i.plan_id = p.id and i.status = 'befall') as befall,
               (select count(*) from plan_items i where i.plan_id = p.id and i.status = 'defekt') as defekt,
               (select max(i.checked_at) from plan_items i where i.plan_id = p.id) as checked_at
          from plans p
         where p.company_id = a.company_id and public.portal_plan_ok(a, p)) x), '[]'::json) else '[]'::json end,
    'biocides', case when m_bio then coalesce((select json_agg(x order by x.date desc, x.created_at desc) from (
        select u.id, u.date, u.product, u.approval_no, u.active_substance, u.qty, u.unit, u.site_id, u.place, u.location, u.pest, u.method,
               u.applicator, u.created_at
          from biocide_uses u
         where u.company_id = a.company_id and u.customer_id = a.customer_id and u.date >= today - 1100
         order by u.date desc limit 500) x), '[]'::json) else '[]'::json end
  ) into r;
  return r;
end $$;
revoke all on function public.portal_data(uuid) from public, anon;
grant execute on function public.portal_data(uuid) to authenticated;

-- Ein Monitoringplan mit allen Fallen, Flächen, Artikeln und den Fotos der letzten zwölf Monate
create or replace function public.portal_plan(p_access uuid, p_plan uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare
  a portal_users;
  pl plans;
begin
  a := public.portal_access(p_access);
  select * into pl from plans where id = p_plan;
  if pl.id is null or not public.co_has(a.company_id, 'monitoring') or not public.portal_plan_ok(a, pl) then
    raise exception 'Plan nicht gefunden.';
  end if;
  return json_build_object(
    'plan', json_build_object('id', pl.id, 'company_id', pl.company_id, 'customer_id', pl.customer_id, 'site_id', pl.site_id, 'name', pl.name,
      'kind', pl.kind, 'file_path', pl.file_path, 'width', pl.width, 'height', pl.height, 'created_at', pl.created_at),
    'items', coalesce((select json_agg(json_build_object('id', i.id, 'company_id', i.company_id, 'plan_id', i.plan_id, 'article', i.article,
        'code', i.code, 'x', i.x, 'y', i.y, 'lx', i.lx, 'ly', i.ly, 'note', i.note, 'status', i.status, 'checked_at', i.checked_at,
        'created_at', i.created_at) order by i.code) from plan_items i where i.plan_id = pl.id), '[]'::json),
    'areas', coalesce((select json_agg(json_build_object('id', r.id, 'company_id', r.company_id, 'plan_id', r.plan_id, 'name', r.name,
        'color', r.color, 'points', r.points, 'note', r.note, 'created_at', r.created_at) order by r.name) from plan_areas r where r.plan_id = pl.id), '[]'::json),
    'articles', coalesce((select json_agg(json_build_object('key', x.key, 'name', x.name, 'prefix', x.prefix, 'color', x.color, 'shape', x.shape) order by x.sort)
      from plan_articles x where x.company_id = pl.company_id), '[]'::json),
    'photos', coalesce((select json_agg(json_build_object('id', f.id, 'company_id', f.company_id, 'item_id', f.item_id, 'plan_id', f.plan_id,
        'file_path', f.file_path, 'taken_on', f.taken_on, 'note', f.note, 'created_at', f.created_at) order by f.taken_on desc)
      from plan_item_photos f where f.plan_id = pl.id and f.taken_on >= (now() at time zone 'Europe/Zurich')::date - 366), '[]'::json)
  );
end $$;
revoke all on function public.portal_plan(uuid, uuid) from public, anon;
grant execute on function public.portal_plan(uuid, uuid) to authenticated;

-- ---------- 6) Mitteilungen an die Firma ----------
-- Admins und Personen mit dem Modul m (z. B. Buchhaltung für Offerten, Anfragen für neue Anfragen)
create or replace function public.portal_notify(c uuid, m text, o text, r uuid, d jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into push_outbox (company_id, profile_id, kind, op, ref, data)
  select c, p.id, 'portal', o, r, coalesce(d, '{}')
    from profiles p
   where p.company_id = c and p.active and p.role in ('admin', 'mitarbeiter')
     and public.push_person_ok(p.id, m)
     and exists (select 1 from push_subscriptions s where s.profile_id = p.id);
end $$;
revoke all on function public.portal_notify(uuid, text, text, uuid, jsonb) from public, anon, authenticated;

-- ---------- 7) Offerte annehmen oder ablehnen ----------
create or replace function public.portal_answer_offer(p_access uuid, p_offer uuid, p_accept boolean, p_note text default null) returns json
language plpgsql security definer set search_path = public as $$
declare
  a portal_users;
  i invoices;
  note text := nullif(btrim(coalesce(p_note, '')), '');
  cust text;
begin
  a := public.portal_access(p_access);
  if not public.co_has(a.company_id, 'buchhaltung') then raise exception 'Offerte nicht gefunden.'; end if;
  select * into i from invoices where id = p_offer and company_id = a.company_id and customer_id = a.customer_id and kind = 'offerte' for update;
  if i.id is null or i.status not in ('versendet', 'angenommen', 'abgelehnt') then raise exception 'Offerte nicht gefunden.'; end if;
  if i.status <> 'versendet' then raise exception 'Diese Offerte ist schon beantwortet.'; end if;
  if i.due_date is not null and i.due_date < (now() at time zone 'Europe/Zurich')::date then
    raise exception 'Diese Offerte ist abgelaufen. Bitte wenden Sie sich an %.', (select name from companies where id = a.company_id);
  end if;
  if note is not null and length(note) > 1000 then raise exception 'Die Bemerkung ist zu lang (höchstens 1000 Zeichen).'; end if;
  update invoices set status = case when p_accept then 'angenommen' else 'abgelehnt' end,
         portal_answer_at = now(), portal_answer_by = a.name, portal_answer_note = note
   where id = i.id;
  select name into cust from customers where id = a.customer_id;
  insert into audit_log (company_id, actor_id, actor_name, action)
  values (a.company_id, null, a.name || ' (Kundenportal)',
          format('Kundenportal: Offerte %s %s von %s (%s)', i.number, case when p_accept then 'angenommen' else 'abgelehnt' end, a.name, cust));
  perform public.portal_notify(a.company_id, 'buchhaltung', case when p_accept then 'accepted' else 'declined' end, i.id,
    jsonb_build_object('number', i.number, 'title', i.title, 'customer', cust, 'by', a.name, 'note', left(note, 140)));
  return json_build_object('status', case when p_accept then 'angenommen' else 'abgelehnt' end);
end $$;
revoke all on function public.portal_answer_offer(uuid, uuid, boolean, text) from public, anon;
grant execute on function public.portal_answer_offer(uuid, uuid, boolean, text) to authenticated;

-- ---------- 8) Anfrage für einen neuen Auftrag ----------
create or replace function public.portal_request(p_access uuid, p_problem text, p_text text, p_site uuid default null,
  p_wish text default null, p_phone text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  a portal_users;
  k customers;
  s sites;
  v uuid;
  problem text := btrim(regexp_replace(coalesce(p_problem, ''), '\s+', ' ', 'g'));
  body text := nullif(btrim(coalesce(p_text, '')), '');
begin
  a := public.portal_access(p_access);
  if not public.co_has(a.company_id, 'anfragen') then raise exception 'Anfragen sind bei dieser Firma nicht eingeschaltet.'; end if;
  if length(problem) < 2 or length(problem) > 80 then raise exception 'Bitte kurz angeben, worum es geht (2 bis 80 Zeichen).'; end if;
  if body is not null and length(body) > 3000 then raise exception 'Die Beschreibung ist zu lang (höchstens 3000 Zeichen).'; end if;
  if length(coalesce(p_wish, '')) > 200 then raise exception 'Der Terminwunsch ist zu lang (höchstens 200 Zeichen).'; end if;
  if length(coalesce(p_phone, '')) > 40 then raise exception 'Die Telefonnummer ist zu lang.'; end if;
  -- höchstens 20 Anfragen pro Tag und Kunde
  if (select count(*) from leads l where l.company_id = a.company_id and l.source = 'kundenportal' and l.customer_id = a.customer_id
        and l.created_at > now() - interval '1 day') >= 20 then
    raise exception 'Heute sind schon viele Anfragen eingegangen. Bitte rufen Sie uns an.';
  end if;
  select * into k from customers where id = a.customer_id;
  if p_site is not null then
    if not public.portal_site_ok(a, p_site) then raise exception 'Einsatzort nicht gefunden.'; end if;
    select * into s from sites where id = p_site;
  end if;
  insert into leads (company_id, status, problem, description, name, org, phone, email, street, zip, city, wish, source, source_detail, customer_id)
  values (a.company_id, 'neu', problem, body, a.name, case when k.kind <> 'privat' then k.name end,
          coalesce(nullif(btrim(p_phone), ''), k.phone), a.email,
          coalesce(s.street, k.street), coalesce(s.zip, k.zip), coalesce(s.city, k.city), nullif(btrim(p_wish), ''),
          'kundenportal', null, a.customer_id)
  returning id into v;
  insert into audit_log (company_id, actor_id, actor_name, action)
  values (a.company_id, null, a.name || ' (Kundenportal)', format('Kundenportal: Anfrage «%s» von %s (%s)', problem, a.name, k.name));
  perform public.portal_notify(a.company_id, 'anfragen', 'request', v,
    jsonb_build_object('problem', problem, 'customer', k.name, 'by', a.name, 'place', nullif(concat_ws(', ', nullif(s.name, ''), nullif(s.city, '')), '')));
  return v;
end $$;
revoke all on function public.portal_request(uuid, text, text, uuid, text, text) from public, anon;
grant execute on function public.portal_request(uuid, text, text, uuid, text, text) to authenticated;

-- Startpasswort ersetzt: gilt für alle Zugänge dieses Logins
create or replace function public.portal_password_done() returns void
language sql security definer set search_path = public as $$
  update portal_users set must_change = false where user_id = auth.uid() and must_change
    and not exists (select 1 from profiles where id = auth.uid())
$$;
revoke all on function public.portal_password_done() from public, anon;
grant execute on function public.portal_password_done() to authenticated;

-- ---------- 9) Zugänge verwalten (Firma) ----------
create or replace function public.portal_can_manage(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select c is not null and c = public.my_company() and public.has_module('kundenportal', true)
$$;
revoke all on function public.portal_can_manage(uuid) from public, anon;
grant execute on function public.portal_can_manage(uuid) to authenticated;

-- Aktivieren, deaktivieren oder Namen ändern
create or replace function public.portal_user_set(p_id uuid, p_active boolean default null, p_name text default null) returns void
language plpgsql security definer set search_path = public as $$
declare u portal_users; k text;
begin
  select * into u from portal_users where id = p_id;
  if u.id is null or not public.portal_can_manage(u.company_id) then raise exception 'Zugang nicht gefunden.'; end if;
  update portal_users set active = coalesce(p_active, active), name = coalesce(nullif(btrim(p_name), ''), name) where id = u.id;
  select name into k from customers where id = u.customer_id;
  if p_active is not null and p_active <> u.active then
    insert into audit_log (company_id, actor_id, actor_name, action)
    values (u.company_id, auth.uid(), public.actor_name(),
            format('Kundenportal: Zugang %s für %s (%s)', case when p_active then 'aktiviert' else 'deaktiviert' end, u.name, k));
  end if;
end $$;
revoke all on function public.portal_user_set(uuid, boolean, text) from public, anon;
grant execute on function public.portal_user_set(uuid, boolean, text) to authenticated;

-- Für die Edge Function: Login zu einer E-Mail (nur Service-Rolle)
create or replace function public.auth_user_by_email(p_email text) returns uuid
language sql stable security definer set search_path = public, auth as $$
  select id from auth.users where lower(email) = lower(btrim(p_email)) limit 1
$$;
revoke all on function public.auth_user_by_email(text) from public, anon, authenticated;
grant execute on function public.auth_user_by_email(text) to service_role;

-- Dokument im Portal zeigen oder ausblenden: wer Kunden bearbeiten darf
create or replace function public.portal_doc_visible(p_doc uuid, p_visible boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  update customer_documents set in_portal = coalesce(p_visible, true)
   where id = p_doc and company_id = public.my_company() and public.has_module('kunden', true);
  if not found then raise exception 'Dokument nicht gefunden.'; end if;
end $$;
revoke all on function public.portal_doc_visible(uuid, boolean) from public, anon;
grant execute on function public.portal_doc_visible(uuid, boolean) to authenticated;

-- ---------- 10) Dateien ----------
create or replace function public.portal_file_ok(p text) returns boolean
language sql stable security definer set search_path = public as $$
  select p is not null and exists (
    select 1 from public.portal_scope() a
     where split_part(p, '/', 1) = a.company_id::text
       and (
            (public.co_has(a.company_id, 'kunden') and exists (select 1 from customer_documents d
               where d.company_id = a.company_id and d.customer_id = a.customer_id and d.in_portal and d.file_path = p))
         or (public.co_has(a.company_id, 'monitoring') and exists (select 1 from plans pl
               where pl.company_id = a.company_id and public.portal_plan_ok(a, pl)
                 and (pl.file_path = p or exists (select 1 from plan_item_photos f where f.plan_id = pl.id and f.file_path = p))))
         or exists (select 1 from company_settings s where s.company_id = a.company_id and s.logo_path = p)
         or (public.co_has(a.company_id, 'buchhaltung') and exists (select 1 from invoices i
               where i.company_id = a.company_id and i.customer_id = a.customer_id and i.kind = 'offerte'
                 and i.status in ('versendet', 'angenommen', 'abgelehnt') and i.layout is not null and strpos(i.layout::text, p) > 0))))
$$;
revoke all on function public.portal_file_ok(text) from public, anon;
grant execute on function public.portal_file_ok(text) to authenticated;

drop policy if exists files_portal_read on storage.objects;
create policy files_portal_read on storage.objects for select to authenticated
  using (bucket_id = 'files' and public.portal_file_ok(name));

notify pgrst, 'reload schema';
