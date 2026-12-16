// Prüft die «Zählerstände» (0041_zaehler.sql) gegen PGlite: Modul nur für Firmen mit allen Modulen; Nummer, Objekt und letzter Stand
// von der Datenbank; ein Zählwerk läuft nie rückwärts (auch nachträglich erfasst), Zählerwechsel nur mit «bearbeiten», Füllstand mit
// Lieferungen; keine Ablesung in der Zukunft oder doppelt; eigene Ablesung 24 Stunden korrigieren; Rechte; andere Firmen; gelöschte
// Kunden und Personen; abgeschaltetes Modul; Dateien.
// Start: node tests/db-zaehler.test.mjs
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
  '0038_wachbuch.sql', '0039_schluessel.sql', '0040_meldung.sql']) await db.exec(read(f));
await db.exec('grant usage on schema public to service_role;');

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
// S Superadmin · A Admin Firma 1 · M und M2 Mitarbeitende (Zugriff) · E Einsatzleiterin (bearbeiten) · D Chef (bearbeiten, löschen)
// X ohne das Modul · Z geschlossenes Konto (Zugriff) · B Admin Firma 2 (Modul vom Superadmin)
const S = id('99'), A = id('a1'), M = id('71'), M2 = id('72'), E = id('e1'), D = id('d1'), X = id('81'), Z = id('83'), B = id('b1');
const C1 = id('c1'), C2 = id('c2'), C3 = id('c3');
const K = id('41'), K2 = id('42'), KB = id('49'), ST = id('61'), ST2 = id('62'), STB = id('69');
await db.exec(`
  insert into auth.users(id,email) values ('${S}','s'),('${A}','a'),('${M}','m'),('${M2}','m2'),('${E}','e'),('${D}','d'),('${X}','x'),('${Z}','z'),('${B}','b');
  insert into companies(id,name,license_count) values ('${C1}','Hauswartung Muster AG',9),('${C2}','Zweite Reinigung GmbH',2),('${C3}','Nur Zeit GmbH',2);
  insert into company_modules(company_id, module_key) select '${C1}', key from modules;
  insert into company_modules(company_id, module_key) select '${C2}', key from modules where key <> 'maschinen';
  insert into company_modules(company_id, module_key) values ('${C3}', 'zeiterfassung');
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${S}',null,'superadmin','Sepp Super','s',true), ('${A}','${C1}','admin','Anna Admin','a',true),
    ('${M}','${C1}','mitarbeiter','Mia Hauswart','m',true), ('${M2}','${C1}','mitarbeiter','Max Reiniger','m2',true),
    ('${E}','${C1}','mitarbeiter','Eva Einsatz','e',true), ('${D}','${C1}','mitarbeiter','Dario Chef','d',true),
    ('${X}','${C1}','mitarbeiter','Xaver Ohne','x',true), ('${Z}','${C1}','mitarbeiter','Zora Weg','z',true),
    ('${B}','${C2}','admin','Bea Zwei','b',true);
  update profiles set active = false where id = '${Z}';  -- Konto schliessen wie in der App (closed_at setzt der Trigger)
  insert into customers(id, company_id, name) values ('${K}', '${C1}', 'Verwaltung Seeblick'), ('${K2}', '${C1}', 'Schulhaus Au'), ('${KB}', '${C2}', 'Fremdkunde');
  insert into sites(id, company_id, customer_id, name) values ('${ST}', '${C1}', '${K}', 'Seestrasse 12'), ('${ST2}', '${C1}', '${K2}', 'Turnhalle'),
    ('${STB}', '${C2}', '${KB}', 'Fremdort');
`);


