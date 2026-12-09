// Prüft «Biozid-Nachweis und Fachbewilligungen» (0027_biozid.sql) gegen PGlite: Das Modul bekommen nur Firmen mit allen Modulen;
// Mittel, Einsätze und Bewilligungen mit Rechten (Zugriff, bearbeiten, löschen), festgehaltene Angaben, automatische Lagerbuchung,
// gelöschte Mittel, Kunden und Lagerartikel, Dateien (Sicherheitsdatenblatt, Bewilligung) und das abgeschaltete Modul.
// Start: node tests/db-biozid.test.mjs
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
  create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text);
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
  '0023_lizenzpreis.sql', '0024_module_auswahl.sql', '0025_module_sperre.sql', '0026_dateien_sperre.sql']) await db.exec(read(f));
await db.exec('grant usage on schema public to service_role;');

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
// S Superadmin · A Admin Firma 1 · T Techniker (Zugriff) · T2 Technikerin (Zugriff) · E Disponentin (bearbeiten) · D (bearbeiten, löschen)
// X ohne das Modul · B Admin Firma 2 (nur Zeiterfassung) · Z Admin Firma 3 (alle Module ausser Maschinen)
const S = id('99'), A = id('a1'), T = id('71'), T2 = id('72'), E = id('e1'), D = id('d1'), X = id('81'), B = id('b1'), Z = id('f1');
const C1 = id('c1'), C2 = id('c2'), C3 = id('c3');
const K = id('41'), K2 = id('42'), KB = id('49'), S1 = id('51'), S2 = id('52'), J = id('61');
await db.exec(`
  insert into auth.users(id,email) values ('${S}','s'),('${A}','a'),('${T}','t'),('${T2}','t2'),('${E}','e'),('${D}','d'),('${X}','x'),('${B}','b'),('${Z}','z');
  insert into companies(id,name,license_count) values ('${C1}','Muster Schädlingsbekämpfung AG',8),('${C2}','Nur Zeit GmbH',2),('${C3}','Fast alles AG',2);
  insert into company_modules(company_id, module_key) select '${C1}', key from modules;
  insert into company_modules(company_id, module_key) values ('${C2}', 'zeiterfassung');
  insert into company_modules(company_id, module_key) select '${C3}', key from modules where key <> 'maschinen';
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${S}',null,'superadmin','Sepp Super','s',true), ('${A}','${C1}','admin','Anna Admin','a',true),
    ('${T}','${C1}','mitarbeiter','Toni Technik','t',true), ('${T2}','${C1}','mitarbeiter','Tina Zwei','t2',true),
    ('${E}','${C1}','mitarbeiter','Edith Dispo','e',true), ('${D}','${C1}','mitarbeiter','Dario Chef','d',true),
    ('${X}','${C1}','mitarbeiter','Xaver Ohne','x',true), ('${B}','${C2}','admin','Bea Zeit','b',true), ('${Z}','${C3}','admin','Zora Fast','z',true);
  insert into customers(id, company_id, name) values ('${K}', '${C1}', 'Bäckerei Muster AG'), ('${K2}', '${C1}', 'Hotel Beispiel'), ('${KB}', '${C2}', 'Fremdkunde');
  insert into sites(id, company_id, customer_id, name, street, zip, city) values
    ('${S1}', '${C1}', '${K}', 'Produktion', 'Marktgasse 12', '8400', 'Winterthur'), ('${S2}', '${C1}', '${K2}', 'Hauptgebäude', 'Seestrasse 88', '8002', 'Zürich');
`);
await db.exec(`insert into jobs(id, company_id, title, customer_id, site_id, date, start_time, end_time, assignee_id)
  values ('${J}', '${C1}', 'Kontrolle Mäuse', '${K}', '${S1}', current_date, '08:00', '09:00', '${T}')`);

