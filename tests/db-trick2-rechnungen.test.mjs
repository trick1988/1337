// Prüft «Rechnungen von Trick2» (0021_trick2_rechnungen.sql) gegen PGlite: Nur der Superadmin sieht und ändert die Angaben von Trick2,
// erstellt Lizenzrechnungen (Nummer pro Jahr, Zeitraum, Beträge mit MWST und 5-Rappen-Rundung, Adresse als Schnappschuss) und setzt den Status;
// ohne Adresse und IBAN keine Rechnung; Passwort des Postfachs im Vault, lesen nur die Service-Rolle; Firmen sehen nichts.
// Start: node tests/db-trick2-rechnungen.test.mjs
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
  '0016_mahnwesen.sql', '0017_spesen.sql', '0018_rechte_personen.sql', '0019_lizenzen_anfordern.sql', '0020_trick2_unsichtbar.sql']) await db.exec(read(f));
await db.exec('grant usage on schema public to service_role;');

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
const S = id('99'), A = id('a1'), E1 = id('e1'), B = id('b1'), C1 = id('c1'), C2 = id('c2');
await db.exec(`
  insert into auth.users(id,email) values ('${S}','s'),('${A}','a'),('${E1}','e1'),('${B}','b');
  insert into companies(id,name,license_count,price_per_license,address) values ('${C1}','Firma 1 AG',3,40,'Tössfeldstrasse 30, 8406 Winterthur'),('${C2}','Firma 2',2,40,null);
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${S}',null,'superadmin','Sepp Super','s@trick2.com',true),
    ('${A}','${C1}','admin','Anna Admin','Anna@Firma1.ch',true), ('${E1}','${C1}','mitarbeiter','Emil Eins','e1@firma1.ch',true),
    ('${B}','${C2}','admin','Bea Fremd','b@firma2.ch',true);
  insert into company_settings(company_id, email) values ('${C1}', 'buchhaltung@firma1.ch') on conflict (company_id) do update set email = excluded.email;
`);
const mig = read('0021_trick2_rechnungen.sql');
await db.exec(mig);
ok(true, 'Migration 0021 läuft ohne Fehler');
await db.exec(mig);
ok(true, 'Migration 0021 läuft auch ein zweites Mal');

