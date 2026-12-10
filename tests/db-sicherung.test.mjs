// Prüft die eigene Sicherung (0029_sicherung.sql) gegen PGlite: nur Superadmins sehen Verlauf und gelöschte Dateien, schreiben
// darf nur die Service-Rolle, die Hilfen der Edge Function (Tabellen als JSON, Logins ohne Passwörter, Dateiliste, gelöschte
// Dateien markieren, Schlüssel prüfen) nur die Service-Rolle, der Speicher «sicherung» bleibt für Logins unerreichbar.
// Start: node tests/db-sicherung.test.mjs
import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
const db = new PGlite();
const read = (f) => fs.readFileSync(new URL('../supabase/migrations/' + f, import.meta.url), 'utf8');
let fails = 0;
const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) fails++; };
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users(id uuid primary key, email text, encrypted_password text, recovery_token text, created_at timestamptz default now());
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role;
  create schema storage;
  create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint);
  create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text, metadata jsonb, updated_at timestamptz default now());
  create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  alter table storage.objects enable row level security;
  grant usage on schema storage to authenticated, service_role; grant select, insert, delete on storage.objects to authenticated;
  grant select, insert, update, delete on storage.objects to service_role;
  create schema vault;
  create table vault.secrets(id uuid primary key default gen_random_uuid(), name text unique, description text, secret text, updated_at timestamptz default now());
  create function vault.create_secret(new_secret text, new_name text default null, new_description text default '', new_key_id uuid default null) returns uuid
    language plpgsql as $$ declare i uuid; begin insert into vault.secrets(secret, name, description) values (new_secret, new_name, new_description) returning id into i; return i; end $$;
  create function vault.update_secret(secret_id uuid, new_secret text default null, new_name text default null, new_description text default null, new_key_id uuid default null) returns void
    language sql as $$ update vault.secrets set secret = coalesce(new_secret, secret), updated_at = now() where id = secret_id $$;
  create view vault.decrypted_secrets as select id, name, secret as decrypted_secret from vault.secrets;
  revoke all on schema vault from public;
`);
await db.exec(`alter table storage.objects add column owner_id text; alter table storage.objects add column created_at timestamptz not null default now();`);
for (const f of ['0001_grundgeruest.sql', '0002_module.sql', '0003_personalplanung.sql', '0004_firmenlogo.sql', '0005_karte_takt.sql', '0006_team.sql', '0007_monitoring_artikel_fotos.sql',
  '0008_loehne_lager.sql', '0009_fahrzeug_belege.sql', '0010_pauschalen.sql', '0011_mailversand.sql', '0012_offerte_gestalten.sql', '0013_anfragen.sql', '0014_vertraege.sql', '0015_cockpit.sql',
  '0016_mahnwesen.sql', '0017_spesen.sql', '0018_rechte_personen.sql', '0019_lizenzen_anfordern.sql', '0020_trick2_unsichtbar.sql', '0021_trick2_rechnungen.sql', '0022_treuhand.sql',
  '0023_lizenzpreis.sql', '0024_module_auswahl.sql', '0025_module_sperre.sql', '0026_dateien_sperre.sql', '0027_biozid.sql', '0028_vorlagen.sql']) await db.exec(read(f));
await db.exec('grant usage on schema public to service_role; grant usage on schema vault to service_role; grant select on vault.decrypted_secrets to service_role;');

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
// S Superadmin · A Admin Firma 1 · M Mitarbeiter Firma 1
const S = id('5a'), A = id('a1'), M = id('e1'), C1 = id('c1');
await db.exec(`
  insert into auth.users(id, email, encrypted_password, recovery_token) values ('${S}','s@trick2.ch','$2a$geheim1','tok1'),('${A}','a@muster.ch','$2a$geheim2',null),('${M}','m@muster.ch','$2a$geheim3',null);
  insert into companies(id, name, license_count) values ('${C1}', 'Muster AG', 8);
  insert into company_modules(company_id, module_key) select '${C1}', key from modules;
  insert into profiles(id, company_id, role, full_name, email, active) values
    ('${S}', null, 'superadmin', 'Trick2 Inhaber', 's@trick2.ch', true),
    ('${A}', '${C1}', 'admin', 'Anna Admin', 'a@muster.ch', true), ('${M}', '${C1}', 'mitarbeiter', 'Mia Muster', 'm@muster.ch', true);
  insert into customers(company_id, name) values ('${C1}', 'Hotel Seeblick AG'), ('${C1}', 'Bäckerei Brot');
