// Prüft «Mängelmeldungen» (0037_maengel.sql) gegen PGlite: Modul nur für Firmen mit allen Modulen; melden mit «Zugriff»
// (ohne Zuteilung und Status), Nummer pro Firma, Status nur über defect_status() (zugeteilte Person: in Arbeit und erledigt),
// Verlauf nur durch die Datenbank, Fotos (höchstens 6, nur eigene Firma), Mangel aus dem Kontrollrundgang, Löschen, abgeschaltetes Modul.
// Start: node tests/db-maengel.test.mjs
// Start: node tests/db-rundgaenge.test.mjs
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
  '0031_push.sql', '0032_artikel_eigene.sql', '0033_konten_schliessen.sql', '0034_registrierung.sql', '0035_plan_objekte.sql', '0036_rundgaenge.sql']) await db.exec(read(f));
await db.exec('grant usage on schema public to service_role;');

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
// S Superadmin · A Admin Firma 1 · G und G2 (Zugriff: melden) · P Werkhof-Mitarbeiter (Zugriff, bekommt Mängel zugeteilt)
// E Werkhofchefin (bearbeiten) · D (bearbeiten, löschen) · X ohne das Modul · B Admin Firma 2 (Modul vom Superadmin)
const S = id('99'), A = id('a1'), G = id('71'), G2 = id('72'), P = id('73'), E = id('e1'), D = id('d1'), X = id('81'), B = id('b1');
const C1 = id('c1'), C2 = id('c2'), C3 = id('c3');
const K = id('41'), KB = id('49');
await db.exec(`
  insert into auth.users(id,email) values ('${S}','s'),('${A}','a'),('${G}','g'),('${G2}','g2'),('${P}','p'),('${E}','e'),('${D}','d'),('${X}','x'),('${B}','b');
  insert into companies(id,name,license_count) values ('${C1}','Wachdienst Muster AG',9),('${C2}','Zweite Sicherheit GmbH',2),('${C3}','Nur Zeit GmbH',2);
  insert into company_modules(company_id, module_key) select '${C1}', key from modules;
  insert into company_modules(company_id, module_key) select '${C2}', key from modules where key <> 'maschinen';
  insert into company_modules(company_id, module_key) values ('${C3}', 'zeiterfassung');
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${S}',null,'superadmin','Sepp Super','s',true), ('${A}','${C1}','admin','Anna Admin','a',true),
    ('${G}','${C1}','mitarbeiter','Gian Wache','g',true), ('${G2}','${C1}','mitarbeiter','Gina Wache','g2',true),
    ('${P}','${C1}','mitarbeiter','Paul Schicht','p',true), ('${E}','${C1}','mitarbeiter','Eva Einsatz','e',true),
    ('${D}','${C1}','mitarbeiter','Dario Chef','d',true), ('${X}','${C1}','mitarbeiter','Xaver Ohne','x',true),
    ('${B}','${C2}','admin','Bea Zwei','b',true);
  insert into customers(id, company_id, name) values ('${K}', '${C1}', 'Einkaufszentrum Glatt'), ('${KB}', '${C2}', 'Fremdkunde');
`);

const mig = read('0037_maengel.sql');
await db.exec(mig);
ok(true, 'Migration 0037 läuft ohne Fehler');
const mods = async (c) => (await db.query(`select module_key from company_modules where company_id = '${c}'`)).rows.map((r) => r.module_key);
ok((await db.query(`select label from modules where key = 'maengel'`)).rows[0]?.label === 'Mängelmeldungen', 'Neues Modul «Mängelmeldungen» ist eingetragen');
ok((await mods(C1)).includes('maengel'), 'Firma mit allen Modulen bekommt das neue Modul');
ok(!(await mods(C2)).includes('maengel') && !(await mods(C3)).includes('maengel'), 'Firmen mit einzelnen Modulen bekommen es nicht');
await db.exec(`delete from company_modules where company_id = '${C1}' and module_key = 'maengel'`);
await db.exec(mig);
ok(!(await mods(C1)).includes('maengel'), 'Zweiter Lauf: schaltet ein vom Superadmin abgeschaltetes Modul nicht wieder ein');
await db.exec(`insert into company_modules(company_id, module_key) values ('${C1}', 'maengel'), ('${C2}', 'maengel'), ('${C1}', 'rundgaenge')
  on conflict do nothing`);
