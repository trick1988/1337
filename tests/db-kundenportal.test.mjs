// Prüft das Kundenportal (0099_kundenportal.sql) gegen PGlite: Modul nur für Firmen mit allen Modulen; ein Kundenlogin sieht
// über die normalen Tabellen nichts, über die Funktionen nur die Angaben seines Kunden (Termine, Dokumente, Rechnungen,
// Offerten, Pläne, Biozide) und nur Dateien dazu; Offerte annehmen oder ablehnen; Anfrage stellen; deaktivierter Zugang,
// gesperrte Firma und abgeschaltetes Modul; Zugänge verwalten; ein Login gehört nie zu zwei Firmen oder zu Mitarbeitenden.
// Start: node tests/db-kundenportal.test.mjs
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
  '0023_lizenzpreis.sql', '0024_module_auswahl.sql', '0025_module_sperre.sql', '0026_dateien_sperre.sql', '0027_biozid.sql', '0028_vorlagen.sql', '0029_sicherung.sql', '0030_zonen_zuweisen.sql',
  '0031_push.sql', '0032_artikel_eigene.sql', '0033_konten_schliessen.sql', '0034_registrierung.sql', '0035_plan_objekte.sql', '0036_rundgaenge.sql']) await db.exec(read(f));
await db.exec('grant usage on schema public to service_role;');

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
// A Admin Firma 1 · T Mitarbeiter mit Kunden (lesen) · E Mitarbeiterin mit Kundenportal (bearbeiten) · B Admin Firma 2 · Z Admin Firma 3 (einzelne Module)
// U1 Kundenlogin (Bäckerei) · U2 Kundenlogin (Hotel) · U3 deaktiviert · U9 Kundenlogin der Firma 2
const A = id('a1'), T = id('71'), E = id('e1'), B = id('b1'), Z = id('f1');
const U1 = id('d01'), U2 = id('d02'), U3 = id('d03'), U9 = id('d09'), NEW = id('d07');
const C1 = id('c1'), C2 = id('c2'), C3 = id('c3');
const K1 = id('41'), K2 = id('42'), KB = id('49'), S1 = id('51'), S2 = id('52'), SB = id('59');
const J1 = id('61'), J2 = id('62'), J3 = id('63'), J4 = id('64'), J5 = id('65');
const R1 = id('81'), R2 = id('82'), O1 = id('83'), O2 = id('84'), O3 = id('85'), O4 = id('86'), OB = id('89');
const P1 = id('91'), P2 = id('92'), P3 = id('93'), I1 = id('9a'), I2 = id('9b'), PH = id('9c');
const PU1 = id('a01'), PU2 = id('a02'), PU3 = id('a03'), PU9 = id('a09');
const f = (c, n) => `${c}/shared/${n}`;
await db.exec(`
  insert into auth.users(id,email) values ('${A}','a@muster.ch'),('${T}','t@muster.ch'),('${E}','e@muster.ch'),('${B}','b@andere.ch'),('${Z}','z@dritte.ch'),
    ('${U1}','kurt@baeckerei.ch'),('${U2}','hotel@beispiel.ch'),('${U3}','alt@baeckerei.ch'),('${U9}','kunde@andere.ch'),('${NEW}','neu@kunde.ch');
  insert into companies(id,name,license_count) values ('${C1}','Muster Schädlingsbekämpfung AG',8),('${C2}','Andere GmbH',2),('${C3}','Dritte AG',2);
  insert into company_modules(company_id, module_key) select '${C1}', key from modules;
  insert into company_modules(company_id, module_key) select '${C2}', key from modules;
  insert into company_modules(company_id, module_key) values ('${C3}', 'kunden'), ('${C3}', 'zeiterfassung');
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${A}','${C1}','admin','Anna Admin','a@muster.ch',true), ('${T}','${C1}','mitarbeiter','Toni Technik','t@muster.ch',true),
    ('${E}','${C1}','mitarbeiter','Edith Dispo','e@muster.ch',true), ('${B}','${C2}','admin','Bea Andere','b@andere.ch',true),
    ('${Z}','${C3}','admin','Zora Dritte','z@dritte.ch',true);
  insert into permissions(profile_id, module_key, can_edit, can_delete, scope) values ('${T}','kunden',false,false,'alle'), ('${E}','kunden',true,false,'alle');
  insert into customers(id, company_id, name, kind, street, zip, city, phone) values
    ('${K1}', '${C1}', 'Bäckerei Frischknecht AG', 'firma', 'Marktgasse 12', '8400', 'Winterthur', '052 111 22 33'),
    ('${K2}', '${C1}', 'Hotel Beispiel', 'firma', 'Seestrasse 88', '8002', 'Zürich', null),
    ('${KB}', '${C2}', 'Fremdkunde', 'privat', null, null, null, null);
  insert into sites(id, company_id, customer_id, name, street, zip, city) values
    ('${S1}', '${C1}', '${K1}', 'Produktion', 'Industriestrasse 5', '8404', 'Winterthur'), ('${S2}', '${C1}', '${K2}', 'Hauptgebäude', 'Seestrasse 88', '8002', 'Zürich'),
    ('${SB}', '${C2}', '${KB}', 'Haus', null, null, 'Bern');
  insert into jobs(id, company_id, title, customer_id, site_id, date, start_time, end_time, status, notes) values
    ('${J1}', '${C1}', 'Monitoring-Kontrolle', '${K1}', '${S1}', current_date + 5, '08:00', '09:00', 'geplant', 'Hund im Hof, Achtung'),
    ('${J2}', '${C1}', 'Mäusebekämpfung', '${K1}', '${S1}', current_date - 20, '10:00', '11:00', 'erledigt', null),
    ('${J3}', '${C1}', 'Kontrolle Hotel', '${K2}', '${S2}', current_date + 3, '14:00', '15:00', 'geplant', null),
    ('${J4}', '${C1}', 'Abgesagter Termin', '${K1}', '${S1}', current_date + 8, '08:00', '09:00', 'abgesagt', null),
    ('${J5}', '${C1}', 'Alter Termin', '${K1}', '${S1}', current_date - 900, '08:00', '09:00', 'erledigt', null);
  insert into customer_documents(company_id, customer_id, site_id, job_id, kind, title, file_path, file_name) values
    ('${C1}', '${K1}', '${S1}', '${J2}', 'rapport', 'Rapport Mäusebekämpfung', '${f(C1, 'r1.pdf')}', 'Rapport.pdf'),
    ('${C1}', '${K1}', null, null, 'andere', 'Interne Notiz', '${f(C1, 'intern.pdf')}', 'Intern.pdf'),
    ('${C1}', '${K2}', null, null, 'vertrag', 'Vertrag Hotel', '${f(C1, 'k2.pdf')}', 'Vertrag.pdf'),
    ('${C2}', '${KB}', null, null, 'rapport', 'Fremder Rapport', '${f(C2, 'fremd.pdf')}', 'Fremd.pdf');
  insert into invoices(id, company_id, kind, number, title, customer_id, job_id, date, due_date, status, lines, vat_rate, layout) values
    ('${R1}', '${C1}', 'rechnung', 'R-2026-001', 'Mäusebekämpfung', '${K1}', '${J2}', current_date - 19, current_date + 11, 'versendet', '[{"text":"Bekämpfung","qty":1,"unit":"Pauschal","price":300}]', 8.1, null),
    ('${R2}', '${C1}', 'rechnung', 'R-2026-002', 'Entwurf', '${K1}', null, current_date, current_date + 30, 'entwurf', '[]', 8.1, null),
    ('${O1}', '${C1}', 'offerte', 'O-2026-001', 'Monitoring 2027', '${K1}', null, current_date - 2, current_date + 28, 'versendet', '[{"text":"Kontrolle","qty":12,"unit":"Besuch","price":240}]', 8.1,
      '{"pages":[{"id":"p1","sections":[{"id":"s1","kind":"text","title":"Bild","images":[{"path":"${f(C1, 'offerte.jpg')}","w":800,"h":600}]},{"id":"s2","kind":"total"}]}]}'),
    ('${O2}', '${C1}', 'offerte', 'O-2026-002', 'Entwurf', '${K1}', null, current_date, current_date + 30, 'entwurf', '[]', 8.1, null),
    ('${O3}', '${C1}', 'offerte', 'O-2026-003', 'Abgelaufen', '${K1}', null, current_date - 60, current_date - 30, 'versendet', '[]', 8.1, null),
    ('${O4}', '${C1}', 'offerte', 'O-2026-004', 'Hotel', '${K2}', null, current_date, current_date + 30, 'versendet', '[]', 8.1, null),
    ('${OB}', '${C2}', 'offerte', 'O-2026-001', 'Fremd', '${KB}', null, current_date, current_date + 30, 'versendet', '[]', 8.1, null);
  insert into payments(company_id, invoice_id, date, amount, created_by) values ('${C1}', '${R1}', current_date - 1, 100, null);
  insert into plans(id, company_id, customer_id, site_id, name, kind, file_path, width, height) values
    ('${P1}', '${C1}', '${K1}', '${S1}', 'Produktion EG', 'plan', '${f(C1, 'plan1.png')}', 1000, 700),
    ('${P2}', '${C1}', null, '${S1}', 'Lager', 'plan', '${f(C1, 'plan2.png')}', 1000, 700),
    ('${P3}', '${C1}', '${K2}', '${S2}', 'Hotel Keller', 'plan', '${f(C1, 'plan3.png')}', 1000, 700);
  insert into plan_articles(company_id, key, name, prefix, color, shape) values ('${C1}', 'box', 'Köderbox', 'KP', '#2563EB', 'square');
  insert into plan_items(id, company_id, plan_id, article, code, x, y, status, checked_at) values
    ('${I1}', '${C1}', '${P1}', 'box', 'KP001', 100, 100, 'ok', now() - interval '3 days'),
    ('${I2}', '${C1}', '${P1}', 'box', 'KP002', 200, 100, 'befall', now() - interval '3 days');
  insert into plan_item_photos(id, company_id, item_id, plan_id, file_path, taken_on, created_by) values ('${PH}', '${C1}', '${I2}', '${P1}', '${f(C1, 'foto.jpg')}', current_date - 3, null);
  insert into company_settings(company_id, iban, email, logo_path, smtp_host, smtp_user) values ('${C1}', 'CH4431999123000889012', 'info@muster.ch', '${f(C1, 'logo.png')}', 'mail.muster.ch', 'geheim@muster.ch');
  insert into biocides(id, company_id, name, unit) values ('${id('b01')}', '${C1}', 'Mausköder X', 'g'), ('${id('b02')}', '${C1}', 'Hotelmittel', 'g');
  insert into biocide_uses(company_id, date, biocide_id, qty, customer_id, site_id) values
    ('${C1}', current_date - 20, '${id('b01')}', 50, '${K1}', '${S1}'),
    ('${C1}', current_date - 10, '${id('b02')}', 10, '${K2}', '${S2}');
  insert into storage.objects(bucket_id, name) select 'files', x from unnest(array['${f(C1, 'r1.pdf')}', '${f(C1, 'intern.pdf')}', '${f(C1, 'k2.pdf')}', '${f(C2, 'fremd.pdf')}',
    '${f(C1, 'plan1.png')}', '${f(C1, 'plan2.png')}', '${f(C1, 'plan3.png')}', '${f(C1, 'foto.jpg')}', '${f(C1, 'logo.png')}', '${f(C1, 'offerte.jpg')}', '${f(C1, 'lohn.pdf')}']) x;
  insert into push_subscriptions(company_id, profile_id, endpoint, p256dh, auth) values ('${C1}', '${A}', 'https://fcm.googleapis.com/x', 'k', 'a');
`);

