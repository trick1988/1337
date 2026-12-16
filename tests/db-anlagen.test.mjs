// Prüft die Anlagen beim Kunden (0045_anlagen.sql) gegen PGlite: Kunde und Einsatzort aus der eigenen Firma, Einsatzort passt zum Kunden;
// Hersteller, Modell, Baujahr, Garantie; Auftrag zu einer Anlage nur mit Maschinenverwaltung und passendem Rechnungsnehmer; Techniker ohne
// «bearbeiten» ändern die Anlage nicht; erledigt = Wartung im Protokoll (einmal pro Auftrag) und nächster Termin um das Intervall weiter;
// Auftrag im Protokoll nur von der Datenbank; Löschen von Auftrag, Anlage, Einsatzort und Kunde; zweiter Lauf.
// Start: node tests/db-anlagen.test.mjs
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
  create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text, metadata jsonb, updated_at timestamptz default now());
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
await db.exec(`alter table storage.objects add column owner_id text; alter table storage.objects add column created_at timestamptz not null default now();`);
for (const f of ['0001_grundgeruest.sql', '0002_module.sql', '0003_personalplanung.sql', '0004_firmenlogo.sql', '0005_karte_takt.sql', '0006_team.sql', '0007_monitoring_artikel_fotos.sql',
  '0008_loehne_lager.sql', '0009_fahrzeug_belege.sql', '0010_pauschalen.sql', '0011_mailversand.sql', '0012_offerte_gestalten.sql', '0013_anfragen.sql', '0014_vertraege.sql', '0015_cockpit.sql',
  '0016_mahnwesen.sql', '0017_spesen.sql', '0018_rechte_personen.sql', '0019_lizenzen_anfordern.sql', '0020_trick2_unsichtbar.sql', '0021_trick2_rechnungen.sql', '0022_treuhand.sql',
  '0023_lizenzpreis.sql', '0024_module_auswahl.sql', '0025_module_sperre.sql', '0026_dateien_sperre.sql', '0027_biozid.sql', '0028_vorlagen.sql', '0029_sicherung.sql', '0030_zonen_zuweisen.sql',
  '0031_push.sql', '0032_artikel_eigene.sql', '0033_konten_schliessen.sql', '0034_registrierung.sql', '0035_plan_objekte.sql', '0036_rundgaenge.sql', '0037_maengel.sql',
  '0038_wachbuch.sql', '0039_schluessel.sql', '0040_meldung.sql', '0041_zaehler.sql', '0042_objektbuch.sql', '0043_qualitaet.sql', '0044_abwesenheiten.sql']) await db.exec(read(f));
await db.exec('grant usage on schema public to service_role;');
const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
// A Admin Firma 1 · D Disposition (Einsatzplanung bearbeiten, alle; ohne Maschinen) · T Techniker (Einsatzplanung nur eigene, sehen)
// W Werkstatt (Maschinen bearbeiten und löschen, alle; Einsatzplanung nur sehen) · O Objektleiter (Maschinen bearbeiten, eigene; Einsatzplanung bearbeiten, alle)
// B Admin Firma 2
const A = id('a1'), D = id('d1'), T = id('71'), W = id('81'), O = id('61'), B = id('b1');
const C1 = id('c1'), C2 = id('c2');
const K1 = id('1001'), K2 = id('1002'), K3 = id('1003'), KB = id('1009');      // Kunden
const S1 = id('2001'), S1b = id('2002'), S2 = id('2003'), SB = id('2009');     // Einsatzorte
await db.exec(`
  insert into auth.users(id,email) values ('${A}','a'),('${D}','d'),('${T}','t'),('${W}','w'),('${O}','o'),('${B}','b');
  insert into companies(id,name,license_count) values ('${C1}','Haustechnik Muster AG',20),('${C2}','Zweite Service GmbH',2);
  insert into company_modules(company_id, module_key) select '${C1}', key from modules;
  insert into company_modules(company_id, module_key) select '${C2}', key from modules;
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${A}','${C1}','admin','Anna Admin','a',true), ('${D}','${C1}','mitarbeiter','Dora Dispo','d',true),
    ('${T}','${C1}','mitarbeiter','Tim Technik','t',true), ('${W}','${C1}','mitarbeiter','Walter Werkstatt','w',true),
    ('${O}','${C1}','mitarbeiter','Olga Objekt','o',true), ('${B}','${C2}','admin','Bea Zwei','b',true);
  insert into permissions(profile_id, module_key, can_edit, can_delete, scope, people) values
    ('${D}','einsatzplanung',true,true,'alle','{}'), ('${D}','kunden',true,false,'alle','{}'),
    ('${T}','einsatzplanung',false,false,'eigene','{}'),
    ('${W}','maschinen',true,true,'alle','{}'), ('${W}','einsatzplanung',false,false,'alle','{}'),
    ('${O}','maschinen',true,false,'eigene','{}'), ('${O}','einsatzplanung',true,false,'alle','{}');
  insert into customers(id, company_id, name, kind) values ('${K1}','${C1}','Verwaltung Seeblick','liegenschaft'), ('${K2}','${C1}','Bäckerei Korn','firma'),
    ('${K3}','${C1}','Familie Weg','privat'), ('${KB}','${C2}','Fremdkunde AG','firma');
  insert into sites(id, company_id, customer_id, name) values ('${S1}','${C1}','${K1}','Seeblick 1'), ('${S1b}','${C1}','${K1}','Seeblick 2'),
    ('${S2}','${C1}','${K2}','Backstube'), ('${SB}','${C2}','${KB}','Fremdort');
`);