const mig = read('0041_zaehler.sql');
await db.exec(mig);
ok(true, 'Migration 0041 läuft ohne Fehler');
const mods = async (c) => (await db.query(`select module_key from company_modules where company_id = '${c}'`)).rows.map((r) => r.module_key);
ok((await db.query(`select label from modules where key = 'zaehler'`)).rows[0]?.label === 'Zählerstände', 'Neues Modul «Zählerstände» ist eingetragen');
ok((await mods(C1)).includes('zaehler'), 'Firma mit allen Modulen bekommt das neue Modul');
ok(!(await mods(C2)).includes('zaehler') && !(await mods(C3)).includes('zaehler'), 'Firmen mit einzelnen Modulen bekommen es nicht');
await db.exec(`delete from company_modules where company_id = '${C1}' and module_key = 'zaehler'`);
await db.exec(mig);
ok(!(await mods(C1)).includes('zaehler'), 'Zweiter Lauf: schaltet ein vom Superadmin abgeschaltetes Modul nicht wieder ein');
await db.exec(`insert into company_modules(company_id, module_key) values ('${C1}', 'zaehler'), ('${C2}', 'zaehler') on conflict do nothing`);
await db.exec(`insert into permissions(profile_id, module_key, can_edit, can_delete, scope, people) values
  ('${M}','zaehler',false,false,'eigene','{}'), ('${M2}','zaehler',false,false,'alle','{}'), ('${Z}','zaehler',false,false,'alle','{}'),
  ('${E}','zaehler',true,false,'alle','{}'), ('${D}','zaehler',true,true,'alle','{}'), ('${X}','zeiterfassung',false,false,'eigene','{}')
  on conflict do nothing`);

async function as(uid, q) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const err = async (uid, q) => { try { await as(uid, q); return ''; } catch (e) { return e.message; } };
const one = async (uid, q) => (await as(uid, q)).rows[0];
const n = async (uid, t, w = 'true') => Number((await one(uid, `select count(*)::int c from ${t} where ${w}`)).c);
const val = async (uid, q) => Object.values(await one(uid, q))[0];
const meter = async (m) => (await db.query(`select * from meters where id = '${m}'`)).rows[0];
const reading = async (r) => (await db.query(`select * from meter_readings where id = '${r}'`)).rows[0];
const noChange = async (uid, q) => { try { const r = await as(uid, q); return r.affectedRows === 0; } catch { return true; } };
const num = (x) => (x === null || x === undefined ? null : Number(x));
// ohne Trigger (nur für den Test: eine Ablesung älter machen)
const raw = async (q) => { await db.exec(`set session_replication_role = replica; ${q}; set session_replication_role = origin;`); };
const T = (d) => `'${d}'::timestamptz`;

ok(await n(M, 'customers') > 0 && await n(M, 'sites') > 0 && await n(X, 'customers') === 0, 'Mit dem Modul Kunden und Einsatzorte lesen (zum Zuordnen), ohne Modul nicht');
ok(await val(S, `select 1`) === 1 && (await db.query(`select meter_num(1234567.5) a, meter_num(12) b, meter_num(0.125) c, meter_num(1000.0) d`)).rows[0].a === '1’234’567.5',
  'Zahl für Fehlermeldungen mit Apostroph');
{ const r = (await db.query(`select meter_num(12) b, meter_num(0.125) c, meter_num(1000.0) d, meter_num(0) e`)).rows[0];
  ok(r.b === '12' && r.c === '0.125' && r.d === '1’000' && r.e === '0', `Ganze Zahlen ohne Dezimalpunkt (${r.b}, ${r.c}, ${r.d}, ${r.e})`); }

// ---------- Messstellen erfassen ----------
const W = await one(E, `insert into meters(label, kind, unit, meter_no, customer_id, site_id, location, cycle, notes, no, last_value, last_at, created_by, object_name, capacity)
  values ('  Wasser Hauptzähler ', 'wasser', ' m³ ', ' 12345678 ', '${K}', '${ST}', ' Keller, Raum 3 ', 'monat', ' Plombe rot ', 99, 5, now(), '${A}', 'Falsch', 500) returning *`);
