// Prüft das Modul «Cockpit» (0015_cockpit.sql) gegen PGlite: Funktion cockpit_data (nur mit dem Modul, nur eigene Firma,
// Zeitraum, Löhne nur als Summe pro Monat, Material zum Einkaufspreis, Fahrzeug- und Maschinenkosten, Werbung, Ausgaben),
// Tabelle expenses (Rechte sehen / bearbeiten, Firma und «erfasst von» fest, Texte bereinigt, Beleg nur aus dem eigenen Ordner),
// Belegdateien (sehen mit dem Cockpit, löschen mit «bearbeiten»), Stundenkosten in den Einstellungen.
// Start: node tests/db-cockpit.test.mjs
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
  '0008_loehne_lager.sql', '0009_fahrzeug_belege.sql', '0010_pauschalen.sql', '0011_mailversand.sql', '0012_offerte_gestalten.sql', '0013_anfragen.sql', '0014_vertraege.sql']) await db.exec(read(f));
await db.exec('grant usage on schema public to service_role;');

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
// A Admin · B Cockpit bearbeiten · L Cockpit nur lesen · N ohne Cockpit (Buchhaltung bearbeiten) · S Superadmin · X Admin andere Firma
const A = id('a1'), B = id('e1'), L = id('e2'), N = id('e3'), X = id('91'), C1 = id('c1'), C2 = id('c2');
const K1 = id('b1'), K2 = id('b2'), K3 = id('b3'), KX = id('b9'), J1 = id('d1'), J2 = id('d2'), JX = id('d9');
const I1 = id('f1'), I2 = id('f2'), I3 = id('f3'), I4 = id('f4'), I5 = id('f5'), IX = id('f9');
const M1 = id('aa1'), MX = id('aa9'), VH = id('ab1'), MA = id('ac1');
await db.exec(`
  insert into auth.users(id,email) values ('${A}','a'),('${B}','b'),('${L}','l'),('${N}','n'),('${X}','x');
  insert into companies(id,name,license_count) values ('${C1}','Firma 1',50),('${C2}','Firma 2',5);
  insert into company_modules(company_id,module_key) select c, key from modules, unnest(array['${C1}','${C2}']::uuid[]) c;
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${A}','${C1}','admin','Anna Admin','a',true), ('${B}','${C1}','mitarbeiter','Beat Buchhaltung','b',true), ('${L}','${C1}','mitarbeiter','Lea Lesen','l',true),
    ('${N}','${C1}','mitarbeiter','Nico Ohne','n',true), ('${X}','${C2}','admin','Fremd','x',true);
  insert into permissions(profile_id,module_key,can_edit) values ('${N}','buchhaltung',true), ('${B}','buchhaltung',true);
  insert into company_settings(company_id,email,weekly_hours) values ('${C1}','info@firma1.ch',41), ('${C2}','info@firma2.ch',42);
  insert into pay_company(company_id,ahv_pct,alv_pct) values ('${C1}',5.3,1.1);
  insert into pay_settings(company_id,profile_id,monthly_salary,workload,bvg_amount) values ('${C1}','${B}',6000,80,250), ('${C1}','${L}',5000,100,0);
  insert into customers(id,company_id,name) values ('${K1}','${C1}','Bäckerei'), ('${K2}','${C1}','Hotel'), ('${K3}','${C1}','Ohne Bezug'), ('${KX}','${C2}','Fremdkunde');
  insert into jobs(id,company_id,title,customer_id,assignee_id,date,start_time,end_time,status) values
    ('${J1}','${C1}','Kontrolle','${K1}','${B}','2026-03-10','08:00','10:00','erledigt'),
    ('${J2}','${C1}','Alter Auftrag','${K2}','${L}','2025-11-20','09:00','10:00','erledigt'),
    ('${JX}','${C2}','Fremd','${KX}','${X}','2026-03-10','08:00','09:00','erledigt');
  insert into invoices(id,company_id,kind,number,customer_id,job_id,date,due_date,status,lines,vat_rate,paid_at) values
    ('${I1}','${C1}','rechnung','R-1','${K1}','${J1}','2026-03-11','2026-04-10','bezahlt','[{"text":"Arbeitszeit","qty":2,"unit":"Std.","price":120}]',8.1,'2026-03-20'),
    ('${I2}','${C1}','rechnung','R-2','${K2}','${J2}','2025-12-01','2025-12-31','versendet','[{"text":"Pauschale","qty":1,"unit":"Pauschal","price":300}]',8.1,null),
    ('${I3}','${C1}','rechnung','R-3','${K2}',null,'2025-06-01','2025-07-01','bezahlt','[]',8.1,'2025-07-01'),
    ('${I4}','${C1}','offerte','O-1','${K1}',null,'2026-03-05',null,'angenommen','[]',8.1,null),
    ('${I5}','${C1}','rechnung','R-5','${K2}',null,'2026-01-15','2026-02-14','bezahlt','[]',8.1,'2026-03-02'),
    ('${IX}','${C2}','rechnung','R-1','${KX}','${JX}','2026-03-11',null,'bezahlt','[]',8.1,'2026-03-12');
  insert into time_entries(company_id,profile_id,date,start_time,end_time,break_min,job_id) values
    ('${C1}','${B}','2026-03-10','07:30','12:00',0,'${J1}'), ('${C1}','${L}','2026-03-11','08:00','17:00',60,null),
    ('${C1}','${L}','2025-11-20','08:00','12:00',0,'${J2}'), ('${C1}','${B}','2025-10-01','08:00','12:00',0,null),
    ('${C2}','${X}','2026-03-10','08:00','12:00',0,null);
  insert into stock_items(id,company_id,name,unit,qty,price) values ('${M1}','${C1}','Köderblock','Stk.',10,12.5), ('${MX}','${C2}','Fremd','Stk.',10,99);
  insert into stock_moves(company_id,item_id,qty,job_id,created_at) values
    ('${C1}','${M1}',-2,'${J1}','2026-03-10 10:00+01'), ('${C1}','${M1}',20,null,'2026-03-02 10:00+01'), ('${C1}','${M1}',-1,null,'2026-02-01 10:00+01'),
    ('${C2}','${MX}',-5,'${JX}','2026-03-10 10:00+01');
  insert into payslips(company_id,profile_id,month,status,lines,gross,deductions,net) values
    ('${C1}','${B}','2026-02-01','freigegeben','[{"text":"Monatslohn","kind":"lohn","amount":4800},{"text":"Spesen","kind":"spesen","amount":120}]',4800,600,4320),
    ('${C1}','${L}','2026-02-01','entwurf','[{"text":"Monatslohn","kind":"lohn","amount":5000}]',5000,650,4350),
    ('${C1}','${B}','2025-01-01','freigegeben','[]',4700,580,4120);
  insert into vehicles(id,company_id,plate) values ('${VH}','${C1}','ZH 1');
  insert into machines(id,company_id,name) values ('${MA}','${C1}','Sprühgerät');
  insert into vehicle_receipts(company_id,vehicle_id,profile_id,date,km,amount,file_path) values
    ('${C1}','${VH}','${B}','2026-03-04',1000,85.5,'${C1}/personal/${B}/t.jpg'), ('${C1}','${VH}','${B}','2026-03-05',1100,null,'${C1}/personal/${B}/u.jpg');
  insert into service_logs(company_id,vehicle_id,kind,date,cost) values ('${C1}','${VH}','service','2026-03-08',640);
  insert into service_logs(company_id,machine_id,kind,date,cost) values ('${C1}','${MA}','pruefung','2026-03-09',180);
  insert into ad_costs(company_id,month,source,amount) values ('${C1}','2026-03-01','google_ads',450), ('${C1}','2026-01-01','facebook',99), ('${C2}','2026-03-01','google_ads',999);
`);
const mig = read('0015_cockpit.sql');
await db.exec(mig);
await db.exec(`insert into permissions(profile_id,module_key,can_edit) values ('${B}','cockpit',true), ('${L}','cockpit',false)`);
await db.exec(mig);
ok(true, 'Migration 0015 läuft ohne Fehler, auch zweimal');
ok((await db.query(`select count(*)::int n from company_modules where module_key='cockpit'`)).rows[0].n === 2, 'Bestehende Firmen erhalten das Modul «Cockpit»');

