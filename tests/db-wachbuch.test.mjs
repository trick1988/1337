// Prüft das «Wachbuch» (0038_wachbuch.sql) gegen PGlite: Modul nur für Firmen mit allen Modulen; Einträge mit Zeit und Nummer der
// Datenbank, Objekt als Text, nie ändern oder löschen, Nachtrag, Storno (eigene 30 Minuten, sonst «bearbeiten»), Kundenbericht an/aus,
// Gelesen, Fotos (nur wer erfasst, erste Stunde, höchstens 6, eigene Firma), Dienstanweisungen mit Fassungen und Bestätigung,
// gelöschte Kunden und Einsatzorte, abgeschaltetes Modul, Dateien.
// Start: node tests/db-wachbuch.test.mjs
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
  '0031_push.sql', '0032_artikel_eigene.sql', '0033_konten_schliessen.sql', '0034_registrierung.sql', '0035_plan_objekte.sql', '0036_rundgaenge.sql', '0037_maengel.sql']) await db.exec(read(f));
await db.exec('grant usage on schema public to service_role;');


const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
// S Superadmin · A Admin Firma 1 · G und G2 Sicherheitsangestellte (Zugriff) · E Einsatzleiterin (bearbeiten) · D Chef (bearbeiten, löschen)
// X ohne das Modul · W nur Wachbuch (Zugriff) · B Admin Firma 2 (Modul vom Superadmin)
const S = id('99'), A = id('a1'), G = id('71'), G2 = id('72'), E = id('e1'), D = id('d1'), X = id('81'), W = id('82'), B = id('b1');
const C1 = id('c1'), C2 = id('c2'), C3 = id('c3');
const K = id('41'), K2 = id('42'), KB = id('49'), ST = id('61'), ST2 = id('62'), STB = id('69');
await db.exec(`
  insert into auth.users(id,email) values ('${S}','s'),('${A}','a'),('${G}','g'),('${G2}','g2'),('${E}','e'),('${D}','d'),('${X}','x'),('${W}','w'),('${B}','b');
  insert into companies(id,name,license_count) values ('${C1}','Wachdienst Muster AG',9),('${C2}','Zweite Sicherheit GmbH',2),('${C3}','Nur Zeit GmbH',2);
  insert into company_modules(company_id, module_key) select '${C1}', key from modules;
  insert into company_modules(company_id, module_key) select '${C2}', key from modules where key <> 'maschinen';
  insert into company_modules(company_id, module_key) values ('${C3}', 'zeiterfassung');
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${S}',null,'superadmin','Sepp Super','s',true), ('${A}','${C1}','admin','Anna Admin','a',true),
    ('${G}','${C1}','mitarbeiter','Gian Wache','g',true), ('${G2}','${C1}','mitarbeiter','Gina Wache','g2',true),
    ('${E}','${C1}','mitarbeiter','Eva Einsatz','e',true), ('${D}','${C1}','mitarbeiter','Dario Chef','d',true),
    ('${X}','${C1}','mitarbeiter','Xaver Ohne','x',true), ('${W}','${C1}','mitarbeiter','Wanda Wachbuch','w',true),
    ('${B}','${C2}','admin','Bea Zwei','b',true);
  insert into customers(id, company_id, name) values ('${K}', '${C1}', 'Einkaufszentrum Glatt'), ('${K2}', '${C1}', 'Logistik Nord AG'), ('${KB}', '${C2}', 'Fremdkunde');
  insert into sites(id, company_id, customer_id, name) values ('${ST}', '${C1}', '${K}', 'Haupteingang'), ('${ST2}', '${C1}', '${K2}', 'Rampe 3'),
    ('${STB}', '${C2}', '${KB}', 'Fremdort');
`);

