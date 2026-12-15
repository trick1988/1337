// Prüft die «Schlüssel» (0039_schluessel.sql) gegen PGlite: Modul nur für Firmen mit allen Modulen; Nummer und Objekt von der
// Datenbank; wer den Schlüssel hat, ändert nur die Funktionen (ausgeben, zurücklegen, übergeben, verloren, gefunden, Kunde, Inventur);
// lückenloser Verlauf mit Quittungsnummer und Unterschrift; Rechte (Zugriff, bearbeiten, löschen); andere Firmen; gelöschte Kunden
// und Personen; abgeschaltetes Modul; Dateien.
// Start: node tests/db-schluessel.test.mjs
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
  '0038_wachbuch.sql']) await db.exec(read(f));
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

const mig = read('0039_schluessel.sql');
await db.exec(mig);
ok(true, 'Migration 0039 läuft ohne Fehler');
const mods = async (c) => (await db.query(`select module_key from company_modules where company_id = '${c}'`)).rows.map((r) => r.module_key);
ok((await db.query(`select label from modules where key = 'schluessel'`)).rows[0]?.label === 'Schlüssel', 'Neues Modul «Schlüssel» ist eingetragen');
ok((await mods(C1)).includes('schluessel'), 'Firma mit allen Modulen bekommt das neue Modul');
ok(!(await mods(C2)).includes('schluessel') && !(await mods(C3)).includes('schluessel'), 'Firmen mit einzelnen Modulen bekommen es nicht');
await db.exec(`delete from company_modules where company_id = '${C1}' and module_key = 'schluessel'`);
await db.exec(mig);
ok(!(await mods(C1)).includes('schluessel'), 'Zweiter Lauf: schaltet ein vom Superadmin abgeschaltetes Modul nicht wieder ein');
await db.exec(`insert into company_modules(company_id, module_key) values ('${C1}', 'schluessel'), ('${C2}', 'schluessel') on conflict do nothing`);
await db.exec(`insert into permissions(profile_id, module_key, can_edit, can_delete, scope, people) values
  ('${M}','schluessel',false,false,'eigene','{}'), ('${M2}','schluessel',false,false,'alle','{}'), ('${Z}','schluessel',false,false,'alle','{}'),
  ('${E}','schluessel',true,false,'alle','{}'), ('${D}','schluessel',true,true,'alle','{}'), ('${X}','zeiterfassung',false,false,'eigene','{}')
  on conflict do nothing`);

async function as(uid, q) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const err = async (uid, q) => { try { await as(uid, q); return ''; } catch (e) { return e.message; } };
const one = async (uid, q) => (await as(uid, q)).rows[0];
const n = async (uid, t, w = 'true') => Number((await one(uid, `select count(*)::int c from ${t} where ${w}`)).c);
const val = async (uid, q) => Object.values(await one(uid, q))[0];
const row = async (k) => (await db.query(`select * from key_items where id = '${k}'`)).rows[0];
const moves = async (k) => (await db.query(`select * from key_moves where key_id = '${k}' order by created_at, kind`)).rows;
const kinds = async (k) => (await moves(k)).map((m) => m.kind).join(',');
const noChange = async (uid, q) => { try { const r = await as(uid, q); return r.affectedRows === 0; } catch { return true; } };

ok(await n(M, 'customers') > 0 && await n(M, 'sites') > 0 && await n(X, 'customers') === 0, 'Mit dem Modul Kunden und Einsatzorte lesen (zum Zuordnen), ohne Modul nicht');

// ---------- Erfassen ----------
const K1 = await one(E, `insert into key_items(label, kind, qty, customer_id, site_id, storage, notes, no, status, holder_id, holder_name, out_at, checked_at, created_by, object_name)
  values ('  Haupteingang und Keller ', 'bund', 3, '${K}', '${ST}', ' Tresor Büro, Fach 12 ', ' Rot markiert ', 99, 'aus', '${M}', 'Falsch', now(), now(), '${A}', 'Falsch') returning *`);