ok(W?.no === 1 && W.company_id === C1 && W.created_by === E, 'Messstelle mit «bearbeiten»: Nummer 1 (Z-1), Firma und Person von der Datenbank');
ok(W.last_value === null && W.last_at === null && W.capacity === null, 'Letzter Stand nur von der Datenbank; Tankinhalt nur beim Füllstand');
ok(W.label === 'Wasser Hauptzähler' && W.unit === 'm³' && W.meter_no === '12345678' && W.location === 'Keller, Raum 3' && W.notes === 'Plombe rot', 'Angaben ohne Leerzeichen am Rand');
ok(W.object_name === 'Verwaltung Seeblick · Seestrasse 12' && W.mode === 'zaehler' && num(W.factor) === 1, 'Objekt als Text; Standard: Zählwerk, Faktor 1');
const Oe = await one(D, `insert into meters(label, kind, mode, unit, site_id, cycle, capacity) values ('Heizöltank', 'oel', 'bestand', 'l', '${ST2}', 'monat', 6000) returning *`);
ok(Oe.no === 2 && Oe.customer_id === K2 && Oe.object_name === 'Schulhaus Au · Turnhalle' && num(Oe.capacity) === 6000, 'Füllstand mit Tankinhalt; nur Einsatzort gewählt: Kunde kommt vom Einsatzort');
const St = await one(A, `insert into meters(label, factor, customer_id) values ('Allgemeinstrom', 40, '${K}') returning *`);
ok(St.no === 3 && St.kind === 'strom' && St.unit === 'kWh' && num(St.factor) === 40 && St.cycle === 'monat' && St.object_name === 'Verwaltung Seeblick',
  'Admin erfasst; Standard Strom, kWh, monatlich; Wandlerfaktor');
ok((await err(M, `insert into meters(label) values ('Darf nicht')`)).length > 0 && (await err(X, `insert into meters(label) values ('Darf nicht')`)).length > 0,
  'Messstellen nur mit «bearbeiten» erfassen (nicht mit «Zugriff», nicht ohne Modul)');
ok((await err(E, `insert into meters(label, customer_id) values ('Fremd', '${KB}')`)).includes('Kunde nicht gefunden'), 'Kunde einer anderen Firma lässt sich nicht zuordnen');
ok((await err(E, `insert into meters(label, customer_id, site_id) values ('Falsch', '${K}', '${ST2}')`)).includes('Einsatzort nicht gefunden'), 'Einsatzort nur vom gewählten Kunden');
ok((await err(E, `insert into meters(label) values ('x')`)).length > 0 && (await err(E, `insert into meters(label, kind) values ('Falsch', 'dampf')`)).length > 0
  && (await err(E, `insert into meters(label, factor) values ('Null', 0)`)).length > 0 && (await err(E, `insert into meters(label, cycle) values ('Falsch', 'taeglich')`)).length > 0
  && (await err(E, `insert into meters(label, unit) values ('Ohne', ' ')`)).length > 0, 'Bezeichnung mind. 2 Zeichen, nur bekannte Arten und Intervalle, Faktor > 0, Einheit nötig');
const WB = await one(B, `insert into meters(label, customer_id) values ('Fremdzähler', '${KB}') returning *`);
ok(WB.no === 1 && WB.company_id === C2, 'Nummern zählen pro Firma');
ok(await n(M, 'meters') === 3 && await n(X, 'meters') === 0 && await n(B, 'meters') === 1 && await n(S, 'meters') === 0,
  'Alle mit dem Modul sehen die Messstellen der Firma; ohne Modul, andere Firma und Superadmin nicht');

// ---------- Ablesen ----------
const R1 = await one(M, `insert into meter_readings(meter_id, value, read_at, note, company_id, profile_id, person_name, kind)
  values ('${W.id}', 1000, ${T('2025-10-01 08:00+02')}, ' Erste Ablesung ', '${C2}', '${A}', 'Falsch', 'ablesung') returning *`);
ok(R1 && R1.company_id === C1 && R1.profile_id === M && R1.person_name === 'Mia Hauswart' && R1.note === 'Erste Ablesung', 'Ablesung mit «Zugriff»: Firma, Person und Name von der Datenbank');
{ const m = await meter(W.id); ok(num(m.last_value) === 1000 && +new Date(m.last_at) === +new Date('2025-10-01T08:00:00+02:00'), 'Letzter Stand nachgeführt'); }
const R2 = await one(M2, `insert into meter_readings(meter_id, value, read_at) values ('${W.id}', 1200, ${T('2025-11-01 08:00+01')}) returning *`);
ok(num((await meter(W.id)).last_value) === 1200, 'Zweite Ablesung: letzter Stand 1200');
{ const e = await err(M, `insert into meter_readings(meter_id, value, read_at) values ('${W.id}', 1100, ${T('2025-12-01 08:00+01')})`);
  ok(e.includes('kleiner als die Ablesung vom 01.11.2025 08:00') && e.includes('1’200') && e.includes('Zählerwechsel'), 'Stand kleiner als der letzte: abgelehnt mit Datum und Stand (' + e + ')'); }
{ const e = await err(M, `insert into meter_readings(meter_id, value, read_at) values ('${W.id}', 1300, ${T('2025-10-15 08:00+02')})`);
  ok(e.includes('grösser als die spätere Ablesung vom 01.11.2025'), 'Nachträglich erfasst: nicht grösser als die spätere Ablesung (' + e + ')'); }