// ---------- Migration ----------
const mig = read('0099_kundenportal.sql');
await db.exec(mig);
ok(true, 'Migration 0099 läuft ohne Fehler');
await db.exec(`update customer_documents set in_portal = false where title = 'Interne Notiz'`);
const mods = async (c) => (await db.query(`select module_key from company_modules where company_id = '${c}'`)).rows.map((r) => r.module_key);
ok((await db.query(`select label from modules where key = 'kundenportal'`)).rows[0]?.label === 'Kundenportal', 'Neues Modul «Kundenportal» ist eingetragen');
ok((await mods(C1)).includes('kundenportal') && (await mods(C2)).includes('kundenportal'), 'Firmen mit allen Modulen bekommen es');
ok(!(await mods(C3)).includes('kundenportal'), 'Firma mit einzelnen Modulen bekommt es nicht');
await db.exec(`delete from company_modules where company_id = '${C2}' and module_key = 'kundenportal'`);
await db.exec(mig);
ok(!(await mods(C2)).includes('kundenportal'), 'Zweiter Lauf: schaltet ein abgeschaltetes Modul nicht wieder ein');
await db.exec(`insert into company_modules(company_id, module_key) values ('${C2}', 'kundenportal')`);
ok((await db.query(`select count(*)::int n from customer_documents where in_portal`)).rows[0].n === 3, 'Dokumente sind im Portal sichtbar, ausser den ausgeblendeten');