async function as(uid, q, role = 'authenticated') {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const rows = async (uid, q) => (await as(uid, q)).rows;
async function denied(uid, q, m, re, role) {
  try { const r = await as(uid, q, role); ok(r.affectedRows === 0 && !re, m + ' (keine Zeile betroffen)'); }
  catch (e) { ok(!re || re.test(e.message), m + ': ' + e.message.slice(0, 100)); }
}
const cockpit = async (uid, from = '2026-03-01', to = '2026-03-31') => (await rows(uid, `select public.cockpit_data('${from}','${to}') d`))[0].d;

// ---------- cockpit_data: Rechte und Zeitraum ----------
await denied(N, `select public.cockpit_data('2026-03-01','2026-03-31')`, 'Ohne Modul «Cockpit»: keine Zahlen', /Kein Zugriff auf das Cockpit/);
await denied(null, `select public.cockpit_data('2026-03-01','2026-03-31')`, 'Ohne Anmeldung: keine Zahlen', /permission denied|Kein Zugriff/, 'anon');
await denied(L, `select public.cockpit_data('2026-03-31','2026-03-01')`, 'Ende vor Beginn abgelehnt', /Ungültiger Zeitraum/);
await denied(L, `select public.cockpit_data('2020-01-01','2026-03-31')`, 'Mehr als gut 3 Jahre abgelehnt', /Ungültiger Zeitraum/);
const d = await cockpit(L);
ok(!!d, 'Nur lesen: Zahlen des Zeitraums');
const nums = d.invoices.map((i) => i.number).sort();
ok(JSON.stringify(nums) === JSON.stringify(['O-1', 'R-1', 'R-2', 'R-5']), 'Rechnungen im Zeitraum, offene von früher und im Zeitraum bezahlte, keine fremden: ' + nums.join(','));
ok(d.invoices.every((i) => !('notes' in i)) && Array.isArray(d.invoices.find((i) => i.number === 'R-1').lines), 'Rechnungen mit Positionen, ohne Notizen');
const jobs = d.jobs.map((j) => j.title).sort();
ok(JSON.stringify(jobs) === JSON.stringify(['Alter Auftrag', 'Kontrolle']), 'Aufträge im Zeitraum und die der Rechnungen: ' + jobs.join(','));
ok(d.time.length === 3 && d.time.every((t) => t.date >= '2026-03-01' || t.job_id === J2), 'Zeiteinträge im Zeitraum und der Aufträge (' + d.time.length + ')');
ok(d.material.length === 1 && Number(d.material[0].cost) === 25 && d.material[0].job_id === J1, 'Material: nur Abgänge, zum Einkaufspreis (2 × 12.50)');
const w = d.wages.find((x) => x.month === '2026-02-01');
ok(d.wages.length === 2 && Number(w.gross) === 9800 && Number(w.extra) === 370 && Number(w.n) === 2, 'Löhne: Summe pro Monat (brutto, Spesen + BVG), alle Monate');
ok(!d.wages.some((x) => 'profile_id' in x || 'net' in x), 'Löhne ohne Personen und Einzelbeträge');
ok(d.vehicles.length === 2 && d.vehicles.reduce((s, x) => s + Number(x.cost), 0) === 725.5, 'Fahrzeuge: Belege mit Betrag und Service');
ok(d.machines.length === 1 && Number(d.machines[0].cost) === 180, 'Maschinen: Wartung');
ok(d.ads.length === 1 && Number(d.ads[0].amount) === 450, 'Werbekosten des Zeitraums, nur eigene');
ok(d.customers.map((c) => c.name).sort().join(',') === 'Bäckerei,Hotel', 'Nur Kunden mit Bezug');
ok(d.people.length === 4 && d.people.find((p) => p.id === B).workload === 80 && d.people.find((p) => p.id === A).workload === 100 && !d.people.some((p) => p.id === X), 'Personen der Firma mit Pensum, ohne fremde');
ok(Number(d.settings.weekly_hours) === 41 && d.settings.hour_cost === null && Number(d.settings.employer_pct) === 6.4, 'Einstellungen: Wochenstunden, Stundenkosten, AG-Anteil AHV/ALV');
const dx = await cockpit(X);
ok(dx.invoices.length === 1 && dx.invoices[0].id === IX && Number(dx.ads[0].amount) === 999 && dx.wages.length === 0, 'Andere Firma: nur ihre eigenen Zahlen');

// ---------- Ausgaben ----------
const E1 = id('e01'), E2 = id('e02');
await denied(L, `insert into expenses(id,category,amount) values ('${E1}','miete',3200)`, 'Nur lesen: keine Ausgabe erfassen', /row-level security/);
await denied(N, `insert into expenses(id,category,amount) values ('${E1}','miete',3200)`, 'Ohne Modul: keine Ausgabe erfassen', /row-level security/);
await denied(B, `insert into expenses(company_id,category,amount) values ('${C2}','miete',1)`, 'Ausgabe für eine andere Firma abgelehnt', /row-level security/);
await as(B, `insert into expenses(id,date,category,supplier,text,amount,vat_rate,created_by) values ('${E1}','2026-03-01','miete','  Immo   AG ','  Miete   März ',3200,0,'${A}')`);
let e = (await db.query(`select * from expenses where id='${E1}'`)).rows[0];
ok(e && e.company_id === C1 && e.created_by === B && e.supplier === 'Immo AG' && e.text === 'Miete März', 'Erfasst: eigene Firma, «erfasst von» die Person, Texte bereinigt');
await as(B, `insert into expenses(id,date,category,amount,vat_rate,supplier,text,file_path,file_name) values ('${E2}','2026-03-15','telefon',107.5,8.1,' ',' ','${C1}/personal/${B}/rg.jpg','rg.jpg')`);
e = (await db.query(`select * from expenses where id='${E2}'`)).rows[0];
ok(e.supplier === null && e.text === null && e.file_path.endsWith('/rg.jpg'), 'Leere Texte werden leer, Beleg aus dem eigenen Ordner');
await denied(B, `insert into expenses(category,amount,file_path) values ('buero',10,'${C1}/personal/${A}/x.jpg')`, 'Beleg aus fremdem Ordner abgelehnt', /Ungültiger Beleg/);
await denied(B, `insert into expenses(category,amount,file_path) values ('buero',10,'${C2}/personal/${B}/x.jpg')`, 'Beleg aus fremder Firma abgelehnt', /Ungültiger Beleg/);
await denied(B, `insert into expenses(category,amount,file_path) values ('buero',10,'${C1}/shared/x.jpg')`, 'Beleg aus dem gemeinsamen Ordner abgelehnt', /Ungültiger Beleg/);
await denied(B, `insert into expenses(category,amount) values ('ferien',10)`, 'Unbekannte Kategorie abgelehnt', /check/);
await denied(B, `insert into expenses(category,amount) values ('buero',-1)`, 'Negativer Betrag abgelehnt', /check/);
await denied(B, `insert into expenses(category,amount,vat_rate) values ('buero',10,31)`, 'MWST über 30 % abgelehnt', /check/);
ok((await rows(L, `select id from expenses`)).length === 2, 'Nur lesen: sieht die Ausgaben');
ok((await rows(N, `select id from expenses`)).length === 0 && (await rows(X, `select id from expenses`)).length === 0, 'Ohne Modul und andere Firma: keine Ausgaben');
await denied(L, `update expenses set amount = 1 where id='${E1}'`, 'Nur lesen: nichts ändern');
await denied(L, `delete from expenses where id='${E1}'`, 'Nur lesen: nichts löschen');
await as(A, `update expenses set created_by='${A}', company_id='${C2}', amount=3300, file_path=null, file_name='x' where id='${E1}'`);
e = (await db.query(`select * from expenses where id='${E1}'`)).rows[0];
ok(e.created_by === B && e.company_id === C1 && Number(e.amount) === 3300 && e.file_name === null, 'Admin ändert: Firma und «erfasst von» bleiben, ohne Beleg kein Dateiname');
await denied(A, `update expenses set file_path='${C1}/personal/${B}/neu.jpg' where id='${E1}'`, 'Neuer Beleg nur aus dem eigenen Ordner (auch beim Admin)', /Ungültiger Beleg/);
await as(A, `update expenses set amount=110 where id='${E2}'`);
ok(Number((await db.query(`select amount from expenses where id='${E2}'`)).rows[0].amount) === 110, 'Bestehender Beleg einer anderen Person bleibt beim Ändern erlaubt');
const d2 = await cockpit(L);
ok(d2.expenses.length === 2 && d2.expenses.every((x) => !('supplier' in x) && !('file_path' in x)), 'Cockpit: Ausgaben des Zeitraums (Datum, Kategorie, Betrag, MWST)');

// ---------- Belegdateien ----------
const fileB = `${C1}/personal/${B}/rg.jpg`, other = `${C1}/personal/${B}/privat.pdf`;
await db.exec(`insert into storage.objects(bucket_id,name) values ('files','${fileB}'), ('files','${other}')`);
ok((await rows(L, `select name from storage.objects where name='${fileB}'`)).length === 1, 'Cockpit lesen: sieht die Belegdatei');
ok((await rows(L, `select name from storage.objects where name='${other}'`)).length === 0, 'Andere persönliche Datei bleibt privat');
ok((await rows(N, `select name from storage.objects where name='${fileB}'`)).length === 0, 'Ohne Cockpit: Belegdatei unsichtbar');
await denied(L, `delete from storage.objects where name='${fileB}'`, 'Nur lesen: Belegdatei nicht löschen');
await as(A, `delete from storage.objects where name='${fileB}'`);
ok((await db.query(`select 1 from storage.objects where name='${fileB}'`)).rows.length === 0, 'Admin löscht die Belegdatei einer anderen Person');

// ---------- Stundenkosten ----------
await denied(A, `update company_settings set hour_cost = 2000 where company_id='${C1}'`, 'Stundenkosten über Fr. 1000 abgelehnt', /cs_hour_cost/);
await as(A, `update company_settings set hour_cost = 68 where company_id='${C1}'`);
await denied(B, `update company_settings set hour_cost = 10 where company_id='${C1}'`, 'Nicht-Admin ändert die Stundenkosten nicht');
ok(Number((await cockpit(L)).settings.hour_cost) === 68, 'Stundenkosten von Hand im Cockpit');

// ---------- Löschen ----------
await as(B, `delete from expenses where id='${E2}'`);
ok((await db.query(`select 1 from expenses where id='${E2}'`)).rows.length === 0, 'Bearbeiten: Ausgabe gelöscht');
await db.exec(`delete from companies where id='${C1}'`);
ok((await db.query(`select count(*)::int n from expenses`)).rows[0].n === 0, 'Firma gelöscht: Ausgaben weg');

console.log(fails ? `\n${fails} Prüfungen fehlgeschlagen` : '\nAlle Prüfungen zum Cockpit bestanden.');
process.exit(fails ? 1 : 0);
