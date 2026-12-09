// Prüft das Modul «Spesen» (0017_spesen.sql) gegen PGlite: Spesenreglement (Kilometeransatz, Beleg Pflicht, Höchstbeträge,
// Pauschalen), Erfassen nur für sich selbst mit Beleg aus dem eigenen Ordner, Kilometer und Pauschalen rechnet die Datenbank,
// Freigabe nur mit «Spesen bearbeiten» (eigene nur als Admin), Ablehnen mit Grund, Korrigieren = wieder offen, separat auszahlen,
// Lohnabrechnung: nur genehmigte Spesen der Person, Betrag aus den Spesen, mit der Freigabe «ausbezahlt», beim Entfernen oder
// Löschen wieder genehmigt; Rechte beim Lesen, Ändern und Löschen, Belegdateien, Cockpit (Spesen als eigene Kostenart, nicht
// doppelt bei den Löhnen) und gelöschte Aufträge, Kunden und Personen ohne verwaiste Verweise.
// Start: node tests/db-spesen.test.mjs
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
  '0016_mahnwesen.sql']) await db.exec(read(f));
await db.exec('grant usage on schema public to service_role;');

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
// A Admin · S Spesen bearbeiten (gibt frei) · E Spesen erfassen · P Löhne (ohne Spesen-Modul) · N ohne Spesen · X Admin andere Firma · T zweite Freigabe (wird gelöscht)
const A = id('a1'), S = id('e1'), E = id('e2'), P = id('e3'), N = id('e4'), T = id('e5'), X = id('91'), C1 = id('c1'), C2 = id('c2');
const K1 = id('b1'), K2 = id('b2'), KX = id('b9'), J1 = id('d1'), J2 = id('d2'), JX = id('d9');
await db.exec(`
  insert into auth.users(id,email) values ('${A}','a'),('${S}','s'),('${E}','e'),('${P}','p'),('${N}','n'),('${T}','t'),('${X}','x');
  insert into companies(id,name,license_count) values ('${C1}','Firma 1',50),('${C2}','Firma 2',5);
  insert into company_modules(company_id,module_key) select c, key from modules, unnest(array['${C1}','${C2}']::uuid[]) c;
  insert into profiles(id,company_id,role,full_name,email,active,payroll) values
    ('${A}','${C1}','admin','Anna Admin','a',true,false), ('${S}','${C1}','mitarbeiter','Sandra Spesen','s',true,false), ('${E}','${C1}','mitarbeiter','Emil Erfasst','e',true,false),
    ('${P}','${C1}','mitarbeiter','Paula Lohn','p',true,true), ('${N}','${C1}','mitarbeiter','Nico Ohne','n',true,false), ('${T}','${C1}','mitarbeiter','Tina Freigabe','t',true,false),
    ('${X}','${C2}','admin','Fremd','x',true,false);
  insert into permissions(profile_id,module_key,can_edit) values ('${P}','buchhaltung',true), ('${N}','zeiterfassung',false);
  insert into company_settings(company_id,email) values ('${C1}','info@firma1.ch'), ('${C2}','info@firma2.ch');
  insert into pay_company(company_id,ahv_pct,alv_pct) values ('${C1}',5.3,1.1);
  insert into pay_settings(company_id,profile_id,monthly_salary) values ('${C1}','${E}',5000);
  insert into customers(id,company_id,name) values ('${K1}','${C1}','Bäckerei'), ('${K2}','${C1}','Hotel'), ('${KX}','${C2}','Fremdkunde');
  insert into jobs(id,company_id,title,customer_id,assignee_id,date,start_time,end_time,status) values
    ('${J1}','${C1}','Kontrolle','${K1}','${E}',current_date,'08:00','10:00','erledigt'),
    ('${J2}','${C1}','Zweiter','${K2}','${E}',current_date,'10:00','11:00','erledigt'),
    ('${JX}','${C2}','Fremd','${KX}','${X}',current_date,'08:00','09:00','erledigt');
`);
const mig = read('0017_spesen.sql');
await db.exec(mig);
await db.exec(mig);
ok(true, 'Migration 0017 läuft ohne Fehler, auch zweimal');
// Rechte erst nach der Migration (das Modul gibt es vorher nicht)
await db.exec(`insert into permissions(profile_id,module_key,can_edit) values ('${S}','spesen',true), ('${E}','spesen',false), ('${T}','spesen',true);`);

