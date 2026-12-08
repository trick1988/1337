// Prüft Mahnwesen und Zahlungseingang (0016_mahnwesen.sql) gegen PGlite: Mahnstufe am Beleg nur über «dunnings»,
// Stufen aufsteigend nur für versendete Rechnungen, Daten und Gebühren geprüft, Verlauf (löschen = Stufe zurück),
// Zahlungen (Teilzahlungen, bezahlt samt Mahngebühren, wieder offen beim Löschen oder Umbuchen), gegen doppeltes Einlesen,
// Rechte wie die Buchhaltung, keine Rückkehr zum Entwurf mit Mahnungen oder Zahlungen; gelöschte Person, Kunde oder Auftrag
// hinterlässt keine verwaisten Verweise (zz_refs_gone).
// Start: node tests/db-mahnwesen.test.mjs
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
  '0008_loehne_lager.sql', '0009_fahrzeug_belege.sql', '0010_pauschalen.sql', '0011_mailversand.sql', '0012_offerte_gestalten.sql', '0013_anfragen.sql', '0014_vertraege.sql', '0015_cockpit.sql']) await db.exec(read(f));
await db.exec('grant usage on schema public to service_role;');

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
// A Admin · B Buchhaltung bearbeiten · L Buchhaltung nur lesen · N ohne Buchhaltung · X Admin andere Firma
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
  insert into permissions(profile_id,module_key,can_edit) values ('${B}','buchhaltung',true), ('${L}','buchhaltung',false);
  insert into company_settings(company_id,email,weekly_hours) values ('${C1}','info@firma1.ch',41), ('${C2}','info@firma2.ch',42);
  insert into pay_company(company_id,ahv_pct,alv_pct) values ('${C1}',5.3,1.1);
  insert into pay_settings(company_id,profile_id,monthly_salary,workload,bvg_amount) values ('${C1}','${B}',6000,80,250), ('${C1}','${L}',5000,100,0);
  insert into customers(id,company_id,name) values ('${K1}','${C1}','Bäckerei'), ('${K2}','${C1}','Hotel'), ('${K3}','${C1}','Ohne Bezug'), ('${KX}','${C2}','Fremdkunde');
  insert into jobs(id,company_id,title,customer_id,assignee_id,date,start_time,end_time,status) values
    ('${J1}','${C1}','Kontrolle','${K1}','${B}','2026-03-10','08:00','10:00','erledigt'),
    ('${J2}','${C1}','Alter Auftrag','${K2}','${L}','2025-11-20','09:00','10:00','erledigt'),
    ('${JX}','${C2}','Fremd','${KX}','${X}','2026-03-10','08:00','09:00','erledigt');
  insert into invoices(id,company_id,kind,number,customer_id,date,due_date,status,lines,vat_rate,paid_at) values
    ('${I1}','${C1}','rechnung','R-1','${K1}',current_date - 40,current_date - 10,'versendet','[{"text":"Arbeitszeit","qty":2,"unit":"Std.","price":100}]',0,null),
    ('${I2}','${C1}','rechnung','R-2','${K2}',current_date - 60,current_date - 30,'versendet','[{"text":"Pauschale","qty":1,"unit":"Pauschal","price":300}]',8.1,null),
    ('${I3}','${C1}','rechnung','R-3','${K2}',current_date,current_date + 30,'entwurf','[{"text":"x","qty":1,"unit":"Stk.","price":50}]',8.1,null),
    ('${I4}','${C1}','offerte','O-1','${K1}',current_date,null,'versendet','[{"text":"x","qty":1,"unit":"Stk.","price":50}]',8.1,null),
    ('${I5}','${C1}','rechnung','R-5','${K2}',current_date - 20,current_date - 5,'bezahlt','[{"text":"x","qty":1,"unit":"Stk.","price":80}]',0,current_date - 3),
    ('${IX}','${C2}','rechnung','R-1','${KX}',current_date - 40,current_date - 10,'versendet','[{"text":"x","qty":1,"unit":"Stk.","price":100}]',0,null);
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
const mig = read('0016_mahnwesen.sql');
await db.exec(mig);
await db.exec(mig);
ok(true, 'Migration 0016 läuft ohne Fehler, auch zweimal');

