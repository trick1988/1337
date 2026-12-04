import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
const db = new PGlite();
const sql = fs.readFileSync(new URL('../supabase/migrations/0001_grundgeruest.sql', import.meta.url), 'utf8');
let fails = 0;
const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) fails++; };
// Supabase-Umgebung nachbilden
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users(id uuid primary key default gen_random_uuid(), email text);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated;
`);
await db.exec(sql);
console.log('ok   Migration läuft ohne Fehler');
const U = { S: '00000000-0000-0000-0000-00000000000s'.replace('s','1'), A: '00000000-0000-0000-0000-0000000000a1', E1: '00000000-0000-0000-0000-0000000000e1', E2: '00000000-0000-0000-0000-0000000000e2', E3: '00000000-0000-0000-0000-0000000000e3', B: '00000000-0000-0000-0000-0000000000b1' };
const C1 = '10000000-0000-0000-0000-000000000001', C2 = '10000000-0000-0000-0000-000000000002';
// Als Service-Rolle (wie Edge Function) Grunddaten
await db.exec(`
  insert into auth.users(id,email) values ('${U.S}','s@x'),('${U.A}','a@x'),('${U.E1}','e1@x'),('${U.E2}','e2@x'),('${U.E3}','e3@x'),('${U.B}','b@x');
  insert into companies(id,name,license_count) values ('${C1}','Firma 1',3),('${C2}','Firma 2',2);
  insert into company_modules(company_id,module_key) select '${C1}', key from modules where key <> 'buchhaltung';
  insert into company_modules(company_id,module_key) select '${C2}', key from modules;
  insert into profiles(id,company_id,role,full_name,email) values
    ('${U.S}',null,'superadmin','Inhaber','s@x'),
    ('${U.A}','${C1}','admin','Admin Eins','a@x'),
    ('${U.E1}','${C1}','mitarbeiter','Emil Eins','e1@x'),
    ('${U.E2}','${C1}','mitarbeiter','Erna Zwei','e2@x'),
    ('${U.B}','${C2}','admin','Bea Zwei','b@x');
