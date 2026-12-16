// Prüft die Ferien- und Abwesenheitsanträge (0044_abwesenheiten.sql) gegen PGlite: Antrag nur für sich selbst mit dem Mitarbeiterbereich;
// Status, Firma und Person von der Datenbank; Daten, Tage und Überschneidungen geprüft; Ändern nur offener Anträge; Bewilligen nur, wer die
// Person plant (Admin, Gruppenleitung, «bearbeiten» für die Person), sich selbst nur der Admin; Ablehnen mit Begründung; Zurückziehen nur die
// Person selbst; bewilligte Ferien als Ferientage bei den Löhnen gebucht und beim Widerrufen oder Löschen wieder entfernt; direkt erfassen;
// Lesen; «Wer ist abwesend?» mit verdecktem Grund; andere Firmen; geschlossene Konten; gelöschte Buchungen und Personen.
// Start: node tests/db-abwesenheiten.test.mjs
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
  '0038_wachbuch.sql', '0039_schluessel.sql', '0040_meldung.sql', '0041_zaehler.sql', '0042_objektbuch.sql', '0043_qualitaet.sql']) await db.exec(read(f));
await db.exec('grant usage on schema public to service_role;');

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
// S Superadmin · A Admin Firma 1 · M, M2 Mitarbeitende (Mitarbeiterbereich) · L Gruppenleiterin (Personalplanung bearbeiten, eigene)
// P Planer (Personalplanung bearbeiten, alle) · R Planerin nur für M2 (bearbeiten, Personen) · V Personalplanung nur sehen
// E Einsatzplanung ohne Personalplanung · Y Lohnverwaltung · X ohne Mitarbeiterbereich · Z geschlossenes Konto
// B Admin Firma 2 · A3 Admin, M3 Mitarbeiter Firma 3 (nur Zeiterfassung und Mitarbeiterbereich)
const S = id('99'), A = id('a1'), M = id('71'), M2 = id('72'), L = id('11'), P = id('21'), R = id('22'), V = id('31'), E = id('e1'), Y = id('51'),
  X = id('81'), Z = id('83'), B = id('b1'), A3 = id('a3'), M3 = id('73');
const C1 = id('c1'), C2 = id('c2'), C3 = id('c3'), G = id('91');
await db.exec(`
  insert into auth.users(id,email) values ('${S}','s'),('${A}','a'),('${M}','m'),('${M2}','m2'),('${L}','l'),('${P}','p'),('${R}','r'),('${V}','v'),
    ('${E}','e'),('${Y}','y'),('${X}','x'),('${Z}','z'),('${B}','b'),('${A3}','a3'),('${M3}','m3');
  insert into companies(id,name,license_count) values ('${C1}','Hauswartung Muster AG',20),('${C2}','Zweite Reinigung GmbH',2),('${C3}','Nur Zeit GmbH',2);
  insert into company_modules(company_id, module_key) select '${C1}', key from modules;
  insert into company_modules(company_id, module_key) select '${C2}', key from modules;
  insert into company_modules(company_id, module_key) values ('${C3}', 'zeiterfassung'), ('${C3}', 'mitarbeiterbereich');
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${S}',null,'superadmin','Sepp Super','s',true), ('${A}','${C1}','admin','Anna Admin','a',true),
    ('${M}','${C1}','mitarbeiter','Mia Hauswart','m',true), ('${M2}','${C1}','mitarbeiter','Max Reiniger','m2',true),
    ('${L}','${C1}','mitarbeiter','Lena Leitung','l',true), ('${P}','${C1}','mitarbeiter','Paul Planer','p',true),
    ('${R}','${C1}','mitarbeiter','Rita Teil','r',true), ('${V}','${C1}','mitarbeiter','Vera Sicht','v',true),
    ('${E}','${C1}','mitarbeiter','Eva Einsatz','e',true), ('${Y}','${C1}','mitarbeiter','Yves Lohn','y',true),
    ('${X}','${C1}','mitarbeiter','Xaver Ohne','x',true), ('${Z}','${C1}','mitarbeiter','Zora Weg','z',true),
    ('${B}','${C2}','admin','Bea Zwei','b',true), ('${A3}','${C3}','admin','Alex Drei','a3',true), ('${M3}','${C3}','mitarbeiter','Mo Drei','m3',true);
  update profiles set payroll = true where id = '${Y}';
  insert into permissions(profile_id, module_key, can_edit, can_delete, scope, people) values
    ('${M}','mitarbeiterbereich',false,false,'eigene','{}'), ('${M2}','mitarbeiterbereich',false,false,'eigene','{}'),
    ('${L}','mitarbeiterbereich',false,false,'eigene','{}'), ('${L}','personalplanung',true,false,'eigene','{}'),
    ('${P}','mitarbeiterbereich',false,false,'eigene','{}'), ('${P}','personalplanung',true,true,'alle','{}'),
    ('${R}','personalplanung',true,false,'personen','{${M2}}'),
    ('${V}','mitarbeiterbereich',false,false,'eigene','{}'), ('${V}','personalplanung',false,false,'alle','{}'),
    ('${E}','einsatzplanung',true,false,'alle','{}'), ('${Y}','buchhaltung',true,false,'alle','{}'),
    ('${X}','zeiterfassung',false,false,'eigene','{}'), ('${Z}','mitarbeiterbereich',false,false,'eigene','{}'),
    ('${M3}','mitarbeiterbereich',false,false,'eigene','{}');
  insert into shift_groups(id, company_id, name, leader_id) values ('${G}', '${C1}', 'Team See', '${L}');
  insert into shift_group_members(company_id, group_id, profile_id) values ('${C1}', '${G}', '${M}'), ('${C1}', '${G}', '${L}');
`);

