// Prüft «Kontrollrundgänge mit QR-Codes» (0036_rundgaenge.sql) gegen PGlite: Modul nur für Firmen mit allen Modulen; Kontrollpunkte
// mit geheimem Code (nur mit «bearbeiten» lesbar), Rundgänge mit Reihenfolge, Durchführung nur über die Funktionen (Zeit der
// Datenbank), Rechte pro Person für die Protokolle, Abbrechen, Löschen, neuer Code, Fotos zu Mängeln und das abgeschaltete Modul.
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
  '0031_push.sql', '0032_artikel_eigene.sql', '0033_konten_schliessen.sql', '0034_registrierung.sql', '0035_plan_objekte.sql']) await db.exec(read(f));
await db.exec('grant usage on schema public to service_role;');

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
// S Superadmin · A Admin Firma 1 · G Wächter (Zugriff, eigene) · G2 Wächterin (Zugriff, eigene) · P Schichtleiter (Zugriff, ausgewählte: G)
// E Einsatzleiterin (bearbeiten, alle) · D (bearbeiten, löschen, alle) · X ohne das Modul · B Admin Firma 2 (Modul vom Superadmin)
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

const mig = read('0036_rundgaenge.sql');
await db.exec(mig);
ok(true, 'Migration 0036 läuft ohne Fehler');
const mods = async (c) => (await db.query(`select module_key from company_modules where company_id = '${c}'`)).rows.map((r) => r.module_key);
ok((await db.query(`select label, short_label from modules where key = 'rundgaenge'`)).rows[0]?.label === 'Kontrollrundgänge', 'Neues Modul «Kontrollrundgänge» ist eingetragen');
ok((await mods(C1)).includes('rundgaenge'), 'Firma mit allen Modulen bekommt das neue Modul');
ok(!(await mods(C2)).includes('rundgaenge') && !(await mods(C3)).includes('rundgaenge'), 'Firmen mit einzelnen Modulen bekommen es nicht');
await db.exec(`delete from company_modules where company_id = '${C1}' and module_key = 'rundgaenge'`);
await db.exec(mig);
ok(!(await mods(C1)).includes('rundgaenge'), 'Zweiter Lauf: schaltet ein vom Superadmin abgeschaltetes Modul nicht wieder ein');
await db.exec(`insert into company_modules(company_id, module_key) values ('${C1}', 'rundgaenge'), ('${C2}', 'rundgaenge')`);
await db.exec(`insert into permissions(profile_id, module_key, can_edit, can_delete, scope, people) values
  ('${G}','rundgaenge',false,false,'eigene','{}'), ('${G2}','rundgaenge',false,false,'eigene','{}'), ('${P}','rundgaenge',false,false,'personen','{${G}}'),
  ('${E}','rundgaenge',true,false,'alle','{}'), ('${D}','rundgaenge',true,true,'alle','{}'), ('${X}','zeiterfassung',false,false,'eigene','{}')`);

async function as(uid, q) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const err = async (uid, q) => { try { await as(uid, q); return ''; } catch (e) { return e.message; } };
const one = async (uid, q) => (await as(uid, q)).rows[0];
const n = async (uid, t, w = 'true') => Number((await one(uid, `select count(*)::int c from ${t} where ${w}`)).c);
const val = async (uid, q) => Object.values(await one(uid, q))[0];

ok(await n(G, 'customers') === 1 && await n(X, 'customers') === 0, 'Mit dem Modul Kunden lesen (zum Zuordnen), ohne nicht');