const mig = read('0027_biozid.sql');
await db.exec(mig);
ok(true, 'Migration 0027 läuft ohne Fehler');
const mods = async (c) => (await db.query(`select module_key from company_modules where company_id = '${c}'`)).rows.map((r) => r.module_key);
ok((await db.query(`select sort, label from modules where key = 'biozid'`)).rows[0]?.label === 'Biozid-Nachweis', 'Neues Modul «Biozid-Nachweis» ist eingetragen');
ok((await mods(C1)).includes('biozid'), 'Firma mit allen Modulen bekommt das neue Modul');
ok(!(await mods(C2)).includes('biozid') && (await mods(C2)).length === 1, 'Abo nur mit Zeiterfassung bekommt es nicht');
ok(!(await mods(C3)).includes('biozid'), 'Firma mit einzelnen Modulen (ohne Maschinen) bekommt es nicht');
await db.exec(`delete from company_modules where company_id = '${C1}' and module_key = 'biozid'`);
await db.exec(mig);
ok(!(await mods(C1)).includes('biozid'), 'Zweiter Lauf: schaltet ein vom Superadmin abgeschaltetes Modul nicht wieder ein');
await db.exec(`insert into company_modules(company_id, module_key) values ('${C1}', 'biozid')`);

const perms = `insert into permissions(profile_id, module_key, can_edit, can_delete, scope) values
  ('${T}','biozid',false,false,'alle'), ('${T2}','biozid',false,false,'alle'), ('${E}','biozid',true,false,'alle'), ('${D}','biozid',true,true,'alle'),
  ('${T}','lager',false,false,'alle'), ('${X}','zeiterfassung',false,false,'eigene') on conflict do nothing`;
await db.exec(perms);

async function as(uid, q) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const err = async (uid, q) => { try { await as(uid, q); return ''; } catch (e) { return e.message; } };
const one = async (uid, q) => (await as(uid, q)).rows[0];
const n = async (uid, t) => Number((await one(uid, `select count(*)::int c from ${t}`)).c);
const stock = async (it) => Number((await db.query(`select qty from stock_items where id = '${it}'`)).rows[0].qty);

await db.exec(`insert into permissions(profile_id, module_key, can_edit, can_delete, scope) values ('${T2}','zeiterfassung',false,false,'eigene') on conflict do nothing`);
ok(await n(T2, 'customers') === 2 && await n(T2, 'sites') === 2 && await n(X, 'customers') === 0, 'Mit dem Modul Kunden und Einsatzorte lesen (zum Auswählen), ohne nicht');

// ---------- Mittel ----------
const IT = id('91'), ITB = id('92');
await db.exec(`insert into stock_items(id, company_id, name, unit, qty) values ('${IT}', '${C1}', 'Köderpaste 10 kg', 'kg', 10), ('${ITB}', '${C2}', 'Fremd', 'Stk.', 5)`);
const M1 = await one(A, `insert into biocides(name, approval_no, active_substance, product_type, unit, stock_item_id)
  values ('  Rodentizid Paste ', ' chzb1234 ', 'Difenacoum 0.005 %', 'PT14 Rodentizide', 'g', '${IT}') returning *`);
ok(M1.name === 'Rodentizid Paste' && M1.approval_no === 'CHZB1234', 'Mittel: Name ohne Leerzeichen, Zulassungsnummer in Grossbuchstaben');
ok(M1.unit === 'kg', 'Mit Lagerartikel verknüpft: Einheit wie im Lager');
ok((await err(A, `insert into biocides(name) values ('rodentizid paste')`)).length > 0, 'Gleiches Mittel nicht doppelt (ohne Rücksicht auf Gross- und Kleinschreibung)');
ok((await err(A, `insert into biocides(name, stock_item_id) values ('Fremd verknüpft', '${ITB}')`)).includes('Lagerartikel nicht gefunden'), 'Lagerartikel einer anderen Firma lässt sich nicht verknüpfen');
ok((await err(A, `insert into biocides(name, sds_path) values ('Gel X', '${C2}/shared/sdb.pdf')`)).includes('Ungültige Datei'), 'Sicherheitsdatenblatt nur aus dem eigenen Firmenordner');
ok((await err(T, `insert into biocides(name) values ('Darf nicht')`)).length > 0, 'Mit Zugriff ohne «bearbeiten» kein neues Mittel');
const M2 = await one(E, `insert into biocides(name, approval_no, unit, sds_path, sds_name, sds_date) values ('Insektizid Gel', 'CHZN5678', 'g',
  '${C1}/shared/sdb-gel.pdf', 'sdb-gel.pdf', current_date - 30) returning *`);
