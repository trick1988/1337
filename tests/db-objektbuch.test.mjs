// Prüft das «Objektbuch» (0042_objektbuch.sql) gegen PGlite: Modul nur für Firmen mit allen Modulen; Objekt und Firma von der Datenbank;
// Räume und Leistungen nur mit «bearbeiten»; Geltungsbereich (Raum, Raumart, ganzes Objekt); Wochentage und Intervall bereinigt;
// Kalkulation nur mit «bearbeiten» sichtbar; Löschen mit «löschen» samt Räumen, Leistungen und Kalkulation; andere Firmen; gelöschte
// Kunden und Personen; abgeschaltetes Modul.
// Start: node tests/db-objektbuch.test.mjs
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
  '0038_wachbuch.sql', '0039_schluessel.sql', '0040_meldung.sql', '0041_zaehler.sql']) await db.exec(read(f));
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



const mig = read('0042_objektbuch.sql');
await db.exec(mig);
ok(true, 'Migration 0042 läuft ohne Fehler');
const mods = async (c) => (await db.query(`select module_key from company_modules where company_id = '${c}'`)).rows.map((r) => r.module_key);
ok((await db.query(`select label, sort from modules where key = 'objektbuch'`)).rows[0]?.label === 'Objektbuch', 'Neues Modul «Objektbuch» ist eingetragen');
ok((await mods(C1)).includes('objektbuch'), 'Firma mit allen Modulen bekommt das neue Modul');
ok(!(await mods(C2)).includes('objektbuch') && !(await mods(C3)).includes('objektbuch'), 'Firmen mit einzelnen Modulen bekommen es nicht');
await db.exec(`delete from company_modules where company_id = '${C1}' and module_key = 'objektbuch'`);
await db.exec(mig);
ok(!(await mods(C1)).includes('objektbuch'), 'Zweiter Lauf: schaltet ein vom Superadmin abgeschaltetes Modul nicht wieder ein');
await db.exec(`insert into company_modules(company_id, module_key) values ('${C1}', 'objektbuch'), ('${C2}', 'objektbuch') on conflict do nothing`);
await db.exec(`insert into permissions(profile_id, module_key, can_edit, can_delete, scope, people) values
  ('${M}','objektbuch',false,false,'eigene','{}'), ('${M2}','objektbuch',false,false,'alle','{}'), ('${Z}','objektbuch',false,false,'alle','{}'),
  ('${E}','objektbuch',true,false,'alle','{}'), ('${D}','objektbuch',true,true,'alle','{}'), ('${X}','zeiterfassung',false,false,'eigene','{}')
  on conflict do nothing`);

async function as(uid, q) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const err = async (uid, q) => { try { await as(uid, q); return ''; } catch (e) { return e.message; } };
const one = async (uid, q) => (await as(uid, q)).rows[0];
const n = async (uid, t, w = 'true') => Number((await one(uid, `select count(*)::int c from ${t} where ${w}`)).c);
const noChange = async (uid, q) => { try { const r = await as(uid, q); return r.affectedRows === 0; } catch { return true; } };
const row = async (t, i) => (await db.query(`select * from ${t} where id = '${i}'`)).rows[0];
const num = (x) => (x === null || x === undefined ? null : Number(x));

ok(await n(M, 'customers') > 0 && await n(X, 'customers') === 0, 'Mit dem Modul Kunden lesen (zum Zuordnen), ohne Modul nicht');

// ---------- Objektbücher ----------
const OB = await one(E, `insert into obj_books(title, customer_id, site_id, contact, access, work_hours, waste, storage, notes, created_by, object_name)
  values ('  Unterhaltsreinigung Büro ', '${K}', '${ST}', ' Herr Muster, 044 000 00 00 ', ' Badge beim Empfang ', ' Mo–Fr ab 18 Uhr ', ' Container im Hof ',
  ' Putzraum UG ', ' Neu ab Januar ', '${A}', 'Falsch') returning *`);
ok(OB && OB.company_id === C1 && OB.created_by === E && OB.object_name === 'Verwaltung Seeblick · Seestrasse 12', 'Objektbuch mit «bearbeiten»: Firma, Person und Objekt von der Datenbank');
ok(OB.title === 'Unterhaltsreinigung Büro' && OB.contact === 'Herr Muster, 044 000 00 00' && OB.access === 'Badge beim Empfang' && OB.work_hours === 'Mo–Fr ab 18 Uhr'
  && OB.waste === 'Container im Hof' && OB.storage === 'Putzraum UG' && OB.notes === 'Neu ab Januar' && OB.active === true, 'Angaben ohne Leerzeichen am Rand, aktiv');
