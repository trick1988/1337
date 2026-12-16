// Prüft die «Meldung an …» nach dem Einsatz (0040_meldung.sql) gegen PGlite: E-Mail der Zentrale (nur gültige Adresse, nur Admin),
// Versandprotokoll mit Auftrag und Art «meldung», Angaben für die Meldung nur für erledigte Aufträge und nur für Personen, die den
// Auftrag abschliessen dürfen (wie complete_job), Postfach eingerichtet ja/nein, Rapport und Rechnung, bisher gesendete Meldungen,
// Push «Auftrag erledigt» nur an aktive Personen der Firma mit Einsatzplanung (nicht an sich selbst, höchstens eine in 10 Minuten).
// Start: node tests/db-meldung.test.mjs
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
  create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text, metadata jsonb, updated_at timestamptz default now());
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
await db.exec(`alter table storage.objects add column owner_id text; alter table storage.objects add column created_at timestamptz not null default now();`);
for (const f of ['0001_grundgeruest.sql', '0002_module.sql', '0003_personalplanung.sql', '0004_firmenlogo.sql', '0005_karte_takt.sql', '0006_team.sql', '0007_monitoring_artikel_fotos.sql',
  '0008_loehne_lager.sql', '0009_fahrzeug_belege.sql', '0010_pauschalen.sql', '0011_mailversand.sql', '0012_offerte_gestalten.sql', '0013_anfragen.sql', '0014_vertraege.sql', '0015_cockpit.sql',
  '0016_mahnwesen.sql', '0017_spesen.sql', '0018_rechte_personen.sql', '0019_lizenzen_anfordern.sql', '0020_trick2_unsichtbar.sql', '0021_trick2_rechnungen.sql', '0022_treuhand.sql',
  '0023_lizenzpreis.sql', '0024_module_auswahl.sql', '0025_module_sperre.sql', '0026_dateien_sperre.sql', '0027_biozid.sql', '0028_vorlagen.sql', '0029_sicherung.sql', '0030_zonen_zuweisen.sql',
  '0031_push.sql', '0032_artikel_eigene.sql', '0033_konten_schliessen.sql', '0034_registrierung.sql', '0035_plan_objekte.sql', '0036_rundgaenge.sql', '0037_maengel.sql',
  '0038_wachbuch.sql', '0039_schluessel.sql']) await db.exec(read(f));