const mig = read('0038_wachbuch.sql');
await db.exec(mig);
ok(true, 'Migration 0038 läuft ohne Fehler');
const mods = async (c) => (await db.query(`select module_key from company_modules where company_id = '${c}'`)).rows.map((r) => r.module_key);
ok((await db.query(`select label from modules where key = 'wachbuch'`)).rows[0]?.label === 'Wachbuch', 'Neues Modul «Wachbuch» ist eingetragen');
ok((await mods(C1)).includes('wachbuch'), 'Firma mit allen Modulen bekommt das neue Modul');
ok(!(await mods(C2)).includes('wachbuch') && !(await mods(C3)).includes('wachbuch'), 'Firmen mit einzelnen Modulen bekommen es nicht');
await db.exec(`delete from company_modules where company_id = '${C1}' and module_key = 'wachbuch'`);
await db.exec(mig);
ok(!(await mods(C1)).includes('wachbuch'), 'Zweiter Lauf: schaltet ein vom Superadmin abgeschaltetes Modul nicht wieder ein');
await db.exec(`insert into company_modules(company_id, module_key) values ('${C1}', 'wachbuch'), ('${C2}', 'wachbuch') on conflict do nothing`);
await db.exec(`insert into permissions(profile_id, module_key, can_edit, can_delete, scope, people) values
  ('${G}','wachbuch',false,false,'alle','{}'), ('${G2}','wachbuch',false,false,'alle','{}'), ('${W}','wachbuch',false,false,'eigene','{}'),
  ('${E}','wachbuch',true,false,'alle','{}'), ('${D}','wachbuch',true,true,'alle','{}'), ('${X}','zeiterfassung',false,false,'eigene','{}')
  on conflict do nothing`);

async function as(uid, q) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const err = async (uid, q) => { try { await as(uid, q); return ''; } catch (e) { return e.message; } };
const one = async (uid, q) => (await as(uid, q)).rows[0];
const n = async (uid, t, w = 'true') => Number((await one(uid, `select count(*)::int c from ${t} where ${w}`)).c);
const val = async (uid, q) => Object.values(await one(uid, q))[0];
const row = async (id) => (await db.query(`select * from guard_entries where id = '${id}'`)).rows[0];
const notes = async (id) => (await db.query(`select kind, text, profile_id, person_name from guard_entry_notes where entry_id = '${id}' order by created_at, kind`)).rows;
/** Erfassungszeit eines Eintrags zurückdatieren (nur für den Test, an den Regeln vorbei) */
async function backdate(entry, minutes) {
  await db.exec(`alter table guard_entries disable trigger guard_entries_guard;
    update guard_entries set created_at = now() - interval '${minutes} minutes' where id = '${entry}';
    alter table guard_entries enable trigger guard_entries_guard;`);
}

ok(await n(W, 'customers') === 2 && await n(W, 'sites') === 2 && await n(X, 'customers') === 0, 'Nur mit dem Wachbuch: Kunden und Einsatzorte lesen (zum Zuordnen), ohne Modul nicht');

// ---------- Erfassen ----------
const E1 = await one(G, `insert into guard_entries(kind, category, priority, title, body, customer_id, site_id, services, lat, lng, no, created_by, person_name,
    created_at, voided_at, void_reason, customer_visible, object_name)
  values ('vorkommnis', 'Einbruch / Einbruchversuch', 'kritisch', '  Aufbruchspuren Notausgang ', '  Türe Notausgang Ost aufgebrochen, Polizei informiert.  ', '${K}', '${ST}',
    '{polizei,polizei,sanitaet}', 47.41, 8.56, 77, '${E}', 'Falscher Name', now() - interval '3 days', now(), 'vorgetäuscht', true, 'Falsches Objekt') returning *`);
ok(E1?.no === 1 && E1.company_id === C1 && E1.created_by === G && E1.person_name === 'Gian Wache', 'Eintrag mit «Zugriff»: Nummer 1, Firma, Person und Name von der Datenbank');
ok(E1.title === 'Aufbruchspuren Notausgang' && E1.body.startsWith('Türe Notausgang') && !E1.body.endsWith(' '), 'Titel und Text ohne Leerzeichen am Rand');
ok(E1.object_name === 'Einkaufszentrum Glatt · Haupteingang', 'Objekt als Text: Kunde · Einsatzort (' + E1.object_name + ')');
ok(E1.services.join(',') === 'polizei,sanitaet', 'Beigezogen: doppelte entfernt (' + E1.services.join(',') + ')');
ok(E1.voided_at === null && E1.void_reason === '' && Math.abs(new Date(E1.created_at).getTime() - Date.now()) < 60_000, 'Erfassungszeit von der Datenbank, Storno lässt sich nicht vortäuschen');
const E2 = await one(G, `insert into guard_entries(kind, title, body, customer_id, occurred_at) values ('uebergabe', 'Übergabe Nachtschicht', 'Schlüssel 14 fehlt im Tresor, Kamera 3 ohne Bild.', '${K}',
  now() - interval '2 hours') returning *`);