async function as(uid, q, role = 'authenticated') {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const rows = async (uid, q, role) => (await as(uid, q, role)).rows;
async function denied(uid, q, m, re, role) {
  try { const r = await as(uid, q, role); ok(r.affectedRows === 0 && !re, m + ' (keine Zeile betroffen)'); }
  catch (e) { ok(!re || re.test(e.message), m + ': ' + e.message.slice(0, 120)); }
}
const TO = `'{"name":"Firma 1 AG","contact":"Anna Admin","street":"Tössfeldstrasse 30","zip":"8406","city":"Winterthur","email":"Buchhaltung@Firma1.ch"}'::jsonb`;

// 1) Angaben von Trick2: nur der Superadmin
let b = await rows(S, 'select * from trick2_billing');
ok(b.length === 1 && b[0].email === 'info@trick2.com' && b[0].name === 'Trick2' && b[0].smtp_host === 'asmtp.mail.hostpoint.ch' && b[0].smtp_port === 465, 'Superadmin sieht die Angaben, Postfach info@trick2.com bei Hostpoint vorbelegt');
ok((await rows(A, 'select * from trick2_billing')).length === 0, 'Firmen-Admin sieht die Angaben von Trick2 nicht');
await denied(A, `update trick2_billing set iban = 'CH9300762011623852957' where id = 1`, 'Firmen-Admin ändert die Angaben nicht');
await denied(null, 'select * from trick2_billing', 'Ohne Login nichts', /permission denied/, 'anon');
await denied(S, `insert into trick2_billing(id) values (2)`, 'Keine zweite Zeile', /permission denied|violates/);

// 2) Ohne Adresse und IBAN keine Rechnung
await denied(S, `select create_trick2_invoice('${C1}', '2026-12-01', 1, ${TO})`, 'Ohne Adresse und IBAN von Trick2 keine Rechnung', /Adresse und IBAN/);
await denied(S, `update trick2_billing set iban = 'DE89370400440532013000' where id = 1`, 'Nur Schweizer oder Liechtensteiner IBAN', /tb_iban/);
await denied(S, `update trick2_billing set email = 'kein mail' where id = 1`, 'E-Mail wird geprüft', /tb_email/);
await denied(S, `update trick2_billing set name = E'Trick2\\nX' where id = 1`, 'Kein Zeilenumbruch im Namen', /tb_text/);
await as(S, `update trick2_billing set street = 'Bahnhofstrasse 1', zip = '8001', city = 'Zürich', iban = 'ch93 0076 2011 6238 5295 7', vat_rate = 8.1, payment_days = 20 where id = 1`);
b = await rows(S, 'select * from trick2_billing');
ok(b[0].iban === 'CH9300762011623852957', 'IBAN ohne Leerschläge und gross gespeichert');

// 3) Rechnungsadresse und E-Mail-Vorschläge der Firma
const ct = (await rows(S, `select trick2_billing_contact('${C1}') as c`))[0].c;
ok(ct.name === 'Firma 1 AG' && ct.address === 'Tössfeldstrasse 30, 8406 Winterthur' && ct.contact === 'Anna Admin', 'Kontakt: Name, Adresse und Admin der Firma');
ok(JSON.stringify(ct.emails.sort()) === JSON.stringify(['anna@firma1.ch', 'buchhaltung@firma1.ch']), 'E-Mail-Vorschläge: Firmen-E-Mail und Admin');
await denied(A, `select trick2_billing_contact('${C1}')`, 'Firmen-Admin fragt den Kontakt nicht ab', /Nicht erlaubt/);

// 4) Rechnung erstellen
await denied(A, `select create_trick2_invoice('${C1}', '2026-12-01', 1, ${TO})`, 'Firmen-Admin erstellt keine Rechnung', /Nicht erlaubt/);
await denied(S, `select create_trick2_invoice('${C1}', '2026-12-01', 2, ${TO})`, 'Nur 1, 3, 6 oder 12 Monate', /1, 3, 6 oder 12/);
await denied(S, `select create_trick2_invoice('${C2}', '2026-12-01', 1, '{"name":"Firma 2"}'::jsonb)`, 'Ohne Rechnungsadresse keine Rechnung', /Rechnungsadresse/);
await denied(S, `select create_trick2_invoice('${C1}', '2026-12-01', 1, '{"name":"X","street":"a","zip":"1","city":"b","email":"nein"}'::jsonb)`, 'Ungültige E-Mail abgelehnt', /gültige E-Mail/);
const y = new Date().getFullYear();
const r1 = (await rows(S, `select * from create_trick2_invoice('${C1}', '2026-12-15', 3, ${TO})`))[0];
ok(r1.number === `T2-${y}-001`, `Erste Nummer des Jahres: ${r1.number}`);
ok(String(r1.period_from).slice(0, 10) === '2026-12-01' || new Date(r1.period_from).toISOString().slice(0, 10) <= '2026-12-01', 'Zeitraum beginnt am Ersten des Monats');
const pf = (await rows(S, `select period_from::text a, period_to::text b, due_date - date as d from trick2_invoices where id = '${r1.id}'`))[0];
ok(pf.a === '2026-12-01' && pf.b === '2027-02-28' && pf.d === 20, `3 Monate: ${pf.a} bis ${pf.b}, zahlbar in 20 Tagen`);
ok(r1.licenses === 3 && Number(r1.price) === 40 && r1.months === 3, 'Lizenzen und Preis wie bei der Firma');
ok(Number(r1.net) === 360 && Number(r1.vat) === 29.16 && Number(r1.total) === 389.15, `Beträge: 360.00 + 29.16 MWST = ${r1.total} (auf 5 Rappen)`);
ok(r1.to_street === 'Tössfeldstrasse 30' && r1.to_zip === '8406' && r1.to_email === 'buchhaltung@firma1.ch' && r1.status === 'offen' && r1.created_by_name === 'Sepp Super', 'Adresse als Schnappschuss, E-Mail klein, Status offen');
const r2 = (await rows(S, `select * from create_trick2_invoice('${C1}', '2027-01-01', 1, ${TO}, 5, 35)`))[0];
ok(r2.number === `T2-${y}-002` && r2.licenses === 5 && Number(r2.price) === 35 && Number(r2.vat) === 14.18 && Number(r2.total) === 189.2, `Zweite Nummer, eigene Anzahl und Preis: ${r2.total}`);
await denied(S, `select create_trick2_invoice('${C1}', '2027-01-01', 1, ${TO}, 0)`, 'Mindestens 1 Lizenz', /1 bis 500/);

// 5) Wer sieht die Rechnungen?
ok((await rows(S, 'select id from trick2_invoices')).length === 2, 'Superadmin sieht alle Rechnungen');
ok((await rows(A, 'select id from trick2_invoices')).length === 0, 'Firmen-Admin sieht sie nicht (Trick2 bleibt unsichtbar)');
await denied(S, `update trick2_invoices set total = 1 where id = '${r1.id}'`, 'Beträge lassen sich nicht direkt ändern', /permission denied/);
await denied(S, `delete from trick2_invoices where id = '${r1.id}'`, 'Rechnungen lassen sich nicht löschen', /permission denied/);

// 6) Status
await as(S, `select set_trick2_invoice_status('${r1.id}', 'bezahlt', '2027-01-05')`);
let st = (await rows(S, `select status, paid_at::text p from trick2_invoices where id = '${r1.id}'`))[0];
ok(st.status === 'bezahlt' && st.p === '2027-01-05', 'Als bezahlt markiert, mit Datum');
await as(S, `select set_trick2_invoice_status('${r1.id}', 'versendet')`);
st = (await rows(S, `select status, paid_at from trick2_invoices where id = '${r1.id}'`))[0];
ok(st.status === 'versendet' && st.paid_at === null, 'Zahlung zurückgenommen: wieder versendet, ohne Datum');
await denied(S, `select set_trick2_invoice_status('${r1.id}', 'weg')`, 'Unbekannter Status abgelehnt', /Unbekannter Status/);
await denied(A, `select set_trick2_invoice_status('${r1.id}', 'bezahlt')`, 'Firmen-Admin setzt keinen Status', /Nicht erlaubt/);

// 7) Passwort des Postfachs
await denied(A, `select set_trick2_mail_password('geheim')`, 'Firmen-Admin speichert kein Passwort für Trick2', /Nicht erlaubt/);
ok((await rows(S, 'select set_trick2_mail_password(\'geheim-1\') as x'))[0].x === true, 'Superadmin speichert das Passwort');
ok((await rows(S, 'select trick2_mail_password_set() as x'))[0].x === true && (await rows(A, 'select trick2_mail_password_set() as x'))[0].x === false, 'Gespeichert: Superadmin sieht ja, Firma nein');
await denied(S, 'select trick2_mail_secret()', 'Auch der Superadmin liest das Passwort nicht', /permission denied/);
await denied(S, 'select * from trick2_mail_secrets', 'Tabelle mit dem Verweis bleibt verschlossen', /permission denied/);
ok((await rows(null, 'select trick2_mail_secret() as x', 'service_role'))[0].x === 'geheim-1', 'Die Edge Function (Service-Rolle) liest das Passwort');
await as(S, `select set_trick2_mail_password('geheim-2')`);
ok((await rows(null, 'select trick2_mail_secret() as x', 'service_role'))[0].x === 'geheim-2' && (await db.query('select count(*)::int n from vault.secrets')).rows[0].n === 1, 'Neues Passwort ersetzt das alte (ein Geheimnis)');
ok((await rows(S, 'select set_trick2_mail_password(\'\') as x'))[0].x === false && (await db.query('select count(*)::int n from vault.secrets')).rows[0].n === 0, 'Leer = entfernt, auch aus dem Vault');

// 8) Firma gelöscht: Rechnung bleibt
await db.exec(`delete from profiles where company_id = '${C1}'; delete from companies where id = '${C1}'`);
ok((await rows(S, `select company_id, to_name from trick2_invoices where id = '${r1.id}'`))[0]?.to_name === 'Firma 1 AG', 'Firma gelöscht: Rechnung bleibt mit Name und Adresse');

console.log(fails ? `\n${fails} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen bestanden');
process.exit(fails ? 1 : 0);