await db.exec(`insert into permissions(profile_id, module_key, can_edit, can_delete, scope, people) values
  ('${G}','maengel',false,false,'alle','{}'), ('${G2}','maengel',false,false,'alle','{}'), ('${P}','maengel',false,false,'alle','{}'),
  ('${E}','maengel',true,false,'alle','{}'), ('${D}','maengel',true,true,'alle','{}'), ('${X}','zeiterfassung',false,false,'eigene','{}'),
  ('${G}','rundgaenge',false,false,'eigene','{}'), ('${E}','rundgaenge',true,false,'alle','{}')
  on conflict do nothing`);

async function as(uid, q) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const err = async (uid, q) => { try { await as(uid, q); return ''; } catch (e) { return e.message; } };
const one = async (uid, q) => (await as(uid, q)).rows[0];
const n = async (uid, t, w = 'true') => Number((await one(uid, `select count(*)::int c from ${t} where ${w}`)).c);
const val = async (uid, q) => Object.values(await one(uid, q))[0];
const row = async (id) => (await db.query(`select * from defects where id = '${id}'`)).rows[0];
const events = async (id) => (await db.query(`select kind, text, profile_id, person_name from defect_events where defect_id = '${id}' order by created_at, kind`)).rows;

ok(await n(G, 'customers') === 1 && await n(X, 'customers') === 0, 'Mit dem Modul Kunden lesen (zum Zuordnen), ohne nicht');

// ---------- Melden ----------
const M1 = await one(G, `insert into defects(title, description, category, priority, place, lat, lng, customer_id, assignee_id, due_on, status, job_id, source)
  values ('  Strassenlampe defekt ', 'Lampe flackert seit Tagen', 'Elektro / Beleuchtung', 'hoch', 'Bahnhofstrasse 12', 47.5, 8.72, '${K}', '${P}', '2026-12-20', 'erledigt', null, 'rundgang') returning *`);
ok(M1?.title === 'Strassenlampe defekt' && M1.company_id === C1 && M1.created_by === G && M1.no === 1, 'Melden mit «Zugriff»: Titel ohne Leerzeichen, Firma, Person und Nummer 1');
ok(M1.status === 'neu' && M1.assignee_id === null && M1.due_on === null && M1.source === 'intern' && M1.priority === 'hoch' && M1.lat === 47.5,
  'Mit «Zugriff» bleibt die Meldung «neu», ohne Zuteilung und Frist; Quelle nicht vortäuschbar; Priorität und Ort bleiben');
const M2 = await one(E, `insert into defects(title, place, assignee_id, due_on, priority, status) values ('Graffiti Unterführung', 'Unterführung Süd', '${P}', '2026-12-31', 'normal', 'erledigt') returning *`);
ok(M2.no === 2 && M2.assignee_id === P && M2.due_on !== null && M2.status === 'neu', 'Mit «bearbeiten» zuteilen und Frist setzen; erledigt nur über defect_status()');
ok((await events(M2.id)).map((e) => `${e.kind}:${e.text}`).sort().join('|') === 'erfasst:|frist:31.12.2026|zuteilung:Paul Schicht', 'Verlauf beim Melden: gemeldet, zugeteilt und Frist');
const MB = await one(B, `insert into defects(title) values ('Fremdmangel') returning *`);
ok(MB.no === 1 && MB.company_id === C2, 'Nummern zählen pro Firma');
ok((await err(X, `insert into defects(title) values ('Darf nicht')`)).length > 0, 'Ohne Modul nicht melden');
ok((await err(G, `insert into defects(title) values ('ab')`)).length > 0, 'Titel mit mindestens 3 Zeichen');
ok((await err(G, `insert into defects(title, customer_id) values ('Fremdkunde', '${KB}')`)).includes('Kunde nicht gefunden'), 'Kunde einer anderen Firma lässt sich nicht zuordnen');
ok((await err(E, `insert into defects(title, assignee_id) values ('Fremd zuteilen', '${B}')`)).includes('gibt es in Ihrer Firma nicht'), 'Nur Personen der eigenen Firma zuteilen');
ok((await err(G, `insert into defects(title, lat, lng) values ('Ausland', 52.5, 13.4)`)).length > 0, 'Punkt auf der Karte nur in der Schweiz und Liechtenstein');
ok((await err(G, `insert into defects(title, lat) values ('Halb', 47.1)`)).length > 0, 'Breite und Länge nur zusammen');
ok(await n(G2, 'defects') === 2 && await n(X, 'defects') === 0 && await n(B, 'defects') === 1 && await n(S, 'defects') === 0,
  'Alle mit dem Modul sehen die Meldungen der Firma; ohne Modul, andere Firma und Superadmin nicht');