ok(E2.no === 2 && E2.object_name === 'Einkaufszentrum Glatt' && Date.now() - new Date(E2.occurred_at).getTime() > 7_000_000, 'Übergabe mit Zeitpunkt vor 2 Stunden, Objekt ohne Einsatzort');
ok((await err(G, `insert into guard_entries(title, occurred_at) values ('Zukunft', now() + interval '1 hour')`)).includes('Zukunft'), 'Zeitpunkt in der Zukunft abgelehnt');
ok((await err(G, `insert into guard_entries(title, occurred_at) values ('Zu alt', now() - interval '8 days')`)).includes('7 Tage'), 'Zeitpunkt älter als 7 Tage abgelehnt');
ok((await err(G, `insert into guard_entries(title, customer_id) values ('Fremdkunde', '${KB}')`)).includes('Kunde nicht gefunden'), 'Kunde einer anderen Firma lässt sich nicht zuordnen');
ok((await err(G, `insert into guard_entries(title, customer_id, site_id) values ('Falscher Ort', '${K}', '${ST2}')`)).includes('Einsatzort nicht gefunden')
  && (await err(G, `insert into guard_entries(title, site_id) values ('Ort ohne Kunde', '${ST}')`)).includes('Einsatzort nicht gefunden'), 'Einsatzort nur vom gewählten Kunden');
ok((await err(G, `insert into guard_entries(title, kind) values ('Falsche Art', 'party')`)).length > 0 && (await err(G, `insert into guard_entries(title, services) values ('Falsch', '{armee}')`)).length > 0
  && (await err(G, `insert into guard_entries(title, priority) values ('Falsch', 'egal')`)).length > 0, 'Nur bekannte Arten, Prioritäten und Beigezogene');
ok((await err(G, `insert into guard_entries(title) values ('ab')`)).length > 0 && (await err(G, `insert into guard_entries(title, lat) values ('Halb', 47.1)`)).length > 0
  && (await err(G, `insert into guard_entries(title, lat, lng) values ('Ausland', 52.5, 13.4)`)).length > 0, 'Titel mit mindestens 3 Zeichen; Standort nur ganz und in der Schweiz');
ok((await err(X, `insert into guard_entries(title) values ('Darf nicht')`)).length > 0, 'Ohne Modul nicht erfassen');
const EB = await one(B, `insert into guard_entries(title, customer_id, site_id) values ('Fremdeintrag', '${KB}', '${STB}') returning *`);
ok(EB.no === 1 && EB.company_id === C2, 'Nummern zählen pro Firma');
ok(await n(G2, 'guard_entries') === 2 && await n(W, 'guard_entries') === 2 && await n(X, 'guard_entries') === 0 && await n(B, 'guard_entries') === 1 && await n(S, 'guard_entries') === 0,
  'Alle mit dem Modul sehen das Wachbuch der Firma (auch mit «eigene»); ohne Modul, andere Firma und Superadmin nicht');

// ---------- Nie ändern, nie löschen ----------
const noChange = async (uid, q) => { try { const r = await as(uid, q); return r.affectedRows === 0; } catch { return true; } };
ok(await noChange(G, `update guard_entries set title = 'Geändert' where id = '${E1.id}'`) && await noChange(A, `update guard_entries set title = 'Geändert' where id = '${E1.id}'`)
  && await noChange(D, `update guard_entries set voided_at = now() where id = '${E1.id}'`), 'Niemand ändert einen Eintrag direkt, auch der Admin nicht');
