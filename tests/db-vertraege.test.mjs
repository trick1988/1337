// Prüft das Modul «Serviceverträge» (0014_vertraege.sql) gegen PGlite: Tabelle contracts, Rechte (sehen / bearbeiten, andere Firma),
// Prüfungen (Kunde, Einsatzort, Person, Laufzeit, Kündigung, Abrechnung), Einsätze und Rechnungen zum Vertrag
// (nie doppelt am gleichen Tag bzw. in der gleichen Periode), zugeteilte Person darf den Vertrag am Einsatz nicht ändern,
// Löschen des Vertrags lässt Einsätze und Rechnungen stehen.
// Start: node tests/db-vertraege.test.mjs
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
  '0008_loehne_lager.sql', '0009_fahrzeug_belege.sql', '0010_pauschalen.sql', '0011_mailversand.sql', '0012_offerte_gestalten.sql', '0013_anfragen.sql']) await db.exec(read(f));
await db.exec('grant usage on schema public to service_role;');

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
// A Admin · V Verträge bearbeiten (ohne Einsatzplanung) · R Verträge nur lesen · D Dispo (Verträge, Einsatzplanung, Buchhaltung bearbeiten)
// T Techniker (Einsatzplanung lesen, zugeteilt) · N ohne Verträge · X andere Firma
const A = id('a1'), V = id('e1'), R = id('e2'), D = id('e3'), T = id('e4'), N = id('e5'), X = id('91'), C1 = id('c1'), C2 = id('c2');
const K1 = id('b1'), K2 = id('b2'), KX = id('b9'), S1 = id('51'), S2 = id('52'), SX = id('59');
await db.exec(`
  insert into auth.users(id,email) values ('${A}','a'),('${V}','v'),('${R}','r'),('${D}','d'),('${T}','t'),('${N}','n'),('${X}','x');
  insert into companies(id,name,license_count) values ('${C1}','Firma 1',50),('${C2}','Firma 2',5);
  insert into company_modules(company_id,module_key) select c, key from modules, unnest(array['${C1}','${C2}']::uuid[]) c;
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${A}','${C1}','admin','Admin','a',true), ('${V}','${C1}','mitarbeiter','Verträge','v',true), ('${R}','${C1}','mitarbeiter','Nur lesen','r',true),
    ('${D}','${C1}','mitarbeiter','Dispo','d',true), ('${T}','${C1}','mitarbeiter','Techniker','t',true), ('${N}','${C1}','mitarbeiter','Ohne','n',true),
    ('${X}','${C2}','admin','Fremd','x',true);
  insert into permissions(profile_id,module_key,can_edit) values
    ('${D}','einsatzplanung',true), ('${D}','buchhaltung',true), ('${T}','einsatzplanung',false), ('${N}','einsatzplanung',true), ('${V}','kunden',false);
  insert into company_settings(company_id,email) values ('${C1}','info@firma1.ch'), ('${C2}','info@firma2.ch');
  insert into customers(id,company_id,name) values ('${K1}','${C1}','Bäckerei'), ('${K2}','${C1}','Hotel'), ('${KX}','${C2}','Fremdkunde');
  insert into sites(id,company_id,customer_id,name) values ('${S1}','${C1}','${K1}','Backstube'), ('${S2}','${C1}','${K2}','Hotel'), ('${SX}','${C2}','${KX}','Fremd');
`);
const mig = read('0014_vertraege.sql');
await db.exec(mig);
await db.exec(`insert into permissions(profile_id,module_key,can_edit) values ('${V}','vertraege',true), ('${R}','vertraege',false), ('${D}','vertraege',true), ('${T}','vertraege',false)`);
await db.exec(mig);
ok(true, 'Migration 0014 läuft ohne Fehler, auch zweimal');
ok((await db.query(`select count(*)::int n from company_modules where module_key='vertraege'`)).rows[0].n === 2, 'Bestehende Firmen erhalten das Modul «Serviceverträge»');