`);
try { await db.exec(`insert into profiles(id,company_id,role,full_name,email,active) values ('${U.E3}','${C1}','mitarbeiter','Dritte','e3@x',true)`); ok(false, 'Lizenzgrenze beim Anlegen'); }
catch (e) { ok(/Keine freie Lizenz/.test(e.message), 'Lizenzgrenze beim Anlegen: ' + e.message); }
await db.exec(`insert into profiles(id,company_id,role,full_name,email,active) values ('${U.E3}','${C1}','mitarbeiter','Dritte','e3@x',false)`);
ok(true, 'Inaktiver Benutzer braucht keine Lizenz');

async function as(uid, q, params) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', false);`);
  try { return await db.query(q, params); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
async function fails_(uid, q, m, re) {
  try { await as(uid, q); ok(false, m + ' (kein Fehler)'); } catch (e) { ok(!re || re.test(e.message), m + ': ' + e.message); }
}
const rows = async (uid, q) => (await as(uid, q)).rows;

// Mitarbeiter
ok((await rows(U.E1, 'select id from profiles')).length === 4, 'Mitarbeiter sieht nur Kolleg/innen der eigenen Firma (4)');
ok((await rows(U.E1, 'select id from companies')).length === 1, 'Mitarbeiter sieht nur eigene Firma');
await as(U.E1, `update profiles set role='admin' where id='${U.E1}'`);
ok((await rows(U.S, `select role from profiles where id='${U.E1}'`))[0].role === 'mitarbeiter', 'Mitarbeiter kann sich nicht selbst zum Admin machen');
await fails_(U.E1, `insert into permissions(profile_id,module_key) values ('${U.E1}','kunden')`, 'Mitarbeiter kann sich keine Rechte geben');
ok((await rows(U.E1, 'select * from audit_log')).length === 0, 'Mitarbeiter sieht kein Protokoll');
await fails_(U.E1, `select set_license_count('${C1}', 50)`, 'Mitarbeiter kann Lizenzen nicht ändern', /Nicht erlaubt/);

// Firmen-Admin
await as(U.A, `insert into permissions(profile_id,module_key,can_edit) values ('${U.E1}','kunden',true)`);
ok((await rows(U.E1, `select * from permissions where profile_id='${U.E1}'`)).length === 1, 'Admin vergibt Recht, Mitarbeiter sieht es');
await fails_(U.A, `insert into permissions(profile_id,module_key) values ('${U.E1}','buchhaltung')`, 'Recht nur für gebuchte Module', /nicht freigeschaltet/);
await fails_(U.A, `insert into permissions(profile_id,module_key) values ('${U.B}','kunden')`, 'Admin kann fremder Firma keine Rechte geben');
await fails_(U.A, `update profiles set role='superadmin' where id='${U.E1}'`, 'Admin kann niemanden zum Superadmin machen', /Nicht erlaubt/);
await fails_(U.A, `update profiles set company_id='${C2}' where id='${U.E1}'`, 'Admin kann Firma nicht wechseln');
await fails_(U.A, `update profiles set active=false where id='${U.A}'`, 'Admin kann sich nicht selbst deaktivieren', /eigene Rolle/);
await fails_(U.A, `update profiles set id='${U.E3}' where id='${U.E2}'`, 'Admin kann Profil-ID nicht ändern');
await fails_(U.A, `update profiles set email='neu@x' where id='${U.E1}'`, 'Login-E-Mail nicht änderbar', /Support/);
await fails_(U.A, `update profiles set active=true where id='${U.E3}'`, 'Aktivieren über Lizenz hinaus blockiert', /Keine freie Lizenz/);
await fails_(U.A, `insert into profiles(id,company_id,role,full_name,email) values ('${U.E3}','${C1}','mitarbeiter','X','x@x')`, 'Admin legt Profile nicht direkt an (nur Edge Function)');
await as(U.A, `update profiles set role='admin' where id='${U.B}'`);
ok((await rows(U.S, `select company_id from profiles where id='${U.B}'`))[0].company_id === C2, 'Admin ändert keine fremden Profile');
await fails_(U.A, `select set_license_count('${C1}', 2)`, 'Lizenzen nicht unter aktive Benutzer', /Benutzer aktiv/);
await as(U.A, `select set_license_count('${C1}', 5)`);
ok((await rows(U.S, `select license_count from companies where id='${C1}'`))[0].license_count === 5, 'Admin erhöht Lizenzen auf 5');
await fails_(U.A, `select set_license_count('${C2}', 9)`, 'Admin ändert fremde Lizenzen nicht', /Nicht erlaubt/);
await as(U.A, `update companies set status='aktiv', license_count=99 where id='${C1}'`);
ok((await rows(U.S, `select license_count from companies where id='${C1}'`))[0].license_count === 5, 'Admin ändert Firma nicht direkt');
await as(U.A, `update profiles set active=true where id='${U.E3}'`);
ok((await rows(U.S, `select active from profiles where id='${U.E3}'`))[0].active, 'Mit freier Lizenz: Aktivieren erlaubt');
const log = await rows(U.A, 'select action, actor_name from audit_log order by created_at');
ok(log.length >= 3 && log.every((r) => r.actor_name), 'Admin sieht Protokoll der eigenen Firma (' + log.length + '): ' + log.map((r) => r.action).join(' | '));
ok((await rows(U.B, 'select * from audit_log')).every((r) => r.company_id !== C1), 'Andere Firma sieht dieses Protokoll nicht');

// Modul abbestellen räumt Rechte auf
await as(U.S, `delete from company_modules where company_id='${C1}' and module_key='kunden'`);
ok((await rows(U.S, `select * from permissions where profile_id='${U.E1}' and module_key='kunden'`)).length === 0, 'Modul abgeschaltet: Rechte entfernt');
await as(U.A, `delete from company_modules where company_id='${C1}'`);
ok((await rows(U.S, `select * from company_modules where company_id='${C1}'`)).length === 8, 'Admin kann Module nicht abschalten (nur Superadmin)');
await fails_(U.A, `insert into profiles(id,company_id,role,full_name,email) values ('00000000-0000-0000-0000-0000000000f1','${C1}','mitarbeiter','X','x@x')`, 'Admin legt Profile nicht direkt an (nur Edge Function), auch mit freier Lizenz', /row-level security|foreign key/);

// Superadmin sperrt Firma
await as(U.S, `update companies set status='gesperrt' where id='${C1}'`);
ok((await rows(U.E1, 'select id from profiles')).length === 1, 'Gesperrte Firma: Mitarbeiter sieht nur noch sich selbst');
ok((await rows(U.E1, 'select status from companies'))[0].status === 'gesperrt', 'Gesperrte Firma: Status lesbar für Hinweis');
await fails_(U.A, `select set_license_count('${C1}', 6)`, 'Gesperrte Firma: Admin hat keine Rechte mehr', /Nicht erlaubt/);
ok((await rows(U.S, 'select id from profiles')).length === 6, 'Superadmin sieht alle Benutzer');
ok((await rows(U.S, 'select id from companies')).length === 2, 'Superadmin sieht alle Firmen');
await db.exec('set role anon');
try { await db.query('select * from profiles'); ok(false, 'Ohne Login: kein Zugriff'); } catch (e) { ok(/permission denied/.test(e.message), 'Ohne Login (anon): ' + e.message); }
await db.exec('reset role');
console.log(fails ? `\n${fails} FEHLER` : '\nAlle Datenbank-Regeln bestanden.');