await db.exec(`
  insert into portal_users(id, company_id, customer_id, user_id, name, email, created_by) values
    ('${PU1}', '${C1}', '${K1}', '${U1}', 'Kurt Frischknecht', 'Kurt@Baeckerei.ch ', '${A}'),
    ('${PU2}', '${C1}', '${K2}', '${U2}', 'Hotel Empfang', 'hotel@beispiel.ch', '${A}'),
    ('${PU3}', '${C1}', '${K1}', '${U3}', 'Alter Zugang', 'alt@baeckerei.ch', '${A}'),
    ('${PU9}', '${C2}', '${KB}', '${U9}', 'Fremd Kunde', 'kunde@andere.ch', '${B}');
  update portal_users set active = false where id = '${PU3}';
`);
ok((await db.query(`select email from portal_users where id = '${PU1}'`)).rows[0].email === 'kurt@baeckerei.ch', 'E-Mail wird klein und ohne Leerzeichen gespeichert');

async function as(uid, q) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const err = async (uid, q) => { try { await as(uid, q); return ''; } catch (e) { return e.message; } };
const one = async (uid, q) => (await as(uid, q)).rows[0];
/** als Datenbank-Inhaber (wie die Edge Function mit der Service-Rolle): nur die Trigger prüfen */
const errSu = async (q) => { try { await db.exec(q); return ''; } catch (e) { return e.message; } };
const data = async (uid, acc = PU1) => (await one(uid, `select portal_data('${acc}') d`)).d;

