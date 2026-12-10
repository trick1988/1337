// Prüft die Push-Nachrichten (0031_push.sql) gegen PGlite: Mitteilungen bei neuen, verschobenen, geänderten, abgesagten und
// gelöschten Einsätzen und Schichten (nur für Betroffene mit Modul, nie für die Person, die ändert, nur ab heute), Zonenpläne mit
// Auswahl der Push-Nachricht, Geräte nur über push_subscribe, Versand nur für die Edge Function, Schlüssel im Vault.
// Start: node tests/db-push.test.mjs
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
  '0023_lizenzpreis.sql', '0024_module_auswahl.sql', '0025_module_sperre.sql', '0026_dateien_sperre.sql', '0027_biozid.sql', '0028_vorlagen.sql', '0029_sicherung.sql', '0030_zonen_zuweisen.sql']) await db.exec(read(f));
await db.exec('grant usage on schema public to service_role;');

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
// A Admin · M Marco (Einsätze, Schichten, Mitarbeiterbereich) · L Lea (Einsätze, Schichten) · N Nina (nur Schichten)
// Z deaktiviert · B Admin Firma 2 · S Superadmin
const A = id('a1'), M = id('e1'), L = id('e2'), N = id('e3'), Z = id('e4'), B = id('b1'), S = id('5a');
const C1 = id('c1'), C2 = id('c2'), CU = id('52'), SITE = id('51'), TYPE = id('71'), P = id('f1');
await db.exec(`
  insert into auth.users(id,email) values ('${A}','a'),('${M}','m'),('${L}','l'),('${N}','n'),('${Z}','z'),('${B}','b'),('${S}','s');
  insert into companies(id,name,license_count) values ('${C1}','Muster AG',8),('${C2}','Andere GmbH',2);
  insert into company_modules(company_id, module_key) select '${C1}', key from modules;
  insert into company_modules(company_id, module_key) select '${C2}', key from modules;
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${A}','${C1}','admin','Anna Admin','a',true), ('${M}','${C1}','mitarbeiter','Marco Keller','m',true),
    ('${L}','${C1}','mitarbeiter','Lea Brunner','l',true), ('${N}','${C1}','mitarbeiter','Nina Roth','n',true),
    ('${Z}','${C1}','mitarbeiter','Zora Weg','z',false), ('${B}','${C2}','admin','Bea Andere','b',true), ('${S}',null,'superadmin','Trick2 Inhaber','s',true);
  insert into permissions(profile_id, module_key, can_edit, can_delete, scope) values
    ('${M}','einsatzplanung',false,false,'eigene'), ('${M}','personalplanung',false,false,'eigene'), ('${M}','mitarbeiterbereich',false,false,'eigene'),
    ('${L}','einsatzplanung',false,false,'eigene'), ('${L}','personalplanung',false,false,'eigene'),
    ('${N}','personalplanung',false,false,'eigene'), ('${Z}','einsatzplanung',false,false,'eigene');
  insert into customers(id, company_id, name) values ('${CU}','${C1}','Bäckerei Frischknecht AG');
  insert into sites(id, company_id, customer_id, name, city) values ('${SITE}','${C1}','${CU}','Bäckerei Frischknecht','Winterthur');
  insert into shift_types(id, company_id, name, code, start_time, end_time) values ('${TYPE}','${C1}','Frühdienst','F','07:00','16:00');
  insert into plans(id, company_id, name, kind, file_path, width, height) values ('${P}','${C1}','Lagerhalle Nord','plan','${C1}/shared/plan.jpg',1000,700);
  insert into storage.objects(bucket_id, name, owner_id) values ('files','${C1}/shared/plan.jpg','${A}');
`);

const mig = read('0031_push.sql');
await db.exec(mig);
await db.exec(mig);
ok(true, 'Migration 0031 läuft ohne Fehler (auch zweimal)');