const mig = read('0045_anlagen.sql');
await db.exec(mig);
ok(true, 'Migration 0045 läuft ohne Fehler');

async function as(uid, q) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const err = async (uid, q) => { try { await as(uid, q); return ''; } catch (e) { return e.message; } };
const one = async (uid, q) => (await as(uid, q)).rows[0];
const n = async (uid, t, w = 'true') => Number((await one(uid, `select count(*)::int c from ${t} where ${w}`)).c);
const row = async (t, i) => (await db.query(`select * from ${t} where id = '${i}'`)).rows[0];
const day = (d) => (d == null ? null : d instanceof Date ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : String(d).slice(0, 10));
const mach = (cols, vals) => `insert into machines(${cols}) values (${vals}) returning *`;
const job = (title, date, extra = {}) => {
  const c = { title, date, ...extra };
  return `insert into jobs(${Object.keys(c).join(', ')}) values (${Object.values(c).map((v) => (v === null ? 'null' : Array.isArray(v) ? `'{${v.join(',')}}'` : `'${v}'`)).join(', ')}) returning *`;
};

// ---------- Anlagen erfassen ----------
const H = await one(A, mach('name, kind, customer_id, site_id, maker, model, built_year, warranty_until, interval_months, service_date, assignee_id',
  `'Heizung Seeblick 1', 'Heizung', '${K1}', '${S1}', '  Viessmann ', ' Vitodens 200 ', 2018, '2028-05-31', 12, '2027-01-15', '${O}'`));
ok(H && H.customer_id === K1 && H.site_id === S1 && H.maker === 'Viessmann' && H.model === 'Vitodens 200' && H.built_year === 2018 && day(H.warranty_until) === '2028-05-31',
  'Anlage mit Kunde, Liegenschaft, Hersteller, Modell, Baujahr und Garantie (ohne Leerzeichen am Rand)');
const L = await one(A, mach('name, kind, site_id, interval_months, service_date', `'Lift Seeblick 2', 'Lift', '${S1b}', 6, '2027-03-01'`));
ok(L && L.customer_id === K1 && L.site_id === S1b, 'Nur Einsatzort angegeben: Kunde vom Einsatzort übernommen');
const G = await one(A, mach('name, kind, maker', `'Sprühgerät', 'Sprühgerät', ''`));
ok(G && G.customer_id === null && G.site_id === null && G.maker === null, 'Eigenes Gerät ohne Kunden wie bisher; leerer Hersteller wird leer');
ok((await err(A, mach('name, customer_id, site_id', `'Falsch', '${K2}', '${S1}'`))).includes('anderen Kunden'), 'Einsatzort eines anderen Kunden: abgelehnt');
ok((await err(A, mach('name, customer_id', `'Fremd', '${KB}'`))).includes('Kunde nicht gefunden'), 'Kunde einer anderen Firma: abgelehnt');
ok((await err(A, mach('name, site_id', `'Fremd', '${SB}'`))).includes('Einsatzort nicht gefunden'), 'Einsatzort einer anderen Firma: abgelehnt');
ok((await err(A, mach('name, built_year', `'Alt', 1899`))).length > 0 && (await err(A, mach('name, built_year', `'Neu', 2101`))).length > 0, 'Baujahr nur 1900 bis 2100');
ok((await err(A, mach('name, maker', `'Lang', '${'x'.repeat(121)}'`))).length > 0 && (await err(A, mach('name, model', `'Lang', '${'x'.repeat(121)}'`))).length > 0,
  'Hersteller und Modell höchstens 120 Zeichen');
