// Prüft den E-Mail-Versand (0011_mailversand.sql) gegen PGlite: Einstellungen und ihre Prüfungen,
// Passwort des Postfachs nur verschlüsselt (Vault, hier nachgebaut) und für kein Login lesbar,
// wer senden darf, Versandprotokoll, Aufräumen beim Löschen der Firma.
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
for (const f of ['0001_grundgeruest.sql', '0002_module.sql', '0003_personalplanung.sql', '0004_firmenlogo.sql', '0005_karte_takt.sql', '0006_team.sql', '0007_monitoring_artikel_fotos.sql', '0008_loehne_lager.sql', '0009_fahrzeug_belege.sql', '0010_pauschalen.sql']) await db.exec(read(f));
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
await db.exec(read('0011_mailversand.sql'));
await db.exec(read('0011_mailversand.sql'));
ok(true, 'Migration 0011 läuft ohne Fehler, auch zweimal');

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

// ---------- Einstellungen ----------
const st = await q1(`select mail_mode, smtp_port, mail_bcc, mail_from from company_settings where company_id='${C1}'`);
ok(st.mail_mode === 'programm' && st.smtp_port === 465 && st.mail_bcc === true && st.mail_from === null, 'Standard: eigenes Mail-Programm, Port 465, Kopie an mich');
await as(A, `update company_settings set mail_mode='smtp', mail_from='buchhaltung@firma1.ch', mail_name='Firma 1 Buchhaltung', smtp_host='asmtp.mail.hostpoint.ch', smtp_port=587, smtp_user='buchhaltung@firma1.ch' where company_id='${C1}'`);
const st2 = await q1(`select * from company_settings where company_id='${C1}'`);
ok(st2.mail_mode === 'smtp' && st2.mail_from === 'buchhaltung@firma1.ch' && st2.email === 'info@firma1.ch' && st2.smtp_port === 587, 'Admin wählt den Versand über das Postfach, eigene Absenderadresse neben der Firmen-E-Mail');
await denied(B, `update company_settings set mail_from='b@firma1.ch' where company_id='${C1}'`, 'Buchhaltung ändert die Einstellungen nicht (nur Admin)');
await denied(A, `update company_settings set mail_mode='server' where company_id='${C1}'`, 'Nur «programm» oder «smtp»', /check|violates/i);
await denied(A, `update company_settings set mail_from='keine-adresse' where company_id='${C1}'`, 'Absender muss eine E-Mail-Adresse sein', /check|violates/i);
await denied(A, `update company_settings set mail_from=E'a@b.ch\\r\\nBcc: x@y.ch' where company_id='${C1}'`, 'Kein Zeilenumbruch in der Absenderadresse', /check|violates/i);
await denied(A, `update company_settings set mail_name=E'Firma\\nBcc: x' where company_id='${C1}'`, 'Kein Zeilenumbruch im Absendernamen', /check|violates/i);
await denied(A, `update company_settings set smtp_host='127.0.0.1' where company_id='${C1}'`, 'Keine IP-Adresse als Mailserver', /check|violates/i);
await denied(A, `update company_settings set smtp_host='localhost' where company_id='${C1}'`, 'Kein «localhost» als Mailserver', /check|violates/i);
await denied(A, `update company_settings set smtp_host='mail.firma.ch:25' where company_id='${C1}'`, 'Kein Port im Servernamen', /check|violates/i);
await denied(A, `update company_settings set smtp_port=25 where company_id='${C1}'`, 'Nur Port 465 oder 587 (verschlüsselt)', /check|violates/i);
ok((await one(T, `select smtp_host, mail_from from company_settings`)).smtp_host === 'asmtp.mail.hostpoint.ch', 'Server und Absender sind für die Firma lesbar (kein Geheimnis)');

