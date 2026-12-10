// Prüft die Zuweisung von Flächen (0030_zonen_zuweisen.sql) gegen PGlite: nur aktive Personen der eigenen Firma,
// Zonenplan als PDF über zone_plan_deliver bei allen Zuständigen unter «Dokumente» (auch ohne Personalrechte der
// zeichnenden Person), nur das eigene frische PDF, pro Plan und Person nur der neueste, Zurückziehen, keine Zonenpläne von Hand.
// Start: node tests/db-zonen.test.mjs
import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
const db = new PGlite();
const read = (f) => fs.readFileSync(new URL('../supabase/migrations/' + f, import.meta.url), 'utf8');
let fails = 0;
const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) fails++; };
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users(id uuid primary key, email text, encrypted_password text, recovery_token text, created_at timestamptz default now());
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role;
  create schema storage;
  create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint);
  create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text, metadata jsonb, updated_at timestamptz default now());
  create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  alter table storage.objects enable row level security;
  grant usage on schema storage to authenticated, service_role; grant select, insert, delete on storage.objects to authenticated;
  grant select, insert, update, delete on storage.objects to service_role;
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
  '0023_lizenzpreis.sql', '0024_module_auswahl.sql', '0025_module_sperre.sql', '0026_dateien_sperre.sql', '0027_biozid.sql', '0028_vorlagen.sql', '0029_sicherung.sql']) await db.exec(read(f));
await db.exec('grant usage on schema public to service_role;');

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
// A Admin · D Disponent (Monitoring bearbeiten, keine Personalrechte) · V Monitoring nur sehen · M Mitarbeiter mit Mitarbeiterbereich
// N Mitarbeiter ohne Mitarbeiterbereich · Z deaktiviert · B Admin Firma 2 · S Superadmin
const A = id('a1'), D = id('d1'), V = id('71'), M = id('e1'), N = id('e2'), Z = id('e3'), B = id('b1'), S = id('5a');
const C1 = id('c1'), C2 = id('c2'), P = id('f1'), Q = id('f2');
await db.exec(`
  insert into auth.users(id,email) values ('${A}','a'),('${D}','d'),('${V}','v'),('${M}','m'),('${N}','n'),('${Z}','z'),('${B}','b'),('${S}','s');
  insert into companies(id,name,license_count) values ('${C1}','Muster AG',8),('${C2}','Andere GmbH',2);
  insert into company_modules(company_id, module_key) select '${C1}', key from modules;
  insert into company_modules(company_id, module_key) select '${C2}', key from modules;
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${A}','${C1}','admin','Anna Admin','a',true), ('${D}','${C1}','mitarbeiter','Dario Dispo','d',true),
    ('${V}','${C1}','mitarbeiter','Vera Sehen','v',true), ('${M}','${C1}','mitarbeiter','Marco Keller','m',true),
    ('${N}','${C1}','mitarbeiter','Nina Ohne','n',true), ('${Z}','${C1}','mitarbeiter','Zora Weg','z',false),
    ('${B}','${C2}','admin','Bea Andere','b',true), ('${S}',null,'superadmin','Trick2 Inhaber','s',true);
  insert into permissions(profile_id, module_key, can_edit, can_delete, scope) values
    ('${D}','monitoring',true,true,'alle'), ('${V}','monitoring',false,false,'alle'),
    ('${M}','mitarbeiterbereich',false,false,'eigene'), ('${M}','monitoring',false,false,'alle'), ('${N}','zeiterfassung',false,false,'eigene');
  insert into plans(id, company_id, name, kind, file_path, width, height) values
    ('${P}','${C1}','Lagerhalle Nord','plan','${C1}/shared/plan.jpg',1000,700), ('${Q}','${C2}','Fremder Plan','karte','${C2}/shared/q.jpg',800,600);
  insert into storage.objects(bucket_id, name, owner_id) values ('files','${C1}/shared/plan.jpg','${A}'), ('files','${C2}/shared/q.jpg','${B}');
`);

const mig = read('0030_zonen_zuweisen.sql');
await db.exec(mig);
await db.exec(mig);
ok(true, 'Migration 0030 läuft ohne Fehler (auch zweimal)');