ok(K1?.no === 1 && K1.company_id === C1 && K1.created_by === E, 'Schlüssel mit «bearbeiten»: Nummer 1 (S-1), Firma und Person von der Datenbank');
ok(K1.status === 'da' && K1.holder_id === null && K1.holder_name === '' && K1.out_at === null && K1.checked_at === null, 'Neu immer im Tresor, ohne Halter; lässt sich nicht vortäuschen');
ok(K1.label === 'Haupteingang und Keller' && K1.storage === 'Tresor Büro, Fach 12' && K1.notes === 'Rot markiert', 'Angaben ohne Leerzeichen am Rand');
ok(K1.object_name === 'Verwaltung Seeblick · Seestrasse 12', 'Objekt als Text: Kunde · Einsatzort (' + K1.object_name + ')');
ok(await kinds(K1.id) === 'neu' && (await moves(K1.id))[0].person_name === 'Eva Einsatz', 'Verlauf: «neu» mit Name');
const K2i = await one(D, `insert into key_items(label, kind, site_id) values ('Turnhalle Badge', 'badge', '${ST2}') returning *`);
ok(K2i.no === 2 && K2i.customer_id === K2 && K2i.object_name === 'Schulhaus Au · Turnhalle', 'Nur Einsatzort gewählt: Kunde kommt vom Einsatzort');
const K3 = await one(A, `insert into key_items(label, customer_id) values ('Garage', '${K}') returning *`);
ok(K3.no === 3 && K3.object_name === 'Verwaltung Seeblick' && K3.kind === 'schluessel' && K3.qty === 1, 'Admin erfasst; Objekt ohne Einsatzort; Standard: Schlüssel, Anzahl 1');
ok((await err(M, `insert into key_items(label) values ('Darf nicht')`)).length > 0 && (await err(X, `insert into key_items(label) values ('Darf nicht')`)).length > 0,
  'Nur mit «bearbeiten» erfassen (nicht mit «Zugriff», nicht ohne Modul)');
ok((await err(E, `insert into key_items(label, customer_id) values ('Fremd', '${KB}')`)).includes('Kunde nicht gefunden'), 'Kunde einer anderen Firma lässt sich nicht zuordnen');
ok((await err(E, `insert into key_items(label, customer_id, site_id) values ('Falsch', '${K}', '${ST2}')`)).includes('Einsatzort nicht gefunden')
  && (await err(E, `insert into key_items(label, site_id) values ('Fremd', '${STB}')`)).includes('Einsatzort nicht gefunden'), 'Einsatzort nur vom gewählten Kunden und der eigenen Firma');
ok((await err(E, `insert into key_items(label) values ('x')`)).length > 0 && (await err(E, `insert into key_items(label, qty) values ('Zu viele', 100)`)).length > 0
  && (await err(E, `insert into key_items(label, kind) values ('Falsch', 'tresor')`)).length > 0, 'Bezeichnung mindestens 2 Zeichen, Anzahl 1–99, nur bekannte Arten');
ok((await err(E, `insert into key_items(label, photo_path) values ('Foto', '${C2}/shared/x.jpg')`)).includes('Ungültiges Foto')
  && (await err(E, `insert into key_items(label, photo_path) values ('Foto', '${C1}/../x.jpg')`)).includes('Ungültiges Foto'), 'Foto nur aus dem eigenen Firmenordner');
const KBx = await one(B, `insert into key_items(label, customer_id, site_id) values ('Fremdschlüssel', '${KB}', '${STB}') returning *`);
ok(KBx.no === 1 && KBx.company_id === C2, 'Nummern zählen pro Firma');
ok(await n(M, 'key_items') === 3 && await n(M2, 'key_items') === 3 && await n(X, 'key_items') === 0 && await n(B, 'key_items') === 1 && await n(S, 'key_items') === 0,
  'Alle mit dem Modul sehen die Schlüssel der Firma; ohne Modul, andere Firma und Superadmin nicht');