async function as(uid, q) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
async function svc(q) {
  await db.exec(`set role service_role;`);
  try { return await db.query(q); } finally { await db.exec(`reset role;`); }
}
const err = async (uid, q) => { try { await as(uid, q); return ''; } catch (e) { return e.message; } };
async function anon(q) {
  await db.exec(`set role anon;`);
  try { await db.query(q); return ''; } catch (e) { return e.message; } finally { await db.exec(`reset role;`); }
}
const one = async (uid, q) => (await as(uid, q)).rows[0];
const today = (await db.query(`select public.push_today()::text d`)).rows[0].d;
const day = (n) => (n > 0 ? `'${today}'::date + ${n}` : n < 0 ? `'${today}'::date - ${-n}` : `'${today}'::date`);
let seen = 0;
/** neue Mitteilungen seit dem letzten Aufruf */
async function news() {
  const r = (await db.query(`select id, profile_id, kind, op, ref, data from push_outbox where id > ${seen} order by id`)).rows;
  if (r.length) seen = Number(r[r.length - 1].id);
  return r;
}
const who = (r) => r.map((x) => `${x.profile_id === M ? 'M' : x.profile_id === L ? 'L' : x.profile_id === N ? 'N' : x.profile_id === A ? 'A' : x.profile_id === Z ? 'Z' : '?'}:${x.kind}:${x.op}`).sort().join(' ');

// ---------- Einsätze ----------
const J = (await as(A, `insert into jobs(title, site_id, date, start_time, end_time, assignee_id, team_ids)
  values ('Rattenbekämpfung Keller', '${SITE}', ${day(1)}, '08:00', '09:00', '${M}', array['${L}','${N}','${A}']::uuid[]) returning id`)).rows[0].id;
let n = await news();
ok(who(n) === 'L:job:new M:job:new', 'Neuer Einsatz: Marco und Lea bekommen eine Mitteilung (Nina ohne Einsatzplanung nicht, die Admin ändert selbst)');
ok(n[0].data.title === 'Rattenbekämpfung Keller' && n[0].data.place === 'Bäckerei Frischknecht, Winterthur' && n[0].data.start === '08:00' && n[0].ref === J, 'Mitteilung mit Titel, Ort, Zeit und Einsatz');
await as(A, `insert into jobs(title, date, start_time, end_time, assignee_id) values ('Alt', ${day(-1)}, '08:00', '09:00', '${M}')`);
ok((await news()).length === 0, 'Einsatz in der Vergangenheit: keine Mitteilung');
await as(A, `update jobs set date = ${day(2)}, start_time = '10:00', end_time = '11:00' where id = '${J}'`);
n = await news();
ok(who(n) === 'L:job:moved M:job:moved' && n[0].data.from_start === '08:00' && n[0].data.start === '10:00', 'Verschoben: beide erfahren alt und neu');
await as(A, `update jobs set notes = 'Schlüssel beim Hauswart' where id = '${J}'`);
ok(who(await news()) === 'L:job:changed M:job:changed', 'Bemerkung geändert: «Einsatz geändert»');
await as(A, `update jobs set status = 'unterwegs', report = 'Alles ok' where id = '${J}'`);
ok((await news()).length === 0, 'Status und Rapport: keine Mitteilung');
await as(A, `update jobs set team_ids = '{}'::uuid[] where id = '${J}'`);
ok(who(await news()) === 'L:job:removed', 'Lea ausgetragen: «Einsatz entfernt» nur an Lea');
await as(A, `update jobs set team_ids = array['${L}','${Z}']::uuid[] where id = '${J}'`);
ok(who(await news()) === 'L:job:new', 'Wieder eingetragen: Lea bekommt «Neuer Einsatz» (deaktivierte Person nicht)');
await as(A, `update jobs set status = 'abgesagt' where id = '${J}'`);
ok(who(await news()) === 'L:job:cancelled M:job:cancelled', 'Abgesagt: «Einsatz abgesagt»');
await as(A, `update jobs set status = 'geplant' where id = '${J}'`);
ok(who(await news()) === 'L:job:new M:job:new', 'Wieder geplant: wieder «Neuer Einsatz»');
await as(A, `update jobs set assignee_id = '${L}', team_ids = '{}'::uuid[] where id = '${J}'`);
ok(who(await news()) === 'M:job:removed', 'Verantwortung an Lea: Marco ist nicht mehr dabei');
await as(A, `delete from jobs where id = '${J}'`);
ok(who(await news()) === 'L:job:removed', 'Einsatz gelöscht: «Einsatz entfernt»');
const J2 = (await as(A, `insert into jobs(title, date, start_time, end_time, assignee_id) values ('Gestern verschoben', ${day(1)}, '08:00', '09:00', '${M}') returning id`)).rows[0].id;
await news();
await as(A, `update jobs set date = ${day(-3)} where id = '${J2}'`);
ok(who(await news()) === 'M:job:moved', 'Aus der Zukunft in die Vergangenheit verschoben: Marco erfährt es');
await as(A, `update jobs set title = 'x' where id = '${J2}'`);
ok((await news()).length === 0, 'Änderungen an vergangenen Einsätzen: keine Mitteilung');
// Wer selbst ändert, bekommt nichts (Marco mit eigenem Recht)
await db.exec(`update permissions set can_edit = true, scope = 'alle' where profile_id = '${M}' and module_key = 'einsatzplanung'`);
await as(M, `insert into jobs(title, date, start_time, end_time, assignee_id, team_ids) values ('Selbst', ${day(1)}, '08:00', '09:00', '${M}', array['${L}']::uuid[])`);
ok(who(await news()) === 'L:job:new', 'Marco plant sich selbst ein: nur Lea bekommt eine Mitteilung');
await db.exec(`update permissions set can_edit = false, scope = 'eigene' where profile_id = '${M}' and module_key = 'einsatzplanung'`);
// Modul abgeschaltet: keine Mitteilungen
await db.exec(`delete from company_modules where company_id = '${C1}' and module_key = 'einsatzplanung'`);
await db.exec(`insert into jobs(company_id, title, date, start_time, end_time, assignee_id) values ('${C1}', 'Ohne Modul', ${day(1)}, '08:00', '09:00', '${M}')`);
ok((await news()).length === 0, 'Einsatzplanung abgeschaltet: keine Mitteilung');
await db.exec(`insert into company_modules(company_id, module_key) values ('${C1}', 'einsatzplanung')`);

