// Prüft Tankbelege und Quittungen (0009_fahrzeug_belege.sql) gegen PGlite: eigene Belege hochladen, wer alle Belege sieht,
// wer ändert und löscht, Kilometerstand am Fahrzeug, Dateien im persönlichen Ordner, Protokoll der Sonderrechte.
import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
const db = new PGlite();
const read = (f) => fs.readFileSync(new URL('../supabase/migrations/' + f, import.meta.url), 'utf8');
let fails = 0;
const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) fails++; };
await db.exec(`
  create role anon nologin; create role authenticated nologin;
  create schema auth;
  create table auth.users(id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated;
  create schema storage;
  create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint);
  create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text);
  create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  alter table storage.objects enable row level security;
  grant usage on schema storage to authenticated; grant select, insert, delete on storage.objects to authenticated;
`);
for (const f of ['0001_grundgeruest.sql', '0002_module.sql', '0003_personalplanung.sql', '0004_firmenlogo.sql', '0005_karte_takt.sql', '0006_team.sql', '0007_monitoring_artikel_fotos.sql', '0008_loehne_lager.sql']) await db.exec(read(f));

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
const A = id('a1'), F = id('f1'), E = id('e1'), L = id('e2'), V = id('e3'), T = id('e4'), X = id('91'), C1 = id('c1'), C2 = id('c2');
const V1 = id('71'), V2 = id('72'), V9 = id('79');
await db.exec(`
  insert into auth.users(id,email) values ('${A}','a'),('${F}','f'),('${E}','e'),('${L}','l'),('${V}','v'),('${T}','t'),('${X}','x');
  insert into companies(id,name,license_count) values ('${C1}','Firma 1',50),('${C2}','Firma 2',5);
  insert into company_modules(company_id,module_key) select c, key from modules, unnest(array['${C1}','${C2}']::uuid[]) c;
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${A}','${C1}','admin','Admin','a',true), ('${F}','${C1}','mitarbeiter','Sandra','f',true), ('${E}','${C1}','mitarbeiter','Marco','e',true),
    ('${L}','${C1}','mitarbeiter','Lena','l',true), ('${V}','${C1}','mitarbeiter','Fuhrpark','v',true), ('${T}','${C1}','mitarbeiter','Ohne Fahrzeuge','t',true),
    ('${X}','${C2}','admin','Fremd','x',true);
  insert into permissions(profile_id,module_key,can_edit) values ('${F}','fahrzeuge',false), ('${E}','fahrzeuge',false), ('${L}','fahrzeuge',false),
    ('${V}','fahrzeuge',true), ('${E}','mitarbeiterbereich',false), ('${T}','mitarbeiterbereich',false);
  insert into vehicles(id,company_id,plate,km) values ('${V1}','${C1}','ZH 555 101',84000), ('${V9}','${C1}','ZH 555 109',null), ('${V2}','${C2}','BE 1',5);
`);
await db.exec(read('0009_fahrzeug_belege.sql'));
await db.exec(read('0009_fahrzeug_belege.sql'));
ok(true, 'Migration 0009 läuft ohne Fehler, auch zweimal');

async function as(uid, q) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const rows = async (uid, q) => (await as(uid, q)).rows;
async function denied(uid, q, m, re) {
  try { const r = await as(uid, q); ok(r.affectedRows === 0 && !re, m + ' (keine Zeile betroffen)'); }
  catch (e) { ok(!re || re.test(e.message), m + ': ' + e.message.slice(0, 90)); }
}
const pathOf = (pid, f = 'beleg.jpg', c = C1) => `${c}/personal/${pid}/${f}`;
const today = (await db.query(`select current_date::text d`)).rows[0].d;

// ---------- Sonderrecht «Alle Fahrzeugbelege sehen» ----------
await as(E, `update profiles set fleet_all = true where id = '${E}'`);
ok((await db.query(`select fleet_all from profiles where id='${E}'`)).rows[0].fleet_all === false, 'Mitarbeitende geben sich das Recht nicht selbst');
await as(A, `update profiles set fleet_all = true where id in ('${F}','${T}')`);
ok((await db.query(`select count(*) n from profiles where fleet_all`)).rows[0].n == 2, 'Admin vergibt das Recht «Alle Fahrzeugbelege sehen»');
const log = (await db.query(`select action from audit_log where action like 'Alle Fahrzeugbelege%' order by action`)).rows.map((r) => r.action);
ok(log.includes('Alle Fahrzeugbelege sehen Sandra: erlaubt'), 'Protokoll: «Alle Fahrzeugbelege sehen Sandra: erlaubt»');
await as(A, `update profiles set payroll = true where id = '${L}'`);
ok((await db.query(`select count(*) n from audit_log where action = 'Löhne verwalten Lena: erlaubt'`)).rows[0].n == 1, 'Protokoll: auch «Löhne verwalten» wird festgehalten');
await db.exec(`update profiles set payroll = false where id = '${L}'`);
ok((await rows(A, `select can_fleet_all() v`))[0].v === true, 'Admin sieht alle Belege');
ok((await rows(F, `select can_fleet_all() v`))[0].v === true, 'Berechtigte Person mit Zugriff auf Fahrzeuge sieht alle Belege');
ok((await rows(T, `select can_fleet_all() v`))[0].v === false, 'Recht ohne Zugriff auf Fahrzeuge reicht nicht');
ok((await rows(V, `select can_fleet_all() v`))[0].v === false, '«bearbeiten» bei Fahrzeugen allein zeigt nicht alle Belege');