ok((await err(B, mach('name, customer_id', `'Fremd', '${K1}'`))).includes('Kunde nicht gefunden'), 'Andere Firma: keine Kunden der Firma 1');

// ---------- Anlagen ändern ----------
ok((await err(A, `update machines set customer_id = '${K2}' where id = '${H.id}'`)).includes('anderen Kunden'), 'Kunde wechseln, Einsatzort bleibt beim alten Kunden: abgelehnt');
await as(A, `update machines set customer_id = null, site_id = '${S2}' where id = '${L.id}'`);
ok((await row('machines', L.id)).customer_id === K2, 'Neuer Einsatzort ohne Kunden: Kunde vom Einsatzort');
await as(A, `update machines set customer_id = '${K1}', site_id = '${S1b}' where id = '${L.id}'`);
await as(A, `update machines set site_id = null where id = '${L.id}'`);
ok((await row('machines', L.id)).customer_id === K1 && (await row('machines', L.id)).site_id === null, 'Einsatzort leeren: Kunde bleibt');
await as(A, `update machines set site_id = '${S1b}' where id = '${L.id}'`);
await as(O, `update machines set notes = 'Brenner geprüft', maker = ' Viessmann AG ' where id = '${H.id}'`);
ok((await row('machines', H.id)).notes === 'Brenner geprüft' && (await row('machines', H.id)).maker === 'Viessmann AG', 'Verantwortliche Person bearbeitet die eigene Anlage');
ok(await n(W, 'customers') === 3 && await n(W, 'sites') === 3 && await n(T, 'customers') === 3, 'Mit Maschinenverwaltung (ohne Kunden-Modul) Kunden und Einsatzorte lesen');
{ await db.exec(`insert into auth.users(id,email) values ('${id('91')}','x'); insert into profiles(id,company_id,role,full_name,email,active) values ('${id('91')}','${C1}','mitarbeiter','Xaver Ohne','x',true);
    insert into permissions(profile_id, module_key, can_edit, can_delete, scope, people) values ('${id('91')}','zeiterfassung',false,false,'eigene','{}');`);
  ok(await n(id('91'), 'customers') === 0 && await n(id('91'), 'sites') === 0, 'Ohne passendes Modul: keine Kunden'); }
ok(await n(O, 'machines') === 1 && await n(W, 'machines') === 3 && await n(D, 'machines') === 0 && await n(T, 'machines') === 0 && await n(B, 'machines') === 0,
  'Lesen wie bisher: eigene, alle, ohne Modul nichts, andere Firma nichts');

// ---------- Auftrag zu einer Anlage ----------
const J1 = await one(A, job('Wartung Heizung', '2026-11-30', { customer_id: K1, site_id: S1, machine_id: H.id, assignee_id: T }));
ok(J1 && J1.machine_id === H.id, 'Wartungsauftrag mit Anlage erfasst');
ok((await err(A, job('Falsch', '2026-12-01', { customer_id: K2, machine_id: H.id }))).includes('anderen Kunden'), 'Anlage eines anderen Kunden: abgelehnt');
ok((await err(B, job('Fremd', '2026-12-01', { machine_id: H.id }))).includes('Anlage nicht gefunden'), 'Anlage einer anderen Firma: abgelehnt');
ok((await err(D, job('Ohne Recht', '2026-12-01', { customer_id: K1, machine_id: H.id }))).includes('Anlage nicht gefunden'), 'Ohne Maschinenverwaltung keine Anlage verknüpfen');
ok((await err(O, job('Nicht eigene', '2026-12-01', { customer_id: K1, machine_id: L.id }))).includes('Anlage nicht gefunden'), 'Nur Anlagen, die man sieht');
const J2 = await one(O, job('Eigene Anlage', '2026-12-02', { customer_id: K1, machine_id: H.id }));
ok(J2 && J2.machine_id === H.id, 'Eigene Anlage verknüpfen: erlaubt');
const J3 = await one(A, job('Gerät prüfen', '2026-12-03', { machine_id: G.id }));
ok(J3 && J3.machine_id === G.id, 'Eigenes Gerät ohne Kunden: Auftrag ohne Rechnungsnehmer möglich');
await as(D, `update jobs set title = 'Wartung Heizung (Jahresservice)', notes = 'Schlüssel beim Hauswart' where id = '${J1.id}'`);
ok((await row('jobs', J1.id)).title === 'Wartung Heizung (Jahresservice)' && (await row('jobs', J1.id)).machine_id === H.id, 'Disposition ohne Maschinenverwaltung ändert den Auftrag, Anlage bleibt');
ok((await err(D, `update jobs set customer_id = '${K2}', site_id = null where id = '${J1.id}'`)).includes('anderen Kunden'), 'Rechnungsnehmer wechseln, Anlage gehört dem alten Kunden: abgelehnt');
ok((await err(T, `update jobs set machine_id = null where id = '${J1.id}'`)).includes('Nur Status und Rapport'), 'Techniker ohne «bearbeiten»: Anlage nicht änderbar');

