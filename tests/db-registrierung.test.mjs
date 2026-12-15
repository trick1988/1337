// Prüft die Selbst-Registrierung (0034_registrierung.sql) gegen PGlite: Ohne Login entsteht nur eine Anmeldung (keine Firma,
// kein Login); Prüfung der Angaben, Maske Pflicht, verstecktes Feld gegen Roboter, Grenzen pro E-Mail und Stunde, keine Auskunft
// über bestehende Zugänge. Lesen und Abschliessen nur durch den Superadmin.
// Start: node tests/db-registrierung.test.mjs
import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
const db = new PGlite();
const dir = new URL('../supabase/migrations/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, dir), 'utf8');
let fails = 0;
const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) fails++; };
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin;
  create schema auth;
  create table auth.users(id uuid primary key, email text, encrypted_password text, recovery_token text, created_at timestamptz default now());
  create table auth.sessions(id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id) on delete cascade, created_at timestamptz default now());
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role;
  create schema storage;
  create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, owner_id text, metadata jsonb, created_at timestamptz default now(), updated_at timestamptz default now());
  create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  alter table storage.objects enable row level security;
  grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated;
  create schema vault;
  create table vault.secrets(id uuid primary key default gen_random_uuid(), name text unique, description text, secret text, updated_at timestamptz default now());
  create function vault.create_secret(new_secret text, new_name text default null, new_description text default '', new_key_id uuid default null) returns uuid
    language plpgsql as $$ declare i uuid; begin insert into vault.secrets(secret, name, description) values (new_secret, new_name, new_description) returning id into i; return i; end $$;
  create function vault.update_secret(secret_id uuid, new_secret text default null, new_name text default null, new_description text default null, new_key_id uuid default null) returns void
    language sql as $$ update vault.secrets set secret = coalesce(new_secret, secret), updated_at = now() where id = secret_id $$;
  create view vault.decrypted_secrets as select id, name, secret as decrypted_secret from vault.secrets;
  revoke all on schema vault from public;
