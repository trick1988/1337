// Prüft die Regeln der Personalplanung, den Superadmin-Schutz (0003_personalplanung.sql) und supabase/superadmin_anlegen.sql gegen PGlite.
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
await db.exec(read('0001_grundgeruest.sql'));
await db.exec(read('0002_module.sql'));

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
const U = { A: id('a1'), L1: id('11'), L2: id('12'), M1: id('21'), M2: id('22'), M3: id('23'), X: id('29'), B: id('b1'), S1: id('51'), S2: id('52') };
const C1 = id('c1'), C2 = id('c2');
// Firmen bestehen schon, bevor 0003 eingespielt wird
await db.exec(`
  insert into auth.users(id,email) select v, v::text from unnest(array['${Object.values(U).join("','")}']::uuid[]) v;
  insert into companies(id,name,license_count) values ('${C1}','Firma 1',10),('${C2}','Firma 2',5);
  insert into company_modules(company_id,module_key) select c, key from modules, unnest(array['${C1}','${C2}']::uuid[]) c;
`);
await db.exec(read('0003_personalplanung.sql'));
ok(true, 'Migration 0003 läuft ohne Fehler');
ok((await db.query(`select 1 from company_modules where company_id='${C1}' and module_key='personalplanung'`)).rows.length === 1, 'Bestehende Firma erhält das Modul Personalplanung');

await db.exec(`
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${U.A}','${C1}','admin','Admin','a',true), ('${U.L1}','${C1}','mitarbeiter','Leiterin A','l1',true),
    ('${U.L2}','${C1}','mitarbeiter','Leiter B','l2',true), ('${U.M1}','${C1}','mitarbeiter','Marco','m1',true),
    ('${U.M2}','${C1}','mitarbeiter','Mia','m2',true), ('${U.M3}','${C1}','mitarbeiter','Max','m3',true),
    ('${U.X}','${C1}','mitarbeiter','Ehemalig','x',false), ('${U.B}','${C2}','admin','Fremd','b',true);
  insert into profiles(id,company_id,role,full_name,email) values ('${U.S1}',null,'superadmin','Inhaber','s1');
  insert into permissions(profile_id,module_key,can_edit) values
    ('${U.L1}','personalplanung',true),('${U.L2}','personalplanung',true),
    ('${U.M1}','personalplanung',false),('${U.M2}','personalplanung',false),('${U.M3}','personalplanung',false);
`);
async function as(uid, q) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const rows = async (uid, q) => (await as(uid, q)).rows;
const one = async (uid, q) => (await rows(uid, q))[0];
async function denied(uid, q, m, re) {
  try { await as(uid, q); ok(false, m + ' (kein Fehler)'); }
  catch (e) { ok(!re || re.test(e.message), m + ': ' + e.message.slice(0, 70)); }
}

// Gruppen
const gA = (await one(U.L1, `insert into shift_groups(name, leader_id) values ('Gruppe A', '${U.L1}') returning id, company_id`));
ok(gA.company_id === C1, 'Teamleiterin legt Gruppe A an (Firma automatisch)');
await denied(U.L1, `insert into shift_groups(name, leader_id) values ('Fremd', '${U.L2}')`, 'Teamleiterin legt keine Gruppe für jemand anderen an');
await denied(U.M1, `insert into shift_groups(name, leader_id) values ('Eigene', '${U.M1}')`, 'Mitarbeiter ohne «bearbeiten» legt keine Gruppe an');
const gB = await one(U.L2, `insert into shift_groups(name, leader_id, color) values ('Gruppe B', '${U.L2}', '#F59E0B') returning id`);
await denied(U.L1, `insert into shift_groups(name, leader_id, color) values ('Bunt', '${U.L1}', 'rot')`, 'Farbe muss #RRGGBB sein');

