// Prüft «Trick2 ist für die Firmen unsichtbar» (0020_trick2_unsichtbar.sql) gegen PGlite: Was ein Superadmin an einer Firma ändert,
// steht im Protokoll, sehen kann es aber nur der Superadmin; die Firma sieht nur die eigenen Einträge und nie den Namen eines Superadmins
// (auch nicht bei Lizenz-Anfragen). Bisherige Einträge werden nachträglich ausgeblendet.
// Start: node tests/db-unsichtbar.test.mjs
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
for (const f of ['0001_grundgeruest.sql', '0002_module.sql', '0003_personalplanung.sql', '0004_firmenlogo.sql', '0005_karte_takt.sql', '0006_team.sql', '0007_monitoring_artikel_fotos.sql',
  '0008_loehne_lager.sql', '0009_fahrzeug_belege.sql', '0010_pauschalen.sql', '0011_mailversand.sql', '0012_offerte_gestalten.sql', '0013_anfragen.sql', '0014_vertraege.sql', '0015_cockpit.sql',
  '0016_mahnwesen.sql', '0017_spesen.sql', '0018_rechte_personen.sql', '0019_lizenzen_anfordern.sql']) await db.exec(read(f));
await db.exec('grant usage on schema public to service_role;');

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
// S Superadmin · A Admin Firma 1 · E1 Mitarbeiter · B Admin Firma 2
const S = id('99'), A = id('a1'), E1 = id('e1'), B = id('b1');
const C1 = id('c1'), C2 = id('c2');