// ---------- Erledigt: Wartung im Protokoll, nächster Termin ----------
await as(T, `update jobs set status = 'erledigt', report = 'Brenner gereinigt', done_at = now() where id = '${J1.id}'`);
{ const logs = (await db.query(`select * from service_logs where machine_id = '${H.id}'`)).rows;
  ok(logs.length === 1 && logs[0].job_id === J1.id && logs[0].kind === 'service' && day(logs[0].date) === '2026-11-30'
    && logs[0].note === 'Auftrag: Wartung Heizung (Jahresservice)' && logs[0].created_by === T && logs[0].company_id === C1,
    'Erledigt: Wartung mit Datum des Einsatzes, Auftrag und Person im Protokoll der Anlage'); }
ok(day((await row('machines', H.id)).service_date) === '2027-11-30', 'Nächste Wartung = Einsatz + 12 Monate');
ok(await n(T, 'service_logs') === 0 && await n(A, 'service_logs', `job_id = '${J1.id}'`) === 1 && await n(O, 'service_logs', `job_id = '${J1.id}'`) === 1,
  'Techniker ohne Maschinenverwaltung sieht das Protokoll nicht; Admin und Verantwortliche schon');
await as(T, `update jobs set status = 'geplant' where id = '${J1.id}'`);
await as(T, `update jobs set status = 'erledigt' where id = '${J1.id}'`);
ok(await n(A, 'service_logs', `machine_id = '${H.id}'`) === 1 && day((await row('machines', H.id)).service_date) === '2027-11-30', 'Wieder geöffnet und erledigt: kein zweiter Eintrag');
await as(A, `update jobs set status = 'erledigt' where id = '${J2.id}'`);
ok(await n(A, 'service_logs', `machine_id = '${H.id}'`) === 2 && day((await row('machines', H.id)).service_date) === '2027-12-02', 'Zweiter Auftrag: eigener Eintrag, Termin weiter');

// Lift: Termin schon später als Einsatz + Intervall → bleibt
await as(A, `update machines set service_date = '2028-01-01' where id = '${L.id}'`);
const J4 = await one(A, job('Liftkontrolle', '2027-03-01', { customer_id: K1, machine_id: L.id }));
await as(A, `update jobs set status = 'erledigt' where id = '${J4.id}'`);
ok(day((await row('machines', L.id)).service_date) === '2028-01-01', 'Termin liegt schon später: bleibt');
// Monatsende
await as(A, `update machines set interval_months = 1, service_date = '2027-01-31' where id = '${L.id}'`);
const J5 = await one(A, job('Liftkontrolle Januar', '2027-01-31', { customer_id: K1, machine_id: L.id }));
await as(A, `update jobs set status = 'erledigt' where id = '${J5.id}'`);
ok(day((await row('machines', L.id)).service_date) === '2027-02-28', 'Monatsende: 31. Januar + 1 Monat = 28. Februar');
// Ohne Intervall
await as(A, `update machines set interval_months = null, service_date = '2026-12-01' where id = '${G.id}'`);
await as(A, `update jobs set status = 'erledigt' where id = '${J3.id}'`);
ok((await row('machines', G.id)).service_date === null && await n(A, 'service_logs', `job_id = '${J3.id}'`) === 1, 'Ohne Intervall: fälliger Termin gilt als erledigt');
await as(A, `update machines set service_date = '2027-06-01' where id = '${G.id}'`);
const J6 = await one(A, job('Gerät früh geprüft', '2027-02-01', { machine_id: G.id }));
await as(A, `update jobs set status = 'erledigt' where id = '${J6.id}'`);
ok(day((await row('machines', G.id)).service_date) === '2027-06-01', 'Ohne Intervall: späterer Termin bleibt');
// Abgesagt, ohne Anlage, direkt erledigt erfasst
const J7 = await one(A, job('Abgesagt', '2027-04-01', { customer_id: K1, machine_id: H.id }));
await as(A, `update jobs set status = 'abgesagt' where id = '${J7.id}'`);
ok(await n(A, 'service_logs', `job_id = '${J7.id}'`) === 0, 'Abgesagt: kein Eintrag');
const before = await n(A, 'service_logs');
const J8 = await one(A, job('Ohne Anlage', '2027-04-02', { customer_id: K1 }));
await as(A, `update jobs set status = 'erledigt' where id = '${J8.id}'`);
ok(await n(A, 'service_logs') === before, 'Auftrag ohne Anlage: kein Eintrag');
const J9 = await one(A, job('Nachgetragen', '2026-10-15', { customer_id: K1, machine_id: H.id, status: 'erledigt' }));
ok(await n(A, 'service_logs', `job_id = '${J9.id}'`) === 1 && day((await row('machines', H.id)).service_date) === '2027-12-02', 'Direkt als erledigt erfasst: Eintrag, Termin nicht zurück');