ok(!!M2?.id && M2.unit === 'g', 'Mit «bearbeiten» ein Mittel mit Sicherheitsdatenblatt erfassen');
ok(await n(T, 'biocides') === 2 && await n(X, 'biocides') === 0 && await n(B, 'biocides') === 0, 'Mittel sehen nur Personen der Firma mit dem Modul');
ok((await as(T, `update biocides set name = 'Neu' where id = '${M1.id}'`)).affectedRows === 0, 'Ohne «bearbeiten» Mittel nicht ändern');

// ---------- Einsätze ----------
const U1 = await one(T, `insert into biocide_uses(biocide_id, qty, job_id, location, pest, method) values ('${M1.id}', 1, '${J}', ' Lager, Köderstation 3 ', 'Hausmaus', 'Köderstation') returning *`);
ok(U1.customer_id === K && U1.site_id === S1, 'Einsatz zum Auftrag: Kunde und Einsatzort aus dem Auftrag');
ok(U1.product === 'Rodentizid Paste' && U1.approval_no === 'CHZB1234' && U1.active_substance === 'Difenacoum 0.005 %' && U1.unit === 'kg', 'Mittel, Zulassung, Wirkstoff und Einheit festgehalten');
ok(U1.place === 'Bäckerei Muster AG, Produktion, Marktgasse 12, 8400 Winterthur', `Ort festgehalten (${U1.place})`);
ok(U1.profile_id === T && U1.applicator === 'Toni Technik' && U1.created_by === T, 'Anwender ist die erfassende Person');
ok(U1.location === 'Lager, Köderstation 3', 'Einsatzstelle ohne Leerzeichen am Rand');
ok(await stock(IT) === 9, 'Verknüpfter Lagerartikel: Menge automatisch ausgebucht (10 → 9 kg)');
const mv = (await db.query(`select * from stock_moves where id = '${U1.stock_move_id}'`)).rows[0];
ok(mv && Number(mv.qty) === -1 && mv.job_id === J && mv.note === 'Biozid-Nachweis: Lager, Köderstation 3', 'Lagerbuchung mit Auftrag und Einsatzstelle');

ok((await err(T, `insert into biocide_uses(biocide_id, qty, customer_id, profile_id) values ('${M2.id}', 5, '${K}', '${E}')`)).length > 0, 'Ohne «bearbeiten» nur eigene Einsätze erfassen');
const U2 = await one(E, `insert into biocide_uses(biocide_id, qty, customer_id, site_id, profile_id, date) values ('${M2.id}', 12.5, '${K2}', '${S2}', '${T}', current_date - 3) returning *`);
ok(U2.profile_id === T && U2.applicator === 'Toni Technik' && U2.created_by === E && U2.stock_move_id === null, 'Mit «bearbeiten» für andere erfassen; ohne Lagerartikel keine Buchung');
ok((await err(T, `insert into biocide_uses(qty, customer_id) values (1, '${K}')`)).includes('Bitte ein Mittel wählen'), 'Ohne Mittel kein Einsatz');
ok((await err(T, `insert into biocide_uses(biocide_id, qty) values ('${M2.id}', 1)`)).includes('Kunden oder die Einsatzstelle'), 'Ohne Kunde und Einsatzstelle kein Einsatz');
const own = await one(T, `insert into biocide_uses(biocide_id, qty, location) values ('${M2.id}', 2, 'Eigenes Lager Werkhof') returning *`);
ok(!!own?.id && own.customer_id === null && own.place === null, 'Einsatz ohne Kunden mit Einsatzstelle (z. B. im eigenen Betrieb)');
ok((await err(T, `insert into biocide_uses(biocide_id, qty, customer_id, site_id) values ('${M2.id}', 1, '${K}', '${S2}')`)).includes('gehört nicht zu diesem Kunden'), 'Einsatzort eines anderen Kunden abgelehnt');
ok((await err(T, `insert into biocide_uses(biocide_id, qty, customer_id) values ('${M2.id}', 1, '${KB}')`)).includes('Kunde nicht gefunden'), 'Kunde einer anderen Firma abgelehnt');
ok((await err(T, `insert into biocide_uses(biocide_id, qty, customer_id) values ('${M2.id}', 0, '${K}')`)).length > 0, 'Menge muss grösser als 0 sein');
ok((await err(T, `insert into biocide_uses(biocide_id, qty, customer_id, date) values ('${M2.id}', 1, '${K}', current_date + 5)`)).includes('Datum'), 'Datum in der Zukunft abgelehnt');
ok((await err(E, `insert into biocide_uses(biocide_id, qty, customer_id, profile_id) values ('${M2.id}', 1, '${K}', '${B}')`)).includes('gehört nicht zur Firma'), 'Anwender/in einer anderen Firma abgelehnt');

