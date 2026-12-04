// Prüft die Regeln für das Firmenlogo (0004_firmenlogo.sql) gegen PGlite.
import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
const db = new PGlite();
const read = (f) => fs.readFileSync(new URL('../supabase/migrations/' + f, import.meta.url), 'utf8');
let fails = 0;
const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) fails++; };
await db.exec(`
  create role anon nologin; create role authenticated nologin;
  create schema auth;
  create table auth.users(id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated;
  create schema storage;
  create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint);
  create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text);
  create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  alter table storage.objects enable row level security;
  grant usage on schema storage to authenticated; grant select, insert, delete on storage.objects to authenticated;
`);
for (const f of ['0001_grundgeruest.sql', '0002_module.sql', '0003_personalplanung.sql']) await db.exec(read(f));

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
const A = id('a1'), M = id('21'), B = id('b1'), C1 = id('c1'), C2 = id('c2');
await db.exec(`
  insert into auth.users(id,email) values ('${A}','a'),('${M}','m'),('${B}','b');
  insert into companies(id,name,license_count) values ('${C1}','Firma 1',10),('${C2}','Firma 2',5);
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${A}','${C1}','admin','Admin','a',true), ('${M}','${C1}','mitarbeiter','Marco','m',true), ('${B}','${C2}','admin','Fremd','b',true);
  insert into company_settings(company_id) values ('${C1}'),('${C2}');
`);
// Bestehende Einstellungen gibt es schon, bevor 0004 eingespielt wird; 0004 darf mehrmals laufen
await db.exec(read('0004_firmenlogo.sql'));
await db.exec(read('0004_firmenlogo.sql'));
ok(true, 'Migration 0004 läuft ohne Fehler, auch zweimal');
ok((await db.query(`select logo_path from company_settings where company_id='${C1}'`)).rows[0].logo_path === null, 'Bestehende Firma hat zunächst kein Logo');

async function as(uid, q) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const rows = async (uid, q) => (await as(uid, q)).rows;
async function denied(uid, q, m, re) {
  try { await as(uid, q); ok(false, m + ' (kein Fehler)'); }
  catch (e) { ok(!re || re.test(e.message), m + ': ' + e.message.slice(0, 70)); }
}

const LOGO = `${C1}/shared/1111-firmenlogo.png`;
await as(A, `insert into storage.objects(bucket_id,name) values ('files','${LOGO}'), ('files','${C1}/shared/2222-plan.png')`);
ok((await rows(A, `update company_settings set logo_path='${LOGO}' returning logo_path`))[0]?.logo_path === LOGO, 'Admin speichert das Logo im eigenen Firmenordner');
ok((await rows(M, 'select logo_path from company_settings'))[0]?.logo_path === LOGO, 'Mitarbeiter liest den Logo-Pfad (für Rapporte und Rechnungen)');
ok((await rows(M, `select name from storage.objects where name='${LOGO}'`)).length === 1, 'Mitarbeiter darf die Logo-Datei laden');
ok((await rows(B, `select name from storage.objects where name='${LOGO}'`)).length === 0, 'Andere Firma sieht die Logo-Datei nicht');
ok((await rows(B, 'select logo_path from company_settings'))[0]?.logo_path === null, 'Andere Firma sieht nur ihre eigenen Einstellungen');

ok((await rows(M, `update company_settings set logo_path=null returning id`)).length === 0, 'Mitarbeiter kann das Logo nicht ändern');
ok((await db.query(`select logo_path from company_settings where company_id='${C1}'`)).rows[0].logo_path === LOGO, 'Logo ist danach unverändert');
await denied(A, `update company_settings set logo_path='${C2}/shared/fremd.png'`, 'Pfad im Ordner einer fremden Firma wird abgelehnt', /logo_path_check/);
await denied(A, `update company_settings set logo_path='${C1}/personal/${M}/ausweis.jpg'`, 'Persönliches Dokument kann nicht als Logo dienen', /logo_path_check/);
await denied(A, `update company_settings set logo_path='https://example.com/logo.png'`, 'Fremde Adresse wird abgelehnt', /logo_path_check/);
ok((await rows(B, `update company_settings set logo_path='${C2}/shared/eigen.png' where company_id='${C1}' returning id`)).length === 0, 'Admin einer anderen Firma ändert das Logo nicht');

ok((await rows(M, `delete from storage.objects where name='${LOGO}' returning name`)).length === 0, 'Mitarbeiter kann die Logo-Datei nicht löschen');
ok((await rows(M, `delete from storage.objects where name='${C1}/shared/2222-plan.png' returning name`)).length === 1, 'Andere gemeinsame Dateien löschen Mitarbeiter wie bisher');
ok((await rows(A, `update company_settings set logo_path=null returning id`)).length === 1, 'Admin entfernt das Logo');
ok((await rows(A, `delete from storage.objects where name='${LOGO}' returning name`)).length === 1, 'Admin löscht die alte Logo-Datei');

console.log(fails ? `\n${fails} Fehler` : '\nAlle Logo-Regeln bestanden.');
process.exit(fails ? 1 : 0);