const mig = read('0044_abwesenheiten.sql');
await db.exec(mig);
ok(true, 'Migration 0044 läuft ohne Fehler');
await db.exec(`update profiles set active = false where id = '${Z}'`);  // Konto schliessen wie in der App

async function as(uid, q) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const err = async (uid, q) => { try { await as(uid, q); return ''; } catch (e) { return e.message; } };
const one = async (uid, q) => (await as(uid, q)).rows[0];
const n = async (uid, t, w = 'true') => Number((await one(uid, `select count(*)::int c from ${t} where ${w}`)).c);
const noChange = async (uid, q) => { try { const r = await as(uid, q); return r.affectedRows === 0; } catch { return true; } };
const row = async (t, i) => (await db.query(`select * from ${t} where id = '${i}'`)).rows[0];
const num = (x) => (x === null || x === undefined ? null : Number(x));
const day = (d) => (d instanceof Date ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : String(d).slice(0, 10));
const decide = (i, st, reply = '') => `select absence_decide('${i}', '${st}', '${reply.replace(/'/g, "''")}')`;
const ins = (pid, kind, from, to, days, extra = '') =>
  `insert into absences(profile_id, kind, date_from, date_to, days${extra ? ', ' + extra.split('=')[0] : ''}) values ('${pid}', '${kind}', '${from}', '${to}', ${days}${extra ? ', ' + extra.split('=').slice(1).join('=') : ''}) returning *`;

// ---------- Antrag stellen ----------
const F1 = await one(M, `insert into absences(profile_id, kind, date_from, date_to, days, note, status, reply, decided_by, decided_at, leave_id, created_by, company_id)
  values ('${M}', 'ferien', '2027-07-05', '2027-07-16', 10, '  Sommerferien ', 'bewilligt', 'selbst', '${A}', now(), null, '${A}', '${C1}') returning *`);
ok(F1 && F1.status === 'offen' && F1.created_by === M && F1.decided_by === null && F1.decided_at === null && F1.reply === '' && F1.company_id === C1,
  'Antrag: immer «offen», Person und Firma von der Datenbank, keine Bewilligung von sich aus');
ok(F1.note === 'Sommerferien' && num(F1.days) === 10, 'Bemerkung ohne Leerzeichen am Rand; Tage wie angegeben');
ok((await err(M, ins(M2, 'ferien', '2027-08-02', '2027-08-03', 2))).length > 0, 'Antrag für eine andere Person: abgelehnt');
ok((await err(X, ins(X, 'ferien', '2027-08-02', '2027-08-03', 2))).length > 0, 'Ohne Mitarbeiterbereich kein eigener Antrag');
ok((await err(Z, ins(Z, 'ferien', '2027-08-02', '2027-08-03', 2))).length > 0, 'Geschlossenes Konto: kein Antrag');
ok((await err(B, `insert into absences(profile_id, kind, date_from, date_to, days, company_id) values ('${M}', 'ferien', '2027-08-02', '2027-08-03', 2, '${C1}')`)).length > 0
  && (await err(B, ins(M, 'ferien', '2027-08-02', '2027-08-03', 2))).length > 0, 'Andere Firma: nichts für Personen der Firma 1');