`);
const before = fs.readdirSync(dir).filter((f) => /^\d{4}_.*\.sql$/.test(f) && f < '0034').sort();
for (const f of before) {
  try { await db.exec(read(f)); } catch (e) { console.log('Hinweis: ' + f + ' in PGlite nicht vollständig: ' + e.message.slice(0, 80)); }
}
await db.exec('grant usage on schema public to service_role;');
const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
const S = id('99'), A = id('a1'), C1 = id('c1');
await db.exec(`
  insert into auth.users(id,email) values ('${S}','s'),('${A}','a');
  insert into companies(id,name,license_count) values ('${C1}','Firma 1',3);
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${S}',null,'superadmin','Sepp Super','s',true), ('${A}','${C1}','admin','Anna Admin','anna@firma1.ch',true);
`);
const mig = read('0034_registrierung.sql');
await db.exec(mig);
ok(true, 'Migration 0034 läuft ohne Fehler');
await db.exec(mig);
ok(true, 'Migration 0034 läuft auch ein zweites Mal');

async function as(uid, q, role = 'authenticated') {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
async function denied(uid, q, m, re, role) {
  try { const r = await as(uid, q, role); ok(r.affectedRows === 0 && !re, m + ' (keine Zeile betroffen)'); }
  catch (e) { ok(!re || re.test(e.message), m + ': ' + e.message.slice(0, 120)); }
}
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const reg = (o = {}) => {
  const v = { company: 'Claude-Test Wache GmbH', address: 'Hauptstrasse 1, 8000 Zürich', phone: '044 000 00 00', mask: 'sicherheit', lic: 6, name: 'Wanda Wache', email: 'Wanda@Claude-Test.ch', note: '', web: '', ...o };
  return `select register_company(${q(v.company)}, ${q(v.address)}, ${q(v.phone)}, ${q(v.mask)}, ${v.lic}, ${q(v.name)}, ${q(v.email)}, ${q(v.note)}, ${q(v.web)})`;
};
const count = async () => Number((await db.query('select count(*)::int n from company_registrations')).rows[0].n);
const companies = async () => Number((await db.query('select count(*)::int n from companies')).rows[0].n);

// 1) Ohne Login: Anmeldung entsteht, sonst nichts
await as(null, reg(), 'anon');
const r1 = (await db.query('select * from company_registrations')).rows[0];
ok(!!r1 && r1.status === 'offen', 'Ohne Login: Anmeldung eingegangen (offen)');
ok(r1.admin_email === 'wanda@claude-test.ch' && r1.mask === 'sicherheit' && r1.licenses === 6, 'E-Mail klein geschrieben, Maske und Anzahl gespeichert');
ok(await companies() === 1, 'Keine Firma angelegt');
ok(Number((await db.query('select count(*)::int n from auth.users')).rows[0].n) === 2, 'Kein Login angelegt');

// 2) Prüfungen
await denied(null, reg({ email: 'claude-test-2@example.ch', mask: 'alles' }), 'Unbekannte Maske', /Bitte eine Maske wählen/, 'anon');
await denied(null, reg({ email: 'claude-test-2@example.ch', mask: '' }), 'Ohne Maske', /Bitte eine Maske wählen/, 'anon');
await denied(null, reg({ email: 'claude-test-2@example.ch', company: 'X' }), 'Firmenname zu kurz', /Namen der Firma/, 'anon');
await denied(null, reg({ email: 'claude-test-2@example.ch', name: 'W' }), 'Name zu kurz', /Vor- und Nachname/, 'anon');
await denied(null, reg({ email: 'keine-adresse' }), 'Ungültige E-Mail', /gültige E-Mail/, 'anon');
await denied(null, reg({ email: 'claude-test-2@example.ch', lic: 0 }), '0 Mitarbeitende', /1 bis 500/, 'anon');
await denied(null, reg({ email: 'claude-test-2@example.ch', lic: 501 }), '501 Mitarbeitende', /1 bis 500/, 'anon');
await denied(null, reg({ email: 'claude-test-2@example.ch', note: 'x'.repeat(1001) }), 'Nachricht zu lang', /zu lang/, 'anon');
await denied(null, reg({ email: 'wanda@claude-test.ch' }), 'Gleiche E-Mail noch offen', /bereits eine Anmeldung/, 'anon');
ok(await count() === 1, 'Keine weitere Anmeldung bei Fehlern');

// 3) Roboter: verstecktes Feld ausgefüllt, still verworfen
await as(null, reg({ email: 'claude-test-bot@example.ch', web: 'http://spam.example' }), 'anon');
ok(await count() === 1, 'Ausgefülltes verstecktes Feld: still nichts gespeichert');

// 4) Bestehender Zugang: keine Auskunft
await as(null, reg({ email: 'anna@firma1.ch', company: 'Claude-Test Doppel AG', mask: 'anderes' }), 'anon');
ok(await count() === 2, 'E-Mail mit bestehendem Zugang: Antwort wie immer (keine Auskunft)');

// 5) Lesen und schreiben
await denied(null, 'select * from company_registrations', 'Ohne Login keine Anmeldungen lesen', /permission denied/, 'anon');
ok((await as(A, 'select * from company_registrations')).rows.length === 0, 'Firmen-Admin sieht keine Anmeldungen');
ok((await as(S, 'select * from company_registrations')).rows.length === 2, 'Superadmin sieht beide Anmeldungen');
await denied(null, `insert into company_registrations(company_name, mask, admin_name, admin_email) values ('X AG','anderes','Xaver','x@x.ch')`, 'Ohne Login nicht direkt eintragen', /permission denied/, 'anon');
await denied(A, `update company_registrations set status = 'angelegt'`, 'Firmen-Admin ändert nichts', /permission denied/);
await denied(A, `select handle_registration('${r1.id}', '${C1}')`, 'Firmen-Admin schliesst keine Anmeldung ab', /Nur Trick2/);
await denied(null, `select handle_registration('${r1.id}', null)`, 'Ohne Login nicht abschliessen', /permission denied/, 'anon');

// 6) Superadmin: angelegt mit Firma, abgelehnt mit Begründung
await db.exec(`insert into companies(id,name,license_count) values ('${id('c2')}','Claude-Test Wache GmbH',6)`);
await as(S, `select handle_registration('${r1.id}', '${id('c2')}')`);
const r1b = (await db.query(`select * from company_registrations where id='${r1.id}'`)).rows[0];
ok(r1b.status === 'angelegt' && r1b.company_id === id('c2') && r1b.handled_by_name === 'Sepp Super', 'Angelegt: mit Firma und Name des Superadmins');
await denied(S, `select handle_registration('${r1.id}', null)`, 'Bearbeitete Anmeldung nicht nochmals', /bereits bearbeitet/);
const r2 = (await db.query(`select id from company_registrations where admin_email='anna@firma1.ch'`)).rows[0];
await denied(S, `select handle_registration('${r2.id}', '${id('77')}')`, 'Unbekannte Firma', /Firma nicht gefunden/);
await as(S, `select handle_registration('${r2.id}', null, 'Bereits Kundin von Trick2')`);
const r2b = (await db.query(`select * from company_registrations where id='${r2.id}'`)).rows[0];
ok(r2b.status === 'abgelehnt' && r2b.answer === 'Bereits Kundin von Trick2', 'Abgelehnt, mit Begründung');

// 7) Grenzen: 3 pro E-Mail und Tag, 30 pro Stunde
await as(null, reg({ email: 'claude-test-3@example.ch' }), 'anon');
await db.exec(`update company_registrations set status = 'abgelehnt' where admin_email = 'claude-test-3@example.ch'`);
await as(null, reg({ email: 'claude-test-3@example.ch' }), 'anon');
await db.exec(`update company_registrations set status = 'abgelehnt' where admin_email = 'claude-test-3@example.ch'`);
await as(null, reg({ email: 'claude-test-3@example.ch' }), 'anon');
await db.exec(`update company_registrations set status = 'abgelehnt' where admin_email = 'claude-test-3@example.ch'`);
await denied(null, reg({ email: 'claude-test-3@example.ch' }), 'Vierte Anmeldung derselben E-Mail am selben Tag', /später noch einmal/, 'anon');
await db.exec(`insert into company_registrations(company_name, mask, admin_name, admin_email, status) select 'Claude-Test ' || g, 'anderes', 'Test Person', 'claude-test-' || g || '@example.ch', 'abgelehnt' from generate_series(10, 40) g`);
await denied(null, reg({ email: 'claude-test-neu@example.ch' }), 'Über 30 Anmeldungen in einer Stunde', /später noch einmal/, 'anon');

console.log(fails ? `\n${fails} Fehler` : '\nAlle Registrierungs-Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
