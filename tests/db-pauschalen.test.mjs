// Prüft die Pauschalbeträge (0010_pauschalen.sql) gegen PGlite: Pauschalen pflegen und lesen, Text für den Kunden,
// Recht «Preise selbst eintragen», Rechnungsentwurf nach Pauschale oder Stundensatz, Abrechnungsart am Auftrag.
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
for (const f of ['0001_grundgeruest.sql', '0002_module.sql', '0003_personalplanung.sql', '0004_firmenlogo.sql', '0005_karte_takt.sql', '0006_team.sql', '0007_monitoring_artikel_fotos.sql', '0008_loehne_lager.sql', '0009_fahrzeug_belege.sql']) await db.exec(read(f));

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
const A = id('a1'), T = id('e1'), P = id('e2'), B = id('e3'), Z = id('e4'), X = id('91'), C1 = id('c1'), C2 = id('c2'), K = id('d1'), K2 = id('d2');
const I1 = id('51');
await db.exec(`
  insert into auth.users(id,email) values ('${A}','a'),('${T}','t'),('${P}','p'),('${B}','b'),('${Z}','z'),('${X}','x');
  insert into companies(id,name,license_count) values ('${C1}','Firma 1',50),('${C2}','Firma 2',5);
  insert into company_modules(company_id,module_key) select c, key from modules, unnest(array['${C1}','${C2}']::uuid[]) c;
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${A}','${C1}','admin','Admin','a',true), ('${T}','${C1}','mitarbeiter','Techniker','t',true), ('${P}','${C1}','mitarbeiter','Profi','p',true),
    ('${B}','${C1}','mitarbeiter','Buchhaltung','b',true), ('${Z}','${C1}','mitarbeiter','Nur Zeit','z',true), ('${X}','${C2}','admin','Fremd','x',true);
  insert into permissions(profile_id,module_key,can_edit) values ('${T}','einsatzplanung',false), ('${P}','einsatzplanung',false), ('${T}','lager',false),
    ('${B}','buchhaltung',true), ('${Z}','zeiterfassung',false), ('${Z}','einsatzplanung',false);
  insert into customers(id,company_id,name) values ('${K}','${C1}','Kunde'), ('${K2}','${C2}','Fremdkunde');
  insert into company_settings(company_id,hourly_rate,travel_fee,payment_days) values ('${C1}',160,20,30);
  insert into stock_items(id,company_id,name,unit,qty,sale_price) values ('${I1}','${C1}','Wespenschaum','Dose',10,18.5);
`);
await db.exec(read('0010_pauschalen.sql'));
await db.exec(read('0010_pauschalen.sql'));
ok(true, 'Migration 0010 läuft ohne Fehler, auch zweimal');

async function as(uid, q) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const rows = async (uid, q) => (await as(uid, q)).rows;
async function denied(uid, q, m, re) {
  try { const r = await as(uid, q); ok(r.affectedRows === 0 && !re, m + ' (keine Zeile betroffen)'); }
  catch (e) { ok(!re || re.test(e.message), m + ': ' + e.message.slice(0, 100)); }
}
const q1 = async (q) => (await db.query(q)).rows[0];

// ---------- Standard ----------
ok((await q1(`select bill_mode from company_settings where company_id='${C1}'`)).bill_mode === 'pauschal', 'Standard nach dem Einsatz: Pauschalbetrag');
await denied(A, `update company_settings set bill_mode='irgendwas' where company_id='${C1}'`, 'Nur «pauschal» oder «stunden»', /check|violates/i);
await as(A, `update company_settings set bill_mode='stunden' where company_id='${C1}'`);
ok((await q1(`select bill_mode from company_settings where company_id='${C1}'`)).bill_mode === 'stunden', 'Admin stellt auf Stundensatz um');
await as(A, `update company_settings set bill_mode='pauschal' where company_id='${C1}'`);

// ---------- Text für den Kunden ----------
ok((await q1(`select flat_label('Wespennest (klein)', null) v`)).v === 'Wespennest', '«Wespennest (klein)» → Kunde sieht «Wespennest»');
ok((await q1(`select flat_label('Bettwanzen (Wohnung, gross)  Nachkontrolle', '') v`)).v === 'Bettwanzen Nachkontrolle', 'Klammern mitten im Namen fallen weg');
ok((await q1(`select flat_label('Wespennest (gross)', 'Wespennest entfernen') v`)).v === 'Wespennest entfernen', 'Eigener Text auf der Rechnung');
ok((await q1(`select flat_label('(intern)', null) v`)).v === '(intern)', 'Nur Klammern: der Name bleibt');