await db.exec('grant usage on schema public to service_role;');

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
// A Admin · T Techniker (eigene Einsätze) · P zweiter Techniker im Team · O Technikerin, nicht eingeteilt · E Disponentin (bearbeiten, alle)
// X ohne Einsatzplanung · Z geschlossenes Konto · B Admin Firma 2 · S Superadmin
const A = id('a1'), T = id('71'), P = id('72'), O = id('73'), E = id('e1'), X = id('81'), Z = id('83'), B = id('b1'), S = id('99');
const C1 = id('c1'), C2 = id('c2'), K = id('41'), SI = id('51'), J1 = id('61'), J2 = id('62'), J3 = id('63'), JB = id('69');
await db.exec(`
  insert into auth.users(id,email) values ('${A}','a'),('${T}','t'),('${P}','p'),('${O}','o'),('${E}','e'),('${X}','x'),('${Z}','z'),('${B}','b'),('${S}','s');
  insert into companies(id,name,license_count) values ('${C1}','Muster Schädlingsbekämpfung AG',9),('${C2}','Andere GmbH',2);
  insert into company_modules(company_id, module_key) select '${C1}', key from modules;
  insert into company_modules(company_id, module_key) select '${C2}', key from modules;
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${A}','${C1}','admin','Reto Meier','a@muster.example',true), ('${T}','${C1}','mitarbeiter','Marco Keller','t@muster.example',true),
    ('${P}','${C1}','mitarbeiter','Lea Brunner','p@muster.example',true), ('${O}','${C1}','mitarbeiter','Olga Frei','o@muster.example',true),
    ('${E}','${C1}','mitarbeiter','Sandra Meier','e@muster.example',true), ('${X}','${C1}','mitarbeiter','Xaver Ohne','x@muster.example',true),
    ('${Z}','${C1}','mitarbeiter','Zora Weg','z@muster.example',true), ('${B}','${C2}','admin','Bea Andere','b@andere.example',true),
    ('${S}',null,'superadmin','Trick2 Inhaber','s',true);
  update profiles set active = false where id = '${Z}';
  insert into permissions(profile_id, module_key, can_edit, can_delete, scope) values
    ('${T}','einsatzplanung',false,false,'eigene'), ('${P}','einsatzplanung',false,false,'eigene'), ('${O}','einsatzplanung',false,false,'eigene'),
    ('${E}','einsatzplanung',true,false,'alle'), ('${X}','zeiterfassung',false,false,'eigene'), ('${Z}','einsatzplanung',false,false,'eigene');
  insert into company_settings(company_id) values ('${C1}'),('${C2}') on conflict do nothing;
  insert into customers(id, company_id, name, email) values ('${K}','${C1}','Bäckerei Frischknecht AG','buero@frischknecht.example');
  insert into sites(id, company_id, customer_id, name, street, zip, city) values ('${SI}','${C1}','${K}','Filiale Altstadt','Marktgasse 4','8400','Winterthur');
  insert into jobs(id,company_id,title,customer_id,site_id,date,start_time,end_time,assignee_id,team_ids,billing,contact_name,contact_email) values
    ('${J1}','${C1}','Mäusebekämpfung','${K}','${SI}','2026-12-15','08:00','09:00','${T}',array['${P}']::uuid[],'rechnung','Frau Frischknecht','filiale@frischknecht.example'),
    ('${J2}','${C1}','Kontrolle ohne Kunde',null,null,'2026-12-15','10:00','11:00','${T}','{}','ohne',null,null),
    ('${J3}','${C1}','Noch offen','${K}','${SI}','2026-12-16','08:00','09:00','${T}','{}','rechnung',null,null);
  insert into jobs(id,company_id,title,date,start_time,end_time,assignee_id) values ('${JB}','${C2}','Fremder Auftrag','2026-12-15','08:00','09:00','${B}');
  insert into storage.objects(bucket_id, name, owner_id) values ('files','${C1}/shared/rapport-1.pdf','${T}');
`);

const mig = read('0040_meldung.sql');
await db.exec(mig);
await db.exec(mig);
ok(true, 'Migration 0040 läuft ohne Fehler (auch zweimal)');

async function as(uid, q) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const rows = async (uid, q) => (await as(uid, q)).rows;
const q1 = async (q) => (await db.query(q)).rows[0];
const err = async (uid, q) => { try { await as(uid, q); return ''; } catch (e) { return e.message; } };
async function denied(uid, q, m, re) { const e = await err(uid, q); ok(!!e && (!re || re.test(e)), m + (e ? '' : ' (kein Fehler)')); }
async function anon(q) {
  await db.exec(`set role anon;`);
  try { await db.query(q); return ''; } catch (e) { return e.message; } finally { await db.exec(`reset role;`); }
}
const info = async (uid, j) => (await rows(uid, `select job_notify_info('${j}') as r`))[0].r;

// ---------- Zentrale ----------
await as(A, `update company_settings set central_email = 'zentrale@muster.example' where company_id = '${C1}'`);
ok((await q1(`select central_email from company_settings where company_id = '${C1}'`)).central_email === 'zentrale@muster.example', 'Admin hinterlegt die E-Mail der Zentrale');
await denied(A, `update company_settings set central_email = 'keine-adresse' where company_id = '${C1}'`, 'Ungültige Adresse abgelehnt', /cs_central_email/);
await denied(A, `update company_settings set central_email = '${'a'.repeat(195)}@x.example' where company_id = '${C1}'`, 'Zu lange Adresse abgelehnt', /cs_central_email/);
await as(T, `update company_settings set central_email = 'falsch@muster.example' where company_id = '${C1}'`);
ok((await q1(`select central_email from company_settings where company_id = '${C1}'`)).central_email === 'zentrale@muster.example', 'Mitarbeitende ändern die Zentrale nicht');
ok((await rows(T, `select central_email from company_settings`))[0]?.central_email === 'zentrale@muster.example', 'Mitarbeitende sehen die Adresse der Zentrale (für die Auswahl)');

