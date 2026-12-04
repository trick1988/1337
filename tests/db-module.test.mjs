// Prüft die Regeln der Module (0002_module.sql) gegen eine echte Postgres-Datenbank (PGlite).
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
ok(true, 'Migrationen 0001 + 0002 laufen ohne Fehler');

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
const U = { A: id('a1'), D: id('d1'), T: id('e1'), L: id('e2'), B: id('b1') };
const C1 = id('c1'), C2 = id('c2');
await db.exec(`
  insert into auth.users(id,email) values ('${U.A}','a'),('${U.D}','d'),('${U.T}','t'),('${U.L}','l'),('${U.B}','b');
  insert into companies(id,name,license_count) values ('${C1}','Firma 1',10),('${C2}','Firma 2',5);
  insert into company_modules(company_id,module_key) select c, key from modules, unnest(array['${C1}','${C2}']::uuid[]) c;
  insert into profiles(id,company_id,role,full_name,email) values
    ('${U.A}','${C1}','admin','Admin','a'), ('${U.D}','${C1}','mitarbeiter','Dispo','d'),
    ('${U.T}','${C1}','mitarbeiter','Techniker','t'), ('${U.L}','${C1}','mitarbeiter','Lernende','l'),
    ('${U.B}','${C2}','admin','Fremd','b');
  insert into permissions(profile_id,module_key,can_edit) values
    ('${U.D}','einsatzplanung',true),('${U.D}','kunden',true),('${U.D}','monitoring',true),('${U.D}','lager',true),('${U.D}','nachrichten',false),
    ('${U.T}','einsatzplanung',false),('${U.T}','monitoring',false),('${U.T}','zeiterfassung',false),('${U.T}','lager',false),
    ('${U.T}','mitarbeiterbereich',false),('${U.T}','nachrichten',false),
    ('${U.L}','zeiterfassung',false),('${U.L}','nachrichten',false);
`);
async function as(uid, q) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const rows = async (uid, q) => (await as(uid, q)).rows;
async function denied(uid, q, m) { try { await as(uid, q); ok(false, m + ' (kein Fehler)'); } catch (e) { ok(true, m + ': ' + e.message.slice(0, 70)); } }
const one = async (uid, q) => (await rows(uid, q))[0];