async function as(uid, q) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const err = async (uid, q) => { try { await as(uid, q); return ''; } catch (e) { return e.message; } };
const one = async (uid, q) => (await as(uid, q)).rows[0];
const PTS = `'[[100,100],[400,100],[400,300]]'`;
const area = (uid, name, who) => as(uid, `insert into plan_areas(plan_id, name, color, points, assignee_id) values ('${P}', '${name}', '#2563EB', ${PTS}, ${who ? `'${who}'` : 'null'}) returning id`).then((r) => r.rows[0].id);
const upload = (uid, name, age = '0 minutes', co = C1, folder = 'shared') =>
  db.exec(`insert into storage.objects(bucket_id, name, owner_id, created_at) values ('files', '${co}/${folder}/${name}', '${uid}', now() - interval '${age}')`).then(() => `${co}/${folder}/${name}`);
const deliver = (uid, file, name = 'Zonenplan Lagerhalle Nord.pdf', plan = P) =>
  one(uid, `select public.zone_plan_deliver('${plan}', ${file ? `'${file}'` : 'null'}, ${name ? `'${name}'` : 'null'}) r`).then((x) => x.r);
const zdocs = async () => (await db.query(`select profile_id, file_path, file_name, note from documents where kind = 'zonenplan' order by profile_id`)).rows;

// ---------- Fläche einer Person zuweisen ----------
const Z1 = await area(D, 'Rundgang A', M);
ok(!!Z1, 'Disponent weist eine Fläche Marco zu');
const Z2 = await area(D, 'Kontrollfläche Süd', null);
ok(!!Z2, 'Fläche ohne Person (nur Name) wie bisher');
ok(/nicht aktiv in Ihrer Firma/.test(await err(D, `insert into plan_areas(plan_id, name, points, assignee_id) values ('${P}', 'x', ${PTS}, '${B}')`)), 'Person einer anderen Firma abgelehnt');
ok(/nicht aktiv in Ihrer Firma/.test(await err(D, `insert into plan_areas(plan_id, name, points, assignee_id) values ('${P}', 'x', ${PTS}, '${Z}')`)), 'Deaktivierte Person abgelehnt');
ok(/nicht aktiv in Ihrer Firma/.test(await err(D, `insert into plan_areas(plan_id, name, points, assignee_id) values ('${P}', 'x', ${PTS}, '${S}')`)), 'Superadmin abgelehnt');
ok((await err(V, `insert into plan_areas(plan_id, name, points, assignee_id) values ('${P}', 'x', ${PTS}, '${M}')`)).length > 0, 'Nur sehen: keine Fläche zuweisen');
ok(/nicht aktiv in Ihrer Firma/.test(await err(D, `update plan_areas set assignee_id = '${B}' where id = '${Z2}'`)), 'Umstellen auf fremde Person abgelehnt');

// ---------- Zonenplan verteilen ----------
const F1 = await upload(D, 'zp1.pdf');
const r1 = await deliver(D, F1);
ok(r1.sent.length === 1 && r1.sent[0].id === M && r1.sent[0].name === 'Marco Keller' && r1.sent[0].docs === true, 'PDF an Marco gesendet, er sieht seine Dokumente');
ok(Array.isArray(r1.old) && r1.old.length === 0, 'Beim ersten Mal nichts zu ersetzen');
let zd = await zdocs();
ok(zd.length === 1 && zd[0].profile_id === M && zd[0].file_path === F1 && zd[0].file_name === 'Zonenplan Lagerhalle Nord.pdf', 'Zonenplan liegt bei Marco unter «Dokumente»');
ok(zd[0].note.includes('Lagerhalle Nord') && zd[0].note.includes('Rundgang A') && !zd[0].note.includes('Kontrollfläche Süd'), 'Bemerkung nennt Plan und seine Flächen');
const mine = (await as(M, `select kind, file_path, plan_id from documents`)).rows;
ok(mine.length === 1 && mine[0].kind === 'zonenplan' && mine[0].plan_id === P, 'Marco sieht den Zonenplan in seinen Dokumenten');
ok((await one(M, `select public.file_visible('${F1}') v`)).v === true, 'Marco darf das PDF öffnen');
ok(Number((await one(D, `select count(*)::int c from documents`)).c) === 0, 'Disponent sieht die Dokumente der anderen weiterhin nicht');
ok(Number((await one(N, `select count(*)::int c from documents`)).c) === 0 && (await one(N, `select public.file_visible('${F1}') v`)).v === false, 'Andere sehen den Zonenplan nicht');