// ---------- Wer ist angemeldet? ----------
const me1 = (await one(U1, 'select portal_me() m')).m;
ok(me1.length === 1 && me1[0].id === PU1 && me1[0].customer_name === 'Bäckerei Frischknecht AG' && me1[0].company_name === 'Muster Schädlingsbekämpfung AG' && me1[0].must_change === true,
  'portal_me: Zugang mit Kunde, Firma und «Startpasswort ändern»');
ok(me1[0].logo_path === f(C1, 'logo.png'), 'portal_me: mit Logo der Firma');
ok((await one(A, 'select portal_me() m')).m.length === 0, 'Mitarbeitende haben keinen Zugang zum Kundenportal');
ok((await one(U3, 'select portal_me() m')).m.length === 0, 'Deaktivierter Zugang: keine Zugänge');

// ---------- Normale Tabellen: nichts ----------
const tables = (await db.query(`select tablename from pg_tables where schemaname = 'public' and tablename <> 'modules' order by 1`)).rows.map((r) => r.tablename);
const leaks = [];
for (const t of tables) {
  try { const n = (await as(U1, `select count(*)::int n from public.${t}`)).rows[0].n; if (n > 0) leaks.push(`${t} (${n})`); } catch { /* kein Zugriff: gut */ }
}
ok(leaks.length === 0, `Kundenlogin liest keine einzige Tabelle direkt (${tables.length} Tabellen geprüft)${leaks.length ? ': ' + leaks.join(', ') : ''}`);
ok(/permission|denied/i.test(await err(U1, `insert into portal_users(company_id, customer_id, user_id, name, email) values ('${C1}', '${K2}', '${U1}', 'Ich', 'x@y.ch')`)),
  'Kundenlogin kann sich keinen weiteren Zugang eintragen');
ok(/permission|denied/i.test(await err(U1, `update portal_users set active = true where id = '${PU3}'`)), 'Zugänge lassen sich nicht direkt ändern');
const rpcErr = await err(U1, `select cockpit_data('${C1}')`) || await err(U1, `select next_invoice_number('rechnung')`);
ok(rpcErr !== '' || (await one(U1, `select next_invoice_number('rechnung') n`)).n == null, 'Funktionen der Firma geben einem Kundenlogin nichts');

// ---------- Angaben des eigenen Kunden ----------
const d1 = await data(U1);
ok(d1.customer.name === 'Bäckerei Frischknecht AG' && d1.company.name === 'Muster Schädlingsbekämpfung AG', 'portal_data: eigener Kunde und Firma');
ok(d1.access.name === 'Kurt Frischknecht' && d1.modules.termine && d1.modules.rechnungen && d1.modules.anfrage, 'portal_data: Zugang und Bereiche der Firma');
ok(d1.sites.length === 1 && d1.sites[0].id === S1, 'Nur die eigenen Einsatzorte');
const jobIds = d1.jobs.map((j) => j.id);
ok(jobIds.includes(J1) && jobIds.includes(J2) && !jobIds.includes(J3) && !jobIds.includes(J4) && !jobIds.includes(J5),
  'Termine: nächste und erledigte des Kunden, ohne abgesagte, alte und fremde');
ok(!('notes' in d1.jobs[0]) && !JSON.stringify(d1).includes('Hund im Hof'), 'Interne Notizen der Termine bleiben verborgen');
ok(d1.docs.length === 1 && d1.docs[0].title === 'Rapport Mäusebekämpfung', 'Dokumente: nur sichtbare des eigenen Kunden');
const invIds = d1.invoices.map((i) => i.id);
ok(invIds.includes(R1) && invIds.includes(O1) && invIds.includes(O3) && !invIds.includes(R2) && !invIds.includes(O2) && !invIds.includes(O4) && !invIds.includes(OB),
  'Belege: versendete Rechnungen und Offerten des Kunden, ohne Entwürfe und fremde');