// Mitglieder
await as(U.L1, `insert into shift_group_members(group_id, profile_id) values ('${gA.id}','${U.M1}'), ('${gA.id}','${U.M2}')`);
ok((await rows(U.L1, `select * from shift_group_members where group_id='${gA.id}'`)).length === 2, 'Teamleiterin teilt Marco und Mia in Gruppe A ein');
await denied(U.L1, `insert into shift_group_members(group_id, profile_id) values ('${gA.id}','${U.X}')`, 'Deaktivierter Zugang (ohne Lizenz) kann nicht eingeteilt werden');
await denied(U.L1, `insert into shift_group_members(group_id, profile_id) values ('${gA.id}','${U.B}')`, 'Person einer fremden Firma kann nicht eingeteilt werden');
await denied(U.L2, `insert into shift_group_members(group_id, profile_id) values ('${gA.id}','${U.M3}')`, 'Leiter B teilt niemanden in Gruppe A ein');
await as(U.L2, `insert into shift_group_members(group_id, profile_id) values ('${gB.id}','${U.M3}')`);
ok((await rows(U.M1, 'select * from shift_groups')).map((g) => g.name).join() === 'Gruppe A', 'Marco sieht nur seine Gruppe');
ok((await rows(U.M1, 'select * from shift_group_members')).length === 1, 'Marco sieht nur seine eigene Zuteilung, nicht die Kollegen');
ok((await rows(U.L2, 'select * from shift_groups')).map((g) => g.name).join() === 'Gruppe B', 'Leiter B sieht nur Gruppe B');
ok((await rows(U.A, 'select * from shift_groups')).length === 2, 'Admin sieht alle Gruppen');
ok((await rows(U.B, 'select * from shift_groups')).length === 0, 'Andere Firma sieht keine Gruppen');

// Schichtarten
const F = await one(U.L1, `insert into shift_types(name, code, start_time, end_time, breaks) values ('Frühschicht','F','06:00','14:30','[{"start":"10:00","minutes":30}]') returning id`);
ok(!!F.id, 'Teamleiterin legt Schichtart «Frühschicht» an');
await denied(U.M1, `insert into shift_types(name, code, start_time, end_time) values ('X','X','08:00','12:00')`, 'Mitarbeiter legt keine Schichtart an');
await denied(U.L1, `insert into shift_types(name, code, start_time, end_time, breaks) values ('Y','Y','08:00','12:00','[{"start":"25:00","minutes":30}]')`, 'Pause mit ungültiger Uhrzeit');
await denied(U.L1, `insert into shift_types(name, code, start_time, end_time, breaks) values ('Z','Z','08:00','12:00','[{"start":"10:00","minutes":"viel"}]')`, 'Pause ohne gültige Dauer');
ok((await rows(U.M1, 'select * from shift_types')).length === 1, 'Mitarbeiter sieht die Schichtarten');

// Schichten
const D = '2026-12-07', D1 = '2026-12-08';
const s1 = await one(U.L1, `insert into shifts(profile_id, type_id, date, start_time, end_time, breaks)
  values ('${U.M1}','${F.id}','${D}','06:00','14:30','[{"start":"10:00","minutes":30}]') returning id, created_by`);