ok(await noChange(D, `delete from guard_entries where id = '${E1.id}'`) && await noChange(A, `delete from guard_entries`) && (await row(E1.id)) !== undefined, 'Niemand löscht Einträge, auch der Admin nicht');
ok((await db.exec(`update guard_entries set title = 'Hintertür' where id = '${E1.id}'`).then(() => '', (e) => e.message)).includes('nicht ändern')
  && (await db.exec(`delete from guard_entries where id = '${E1.id}'`).then(() => '', (e) => e.message)).includes('nicht löschen'), 'Auch direkt in der Datenbank: nicht ändern, nicht löschen');
ok((await row(E1.id)).title === 'Aufbruchspuren Notausgang', 'Eintrag unverändert');
ok(/permission denied/.test(await err(A, `select * from guard_counters`)), 'Zähler nur für die Datenbank');

// ---------- Nachtrag ----------
await as(G2, `select guard_note('${E1.id}', '  Polizei vor Ort um 02:40, Rapport-Nr. 4711  ')`);
const nt = (await notes(E1.id)).find((x) => x.kind === 'nachtrag');
ok(nt?.text === 'Polizei vor Ort um 02:40, Rapport-Nr. 4711' && nt.profile_id === G2 && nt.person_name === 'Gina Wache', 'Nachtrag mit «Zugriff» zu fremdem Eintrag, mit Person');
ok((await err(G2, `select guard_note('${E1.id}', ' ')`)).includes('Nachtrag') && (await err(X, `select guard_note('${E1.id}', 'x y')`)).includes('nicht gefunden')
  && (await err(B, `select guard_note('${E1.id}', 'x y')`)).includes('nicht gefunden'), 'Leer, ohne Modul oder fremde Firma: kein Nachtrag');
ok((await err(G, `insert into guard_entry_notes(company_id, entry_id, kind, text) values ('${C1}', '${E1.id}', 'nachtrag', 'direkt')`)).length > 0
  && await noChange(E, `update guard_entry_notes set text = 'x'`) && await noChange(D, `delete from guard_entry_notes`), 'Verlauf lässt sich nicht selbst schreiben, ändern oder löschen');

// ---------- Stornieren ----------
const E3 = await one(G, `insert into guard_entries(kind, title) values ('info', 'Tippfehler-Eintrag') returning *`);
ok((await err(G2, `select guard_void('${E3.id}', 'Falsch erfasst')`)).includes('30 Minuten'), 'Fremden Eintrag nur mit «bearbeiten» stornieren');
ok((await err(G, `select guard_void('${E3.id}', '')`)).includes('Grund'), 'Stornieren nur mit Grund');
await as(G, `select guard_void('${E3.id}', 'Falsches Objekt gewählt')`);
const e3 = await row(E3.id);
ok(e3.voided_at !== null && e3.voided_by === G && e3.void_reason === 'Falsches Objekt gewählt' && e3.title === 'Tippfehler-Eintrag', 'Eigener Eintrag in den ersten 30 Minuten storniert; Inhalt bleibt');
ok((await notes(E3.id)).some((x) => x.kind === 'storno' && x.text === 'Falsches Objekt gewählt' && x.person_name === 'Gian Wache'), 'Storno steht im Verlauf');
ok((await err(E, `select guard_void('${E3.id}', 'Nochmals')`)).includes('schon storniert'), 'Nicht zweimal stornieren');
await backdate(E2.id, 45);
ok((await err(G, `select guard_void('${E2.id}', 'Doch nicht')`)).includes('30 Minuten'), 'Eigener Eintrag nach 30 Minuten: nur noch mit «bearbeiten»');
await as(E, `select guard_void('${E2.id}', 'Doppelt erfasst, siehe W-4')`);
ok((await row(E2.id)).voided_by === E, 'Mit «bearbeiten» auch ältere und fremde Einträge stornieren');
ok((await err(B, `select guard_void('${E1.id}', 'Fremd stornieren')`)).includes('nicht gefunden'), 'Andere Firma storniert nichts');

