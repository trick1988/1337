// Prüft QR-Codes für Fallen im Monitoringplan und «Neuer QR-Code» für Meldepunkte (0047_qr_fallen.sql) gegen PGlite:
// Code erstellen, neu erzeugen und löschen nur mit «bearbeiten» in der eigenen Firma; Code nicht frei wählbar; nach dem Scannen
// findet nur die eigene Firma mit Zugriff auf «Monitoringpläne» die Falle; alter Code nach dem Erneuern ungültig; alle Fallen eines
// Plans auf einmal; Meldepunkt mit neuem Schlüssel (altes Plakat funktioniert nicht mehr).
// Start: node tests/db-qrfallen.test.mjs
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
  '0038_wachbuch.sql', '0039_schluessel.sql', '0040_meldung.sql', '0041_zaehler.sql', '0042_objektbuch.sql', '0043_qualitaet.sql', '0044_abwesenheiten.sql', '0045_anlagen.sql']) await db.exec(read(f));
await db.exec('grant usage on schema public to service_role;');

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
// E bearbeitet Monitoring und Mängel · L sieht Monitoring und Mängel · N ohne Monitoring · X andere Firma (bearbeiten) · A Admin
const A = id('a1'), E = id('e1'), L = id('e2'), N = id('e3'), X = id('91');
const C1 = id('c1'), C2 = id('c2'), P = id('501'), P2 = id('502'), PX = id('509'), I1 = id('11'), I2 = id('12'), I3 = id('13'), IX = id('19');
await db.exec(`
  insert into auth.users(id,email) values ('${A}','a'),('${E}','e'),('${L}','l'),('${N}','n'),('${X}','x');
  insert into companies(id,name,license_count) values ('${C1}','Firma 1',50),('${C2}','Firma 2',5);
  insert into company_modules(company_id,module_key) select c, key from modules, unnest(array['${C1}','${C2}']::uuid[]) c;
  insert into profiles(id,company_id,role,full_name,email,active) values ('${A}','${C1}','admin','Anna','a',true),
    ('${E}','${C1}','mitarbeiter','Marco','e',true), ('${L}','${C1}','mitarbeiter','Daniel','l',true),
    ('${N}','${C1}','mitarbeiter','Nina','n',true), ('${X}','${C2}','mitarbeiter','Fremd','x',true);
  insert into permissions(profile_id,module_key,can_edit,can_delete,scope,people) values
    ('${E}','monitoring',true,true,'alle','{}'), ('${L}','monitoring',false,false,'alle','{}'), ('${N}','einsatzplanung',false,false,'alle','{}'),
    ('${X}','monitoring',true,true,'alle','{}'), ('${E}','maengel',true,false,'alle','{}'), ('${L}','maengel',false,false,'alle','{}'), ('${X}','maengel',true,false,'alle','{}');
  insert into plan_articles(company_id,key,name,prefix,color,shape) values ('${C1}','kbm','Köderbox','KBM','#2563EB','square'), ('${C2}','kbk','Köderbox','KBK','#2563EB','square')
    on conflict do nothing;
  insert into plans(id,company_id,name,file_path,width,height) values ('${P}','${C1}','Bäckerei','${C1}/shared/plan.jpg',1200,800),
    ('${P2}','${C1}','Lager','${C1}/shared/plan2.jpg',1200,800), ('${PX}','${C2}','Fremder Plan','${C2}/shared/p.jpg',1000,800);
  insert into plan_items(id,company_id,plan_id,article,code,x,y) values ('${I1}','${C1}','${P}','kbm','KBM001',100,100), ('${I2}','${C1}','${P}','kbm','KBM002',200,100),
    ('${I3}','${C1}','${P2}','kbm','KBM003',50,50), ('${IX}','${C2}','${PX}','kbk','KBK001',50,50);
`);

for (const f of ['0046_qr_meldung.sql', '0047_qr_fallen.sql', '0047_qr_fallen.sql']) await db.exec(read(f));
ok(true, 'Migration 0047 läuft ohne Fehler, auch zweimal');

