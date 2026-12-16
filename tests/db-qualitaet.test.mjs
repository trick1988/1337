// Prüft die «Qualitätskontrolle» (0043_qualitaet.sql) gegen PGlite: Modul nur für Firmen mit allen Modulen; Vorlagen nur mit «bearbeiten»
// (Listen bereinigt); Kontrollen mit «Zugriff» durchführen, Objekt, Firma und Person von der Datenbank; Bewertungen geprüft und bereinigt;
// Abschliessen nur vollständig bewertet, Bewertung rechnet die Datenbank, danach gesperrt; Unterschrift mit Name; Wieder öffnen nur mit
// «bearbeiten»; Nacharbeit als Auftrag verknüpfen; Fotos nur aus dem eigenen Firmenordner; Löschen; andere Firmen; gelöschte Kunden,
// Aufträge und Personen; Dateien sichtbar nur mit dem Modul; abgeschaltetes Modul.
// Start: node tests/db-qualitaet.test.mjs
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
  '0038_wachbuch.sql', '0039_schluessel.sql', '0040_meldung.sql', '0041_zaehler.sql', '0042_objektbuch.sql']) await db.exec(read(f));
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



const mig = read('0043_qualitaet.sql');
await db.exec(mig);
ok(true, 'Migration 0043 läuft ohne Fehler');
const mods = async (c) => (await db.query(`select module_key from company_modules where company_id = '${c}'`)).rows.map((r) => r.module_key);
ok((await db.query(`select label from modules where key = 'qualitaet'`)).rows[0]?.label === 'Qualitätskontrolle', 'Neues Modul «Qualitätskontrolle» ist eingetragen');
ok((await mods(C1)).includes('qualitaet'), 'Firma mit allen Modulen bekommt das neue Modul');
ok(!(await mods(C2)).includes('qualitaet') && !(await mods(C3)).includes('qualitaet'), 'Firmen mit einzelnen Modulen bekommen es nicht');
await db.exec(`delete from company_modules where company_id = '${C1}' and module_key = 'qualitaet'`);
await db.exec(mig);
ok(!(await mods(C1)).includes('qualitaet'), 'Zweiter Lauf: schaltet ein vom Superadmin abgeschaltetes Modul nicht wieder ein');
await db.exec(`insert into company_modules(company_id, module_key) values ('${C1}', 'qualitaet'), ('${C2}', 'qualitaet') on conflict do nothing`);
await db.exec(`insert into permissions(profile_id, module_key, can_edit, can_delete, scope, people) values
  ('${M}','qualitaet',false,false,'eigene','{}'), ('${M2}','qualitaet',false,false,'alle','{}'), ('${Z}','qualitaet',false,false,'alle','{}'),
  ('${E}','qualitaet',true,false,'alle','{}'), ('${D}','qualitaet',true,true,'alle','{}'), ('${X}','zeiterfassung',false,false,'eigene','{}')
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
const J = (o) => `'${JSON.stringify(o).replace(/'/g, "''")}'::jsonb`;
const area = (name, ...rows) => ({ name, rows: rows.map((r) => (typeof r === 'string' ? { c: r, r: null } : r)) });
const P1 = `${C1}/shared/aaa-foto.jpg`, P2 = `${C1}/shared/bbb-unterschrift.jpg`, PB = `${C2}/shared/fremd.jpg`;

ok(await n(M, 'customers') > 0 && await n(X, 'customers') === 0, 'Mit dem Modul Kunden lesen (zum Zuordnen), ohne Modul nicht');
ok(num((await db.query(`select qc_score(${J([area('A', { c: 'a', r: 'ok' }, { c: 'b', r: 'leicht' }, { c: 'c', r: 'schwer' }, { c: 'd', r: 'na' }, { c: 'e', r: null })])}) s`)).rows[0].s) === 50
  && (await db.query(`select qc_score('[]') s`)).rows[0].s === null, 'Bewertung: in Ordnung 1, leichter Mangel ½, schwerer Mangel 0; «nicht vorhanden» und offen zählen nicht');

// ---------- Vorlagen ----------
const T1 = await one(E, `insert into qc_templates(name, kind, areas, criteria, target, notes, created_by) values
  ('  Unterhaltsreinigung Büro ', 'reinigung', array[' Büro 1 ', 'Büro 1', '', 'WC Damen'], array['Boden', ' Oberflächen ', 'Boden', 'Abfall'], 90, ' Monatlich ', '${A}') returning *`);