// ---------- Bearbeiten ----------
await as(E, `update key_items set label = 'Haupteingang, Keller', storage = 'Tresor Büro, Fach 14', qty = 4, status = 'verloren', holder_name = 'Trick', no = 50,
  object_name = 'Trick', created_by = '${M}' where id = '${K1.id}'`);
{ const k = await row(K1.id);
  ok(k.label === 'Haupteingang, Keller' && k.storage === 'Tresor Büro, Fach 14' && k.qty === 4, 'Bearbeiten: Bezeichnung, Aufbewahrung, Anzahl');
  ok(k.status === 'da' && k.holder_name === '' && k.no === 1 && k.object_name === 'Verwaltung Seeblick · Seestrasse 12' && k.created_by === E,
    'Bearbeiten ändert nie Status, Halter, Nummer, Objekttext oder wer erfasst hat');
  const g = (await moves(K1.id)).find((m) => m.kind === 'geaendert');
  ok(g && /Bezeichnung: Haupteingang und Keller → Haupteingang, Keller/.test(g.note) && /Fach 12 → Tresor Büro, Fach 14/.test(g.note) && /Anzahl: 3 → 4/.test(g.note),
    'Verlauf «geändert» mit alt → neu (' + g?.note + ')'); }
await as(E, `update key_items set customer_id = '${K2}', site_id = '${ST2}' where id = '${K3.id}'`);
ok((await row(K3.id)).object_name === 'Schulhaus Au · Turnhalle' && /Objekt: Verwaltung Seeblick → Schulhaus Au · Turnhalle/.test((await moves(K3.id)).at(-1).note),
  'Anderes Objekt: Objekttext neu, im Verlauf');
await as(E, `update key_items set customer_id = '${K}', site_id = null where id = '${K3.id}'`);
const before = (await moves(K1.id)).length;
await as(E, `update key_items set label = 'Haupteingang, Keller' where id = '${K1.id}'`);
ok((await moves(K1.id)).length === before, 'Ohne echte Änderung kein Verlaufseintrag');
ok(await noChange(M, `update key_items set label = 'Mitarbeiter' where id = '${K1.id}'`) && (await row(K1.id)).label === 'Haupteingang, Keller', 'Mit «Zugriff» nicht bearbeiten');
ok(await noChange(B, `update key_items set label = 'Fremd' where id = '${K1.id}'`), 'Andere Firma ändert nichts');
ok(await noChange(E, `update key_moves set note = 'x'`) && await noChange(D, `delete from key_moves`) && (await err(E, `insert into key_moves(company_id, key_id, kind) values ('${C1}', '${K1.id}', 'kontrolle')`)).length > 0,
  'Verlauf: niemand schreibt, ändert oder löscht direkt');

// ---------- Ausgeben ----------
ok((await err(M, `select key_out(array['${K1.id}']::uuid[], '${M}', '', null, '')`)).includes('bearbeiten'), 'Ausgeben nur mit «bearbeiten»');
ok((await err(E, `select key_out(array['${K1.id}']::uuid[], '${X}', '', null, '')`)).includes('kein Zugriff'), 'Nicht an Personen ohne das Modul');
ok((await err(E, `select key_out(array['${K1.id}']::uuid[], '${Z}', '', null, '')`)).includes('kein Zugriff'), 'Nicht an geschlossene Konten');
ok((await err(E, `select key_out(array['${K1.id}']::uuid[], '${B}', '', null, '')`)).includes('kein Zugriff'), 'Nicht an Personen einer anderen Firma');
ok((await err(E, `select key_out(array['${K1.id}']::uuid[], null, ' ', null, '')`)).includes('wer den Schlüssel erhält'), 'Ohne Person oder Name nicht');
ok((await err(E, `select key_out(array['${K1.id}']::uuid[], '${M}', '', now() - interval '1 day', '')`)).includes('Vergangenheit'), 'Rückgabe in der Vergangenheit abgelehnt');
ok((await err(E, `select key_out(array['${KBx.id}']::uuid[], '${M}', '', null, '')`)).includes('nicht gefunden'), 'Schlüssel einer anderen Firma nicht');
ok((await err(E, `select key_out(array[]::uuid[], '${M}', '', null, '')`)).includes('mindestens einen'), 'Ohne Schlüssel nicht');
const b1 = await val(E, `select key_out(array['${K1.id}', '${K3.id}', '${K1.id}']::uuid[], '${M}', '', now() + interval '2 days', 'Für die Reinigung')`);
{ const k = await row(K1.id), k3 = await row(K3.id), m = (await moves(K1.id)).at(-1), m3 = (await moves(K3.id)).at(-1);
  ok(k.status === 'aus' && k.holder_id === M && k.holder_name === 'Mia Hauswart' && k.out_at && k.due_at && k3.holder_id === M, 'Zwei Schlüssel an Mia ausgegeben (doppelte nur einmal)');
  ok(m.kind === 'ausgabe' && m.batch === b1 && m3.batch === b1 && m.to_id === M && m.to_name === 'Mia Hauswart' && m.person_name === 'Eva Einsatz' && m.note === 'Für die Reinigung',
    'Verlauf: Ausgabe mit gleicher Quittungsnummer, an wen, von wem, Notiz'); }