// ---------- Kundenbericht ----------
ok((await err(G, `select guard_visible('${E1.id}', false)`)).includes('bearbeiten'), 'Kundenbericht ändert nur, wer bearbeiten darf');
await as(E, `select guard_visible('${E1.id}', false)`);
await as(E, `select guard_visible('${E1.id}', false)`);
ok((await row(E1.id)).customer_visible === false && (await notes(E1.id)).filter((x) => x.kind === 'kunde_aus').length === 1, 'Im Kundenbericht ausgeblendet, steht einmal im Verlauf');
await as(E, `select guard_visible('${E1.id}', true)`);
ok((await row(E1.id)).customer_visible === true && (await notes(E1.id)).some((x) => x.kind === 'kunde_an'), 'Wieder eingeblendet');

// ---------- Gelesen ----------
const E4 = await one(G, `insert into guard_entries(kind, title, body, customer_id) values ('uebergabe', 'Übergabe Frühdienst', 'Alles ruhig.', '${K}') returning *`);
await as(G2, `select guard_read('${E4.id}')`);
await as(G2, `select guard_read('${E4.id}')`);
await as(E, `select guard_read('${E4.id}')`);
const rd = (await notes(E4.id)).filter((x) => x.kind === 'gelesen');
ok(rd.length === 2 && rd.some((x) => x.person_name === 'Gina Wache') && rd.some((x) => x.person_name === 'Eva Einsatz'), 'Übergabe gelesen: einmal pro Person, mit Name');
ok((await err(G, `select guard_read('${E4.id}')`)).includes('eigenen'), 'Den eigenen Eintrag nicht bestätigen');

// ---------- Fotos ----------
await as(G, `insert into guard_entry_photos(entry_id, path) values ('${E4.id}', '${C1}/shared/w4a.jpg')`);
const ph = (await db.query(`select * from guard_entry_photos where entry_id = '${E4.id}'`)).rows[0];
ok(ph?.created_by === G && ph.company_id === C1, 'Wer erfasst, hängt Fotos an (Firma und Person gesetzt)');
ok((await err(G2, `insert into guard_entry_photos(entry_id, path) values ('${E4.id}', '${C1}/shared/x.jpg')`)).length > 0
  && (await err(E, `insert into guard_entry_photos(entry_id, path) values ('${E4.id}', '${C1}/shared/x.jpg')`)).length > 0, 'Fremde Einträge: keine Fotos, auch nicht mit «bearbeiten»');
ok((await err(G, `insert into guard_entry_photos(entry_id, path) values ('${E4.id}', '${C2}/shared/fremd.jpg')`)).includes('Ungültiges Foto')
  && (await err(G, `insert into guard_entry_photos(entry_id, path) values ('${E4.id}', '${C1}/../${C2}/x.jpg')`)).includes('Ungültiges Foto'), 'Nur Dateien aus dem eigenen Firmenordner');
for (let i = 2; i <= 6; i++) await as(G, `insert into guard_entry_photos(entry_id, path) values ('${E4.id}', '${C1}/shared/w4-${i}.jpg')`);
ok((await err(G, `insert into guard_entry_photos(entry_id, path) values ('${E4.id}', '${C1}/shared/w4-7.jpg')`)).includes('Höchstens 6'), 'Höchstens 6 Fotos pro Eintrag');
ok(await noChange(G, `delete from guard_entry_photos where entry_id = '${E4.id}'`) && await noChange(A, `delete from guard_entry_photos`)
  && await n(A, 'guard_entry_photos', `entry_id = '${E4.id}'`) === 6, 'Fotos entfernt niemand');
ok((await err(G, `insert into guard_entry_photos(entry_id, path) values ('${E3.id}', '${C1}/shared/storno.jpg')`)).length > 0, 'Stornierter Eintrag: keine Fotos mehr');
await backdate(E1.id, 61);
ok((await err(G, `insert into guard_entry_photos(entry_id, path) values ('${E1.id}', '${C1}/shared/spaet.jpg')`)).length > 0, 'Nach einer Stunde keine Fotos mehr (dann Nachtrag)');
ok(await val(G2, `select file_visible('${C1}/shared/w4a.jpg')`) === true && await val(X, `select file_visible('${C1}/shared/w4a.jpg')`) === false
  && await val(A, `select file_in_use('${C1}/shared/w4a.jpg')`) === true, 'Fotos sichtbar mit dem Modul, nicht ohne; gelten als benutzt');

