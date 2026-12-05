// Prüft Löhne und Lager-Schreibweisen (0008_loehne_lager.sql) gegen PGlite: wer Lohnangaben, Ferien, Überstunden und
// Lohnabrechnungen sieht und ändert, Summen aus den Zeilen, Freigabe, Rechnung → verrechnende Person, gelernte Schreibweisen.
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
for (const f of ['0001_grundgeruest.sql', '0002_module.sql', '0003_personalplanung.sql', '0004_firmenlogo.sql', '0005_karte_takt.sql', '0006_team.sql', '0007_monitoring_artikel_fotos.sql']) await db.exec(read(f));

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
const A = id('a1'), B = id('b1'), T = id('d1'), E = id('e1'), L = id('e2'), X = id('91'), C1 = id('c1'), C2 = id('c2');
const J = id('f1'), R0 = id('f2'), S1 = id('5a'), S2 = id('5b');
await db.exec(`
  insert into auth.users(id,email) values ('${A}','a'),('${B}','b'),('${T}','t'),('${E}','e'),('${L}','l'),('${X}','x');
  insert into companies(id,name,license_count) values ('${C1}','Firma 1',50),('${C2}','Firma 2',5);
  insert into company_modules(company_id,module_key) select c, key from modules, unnest(array['${C1}','${C2}']::uuid[]) c;
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${A}','${C1}','admin','Admin','a',true), ('${B}','${C1}','mitarbeiter','Lohnbüro','b',true), ('${T}','${C1}','mitarbeiter','Ohne Buchhaltung','t',true),
    ('${E}','${C1}','mitarbeiter','Marco','e',true), ('${L}','${C1}','mitarbeiter','Lena','l',true), ('${X}','${C2}','admin','Fremd','x',true);
  insert into permissions(profile_id,module_key,can_edit) values ('${B}','buchhaltung',false), ('${E}','mitarbeiterbereich',false), ('${E}','zeiterfassung',false),
    ('${E}','lager',true), ('${L}','lager',false), ('${L}','zeiterfassung',false);
  insert into jobs(id,company_id,title,date,start_time,end_time,assignee_id) values ('${J}','${C1}','Kontrolle Bäckerei','2026-11-03','08:00','09:00','${E}');
  insert into invoices(id,company_id,kind,number,job_id,status,lines) values ('${R0}','${C1}','rechnung','R-2026-001','${J}','bezahlt','[{"text":"x","qty":1,"unit":"Stk.","price":100}]');
  insert into time_entries(company_id,profile_id,date,start_time,end_time) values ('${C1}','${E}','2026-11-03','08:00','12:00'), ('${C1}','${L}','2026-11-03','08:00','12:00');
  insert into stock_items(id,company_id,name,unit) values ('${S1}','${C1}','Köderblock 300 g','Stk.'), ('${S2}','${C2}','Fremder Artikel','Stk.');
`);
await db.exec(read('0008_loehne_lager.sql'));
await db.exec(read('0008_loehne_lager.sql'));
ok(true, 'Migration 0008 läuft ohne Fehler, auch zweimal');
await db.exec(`update profiles set payroll = true where id in ('${B}','${T}')`);

async function as(uid, q) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const rows = async (uid, q) => (await as(uid, q)).rows;
async function denied(uid, q, m, re) {
  try { const r = await as(uid, q); ok(r.affectedRows === 0 && !re, m + ' (keine Zeile betroffen)'); }
  catch (e) { ok(!re || re.test(e.message), m + ': ' + e.message.slice(0, 90)); }
}

// ---------- Wer verwaltet Löhne ----------
ok((await rows(A, `select can_payroll() v`))[0].v === true, 'Admin verwaltet Löhne');
ok((await rows(B, `select can_payroll() v`))[0].v === true, 'Vom Admin berechtigte Person (mit Buchhaltung) verwaltet Löhne');
ok((await rows(T, `select can_payroll() v`))[0].v === false, 'Berechtigung ohne Zugriff auf die Buchhaltung reicht nicht');
ok((await rows(E, `select can_payroll() v`))[0].v === false, 'Normale Mitarbeitende verwalten keine Löhne');
await as(E, `update profiles set payroll = true where id = '${E}'`);
ok((await db.query(`select payroll from profiles where id='${E}'`)).rows[0].payroll === false, 'Mitarbeitende können sich das Recht nicht selbst geben');
await as(A, `update profiles set payroll = true where id = '${L}'`);
ok((await db.query(`select payroll from profiles where id='${L}'`)).rows[0].payroll === true, 'Admin vergibt das Recht «Löhne verwalten»');
await db.exec(`update profiles set payroll = false where id = '${L}'`);