// ---------- Rechte der Hilfsfunktionen ----------
ok(/permission denied/.test(await err(T, `select job_notify_can(j) from jobs j where id = '${J1}'`)), 'job_notify_can ist nicht direkt aufrufbar');
ok(/permission denied/.test(await anon(`select job_notify_info('${J1}')`)), 'Ohne Login keine Angaben');
ok(/permission denied/.test(await anon(`select job_notify_push('${J1}', array['${A}']::uuid[])`)), 'Ohne Login keine Push-Nachricht');

// ---------- Nur erledigte Aufträge ----------
await denied(T, `select job_notify_info('${J1}')`, 'Offener Auftrag: noch keine Meldung', /erst möglich, wenn der Auftrag erledigt ist/);
await denied(T, `select job_notify_push('${J1}', array['${A}']::uuid[])`, 'Offener Auftrag: keine Push-Nachricht', /erst möglich/);

// Abschliessen wie in der App: Rapport beim Kunden, Rechnungsentwurf (Stundensatz, Preis vorhanden)
const res = (await rows(T, `select complete_job('${J1}', 'Köder ersetzt, Eingänge abgedichtet', '08:00', '09:30', '${C1}/shared/rapport-1.pdf', 'Rapport-2026-12-15-Marktgasse-4.pdf') as r`))[0].r;
ok(!!res.document_id && !!res.invoice_id, 'Auftrag abgeschlossen: Rapport abgelegt und Rechnungsentwurf erstellt');
await rows(T, `select complete_job('${J2}', 'Rundgang ohne Befund', '10:00', '10:30', null, null) as r`);

// ---------- Angaben für die Meldung ----------
let i = await info(T, J1);
ok(i.company_id === C1 && i.job.title === 'Mäusebekämpfung' && i.job.date === '2026-12-15' && i.job.billing === 'rechnung', 'Techniker im Einsatz erhält die Angaben zum Auftrag');
ok(i.job.report === 'Köder ersetzt, Eingänge abgedichtet', 'Mit den ausgeführten Arbeiten aus dem Rapport');
ok(JSON.stringify(i.job.crew) === JSON.stringify(['Marco Keller', 'Lea Brunner']), 'Ausgeführt von: verantwortliche Person zuerst, dann das Team');
ok(i.job.contact_email === 'filiale@frischknecht.example' && i.job.contact_name === 'Frau Frischknecht', 'Kontaktperson vor Ort als Vorschlag');
ok(i.customer?.name === 'Bäckerei Frischknecht AG' && i.customer.email === 'buero@frischknecht.example', 'Kunde mit E-Mail');
ok(i.site?.street === 'Marktgasse 4' && i.site.zip === '8400' && i.site.city === 'Winterthur', 'Einsatzort');
ok(i.central_email === 'zentrale@muster.example', 'E-Mail der Zentrale');
ok(i.mail_ready === false, 'Postfach nicht eingerichtet: mail_ready = false');
ok(i.rapport?.path === `${C1}/shared/rapport-1.pdf` && i.rapport.name === 'Rapport-2026-12-15-Marktgasse-4.pdf', 'Rapport (PDF) mit Pfad und Namen');
ok(i.invoice?.id === res.invoice_id && i.invoice.status === 'entwurf' && Array.isArray(i.invoice.lines) && i.invoice.lines.length > 0, 'Rechnungsentwurf mit Positionen für das PDF');
ok(Array.isArray(i.sent) && i.sent.length === 0, 'Noch nichts gesendet');
ok((await info(P, J1)).job.id === J1, 'Person im Team erhält die Angaben auch');
ok((await info(E, J1)).job.id === J1, 'Disponentin (bearbeiten, alle) erhält die Angaben');
ok((await info(A, J1)).job.id === J1, 'Admin erhält die Angaben');
await denied(O, `select job_notify_info('${J1}')`, 'Nicht eingeteilte Technikerin: Auftrag nicht gefunden', /Auftrag nicht gefunden/);
await denied(X, `select job_notify_info('${J1}')`, 'Ohne Einsatzplanung: Auftrag nicht gefunden', /Auftrag nicht gefunden/);
await denied(B, `select job_notify_info('${J1}')`, 'Andere Firma: Auftrag nicht gefunden', /Auftrag nicht gefunden/);
await denied(Z, `select job_notify_info('${J1}')`, 'Geschlossenes Konto: keine Angaben');
await denied(T, `select job_notify_info('${id('dead')}')`, 'Unbekannter Auftrag: nicht gefunden', /Auftrag nicht gefunden/);
i = await info(T, J2);
ok(i.customer === null && i.site === null && i.rapport === null && i.invoice === null, 'Auftrag ohne Kunde: ohne Kunde, Rapport-PDF und Rechnung');

