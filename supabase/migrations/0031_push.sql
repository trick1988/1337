-- Trick2 · Push-Nachrichten an Mitarbeitende
-- Wer einen Einsatz (Einsatzplanung) oder eine Schicht (Personalplanung) bekommt, wer verschoben, geändert,
-- abgesagt oder wieder ausgetragen wird, erhält eine Push-Nachricht auf dem Handy. Ebenso, wenn ein Zonenplan mit
-- seinem Namen gespeichert wird (ausser die Person, die den Plan speichert, schaltet die Nachricht vorher ab).
--
-- Ablauf: Auslöser in der Datenbank legen Mitteilungen in push_outbox ab (nie für die Person, die selbst ändert).
-- Alle 15 Sekunden schaut pg_cron nach (push_kick); sobald bei einer Person 8 Sekunden lang nichts mehr dazukommt
-- (oder die älteste Mitteilung eine Minute wartet), ruft die Datenbank die Edge Function trick2-push auf. Diese fasst
-- die Mitteilungen pro Person zu einer Nachricht zusammen («5 neue Schichten») und schickt sie verschlüsselt (Web Push,
-- VAPID) an alle Geräte der Person. Der private VAPID-Schlüssel und der Schlüssel des Aufrufs liegen im Vault.
-- Einrichten (einmal, nach dieser Migration): select public.push_setup('https://<projekt>.supabase.co');

-- ---------- Geräte ----------
create table if not exists public.push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  device     text check (device is null or length(device) <= 120),
  created_at timestamptz not null default now(),
  last_ok    timestamptz,
  fails      int not null default 0
);
create index if not exists push_subscriptions_profile_idx on public.push_subscriptions (profile_id);
alter table public.push_subscriptions enable row level security;
drop policy if exists push_sub_read on public.push_subscriptions;
create policy push_sub_read on public.push_subscriptions for select to authenticated using (profile_id = auth.uid());
-- Anmelden und Abmelden nur über push_subscribe / push_unsubscribe