// ---------- Pauschalen pflegen und lesen ----------
const W1 = (await rows(A, `insert into flat_rates(name,price,sort) values ('  Wespennest   (klein) ', 290, 1) returning id, name`))[0];
ok(W1.name === 'Wespennest (klein)', 'Admin legt Pauschale an (Leerzeichen bereinigt)');
const W2 = (await rows(A, `insert into flat_rates(name,price,sort) values ('Wespennest (gross)', 350, 2) returning id`))[0].id;
const W3 = (await rows(A, `insert into flat_rates(name,label,price,sort) values ('Bettwanzen Besichtigung', 'Bettwanzen', null, 3) returning id`))[0].id;
const FX = (await rows(X, `insert into flat_rates(name,price) values ('Fremd', 99) returning id`))[0].id;
await denied(A, `insert into flat_rates(name,price) values ('wespennest (KLEIN)', 1)`, 'Gleicher Name nicht doppelt', /gibt es schon/);
await denied(A, `insert into flat_rates(name,price) values ('   ', 1)`, 'Ohne Namen nicht', /Namen/);
await denied(A, `insert into flat_rates(name,price) values ('Negativ', -5)`, 'Kein negativer Preis', /Preis|check/i);
await denied(T, `insert into flat_rates(name,price) values ('Selbst', 1)`, 'Mitarbeitende legen keine Pauschalen an', /row-level|policy/i);
await denied(T, `update flat_rates set price = 1 where id='${W1.id}'`, 'Mitarbeitende ändern keine Preise');
await denied(T, `delete from flat_rates where id='${W1.id}'`, 'Mitarbeitende löschen keine Pauschalen');
ok((await rows(T, `select name from flat_rates order by sort`)).map((r) => r.name).join('|') === 'Wespennest (klein)|Wespennest (gross)|Bettwanzen Besichtigung', 'Techniker (Einsatzplanung) sieht die Pauschalen der eigenen Firma');
ok((await rows(B, `select id from flat_rates`)).length === 3, 'Buchhaltung sieht die Pauschalen');
ok((await rows(X, `select id from flat_rates`)).length === 1, 'Andere Firma sieht nur ihre eigenen');
await db.exec(`delete from permissions where profile_id='${Z}' and module_key='einsatzplanung'`);
ok((await rows(Z, `select id from flat_rates`)).length === 0, 'Ohne Einsatzplanung und Buchhaltung keine Pauschalen');
await as(A, `update flat_rates set price = 295, company_id = '${C2}' where id='${W1.id}'`);
ok((await q1(`select price, company_id from flat_rates where id='${W1.id}'`)).company_id === C1, 'Firma der Pauschale bleibt fix');
await as(A, `update flat_rates set price = 290 where id='${W1.id}'`);

// ---------- Recht «Preise selbst eintragen» ----------
await as(T, `update profiles set price_free = true where id='${T}'`);
ok((await q1(`select price_free from profiles where id='${T}'`)).price_free === false, 'Mitarbeitende geben sich das Recht nicht selbst');
await as(A, `update profiles set price_free = true where id='${P}'`);
ok((await q1(`select price_free from profiles where id='${P}'`)).price_free === true, 'Admin vergibt «Preise selbst eintragen»');
ok((await q1(`select count(*)::int n from audit_log where action = 'Preise selbst eintragen Profi: erlaubt'`)).n === 1, 'Im Protokoll vermerkt');
ok((await rows(A, `select can_price_free() v`))[0].v === true, 'Admin darf Preise eintragen');
ok((await rows(P, `select can_price_free() v`))[0].v === true, 'Berechtigte Person darf Preise eintragen');
ok((await rows(T, `select can_price_free() v`))[0].v === false, 'Ohne Recht nicht');