// ---------- Kontrollpunkte ----------
const P1 = await one(E, `insert into checkpoints(name, place, task, customer_id) values ('  Haupteingang ', 'Türe Ost', 'Türe verschlossen?', '${K}') returning *`);
ok(P1?.name === 'Haupteingang' && P1.company_id === C1 && P1.created_by === E, 'Kontrollpunkt mit «bearbeiten»: Name ohne Leerzeichen, Firma und Person gesetzt');
const P2 = await one(E, `insert into checkpoints(name, place) values ('Technikraum', 'UG') returning *`);
const P3 = await one(A, `insert into checkpoints(name, place) values ('Notausgang West', 'EG') returning *`);
const P4 = await one(A, `insert into checkpoints(name) values ('Parkhaus') returning *`);
const code = async (p) => (await db.query(`select code from checkpoint_codes where checkpoint_id = '${p}'`)).rows[0]?.code;
const c1 = await code(P1.id), c2 = await code(P2.id), c3 = await code(P3.id), c4 = await code(P4.id);
ok([c1, c2, c3, c4].every((c) => /^[A-HJ-NP-Z2-9]{10}$/.test(c ?? '')) && new Set([c1, c2, c3, c4]).size === 4, 'Jeder Kontrollpunkt bekommt sofort einen eigenen Code (10 Zeichen, ohne I, O, 0, 1)');
ok(await n(G, 'checkpoints') === 4 && await n(G, 'checkpoint_codes') === 0, 'Mit Zugriff Kontrollpunkte sehen, aber keine Codes (kein Vortäuschen von Scans)');
ok(await n(E, 'checkpoint_codes') === 4 && await n(A, 'checkpoint_codes') === 4, 'Mit «bearbeiten» und als Admin die Codes lesen (für die Etiketten)');
ok(await n(X, 'checkpoints') === 0 && await n(B, 'checkpoints') === 0 && await n(S, 'checkpoints') === 0 && await n(B, 'checkpoint_codes') === 0,
  'Ohne Modul, andere Firma und Superadmin sehen keine Kontrollpunkte');
ok((await err(G, `insert into checkpoints(name) values ('Darf nicht')`)).length > 0, 'Mit Zugriff ohne «bearbeiten» kein Kontrollpunkt');
ok((await err(E, `insert into checkpoints(name, customer_id) values ('Fremd', '${KB}')`)).includes('Kunde nicht gefunden'), 'Kunde einer anderen Firma lässt sich nicht zuordnen');
ok((await err(E, `insert into checkpoint_codes(checkpoint_id, company_id, code) values ('${P1.id}', '${C1}', 'ABCDEFGHJK')`)).length > 0
  && (await err(A, `update checkpoint_codes set code = 'ABCDEFGHJK'`)).length > 0, 'Codes lassen sich nicht selbst setzen (auch nicht als Admin)');
await as(E, `update checkpoints set company_id = '${C2}', created_by = '${G}' where id = '${P2.id}'`);
const p2 = (await db.query(`select company_id, created_by from checkpoints where id = '${P2.id}'`)).rows[0];
ok(p2.company_id === C1 && p2.created_by === E, 'Firma und erfassende Person bleiben beim Ändern');
ok((await err(E, `insert into checkpoints(name) values ('x')`)).length > 0, 'Name mit mindestens 2 Zeichen');

// ---------- Rundgänge ----------
const R1 = await one(E, `insert into patrol_routes(name, customer_id, points, minutes) values ('Nachtrunde EKZ', '${K}', '{${P1.id},${P2.id},${P3.id}}', 45) returning *`);
ok(R1?.points?.length === 3 && R1.company_id === C1, 'Rundgang mit drei Kontrollpunkten');
ok((await err(E, `insert into patrol_routes(name, points) values ('Doppelt', '{${P1.id},${P1.id}}')`)).includes('nur einmal'), 'Ein Kontrollpunkt nur einmal pro Rundgang');
const PB = await one(B, `insert into checkpoints(name) values ('Fremdpunkt') returning *`);
ok((await err(E, `insert into patrol_routes(name, points) values ('Fremd', '{${PB.id}}')`)).includes('Kontrollpunkt nicht gefunden'), 'Kontrollpunkt einer anderen Firma nicht im Rundgang');
ok((await err(G, `insert into patrol_routes(name) values ('Darf nicht')`)).length > 0, 'Mit Zugriff ohne «bearbeiten» kein Rundgang');
const R2 = await one(E, `insert into patrol_routes(name, points, in_order) values ('Runde fest', '{${P1.id},${P2.id},${P3.id}}', true) returning *`);
const R0 = await one(E, `insert into patrol_routes(name, points) values ('Leer', '{}') returning *`);
ok(await n(G, 'patrol_routes') === 3 && await n(X, 'patrol_routes') === 0, 'Rundgänge sehen alle mit dem Modul');

