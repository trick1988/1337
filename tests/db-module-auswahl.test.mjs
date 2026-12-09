// Prüft «Module pro Firma: alle oder einzeln» (0024_module_auswahl.sql) gegen PGlite: Nur der Superadmin setzt die Module einer Firma
// auf einmal (alle, eine Auswahl wie nur Zeiterfassung, oder keine); Rechte in abgewählten Modulen fallen weg, die übrigen bleiben;
// unbekannte Module und fremde Rollen werden abgewiesen; ein Protokolleintrag pro Änderung, den die Firma nicht sieht (0020).
// Start: node tests/db-module-auswahl.test.mjs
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
  '0016_mahnwesen.sql', '0017_spesen.sql', '0018_rechte_personen.sql', '0019_lizenzen_anfordern.sql', '0020_trick2_unsichtbar.sql', '0021_trick2_rechnungen.sql', '0022_treuhand.sql',
  '0023_lizenzpreis.sql']) await db.exec(read(f));
await db.exec('grant usage on schema public to service_role;');

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
// S Superadmin · A Admin Firma 1 · E1 Mitarbeiter Firma 1 · B Admin Firma 2
const S = id('99'), A = id('a1'), E1 = id('e1'), B = id('b1'), C1 = id('c1'), C2 = id('c2'), C9 = id('c9');
await db.exec(`
  insert into auth.users(id,email) values ('${S}','s'),('${A}','a'),('${E1}','e1'),('${B}','b');
  insert into companies(id,name,license_count) values ('${C1}','Firma 1 AG',3),('${C2}','Firma 2',2);
  insert into company_modules(company_id, module_key) select c.id, m.key from companies c cross join modules m;
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${S}',null,'superadmin','Sepp Super','s',true),
    ('${A}','${C1}','admin','Anna Admin','a',true), ('${E1}','${C1}','mitarbeiter','Emil Eins','e1',true),
    ('${B}','${C2}','admin','Bea Fremd','b',true);
  insert into permissions(profile_id, module_key, can_edit) values ('${E1}','zeiterfassung',true),('${E1}','einsatzplanung',false),('${E1}','spesen',true);
`);
const mig = read('0024_module_auswahl.sql');
await db.exec(mig);
ok(true, 'Migration 0024 läuft ohne Fehler');
await db.exec(mig);
ok(true, 'Migration 0024 läuft auch ein zweites Mal');