ok((await err(M, ins(M, 'ferien', '2027-08-05', '2027-08-02', 1))).length > 0, 'Ende vor Beginn: abgelehnt');
ok((await err(M, ins(M, 'ferien', '2027-08-02', '2027-08-03', 0))).length > 0, 'Null Tage: abgelehnt');
ok((await err(M, ins(M, 'ferien', '2027-08-02', '2027-08-03', 1.25))).length > 0, 'Nur halbe oder ganze Tage');
ok((await err(M, ins(M, 'ferien', '2027-08-02', '2027-08-03', 3))).length > 0, 'Mehr Tage als Kalendertage: abgelehnt');
ok((await err(M, ins(M, 'ferien', '2027-08-02', '2028-08-03', 200))).length > 0, 'Länger als ein Jahr: abgelehnt');
ok((await err(M, ins(M, 'ferienlager', '2027-08-02', '2027-08-03', 2))).length > 0, 'Nur bekannte Arten');
ok((await err(M, `insert into absences(profile_id, kind, date_from, date_to, days, note) values ('${M}', 'frei', '2027-08-02', '2027-08-02', 1, '${'x'.repeat(301)}')`)).length > 0,
  'Bemerkung mit mehr als 300 Zeichen: abgelehnt');
ok((await err(M, ins(M, 'krank', '2027-07-16', '2027-07-19', 1))).includes('schon eine Abwesenheit'), 'Überschneidung mit einem offenen Antrag: abgelehnt mit Hinweis');
const H1 = await one(M, ins(M, 'frei', '2027-07-19', '2027-07-19', 0.5, 'note=\'Zahnarzt\''));
ok(H1 && H1.status === 'offen' && num(H1.days) === 0.5, 'Halber Tag direkt nach den Ferien: erlaubt');
const W1 = await one(M2, ins(M2, 'weiterbildung', '2027-09-06', '2027-09-08', 3));
ok(W1 && W1.profile_id === M2, 'Zweite Person beantragt eine Weiterbildung');

// ---------- Lesen ----------
ok(await n(M, 'absences') === 2 && await n(M2, 'absences') === 1, 'Mitarbeitende sehen nur die eigenen Abwesenheiten');
ok(await n(L, 'absences') === 2 && await n(L, 'absences', `profile_id = '${M}'`) === 2, 'Gruppenleiterin sieht die ihrer Gruppe');
ok(await n(P, 'absences') === 3 && await n(A, 'absences') === 3 && await n(Y, 'absences') === 3, 'Planer (alle), Admin und Lohnverwaltung sehen alle');
ok(await n(R, 'absences') === 1 && await n(R, 'absences', `profile_id = '${M2}'`) === 1, 'Planerin für einzelne Personen sieht nur diese');
ok(await n(V, 'absences') === 0 && await n(E, 'absences') === 0 && await n(X, 'absences') === 0, 'Nur sehen in der Personalplanung, Einsatzplanung, ohne Modul: keine Gründe lesen');
ok(await n(B, 'absences') === 0 && await n(S, 'absences') === 0 && await n(Z, 'absences') === 0, 'Andere Firma, Superadmin und geschlossenes Konto sehen nichts');

// ---------- Ändern ----------
await as(M, `update absences set date_to = '2027-07-15', days = 9, note = 'Sommerferien, verkürzt', status = 'bewilligt', decided_by = '${M}', profile_id = '${M2}',
  company_id = '${C2}', created_by = '${A}', reply = 'ok', leave_id = null where id = '${F1.id}'`);
{ const a = await row('absences', F1.id);
  ok(day(a.date_to) === '2027-07-15' && num(a.days) === 9 && a.note === 'Sommerferien, verkürzt', 'Offenen Antrag ändern: Daten, Tage, Bemerkung ja');
  ok(a.status === 'offen' && a.decided_by === null && a.profile_id === M && a.company_id === C1 && a.created_by === M && a.reply === '',
    'Status, Entscheid, Person, Firma und Ersteller bleiben'); }
