// Prüft «Konto schliessen» (0033_konten_schliessen.sql) gegen PGlite: Der Firmen-Admin schliesst das Konto einer Person, die nicht
// mehr in der Firma arbeitet. Die Person sieht danach nichts mehr, ihre Anmeldungen enden, das Konto belegt keine Lizenz: Mit der
// frei gewordenen Lizenz entsteht ein neues Konto. Zeiten und Daten bleiben erhalten, das Konto lässt sich nicht löschen.
// Wieder öffnen nur mit freier Lizenz. closed_at setzt nur der Trigger.
// Start: node tests/db-konten.test.mjs
import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
const db = new PGlite();
const dir = new URL('../supabase/migrations/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, dir), 'utf8');
let fails = 0;
const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) fails++; };
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin;
  create schema auth;
  create table auth.users(id uuid primary key, email text, encrypted_password text, recovery_token text, created_at timestamptz default now());
  create table auth.sessions(id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id) on delete cascade, created_at timestamptz default now());
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role;
  create schema storage;
  create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, owner_id text, metadata jsonb, created_at timestamptz default now(), updated_at timestamptz default now());
  create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  alter table storage.objects enable row level security;
  grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated;
  create schema vault;
  create table vault.secrets(id uuid primary key default gen_random_uuid(), name text unique, description text, secret text, updated_at timestamptz default now());
  create function vault.create_secret(new_secret text, new_name text default null, new_description text default '', new_key_id uuid default null) returns uuid
    language plpgsql as $$ declare i uuid; begin insert into vault.secrets(secret, name, description) values (new_secret, new_name, new_description) returning id into i; return i; end $$;
  create function vault.update_secret(secret_id uuid, new_secret text default null, new_name text default null, new_description text default null, new_key_id uuid default null) returns void
    language sql as $$ update vault.secrets set secret = coalesce(new_secret, secret), updated_at = now() where id = secret_id $$;
  create view vault.decrypted_secrets as select id, name, secret as decrypted_secret from vault.secrets;
  revoke all on schema vault from public;
`);
const before = fs.readdirSync(dir).filter((f) => /^\d{4}_.*\.sql$/.test(f) && f < '0033').sort();
for (const f of before) {
  try { await db.exec(read(f)); } catch (e) { console.log('Hinweis: ' + f + ' in PGlite nicht vollständig: ' + e.message.slice(0, 80)); }
}
await db.exec('grant usage on schema public to service_role;');

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
// A Admin · E1/E2 aktiv · E3 schon früher geschlossen (mit Protokoll) · E4 geschlossen ohne Protokoll · N neue Person · B Admin Firma 2
const S = id('99'), A = id('a1'), E1 = id('e1'), E2 = id('e2'), E3 = id('e3'), E4 = id('e4'), N = id('f1'), N2 = id('f2'), B = id('b1');
const C1 = id('c1'), C2 = id('c2');
await db.exec(`
  insert into auth.users(id,email) values ('${S}','s'),('${A}','a'),('${E1}','e1'),('${E2}','e2'),('${E3}','e3'),('${E4}','e4'),('${N}','n'),('${N2}','n2'),('${B}','b');
  insert into companies(id,name,license_count) values ('${C1}','Firma 1',3),('${C2}','Firma 2',2);
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${S}',null,'superadmin','Sepp Super','s',true),
    ('${A}','${C1}','admin','Anna Admin','a',true), ('${E1}','${C1}','mitarbeiter','Emil Eins','e1',true),
    ('${E2}','${C1}','mitarbeiter','Erna Zwei','e2',true), ('${E3}','${C1}','mitarbeiter','Ella Drei','e3',false),
    ('${E4}','${C1}','mitarbeiter','Egon Vier','e4',false),
    ('${B}','${C2}','admin','Bea Fremd','b',true);
  insert into audit_log(company_id, actor_name, action, created_at) values ('${C1}','Anna Admin','Benutzer deaktiviert: Ella Drei','2026-03-01 08:00+00');
  insert into company_modules(company_id, module_key) select '${C1}', key from modules;
  insert into permissions(profile_id, module_key) values ('${E1}','zeiterfassung');
  insert into time_entries(company_id, profile_id, date, start_time, end_time) values ('${C1}','${E1}','2026-12-01','07:30','16:30'),('${C1}','${E1}','2026-12-02','07:30','12:00');
  insert into auth.sessions(user_id) values ('${E1}'),('${E1}'),('${E2}');