ok((await err(E, `select key_out(array['${K1.id}']::uuid[], '${M2}', '', null, '')`)).includes('schon ausgegeben (Mia Hauswart)'), 'Ausgegebener Schlüssel nicht nochmals ausgeben');
ok((await err(D, `delete from key_items where id = '${K1.id}'`)).includes('ausgegeben'), 'Ausgegebener Schlüssel lässt sich nicht löschen');
const b2 = await val(E, `select key_out(array['${K2i.id}']::uuid[], null, '  Elektro Meier AG, Herr Kunz ', null, '', '${C1}/shared/sig1.png', ' Herr Kunz ')`);
{ const k = await row(K2i.id), m = (await moves(K2i.id)).at(-1);
  ok(k.status === 'aus' && k.holder_id === null && k.holder_name === 'Elektro Meier AG, Herr Kunz' && k.due_at === null, 'An externe Person ausgegeben, ohne Rückgabedatum');
  ok(m.batch === b2 && m.sign_path === `${C1}/shared/sig1.png` && m.signer === 'Herr Kunz', 'Unterschrift und Name für die Quittung'); }
await as(E, `select key_back('${K3.id}')`);
ok((await err(E, `select key_out(array['${K3.id}']::uuid[], null, 'Jemand', null, '', '${C2}/x.png', 'Jemand')`)).includes('Ungültige Unterschrift')
  && (await err(E, `select key_out(array['${K3.id}']::uuid[], null, 'Jemand', null, '', '${C1}/x.png', '')`)).includes('Namen'),
  'Unterschrift nur aus dem eigenen Firmenordner und nur mit Namen');
await as(E, `select key_out(array['${K3.id}']::uuid[], '${M}', '', null, '')`);

// ---------- Übergeben, zurücklegen ----------
ok((await err(M2, `select key_pass(array['${K1.id}']::uuid[], '${M2}', '')`)).includes('wer den Schlüssel hat'), 'Fremden Schlüssel nicht an sich selbst übergeben');
ok((await err(M, `select key_pass(array['${K1.id}']::uuid[], '${X}', '')`)).includes('kein Zugriff'), 'Übergabe nur an Personen mit dem Modul');
ok((await err(M, `select key_pass(array['${K1.id}']::uuid[], '${M}', '')`)).includes('schon'), 'Nicht an sich selbst');
const due1 = (await row(K1.id)).due_at;
const b3 = await val(M, `select key_pass(array['${K1.id}', '${K3.id}']::uuid[], '${M2}', 'Schichtwechsel')`);
{ const k = await row(K1.id), m = (await moves(K1.id)).at(-1);
  ok(k.holder_id === M2 && k.holder_name === 'Max Reiniger' && k.status === 'aus' && String(k.due_at) === String(due1), 'Mia übergibt an Max; Rückgabe bis bleibt');
  ok(m.kind === 'uebergabe' && m.from_name === 'Mia Hauswart' && m.to_name === 'Max Reiniger' && m.batch === b3 && m.person_name === 'Mia Hauswart', 'Verlauf: Übergabe von – an'); }