// ---------- Protokoll: Auftrag nur von der Datenbank ----------
ok((await err(A, `insert into service_logs(machine_id, kind, date, job_id) values ('${H.id}', 'service', '2027-01-01', '${J8.id}')`)).includes('automatisch'),
  'Eintrag mit Auftrag von Hand: abgelehnt');
{ const l = await one(A, `insert into service_logs(machine_id, kind, date, note) values ('${H.id}', 'reparatur', '2027-01-02', 'Pumpe') returning *`);
  ok(l && l.job_id === null, 'Eintrag ohne Auftrag wie bisher');
  ok((await err(A, `update service_logs set job_id = '${J8.id}' where id = '${l.id}'`)).includes('automatisch'), 'Auftrag nachträglich setzen: abgelehnt'); }
await as(A, `update service_logs set note = 'Auftrag: Jahresservice, Brenner gereinigt', cost = 280 where job_id = '${J1.id}'`);
ok((await one(A, `select note, cost from service_logs where job_id = '${J1.id}'`)).note.includes('Brenner'), 'Automatischen Eintrag ergänzen (Kosten, Notiz): erlaubt');

// ---------- Löschen ----------
await as(A, `delete from jobs where id = '${J2.id}'`);
ok(await n(A, 'service_logs', `machine_id = '${H.id}' and date = '2026-12-02' and job_id is null`) === 1, 'Auftrag gelöscht: Eintrag bleibt ohne Auftrag');
const LX = await one(W, mach('name, customer_id', `'Tor Backstube', '${K2}'`));
const JX = await one(A, job('Tor warten', '2027-05-03', { customer_id: K2, machine_id: LX.id, assignee_id: T }));
ok((await err(W, `delete from machines where id = '${LX.id}'`)) === '' && (await row('jobs', JX.id)).machine_id === null,
  'Anlage gelöscht (ohne «Aufträge bearbeiten»): Auftrag bleibt ohne Anlage');
await as(A, `delete from sites where id = '${S1b}'`);
ok((await row('machines', L.id)).site_id === null && (await row('machines', L.id)).customer_id === K1, 'Einsatzort gelöscht: Anlage bleibt beim Kunden');
await as(A, `delete from customers where id = '${K1}'`);
{ const h = await row('machines', H.id), j = await row('jobs', J1.id);
  ok(h && h.customer_id === null && h.site_id === null && j && j.customer_id === null && j.machine_id === H.id, 'Kunde gelöscht: Anlage und Auftrag bleiben, ohne Kunden'); }

// ---------- Zweiter Lauf ----------
const cnt = Number((await db.query('select count(*)::int c from machines')).rows[0].c);
await db.exec(mig);
ok(Number((await db.query('select count(*)::int c from machines')).rows[0].c) === cnt, 'Zweiter Lauf: Daten bleiben');
{ const t = (await db.query(`select count(*)::int c from pg_trigger where not tgisinternal and tgname in ('machines_place', 'jobs_machine', 'jobs_machine_done', 'service_logs_job')`)).rows[0].c;
  ok(t === 4, 'Vier Trigger, nicht doppelt'); }
{ const c = (await db.query(`select count(*)::int c from pg_policies where tablename in ('customers', 'sites') and policyname in ('customers_read', 'sites_read')`)).rows[0].c;
  ok(c === 2, 'Leseregeln für Kunden und Einsatzorte nicht doppelt'); }
{ const g = (await db.query(`select has_function_privilege('authenticated', 'public.jobs_machine_done()', 'execute') a, has_function_privilege('anon', 'public.machines_place_guard()', 'execute') b,
    has_function_privilege('authenticated', 'public.service_logs_job_guard()', 'execute') c`)).rows[0];
  ok(!g.a && !g.b && !g.c, 'Trigger-Funktionen nicht aufrufbar'); }

console.log(fails ? `\n${fails} FEHLER` : '\nAlle Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