// ---------- Ändern ----------
ok((await as(G, `update defects set title = 'Geändert' where id = '${M1.id}'`)).affectedRows === 0, 'Mit «Zugriff» nichts ändern');
await as(E, `update defects set assignee_id = '${P}', due_on = '2026-12-18', priority = 'dringend', company_id = '${C2}', no = 99, created_by = '${E}', status = 'erledigt', source = 'rundgang' where id = '${M1.id}'`);
const m1 = await row(M1.id);
ok(m1.assignee_id === P && m1.priority === 'dringend' && m1.company_id === C1 && m1.no === 1 && m1.created_by === G && m1.status === 'neu' && m1.source === 'intern',
  'Mit «bearbeiten» zuteilen, Frist und Priorität; Firma, Nummer, Person, Status und Quelle bleiben');
const ev1 = await events(M1.id);
ok(ev1.map((e) => e.kind).sort().join(',') === 'erfasst,frist,prioritaet,zuteilung' && ev1.find((e) => e.kind === 'zuteilung').text === 'Paul Schicht'
  && ev1.find((e) => e.kind === 'frist').text === '18.12.2026' && ev1.find((e) => e.kind === 'prioritaet').person_name === 'Eva Einsatz',
  'Verlauf: gemeldet, zugeteilt, Frist und Priorität mit Person');
ok((await err(G, `insert into defect_events(company_id, defect_id, kind, text) values ('${C1}', '${M1.id}', 'status', 'Erledigt')`)).length > 0
  && (await as(E, `update defect_events set text = 'x'`).catch(() => ({ affectedRows: 0 }))).affectedRows === 0
  && (await as(D, `delete from defect_events`).catch(() => ({ affectedRows: 0 }))).affectedRows === 0, 'Verlauf lässt sich nicht selbst schreiben, ändern oder löschen');

// ---------- Status ----------
ok((await err(G, `select defect_status('${M1.id}', 'erledigt')`)).includes('nur setzen, wer'), 'Mit «Zugriff» ohne Zuteilung kein Status');
await as(P, `select defect_status('${M1.id}', 'in_arbeit')`);
ok((await row(M1.id)).status === 'in_arbeit', 'Zugeteilte Person setzt «in Arbeit»');
ok((await err(P, `select defect_status('${M1.id}', 'abgelehnt', 'Nicht zuständig')`)).includes('nur setzen, wer'), 'Zugeteilte Person lehnt nicht ab');
ok(await n(P, 'defect_photos') === 0, 'Noch keine Fotos');
await as(P, `insert into defect_photos(defect_id, path, phase) values ('${M1.id}', '${C1}/shared/nachher1.jpg', 'erledigt')`);
await as(P, `select defect_status('${M1.id}', 'erledigt', 'Leuchtmittel ersetzt')`);
const m1b = await row(M1.id);
ok(m1b.status === 'erledigt' && m1b.done_note === 'Leuchtmittel ersetzt' && m1b.done_by === P && m1b.done_at !== null, 'Zugeteilte Person erledigt mit Bemerkung, Zeit und Person');
ok((await err(P, `select defect_status('${M1.id}', 'neu')`)).includes('nur setzen, wer'), 'Erledigte Meldung öffnet nur, wer bearbeiten darf');
ok((await err(P, `insert into defect_photos(defect_id, path, phase) values ('${M1.id}', '${C1}/shared/spaet.jpg', 'erledigt')`)).length > 0, 'Nach dem Erledigen keine Fotos mehr ohne «bearbeiten»');
await as(E, `select defect_status('${M1.id}', 'neu')`);
const m1c = await row(M1.id);
ok(m1c.status === 'neu' && m1c.done_at === null && m1c.done_note === '', 'Wieder öffnen löscht die Erledigt-Angaben');
ok((await err(E, `select defect_status('${M2.id}', 'abgelehnt', '')`)).includes('Grund'), 'Ablehnen nur mit Grund');
await as(E, `select defect_status('${M2.id}', 'abgelehnt', 'Privatgrund, nicht Sache der Gemeinde')`);
ok((await row(M2.id)).status === 'abgelehnt', 'Mit «bearbeiten» ablehnen');
ok((await err(B, `select defect_status('${M1.id}', 'erledigt')`)).includes('nicht gefunden') && (await err(E, `select defect_status('${M1.id}', 'kaputt')`)).includes('Ungültiger Status'),
  'Fremde Meldung und ungültiger Status abgelehnt');
