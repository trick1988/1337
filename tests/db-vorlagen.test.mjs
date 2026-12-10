// Prüft «Vorlagen für Offerten und Rechnungen» (0028_vorlagen.sql) gegen PGlite: Rechte (Zugriff, bearbeiten, löschen),
// Prüfungen (Name, Positionen, Frist, MWST, Gestaltung), eindeutige Namen pro Art, feste Felder beim Ändern, Bilder der Vorlage
// (lesen und löschen wie in 0026), andere Firmen und das abgeschaltete Modul.
// Start: node tests/db-vorlagen.test.mjs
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
  '0023_lizenzpreis.sql', '0024_module_auswahl.sql', '0025_module_sperre.sql', '0026_dateien_sperre.sql', '0027_biozid.sql']) await db.exec(read(f));
await db.exec('grant usage on schema public to service_role;');

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
// A Admin Firma 1 · V Buchhaltung nur sehen · E bearbeiten · D bearbeiten und löschen · X ohne Buchhaltung · B Admin Firma 2
const A = id('a1'), V = id('71'), E = id('e1'), D = id('d1'), X = id('81'), B = id('b1');
const C1 = id('c1'), C2 = id('c2');
await db.exec(`
  insert into auth.users(id,email) values ('${A}','a'),('${V}','v'),('${E}','e'),('${D}','d'),('${X}','x'),('${B}','b');
  insert into companies(id,name,license_count) values ('${C1}','Muster AG',8),('${C2}','Andere GmbH',2);
  insert into company_modules(company_id, module_key) select '${C1}', key from modules;
  insert into company_modules(company_id, module_key) select '${C2}', key from modules;
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${A}','${C1}','admin','Anna Admin','a',true), ('${V}','${C1}','mitarbeiter','Vera Sehen','v',true),
    ('${E}','${C1}','mitarbeiter','Edith Buch','e',true), ('${D}','${C1}','mitarbeiter','Dario Chef','d',true),
    ('${X}','${C1}','mitarbeiter','Xaver Ohne','x',true), ('${B}','${C2}','admin','Bea Andere','b',true);
  insert into permissions(profile_id, module_key, can_edit, can_delete, scope) values
    ('${V}','buchhaltung',false,false,'alle'), ('${E}','buchhaltung',true,false,'alle'), ('${D}','buchhaltung',true,true,'alle'),
    ('${X}','zeiterfassung',false,false,'eigene');
`);

const mig = read('0028_vorlagen.sql');
await db.exec(mig);
await db.exec(mig);
ok(true, 'Migration 0028 läuft ohne Fehler (auch zweimal)');

async function as(uid, q) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const err = async (uid, q) => { try { await as(uid, q); return ''; } catch (e) { return e.message; } };
const one = async (uid, q) => (await as(uid, q)).rows[0];
const n = async (uid) => Number((await one(uid, `select count(*)::int c from doc_templates`)).c);
const L = (txt = 'Kontrolle', qty = 1, price = 120) => `{"text":"${txt}","qty":${qty},"unit":"Stk.","price":${price}}`;

// ---------- Anlegen ----------
const R1 = await one(E, `insert into doc_templates(kind, name, title, lines, notes, due_days) values
  ('rechnung', '  Monatliche Kontrolle ', '  Kontrolle Januar ', '[${L()},${L('Anfahrt', 1, 35)}]', '  ', 10) returning *`);
ok(R1.name === 'Monatliche Kontrolle' && R1.title === 'Kontrolle Januar' && R1.notes === null, 'Name und Titel ohne Leerzeichen, leere Bemerkung wird leer');
ok(R1.company_id === C1 && R1.created_by === E && R1.vat_rate === null && R1.due_days === 10, 'Firma und erstellende Person gesetzt, MWST leer = Standard');
ok((await err(E, `insert into doc_templates(kind, name, lines) values ('rechnung', 'monatliche kontrolle', '[${L()}]')`)).includes('doc_templates_name_uq'), 'Gleicher Name derselben Art nicht doppelt (ohne Rücksicht auf Gross- und Kleinschreibung)');
const O1 = await one(E, `insert into doc_templates(kind, name, lines) values ('offerte', 'Monatliche Kontrolle', '[${L()}]') returning *`);
ok(!!O1?.id, 'Gleicher Name als Offerte erlaubt (andere Art)');
ok((await err(V, `insert into doc_templates(kind, name, lines) values ('rechnung', 'Sehen', '[${L()}]')`)).length > 0, 'Nur sehen: keine neue Vorlage');
ok((await err(X, `insert into doc_templates(kind, name, lines) values ('rechnung', 'Ohne', '[${L()}]')`)).length > 0, 'Ohne Buchhaltung: keine neue Vorlage');
ok((await err(E, `insert into doc_templates(kind, name, lines) values ('mahnung', 'Falsch', '[]')`)).length > 0, 'Nur Offerten und Rechnungen');