ok(s1.created_by === U.L1, 'Teamleiterin plant Marco ein (erstellt von ihr)');
await denied(U.L1, `insert into shifts(profile_id, date, start_time, end_time) values ('${U.M3}','${D}','08:00','12:00')`, 'Teamleiterin plant niemanden ausserhalb ihrer Gruppe');
await denied(U.L1, `insert into shifts(profile_id, date, start_time, end_time) values ('${U.L1}','${D}','08:00','12:00')`, 'Teamleiterin plant sich selbst nur als Mitglied einer eigenen Gruppe');
await denied(U.M1, `insert into shifts(profile_id, date, start_time, end_time) values ('${U.M1}','${D1}','08:00','12:00')`, 'Mitarbeiter plant sich nicht selbst ein');
await as(U.A, `insert into shifts(profile_id, date, start_time, end_time, label) values ('${U.M3}','${D}','07:00','16:00','Tagdienst')`);
ok(true, 'Admin plant Max (Gruppe B) ein');
await denied(U.L1, `insert into shifts(profile_id, date, start_time, end_time) values ('${U.M1}','${D}','12:00','18:00')`, 'Doppelt eingeplant am gleichen Tag', /schon eingeplant/);
await as(U.L1, `insert into shifts(profile_id, date, start_time, end_time, breaks) values ('${U.M2}','${D}','22:00','06:00','[{"start":"02:00","minutes":30}]')`);
ok(true, 'Nachtschicht 22:00–06:00 mit Pause um 02:00');
await denied(U.L1, `insert into shifts(profile_id, date, start_time, end_time) values ('${U.M2}','${D1}','05:00','13:00')`, 'Überschneidung mit der Nachtschicht vom Vortag', /schon eingeplant/);
await as(U.L1, `insert into shifts(profile_id, date, start_time, end_time) values ('${U.M2}','${D1}','14:00','22:00')`);
await denied(U.L1, `insert into shifts(profile_id, date, start_time, end_time, breaks) values ('${U.M1}','${D1}','08:00','12:00','[{"start":"13:00","minutes":30}]')`, 'Pause ausserhalb der Schicht', /ausserhalb/);
await denied(U.L1, `insert into shifts(profile_id, date, start_time, end_time, breaks) values ('${U.M1}','${D1}','08:00','09:00','[{"start":"08:00","minutes":60}]')`, 'Pausen länger als die Schicht', /länger/);
await denied(U.L1, `insert into shifts(profile_id, date, start_time, end_time) values ('${U.M1}','${D1}','08:00','08:00')`, 'Beginn und Ende gleich');

// Wer sieht was?
ok((await rows(U.M1, 'select * from shifts')).length === 1, 'Marco sieht nur seinen eigenen Schichtplan');
ok((await rows(U.L1, 'select * from shifts')).length === 3, 'Teamleiterin sieht die Schichten ihrer Gruppe (Marco, Mia)');
ok((await rows(U.L2, 'select * from shifts')).length === 1, 'Leiter B sieht nur Max');
ok((await rows(U.A, 'select * from shifts')).length === 4, 'Admin sieht alle Schichten');
ok((await rows(U.B, 'select * from shifts')).length === 0, 'Andere Firma sieht keine Schichten');
ok((await rows(U.M1, `update shifts set start_time='07:00' where id='${s1.id}' returning id`)).length === 0, 'Marco ändert seine Schicht nicht selbst');
await denied(U.L1, `update shifts set profile_id='${U.M3}', date='2026-12-20' where id='${s1.id}'`, 'Teamleiterin schiebt Schicht nicht zu jemandem ausserhalb der Gruppe', /row-level security/);
await as(U.L1, `update shifts set breaks='[{"start":"09:30","minutes":15},{"start":"12:00","minutes":30}]' where id='${s1.id}'`);
ok((await one(U.M1, `select breaks from shifts where id='${s1.id}'`)).breaks.length === 2, 'Teamleiterin fügt eine zweite Pause ein, Marco sieht sie');
await as(U.L1, `delete from shift_group_members where group_id='${gA.id}' and profile_id='${U.M1}'`);
ok((await rows(U.L1, `select * from shifts where profile_id='${U.M1}'`)).length === 0, 'Nach dem Entfernen aus der Gruppe sieht die Teamleiterin Marco nicht mehr');
ok((await rows(U.M1, 'select * from shifts')).length === 1, 'Marco sieht seinen Plan weiterhin');
ok((await rows(U.L2, `delete from shift_groups where id='${gA.id}' returning id`)).length === 0, 'Leiter B löscht Gruppe A nicht');
ok((await rows(U.A, `select * from shift_groups where id='${gA.id}'`)).length === 1, 'Gruppe A besteht noch');
await db.exec(`update permissions set can_edit=false where profile_id='${U.L1}' and module_key='personalplanung'`);
ok((await rows(U.L1, 'select * from shifts')).length === 0, 'Ohne «bearbeiten» sieht die frühere Teamleiterin keine fremden Schichten mehr');