// ---------- Durchführung ----------
ok((await err(G, `select patrol_start('${R0.id}')`)).includes('keine aktiven Kontrollpunkte'), 'Rundgang ohne Kontrollpunkte lässt sich nicht starten');
ok((await err(X, `select patrol_start('${R1.id}')`)).includes('Kein Zugriff'), 'Ohne Modul keinen Rundgang starten');
ok((await err(B, `select patrol_start('${R1.id}')`)).includes('nicht gefunden'), 'Rundgang einer anderen Firma nicht starten');
const RUN = await val(G, `select patrol_start('${R1.id}')`);
const run = (await db.query(`select * from patrol_runs where id = '${RUN}'`)).rows[0];
ok(run.status === 'laeuft' && run.profile_id === G && run.person_name === 'Gian Wache' && run.route_name === 'Nachtrunde EKZ'
  && run.customer_name === 'Einkaufszentrum Glatt' && run.plan.length === 3 && run.plan[0].name === 'Haupteingang' && run.minutes === 45,
  'Start hält Rundgang, Kunde, Person und die Kontrollpunkte fest');
ok((await err(G, `select patrol_start('${R2.id}')`)).includes('schon einen Rundgang'), 'Pro Person nur ein laufender Rundgang');
ok((await err(G, `insert into patrol_runs(company_id, route_name, profile_id) values ('${C1}', 'Fake', '${G}')`)).length > 0, 'Durchführungen nicht direkt einfügen');
ok((await err(G, `insert into patrol_scans(company_id, run_id, cp_name, method) values ('${C1}', '${RUN}', 'Fake', 'qr')`)).length > 0, 'Scans nicht direkt einfügen');

const scan = (uid, run, m, codeV, cp = null, reason = '') =>
  one(uid, `select patrol_scan('${run}', '${m}', ${codeV ? `'${codeV}'` : 'null'}, ${cp ? `'${cp}'` : 'null'}, '${reason}') r`).then((x) => x.r);
const s2 = await scan(G, RUN, 'qr', c2);
ok(s2.name === 'Technikraum' && s2.done === 1 && s2.total === 3 && s2.again === false, 'QR-Code scannen: Punkt erfasst (1 von 3)');
const s2b = await scan(G, RUN, 'qr', c2);
ok(s2b.again === true && s2b.scan === s2.scan && await n(G, 'patrol_scans') === 1, 'Zweimal gescannt: kein doppelter Eintrag');
const typed = c1.toLowerCase().slice(0, 5) + '-' + c1.toLowerCase().slice(5);
const s1 = await scan(G, RUN, 'code', typed);
ok(s1.name === 'Haupteingang' && s1.done === 2, 'Code vom Etikett eintippen (klein, mit Bindestrich) geht auch');
ok((await err(G, `select patrol_scan('${RUN}', 'qr', 'ABCDEFGHJK')`)).includes('Unbekannter Code'), 'Unbekannter Code wird abgelehnt');
ok((await err(G, `select patrol_scan('${RUN}', 'qr', '${await code(PB.id)}')`)).includes('Unbekannter Code'), 'Code einer anderen Firma wird abgelehnt');
ok((await err(G, `select patrol_scan('${RUN}', 'qr', '${c4}')`)).includes('gehört nicht zu diesem Rundgang'), 'Kontrollpunkt ausserhalb des Rundgangs wird abgelehnt');
ok((await err(G, `select patrol_scan('${RUN}', 'manuell', null, '${P3.id}', '')`)).includes('warum'), 'Manuell bestätigen nur mit Grund');
ok((await err(G2, `select patrol_scan('${RUN}', 'qr', '${c3}')`)).includes('Rundgang nicht gefunden'), 'Im Rundgang einer anderen Person nichts erfassen');
ok((await err(G, `select patrol_scan('${RUN}', 'gps', '${c3}')`)).includes('Ungültige Art'), 'Nur QR, Code oder manuell');
const sc = (await db.query(`select * from patrol_scans where id = '${s2.scan}'`)).rows[0];
ok(Math.abs(Date.parse(sc.scanned_at) - Date.now()) < 60e3 && sc.method === 'qr' && sc.cp_place === 'UG', 'Zeit des Scans von der Datenbank, Art und Ort festgehalten');
ok((await err(G, `update patrol_scans set scanned_at = now() - interval '2 hours'`)).length > 0, 'Zeit eines Scans lässt sich nicht ändern');