ok((await err(E, `insert into qc_templates(name, criteria, company_id) values ('Fremde Firma', array['a'], '${C2}')`)).length > 0, 'Vorlage für eine andere Firma: abgelehnt');
ok(T1 && T1.company_id === C1 && T1.created_by === E && T1.name === 'Unterhaltsreinigung Büro' && T1.notes === 'Monatlich' && T1.target === 90,
  'Vorlage mit «bearbeiten»: Firma und Person von der Datenbank, ohne Leerzeichen am Rand');
ok(JSON.stringify(T1.areas) === JSON.stringify(['Büro 1', 'WC Damen']) && JSON.stringify(T1.criteria) === JSON.stringify(['Boden', 'Oberflächen', 'Abfall']),
  'Räume und Kriterien bereinigt: ohne leere Einträge, jeder nur einmal, Reihenfolge bleibt');
const T2 = await one(A, `insert into qc_templates(name, kind, areas, criteria) values ('Wohnungsabnahme', 'abnahme', array['Küche', 'Bad'], array['Boden', 'Wände']) returning *`);
ok(T2 && T2.target === 85 && T2.kind === 'abnahme', 'Admin erfasst; Zielwert 85 % als Standard');
ok((await err(M, `insert into qc_templates(name, criteria) values ('Darf nicht', array['a'])`)).length > 0 && (await err(X, `insert into qc_templates(name, criteria) values ('Darf nicht', array['a'])`)).length > 0,
  'Vorlagen nur mit «bearbeiten» (nicht mit «Zugriff», nicht ohne Modul)');
ok((await err(E, `insert into qc_templates(name, criteria) values ('Leer', array[' ', ''])`)).includes('mindestens ein Kriterium'), 'Vorlage ohne Kriterium: abgelehnt');
ok((await err(E, `insert into qc_templates(name, criteria) values ('Lang', array['${'x'.repeat(121)}'])`)).includes('120 Zeichen'), 'Kriterium mit mehr als 120 Zeichen: abgelehnt');
ok((await err(E, `insert into qc_templates(name, criteria, target) values ('Ziel', array['a'], 40)`)).length > 0
  && (await err(E, `insert into qc_templates(name, criteria, target) values ('Ziel', array['a'], 101)`)).length > 0, 'Zielwert zwischen 50 und 100 %');
ok((await err(E, `insert into qc_templates(name, criteria) values ('Viele', (select array_agg('K' || i) from generate_series(1, 31) i))`)).includes('30 Kriterien'),
  'Höchstens 30 Kriterien');
ok((await err(E, `insert into qc_templates(name, kind, criteria) values ('Art', 'turm', array['a'])`)).length > 0, 'Nur bekannte Arten');
const TB = await one(B, `insert into qc_templates(name, criteria) values ('Fremdvorlage', array['Boden']) returning *`);
ok(TB.company_id === C2, 'Andere Firma erfasst eigene Vorlagen');
ok(await n(M, 'qc_templates') === 2 && await n(X, 'qc_templates') === 0 && await n(B, 'qc_templates') === 1 && await n(S, 'qc_templates') === 0 && await n(Z, 'qc_templates') === 0,
  'Mit dem Modul sieht man die Vorlagen der Firma; ohne Modul, geschlossenes Konto, andere Firma und Superadmin nicht');
await as(E, `update qc_templates set name = 'Unterhaltsreinigung Büros', company_id = '${C2}', created_by = '${A}' where id = '${T1.id}'`);
{ const t = await row('qc_templates', T1.id); ok(t.name === 'Unterhaltsreinigung Büros' && t.company_id === C1 && t.created_by === E, 'Ändern: Name ja; Firma und Person bleiben'); }
ok(await noChange(M, `update qc_templates set name = 'Von Mia' where id = '${T1.id}'`) && await noChange(B, `update qc_templates set name = 'Fremd' where id = '${T1.id}'`),
  'Mit «Zugriff» und aus einer anderen Firma nichts ändern');