`);

const mig = read('0029_sicherung.sql');
await db.exec(mig);
await db.exec(mig);
ok(true, 'Migration 0029 läuft ohne Fehler (auch zweimal, ohne pg_cron und pg_net)');

async function as(uid, q) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
async function svc(q) {
  await db.exec(`set role service_role;`);
  try { return await db.query(q); } finally { await db.exec(`reset role;`); }
}
const err = async (fn) => { try { await fn(); return ''; } catch (e) { return e.message; } };

// ---------- Speicher und Schlüssel ----------
const b = (await db.query(`select * from storage.buckets where id = 'sicherung'`)).rows[0];
ok(b && b.public === false, 'Privater Speicher «sicherung» angelegt');
const sec = (await db.query(`select secret from vault.secrets where name = 'trick2_backup_token'`)).rows;
ok(sec.length === 1 && /^[0-9a-f]{64}$/.test(sec[0].secret), 'Schlüssel für den nächtlichen Aufruf einmal im Vault angelegt (64 Zeichen)');
ok((await svc(`select public.backup_check_token('${sec[0].secret}') v`)).rows[0].v === true, 'Richtiger Schlüssel wird erkannt');
ok((await svc(`select public.backup_check_token('${'0'.repeat(64)}') v`)).rows[0].v === false, 'Falscher Schlüssel abgelehnt');
ok((await svc(`select public.backup_check_token('') v`)).rows[0].v === false && (await svc(`select public.backup_check_token(null) v`)).rows[0].v === false, 'Leerer Schlüssel abgelehnt');

// ---------- Hilfen nur für die Service-Rolle ----------
for (const [who, uid] of [['Superadmin', S], ['Admin', A], ['Mitarbeiter', M]]) {
  const e1 = await err(() => as(uid, `select public.backup_table_json('customers')`));
  const e2 = await err(() => as(uid, `select public.backup_auth_users()`));
  const e3 = await err(() => as(uid, `select public.backup_check_token('x')`));
  const e4 = await err(() => as(uid, `select public.backup_sync_gone()`));
  ok([e1, e2, e3, e4].every((e) => /permission denied/i.test(e)), `${who}: Hilfen der Sicherung nicht aufrufbar`);
}
ok(/permission denied/i.test(await err(() => svc(`select public.backup_schedule('https://abc.supabase.co')`))), 'Nächtlichen Aufruf planen: auch die Service-Rolle nicht');

const tl = (await svc(`select * from public.backup_table_list() t`)).rows.map((r) => r.t);
ok(['customers', 'invoices', 'doc_templates', 'profiles', 'companies', 'audit_log'].every((t) => tl.includes(t)), 'Alle Tabellen der App in der Sicherung (z. B. Kunden, Rechnungen, Vorlagen)');
ok(!tl.some((t) => t.startsWith('backup_') || t.endsWith('_secrets')), 'Ohne Tabellen der Sicherung und ohne Verweise auf Passwörter');

const cj = (await svc(`select public.backup_table_json('customers')::text j`)).rows[0].j;
const cp = JSON.parse(cj);
ok(/^\s*\{\s*"n"\s*:\s*2\b/.test(cj) && cp.rows.length === 2 && cp.rows.some((r) => r.name === 'Hotel Seeblick AG'), 'Tabelle als JSON: Anzahl vorne, alle Zeilen (auch ohne Rechte der Firma)');
ok((await svc(`select public.backup_table_json('backup_runs')::text j`).then(() => '', (e) => e.message)).includes('Unbekannte Tabelle'), 'Tabellen der Sicherung nicht abrufbar');
ok((await svc(`select public.backup_table_json('mail_secrets')::text j`).then(() => '', (e) => e.message)).includes('Unbekannte Tabelle'), 'Verweise auf Passwörter nicht abrufbar');
ok((await svc(`select public.backup_table_json('customers; drop table customers')::text j`).then(() => '', (e) => e.message)).includes('Unbekannte Tabelle'), 'Kein eingeschleuster Befehl');
ok((await svc(`select public.backup_table_json('pg_authid')::text j`).then(() => '', (e) => e.message)).includes('Unbekannte Tabelle'), 'Keine Systemtabellen');

const au = (await svc(`select public.backup_auth_users()::text j`)).rows[0].j;
const ap = JSON.parse(au);
ok(ap.length === 3 && ap.some((u) => u.email === 's@trick2.ch'), 'Logins in der Sicherung (E-Mail und ID)');
ok(!au.includes('geheim') && !au.includes('encrypted_password') && !au.includes('tok1') && !au.includes('recovery_token'), 'Logins ohne Passwörter und ohne Einmal-Codes');

// ---------- Dateien ----------
const P1 = `${C1}/shared/plan.jpg`, P2 = `${C1}/shared/foto.jpg`, P3 = `${C1}/personal/${M}/lohn.pdf`;
await db.exec(`
  insert into storage.objects(bucket_id, name, metadata) values
    ('files', '${P1}', '{"eTag":"\\"aaa111\\"","size":1200,"mimetype":"image/jpeg"}'),
    ('files', '${P2}', '{"eTag":"\\"bbb222\\"","size":3400,"mimetype":"image/jpeg"}'),
    ('files', '${P3}', '{"eTag":"\\"ccc333\\"","size":800,"mimetype":"application/pdf"}'),
    ('sicherung', 'dateien/aaa111/${P1}', '{"eTag":"\\"aaa111\\"","size":1200,"mimetype":"image/jpeg"}');