// ---------- Prüfungen ----------
ok((await err(E, `insert into doc_templates(kind, name, lines) values ('rechnung', '   ', '[]')`)).includes('Namen für die Vorlage'), 'Name fehlt');
ok((await err(E, `insert into doc_templates(kind, name, lines) values ('rechnung', '${'x'.repeat(81)}', '[]')`)).includes('höchstens 80'), 'Name zu lang');
ok((await err(E, `insert into doc_templates(kind, name, lines) values ('rechnung', 'Frist', '[]') returning id`)) === '', 'Vorlage ohne Positionen ist in der Datenbank erlaubt (die App verlangt mindestens eine)');
ok((await err(E, `insert into doc_templates(kind, name, lines) values ('rechnung', 'Kein Array', '{"a":1}')`)).includes('Ungültige Positionen'), 'Positionen müssen eine Liste sein');
ok((await err(E, `insert into doc_templates(kind, name, lines) values ('rechnung', 'Text fehlt', '[{"qty":1,"price":1,"unit":"Stk."}]')`)).includes('Ungültige Position'), 'Position ohne Text abgelehnt');
ok((await err(E, `insert into doc_templates(kind, name, lines) values ('rechnung', 'Preis Text', '[{"text":"a","qty":1,"price":"zehn","unit":"Stk."}]')`)).includes('Ungültige Position'), 'Preis muss eine Zahl sein');
ok((await err(E, `insert into doc_templates(kind, name, lines, due_days) values ('rechnung', 'Frist lang', '[${L()}]', 400)`)).includes('Frist'), 'Frist höchstens 365 Tage');
ok((await err(E, `insert into doc_templates(kind, name, lines, vat_rate) values ('rechnung', 'MWST', '[${L()}]', 31)`)).includes('MWST'), 'MWST-Satz 0 bis 30 %');
const many = Array.from({ length: 201 }, () => L()).join(',');
ok((await err(E, `insert into doc_templates(kind, name, lines) values ('rechnung', 'Viele', '[${many}]')`)).includes('200 Positionen'), 'Höchstens 200 Positionen');

// ---------- Gestaltung (wie Offerten, 0012) ----------
const lay = (img) => `{"pages":[{"id":"p1","sections":[{"id":"s1","kind":"text","title":"Ausgangslage","text":"Befall im Lager","images":[{"path":"${img}","w":800,"h":600}]},{"id":"t1","kind":"total"}]}]}`;
const O2 = await one(E, `insert into doc_templates(kind, name, lines, layout) values ('offerte', 'Taubenabwehr', '[${L('Netz', 1, 900).replace('}', ',"sec":"s1"}')}]', '${lay(C1 + '/shared/tpl-bild.jpg')}') returning *`);
ok(O2.layout?.pages?.length === 1, 'Offerte mit Gestaltung und Bild gespeichert');
ok((await err(E, `insert into doc_templates(kind, name, lines, layout) values ('rechnung', 'Rechnung gestaltet', '[]', '${lay(C1 + '/shared/a.jpg')}')`)).includes('Nur Offerten'), 'Rechnungen lassen sich nicht gestalten');
ok((await err(E, `insert into doc_templates(kind, name, lines, layout) values ('offerte', 'Fremdbild', '[]', '${lay(C2 + '/shared/a.jpg')}')`)).includes('Ungültiges Bild'), 'Bild nur aus dem eigenen Firmenordner');
ok((await err(E, `insert into doc_templates(kind, name, lines, layout) values ('offerte', 'Ohne Total', '[]', '{"pages":[{"id":"p","sections":[]}]}')`)).includes('Positionen und Total'), 'Block «Positionen und Total» muss vorhanden sein');

