// Prüft «Mängel per QR-Code melden» (0046_qr_meldung.sql) gegen PGlite: Meldepunkte nur mit «bearbeiten», Schlüssel setzt die Datenbank,
// Kunde und Einsatzort aus der eigenen Firma; Formular und Meldung nur über die Service-Rolle (nie ohne Login, nie mit Login direkt);
// Meldung immer «neu» mit Kunde, Ort, Kategorie und meldender Person; Grenzen pro Absender, Meldepunkt und Firma; ausgeschaltet,
// gesperrt oder ohne Modul: nichts; Herkunft «qr» nicht vortäuschbar; Fotos (höchstens 3, nur eigene Firma, nur kurz nach dem Melden).
// Start: node tests/db-qrmeldung.test.mjs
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
  '0038_wachbuch.sql', '0039_schluessel.sql', '0040_meldung.sql', '0041_zaehler.sql', '0042_objektbuch.sql', '0043_qualitaet.sql', '0044_abwesenheiten.sql', '0045_anlagen.sql']) await db.exec(read(f));
await db.exec('grant usage on schema public to service_role;');

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
// A Admin Firma 1 · E Objektleiterin (Mängel bearbeiten) · D Chef (bearbeiten, löschen) · G Hauswart (Mängel nur Zugriff) · X ohne Mängel · B Admin Firma 2
const A = id('a1'), E = id('e1'), D = id('d1'), G = id('71'), X = id('81'), B = id('b1');
const C1 = id('c1'), C2 = id('c2');
const K1 = id('1001'), K2 = id('1002'), KB = id('1009'), S1 = id('2001'), S2 = id('2002'), SB = id('2009');
await db.exec(`
  insert into auth.users(id,email) values ('${A}','a'),('${E}','e'),('${D}','d'),('${G}','g'),('${X}','x'),('${B}','b');
  insert into companies(id,name,license_count) values ('${C1}','Facility Muster AG',20),('${C2}','Zweite Hauswartung GmbH',2);
  insert into company_modules(company_id, module_key) select '${C1}', key from modules;
  insert into company_modules(company_id, module_key) select '${C2}', key from modules;
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${A}','${C1}','admin','Anna Admin','a',true), ('${E}','${C1}','mitarbeiter','Eva Objekt','e',true), ('${D}','${C1}','mitarbeiter','Dario Chef','d',true),
    ('${G}','${C1}','mitarbeiter','Gian Hauswart','g',true), ('${X}','${C1}','mitarbeiter','Xaver Ohne','x',true), ('${B}','${C2}','admin','Bea Zwei','b',true);
  insert into permissions(profile_id, module_key, can_edit, can_delete, scope, people) values
    ('${E}','maengel',true,false,'alle','{}'), ('${D}','maengel',true,true,'alle','{}'), ('${G}','maengel',false,false,'alle','{}'),
    ('${X}','zeiterfassung',false,false,'eigene','{}');
  insert into customers(id, company_id, name, kind) values ('${K1}','${C1}','Verwaltung Lindenhof','liegenschaft'), ('${K2}','${C1}','Bäckerei Korn','firma'),
    ('${KB}','${C2}','Fremdkunde AG','firma');
  insert into sites(id, company_id, customer_id, name) values ('${S1}','${C1}','${K1}','Haus A'), ('${S2}','${C1}','${K2}','Backstube'), ('${SB}','${C2}','${KB}','Fremdort');
`);

const mig = read('0046_qr_meldung.sql');
await db.exec(mig);
await db.exec(mig);
ok(true, 'Migration 0046 läuft ohne Fehler, auch zweimal');

async function as(uid, q) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
async function role(r, q) {
  await db.exec(`set role ${r}; select set_config('request.jwt.claim.sub', '', false);`);
  try { return await db.query(q); } finally { await db.exec('reset role;'); }
}
const err = async (uid, q) => { try { await as(uid, q); return ''; } catch (e) { return e.message; } };
const rerr = async (r, q) => { try { await role(r, q); return ''; } catch (e) { return e.message; } };
const one = async (uid, q) => (await as(uid, q)).rows[0];
const n = async (uid, t, w = 'true') => Number((await one(uid, `select count(*)::int c from ${t} where ${w}`)).c);
const svc = async (q) => (await role('service_role', q)).rows[0];
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const report = (tk, ip, title, o = {}) => `select public.defect_qr_report(${q(tk)}, ${q(ip)}, ${q(title)}, ${q(o.desc ?? '')}, ${q(o.cat ?? '')}, ${q(o.room ?? '')}, ${q(o.name ?? '')}, ${q(o.contact ?? '')}) r`;