// ---------- Kontrolle durchführen ----------
const items0 = [
  { name: ' Büro 1 ', rows: [{ c: ' Boden ', r: null, x: 'weg' }, { c: 'Oberflächen', r: null }, { c: 'Abfall', r: null }], y: 1 },
  area('WC Damen', 'Boden', 'Sanitär', 'Spiegel')
];
const Q = await one(M, `insert into qc_checks(template_id, title, kind, customer_id, site_id, present, target, items, status, score, job_id, created_by, inspector_id, inspector_name, object_name)
  values ('${T1.id}', '  Monatskontrolle ', 'reinigung', '${K}', '${ST}', ' Herr Muster ', 90, ${J(items0)}, 'offen', 99, null, '${A}', '${A}', 'Falsch', 'Falsch') returning *`);
ok((await err(M, `insert into qc_checks(title, company_id) values ('Fremde Firma', '${C2}')`)).length > 0, 'Kontrolle für eine andere Firma: abgelehnt');
ok(Q && Q.company_id === C1 && Q.created_by === M && Q.inspector_id === M && Q.inspector_name === 'Mia Hauswart' && Q.object_name === 'Verwaltung Seeblick · Seestrasse 12',
  'Kontrolle mit «Zugriff»: Firma, Person, Prüfer und Objekt von der Datenbank');
ok(Q.title === 'Monatskontrolle' && Q.present === 'Herr Muster' && Q.status === 'offen' && Q.score === null && Q.job_id === null && Q.target === 90, 'Offen, ohne Bewertung, ohne Auftrag');
ok(JSON.stringify(Q.items[0]) === JSON.stringify({ name: 'Büro 1', rows: [{ c: 'Boden', n: '', p: null, r: null }, { c: 'Oberflächen', n: '', p: null, r: null }, { c: 'Abfall', n: '', p: null, r: null }] }),
  'Bewertungen bereinigt: nur bekannte Felder, ohne Leerzeichen am Rand');
ok((await err(M, `insert into qc_checks(title, template_id, items) values ('Fremde Vorlage', '${TB.id}', '[]')`)).includes('Vorlage nicht gefunden'), 'Vorlage einer anderen Firma: abgelehnt');
ok((await err(M, `insert into qc_checks(title, customer_id) values ('Fremd', '${KB}')`)).includes('Kunde nicht gefunden'), 'Kunde einer anderen Firma: abgelehnt');
ok((await err(M, `insert into qc_checks(title, customer_id, site_id) values ('Falsch', '${K}', '${ST2}')`)).includes('Einsatzort nicht gefunden'), 'Einsatzort nur vom gewählten Kunden');
const Q2 = await one(M2, `insert into qc_checks(title, site_id, items) values ('Turnhalle', '${ST2}', ${J([area('Halle', 'Boden')])}) returning *`);
ok(Q2.customer_id === K2 && Q2.object_name === 'Schulhaus Au · Turnhalle' && Q2.template_id === null, 'Ohne Vorlage; nur Einsatzort gewählt: Kunde vom Einsatzort');
ok((await err(X, `insert into qc_checks(title) values ('Ohne Modul')`)).length > 0 && (await err(Z, `insert into qc_checks(title) values ('Geschlossen')`)).length > 0,
  'Ohne Modul und mit geschlossenem Konto keine Kontrolle');
ok((await err(M, `insert into qc_checks(title) values ('x')`)).length > 0, 'Titel mit mindestens 2 Zeichen');
ok((await err(M, `insert into qc_checks(title, checked_on) values ('Zukunft', current_date + 400)`)).includes('gültiges Datum'), 'Datum nicht mehr als ein Jahr voraus');

// Bewertungen prüfen
const bad = async (items) => err(M, `update qc_checks set items = ${typeof items === 'string' ? items : J(items)} where id = '${Q.id}'`);
ok((await bad(`'{"a":1}'::jsonb`)).includes('Ungültige Bewertung'), 'Bewertung muss eine Liste sein');
ok((await bad([{ name: '  ', rows: [{ c: 'Boden' }] }])).includes('Namen'), 'Raum ohne Namen: abgelehnt');
ok((await bad([{ name: 'Leer', rows: [] }])).includes('mindestens ein Kriterium'), 'Raum ohne Kriterium: abgelehnt');
ok((await bad([area('Büro', { c: 'Boden', r: 'gut' })])).includes('Ungültige Bewertung'), 'Nur bekannte Bewertungen');
ok((await bad([area('Büro', { c: 'Boden', r: 'ok', n: 'x'.repeat(501) })])).includes('500 Zeichen'), 'Bemerkung höchstens 500 Zeichen');
ok((await bad([{ name: 'Viel', rows: Array.from({ length: 41 }, (_, i) => ({ c: 'K' + i })) }])).includes('40 Kriterien'), 'Höchstens 40 Kriterien pro Raum');
ok((await bad(Array.from({ length: 81 }, (_, i) => area('R' + i, 'Boden')))).includes('80 Räume'), 'Höchstens 80 Räume');
ok((await bad([area('Büro', { c: 'Boden', r: 'schwer', p: PB })])).includes('Ungültiges Foto'), 'Foto aus einer anderen Firma: abgelehnt');
ok((await bad([area('Büro', { c: 'Boden', r: 'schwer', p: `${C1}/../${C2}/x.jpg` })])).includes('Ungültiges Foto'), 'Foto mit «..» im Pfad: abgelehnt');