// ---------- Eigene Belege hochladen ----------
const r1 = (await rows(E, `insert into vehicle_receipts(vehicle_id,kind,date,km,amount,note,file_path,file_name)
  values ('${V1}','tankkarte','${today}',85200,92.4,'  Diesel  ','${pathOf(E)}','beleg.jpg') returning *`))[0];
ok(r1.profile_id === E && r1.company_id === C1 && r1.plate === 'ZH 555 101' && r1.note === 'Diesel', 'Mitarbeiter lädt Tankbeleg hoch: eigene Person, Firma und Kennzeichen automatisch');
ok((await db.query(`select km from vehicles where id='${V1}'`)).rows[0].km === 85200, 'Kilometerstand des Fahrzeugs steigt auf 85’200 km');
await rows(E, `insert into vehicle_receipts(vehicle_id,kind,date,km,file_path) values ('${V1}','quittung','${today}',85000,'${pathOf(E, 'p.jpg')}')`);
ok((await db.query(`select km from vehicles where id='${V1}'`)).rows[0].km === 85200, 'Tieferer Kilometerstand senkt den Stand des Fahrzeugs nicht');
await rows(L, `insert into vehicle_receipts(vehicle_id,kind,date,km,amount,file_path) values ('${V9}','tanken','${today}',1200,60,'${pathOf(L)}')`);
ok((await db.query(`select km from vehicles where id='${V9}'`)).rows[0].km === 1200, 'Fahrzeug ohne Kilometerstand übernimmt den Stand vom Beleg');
const forced = (await rows(E, `insert into vehicle_receipts(vehicle_id,date,km,file_path,profile_id) values ('${V1}','${today}',85300,'${pathOf(E, 'z.jpg')}','${L}') returning profile_id`))[0];
ok(forced.profile_id === E, 'Beleg im Namen einer anderen Person: wird immer der eigene');
await denied(E, `insert into vehicle_receipts(vehicle_id,date,km,file_path) values ('${V1}','${today}',1,'${pathOf(L, 'x.jpg')}')`, 'Datei aus dem Ordner einer anderen Person abgelehnt', /Ungültige Datei/);
await denied(E, `insert into vehicle_receipts(vehicle_id,date,km,file_path) values ('${V1}','${today}',1,'${C1}/shared/x.jpg')`, 'Datei ausserhalb des persönlichen Ordners abgelehnt', /Ungültige Datei/);
await denied(E, `insert into vehicle_receipts(vehicle_id,date,km,file_path) values ('${V1}','${today}',1,'${pathOf(E, '../../shared/x.jpg')}')`, 'Pfad mit «..» abgelehnt', /Ungültige Datei/);
await denied(E, `insert into vehicle_receipts(vehicle_id,date,km,file_path) values ('${V2}','${today}',1,'${pathOf(E, 'y.jpg')}')`, 'Fahrzeug einer anderen Firma abgelehnt', /Fahrzeug nicht gefunden/);
await denied(E, `insert into vehicle_receipts(date,km,file_path) values ('${today}',1,'${pathOf(E, 'y.jpg')}')`, 'Beleg ohne Fahrzeug abgelehnt', /Fahrzeug wählen/);
await denied(E, `insert into vehicle_receipts(vehicle_id,date,km,file_path) values ('${V1}',current_date + 5,1,'${pathOf(E, 'y.jpg')}')`, 'Datum in der Zukunft abgelehnt', /Datum/);
await denied(E, `insert into vehicle_receipts(vehicle_id,date,km,file_path) values ('${V1}','${today}',-5,'${pathOf(E, 'y.jpg')}')`, 'Negativer Kilometerstand abgelehnt', /check/);
await denied(E, `insert into vehicle_receipts(vehicle_id,kind,date,km,file_path) values ('${V1}','benzin','${today}',1,'${pathOf(E, 'y.jpg')}')`, 'Unbekannte Belegart abgelehnt', /check/);
await denied(T, `insert into vehicle_receipts(vehicle_id,date,km,file_path) values ('${V1}','${today}',1,'${pathOf(T)}')`, 'Ohne Zugriff auf Fahrzeuge: kein Beleg', /row-level security/);
await denied(X, `insert into vehicle_receipts(vehicle_id,date,km,file_path) values ('${V1}','${today}',1,'${pathOf(X, 'b.jpg', C2)}')`, 'Andere Firma: Fahrzeug nicht gefunden', /Fahrzeug nicht gefunden/);

