// Prüft «Dateien nur mit dem passenden Modul und Recht» (0026_dateien_sperre.sql) gegen PGlite: Eine Datei sieht nur, wer den
// zugehörigen Datensatz sieht (Modul und Rechte); schaltet der Superadmin das Modul ab, sind die Dateien auch für den Firmen-Admin
// gesperrt. Die eigene frische Datei bleibt einen Tag sichtbar, Dateien ohne Datensatz lassen sich aufräumen, Dateien mit Datensatz
// löscht niemand an diesem vorbei. Dazu eine Prüfung, dass jede Spalte mit Dateipfaden erfasst ist.
// Start: node tests/db-dateien.test.mjs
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
await db.exec(`alter table storage.objects add column owner_id text; alter table storage.objects add column created_at timestamptz not null default now();`);
for (const f of ['0001_grundgeruest.sql', '0002_module.sql', '0003_personalplanung.sql', '0004_firmenlogo.sql', '0005_karte_takt.sql', '0006_team.sql', '0007_monitoring_artikel_fotos.sql',
  '0008_loehne_lager.sql', '0009_fahrzeug_belege.sql', '0010_pauschalen.sql', '0011_mailversand.sql', '0012_offerte_gestalten.sql', '0013_anfragen.sql', '0014_vertraege.sql', '0015_cockpit.sql',
  '0016_mahnwesen.sql', '0017_spesen.sql', '0018_rechte_personen.sql', '0019_lizenzen_anfordern.sql', '0020_trick2_unsichtbar.sql', '0021_trick2_rechnungen.sql', '0022_treuhand.sql',
  '0023_lizenzpreis.sql', '0024_module_auswahl.sql', '0025_module_sperre.sql']) await db.exec(read(f));
await db.exec('grant usage on schema public to service_role;');

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
// S Superadmin · A Admin Firma 1 · E1 Mitarbeiter Firma 1 (Kunden) · B Admin Firma 2
const S = id('99'), A = id('a1'), E1 = id('e1'), B = id('b1'), C1 = id('c1'), C2 = id('c2'), K = id('d1');
await db.exec(`
  insert into auth.users(id,email) values ('${S}','s'),('${A}','a'),('${E1}','e1'),('${B}','b');
  insert into companies(id,name,license_count) values ('${C1}','Firma 1 AG',3),('${C2}','Firma 2',2);
  insert into company_modules(company_id, module_key) select c.id, m.key from companies c cross join modules m;
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${S}',null,'superadmin','Sepp Super','s',true),
    ('${A}','${C1}','admin','Anna Admin','a',true), ('${E1}','${C1}','mitarbeiter','Emil Eins','e1',true),
    ('${B}','${C2}','admin','Bea Fremd','b',true);
  insert into permissions(profile_id, module_key, can_edit) values ('${E1}','kunden',true);
`);
const mig = read('0026_dateien_sperre.sql');
await db.exec(mig);
ok(true, 'Migration 0026 läuft ohne Fehler');
await db.exec(mig);
ok(true, 'Migration 0026 läuft auch ein zweites Mal');

async function as(uid, q) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const set = (arr) => as(S, `select public.set_company_modules('${C1}', array[${arr.map((k) => `'${k}'`).join(',')}]::text[])`);
const P = (folder, f) => `${C1}/${folder}/${f}`;
const F = {
  doc: P('shared', 'kundendokument.pdf'), plan: P('shared', 'grundriss.png'), logo: P('shared', 'logo.png'), veh: P('shared', 'fahrzeugausweis.pdf'),
  offer: P('shared', 'offerte-bild.jpg'), lead: P('shared', 'anfrage.jpg'), rest: P('shared', 'ohne-datensatz.pdf'), neu: P('shared', 'frisch.png'),
  meins: P('personal/' + E1, 'arbeitsvertrag.pdf')
};
const seen = async (uid) => (await as(uid, `select name from storage.objects where bucket_id = 'files' order by name`)).rows.map((r) => r.name);
const sees = async (uid, f) => (await seen(uid)).includes(f);