// Bewerten: eigene Kontrolle mit «Zugriff», fremde nur mit «bearbeiten»
const items1 = [
  area('Büro 1', { c: 'Boden', r: 'ok' }, { c: 'Oberflächen', r: 'leicht', n: ' Staub auf Fensterbank ', p: P1 }, { c: 'Abfall', r: 'ok' }),
  area('WC Damen', { c: 'Boden', r: 'ok' }, { c: 'Sanitär', r: 'schwer', n: 'Kalk im Lavabo' }, 'Spiegel')
];
await as(M, `update qc_checks set items = ${J(items1)}, title = 'Monatskontrolle Dezember', created_by = '${A}', inspector_name = 'X', kind = 'abnahme', template_id = null, job_id = null where id = '${Q.id}'`);
{ const q = await row('qc_checks', Q.id);
  ok(q.title === 'Monatskontrolle Dezember' && q.items[0].rows[1].r === 'leicht' && q.items[0].rows[1].n === 'Staub auf Fensterbank' && q.items[0].rows[1].p === P1,
    'Eigene Kontrolle bewerten: Bewertung, Bemerkung und Foto gespeichert');
  ok(q.created_by === M && q.inspector_name === 'Mia Hauswart' && q.kind === 'reinigung' && q.template_id === T1.id, 'Person, Prüfer, Art und Vorlage bleiben'); }
ok(await noChange(M2, `update qc_checks set title = 'Von Max' where id = '${Q.id}'`) && (await row('qc_checks', Q.id)).title === 'Monatskontrolle Dezember',
  'Fremde Kontrolle mit «Zugriff»: nichts ändern');
await as(E, `update qc_checks set note = ' Gesamteindruck gut ' where id = '${Q.id}'`);
ok((await row('qc_checks', Q.id)).note === 'Gesamteindruck gut', 'Mit «bearbeiten» auch fremde Kontrollen bewerten');
ok(await noChange(B, `update qc_checks set title = 'Fremd' where id = '${Q.id}'`) && await n(B, 'qc_checks') === 0, 'Andere Firma sieht und ändert nichts');
ok(await n(M2, 'qc_checks') === 2 && await n(X, 'qc_checks') === 0 && await n(S, 'qc_checks') === 0, 'Alle mit dem Modul sehen die Kontrollen der Firma');

// Abschliessen
ok((await err(M, `update qc_checks set status = 'abgeschlossen' where id = '${Q.id}'`)).includes('alle Punkte bewerten (1 offen)'), 'Abschliessen erst, wenn alles bewertet ist');
const allNa = [area('Büro 1', { c: 'Boden', r: 'na' })];
ok((await err(M2, `update qc_checks set status = 'abgeschlossen', items = ${J(allNa)} where id = '${Q2.id}'`)).includes('nicht alles «nicht vorhanden»'),
  'Nur «nicht vorhanden»: nicht abschliessen');
const items2 = JSON.parse(JSON.stringify(items1)); items2[1].rows[2] = { c: 'Spiegel', r: 'na' };
ok((await err(M, `update qc_checks set status = 'abgeschlossen', items = ${J(items2)}, sign_path = '${P2}', signer_name = ' ' where id = '${Q.id}'`)).includes('Namen der Person'),
  'Unterschrift ohne Namen: abgelehnt');
ok((await err(M, `update qc_checks set status = 'abgeschlossen', items = ${J(items2)}, sign_path = '${PB}', signer_name = 'Herr Muster' where id = '${Q.id}'`)).includes('Ungültige Unterschrift'),
  'Unterschrift aus einer anderen Firma: abgelehnt');