ok((await err(E, `insert into obj_books(title, company_id) values ('Fremde Firma', '${C2}')`)).length > 0, 'Objektbuch für eine andere Firma: abgelehnt');
const OB2 = await one(D, `insert into obj_books(site_id) values ('${ST2}') returning *`);
ok(OB2.title === 'Unterhaltsreinigung' && OB2.customer_id === K2 && OB2.object_name === 'Schulhaus Au · Turnhalle', 'Standardtitel; nur Einsatzort gewählt: Kunde vom Einsatzort');
const OBA = await one(A, `insert into obj_books(title) values ('Ohne Objekt') returning *`);
ok(OBA.object_name === '' && OBA.customer_id === null, 'Admin erfasst; ohne Objekt geht auch');
ok((await err(M, `insert into obj_books(title) values ('Darf nicht')`)).length > 0 && (await err(X, `insert into obj_books(title) values ('Darf nicht')`)).length > 0,
  'Objektbücher nur mit «bearbeiten» erfassen (nicht mit «Zugriff», nicht ohne Modul)');
ok((await err(E, `insert into obj_books(customer_id) values ('${KB}')`)).includes('Kunde nicht gefunden'), 'Kunde einer anderen Firma lässt sich nicht zuordnen');
ok((await err(E, `insert into obj_books(customer_id, site_id) values ('${K}', '${ST2}')`)).includes('Einsatzort nicht gefunden'), 'Einsatzort nur vom gewählten Kunden');
ok((await err(E, `insert into obj_books(title) values ('x')`)).length > 0, 'Titel mit mindestens 2 Zeichen');
const OBB = await one(B, `insert into obj_books(title, customer_id) values ('Fremdobjekt', '${KB}') returning *`);
ok(OBB.company_id === C2, 'Andere Firma erfasst eigene Objektbücher');
ok(await n(M, 'obj_books') === 3 && await n(X, 'obj_books') === 0 && await n(B, 'obj_books') === 1 && await n(S, 'obj_books') === 0,
  'Alle mit dem Modul sehen die Objektbücher der Firma; ohne Modul, andere Firma und Superadmin nicht');
await as(E, `update obj_books set title = 'Unterhaltsreinigung Büros', company_id = '${C2}', created_by = '${A}', object_name = 'X' where id = '${OB.id}'`);
{ const b = await row('obj_books', OB.id); ok(b.title === 'Unterhaltsreinigung Büros' && b.company_id === C1 && b.created_by === E && b.object_name === 'Verwaltung Seeblick · Seestrasse 12',
  'Ändern: Titel ja; Firma, Person und Objekt bleiben'); }
await as(E, `update obj_books set customer_id = '${K2}', site_id = null where id = '${OB2.id}'`);
ok((await row('obj_books', OB2.id)).object_name === 'Schulhaus Au', 'Anderes Objekt gewählt: Objektname neu');
ok(await noChange(M, `update obj_books set title = 'Von Mia' where id = '${OB.id}'`) && (await row('obj_books', OB.id)).title === 'Unterhaltsreinigung Büros',
  'Mit «Zugriff» nichts ändern');
ok(await noChange(B, `update obj_books set title = 'Fremd' where id = '${OB.id}'`), 'Andere Firma ändert nichts');

// ---------- Räume ----------
const R1 = await one(E, `insert into obj_rooms(book_id, floor, name, kind, area, cover, notes, sort, company_id) values
  ('${OB.id}', ' EG ', ' Büro 1 ', 'buero', 24.5, 'teppich', ' Fenster gross ', 1, '${C2}') returning *`);
ok(R1 && R1.company_id === C1 && R1.floor === 'EG' && R1.name === 'Büro 1' && num(R1.area) === 24.5 && R1.cover === 'teppich' && R1.notes === 'Fenster gross',
  'Raum: Firma vom Objektbuch, Angaben ohne Leerzeichen am Rand');
