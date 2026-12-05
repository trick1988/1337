// Prüft «Offerte frei gestalten» (0012_offerte_gestalten.sql) gegen PGlite: Spalte invoices.layout, Prüfung der Gestaltung
// (nur Offerten, Seiten, Abschnitte, Block «Positionen und Total», Bilder nur aus dem eigenen Firmenordner, Grenzen),
// wer gestalten darf (Buchhaltung bearbeiten), Status ändern ohne neue Prüfung, Rapport-Rechnung unverändert.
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
  -- Supabase Vault nachgebaut (gleiche Funktionen wie supabase_vault 0.3): Logins haben keinen Zugriff auf das Schema
  create schema vault;
  create table vault.secrets(id uuid primary key default gen_random_uuid(), name text unique, description text, secret text, updated_at timestamptz default now());
  create function vault.create_secret(new_secret text, new_name text default null, new_description text default '', new_key_id uuid default null) returns uuid
    language plpgsql as $$ declare i uuid; begin insert into vault.secrets(secret, name, description) values (new_secret, new_name, new_description) returning id into i; return i; end $$;
  create function vault.update_secret(secret_id uuid, new_secret text default null, new_name text default null, new_description text default null, new_key_id uuid default null) returns void
    language sql as $$ update vault.secrets set secret = coalesce(new_secret, secret), updated_at = now() where id = secret_id $$;
  create view vault.decrypted_secrets as select id, name, secret as decrypted_secret from vault.secrets;
  revoke all on schema vault from public;
`);
for (const f of ['0001_grundgeruest.sql', '0002_module.sql', '0003_personalplanung.sql', '0004_firmenlogo.sql', '0005_karte_takt.sql', '0006_team.sql', '0007_monitoring_artikel_fotos.sql', '0008_loehne_lager.sql', '0009_fahrzeug_belege.sql', '0010_pauschalen.sql', '0011_mailversand.sql']) await db.exec(read(f));
await db.exec('grant usage on schema public to service_role;');

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
const A = id('a1'), B = id('e3'), R = id('e5'), T = id('e1'), X = id('91'), C1 = id('c1'), C2 = id('c2'), INV = id('71'), INV2 = id('72');
await db.exec(`
  insert into auth.users(id,email) values ('${A}','a'),('${B}','b'),('${R}','r'),('${T}','t'),('${X}','x');
  insert into companies(id,name,license_count) values ('${C1}','Firma 1',50),('${C2}','Firma 2',5);
  insert into company_modules(company_id,module_key) select c, key from modules, unnest(array['${C1}','${C2}']::uuid[]) c;
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${A}','${C1}','admin','Admin','a',true), ('${B}','${C1}','mitarbeiter','Buchhaltung','b',true), ('${R}','${C1}','mitarbeiter','Nur lesen','r',true),
    ('${T}','${C1}','mitarbeiter','Techniker','t',true), ('${X}','${C2}','admin','Fremd','x',true);
  insert into permissions(profile_id,module_key,can_edit) values ('${B}','buchhaltung',true), ('${R}','buchhaltung',false), ('${T}','einsatzplanung',false);
  insert into company_settings(company_id,email) values ('${C1}','info@firma1.ch'), ('${C2}','info@firma2.ch');
  insert into invoices(id,company_id,kind,number) values ('${INV}','${C1}','rechnung','R-1'), ('${INV2}','${C2}','rechnung','R-1');