// Zweite Person, die den Mitarbeiterbereich nicht hat
await as(D, `update plan_areas set assignee_id = '${N}' where id = '${Z2}'`);
const F2 = await upload(D, 'zp2.pdf');
const r2 = await deliver(D, F2);
ok(r2.sent.length === 2 && r2.sent.find((x) => x.id === N)?.docs === false && r2.sent.find((x) => x.id === M)?.docs === true, 'An beide gesendet; Hinweis: Nina sieht «Dokumente» nicht');
zd = await zdocs();
ok(zd.length === 2 && zd.every((d) => d.file_path === F2), 'Pro Person nur der neueste Zonenplan');
ok(r2.old.length === 1 && r2.old[0] === F1, 'Altes PDF wird zum Löschen gemeldet (nicht mehr gebraucht)');

// Zwei Flächen derselben Person: ein Dokument mit beiden Namen
const Z3 = await area(A, 'Rundgang B', M);
const F3 = await upload(A, 'zp3.pdf');
const r3 = await deliver(A, F3);
zd = await zdocs();
const zm = zd.filter((d) => d.profile_id === M);
ok(r3.sent.length === 2 && zm.length === 1 && zm[0].note.includes('Rundgang A, Rundgang B'), 'Zwei Flächen: ein Zonenplan mit beiden Namen');

// Umstellen: Marco verliert die Flächen, Nina bekommt sie
await as(D, `update plan_areas set assignee_id = '${N}' where id in ('${Z1}', '${Z3}')`);
const F4 = await upload(D, 'zp4.pdf');
const r4 = await deliver(D, F4);
zd = await zdocs();
ok(r4.sent.length === 1 && r4.sent[0].id === N && zd.length === 1 && zd[0].profile_id === N, 'Ohne Fläche verliert Marco den Zonenplan');
ok(Number((await one(M, `select count(*)::int c from documents where kind = 'zonenplan'`)).c) === 0, 'Marco sieht keinen alten Zonenplan mehr');

// ---------- Nur das eigene, frische PDF ----------
const bad = async (uid, f, name, re) => re.test(await err(uid, `select public.zone_plan_deliver('${P}', '${f}', '${name ?? 'Zonenplan.pdf'}')`));
ok(await bad(D, await upload(A, 'fremd.pdf'), null, /Ungültige Datei/), 'PDF einer anderen Person abgelehnt');
ok(await bad(D, await upload(D, 'alt.pdf', '2 days'), null, /Ungültige Datei/), 'Altes PDF (älter als ein Tag) abgelehnt');
ok(await bad(D, await upload(D, 'p.pdf', '0 minutes', C1, 'personal/' + M), null, /Ungültige Datei/), 'PDF im persönlichen Ordner abgelehnt');
ok(await bad(D, await upload(D, 'c2.pdf', '0 minutes', C2), null, /Ungültige Datei/), 'PDF im Ordner einer anderen Firma abgelehnt');
ok(await bad(D, `${C1}/shared/gibtsnicht.pdf`, null, /Ungültige Datei/), 'Nicht vorhandene Datei abgelehnt');
ok(await bad(D, F4, 'Plan.exe', /Dateiname/), 'Nur PDF-Dateinamen');
ok(/Keine Berechtigung/.test(await err(V, `select public.zone_plan_deliver('${P}', null, null)`)), 'Nur sehen: nicht verteilen');
ok(/Keine Berechtigung/.test(await err(M, `select public.zone_plan_deliver('${P}', null, null)`)), 'Mitarbeiter ohne Bearbeiten im Monitoring: nicht verteilen');
ok(/Plan nicht gefunden/.test(await err(D, `select public.zone_plan_deliver('${Q}', null, null)`)), 'Plan einer anderen Firma: nicht gefunden');
ok(/permission denied/i.test(await err(null, `select public.zone_plan_deliver('${P}', null, null)`)) || /Keine Berechtigung/.test(await err(null, `select public.zone_plan_deliver('${P}', null, null)`)), 'Ohne Login nicht aufrufbar');
ok((await zdocs()).length === 1, 'Abgelehnte Aufrufe ändern nichts');