ok(Number(d1.invoices.find((i) => i.id === R1).paid) === 100 && d1.invoices.find((i) => i.id === R1).site_id === S1, 'Rechnung: bereits bezahlt und Einsatzort für das PDF');
ok(d1.plans.map((p) => p.id).sort().join() === [P1, P2].sort().join(), 'Pläne: direkt dem Kunden zugeordnet oder an seinem Einsatzort');
const pl1 = d1.plans.find((p) => p.id === P1);
ok(Number(pl1.items) === 2 && Number(pl1.befall) === 1 && pl1.checked_at, 'Plan: Anzahl Fallen, Befall und letzte Kontrolle');
ok(d1.biocides.length === 1 && d1.biocides[0].product === 'Mausköder X', 'Biozide: nur beim eigenen Kunden eingesetzte');
ok(d1.settings.iban === 'CH4431999123000889012' && !('smtp_host' in d1.settings) && !JSON.stringify(d1).includes('mail.muster.ch') && !JSON.stringify(d1).includes('geheim@'),
  'Angaben der Firma für Belege, ohne Mail-Einstellungen');
ok(!JSON.stringify(d1).includes('Hotel'), 'Nichts vom anderen Kunden derselben Firma');
ok((await db.query(`select last_seen from portal_users where id = '${PU1}'`)).rows[0].last_seen != null, '«Zuletzt gesehen» wird vermerkt');

ok(/Kein Zugang/.test(await err(U1, `select portal_data('${PU2}')`)), 'Fremden Zugang (anderer Kunde) nicht abrufbar');
ok(/Kein Zugang/.test(await err(U1, `select portal_data('${PU9}')`)), 'Zugang einer anderen Firma nicht abrufbar');
ok(/Kein Zugang/.test(await err(U3, `select portal_data('${PU3}')`)), 'Deaktivierter Zugang: nichts');
ok(/Kein Zugang/.test(await err(A, `select portal_data('${PU1}')`)), 'Mitarbeitende können das Portal eines Kunden nicht abrufen');
ok(/Kein Zugang/.test(await err(null, `select portal_data('${PU1}')`)), 'Ohne Anmeldung: nichts');
const anonErr = await (async () => { try { await db.exec('set role anon'); await db.query(`select portal_data('${PU1}')`); return ''; } catch (e) { return e.message; } finally { await db.exec('reset role'); } })();
ok(/permission denied/i.test(anonErr), 'Anonym: keine Ausführung');

const d2 = await data(U2, PU2);
ok(d2.customer.name === 'Hotel Beispiel' && d2.docs.length === 1 && d2.docs[0].title === 'Vertrag Hotel' && d2.plans.length === 1 && d2.plans[0].id === P3,
  'Zweiter Kunde sieht nur seine eigenen Angaben');

// ---------- Plan ----------
const p1 = (await one(U1, `select portal_plan('${PU1}', '${P1}') p`)).p;
ok(p1.plan.name === 'Produktion EG' && p1.items.length === 2 && p1.articles.length === 1 && p1.photos.length === 1, 'Plan mit Fallen, Artikeln und Fotos');
ok(p1.items.find((i) => i.code === 'KP002').status === 'befall', 'Stand der Fallen');
ok((await one(U1, `select portal_plan('${PU1}', '${P2}') p`)).p.plan.name === 'Lager', 'Plan am Einsatzort des Kunden');
ok(/Plan nicht gefunden/.test(await err(U1, `select portal_plan('${PU1}', '${P3}')`)), 'Plan eines anderen Kunden: nicht gefunden');

// ---------- Dateien ----------
const seen = async (uid, name) => (await as(uid, `select count(*)::int n from storage.objects where name = '${name}'`)).rows[0].n === 1;
ok(await seen(U1, f(C1, 'r1.pdf')), 'Datei: eigener Rapport');
ok(await seen(U1, f(C1, 'plan1.png')) && await seen(U1, f(C1, 'plan2.png')) && await seen(U1, f(C1, 'foto.jpg')), 'Datei: eigene Pläne und Fotos');
ok(await seen(U1, f(C1, 'logo.png')) && await seen(U1, f(C1, 'offerte.jpg')), 'Datei: Logo der Firma und Bild der eigenen Offerte');
ok(!(await seen(U1, f(C1, 'intern.pdf'))), 'Datei: ausgeblendetes Dokument nicht');
ok(!(await seen(U1, f(C1, 'k2.pdf'))) && !(await seen(U1, f(C1, 'plan3.png'))), 'Datei: nichts vom anderen Kunden');
ok(!(await seen(U1, f(C2, 'fremd.pdf'))) && !(await seen(U1, f(C1, 'lohn.pdf'))), 'Datei: nichts von anderen Firmen und keine sonstigen Dateien');
ok(!(await seen(U3, f(C1, 'r1.pdf'))), 'Datei: deaktivierter Zugang sieht nichts');
ok(await seen(A, f(C1, 'r1.pdf')) && await seen(A, f(C1, 'intern.pdf')), 'Admin sieht weiterhin alle Dateien der Firma');