`);
await db.exec(read('0012_offerte_gestalten.sql'));
await db.exec(read('0012_offerte_gestalten.sql'));
ok(true, 'Migration 0012 läuft ohne Fehler, auch zweimal');
async function as(uid, q, role = 'authenticated') {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const rows = async (uid, q) => (await as(uid, q)).rows;
const one = async (uid, q) => (await rows(uid, q))[0];
async function denied(uid, q, m, re, role) {
  try { const r = await as(uid, q, role); ok(r.affectedRows === 0 && !re, m + ' (keine Zeile betroffen)'); }
  catch (e) { ok(!re || re.test(e.message), m + ': ' + e.message.slice(0, 100)); }
}
const q1 = async (q) => (await db.query(q)).rows[0];


const OF = id('81');
await db.exec(`insert into invoices(id,company_id,kind,number,lines) values ('${OF}','${C1}','offerte','O-1','[{"text":"Anfahrt","qty":1,"unit":"Pauschal","price":45}]')`);
const img = (p, w = 1600, h = 1200) => ({ path: p, w, h });
const sec = (id, x = {}) => ({ id, kind: 'text', title: 'Abschnitt ' + id, ...x });
const T0 = { id: 'tot', kind: 'total' };
const lay = (pages) => JSON.stringify({ pages: pages.map((sections, i) => ({ id: 'p' + i, sections })) }).replace(/'/g, "''");
const setL = (uid, l, inv = OF) => as(uid, `update invoices set layout='${l}' where id='${inv}'`);
const good = lay([[sec('a', { text: 'Text', images: [img(`${C1}/shared/x-1.jpg`), img(`${C1}/shared/x-2.jpg`)], cols: 2 }), sec('b'), T0], [sec('c', { text: 'Garantie' })]]);

ok((await q1(`select layout from invoices where id='${OF}'`)).layout === null, 'Bestehende Offerte: ohne Gestaltung (wie bisher)');
await setL(B, good);
const saved = (await q1(`select layout from invoices where id='${OF}'`)).layout;
ok(saved?.pages?.length === 2 && saved.pages[0].sections[0].images.length === 2, 'Buchhaltung speichert eine Offerte mit 2 Seiten, Abschnitten und Bildern');
await as(B, `update invoices set lines='[{"text":"Wespennest","qty":1,"unit":"Pauschal","price":290,"sec":"a"},{"text":"Anfahrt","qty":1,"unit":"Pauschal","price":45}]' where id='${OF}'`);
ok((await q1(`select lines->0->>'sec' s from invoices where id='${OF}'`)).s === 'a', 'Preise eines Abschnitts als Positionen mit Bezug zum Abschnitt');
await denied(R, `update invoices set layout=null where id='${OF}'`, 'Nur lesen: darf nicht gestalten');
await denied(T, `update invoices set layout=null where id='${OF}'`, 'Ohne Buchhaltung: darf nicht gestalten');
await denied(X, `update invoices set layout=null where id='${OF}'`, 'Andere Firma: darf nicht gestalten');
ok((await q1(`select layout is not null v from invoices where id='${OF}'`)).v === true, '… die Gestaltung ist unverändert');
ok((await rows(R, `select layout from invoices where id='${OF}'`))[0]?.layout?.pages?.length === 2, 'Nur lesen: sieht die Gestaltung (PDF)');

// Prüfungen
const bad = async (l, m, re) => denied(B, `update invoices set layout='${l}' where id='${OF}'`, m, re);
await denied(B, `update invoices set layout='${good}' where id='${INV}'`, 'Nur Offerten lassen sich gestalten (nicht Rechnungen)', /Nur Offerten/);
await denied(B, `insert into invoices(company_id,kind,number,layout) values ('${C1}','rechnung','R-9','${good}')`, 'Auch nicht beim Anlegen einer Rechnung', /Nur Offerten/);
await bad('{"x":1}', 'Ohne Seiten', /Ungültige Gestaltung/);
await bad('[]', 'Kein Objekt', /Ungültige Gestaltung/);
await bad(lay([]), 'Null Seiten', /1 bis 20 Seiten/);
await bad(lay(Array.from({ length: 21 }, (_, i) => (i ? [] : [T0]))), '21 Seiten', /1 bis 20 Seiten/);
ok((await setL(B, lay(Array.from({ length: 20 }, (_, i) => (i ? [] : [T0]))))).affectedRows === 1, '20 Seiten sind erlaubt (auch leere Seiten)');
await bad(lay([[sec('a')]]), 'Ohne «Positionen und Total»', /fehlt oder ist doppelt/);
await bad(lay([[T0], [{ id: 'tot2', kind: 'total' }]]), '«Positionen und Total» doppelt', /fehlt oder ist doppelt/);
await bad(lay([[sec('a'), sec('a'), T0]]), 'Doppelte Kennung', /Ungültiger Abschnitt/);
await bad(lay([[sec('a b'), T0]]), 'Kennung mit Leerzeichen', /Ungültiger Abschnitt/);
await bad(lay([[{ id: 'h', kind: 'html', title: '<script>' }, T0]]), 'Unbekannte Art', /Ungültiger Abschnitt/);
await bad(lay([[sec('a', { title: 'x'.repeat(201) }), T0]]), 'Titel über 200 Zeichen', /Titel/);
await bad(lay([[sec('a', { title: 5 }), T0]]), 'Titel keine Zeichenkette', /Titel/);
await bad(lay([[sec('a', { text: 'x'.repeat(5001) }), T0]]), 'Text über 5000 Zeichen', /Text/);
await bad(lay([[sec('a', { cols: 4 }), T0]]), 'Anordnung 4 nebeneinander', /Anordnung/);
await bad(lay([[sec('a', { cols: '2' }), T0]]), 'Anordnung als Text', /Anordnung/);
await bad(lay([[sec('a', { images: [img(`${C2}/shared/fremd.jpg`)] }), T0]]), 'Bild aus dem Ordner einer anderen Firma', /Ungültiges Bild/);
await bad(lay([[sec('a', { images: [img(`${C1}/personal/${A}/geheim.jpg`)] }), T0]]), 'Bild aus einem persönlichen Ordner', /Ungültiges Bild/);
await bad(lay([[sec('a', { images: [img(`${C1}/shared/../../${C2}/shared/x.jpg`)] }), T0]]), 'Pfad mit «..»', /Ungültiges Bild/);
await bad(lay([[sec('a', { images: [img(`${C1}/shared/x.jpg`, 0, 10)] }), T0]]), 'Bild ohne Breite', /Ungültiges Bild/);
await bad(lay([[sec('a', { images: [img(`${C1}/shared/x.jpg`, 'gross', 10)] }), T0]]), 'Breite als Text', /Ungültiges Bild/);
await bad(lay([[sec('a', { images: ['x.jpg'] }), T0]]), 'Bild ohne Angaben', /Ungültiges Bild/);
await bad(lay([[sec('a', { images: Array.from({ length: 13 }, (_, i) => img(`${C1}/shared/${i}.jpg`)) }), T0]]), '13 Bilder in einem Abschnitt', /12 Bilder/);
await bad(lay([Array.from({ length: 61 }, (_, i) => sec('s' + i)).concat([T0])]), '61 Abschnitte', /60 Abschnitte/);
await bad(lay([Array.from({ length: 6 }, (_, i) => sec('s' + i, { images: Array.from({ length: 11 }, (_, k) => img(`${C1}/shared/${i}-${k}.jpg`)) })).concat([T0])]), '66 Bilder in einer Offerte', /60 Bilder/);
await bad(lay([[sec('a', { ballast: 'x'.repeat(410000) }), T0]]), 'Übergrosse Gestaltung (z. B. mit Ballast in fremden Feldern)', /zu umfangreich/);
ok((await setL(B, lay([Array.from({ length: 60 }, (_, i) => sec('s' + i, { title: 't'.repeat(200), text: 'y'.repeat(5000) })).concat([T0])]))).affectedRows === 1, 'Volle Ausnutzung (60 Abschnitte mit je 5000 Zeichen) bleibt erlaubt');
ok((await setL(B, lay([[sec('a', { images: Array.from({ length: 12 }, (_, i) => img(`${C1}/shared/${i}.jpg`)), cols: 3 }), T0]]))).affectedRows === 1, '12 Bilder, 3 nebeneinander: erlaubt');
ok((await as(B, `update invoices set layout=null where id='${OF}'`)).affectedRows === 1 && (await q1(`select layout from invoices where id='${OF}'`)).layout === null, 'Zurück auf «wie bisher» (null)');
await setL(B, 'null');
ok((await q1(`select layout is null v from invoices where id='${OF}'`)).v === true, 'JSON-null wird als «keine Gestaltung» gespeichert');

// Status ändern: Gestaltung bleibt, keine neue Prüfung nötig
await setL(B, good);
await as(B, `update invoices set status='versendet', sent_at=current_date where id='${OF}'`);
ok((await q1(`select status, layout is not null v from invoices where id='${OF}'`)).v === true, 'Versendet: Gestaltung bleibt');
// Firma der Offerte wechseln geht nicht (Bilder gehören zur Firma)
await denied(B, `update invoices set company_id='${C2}' where id='${OF}'`, 'Offerte in eine andere Firma verschieben', /violates|Ungültiges Bild|Nicht erlaubt|row-level/i);

// Rapport-Rechnung (security definer) und neue Offerte ohne Gestaltung: unverändert
await as(B, `insert into invoices(company_id,kind,number) values ('${C1}','offerte','O-2')`);
ok((await q1(`select layout from invoices where number='O-2' and company_id='${C1}'`)).layout === null, 'Neue Offerte ohne Gestaltung: layout bleibt leer');
await as(B, `insert into invoices(company_id,kind,number,layout) values ('${C1}','offerte','O-3','${good}')`);
ok((await q1(`select layout->'pages'->1->'sections'->0->>'text' t from invoices where number='O-3'`)).t === 'Garantie', 'Neue Offerte gleich mit Gestaltung speichern');

console.log(fails ? `\n${fails} Fehler` : '\nAlle Prüfungen zur Gestaltung der Offerten bestanden.');
process.exit(fails ? 1 : 0);