// ---------- Rechnungsentwurf ----------
let n = 0;
const job = async (extra = '') => {
  const j = id('6' + String(++n).padStart(2, '0'));
  await db.exec(`insert into jobs(id,company_id,title,customer_id,date,start_time,end_time,assignee_id,team_ids${extra ? ',bill_mode' : ''})
    values ('${j}','${C1}','Wespen','${K}','2026-12-08','08:00','09:00','${T}',array['${P}']::uuid[]${extra ? `,'${extra}'` : ''})`);
  return j;
};
const done = async (uid, j, bill, t = ['08:00', '09:30']) =>
  (await rows(uid, `select complete_job('${j}', 'Nest entfernt', '${t[0]}', '${t[1]}', null, null${bill === undefined ? '' : `, '${JSON.stringify(bill)}'::jsonb`}) as r`))[0].r;
const linesOf = async (j) => (await q1(`select lines from invoices where job_id='${j}'`))?.lines ?? null;
const sum = (ls) => ls.reduce((s, l) => s + l.qty * l.price, 0);

// Wie bisher (ältere App ohne bill): Stundensatz mit Anfahrt und Material
let j = await job();
await db.exec(`insert into stock_moves(company_id,item_id,qty,job_id,profile_id) values ('${C1}','${I1}',-2,'${j}','${T}')`);
await done(T, j);
let ls = await linesOf(j);
ok(ls.length === 3 && ls[0].unit === 'Std.' && ls[0].qty === 3 && ls[0].price === 160 && ls[1].text === 'Anfahrtspauschale' && ls[2].text === 'Wespenschaum', 'Ohne Angabe wie bisher: Arbeitszeit zu zweit, Anfahrt, Material');

// Pauschal: Preis der Pauschale gilt, der Kunde sieht nur «Wespennest»
j = await job();
await db.exec(`insert into stock_moves(company_id,item_id,qty,job_id,profile_id) values ('${C1}','${I1}',-1,'${j}','${T}')`);
let r = await done(T, j, { mode: 'pauschal', items: [{ rate: W2, qty: 1, price: 1 }] });
ls = await linesOf(j);
ok(ls.length === 1 && ls[0].text === 'Wespennest' && ls[0].price === 350 && ls[0].unit === 'Pauschal' && ls[0].qty === 1, 'Pauschal: eine Zeile «Wespennest» Fr. 350 (eigener Preis ohne Recht ignoriert)');
ok(r.price_open === false && /^R-/.test(r.invoice_number), 'Rechnungsentwurf erstellt, kein Preis offen');

// Mehrere Pauschalen, Anzahl, Anfahrt und Material auf Wunsch
j = await job();
await db.exec(`insert into stock_moves(company_id,item_id,qty,job_id,profile_id) values ('${C1}','${I1}',-1,'${j}','${T}')`);
await done(T, j, { mode: 'pauschal', items: [{ rate: W1.id, qty: 2 }, { rate: W2 }], travel: true, material: true });
ls = await linesOf(j);
ok(ls.map((l) => `${l.qty}×${l.text}@${l.price}`).join('|') === '2×Wespennest@290|1×Wespennest@350|1×Anfahrtspauschale@20|1×Wespenschaum@18.5', 'Zwei Pauschalen, Anzahl 2, Anfahrt und Material dazu');
ok(Math.abs(sum(ls) - 968.5) < 0.001, 'Summe stimmt (Fr. 968.50)');

// Pauschale ohne Preis: ohne Recht bleibt er offen
j = await job();
r = await done(T, j, { mode: 'pauschal', items: [{ rate: W3, price: 480 }] });
ls = await linesOf(j);
ok(ls.length === 1 && ls[0].text === 'Bettwanzen' && ls[0].price === 0 && r.price_open === true, 'Leere Pauschale ohne Recht: Preis offen (0), Büro trägt ein');

// Mit Recht: leeren Preis ausfüllen, Preis anpassen, eigene Pauschale
j = await job();
r = await done(P, j, { mode: 'pauschal', items: [{ rate: W3, price: 480 }, { rate: W1.id, price: 310 }, { rate: null, text: '  Zusatznest   Dach ', price: 120.5, qty: 1 }] });
ls = await linesOf(j);
ok(ls.map((l) => `${l.text}@${l.price}`).join('|') === 'Bettwanzen@480|Wespennest@310|Zusatznest Dach@120.5' && r.price_open === false, 'Mit Recht: Preis eingetragen, angepasst und eigene Pauschale');