await as(M, `update qc_checks set status = 'abgeschlossen', items = ${J(items2)}, score = 99, sign_path = '${P2}', signer_name = ' Herr Muster ', closed_by = '${A}' where id = '${Q.id}'`);
{ const q = await row('qc_checks', Q.id);
  ok(q.status === 'abgeschlossen' && num(q.score) === 70 && q.closed_by === M && q.closed_at !== null, 'Abgeschlossen: Bewertung 70 % rechnet die Datenbank (3 × 1 + ½ + 0 von 5)');
  ok(q.sign_path === P2 && q.signer_name === 'Herr Muster', 'Unterschrift mit Namen gespeichert'); }

// Gesperrt
await as(M, `update qc_checks set title = 'Nachträglich', items = ${J(allNa)}, score = 100, sign_path = null where id = '${Q.id}'`);
{ const q = await row('qc_checks', Q.id); ok(q.title === 'Monatskontrolle Dezember' && num(q.score) === 70 && q.items[0].rows.length === 3 && q.sign_path === P2,
  'Abgeschlossene Kontrolle ist gesperrt (Titel, Bewertung, Unterschrift bleiben)'); }
await as(E, `update qc_checks set title = 'Auch nicht' where id = '${Q.id}'`);
ok((await row('qc_checks', Q.id)).title === 'Monatskontrolle Dezember', 'Auch mit «bearbeiten» gesperrt');
ok((await err(M, `update qc_checks set status = 'offen' where id = '${Q.id}'`)).includes('öffnet nur, wer'), 'Wieder öffnen nicht mit «Zugriff»');

// Nacharbeit als Auftrag
const JOB = id('5001'), JOBB = id('5002');
await db.exec(`insert into jobs(id, company_id, title, date) values ('${JOB}', '${C1}', 'Nacharbeit Seestrasse', current_date + 1), ('${JOBB}', '${C2}', 'Fremd', current_date)`);
ok((await err(M, `update qc_checks set job_id = '${JOBB}' where id = '${Q.id}'`)).includes('Auftrag nicht gefunden'), 'Auftrag einer anderen Firma: abgelehnt');
await as(M, `update qc_checks set job_id = '${JOB}' where id = '${Q.id}'`);
ok((await row('qc_checks', Q.id)).job_id === JOB, 'Nacharbeit: Auftrag mit der abgeschlossenen Kontrolle verknüpft');
await as(M, `update qc_checks set job_id = '${JOB}' where id = '${Q2.id}'`);
ok((await row('qc_checks', Q2.id)).job_id === null, 'Offene Kontrolle: Auftrag erst nach dem Abschliessen');

// Wieder öffnen
await as(E, `update qc_checks set status = 'offen', title = 'Nicht hier' where id = '${Q.id}'`);
{ const q = await row('qc_checks', Q.id);
  ok(q.status === 'offen' && q.score === null && q.closed_at === null && q.closed_by === null && q.sign_path === null && q.signer_name === '' && q.job_id === JOB
    && q.title === 'Monatskontrolle Dezember' && q.items[0].rows[1].p === P1,
    'Wieder öffnen mit «bearbeiten»: Bewertung und Unterschrift weg, Bewertungen, Foto und Auftrag bleiben'); }
await as(M, `update qc_checks set items = ${J(items2)} where id = '${Q.id}'`);
ok((await row('qc_checks', Q.id)).items[0].rows[1].p === P1, 'Foto bleibt gültig beim erneuten Speichern');
await as(D, `update qc_checks set status = 'abgeschlossen' where id = '${Q.id}'`);
ok(num((await row('qc_checks', Q.id)).score) === 70 && (await row('qc_checks', Q.id)).closed_by === D, 'Erneut abgeschlossen (ohne Unterschrift)');

