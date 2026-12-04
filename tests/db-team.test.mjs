// Prüft mehrere Mitarbeitende pro Auftrag (0006_team.sql) gegen PGlite.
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
for (const f of ['0001_grundgeruest.sql', '0002_module.sql', '0003_personalplanung.sql', '0004_firmenlogo.sql', '0005_karte_takt.sql']) await db.exec(read(f));

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
const D = id('d1'), T1 = id('21'), T2 = id('22'), T3 = id('23'), T4 = id('24'), X = id('91'), C1 = id('c1'), C2 = id('c2');
const K = id('f1'), J = id('71'), J2 = id('72');
await db.exec(`
  insert into auth.users(id,email) values ('${D}','d'),('${T1}','t1'),('${T2}','t2'),('${T3}','t3'),('${T4}','t4'),('${X}','x');
  insert into companies(id,name,license_count) values ('${C1}','Firma 1',50),('${C2}','Firma 2',5);
  insert into company_modules(company_id,module_key) select c, key from modules, unnest(array['${C1}','${C2}']::uuid[]) c;
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${D}','${C1}','mitarbeiter','Disponentin','d',true), ('${T1}','${C1}','mitarbeiter','Marco','t1',true),
    ('${T2}','${C1}','mitarbeiter','Lea','t2',true), ('${T3}','${C1}','mitarbeiter','Daniel','t3',true),
    ('${T4}','${C1}','mitarbeiter','Nina','t4',true), ('${X}','${C2}','mitarbeiter','Fremd','x',true);
  insert into permissions(profile_id,module_key,can_edit) values ('${D}','einsatzplanung',true),
    ('${T1}','einsatzplanung',false),('${T2}','einsatzplanung',false),('${T3}','einsatzplanung',false),('${T4}','einsatzplanung',false);
  insert into customers(id,company_id,name) values ('${K}','${C1}','Kunde');
  insert into jobs(id,company_id,title,customer_id,date,start_time,end_time,assignee_id) values
    ('${J}','${C1}','Taubenabwehr','${K}','2026-12-07','08:00','09:30','${T1}'),
    ('${J2}','${C1}','Allein','${K}','2026-12-07','10:00','11:00','${T1}');
`);
await db.exec(read('0006_team.sql'));
await db.exec(read('0006_team.sql'));
ok(true, 'Migration 0006 läuft ohne Fehler, auch zweimal');
ok((await db.query(`select team_ids from jobs where id='${J}'`)).rows[0].team_ids.length === 0, 'Bestehende Aufträge: keine weiteren Mitarbeitenden');

async function as(uid, q) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const rows = async (uid, q) => (await as(uid, q)).rows;
async function denied(uid, q, m, re) {
  try { await as(uid, q); ok(false, m + ' (kein Fehler)'); }
  catch (e) { ok(!re || re.test(e.message), m + ': ' + e.message.slice(0, 70)); }
}
const team = async (j) => (await db.query(`select assignee_id, team_ids from jobs where id='${j}'`)).rows[0];

// Einteilen durch die Disposition
await as(D, `update jobs set team_ids = array['${T2}','${T2}','${T1}','${T3}']::uuid[] where id='${J}'`);
let r = await team(J);
ok(r.assignee_id === T1 && r.team_ids.join() === [T2, T3].join(), 'Disponentin teilt Lea und Daniel dazu ein (Doppelte und die Verantwortliche fallen weg)');
const n = (await rows(D, `insert into jobs(title,date,start_time,end_time,team_ids) values ('Zu zweit','2026-12-08','08:00','09:00',array['${T2}','${T3}']::uuid[]) returning assignee_id, team_ids`))[0];
ok(n.assignee_id === T2 && n.team_ids.join() === T3, 'Ohne verantwortliche Person wird die erste eingeteilte verantwortlich');
await denied(D, `update jobs set team_ids = array['${X}']::uuid[] where id='${J}'`, 'Person einer anderen Firma kann nicht eingeteilt werden', /gehören nicht/);
await db.exec(`insert into auth.users(id,email) select ('00000000-0000-0000-0001-' || lpad(g::text, 12, '0'))::uuid, 'm' || g from generate_series(1, 21) g;
  insert into profiles(id,company_id,role,full_name,email) select ('00000000-0000-0000-0001-' || lpad(g::text, 12, '0'))::uuid, '${C1}', 'mitarbeiter', 'M' || g, 'm' || g from generate_series(1, 21) g;`);