// ---------- Dienstanweisungen ----------
ok((await err(G, `insert into guard_orders(customer_id, title) values ('${K}', 'Darf nicht')`)).length > 0, 'Dienstanweisungen schreibt nur, wer bearbeiten darf');
const O1 = await one(E, `insert into guard_orders(customer_id, site_id, title, body, version, created_by) values ('${K}', '${ST}', '  Dienstanweisung Haupteingang ',
  'Türen um 22:00 abschliessen. Notfall: 117 / 118 / 144.', 9, '${G}') returning *`);
ok(O1.version === 1 && O1.created_by === E && O1.updated_by === E && O1.title === 'Dienstanweisung Haupteingang', 'Erste Fassung, Person von der Datenbank');
ok((await err(E, `insert into guard_orders(customer_id, title) values ('${KB}', 'Fremd')`)).includes('Kunde nicht gefunden')
  && (await err(E, `insert into guard_orders(customer_id, site_id, title) values ('${K}', '${ST2}', 'Falscher Ort')`)).includes('Einsatzort nicht gefunden')
  && (await err(E, `insert into guard_orders(customer_id, title, file_path, file_name) values ('${K}', 'Fremde Datei', '${C2}/shared/a.pdf', 'a.pdf')`)).includes('Ungültige Datei'),
  'Nur eigene Kunden, Einsatzorte und Dateien');
ok(await val(G, `select guard_order_ack('${O1.id}')`) === 1 && await val(G, `select guard_order_ack('${O1.id}')`) === 1
  && await n(A, 'guard_order_acks', `order_id = '${O1.id}'`) === 1, 'Fassung 1 bestätigt, einmal pro Person');
await as(E, `update guard_orders set body = 'Türen um 21:30 abschliessen. Notfall: 117 / 118 / 144.', version = 1 where id = '${O1.id}'`);
const o1 = await one(G, `select * from guard_orders where id = '${O1.id}'`);
ok(o1.version === 2, 'Geänderter Text gibt Fassung 2');
await as(E, `update guard_orders set site_id = null where id = '${O1.id}'`);
ok((await one(G, `select version from guard_orders where id = '${O1.id}'`)).version === 2, 'Nur der Ort geändert: Fassung bleibt');
ok(await n(G, 'guard_order_acks', `order_id = '${O1.id}' and profile_id = '${G}' and version = 2`) === 0, 'Neue Fassung ist noch nicht bestätigt');
ok(await val(G, `select guard_order_ack('${O1.id}')`) === 2, 'Fassung 2 bestätigen');
ok((await err(X, `select guard_order_ack('${O1.id}')`)).includes('nicht gefunden') && (await err(B, `select guard_order_ack('${O1.id}')`)).includes('nicht gefunden'), 'Ohne Modul oder fremde Firma: nicht bestätigen');
ok(await n(B, 'guard_orders') === 0 && await n(X, 'guard_orders') === 0 && await n(G2, 'guard_orders') === 1, 'Dienstanweisungen sieht nur die eigene Firma mit dem Modul');
ok((await as(G, `update guard_orders set title = 'Hack' where id = '${O1.id}'`)).affectedRows === 0, 'Mit «Zugriff» nichts an Dienstanweisungen ändern');
ok((await as(E, `delete from guard_orders where id = '${O1.id}'`)).affectedRows === 0, 'Ohne Löschrecht keine Dienstanweisung löschen');
const O2 = await one(E, `insert into guard_orders(customer_id, title, file_path, file_name) values ('${K2}', 'Alarmplan Rampe', '${C1}/shared/alarmplan.pdf', 'Alarmplan.pdf') returning *`);
ok(await val(G, `select file_visible('${C1}/shared/alarmplan.pdf')`) === true && await val(X, `select file_visible('${C1}/shared/alarmplan.pdf')`) === false, 'Anhang sichtbar mit dem Modul');
ok((await as(D, `delete from guard_orders where id = '${O2.id}'`)).affectedRows === 1, 'Mit Löschrecht Dienstanweisung löschen');