// ---------- Schichten ----------
const SH = (await as(A, `insert into shifts(profile_id, type_id, date, start_time, end_time) values ('${M}', '${TYPE}', ${day(1)}, '07:00', '16:00') returning id`)).rows[0].id;
n = await news();
ok(who(n) === 'M:shift:new' && n[0].data.label === 'Frühdienst' && n[0].data.start === '07:00' && n[0].data.end === '16:00', 'Neue Schicht mit Art und Zeit');
await as(A, `update shifts set start_time = '08:00', end_time = '17:00' where id = '${SH}'`);
n = await news();
ok(who(n) === 'M:shift:moved' && n[0].data.from_start === '07:00' && n[0].data.start === '08:00', 'Schicht verschoben: alt und neu');
await as(A, `update shifts set note = 'Bitte Schlüssel holen' where id = '${SH}'`);
ok(who(await news()) === 'M:shift:changed', 'Bemerkung: «Schicht geändert»');
await as(A, `update shifts set profile_id = '${N}' where id = '${SH}'`);
ok(who(await news()) === 'M:shift:removed N:shift:new', 'Andere Person: Marco «gelöscht», Nina «neu»');
await as(A, `delete from shifts where id = '${SH}'`);
ok(who(await news()) === 'N:shift:removed', 'Schicht gelöscht');
await as(A, `insert into shifts(profile_id, date, start_time, end_time) values ('${M}', ${day(-2)}, '07:00', '16:00')`);
ok((await news()).length === 0, 'Vergangene Schicht: keine Mitteilung');
await as(A, `insert into shifts(profile_id, date, start_time, end_time, label) values ('${L}', ${day(0)}, '13:00', '22:00', 'Spätdienst Lager')`);
n = await news();
ok(who(n) === 'L:shift:new' && n[0].data.label === 'Spätdienst Lager', 'Schicht heute mit eigener Bezeichnung');