// ---------- Meldepunkte ----------
const P1 = await one(E, `insert into defect_points(name, customer_id, site_id, place, category, token, created_by, company_id)
  values ('  Lindenhof – Haus A ', '${K1}', '${S1}', 'Lindenstrasse 5, 8500 Frauenfeld', '', 'aaaaaaaaaaaaaaaa', '${D}', '${C2}') returning *`).catch((e) => ({ err: e.message }));
ok(P1?.err?.length > 0, 'Fremde Firma beim Anlegen: abgelehnt');
const P = await one(E, `insert into defect_points(name, customer_id, site_id, place, category, token, created_by)
  values ('  Lindenhof – Haus A ', '${K1}', '${S1}', 'Lindenstrasse 5, 8500 Frauenfeld', '', 'aaaaaaaaaaaaaaaa', '${D}') returning *`);
ok(P.company_id === C1 && P.name === 'Lindenhof – Haus A' && P.created_by === E && P.active === true, 'Mit «bearbeiten» anlegen: eigene Firma, Name getrimmt, Person');
ok(/^[a-z2-9]{16}$/.test(P.token) && P.token !== 'aaaaaaaaaaaaaaaa' && !/[ilo01]/.test(P.token), 'Schlüssel setzt die Datenbank (16 Zeichen, nichts Verwechselbares)');
const P2 = await one(E, `insert into defect_points(name, site_id, category) values ('Backstube Lager', '${S2}', 'Haustechnik') returning *`);
ok(P2.customer_id === K2, 'Nur Einsatzort gewählt: Kunde kommt vom Einsatzort');
ok(P2.token !== P.token, 'Jeder Meldepunkt hat einen eigenen Schlüssel');
ok((await err(E, `insert into defect_points(name, customer_id, site_id) values ('Falsch', '${K2}', '${S1}')`)).includes('gehört nicht zu diesem Kunden'), 'Einsatzort eines anderen Kunden: abgelehnt');
ok((await err(E, `insert into defect_points(name, customer_id) values ('Fremd', '${KB}')`)).includes('Kunde nicht gefunden'), 'Kunde einer anderen Firma: abgelehnt');
ok((await err(E, `insert into defect_points(name, site_id) values ('Fremd', '${SB}')`)).includes('Einsatzort nicht gefunden'), 'Einsatzort einer anderen Firma: abgelehnt');
ok((await err(E, `insert into defect_points(name) values ('x')`)).length > 0, 'Name zu kurz: abgelehnt');
ok((await err(G, `insert into defect_points(name) values ('Hauswart')`)).length > 0, 'Nur «Zugriff»: kein Anlegen');
ok(await n(G, 'defect_points') === 2 && await n(X, 'defect_points') === 0 && await n(B, 'defect_points') === 0, 'Lesen: mit dem Modul alle der Firma; ohne Modul und andere Firma nichts');
ok(await n(A, 'defect_points') === 2, 'Admin sieht die Meldepunkte');
await as(E, `update defect_points set name = 'Lindenhof – Haus A, Eingang', token = 'bbbbbbbbbbbbbbbb', company_id = '${C2}', created_by = '${D}' where id = '${P.id}'`);
const P_ = (await db.query(`select * from defect_points where id = '${P.id}'`)).rows[0];
ok(P_.name === 'Lindenhof – Haus A, Eingang' && P_.token === P.token && P_.company_id === C1 && P_.created_by === E, 'Ändern: Name ja; Schlüssel, Firma und Person bleiben');
await as(G, `update defect_points set name = 'Hauswart war da' where id = '${P.id}'`);
ok((await db.query(`select name from defect_points where id = '${P.id}'`)).rows[0].name === 'Lindenhof – Haus A, Eingang', 'Nur «Zugriff»: Ändern ohne Wirkung');
ok(await n(E, 'defect_points', `id = '${P2.id}'`) === 1 && (await as(E, `delete from defect_points where id = '${P2.id}'`), await n(A, 'defect_points', `id = '${P2.id}'`)) === 1, 'Löschen ohne «löschen»: ohne Wirkung');