async function as(uid, q, role = 'authenticated') {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const rows = async (uid, q) => (await as(uid, q)).rows;
async function denied(uid, q, m, re, role) {
  try { const r = await as(uid, q, role); ok(r.affectedRows === 0 && !re, m + ' (keine Zeile betroffen)'); }
  catch (e) { ok(!re || re.test(e.message), m + ': ' + e.message.slice(0, 110)); }
}
const claim = async (c) => (await db.query(`select status, amount::float8 amount, vat_rate::float8 vat, km::float8 km, km_rate::float8 km_rate, text, profile_id, decided_by, reason, payout,
  payslip_id, paid_at::text, customer_id, job_id from expense_claims where id='${c}'`)).rows[0];
const today = (await db.query(`select current_date::text d`)).rows[0].d;
const month1 = today.slice(0, 8) + '01';
const f = (who, n) => `${C1}/personal/${who}/${n}`;

// ---------- Modul und Reglement ----------
ok((await db.query(`select count(*)::int n from company_modules where module_key = 'spesen'`)).rows[0].n === 2, 'Alle Firmen haben das Modul «Spesen»');
const st = (await db.query(`select km_rate::float8 km_rate, exp_receipt_min::float8 m, exp_limits, exp_flats from company_settings where company_id='${C1}'`)).rows[0];
ok(st.km_rate === 0.7 && st.m === 0 && JSON.stringify(st.exp_limits) === '{}' && JSON.stringify(st.exp_flats) === '[]', 'Reglement: Fr. 0.70 pro km, Beleg immer Pflicht, keine Höchstbeträge und Pauschalen');
await denied(A, `update company_settings set km_rate = 6 where company_id='${C1}'`, 'Kilometeransatz über Fr. 5.– abgelehnt', /cs_km_rate/);
await denied(A, `update company_settings set exp_limits = '{"ferien": 10}' where company_id='${C1}'`, 'Höchstbetrag für unbekannte Kategorie abgelehnt', /cs_exp_limits/);
await denied(A, `update company_settings set exp_limits = '{"verpflegung": "viel"}' where company_id='${C1}'`, 'Höchstbetrag ohne Zahl abgelehnt', /cs_exp_limits/);
await denied(A, `update company_settings set exp_flats = '[{"label":"Znüni","amount":5},{"label":"znüni ","amount":6}]' where company_id='${C1}'`, 'Doppelte Pauschale abgelehnt', /cs_exp_flats/);
await denied(A, `update company_settings set exp_flats = '[{"label":"Teuer","amount":2000}]' where company_id='${C1}'`, 'Pauschale über Fr. 1000.– abgelehnt', /cs_exp_flats/);
await denied(A, `update company_settings set exp_flats = '[{"label":"","amount":5}]' where company_id='${C1}'`, 'Pauschale ohne Namen abgelehnt', /cs_exp_flats/);
await denied(S, `update company_settings set km_rate = 1 where company_id='${C1}'`, 'Reglement ändert nur der Admin');
await as(A, `update company_settings set exp_limits = '{"verpflegung": 30, "uebernachtung": 180}', exp_flats = '[{"label":"Mittagessen auswärts","amount":20},{"label":"Pikett-Pauschale","amount":50}]' where company_id='${C1}'`);
const lim = (await db.query(`select exp_limits, exp_flats from company_settings where company_id='${C1}'`)).rows[0];
ok(lim.exp_limits.verpflegung === 30 && lim.exp_limits.uebernachtung === 180 && lim.exp_flats.length === 2, 'Admin legt Höchstbeträge und Pauschalen fest');
ok((await rows(E, `select km_rate from company_settings where company_id='${C1}'`)).length === 1, 'Mitarbeitende sehen das Reglement');

// ---------- Erfassen ----------
const C_1 = id('aa1'), C_2 = id('aa2'), C_3 = id('aa3'), C_4 = id('aa4'), C_5 = id('aa5'), C_6 = id('aa6'), C_7 = id('aa7'), C_S = id('aa8'), C_A = id('aa9');
await denied(E, `insert into expense_claims(id,date,category,amount,vat_rate,text) values ('${C_1}',current_date,'verpflegung',24.5,8.1,'Mittagessen')`, 'Ohne Beleg abgelehnt', /Beleg fotografieren/);
await denied(E, `insert into expense_claims(id,date,category,amount,file_path) values ('${C_1}',current_date,'verpflegung',24.5,'${f(S, 'x.jpg')}')`, 'Beleg aus fremdem Ordner abgelehnt', /Ungültiger Beleg/);
await denied(E, `insert into expense_claims(id,date,category,amount,file_path) values ('${C_1}',current_date,'verpflegung',24.5,'${f(E, '../x.jpg')}')`, 'Pfad mit «..» abgelehnt', /Ungültiger Beleg/);
await denied(E, `insert into expense_claims(id,date,category,amount,file_path) values ('${C_1}',current_date + 5,'verpflegung',24.5,'${f(E, 'a.jpg')}')`, 'Datum in der Zukunft abgelehnt', /Datum/);
await as(E, `insert into expense_claims(id,profile_id,date,category,amount,vat_rate,text,file_path,file_name,status,decided_by,payout) values
  ('${C_1}','${S}',current_date,'verpflegung',24.5,8.1,'  Mittagessen   Kunde ','${f(E, 'a.jpg')}','a.jpg','genehmigt','${S}','separat')`);
let c = await claim(C_1);
ok(c.profile_id === E && c.status === 'offen' && !c.decided_by && !c.payout && c.text === 'Mittagessen Kunde', 'Neue Spesen: immer die eigenen, offen, Text bereinigt');
await denied(E, `insert into expense_claims(id,date,category,km,text) values ('${C_2}',current_date,'km',42,null)`, 'Kilometer ohne Strecke abgelehnt', /Strecke/);
await denied(E, `insert into expense_claims(id,date,category,amount,text) values ('${C_2}',current_date,'km',10,'Winterthur – Zürich')`, 'Kilometer ohne Anzahl abgelehnt', /Kilometer/);
await as(E, `insert into expense_claims(id,date,category,km,amount,vat_rate,km_rate,text) values ('${C_2}',current_date,'km',42,999,8.1,3,'Winterthur – Zürich und zurück')`);
c = await claim(C_2);
ok(c.amount === 29.4 && c.km_rate === 0.7 && c.vat === 0, 'Kilometer: 42 km × Fr. 0.70 = Fr. 29.40 (Betrag und Ansatz von der Datenbank, ohne MWST, ohne Beleg)');
await denied(E, `insert into expense_claims(id,date,category,text,amount) values ('${C_3}',current_date,'pauschale','Apéro',10)`, 'Unbekannte Pauschale abgelehnt', /Pauschale/);
await as(E, `insert into expense_claims(id,date,category,text,amount,vat_rate) values ('${C_3}',current_date,'pauschale','mittagessen auswärts',99,8.1)`);
c = await claim(C_3);
ok(c.amount === 20 && c.text === 'Mittagessen auswärts' && c.vat === 0, 'Pauschale: Betrag und Name aus dem Reglement');
await denied(E, `insert into expense_claims(id,date,category,amount,job_id,file_path) values ('${C_4}',current_date,'parkieren',6,'${JX}','${f(E, 'p.jpg')}')`, 'Auftrag einer anderen Firma abgelehnt', /Auftrag nicht gefunden/);
await denied(E, `insert into expense_claims(id,date,category,amount,customer_id,file_path) values ('${C_4}',current_date,'parkieren',6,'${KX}','${f(E, 'p.jpg')}')`, 'Kunde einer anderen Firma abgelehnt', /Kunde nicht gefunden/);
await as(E, `insert into expense_claims(id,date,category,amount,vat_rate,job_id,file_path) values ('${C_4}',current_date,'parkieren',6,8.1,'${J1}','${f(E, 'p.jpg')}')`);
ok((await claim(C_4)).customer_id === K1, 'Auftrag angegeben: der Kunde kommt mit');
await as(E, `insert into expense_claims(id,date,category,amount,vat_rate,customer_id,job_id,file_path) values ('${C_5}',current_date - 3,'oev',38.4,8.1,'${K2}','${J2}','${f(E, 'b.pdf')}')`);
await as(E, `insert into expense_claims(id,date,category,amount,vat_rate,file_path) values ('${C_6}',current_date - 1,'uebernachtung',145,3.8,'${f(E, 'h.jpg')}')`);
await as(E, `insert into expense_claims(id,date,category,amount,vat_rate,file_path) values ('${C_7}',current_date,'telefon',15,8.1,'${f(E, 't.jpg')}')`);
await as(S, `insert into expense_claims(id,date,category,amount,vat_rate,file_path) values ('${C_S}',current_date,'material',12.8,8.1,'${f(S, 'm.jpg')}')`);
await as(A, `insert into expense_claims(id,date,category,amount,vat_rate,file_path) values ('${C_A}',current_date,'uebriges',40,8.1,'${f(A, 'u.jpg')}')`);
await denied(N, `insert into expense_claims(date,category,km,text) values (current_date,'km',5,'x')`, 'Ohne Spesen-Modul kein Erfassen');
await denied(P, `insert into expense_claims(date,category,km,text) values (current_date,'km',5,'x')`, 'Lohnverwaltung ohne Spesen-Modul erfasst keine Spesen');
await denied(X, `insert into expense_claims(company_id,date,category,km,text) values ('${C1}',current_date,'km',5,'x')`, 'Andere Firma erfasst keine Spesen bei uns');
// Beleg nach Reglement
await as(A, `update company_settings set exp_receipt_min = 50 where company_id='${C1}'`);
await denied(E, `insert into expense_claims(date,category,amount) values (current_date,'uebriges',60)`, 'Über Fr. 50.– ohne Beleg abgelehnt', /Über Fr\. 50\.00 braucht es einen Beleg/);
const C_F = id('ab1');
await as(E, `insert into expense_claims(id,date,category,amount) values ('${C_F}',current_date,'uebriges',30)`);
ok((await claim(C_F)).status === 'offen', 'Bis Fr. 50.– ohne Beleg möglich');
await as(A, `update company_settings set exp_receipt_min = null where company_id='${C1}'`);
const C_G = id('ab2');
await as(E, `insert into expense_claims(id,date,category,amount) values ('${C_G}',current_date,'uebriges',300)`);
ok((await claim(C_G)).status === 'offen', 'Beleg freiwillig (leer): ohne Beleg möglich');
await as(A, `update company_settings set exp_receipt_min = 0 where company_id='${C1}'`);

// ---------- Lesen ----------
const ids = async (uid) => (await rows(uid, `select id from expense_claims order by id`)).map((r) => r.id);
ok((await ids(E)).length === 9 && !(await ids(E)).includes(C_S), 'Mitarbeitende sehen nur die eigenen Spesen');
ok((await ids(S)).length === 11, 'Wer Spesen freigibt, sieht die Spesen aller');
ok((await ids(A)).length === 11, 'Admin sieht alle Spesen');
ok((await ids(P)).length === 11, 'Lohnverwaltung sieht die Spesen (für den Lohn)');
ok((await ids(N)).length === 0 && (await ids(X)).length === 0, 'Ohne Recht und andere Firma: keine Spesen');
await denied(null, `select * from expense_claims`, 'anon: kein Zugriff', /permission denied/, 'anon');

// ---------- Ändern und Freigeben ----------
await as(E, `update expense_claims set amount = 26, text = 'Mittagessen mit Kunde' where id='${C_1}'`);
ok((await claim(C_1)).amount === 26, 'Offene Spesen ändert die Person selbst');
await as(E, `update expense_claims set km = 50 where id='${C_2}'`);
ok((await claim(C_2)).amount === 35, 'Kilometer geändert: Betrag neu (Ansatz bleibt)');
await denied(E, `update expense_claims set status = 'genehmigt' where id='${C_1}'`, 'Eigene Spesen genehmigen ohne Recht abgelehnt', /Spesen freigeben dürfen/);
await denied(S, `update expense_claims set amount = 1 where id='${C_1}'`, 'Wer freigibt, ändert die Beträge nicht', /erfasst hat/);
await denied(N, `update expense_claims set status = 'genehmigt' where id='${C_1}'`, 'Ohne Recht nichts freigeben');
await as(S, `update expense_claims set status = 'genehmigt', decided_by = '${A}', reason = 'x' where id='${C_1}'`);
c = await claim(C_1);
ok(c.status === 'genehmigt' && c.decided_by === S && !c.reason, 'Freigabe: genehmigt, von wem (immer die handelnde Person)');
await denied(E, `update expense_claims set amount = 30 where id='${C_1}'`, 'Genehmigte Spesen ändert die Person nicht mehr', /nicht mehr ändern/);
await denied(E, `delete from expense_claims where id='${C_1}'`, 'Genehmigte Spesen löscht die Person nicht mehr');
await denied(S, `update expense_claims set status = 'abgelehnt' where id='${C_7}'`, 'Ablehnen ohne Grund abgelehnt', /Grund/);
await as(S, `update expense_claims set status = 'abgelehnt', reason = ' Privates Telefon ' where id='${C_7}'`);
c = await claim(C_7);
ok(c.status === 'abgelehnt' && c.reason === 'Privates Telefon' && c.decided_by === S, 'Ablehnen mit Grund');
await as(E, `update expense_claims set amount = 12, text = 'Anteil Geschäftsnummer' where id='${C_7}'`);
c = await claim(C_7);
ok(c.status === 'offen' && !c.reason && !c.decided_by && c.amount === 12, 'Abgelehnte Spesen korrigiert: wieder offen zur Freigabe');
await denied(S, `update expense_claims set status = 'genehmigt' where id='${C_S}'`, 'Eigene Spesen gibt eine andere Person frei', /andere Person/);
await as(A, `update expense_claims set status = 'genehmigt' where id='${C_A}'`);
ok((await claim(C_A)).status === 'genehmigt', 'Admin genehmigt die eigenen Spesen');
await as(A, `update expense_claims set status = 'genehmigt' where id='${C_S}'`);
await denied(S, `update expense_claims set status = 'ausbezahlt' where id='${C_7}'`, 'Offene Spesen lassen sich nicht auszahlen', /nur genehmigte/);
await as(S, `update expense_claims set status = 'genehmigt' where id in ('${C_2}','${C_3}','${C_4}','${C_5}','${C_6}')`);
await as(S, `update expense_claims set vat_rate = 2.6 where id='${C_6}'`);
ok((await claim(C_6)).vat === 2.6, 'Wer freigibt, korrigiert den MWST-Satz');
await denied(E, `update expense_claims set vat_rate = 0 where id='${C_6}'`, 'Nach der Freigabe ändert die Person den MWST-Satz nicht mehr', /MWST/);
await as(S, `update expense_claims set status = 'ausbezahlt' where id='${C_5}'`);
c = await claim(C_5);
ok(c.status === 'ausbezahlt' && c.payout === 'separat' && c.paid_at === today && c.decided_by === S, 'Separat ausbezahlt: mit Datum, Freigabe bleibt');
await denied(S, `update expense_claims set status = 'offen' where id='${C_5}'`, 'Ausbezahlt → offen nicht möglich', /zurücksetzen/);
await as(S, `update expense_claims set status = 'genehmigt' where id='${C_5}'`);
c = await claim(C_5);
ok(c.status === 'genehmigt' && !c.payout && !c.paid_at && c.decided_by === S, 'Auszahlung rückgängig: wieder genehmigt');
await as(S, `update expense_claims set status = 'ausbezahlt', paid_at = current_date - 1 where id='${C_5}'`);
ok((await claim(C_5)).paid_at < today, 'Auszahlungsdatum wählbar');
await as(A, `update expense_claims set status = 'genehmigt', decided_by = '${A}', reason = 'x' where id='${C_5}'`);
c = await claim(C_5);
ok(c.status === 'genehmigt' && c.decided_by === S && !c.reason, 'Auszahlung rückgängig: wer genehmigt hat, bleibt (nicht überschreibbar)');
await as(S, `update expense_claims set status = 'ausbezahlt', paid_at = current_date - 1 where id='${C_5}'`);

// ---------- Lohnabrechnung ----------
const PS = id('ac1'), PS2 = id('ac2');
const line = (ids, amount = 1) => `{"text":"Spesen gemäss Abrechnung","kind":"spesen","amount":${amount},"auto":true,"claims":${JSON.stringify(ids)}}`;
// C_1 genehmigt · C_7 offen · C_5 separat ausbezahlt · C_S andere Person · C_2 genehmigt
await as(P, `insert into payslips(id,profile_id,month,status,lines) values ('${PS}','${E}','${month1}','entwurf',
  '[{"text":"Monatslohn","kind":"lohn","amount":5000,"auto":true},${line([C_1, C_7, C_5, C_S, 'kein-uuid'], 9999)},${line([C_2, C_1], 5)},{"text":"Spesen bar","kind":"spesen","amount":15}]')`);
let ps = (await db.query(`select lines, net::float8 net from payslips where id='${PS}'`)).rows[0];
const cl = ps.lines.filter((l) => l.claims);
ok(cl.length === 2 && JSON.stringify(cl[0].claims) === JSON.stringify([C_1]) && cl[0].amount === 26, 'Nur genehmigte Spesen der Person, Betrag aus den Spesen (nicht 9999)');
ok(JSON.stringify(cl[1].claims) === JSON.stringify([C_2]) && cl[1].amount === 35, 'Dieselben Spesen nicht zweimal');
ok(ps.net === 5000 + 26 + 35 + 15, 'Auszahlung mit Spesen (ohne Abzüge)');
c = await claim(C_1);
ok(c.status === 'genehmigt' && c.payslip_id === PS && c.payout === 'lohn' && !c.paid_at, 'Im Entwurf: genehmigt und mit der Abrechnung verknüpft');
await denied(S, `update expense_claims set status = 'offen' where id='${C_1}'`, 'Spesen in einer Abrechnung lassen sich nicht zurücksetzen', /Lohnabrechnung/);
await denied(A, `delete from expense_claims where id='${C_1}'`, 'Spesen in einer Abrechnung löscht auch der Admin nicht');
await as(P, `insert into payslips(id,profile_id,month,status,lines) values ('${PS2}','${E}','${(await db.query(`select (date_trunc('month', current_date) - interval '1 month')::date::text d`)).rows[0].d}','entwurf',
  '[${line([C_1, C_3, C_4])}]')`);
ok((await db.query(`select lines from payslips where id='${PS2}'`)).rows[0].lines.length === 0, 'Andere Abrechnung: schon verknüpfte und spätere Spesen nicht (Zeile fällt weg)');
await as(P, `update payslips set month = '${month1}', lines = '[${line([C_3])}]' where id='${PS2}'`);
ps = (await db.query(`select month::text m, lines from payslips where id='${PS2}'`)).rows[0];
ok(ps.m < month1 && ps.lines.length === 0 && !(await claim(C_3)).payslip_id, 'Monat lässt sich nicht verschieben, spätere Spesen kommen auch so nicht hinein');
await as(P, `update payslips set status = 'freigegeben' where id='${PS}'`);
c = await claim(C_1);
// Freigabe zählt nach Schweizer Zeit (zwischen 23 und 24 Uhr UTC ist das schon der nächste Tag)
const todayCh = (await db.query(`select (now() at time zone 'Europe/Zurich')::date::text d`)).rows[0].d;
ok(c.status === 'ausbezahlt' && c.paid_at === todayCh && (await claim(C_2)).status === 'ausbezahlt', 'Lohn freigegeben: Spesen ausbezahlt');
await denied(E, `update expense_claims set text = 'x' where id='${C_1}'`, 'Ausbezahlte Spesen ändert niemand mehr', /nicht mehr ändern/);
await as(P, `update payslips set status = 'entwurf' where id='${PS}'`);
c = await claim(C_1);
ok(c.status === 'genehmigt' && c.payslip_id === PS && !c.paid_at, 'Freigabe des Lohns aufgehoben: wieder genehmigt, bleibt in der Abrechnung');
await as(P, `update payslips set lines = '[{"text":"Monatslohn","kind":"lohn","amount":5000,"auto":true},${line([C_2])},${line([C_3, C_4, C_6])}]' where id='${PS}'`);
c = await claim(C_1);
ok(c.status === 'genehmigt' && !c.payslip_id && !c.payout, 'Zeile entfernt: Spesen wieder frei für den nächsten Lohn');
ok((await claim(C_6)).payslip_id === PS && (await db.query(`select net::float8 n from payslips where id='${PS}'`)).rows[0].n === 5000 + 35 + 20 + 6 + 145, 'Weitere Spesen ergänzt, Auszahlung neu');
await as(P, `delete from payslips where id='${PS}'`);
c = await claim(C_2);
ok(c.status === 'genehmigt' && !c.payslip_id && !c.payout && (await claim(C_6)).status === 'genehmigt', 'Abrechnung gelöscht: Spesen wieder genehmigt');
await as(P, `insert into payslips(id,profile_id,month,status,lines) values ('${PS}','${E}','${month1}','freigegeben','[${line([C_1, C_2])}]')`);
ok((await claim(C_1)).status === 'ausbezahlt' && (await claim(C_1)).payout === 'lohn', 'Direkt freigegebene Abrechnung: Spesen ausbezahlt');
await denied(E, `update payslips set lines = '[]' where id='${PS}'`, 'Mitarbeitende ändern die Abrechnung nicht');

// ---------- Belegdateien ----------
await db.exec(`insert into storage.objects(bucket_id,name) values ('files','${f(E, 'a.jpg')}'), ('files','${f(E, 't.jpg')}'), ('files','${f(E, 'frei.jpg')}')`);
const sees = async (uid, n) => (await rows(uid, `select 1 from storage.objects where name = '${f(E, n)}'`)).length === 1;
ok(await sees(S, 'a.jpg') && await sees(P, 'a.jpg') && await sees(E, 'a.jpg'), 'Beleg sehen: Person, wer freigibt, Lohnverwaltung');
ok(!(await sees(N, 'a.jpg')) && !(await sees(S, 'frei.jpg')), 'Ohne Recht, oder Datei ohne Spesen: nicht sichtbar');
await as(E, `delete from storage.objects where name = '${f(E, 'a.jpg')}'`);
ok((await db.query(`select 1 from storage.objects where name = '${f(E, 'a.jpg')}'`)).rows.length === 1, 'Beleg ausbezahlter Spesen löscht auch die Person nicht');
await as(E, `delete from storage.objects where name = '${f(E, 't.jpg')}'`);
ok((await db.query(`select 1 from storage.objects where name = '${f(E, 't.jpg')}'`)).rows.length === 0, 'Beleg offener Spesen löscht die Person (mit den Spesen)');

// ---------- Löschen ----------
await as(E, `delete from expense_claims where id='${C_7}'`);
ok(!(await claim(C_7)), 'Offene Spesen löscht die Person');
await denied(S, `delete from expense_claims where id='${C_F}'`, 'Wer freigibt, löscht fremde Spesen nicht');
await as(A, `delete from expense_claims where id='${C_3}'`);
ok(!(await claim(C_3)), 'Admin löscht genehmigte Spesen (nicht in einer Abrechnung)');

// ---------- Cockpit ----------
await as(P, `insert into payslips(profile_id,month,status,lines) values ('${S}','${month1}','entwurf','[{"text":"Monatslohn","kind":"lohn","amount":4000},{"text":"Spesen bar","kind":"spesen","amount":40}]')`);
const ck = (await rows(A, `select cockpit_data((current_date - 30)::date, current_date) d`))[0].d;
const w = ck.wages.find((x) => x.month.slice(0, 7) === today.slice(0, 7));
ok(Number(w.extra) === 40, 'Cockpit: Spesen aus dem Modul zählen nicht bei den Löhnen (nur Spesen von Hand) · ' + w.extra);
const sp = ck.spesen.map((x) => Number(x.amount)).sort((a, b) => a - b);
ok(JSON.stringify(sp) === JSON.stringify([6, 12.8, 26, 35, 38.4, 40, 145]), 'Cockpit: genehmigte und ausbezahlte Spesen als eigene Kostenart (ohne offene) · ' + sp.join(', '));
ok(ck.spesen.every((x) => x.category && x.vat_rate != null && x.date), 'Cockpit: mit Kategorie, Datum und MWST-Satz');

// ---------- Gelöschte Verweise ----------
await as(A, `delete from jobs where id='${J2}'`);
c = await claim(C_5);
ok(c.job_id === null && c.status === 'ausbezahlt' && c.customer_id === K2, 'Auftrag gelöscht: Verweis leer, ausbezahlte Spesen bleiben');
await as(A, `delete from customers where id='${K2}'`);
ok((await claim(C_5)).customer_id === null, 'Kunde gelöscht: Verweis leer');
const C_T = id('ab3');
await as(E, `insert into expense_claims(id,date,category,km,text) values ('${C_T}',current_date,'km',10,'Tour')`);
await as(T, `update expense_claims set status = 'genehmigt' where id='${C_T}'`);
ok((await claim(C_T)).decided_by === T, 'Zweite Person gibt frei');
await db.exec(`delete from auth.users where id='${T}'`);
c = await claim(C_T);
ok(c && c.decided_by === null && c.status === 'genehmigt', 'Person gelöscht: «freigegeben von» leer, Spesen bleiben genehmigt');
const dangling = (await db.query(`select count(*)::int n from expense_claims c where (c.job_id is not null and not exists (select 1 from jobs j where j.id = c.job_id))
  or (c.customer_id is not null and not exists (select 1 from customers k where k.id = c.customer_id))
  or (c.decided_by is not null and not exists (select 1 from profiles p where p.id = c.decided_by))
  or (c.payslip_id is not null and not exists (select 1 from payslips p where p.id = c.payslip_id))`)).rows[0].n;
ok(dangling === 0, 'Keine verwaisten Verweise');
await db.exec(`delete from auth.users where id='${E}'`);
ok((await db.query(`select count(*)::int n from expense_claims where profile_id='${E}'`)).rows[0].n === 0, 'Person gelöscht: ihre Spesen sind weg (wie ihre Lohnabrechnungen)');

console.log(fails ? `\n${fails} Prüfung(en) fehlgeschlagen` : '\nAlles ok');
process.exit(fails ? 1 : 0);