ok(await noChange(M2, `update absences set note = 'fremd' where id = '${F1.id}'`) && await noChange(V, `update absences set note = 'fremd' where id = '${F1.id}'`)
  && await noChange(B, `update absences set note = 'fremd' where id = '${F1.id}'`), 'Fremde Anträge ändern: nicht möglich');
ok((await err(M, `update absences set date_from = '2027-07-19', date_to = '2027-07-20', days = 2 where id = '${F1.id}'`)).includes('schon eine Abwesenheit'),
  'Ändern prüft Überschneidungen');
ok(await noChange(M, `delete from absences where id = '${F1.id}'`) && (await row('absences', F1.id)) !== undefined, 'Eigenen Antrag löschen: nicht möglich (zurückziehen)');

// ---------- Bewilligen ----------
ok((await err(M, decide(F1.id, 'bewilligt'))).includes('Bewilligen dürfen'), 'Eigenen Antrag bewilligen: nicht möglich');
ok((await err(V, decide(F1.id, 'bewilligt'))).includes('nicht gefunden') && (await err(M2, decide(F1.id, 'bewilligt'))).includes('nicht gefunden')
  && (await err(R, decide(F1.id, 'bewilligt'))).includes('nicht gefunden') && (await err(B, decide(F1.id, 'bewilligt'))).includes('nicht gefunden'),
  'Nur sehen, fremde Person, Planerin anderer Personen, andere Firma: nicht bewilligen');
ok((await err(L, decide(F1.id, 'offen'))).includes('Ungültiger Status') && (await err(L, decide(F1.id, 'erledigt'))).includes('Ungültiger Status'), 'Nur bekannte Entscheide');
await as(L, decide(F1.id, 'bewilligt', '  Schöne Ferien '));
const F1b = await row('absences', F1.id);
ok(F1b.status === 'bewilligt' && F1b.decided_by === L && F1b.decided_at !== null && F1b.reply === 'Schöne Ferien', 'Gruppenleiterin bewilligt: wer und wann gespeichert');
const LE = F1b.leave_id && await row('leave_entries', F1b.leave_id);
ok(LE && LE.kind === 'ferien' && LE.profile_id === M && LE.company_id === C1 && day(LE.date) === '2027-07-05' && day(LE.date_to) === '2027-07-15' && num(LE.amount) === 9,
  'Bewilligte Ferien sind als Ferientage bei den Löhnen gebucht');
ok(LE.note === 'Ferien bewilligt: Sommerferien, verkürzt' && LE.created_by === L, 'Buchung mit Bemerkung und der bewilligenden Person');
ok(await n(M, 'leave_entries') === 1 && await n(Y, 'leave_entries') === 1, 'Die Person und die Lohnverwaltung sehen die Buchung');
ok((await err(L, decide(F1.id, 'bewilligt'))).includes('Nur offene'), 'Zweimal bewilligen: nicht möglich');
ok((await err(M, `update absences set days = 8 where id = '${F1.id}'`)).includes('Nur offene Anträge'), 'Bewilligten Antrag ändern: nicht möglich');
ok((await err(M, decide(F1.id, 'zurueckgezogen'))).includes('Nur offene'), 'Bewilligten Antrag zurückziehen: nicht möglich');
await as(M, `update absences set leave_id = null, status = 'offen' where id = '${F1.id}'`);
ok((await row('absences', F1.id)).leave_id === F1b.leave_id && (await row('absences', F1.id)).status === 'bewilligt', 'Buchung und Status lassen sich nicht wegschreiben');
ok((await err(L, decide(H1.id, 'bewilligt'))) === '' && !(await row('absences', H1.id)).leave_id, 'Freier Tag bewilligt: keine Ferienbuchung');
ok((await err(R, decide(W1.id, 'bewilligt'))) === '' && (await row('absences', W1.id)).decided_by === R, 'Planerin bewilligt die freigegebene Person');

