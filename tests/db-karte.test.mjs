// Prüft Koordinaten der Einsatzorte und den 15-Minuten-Takt (0005_karte_takt.sql) gegen PGlite.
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
for (const f of ['0001_grundgeruest.sql', '0002_module.sql', '0003_personalplanung.sql', '0004_firmenlogo.sql']) await db.exec(read(f));

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
const A = id('a1'), D = id('d1'), T = id('21'), C1 = id('c1');
const K = id('f1'), S1 = id('51'), J1 = id('71'), J2 = id('72'), J3 = id('73'), J4 = id('74');
await db.exec(`
  insert into auth.users(id,email) values ('${A}','a'),('${D}','d'),('${T}','t');
  insert into companies(id,name,license_count) values ('${C1}','Firma 1',10);
  insert into company_modules(company_id,module_key) select '${C1}', key from modules;
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${A}','${C1}','admin','Admin','a',true), ('${D}','${C1}','mitarbeiter','Disponentin','d',true), ('${T}','${C1}','mitarbeiter','Techniker','t',true);
  insert into permissions(profile_id,module_key,can_edit) values ('${D}','einsatzplanung',true),('${T}','einsatzplanung',false),('${T}','kunden',false);
  insert into customers(id,company_id,name) values ('${K}','${C1}','Kunde');
  insert into sites(id,company_id,customer_id,name,street,zip,city) values ('${S1}','${C1}','${K}','Ort','Marktgasse 12','8400','Winterthur');
  -- Termine von vor der Umstellung, teils nicht auf der Viertelstunde
  insert into jobs(id,company_id,title,date,start_time,end_time,assignee_id) values
    ('${J1}','${C1}','Krumm','2026-12-07','10:20','11:05','${T}'),
    ('${J2}','${C1}','Gerade','2026-12-07','07:30','09:00','${T}'),
    ('${J3}','${C1}','Spät','2026-12-07','23:50','23:59','${T}'),
    ('${J4}','${C1}','Kurz','2026-12-07','8:07','8:10','${T}');
`);
await db.exec(read('0005_karte_takt.sql'));
await db.exec(read('0005_karte_takt.sql'));
ok(true, 'Migration 0005 läuft ohne Fehler, auch zweimal');
const t = async (j) => (await db.query(`select start_time || '–' || end_time as t from jobs where id='${j}'`)).rows[0].t;
ok(await t(J1) === '10:15–11:15', 'Bestehender Termin 10:20–11:05 wird zu 10:15–11:15 (' + await t(J1) + ')');
ok(await t(J2) === '07:30–09:00', 'Termin auf der Viertelstunde bleibt unverändert');
ok(await t(J3) === '23:45–23:45', 'Termin kurz vor Mitternacht wird auf 23:45 begrenzt (' + await t(J3) + ')');
ok(await t(J4) === '08:00–08:15', 'Termin 8:07–8:10 wird zu 08:00–08:15 (' + await t(J4) + ')');

async function as(uid, q) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const rows = async (uid, q) => (await as(uid, q)).rows;
async function denied(uid, q, m, re) {
  try { await as(uid, q); ok(false, m + ' (kein Fehler)'); }
  catch (e) { ok(!re || re.test(e.message), m + ': ' + e.message.slice(0, 70)); }
}

// 15-Minuten-Takt
await denied(D, `insert into jobs(title,date,start_time,end_time) values ('Neu','2026-12-08','10:20','11:00')`, 'Neuer Termin um 10:20 wird abgelehnt', /jobs_quarter_hour/);
await denied(D, `insert into jobs(title,date,start_time,end_time) values ('Neu','2026-12-08','10:00','10:50')`, 'Ende um 10:50 wird abgelehnt', /jobs_quarter_hour/);
ok((await rows(D, `insert into jobs(title,date,start_time,end_time) values ('Neu','2026-12-08','15:45','16:00') returning id`)).length === 1, 'Termin 15:45–16:00 wird gespeichert');
ok((await rows(D, `update jobs set date='2026-12-09', start_time='14:15', end_time='15:15' where id='${J2}' returning id`)).length === 1, 'Disponentin verschiebt einen Termin auf einen anderen Tag und 14:15');
await denied(D, `update jobs set start_time='14:10' where id='${J2}'`, 'Verschieben auf 14:10 wird abgelehnt', /jobs_quarter_hour/);
await denied(T, `update jobs set start_time='09:00', end_time='10:30' where id='${J2}'`, 'Techniker ohne «bearbeiten» verschiebt keinen Termin', /Nur Status und Rapport/);

// Koordinaten
ok((await rows(D, `update sites set lat=47.49987, lng=8.73026 where id='${S1}' returning lat`)).length === 1, 'Disponentin speichert die Koordinaten eines Einsatzorts');
ok((await rows(T, `update sites set lat=1, lng=1 where id='${S1}' returning id`)).length === 0, 'Techniker ohne «bearbeiten» ändert keine Koordinaten');
await as(A, `update sites set name='Produktion' where id='${S1}'`);
ok((await db.query(`select lat from sites where id='${S1}'`)).rows[0].lat === 47.49987, 'Anderer Name: Koordinaten bleiben');
await as(A, `update sites set street='Marktgasse 20' where id='${S1}'`);
ok((await db.query(`select lat, lng from sites where id='${S1}'`)).rows[0].lat === null, 'Neue Adresse: alte Koordinaten werden gelöscht');
await as(A, `update sites set street='Marktgasse 22', lat=47.5, lng=8.73, geo_approx=true where id='${S1}'`);
const s = (await db.query(`select lat, geo_approx from sites where id='${S1}'`)).rows[0];
ok(s.lat === 47.5 && s.geo_approx === true, 'Neue Adresse mit neuen Koordinaten: Koordinaten bleiben');
await denied(A, `update sites set lat=95, lng=8 where id='${S1}'`, 'Ungültige Koordinaten werden abgelehnt', /sites_coords_check/);
await denied(A, `update sites set lat=47.5, lng=null where id='${S1}'`, 'Nur eine Koordinate wird abgelehnt', /sites_coords_check/);

// Eigene Reihenfolge der Mitarbeitenden
const order = JSON.stringify([T, A, D]);
ok((await rows(D, `insert into planner_prefs(people_order) values ('${order}') returning profile_id, company_id`))[0]?.profile_id === D, 'Disponentin speichert ihre Reihenfolge der Mitarbeitenden');
ok((await rows(D, `update planner_prefs set people_order='${JSON.stringify([A, T, D])}' where profile_id='${D}' returning id`)).length === 1, 'Disponentin ändert ihre Reihenfolge');
ok((await rows(T, `select * from planner_prefs`)).length === 0, 'Andere sehen die Reihenfolge der Disponentin nicht');
ok((await rows(T, `update planner_prefs set people_order='[]' returning id`)).length === 0, 'Andere ändern die Reihenfolge der Disponentin nicht');
await denied(T, `insert into planner_prefs(profile_id, people_order) values ('${D}', '[]')`, 'Niemand legt eine Reihenfolge für jemand anderen an', /row-level security|policy/);
await denied(D, `insert into planner_prefs(people_order) values ('[]')`, 'Pro Person nur eine Reihenfolge', /unique|duplicate/);
await denied(A, `insert into planner_prefs(people_order) values ('{"a":1}')`, 'Reihenfolge muss eine Liste sein', /check/);

console.log(fails ? `\n${fails} Fehler` : '\nAlle Karten-, Takt- und Reihenfolge-Regeln bestanden.');
process.exit(fails ? 1 : 0);