// Ergebnis und Mangel
ok((await err(G, `select patrol_scan_set('${s2.scan}', 'mangel', '')`)).includes('Mangel kurz beschreiben'), 'Mangel nur mit Beschreibung');
ok((await err(G, `select patrol_scan_set('${s2.scan}', 'mangel', 'Fenster offen', '${C2}/shared/foto.jpg')`)).includes('Ungültiges Foto'), 'Foto nur aus dem eigenen Firmenordner');
const PHOTO = `${C1}/shared/mangel-fenster.jpg`;
await as(G, `select patrol_scan_set('${s2.scan}', 'mangel', ' Fenster im UG offen ', '${PHOTO}')`);
const sc2 = (await db.query(`select * from patrol_scans where id = '${s2.scan}'`)).rows[0];
ok(sc2.result === 'mangel' && sc2.note === 'Fenster im UG offen' && sc2.photo_path === PHOTO && sc2.scanned_at.getTime() === sc.scanned_at.getTime(),
  'Mangel mit Bemerkung und Foto ergänzt, Zeit bleibt');
ok((await err(G2, `select patrol_scan_set('${s2.scan}', 'ok', '')`)).includes('Scan nicht gefunden'), 'Scan einer anderen Person nicht ändern');
const s3 = await scan(G, RUN, 'manuell', null, P3.id, 'Etikett abgerissen');
const sc3 = (await db.query(`select method, reason from patrol_scans where id = '${s3.scan}'`)).rows[0];
ok(s3.done === 3 && sc3.method === 'manuell' && sc3.reason === 'Etikett abgerissen', 'Manuell mit Grund bestätigt (steht so im Protokoll)');

// Sichtbarkeit der Protokolle
ok(await n(G, 'patrol_runs') === 1 && await n(G, 'patrol_scans') === 3, 'Eigenen Rundgang und Scans sehen');
ok(await n(G2, 'patrol_runs') === 0 && await n(G2, 'patrol_scans') === 0, 'Rundgang einer anderen Person mit «eigene» nicht sehen');
ok((await db.query(`select scope from permissions where profile_id = '${G2}' and module_key = 'rundgaenge'`)).rows[0].scope === 'eigene', 'Rechte pro Person: «nur eigene» bleibt gespeichert');
ok(await n(P, 'patrol_runs') === 1 && await n(E, 'patrol_runs') === 1 && await n(A, 'patrol_runs') === 1, 'Mit «Ausgewählte Personen», «Alle» und als Admin sehen');
ok(await n(X, 'patrol_runs') === 0 && await n(B, 'patrol_runs') === 0 && await n(S, 'patrol_runs') === 0, 'Ohne Modul, andere Firma und Superadmin sehen nichts');
const fv = async (uid) => (await one(uid, `select public.file_visible('${PHOTO}') v`)).v;
ok(await fv(G) && await fv(E) && !(await fv(G2)) && !(await fv(X)), 'Foto zum Mangel sieht, wer das Protokoll sieht');
ok((await db.query(`select public.file_in_use('${PHOTO}') v`)).rows[0].v === true, 'Foto zählt als benutzt (die Sicherung behält es)');

