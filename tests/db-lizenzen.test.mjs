// Prüft «Lizenzen schaltet nur Trick2 frei» (0019_lizenzen_anfordern.sql) gegen PGlite: Der Firmen-Admin kann die Anzahl Lizenzen
// nicht mehr selbst ändern (weder per Funktion noch direkt), fordert weitere an (eine offene Anfrage pro Firma, ersetzen, zurückziehen);
// nur der Superadmin schaltet frei (Anzahl anpassbar) oder lehnt ab; Lizenzgrenze beim Aktivieren; Protokoll; Riegel für Preis und Abo.
// Start: node tests/db-lizenzen.test.mjs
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
  '0016_mahnwesen.sql', '0017_spesen.sql', '0018_rechte_personen.sql']) await db.exec(read(f));
await db.exec('grant usage on schema public to service_role;');

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
// S Superadmin · A Admin Firma 1 · E1/E2 Mitarbeitende (aktiv) · E3 deaktiviert · B Admin Firma 2
const S = id('99'), A = id('a1'), E1 = id('e1'), E2 = id('e2'), E3 = id('e3'), B = id('b1');
const C1 = id('c1'), C2 = id('c2');
await db.exec(`
  insert into auth.users(id,email) values ('${S}','s'),('${A}','a'),('${E1}','e1'),('${E2}','e2'),('${E3}','e3'),('${B}','b');
  insert into companies(id,name,license_count) values ('${C1}','Firma 1',3),('${C2}','Firma 2',2);
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${S}',null,'superadmin','Sepp Super','s',true),
    ('${A}','${C1}','admin','Anna Admin','a',true), ('${E1}','${C1}','mitarbeiter','Emil Eins','e1',true),
    ('${E2}','${C1}','mitarbeiter','Erna Zwei','e2',true), ('${E3}','${C1}','mitarbeiter','Ella Drei','e3',false),
    ('${B}','${C2}','admin','Bea Fremd','b',true);
`);
const mig = read('0019_lizenzen_anfordern.sql');
await db.exec(mig);
ok(true, 'Migration 0019 läuft ohne Fehler');
await db.exec(mig);
ok(true, 'Migration 0019 läuft auch ein zweites Mal');