-- ---------- Mitteilungen ----------
create table if not exists public.push_outbox (
  id         bigint generated always as identity primary key,
  company_id uuid not null references public.companies(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  kind       text not null check (kind in ('job', 'shift', 'zone', 'test')),
  op         text not null check (op in ('new', 'moved', 'changed', 'removed', 'cancelled', 'test')),
  ref        uuid,
  data       jsonb not null default '{}',
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  tries      int not null default 0,
  sent_at    timestamptz,
  result     text
);
create index if not exists push_outbox_open_idx on public.push_outbox (profile_id, id) where sent_at is null;
create index if not exists push_outbox_mine_idx on public.push_outbox (profile_id, created_at desc);
alter table public.push_outbox enable row level security;
drop policy if exists push_outbox_read on public.push_outbox;
create policy push_outbox_read on public.push_outbox for select to authenticated using (profile_id = auth.uid());

-- ---------- Einstellungen (nur über die Funktionen unten) ----------
create table if not exists public.push_config (
  id           boolean primary key default true check (id),
  fn_url       text,
  vapid_public text,
  kicked_at    timestamptz
);
insert into public.push_config (id) values (true) on conflict do nothing;
alter table public.push_config enable row level security;
revoke all on public.push_config from anon, authenticated;

-- ---------- Wer bekommt eine Mitteilung ----------
-- Aktiv, in einer nicht gesperrten Firma, mit dem Modul (Admin oder Recht); nicht die Person, die gerade ändert
create or replace function public.push_person_ok(pid uuid, m text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from profiles p join companies c on c.id = p.company_id
     where p.id = pid and p.active and p.role <> 'superadmin' and c.status <> 'gesperrt'
       and exists (select 1 from company_modules cm where cm.company_id = p.company_id and cm.module_key = m)
       and (p.role = 'admin' or exists (select 1 from permissions pe where pe.profile_id = p.id and pe.module_key = m)))
$$;

create or replace function public.push_add(c uuid, pid uuid, k text, o text, r uuid, d jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if pid is null or pid = auth.uid() then return; end if;
  if not public.push_person_ok(pid, case k when 'job' then 'einsatzplanung' when 'shift' then 'personalplanung' else 'mitarbeiterbereich' end) then
    return;
  end if;
  insert into push_outbox (company_id, profile_id, kind, op, ref, data)
  select c, pid, k, o, r, coalesce(d, '{}') where exists (select 1 from profiles where id = pid and company_id = c);
end $$;

create or replace function public.push_today() returns date
language sql stable as $$ select (now() at time zone 'Europe/Zurich')::date $$;

-- ---------- Einsätze ----------
create or replace function public.push_job_data(j public.jobs) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_strip_nulls(jsonb_build_object('title', j.title, 'date', j.date, 'start', j.start_time, 'end', j.end_time,
    'place', (select nullif(concat_ws(', ', nullif(btrim(s.name), ''), nullif(btrim(s.city), '')), '') from sites s where s.id = j.site_id)))
$$;

create or replace function public.jobs_push() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  t date := public.push_today();
  o_people uuid[] := '{}';
  n_people uuid[] := '{}';
  p uuid;
  d jsonb;
  moved boolean;
  changed boolean;
begin
  if tg_op <> 'INSERT' and old.status <> 'abgesagt' then
    o_people := array(select distinct x from unnest(array_prepend(old.assignee_id, old.team_ids)) x where x is not null);
  end if;
  if tg_op <> 'DELETE' and new.status <> 'abgesagt' then
    n_people := array(select distinct x from unnest(array_prepend(new.assignee_id, new.team_ids)) x where x is not null);
  end if;

  if tg_op = 'INSERT' then
    if new.date >= t then
      d := public.push_job_data(new);
      foreach p in array n_people loop perform public.push_add(new.company_id, p, 'job', 'new', new.id, d); end loop;
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.date >= t then
      d := public.push_job_data(old);
      foreach p in array o_people loop perform public.push_add(old.company_id, p, 'job', 'removed', old.id, d); end loop;
    end if;
    return old;
  end if;

  -- Änderung: nur Einsätze ab heute (vorher oder nachher)
  if old.date < t and new.date < t then return new; end if;
  d := public.push_job_data(new);
  moved := new.date is distinct from old.date or new.start_time is distinct from old.start_time or new.end_time is distinct from old.end_time;
  changed := new.title is distinct from old.title or new.site_id is distinct from old.site_id or new.notes is distinct from old.notes;
  -- neu dabei
  if new.date >= t then
    foreach p in array n_people loop
      if not p = any(o_people) then perform public.push_add(new.company_id, p, 'job', 'new', new.id, d); end if;
    end loop;
  end if;
  -- nicht mehr dabei (ausgetragen oder abgesagt)
  if old.date >= t then
    foreach p in array o_people loop
      if not p = any(n_people) then
        perform public.push_add(new.company_id, p, 'job', case when new.status = 'abgesagt' then 'cancelled' else 'removed' end, new.id, public.push_job_data(old));
      end if;
    end loop;
  end if;
  -- weiterhin dabei
  if moved or changed then
    foreach p in array n_people loop
      if p = any(o_people) then
        perform public.push_add(new.company_id, p, 'job', case when moved then 'moved' else 'changed' end, new.id,
          case when moved then d || jsonb_build_object('from_date', old.date, 'from_start', old.start_time, 'from_end', old.end_time) else d end);
      end if;
    end loop;
  end if;
  return new;
end $$;
drop trigger if exists jobs_push on public.jobs;
create trigger jobs_push after insert or update or delete on public.jobs
  for each row execute function public.jobs_push();

-- ---------- Schichten ----------
create or replace function public.push_shift_data(s public.shifts) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_strip_nulls(jsonb_build_object('date', s.date, 'start', to_char(s.start_time, 'HH24:MI'), 'end', to_char(s.end_time, 'HH24:MI'),
    'label', coalesce(nullif(btrim(s.label), ''), (select st.name from shift_types st where st.id = s.type_id))))
$$;

create or replace function public.shifts_push() returns trigger
language plpgsql security definer set search_path = public as $$
declare t date := public.push_today();
begin
  if tg_op = 'INSERT' then
    if new.date >= t then perform public.push_add(new.company_id, new.profile_id, 'shift', 'new', new.id, public.push_shift_data(new)); end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.date >= t then perform public.push_add(old.company_id, old.profile_id, 'shift', 'removed', old.id, public.push_shift_data(old)); end if;
    return old;
  end if;
  if old.date < t and new.date < t then return new; end if;
  if new.profile_id is distinct from old.profile_id then
    if old.date >= t then perform public.push_add(old.company_id, old.profile_id, 'shift', 'removed', old.id, public.push_shift_data(old)); end if;
    if new.date >= t then perform public.push_add(new.company_id, new.profile_id, 'shift', 'new', new.id, public.push_shift_data(new)); end if;
  elsif new.date is distinct from old.date or new.start_time is distinct from old.start_time or new.end_time is distinct from old.end_time then
    perform public.push_add(new.company_id, new.profile_id, 'shift', 'moved', new.id, public.push_shift_data(new)
      || jsonb_build_object('from_date', old.date, 'from_start', to_char(old.start_time, 'HH24:MI'), 'from_end', to_char(old.end_time, 'HH24:MI')));
  elsif new.label is distinct from old.label or new.type_id is distinct from old.type_id or new.note is distinct from old.note or new.breaks is distinct from old.breaks then
    perform public.push_add(new.company_id, new.profile_id, 'shift', 'changed', new.id, public.push_shift_data(new));
  end if;
  return new;
end $$;
drop trigger if exists shifts_push on public.shifts;
create trigger shifts_push after insert or update or delete on public.shifts
  for each row execute function public.shifts_push();

-- ---------- Zonenpläne (0030): mit Push-Nachricht, ausser man schaltet sie ab ----------
-- p_push: 'changed' (Standard) = an alle, deren Flächen neu sind oder sich geändert haben, und an alle, die keine Fläche mehr
-- haben; 'all' = an alle Zuständigen (erneut senden); 'none' = keine Push-Nachricht.
drop function if exists public.zone_plan_deliver(uuid, text, text);
create or replace function public.zone_plan_deliver(p_plan uuid, p_file text default null, p_name text default null, p_push text default 'changed') returns json
language plpgsql security definer set search_path = public, storage as $$
declare
  c uuid := public.my_company();
  v_plan plans%rowtype;
  v_old text[];
  v_prev jsonb;
  v_sent json;
  v_name text := left(btrim(coalesce(p_name, '')), 200);
  r_doc record;
begin
  if c is null or not public.has_module('monitoring', true) then
    raise exception 'Keine Berechtigung für das Monitoring.';
  end if;
  if coalesce(p_push, '') not in ('changed', 'all', 'none') then raise exception 'Ungültige Auswahl für die Push-Nachricht.'; end if;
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

  select coalesce(array_agg(distinct d.file_path), '{}'), coalesce(jsonb_object_agg(d.profile_id, d.note), '{}')
    into v_old, v_prev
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

  -- Push-Nachrichten
  if p_push <> 'none' then
    for r_doc in select d.profile_id, d.note from documents d where d.plan_id = p_plan and d.kind = 'zonenplan' loop
      if p_push = 'all' or (v_prev ->> r_doc.profile_id::text) is distinct from r_doc.note then
        perform public.push_add(c, r_doc.profile_id, 'zone', case when v_prev ? r_doc.profile_id::text then 'changed' else 'new' end, p_plan,
          jsonb_build_object('plan', v_plan.name, 'zones', regexp_replace(r_doc.note, '^.*Ihre Flächen: ', '')));
      end if;
    end loop;
    for r_doc in select key::uuid as profile_id from jsonb_object_keys(v_prev) key
              where not exists (select 1 from documents d where d.plan_id = p_plan and d.kind = 'zonenplan' and d.profile_id = key::uuid) loop
      perform public.push_add(c, r_doc.profile_id, 'zone', 'removed', p_plan, jsonb_build_object('plan', v_plan.name));
    end loop;
  end if;

  return json_build_object('sent', coalesce(v_sent, '[]'::json),
    'old', coalesce((select json_agg(f) from unnest(v_old) f where f is distinct from p_file and not public.file_in_use(f)), '[]'::json));
end $$;
revoke all on function public.zone_plan_deliver(uuid, text, text, text) from public, anon;
grant execute on function public.zone_plan_deliver(uuid, text, text, text) to authenticated;

-- ---------- Geräte an- und abmelden ----------
create or replace function public.push_subscribe(p_endpoint text, p_p256dh text, p_auth text, p_device text default null) returns void
language plpgsql security definer set search_path = public as $$
declare me profiles%rowtype;
begin
  select * into me from profiles where id = auth.uid() and active;
  if not found or me.company_id is null or me.role = 'superadmin' then
    raise exception 'Push-Nachrichten gibt es für Mitarbeitende einer Firma.';
  end if;
  -- nur die bekannten Push-Dienste der Browser (Google, Mozilla, Apple, Microsoft)
  if coalesce(p_endpoint, '') !~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)/'
     or length(p_endpoint) > 1000 or p_endpoint ~ '\s' then
    raise exception 'Dieser Browser wird für Push-Nachrichten nicht unterstützt.';
  end if;
  if coalesce(p_p256dh, '') !~ '^[A-Za-z0-9_-]{86,88}$' or coalesce(p_auth, '') !~ '^[A-Za-z0-9_-]{21,24}$' then
    raise exception 'Ungültige Angaben des Geräts.';
  end if;
  delete from push_subscriptions where endpoint = p_endpoint;
  insert into push_subscriptions (company_id, profile_id, endpoint, p256dh, auth, device)
  values (me.company_id, me.id, p_endpoint, p_p256dh, p_auth, nullif(left(btrim(coalesce(p_device, '')), 120), ''));
  -- höchstens 10 Geräte pro Person (die ältesten fallen weg)
  delete from push_subscriptions s where s.profile_id = me.id and s.id not in (
    select x.id from push_subscriptions x where x.profile_id = me.id order by x.created_at desc limit 10);
end $$;

create or replace function public.push_unsubscribe(p_endpoint text) returns void
language sql security definer set search_path = public as $$
  delete from push_subscriptions where endpoint = p_endpoint and profile_id = auth.uid()
$$;

-- Testnachricht an die eigenen Geräte
create or replace function public.push_test() returns int
language plpgsql security definer set search_path = public as $$
declare me profiles%rowtype; n int;
begin
  select * into me from profiles where id = auth.uid() and active;
  if not found or me.company_id is null then raise exception 'Push-Nachrichten gibt es für Mitarbeitende einer Firma.'; end if;
  select count(*) into n from push_subscriptions where profile_id = me.id;
  if n = 0 then raise exception 'Auf diesem Konto ist noch kein Gerät für Push-Nachrichten eingeschaltet.'; end if;
  if exists (select 1 from push_outbox where profile_id = me.id and kind = 'test' and created_at > now() - interval '20 seconds') then
    raise exception 'Bitte einen Moment warten, die Testnachricht ist unterwegs.';
  end if;
  insert into push_outbox (company_id, profile_id, kind, op, data)
  values (me.company_id, me.id, 'test', 'test', jsonb_build_object('text', 'Push-Nachrichten sind eingeschaltet. So erfahren Sie neue und geänderte Einsätze sofort.'));
  return n;
end $$;

create or replace function public.push_public_key() returns text
language sql stable security definer set search_path = public as $$
  select vapid_public from push_config where id and auth.uid() is not null
$$;

-- ---------- Für die Edge Function (nur service_role) ----------
create or replace function public.push_check_token(t text) returns boolean
language sql stable security definer set search_path = public, vault as $$
  select coalesce(length(t) >= 32 and exists (select 1 from vault.decrypted_secrets s where s.name = 'trick2_push_token' and s.decrypted_secret = t), false)
$$;

do $$ begin
  if to_regclass('vault.secrets') is not null and not exists (select 1 from vault.secrets where name = 'trick2_push_token') then
    perform vault.create_secret(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'trick2_push_token',
      'Trick2: Schlüssel, mit dem die Datenbank die Edge Function trick2-push aufruft');
  end if;
end $$;

-- VAPID-Schlüssel: der private liegt im Vault, der öffentliche in push_config (die App braucht ihn zum Anmelden)
create or replace function public.push_vapid_get() returns json
language sql stable security definer set search_path = public, vault as $$
  select json_build_object('public', c.vapid_public,
    'jwk', (select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'trick2_push_vapid'))
    from push_config c where c.id
$$;

create or replace function public.push_vapid_set(p_public text, p_jwk text) returns text
language plpgsql security definer set search_path = public, vault as $$
declare cur text;
begin
  select vapid_public into cur from push_config where id for update;
  -- nie überschreiben: sonst wären alle angemeldeten Geräte ungültig
  if cur is not null and exists (select 1 from vault.secrets where name = 'trick2_push_vapid') then return cur; end if;
  if coalesce(p_public, '') !~ '^[A-Za-z0-9_-]{86,88}$' or coalesce(p_jwk, '') !~ '"d"' then raise exception 'Ungültiger Schlüssel.'; end if;
  if exists (select 1 from vault.secrets where name = 'trick2_push_vapid') then
    update vault.secrets set secret = p_jwk where name = 'trick2_push_vapid';
  else
    perform vault.create_secret(p_jwk, 'trick2_push_vapid', 'Trick2: privater VAPID-Schlüssel für Push-Nachrichten');
  end if;
  update push_config set vapid_public = p_public where id;
  return p_public;
end $$;

-- Fällige Mitteilungen übernehmen: pro Person, sobald 8 Sekunden nichts dazukam oder die älteste eine Minute wartet
create or replace function public.push_claim(p_max int default 300) returns json
language plpgsql security definer set search_path = public as $$
declare v json;
begin
  update push_outbox set sent_at = now(), result = 'aufgegeben' where sent_at is null and tries >= 5;
  update push_outbox o set sent_at = now(), result = 'kein Gerät'
   where o.sent_at is null and not exists (select 1 from push_subscriptions s where s.profile_id = o.profile_id);
  with due as (
    select profile_id from push_outbox
     where sent_at is null and (claimed_at is null or claimed_at < now() - interval '2 minutes')
     group by profile_id
    having max(created_at) < now() - interval '8 seconds' or min(created_at) < now() - interval '60 seconds'
  ), pick as (
    select o.id from push_outbox o join due on due.profile_id = o.profile_id
     where o.sent_at is null and (o.claimed_at is null or o.claimed_at < now() - interval '2 minutes')
     order by o.id limit greatest(1, least(coalesce(p_max, 300), 1000))
     for update of o skip locked
  ), upd as (
    update push_outbox o set claimed_at = now(), tries = o.tries + 1 from pick where o.id = pick.id
    returning o.id, o.profile_id, o.kind, o.op, o.ref, o.data, o.created_at
  )
  select coalesce(json_agg(json_build_object('profile_id', g.profile_id, 'msgs', g.msgs, 'devices',
           (select coalesce(json_agg(json_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)), '[]'::json)
              from push_subscriptions s where s.profile_id = g.profile_id))), '[]'::json)
    into v
    from (select u.profile_id, json_agg(json_build_object('id', u.id, 'kind', u.kind, 'op', u.op, 'ref', u.ref, 'data', u.data, 'created_at', u.created_at) order by u.id) msgs
            from upd u group by u.profile_id) g;
  return v;