const R2 = await one(E, `insert into obj_rooms(book_id, floor, name, kind, area) values ('${OB.id}', 'EG', 'Büro 2', 'buero', 18) returning *`);
const R3 = await one(E, `insert into obj_rooms(book_id, floor, name, kind, area, cover) values ('${OB.id}', 'EG', 'WC Damen', 'sanitaer', 9, 'stein') returning *`);
const R4 = await one(A, `insert into obj_rooms(book_id, name, kind) values ('${OB.id}', 'Lager', 'lager') returning *`);
ok(R2 && R3 && R4 && R4.area === null && R4.cover === '' && R4.floor === '', 'Weitere Räume; Fläche und Belag dürfen fehlen');
ok((await err(M, `insert into obj_rooms(book_id, name) values ('${OB.id}', 'Darf nicht')`)).length > 0, 'Räume nur mit «bearbeiten»');
ok((await err(B, `insert into obj_rooms(book_id, name) values ('${OB.id}', 'Fremd')`)).includes('Objektbuch nicht gefunden'), 'Kein Raum im Objektbuch einer anderen Firma');
ok((await err(E, `insert into obj_rooms(book_id, name, kind) values ('${OB.id}', 'Falsch', 'turm')`)).length > 0
  && (await err(E, `insert into obj_rooms(book_id, name, area) values ('${OB.id}', 'Null', 0)`)).length > 0
  && (await err(E, `insert into obj_rooms(book_id, name, cover) values ('${OB.id}', 'Belag', 'glas')`)).length > 0
  && (await err(E, `insert into obj_rooms(book_id, name) values ('${OB.id}', ' ')`)).length > 0, 'Nur bekannte Raumarten und Beläge, Fläche > 0, Name nötig');
await as(E, `update obj_rooms set area = 26, book_id = '${OB2.id}', company_id = '${C2}' where id = '${R1.id}'`);
{ const r = await row('obj_rooms', R1.id); ok(num(r.area) === 26 && r.book_id === OB.id && r.company_id === C1, 'Raum ändern: Fläche ja; Objektbuch und Firma bleiben'); }
ok(await n(M, 'obj_rooms') === 4 && await n(X, 'obj_rooms') === 0 && await n(B, 'obj_rooms') === 0, 'Räume lesen mit dem Modul; ohne Modul und andere Firma nicht');
ok(await noChange(M, `update obj_rooms set name = 'X' where id = '${R2.id}'`) && await noChange(M, `delete from obj_rooms where id = '${R2.id}'`), 'Mit «Zugriff» Räume weder ändern noch entfernen');

// ---------- Leistungen ----------
const T1 = await one(E, `insert into obj_tasks(book_id, room_kind, title, freq, days, minutes, notes, company_id) values
  ('${OB.id}', 'buero', '  Papierkörbe leeren ', 'woche', '{5,1,3,3,2,4}', 1, ' Abfall trennen ', '${C2}') returning *`);
ok(T1 && T1.company_id === C1 && T1.title === 'Papierkörbe leeren' && T1.notes === 'Abfall trennen', 'Leistung für eine Raumart: Firma vom Objektbuch, Text bereinigt');
ok(JSON.stringify(T1.days) === '[1,2,3,4,5]' && T1.times === 5, 'Wochentage sortiert und ohne Doppel; Anzahl pro Woche = Anzahl Tage (' + JSON.stringify(T1.days) + ', ' + T1.times + ')');
const T2 = await one(E, `insert into obj_tasks(book_id, room_id, title, freq, times, every, days, perf) values ('${OB.id}', '${R3.id}', 'Boden nass reinigen', 'monat', 2, 1, '{1,2}', 80) returning *`);
ok(T2 && T2.room_id === R3.id && T2.room_kind === null && JSON.stringify(T2.days) === '[]' && T2.times === 2 && num(T2.perf) === 80, 'Leistung für einen Raum; Wochentage nur bei «pro Woche»');
const T3 = await one(E, `insert into obj_tasks(book_id, title, freq, times, every, minutes) values ('${OB.id}', 'Abfall zur Sammelstelle', 'bedarf', 4, 3, 10) returning *`);
ok(T3 && T3.room_id === null && T3.room_kind === null && T3.times === 1 && T3.every === 1, 'Ganzes Objekt; «nach Bedarf» ohne Anzahl und Rhythmus');
const T4 = await one(E, `insert into obj_tasks(book_id, title, freq, times, every, minutes) values ('${OB.id}', 'Fenster reinigen', 'woche', 1, 2, 30) returning *`);
ok(T4 && T4.times === 1 && T4.every === 2, 'Alle 2 Wochen');
const T5 = await one(E, `insert into obj_tasks(book_id, room_id, room_kind, title) values ('${OB.id}', '${R1.id}', 'sanitaer', 'Raum gewinnt') returning *`);
ok(T5 && T5.room_id === R1.id && T5.room_kind === null, 'Raum und Raumart zusammen: der Raum gilt');
ok((await err(E, `insert into obj_tasks(book_id, title, days) values ('${OB.id}', 'Falscher Tag', '{0,8}')`)).includes('Ungültiger Wochentag'), 'Nur Wochentage 1 bis 7');
ok((await err(E, `insert into obj_tasks(book_id, title, times) values ('${OB.id}', 'Zu oft', 9)`)).includes('Höchstens 7 Mal pro Woche'), 'Höchstens 7 Mal pro Woche');
ok((await err(E, `insert into obj_tasks(book_id, room_id, title) values ('${OB2.id}', '${R1.id}', 'Fremder Raum')`)).includes('Raum nicht gefunden'), 'Raum nur aus demselben Objektbuch');
ok((await err(E, `insert into obj_tasks(book_id, title, freq) values ('${OB.id}', 'Falsch', 'taeglich')`)).length > 0
  && (await err(E, `insert into obj_tasks(book_id, title, room_kind) values ('${OB.id}', 'Falsch', 'turm')`)).length > 0
  && (await err(E, `insert into obj_tasks(book_id, title, perf) values ('${OB.id}', 'Null', 0)`)).length > 0
  && (await err(E, `insert into obj_tasks(book_id, title, minutes) values ('${OB.id}', 'Minus', -1)`)).length > 0
  && (await err(E, `insert into obj_tasks(book_id, title) values ('${OB.id}', 'x')`)).length > 0, 'Nur bekannte Intervalle und Raumarten, Leistungswert > 0, Minuten ≥ 0, Titel nötig');