// ---------- Zonenpläne ----------
const PTS = `'[[100,100],[400,100],[400,300]]'`;
const area = (name, pid) => as(A, `insert into plan_areas(plan_id, name, color, points, assignee_id) values ('${P}', '${name}', '#2563EB', ${PTS}, ${pid ? `'${pid}'` : 'null'}) returning id`).then((r) => r.rows[0].id);
let k = 0;
const upload = async () => { const f = `${C1}/shared/zp${++k}.pdf`; await db.exec(`insert into storage.objects(bucket_id, name, owner_id) values ('files', '${f}', '${A}')`); return f; };
const deliver = async (push) => (await one(A, `select public.zone_plan_deliver('${P}', '${await upload()}', 'Zonenplan.pdf'${push ? `, '${push}'` : ''}) r`)).r;
const Z1 = await area('Rundgang A', M);
await area('Tor Süd', M);
await deliver();
n = await news();
ok(who(n) === 'M:zone:new' && n[0].data.zones === 'Rundgang A, Tor Süd' && n[0].data.plan === 'Lagerhalle Nord', 'Zonenplan: Marco (zwei Flächen) bekommt eine Mitteilung mit beiden Flächen');
await area('Rampe', L);
await deliver();
ok(who(await news()) === '', 'Lea hat keinen Mitarbeiterbereich: keine Mitteilung; Marco unverändert: keine');
await area('Halle 3', M);
await deliver();
n = await news();
ok(who(n) === 'M:zone:changed' && n[0].data.zones === 'Halle 3, Rundgang A, Tor Süd', 'Neue Fläche für Marco: «Zonenplan aktualisiert»');
await deliver('all');
ok(who(await news()) === 'M:zone:changed', 'Erneut senden («all»): alle Zuständigen');
await as(A, `update plan_areas set name = 'Rundgang Nord' where id = '${Z1}'`);
await deliver('none');
ok((await news()).length === 0, 'Push abgeschaltet: keine Mitteilung');
await as(A, `update plan_areas set assignee_id = null where assignee_id = '${M}'`);
await deliver();
ok(who(await news()) === 'M:zone:removed', 'Keine Fläche mehr: «Zonenplan zurückgezogen»');
ok(/Ungültige Auswahl/.test(await err(A, `select public.zone_plan_deliver('${P}', null, null, 'laut')`)), 'Ungültige Auswahl für die Push-Nachricht abgelehnt');

// ---------- Sichtbarkeit ----------
const mine = (await as(M, `select profile_id from push_outbox`)).rows;
ok(mine.length > 0 && mine.every((r) => r.profile_id === M), 'Marco sieht nur seine eigenen Mitteilungen');
ok(Number((await one(A, `select count(*)::int c from push_outbox`)).c) === 0, 'Auch die Admin sieht die Mitteilungen anderer nicht');
ok((await err(M, `insert into push_outbox(company_id, profile_id, kind, op) values ('${C1}', '${M}', 'test', 'test')`)).length > 0, 'Mitteilungen lassen sich nicht selbst anlegen');
{
  const g = await svc(`select string_agg(t || ':' || p, ',' order by t, p) g from unnest(array['push_outbox', 'push_subscriptions', 'push_config']) t,
    unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p where has_table_privilege('authenticated', 'public.' || t, p)`);
  ok(g.rows[0].g === 'push_outbox:SELECT,push_subscriptions:SELECT', 'Logins dürfen die Push-Tabellen nur lesen, auch kein TRUNCATE (' + g.rows[0].g + ')');
}
ok((await err(M, `update push_outbox set sent_at = now()`)).length > 0 || Number((await db.query(`select count(*)::int c from push_outbox where sent_at is not null`)).rows[0].c) === 0, 'Mitteilungen lassen sich nicht ändern');
ok((await anon(`select count(*) from push_outbox`)).length > 0 && (await anon(`select count(*) from push_subscriptions`)).length > 0, 'Ohne Login: kein Zugriff');