// Abschliessen
ok((await err(G, `select patrol_finish('${RUN}', true, '')`)).includes('Grund für den Abbruch'), 'Abbrechen nur mit Grund');
ok((await err(G2, `select patrol_finish('${RUN}')`)).includes('nicht gefunden'), 'Rundgang einer anderen Person nicht abschliessen');
ok((await err(G, `delete from patrol_runs where id = '${RUN}'`)) === '' && await n(D, 'patrol_runs') === 1, 'Laufender Rundgang lässt sich nicht löschen');
await as(G, `select patrol_finish('${RUN}', false, 'Alles ruhig')`);
const done = (await db.query(`select * from patrol_runs where id = '${RUN}'`)).rows[0];
ok(done.status === 'abgeschlossen' && done.finished_at && done.note === 'Alles ruhig' && done.closed_by === G, 'Rundgang abgeschlossen mit Endzeit und Bemerkung');
ok((await err(G, `select patrol_scan('${RUN}', 'qr', '${c1}')`)).includes('schon abgeschlossen'), 'Nach dem Abschluss nichts mehr erfassen');
ok((await err(G, `select patrol_scan_set('${s1.scan}', 'mangel', 'Nachträglich')`)).includes('schon abgeschlossen'), 'Nach dem Abschluss nichts mehr ändern');
ok((await err(G, `select patrol_finish('${RUN}')`)).includes('schon abgeschlossen'), 'Nicht zweimal abschliessen');

// Reihenfolge
const RUN2 = await val(G, `select patrol_start('${R2.id}')`);
ok((await err(G, `select patrol_scan('${RUN2}', 'qr', '${c2}')`)).includes('Als Nächstes ist «Haupteingang»'), 'Feste Reihenfolge: zuerst der erste Punkt');
await scan(G, RUN2, 'qr', c1);
ok((await scan(G, RUN2, 'qr', c2)).done === 2, 'Feste Reihenfolge: danach der zweite');

// Plan bleibt beim Ändern des Rundgangs, gelöschter Punkt
await as(E, `update patrol_routes set name = 'Runde neu', points = '{${P1.id}}' where id = '${R2.id}'`);
ok((await db.query(`select jsonb_array_length(plan) n, route_name from patrol_runs where id = '${RUN2}'`)).rows[0].n === 3, 'Ändern des Rundgangs ändert den laufenden Rundgang nicht');
ok((await err(E, `delete from checkpoints where id = '${P3.id}'`)) === '' && await n(E, 'checkpoints', `id = '${P3.id}'`) === 1, 'Ohne Löschrecht keinen Kontrollpunkt löschen');
await as(D, `delete from checkpoints where id = '${P3.id}'`);
ok(!(await one(E, `select points from patrol_routes where id = '${R1.id}'`)).points.includes(P3.id), 'Gelöschter Kontrollpunkt verschwindet aus den Rundgängen');
const old3 = (await db.query(`select checkpoint_id, cp_name from patrol_scans where id = '${s3.scan}'`)).rows[0];
ok(old3.checkpoint_id === null && old3.cp_name === 'Notausgang West', 'Protokoll behält Name des gelöschten Kontrollpunkts');
await as(G, `select patrol_finish('${RUN2}')`);

// Inaktive Punkte, abbrechen durch Einsatzleitung
await as(E, `update checkpoints set active = false where id = '${P2.id}'`);
const RUN3 = await val(G2, `select patrol_start('${R1.id}')`);
ok((await db.query(`select jsonb_array_length(plan) n from patrol_runs where id = '${RUN3}'`)).rows[0].n === 1, 'Ausgeschaltete Kontrollpunkte kommen nicht in den Rundgang');
ok((await err(P, `select patrol_finish('${RUN3}', true, 'Vergessen')`)).includes('nicht gefunden'), 'Ohne «bearbeiten» Rundgänge anderer nicht abbrechen');
await as(E, `select patrol_finish('${RUN3}', true, 'Schicht beendet, nicht abgeschlossen')`);
const ab = (await db.query(`select status, closed_by from patrol_runs where id = '${RUN3}'`)).rows[0];
ok(ab.status === 'abgebrochen' && ab.closed_by === E, 'Einsatzleitung bricht vergessenen Rundgang mit Grund ab');

