// Prüft «Treuhand-Export» (0022_treuhand.sql) gegen PGlite: Spalte company_settings.treuhand mit Prüfung (Name, E-Mail,
// eigene Kontonummern), nur der Admin der eigenen Firma ändert sie, Mitarbeitende und andere Firmen nicht.
// Start: node tests/db-treuhand.test.mjs
import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
const db = new PGlite();
const read = (f) => fs.readFileSync(new URL('../supabase/migrations/' + f, import.meta.url), 'utf8');
let fails = 0;
const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) fails++; };
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin;
  create schema auth;
  create table auth.users(id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role;
  create schema storage;
  create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint);
  create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text);
  create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  alter table storage.objects enable row level security;
  grant usage on schema storage to authenticated; grant select, insert, delete on storage.objects to authenticated;
  create schema vault;
  create table vault.secrets(id uuid primary key default gen_random_uuid(), name text unique, description text, secret text, updated_at timestamptz default now());
  create function vault.create_secret(new_secret text, new_name text default null, new_description text default '', new_key_id uuid default null) returns uuid
    language plpgsql as $$ declare i uuid; begin insert into vault.secrets(secret, name, description) values (new_secret, new_name, new_description) returning id into i; return i; end $$;
  create function vault.update_secret(secret_id uuid, new_secret text default null, new_name text default null, new_description text default null, new_key_id uuid default null) returns void
    language sql as $$ update vault.secrets set secret = coalesce(new_secret, secret), updated_at = now() where id = secret_id $$;
  create view vault.decrypted_secrets as select id, name, secret as decrypted_secret from vault.secrets;
  revoke all on schema vault from public;
`);
for (const f of ['0001_grundgeruest.sql', '0002_module.sql', '0003_personalplanung.sql', '0004_firmenlogo.sql', '0005_karte_takt.sql', '0006_team.sql', '0007_monitoring_artikel_fotos.sql',
  '0008_loehne_lager.sql', '0009_fahrzeug_belege.sql', '0010_pauschalen.sql', '0011_mailversand.sql', '0012_offerte_gestalten.sql', '0013_anfragen.sql', '0014_vertraege.sql', '0015_cockpit.sql',
  '0016_mahnwesen.sql', '0017_spesen.sql', '0018_rechte_personen.sql', '0019_lizenzen_anfordern.sql', '0020_trick2_unsichtbar.sql', '0021_trick2_rechnungen.sql']) await db.exec(read(f));
await db.exec('grant usage on schema public to service_role;');

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
const A = id('a1'), E1 = id('e1'), B = id('b1'), C1 = id('c1'), C2 = id('c2');
await db.exec(`
  insert into auth.users(id,email) values ('${A}','a'),('${E1}','e1'),('${B}','b');
  insert into companies(id,name,license_count,price_per_license) values ('${C1}','Firma 1 AG',3,40),('${C2}','Firma 2',2,40);
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${A}','${C1}','admin','Anna Admin','a@firma1.ch',true), ('${E1}','${C1}','mitarbeiter','Emil Eins','e1@firma1.ch',true),
    ('${B}','${C2}','admin','Bea Fremd','b@firma2.ch',true);
  insert into company_settings(company_id, email) values ('${C1}', 'info@firma1.ch'), ('${C2}', 'info@firma2.ch') on conflict (company_id) do nothing;
`);
const mig = read('0022_treuhand.sql');
await db.exec(mig);
ok(true, 'Migration 0022 läuft ohne Fehler');
await db.exec(mig);
ok(true, 'Migration 0022 läuft auch ein zweites Mal');

async function as(uid, q, role = 'authenticated') {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const rows = async (uid, q, role) => (await as(uid, q, role)).rows;
async function denied(uid, q, m, re, role) {
  try { const r = await as(uid, q, role); ok(r.affectedRows === 0 && !re, m + ' (keine Zeile betroffen)'); }
  catch (e) { ok(!re || re.test(e.message), m + ': ' + e.message.slice(0, 120)); }
}
const set = (j) => `update company_settings set treuhand = '${JSON.stringify(j).replace(/'/g, "''")}'::jsonb where company_id = '${C1}'`;

// 1) Spalte mit Standard
let r = await rows(A, `select treuhand from company_settings where company_id = '${C1}'`);
ok(r.length === 1 && JSON.stringify(r[0].treuhand) === '{}', 'Spalte treuhand, Standard {} (KMU-Kontenrahmen)');
ok((await db.query(`select column_default, is_nullable from information_schema.columns where table_name = 'company_settings' and column_name = 'treuhand'`)).rows[0]?.is_nullable === 'NO', 'treuhand ist nie leer (not null)');