// ---------- Lohnangaben ----------
const ps = (await rows(A, `insert into pay_settings(profile_id,pay_type,monthly_salary,commission,comm_threshold,comm_rate,comm_basis,comm_interval,ahv_no,iban)
  values ('${E}','monat',5200,true,20000,15,'rechnung',2,'756.1234.5678.97',' ch93 0076 2011 6238 5295 7 ') returning *`))[0];
ok(ps.company_id === C1 && ps.iban === 'CH9300762011623852957' && new Date(ps.comm_start).getUTCDate() === 1, 'Admin erfasst Lohnangaben mit Provision; IBAN bereinigt, Start am Monatsersten');
ok((await rows(B, `select monthly_salary from pay_settings where profile_id='${E}'`)).length === 1, 'Lohnbüro sieht die Lohnangaben');
await as(B, `update pay_settings set monthly_salary = 5400, company_id = '${C2}' where profile_id='${E}'`);
const ps2 = (await db.query(`select monthly_salary, company_id from pay_settings where profile_id='${E}'`)).rows[0];
ok(Number(ps2.monthly_salary) === 5400 && ps2.company_id === C1, 'Lohnbüro ändert den Lohn; die Firma bleibt fest');
ok((await rows(E, `select monthly_salary from pay_settings`)).length === 1, 'Person sieht die eigenen Lohnangaben');
ok((await rows(L, `select * from pay_settings`)).length === 0, 'Kolleg/innen sehen fremde Lohnangaben nicht');
ok((await rows(T, `select * from pay_settings`)).length === 0, 'Ohne Buchhaltung: keine Lohnangaben');
ok((await rows(X, `select * from pay_settings`)).length === 0, 'Andere Firma sieht nichts');
await denied(E, `update pay_settings set monthly_salary = 9999 where profile_id='${E}'`, 'Person erhöht den eigenen Lohn nicht');
ok(Number((await db.query(`select monthly_salary from pay_settings where profile_id='${E}'`)).rows[0].monthly_salary) === 5400, 'Lohn unverändert');
await denied(E, `insert into pay_settings(profile_id) values ('${L}')`, 'Mitarbeitende legen keine Lohnangaben an', /row-level security/);
await denied(A, `insert into pay_settings(profile_id) values ('${X}')`, 'Lohnangaben für Person einer anderen Firma abgelehnt', /gehört nicht zur Firma/);
await denied(A, `insert into pay_settings(profile_id,ahv_no) values ('${L}','123')`, 'Ungültige AHV-Nummer abgelehnt', /ahv_no|check/);
await denied(A, `insert into pay_settings(profile_id,comm_start) values ('${L}','2026-11-15')`, 'Provisionsstart nicht am Monatsersten abgelehnt', /check/);
await denied(A, `insert into pay_settings(profile_id,comm_interval) values ('${L}',5)`, 'Unbekannter Auszahlungsrhythmus abgelehnt', /check/);
await denied(A, `insert into pay_settings(profile_id) values ('${E}')`, 'Pro Person nur eine Lohnangabe', /unique|duplicate/);

// ---------- Abzüge der Firma ----------
const pc = (await rows(B, `insert into pay_company(nbu_pct) values (1.2) returning *`))[0];
ok(Number(pc.ahv_pct) === 5.3 && Number(pc.alv_pct) === 1.1 && Number(pc.nbu_pct) === 1.2, 'Abzüge: AHV/IV/EO 5.3 %, ALV 1.1 % als Vorgabe, NBU eingestellt');
ok((await rows(E, `select * from pay_company`)).length === 0, 'Mitarbeitende sehen die Abzüge der Firma nicht');
await denied(B, `insert into pay_company(ahv_pct) values (5)`, 'Pro Firma nur eine Zeile', /unique|duplicate/);