`);
const mig = read('0033_konten_schliessen.sql');
await db.exec(mig);
ok(true, 'Migration 0033 läuft ohne Fehler');
await db.exec(mig);
ok(true, 'Migration 0033 läuft auch ein zweites Mal');

async function as(uid, q, role = 'authenticated') {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const rows = async (uid, q) => (await as(uid, q)).rows;
async function denied(uid, q, m, re, role) {
  try { const r = await as(uid, q, role); ok(r.affectedRows === 0 && !re, m + ' (keine Zeile betroffen)'); }
  catch (e) { ok(!re || re.test(e.message), m + ': ' + e.message.slice(0, 120)); }
}
const prof = async (x) => (await db.query(`select active, closed_at from profiles where id='${x}'`)).rows[0];
const sessions = async (x) => Number((await db.query(`select count(*)::int n from auth.sessions where user_id='${x}'`)).rows[0].n);
// wie die Edge Function «create_employee» (Service-Rolle, ohne auth.uid)
const anlegen = async (x, name) => db.query(`insert into profiles(id,company_id,role,full_name,email) values ('${x}','${C1}','mitarbeiter','${name}','${x}')`);

// 1) Nachgetragene Daten der früher geschlossenen Konten
ok(String((await prof(E3)).closed_at?.toISOString?.() ?? '').startsWith('2026-03-01'), 'Früher geschlossenes Konto: Datum aus dem Protokoll (1.3.2026)');
ok((await prof(E4)).closed_at === null, 'Geschlossen ohne Protokolleintrag: Datum bleibt leer');
ok((await prof(E1)).closed_at === null, 'Aktive Konten: kein Datum');

// 2) Alle Lizenzen vergeben: keine neue Person
let err = null;
try { await anlegen(N, 'Nora Neu'); } catch (e) { err = e.message; }
ok(/Keine freie Lizenz: 3 von 3/.test(err ?? ''), 'Vor dem Schliessen: neue Person ohne freie Lizenz abgelehnt (' + (err ?? 'angelegt!').slice(0, 60) + ')');

// 3) Mitarbeiter schliesst niemanden, fremde Firma auch nicht
await denied(E2, `update profiles set active = false where id = '${E1}'`, 'Mitarbeiterin schliesst kein Konto');
await denied(B, `update profiles set active = false where id = '${E1}'`, 'Admin einer anderen Firma schliesst kein Konto');
ok((await prof(E1)).active === true, 'Emil ist noch aktiv');
await denied(A, `update profiles set active = false where id = '${A}'`, 'Admin schliesst das eigene Konto nicht', /selbst deaktivieren/);

// 4) Admin schliesst das Konto von Emil
await as(A, `update profiles set active = false where id = '${E1}'`);
const p1 = await prof(E1);
ok(p1.active === false && p1.closed_at instanceof Date && Date.now() - p1.closed_at.getTime() < 60_000, 'Konto geschlossen, mit Datum (jetzt)');
ok(await sessions(E1) === 0, 'Alle Anmeldungen von Emil sind beendet');
ok(await sessions(E2) === 1, 'Anmeldungen anderer bleiben');
ok((await db.query(`select 1 from audit_log where action = 'Benutzer deaktiviert: Emil Eins'`)).rows.length === 1, 'Protokoll: «Benutzer deaktiviert: Emil Eins»');

// 5) Emil sieht nichts mehr und schreibt nichts mehr
ok((await rows(E1, `select * from time_entries`)).length === 0, 'Emil sieht seine Zeiten nicht mehr');
ok((await rows(E1, `select * from profiles where id <> '${E1}'`)).length === 0, 'Emil sieht keine Kolleg/innen mehr');
ok((await rows(E1, `select * from customers`)).length === 0, 'Emil sieht keine Kunden mehr');
await denied(E1, `insert into time_entries(date, start_time) values ('2026-12-03','07:00')`, 'Emil stempelt nicht mehr', /.+/);
const self = await rows(E1, `select active from profiles where id = '${E1}'`);
ok(self.length === 1 && self[0].active === false, 'Die App erkennt das geschlossene Konto (eigenes Profil: nicht aktiv)');

// 6) Daten bleiben: Zeiten für den Admin sichtbar, Rechte entfernt? (nein, bleiben für ein Wiederöffnen)
ok((await rows(A, `select * from time_entries where profile_id = '${E1}'`)).length === 2, 'Admin sieht die 2 Zeiteinträge von Emil weiterhin');
ok((await rows(A, `select * from profiles where id = '${E1}'`)).length === 1, 'Admin sieht das geschlossene Konto in der Liste');

// 7) Lizenz frei: neue Person anlegen
err = null;
try { await anlegen(N, 'Nora Neu'); } catch (e) { err = e.message; }
ok(err === null, 'Mit der frei gewordenen Lizenz entsteht ein neues Konto (Nora Neu)');
err = null;
try { await anlegen(N2, 'Nils Noch'); } catch (e) { err = e.message; }
ok(/Keine freie Lizenz/.test(err ?? ''), 'Danach sind wieder alle 3 Lizenzen vergeben');

// 8) Wieder öffnen nur mit freier Lizenz
await denied(A, `update profiles set active = true where id = '${E1}'`, 'Emil wieder öffnen ohne freie Lizenz: abgelehnt', /Keine freie Lizenz/);
ok((await prof(E1)).active === false && (await prof(E1)).closed_at !== null, 'Emil bleibt geschlossen, Datum bleibt');

// 9) closed_at nicht von Hand
const vor = (await prof(E1)).closed_at.getTime();
await as(A, `update profiles set closed_at = '2020-01-01', job_title = 'Ehemals' where id = '${E1}'`);
ok((await prof(E1)).closed_at.getTime() === vor, 'Datum «geschlossen seit» lässt sich nicht von Hand ändern');
await as(A, `update profiles set closed_at = now() where id = '${E2}'`);
ok((await prof(E2)).closed_at === null, 'Aktives Konto erhält kein Datum von Hand');

// 10) Löschen gesperrt, auch für den Superadmin; Service-Rolle (ohne Login) frei
await denied(A, `delete from profiles where id = '${E1}'`, 'Admin löscht kein Konto (keine Rechte)');
await denied(S, `delete from profiles where id = '${E1}'`, 'Superadmin löscht kein Konto', /nicht gelöscht, nur geschlossen/);
ok((await db.query(`select count(*)::int n from time_entries where profile_id='${E1}'`)).rows[0].n === 2, 'Zeiten von Emil sind noch da');
await db.query(`delete from profiles where id = '${N}'`);
ok((await db.query(`select 1 from profiles where id='${N}'`)).rows.length === 0, 'Service-Rolle darf zurückrollen (Nora gelöscht)');

// 11) Wieder öffnen mit freier Lizenz
await as(A, `update profiles set active = true where id = '${E1}'`);
ok((await prof(E1)).active === true && (await prof(E1)).closed_at === null, 'Emil wieder geöffnet: aktiv, ohne Datum');
ok((await rows(E1, `select * from time_entries`)).length === 2, 'Emil sieht seine Zeiten wieder');

// 12) Ohne Tabelle auth.sessions (andere Umgebung): Schliessen klappt trotzdem
await db.exec('drop table auth.sessions');
await as(A, `update profiles set active = false where id = '${E2}'`);
ok((await prof(E2)).active === false, 'Schliessen klappt auch, wenn Anmeldungen nicht beendet werden können');

// 13) Neues Konto startet offen, geschlossen angelegtes mit Datum
await db.query(`insert into profiles(id,company_id,role,full_name,email,active,closed_at) values ('${N2}','${C1}','mitarbeiter','Nils Noch','n2',true,'2020-01-01')`);
ok((await prof(N2)).closed_at === null, 'Neues aktives Konto: kein Datum, auch wenn eines mitgegeben wird');

console.log(fails ? `\n${fails} Fehler` : '\nAlle Konten-Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