await db.exec(`
  insert into customers(id, company_id, name) values ('${K}', '${C1}', 'Kunde Muster');
  insert into customer_documents(company_id, customer_id, title, file_path, file_name) values ('${C1}', '${K}', 'Vertrag', '${F.doc}', 'vertrag.pdf');
  insert into plans(company_id, customer_id, name, file_path, width, height) values ('${C1}', '${K}', 'Erdgeschoss', '${F.plan}', 800, 600);
  insert into company_settings(company_id, logo_path) values ('${C1}', '${F.logo}');
  insert into vehicles(company_id, plate, doc_path) values ('${C1}', 'ZH 1', '${F.veh}');
  insert into invoices(company_id, kind, number, layout) values ('${C1}', 'offerte', 'O-2026-001',
    '{"pages":[{"id":"p0","sections":[{"id":"a","kind":"text","title":"Ausgangslage","images":[{"path":"${F.offer}","w":1600,"h":1200}]},{"id":"tot","kind":"total"}]}]}'::jsonb);
  insert into leads(company_id, name, photos) values ('${C1}', 'Interessent', array['${F.lead}']);
  insert into documents(company_id, profile_id, kind, file_path, file_name) values ('${C1}', '${E1}', 'vertrag', '${F.meins}', 'vertrag.pdf');
  insert into storage.objects(bucket_id, name, owner_id, created_at) values
    ('files', '${F.doc}', '${A}', now() - interval '30 days'), ('files', '${F.plan}', '${A}', now() - interval '30 days'),
    ('files', '${F.logo}', '${A}', now() - interval '30 days'), ('files', '${F.veh}', '${A}', now() - interval '30 days'),
    ('files', '${F.offer}', '${A}', now() - interval '30 days'), ('files', '${F.lead}', null, now() - interval '30 days'),
    ('files', '${F.rest}', '${A}', now() - interval '30 days'), ('files', '${F.meins}', '${A}', now() - interval '30 days');
`);

// ---------- Alle Module ----------
let a = await seen(A);
ok(Object.values(F).filter((f) => f !== F.neu).every((f) => a.includes(f)), 'Firmen-Admin mit allen Modulen sieht alle Dateien der Firma (' + a.length + ')');
ok(await sees(E1, F.doc), 'Mitarbeiter mit Recht «Kunden» sieht das Kundendokument');
ok(await sees(E1, F.logo), 'Firmenlogo sehen alle (es steht auf allen PDFs)');
ok(!(await sees(E1, F.plan)), 'Ohne Recht «Monitoring» kein Monitoringplan');
ok(!(await sees(E1, F.veh)) && !(await sees(E1, F.offer)) && !(await sees(E1, F.lead)), 'Ohne Recht kein Fahrzeugausweis, kein Offertbild, kein Anfragefoto');
ok(!(await sees(E1, F.meins)), 'Eigenes Dokument im persönlichen Ordner: ohne Recht «Mitarbeiterbereich» nicht sichtbar');
ok(await sees(E1, F.rest), 'Datei ohne Datensatz im gemeinsamen Ordner bleibt sichtbar (zum Aufräumen)');
ok((await seen(B)).length === 0, 'Fremde Firma sieht keine einzige Datei');

// eigene frische Datei: einen Tag lang sichtbar, auch wenn der Datensatz fehlt oder nicht sichtbar ist
await db.exec(`insert into storage.objects(bucket_id, name, owner_id) values ('files', '${F.neu}', '${E1}');
  insert into plans(company_id, customer_id, name, file_path, width, height) values ('${C1}', '${K}', 'Neu', '${F.neu}', 800, 600);`);
ok(await sees(E1, F.neu), 'Eigene frisch hochgeladene Datei ist sichtbar (Vorschau)');
await db.exec(`update storage.objects set created_at = now() - interval '2 days' where name = '${F.neu}'`);
ok(!(await sees(E1, F.neu)), 'Nach einem Tag gilt auch für die eigene Datei die Regel des Datensatzes');

// ---------- Superadmin: nur Fahrzeuge und Zeiterfassung ----------
await set(['fahrzeuge', 'zeiterfassung']);
a = await seen(A);
ok(!a.includes(F.doc) && !a.includes(F.plan) && !a.includes(F.offer) && !a.includes(F.lead), 'Module abgeschaltet: Firmen-Admin sieht weder Kundendokumente noch Pläne, Offertbilder oder Anfragefotos');
ok(a.includes(F.veh) && a.includes(F.logo), 'Fahrzeugausweis (Fahrzeuge gebucht) und Firmenlogo bleiben sichtbar');
ok(!a.includes(F.meins), 'Persönliche Dokumente ohne Mitarbeiterbereich auch für den Admin gesperrt');
ok(!(await sees(E1, F.doc)), 'Mitarbeiter sieht das Kundendokument ebenfalls nicht mehr');
ok(Number((await db.query(`select count(*)::int n from storage.objects`)).rows[0].n) === 9, 'Alle Dateien bleiben gespeichert');