// ---------- Ferien und Überstunden ----------
const fe = (await rows(B, `insert into leave_entries(profile_id,kind,date,amount,note) values ('${E}','ferien','2026-11-09',1,'Brückentag') returning *`))[0];
ok(String(fe.date_to) === String(fe.date), 'Ferientag ohne Enddatum: gilt für den einen Tag');
await rows(B, `insert into leave_entries(profile_id,kind,date,amount) values ('${E}','ueberstunden','2026-11-30',-3.5), ('${E}','ferien_korrektur','2026-01-01',2)`);
ok((await rows(E, `select kind from leave_entries order by date`)).length === 3, 'Person sieht eigene Ferien und Überstunden');
ok((await rows(L, `select * from leave_entries`)).length === 0, 'Kolleg/innen sehen sie nicht');
await denied(E, `insert into leave_entries(profile_id,kind,date,amount) values ('${E}','ueberstunden','2026-11-30',50)`, 'Person trägt sich selbst keine Überstunden ein', /row-level security/);
await denied(B, `insert into leave_entries(profile_id,kind,date,amount) values ('${E}','ferien','2026-11-10',-1)`, 'Negative Ferientage abgelehnt', /check/);
await denied(B, `insert into leave_entries(profile_id,kind,date,date_to,amount) values ('${E}','ferien','2026-11-10','2026-11-01',1)`, 'Enddatum vor Beginn abgelehnt', /check/);
await denied(B, `insert into leave_entries(profile_id,kind,date,amount) values ('${E}','ueberstunden','2026-11-10',0)`, 'Null Stunden abgelehnt', /check/);

// ---------- Arbeitszeiten für den Stundenlohn ----------
ok((await rows(B, `select profile_id from time_entries`)).length === 2, 'Lohnbüro liest die Arbeitszeiten aller (für den Stundenlohn)');
ok((await rows(T, `select profile_id from time_entries`)).length === 0, 'Ohne Buchhaltung nicht');
await denied(B, `delete from time_entries where profile_id='${E}'`, 'Lohnbüro ändert keine Arbeitszeiten');
ok(Number((await db.query(`select count(*) n from time_entries`)).rows[0].n) === 2, 'Arbeitszeiten unverändert');

// ---------- Lohnabrechnungen ----------
const lines = JSON.stringify([{ text: 'Monatslohn', kind: 'lohn', amount: 5400, auto: true }, { text: 'Provision', kind: 'lohn', amount: 600 },
  { text: 'AHV/IV/EO', kind: 'abzug', base: 6000, rate: 5.3, amount: 318 }, { text: 'Spesen', kind: 'spesen', amount: 80 }]);
const slip = (await rows(B, `insert into payslips(profile_id,month,lines,gross,net,status) values ('${E}','2026-11-01','${lines}',1,99999,'entwurf') returning *`))[0];
ok(Number(slip.gross) === 6000 && Number(slip.deductions) === 318 && Number(slip.net) === 5762 && slip.released_at === null, 'Summen kommen immer aus den Zeilen (Brutto 6’000, Netto 5’762)');
ok((await rows(E, `select * from payslips`)).length === 0, 'Entwurf: Person sieht die Abrechnung noch nicht');
await as(B, `update payslips set status = 'freigegeben' where id = '${slip.id}'`);
const rel = await rows(E, `select status, released_at, net from payslips`);
ok(rel.length === 1 && rel[0].status === 'freigegeben' && rel[0].released_at && Number(rel[0].net) === 5762, 'Nach der Freigabe sieht die Person ihre Lohnabrechnung');
ok((await rows(L, `select * from payslips`)).length === 0, 'Kolleg/innen sehen fremde Abrechnungen nicht');
ok((await rows(X, `select * from payslips`)).length === 0, 'Andere Firma sieht nichts');
await denied(E, `update payslips set lines = '[]' where id = '${slip.id}'`, 'Person ändert die eigene Abrechnung nicht');
await denied(E, `delete from payslips where id = '${slip.id}'`, 'Person löscht die eigene Abrechnung nicht');
await as(B, `update payslips set month = '2026-12-01', profile_id = '${L}' where id = '${slip.id}'`);
const fixed = (await db.query(`select month::text m, profile_id from payslips where id='${slip.id}'`)).rows[0];
ok(fixed.m === '2026-11-01' && fixed.profile_id === E, 'Monat und Person einer Abrechnung bleiben fest');
await denied(B, `insert into payslips(profile_id,month) values ('${E}','2026-11-01')`, 'Pro Person und Monat nur eine Abrechnung', /unique|duplicate/);
await denied(B, `insert into payslips(profile_id,month) values ('${E}','2026-10-15')`, 'Monat muss der Monatserste sein', /check/);
await denied(B, `insert into payslips(profile_id,month,lines) values ('${E}','2026-10-01','[{"text":"x","kind":"geschenk","amount":5}]')`, 'Unbekannte Zeilenart abgelehnt', /Lohnzeile/);
await denied(B, `insert into payslips(profile_id,month,lines) values ('${E}','2026-10-01','[{"text":"x","kind":"lohn","amount":"5"}]')`, 'Betrag als Text abgelehnt', /Lohnzeile/);
await denied(B, `insert into payslips(profile_id,month,lines) values ('${E}','2026-10-01','{"a":1}')`, 'Zeilen müssen eine Liste sein', /Lohnzeilen/);
await denied(B, `insert into payslips(profile_id,month) values ('${X}','2026-10-01')`, 'Abrechnung für Person einer anderen Firma abgelehnt', /gehört nicht zur Firma/);
await as(B, `update payslips set status = 'entwurf' where id = '${slip.id}'`);
ok((await rows(E, `select * from payslips`)).length === 0 && (await db.query(`select released_at from payslips where id='${slip.id}'`)).rows[0].released_at === null, 'Freigabe zurückgenommen: wieder unsichtbar für die Person');
await db.exec(`update companies set status = 'gesperrt' where id = '${C1}'`);
ok((await rows(B, `select * from payslips`)).length === 0 && (await rows(A, `select can_payroll() v`))[0].v === false, 'Gesperrte Firma: keine Lohndaten');
await db.exec(`update companies set status = 'aktiv' where id = '${C1}'`);