// ---------- Lesen ----------
ok(await n(V) === 4 && await n(E) === 4 && await n(A) === 4, 'Alle mit Buchhaltung sehen die Vorlagen der Firma');
ok(await n(X) === 0 && await n(B) === 0, 'Ohne Buchhaltung und andere Firmen sehen keine');

// ---------- Ändern ----------
await as(E, `update doc_templates set name = ' Kontrolle monatlich ', kind = 'offerte', company_id = '${C2}', created_by = '${A}', lines = '[${L('Kontrolle', 2, 110)}]' where id = '${R1.id}'`);
const R1b = (await db.query(`select * from doc_templates where id = '${R1.id}'`)).rows[0];
ok(R1b.name === 'Kontrolle monatlich' && R1b.lines[0].qty === 2, 'Mit «bearbeiten» Name und Positionen ändern');
ok(R1b.kind === 'rechnung' && R1b.company_id === C1 && R1b.created_by === E, 'Art, Firma und erstellende Person bleiben');
ok(new Date(R1b.updated_at) >= new Date(R1.updated_at), 'Änderungszeit nachgeführt');
ok((await as(V, `update doc_templates set name = 'Gehackt' where id = '${R1.id}'`)).affectedRows === 0, 'Nur sehen: nicht ändern');
ok((await as(B, `update doc_templates set name = 'Fremd' where id = '${R1.id}'`)).affectedRows === 0, 'Andere Firma: nicht ändern');
ok((await err(E, `update doc_templates set name = 'Taubenabwehr' where id = '${O1.id}'`)).includes('doc_templates_name_uq'), 'Umbenennen auf einen vergebenen Namen abgelehnt');

// ---------- Bilder der Vorlage ----------
const img = C1 + '/shared/tpl-bild.jpg';
await db.exec(`insert into storage.objects(bucket_id, name, owner_id, created_at) values ('files', '${img}', '${A}', now() - interval '3 days')`);
ok(Number((await one(V, `select count(*)::int c from storage.objects where name = '${img}'`)).c) === 1, 'Bild der Vorlage: lesbar mit Buchhaltung');
ok(Number((await one(X, `select count(*)::int c from storage.objects where name = '${img}'`)).c) === 0, 'Bild der Vorlage: ohne Buchhaltung nicht lesbar');
ok((await as(D, `delete from storage.objects where name = '${img}'`)).affectedRows === 0, 'Bild einer bestehenden Vorlage lässt sich nicht einzeln löschen');

// ---------- Löschen ----------
ok((await as(V, `delete from doc_templates where id = '${R1.id}'`)).affectedRows === 0, 'Nur sehen: nicht löschen');
const R2 = await one(A, `insert into doc_templates(kind, name, lines) values ('rechnung', 'Vom Admin', '[${L()}]') returning *`);
ok((await as(E, `delete from doc_templates where id = '${R2.id}'`)).affectedRows === 0, 'Mit «bearbeiten» Vorlagen anderer nicht löschen');
ok((await as(E, `delete from doc_templates where id = '${R1.id}'`)).affectedRows === 1, 'Mit «bearbeiten» eigene Vorlage löschen');
ok((await as(D, `delete from doc_templates where id = '${O2.id}'`)).affectedRows === 1, 'Mit «löschen» auch Vorlagen anderer löschen');
ok((await as(D, `delete from storage.objects where name = '${img}'`)).affectedRows === 1, 'Nach dem Löschen der Vorlage: Bild lässt sich aufräumen');
ok((await as(B, `delete from doc_templates where id = '${R2.id}'`)).affectedRows === 0, 'Andere Firma: nicht löschen');

// ---------- Modul abgeschaltet ----------
await db.exec(`delete from company_modules where company_id = '${C1}' and module_key = 'buchhaltung'`);
ok(await n(A) === 0, 'Buchhaltung abgeschaltet: auch der Admin sieht keine Vorlagen');
ok((await err(A, `insert into doc_templates(kind, name, lines) values ('rechnung', 'Gesperrt', '[${L()}]')`)).length > 0, 'Buchhaltung abgeschaltet: keine neue Vorlage');

console.log(fails ? `\n${fails} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
