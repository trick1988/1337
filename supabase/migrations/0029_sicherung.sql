-- Trick2 · Eigene Sicherung: Datenbank und alle Dateien, jede Nacht
-- Die Edge Function «trick2-sicherung» sichert jede Nacht (pg_cron, siehe backup_schedule) alle Tabellen als JSON
-- (Logins ohne Passwörter und ohne Einmal-Codes) und alle Dateien aus dem Speicher «files» in den privaten Speicher
-- «sicherung». Kopiert werden nur neue oder geänderte Dateien. Gelöschte oder ersetzte Dateien bleiben 90 Tage in der
-- Sicherung, Datenbank-Stände 30 Tage und danach einer pro Monat für 12 Monate.
-- Sehen dürfen das nur Superadmins (Verlauf und gelöschte Dateien); schreiben nur die Service-Rolle (Edge Function).
-- An den Speicher «sicherung» kommt kein Login: die Regeln für Dateien gelten nur für «files».
-- Nach dem Einspielen einmal: select public.backup_schedule('https://<projekt>.supabase.co');

-- ---------- Erweiterungen für den nächtlichen Aufruf (fehlen sie, z. B. in Tests, wird nur nichts geplant) ----------
do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
  end if;
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    if to_regnamespace('extensions') is not null then create extension if not exists pg_net with schema extensions;
    else create extension if not exists pg_net; end if;
  end if;
end $$;

-- ---------- Verlauf der Sicherungen ----------
create table if not exists public.backup_runs (
  id bigint generated always as identity primary key,
  kind text not null default 'auto' check (kind in ('auto', 'manuell')),
  by_name text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  ok boolean,
  db_path text,            -- Datenbank-Stand im Speicher «sicherung» (null = abgelaufen oder nicht erstellt)
  db_bytes bigint,
  tables integer,
  rows bigint,
  files_total integer,     -- Dateien im Speicher «files»
  files_bytes bigint,
  files_new integer,       -- in diesem Lauf kopiert
  files_pending integer,   -- noch nicht kopiert (folgen beim nächsten Lauf)
  files_deleted integer,   -- gelöschte oder ersetzte Dateien, die noch in der Sicherung liegen
  note text,
  error text
);
create index if not exists backup_runs_started_idx on public.backup_runs (started_at desc);
-- Es läuft immer höchstens eine Sicherung
create unique index if not exists backup_runs_one_open on public.backup_runs ((true)) where finished_at is null;

-- ---------- Kopien der Dateien (eine Zeile pro Stand einer Datei) ----------
create table if not exists public.backup_files (
  path text not null,          -- Ort im Speicher «files»
  etag text not null,          -- Prüfsumme des Inhalts
  size bigint not null default 0,
  mime text,
  backup_path text not null,   -- Ort der Kopie im Speicher «sicherung»
  copied_at timestamptz not null default now(),
  gone_at timestamptz,         -- seit wann gelöscht oder ersetzt (null = noch im Speicher «files»)
  primary key (path, etag)
);
create index if not exists backup_files_gone_idx on public.backup_files (gone_at) where gone_at is not null;

alter table public.backup_runs enable row level security;
alter table public.backup_files enable row level security;
drop policy if exists backup_runs_read on public.backup_runs;
create policy backup_runs_read on public.backup_runs for select to authenticated using (public.is_superadmin());
drop policy if exists backup_files_read on public.backup_files;
create policy backup_files_read on public.backup_files for select to authenticated using (public.is_superadmin());
revoke all on public.backup_runs, public.backup_files from anon;
revoke insert, update, delete, truncate on public.backup_runs, public.backup_files from authenticated;
grant select on public.backup_runs, public.backup_files to authenticated;
grant select, insert, update, delete on public.backup_runs, public.backup_files to service_role;

-- ---------- Privater Speicher für die Kopien ----------
insert into storage.buckets (id, name, public) values ('sicherung', 'sicherung', false)
  on conflict (id) do update set public = false;

-- ---------- Hilfen für die Edge Function (nur Service-Rolle) ----------
-- Prüfsumme einer Datei: eTag des Speichers, sonst aus Name und Änderungszeit
create or replace function public.backup_etag(m jsonb, n text, u timestamptz) returns text
language sql immutable set search_path = public as $$
  select coalesce(nullif(btrim(m->>'eTag', '"'), ''), md5(coalesce(n, '') || '|' || coalesce(u::text, '')))
$$;

-- Alle Tabellen der App, ohne die Tabellen der Sicherung und ohne Verweise auf Passwörter (*_secrets)
create or replace function public.backup_table_list() returns setof text
language sql stable security definer set search_path = public as $$
  select c.relname::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
    and c.relname not like 'backup\_%' and c.relname not like '%\_secrets'
  order by 1
$$;

-- Eine Tabelle als JSON: {"n": Anzahl, "rows": [...]}; nur Namen aus backup_table_list()
create or replace function public.backup_table_json(t text) returns json
language plpgsql stable security definer set search_path = public as $$
declare r json;
begin
  if t is null or not exists (select 1 from public.backup_table_list() l where l = t) then
    raise exception 'Unbekannte Tabelle.';
  end if;
  execute format('select json_build_object(''n'', count(*), ''rows'', coalesce(json_agg(x), ''[]''::json)) from public.%I x', t) into r;
  return r;