// ---------- Rechnungen: verrechnende Person ----------
ok((await db.query(`select seller_id from invoices where id='${R0}'`)).rows[0].seller_id === E, 'Bestehende Rechnung aus einem Auftrag: verantwortliche Person nachgetragen');
const inv2 = (await rows(A, `insert into invoices(kind,number,job_id,lines) values ('rechnung','R-2026-002','${J}','[]') returning seller_id`))[0];
ok(inv2.seller_id === E, 'Neue Rechnung aus einem Auftrag: verantwortliche Person verrechnet');
ok((await rows(A, `insert into invoices(kind,number,lines,seller_id) values ('rechnung','R-2026-003','[]','${L}') returning seller_id`))[0].seller_id === L, 'Von Hand gewählte Person');
await denied(A, `insert into invoices(kind,number,lines,seller_id) values ('rechnung','R-2026-004','[]','${X}')`, 'Person einer anderen Firma abgelehnt', /gehört nicht zur Firma/);
await db.exec(`delete from profiles where id = '${L}'`);
ok((await db.query(`select seller_id from invoices where number='R-2026-003'`)).rows[0].seller_id === null, 'Person gelöscht: Rechnung bleibt, ohne Person');

// ---------- Lager: gelernte Schreibweisen ----------
const al = (await rows(E, `insert into stock_aliases(item_id, alias) values ('${S1}', '  Köderbl. Brodi 300G ') returning alias, company_id`))[0];
ok(al.alias === 'köderbl. brodi 300g' && al.company_id === C1, 'Lager «bearbeiten» speichert eine Schreibweise (klein, ohne Leerzeichen am Rand)');
await denied(E, `insert into stock_aliases(item_id, alias) values ('${S1}', 'köderbl. brodi 300g')`, 'Gleiche Schreibweise nur einmal pro Firma', /unique|duplicate/);
await denied(E, `insert into stock_aliases(item_id, alias) values ('${S2}', 'fremd')`, 'Schreibweise für Artikel einer anderen Firma abgelehnt', /Artikel nicht gefunden/);
ok((await rows(B, `select * from stock_aliases`)).length === 0, 'Ohne Lager: keine Schreibweisen');
ok((await rows(X, `select * from stock_aliases`)).length === 0, 'Andere Firma sieht keine Schreibweisen');
await db.exec(`delete from stock_items where id='${S1}'`);
ok(Number((await db.query(`select count(*) n from stock_aliases`)).rows[0].n) === 0, 'Artikel gelöscht: Schreibweisen weg');

// ---------- Person oder Firma löschen ----------
await db.exec(`delete from profiles where id = '${E}'`);
ok(Number((await db.query(`select (select count(*) from pay_settings) + (select count(*) from payslips) + (select count(*) from leave_entries) n`)).rows[0].n) === 0, 'Person gelöscht: Lohnangaben, Abrechnungen, Ferien weg');
await db.exec(`delete from companies where id = '${C1}'`);
ok(Number((await db.query(`select count(*) n from pay_company`)).rows[0].n) === 0, 'Firma gelöscht: Abzüge weg');

console.log(fails ? `\n${fails} Fehler` : '\nAlles ok');
process.exit(fails ? 1 : 0);