// ---------- Nur die Service-Rolle ----------
ok((await rerr('anon', `select public.defect_qr_form(${q(P.token)})`)).includes('permission denied'), 'Ohne Login: Formular nicht direkt abrufbar');
ok((await rerr('anon', report(P.token, 'abcdef1234', 'Licht defekt'))).includes('permission denied'), 'Ohne Login: Meldung nicht direkt möglich');
ok((await err(G, report(P.token, 'abcdef1234', 'Licht defekt'))).includes('permission denied'), 'Mit Login: Meldung über die Funktion nicht möglich');
ok((await rerr('anon', 'select * from defect_qr_rate')).includes('permission denied') && (await err(A, 'select * from defect_qr_rate')).includes('permission denied'), 'Spamschutz-Tabelle: niemand liest sie');

const F = (await svc(`select public.defect_qr_form(${q(P.token)}) f`)).f;
ok(F && F.company === 'Facility Muster AG' && F.name === 'Lindenhof – Haus A, Eingang' && F.place === 'Lindenstrasse 5, 8500 Frauenfeld' && F.categories.includes('Haustechnik'),
  'Formular: Firma, Meldepunkt, Ort und Kategorien (Standard)');
ok(!('token' in F) && !('customer_id' in F) && !('id' in F), 'Formular verrät weder Schlüssel noch Kunde');
ok((await svc(`select public.defect_qr_form('zzzzzzzzzzzzzzzz') f`)).f === null && (await svc(`select public.defect_qr_form('abc') f`)).f === null
  && (await svc(`select public.defect_qr_form('${P.token.toUpperCase()}') f`)).f === null, 'Unbekannter oder ungültiger Schlüssel: nichts');

// ---------- Melden ----------
const R1 = (await svc(report(P.token, 'hash-mieter-1', '  Licht   im Treppenhaus brennt nicht ', { desc: 'Seit gestern Abend, 2. Stock.', cat: 'Elektro / Beleuchtung', room: ' 2. Stock ', name: 'Sandra Huber', contact: '079 555 12 34' }))).r;
const M1 = (await db.query(`select * from defects where id = '${R1.id}'`)).rows[0];
ok(R1.company_id === C1 && R1.no === 1 && M1.company_id === C1, 'Meldung landet in der Firma des Meldepunkts (Nummer M-1)');
ok(M1.title === 'Licht im Treppenhaus brennt nicht' && M1.description === 'Seit gestern Abend, 2. Stock.' && M1.category === 'Elektro / Beleuchtung', 'Titel aufgeräumt, Beschreibung und Kategorie');
ok(M1.status === 'neu' && M1.source === 'qr' && M1.point_id === P.id && M1.customer_id === K1 && M1.created_by === null && M1.priority === 'normal', 'Neu, Herkunft QR, Meldepunkt, Kunde, ohne Person aus Trick2');
ok(M1.place === 'Lindenstrasse 5, 8500 Frauenfeld – 2. Stock', 'Ort: Ort des Meldepunkts und «wo genau»');
ok(M1.reporter_name === 'Sandra Huber' && M1.reporter_contact === '079 555 12 34', 'Name und Kontakt der meldenden Person');
const ev = (await db.query(`select * from defect_events where defect_id = '${R1.id}'`)).rows;
ok(ev.length === 1 && ev[0].kind === 'erfasst' && ev[0].person_name === 'Sandra Huber' && ev[0].text === 'per QR-Code «Lindenhof – Haus A, Eingang»' && ev[0].profile_id === null,
  'Verlauf: gemeldet von Sandra Huber per QR-Code');