// ---------- Sich selbst bewilligen ----------
const LF = await one(L, ins(L, 'ferien', '2027-10-04', '2027-10-08', 5));
ok((await err(L, decide(LF.id, 'bewilligt'))).length > 0, 'Gruppenleiterin bewilligt sich nicht selbst');
const LF2 = await one(L, `insert into absences(profile_id, kind, date_from, date_to, days, status) values ('${L}', 'ferien', '2027-11-01', '2027-11-01', 1, 'bewilligt') returning *`);
ok(LF2.status === 'offen', 'Eigene Abwesenheit gleich bewilligt erfassen: bleibt offen');
await as(P, decide(LF.id, 'bewilligt'));
ok((await row('absences', LF.id)).status === 'bewilligt', 'Planer bewilligt die Gruppenleiterin');
const AF = await one(A, ins(A, 'ferien', '2027-12-27', '2027-12-31', 5, "status='bewilligt'"));
AF.leave_id = (await row('absences', AF.id)).leave_id;  // die Buchung verknüpft die Datenbank nach dem Einfügen
ok(AF.status === 'bewilligt' && AF.decided_by === A && AF.leave_id !== null, 'Admin erfasst eigene Ferien gleich bewilligt (mit Buchung)');

// ---------- Ablehnen, widerrufen, zurückziehen ----------
ok((await err(P, decide(LF2.id, 'abgelehnt'))).includes('Grund') && (await err(P, decide(LF2.id, 'abgelehnt', ' x '))).includes('Grund'), 'Ablehnen nur mit Begründung');
ok((await err(P, decide(LF2.id, 'abgelehnt', 'y'.repeat(301)))).includes('zu lang'), 'Antwort höchstens 300 Zeichen');
await as(P, decide(LF2.id, 'abgelehnt', 'Inventur an diesem Tag'));
{ const a = await row('absences', LF2.id); ok(a.status === 'abgelehnt' && a.reply === 'Inventur an diesem Tag' && a.decided_by === P && !a.leave_id, 'Abgelehnt mit Begründung, keine Buchung'); }
ok((await err(P, decide(LF2.id, 'bewilligt'))).includes('Nur offene') && (await err(L, decide(LF2.id, 'zurueckgezogen'))).includes('Nur offene'), 'Abgelehnt ist erledigt');
ok((await err(L, `update absences set note = 'nochmals' where id = '${LF2.id}'`)).includes('Nur offene'), 'Abgelehnten Antrag ändern: nicht möglich');
const LF3 = await one(L, ins(L, 'ferien', '2027-11-01', '2027-11-01', 1));
ok(LF3 && LF3.status === 'offen', 'Nach einer Ablehnung neuer Antrag für dieselbe Zeit möglich');
ok((await err(P, decide(LF3.id, 'zurueckgezogen'))).includes('nur die Person selbst'), 'Zurückziehen nur die Person selbst');
await as(L, decide(LF3.id, 'zurueckgezogen'));
{ const a = await row('absences', LF3.id); ok(a.status === 'zurueckgezogen' && a.decided_by === null, 'Person zieht ihren offenen Antrag zurück'); }
const leaveBefore = await n(Y, 'leave_entries');
await as(A, decide(F1.id, 'abgelehnt', 'Personalmangel'));
{ const a = await row('absences', F1.id);
  ok(a.status === 'abgelehnt' && a.leave_id === null && (await row('leave_entries', F1b.leave_id)) === undefined && await n(Y, 'leave_entries') === leaveBefore - 1,
    'Bewilligung widerrufen: Ferienbuchung entfernt'); }
const F2 = await one(M, ins(M, 'ferien', '2027-07-05', '2027-07-09', 5));
ok(F2 && F2.status === 'offen', 'Widerrufene Zeit lässt sich neu beantragen');

// ---------- Direkt erfassen ----------
const K1 = await one(L, ins(M, 'krank', '2027-03-01', '2027-03-03', 3, "status='bewilligt'"));
ok(K1.status === 'bewilligt' && K1.decided_by === L && K1.created_by === L && !K1.leave_id, 'Gruppenleiterin erfasst eine Krankmeldung gleich bewilligt (keine Ferienbuchung)');
ok((await err(V, ins(M, 'krank', '2027-03-10', '2027-03-10', 1, "status='bewilligt'"))).length > 0, 'Nur sehen: keine Abwesenheit für andere erfassen');
ok((await err(L, ins(M2, 'krank', '2027-03-10', '2027-03-10', 1))).length > 0, 'Gruppenleiterin: nicht für Personen ausserhalb der Gruppe');
ok((await err(P, ins(Z, 'krank', '2027-03-10', '2027-03-10', 1, "status='bewilligt'"))).includes('geschlossene Konten'), 'Für geschlossene Konten nichts erfassen');
ok((await err(P, ins(S, 'krank', '2027-03-10', '2027-03-10', 1))).length > 0, 'Für den Superadmin nichts erfassen');
const PF = await one(P, ins(M2, 'ferien', '2027-12-20', '2027-12-22', 3, "status='bewilligt'"));
PF.leave_id = (await row('absences', PF.id)).leave_id;
ok(PF.status === 'bewilligt' && PF.leave_id !== null && num((await row('leave_entries', PF.leave_id)).amount) === 3, 'Planer erfasst Ferien bewilligt: Buchung entsteht');