ok((await err(M, `select key_back('${K1.id}')`)).includes('wer den Schlüssel hat'), 'Mia hat ihn nicht mehr: nicht zurücklegen');
ok((await err(M2, `select key_pass(array['${K2i.id}']::uuid[], '${M}', '')`)).includes('wer den Schlüssel hat'), 'Externer Schlüssel: nur die Einsatzleitung übergibt');
ok((await err(M2, `select key_pass(array['${KBx.id}']::uuid[], '${M}', '')`)).includes('nicht gefunden'), 'Schlüssel einer anderen Firma nicht übergeben');
await as(M2, `select key_pass(array['${K1.id}']::uuid[], '${M}', '')`);
await as(M, `select key_back('${K1.id}', 'In den Tresor gelegt')`);
{ const k = await row(K1.id), m = (await moves(K1.id)).at(-1);
  ok(k.status === 'da' && k.holder_id === null && k.holder_name === '' && k.due_at === null && k.out_at === null, 'Mia (wieder Halterin) legt zurück: im Tresor');
  ok(m.kind === 'rueckgabe' && m.from_name === 'Mia Hauswart' && m.note === 'In den Tresor gelegt', 'Verlauf: Rückgabe von wem'); }
ok((await err(M, `select key_back('${K1.id}')`)).includes('nicht ausgegeben'), 'Schlüssel im Tresor nicht nochmals zurücklegen');
await as(E, `select key_back('${K2i.id}')`);
ok((await row(K2i.id)).status === 'da' && (await moves(K2i.id)).at(-1).from_name === 'Elektro Meier AG, Herr Kunz', 'Einsatzleitung nimmt vom Externen zurück');

// ---------- Verloren, gefunden ----------
ok((await err(M, `select key_lost('${K1.id}', 'Weg')`)).includes('wer den Schlüssel hat'), 'Schlüssel im Tresor meldet nur die Einsatzleitung verloren');
ok((await err(M2, `select key_lost('${K3.id}', '')`)).includes('beschreiben'), 'Verloren nur mit Beschreibung');
await as(M2, `select key_lost('${K3.id}', 'Im Bus liegen gelassen')`);
{ const k = await row(K3.id), m = (await moves(K3.id)).at(-1);
  ok(k.status === 'verloren' && k.holder_id === null && m.kind === 'verloren' && m.from_name === 'Max Reiniger' && m.note === 'Im Bus liegen gelassen', 'Halter meldet verloren, mit Beschreibung'); }
ok((await err(E, `select key_out(array['${K3.id}']::uuid[], '${M}', '', null, '')`)).includes('nicht im Tresor'), 'Verlorenen Schlüssel nicht ausgeben');
ok((await err(M2, `select key_found('${K3.id}')`)).includes('bearbeiten'), 'Gefunden meldet nur die Einsatzleitung');
await as(E, `select key_found('${K3.id}', 'Fundbüro')`);
ok((await row(K3.id)).status === 'da' && (await moves(K3.id)).at(-1).kind === 'gefunden', 'Gefunden: wieder im Tresor');
ok((await err(E, `select key_found('${K3.id}')`)).includes('nicht als verloren'), 'Nur verlorene als gefunden melden');

// ---------- Kunde ----------
ok((await err(M, `select key_customer(array['${K3.id}']::uuid[], 'an')`)).includes('bearbeiten'), 'Kunde: nur mit «bearbeiten»');
ok((await err(E, `select key_customer(array['${K3.id}']::uuid[], 'weg')`)).includes('Richtung'), 'Nur «vom» oder «an»');
const b4 = await val(E, `select key_customer(array['${K3.id}']::uuid[], 'an', 'Vertrag beendet', '${C1}/shared/sig2.png', 'Frau Seeblick')`);
{ const k = await row(K3.id), m = (await moves(K3.id)).at(-1);
  ok(k.status === 'kunde' && k.holder_name === 'Frau Seeblick' && m.kind === 'an_kunde' && m.batch === b4 && m.signer === 'Frau Seeblick', 'An den Kunden zurückgegeben, mit Unterschrift'); }