ok(await n(T2, 'biocide_uses') === 3 && await n(X, 'biocide_uses') === 0 && await n(B, 'biocide_uses') === 0, 'Einsätze sieht die ganze Firma mit dem Modul, sonst niemand');
ok((await as(T, `update biocide_uses set qty = 5 where id = '${U1.id}'`)).affectedRows === 0, 'Ohne «bearbeiten» Einsätze nicht ändern');
await as(E, `update biocide_uses set qty = 3, product = 'Geschummelt', applicator = 'Jemand', created_by = '${E}', stock_move_id = null where id = '${U1.id}'`);
const U1b = await one(A, `select * from biocide_uses where id = '${U1.id}'`);
ok(Number(U1b.qty) === 3 && await stock(IT) === 7, 'Menge geändert: Lager korrigiert (9 → 7 kg)');
ok(U1b.product === 'Rodentizid Paste' && U1b.applicator === 'Toni Technik' && U1b.created_by === T && U1b.stock_move_id !== null, 'Festgehaltene Angaben und Verweise lassen sich nicht von Hand ändern');
await as(E, `update biocide_uses set location = 'Küche' where id = '${U1.id}'`);
ok(await stock(IT) === 7, 'Nur Einsatzstelle geändert: keine neue Lagerbuchung');

// Löschen: eigene am selben Tag, sonst mit «löschen»
ok((await as(T, `delete from biocide_uses where id = '${U2.id}'`)).affectedRows === 0, 'Einsatz, den jemand anders erfasst hat, löscht man ohne «löschen» nicht');
const U3 = await one(T, `insert into biocide_uses(biocide_id, qty, customer_id) values ('${M1.id}', 2, '${K}') returning *`);
ok(await stock(IT) === 5, 'Zweiter Einsatz: 7 → 5 kg');
ok((await as(T, `delete from biocide_uses where id = '${U3.id}'`)).affectedRows === 1 && await stock(IT) === 7, 'Eigener Einsatz am selben Tag gelöscht: Menge zurück im Lager (5 → 7 kg)');
await db.exec(`alter table biocide_uses disable trigger biocide_uses_guard; update biocide_uses set created_at = now() - interval '2 days' where id = '${own.id}'; alter table biocide_uses enable trigger biocide_uses_guard;`);
ok((await as(T, `delete from biocide_uses where id = '${own.id}'`)).affectedRows === 0, 'Eigener Einsatz von vorgestern: nur mit «löschen»');
ok((await as(D, `delete from biocide_uses where id = '${own.id}'`)).affectedRows === 1, 'Mit «löschen» auch ältere Einsätze');

// Ohne Modul «Lager»: keine Buchung
await as(S, `select public.set_company_modules('${C1}', array(select key from modules where key <> 'lager'))`);
const U4 = await one(T, `insert into biocide_uses(biocide_id, qty, customer_id) values ('${M1.id}', 1, '${K}') returning *`);
ok(U4.stock_move_id === null && await stock(IT) === 7, 'Firma ohne Lager: Einsatz ohne Lagerbuchung');
await as(S, `select public.set_company_modules('${C1}', array(select key from modules))`);
await db.exec(perms);

