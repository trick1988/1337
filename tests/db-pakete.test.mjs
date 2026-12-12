// node tests/db-pakete.test.mjs · Branchenpakete, Rechte und Übernahme mit PGlite
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
const db = new PGlite();
const dir = new URL('../supabase/migrations/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, dir), 'utf8');
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users(id uuid primary key, email text, encrypted_password text, recovery_token text, created_at timestamptz default now());
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role;
  create schema storage;
  create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint);
  create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner_id text,
    metadata jsonb, created_at timestamptz not null default now(), updated_at timestamptz default now());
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
const prior = fs.readdirSync(dir).filter((f) => /^\d{4}_.*\.sql$/.test(f) && f.slice(0, 4) <= '0032').sort();
assert.equal(prior.length, 32);
for (const file of prior) await db.exec(read(file));

const id = (n) => '00000000-0000-0000-0000-' + n.toString().padStart(12, '0');
const [owner, disabled, admin, employee, company, other] = [1, 2, 3, 4, 5, 6].map(id);
await db.exec(`
  insert into auth.users(id,email) values ('${owner}','s'),('${disabled}','d'),('${admin}','a'),('${employee}','e');
  insert into companies(id,name,license_count) values ('${company}','Firma 1',2),('${other}','Firma 2',1);
  insert into company_modules(company_id,module_key) values ('${company}','kunden'),('${company}','spesen');
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${owner}',null,'superadmin','Inhaber','s',true),
    ('${disabled}',null,'superadmin','Deaktiviert','d',false),
    ('${admin}','${company}','admin','Admin','a',true),
    ('${employee}','${company}','mitarbeiter','Mitarbeiter','e',true);
  insert into permissions(profile_id,module_key,can_edit) values
    ('${employee}','kunden',true), ('${employee}','spesen',true);
`);
const migration = read('20261212200045_branchenpakete.sql');
await db.exec(migration);
async function as(uid, sql, args = []) {
  await db.exec(`set role ${uid ? 'authenticated' : 'anon'}; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return (await db.query(sql, args)).rows; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
const list = (uid) => as(uid, 'select * from module_packages order by created_at, id');
const save = (uid, name, modules) => as(uid, 'insert into module_packages(name, modules) values ($1, $2) returning *', [name, modules]);
const current = async (c) => (await as(owner, 'select module_key from company_modules where company_id=$1 order by 1', [c])).map(r => r.module_key);
const logs = (uid) => as(uid, "select by_owner from audit_log where company_id=$1 and action like '%Modul%'", [company]);
const perms = async () => (await db.query('select module_key, can_edit from permissions where profile_id=$1 order by 1', [employee])).rows;
const initial = ['kunden', 'spesen'];
const expected = ['kunden', 'lager'];
const combined = ['kunden', 'lager', 'spesen'];

const all = (await as(owner, 'select key from modules order by key')).map(r => r.key);
assert.equal(all.length, 16);
const excluded = {
  'Schädlingsbekämpfung': ['maschinen'],
  'Facility Management': ['biozid', 'anfragen'],
  'Transport & Logistik': ['biozid', 'monitoring', 'maschinen', 'vertraege'],
  'Handwerksbetriebe': ['biozid', 'monitoring'],
  'Sicherheitsdienst': ['maschinen', 'biozid'],
};
const presets = await list(owner);
assert.deepEqual(presets.map(p => p.name), Object.keys(excluded));
for (const p of presets) assert.deepEqual([...p.modules].sort(), all.filter(k => !excluded[p.name].includes(k)));
assert.deepEqual(await current(company), initial);
assert.deepEqual(await current(other), []);
console.log('ok  Fünf Vorlagen in der richtigen Reihenfolge, bestehende Firmen unverändert');

const [custom] = await save(owner, '  Werkstatt  ', expected);
assert.equal(custom.name, 'Werkstatt');
const apply = (uid, previous, replace, keys = expected, c = company) =>
  as(uid, 'select apply_module_package($1,$2,$3,$4,$5) as n', [c, custom.id, keys, previous, replace]);
await assert.rejects(list(null), /permission denied/);
await assert.rejects(apply(null, initial, false), /permission denied/);
for (const uid of [admin, employee, disabled]) {
  assert.deepEqual(await list(uid), []);
  await assert.rejects(save(uid, 'Fremd', expected), /row-level security/);
  assert.deepEqual(await as(uid, "update module_packages set name='Fremd' where id=$1 returning id", [custom.id]), []);
  assert.deepEqual(await as(uid, 'delete from module_packages where id=$1 returning id', [custom.id]), []);
  await assert.rejects(apply(uid, initial, true), /Superadmin/);
}
assert.deepEqual(await current(company), initial);
console.log('ok  Nur aktive Superadmins können Pakete sehen, verwalten und anwenden');

await assert.rejects(save(owner, ' wErKsTaTt', expected), /module_packages_name_uq/);
await assert.rejects(save(owner, 'SCHÄDLINGSBEKÄMPFUNG', expected), /module_packages_name_uq/);
for (const name of [' \n\t ', 'x'.repeat(81), null]) await assert.rejects(save(owner, name, expected), /Paketnamen/);
for (const keys of [[], null, ['kunden', 'kunden'], ['falsch'], ['lager', null], [['kunden']]]) {
  await assert.rejects(save(owner, 'Ungültig', keys), /gültiges Modul/);
}
await assert.rejects(as(owner, "update module_packages set modules='{}' where id=$1", [custom.id]), /gültiges Modul/);
console.log('ok  Prüfung auf eindeutige Namen, Länge und gültige Module');

await assert.rejects(apply(owner, initial, true, expected, id(99)), /Firma nicht gefunden/);
await assert.rejects(apply(owner, initial, null), /Ergänzen oder Ersetzen/);
for (const stale of [null, ['kunden'], [...expected, 'spesen']]) {
  await assert.rejects(apply(owner, initial, false, stale), /Paket wurde/);
}
for (const stale of [null, [], ['kunden'], combined]) {
  await assert.rejects(apply(owner, stale, true), /Firma wurden/);
}
assert.deepEqual(await current(company), initial);
assert.deepEqual(await logs(owner), []);
console.log('ok  Unvollständige oder veraltete Vorschau abgewiesen');

assert.deepEqual(await apply(owner, [...initial].reverse(), false, [...expected].reverse()), [{ n: 3 }]);
assert.deepEqual(await current(company), combined);
assert.deepEqual(await perms(), initial.map(module_key => ({ module_key, can_edit: true })));
await assert.rejects(apply(owner, initial, true), /Firma wurden/);
assert.deepEqual(await apply(owner, combined, true), [{ n: 2 }]);
assert.deepEqual(await current(company), expected);
assert.deepEqual(await perms(), [{ module_key: 'kunden', can_edit: true }]);
await apply(owner, expected, true);
assert.deepEqual(await logs(owner), [{ by_owner: true }, { by_owner: true }]);
assert.deepEqual(await logs(admin), []);
assert.deepEqual(await current(other), []);
await apply(owner, [], false, expected, other);
assert.deepEqual(await current(other), expected);
console.log('ok  Ergänzen und Ersetzen, Rechte bleiben in beibehaltenen Modulen erhalten, nur echte Änderungen im internen Protokoll');

await as(owner, "update module_packages set modules='{spesen}', name='Neuer Name' where id=$1", [custom.id]);
await assert.rejects(apply(owner, expected, true), /Paket wurde/);
await as(owner, 'delete from module_packages where id=$1', [custom.id]);
await assert.rejects(apply(owner, expected, true), /Paket nicht gefunden/);
await as(owner, "update module_packages set name='Umbenannt' where id=$1", [presets[0].id]);
await as(owner, 'delete from module_packages where id=$1', [presets[1].id]);
const edited = await list(owner);
assert.equal(edited.length, 4);
assert.equal(edited[0].name, 'Umbenannt');
await db.exec(migration);
assert.deepEqual(await list(owner), edited);
assert.deepEqual(await current(company), expected);
assert.deepEqual(await current(other), expected);
console.log('ok  Umbenennen, Bearbeiten und Löschen ändern keine Firmen. Migration bleibt wiederholbar.');
await db.close();