async function as(uid, q, role = 'authenticated') {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const rows = async (uid, q) => (await as(uid, q)).rows;
async function denied(uid, q, m, re, role) {
  try { const r = await as(uid, q, role); ok(r.affectedRows === 0 && !re, m + ' (keine Zeile betroffen)'); }
  catch (e) { ok(!re || re.test(e.message), m + ': ' + e.message.slice(0, 110)); }
}
const inv = async (i) => (await db.query(`select status, paid_at::text, dunning_level, dunning_due::text from invoices where id='${i}'`)).rows[0];
const day = async (n) => (await db.query(`select (current_date + ${n})::text d`)).rows[0].d;

// ---------- Einstellungen und Spalten ----------
const st = (await db.query(`select dun_days, dun_terms, dun_fee1, dun_fee2, dun_fee3 from company_settings where company_id='${C1}'`)).rows[0];
ok(st.dun_days === 5 && st.dun_terms === 10 && Number(st.dun_fee1) === 0 && Number(st.dun_fee2) === 20 && Number(st.dun_fee3) === 30, 'Einstellungen: 5 Tage, Frist 10 Tage, Gebühren 0 / 20 / 30');
await denied(A, `update company_settings set dun_days = 100 where company_id='${C1}'`, 'Mehr als 90 Tage bis zur Erinnerung abgelehnt', /cs_dunning/);
await denied(A, `update company_settings set dun_fee2 = 600 where company_id='${C1}'`, 'Gebühr über Fr. 500.– abgelehnt', /cs_dunning/);
await as(A, `update company_settings set dun_fee2 = 25 where company_id='${C1}'`);
ok(Number((await db.query(`select dun_fee2 from company_settings where company_id='${C1}'`)).rows[0].dun_fee2) === 25, 'Admin ändert die Gebühr der 1. Mahnung');
await as(A, `update company_settings set dun_fee2 = 20 where company_id='${C1}'`);
ok((await inv(I1)).dunning_level === 0 && (await inv(I1)).dunning_due === null, 'Bestehende Rechnungen: Stufe 0, keine Frist');
await as(B, `update invoices set dunning_level = 3, dunning_due = current_date where id='${I1}'`);
ok((await inv(I1)).dunning_level === 0, 'Stufe lässt sich am Beleg nicht direkt setzen');
const IN = id('f7');
await as(B, `insert into invoices(id,kind,number,customer_id,date,status,lines,vat_rate,dunning_level,dunning_due) values ('${IN}','rechnung','R-7','${K1}',current_date,'entwurf','[]',8.1,2,current_date)`);
ok((await inv(IN)).dunning_level === 0 && (await inv(IN)).dunning_due === null, 'Neuer Beleg beginnt bei Stufe 0');

// ---------- Mahnungen ----------
const D1 = id('d01'), D2 = id('d02'), D3 = id('d03');
await denied(L, `insert into dunnings(invoice_id,level,due_date) values ('${I1}',1,current_date + 10)`, 'Nur lesen: keine Mahnung', /row-level security/);
await denied(N, `insert into dunnings(invoice_id,level,due_date) values ('${I1}',1,current_date + 10)`, 'Ohne Buchhaltung: keine Mahnung', /row-level security/);
await denied(B, `insert into dunnings(company_id,invoice_id,level,due_date) values ('${C2}','${IX}',1,current_date + 10)`, 'Mahnung für eine andere Firma abgelehnt', /row-level security/);
await denied(B, `insert into dunnings(invoice_id,level,due_date) values ('${IX}',1,current_date + 10)`, 'Fremde Rechnung mahnen abgelehnt', /Rechnung nicht gefunden/);
await denied(B, `insert into dunnings(invoice_id,level,due_date) values ('${I3}',1,current_date + 10)`, 'Entwurf mahnen abgelehnt', /nur versendete, offene Rechnungen/);
await denied(B, `insert into dunnings(invoice_id,level,due_date) values ('${I5}',1,current_date + 10)`, 'Bezahlte Rechnung mahnen abgelehnt', /nur versendete, offene Rechnungen/);
await denied(B, `insert into dunnings(invoice_id,level,due_date) values ('${I4}',1,current_date + 10)`, 'Offerte mahnen abgelehnt', /nur versendete, offene Rechnungen/);
await denied(B, `insert into dunnings(invoice_id,level,date,due_date) values ('${I1}',1,current_date - 50,current_date)`, 'Datum vor dem Rechnungsdatum abgelehnt', /Datum der Mahnung/);
await denied(B, `insert into dunnings(invoice_id,level,date,due_date) values ('${I1}',1,current_date + 5,current_date + 10)`, 'Datum in der Zukunft abgelehnt', /Datum der Mahnung/);
await denied(B, `insert into dunnings(invoice_id,level,due_date) values ('${I1}',1,current_date - 1)`, 'Frist vor dem Datum abgelehnt', /check/);
await denied(B, `insert into dunnings(invoice_id,level,due_date) values ('${I1}',1,current_date + 120)`, 'Frist über 90 Tage abgelehnt', /check/);
await denied(B, `insert into dunnings(invoice_id,level,due_date,fee) values ('${I1}',1,current_date + 10,600)`, 'Gebühr über Fr. 500.– abgelehnt', /check/);
await as(B, `insert into dunnings(id,invoice_id,level,due_date,fee,created_by) values ('${D1}','${I1}',1,current_date + 10,0,'${A}')`);
let dn = (await db.query(`select * from dunnings where id='${D1}'`)).rows[0];
ok(dn.company_id === C1 && dn.created_by === B && dn.sent === 'pdf', 'Erinnerung: eigene Firma, erstellt von der Person, als PDF');
ok((await inv(I1)).dunning_level === 1 && (await inv(I1)).dunning_due === await day(10), 'Beleg: Stufe 1, Frist in 10 Tagen');
await denied(B, `insert into dunnings(invoice_id,level,due_date) values ('${I1}',1,current_date + 10)`, 'Dieselbe Stufe nochmals abgelehnt', /schon/);
await as(B, `insert into dunnings(id,invoice_id,level,due_date,fee) values ('${D2}','${I1}',2,current_date + 12,20)`);
ok((await inv(I1)).dunning_level === 2 && (await inv(I1)).dunning_due === await day(12), '1. Mahnung: Stufe 2, neue Frist');
await denied(B, `insert into dunnings(invoice_id,level,due_date) values ('${I1}',1,current_date + 10)`, 'Tiefere Stufe danach abgelehnt', /schon/);
await as(B, `update dunnings set fee = 0, level = 3, due_date = current_date + 50, sent = 'mail' where id='${D2}'`);
dn = (await db.query(`select * from dunnings where id='${D2}'`)).rows[0];
ok(Number(dn.fee) === 20 && dn.level === 2 && dn.sent === 'mail', 'Nachträglich nur «per E-Mail gesendet» änderbar');
ok((await rows(L, `select id from dunnings`)).length === 2, 'Nur lesen: sieht die Mahnungen');
ok((await rows(N, `select id from dunnings`)).length === 0 && (await rows(X, `select id from dunnings`)).length === 0, 'Ohne Buchhaltung und andere Firma: keine Mahnungen');
await denied(B, `update invoices set status = 'entwurf' where id='${I1}'`, 'Gemahnte Rechnung nicht zurück auf Entwurf', /schon gemahnt/);
await denied(L, `delete from dunnings where id='${D2}'`, 'Nur lesen: löscht keine Mahnung');
await as(B, `delete from dunnings where id='${D2}'`);
ok((await inv(I1)).dunning_level === 1 && (await inv(I1)).dunning_due === await day(10), 'Mahnung gelöscht: zurück auf Stufe 1 mit deren Frist');
await as(B, `insert into dunnings(id,invoice_id,level,due_date,fee) values ('${D2}','${I1}',2,current_date + 10,20)`);

// ---------- Zahlungen ----------
const P1 = id('cc01'), P2 = id('cc02'), P3 = id('cc03'), P4 = id('cc04'), P5 = id('cc05');
await denied(L, `insert into payments(invoice_id,date,amount) values ('${I1}',current_date,10)`, 'Nur lesen: keine Zahlung', /row-level security/);
await denied(N, `insert into payments(invoice_id,date,amount) values ('${I1}',current_date,10)`, 'Ohne Buchhaltung: keine Zahlung', /row-level security/);
await denied(B, `insert into payments(company_id,date,amount) values ('${C2}',current_date,10)`, 'Zahlung für eine andere Firma abgelehnt', /row-level security/);
await denied(B, `insert into payments(invoice_id,date,amount) values ('${IX}',current_date,10)`, 'Fremde Rechnung abgelehnt', /Rechnung nicht gefunden/);
await denied(B, `insert into payments(invoice_id,date,amount) values ('${I4}',current_date,10)`, 'Offerte abgelehnt', /Rechnung nicht gefunden/);
await denied(B, `insert into payments(invoice_id,date,amount) values ('${I3}',current_date,10)`, 'Entwurf abgelehnt', /nur versendeten Rechnungen/);
await denied(B, `insert into payments(invoice_id,date,amount,currency) values ('${I1}',current_date,10,'EUR')`, 'Euro auf eine Rechnung abgelehnt', /Franken/);
await denied(B, `insert into payments(invoice_id,date,amount) values ('${I1}',current_date + 5,10)`, 'Zahlungsdatum in der Zukunft abgelehnt', /Zukunft/);
await denied(B, `insert into payments(invoice_id,date,amount) values ('${I1}',current_date,0)`, 'Betrag 0 abgelehnt', /check/);
// R-1: 200.00 + Gebühr 20 = 220.00
await as(B, `insert into payments(id,invoice_id,date,amount,reference,debtor,message,source,created_by) values ('${P1}','${I1}',current_date - 2,150,' rf18 r1 ','  Muster   AG ','  Teil   zahlung ','camt','${A}')`);
let p = (await db.query(`select * from payments where id='${P1}'`)).rows[0];
ok(p.company_id === C1 && p.created_by === B && p.reference === 'RF18R1' && p.debtor === 'Muster AG' && p.message === 'Teil zahlung' && p.source === 'camt', 'Zahlung: eigene Firma, erfasst von der Person, Referenz und Texte bereinigt');
ok((await inv(I1)).status === 'versendet', 'Teilzahlung: Rechnung bleibt offen');
await denied(B, `update invoices set status = 'entwurf' where id='${I1}'`, 'Rechnung mit Zahlungen nicht zurück auf Entwurf', /schon Zahlungen/);
await as(B, `insert into payments(id,invoice_id,date,amount,source) values ('${P2}','${I1}',current_date - 1,50,'hand')`);
ok((await inv(I1)).status === 'versendet', '200 von 220 bezahlt (Mahngebühr fehlt): noch offen');
await as(B, `insert into payments(id,invoice_id,date,amount) values ('${P3}','${I1}',current_date,19.96)`);
let r1 = await inv(I1);
ok(r1.status === 'bezahlt' && r1.paid_at === await day(0), 'Bis auf 5 Rappen bezahlt: Rechnung bezahlt am Datum der letzten Zahlung');
await denied(B, `insert into dunnings(invoice_id,level,due_date) values ('${I1}',3,current_date + 10)`, 'Bezahlte Rechnung nicht weiter mahnen', /nur versendete/);
await as(B, `delete from payments where id='${P3}'`);
r1 = await inv(I1);
ok(r1.status === 'versendet' && r1.paid_at === null, 'Zahlung gelöscht: Rechnung wieder offen');
await as(B, `delete from dunnings where id='${D2}'`);
r1 = await inv(I1);
ok(r1.status === 'bezahlt' && r1.paid_at === await day(-1) && r1.dunning_level === 1, 'Mahngebühr weg (Mahnung gelöscht): 200 reichen, Rechnung bezahlt');
await as(B, `update payments set amount = 40, created_by = '${A}', source = 'camt' where id='${P2}'`);
r1 = await inv(I1);
p = (await db.query(`select * from payments where id='${P2}'`)).rows[0];
ok(r1.status === 'versendet' && p.created_by === B && p.source === 'hand', 'Betrag kleiner: wieder offen; «erfasst von» und Quelle fest');
// Zahlung einer anderen Rechnung zuordnen: R-2 = 324.30
await as(B, `insert into payments(id,invoice_id,date,amount) values ('${P4}','${I1}',current_date,324.30)`);
ok((await inv(I1)).status === 'bezahlt', 'Überzahlung: bezahlt');
await as(B, `update payments set invoice_id = '${I2}' where id='${P4}'`);
ok((await inv(I1)).status === 'versendet' && (await inv(I2)).status === 'bezahlt', 'Andere Rechnung zugeordnet: alte wieder offen, neue bezahlt');
await as(B, `update payments set invoice_id = null where id='${P4}'`);
ok((await inv(I2)).status === 'versendet', 'Zuordnung entfernt: Rechnung wieder offen');
// Bankschlüssel gegen doppeltes Einlesen
await as(B, `insert into payments(id,date,amount,currency,bank_key,source) values ('${P5}',current_date,99,'EUR','n|CH1|k1','camt')`);
ok((await db.query(`select invoice_id from payments where id='${P5}'`)).rows[0].invoice_id === null, 'Gutschrift ohne Rechnung (auch Euro) lässt sich speichern');
await denied(B, `insert into payments(date,amount,bank_key,source) values (current_date,99,'n|CH1|k1','camt')`, 'Dieselbe Gutschrift nicht zweimal', /payments_bank_key|duplicate/);
await as(X, `insert into payments(date,amount,bank_key,source) values (current_date,99,'n|CH1|k1','camt')`);
ok((await db.query(`select count(*)::int n from payments where bank_key='n|CH1|k1'`)).rows[0].n === 2, 'Derselbe Schlüssel bei einer anderen Firma erlaubt');
// Von Hand bezahlt (ohne Zahlungen) bleibt bezahlt
await as(B, `insert into payments(id,invoice_id,date,amount) values ('${id('cc06')}','${I5}',current_date,10)`);
ok((await inv(I5)).status === 'bezahlt' && (await inv(I5)).paid_at === await day(-3), 'Von Hand bezahlte Rechnung bleibt unverändert');
// Sichtbarkeit
ok((await rows(L, `select id from payments`)).length === 5, 'Nur lesen: sieht die 5 Zahlungen der Firma (eine gelöscht)');
ok((await rows(N, `select id from payments`)).length === 0, 'Ohne Buchhaltung: keine Zahlungen');
ok((await rows(X, `select id from payments`)).length === 1, 'Andere Firma: nur ihre eigene Zahlung');
await denied(null, `select id from payments`, 'Ohne Anmeldung: keine Zahlungen', /permission denied/, 'anon');
await denied(null, `select id from dunnings`, 'Ohne Anmeldung: keine Mahnungen', /permission denied/, 'anon');
await denied(B, `select public.invoice_payment_sync('${I1}', false)`, 'Hilfsfunktion nicht direkt aufrufbar', /permission denied/);
await denied(null, `select public.invoice_payment_sync('${I1}', false)`, 'Hilfsfunktion ohne Anmeldung gesperrt', /permission denied/, 'anon');
// Löschen der Rechnung (nur Entwurf in der App): Zahlungen bleiben ohne Rechnung, Mahnungen gehen mit
await db.exec(`delete from invoices where id='${I1}'`);
ok((await db.query(`select count(*)::int n from dunnings where invoice_id='${I1}'`)).rows[0].n === 0 && (await db.query(`select count(*)::int n from payments where id in ('${P1}','${P2}') and invoice_id is null`)).rows[0].n === 2, 'Rechnung gelöscht: Mahnungen weg, Zahlungen bleiben ohne Rechnung');

// Person gelöscht: «erfasst von» wird leer, kein Verweis auf eine gelöschte Person bleibt (auch nicht in älteren Tabellen,
// deren Schutzregel «erfasst von» sonst festhält); dasselbe für gelöschte Kunden, Aufträge, Rechnungen, Fahrzeuge usw.
const dangling = async () => (await db.query(`
  select c.conrelid::regclass::text || '.' || a.attname as col, c.confrelid::regclass::text as ref
  from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
  where c.contype = 'f' and c.confdeltype = 'n' and c.connamespace = 'public'::regnamespace`)).rows;
const gone = async () => { const out = [];
  for (const r of await dangling()) {
    const [t, col] = r.col.split('.');
    const n = (await db.query(`select count(*)::int n from ${t} x where x.${col} is not null and not exists (select 1 from ${r.ref} y where y.id = x.${col})`)).rows[0].n;
    if (n) out.push(`${r.col}=${n}`);
  }
  return out; };
await db.exec(`insert into expenses(company_id,date,category,supplier,amount,vat_rate,created_by) values ('${C1}',current_date,'beratung','Treuhand',100,8.1,'${B}')`).catch(() => undefined);
const byB = async () => (await db.query(`select (select count(*)::int from dunnings where created_by='${B}') d, (select count(*)::int from payments where created_by='${B}') p, (select count(*)::int from jobs where assignee_id='${B}') j`)).rows[0];
const before = await byB();
ok(before.p > 0 && before.j > 0, `Vorher: Beat hat Zahlungen und Aufträge (${JSON.stringify(before)})`);
await as(B, `update payments set created_by = null`);
ok((await byB()).p === before.p, 'Von Hand lässt sich «erfasst von» nicht leeren');
await db.exec(`delete from auth.users where id='${B}'`);
const after = await db.query(`select (select count(*)::int from dunnings where created_by is null) d, (select count(*)::int from payments where created_by is null) p`);
ok((await gone()).length === 0, `Person gelöscht: kein Verweis auf sie bleibt (${(await gone()).join(', ') || 'keiner'})`);
ok(after.rows[0].p >= before.p && (await db.query(`select count(*)::int n from payments`)).rows[0].n >= before.p, 'Zahlungen bleiben, «erfasst von» leer');
ok((await db.query(`select count(*)::int n from jobs where id='${J1}' and assignee_id is null`)).rows[0].n === 1, 'Auftrag bleibt, ohne zugewiesene Person');
await db.exec(`delete from customers where id='${K2}'`);
await db.exec(`delete from jobs where id='${J2}'`);
ok((await gone()).length === 0, `Kunde und Auftrag gelöscht: keine verwaisten Verweise (${(await gone()).join(', ') || 'keiner'})`);

console.log(fails ? `\n${fails} Prüfungen fehlgeschlagen` : '\nAlle Prüfungen zum Mahnwesen bestanden.');
process.exit(fails ? 1 : 0);