// ---------- Löschen ----------
ok(await noChange(L, `delete from absences where id = '${K1.id}'`) && (await row('absences', K1.id)) !== undefined, 'Löschen ohne Löschrecht: nicht möglich');
await as(P, `delete from absences where id = '${PF.id}'`);
ok((await row('absences', PF.id)) === undefined && (await row('leave_entries', PF.leave_id)) === undefined, 'Planer mit Löschrecht löscht; die Ferienbuchung verschwindet mit');
await as(P, `delete from absences where id = '${LF.id}'`);
ok((await row('absences', LF.id)) === undefined, 'Planer löscht auch die Abwesenheit der Gruppenleiterin');

// ---------- Gelöschte Buchung, gelöschte Person ----------
await as(Y, `delete from leave_entries where id = '${AF.leave_id}'`);
{ const a = await row('absences', AF.id); ok(a && a.leave_id === null && a.status === 'bewilligt', 'Lohnverwaltung löscht die Buchung: Abwesenheit bleibt bewilligt, Verknüpfung leer'); }
await db.exec(`insert into auth.users(id,email) values ('${id('74')}','t'); insert into profiles(id,company_id,role,full_name,email,active) values ('${id('74')}','${C1}','mitarbeiter','Tim Temp','t',true)`);
const T1 = await one(A, ins(id('74'), 'ferien', '2027-05-03', '2027-05-04', 2));
await as(A, decide(T1.id, 'bewilligt'));
await db.exec(`delete from profiles where id = '${id('74')}'`);
ok((await row('absences', T1.id)) === undefined && await n(A, 'leave_entries', `profile_id = '${id('74')}'`) === 0, 'Person gelöscht: ihre Abwesenheiten und Buchungen auch');
await db.exec(`insert into auth.users(id,email) values ('${id('75')}','u'); insert into profiles(id,company_id,role,full_name,email,active) values ('${id('75')}','${C1}','admin','Ute Zweitadmin','u',true)`);
const U1 = await one(id('75'), ins(M2, 'unfall', '2027-04-05', '2027-04-06', 2, "status='bewilligt'"));
await db.exec(`delete from profiles where id = '${id('75')}'`);
{ const a = await row('absences', U1.id); ok(a && a.decided_by === null && a.created_by === null && a.status === 'bewilligt', 'Bewilligende Person gelöscht: Abwesenheit bleibt'); }

