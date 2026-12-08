// Prüft «Rechte pro Person» (0018_rechte_personen.sql) gegen PGlite: Umstellung der bestehenden Rechte (bisheriges Verhalten bleibt,
// auch beim zweiten Lauf), neue Rechte beginnen mit «nur eigene» und ohne Löschen, Auswahl der Personen (bereinigt, nur eigene Firma),
// Protokoll; wer sieht, bearbeitet und löscht wessen Zeiten, Dokumente (auch die Dateien), Spesen, Schichten und Aufträge;
// Fahrzeuge und Maschinen nur zugeteilt (Fahrer/in, «freigegeben für»), Zuteilen nur mit «alle»; Tankbelege; Löschen als eigenes Recht
// in den Modulen der ganzen Firma; Einsatz abschliessen nur bei sichtbaren Aufträgen; gelöschte Personen fallen aus den Listen.
// Start: node tests/db-rechte.test.mjs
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
  '0016_mahnwesen.sql', '0017_spesen.sql']) await db.exec(read(f));
await db.exec('grant usage on schema public to service_role;');

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
// A Admin · L Leitung (ausgewählte Personen) · G sieht alle · M1/M2/M3 Mitarbeitende · O und F mit Rechten von vorher · K Kunden/Büro · P Lohn · X andere Firma · S Superadmin
const A = id('a1'), L = id('e1'), G = id('e2'), M1 = id('e3'), M2 = id('e4'), M3 = id('e5'), O = id('e6'), F = id('e7'), K = id('e8'), P = id('e9'), X = id('91'), S = id('99');
const C1 = id('c1'), C2 = id('c2'), V1 = id('f1'), V0 = id('f0'), Q1 = id('71');
await db.exec(`
  insert into auth.users(id,email) values ('${A}','a'),('${L}','l'),('${G}','g'),('${M1}','m1'),('${M2}','m2'),('${M3}','m3'),('${O}','o'),('${F}','f'),('${K}','k'),('${P}','p'),('${X}','x'),('${S}','s');
  insert into companies(id,name,license_count) values ('${C1}','Firma 1',50),('${C2}','Firma 2',5);
  insert into company_modules(company_id,module_key) select c, key from modules, unnest(array['${C1}','${C2}']::uuid[]) c on conflict do nothing;
  insert into profiles(id,company_id,role,full_name,email,active,payroll,fleet_all) values
    ('${S}',null,'superadmin','Sepp Super','s',true,false,false),
    ('${A}','${C1}','admin','Anna Admin','a',true,false,false), ('${L}','${C1}','mitarbeiter','Lea Leitung','l',true,false,false),
    ('${G}','${C1}','mitarbeiter','Gina Alle','g',true,false,false), ('${M1}','${C1}','mitarbeiter','Marco Eins','m1',true,false,false),
    ('${M2}','${C1}','mitarbeiter','Mia Zwei','m2',true,false,false), ('${M3}','${C1}','mitarbeiter','Max Drei','m3',true,false,false),
    ('${O}','${C1}','mitarbeiter','Olga Vorher','o',true,false,false), ('${F}','${C1}','mitarbeiter','Fritz Flotte','f',true,false,true),
    ('${K}','${C1}','mitarbeiter','Karin Büro','k',true,false,false), ('${P}','${C1}','mitarbeiter','Paula Lohn','p',true,true,false),
    ('${X}','${C2}','admin','Xaver Fremd','x',true,false,false);
  -- Rechte von vorher (vor 0018)
  insert into permissions(profile_id,module_key,can_edit) values
    ('${O}','zeiterfassung',true), ('${O}','einsatzplanung',false), ('${O}','fahrzeuge',false), ('${O}','maschinen',false), ('${O}','spesen',true),
    ('${O}','kunden',true), ('${O}','personalplanung',true), ('${O}','mitarbeiterbereich',false), ('${F}','fahrzeuge',false), ('${F}','maschinen',true);
  insert into vehicles(id,company_id,plate,driver_id) values ('${V1}','${C1}','ZH 1','${M1}'), ('${V0}','${C1}','ZH 0',null);
  insert into machines(id,company_id,name) values ('${Q1}','${C1}','Sprühgerät');
`);
const auditBefore = (await db.query(`select count(*)::int n from audit_log where action like 'Rechte %'`)).rows[0].n;
const mig = read('0018_rechte_personen.sql');
await db.exec(mig);
ok(true, 'Migration 0018 läuft ohne Fehler');