// ---------- Offerte annehmen oder ablehnen ----------
await db.exec(`insert into leads(company_id, status, name, invoice_id, source) values ('${C1}', 'offerte', 'Bäckerei', '${O1}', 'telefon')`);
const ans = (await one(U1, `select portal_answer_offer('${PU1}', '${O1}', true, '  Bitte ab Januar  ') r`)).r;
const o1 = (await db.query(`select status, portal_answer_by, portal_answer_note, portal_answer_at from invoices where id = '${O1}'`)).rows[0];
ok(ans.status === 'angenommen' && o1.status === 'angenommen' && o1.portal_answer_by === 'Kurt Frischknecht' && o1.portal_answer_note === 'Bitte ab Januar' && o1.portal_answer_at,
  'Offerte angenommen: Status, wer, wann und Bemerkung');
ok((await db.query(`select status from leads where invoice_id = '${O1}'`)).rows[0].status === 'gewonnen', 'Verkaufschance zur Offerte ist gewonnen');
ok((await db.query(`select count(*)::int n from audit_log where action like 'Kundenportal: Offerte O-2026-001 angenommen von Kurt Frischknecht%'`)).rows[0].n === 1, 'Steht im Protokoll der Firma');
const push = (await db.query(`select profile_id, kind, op, data from push_outbox where kind = 'portal'`)).rows;
ok(push.length === 1 && push[0].profile_id === A && push[0].op === 'accepted' && push[0].data.number === 'O-2026-001', 'Push-Nachricht an den Admin (mit Push auf dem Gerät)');
ok(/schon beantwortet/.test(await err(U1, `select portal_answer_offer('${PU1}', '${O1}', false)`)), 'Zweimal beantworten geht nicht');
ok(/abgelaufen/.test(await err(U1, `select portal_answer_offer('${PU1}', '${O3}', true)`)), 'Abgelaufene Offerte lässt sich nicht annehmen');
ok(/nicht gefunden/.test(await err(U1, `select portal_answer_offer('${PU1}', '${O2}', true)`)), 'Entwurf: nicht gefunden');
ok(/nicht gefunden/.test(await err(U1, `select portal_answer_offer('${PU1}', '${O4}', true)`)), 'Offerte eines anderen Kunden: nicht gefunden');
ok(/nicht gefunden/.test(await err(U1, `select portal_answer_offer('${PU1}', '${OB}', true)`)), 'Offerte einer anderen Firma: nicht gefunden');
ok((await db.query(`select status from invoices where id in ('${O4}', '${OB}', '${O2}')`)).rows.every((r) => r.status !== 'angenommen'), 'Fremde Offerten bleiben unverändert');
ok((await one(U2, `select portal_answer_offer('${PU2}', '${O4}', false, null) r`)).r.status === 'abgelehnt', 'Hotel lehnt seine Offerte ab');
ok((await db.query(`select op from push_outbox where kind = 'portal' order by id desc limit 1`)).rows[0].op === 'declined', 'Push «abgelehnt»');
await db.exec(`insert into invoices(id, company_id, kind, number, customer_id, date, due_date, status) values ('${id('87')}', '${C1}', 'offerte', 'O-2026-005', '${K1}', current_date, current_date + 30, 'versendet')`);
ok(/zu lang/.test(await err(U1, `select portal_answer_offer('${PU1}', '${id('87')}', true, repeat('x', 1001))`)), 'Zu lange Bemerkung wird abgewiesen');
ok((await db.query(`select status from invoices where id = '${id('87')}'`)).rows[0].status === 'versendet', 'Offerte bleibt dann offen');

// ---------- Anfrage ----------
const lead = (await one(U1, `select portal_request('${PU1}', 'Mäuse im Lager', 'Spuren hinter dem Regal', '${S1}', 'Nächste Woche vormittags', null) v`)).v;
const L = (await db.query(`select * from leads where id = '${lead}'`)).rows[0];
ok(L.source === 'kundenportal' && L.customer_id === K1 && L.status === 'neu' && L.problem === 'Mäuse im Lager', 'Anfrage: Quelle Kundenportal, Kunde, Stufe «neu»');
ok(L.name === 'Kurt Frischknecht' && L.org === 'Bäckerei Frischknecht AG' && L.email === 'kurt@baeckerei.ch' && L.phone === '052 111 22 33', 'Anfrage: Person, Firma, E-Mail und Telefon des Kunden');
ok(L.street === 'Industriestrasse 5' && L.city === 'Winterthur' && L.wish === 'Nächste Woche vormittags' && L.created_by == null, 'Anfrage: Adresse des Einsatzorts, Terminwunsch, ohne Mitarbeitende');
ok((await db.query(`select count(*)::int n from push_outbox where kind = 'portal' and op = 'request'`)).rows[0].n === 1, 'Push «Neue Anfrage» an den Admin');
ok(/Einsatzort nicht gefunden/.test(await err(U1, `select portal_request('${PU1}', 'Test', null, '${S2}')`)), 'Einsatzort eines anderen Kunden: abgewiesen');
ok(/2 bis 80/.test(await err(U1, `select portal_request('${PU1}', 'x', null)`)), 'Ohne Betreff: abgewiesen');
for (let i = 0; i < 19; i++) await as(U1, `select portal_request('${PU1}', 'Anfrage ${i}', null)`);
ok(/viele Anfragen/.test(await err(U1, `select portal_request('${PU1}', 'Noch eine', null)`)), 'Höchstens 20 Anfragen pro Tag');
await db.exec(`insert into leads(company_id, name, source, created_by) select '${C1}', 'Telefon', 'telefon', null`);
await as(A, `insert into leads(name, source) values ('Vom Admin', 'telefon')`);
ok((await db.query(`select created_by from leads where name = 'Vom Admin'`)).rows[0].created_by === A, 'Anfragen von Mitarbeitenden: wie bisher mit erfasst von');