// Neuer Code, Nachschlagen
const L = await one(G, `select patrol_lookup('${c1}') r`);
ok(L.r?.name === 'Haupteingang' && L.r.routes.map((r) => r.name).join(', ') === 'Nachtrunde EKZ, Runde neu', 'Code nachschlagen: Punkt und die Rundgänge, zu denen er gehört');
ok((await one(G, `select patrol_lookup('ZZZZZZZZZZ') r`)).r === null && (await one(B, `select patrol_lookup('${c1}') r`)).r === null, 'Unbekannter oder fremder Code: nichts');
ok((await err(G, `select checkpoint_new_code('${P1.id}')`)).includes('Keine Berechtigung'), 'Neuen Code nur mit «bearbeiten»');
const nc = await val(E, `select checkpoint_new_code('${P1.id}')`);
ok(/^[A-HJ-NP-Z2-9]{10}$/.test(nc) && nc !== c1 && await code(P1.id) === nc, 'Neuer Code ersetzt den alten');
ok((await one(G, `select patrol_lookup('${c1}') r`)).r === null, 'Alter Code gilt sofort nicht mehr');

// Löschen
ok((await as(G, `delete from patrol_runs where id = '${RUN}'`)).affectedRows === 0, 'Ohne Löschrecht kein Protokoll löschen');
ok((await as(D, `delete from patrol_runs where id = '${RUN}'`)).affectedRows === 1 && await n(D, 'patrol_scans', `run_id = '${RUN}'`) === 0, 'Mit Löschrecht ein Protokoll samt Scans löschen');

// Modul abgeschaltet
await db.exec(`delete from company_modules where company_id = '${C1}' and module_key = 'rundgaenge'`);
ok(await n(A, 'checkpoints') === 0 && await n(G, 'patrol_runs') === 0 && await n(E, 'checkpoint_codes') === 0, 'Abgeschaltetes Modul: nichts mehr sichtbar, auch für den Admin');
ok((await err(G, `select patrol_start('${R1.id}')`)).includes('Kein Zugriff') && (await err(A, `insert into checkpoints(name) values ('Neu')`)).length > 0,
  'Abgeschaltetes Modul: kein Start und keine neuen Kontrollpunkte');
await db.exec(`insert into company_modules(company_id, module_key) values ('${C1}', 'rundgaenge')`);

// Regeln der neuen Tabellen verlangen das Modul
const pols = (await db.query(`select tablename t, coalesce(qual, '') || coalesce(with_check, '') q from pg_policies
  where tablename in ('checkpoints', 'checkpoint_codes', 'patrol_routes', 'patrol_runs', 'patrol_scans')`)).rows;
ok(pols.length === 12 && pols.every((r) => /has_module|can_person|patrol_runs/.test(r.q)), `Alle ${pols.length} Regeln der neuen Tabellen verlangen das Modul`);
const src = (await db.query(`select prosrc from pg_proc where proname = 'file_in_use'`)).rows[0].prosrc + (await db.query(`select prosrc from pg_proc where proname = 'file_visible'`)).rows[0].prosrc;
const cols = (await db.query(`select table_name t, column_name c from information_schema.columns where table_schema = 'public'
  and table_name not like 'backup\\_%' and (column_name ~ '(^|_)path$' or column_name in ('photos', 'layout'))`)).rows;
const missing = cols.filter(({ t, c }) => (src.match(new RegExp(`\\b${t} x where[^)]*x\\.${c}\\b`, 'g')) ?? []).length < 2).map(({ t, c }) => `${t}.${c}`);
ok(missing.length === 0, `Alle ${cols.length} Spalten mit Dateipfaden stehen in file_visible und file_in_use` + (missing.length ? ' – fehlt: ' + missing.join(', ') : ''));

console.log(fails ? `\n${fails} FEHLER` : '\nAlle Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