// Löschen: an Datensätzen vorbei nicht, ohne Datensatz ja
let r = await as(A, `delete from storage.objects where name = '${F.doc}'`);
ok(r.affectedRows === 0, 'Admin löscht die Datei eines Kundendokuments nicht an der Regel vorbei');
r = await as(E1, `delete from storage.objects where name = '${F.logo}'`);
ok(r.affectedRows === 0, 'Mitarbeiter löscht das Firmenlogo nicht');
r = await as(A, `delete from storage.objects where name = '${F.veh}'`);
ok(r.affectedRows === 0, 'Auch eine sichtbare Datei mit Datensatz löscht man über den Datensatz, nicht direkt');
r = await as(A, `delete from storage.objects where name = '${F.rest}'`);
ok(r.affectedRows === 1, 'Datei ohne Datensatz lässt sich aufräumen');
await db.exec(`update vehicles set doc_path = null where company_id = '${C1}'`);
r = await as(A, `delete from storage.objects where name = '${F.veh}'`);
ok(r.affectedRows === 1, 'Nach dem Entfernen beim Fahrzeug lässt sich die alte Datei löschen (wie in der App)');

// ---------- Superadmin schaltet wieder alle ein ----------
await set((await db.query('select key from modules order by sort')).rows.map((x) => x.key));
a = await seen(A);
ok(a.includes(F.doc) && a.includes(F.plan) && a.includes(F.offer) && a.includes(F.lead) && a.includes(F.meins), 'Wieder eingeschaltet: der Admin sieht alle Dateien sofort wieder');
await db.exec(`insert into permissions(profile_id, module_key, can_edit) values ('${E1}', 'mitarbeiterbereich', false)`);
ok(await sees(E1, F.meins), 'Mit Recht «Mitarbeiterbereich» sieht der Mitarbeiter sein eigenes Dokument');

// Tankbeleg und Ausgabe: die App löscht zuerst die Datei, dann den Datensatz (eigene Regeln aus 0015 und 0018 gelten weiter)
const RC = P('personal/' + A, 'tankbeleg.jpg'), EX = P('personal/' + A, 'ausgabe.pdf');
await db.exec(`insert into vehicle_receipts(company_id, profile_id, vehicle_id, date, km, file_path) select '${C1}', '${A}', id, current_date, 1000, '${RC}' from vehicles where company_id = '${C1}' limit 1;
  insert into expenses(company_id, amount, file_path) values ('${C1}', 50, '${EX}');
  insert into storage.objects(bucket_id, name, owner_id, created_at) values ('files', '${RC}', '${A}', now() - interval '30 days'), ('files', '${EX}', '${A}', now() - interval '30 days');`);
ok(await sees(A, RC) && await sees(A, EX), 'Tankbeleg und Ausgabebeleg sind für den Admin sichtbar');
r = await as(A, `delete from storage.objects where name = '${RC}'`);
ok(r.affectedRows === 1, 'Tankbeleg-Datei löscht der Admin wie bisher vor dem Beleg');
r = await as(A, `delete from storage.objects where name = '${EX}'`);
ok(r.affectedRows === 1, 'Ausgabebeleg löscht der Admin wie bisher vor der Ausgabe');

// ---------- Alle Spalten mit Dateipfaden sind erfasst ----------
const src = (await db.query(`select prosrc from pg_proc where proname = 'file_in_use'`)).rows[0].prosrc + (await db.query(`select prosrc from pg_proc where proname = 'file_visible'`)).rows[0].prosrc;
const cols = (await db.query(`select table_name t, column_name c from information_schema.columns where table_schema = 'public'
  and (column_name ~ '(^|_)path$' or column_name in ('photos', 'layout'))`)).rows;
const missing = cols.filter(({ t, c }) => (src.match(new RegExp(`\\b${t} x where[^)]*x\\.${c}\\b`, 'g')) ?? []).length < 2).map(({ t, c }) => `${t}.${c}`);
ok(cols.length >= 12 && missing.length === 0, `Alle ${cols.length} Spalten mit Dateipfaden stehen in file_visible und file_in_use` + (missing.length ? ' – fehlt: ' + missing.join(', ') : ''));

console.log(fails ? `\n${fails} FEHLER` : '\nAlle Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