async function as(uid, q, role = 'authenticated') {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const rows = async (uid, q) => (await as(uid, q)).rows;
async function denied(uid, q, m, re, role) {
  try { const r = await as(uid, q, role); ok(r.affectedRows === 0 && !re, m + ' (keine Zeile betroffen)'); }
  catch (e) { ok(!re || re.test(e.message), m + ': ' + e.message.slice(0, 100)); }
}
const q1 = async (q) => (await db.query(q)).rows[0];
const con = (c) => q1(`select * from contracts where id='${c}'`);
const iso = (d) => d instanceof Date ? d.toISOString().slice(0, 10) : d;

// ---------- Verträge erfassen und sehen ----------
const V1 = id('201'), V2 = id('202'), V3 = id('203');
await as(V, `insert into contracts(id,customer_id,site_id,title,start_date,end_date,visit_every,visit_unit,next_visit,assignee_id,bill_every,price,bill_text,notes)
  values ('${V1}','${K1}','${S1}','  Monitoring   HACCP ','2027-01-01','2027-12-31',6,'woche','2027-01-11','${T}','quartal',480,'  Monitoring  Köderboxen ','  ')`);
let c = await con(V1);
ok(c.company_id === C1 && c.created_by === V && c.status === 'aktiv' && c.title === 'Monitoring HACCP' && c.bill_text === 'Monitoring Köderboxen' && c.notes === null,
  'Verträge bearbeiten: erfasst einen Vertrag (Firma, erfasst von, Texte bereinigt)');
ok(iso(c.next_bill) === '2027-01-01', 'Erste Rechnung ohne Angabe: ab Vertragsbeginn');
ok(c.renew_months === 12 && c.notice_months === 3 && c.visit_time === '08:00' && c.visit_minutes === 60, 'Standard: Verlängerung 12 Monate, Kündigungsfrist 3 Monate, 08:00, 60 Minuten');
ok((await rows(R, `select id from contracts`)).length === 1, 'Nur lesen: sieht die Verträge');
ok((await rows(R, `select id from customers`)).length === 2 && (await rows(R, `select id from sites`)).length === 2, 'Nur Verträge: sieht Kunden und Einsatzorte der eigenen Firma');
ok((await rows(id('e6'), `select id from customers`)).length === 0, 'Unbekannte Person: sieht keine Kunden');
await denied(R, `insert into contracts(customer_id,title) values ('${K1}','Neu')`, 'Nur lesen: darf keinen Vertrag erfassen');
await denied(R, `update contracts set price=1 where id='${V1}'`, 'Nur lesen: darf den Preis nicht ändern');
await denied(R, `delete from contracts where id='${V1}'`, 'Nur lesen: darf nicht löschen');
ok((await rows(N, `select id from contracts`)).length === 0, 'Ohne Modul «Serviceverträge»: sieht keine Verträge');
await denied(N, `insert into contracts(customer_id,title) values ('${K1}','Neu')`, 'Ohne Modul «Serviceverträge»: darf keine erfassen');
ok((await rows(X, `select id from contracts`)).length === 0, 'Andere Firma: sieht keine Verträge');
await denied(X, `update contracts set price=1 where id='${V1}'`, 'Andere Firma: darf nichts ändern');
await denied(X, `insert into contracts(company_id,customer_id,title) values ('${C1}','${K1}','Fremd')`, 'Andere Firma: darf keinen Vertrag in fremde Firma schreiben');
await denied(X, `insert into contracts(customer_id,title) values ('${K1}','Fremd')`, 'Andere Firma: Kunde einer anderen Firma wird abgelehnt', /Kunde nicht gefunden/);
await denied(V, `insert into contracts(customer_id,title) values ('${KX}','Fremd')`, 'Kunde einer anderen Firma', /Kunde nicht gefunden/);
await denied(V, `insert into contracts(customer_id,site_id,title) values ('${K1}','${S2}','Falscher Ort')`, 'Einsatzort eines anderen Kunden', /Einsatzort gehört nicht/);
await denied(V, `insert into contracts(customer_id,site_id,title) values ('${K1}','${SX}','Fremder Ort')`, 'Einsatzort einer anderen Firma', /Einsatzort gehört nicht/);
await denied(V, `insert into contracts(customer_id,title,assignee_id) values ('${K1}','Fremde Person','${X}')`, 'Person einer anderen Firma', /Mitarbeiter nicht gefunden/);
await denied(V, `insert into contracts(customer_id,title) values ('${K1}','   ')`, 'Vertrag ohne Titel', /check/i);
await denied(V, `insert into contracts(customer_id,title,start_date,end_date) values ('${K1}','Rückwärts','2027-05-01','2027-01-01')`, 'Ende vor Beginn', /Ende liegt vor dem Beginn/);
await denied(V, `insert into contracts(customer_id,title,start_date,next_visit) values ('${K1}','Zu früh','2027-05-01','2027-04-01')`, 'Einsatz vor Vertragsbeginn', /vor dem Vertragsbeginn/);
await denied(V, `insert into contracts(customer_id,title,start_date,next_bill) values ('${K1}','Zu früh','2027-05-01','2027-04-01')`, 'Rechnung vor Vertragsbeginn', /vor dem Vertragsbeginn/);
await denied(V, `insert into contracts(customer_id,title,bill_every) values ('${K1}','Falsch','woche')`, 'Unbekannte Abrechnung', /check/i);
await denied(V, `insert into contracts(customer_id,title,price) values ('${K1}','Minus',-5)`, 'Negativer Preis', /check/i);
await denied(V, `insert into contracts(customer_id,title,visit_every) values ('${K1}','Nie',0)`, 'Intervall 0', /check/i);
await denied(V, `insert into contracts(customer_id,title,visit_time) values ('${K1}','Uhrzeit','25:00')`, 'Ungültige Uhrzeit', /check/i);
await denied(V, `insert into contracts(customer_id,title,status) values ('${K1}','Gekündigt ohne Datum','gekuendigt')`, 'Gekündigt ohne Enddatum', /auf wann der Vertrag endet/);

// Abrechnung pro Einsatz oder «keine»: keine Periode
await as(V, `insert into contracts(id,customer_id,site_id,title,bill_every,price,next_bill,start_date) values ('${V2}','${K2}','${S2}','Tauben','einsatz',180,'2027-03-01','2027-01-01')`);
ok((await con(V2)).next_bill === null, 'Abrechnung pro Einsatz: keine nächste Periode');
await as(V, `insert into contracts(id,customer_id,title,bill_every,start_date) values ('${V3}','${K2}','Nach Aufwand','keine','2027-01-01')`);

// Ändern: Firma, erfasst von und Datum bleiben
await as(V, `update contracts set company_id='${C2}', created_by='${A}', created_at='2000-01-01', price=500 where id='${V1}'`);
c = await con(V1);
ok(c.company_id === C1 && c.created_by === V && new Date(c.created_at).getFullYear() > 2000 && Number(c.price) === 500, 'Ändern: Firma, erfasst von und Datum bleiben, Preis neu');
// Kündigen
await as(V, `update contracts set status='gekuendigt', cancel_date='2027-12-31' where id='${V1}'`);
ok(iso((await con(V1)).cancel_date) === '2027-12-31', 'Kündigen mit Vertragsende');
await as(V, `update contracts set status='aktiv' where id='${V1}'`);
ok((await con(V1)).cancel_date === null, 'Wieder aktiv: Vertragsende wird geleert');
await denied(V, `update contracts set status='gekuendigt', cancel_date='2026-01-01' where id='${V1}'`, 'Vertragsende vor Beginn', /vor dem Beginn/);

// ---------- Einsätze zum Vertrag ----------
const J1 = id('301'), J2 = id('302'), J3 = id('303');
await denied(V, `insert into jobs(title,customer_id,date,contract_id) values ('Kontrolle','${K1}','2027-01-11','${V1}')`, 'Verträge ohne Einsatzplanung: darf keinen Einsatz planen');
await as(D, `insert into jobs(id,title,customer_id,site_id,date,assignee_id,billing,contract_id) values ('${J1}','Kontrolle','${K1}','${S1}','2027-01-11','${T}','ohne','${V1}')`);
ok((await q1(`select contract_id from jobs where id='${J1}'`)).contract_id === V1, 'Dispo plant einen Einsatz aus dem Vertrag');
await denied(D, `insert into jobs(title,customer_id,date,contract_id) values ('Doppelt','${K1}','2027-01-11','${V1}')`, 'Gleicher Vertrag am gleichen Tag: nur einmal', /duplicate|unique|eindeutig/i);
await as(D, `insert into jobs(id,title,customer_id,date,contract_id) values ('${J2}','Kontrolle','${K1}','2027-02-22','${V1}')`);
await denied(X, `insert into jobs(title,date,contract_id) values ('Fremd','2027-02-01','${V1}')`, 'Andere Firma: Vertrag am eigenen Einsatz', /Vertrag nicht gefunden/);
await as(N, `insert into jobs(id,title,date) values ('${J3}','Ohne Vertrag','2027-02-01')`);
await denied(N, `update jobs set contract_id='${V1}' where id='${J3}'`, 'Ohne Modul «Serviceverträge»: darf keinen Vertrag verknüpfen', /Vertrag nicht gefunden/);
await as(N, `update jobs set notes='Andere Notiz' where id='${J2}'`);
ok((await q1(`select notes from jobs where id='${J2}'`)).notes === 'Andere Notiz', 'Ohne Modul «Serviceverträge»: Einsatz mit Vertrag sonst bearbeiten (Vertrag bleibt)');
// Techniker: Status ja, Vertrag nein
await as(T, `update jobs set status='erledigt', report='Alles gut' where id='${J1}'`);
ok((await q1(`select status from jobs where id='${J1}'`)).status === 'erledigt', 'Techniker meldet den Einsatz erledigt');
await denied(T, `update jobs set contract_id=null where id='${J1}'`, 'Techniker: darf den Vertrag am Einsatz nicht entfernen', /Nur Status und Rapport/);
await denied(T, `update jobs set date='2027-01-12' where id='${J1}'`, 'Techniker: darf das Datum nicht ändern', /Nur Status und Rapport/);

// ---------- Rechnungen zum Vertrag ----------
const I1 = id('401'), I2 = id('402');
await as(D, `insert into invoices(id,kind,number,customer_id,date,lines,contract_id,contract_period) values
  ('${I1}','rechnung','R-2027-001','${K1}','2027-01-01','[{"text":"Monitoring 1. Quartal 2027","qty":1,"unit":"Pauschal","price":500}]','${V1}','2027-01-01')`);
ok(iso((await q1(`select contract_period from invoices where id='${I1}'`)).contract_period) === '2027-01-01', 'Buchhaltung erstellt die Abo-Rechnung zur Periode');
await denied(D, `insert into invoices(kind,number,customer_id,date,contract_id,contract_period) values ('rechnung','R-2027-002','${K1}','2027-01-02','${V1}','2027-01-01')`,
  'Gleiche Periode: nie doppelt verrechnet', /duplicate|unique|eindeutig/i);
await denied(D, `insert into invoices(kind,number,customer_id,date,contract_id) values ('offerte','O-2027-001','${K1}','2027-01-02','${V1}')`, 'Offerte gehört nicht zu einem Vertrag', /Nur Rechnungen/);
await denied(X, `insert into invoices(kind,number,date,contract_id,contract_period) values ('rechnung','R-1','2027-01-02','${V1}','2027-04-01')`, 'Andere Firma: fremder Vertrag', /Vertrag nicht gefunden/);
await as(D, `insert into invoices(id,kind,number,customer_id,date,contract_period) values ('${I2}','rechnung','R-2027-003','${K1}','2027-01-02','2027-04-01')`);
ok((await q1(`select contract_period from invoices where id='${I2}'`)).contract_period === null, 'Periode ohne Vertrag wird geleert');

// ---------- Kunde löschen / Vertrag löschen ----------
await as(V, `delete from contracts where id='${V1}'`);
ok(!(await con(V1)), 'Verträge bearbeiten (ohne Einsatzplanung): löscht den Vertrag mit geplanten Einsätzen');
const j = await q1(`select contract_id from jobs where id='${J1}'`), inv = await q1(`select contract_id, contract_period from invoices where id='${I1}'`);
ok(j && j.contract_id === null && inv && inv.contract_id === null && inv.contract_period === null, 'Einsätze und Rechnungen bleiben, ohne Vertrag');
await db.exec(`delete from customers where id='${K2}'`);
ok(!(await con(V2)) && !(await con(V3)), 'Kunde gelöscht: seine Verträge auch');

console.log(fails ? `\n${fails} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen bestanden');
process.exit(fails ? 1 : 0);
