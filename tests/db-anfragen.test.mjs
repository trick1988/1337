// Prüft das Modul «Anfragen» (0013_anfragen.sql) gegen PGlite: Tabellen leads, lead_forms, ad_costs, lead_rate,
// Rechte (Anfragen sehen / bearbeiten, andere Firma, Formular nur über die Service-Rolle), Prüfungen (Fotos, Probleme, Link-Name),
// Kunden anlegen mit Anfragen, und das automatische Weiterschieben (Offerte angenommen/abgelehnt, Rechnung zum Termin, Termin erledigt).
// Start: node tests/db-anfragen.test.mjs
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
for (const f of ['0001_grundgeruest.sql', '0002_module.sql', '0003_personalplanung.sql', '0004_firmenlogo.sql', '0005_karte_takt.sql', '0006_team.sql', '0007_monitoring_artikel_fotos.sql', '0008_loehne_lager.sql', '0009_fahrzeug_belege.sql', '0010_pauschalen.sql', '0011_mailversand.sql', '0012_offerte_gestalten.sql']) await db.exec(read(f));
await db.exec('grant usage on schema public to service_role;');

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
const A = id('a1'), S = id('e1'), R = id('e2'), B = id('e3'), N = id('e4'), X = id('91'), C1 = id('c1'), C2 = id('c2');
await db.exec(`
  insert into auth.users(id,email) values ('${A}','a'),('${S}','s'),('${R}','r'),('${B}','b'),('${N}','n'),('${X}','x');
  insert into companies(id,name,license_count) values ('${C1}','Firma 1',50),('${C2}','Firma 2',5);
  insert into company_modules(company_id,module_key) select c, key from modules, unnest(array['${C1}','${C2}']::uuid[]) c;
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${A}','${C1}','admin','Admin','a',true), ('${S}','${C1}','mitarbeiter','Verkauf','s',true), ('${R}','${C1}','mitarbeiter','Nur lesen','r',true),
    ('${B}','${C1}','mitarbeiter','Buchhaltung','b',true), ('${N}','${C1}','mitarbeiter','Ohne Anfragen','n',true), ('${X}','${C2}','admin','Fremd','x',true);
  insert into permissions(profile_id,module_key,can_edit) values ('${B}','buchhaltung',true), ('${B}','einsatzplanung',true), ('${N}','zeiterfassung',true);
  insert into company_settings(company_id,email) values ('${C1}','info@firma1.ch'), ('${C2}','info@firma2.ch');
`);
const mig = read('0013_anfragen.sql');
await db.exec(mig);
await db.exec(`insert into permissions(profile_id,module_key,can_edit) values ('${S}','anfragen',true), ('${R}','anfragen',false), ('${B}','anfragen',true)`);
await db.exec(mig);
ok(true, 'Migration 0013 läuft ohne Fehler, auch zweimal');
ok((await db.query(`select count(*)::int n from company_modules where module_key='anfragen'`)).rows[0].n === 2, 'Bestehende Firmen erhalten das Modul «Anfragen»');