async function as(uid, q, role = 'authenticated') {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const rows = async (uid, q, role) => (await as(uid, q, role)).rows;
async function denied(uid, q, m, re, role) {
  try { const r = await as(uid, q, role); ok(r.affectedRows === 0 && !re, m + ' (keine Zeile betroffen)'); }
  catch (e) { ok(!re || re.test(e.message), m + ': ' + e.message.slice(0, 120)); }
}
const TOTAL = Number((await db.query('select count(*)::int n from modules')).rows[0].n);
const mods = async (c) => (await db.query(`select module_key from company_modules where company_id='${c}' order by module_key`)).rows.map((r) => r.module_key);
const perms = async (p) => (await db.query(`select module_key from permissions where profile_id='${p}' order by module_key`)).rows.map((r) => r.module_key);
const logs = async (c) => (await db.query(`select action, by_owner from audit_log where company_id='${c}' and action like '%Modul%' order by id`)).rows;
const set = (uid, c, arr) => as(uid, `select public.set_company_modules('${c}', ${arr === null ? 'null' : `array[${arr.map((k) => `'${k}'`).join(',')}]::text[]`}) n`);
ok(TOTAL === 15, `15 Module in der Datenbank (${TOTAL})`);

// ---------- Rechte: nur der Superadmin ----------
await denied(A, `select public.set_company_modules('${C1}', array['zeiterfassung'])`, 'Firmen-Admin darf die Module seiner Firma nicht setzen', /Superadmin/);
await denied(E1, `select public.set_company_modules('${C1}', array['zeiterfassung'])`, 'Mitarbeiter darf keine Module setzen', /Superadmin/);
await denied(B, `select public.set_company_modules('${C1}', array['zeiterfassung'])`, 'Fremder Admin darf keine Module setzen', /Superadmin/);
await denied(null, `select public.set_company_modules('${C1}', array['zeiterfassung'])`, 'Ohne Anmeldung nicht aufrufbar', /permission denied|Superadmin/, 'anon');
ok((await mods(C1)).length === TOTAL, 'Firma 1 hat nach den abgewiesenen Versuchen weiter alle Module');
await denied(A, `insert into company_modules(company_id, module_key) values ('${C2}','kunden') on conflict do nothing`, 'Firmen-Admin schreibt auch direkt keine Module (RLS)', /row-level security|policy/);
await denied(A, `delete from company_modules where company_id='${C1}' and module_key='kunden'`, 'Firmen-Admin löscht direkt keine Module (RLS)');
ok((await mods(C1)).includes('kunden'), 'Kunden bleibt bei Firma 1 freigeschaltet');

// ---------- Auswahl: nur Zeiterfassung (Abo) ----------
const r1 = await set(S, C1, ['zeiterfassung']);
ok(r1.rows[0].n === 1, 'Superadmin setzt «nur Zeiterfassung», Rückgabe 1');
ok(JSON.stringify(await mods(C1)) === '["zeiterfassung"]', 'Firma 1 hat nur noch die Zeiterfassung');
ok(JSON.stringify(await perms(E1)) === '["zeiterfassung"]', 'Rechte in abgewählten Modulen fallen weg, Zeiterfassung bleibt');
ok((await db.query(`select can_edit from permissions where profile_id='${E1}' and module_key='zeiterfassung'`)).rows[0].can_edit === true, 'Bearbeiten-Recht in der Zeiterfassung bleibt erhalten');
ok((await mods(C2)).length === TOTAL, 'Firma 2 behält alle Module');
let L = await logs(C1);
ok(L.length === 1 && /^Firma 1 AG: 1 von 15 Modulen · abgeschaltet: Anfragen, Einsatzplanung/.test(L[0].action) && !/freigeschaltet/.test(L[0].action), 'Protokoll: «1 von 15 Modulen · abgeschaltet: …» (' + (L[0]?.action ?? '').slice(0, 70) + ' …)');
ok(L[0]?.by_owner === true, 'Protokolleintrag ist als Trick2 markiert');
ok((await rows(A, `select action from audit_log where company_id='${C1}' and action like '%Modul%'`)).length === 0, 'Firmen-Admin sieht den Eintrag von Trick2 nicht (0020)');
ok((await rows(S, `select action from audit_log where company_id='${C1}' and action like '%Modul%'`)).length === 1, 'Superadmin sieht den Eintrag');

// gleiche Auswahl nochmals: keine Änderung, kein Eintrag
await set(S, C1, ['zeiterfassung', 'zeiterfassung', null].filter(Boolean));
ok((await logs(C1)).length === 1, 'Gleiche Auswahl nochmals (auch doppelt): kein weiterer Protokolleintrag');
ok(JSON.stringify(await mods(C1)) === '["zeiterfassung"]', 'Doppelte Angabe ergibt ein Modul');

// Rechte-Riegel: in abgeschalteten Modulen gibt es keine neuen Rechte
await denied(A, `insert into permissions(profile_id, module_key, can_edit) values ('${E1}','kunden',false)`, 'Admin gibt kein Recht in einem abgeschalteten Modul', /nicht freigeschaltet/);

// ---------- zwei dazu ----------
await set(S, C1, ['zeiterfassung', 'spesen', 'personalplanung']);
ok(JSON.stringify(await mods(C1)) === '["personalplanung","spesen","zeiterfassung"]', 'Spesen und Personalplanung kommen dazu');
L = await logs(C1);
ok(/3 von 15 Modulen · freigeschaltet: (Personalplanung, Spesen|Spesen, Personalplanung)$/.test(L.at(-1).action), 'Protokoll: «3 von 15 Modulen · freigeschaltet: …» (' + L.at(-1).action + ')');
ok(JSON.stringify(await perms(E1)) === '["zeiterfassung"]', 'Neu freigeschaltete Module geben niemandem von selbst Rechte');

// ---------- unbekanntes Modul ----------
await denied(S, `select public.set_company_modules('${C1}', array['zeiterfassung','gibtsnicht'])`, 'Unbekanntes Modul wird abgewiesen', /Unbekanntes Modul: gibtsnicht/);
ok(JSON.stringify(await mods(C1)) === '["personalplanung","spesen","zeiterfassung"]', 'Nach dem Fehler ist nichts geändert');
await denied(S, `select public.set_company_modules('${C9}', array['zeiterfassung'])`, 'Unbekannte Firma wird abgewiesen', /Firma nicht gefunden/);

// ---------- alle ----------
const all = (await db.query('select key from modules order by sort')).rows.map((r) => r.key);
await set(S, C1, all);
ok((await mods(C1)).length === TOTAL, 'Alle Module wieder freigeschaltet');
L = await logs(C1);
ok(/^Firma 1 AG: alle 15 Module · freigeschaltet: /.test(L.at(-1).action) && !/abgeschaltet/.test(L.at(-1).action), 'Protokoll: «alle 15 Module · freigeschaltet: …»');

// ---------- keine (leer oder null) ----------
const r0 = await set(S, C1, []);
ok(r0.rows[0].n === 0 && (await mods(C1)).length === 0, 'Alle abschalten: Firma 1 hat keine Module');
ok((await perms(E1)).length === 0, 'Ohne Module hat niemand mehr Rechte');
ok(/0 von 15 Modulen · abgeschaltet: /.test((await logs(C1)).at(-1).action), 'Protokoll: «0 von 15 Modulen · abgeschaltet: …»');
await set(S, C1, ['zeiterfassung']);
await set(S, C1, null);
ok((await mods(C1)).length === 0, 'null heisst ebenfalls «keine Module»');
ok((await db.query(`select count(*)::int n from profiles where company_id='${C1}'`)).rows[0].n === 2, 'Benutzer der Firma bleiben erhalten');

console.log(fails ? `\n${fails} FEHLER` : '\nAlle Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