const ev2 = (await events(M1.id)).filter((e) => e.kind === 'status').map((e) => e.text);
ok(ev2.join(' | ') === 'In Arbeit | Erledigt: Leuchtmittel ersetzt | Wieder geöffnet', 'Verlauf der Status mit Bemerkung: ' + ev2.join(' | '));

// ---------- Kommentare ----------
await as(G2, `select defect_comment('${M1.id}', '  Lampe flackert wieder  ')`);
const kom = (await events(M1.id)).find((e) => e.kind === 'kommentar');
ok(kom?.text === 'Lampe flackert wieder' && kom.profile_id === G2 && kom.person_name === 'Gina Wache', 'Kommentar mit «Zugriff», mit Person');
ok((await err(G2, `select defect_comment('${M1.id}', '   ')`)).includes('Kommentar') && (await err(X, `select defect_comment('${M1.id}', 'x')`)).includes('nicht gefunden')
  && (await err(B, `select defect_comment('${M1.id}', 'x')`)).includes('nicht gefunden'), 'Leer, ohne Modul oder fremde Firma: kein Kommentar');

// ---------- Fotos ----------
const M3 = await one(G, `insert into defects(title) values ('Abfalleimer voll') returning *`);
await as(G, `insert into defect_photos(defect_id, path) values ('${M3.id}', '${C1}/shared/m3a.jpg')`);
const ph = (await db.query(`select * from defect_photos where defect_id = '${M3.id}'`)).rows[0];
ok(ph?.created_by === G && ph.company_id === C1 && ph.phase === 'meldung', 'Wer meldet, hängt Fotos an (Firma und Person gesetzt)');
ok((await err(G2, `insert into defect_photos(defect_id, path) values ('${M3.id}', '${C1}/shared/x.jpg')`)).length > 0, 'Fremde Meldung ohne Zuteilung: keine Fotos');
ok((await err(G, `insert into defect_photos(defect_id, path) values ('${M3.id}', '${C2}/shared/fremd.jpg')`)).includes('Ungültiges Foto')
  && (await err(G, `insert into defect_photos(defect_id, path) values ('${M3.id}', '${C1}/../${C2}/x.jpg')`)).includes('Ungültiges Foto'), 'Nur Dateien aus dem eigenen Firmenordner');
for (let i = 2; i <= 6; i++) await as(G, `insert into defect_photos(defect_id, path) values ('${M3.id}', '${C1}/shared/m3-${i}.jpg')`);
ok((await err(G, `insert into defect_photos(defect_id, path) values ('${M3.id}', '${C1}/shared/m3-7.jpg')`)).includes('Höchstens 6'), 'Höchstens 6 Fotos pro Meldung');
ok((await as(G2, `delete from defect_photos where defect_id = '${M3.id}'`)).affectedRows === 0 && (await as(G, `delete from defect_photos where path = '${C1}/shared/m3-6.jpg'`)).affectedRows === 1,
  'Eigene Fotos entfernen, fremde nicht');
ok(await val(G2, `select file_visible('${C1}/shared/m3a.jpg')`) === true && await val(X, `select file_visible('${C1}/shared/m3a.jpg')`) === false
  && await val(A, `select file_in_use('${C1}/shared/m3a.jpg')`) === true, 'Fotos sichtbar mit dem Modul, nicht ohne; gelten als benutzt');