// Gelöschte Datensätze: der Nachweis bleibt
ok((await err(A, `delete from biocides where id = '${M2.id}'`)) === '', 'Mittel löschen geht (Admin)');
const U2b = await one(A, `select * from biocide_uses where id = '${U2.id}'`);
ok(U2b.biocide_id === null && U2b.product === 'Insektizid Gel' && U2b.approval_no === 'CHZN5678' && Number(U2b.qty) === 12.5, 'Mittel gelöscht: Name, Zulassung und Menge bleiben im Nachweis');
ok((await err(A, `delete from stock_items where id = '${IT}'`)) === '', 'Lagerartikel mit Buchungen aus dem Nachweis lässt sich löschen');
ok((await one(A, `select stock_move_id from biocide_uses where id = '${U1.id}'`)).stock_move_id === null, 'Verweis auf die gelöschte Buchung ist leer');
ok((await err(A, `delete from customers where id = '${K2}'`)) === '', 'Kunde mit Einsätzen lässt sich löschen');
const U2c = await one(A, `select * from biocide_uses where id = '${U2.id}'`);
ok(U2c.customer_id === null && U2c.site_id === null && U2c.place === 'Hotel Beispiel, Hauptgebäude, Seestrasse 88, 8002 Zürich', 'Kunde gelöscht: Ort bleibt im Nachweis');
ok((await err(A, `delete from biocide_uses where id = '${U1.id}'`)) === '', 'Einsatz löschen, dessen Lagerbuchung schon weg ist');
ok((await err(A, `select public.biocide_book('${C1}', '${M1.id}', 1, null, 'x', null)`)).length > 0, 'Lagerbuchung lässt sich nicht direkt aufrufen');

// ---------- Fachbewilligungen ----------
const Q1 = await one(T, `insert into qualifications(kind, title, number, issued_on, valid_until) values ('fachbewilligung', ' Fachbewilligung Schädlingsbekämpfung ', ' FB-123 ', '2022-03-01', current_date + 20) returning *`);
ok(Q1.profile_id === T && Q1.title === 'Fachbewilligung Schädlingsbekämpfung' && Q1.number === 'FB-123', 'Eigene Fachbewilligung erfassen');
ok((await err(T, `insert into qualifications(profile_id, title) values ('${T2}', 'Fremd')`)).length > 0, 'Ohne «bearbeiten» nur eigene Bewilligungen');
const Q2 = await one(E, `insert into qualifications(profile_id, kind, title, valid_until, file_path, file_name) values ('${T2}', 'schulung', 'Weiterbildung Rodentizide', current_date - 1, '${C1}/shared/kurs.pdf', 'kurs.pdf') returning *`);
ok(Q2?.profile_id === T2, 'Mit «bearbeiten» Bewilligungen anderer erfassen');
ok((await err(E, `insert into qualifications(profile_id, title) values ('${B}', 'Fremd')`)).includes('gehört nicht zur Firma'), 'Person einer anderen Firma abgelehnt');
ok((await err(T, `insert into qualifications(title, issued_on, valid_until) values ('Falsch', '2025-05-01', '2025-01-01')`)).length > 0, 'Ablauf vor der Ausstellung abgelehnt');
ok((await err(T, `insert into qualifications(title, kind) values ('Falsch', 'diplom')`)).length > 0, 'Unbekannte Art abgelehnt');
ok((await err(E, `insert into qualifications(profile_id, title, file_path) values ('${T}', 'Fremde Datei', '${C2}/shared/x.pdf')`)).includes('Ungültige Datei'), 'Datei nur aus dem eigenen Firmenordner');
ok(await n(T, 'qualifications') === 1 && await n(T2, 'qualifications') === 1, 'Mit Zugriff sieht man nur die eigenen Bewilligungen');
ok(await n(E, 'qualifications') === 2 && await n(A, 'qualifications') === 2 && await n(X, 'qualifications') === 0 && await n(B, 'qualifications') === 0, 'Mit «bearbeiten» und als Admin alle der Firma, sonst keine');
await as(T, `update qualifications set profile_id = '${T2}', valid_until = current_date + 400 where id = '${Q1.id}'`);
const Q1b = await one(A, `select * from qualifications where id = '${Q1.id}'`);
ok(Q1b.profile_id === T && Q1b.valid_until > Q1.valid_until, 'Eigene Bewilligung verlängern; die Person bleibt');
ok((await as(T, `delete from qualifications where id = '${Q2.id}'`)).affectedRows === 0, 'Fremde Bewilligung ohne «löschen» nicht löschen');
ok((await as(E, `delete from qualifications where id = '${Q2.id}'`)).affectedRows === 0, '«bearbeiten» allein löscht keine fremde Bewilligung');

// ---------- Dateien (0026 mit den neuen Spalten) ----------
await db.exec(`insert into storage.objects(bucket_id, name, owner_id, created_at) values
  ('files', '${C1}/shared/sdb-rodent.pdf', '${A}', now() - interval '30 days'), ('files', '${C1}/shared/kurs.pdf', '${E}', now() - interval '30 days')`);