// ---------- Passwort ----------
await as(U1, 'select portal_password_done()');
ok((await db.query(`select must_change from portal_users where id = '${PU1}'`)).rows[0].must_change === false, 'Eigenes Passwort festgelegt: kein Hinweis mehr');
await as(A, 'select portal_password_done()');
ok((await db.query(`select count(*)::int n from portal_users where must_change`)).rows[0].n === 3, 'Bei Mitarbeitenden ändert sich nichts');

// ---------- Firma sperren, Modul abschalten ----------
await db.exec(`update companies set status = 'gesperrt' where id = '${C1}'`);
ok(/Kein Zugang/.test(await err(U1, `select portal_data('${PU1}')`)) && !(await seen(U1, f(C1, 'r1.pdf'))), 'Gesperrte Firma: Portal und Dateien zu');
await db.exec(`update companies set status = 'aktiv' where id = '${C1}'; delete from company_modules where company_id = '${C1}' and module_key = 'kundenportal'`);
ok(/Kein Zugang/.test(await err(U1, `select portal_data('${PU1}')`)) && (await one(U1, 'select portal_me() m')).m.length === 0, 'Modul abgeschaltet: Portal zu');
await db.exec(`insert into company_modules(company_id, module_key) values ('${C1}', 'kundenportal'); delete from company_modules where company_id = '${C1}' and module_key = 'buchhaltung'`);
const d3 = await data(U1);
ok(d3.invoices.length === 0 && d3.modules.rechnungen === false && /nicht gefunden/.test(await err(U1, `select portal_answer_offer('${PU1}', '${O3}', true)`)),
  'Ohne Buchhaltung: keine Rechnungen und Offerten im Portal');
ok(!(await seen(U1, f(C1, 'offerte.jpg'))), 'Ohne Buchhaltung: Bilder der Offerten nicht');
await db.exec(`insert into company_modules(company_id, module_key) values ('${C1}', 'buchhaltung'); delete from company_modules where company_id = '${C1}' and module_key in ('monitoring', 'anfragen')`);
const d4 = await data(U1);
ok(d4.plans.length === 0 && !(await seen(U1, f(C1, 'plan1.png'))) && /Plan nicht gefunden/.test(await err(U1, `select portal_plan('${PU1}', '${P1}')`)), 'Ohne Monitoring: keine Pläne');
ok(/nicht eingeschaltet/.test(await err(U1, `select portal_request('${PU1}', 'Test', null)`)), 'Ohne Anfragen: keine Anfrage aus dem Portal');
await db.exec(`insert into company_modules(company_id, module_key) values ('${C1}', 'monitoring'), ('${C1}', 'anfragen')`);

// ---------- Zugänge verwalten ----------
ok((await as(T, `select id from portal_users`)).rows.length === 3, 'Mitarbeiter mit Kunden sieht die Zugänge der Firma');
ok((await as(B, `select id from portal_users`)).rows.length === 1, 'Andere Firma sieht nur ihre eigenen Zugänge');
ok((await one(T, `select portal_can_manage('${C1}') x`)).x === false && (await one(A, `select portal_can_manage('${C1}') x`)).x === true, 'Verwalten: Admin ja, nur lesen nein');
ok(/nicht gefunden/.test(await err(T, `select portal_user_set('${PU1}', false)`)), 'Ohne «bearbeiten» im Kundenportal: Zugang nicht änderbar');
ok(/nicht gefunden/.test(await err(B, `select portal_user_set('${PU1}', false)`)), 'Andere Firma: Zugang nicht änderbar');
await as(A, `select portal_user_set('${PU1}', false)`);
ok((await db.query(`select active from portal_users where id = '${PU1}'`)).rows[0].active === false && /Kein Zugang/.test(await err(U1, `select portal_data('${PU1}')`)),
  'Admin deaktiviert den Zugang: Portal sofort zu');