end $$;

-- Ergebnis: {"done": [{"ids": [..], "result": "gesendet"}], "retry": [ids], "ok": [endpoints], "failed": [endpoints], "gone": [endpoints]}
create or replace function public.push_done(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare e jsonb;
begin
  for e in select * from jsonb_array_elements(coalesce(p -> 'done', '[]')) loop
    update push_outbox set sent_at = now(), result = left(coalesce(e ->> 'result', 'gesendet'), 200)
     where id in (select (x)::bigint from jsonb_array_elements_text(coalesce(e -> 'ids', '[]')) x);
  end loop;
  update push_outbox set claimed_at = null
   where id in (select (x)::bigint from jsonb_array_elements_text(coalesce(p -> 'retry', '[]')) x) and sent_at is null;
  update push_subscriptions set last_ok = now(), fails = 0
   where endpoint in (select jsonb_array_elements_text(coalesce(p -> 'ok', '[]')));
  update push_subscriptions set fails = fails + 1
   where endpoint in (select jsonb_array_elements_text(coalesce(p -> 'failed', '[]')));
  delete from push_subscriptions
   where endpoint in (select jsonb_array_elements_text(coalesce(p -> 'gone', '[]'))) or fails >= 30;
end $$;

-- Alle 15 Sekunden (pg_cron): Edge Function nur aufrufen, wenn etwas fällig ist
create or replace function public.push_kick() returns boolean
language plpgsql security definer set search_path = public as $$
declare u text; k timestamptz;
begin
  select fn_url, kicked_at into u, k from push_config where id;
  if u is null or (k is not null and k > now() - interval '25 seconds') then return false; end if;
  if not exists (
    select 1 from push_outbox
     where sent_at is null and (claimed_at is null or claimed_at < now() - interval '2 minutes')
     group by profile_id
    having max(created_at) < now() - interval '8 seconds' or min(created_at) < now() - interval '60 seconds') then
    return false;
  end if;
  update push_config set kicked_at = now() where id;
  perform net.http_post(url := u,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push',
      (select decrypted_secret from vault.decrypted_secrets where name = 'trick2_push_token')),
    body := '{"action":"run"}'::jsonb, timeout_milliseconds := 30000);
  return true;