const R15 = await one(M, `insert into meter_readings(meter_id, value, read_at) values ('${W.id}', 1100, ${T('2025-10-15 08:00+02')}) returning *`);
ok(R15 && num((await meter(W.id)).last_value) === 1200, 'Nachträglich erfasst (dazwischen): erlaubt, letzter Stand bleibt der neueste');
ok((await err(M, `insert into meter_readings(meter_id, value, read_at) values ('${W.id}', 1300, now() + interval '1 hour')`)).includes('Zukunft'), 'Nicht in der Zukunft');
ok((await err(M, `insert into meter_readings(meter_id, value, read_at) values ('${W.id}', 1300, ${T('1999-12-31 08:00+01')})`)).includes('gültigen Zeitpunkt'), 'Nicht vor dem Jahr 2000');
ok((await err(M, `insert into meter_readings(meter_id, value, read_at) values ('${W.id}', 1250, ${T('2025-11-01 08:00+01')})`)).includes('schon eine Ablesung'), 'Nicht zweimal zum selben Zeitpunkt');
ok((await err(M, `insert into meter_readings(meter_id, value) values ('${W.id}', -1)`)).length > 0, 'Kein negativer Stand');
ok((await err(M, `insert into meter_readings(meter_id, kind, value) values ('${W.id}', 'lieferung', 100)`)).includes('nur bei einem Füllstand'), 'Lieferung nur beim Füllstand');
ok((await err(X, `insert into meter_readings(meter_id, value) values ('${W.id}', 1300)`)).length > 0, 'Ohne Modul nicht ablesen');
ok((await err(B, `insert into meter_readings(meter_id, value) values ('${W.id}', 1300)`)).includes('nicht gefunden'), 'Andere Firma liest nicht ab');
ok((await err(M, `insert into meter_readings(meter_id, value, photo_path) values ('${W.id}', 1300, '${C2}/shared/x.jpg')`)).includes('Ungültiges Foto'), 'Foto nur aus dem eigenen Firmenordner');

// ---------- Zählerwechsel ----------
ok((await err(M, `insert into meter_readings(meter_id, kind, value, old_value, read_at) values ('${W.id}', 'wechsel', 0, 1300, ${T('2025-12-01 08:00+01')})`)).includes('bearbeiten'),
  'Zählerwechsel nur mit «bearbeiten»');
ok((await err(E, `insert into meter_readings(meter_id, kind, value, read_at) values ('${W.id}', 'wechsel', 0, ${T('2025-12-01 08:00+01')})`)).includes('Endstand'), 'Wechsel nur mit Endstand des alten Zählers');
ok((await err(E, `insert into meter_readings(meter_id, kind, value, old_value, read_at) values ('${W.id}', 'wechsel', 0, 1150, ${T('2025-12-01 08:00+01')})`)).includes('kleiner'),
  'Endstand des alten Zählers nicht kleiner als die letzte Ablesung');
const RW = await one(E, `insert into meter_readings(meter_id, kind, value, old_value, new_meter_no, read_at) values ('${W.id}', 'wechsel', 5, 1250, ' 87654321 ', ${T('2025-12-01 08:00+01')}) returning *`);
{ const m = await meter(W.id); ok(RW && num(m.last_value) === 5 && m.meter_no === '87654321', 'Zählerwechsel: Startstand ist der letzte Stand, neue Zählernummer übernommen'); }
ok((await err(M, `insert into meter_readings(meter_id, value, read_at) values ('${W.id}', 3, ${T('2025-12-15 08:00+01')})`)).includes('kleiner'), 'Nach dem Wechsel zählt der Startstand des neuen Zählers');
const R3 = await one(M, `insert into meter_readings(meter_id, value, read_at) values ('${W.id}', 80, ${T('2026-01-01 08:00+01')}) returning *`);
ok(R3 && num((await meter(W.id)).last_value) === 80, 'Neuer Zähler: kleiner Stand nach dem Wechsel erlaubt');
ok((await err(E, `insert into meter_readings(meter_id, kind, value, old_value, read_at) values ('${Oe.id}', 'wechsel', 0, 10, ${T('2025-12-01 08:00+01')})`)).includes('nur bei einem Zählwerk'),
  'Kein Zählerwechsel beim Füllstand');