// Postfach eingerichtet: SMTP, Absender, Server und Passwort im Vault
await db.exec(`update company_settings set mail_mode = 'smtp', mail_from = 'info@muster.example', smtp_host = 'mail.muster.example', smtp_user = 'info@muster.example' where company_id = '${C1}'`);
ok((await info(T, J1)).mail_ready === false, 'Ohne Passwort gilt das Postfach als nicht eingerichtet');
await db.exec(`insert into mail_secrets(company_id, secret_id) values ('${C1}', gen_random_uuid())`);
ok((await info(T, J1)).mail_ready === true, 'Mit Passwort: mail_ready = true');
await db.exec(`update company_settings set mail_mode = 'programm' where company_id = '${C1}'`);
ok((await info(T, J1)).mail_ready === false, 'Versand über das eigene Mail-Programm: mail_ready = false');
await db.exec(`update company_settings set mail_mode = 'smtp' where company_id = '${C1}'`);

// Rechnung schon versendet: lässt sich nochmals mitschicken
await db.exec(`update invoices set status = 'versendet' where id = '${res.invoice_id}'`);
ok((await info(T, J1)).invoice?.status === 'versendet', 'Versendete Rechnung lässt sich nochmals mitschicken');

// ---------- Versandprotokoll ----------
await db.exec(`insert into mail_log(company_id, job_id, kind, recipients, subject, sent_by) values
  ('${C1}','${J1}','meldung','zentrale@muster.example','Auftrag erledigt: Mäusebekämpfung (Di 15.12.2026)','${T}')`);
await db.exec(`insert into mail_log(company_id, job_id, invoice_id, kind, recipients, subject, sent_by) values
  ('${C1}','${J1}','${res.invoice_id}','rechnung','buero@frischknecht.example','Rapport und Rechnung – Mäusebekämpfung','${T}')`);
ok((await q1(`select count(*)::int n from mail_log where job_id = '${J1}' and kind = 'meldung'`)).n === 1, 'Art «meldung» mit Auftrag im Versandprotokoll erlaubt');
ok(/mail_log_kind_check/.test(await (async () => { try { await db.query(`insert into mail_log(company_id, kind, recipients, subject) values ('${C1}','spam','x','y')`); return ''; } catch (e) { return e.message; } })()), 'Unbekannte Art weiterhin abgelehnt');
i = await info(T, J1);
ok(i.sent.length === 2 && i.sent.every((s) => s.by === 'Marco Keller') && i.sent.some((s) => s.recipients === 'zentrale@muster.example'), 'Bisher gesendete Meldungen mit Absender');
ok((await info(T, J2)).sent.length === 0, 'Nur die Meldungen dieses Auftrags');
ok((await rows(T, `select count(*)::int n from mail_log`))[0].n === 0, 'Techniker liest das Versandprotokoll nicht direkt (nur über die Meldung)');