j = await job();
await denied(T, `select complete_job('${j}', 'x', '08:00', '09:00', null, null, '{"mode":"pauschal","items":[{"rate":null,"text":"Eigene","price":50}]}'::jsonb)`, 'Eigene Pauschale ohne Recht abgelehnt', /Recht «Preise selbst eintragen»/);
ok((await q1(`select status from jobs where id='${j}'`)).status === 'geplant', 'Abgelehnt: Auftrag bleibt offen');
await denied(P, `select complete_job('${j}', 'x', '08:00', '09:00', null, null, '{"mode":"pauschal","items":[{"rate":null,"text":"Eigene"}]}'::jsonb)`, 'Eigene Pauschale braucht einen Preis', /Preis/);
await denied(T, `select complete_job('${j}', 'x', '08:00', '09:00', null, null, '{"mode":"pauschal","items":[]}'::jsonb)`, 'Pauschal ohne Pauschale abgelehnt', /mindestens eine Pauschale/);
await denied(T, `select complete_job('${j}', 'x', '08:00', '09:00', null, null, '{"mode":"pauschal","items":[{"rate":"${FX}"}]}'::jsonb)`, 'Pauschale einer anderen Firma nicht', /nicht gefunden/);
await denied(T, `select complete_job('${j}', 'x', '08:00', '09:00', null, null, '{"mode":"pauschal","items":[{"rate":"kaputt"}]}'::jsonb)`, 'Ungültige Pauschale nicht', /nicht gefunden/);
await denied(P, `select complete_job('${j}', 'x', '08:00', '09:00', null, null, '{"mode":"pauschal","items":[{"rate":"${W1.id}","price":-10}]}'::jsonb)`, 'Negativer Preis nicht', /Anzahl und Preis/);
await denied(P, `select complete_job('${j}', 'x', '08:00', '09:00', null, null, '{"mode":"pauschal","items":[{"rate":"${W1.id}","qty":0}]}'::jsonb)`, 'Anzahl 0 nicht', /Anzahl und Preis/);
await denied(T, `select complete_job('${j}', 'x', '08:00', '09:00', null, null, '{"mode":"bar"}'::jsonb)`, 'Unbekannte Abrechnung nicht', /Unbekannte Abrechnung/);

// Ausdrücklich Stundensatz
r = await done(T, j, { mode: 'stunden' }, ['08:00', '09:00']);
ls = await linesOf(j);
ok(ls.length === 2 && ls[0].unit === 'Std.' && ls[0].qty === 2 && ls[1].text === 'Anfahrtspauschale', 'Stundensatz: Arbeitszeit zu zweit und Anfahrt');

// Ohne Rechnung: keine Pauschale nötig
j = await job();
await db.exec(`update jobs set billing='ohne' where id='${j}'`);
r = await done(T, j, { mode: 'pauschal', items: [] });
ok(!r.invoice_id && (await linesOf(j)) === null, 'Rapport ohne Rechnung: keine Rechnung, keine Pauschale nötig');

// ---------- Abrechnungsart am Auftrag ----------
j = await job('stunden');
ok((await q1(`select bill_mode from jobs where id='${j}'`)).bill_mode === 'stunden', 'Auftrag mit eigener Abrechnungsart');
await denied(T, `update jobs set bill_mode='pauschal' where id='${j}'`, 'Ohne «bearbeiten» bleibt die Abrechnungsart', /Nur Status und Rapport/);
await denied(A, `update jobs set bill_mode='bar' where id='${j}'`, 'Ungültige Abrechnungsart nicht', /check|violates/i);
await as(A, `update jobs set bill_mode=null where id='${j}'`);
ok((await q1(`select bill_mode from jobs where id='${j}'`)).bill_mode === null, 'Admin setzt zurück auf den Standard der Firma');
await as(T, `update jobs set status='unterwegs' where id='${j}'`);
ok((await q1(`select status from jobs where id='${j}'`)).status === 'unterwegs', 'Status melden geht weiterhin');

console.log(fails ? `\n${fails} FEHLER` : '\nAlle Regeln für Pauschalbeträge eingehalten.');
process.exit(fails ? 1 : 0);