ok((await err(M, `insert into obj_tasks(book_id, title) values ('${OB.id}', 'Darf nicht')`)).length > 0 && (await err(B, `insert into obj_tasks(book_id, title) values ('${OB.id}', 'Fremd')`)).length > 0,
  'Leistungen nur mit «bearbeiten» und nur in der eigenen Firma');
await as(E, `update obj_tasks set freq = 'jahr', times = 2, days = '{1}', book_id = '${OB2.id}' where id = '${T4.id}'`);
{ const t = await row('obj_tasks', T4.id); ok(t.freq === 'jahr' && t.times === 2 && JSON.stringify(t.days) === '[]' && t.book_id === OB.id, 'Leistung ändern: 2× pro Jahr; Objektbuch bleibt'); }
ok(await n(M, 'obj_tasks') === 5 && await n(B, 'obj_tasks') === 0 && await n(X, 'obj_tasks') === 0, 'Leistungen lesen mit dem Modul');
ok(await noChange(M, `update obj_tasks set title = 'X' where id = '${T1.id}'`) && await noChange(M, `delete from obj_tasks where id = '${T1.id}'`), 'Mit «Zugriff» Leistungen weder ändern noch entfernen');

// Raum entfernen: seine Leistungen gehen mit, die der Raumart bleiben
await as(E, `delete from obj_rooms where id = '${R1.id}'`);
ok(!(await row('obj_tasks', T5.id)) && !!(await row('obj_tasks', T1.id)), 'Raum entfernt: Leistungen für diesen Raum gehen mit, die der Raumart bleiben');

// ---------- Kalkulation ----------
const CA = await one(E, `insert into obj_calc(book_id, rate, extra_pct, material, notes, company_id, updated_by) values ('${OB.id}', 48.5, 12, 80, ' Offerte 2027 ', '${C2}', '${A}') returning *`);
ok(CA && CA.company_id === C1 && CA.updated_by === E && num(CA.rate) === 48.5 && num(CA.extra_pct) === 12 && num(CA.material) === 80 && CA.notes === 'Offerte 2027',
  'Kalkulation mit «bearbeiten»: Firma und Person von der Datenbank');