// ---------- Keine Zonenpläne von Hand ----------
ok(/Zonenpläne legt Trick2 selbst ab/.test(await err(M, `insert into documents(profile_id, kind, file_path, file_name) values ('${M}', 'zonenplan', '${C1}/personal/${M}/x.pdf', 'x.pdf')`)), 'Zonenplan von Hand hochladen abgelehnt');
ok(/Zonenpläne legt Trick2 selbst ab/.test(await err(M, `insert into documents(profile_id, kind, file_path, file_name, plan_id) values ('${M}', 'andere', '${C1}/personal/${M}/x.pdf', 'x.pdf', '${P}')`)), 'Verweis auf einen Plan von Hand abgelehnt');
const own = await one(M, `insert into documents(profile_id, kind, file_path, file_name) values ('${M}', 'vertrag', '${C1}/personal/${M}/v.pdf', 'v.pdf') returning id`);
ok(!!own.id, 'Eigene Dokumente wie bisher');
ok(/Zonenpläne legt Trick2 selbst ab/.test(await err(M, `update documents set kind = 'zonenplan' where id = '${own.id}'`)), 'Dokument nicht in einen Zonenplan umstellbar');
ok((await err(M, `update documents set note = 'unterschrieben' where id = '${own.id}'`)) === '', 'Bemerkung eigener Dokumente wie bisher änderbar');
const nz = (await zdocs())[0];
await as(A, `update profiles set active = true where id = '${N}'`);
ok(/Zonenpläne legt Trick2 selbst ab/.test(await err(A, `update documents set kind = 'andere' where profile_id = '${N}' and kind = 'zonenplan'`)), 'Auch der Admin stellt einen Zonenplan nicht um');
ok((await err(A, `update documents set note = 'gelesen' where profile_id = '${N}' and kind = 'zonenplan'`)) === '', 'Bemerkung des Zonenplans darf der Admin ändern');
ok(!!nz, 'Zonenplan von Nina vorhanden');

// ---------- Deaktivierte Person bleibt eingetragen ----------
await db.exec(`update profiles set active = false where id = '${N}'`);
ok((await err(D, `update plan_areas set name = 'Rundgang A neu' where id = '${Z1}'`)) === '', 'Fläche einer deaktivierten Person bleibt bearbeitbar');
const F5 = await upload(D, 'zp5.pdf');
const r5 = await deliver(D, F5);
ok(r5.sent.length === 0 && (await zdocs()).length === 0, 'Deaktivierte Person bekommt keinen Zonenplan mehr');
await db.exec(`update profiles set active = true where id = '${N}'`);

// ---------- Zurückziehen und Plan löschen ----------
const F6 = await upload(D, 'zp6.pdf');
await deliver(D, F6);
ok((await zdocs()).length === 1, 'Wieder verteilt');
const rw = await deliver(D, null, null);
ok(rw.sent.length === 0 && rw.old.length === 1 && rw.old[0] === F6 && (await zdocs()).length === 0, 'Zurückziehen: alle Zonenpläne des Plans weg, PDF zum Löschen gemeldet');
const F7 = await upload(D, 'zp7.pdf');
await deliver(D, F7);
await as(D, `delete from plans where id = '${P}'`);
ok((await zdocs()).length === 0, 'Plan gelöscht: Zonenpläne verschwinden mit');
const F8 = await upload(D, 'zp8.pdf');
ok(/Plan nicht gefunden/.test(await err(D, `select public.zone_plan_deliver('${P}', '${F8}', 'x.pdf')`)), 'Gelöschter Plan: nichts mehr zu verteilen');

console.log(fails ? `\n${fails} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