// Superadmin
try { await db.exec(`update profiles set active=false where id='${U.S1}'`); ok(false, 'Letzter Superadmin deaktiviert (kein Fehler)'); }
catch (e) { ok(/Mindestens ein aktiver Superadmin/.test(e.message), 'Letzter Superadmin kann nicht deaktiviert werden'); }
try { await db.exec(`delete from profiles where id='${U.S1}'`); ok(false, 'Letzter Superadmin gelöscht (kein Fehler)'); }
catch (e) { ok(/Mindestens ein aktiver Superadmin/.test(e.message), 'Letzter Superadmin kann nicht gelöscht werden'); }
await db.exec(`insert into profiles(id,company_id,role,full_name,email) values ('${U.S2}',null,'superadmin','Stellvertretung','s2')`);
await db.exec(`update profiles set active=false where id='${U.S1}'`);
ok(true, 'Mit einem zweiten Superadmin lässt sich der erste deaktivieren');
await denied(U.A, `update profiles set role='superadmin' where id='${U.M1}'`, 'Firmen-Admin macht niemanden zum Superadmin');

await as(U.A, `update profiles set active=false where id='${U.S2}'`);
ok((await db.query(`select active from profiles where id='${U.S2}'`)).rows[0].active === true, 'Firmen-Admin kann keinen Superadmin deaktivieren');

// supabase/superadmin_anlegen.sql (erster Superadmin über den SQL Editor)
const script = (email, name) => fs.readFileSync(new URL('../supabase/superadmin_anlegen.sql', import.meta.url), 'utf8')
  .replace("'ihre@adresse.ch'", `'${email}'`).replace("'Ihr Name'", `'${name}'`);
try { await db.exec(script('niemand@test.ch', 'Niemand')); ok(false, 'Skript ohne Login (kein Fehler)'); }
catch (e) { ok(/Kein Login mit der E-Mail niemand@test.ch/.test(e.message), 'Skript meldet fehlenden Login verständlich'); }
const NEW = id('53');
await db.exec(`insert into auth.users(id,email) values ('${NEW}','Inhaberin@Test.ch')`);
await db.exec(script('inhaberin@test.ch', 'Neue Inhaberin'));
await db.exec(script('inhaberin@test.ch', 'Neue Inhaberin'));
const sa = (await db.query(`select role, company_id, active, full_name, email from profiles where id='${NEW}'`)).rows;
ok(sa.length === 1 && sa[0].role === 'superadmin' && sa[0].company_id === null && sa[0].active && sa[0].email === 'inhaberin@test.ch', 'Skript legt Superadmin an und darf mehrmals laufen');
await db.exec(script(U.S1, 'Inhaber'));
ok((await db.query(`select active from profiles where id='${U.S1}'`)).rows[0].active === true, 'Skript aktiviert einen deaktivierten Superadmin wieder');
await db.exec(script(U.M3, 'Max'));
const conv = (await db.query(`select role, company_id, (select count(*)::int from permissions where profile_id='${U.M3}') as perms from profiles where id='${U.M3}'`)).rows[0];
ok(conv.role === 'superadmin' && conv.company_id === null && conv.perms === 0, 'Firmen-Login wird zum Superadmin ohne Firma und ohne Modulrechte');
ok((await db.query(`select 1 from audit_log where action like 'Superadmin eingerichtet%'`)).rows.length >= 3, 'Einrichtung steht im Protokoll');
await as(U.S2, `update profiles set active=false where id='${NEW}'`);
ok((await db.query(`select active from profiles where id='${NEW}'`)).rows[0].active === false, 'Superadmin kann einen anderen Superadmin deaktivieren');

console.log(fails ? `\n${fails} Fehler` : '\nAlle Planungs-Regeln bestanden.');
process.exit(fails ? 1 : 0);