// ---------- Geräte ----------
const EP = (s) => `https://fcm.googleapis.com/fcm/send/${s}`;
const KEY = 'B' + 'A'.repeat(86), AUTH = 'C'.repeat(22);
const sub = (uid, ep, key = KEY, auth = AUTH) => err(uid, `select public.push_subscribe('${ep}', '${key}', '${auth}', 'iPhone')`);
ok(/kein Gerät/.test(await err(M, `select public.push_test()`)), 'Testnachricht ohne Gerät: Hinweis');
ok(await sub(M, EP('m1')) === '', 'Marco meldet sein Handy an');
ok(/nicht unterstützt/.test(await sub(M, 'https://evil.example/collect')), 'Fremde Adresse (kein Push-Dienst) abgelehnt');
ok(/nicht unterstützt/.test(await sub(M, 'http://fcm.googleapis.com/x')), 'Nur https');
ok(await sub(M, 'https://web.push.apple.com/QH8') === '' && await sub(M, 'https://updates.push.services.mozilla.com/wpush/v2/x') === '', 'Apple und Mozilla erlaubt');
ok(/Ungültige Angaben/.test(await sub(M, EP('m2'), 'kurz')), 'Ungültiger Geräteschlüssel abgelehnt');
ok(/für Mitarbeitende einer Firma/.test(await sub(S, EP('s1'))), 'Superadmin: keine Push-Anmeldung');
ok((await anon(`select public.push_subscribe('${EP('x')}', '${KEY}', '${AUTH}')`)).length > 0, 'Ohne Login: keine Anmeldung');
ok(Number((await one(M, `select count(*)::int c from push_subscriptions`)).c) === 3 && Number((await one(L, `select count(*)::int c from push_subscriptions`)).c) === 0, 'Jede Person sieht nur ihre eigenen Geräte');
ok((await err(M, `insert into push_subscriptions(company_id, profile_id, endpoint, p256dh, auth) values ('${C1}', '${M}', '${EP('d')}', '${KEY}', '${AUTH}')`)).length > 0, 'Geräte nur über push_subscribe');
await sub(L, EP('m1'));
ok(Number((await db.query(`select count(*)::int c from push_subscriptions where endpoint = '${EP('m1')}' and profile_id = '${L}'`)).rows[0].c) === 1
  && Number((await db.query(`select count(*)::int c from push_subscriptions where endpoint = '${EP('m1')}'`)).rows[0].c) === 1, 'Gleiches Gerät, andere Anmeldung: gehört jetzt Lea (nicht beiden)');
await as(M, `select public.push_unsubscribe('${EP('m1')}')`);
ok(Number((await db.query(`select count(*)::int c from push_subscriptions where endpoint = '${EP('m1')}'`)).rows[0].c) === 1, 'Fremdes Gerät lässt sich nicht abmelden');
for (let i = 0; i < 12; i++) await sub(N, EP('n' + i));
ok(Number((await db.query(`select count(*)::int c from push_subscriptions where profile_id = '${N}'`)).rows[0].c) === 10, 'Höchstens 10 Geräte pro Person');
ok((await one(M, `select public.push_test() n`)).n === 2, 'Testnachricht an Marcos 2 Geräte');
ok(/einen Moment/.test(await err(M, `select public.push_test()`)), 'Nicht zweimal kurz nacheinander');
ok((await one(M, `select public.push_public_key() k`)).k === null, 'Noch kein öffentlicher Schlüssel');
ok((await anon(`select public.push_public_key()`)).length > 0, 'Schlüssel nur mit Login');

// ---------- Nur für die Edge Function ----------
for (const f of [`push_claim()`, `push_done('{}'::jsonb)`, `push_vapid_get()`, `push_vapid_set('x','y')`, `push_check_token('x')`, `push_kick()`, `push_setup('https://x.supabase.co')`,
  `push_add('${C1}','${M}','test','test',null,'{}'::jsonb)`, `push_person_ok('${M}','einsatzplanung')`])
  ok(/permission denied/.test(await err(A, `select public.${f}`)), `Login darf ${f.replace(/\(.*/, '')} nicht aufrufen`);
ok(/permission denied/.test(await svc(`select public.push_setup('https://x.supabase.co')`).then(() => '', (e) => e.message)), 'Auch service_role richtet nichts ein');
const tok = (await db.query(`select decrypted_secret t from vault.decrypted_secrets where name = 'trick2_push_token'`)).rows[0]?.t;
ok(tok && tok.length >= 32, 'Schlüssel des Aufrufs liegt im Vault');
ok((await svc(`select public.push_check_token('${tok}') v`)).rows[0].v === true && (await svc(`select public.push_check_token('falsch-falsch-falsch-falsch-falsch-falsch') v`)).rows[0].v === false, 'Schlüssel wird geprüft');
const jwk = JSON.stringify({ kty: 'EC', crv: 'P-256', x: 'x', y: 'y', d: 'geheim' });
ok((await svc(`select public.push_vapid_set('${KEY}', '${jwk}') v`)).rows[0].v === KEY, 'VAPID-Schlüssel abgelegt');
ok((await svc(`select public.push_vapid_set('${'D'.repeat(87)}', '${jwk}') v`)).rows[0].v === KEY, 'Bestehender Schlüssel wird nie überschrieben');
const vg = (await svc(`select public.push_vapid_get() v`)).rows[0].v;
ok(vg.public === KEY && JSON.parse(vg.jwk).d === 'geheim', 'Function liest den privaten Schlüssel aus dem Vault');
ok((await one(M, `select public.push_public_key() k`)).k === KEY, 'App bekommt den öffentlichen Schlüssel');
ok(Number((await db.query(`select count(*)::int c from vault.secrets where name = 'trick2_push_vapid' and secret like '%geheim%'`)).rows[0].c) === 1, 'Privater Schlüssel nur im Vault');
ok(!JSON.stringify((await db.query(`select * from push_config`)).rows).includes('geheim'), 'push_config enthält keinen privaten Schlüssel');