await as(A, `update biocides set sds_path = '${C1}/shared/sdb-rodent.pdf', sds_name = 'sdb-rodent.pdf' where id = '${M1.id}'`);
const sees = async (uid, f) => (await as(uid, `select name from storage.objects where name = '${C1}/shared/${f}'`)).rows.length === 1;
ok(await sees(T, 'sdb-rodent.pdf') && !(await sees(X, 'sdb-rodent.pdf')), 'Sicherheitsdatenblatt: sichtbar mit dem Modul, sonst nicht');
ok(await sees(T2, 'kurs.pdf') && await sees(E, 'kurs.pdf') && !(await sees(T, 'kurs.pdf')), 'Datei einer Bewilligung: die Person selbst und «bearbeiten», nicht die Kollegen');
ok((await as(A, `delete from storage.objects where name = '${C1}/shared/kurs.pdf'`)).affectedRows === 0, 'Datei mit Datensatz löscht man nur über den Datensatz');

// ---------- Modul abgeschaltet: auch für den Admin gesperrt ----------
await as(S, `select public.set_company_modules('${C1}', array(select key from modules where key <> 'biozid'))`);
ok(await n(A, 'biocides') === 0 && await n(A, 'biocide_uses') === 0 && await n(A, 'qualifications') === 0, 'Modul abgeschaltet: Admin sieht keine Mittel, Einsätze und Bewilligungen');
ok((await err(A, `insert into biocides(name) values ('Neu')`)).length > 0, 'Modul abgeschaltet: Admin erfasst nichts');
ok(!(await sees(A, 'sdb-rodent.pdf')), 'Modul abgeschaltet: Sicherheitsdatenblatt gesperrt');
ok((await db.query(`select count(*)::int c from biocide_uses`)).rows[0].c === 2, 'Daten bleiben gespeichert');
await as(S, `select public.set_company_modules('${C1}', array(select key from modules))`);
ok(await n(A, 'biocides') === 1 && await n(A, 'biocide_uses') === 2, 'Wieder eingeschaltet: alles wieder da');

// Gelöschte Person: Name bleibt im Nachweis (Anwender und Erfasser werden leer, ohne Fehler)
ok(await db.query(`delete from profiles where id in ('${T}', '${E}')`).then((r) => r.affectedRows === 2, (e) => (console.log(e.message), false)), 'Personen mit Einsätzen und Bewilligungen lassen sich löschen');
const U2d = (await db.query(`select * from biocide_uses where id = '${U2.id}'`)).rows[0];
ok(U2d.profile_id === null && U2d.created_by === null && U2d.applicator === 'Toni Technik', 'Person gelöscht: Name des Anwenders bleibt im Nachweis');

// ---------- Statische Prüfungen ----------
const pols = (await db.query(`select tablename t, policyname p, coalesce(qual, '') || coalesce(with_check, '') q from pg_policies where tablename in ('biocides', 'biocide_uses', 'qualifications')`)).rows;
ok(pols.length === 12 && pols.every((r) => /has_module/.test(r.q)), `Alle ${pols.length} Regeln der neuen Tabellen verlangen das Modul`);
const src = (await db.query(`select prosrc from pg_proc where proname = 'file_in_use'`)).rows[0].prosrc + (await db.query(`select prosrc from pg_proc where proname = 'file_visible'`)).rows[0].prosrc;
const cols = (await db.query(`select table_name t, column_name c from information_schema.columns where table_schema = 'public'
  and (column_name ~ '(^|_)path$' or column_name in ('photos', 'layout'))`)).rows;
const missing = cols.filter(({ t, c }) => (src.match(new RegExp(`\\b${t} x where[^)]*x\\.${c}\\b`, 'g')) ?? []).length < 2).map(({ t, c }) => `${t}.${c}`);
ok(cols.length >= 14 && missing.length === 0, `Alle ${cols.length} Spalten mit Dateipfaden stehen in file_visible und file_in_use` + (missing.length ? ' – fehlt: ' + missing.join(', ') : ''));

console.log(fails ? `\n${fails} FEHLER` : '\nAlle Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