// Dateien
const fv = async (uid, p) => (await one(uid, `select public.file_visible('${p}') v`)).v;
ok(await fv(M2, P1) === true && await fv(X, P1) === false && await fv(B, P1) === false, 'Foto eines Mangels: sichtbar mit dem Modul, sonst nicht');
await as(M2, `update qc_checks set items = ${J([area('Halle', { c: 'Boden', r: 'ok' })])}, status = 'abgeschlossen', sign_path = '${C1}/shared/ccc-sig.jpg', signer_name = 'Hauswart' where id = '${Q2.id}'`);
ok(await fv(M, `${C1}/shared/ccc-sig.jpg`) === true && (await one(M, `select public.file_in_use('${C1}/shared/ccc-sig.jpg') v`)).v === true, 'Unterschrift: sichtbar und in Gebrauch');
ok((await one(M, `select public.file_in_use('${P1}') v`)).v === true && (await one(M, `select public.file_in_use('${C1}/shared/zzz-frei.jpg') v`)).v === false, 'Foto in Gebrauch, freie Datei nicht');

// Gelöschte Kunden, Aufträge, Vorlagen und Personen
await db.exec(`delete from jobs where id = '${JOB}'`);
ok((await row('qc_checks', Q.id)).job_id === null && (await row('qc_checks', Q.id)).status === 'abgeschlossen', 'Auftrag gelöscht: Kontrolle bleibt abgeschlossen, ohne Auftrag');
await db.exec(`delete from customers where id = '${K}'`);
{ const q = await row('qc_checks', Q.id); ok(q && q.customer_id === null && q.site_id === null && q.object_name === 'Verwaltung Seeblick · Seestrasse 12' && num(q.score) === 70,
  'Kunde gelöscht: Kontrolle bleibt, Objektname als Text'); }
await as(D, `delete from qc_templates where id = '${T1.id}'`);
ok((await row('qc_checks', Q.id)).template_id === null, 'Vorlage gelöscht: Kontrolle bleibt');
await db.exec(`delete from permissions where profile_id = '${M}'; delete from profiles where id = '${M}'`);
{ const q = await row('qc_checks', Q.id); ok(q && q.created_by === null && q.inspector_id === null && q.inspector_name === 'Mia Hauswart', 'Person gelöscht: Prüfer bleibt als Name'); }

// ---------- Löschen ----------
const Q3 = await one(M2, `insert into qc_checks(title, items) values ('Verwerfen', '[]') returning *`);
const Q4 = await one(E, `insert into qc_checks(title, items) values ('Von Eva', '[]') returning *`);
ok(await noChange(M2, `delete from qc_checks where id = '${Q4.id}'`) && !!(await row('qc_checks', Q4.id)), 'Fremde offene Kontrolle nicht verwerfen');
await as(M2, `delete from qc_checks where id = '${Q3.id}'`);
ok(!(await row('qc_checks', Q3.id)), 'Eigene offene Kontrolle verwerfen');
ok(await noChange(M2, `delete from qc_checks where id = '${Q2.id}'`) && await noChange(E, `delete from qc_checks where id = '${Q.id}'`),
  'Abgeschlossene Kontrolle: nur mit «löschen» (auch die eigene nicht)');
ok(await noChange(E, `delete from qc_templates where id = '${T2.id}'`) && !!(await row('qc_templates', T2.id)), 'Vorlage löschen nur mit «löschen»');
await as(D, `delete from qc_checks where id = '${Q.id}'`);
ok(!(await row('qc_checks', Q.id)), 'Mit «löschen» gelöscht');
ok(await noChange(B, `delete from qc_checks where id = '${Q2.id}'`) && !!(await row('qc_checks', Q2.id)), 'Andere Firma löscht nichts');

// ---------- Modul abgeschaltet ----------
await db.exec(`delete from company_modules where company_id = '${C1}' and module_key = 'qualitaet'`);
ok(await n(A, 'qc_checks') === 0 && await n(A, 'qc_templates') === 0, 'Modul abgeschaltet: auch der Admin sieht nichts mehr');
ok((await err(A, `insert into qc_checks(title) values ('Gesperrt')`)).length > 0, 'Modul abgeschaltet: nichts erfassen');
await db.exec(`insert into company_modules(company_id, module_key) values ('${C1}', 'qualitaet')`);

// Regeln der neuen Tabellen verlangen das Modul
const pols = (await db.query(`select tablename t, coalesce(qual, '') || coalesce(with_check, '') q from pg_policies where tablename like 'qc\\_%'`)).rows;
ok(pols.length === 8 && pols.every((r) => /has_module/.test(r.q)), `Alle ${pols.length} Regeln der neuen Tabellen verlangen das Modul`);

console.log(fails ? `\n${fails} FEHLER` : '\nAlle Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