async function as(uid, q, role = 'authenticated') {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const rows = async (uid, q) => (await as(uid, q)).rows;
async function denied(uid, q, m, re, role) {
  try { const r = await as(uid, q, role); ok(r.affectedRows === 0 && !re, m + ' (keine Zeile betroffen)'); }
  catch (e) { ok(!re || re.test(e.message), m + ': ' + e.message.slice(0, 100)); }
}
const q1 = async (q) => (await db.query(q)).rows[0];
const lead = (l) => q1(`select * from leads where id='${l}'`);

// ---------- Anfragen erfassen und sehen ----------
const L1 = id('101'), L2 = id('102'), L3 = id('103'), LX = id('109');
await as(S, `insert into leads(id,name,problem,phone,source,value) values ('${L1}','  Erika   Muster ','Wespen / Hornissen','079 123 45 67','telefon',290)`);
let l = await lead(L1);
ok(l.company_id === C1 && l.status === 'neu' && l.created_by === S && l.name === 'Erika Muster', 'Verkauf erfasst eine Anfrage (Firma, Stufe «Neu», erfasst von, Name bereinigt)');
ok((await rows(R, `select id from leads`)).length === 1, 'Nur lesen: sieht die Anfragen');
await denied(R, `insert into leads(name) values ('Neu')`, 'Nur lesen: darf keine Anfrage erfassen');
await denied(R, `update leads set status='kontaktiert' where id='${L1}'`, 'Nur lesen: darf nicht verschieben');
ok((await rows(N, `select id from leads`)).length === 0, 'Ohne Modul «Anfragen»: sieht keine Anfragen');
await denied(N, `insert into leads(name) values ('Neu')`, 'Ohne Modul «Anfragen»: darf keine erfassen');
ok((await rows(X, `select id from leads`)).length === 0, 'Andere Firma: sieht keine Anfragen');
await denied(X, `update leads set status='verloren' where id='${L1}'`, 'Andere Firma: darf nichts ändern');
await denied(X, `insert into leads(company_id,name) values ('${C1}','Fremd')`, 'Andere Firma: darf keine Anfrage in fremde Firma schreiben');
await denied(S, `delete from leads where id='${L1}'`.replace(L1, id('999')), 'Löschen einer unbekannten Anfrage: keine Zeile');
ok((await rows(A, `select id from leads`)).length === 1, 'Admin sieht die Anfragen');

// Stufen: Zeitpunkt, gewonnen mit Datum, Grund nur bei verloren
await as(S, `update leads set status='verloren', lost_reason='Zu teuer' where id='${L1}'`);
l = await lead(L1);
ok(l.status === 'verloren' && l.lost_reason === 'Zu teuer', 'Verloren mit Grund');
await as(S, `update leads set status='gewonnen' where id='${L1}'`);
l = await lead(L1);
ok(l.status === 'gewonnen' && l.won_at !== null && l.lost_reason === null, 'Gewonnen: Datum gesetzt, Grund gelöscht');
await as(S, `update leads set status='kontaktiert', sort=-5 where id='${L1}'`);
l = await lead(L1);
ok(l.won_at === null && l.sort === -5, 'Zurück zu «Kontaktiert»: Gewonnen-Datum weg, Reihenfolge gespeichert');
await denied(S, `update leads set status='irgendwas' where id='${L1}'`, 'Unbekannte Stufe', /check/i);
await denied(S, `update leads set source='tiktok' where id='${L1}'`, 'Unbekannte Quelle', /check/i);
await as(S, `update leads set company_id='${C2}' where id='${L1}'`);
ok((await lead(L1)).company_id === C1, 'Anfrage in andere Firma verschieben: bleibt in der eigenen Firma');
await as(S, `update leads set created_by='${A}' where id='${L1}'`);
ok((await lead(L1)).created_by === S, '«Erfasst von» lässt sich nicht ändern');
await denied(S, `insert into leads(name) values ('   ')`, 'Name fehlt', /check/i);
await denied(S, `update leads set email='kein-mail' where id='${L1}'`, 'Ungültige E-Mail', /check/i);
await as(S, `update leads set email='  Erika@Example.CH ' where id='${L1}'`);
ok((await lead(L1)).email === 'erika@example.ch', 'E-Mail bereinigt (klein, ohne Leerzeichen)');

// Fotos nur aus dem eigenen Firmenordner
await as(S, `update leads set photos=array['${C1}/shared/anfrage-1.jpg'] where id='${L1}'`);
ok((await lead(L1)).photos.length === 1, 'Foto aus dem eigenen Firmenordner');
await denied(S, `update leads set photos=array['${C2}/shared/x.jpg'] where id='${L1}'`, 'Foto einer anderen Firma', /Ungültiges Foto/);
await denied(S, `update leads set photos=array['${C1}/personal/${A}/x.jpg'] where id='${L1}'`, 'Persönliche Datei als Foto', /Ungültiges Foto/);
await denied(S, `update leads set photos=array['${C1}/shared/../x.jpg'] where id='${L1}'`, 'Pfad mit ..', /Ungültiges Foto/);
await denied(S, `update leads set photos=array[${Array.from({ length: 7 }, (_, i) => `'${C1}/shared/${i}.jpg'`).join(',')}] where id='${L1}'`, 'Mehr als 6 Fotos', /Höchstens 6/);

// ---------- Formular: nur Service-Rolle schreibt ohne Login ----------
await denied(null, `insert into leads(company_id,name) values ('${C1}','Bot')`, 'Ohne Login (anon): keine Anfrage direkt in die Datenbank', /permission|row-level/i, 'anon');
await denied(null, `select * from leads`, 'Ohne Login (anon): liest keine Anfragen', /permission/i, 'anon');
await db.exec(`insert into leads(id,company_id,name,problem,source,source_detail) values ('${L2}','${C1}','Bäckerei Korn','Schaben','google_ads','Kampagne: schaben-zh')`);
l = await lead(L2);
ok(l.created_by === null && l.source === 'google_ads', 'Formular (Service-Rolle): Anfrage ohne «erfasst von», Quelle Google Ads');
await denied(S, `select * from lead_rate`, 'Spam-Schutz-Tabelle: für Logins gesperrt', /permission/i);

// ---------- Kunden aus der Anfrage ----------
const K1 = id('201');
ok((await as(S, `insert into customers(id,name,kind,zip) values ('${K1}','Erika Muster','privat','8400')`)).affectedRows === 1, 'Mit «Anfragen bearbeiten»: Kunde anlegen');
ok((await as(S, `insert into sites(customer_id,name,street,zip,city) values ('${K1}','Wohnung','Marktgasse 1','8400','Winterthur')`)).affectedRows === 1, '… und Einsatzort anlegen');
ok((await rows(R, `select id from customers`)).length === 1, 'Nur lesen: sieht Kunden (Doppelte erkennen)');
await denied(R, `insert into customers(name) values ('X')`, 'Nur lesen: legt keinen Kunden an');
await denied(S, `insert into customers(name,kind,zip) values ('erika  muster','privat','8400')`, 'Kein doppelter Kunde', /duplicate|unique/i);
await denied(S, `update customers set name='Geändert' where id='${K1}'`, 'Kunden ändern bleibt beim Modul «Kunden»');
await as(S, `update leads set customer_id='${K1}' where id='${L1}'`);
ok((await lead(L1)).customer_id === K1, 'Anfrage mit Kunde verknüpft');
const KX = id('209');
await db.exec(`insert into customers(id,company_id,name) values ('${KX}','${C2}','Fremdkunde')`);
await denied(S, `update leads set customer_id='${KX}' where id='${L1}'`, 'Kunde einer anderen Firma', /Kunde nicht gefunden/);

// ---------- Offerte aus der Anfrage ----------
const O1 = id('301'), J1 = id('401'), R1 = id('402'), OX = id('309');
await as(B, `insert into invoices(id,kind,number,customer_id,lines,vat_rate) values ('${O1}','offerte','O-1','${K1}','[{"text":"Wespennest","qty":1,"unit":"Pauschal","price":290},{"text":"Anfahrt","qty":1,"unit":"Pauschal","price":45.5}]',8.1)`);
await denied(S, `update leads set invoice_id='${O1}', status='offerte' where id='${L1}'`, 'Ohne Buchhaltung: keine Offerte verknüpfen', /Offerte nicht gefunden/);
await as(B, `update leads set invoice_id='${O1}', status='offerte' where id='${L1}'`);
l = await lead(L1);
ok(Number(l.value) === 362.7 && l.status === 'offerte', `Offerte verknüpft: Wert = Total mit MWST, auf 5 Rappen (${l.value})`);
await db.exec(`insert into invoices(id,company_id,kind,number) values ('${OX}','${C2}','offerte','O-1')`);
await denied(B, `update leads set invoice_id='${OX}' where id='${L1}'`, 'Offerte einer anderen Firma', /Offerte nicht gefunden/);
await as(B, `update invoices set lines='[{"text":"Wespennest","qty":2,"unit":"Pauschal","price":290}]' where id='${O1}'`);
ok(Number((await lead(L1)).value) === 627, 'Offerte geändert: Wert der Anfrage nachgeführt');
await as(B, `update invoices set status='versendet' where id='${O1}'`);
ok((await lead(L1)).status === 'offerte', 'Offerte versendet: Anfrage bleibt bei «Offerte»');
await as(B, `update invoices set status='angenommen' where id='${O1}'`);
l = await lead(L1);
ok(l.status === 'gewonnen' && l.won_at !== null, 'Offerte angenommen: Anfrage gewonnen');

// Offerte abgelehnt
const O2 = id('302');
await as(S, `insert into leads(id,name,problem) values ('${L3}','Hotel Krone','Bettwanzen')`);
await as(B, `insert into invoices(id,kind,number,lines) values ('${O2}','offerte','O-2','[{"text":"Behandlung","qty":1,"unit":"Pauschal","price":1850}]')`);
await as(B, `update leads set invoice_id='${O2}', status='offerte' where id='${L3}'`);
await as(B, `update invoices set status='abgelehnt' where id='${O2}'`);
l = await lead(L3);
ok(l.status === 'verloren' && l.lost_reason === 'Offerte abgelehnt', 'Offerte abgelehnt: Anfrage verloren («Offerte abgelehnt»)');

// Termin aus der Anfrage: Besichtigung ohne Rechnung bleibt offen, mit Rechnung gewonnen
await as(B, `insert into jobs(id,title,customer_id,date,start_time,end_time,billing) values ('${J1}','Besichtigung','${K1}','2026-03-12','14:00','15:00','ohne')`);
await denied(S, `update leads set job_id='${J1}' where id='${L2}'`, 'Ohne Einsatzplanung: keinen Termin verknüpfen', /Termin nicht gefunden/);
await as(B, `update leads set job_id='${J1}', status='besichtigung' where id='${L2}'`);
await as(B, `update jobs set status='erledigt' where id='${J1}'`);
ok((await lead(L2)).status === 'besichtigung', 'Besichtigung ohne Rechnung erledigt: Anfrage bleibt offen');
const J2 = id('403');
await as(B, `insert into jobs(id,title,customer_id,date,start_time,end_time,billing) values ('${J2}','Schaben','${K1}','2026-03-13','08:00','09:00','rechnung')`);
await as(B, `update leads set job_id='${J2}' where id='${L2}'`);
await as(B, `update jobs set status='erledigt' where id='${J2}'`);
l = await lead(L2);
ok(l.status === 'gewonnen', 'Termin mit Rechnung erledigt: Anfrage gewonnen');
await as(B, `insert into invoices(id,kind,number,job_id,lines,vat_rate) values ('${R1}','rechnung','R-1','${J2}','[{"text":"Schaben","qty":1,"unit":"Pauschal","price":450}]',8.1)`);
ok(Number((await lead(L2)).value) === 486.45, `Rechnung zum Termin: Wert = verrechneter Betrag (${(await lead(L2)).value})`);
await as(B, `update invoices set lines='[{"text":"Gutschrift","qty":1,"unit":"Pauschal","price":-100}]' where id='${R1}'`);
ok(Number((await lead(L2)).value) === 0, 'Negativer Betrag (Gutschrift): Wert 0, Rechnung lässt sich trotzdem speichern');

// ---------- Formular der Firma ----------
await as(S, `insert into lead_forms(slug,problems,notify_email,privacy_url) values (' Muster-SB ', array['Wespen / Hornissen','  Mäuse   / Ratten '],'info@firma1.ch','https://muster.ch/datenschutz')`);
let f = await q1(`select * from lead_forms where company_id='${C1}'`);
ok(f.slug === 'muster-sb' && f.problems[1] === 'Mäuse / Ratten' && f.enabled === true, 'Formular angelegt: Link-Name klein, Probleme bereinigt, eingeschaltet');
await denied(X, `insert into lead_forms(slug) values ('muster-sb')`, 'Gleicher Link-Name für eine andere Firma', /duplicate|unique/i);
await denied(S, `insert into lead_forms(slug) values ('zweites')`, 'Pro Firma nur ein Formular', /duplicate|unique/i);
await denied(S, `update lead_forms set slug='a' where company_id='${C1}'`, 'Link-Name zu kurz', /check/i);
await denied(S, `update lead_forms set slug='ab--cd' where company_id='${C1}'`, 'Link-Name mit doppeltem Bindestrich', /check/i);
await denied(S, `update lead_forms set slug='Über uns' where company_id='${C1}'`, 'Link-Name mit Leerzeichen/Umlaut', /check/i);
await denied(S, `update lead_forms set problems=array['Wespen','wespen'] where company_id='${C1}'`, 'Doppeltes Problem', /schon in der Liste/);
await denied(S, `update lead_forms set problems=array[''] where company_id='${C1}'`, 'Leeres Problem', /1 bis 60/);
await denied(S, `update lead_forms set problems=array[${Array.from({ length: 21 }, (_, i) => `'P${i}'`).join(',')}] where company_id='${C1}'`, 'Mehr als 20 Probleme', /Höchstens 20/);
await denied(S, `update lead_forms set privacy_url='javascript:alert(1)' where company_id='${C1}'`, 'Datenschutz-Link nur https', /check/i);
await denied(S, `update lead_forms set notify_email='nicht gültig' where company_id='${C1}'`, 'Ungültige Mail-Adresse für Meldungen', /check/i);
await denied(R, `update lead_forms set enabled=false where company_id='${C1}'`, 'Nur lesen: ändert das Formular nicht');
ok((await rows(R, `select slug from lead_forms`))[0]?.slug === 'muster-sb', 'Nur lesen: sieht das Formular (Link kopieren)');
await denied(null, `select * from lead_forms`, 'Ohne Login: liest die Formulare nicht direkt', /permission/i, 'anon');

// ---------- Werbekosten ----------
await as(S, `insert into ad_costs(month,source,amount) values ('2026-03-01','google_ads',500)`);
await denied(S, `insert into ad_costs(month,source,amount) values ('2026-03-01','google_ads',20)`, 'Pro Monat und Kanal nur ein Betrag', /duplicate|unique/i);
await denied(S, `insert into ad_costs(month,source,amount) values ('2026-03-15','facebook',20)`, 'Monat = erster Tag', /check/i);
await denied(S, `insert into ad_costs(month,source,amount) values ('2026-03-01','facebook',-1)`, 'Negativer Betrag', /check/i);
await denied(S, `insert into ad_costs(month,source,amount) values ('2026-03-01','google',10)`, 'Gratis-Quelle (Google ohne Werbung) hat keine Werbekosten', /check/i);
await denied(R, `insert into ad_costs(month,source,amount) values ('2026-04-01','google_ads',10)`, 'Nur lesen: erfasst keine Werbekosten');
ok((await rows(R, `select amount from ad_costs`)).length === 1, 'Nur lesen: sieht die Werbekosten');
ok((await rows(X, `select amount from ad_costs`)).length === 0, 'Andere Firma: sieht keine Werbekosten');

// ---------- Versandprotokoll: E-Mails des Formulars ----------
await db.exec(`insert into mail_log(company_id,kind,recipients,subject) values ('${C1}','anfrage','info@firma1.ch','Neue Anfrage'), ('${C1}','bestaetigung','erika@example.ch','Ihre Anfrage')`);
ok(true, 'Versandprotokoll nimmt «anfrage» und «bestaetigung» an');

// ---------- Löschen ----------
ok((await as(S, `delete from leads where id='${L3}'`)).affectedRows === 1, 'Anfragen bearbeiten: Anfrage löschen');
await as(B, `delete from invoices where id='${O1}'`);
ok((await lead(L1)).invoice_id === null, 'Offerte gelöscht: Verknüpfung leer, Anfrage bleibt');
await db.exec(`delete from companies where id='${C1}'`);
ok((await q1(`select count(*)::int n from leads`)).n === 0 && (await q1(`select count(*)::int n from lead_forms`)).n === 0, 'Firma gelöscht: Anfragen und Formular mitgelöscht');

console.log(fails ? `\n${fails} Fehler` : '\nAlle Prüfungen zum Modul «Anfragen» bestanden.');
process.exit(fails ? 1 : 0);