// ---------- Auftrag ----------
const J = id('51'), JB = id('52');
await db.exec(`insert into jobs(id, company_id, title, customer_id, date, start_time, end_time) values ('${J}', '${C1}', 'Lampe ersetzen', '${K}', '2026-12-17', '07:30', '08:30'),
  ('${JB}', '${C2}', 'Fremdauftrag', '${KB}', '2026-12-17', '07:30', '08:30')`);
ok((await err(E, `update defects set job_id = '${JB}' where id = '${M1.id}'`)).includes('Auftrag nicht gefunden'), 'Auftrag einer anderen Firma nicht verknüpfen');
await as(E, `update defects set job_id = '${J}' where id = '${M1.id}'`);
{ const t = (await events(M1.id)).find((e) => e.kind === 'auftrag')?.text; ok(t === '17.12.2026 07:30 · Lampe ersetzen', 'Verknüpfter Auftrag steht im Verlauf (' + t + ')'); }
await db.exec(`delete from jobs where id = '${J}'`);
ok((await row(M1.id)).job_id === null, 'Gelöschter Auftrag: Meldung bleibt, Verknüpfung leer');

// ---------- Aus dem Kontrollrundgang ----------
const PT = await one(E, `insert into checkpoints(name, place, customer_id) values ('Rolltor Halle B', 'Halle B, innen', '${K}') returning *`);
const RT = await one(E, `insert into patrol_routes(name, customer_id, points) values ('Nachtrunde', '${K}', '{${PT.id}}') returning *`);
const RUN = await val(G, `select patrol_start('${RT.id}')`);
const SC = (await one(G, `select patrol_scan('${RUN}', 'manuell', null, '${PT.id}', 'Etikett fehlt') r`)).r.scan;
ok((await err(G, `select defect_from_scan('${SC}')`)).includes('kein Mangel'), 'Nur Scans mit Mangel werden zur Meldung');
await as(G, `select patrol_scan_set('${SC}', 'mangel', 'Rolltor schliesst nicht', '${C1}/shared/rolltor.jpg')`);
ok((await err(X, `select defect_from_scan('${SC}')`)).includes('Kein Zugriff') && (await err(G2, `select defect_from_scan('${SC}')`)).includes('Scan nicht gefunden'),
  'Ohne Modul oder ohne Recht auf das Protokoll keine Übernahme');
const MD = await val(G, `select defect_from_scan('${SC}')`);
const md = await row(MD);
ok(md.title === 'Mangel bei «Rolltor Halle B»' && md.source === 'rundgang' && md.patrol_scan_id === SC && md.place === 'Halle B, innen' && md.customer_id === K
  && md.description.startsWith('Rolltor schliesst nicht') && md.description.includes('Nachtrunde') && md.created_by === G && md.status === 'neu',
  'Mangel aus dem Rundgang: Titel, Bemerkung, Ort, Kunde, Quelle und Person');
ok((await db.query(`select path from defect_photos where defect_id = '${MD}'`)).rows[0]?.path === `${C1}/shared/rolltor.jpg`, 'Foto des Rundgangs kommt mit');
ok(await val(E, `select defect_from_scan('${SC}')`) === MD && await n(E, 'defects', `patrol_scan_id = '${SC}'`) === 1, 'Zweites Übernehmen liefert dieselbe Meldung (kein Doppel)');
ok((await err(G, `insert into defects(title, patrol_scan_id, source) values ('Vortäuschen', '${SC}', 'rundgang')`)) === '' && await n(E, 'defects', `patrol_scan_id = '${SC}'`) === 1,
  'Direkt eingefügt wird die Quelle nicht übernommen');