// 2) Admin speichert gültige Werte
const good = { name: 'Muster Treuhand AG', email: 'buchhaltung@muster-treuhand.ch', accounts: { bank: '1021', ertrag: '3200', vst: '1170.1', exp_andere: 'A-6700' } };
r = await as(A, set(good));
ok(r.affectedRows === 1, 'Admin speichert Name, E-Mail und eigene Kontonummern');
const norm = (o) => JSON.stringify(o, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v));
ok(norm((await rows(A, `select treuhand from company_settings where company_id = '${C1}'`))[0].treuhand) === norm(good), 'Gespeichert wie gesendet');
ok((await as(A, set({ name: null, email: null, accounts: {} }))).affectedRows === 1, 'Leer (null) ist erlaubt');
ok((await as(A, set({}))).affectedRows === 1, 'Zurück auf Standard ({})');

// 3) Prüfung der Werte
const bad = [
  [[], 'kein Objekt (Liste)'],
  [{ name: 'x', passwort: 'geheim' }, 'unbekannter Schlüssel'],
  [{ name: 'x'.repeat(81) }, 'Name länger als 80 Zeichen'],
  [{ name: 42 }, 'Name keine Zeichenkette'],
  [{ email: 'buchhaltung@' }, 'E-Mail ohne Domain'],
  [{ email: 'a b@treuhand.ch' }, 'E-Mail mit Leerzeichen'],
  [{ email: 'x'.repeat(116) + '@a.ch' }, 'E-Mail länger als 120 Zeichen'],
  [{ accounts: ['1020'] }, 'Konten keine Zuordnung'],
  [{ accounts: { bank: '10 20' } }, 'Kontonummer mit Leerzeichen'],
  [{ accounts: { bank: '' } }, 'leere Kontonummer'],
  [{ accounts: { bank: '1234567890123' } }, 'Kontonummer länger als 12 Zeichen'],
  [{ accounts: { bank: 1020 } }, 'Kontonummer als Zahl statt Text'],
  [{ accounts: { 'Bank-Konto': '1020' } }, 'ungültiger Kontoschlüssel'],
  [{ accounts: { bank: '<script>' } }, 'Zeichen ausserhalb von Ziffern, Buchstaben, Punkt und Bindestrich'],
  [{ accounts: Object.fromEntries(Array.from({ length: 61 }, (_, k) => ['k' + 'a'.repeat(k % 26) + '_' + String.fromCharCode(97 + Math.floor(k / 26)), '1000'])) }, 'mehr als 60 Konten']
];
ok((await as(A, set({ email: 'x'.repeat(115) + '@a.ch' }))).affectedRows === 1, 'E-Mail mit genau 120 Zeichen ist erlaubt');
for (const [j, m] of bad) await denied(A, set(j), 'Abgelehnt: ' + m, /company_settings_treuhand_check|violates check/);
await denied(A, `update company_settings set treuhand = null where company_id = '${C1}'`, 'Abgelehnt: null', /null value|not-null|violates/);

// 4) Rechte: nur der Admin der eigenen Firma
await as(A, set(good));
await denied(E1, set({ name: 'Emil' }), 'Mitarbeiter ändert die Treuhand nicht');
await denied(B, set({ name: 'Fremd' }), 'Admin einer anderen Firma ändert die Treuhand nicht');
ok((await rows(B, `select treuhand from company_settings where company_id = '${C1}'`)).length === 0, 'Andere Firma sieht die Treuhand nicht');
ok((await rows(E1, `select treuhand from company_settings where company_id = '${C1}'`))[0]?.treuhand?.name === 'Muster Treuhand AG', 'Mitarbeitende der eigenen Firma lesen sie (Kontenplan im Export)');
await denied(null, `select treuhand from company_settings`, 'Ohne Login nichts', /permission denied/, 'anon');
ok((await rows(A, `select public.treuhand_ok('{"name":"x"}'::jsonb) as ok`))[0].ok === true, 'Prüffunktion für angemeldete Personen');
await denied(null, `select public.treuhand_ok('{}'::jsonb)`, 'Prüffunktion nicht für anon', /permission denied/, 'anon');

console.log(fails ? `\n${fails} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen bestanden');
process.exit(fails ? 1 : 0);