ok(await n(E, 'obj_calc') === 1 && await n(D, 'obj_calc') === 1 && await n(A, 'obj_calc') === 1, 'Kalkulation sehen: wer bearbeiten darf und der Admin');
ok(await n(M, 'obj_calc') === 0 && await n(M2, 'obj_calc') === 0 && await n(X, 'obj_calc') === 0 && await n(B, 'obj_calc') === 0, 'Mit «Zugriff» keine Preise; andere Firma auch nicht');
ok((await err(M, `insert into obj_calc(book_id, rate) values ('${OB2.id}', 10)`)).length > 0, 'Mit «Zugriff» keine Kalkulation anlegen');
ok((await err(E, `insert into obj_calc(book_id, rate) values ('${OB.id}', 50)`)).length > 0, 'Pro Objektbuch eine Kalkulation');
ok((await err(B, `insert into obj_calc(book_id, rate) values ('${OB.id}', 50)`)).length > 0, 'Andere Firma: keine Kalkulation fürs fremde Objektbuch');
ok((await err(E, `insert into obj_calc(book_id, rate) values ('${OB2.id}', -1)`)).length > 0 && (await err(E, `insert into obj_calc(book_id, extra_pct) values ('${OB2.id}', 400)`)).length > 0,
  'Stundensatz ≥ 0, Zuschlag in vernünftigen Grenzen');
await as(D, `update obj_calc set rate = 52, book_id = '${OB2.id}' where id = '${CA.id}'`);
{ const c = await row('obj_calc', CA.id); ok(num(c.rate) === 52 && c.book_id === OB.id && c.updated_by === D, 'Kalkulation ändern: Satz ja; Objektbuch bleibt; zuletzt geändert von'); }
ok(await noChange(M, `update obj_calc set rate = 1 where id = '${CA.id}'`), 'Mit «Zugriff» Kalkulation nicht ändern');

// ---------- Gelöschte Kunden und Personen ----------
const KT = id('43');
await db.exec(`insert into customers(id, company_id, name) values ('${KT}', '${C1}', 'Wird gelöscht')`);
const OBT = await one(E, `insert into obj_books(title, customer_id) values ('Mit Kunde', '${KT}') returning *`);
await db.exec(`delete from customers where id = '${KT}'`);
{ const b = await row('obj_books', OBT.id); ok(b && b.customer_id === null && b.object_name === 'Wird gelöscht', 'Kunde gelöscht: Objektbuch bleibt, Objektname als Text'); }
await db.exec(`update obj_books set created_by = null where id = '${OB.id}'`);
await db.exec(`delete from profiles where id = '${E}'`);
{ const c = await row('obj_calc', CA.id); ok(c && c.updated_by === D, 'Person gelöscht: Kalkulation bleibt'); }

// ---------- Löschen ----------
ok(await noChange(E, `delete from obj_books where id = '${OB.id}'`) && await noChange(M, `delete from obj_books where id = '${OB.id}'`), 'Objektbuch löschen nur mit «löschen»');
await as(D, `delete from obj_books where id = '${OB.id}'`);
ok(!(await row('obj_books', OB.id)) && Number((await db.query(`select count(*)::int c from obj_rooms where book_id = '${OB.id}'`)).rows[0].c) === 0
  && Number((await db.query(`select count(*)::int c from obj_tasks where book_id = '${OB.id}'`)).rows[0].c) === 0 && !(await row('obj_calc', CA.id)),
  'Gelöscht: mit Räumen, Leistungen und Kalkulation');
ok(await noChange(B, `delete from obj_books where id = '${OB2.id}'`) && !!(await row('obj_books', OB2.id)), 'Andere Firma löscht nichts');

// ---------- Modul abgeschaltet ----------
await db.exec(`delete from company_modules where company_id = '${C1}' and module_key = 'objektbuch'`);
ok(await n(A, 'obj_books') === 0 && await n(D, 'obj_tasks') === 0 && await n(D, 'obj_calc') === 0, 'Modul abgeschaltet: auch der Admin sieht nichts mehr');
ok((await err(A, `insert into obj_books(title) values ('Gesperrt')`)).length > 0, 'Modul abgeschaltet: nichts erfassen');
await db.exec(`insert into company_modules(company_id, module_key) values ('${C1}', 'objektbuch')`);

// Regeln der neuen Tabellen verlangen das Modul
const pols = (await db.query(`select tablename t, coalesce(qual, '') || coalesce(with_check, '') q from pg_policies where tablename like 'obj\\_%'`)).rows;
ok(pols.length === 9 && pols.every((r) => /has_module/.test(r.q)), `Alle ${pols.length} Regeln der neuen Tabellen verlangen das Modul`);
const calcPol = (await db.query(`select coalesce(qual, '') q from pg_policies where tablename = 'obj_calc'`)).rows;
ok(calcPol.length === 1 && calcPol.every((r) => /has_module\('objektbuch'::text, true\)/.test(r.q)), 'Kalkulation: Regel verlangt «bearbeiten»');

console.log(fails ? `\n${fails} FEHLER` : '\nAlle Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