// ---------- Füllstand und Lieferungen ----------
await as(M, `insert into meter_readings(meter_id, value, read_at) values ('${Oe.id}', 4000, ${T('2025-10-01 08:00+02')})`);
await as(M, `insert into meter_readings(meter_id, value, read_at) values ('${Oe.id}', 2500, ${T('2025-11-01 08:00+01')})`);
const L = await one(M, `insert into meter_readings(meter_id, kind, value, read_at, old_value, new_meter_no) values ('${Oe.id}', 'lieferung', 3000, ${T('2025-11-10 08:00+01')}, 5, 'x') returning *`);
await as(M, `insert into meter_readings(meter_id, value, read_at) values ('${Oe.id}', 5200, ${T('2025-12-01 08:00+01')})`);
{ const m = await meter(Oe.id);
  ok(L && L.old_value === null && L.new_meter_no === '' && num(m.last_value) === 5200, 'Füllstand: sinkt und steigt, Lieferung mit «Zugriff»; letzter Stand nur aus Ablesungen'); }
ok((await err(M, `insert into meter_readings(meter_id, kind, value) values ('${Oe.id}', 'lieferung', 0)`)).includes('Menge'), 'Lieferung nur mit Menge');
ok(await one(M, `insert into meter_readings(meter_id, value, read_at) values ('${Oe.id}', 5000, ${T('2025-11-10 08:00+01')}) returning id`),
  'Füllstand zur selben Zeit wie die Lieferung: erlaubt (gleich nach der Lieferung abgelesen)');
ok((await err(M, `insert into meter_readings(meter_id, kind, value, read_at) values ('${Oe.id}', 'lieferung', 100, ${T('2025-11-10 08:00+01')})`)).includes('schon eine Ablesung'),
  'Zwei Lieferungen zur selben Zeit: nicht erlaubt');
ok((await err(E, `update meters set mode = 'zaehler' where id = '${Oe.id}'`)).includes('nicht mehr umstellen'), 'Zählwerk/Füllstand nach der ersten Ablesung nicht umstellen');
await as(E, `update meters set mode = 'bestand', capacity = 1000 where id = '${St.id}'`);
ok((await meter(St.id)).mode === 'bestand', 'Ohne Ablesungen lässt sich umstellen');
await as(E, `update meters set mode = 'zaehler' where id = '${St.id}'`);
ok((await meter(St.id)).capacity === null, 'Zurück auf Zählwerk: Tankinhalt leer');

// ---------- Korrigieren ----------
await as(M, `update meter_readings set value = 1010, note = 'Korrigiert', profile_id = '${A}', person_name = 'Trick', company_id = '${C2}', meter_id = '${Oe.id}' where id = '${R1.id}'`);
{ const r = await reading(R1.id);
  ok(num(r.value) === 1010 && r.note === 'Korrigiert' && r.updated_at && r.profile_id === M && r.person_name === 'Mia Hauswart' && r.company_id === C1 && r.meter_id === W.id,
    'Eigene Ablesung in den ersten 24 Stunden korrigieren; Person, Firma und Messstelle bleiben'); }
ok(await noChange(M2, `update meter_readings set value = 1020 where id = '${R1.id}'`) && num((await reading(R1.id)).value) === 1010, 'Fremde Ablesung mit «Zugriff» nicht korrigieren');
ok((await err(M, `update meter_readings set value = 1500 where id = '${R1.id}'`)).includes('grösser'), 'Auch beim Korrigieren: nicht grösser als die spätere Ablesung');
ok((await err(E, `update meter_readings set kind = 'wechsel', old_value = 1 where id = '${R1.id}'`)).includes('Art der Ablesung'), 'Art der Ablesung lässt sich nicht ändern');
await raw(`update meter_readings set created_at = now() - interval '2 days' where id = '${R1.id}'`);
ok(await noChange(M, `update meter_readings set value = 1005 where id = '${R1.id}'`) && await noChange(M, `delete from meter_readings where id = '${R1.id}'`),
  'Nach 24 Stunden: eigene Ablesung nicht mehr korrigieren oder löschen');