ok((await rows(U.T, 'select * from channel_members')).length >= 1, 'Firmenchat: neue Mitarbeitende automatisch Mitglied');
// Kunden & Aufträge
const cu = await one(U.D, `insert into customers(name) values ('Bäckerei Muster') returning id, company_id`);
ok(cu.company_id === C1, 'Disponent legt Kunde an, Firma wird automatisch gesetzt');
ok((await rows(U.L, 'select * from customers')).length === 0, 'Lernende ohne Kundenmodul sieht keine Kunden');
ok((await rows(U.B, 'select * from customers')).length === 0, 'Andere Firma sieht keine Kunden');
await denied(U.T, `insert into customers(name) values ('X')`, 'Techniker (nur sehen) legt keine Kunden an');
await denied(U.D, `insert into customers(company_id,name) values ('${C2}','Fremd')`, 'Kunde in fremder Firma anlegen');
const job = await one(U.D, `insert into jobs(title,customer_id,assignee_id,date) values ('Kontrolle','${cu.id}','${U.T}','2026-12-07') returning id`);
ok(!!job.id, 'Disponent erfasst Auftrag für Techniker');
await denied(U.D, `insert into jobs(title,assignee_id,date) values ('X','${U.B}','2026-12-07')`, 'Auftrag an Person einer fremden Firma');
await denied(U.T, `insert into jobs(title,date) values ('X','2026-12-07')`, 'Techniker legt keine Aufträge an');
ok((await rows(U.T, 'select * from jobs')).length === 1, 'Techniker sieht Aufträge');
await as(U.T, `update jobs set status='erledigt', report='Alles ok' where id='${job.id}'`);
ok((await one(U.A, `select status from jobs where id='${job.id}'`)).status === 'erledigt', 'Techniker meldet eigenen Auftrag erledigt');
const job2 = await one(U.D, `insert into jobs(title,assignee_id,date) values ('Fremd','${U.D}','2026-12-07') returning id`);
await as(U.T, `update jobs set status='abgesagt' where id='${job2.id}'`);
ok((await one(U.A, `select status from jobs where id='${job2.id}'`)).status === 'geplant', 'Techniker ändert fremde Aufträge nicht');
// Monitoring
const plan = await one(U.D, `insert into plans(name,file_path,width,height) values ('EG','${C1}/shared/p.jpg',1000,800) returning id`);
await as(U.D, `insert into plan_items(plan_id,article,code,x,y) values ('${plan.id}','kbk','KBK001',10,20)`);
ok((await rows(U.T, 'select * from plan_items')).length === 1, 'Techniker sieht Fallen im Plan');
await denied(U.T, `insert into plan_items(plan_id,article,code,x,y) values ('${plan.id}','kbk','KBK002',1,1)`, 'Techniker (nur sehen) setzt keine Fallen');
// Zeiterfassung
await as(U.T, `insert into time_entries(date,start_time,end_time) values ('2026-12-04','07:30','12:00')`);
await denied(U.T, `insert into time_entries(profile_id,date,start_time) values ('${U.L}','2026-12-04','07:00')`, 'Zeit für andere Person nur mit "bearbeiten"');
await as(U.L, `insert into time_entries(date,start_time) values ('2026-12-04','08:00')`);
ok((await rows(U.T, 'select * from time_entries')).length === 1, 'Mitarbeitende sehen nur eigene Zeiten');
ok((await rows(U.A, 'select * from time_entries')).length === 2, 'Admin sieht alle Zeiten');
// Lager
const it = await one(U.D, `insert into stock_items(name,qty,min_qty) values ('Köder Brodifacoum',50,20) returning id`);
await as(U.T, `insert into stock_moves(item_id,qty,note) values ('${it.id}',-5,'Einsatz')`);
ok(Number((await one(U.A, `select qty from stock_items where id='${it.id}'`)).qty) === 45, 'Techniker bucht Material, Bestand sinkt auf 45');
await as(U.T, `update stock_items set qty=999 where id='${it.id}'`);
ok(Number((await one(U.A, `select qty from stock_items where id='${it.id}'`)).qty) === 45, 'Techniker ändert Bestand nicht direkt');
// Mitarbeiterbereich
await as(U.T, `insert into documents(kind,file_path,file_name) values ('strafregister','${C1}/personal/${U.T}/s.pdf','s.pdf')`);
ok((await rows(U.D, 'select * from documents')).length === 0, 'Kolleg/innen sehen fremde Dokumente nicht');
ok((await rows(U.A, 'select * from documents')).length === 1, 'Admin sieht Dokumente');
await denied(U.T, `insert into storage.objects(bucket_id,name) values ('files','${C1}/personal/${U.D}/x.pdf')`, 'Datei in fremden persönlichen Ordner');
await as(U.T, `insert into storage.objects(bucket_id,name) values ('files','${C1}/personal/${U.T}/x.pdf')`);
ok((await rows(U.D, `select * from storage.objects where name like '%/personal/%'`)).length === 0, 'Persönliche Dateien für Kolleg/innen unsichtbar');
await denied(U.B, `insert into storage.objects(bucket_id,name) values ('files','${C1}/shared/x.jpg')`, 'Datei in Ordner fremder Firma');
// Nachrichten
await denied(U.T, `insert into channels(kind,name) values ('gruppe','Meine Gruppe')`, 'Mitarbeitende erstellen keine Gruppen');
const g = await one(U.A, `insert into channels(kind,name) values ('gruppe','Aussendienst') returning id`);
await as(U.A, `insert into channel_members(channel_id,profile_id) values ('${g.id}','${U.T}'),('${g.id}','${U.A}')`);
await as(U.T, `insert into messages(channel_id,body) values ('${g.id}','Bin unterwegs')`);
ok((await rows(U.L, `select * from messages where channel_id='${g.id}'`)).length === 0, 'Nicht-Mitglieder lesen Gruppe nicht');
await denied(U.L, `insert into messages(channel_id,body) values ('${g.id}','Hallo')`, 'Nicht-Mitglied schreibt nicht in Gruppe');
await denied(U.L, `insert into channels(kind) values ('direkt')`, 'Direktchat nur über start_direct_chat');
const d = { id: (await one(U.L, `select start_direct_chat('${U.T}') as id`)).id };
ok((await one(U.T, `select start_direct_chat('${U.L}') as id`)).id === d.id, 'Direktchat wird wiederverwendet, nicht doppelt angelegt');
await denied(U.L, `select start_direct_chat('${U.B}')`, 'Kein Direktchat mit fremder Firma');
await as(U.L, `insert into messages(channel_id,body) values ('${d.id}','Hoi Marco')`);
ok((await rows(U.T, `select * from messages where channel_id='${d.id}'`)).length === 1, 'Direktnachricht kommt an');
ok((await rows(U.A, `select * from messages where channel_id='${d.id}'`)).length === 0, 'Admin liest keine fremden Direktnachrichten');
// Kunden ohne Doppel, Abrechnung, Rapport und Rechnung nach dem Einsatz
await denied(U.D, `insert into customers(name) values ('  bäckerei   muster ')`, 'Gleichen Kunden nicht doppelt anlegen');
await as(U.D, `insert into customers(name, zip) values ('Bäckerei Muster', '9000')`);
ok(true, 'Gleicher Name an anderem Ort ist erlaubt');
await denied(U.D, `insert into customers(name, kind) values ('Alt', 'gemeinde')`, 'Nur die Kundenarten Liegenschaft, Privat, Unternehmen');
const verw = await one(U.D, `insert into customers(name, kind) values ('Verwaltung Muster AG', 'liegenschaft') returning id`);
const s1 = await one(U.D, `insert into sites(customer_id, name, street, zip, city) values ('${verw.id}', 'Lindenstrasse 5', 'Lindenstrasse 5', '8400', 'Winterthur') returning id`);
await db.exec(`insert into company_settings(company_id, hourly_rate, travel_fee, payment_days) values ('${C1}', 110, 35, 20) on conflict (company_id) do nothing`);
await denied(U.D, `insert into company_settings(hourly_rate) values (1)`, 'Firmeneinstellungen nur durch Admin');
const box = await one(U.D, `insert into stock_items(name, unit, qty, sale_price) values ('Köderbox klein', 'Stk.', 10, 18.5) returning id`);
const j3 = await one(U.D, `insert into jobs(title, customer_id, site_id, assignee_id, date, start_time, end_time) values ('Rattenbekämpfung', '${verw.id}', '${s1.id}', '${U.T}', '2026-12-04', '08:00', '09:30') returning id, billing`);
ok(j3.billing === 'rechnung', 'Auftrag: Standard «mit Rechnung»');
await denied(U.T, `update jobs set billing='ohne' where id='${j3.id}'`, 'Techniker ändert die Abrechnung nicht');
await denied(U.T, `update jobs set date='2026-12-24' where id='${j3.id}'`, 'Techniker verschiebt den Auftrag nicht');
await as(U.T, `insert into stock_moves(item_id, qty, job_id) values ('${box.id}', -2, '${j3.id}')`);
await denied(U.L, `select complete_job('${j3.id}', 'x', '08:00', '09:00', null, null)`, 'Fremde Person schliesst Auftrag nicht ab');
await denied(U.T, `select complete_job('${j3.id}', 'x', '08:00', '09:00', '${C2}/shared/r.pdf', 'r.pdf')`, 'Rapport-Datei aus fremder Firma abgelehnt');
const res = (await one(U.T, `select complete_job('${j3.id}', 'Köder ersetzt', '08:00', '09:30', '${C1}/shared/rapport.pdf', 'rapport.pdf') as r`)).r;
ok(!!res.document_id && res.invoice_number === 'R-2026-001', 'Techniker schliesst ab: Rapport abgelegt, Rechnung ' + res.invoice_number);
const doc = await one(U.D, `select * from customer_documents where id='${res.document_id}'`);
ok(doc.title === 'Rapport Lindenstrasse 5 – 04.12.2026' && doc.customer_id === verw.id, 'Rapport beim Kunden: ' + doc.title);
const inv = await one(U.A, `select * from invoices where id='${res.invoice_id}'`);
ok(inv.status === 'entwurf' && inv.lines.length === 3 && Number(inv.lines[0].qty) === 1.5 && Number(inv.lines[0].price) === 110, 'Rechnungsentwurf: 1.5 Std. à 110, Anfahrt, Material');
ok(inv.lines[2].text === 'Köderbox klein' && Number(inv.lines[2].qty) === 2, 'Material aus dem Lager auf der Rechnung');
ok((await one(U.A, `select status from jobs where id='${j3.id}'`)).status === 'erledigt', 'Auftrag ist erledigt');
ok((await rows(U.T, `select * from invoices`)).length === 0, 'Techniker sieht keine Rechnungen');
const j4 = await one(U.D, `insert into jobs(title, customer_id, site_id, assignee_id, date, billing) values ('Garantie', '${verw.id}', '${s1.id}', '${U.T}', '2026-12-05', 'ohne') returning id`);
const res2 = (await one(U.T, `select complete_job('${j4.id}', 'Kontrolle', '10:00', '10:30', '${C1}/shared/r2.pdf', 'r2.pdf') as r`)).r;
ok(!!res2.document_id && !res2.invoice_id, 'Ohne Rechnung: nur Rapport, keine Rechnung');
ok((await one(U.A, `select next_invoice_number('rechnung') as n`)).n === 'R-2026-002', 'Nächste Rechnungsnummer fortlaufend');
await denied(U.T, `insert into customer_documents(customer_id, title, file_path, file_name) values ('${verw.id}', 'x', 'x', 'x')`, 'Techniker legt keine Kundendokumente von Hand ab');
// Fahrzeuge, Maschinen, Wartungsprotokoll
await db.exec(`insert into permissions(profile_id,module_key,can_edit) values ('${U.T}','fahrzeuge',false),('${U.D}','fahrzeuge',true)`);
const veh = await one(U.D, `insert into vehicles(plate, km) values ('ZH 1', 1000) returning id`);
const vehB = await one(U.B, `insert into vehicles(plate) values ('SG 9') returning id`);
const slog = await one(U.D, `insert into service_logs(vehicle_id, kind, km, cost) values ('${veh.id}', 'service', 1200, 300) returning id, created_by`);
ok(slog.created_by === U.D, 'Disposition erfasst Service, Ersteller/in automatisch');
ok((await rows(U.T, 'select * from service_logs')).length === 1, 'Techniker sieht das Protokoll der Fahrzeuge');
await denied(U.T, `insert into service_logs(vehicle_id, kind) values ('${veh.id}', 'mfk')`, 'Techniker (nur sehen) erfasst keinen Service');
await denied(U.D, `insert into service_logs(vehicle_id, kind) values ('${vehB.id}', 'service')`, 'Protokoll zu Fahrzeug einer fremden Firma');
await denied(U.D, `insert into service_logs(kind) values ('service')`, 'Eintrag ohne Fahrzeug oder Maschine');
const mach = await one(U.A, `insert into machines(name, interval_months) values ('Sprühgerät', 12) returning id`);
await denied(U.D, `insert into service_logs(machine_id, kind) values ('${mach.id}', 'pruefung')`, 'Ohne Maschinen-Recht kein Wartungseintrag');
await denied(U.A, `insert into service_logs(vehicle_id, machine_id, kind) values ('${veh.id}', '${mach.id}', 'service')`, 'Nicht Fahrzeug und Maschine zugleich');
ok((await rows(U.L, 'select * from service_logs')).length === 0, 'Lernende ohne Modul sieht kein Protokoll');
ok((await rows(U.B, 'select * from service_logs')).length === 0, 'Fremde Firma sieht kein Protokoll');
await denied(U.A, `update machines set interval_months = 0 where id = '${mach.id}'`, 'Wartungsintervall nur 1 bis 120 Monate');
await as(U.A, `delete from vehicles where id='${veh.id}'`);
ok((await rows(U.A, 'select * from service_logs where vehicle_id is not null')).length === 0, 'Fahrzeug gelöscht: Protokoll mitgelöscht');
// Mitarbeiterbereich: Personalverantwortliche laden für andere hoch
await db.exec(`insert into permissions(profile_id,module_key,can_edit) values ('${U.D}','mitarbeiterbereich',true)`);
await as(U.D, `insert into storage.objects(bucket_id,name) values ('files','${C1}/personal/${U.T}/b.pdf')`);
await as(U.D, `insert into documents(profile_id,kind,file_path,file_name,valid_until) values ('${U.T}','betreibung','${C1}/personal/${U.T}/b.pdf','b.pdf','2027-12-01')`);
ok((await rows(U.T, `select * from documents where kind='betreibung'`)).length === 1, 'Personalverantwortliche lädt Auszug für Mitarbeiter hoch, er sieht ihn');
ok((await rows(U.T, `select * from storage.objects where name = '${C1}/personal/${U.T}/b.pdf'`)).length === 1, 'Datei liegt im persönlichen Ordner der Person');
await denied(U.D, `insert into documents(profile_id,kind,file_path,file_name) values ('${U.B}','andere','x','x')`, 'Dokument für Person einer fremden Firma');
// Rechnung versendet und bezahlt
await as(U.A, `update invoices set status='versendet', sent_at='2026-12-04' where id='${inv.id}'`);
await as(U.A, `update invoices set status='bezahlt', paid_at='2026-12-20' where id='${inv.id}'`);
const paid = await one(U.A, `select status, sent_at::text, paid_at::text from invoices where id='${inv.id}'`);
ok(paid.status === 'bezahlt' && paid.sent_at === '2026-12-04' && paid.paid_at === '2026-12-20', 'Rechnung versendet und bezahlt mit Datum');
await denied(U.A, `update invoices set status='offen' where id='${inv.id}'`, 'Nur gültige Status');
// Gesperrt
await db.exec(`update companies set status='gesperrt' where id='${C1}'`);
ok((await rows(U.D, 'select * from customers')).length === 0 && (await rows(U.A, 'select * from jobs')).length === 0, 'Gesperrte Firma: keine Daten mehr');
console.log(fails ? `\n${fails} FEHLER` : '\nAlle Modul-Regeln bestanden.');
process.exit(fails ? 1 : 0);