async function as(uid, q, role = 'authenticated') {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const rows = async (uid, q) => (await as(uid, q)).rows;
async function denied(uid, q, m, re, role) {
  try { const r = await as(uid, q, role); ok(r.affectedRows === 0 && !re, m + ' (keine Zeile betroffen)'); }
  catch (e) { ok(!re || re.test(e.message), m + ': ' + e.message.slice(0, 110)); }
}
const perm = async (pid, m) => (await db.query(`select can_edit, can_delete, scope, people from permissions where profile_id='${pid}' and module_key='${m}'`)).rows[0];
const shared = async (t, i) => (await db.query(`select shared_with from ${t} where id='${i}'`)).rows[0].shared_with;
const n = async (uid, q) => (await rows(uid, q)).length;

// ---------- Umstellung der bestehenden Rechte ----------
let p = await perm(O, 'zeiterfassung');
ok(p.scope === 'alle' && p.can_delete === true, 'Zeiterfassung mit «bearbeiten»: sieht weiterhin alle, löschen wie bisher');
p = await perm(O, 'einsatzplanung');
ok(p.scope === 'alle' && p.can_delete === false, 'Einsatzplanung (nur Zugriff): sieht weiterhin alle Aufträge, ohne Löschen');
p = await perm(O, 'spesen');
ok(p.scope === 'alle' && p.can_edit && p.can_delete === false, 'Spesen mit «bearbeiten»: gibt weiterhin alle frei, löscht fremde nicht (wie bisher nur der Admin)');
p = await perm(O, 'kunden');
ok(p.scope === 'alle' && p.can_delete === true, 'Kunden (ganze Firma): löschen wie bisher mit «bearbeiten»');
p = await perm(O, 'personalplanung');
ok(p.scope === 'eigene' && p.can_delete === true, 'Personalplanung «bearbeiten»: Teamleitung über Gruppen, eigene Auswahl leer');
ok((await perm(O, 'mitarbeiterbereich')).scope === 'eigene', 'Mitarbeiterbereich (nur Zugriff): nur eigene Dokumente');
ok((await perm(O, 'fahrzeuge')).scope === 'eigene' && (await perm(F, 'fahrzeuge')).scope === 'alle', 'Fahrzeuge: «Alle Fahrzeugbelege sehen» wird «alle», sonst nur zugeteilte');
ok((await perm(F, 'maschinen')).scope === 'alle' && (await perm(O, 'maschinen')).scope === 'eigene', 'Maschinen: mit «bearbeiten» alle, sonst nur zugeteilte');
ok(JSON.stringify(await shared('vehicles', V1)) === JSON.stringify([O]) && JSON.stringify(await shared('vehicles', V0)) === JSON.stringify([O]),
  'Bisherige Leserin der Fahrzeuge behält die vorhandenen Fahrzeuge (freigegeben für sie)');
ok(JSON.stringify(await shared('machines', Q1)) === JSON.stringify([O]), 'Bisherige Leserin der Maschinen behält die vorhandene Maschine');
ok((await db.query(`select count(*)::int n from audit_log where action like 'Rechte %'`)).rows[0].n === auditBefore, 'Die Umstellung schreibt nichts ins Protokoll');
await db.exec(`update permissions set scope='eigene' where profile_id='${O}' and module_key='zeiterfassung'`);
await db.exec(mig);
ok((await perm(O, 'zeiterfassung')).scope === 'eigene' && JSON.stringify(await shared('vehicles', V1)) === JSON.stringify([O]), 'Zweiter Lauf: nichts wird nochmals umgestellt');
await db.exec(`update permissions set scope='alle' where profile_id='${O}' and module_key='zeiterfassung'`);

// ---------- Neue Rechte und Auswahl der Personen ----------
await as(A, `insert into permissions(profile_id,module_key,can_edit) values ('${M1}','zeiterfassung',false), ('${M2}','zeiterfassung',false), ('${M3}','zeiterfassung',false)`);
p = await perm(M1, 'zeiterfassung');
ok(p.scope === 'eigene' && p.can_delete === false && p.people.length === 0, 'Neues Recht: nur eigene, ohne Löschen');
await denied(A, `insert into permissions(profile_id,module_key,can_edit,scope,people) values ('${L}','zeiterfassung',true,'personen',array['${M1}','${X}']::uuid[])`,
  'Person einer anderen Firma lässt sich nicht auswählen', /gehört nicht zur Firma/);
await denied(A, `insert into permissions(profile_id,module_key,scope) values ('${L}','zeiterfassung','irgendwer')`, 'Unbekannte Auswahl abgelehnt', /Unbekannte Auswahl|scope_check/);
await as(A, `insert into permissions(profile_id,module_key,can_edit,scope,people) values ('${L}','zeiterfassung',true,'personen',array['${M2}','${M1}','${L}','${M1}']::uuid[])`);
p = await perm(L, 'zeiterfassung');
ok(p.scope === 'personen' && JSON.stringify(p.people) === JSON.stringify([M1, M2].sort()), 'Auswahl bereinigt: ohne Doppelte, ohne sich selbst');
const log = (await db.query(`select action from audit_log where action like 'Rechte Lea Leitung: Zeiterfassung%' order by id desc limit 1`)).rows[0]?.action ?? '';
ok(log === 'Rechte Lea Leitung: Zeiterfassung sehen (Marco Eins, Mia Zwei), bearbeiten', 'Protokoll nennt die ausgewählten Personen: ' + log);
await as(A, `insert into permissions(profile_id,module_key,can_edit,scope,people) values ('${K}','kunden',true,'personen',array['${M1}']::uuid[])`);
p = await perm(K, 'kunden');
ok(p.scope === 'alle' && p.people.length === 0 && p.can_delete === false, 'Kunden (ganze Firma): keine Auswahl, ohne Löschen');
await denied(L, `update permissions set scope='alle' where profile_id='${L}'`, 'Eigene Rechte ändert man nicht selbst');
await as(A, `insert into permissions(profile_id,module_key,can_edit,scope) values ('${G}','zeiterfassung',false,'alle'), ('${P}','buchhaltung',false,'alle')`);

// ---------- Zeiterfassung ----------
const T1 = id('101'), T2 = id('102'), T3 = id('103'), TL = id('104');
await db.exec(`insert into time_entries(id,company_id,profile_id,date,start_time,end_time) values
  ('${T1}','${C1}','${M1}',current_date,'07:00','12:00'), ('${T2}','${C1}','${M2}',current_date,'07:00','12:00'),
  ('${T3}','${C1}','${M3}',current_date,'07:00','12:00'), ('${TL}','${C1}','${L}',current_date,'07:00','12:00')`);
ok(await n(M1, 'select * from time_entries') === 1, 'Nur eigene: Marco sieht nur seine Zeit');
ok(await n(L, 'select * from time_entries') === 3, 'Ausgewählte Personen: Lea sieht ihre, Marcos und Mias Zeit');
ok(await n(L, `select * from time_entries where profile_id='${M3}'`) === 0, 'Lea sieht Max nicht');
ok(await n(G, 'select * from time_entries') === 4, '«alle»: Gina sieht alle Zeiten');
ok(await n(P, 'select * from time_entries') === 4, 'Die Lohnverwaltung liest alle Zeiten');
ok(await n(A, 'select * from time_entries') === 4, 'Admin sieht alle Zeiten');
await as(M1, `insert into time_entries(profile_id,date,start_time,end_time) values ('${M1}',current_date,'13:00','14:00')`);
ok(await n(M1, 'select * from time_entries') === 2, 'Eigene Zeit nachtragen wie bisher');
await denied(M1, `insert into time_entries(profile_id,date,start_time,end_time) values ('${M2}',current_date,'13:00','14:00')`, 'Marco trägt nicht für Mia ein');
await as(L, `update time_entries set note='korrigiert' where id='${T1}'`);
ok((await db.query(`select note from time_entries where id='${T1}'`)).rows[0].note === 'korrigiert', 'Lea korrigiert Marcos Zeit (bearbeiten)');
await denied(L, `update time_entries set note='x' where id='${T3}'`, 'Lea korrigiert Max nicht');
await denied(G, `update time_entries set note='x' where id='${T1}'`, 'Gina sieht alle, bearbeitet aber nicht');
await denied(L, `delete from time_entries where id='${T1}'`, 'Ohne «löschen» löscht Lea Marcos Zeit nicht');
await as(A, `update permissions set can_delete=true where profile_id='${L}' and module_key='zeiterfassung'`);
await denied(L, `delete from time_entries where id='${T3}'`, 'Mit «löschen» nur bei den ausgewählten Personen (Max nicht)');
ok((await rows(L, `delete from time_entries where id='${T1}' returning id`)).length === 1, 'Mit «löschen» löscht Lea Marcos Zeit');
ok((await rows(M2, `delete from time_entries where id='${T2}' returning id`)).length === 1, 'Eigene Zeit löschen wie bisher (ohne Recht «löschen»)');
await as(A, `update permissions set scope='eigene' where profile_id='${L}' and module_key='zeiterfassung'`);
ok((await perm(L, 'zeiterfassung')).people.length === 0 && await n(L, 'select * from time_entries') === 1, 'Zurück auf «nur eigene»: Auswahl geleert, Lea sieht nur sich');

// ---------- Mitarbeiterbereich: Dokumente und Dateien ----------
await as(A, `insert into permissions(profile_id,module_key,can_edit,scope,people) values ('${M1}','mitarbeiterbereich',false,'eigene','{}'),
  ('${L}','mitarbeiterbereich',false,'personen',array['${M1}']::uuid[])`);
const fp = (who, f) => `${C1}/personal/${who}/${f}`;
await db.exec(`insert into documents(company_id,profile_id,kind,file_path,file_name) values ('${C1}','${M1}','vertrag','${fp(M1, 'v.pdf')}','v.pdf'), ('${C1}','${M3}','vertrag','${fp(M3, 'v.pdf')}','v.pdf');
  insert into storage.objects(bucket_id,name) values ('files','${fp(M1, 'v.pdf')}'), ('files','${fp(M3, 'v.pdf')}')`);
ok(await n(L, 'select * from documents') === 1 && await n(M1, 'select * from documents') === 1, 'Dokumente: Lea sieht Marcos, Marco seine');
ok(await n(L, `select * from storage.objects where name='${fp(M1, 'v.pdf')}'`) === 1, 'Lea öffnet Marcos Datei');
ok(await n(L, `select * from storage.objects where name='${fp(M3, 'v.pdf')}'`) === 0, 'Lea öffnet die Datei von Max nicht');
await denied(L, `insert into storage.objects(bucket_id,name) values ('files','${fp(M1, 'neu.pdf')}')`, 'Ohne «bearbeiten» lädt Lea nichts in Marcos Ordner');
await denied(L, `insert into documents(profile_id,kind,file_path,file_name) values ('${M1}','andere','${fp(M1, 'x.pdf')}','x.pdf')`, 'Ohne «bearbeiten» kein Dokument für Marco');
await as(A, `update permissions set can_edit=true where profile_id='${L}' and module_key='mitarbeiterbereich'`);
await as(L, `insert into storage.objects(bucket_id,name) values ('files','${fp(M1, 'neu.pdf')}')`);
await as(L, `insert into documents(profile_id,kind,file_path,file_name) values ('${M1}','andere','${fp(M1, 'neu.pdf')}','neu.pdf')`);
ok(await n(M1, 'select * from documents') === 2, 'Mit «bearbeiten» legt Lea ein Dokument für Marco ab');
await denied(L, `delete from storage.objects where name='${fp(M1, 'neu.pdf')}'`, 'Ohne «löschen» löscht Lea Marcos Datei nicht');
await denied(L, `delete from documents where profile_id='${M1}'`, 'Ohne «löschen» löscht Lea Marcos Dokumente nicht');
ok(await n(M3, `select * from storage.objects where name='${fp(M1, 'v.pdf')}'`) === 0, 'Ohne Recht keine fremden persönlichen Dateien');
ok(await n(L, `select * from storage.objects where name='${C1}/personal/kein-uuid/x.pdf'`) === 0, 'Ordner ohne gültige Person: kein Fehler, kein Zugriff');

// ---------- Spesen ----------
await as(A, `insert into permissions(profile_id,module_key,can_edit,scope,people) values ('${M1}','spesen',false,'eigene','{}'), ('${M2}','spesen',false,'eigene','{}'),
  ('${L}','spesen',true,'personen',array['${M1}']::uuid[])`);
const E1 = id('201'), E2 = id('202');
await db.exec(`insert into expense_claims(id,company_id,profile_id,date,category,amount,file_path,file_name) values
  ('${E1}','${C1}','${M1}',current_date,'verpflegung',20,'${fp(M1, 'b.jpg')}','b.jpg'), ('${E2}','${C1}','${M2}',current_date,'verpflegung',30,'${fp(M2, 'b.jpg')}','b.jpg');
  insert into storage.objects(bucket_id,name) values ('files','${fp(M1, 'b.jpg')}'), ('files','${fp(M2, 'b.jpg')}')`);
ok(await n(L, 'select * from expense_claims') === 1, 'Spesen: Lea sieht nur Marcos Spesen');
ok(await n(L, `select * from storage.objects where name='${fp(M1, 'b.jpg')}'`) === 1 && await n(L, `select * from storage.objects where name='${fp(M2, 'b.jpg')}'`) === 0, 'Belegbild: Marcos ja, Mias nicht');
await as(L, `update expense_claims set status='genehmigt' where id='${E1}'`);
ok((await db.query(`select status, decided_by from expense_claims where id='${E1}'`)).rows[0].decided_by === L, 'Lea gibt Marcos Spesen frei');
await denied(L, `update expense_claims set status='genehmigt' where id='${E2}'`, 'Mias Spesen gibt Lea nicht frei');
await as(A, `update expense_claims set status='offen' where id='${E1}'`);
await denied(L, `delete from expense_claims where id='${E1}'`, 'Ohne «löschen» löscht Lea Marcos Spesen nicht');
await as(A, `update permissions set can_delete=true where profile_id='${L}' and module_key='spesen'`);
ok((await rows(L, `delete from expense_claims where id='${E1}' returning id`)).length === 1, 'Mit «löschen» löscht Lea Marcos Spesen');
await denied(L, `delete from expense_claims where id='${E2}'`, 'Mias Spesen löscht Lea auch mit «löschen» nicht');

// ---------- Personalplanung ----------
await as(A, `insert into permissions(profile_id,module_key,can_edit,scope,people) values ('${M1}','personalplanung',false,'eigene','{}'),
  ('${L}','personalplanung',true,'personen',array['${M1}','${M2}']::uuid[])`);
await as(L, `insert into shifts(profile_id,date,start_time,end_time) values ('${M1}',current_date,'06:00','14:00')`);
ok(await n(M1, 'select * from shifts') === 1, 'Lea plant Marco ein (ausgewählte Person, ohne Gruppe)');
await denied(L, `insert into shifts(profile_id,date,start_time,end_time) values ('${M3}',current_date,'06:00','14:00')`, 'Max plant Lea nicht ein');
await denied(L, `insert into shifts(profile_id,date,start_time,end_time) values ('${L}',current_date,'06:00','14:00')`, 'Sich selbst plant Lea nicht (nur über die eigene Gruppe, wie bisher)');
await as(A, `insert into shifts(profile_id,date,start_time,end_time) values ('${M3}',current_date,'06:00','14:00')`);
ok(await n(L, 'select * from shifts') === 1, 'Lea sieht die Schicht von Max nicht');
await denied(L, `delete from shifts where profile_id='${M1}'`, 'Ohne «löschen» löscht Lea Marcos Schicht nicht');
await as(A, `update permissions set can_delete=true where profile_id='${L}' and module_key='personalplanung'`);
ok((await rows(L, `delete from shifts where profile_id='${M1}' returning id`)).length === 1, 'Mit «löschen» löscht Lea Marcos Schicht');

// ---------- Einsatzplanung ----------
const J1 = id('301'), J2 = id('302'), J3 = id('303'), J4 = id('304');
await as(A, `insert into permissions(profile_id,module_key,can_edit,scope,people) values ('${M1}','einsatzplanung',false,'eigene','{}'),
  ('${M3}','einsatzplanung',false,'eigene','{}'), ('${L}','einsatzplanung',true,'personen',array['${M1}','${M2}']::uuid[]), ('${G}','einsatzplanung',false,'alle','{}')`);
await db.exec(`insert into jobs(id,company_id,title,assignee_id,team_ids,date,start_time,end_time,billing) values
  ('${J1}','${C1}','Marco allein','${M1}','{}',current_date,'08:00','09:00','ohne'), ('${J2}','${C1}','Max allein','${M3}','{}',current_date,'08:00','09:00','ohne'),
  ('${J3}','${C1}','Offen',null,'{}',current_date,'08:00','09:00','ohne'), ('${J4}','${C1}','Max mit Mia','${M3}',array['${M2}']::uuid[],current_date,'10:00','11:00','ohne')`);
ok(await n(M1, 'select * from jobs') === 1, 'Nur eigene: Marco sieht nur seinen Auftrag');
ok(await n(M3, 'select * from jobs') === 2, 'Max sieht seine zwei Aufträge (auch mit Mia)');
const lj = (await rows(L, 'select title from jobs order by title')).map((r) => r.title).join(', ');
ok(lj === 'Marco allein, Max mit Mia, Offen', 'Lea sieht Marcos, den mit Mia und den offenen Auftrag: ' + lj);
ok(await n(G, 'select * from jobs') === 4 && await n(A, 'select * from jobs') === 4, '«alle» und Admin sehen alle Aufträge');
ok(await n(P, 'select * from jobs') === 4, 'Die Buchhaltung sieht alle Aufträge (Abrechnung)');
ok(await n(M2, 'select * from jobs') === 0, 'Ohne Recht für die Einsatzplanung keine Aufträge');
await as(L, `insert into jobs(title,assignee_id,date,start_time,end_time) values ('Neu für Marco','${M1}',current_date,'13:00','14:00')`);
ok(await n(M1, 'select * from jobs') === 2, 'Lea teilt Marco einen neuen Auftrag zu');
await denied(L, `insert into jobs(title,assignee_id,date,start_time,end_time) values ('Für Max','${M3}',current_date,'13:00','14:00')`, 'Max teilt Lea nichts zu', /Einteilen|row-level/);
await denied(L, `insert into jobs(title,assignee_id,team_ids,date,start_time,end_time) values ('Team','${M1}',array['${M3}']::uuid[],current_date,'13:00','14:00')`, 'Auch nicht als weitere Person', /Einteilen/);
await as(L, `update jobs set title='Max mit Mia (verschoben)' where id='${J4}'`);
ok((await db.query(`select title from jobs where id='${J4}'`)).rows[0].title.includes('verschoben'), 'Lea ändert den Auftrag mit Mia (Max bleibt eingeteilt)');
await denied(L, `update jobs set team_ids=array['${M2}','${id('e6')}']::uuid[] where id='${J4}'`, 'Neue Person ausserhalb der Auswahl lässt sich nicht dazunehmen', /Einteilen/);
await denied(L, `update jobs set title='x' where id='${J2}'`, 'Den Auftrag von Max ändert Lea nicht');
await denied(L, `delete from jobs where id='${J1}'`, 'Ohne «löschen» löscht Lea keinen Auftrag');
await as(A, `update permissions set can_delete=true where profile_id='${L}' and module_key='einsatzplanung'`);
await denied(L, `delete from jobs where id='${J2}'`, 'Mit «löschen» nur sichtbare Aufträge (Max nicht)');
ok((await rows(L, `delete from jobs where id='${J3}' returning id`)).length === 1, 'Mit «löschen» löscht Lea den offenen Auftrag');
await denied(L, `select public.complete_job('${J2}', 'fertig', '08:00', '09:00', null, null)`, 'Einen unsichtbaren Auftrag schliesst Lea nicht ab', /Nicht erlaubt/);
await denied(G, `select public.complete_job('${J2}', 'fertig', '08:00', '09:00', null, null)`, 'Wer alle sieht, aber nicht bearbeitet, schliesst fremde nicht ab', /Nicht erlaubt/);
await as(M1, `select public.complete_job('${J1}', 'fertig', '08:00', '09:00', null, null)`);
ok((await db.query(`select status from jobs where id='${J1}'`)).rows[0].status === 'erledigt', 'Marco schliesst seinen Auftrag ab (wie bisher)');
await as(L, `select public.complete_job('${J4}', 'fertig', '10:00', '11:00', null, null)`);
ok((await db.query(`select status from jobs where id='${J4}'`)).rows[0].status === 'erledigt', 'Lea schliesst einen sichtbaren Auftrag ab');

// ---------- Fahrzeuge ----------
const V2 = id('f2'), V3 = id('f3'), R1 = id('401');
await as(A, `insert into permissions(profile_id,module_key,can_edit,scope,people) values ('${M1}','fahrzeuge',false,'eigene','{}'), ('${M2}','fahrzeuge',false,'eigene','{}'),
  ('${M3}','fahrzeuge',false,'eigene','{}'), ('${L}','fahrzeuge',true,'personen',array['${M1}']::uuid[]), ('${G}','fahrzeuge',true,'alle','{}')`);
await as(A, `insert into vehicles(id,plate,driver_id,shared_with) values ('${V2}','ZH 2','${M3}',array['${M2}','${M3}','${M2}']::uuid[])`);
ok(JSON.stringify(await shared('vehicles', V2)) === JSON.stringify([M2]), '«freigegeben für»: ohne Doppelte und ohne Fahrer');
ok((await rows(M1, 'select plate from vehicles')).map((r) => r.plate).join() === 'ZH 1', 'Marco sieht nur sein Fahrzeug (Fahrer)');
ok((await rows(M2, 'select plate from vehicles')).map((r) => r.plate).join() === 'ZH 2', 'Mia sieht das ihr freigegebene Fahrzeug');
ok(await n(O, 'select * from vehicles') === 2, 'Olga sieht die beiden Fahrzeuge von vorher, nicht das neue');
ok(await n(G, 'select * from vehicles') === 3 && await n(A, 'select * from vehicles') === 3, '«alle» und Admin sehen alle Fahrzeuge');
ok(await n(L, 'select * from vehicles') === 1, 'Lea sieht das Fahrzeug von Marco');
await as(L, `update vehicles set notes='Reifen gewechselt' where id='${V1}'`);
ok((await db.query(`select notes from vehicles where id='${V1}'`)).rows[0].notes === 'Reifen gewechselt', 'Lea bearbeitet Marcos Fahrzeug');
await denied(L, `update vehicles set driver_id='${L}' where id='${V1}'`, 'Umteilen nur mit «alle»', /Zuteilen dürfen/);
await denied(L, `update vehicles set notes='x' where id='${V2}'`, 'Fremdes Fahrzeug bearbeitet Lea nicht');
await as(L, `insert into vehicles(id,plate,driver_id) values ('${V3}','ZH 3','${M1}')`);
ok(await n(M1, 'select * from vehicles') === 2, 'Lea legt ein Fahrzeug für Marco an');
await denied(L, `insert into vehicles(plate,driver_id) values ('ZH 4','${M3}')`, 'Für Max legt Lea keines an', /Zuteilen können/);
await denied(L, `insert into vehicles(plate) values ('ZH 5')`, 'Ohne Zuteilung legt Lea keines an', /sich selbst zuteilen/);
await denied(M1, `insert into vehicles(plate,driver_id) values ('ZH 6','${M1}')`, 'Ohne «bearbeiten» legt Marco keines an');
await as(G, `update vehicles set shared_with=array['${M1}']::uuid[] where id='${V2}'`);
ok(await n(M1, 'select * from vehicles') === 3 && await n(M2, 'select * from vehicles') === 0, 'Gina (alle) gibt ZH 2 für Marco frei, Mia sieht es nicht mehr');
await denied(L, `delete from vehicles where id='${V3}'`, 'Ohne «löschen» löscht Lea kein Fahrzeug');
await db.exec(`insert into service_logs(company_id,vehicle_id,kind) values ('${C1}','${V1}','service'), ('${C1}','${V0}','service')`);
ok(await n(M1, 'select * from service_logs') === 1, 'Serviceeinträge nur der sichtbaren Fahrzeuge');
await denied(M1, `insert into vehicle_receipts(vehicle_id,date,km,file_path) values ('${V0}',current_date,1000,'${fp(M1, 't.jpg')}')`, 'Tankbeleg für ein unsichtbares Fahrzeug abgelehnt');
await as(M1, `insert into vehicle_receipts(id,vehicle_id,date,km,file_path) values ('${R1}','${V1}',current_date,1000,'${fp(M1, 't.jpg')}')`);
await db.exec(`insert into storage.objects(bucket_id,name) values ('files','${fp(M1, 't.jpg')}')`);
ok(await n(L, 'select * from vehicle_receipts') === 1 && await n(M3, 'select * from vehicle_receipts') === 0, 'Tankbeleg: Lea sieht Marcos, Max nicht');
ok(await n(L, `select * from storage.objects where name='${fp(M1, 't.jpg')}'`) === 1, 'Lea öffnet Marcos Tankbeleg');
await as(L, `update vehicle_receipts set note='geprüft' where id='${R1}'`);
ok((await db.query(`select note from vehicle_receipts where id='${R1}'`)).rows[0].note === 'geprüft', 'Lea ergänzt Marcos Tankbeleg (bearbeiten)');
await denied(L, `delete from vehicle_receipts where id='${R1}'`, 'Ohne «löschen» löscht Lea den Tankbeleg nicht');
await db.exec(`update profiles set fleet_all=false where id='${F}'`);
ok((await perm(F, 'fahrzeuge')).scope === 'eigene', 'Früherer Schalter «Alle Fahrzeugbelege sehen» stellt die Auswahl mit um');
ok(await n(F, 'select * from vehicles') === 0, 'Fritz sieht danach keine Fahrzeuge mehr (keines zugeteilt)');

// ---------- Maschinen ----------
await as(A, `insert into permissions(profile_id,module_key,can_edit,scope,people) values ('${M1}','maschinen',false,'eigene','{}')`);
await as(A, `insert into machines(name,assignee_id) values ('Vernebler','${M1}')`);
ok((await rows(M1, 'select name from machines')).map((r) => r.name).join() === 'Vernebler', 'Marco sieht nur die ihm zugeteilte Maschine');
ok(await n(O, 'select * from machines') === 1 && await n(F, 'select * from machines') === 2, 'Olga sieht die Maschine von vorher, Fritz (bearbeiten) alle');

// ---------- Löschen als eigenes Recht (ganze Firma) ----------
const K1 = id('501');
await db.exec(`insert into customers(id,company_id,name) values ('${K1}','${C1}','Bäckerei')`);
await denied(K, `delete from customers where id='${K1}'`, 'Kunden bearbeiten ohne «löschen»: kein Löschen');
await as(K, `update customers set notes='ok' where id='${K1}'`);
ok((await db.query(`select notes from customers where id='${K1}'`)).rows[0].notes === 'ok', 'Bearbeiten geht weiterhin');
await as(A, `update permissions set can_delete=true where profile_id='${K}' and module_key='kunden'`);
ok((await rows(K, `delete from customers where id='${K1}' returning id`)).length === 1, 'Mit «löschen» löscht Karin den Kunden');
await as(A, `insert into permissions(profile_id,module_key,can_edit) values ('${K}','buchhaltung',true), ('${K}','lager',true), ('${K}','monitoring',true)`);
const I1 = (await rows(K, `insert into invoices(kind,number,date,lines) values ('rechnung','R-1',current_date,'[]') returning id`))[0].id;
await denied(K, `delete from invoices where id='${I1}'`, 'Rechnungsentwurf: ohne «löschen» kein Löschen');
const S1 = (await rows(K, `insert into stock_items(name) values ('Köder') returning id`))[0].id;
await denied(K, `delete from stock_items where id='${S1}'`, 'Lagerartikel: ohne «löschen» kein Löschen');
await as(K, `update stock_items set name='Köderbox' where id='${S1}'`);
ok((await db.query(`select name from stock_items where id='${S1}'`)).rows[0].name === 'Köderbox', 'Lagerartikel bearbeiten geht');
await as(A, `update permissions set can_delete=true where profile_id='${K}' and module_key in ('buchhaltung','lager')`);
ok((await rows(K, `delete from invoices where id='${I1}' returning id`)).length === 1 && (await rows(K, `delete from stock_items where id='${S1}' returning id`)).length === 1,
  'Mit «löschen»: Entwurf und Lagerartikel gelöscht');

// ---------- Gelöschte Person, fremde Firma, ohne Anmeldung ----------
// Personen löscht nur die Service-Rolle (Edge Function), in der App werden sie deaktiviert
await db.exec(`delete from profiles where id='${M1}'`);
ok(!(await perm(L, 'einsatzplanung')).people.includes(M1) && !(await shared('vehicles', V2)).includes(M1), 'Gelöschte Person fällt aus Auswahl und «freigegeben für»');
ok(await n(X, 'select * from vehicles') === 0 && await n(X, 'select * from time_entries') === 0, 'Andere Firma sieht nichts');
await denied(null, 'select * from permissions', 'Ohne Anmeldung keine Rechte', /permission denied/, 'anon');
ok((await db.query(`select has_function_privilege('anon', 'public.can_person(text, uuid, text)', 'execute') a`)).rows[0].a === false, 'Hilfsfunktionen nicht für anon');

console.log(fails ? `\n${fails} FEHLER` : '\nAlle Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