// ---------- Gelöschte Kunden und Einsatzorte ----------
const E5 = await one(G, `insert into guard_entries(kind, title, customer_id, site_id) values ('feststellung', 'Rolltor offen', '${K2}', '${ST2}') returning *`);
await db.exec(`delete from sites where id = '${ST2}'`);
const e5 = await row(E5.id);
ok(e5.site_id === null && e5.customer_id === K2 && e5.object_name === 'Logistik Nord AG · Rampe 3' && e5.title === 'Rolltor offen', 'Gelöschter Einsatzort: Eintrag bleibt, Objekt als Text bleibt');
await db.exec(`delete from customers where id = '${K2}'`);
const e5b = await row(E5.id);
ok(e5b.customer_id === null && e5b.object_name === 'Logistik Nord AG · Rampe 3' && e5b.no === E5.no, 'Gelöschter Kunde: Eintrag bleibt mit Objektname');
await db.exec(`delete from profiles where id = '${G2}'`);
ok((await notes(E1.id)).find((x) => x.kind === 'nachtrag')?.person_name === 'Gina Wache', 'Gelöschte Person: Name im Verlauf bleibt');
await db.exec(`delete from profiles where id = '${G}'`);
{ const e1 = await row(E1.id), e3b = await row(E3.id);
  ok(e1.created_by === null && e1.person_name === 'Gian Wache' && e1.title === 'Aufbruchspuren Notausgang' && e3b.voided_by === null && e3b.voided_at !== null && e3b.void_reason === 'Falsches Objekt gewählt',
    'Gelöschte Person, die erfasst und storniert hat: Einträge bleiben mit Name und Storno'); }
await db.exec(`delete from companies where id = '${C2}'`);
ok((await db.query(`select count(*)::int c from guard_entries where company_id = '${C2}'`)).rows[0].c === 0, 'Gelöschte Firma: ihr Wachbuch wird mitgelöscht');

// Modul abgeschaltet
await db.exec(`delete from company_modules where company_id = '${C1}' and module_key = 'wachbuch'`);
ok(await n(A, 'guard_entries') === 0 && await n(G, 'guard_entry_notes') === 0 && await n(E, 'guard_entry_photos') === 0 && await n(E, 'guard_orders') === 0,
  'Abgeschaltetes Modul: nichts mehr sichtbar, auch für den Admin');
ok((await err(A, `insert into guard_entries(title) values ('Neu')`)).length > 0 && (await err(E, `select guard_note('${E1.id}', 'Nachtrag')`)).includes('nicht gefunden')
  && (await err(E, `select guard_void('${E1.id}', 'Grund xx')`)).includes('nicht gefunden'), 'Abgeschaltetes Modul: nicht erfassen, kein Nachtrag, kein Storno');
await db.exec(`insert into company_modules(company_id, module_key) values ('${C1}', 'wachbuch')`);

// Regeln der neuen Tabellen verlangen das Modul
const pols = (await db.query(`select tablename t, coalesce(qual, '') || coalesce(with_check, '') q from pg_policies
  where tablename in ('guard_entries', 'guard_entry_photos', 'guard_entry_notes', 'guard_orders', 'guard_order_acks')`)).rows;
ok(pols.length === 10 && pols.every((r) => /has_module/.test(r.q)), `Alle ${pols.length} Regeln der neuen Tabellen verlangen das Modul`);
const src = (await db.query(`select prosrc from pg_proc where proname = 'file_in_use'`)).rows[0].prosrc + (await db.query(`select prosrc from pg_proc where proname = 'file_visible'`)).rows[0].prosrc;
const cols = (await db.query(`select table_name t, column_name c from information_schema.columns where table_schema = 'public'
  and table_name not like 'backup\\_%' and (column_name ~ '(^|_)path$' or column_name in ('photos', 'layout'))`)).rows;
const missing = cols.filter(({ t, c }) => (src.match(new RegExp(`\\b${t} x where[^)]*x\\.${c}\\b`, 'g')) ?? []).length < 2).map(({ t, c }) => `${t}.${c}`);
ok(missing.length === 0, `Alle ${cols.length} Spalten mit Dateipfaden stehen in file_visible und file_in_use` + (missing.length ? ' – fehlt: ' + missing.join(', ') : ''));

console.log(fails ? `\n${fails} FEHLER` : '\nAlle Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