ok((await db.query(`select count(*)::int n from audit_log where action like 'Kundenportal: Zugang deaktiviert für Kurt Frischknecht%'`)).rows[0].n === 1, 'Deaktivieren steht im Protokoll');
await db.exec(`insert into permissions(profile_id, module_key, can_edit, can_delete, scope) values ('${E}','kundenportal',true,false,'alle')`);
await as(E, `select portal_user_set('${PU1}', true, 'Kurt F.')`);
ok((await db.query(`select active, name from portal_users where id = '${PU1}'`)).rows[0].name === 'Kurt F.', 'Kundenportal «bearbeiten»: aktivieren und Namen ändern');

// ---------- Dokument ausblenden ----------
const docR1 = (await db.query(`select id from customer_documents where title = 'Rapport Mäusebekämpfung'`)).rows[0].id;
ok(/nicht gefunden/.test(await err(T, `select portal_doc_visible('${docR1}', false)`)), 'Ohne Kunden «bearbeiten»: Dokument nicht ausblendbar');
ok(/nicht gefunden/.test(await err(B, `select portal_doc_visible('${docR1}', false)`)), 'Andere Firma: Dokument nicht ausblendbar');
await as(E, `select portal_doc_visible('${docR1}', false)`);
ok((await data(U1)).docs.length === 0 && !(await seen(U1, f(C1, 'r1.pdf'))), 'Ausgeblendetes Dokument: im Portal und als Datei weg');
await as(A, `select portal_doc_visible('${docR1}', true)`);
ok((await data(U1)).docs.length === 1, 'Wieder eingeblendet');

// ---------- Ein Login: eine Firma, nie Mitarbeitende ----------
ok(/Mitarbeitenden/.test(await errSu(`insert into portal_users(company_id, customer_id, user_id, name, email) values ('${C1}', '${K1}', '${A}', 'Anna', 'a@muster.ch')`)),
  'Login von Mitarbeitenden kann nicht ins Kundenportal');
ok(/anderen Firma/.test(await errSu(`insert into portal_users(company_id, customer_id, user_id, name, email) values ('${C2}', '${KB}', '${U1}', 'Kurt', 'kurt@baeckerei.ch')`)),
  'Login einer Firma kann nicht für eine andere Firma verwendet werden');
ok(/Kunde nicht gefunden/.test(await errSu(`insert into portal_users(company_id, customer_id, user_id, name, email) values ('${C1}', '${KB}', '${NEW}', 'X', 'neu@kunde.ch')`)),
  'Kunde muss zur Firma gehören');
await db.exec(`insert into portal_users(company_id, customer_id, user_id, name, email) values ('${C1}', '${K2}', '${U1}', 'Kurt Frischknecht', 'kurt@baeckerei.ch')`);
ok((await one(U1, 'select portal_me() m')).m.length === 2, 'Dasselbe Login für zwei Kunden derselben Firma');
ok(/Kundenportal/.test(await errSu(`insert into profiles(id, company_id, role, full_name, email) values ('${U2}', '${C1}', 'mitarbeiter', 'Hotel', 'hotel@beispiel.ch')`)),
  'Login des Kundenportals wird nie zu Mitarbeitenden');
ok(/Zeichen|check/i.test(await errSu(`insert into portal_users(company_id, customer_id, user_id, name, email) values ('${C1}', '${K1}', '${NEW}', 'X', 'neu@kunde.ch')`)), 'Name mit mindestens 2 Zeichen');
await db.exec(`update portal_users set company_id = '${C2}', customer_id = '${KB}' where id = '${PU2}'`);
ok((await db.query(`select company_id from portal_users where id = '${PU2}'`)).rows[0].company_id === C1, 'Firma und Kunde eines Zugangs bleiben fest');
ok(/permission|denied/i.test(await err(A, `select auth_user_by_email('kurt@baeckerei.ch')`)), 'Login zu einer E-Mail suchen: nur die Edge Function');
await db.exec(`set role service_role`);
ok((await db.query(`select auth_user_by_email(' KURT@baeckerei.ch') u`)).rows[0].u === U1, 'Edge Function findet das Login zur E-Mail');
await db.exec(`reset role`);

// ---------- Kunde gelöscht ----------
await db.exec(`delete from customers where id = '${K2}'`);
ok((await db.query(`select count(*)::int n from portal_users where customer_id = '${K2}'`)).rows[0].n === 0, 'Kunde gelöscht: seine Zugänge fallen weg');

console.log(fails ? `\n${fails} Prüfung(en) fehlgeschlagen.` : '\nAlle Kundenportal-Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