ok(await n(G, 'defects', `id = '${R1.id}'`) === 1 && await n(B, 'defects', `id = '${R1.id}'`) === 0, 'Meldung sehen alle mit dem Modul, andere Firmen nicht');
const R2 = (await svc(report(P.token, 'hash-mieter-2', 'Lift steckt', { cat: 'Erfunden' }))).r;
const M2 = (await db.query(`select * from defects where id = '${R2.id}'`)).rows[0];
ok(M2.category === '' && M2.place === 'Lindenstrasse 5, 8500 Frauenfeld' && M2.reporter_name === '', 'Unbekannte Kategorie: leer; ohne «wo genau» nur der Ort; ohne Namen');
ok((await db.query(`select person_name from defect_events where defect_id = '${R2.id}'`)).rows[0].person_name === 'Ohne Namen', 'Verlauf ohne Namen: «Ohne Namen»');
const R3 = (await svc(report(P2.token, 'hash-mieter-3', 'Wasser tropft'))).r;
ok((await db.query(`select category, place, customer_id from defects where id = '${R3.id}'`)).rows[0].category === 'Haustechnik', 'Ohne Wahl: Kategorie des Meldepunkts');
ok((await db.query(`select place from defects where id = '${R3.id}'`)).rows[0].place === 'Backstube Lager', 'Meldepunkt ohne Ort: Name als Ort');

const bad = async (args, m) => { try { await role('service_role', args); return false; } catch (e) { return e.message.includes(m); } };
ok(await bad(report(P.token, 'hash-xxxx', 'ab'), 'Bitte kurz beschreiben'), 'Titel zu kurz: Hinweis');
ok(await bad(report(P.token, 'hash-xxxx', 'x'.repeat(121)), 'Der Titel ist zu lang'), 'Titel zu lang: Hinweis');
ok(await bad(report(P.token, 'hash-xxxx', 'Defekt', { desc: 'x'.repeat(2001) }), 'Die Beschreibung ist zu lang'), 'Beschreibung zu lang: Hinweis');
ok(await bad(report(P.token, 'hash-xxxx', 'Defekt', { contact: 'x'.repeat(121) }), 'Telefon oder E-Mail ist zu lang'), 'Kontakt zu lang: Hinweis');
ok(await bad(report(P.token, 'kurz', 'Defekt'), 'Ungültige Anfrage'), 'Ohne Kennung des Absenders: abgelehnt');

// Herkunft nicht vortäuschbar: Mit Login entsteht nie eine QR-Meldung, auch nicht mit dem Schalter in der Sitzung
const fake = await one(E, `select set_config('trick2.defect_from_qr', 'on', false) x`);
const M4 = await one(E, `insert into defects(title, source, point_id, reporter_name, reporter_contact) values ('Vorgetäuscht', 'qr', '${P.id}', 'Niemand', '000') returning *`).catch((e) => ({ err: e.message }));
await db.exec(`select set_config('trick2.defect_from_qr', 'off', false)`);
ok(fake && (M4.err ? true : M4.source === 'intern' && M4.point_id === null && M4.reporter_name === ''), 'Mit Login: Herkunft «qr» und meldende Person nicht vortäuschbar (Schalter nützt nichts)');