// ---------- Wer sieht welche Belege ----------
ok((await rows(E, `select * from vehicle_receipts`)).length === 3, 'Mitarbeiter sieht seine eigenen Belege');
ok((await rows(L, `select * from vehicle_receipts`)).length === 1, 'Kollegin sieht nur ihre eigenen');
ok((await rows(F, `select * from vehicle_receipts`)).length === 4, 'Berechtigte Mitarbeiterin sieht die Belege aller');
ok((await rows(A, `select * from vehicle_receipts`)).length === 4, 'Admin sieht die Belege aller');
ok((await rows(V, `select * from vehicle_receipts`)).length === 0, 'Fuhrpark mit «bearbeiten», ohne Sonderrecht: keine fremden Belege');
ok((await rows(T, `select * from vehicle_receipts`)).length === 0, 'Sonderrecht ohne Zugriff auf Fahrzeuge: nichts');
ok((await rows(X, `select * from vehicle_receipts`)).length === 0, 'Andere Firma sieht nichts');

// ---------- Ändern und löschen ----------
await as(E, `update vehicle_receipts set amount = 95, profile_id = '${L}', file_path = '${pathOf(L)}', company_id = '${C2}' where id = '${r1.id}'`);
const r1b = (await db.query(`select amount, profile_id, file_path, company_id, plate from vehicle_receipts where id='${r1.id}'`)).rows[0];
ok(Number(r1b.amount) === 95 && r1b.profile_id === E && r1b.file_path === pathOf(E) && r1b.company_id === C1 && r1b.plate === 'ZH 555 101', 'Eigener Beleg: Betrag korrigiert; Person, Datei und Firma bleiben fest');
await denied(F, `update vehicle_receipts set amount = 1 where id = '${r1.id}'`, 'Wer alle sehen darf, ändert fremde Belege nicht');
await denied(F, `delete from vehicle_receipts where id = '${r1.id}'`, 'Wer alle sehen darf, löscht fremde Belege nicht');
await denied(L, `delete from vehicle_receipts where id = '${r1.id}'`, 'Kollegin löscht fremde Belege nicht');
ok(Number((await db.query(`select amount from vehicle_receipts where id='${r1.id}'`)).rows[0].amount) === 95, 'Beleg unverändert');

// ---------- Belegbilder im Speicher ----------
await db.exec(`insert into storage.objects(bucket_id,name) values ('files','${pathOf(E)}'), ('files','${pathOf(E, 'betreibung.pdf')}'), ('files','${pathOf(L)}')`);
const sees = async (uid, f) => (await rows(uid, `select name from storage.objects where name = '${f}'`)).length === 1;
ok(await sees(E, pathOf(E)), 'Mitarbeiter öffnet sein Belegbild');
ok(await sees(F, pathOf(E)) && await sees(F, pathOf(L)), 'Berechtigte Mitarbeiterin öffnet die Belegbilder aller');
ok(!(await sees(F, pathOf(E, 'betreibung.pdf'))), 'Andere persönliche Dateien (z. B. Betreibungsauszug) bleiben für sie gesperrt');
ok(!(await sees(L, pathOf(E))), 'Kollegin öffnet fremde Belegbilder nicht');
ok(!(await sees(V, pathOf(E))), 'Fuhrpark ohne Sonderrecht öffnet fremde Belegbilder nicht');
ok(!(await sees(X, pathOf(E))), 'Andere Firma öffnet keine Belegbilder');
await denied(F, `delete from storage.objects where name = '${pathOf(E)}'`, 'Berechtigte Mitarbeiterin löscht keine Belegbilder');
ok(await sees(E, pathOf(E)), 'Belegbild noch vorhanden');
const del = await as(A, `delete from storage.objects where name = '${pathOf(L)}'`);
ok(del.affectedRows === 1, 'Admin löscht das Bild eines Belegs');
const del2 = await as(A, `delete from vehicle_receipts where profile_id = '${L}'`);
ok(del2.affectedRows === 1, 'Admin löscht den Beleg einer Mitarbeiterin');

// ---------- Fahrzeug gelöscht: Belege bleiben ----------
await as(V, `delete from vehicles where id = '${V1}'`);
const kept = (await db.query(`select vehicle_id, plate from vehicle_receipts where profile_id = '${E}'`)).rows;
ok(kept.length === 3 && kept.every((k) => k.vehicle_id === null && k.plate === 'ZH 555 101'), 'Fahrzeug gelöscht: Belege bleiben mit Kennzeichen erhalten');
ok((await rows(E, `select * from vehicle_receipts`)).length === 3, 'Mitarbeiter sieht sie weiterhin');

console.log(fails ? `\n${fails} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen bestanden');
process.exit(fails ? 1 : 0);