await as(E, `update meter_readings set value = 1001 where id = '${R1.id}'`);
ok(num((await reading(R1.id)).value) === 1001, 'Mit «bearbeiten» jede Ablesung korrigieren');
await as(E, `update meter_readings set value = 85 where id = '${R3.id}'`);
ok(num((await meter(W.id)).last_value) === 85, 'Korrektur der letzten Ablesung: letzter Stand nachgeführt');
ok(await noChange(E, `delete from meter_readings where id = '${R15.id}'`) && (await reading(R15.id)), 'Mit «bearbeiten» fremde Ablesung nicht löschen');
const R4 = await one(M, `insert into meter_readings(meter_id, value, read_at) values ('${W.id}', 90, ${T('2026-02-01 08:00+01')}) returning *`);
ok(num((await meter(W.id)).last_value) === 90, 'Neue Ablesung 90');
await as(M, `delete from meter_readings where id = '${R4.id}'`);
ok(!(await reading(R4.id)) && num((await meter(W.id)).last_value) === 85, 'Eigene Ablesung in den ersten 24 Stunden löschen: letzter Stand zurück auf 85');
await as(D, `delete from meter_readings where id = '${R3.id}'`);
{ const m = await meter(W.id); ok(num(m.last_value) === 5 && +new Date(m.last_at) === +new Date('2025-12-01T08:00:00+01:00'), 'Mit «löschen» jede Ablesung löschen; letzter Stand = Startstand nach dem Wechsel'); }

// ---------- Messstelle bearbeiten ----------
await as(E, `update meters set label = 'Wasser Haus', cycle = 'quartal', calib_until = '2027-06-30', no = 50, last_value = 9, created_by = '${M}', object_name = 'Trick', company_id = '${C2}' where id = '${W.id}'`);
{ const m = await meter(W.id);
  ok(m.label === 'Wasser Haus' && m.cycle === 'quartal' && m.calib_until, 'Bearbeiten: Bezeichnung, Intervall, Eichung');
  ok(m.no === 1 && num(m.last_value) === 5 && m.created_by === E && m.object_name === 'Verwaltung Seeblick · Seestrasse 12' && m.company_id === C1,
    'Bearbeiten ändert nie Nummer, letzten Stand, wer erfasst hat, Objekttext oder Firma'); }
await as(E, `update meters set customer_id = '${K2}', site_id = '${ST2}' where id = '${St.id}'`);
ok((await meter(St.id)).object_name === 'Schulhaus Au · Turnhalle', 'Anderes Objekt: Objekttext neu');
ok(await noChange(M, `update meters set label = 'Mitarbeiter' where id = '${W.id}'`) && (await meter(W.id)).label === 'Wasser Haus', 'Mit «Zugriff» Messstelle nicht bearbeiten');
ok(await noChange(B, `update meters set label = 'Fremd' where id = '${W.id}'`), 'Andere Firma ändert nichts');

// ---------- Stilllegen ----------
await as(E, `update meters set active = false where id = '${W.id}'`);
ok((await err(M, `insert into meter_readings(meter_id, value) values ('${W.id}', 100)`)).includes('stillgelegt'), 'Stillgelegte Messstelle: keine neuen Ablesungen');
await as(E, `update meter_readings set note = 'Nachtrag' where id = '${R2.id}'`);
ok((await reading(R2.id)).note === 'Nachtrag', 'Bestehende Ablesung lässt sich weiter korrigieren');
await as(E, `update meters set active = true where id = '${W.id}'`);

// ---------- Löschen ----------
ok(await noChange(E, `delete from meters where id = '${Oe.id}'`) && (await meter(Oe.id)), 'Mit «bearbeiten» Messstelle nicht löschen');
await as(D, `delete from meters where id = '${Oe.id}'`);
ok(!(await meter(Oe.id)) && (await db.query(`select count(*)::int c from meter_readings where meter_id = '${Oe.id}'`)).rows[0].c === 0, 'Mit «löschen»: Messstelle samt Ablesungen gelöscht');
const N4 = await one(E, `insert into meters(label) values ('Neu nach Löschen') returning *`);
ok(N4.no === 4, 'Gelöschte Nummer wird nicht wieder vergeben (Z-' + N4.no + ')');