// ---------- Push «Auftrag erledigt» ----------
const pushes = async (j) => (await db.query(`select profile_id, data from push_outbox where kind = 'job' and op = 'done' and ref = '${j}' order by created_at, profile_id`)).rows;
let n = (await rows(T, `select job_notify_push('${J1}', array['${A}','${P}','${X}','${Z}','${T}','${B}','${S}','${O}',null]::uuid[]) as n`))[0].n;
let pu = await pushes(J1);
ok(n === 3 && pu.length === 3, 'Push an 3 Personen (Admin, Team, Technikerin mit Einsatzplanung)');
ok(pu.map((p) => p.profile_id).sort().join() === [A, P, O].sort().join(), 'Nicht an sich selbst, Konto zu, ohne Einsatzplanung, andere Firma oder Superadmin');
ok(pu.every((p) => p.data.by === 'Marco Keller' && p.data.title === 'Mäusebekämpfung' && p.data.date === '2026-12-15' && /Filiale Altstadt/.test(p.data.place ?? '')), 'Push mit Auftrag, Datum, Ort und «gemeldet von»');
n = (await rows(T, `select job_notify_push('${J1}', array['${A}','${P}']::uuid[]) as n`))[0].n;
ok(n === 0 && (await pushes(J1)).length === 3, 'Höchstens eine Push-Nachricht pro Person und Auftrag in 10 Minuten');
n = (await rows(E, `select job_notify_push('${J2}', array['${T}']::uuid[]) as n`))[0].n;
ok(n === 1, 'Disponentin meldet einen anderen Auftrag');
await db.exec(`update push_outbox set created_at = now() - interval '11 minutes' where op = 'done' and ref = '${J1}' and profile_id = '${A}'`);
n = (await rows(P, `select job_notify_push('${J1}', array['${A}']::uuid[]) as n`))[0].n;
ok(n === 1, 'Nach 10 Minuten wieder möglich (auch von einer Person im Team)');
await denied(T, `select job_notify_push('${J1}', array[${Array.from({ length: 21 }, (_, k) => `'${id('9' + String(k).padStart(3, '0'))}'`).join(',')}]::uuid[])`, 'Höchstens 20 Personen pro Meldung', /Höchstens 20/);
await denied(O, `select job_notify_push('${J1}', array['${A}']::uuid[])`, 'Nicht eingeteilte Technikerin sendet keine Meldung', /Auftrag nicht gefunden/);
await denied(X, `select job_notify_push('${J1}', array['${A}']::uuid[])`, 'Ohne Einsatzplanung keine Meldung', /Auftrag nicht gefunden/);
await denied(B, `select job_notify_push('${J1}', array['${A}']::uuid[])`, 'Andere Firma meldet nicht', /Auftrag nicht gefunden/);
ok((await rows(T, `select job_notify_push('${J1}', null) as n`))[0].n === 0, 'Ohne Personen: keine Push-Nachricht');
await denied(T, `insert into push_outbox(company_id, profile_id, kind, op, ref, data) values ('${C1}','${A}','job','done','${J1}','{}')`, 'Push-Nachrichten nur über die Funktion');
ok(/push_outbox_op_check/.test(await (async () => { try { await db.query(`insert into push_outbox(company_id, profile_id, kind, op, ref, data) values ('${C1}','${A}','job','gemeldet','${J1}','{}')`); return ''; } catch (e) { return e.message; } })()), 'Unbekannte Art der Push-Nachricht abgelehnt');

// Wieder geöffnet: keine Meldung mehr, bis er erneut erledigt ist
await as(T, `update jobs set status = 'geplant' where id = '${J1}'`);
await denied(T, `select job_notify_info('${J1}')`, 'Wieder geöffneter Auftrag: keine Meldung', /erst möglich/);

// Auftrag gelöscht: Protokoll bleibt, ohne Auftrag
await db.exec(`delete from invoices where job_id = '${J1}'; delete from customer_documents where job_id = '${J1}'; delete from push_outbox where ref = '${J1}'; delete from jobs where id = '${J1}'`);
ok((await q1(`select count(*)::int n from mail_log where company_id = '${C1}' and job_id is null and kind = 'meldung'`)).n === 1, 'Auftrag gelöscht: Versandprotokoll bleibt (ohne Auftrag)');

console.log(fails ? `\n${fails} Fehler` : '\nAlle Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