// ---------- Grenzen ----------
await db.exec('delete from defect_qr_rate');
for (let i = 0; i < 5; i++) await svc(report(P.token, 'hash-spam', `Meldung ${i + 1}`));
ok(await bad(report(P.token, 'hash-spam', 'Meldung 6'), 'Sie haben in der letzten Stunde'), 'Höchstens 5 Meldungen pro Stunde und Absender');
ok((await svc(report(P.token, 'hash-andere', 'Anderer Absender'))).r.no > 0, 'Andere Absender melden weiter');
await db.exec(`update defect_qr_rate set created_at = now() - interval '61 minutes' where ip_hash = 'hash-spam'`);
ok((await svc(report(P.token, 'hash-spam', 'Eine Stunde später'))).r.no > 0, 'Nach einer Stunde geht es wieder');
await db.exec(`insert into defect_qr_rate(company_id, point_id, ip_hash) select '${C1}', '${P.id}', 'hash-viel-' || g from generate_series(1, 30) g`);
ok(await bad(report(P.token, 'hash-neu-1', 'Zu viel heute'), 'Heute sind hier schon'), 'Höchstens 30 Meldungen pro Tag und Meldepunkt');
ok((await svc(report(P2.token, 'hash-neu-2', 'Anderer Meldepunkt'))).r.no > 0, 'Anderer Meldepunkt derselben Firma: geht noch');
await db.exec(`insert into defect_qr_rate(company_id, point_id, ip_hash) select '${C1}', '${P2.id}', 'hash-firma-' || g from generate_series(1, 200) g`);
ok(await bad(report(P2.token, 'hash-neu-3', 'Firma voll'), 'Heute sind hier schon'), 'Höchstens 200 Meldungen pro Tag und Firma');
await db.exec(`update defect_qr_rate set created_at = now() - interval '3 days'`);
await svc(report(P.token, 'hash-neu-4', 'Aufräumen'));
ok(Number((await db.query('select count(*)::int c from defect_qr_rate')).rows[0].c) === 1, 'Einträge älter als 2 Tage löscht die Datenbank');
ok((await db.query(`select ip_hash from defect_qr_rate`)).rows.every((r) => !/\d+\.\d+\.\d+\.\d+/.test(r.ip_hash)), 'Gespeichert wird nur eine Prüfsumme, keine IP-Adresse');

// ---------- Fotos ----------
const path = (c, name = 'qr-meldung.jpg') => `${c}/shared/0b7c2c6e-2f0e-4c55-9a3a-1d2e3f4a5b6c-${name}`;
await svc(`select public.defect_qr_photo('${R1.id}', ${q(path(C1))})`);
ok(Number((await db.query(`select count(*)::int c from defect_photos where defect_id = '${R1.id}' and phase = 'meldung'`)).rows[0].c) === 1, 'Foto zur QR-Meldung eingetragen');
ok(await bad(`select public.defect_qr_photo('${R1.id}', ${q(path(C2))})`, 'Ungültiges Foto'), 'Foto aus dem Ordner einer anderen Firma: abgelehnt');
ok(await bad(`select public.defect_qr_photo('${R1.id}', ${q(C1 + '/shared/../x.jpg')})`, 'Ungültiges Foto'), 'Pfad mit «..»: abgelehnt');
ok(await bad(`select public.defect_qr_photo('${M4.id ?? R1.id}', ${q(path(C1, 'b.jpg'))})`, M4.id ? 'Meldung nicht gefunden' : ''), 'Foto zu einer Meldung aus Trick2: abgelehnt');
await svc(`select public.defect_qr_photo('${R1.id}', ${q(path(C1, 'b.jpg'))})`);
await svc(`select public.defect_qr_photo('${R1.id}', ${q(path(C1, 'c.jpg'))})`);
ok(await bad(`select public.defect_qr_photo('${R1.id}', ${q(path(C1, 'd.jpg'))})`, 'Höchstens 3 Fotos'), 'Höchstens 3 Fotos');
await db.exec(`alter table defects disable trigger defects_guard; update defects set created_at = now() - interval '11 minutes' where id = '${R2.id}'; alter table defects enable trigger defects_guard;`);
ok(await bad(`select public.defect_qr_photo('${R2.id}', ${q(path(C1, 'e.jpg'))})`, 'Meldung nicht gefunden'), 'Später (über 10 Minuten) keine Fotos mehr');
ok((await rerr('anon', `select public.defect_qr_photo('${R1.id}', ${q(path(C1, 'f.jpg'))})`)).includes('permission denied')
  && (await err(E, `select public.defect_qr_photo('${R1.id}', ${q(path(C1, 'f.jpg'))})`)).includes('permission denied'), 'Fotos eintragen nur über die Service-Rolle');