ok((await err(E, `select key_out(array['${K3.id}']::uuid[], '${M}', '', null, '')`)).includes('nicht im Tresor')
  && (await err(E, `select key_customer(array['${K3.id}']::uuid[], 'an')`)).includes('nicht im Tresor'), 'Beim Kunden: nicht ausgeben, nicht nochmals zurückgeben');
const b5 = await val(E, `select key_customer(array['${K3.id}', '${K1.id}']::uuid[], 'vom', 'Neuer Auftrag', '${C1}/shared/sig3.png', 'Herr Verwalter')`);
ok((await row(K3.id)).status === 'da' && (await row(K1.id)).status === 'da' && (await moves(K1.id)).at(-1).kind === 'vom_kunden' && (await moves(K3.id)).at(-1).from_name === 'Herr Verwalter'
  && (await moves(K3.id)).at(-1).batch === b5, 'Vom Kunden übernommen (auch ein Schlüssel, der schon im Tresor liegt): eine Quittung für beide');
await as(E, `select key_out(array['${K2i.id}']::uuid[], '${M}', '', null, '')`);
ok((await err(E, `select key_customer(array['${K2i.id}']::uuid[], 'vom')`)).includes('nicht beim Kunden'), 'Ausgegebenen Schlüssel nicht «vom Kunden» übernehmen');

// ---------- Inventur ----------
ok((await err(M, `select key_check(array['${K1.id}']::uuid[])`)).includes('bearbeiten'), 'Inventur nur mit «bearbeiten»');
ok((await err(E, `select key_check(array['${K2i.id}']::uuid[])`)).includes('nicht im Tresor'), 'Inventur nur für Schlüssel im Tresor');
ok(await val(E, `select key_check(array['${K1.id}', '${K3.id}']::uuid[])`) === 2 && (await row(K1.id)).checked_at && (await moves(K3.id)).at(-1).kind === 'kontrolle'
  && (await moves(K3.id)).at(-1).batch === (await moves(K1.id)).at(-1).batch, 'Inventur: zwei bestätigt, Datum und Verlauf');
ok((await row(K1.id)).status === 'da' && (await row(K1.id)).holder_id === null, 'Inventur ändert nichts am Status');

// ---------- Löschen ----------
ok(await noChange(E, `delete from key_items where id = '${K3.id}'`) && (await row(K3.id)), 'Mit «bearbeiten» nicht löschen');
await as(D, `delete from key_items where id = '${K3.id}'`);
ok(!(await row(K3.id)) && (await moves(K3.id)).length === 0, 'Mit «löschen»: Schlüssel im Tresor samt Verlauf gelöscht');
const K4 = await one(E, `insert into key_items(label) values ('Neu nach Löschen') returning *`);
ok(K4.no === 4, 'Gelöschte Nummer wird nicht wieder vergeben (S-' + K4.no + ')');

// ---------- Gelöschte Kunden und Personen ----------
await db.exec(`delete from customers where id = '${K}'`);
{ const k = await row(K1.id); ok(k.customer_id === null && k.site_id === null && k.object_name === 'Verwaltung Seeblick · Seestrasse 12' && k.status === 'da', 'Gelöschter Kunde: Schlüssel bleibt mit Objektname'); }
await db.exec(`delete from profiles where id = '${M}'`);
{ const k = await row(K2i.id), m = (await moves(K2i.id)).at(-1);
  ok(k.holder_id === null && k.holder_name === 'Mia Hauswart' && k.status === 'aus' && m.to_id === null && m.to_name === 'Mia Hauswart', 'Gelöschte Person: Name bleibt bei Schlüssel und Verlauf'); }
ok((await err(E, `select key_back('${K2i.id}')`)) === '' && (await row(K2i.id)).status === 'da', 'Schlüssel einer gelöschten Person zurücknehmen');
await db.exec(`delete from companies where id = '${C2}'`);
ok((await db.query(`select count(*)::int c from key_items where company_id = '${C2}'`)).rows[0].c === 0, 'Gelöschte Firma: ihre Schlüssel werden mitgelöscht');