// ---------- Wer ist abwesend? ----------
const ab = async (uid, f = '2027-01-01', t = '2027-12-31') => (await as(uid, `select * from absent_people('${f}', '${t}')`)).rows;
{ const e = await ab(E);
  ok(e.length > 0 && e.every((r) => r.status === 'bewilligt') && e.every((r) => r.kind === 'abwesend'), 'Einsatzplanung sieht bewilligte Abwesenheiten, ohne Grund');
  ok(e.some((r) => r.profile_id === M && day(r.date_from) === '2027-03-01') && !e.some((r) => r.profile_id === M && day(r.date_from) === '2027-07-05'),
    'Offene Anträge sieht die Einsatzplanung nicht'); }
{ const l = await ab(L);
  ok(l.some((r) => r.profile_id === M && r.kind === 'krank') && l.some((r) => r.profile_id === M && r.status === 'offen' && r.kind === 'ferien'),
    'Gruppenleiterin sieht Grund und offene Anträge ihrer Gruppe');
  ok(l.filter((r) => r.profile_id === M2).every((r) => r.kind === 'abwesend' && r.status === 'bewilligt'), 'Andere Personen: nur «abwesend», nur bewilligt'); }
{ const m = await ab(M);
  ok(m.length === 0, 'Ohne Einsatz- oder Personalplanung: keine Liste'); }
{ const y = await ab(Y); ok(y.length === 0, 'Lohnverwaltung ohne Planung: keine Liste (liest die Tabelle direkt)'); }
{ const a = await ab(A); ok(a.some((r) => r.kind === 'unfall') && a.some((r) => r.status === 'offen'), 'Admin sieht alles mit Grund'); }
ok((await ab(E, '2027-03-02', '2027-03-02')).length === 1 && (await ab(E, '2026-01-01', '2026-12-31')).length === 0, 'Zeitraum wird beachtet');
ok((await ab(E, '2027-01-01', '2028-06-01')).length === 0 && (await ab(E, '2027-02-01', '2027-01-01')).length === 0, 'Zeitraum höchstens 400 Tage, Ende nach Beginn');
ok((await ab(B)).length === 0 && (await ab(S)).length === 0, 'Andere Firma und Superadmin: nichts');
await db.exec(`update profiles set active = false where id = '${M2}'`);
ok(!(await ab(A)).some((r) => r.profile_id === M2), 'Geschlossene Konten erscheinen nicht');
await db.exec(`update profiles set active = true where id = '${M2}'`);

// ---------- Firma ohne Personalplanung ----------
const D3 = await one(M3, ins(M3, 'ferien', '2027-06-07', '2027-06-11', 5));
ok(D3 && D3.status === 'offen', 'Firma nur mit Mitarbeiterbereich: Antrag möglich');
await as(A3, decide(D3.id, 'bewilligt'));
ok((await row('absences', D3.id)).status === 'bewilligt' && (await row('absences', D3.id)).leave_id !== null, 'Der Admin bewilligt auch ohne Personalplanung');
ok(await n(M3, 'leave_entries') === 1, 'Die Person sieht ihre gebuchten Ferien');
ok(await n(A, 'absences', `profile_id = '${M3}'`) === 0 && (await err(A, decide(D3.id, 'abgelehnt', 'fremd'))).includes('nicht gefunden'), 'Admin einer anderen Firma: nichts');

// ---------- Abgeschaltetes Modul ----------
await db.exec(`delete from company_modules where company_id = '${C1}' and module_key = 'personalplanung'`);
ok((await err(L, decide(F2.id, 'bewilligt'))).length > 0 && await n(L, 'absences', `profile_id = '${M}'`) === 0, 'Personalplanung abgeschaltet: Gruppenleitung bewilligt und sieht nichts mehr');
ok((await err(A, decide(F2.id, 'bewilligt'))) === '', 'Der Admin bewilligt weiter');
await db.exec(`delete from company_modules where company_id = '${C1}' and module_key = 'mitarbeiterbereich'`);
ok((await err(M, ins(M, 'frei', '2027-02-01', '2027-02-01', 1))).length > 0, 'Mitarbeiterbereich abgeschaltet: kein Antrag');
await db.exec(`insert into company_modules(company_id, module_key) values ('${C1}', 'personalplanung'), ('${C1}', 'mitarbeiterbereich')`);

// ---------- Zweiter Lauf ----------
const before = Number((await db.query('select count(*)::int c from absences')).rows[0].c);
await db.exec(mig);
ok(Number((await db.query('select count(*)::int c from absences')).rows[0].c) === before, 'Zweiter Lauf: Daten bleiben');
ok((await db.query(`select count(*)::int c from pg_policies where tablename = 'absences'`)).rows[0].c === 4, 'Vier Regeln auf der Tabelle');
ok((await err(null, `select * from absences`)).length > 0 || await n(null, 'absences') === 0, 'Ohne Anmeldung: nichts');
{ const g = (await db.query(`select has_function_privilege('anon', 'public.absence_decide(uuid, text, text)', 'execute') a,
    has_function_privilege('anon', 'public.absent_people(date, date)', 'execute') b, has_function_privilege('authenticated', 'public.absences_book()', 'execute') c`)).rows[0];
  ok(!g.a && !g.b && !g.c, 'Funktionen nicht für Unangemeldete; Trigger-Funktionen nicht aufrufbar'); }

console.log(fails ? `\n${fails} FEHLER` : '\nAlle Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