end $$;

-- Logins ohne Passwörter und ohne Einmal-Codes (wiederhergestellte Logins setzen ihr Passwort neu)
create or replace function public.backup_auth_users() returns json
language sql stable security definer set search_path = public, auth as $$
  select coalesce(json_agg(to_jsonb(u) - array['encrypted_password', 'confirmation_token', 'recovery_token', 'email_change_token_new',
    'email_change_token_current', 'reauthentication_token', 'phone_change_token']), '[]'::json)
  from auth.users u
$$;

-- Alle Dateien im Speicher «files»: [{"p": Pfad, "e": Prüfsumme, "s": Bytes, "m": Typ}]
create or replace function public.backup_storage_list() returns json
language sql stable security definer set search_path = public, storage as $$
  select coalesce(json_agg(json_build_object('p', o.name, 'e', public.backup_etag(o.metadata, o.name, o.updated_at),
    's', coalesce((o.metadata->>'size')::bigint, 0), 'm', o.metadata->>'mimetype') order by o.name), '[]'::json)
  from storage.objects o where o.bucket_id = 'files'
$$;

-- Gelöschte oder ersetzte Dateien markieren (und wieder vorhandene zurücknehmen); liefert, wie viele markiert sind
create or replace function public.backup_sync_gone() returns integer
language plpgsql volatile security definer set search_path = public, storage as $$
declare n integer;
begin
  update public.backup_files b set gone_at = now()
   where b.gone_at is null and not exists (select 1 from storage.objects o
     where o.bucket_id = 'files' and o.name = b.path and public.backup_etag(o.metadata, o.name, o.updated_at) = b.etag);
  update public.backup_files b set gone_at = null
   where b.gone_at is not null and exists (select 1 from storage.objects o
     where o.bucket_id = 'files' and o.name = b.path and public.backup_etag(o.metadata, o.name, o.updated_at) = b.etag);
  select count(*) into n from public.backup_files where gone_at is not null;
  return n;
end $$;

-- Schlüssel des nächtlichen Aufrufs prüfen (liegt verschlüsselt im Vault, verlässt die Datenbank nur Richtung Edge Function)
create or replace function public.backup_check_token(t text) returns boolean
language sql stable security definer set search_path = public, vault as $$
  select coalesce(length(t) >= 32 and exists (select 1 from vault.decrypted_secrets s where s.name = 'trick2_backup_token' and s.decrypted_secret = t), false)
$$;

do $$ begin
  if to_regclass('vault.secrets') is not null and not exists (select 1 from vault.secrets where name = 'trick2_backup_token') then
    perform vault.create_secret(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'trick2_backup_token',
      'Trick2: Schlüssel für die nächtliche Sicherung (pg_cron ruft die Edge Function trick2-sicherung auf)');
  end if;
end $$;

-- Nächtlichen Aufruf planen (oder neu planen): Standard 01:20 UTC = 02:20 Uhr im Winter, 03:20 Uhr im Sommer
create or replace function public.backup_schedule(project_url text, at_utc text default '20 1 * * *') returns text
language plpgsql security definer set search_path = public as $$
declare u text := rtrim(btrim(coalesce(project_url, '')), '/') || '/functions/v1/trick2-sicherung';
begin
  if coalesce(project_url, '') !~ '^https://[a-z0-9.-]+/?$' then
    raise exception 'Bitte die Adresse des Projekts angeben, z. B. https://abc.supabase.co';
  end if;
  if to_regnamespace('cron') is null or to_regnamespace('net') is null then
    raise exception 'Die Erweiterungen pg_cron und pg_net fehlen.';
  end if;
  perform cron.schedule('trick2-sicherung', at_utc, format(
    $c$select net.http_post(url := %L, headers := jsonb_build_object('Content-Type', 'application/json', 'x-sicherung',
      (select decrypted_secret from vault.decrypted_secrets where name = 'trick2_backup_token')),
      body := '{"action":"run"}'::jsonb, timeout_milliseconds := 10000)$c$, u));
  return u;
end $$;

revoke all on function public.backup_table_list() from public, anon, authenticated;
revoke all on function public.backup_table_json(text) from public, anon, authenticated;
revoke all on function public.backup_auth_users() from public, anon, authenticated;
revoke all on function public.backup_storage_list() from public, anon, authenticated;
revoke all on function public.backup_sync_gone() from public, anon, authenticated;
revoke all on function public.backup_check_token(text) from public, anon, authenticated;
revoke all on function public.backup_schedule(text, text) from public, anon, authenticated, service_role;
grant execute on function public.backup_table_list() to service_role;
grant execute on function public.backup_table_json(text) to service_role;
grant execute on function public.backup_auth_users() to service_role;
grant execute on function public.backup_storage_list() to service_role;
grant execute on function public.backup_sync_gone() to service_role;
grant execute on function public.backup_check_token(text) to service_role;

notify pgrst, 'reload schema';