// ---------- Gelöschte Kunden und Personen ----------
await db.exec(`delete from customers where id = '${K}'`);
{ const m = await meter(W.id); ok(m.customer_id === null && m.site_id === null && m.object_name === 'Verwaltung Seeblick · Seestrasse 12' && m.no === 1, 'Gelöschter Kunde: Messstelle bleibt mit Objektname'); }
await db.exec(`delete from profiles where id = '${M}'`);
{ const r = await reading(R1.id); ok(r && r.profile_id === null && r.person_name === 'Mia Hauswart' && num(r.value) === 1001, 'Gelöschte Person: Name bleibt bei der Ablesung'); }
await db.exec(`delete from companies where id = '${C2}'`);
ok((await db.query(`select count(*)::int c from meters where company_id = '${C2}'`)).rows[0].c === 0, 'Gelöschte Firma: ihre Messstellen werden mitgelöscht');

// ---------- Modul abgeschaltet ----------
await db.exec(`delete from company_modules where company_id = '${C1}' and module_key = 'zaehler'`);
ok(await n(A, 'meters') === 0 && await n(E, 'meter_readings') === 0, 'Abgeschaltetes Modul: nichts mehr sichtbar, auch für den Admin');
ok((await err(A, `insert into meters(label) values ('Neu')`)).length > 0 && (await err(A, `insert into meter_readings(meter_id, value) values ('${W.id}', 100)`)).length > 0,
  'Abgeschaltetes Modul: nicht erfassen, nicht ablesen');
await db.exec(`insert into company_modules(company_id, module_key) values ('${C1}', 'zaehler')`);
await db.exec(`insert into permissions(profile_id, module_key, can_edit, can_delete, scope, people) values
  ('${M2}','zaehler',false,false,'alle','{}'), ('${E}','zaehler',true,false,'alle','{}') on conflict do nothing`);

// ---------- Dateien ----------
const RF = await one(M2, `insert into meter_readings(meter_id, value, photo_path) values ('${W.id}', 120, '${C1}/shared/z1.jpg') returning *`);
ok(RF && await val(M2, `select file_visible('${C1}/shared/z1.jpg')`) === true && await val(X, `select file_visible('${C1}/shared/z1.jpg')`) === false
  && await val(E, `select file_in_use('${C1}/shared/z1.jpg')`) === true, 'Foto der Ablesung sichtbar mit dem Modul, sonst nicht; in Gebrauch');

// Regeln der neuen Tabellen verlangen das Modul
const pols = (await db.query(`select tablename t, coalesce(qual, '') || coalesce(with_check, '') q from pg_policies where tablename in ('meters', 'meter_readings')`)).rows;
ok(pols.length === 8 && pols.every((r) => /has_module/.test(r.q)), `Alle ${pols.length} Regeln der neuen Tabellen verlangen das Modul`);
ok(!(await db.query(`select has_table_privilege('authenticated', 'meter_counters', 'select') p`)).rows[0].p, 'Zähler für niemanden lesbar');
const src = (await db.query(`select prosrc from pg_proc where proname = 'file_in_use'`)).rows[0].prosrc + (await db.query(`select prosrc from pg_proc where proname = 'file_visible'`)).rows[0].prosrc;
const cols = (await db.query(`select table_name t, column_name c from information_schema.columns where table_schema = 'public'
  and table_name not like 'backup\\_%' and (column_name ~ '(^|_)path$' or column_name in ('photos', 'layout'))`)).rows;
const missing = cols.filter(({ t, c }) => (src.match(new RegExp(`\\b${t} x where[^)]*x\\.${c}\\b`, 'g')) ?? []).length < 2).map(({ t, c }) => `${t}.${c}`);
ok(missing.length === 0, `Alle ${cols.length} Spalten mit Dateipfaden stehen in file_visible und file_in_use` + (missing.length ? ' – fehlt: ' + missing.join(', ') : ''));
const helpers = (await db.query(`select p.proname, has_function_privilege('authenticated', p.oid, 'execute') x from pg_proc p
  where p.proname in ('meter_person', 'meter_num', 'meter_sync')`)).rows;
ok(helpers.length === 3 && helpers.every((h) => !h.x), 'Hilfsfunktionen für Benutzer nicht aufrufbar');

console.log(fails ? `\n${fails} FEHLER` : '\nAlle Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