// ---------- Kategorien ----------
const cats0 = await one(E, `insert into defect_settings default values returning categories`);
ok(cats0.categories.length === 12 && cats0.categories.includes('Winterdienst'), 'Kategorien: Vorschlag mit 12 Einträgen');
await as(E, `update defect_settings set categories = '{" Strasse ","Strasse","","Brunnen","Abfall"}'`);
ok((await one(G, `select categories from defect_settings`)).categories.join(',') === 'Strasse,Brunnen,Abfall', 'Kategorien ohne Leerzeichen, leere und doppelte, Reihenfolge bleibt');
ok((await as(G, `update defect_settings set categories = '{x}'`)).affectedRows === 0 && await n(B, 'defect_settings') === 0, 'Kategorien ändert nur, wer bearbeiten darf; andere Firma sieht sie nicht');

// ---------- Löschen ----------
ok((await as(E, `delete from defects where id = '${M3.id}'`)).affectedRows === 0, 'Ohne Löschrecht keine Meldung löschen');
ok((await as(D, `delete from defects where id = '${M3.id}'`)).affectedRows === 1 && await n(D, 'defect_photos', `defect_id = '${M3.id}'`) === 0
  && await n(D, 'defect_events', `defect_id = '${M3.id}'`) === 0, 'Mit Löschrecht löschen, samt Fotos und Verlauf');
{ const e = await db.exec(`delete from patrol_runs where id = '${RUN}'`).then(() => '', (x) => x.message); if (e) console.log('DEL', e); }
ok((await row(MD))?.patrol_scan_id === null && await n(E, 'defect_photos', `defect_id = '${MD}'`) === 1, 'Gelöschtes Rundgang-Protokoll: Meldung und Foto bleiben');
{
  const X = await one(G, `insert into defects(title) values ('Wird gleich gelöscht') returning id, no`);
  await as(D, `delete from defects where id = '${X.id}'`);
  const Y = await one(G, `insert into defects(title) values ('Neue Meldung nach dem Löschen') returning no`);
  ok(Y.no === X.no + 1, `Die Nummer einer gelöschten Meldung wird nicht wieder vergeben (M-${X.no} gelöscht, neu M-${Y.no})`);
  ok(/permission denied/.test(await err(A, `select * from defect_counters`)) && /permission denied/.test(await err(A, `update defect_counters set last_no = 0`)), 'Zähler nur für die Datenbank, auch der Admin kommt nicht heran');
}

// Modul abgeschaltet
await db.exec(`delete from company_modules where company_id = '${C1}' and module_key = 'maengel'`);
ok(await n(A, 'defects') === 0 && await n(G, 'defect_events') === 0 && await n(E, 'defect_photos') === 0, 'Abgeschaltetes Modul: nichts mehr sichtbar, auch für den Admin');
ok((await err(A, `insert into defects(title) values ('Neu')`)).length > 0 && (await err(E, `select defect_status('${M1.id}', 'erledigt')`)).includes('nicht gefunden'),
  'Abgeschaltetes Modul: nicht melden, kein Status');
await db.exec(`insert into company_modules(company_id, module_key) values ('${C1}', 'maengel')`);

// Regeln der neuen Tabellen verlangen das Modul
const pols = (await db.query(`select tablename t, coalesce(qual, '') || coalesce(with_check, '') q from pg_policies
  where tablename in ('defects', 'defect_photos', 'defect_events', 'defect_settings')`)).rows;
ok(pols.length === 11 && pols.every((r) => /has_module/.test(r.q)), `Alle ${pols.length} Regeln der neuen Tabellen verlangen das Modul`);
const src = (await db.query(`select prosrc from pg_proc where proname = 'file_in_use'`)).rows[0].prosrc + (await db.query(`select prosrc from pg_proc where proname = 'file_visible'`)).rows[0].prosrc;
const cols = (await db.query(`select table_name t, column_name c from information_schema.columns where table_schema = 'public'
  and table_name not like 'backup\\_%' and (column_name ~ '(^|_)path$' or column_name in ('photos', 'layout'))`)).rows;
const missing = cols.filter(({ t, c }) => (src.match(new RegExp(`\\b${t} x where[^)]*x\\.${c}\\b`, 'g')) ?? []).length < 2).map(({ t, c }) => `${t}.${c}`);
ok(missing.length === 0, `Alle ${cols.length} Spalten mit Dateipfaden stehen in file_visible und file_in_use` + (missing.length ? ' – fehlt: ' + missing.join(', ') : ''));

console.log(fails ? `\n${fails} FEHLER` : '\nAlle Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