`);
const sl = (await svc(`select public.backup_storage_list()::text j`)).rows[0].j;
const sp = JSON.parse(sl);
ok(sp.length === 3 && sp.every((f) => !f.p.startsWith('dateien/')), 'Dateiliste: nur der Speicher «files»');
const f1 = sp.find((f) => f.p === P1);
ok(f1 && f1.e === 'aaa111' && f1.s === 1200 && f1.m === 'image/jpeg', 'Prüfsumme ohne Anführungszeichen, Grösse und Typ');

await svc(`insert into backup_files(path, etag, size, mime, backup_path) values
  ('${P1}', 'aaa111', 1200, 'image/jpeg', 'dateien/aaa111/${P1}'), ('${P2}', 'bbb222', 3400, 'image/jpeg', 'dateien/bbb222/${P2}'),
  ('${P3}', 'ccc333', 800, 'application/pdf', 'dateien/ccc333/${P3}')`);
ok(Number((await svc(`select public.backup_sync_gone() n`)).rows[0].n) === 0, 'Alle Dateien vorhanden: nichts als gelöscht markiert');
await db.exec(`delete from storage.objects where bucket_id = 'files' and name = '${P2}';
  update storage.objects set metadata = '{"eTag":"\\"ddd444\\"","size":900,"mimetype":"application/pdf"}' where bucket_id = 'files' and name = '${P3}';`);
ok(Number((await svc(`select public.backup_sync_gone() n`)).rows[0].n) === 2, 'Gelöschte und ersetzte Datei als gelöscht markiert');
const gone = (await db.query(`select path from backup_files where gone_at is not null order by path`)).rows.map((r) => r.path);
ok(gone.includes(P2) && gone.includes(P3) && !gone.includes(P1), 'Markiert: gelöschtes Foto und alter Stand des Lohnbelegs, nicht der Plan');
await db.exec(`insert into storage.objects(bucket_id, name, metadata) values ('files', '${P2}', '{"eTag":"\\"bbb222\\"","size":3400,"mimetype":"image/jpeg"}')`);
ok(Number((await svc(`select public.backup_sync_gone() n`)).rows[0].n) === 1, 'Wiederhergestellte Datei gilt nicht mehr als gelöscht');

// ---------- Verlauf: nur Superadmins sehen, nur die Service-Rolle schreibt ----------
const r1 = (await svc(`insert into backup_runs(kind) values ('auto') returning id`)).rows[0].id;
ok(/duplicate|unique/i.test(await err(() => svc(`insert into backup_runs(kind) values ('manuell')`))), 'Es läuft höchstens eine Sicherung gleichzeitig');
await svc(`update backup_runs set finished_at = now(), ok = true, tables = 50, rows = 1234 where id = ${r1}`);
ok((await err(() => svc(`insert into backup_runs(kind, by_name) values ('manuell', 'Trick2 Inhaber')`))) === '', 'Nach dem Ende ist eine neue Sicherung möglich');
ok(/check/i.test(await err(() => svc(`insert into backup_runs(kind) values ('stündlich')`))), 'Nur «auto» oder «manuell»');
const cnt = async (uid, t) => Number((await as(uid, `select count(*)::int c from ${t}`)).rows[0].c);
ok(await cnt(S, 'backup_runs') === 2 && await cnt(S, 'backup_files') === 3, 'Superadmin sieht Verlauf und Kopien');
ok(await cnt(A, 'backup_runs') === 0 && await cnt(M, 'backup_runs') === 0 && await cnt(A, 'backup_files') === 0, 'Firmen sehen den Verlauf nicht');
for (const [who, uid] of [['Superadmin', S], ['Admin', A]]) {
  const e1 = await err(() => as(uid, `insert into backup_runs(kind) values ('manuell')`));
  const e2 = await err(() => as(uid, `update backup_runs set ok = false`));
  const e3 = await err(() => as(uid, `delete from backup_files`));
  ok([e1, e2, e3].every((e) => /permission denied/i.test(e)), `${who}: Verlauf und Kopien nicht änderbar`);
}

// ---------- Speicher «sicherung»: für Logins unerreichbar ----------
await db.exec(`insert into storage.objects(bucket_id, name, metadata) values ('sicherung', '${C1}/shared/kopie.jpg', '{}'), ('sicherung', 'datenbank/2026/2026-12-10_0220.json.gz', '{}')`);
ok(await cnt(A, `storage.objects where bucket_id = 'sicherung'`) === 0 && await cnt(M, `storage.objects where bucket_id = 'sicherung'`) === 0, 'Firmen sehen keine Kopien, auch nicht im Ordner der eigenen Firma');
ok(await cnt(S, `storage.objects where bucket_id = 'sicherung'`) === 0, 'Auch der Superadmin liest Kopien nur über die Edge Function');
ok((await err(() => as(A, `insert into storage.objects(bucket_id, name) values ('sicherung', '${C1}/shared/x.jpg')`))).length > 0, 'Niemand legt Dateien in die Sicherung');
ok((await as(A, `delete from storage.objects where bucket_id = 'sicherung'`)).affectedRows === 0, 'Niemand löscht Kopien');

// ---------- Planen (ohne pg_cron in der Testdatenbank) ----------
ok((await err(() => db.query(`select public.backup_schedule('http://abc.supabase.co')`))).includes('Adresse des Projekts'), 'Planen: nur https-Adresse des Projekts');
ok((await err(() => db.query(`select public.backup_schedule('https://abc.supabase.co')`))).includes('pg_cron und pg_net fehlen'), 'Planen ohne pg_cron: klare Meldung');

console.log(fails ? `\n${fails} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