// ---------- Modul abgeschaltet ----------
await db.exec(`delete from company_modules where company_id = '${C1}' and module_key = 'schluessel'`);
ok(await n(A, 'key_items') === 0 && await n(E, 'key_moves') === 0, 'Abgeschaltetes Modul: nichts mehr sichtbar, auch für den Admin');
ok((await err(A, `insert into key_items(label) values ('Neu')`)).length > 0 && (await err(E, `select key_out(array['${K1.id}']::uuid[], '${E}', '', null, '')`)).length > 0
  && (await err(M2, `select key_lost('${K1.id}', 'Grund xx')`)).includes('nicht gefunden'), 'Abgeschaltetes Modul: nicht erfassen, nicht ausgeben, nichts melden');
await db.exec(`insert into company_modules(company_id, module_key) values ('${C1}', 'schluessel')`);
ok((await db.query(`select count(*)::int c from permissions where module_key = 'schluessel' and profile_id in ('${M2}', '${E}')`)).rows[0].c === 0,
  'Abschalten entfernt auch die Rechte; Wiedereinschalten gibt sie nicht von selbst zurück');
// Der Admin vergibt die Rechte neu
await db.exec(`insert into permissions(profile_id, module_key, can_edit, can_delete, scope, people) values
  ('${M2}','schluessel',false,false,'alle','{}'), ('${E}','schluessel',true,false,'alle','{}') on conflict do nothing`);

// ---------- Dateien ----------
await db.exec(`update key_items set photo_path = '${C1}/shared/k1.jpg' where id = '${K1.id}'`);
ok(await val(M2, `select file_visible('${C1}/shared/k1.jpg')`) === true && await val(X, `select file_visible('${C1}/shared/k1.jpg')`) === false, 'Foto sichtbar mit dem Modul, sonst nicht');
ok(await val(M2, `select file_visible('${C1}/shared/sig1.png')`) === true && await val(X, `select file_visible('${C1}/shared/sig1.png')`) === false
  && await val(E, `select file_in_use('${C1}/shared/sig1.png')`) === true, 'Unterschrift sichtbar mit dem Modul und in Gebrauch');

// Regeln der neuen Tabellen verlangen das Modul
const pols = (await db.query(`select tablename t, coalesce(qual, '') || coalesce(with_check, '') q from pg_policies where tablename in ('key_items', 'key_moves')`)).rows;
ok(pols.length === 5 && pols.every((r) => /has_module/.test(r.q)), `Alle ${pols.length} Regeln der neuen Tabellen verlangen das Modul`);
ok(!(await db.query(`select has_table_privilege('authenticated', 'key_counters', 'select') p`)).rows[0].p, 'Zähler für niemanden lesbar');
const src = (await db.query(`select prosrc from pg_proc where proname = 'file_in_use'`)).rows[0].prosrc + (await db.query(`select prosrc from pg_proc where proname = 'file_visible'`)).rows[0].prosrc;
const cols = (await db.query(`select table_name t, column_name c from information_schema.columns where table_schema = 'public'
  and table_name not like 'backup\\_%' and (column_name ~ '(^|_)path$' or column_name in ('photos', 'layout'))`)).rows;
const missing = cols.filter(({ t, c }) => (src.match(new RegExp(`\\b${t} x where[^)]*x\\.${c}\\b`, 'g')) ?? []).length < 2).map(({ t, c }) => `${t}.${c}`);
ok(missing.length === 0, `Alle ${cols.length} Spalten mit Dateipfaden stehen in file_visible und file_in_use` + (missing.length ? ' – fehlt: ' + missing.join(', ') : ''));
const helpers = (await db.query(`select p.proname, has_function_privilege('authenticated', p.oid, 'execute') x from pg_proc p
  where p.proname in ('key_person', 'key_can_hold', 'key_log', 'key_get', 'key_set', 'key_sign_ok')`)).rows;
ok(helpers.length === 6 && helpers.every((h) => !h.x), 'Hilfsfunktionen für Benutzer nicht aufrufbar');

console.log(fails ? `\n${fails} FEHLER` : '\nAlle Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