await denied(D, `update jobs set team_ids = array(select ('00000000-0000-0000-0001-' || lpad(g::text, 12, '0'))::uuid from generate_series(1, 21) g) where id='${J2}'`, 'Mehr als 20 weitere Mitarbeitende werden abgelehnt', /jobs_team_size/);

// Weitere Mitarbeitende melden Status und Rapport, ändern aber nicht die Einteilung
ok((await rows(T2, `select id from jobs where id='${J}'`)).length === 1, 'Lea sieht den Auftrag');
ok((await rows(T2, `update jobs set status='unterwegs' where id='${J}' returning id`)).length === 1, 'Lea (weitere Mitarbeiterin) meldet «unterwegs»');
await denied(T2, `update jobs set team_ids = array['${T4}']::uuid[] where id='${J}'`, 'Lea ohne «bearbeiten» ändert die Einteilung nicht', /Nur Status und Rapport/);
await denied(T2, `update jobs set start_time='10:00', end_time='11:30' where id='${J}'`, 'Lea ohne «bearbeiten» verschiebt den Termin nicht', /Nur Status und Rapport/);
ok((await rows(T4, `update jobs set status='geplant' where id='${J}' returning id`)).length === 0, 'Nina (nicht eingeteilt) ändert nichts');
await denied(T4, `select complete_job('${J}', 'x', '08:00', '09:30', null, null)`, 'Nina (nicht eingeteilt) schliesst nicht ab', /Nicht erlaubt/);

// Abschliessen durch eine weitere Person; Arbeitszeit pro Person
const res = (await rows(T3, `select complete_job('${J}', 'Montage fertig', '08:00', '09:30', null, null) as r`))[0].r;
ok(!!res.invoice_number, 'Daniel (weitere Person) schliesst ab, Rechnungsentwurf ' + res.invoice_number);
const line = (await db.query(`select lines->0 as l from invoices where job_id='${J}'`)).rows[0].l;
ok(Number(line.qty) === 4.5 && /3 Mitarbeitende/.test(line.text), `Zu dritt 1½ Std.: 4.5 Std. auf der Rechnung («${line.text}»)`);
ok((await db.query(`select status from jobs where id='${J}'`)).rows[0].status === 'erledigt', 'Auftrag ist erledigt');
await as(T1, `select complete_job('${J2}', 'ok', '10:00', '11:00', null, null)`);
const l2 = (await db.query(`select lines->0 as l from invoices where job_id='${J2}'`)).rows[0].l;
ok(Number(l2.qty) === 1 && !/Mitarbeitende/.test(l2.text), 'Allein 1 Std.: 1 Std. auf der Rechnung');

// Login löschen (z. B. im Supabase-Dashboard): Person verschwindet aus den Teams, Aufträge bleiben bearbeitbar
const J3 = id('73');
await db.exec(`insert into jobs(id,company_id,title,date,start_time,end_time,assignee_id,team_ids) values ('${J3}','${C1}','Zu dritt','2026-12-09','08:00','09:00','${T1}',array['${T2}','${T3}']::uuid[])`);
await db.exec(`delete from auth.users where id='${T3}'`);
r = await team(J3);
ok(r.assignee_id === T1 && r.team_ids.join() === T2, 'Login einer weiteren Person gelöscht: sie verschwindet aus dem Team');
await db.exec(`delete from auth.users where id='${T1}'`);
r = await team(J3);
ok(r.assignee_id === T2 && r.team_ids.length === 0, 'Login der verantwortlichen Person gelöscht: die nächste Person übernimmt');
ok((await rows(T2, `update jobs set status='unterwegs' where id='${J3}' returning id`)).length === 1, 'Danach meldet Lea den Status wie gewohnt');
await db.exec(`alter table jobs disable trigger jobs_team_norm; update jobs set team_ids = array['${id('99')}']::uuid[] where id='${J3}'; alter table jobs enable trigger jobs_team_norm;`);
ok((await rows(T2, `update jobs set status='geplant' where id='${J3}' returning team_ids`))[0]?.team_ids.length === 0, 'Unbekannte Person im Team wird beim nächsten Speichern entfernt');

console.log(fails ? `\n${fails} Fehler` : '\nAlle Regeln für mehrere Mitarbeitende bestanden.');
process.exit(fails ? 1 : 0);