// ---------- Passwort des Postfachs ----------
await denied(B, `select set_mail_password('geheim')`, 'Nur der Admin speichert das Passwort', /Nicht erlaubt/);
await denied(X, `select 1 from mail_secrets`, 'Kein Login liest die Tabelle mail_secrets', /permission denied/);
ok((await one(A, `select mail_password_set() v`)).v === false, 'Noch kein Passwort hinterlegt');
ok((await one(A, `select set_mail_password('Erst-Passw0rt!') v`)).v === true, 'Admin speichert das Passwort');
ok((await one(A, `select mail_password_set() v`)).v === true && (await one(B, `select mail_password_set() v`)).v === true, 'Admin und Buchhaltung sehen: Passwort ist hinterlegt (ohne es zu sehen)');
ok((await one(X, `select mail_password_set() v`)).v === false, 'Andere Firma: kein Passwort');
const v1 = await q1(`select count(*)::int n, min(secret) s from vault.secrets`);
ok(v1.n === 1 && v1.s === 'Erst-Passw0rt!', 'Passwort liegt im Vault');
await denied(A, `select * from mail_secrets`, 'Auch der Admin liest das Passwort nicht zurück', /permission denied/);
await denied(A, `select * from vault.decrypted_secrets`, 'Kein Login liest den Vault', /permission denied/);
await denied(A, `select mail_secret('${C1}')`, 'Kein Login ruft mail_secret() auf', /permission denied/);
await denied(B, `select mail_secret('${C1}')`, 'Auch die Buchhaltung nicht', /permission denied/);
ok((await as(null, `select mail_secret('${C1}') v`, 'service_role')).rows[0].v === 'Erst-Passw0rt!', 'Nur die Service-Rolle (Edge Function) liest das Passwort');
const sid = (await q1(`select secret_id from mail_secrets where company_id='${C1}'`)).secret_id;
await as(A, `select set_mail_password('Neu-Passw0rt!')`);
const v2 = await q1(`select count(*)::int n, min(secret) s from vault.secrets`);
ok(v2.n === 1 && v2.s === 'Neu-Passw0rt!' && (await q1(`select secret_id from mail_secrets where company_id='${C1}'`)).secret_id === sid, 'Neues Passwort ersetzt das alte (kein zweiter Eintrag)');
await denied(A, `select set_mail_password(E'a\\nb')`, 'Kein Zeilenumbruch im Passwort', /Zeilenumbruch/);
await denied(A, `select set_mail_password(repeat('x', 201))`, 'Höchstens 200 Zeichen', /zu lang/);
ok((await one(X, `select set_mail_password('Fremd-Pw') v`)).v === true, 'Andere Firma speichert ihr eigenes Passwort');
ok((await as(null, `select mail_secret('${C1}') a, mail_secret('${C2}') b`, 'service_role')).rows[0].a === 'Neu-Passw0rt!', 'Jede Firma hat ihr eigenes Passwort');
ok((await one(A, `select set_mail_password('') v`)).v === false && (await one(A, `select mail_password_set() v`)).v === false, 'Leeres Passwort entfernt es');
ok((await q1(`select count(*)::int n from vault.secrets where name = 'trick2-mail-${C1}'`)).n === 0, 'Entfernt: auch aus dem Vault gelöscht');
const logs = (await db.query(`select action from audit_log where company_id='${C1}' and action like 'E-Mail-Versand%' order by created_at`)).rows.map((r) => r.action);
ok(logs.length === 3 && logs.every((a) => !/Passw0rt/.test(a)), `Protokoll: gespeichert, gespeichert, entfernt (ohne das Passwort): ${logs.join(' · ')}`);
await as(A, `select set_mail_password('Wieder-da1')`);

// ---------- Wer darf senden? ----------
ok((await one(A, `select mail_company() v`)).v === C1, 'Admin darf Belege senden');
ok((await one(B, `select mail_company() v`)).v === C1, 'Buchhaltung mit «bearbeiten» darf Belege senden');
ok((await one(R, `select mail_company() v`)).v === null, 'Buchhaltung nur lesen: nicht senden');
ok((await one(T, `select mail_company() v`)).v === null, 'Techniker ohne Buchhaltung: nicht senden');
await db.exec(`update companies set status='gesperrt' where id='${C1}'`);
ok((await one(A, `select mail_company() v`)).v === null, 'Gesperrte Firma: niemand sendet');
await db.exec(`update companies set status='aktiv' where id='${C1}'`);
await db.exec(`update profiles set active=false where id='${B}'`);
ok((await one(B, `select mail_company() v`)).v === null, 'Deaktivierter Zugang: nicht senden');
await db.exec(`update profiles set active=true where id='${B}'`);

// ---------- Versandprotokoll ----------
await denied(A, `insert into mail_log(company_id,kind,recipients,subject) values ('${C1}','rechnung','k@kunde.ch','x')`, 'Logins schreiben kein Versandprotokoll (nur die Edge Function)', /permission denied/);
await db.exec(`insert into mail_log(company_id,invoice_id,kind,recipients,subject,sent_by) values ('${C1}','${INV}','rechnung','k@kunde.ch','Rechnung R-1','${B}'), ('${C2}','${INV2}','rechnung','f@fremd.ch','Fremd','${X}')`);
ok((await rows(A, `select subject from mail_log`)).map((r) => r.subject).join() === 'Rechnung R-1', 'Admin sieht das Protokoll der eigenen Firma');
ok((await rows(B, `select subject from mail_log`)).length === 1 && (await rows(R, `select subject from mail_log`)).length === 1, 'Buchhaltung (auch nur lesen) sieht das Protokoll');
ok((await rows(T, `select subject from mail_log`)).length === 0, 'Techniker ohne Buchhaltung sieht nichts');
await denied(B, `update mail_log set recipients='x@y.ch'`, 'Protokoll ist nicht änderbar', /permission denied/);
await denied(A, `delete from mail_log`, 'Protokoll ist nicht löschbar', /permission denied/);
await db.exec(`delete from invoices where id='${INV}'`);
ok((await q1(`select invoice_id from mail_log where company_id='${C1}'`)).invoice_id === null, 'Beleg gelöscht: Protokolleintrag bleibt');

// ---------- Firma löschen ----------
await db.exec(`delete from profiles where company_id='${C2}'; delete from companies where id='${C2}'`);
ok((await q1(`select count(*)::int n from vault.secrets where name = 'trick2-mail-${C2}'`)).n === 0 && (await q1(`select count(*)::int n from vault.secrets`)).n === 1, 'Firma gelöscht: ihr Passwort ist auch aus dem Vault weg, das der anderen bleibt');

console.log(fails ? `\n${fails} Fehler` : '\nAlle Prüfungen zum E-Mail-Versand bestanden.');
process.exit(fails ? 1 : 0);