// ---------- Versand ----------
const claim = async () => (await svc(`select public.push_claim() v`)).rows[0].v;
// Lea und Nina ohne Gerät: ihre Mitteilungen bleiben nur in der Liste
await db.exec(`delete from push_subscriptions where profile_id in ('${L}', '${N}')`);
let c1 = await claim();
ok(c1.length === 0, 'Frische Mitteilungen warten noch (8 Sekunden Ruhe)');
ok(Number((await db.query(`select count(*)::int c from push_outbox where result = 'kein Gerät'`)).rows[0].c) > 0
  && Number((await db.query(`select count(*)::int c from push_outbox where profile_id = '${M}' and result = 'kein Gerät'`)).rows[0].c) === 0, 'Ohne Gerät: als «kein Gerät» erledigt, bleibt in der Liste');
await db.exec(`update push_outbox set created_at = created_at - interval '30 seconds' where sent_at is null`);
c1 = await claim();
const gm = c1.find((g) => g.profile_id === M);
ok(c1.length === 1 && gm && gm.msgs.length >= 1 && gm.devices.length === 2 && gm.devices.every((d) => d.p256dh === KEY), 'Fällig: Marcos Mitteilungen mit seinen Geräten');
ok(gm.msgs.some((m) => m.kind === 'test'), 'Testnachricht ist dabei');
ok((await claim()).length === 0, 'Schon übernommen: nicht doppelt');
await svc(`select public.push_done('${JSON.stringify({ done: [{ ids: gm.msgs.slice(1).map((m) => m.id), result: 'gesendet' }], retry: [gm.msgs[0].id], ok: [gm.devices[0].endpoint], gone: [gm.devices[1].endpoint] })}'::jsonb)`);
ok(Number((await db.query(`select count(*)::int c from push_subscriptions where profile_id = '${M}'`)).rows[0].c) === 1, 'Abgemeldetes Gerät wird gelöscht');
ok((await db.query(`select claimed_at, sent_at from push_outbox where id = ${gm.msgs[0].id}`)).rows[0].sent_at === null, 'Fehlgeschlagen: wird erneut versucht');
const c2 = await claim();
ok(c2.length === 1 && c2[0].msgs.length === 1 && c2[0].msgs[0].id === gm.msgs[0].id, 'Zweiter Versuch');
await db.exec(`update push_outbox set tries = 5, claimed_at = null where id = ${gm.msgs[0].id}`);
await claim();
ok((await db.query(`select result from push_outbox where id = ${gm.msgs[0].id}`)).rows[0].result === 'aufgegeben', 'Nach 5 Versuchen aufgegeben');
const done = (await as(M, `select result from push_outbox where kind = 'test'`)).rows;
ok(done.length === 1 && done[0].result === 'gesendet', 'Marco sieht, dass die Testnachricht gesendet wurde');
ok((await svc(`select public.push_kick() v`).then(() => 'x', (e) => e.message)).includes('permission denied'), 'push_kick nur für den Zeitplan');
ok((await db.query(`select public.push_kick() v`)).rows[0].v === false, 'Ohne eingerichtete Adresse ruft push_kick nichts auf');

// Löschen einer Person: Geräte und Mitteilungen verschwinden mit
await db.exec(`delete from auth.users where id = '${N}'; delete from profiles where id = '${N}'`);
ok(Number((await db.query(`select count(*)::int c from push_subscriptions where profile_id = '${N}'`)).rows[0].c) === 0, 'Gelöschte Person: Geräte weg');

console.log(fails ? `\n${fails} Prüfung(en) fehlgeschlagen.` : '\nAlle Push-Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