async function as(uid, q, role = 'authenticated') {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const rows = async (uid, q) => (await as(uid, q)).rows;
async function denied(uid, q, m, re, role) {
  try { const r = await as(uid, q, role); ok(r.affectedRows === 0 && !re, m + ' (keine Zeile betroffen)'); }
  catch (e) { ok(!re || re.test(e.message), m + ': ' + e.message.slice(0, 110)); }
}
const lic = async (c = C1) => (await db.query(`select license_count from companies where id='${c}'`)).rows[0].license_count;
const req = async (c = C1) => (await db.query(`select * from license_requests where company_id='${c}' order by created_at desc`)).rows;

// 1) Firmen-Admin kann die Anzahl nicht selbst ändern
await denied(A, `select set_license_count('${C1}', 10)`, 'Admin erhöht Lizenzen nicht selbst (Funktion)', /Nicht erlaubt: Lizenzen schaltet nur Trick2 frei/);
await denied(A, `update companies set license_count = 99 where id = '${C1}'`, 'Admin ändert Lizenzen nicht direkt');
await denied(A, `update companies set price_per_license = 1, subscription_until = '2099-12-31' where id = '${C1}'`, 'Admin ändert Preis und Abo nicht');
ok(await lic() === 3, 'Lizenzen bleiben bei 3');
await denied(A, `update profiles set active = true where id = '${E3}'`, 'Ohne freie Lizenz: Admin aktiviert niemanden', /Keine freie Lizenz/);
await denied(E1, `select set_license_count('${C1}', 10)`, 'Mitarbeiter ändert Lizenzen nicht', /Nicht erlaubt/);

// 2) Anfordern
await denied(E1, `select request_licenses(5, 'bitte')`, 'Mitarbeiter fordert keine Lizenzen an', /Nicht erlaubt/);
await denied(A, `select request_licenses(0)`, 'Mindestens 1 Lizenz', /1 bis 200/);
await denied(A, `select request_licenses(201)`, 'Höchstens 200 auf einmal', /1 bis 200/);
await denied(null, `select request_licenses(5)`, 'Ohne Login (anon) kein Anfordern', /permission denied/, 'anon');
const r1 = (await rows(A, `select request_licenses(5, E'Zwei neue\\nTechniker') as id`))[0].id;
let q = await req();
ok(q.length === 1 && q[0].id === r1 && q[0].status === 'offen' && q[0].additional === 5 && q[0].licenses_before === 3, 'Admin fordert 5 weitere an (offen, bisher 3)');
ok(q[0].note === 'Zwei neue Techniker' && q[0].requested_by === A && q[0].requested_by_name === 'Anna Admin', 'Bemerkung ohne Zeilenumbruch, Name von der Datenbank');
ok(await lic() === 3, 'Anfordern ändert die Lizenzen noch nicht');
const r1b = (await rows(A, `select request_licenses(4, 'doch nur 4') as id`))[0].id;
q = await req();
ok(q.length === 1 && r1b === r1 && q[0].additional === 4 && q[0].note === 'doch nur 4', 'Erneut anfordern ersetzt die offene Anfrage (eine pro Firma)');
ok((await rows(A, 'select id from license_requests')).length === 1, 'Admin sieht die Anfrage der eigenen Firma');
ok((await rows(B, 'select id from license_requests')).length === 0, 'Fremde Firma sieht die Anfrage nicht');
ok((await rows(E1, 'select id from license_requests')).length === 0, 'Mitarbeiter sieht keine Anfragen');
await denied(A, `insert into license_requests(company_id, requested_by_name, additional, licenses_before) values ('${C1}', 'x', 50, 3)`, 'Admin schreibt nicht direkt in die Anfragen', /permission denied/);
await denied(A, `update license_requests set status = 'freigeschaltet' where id = '${r1}'`, 'Admin schaltet die eigene Anfrage nicht frei', /permission denied/);
await denied(A, `select handle_license_request('${r1}', true)`, 'Admin kann nicht freischalten (Funktion)', /Nicht erlaubt/);
await denied(B, `select withdraw_license_request('${r1}')`, 'Fremder Admin zieht die Anfrage nicht zurück', /Nicht erlaubt/);

// 3) Superadmin schaltet frei
ok((await rows(S, 'select id from license_requests')).length === 1, 'Superadmin sieht die Anfrage');
await as(S, `select handle_license_request('${r1}', true, null, 'Rechnung folgt')`);
q = await req();
ok(await lic() === 7 && q[0].status === 'freigeschaltet' && q[0].granted === 4 && q[0].answer === 'Rechnung folgt' && q[0].handled_by_name === 'Sepp Super',
  'Superadmin schaltet frei: 3 + 4 = 7 Lizenzen');
await denied(S, `select handle_license_request('${r1}', true)`, 'Zweimal freischalten geht nicht', /nicht mehr offen/);
await as(A, `update profiles set active = true where id = '${E3}'`);
ok((await db.query(`select active from profiles where id='${E3}'`)).rows[0].active, 'Mit freigeschalteter Lizenz: Admin aktiviert Ella');

// Anzahl beim Freischalten anpassen, ablehnen, zurückziehen
const r2 = (await rows(A, `select request_licenses(10) as id`))[0].id;
await as(S, `select handle_license_request('${r2}', true, 2)`);
ok(await lic() === 9 && (await req())[0].granted === 2, 'Superadmin schaltet nur 2 von 10 frei (jetzt 9)');
const r3 = (await rows(A, `select request_licenses(3) as id`))[0].id;
await as(S, `select handle_license_request('${r3}', false, null, 'Zuerst offene Rechnung begleichen')`);
q = await req();
ok(await lic() === 9 && q[0].status === 'abgelehnt' && q[0].answer === 'Zuerst offene Rechnung begleichen', 'Superadmin lehnt ab, Lizenzen bleiben 9');
const r4 = (await rows(A, `select request_licenses(1) as id`))[0].id;
await as(A, `select withdraw_license_request('${r4}')`);
ok((await req())[0].status === 'zurueckgezogen', 'Admin zieht die offene Anfrage zurück');
await denied(A, `select withdraw_license_request('${r4}')`, 'Zurückgezogene Anfrage lässt sich nicht nochmals zurückziehen', /nicht mehr offen/);
await denied(S, `select handle_license_request('${r4}', true)`, 'Zurückgezogene Anfrage lässt sich nicht freischalten', /nicht mehr offen/);

// 4) Superadmin setzt die Zahl direkt (Firmenprofil), nie unter die aktiven Benutzer
await as(S, `select set_license_count('${C1}', 15)`);
ok(await lic() === 15, 'Superadmin setzt 15 Lizenzen im Firmenprofil');
await as(S, `update companies set license_count = 12 where id = '${C1}'`);
ok(await lic() === 12, 'Superadmin ändert die Zahl auch direkt');
await denied(S, `select set_license_count('${C1}', 2)`, 'Nicht unter die aktiven Benutzer', /Benutzer aktiv/);
await as(S, `select set_license_count('${C1}', 400)`);
await denied(A, `select request_licenses(150)`, 'Höchstens 500 pro Firma (400 + 150)', /500/);
await as(S, `select set_license_count('${C1}', 12)`);

// 5) Gesperrte Firma fordert nichts an
await as(S, `update companies set status = 'gesperrt' where id = '${C2}'`);
await denied(B, `select request_licenses(2)`, 'Gesperrte Firma: kein Anfordern', /Nicht erlaubt/);

// 6) Riegel: selbst wenn eine spätere Regel Admins die Firma ändern liesse, bleiben Lizenzen, Preis und Abo gesperrt
await db.exec(`create policy test_admin_upd on public.companies for update to authenticated using (public.is_company_admin(id)) with check (public.is_company_admin(id))`);
await denied(A, `update companies set license_count = 99 where id = '${C1}'`, 'Riegel: Lizenzen bleiben gesperrt', /nur Trick2/);
await denied(A, `update companies set status = 'aktiv', subscription_until = '2099-01-01' where id = '${C1}'`, 'Riegel: Abo bleibt gesperrt', /nur Trick2/);
await as(A, `update companies set address = 'Neue Strasse 1' where id = '${C1}'`);
ok((await db.query(`select address from companies where id='${C1}'`)).rows[0].address === 'Neue Strasse 1', 'Riegel lässt andere Angaben durch');
await db.exec('drop policy test_admin_upd on public.companies');

// 7) Protokoll
const log = (await db.query(`select action from audit_log where company_id='${C1}' order by id`)).rows.map((r) => r.action);
ok(log.some((a) => a === 'Lizenzen angefordert: 5 weitere (bisher 3)'), 'Protokoll: angefordert');
ok(log.some((a) => a === 'Lizenzanfrage freigeschaltet: 4 weitere, jetzt 7') && log.some((a) => a === 'Firma 1: Lizenzen 3 → 7'), 'Protokoll: freigeschaltet und neue Zahl');
ok(log.some((a) => a === 'Lizenzanfrage abgelehnt (3 weitere): Zuerst offene Rechnung begleichen'), 'Protokoll: abgelehnt mit Grund');
ok(log.some((a) => a === 'Lizenzanfrage zurückgezogen (1 weitere)'), 'Protokoll: zurückgezogen');

// Lizenzpreis (0023_lizenzpreis.sql): neue Firmen Fr. 35.–, bestehende behalten ihren Preis
const before = (await db.query(`select id, price_per_license::numeric p from companies order by id`)).rows;
const m23 = read('0023_lizenzpreis.sql');
await db.exec(m23); await db.exec(m23);
ok(true, 'Migration 0023 läuft (auch zweimal)');
const after = (await db.query(`select id, price_per_license::numeric p from companies order by id`)).rows;
ok(JSON.stringify(before) === JSON.stringify(after), 'Bestehende Firmen behalten ihren Preis');
const neu = (await db.query(`insert into companies(id, name) values (gen_random_uuid(), 'Neue Firma 35') returning price_per_license::text p`)).rows[0];
ok(neu.p === '35.00', `Neue Firma: Fr. 35.– pro Lizenz (${neu.p})`);

console.log(fails ? `\n${fails} FEHLER` : '\nAlle Prüfungen zu den Lizenzen bestanden.');
process.exit(fails ? 1 : 0);