end $$;

-- Einmal einrichten: Adresse der Edge Function, Zeitplan (alle 15 Sekunden, nachts aufräumen), Schlüssel erzeugen
create or replace function public.push_setup(project_url text) returns text
language plpgsql security definer set search_path = public as $$
declare u text := rtrim(btrim(coalesce(project_url, '')), '/') || '/functions/v1/trick2-push';
begin
  if coalesce(project_url, '') !~ '^https://[a-z0-9.-]+/?$' then
    raise exception 'Bitte die Adresse des Projekts angeben, z. B. https://abc.supabase.co';
  end if;
  if to_regnamespace('cron') is null or to_regnamespace('net') is null then
    raise exception 'Die Erweiterungen pg_cron und pg_net fehlen.';
  end if;
  update push_config set fn_url = u where id;
  perform cron.schedule('trick2-push', '15 seconds', 'select public.push_kick()');
  perform cron.schedule('trick2-push-aufraeumen', '40 3 * * *',
    $c$delete from public.push_outbox where created_at < now() - interval '30 days';
       delete from cron.job_run_details where end_time < now() - interval '3 days'$c$);
  perform net.http_post(url := u,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push',
      (select decrypted_secret from vault.decrypted_secrets where name = 'trick2_push_token')),
    body := '{"action":"init"}'::jsonb, timeout_milliseconds := 30000);
  return u;