async function as(uid, q) {
  await db.exec(`set role ${uid ? 'authenticated' : 'anon'}; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const err = async (uid, q) => { try { await as(uid, q); return ''; } catch (e) { return e.message; } };
const one = async (uid, q) => (await as(uid, q)).rows[0];
const qr = async (uid, item, action) => (await one(uid, `select public.plan_item_qr('${item}', '${action}') c`)).c;
const find = async (uid, code) => (await as(uid, `select id, plan_id from plan_items where qr_code = '${code}'`)).rows;
const code = async (item) => (await db.query(`select qr_code from plan_items where id = '${item}'`)).rows[0]?.qr_code ?? null;
const CODE = /^[A-HJ-NP-Z2-9]{10}$/;

// ---------- Erstellen ----------
ok(await code(I1) === null, 'Falle hat zuerst keinen QR-Code');
const c1 = await qr(E, I1, 'erstellen');
ok(CODE.test(c1) && await code(I1) === c1, 'Erstellen: Code mit 10 Zeichen ohne I, O, 0 und 1 (' + c1 + ')');
ok(await qr(E, I1, 'erstellen') === c1, 'Nochmals erstellen: bestehender Code bleibt (Etikett gilt weiter)');
ok(await qr(A, I2, 'erstellen') !== c1 && CODE.test(await code(I2)), 'Admin erstellt einen Code; jede Falle hat ihren eigenen');

// ---------- Nicht frei wählbar ----------
await as(E, `update plan_items set qr_code = 'ABCDEFGHJK', note = 'Köder ersetzt' where id = '${I1}'`);
ok(await code(I1) === c1 && (await db.query(`select note from plan_items where id = '${I1}'`)).rows[0].note === 'Köder ersetzt', 'Code lässt sich nicht direkt ändern (Notiz schon)');
await as(E, `update plan_items set status = 'befall', x = 120 where id = '${I1}'`);
ok(await code(I1) === c1, 'Kontrolle erfassen oder verschieben: Code bleibt');
const ins = await one(E, `insert into plan_items(plan_id,article,code,x,y,qr_code) values ('${P}','kbm','KBM009',5,5,'ABCDEFGHJK') returning id, qr_code`);
ok(ins.qr_code === null, 'Neue Falle: mitgeschickter Code wird nicht übernommen');
ok((await err(E, `select public.plan_item_new_qr()`)).includes('permission denied'), 'Code-Erzeuger nicht direkt aufrufbar');

// ---------- Scannen: wer findet die Falle? ----------
ok((await find(E, c1))[0]?.id === I1, 'Scan in der eigenen Firma (bearbeiten): Falle gefunden');
ok((await find(L, c1))[0]?.plan_id === P, 'Scan mit Recht «sehen»: Falle und Plan gefunden');
ok((await find(A, c1)).length === 1, 'Scan als Admin: Falle gefunden');
ok((await find(N, c1)).length === 0, 'Ohne Zugriff auf Monitoringpläne: nichts gefunden');
ok((await find(X, c1)).length === 0, 'Andere Firma: nichts gefunden');
ok((await err(null, `select id from plan_items where qr_code = '${c1}'`)).includes('permission denied'), 'Ohne Anmeldung: kein Zugriff');

// ---------- Rechte für Erstellen, Erneuern, Löschen ----------
ok((await err(L, `select public.plan_item_qr('${I3}', 'erstellen')`)).includes('Keine Berechtigung'), 'Nur «sehen»: kein QR-Code erstellen');
ok((await err(N, `select public.plan_item_qr('${I3}', 'erstellen')`)).includes('Keine Berechtigung'), 'Ohne Monitoring: kein QR-Code erstellen');
ok((await err(X, `select public.plan_item_qr('${I1}', 'neu')`)).includes('Falle nicht gefunden') && await code(I1) === c1, 'Andere Firma: Falle nicht gefunden, Code unverändert');
ok((await err(null, `select public.plan_item_qr('${I1}', 'neu')`)).includes('permission denied'), 'Ohne Anmeldung: Funktion nicht aufrufbar');
ok((await err(E, `select public.plan_item_qr('${I1}', 'irgendwas')`)).includes('Ungültige Anfrage'), 'Unbekannte Aktion wird abgelehnt');

// ---------- Erneuern und Löschen ----------
const c1b = await qr(E, I1, 'neu');
ok(CODE.test(c1b) && c1b !== c1 && await code(I1) === c1b, 'Neuer Code: anderer Code gespeichert');
ok((await find(E, c1)).length === 0 && (await find(E, c1b))[0]?.id === I1, 'Altes Etikett findet nichts mehr, neues schon');
ok(await qr(E, I1, 'loeschen') === null && await code(I1) === null && (await find(E, c1b)).length === 0, 'QR-Code löschen: Etikett findet nichts mehr');
ok(CODE.test(await qr(E, I1, 'erstellen')), 'Nach dem Löschen wieder neu erstellbar');

// ---------- Alle Fallen eines Plans ----------
const before = (await db.query(`select count(*)::int n from plan_items where plan_id = '${P}' and qr_code is null`)).rows[0].n;
const n = (await one(E, `select public.plan_qr_all('${P}') n`)).n;
const codes = (await db.query(`select qr_code from plan_items where plan_id = '${P}'`)).rows.map((r) => r.qr_code);
ok(n === before && before > 0 && codes.every((c) => CODE.test(c)) && new Set(codes).size === codes.length, `Alle Fallen eines Plans: ${n} neue Codes, alle verschieden`);
ok((await one(E, `select public.plan_qr_all('${P}') n`)).n === 0, 'Nochmals: keine neuen Codes (bestehende Etiketten bleiben)');
ok(await code(I3) === null, 'Andere Pläne bleiben unverändert');
ok((await err(L, `select public.plan_qr_all('${P2}')`)).includes('Keine Berechtigung'), 'Alle Fallen: nur mit «bearbeiten»');
ok((await err(X, `select public.plan_qr_all('${P}')`)).includes('Plan nicht gefunden'), 'Alle Fallen: fremder Plan nicht gefunden');
ok((await one(X, `select public.plan_qr_all('${PX}') n`)).n === 1 && CODE.test(await code(IX)), 'Andere Firma: eigene Fallen mit Code');
ok((await find(E, await code(IX))).length === 0, 'Code der anderen Firma: in Firma 1 nicht sichtbar');

// ---------- Falle oder Plan gelöscht ----------
const c2 = await code(I2);
await as(E, `delete from plan_items where id = '${I2}'`);
ok((await find(E, c2)).length === 0, 'Falle gelöscht: Code findet nichts mehr');
ok((await db.query(`select indexdef from pg_indexes where indexname = 'plan_items_qr_uq'`)).rows[0]?.indexdef.includes('UNIQUE'), 'Code ist eindeutig (Index)');
ok((await err(A, `update plan_items set qr_code = 'falsch' where id = '${I1}'`)) === '' && (await db.query(`select 1 from pg_constraint where conname = 'plan_items_qr_code_check'`)).rows.length === 1, 'Format des Codes wird geprüft');

// ---------- Meldepunkt: neuer QR-Code ----------
const MP = await one(E, `insert into defect_points(name, place) values ('Lindenhof – Haus A', 'Lindenstrasse 5') returning id, token`);
await as(E, `update defect_points set token = 'aaaaaaaaaaaaaaaa', name = 'Lindenhof – Haus A, Eingang' where id = '${MP.id}'`);
const mp1 = (await db.query(`select token, name from defect_points where id = '${MP.id}'`)).rows[0];
ok(mp1.token === MP.token && mp1.name === 'Lindenhof – Haus A, Eingang', 'Meldepunkt: Schlüssel nicht direkt änderbar (Name schon)');
const t2 = (await one(E, `select public.defect_point_new_token('${MP.id}') t`)).t;
ok(/^[a-z2-9]{16}$/.test(t2) && t2 !== MP.token && (await db.query(`select token from defect_points where id = '${MP.id}'`)).rows[0].token === t2, 'Neuer QR-Code: neuer Schlüssel gespeichert');
await db.exec('set role service_role;');
const fOld = (await db.query(`select public.defect_qr_form('${MP.token}') f`)).rows[0].f, fNew = (await db.query(`select public.defect_qr_form('${t2}') f`)).rows[0].f;
await db.exec('reset role;');
ok(fOld === null && fNew?.name === 'Lindenhof – Haus A, Eingang', 'Altes Plakat funktioniert nicht mehr, neues schon');
ok((await err(L, `select public.defect_point_new_token('${MP.id}')`)).includes('Keine Berechtigung'), 'Meldepunkt: neuer Code nur mit «bearbeiten»');
ok((await err(X, `select public.defect_point_new_token('${MP.id}')`)).includes('Meldepunkt nicht gefunden'), 'Meldepunkt: andere Firma nicht gefunden');
ok((await err(null, `select public.defect_point_new_token('${MP.id}')`)).includes('permission denied'), 'Meldepunkt: ohne Anmeldung nicht aufrufbar');
await as(E, `update defect_points set customer_id = null where id = '${MP.id}'`);
ok((await db.query(`select token from defect_points where id = '${MP.id}'`)).rows[0].token === t2, 'Meldepunkt bearbeiten: neuer Schlüssel bleibt');

// ---------- Weiterleitung ohne Zugriff (Website der Firma) ----------
const land = async (uid, kind, c) => (await one(uid, `select public.qr_landing('${kind}', '${c}') l`)).l;
const cF = await qr(E, I3, 'erstellen');
let l = await land(null, 'f', cF);
ok(l && l.company === 'Firma 1' && l.url === null, 'Ohne Anmeldung: Firma bekannt, noch keine Adresse hinterlegt');
ok(Object.keys(l).sort().join() === 'company,url', 'Weiterleitung verrät nur Firma und Adresse (keine Falle, kein Plan, kein Kunde)');
await db.exec(`insert into company_settings(company_id, website) values ('${C1}', 'www.firma1.ch') on conflict (company_id) do update set website = excluded.website`);
ok((await land(null, 'f', cF))?.url === 'https://www.firma1.ch', 'Ohne eigene Adresse: Website der Firma (https:// ergänzt)');
ok((await err(E, `update company_settings set qr_url = 'https://www.firma1.ch/kontakt' where company_id = '${C1}'`)) === ''
  && (await db.query(`select qr_url from company_settings where company_id = '${C1}'`)).rows[0].qr_url === null, 'Nur der Admin legt die Adresse fest');
ok((await err(A, `update company_settings set qr_url = 'https://www.firma1.ch/kontakt' where company_id = '${C1}'`)) === '', 'Admin legt die Adresse für QR-Codes fest');
ok((await land(null, 'f', cF.toLowerCase().replace(/(.{5})/, '$1-')))?.url === 'https://www.firma1.ch/kontakt', 'Eigene Adresse geht vor; Code auch klein und mit Strich');
ok((await land(X, 'f', cF))?.url === 'https://www.firma1.ch/kontakt', 'Andere Firma (angemeldet): Adresse der Firma des QR-Codes');
ok((await land(null, 'f', await code(IX)))?.company === 'Firma 2', 'Code der Firma 2: Firma 2');
for (const bad of ['javascript:alert(1)', 'ftp://x.ch', 'https://a b.ch', 'x'.repeat(301)])
  ok((await err(A, `update company_settings set qr_url = '${bad}' where company_id = '${C1}'`)) !== '', `Ungültige Adresse abgelehnt: ${bad.slice(0, 25)}`);
await db.exec(`update company_settings set qr_url = null, website = 'javascript:alert(1)' where company_id = '${C1}'`);
ok((await land(null, 'f', cF))?.url === null, 'Website ohne gültige Adresse: keine Weiterleitung');
await db.exec(`update company_settings set qr_url = 'https://www.firma1.ch/kontakt' where company_id = '${C1}'`);
ok(await land(null, 'f', 'ABCDEFGHJK') === null && await land(null, 'f', 'kurz') === null && await land(null, 'x', cF) === null, 'Unbekannter Code oder unbekannte Art: nichts');
ok(await land(null, 'f', c1b) === null, 'Erneuerter (alter) Code: nichts');
// Kontrollpunkt, Schlüssel, Messstelle
const CP = await one(A, `insert into checkpoints(name, place) values ('Eingang Nord', 'Haupteingang') returning id`);
const cpCode = (await db.query(`select code from checkpoint_codes where checkpoint_id = '${CP.id}'`)).rows[0].code;
ok((await land(null, 'k', cpCode))?.url === 'https://www.firma1.ch/kontakt', 'Kontrollpunkt: Weiterleitung');
const KI = await one(A, `insert into key_items(label) values ('Generalschlüssel Haus A') returning id`);
ok((await land(null, 's', KI.id))?.company === 'Firma 1', 'Schlüssel: Weiterleitung');
ok(await land(null, 's', 'keine-uuid') === null, 'Schlüssel mit ungültiger Nummer: nichts');
ok(!(await db.query(`select has_function_privilege('anon', 'public.qr_target_url(uuid)', 'execute') a`)).rows[0].a
  && (await db.query(`select has_function_privilege('anon', 'public.qr_landing(text, text)', 'execute') a`)).rows[0].a, 'Ohne Anmeldung: nur qr_landing aufrufbar');

console.log(fails ? `\n${fails} FEHLER` : '\nAlle Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