async function as(uid, q, role = 'authenticated') {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const rows = async (uid, q) => (await as(uid, q)).rows;

// Vor 0020: Firma angelegt, Superadmin und Admin handeln (so wie live schon geschehen)
await db.exec(`
  insert into auth.users(id,email) values ('${S}','s'),('${A}','a'),('${E1}','e1'),('${B}','b');
  insert into profiles(id,company_id,role,full_name,email,active) values ('${S}',null,'superadmin','Sepp Super','s',true);
`);
await as(S, `insert into companies(id,name,license_count) values ('${C1}','Firma 1',3),('${C2}','Firma 2',2)`);
await db.exec(`insert into profiles(id,company_id,role,full_name,email,active) values
  ('${A}','${C1}','admin','Anna Admin','a',true), ('${E1}','${C1}','mitarbeiter','Emil Eins','e1',true), ('${B}','${C2}','admin','Bea Fremd','b',true);`);
await as(S, `select set_license_count('${C1}', 5)`);
await as(A, `update profiles set active = false where id = '${E1}'`);
const alt = (await rows(A, `select request_licenses(2) as id`))[0].id;
await as(S, `select handle_license_request('${alt}', true)`);
ok((await rows(A, `select actor_name from audit_log where actor_name = 'Sepp Super'`)).length > 0, 'Vor 0020: die Firma sieht Einträge von Sepp Super (das Problem)');
ok((await db.query(`select handled_by_name from license_requests where id='${alt}'`)).rows[0].handled_by_name === 'Sepp Super', 'Vor 0020: Anfrage zeigt den Namen des Superadmins');

const mig = read('0020_trick2_unsichtbar.sql');
await db.exec(mig);
ok(true, 'Migration 0020 läuft ohne Fehler');
await db.exec(mig);
ok(true, 'Migration 0020 läuft auch ein zweites Mal');

// 1) Bisherige Einträge
const old = (await db.query(`select actor_id, by_owner from audit_log`)).rows;
ok(old.filter((r) => r.actor_id === S).every((r) => r.by_owner) && old.filter((r) => r.actor_id === S).length >= 4, 'Bisherige Einträge des Superadmins sind ausgeblendet');
ok(old.filter((r) => r.actor_id === A).every((r) => !r.by_owner), 'Bisherige Einträge des Admins bleiben sichtbar');
ok((await db.query(`select handled_by_name from license_requests where id='${alt}'`)).rows[0].handled_by_name === 'Trick2', 'Bisherige Anfrage zeigt jetzt «Trick2»');

// 2) Neue Änderungen des Superadmins an der Firma
await as(S, `update profiles set active = true where id = '${E1}'`);
await as(S, `insert into company_modules(company_id, module_key) values ('${C1}', 'kunden') on conflict do nothing`);
await as(S, `insert into permissions(profile_id, module_key, can_edit) values ('${E1}', 'kunden', true)`);
await as(S, `update companies set status = 'aktiv' where id = '${C1}'`);
await as(S, `select set_license_count('${C1}', 8)`);
const r2 = (await rows(A, `select request_licenses(4, 'bitte') as id`))[0].id;
await as(S, `select handle_license_request('${r2}', true, 3, 'Rechnung folgt')`);
// Edge Function (Service-Rolle) schreibt mit actor_id des Superadmins bzw. des Admins
await db.exec(`insert into audit_log(company_id, actor_id, actor_name, action) values ('${C1}', '${S}', 'Sepp Super', 'Passwort geändert: Emil Eins'),
  ('${C1}', '${A}', 'Anna Admin', 'Benutzer angelegt: Neue Person')`);
// Auch ein falsch mitgeschicktes by_owner = false hilft nicht
await db.exec(`insert into audit_log(company_id, actor_id, actor_name, action, by_owner) values ('${C1}', '${S}', 'Sepp Super', 'Test mit by_owner false', false)`);

const all = (await db.query(`select actor_id, by_owner, action from audit_log where company_id='${C1}'`)).rows;
ok(all.filter((r) => r.actor_id === S).every((r) => r.by_owner), 'Jede Änderung des Superadmins ist als «nur Trick2» markiert (Trigger, Funktion, Edge Function)');
ok(all.some((r) => r.actor_id === S && r.action === 'Rechte Emil Eins: Kunden sehen, bearbeiten'), 'Rechte-Änderung des Superadmins steht im Protokoll');
ok(all.some((r) => r.actor_id === S && r.action === 'Firma 1: Lizenzen 7 → 8'), 'Lizenz-Änderung des Superadmins steht im Protokoll');

// 3) Was die Firma sieht
const seenA = await rows(A, `select actor_id, actor_name, action from audit_log`);
ok(seenA.length > 0 && seenA.every((r) => r.actor_id !== S && r.actor_name !== 'Sepp Super'), 'Firmen-Admin sieht keinen einzigen Eintrag des Superadmins');
ok(seenA.some((r) => r.action === 'Benutzer deaktiviert: Emil Eins') && seenA.some((r) => r.action.startsWith('Lizenzen angefordert: 4 weitere'))
  && seenA.some((r) => r.action === 'Benutzer angelegt: Neue Person'), 'Eigene Einträge der Firma bleiben sichtbar');
ok((await rows(A, `select id from audit_log where by_owner`)).length === 0, 'Auch gezielt abgefragt: keine Einträge von Trick2');
ok((await rows(B, `select id from audit_log where company_id = '${C1}'`)).length === 0, 'Fremde Firma sieht nichts');
ok((await rows(E1, `select id from audit_log`)).length === 0, 'Mitarbeiter sieht kein Protokoll');
const lr = (await rows(A, `select requested_by_name, handled_by_name, status, granted, answer from license_requests where id = '${r2}'`))[0];
ok(lr.handled_by_name === 'Trick2' && lr.requested_by_name === 'Anna Admin' && lr.status === 'freigeschaltet' && lr.granted === 3 && lr.answer === 'Rechnung folgt',
  'Lizenz-Anfrage: Firma sieht «Trick2», Entscheid und Mitteilung, aber keinen Namen');
ok((await rows(A, `select id from profiles where role = 'superadmin'`)).length === 0, 'Firma sieht das Profil des Superadmins nicht');
ok(!(await rows(A, `select string_agg(coalesce(handled_by_name,'') || requested_by_name, ' ') as t from license_requests`))[0].t.includes('Sepp'), 'Nirgends in den Anfragen steht der Name des Superadmins');

// 4) Was der Superadmin sieht
const seenS = await rows(S, `select actor_id, by_owner from audit_log where company_id = '${C1}'`);
ok(seenS.length === all.length && seenS.some((r) => r.by_owner) && seenS.some((r) => !r.by_owner), 'Superadmin sieht alles: eigene (markiert) und die der Firma');
try { await as(A, `update audit_log set by_owner = false`); ok(false, 'Admin kann Markierung nicht entfernen'); }
catch (e) { ok(/permission denied/.test(e.message), 'Admin kann die Markierung nicht entfernen: ' + e.message.slice(0, 60)); }

// 5) Zurückziehen durch den Admin bleibt mit seinem Namen
const r3 = (await rows(A, `select request_licenses(1) as id`))[0].id;
await as(A, `select withdraw_license_request('${r3}')`);
ok((await db.query(`select handled_by_name from license_requests where id='${r3}'`)).rows[0].handled_by_name === 'Anna Admin', 'Zurückziehen durch den Admin: sein eigener Name bleibt');

console.log(fails ? `\n${fails} FEHLER` : '\nAlle Prüfungen zur Unsichtbarkeit von Trick2 bestanden.');
process.exit(fails ? 1 : 0);