end $$;

-- ---------- Rechte ----------
revoke all on function public.push_person_ok(uuid, text) from public, anon, authenticated;
revoke all on function public.push_add(uuid, uuid, text, text, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.push_job_data(public.jobs) from public, anon, authenticated;
revoke all on function public.push_shift_data(public.shifts) from public, anon, authenticated;
revoke all on function public.push_today() from public, anon, authenticated;
revoke all on function public.jobs_push() from public, anon, authenticated;
revoke all on function public.shifts_push() from public, anon, authenticated;
revoke all on function public.push_subscribe(text, text, text, text) from public, anon;
revoke all on function public.push_unsubscribe(text) from public, anon;
revoke all on function public.push_test() from public, anon;
revoke all on function public.push_public_key() from public, anon;
grant execute on function public.push_subscribe(text, text, text, text) to authenticated;
grant execute on function public.push_unsubscribe(text) to authenticated;
grant execute on function public.push_test() to authenticated;
grant execute on function public.push_public_key() to authenticated;
revoke all on function public.push_check_token(text) from public, anon, authenticated;
revoke all on function public.push_vapid_get() from public, anon, authenticated;
revoke all on function public.push_vapid_set(text, text) from public, anon, authenticated;
revoke all on function public.push_claim(int) from public, anon, authenticated;
revoke all on function public.push_done(jsonb) from public, anon, authenticated;
grant execute on function public.push_check_token(text) to service_role;
grant execute on function public.push_vapid_get() to service_role;
grant execute on function public.push_vapid_set(text, text) to service_role;
grant execute on function public.push_claim(int) to service_role;
grant execute on function public.push_done(jsonb) to service_role;
revoke all on function public.push_kick() from public, anon, authenticated, service_role;
revoke all on function public.push_setup(text) from public, anon, authenticated, service_role;
revoke all on public.push_subscriptions, public.push_outbox from anon;
-- Logins dürfen nur lesen (auch kein TRUNCATE, das die Zeilenregeln umgehen würde)
revoke all on public.push_subscriptions, public.push_outbox from authenticated;
grant select on public.push_subscriptions, public.push_outbox to authenticated;
grant select, insert, update, delete on public.push_subscriptions, public.push_outbox, public.push_config to service_role;

notify pgrst, 'reload schema';