// ---------- Ändern im Büro ----------
await as(E, `update defects set title = 'Licht Treppenhaus 2. Stock', point_id = null, reporter_name = 'Geändert', reporter_contact = '', source = 'intern', assignee_id = '${G}', due_on = current_date + 3 where id = '${R1.id}'`);
const M1b = (await db.query(`select * from defects where id = '${R1.id}'`)).rows[0];
ok(M1b.title === 'Licht Treppenhaus 2. Stock' && M1b.assignee_id === G && M1b.due_on !== null, 'Büro bearbeitet die QR-Meldung wie jede andere (Titel, Zuteilung, Frist)');
ok(M1b.source === 'qr' && M1b.point_id === P.id && M1b.reporter_name === 'Sandra Huber' && M1b.reporter_contact === '079 555 12 34', 'Herkunft, Meldepunkt und meldende Person bleiben unverändert');

// ---------- Ausgeschaltet, gesperrt, ohne Modul ----------
await as(E, `update defect_points set active = false where id = '${P.id}'`);
ok((await svc(`select public.defect_qr_form(${q(P.token)}) f`)).f === null && await bad(report(P.token, 'hash-aus', 'Nach dem Ausschalten'), 'nicht (mehr) aktiv'), 'Ausgeschaltet: kein Formular, keine Meldung');
await as(E, `update defect_points set active = true where id = '${P.id}'`);
await db.exec(`update companies set status = 'gesperrt' where id = '${C1}'`);
ok((await svc(`select public.defect_qr_form(${q(P.token)}) f`)).f === null, 'Gesperrte Firma: kein Formular');
await db.exec(`update companies set status = 'aktiv' where id = '${C1}'`);
await db.exec(`delete from company_modules where company_id = '${C1}' and module_key = 'maengel'`);
ok((await svc(`select public.defect_qr_form(${q(P.token)}) f`)).f === null && await bad(report(P.token, 'hash-mod', 'Ohne Modul'), 'nicht (mehr) aktiv'), 'Modul abgeschaltet: kein Formular, keine Meldung');
ok(await n(E, 'defect_points') === 0, 'Modul abgeschaltet: Meldepunkte nicht mehr lesbar');
await db.exec(`insert into company_modules(company_id, module_key) values ('${C1}', 'maengel')`);
// Abschalten löscht die Rechte (company_modules_cleanup): wieder vergeben
await db.exec(`insert into permissions(profile_id, module_key, can_edit, can_delete, scope, people) values
  ('${E}','maengel',true,false,'alle','{}'), ('${D}','maengel',true,true,'alle','{}'), ('${G}','maengel',false,false,'alle','{}')`);
ok((await svc(`select public.defect_qr_form(${q(P.token)}) f`)).f !== null, 'Wieder eingeschaltet: Formular wieder da');

// ---------- Löschen ----------
await as(D, `delete from defect_points where id = '${P.id}'`);
ok(await n(A, 'defect_points', `id = '${P.id}'`) === 0, 'Mit «löschen»: Meldepunkt gelöscht');
const M1c = (await db.query(`select * from defects where id = '${R1.id}'`)).rows[0];
ok(M1c && M1c.point_id === null && M1c.source === 'qr' && M1c.reporter_name === 'Sandra Huber' && M1c.assignee_id === G, 'Meldungen bleiben (ohne Meldepunkt, sonst unverändert)');
ok((await svc(`select public.defect_qr_form(${q(P.token)}) f`)).f === null, 'Gelöschter Meldepunkt: Link funktioniert nicht mehr');
await as(A, `delete from customers where id = '${K2}'`);
ok((await db.query(`select customer_id, site_id from defect_points where id = '${P2.id}'`)).rows[0]?.customer_id === null, 'Kunde gelöscht: Meldepunkt bleibt ohne Kunde');

// ---------- Rechte der Funktionen ----------
{ const g = (await db.query(`select has_function_privilege('authenticated', 'public.defect_point_token()', 'execute') a,
    has_function_privilege('anon', 'public.defect_qr_form(text)', 'execute') b, has_function_privilege('authenticated', 'public.defect_qr_form(text)', 'execute') c,
    has_function_privilege('service_role', 'public.defect_qr_report(text, text, text, text, text, text, text, text)', 'execute') d`)).rows[0];
  ok(!g.a && !g.b && !g.c && g.d, 'Funktionen: nur die Service-Rolle darf melden'); }

console.log(fails ? `\n${fails} FEHLER` : '\nAlle Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
