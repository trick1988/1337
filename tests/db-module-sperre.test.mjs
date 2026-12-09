// Prüft «Abgeschaltete Module gelten für alle in der Firma, auch für den Firmen-Admin» (0025_module_sperre.sql) gegen PGlite:
// Hat eine Firma nur die Zeiterfassung, sieht und schreibt ihr Admin in keinem anderen Modul etwas, auch nicht in Nachrichten,
// Pauschalen oder der Planungs-Reihenfolge; die Mitarbeitenden ebenso. Schaltet der Superadmin ein Modul ein, ist es für den Admin
// sofort da, schaltet er es wieder ab, ist es sofort weg. Dazu eine Prüfung aller Regeln: Jede Regel einer Modultabelle verlangt das Modul.
// Start: node tests/db-module-sperre.test.mjs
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
  '0016_mahnwesen.sql', '0017_spesen.sql', '0018_rechte_personen.sql', '0019_lizenzen_anfordern.sql', '0020_trick2_unsichtbar.sql', '0021_trick2_rechnungen.sql', '0022_treuhand.sql',
  '0023_lizenzpreis.sql', '0024_module_auswahl.sql']) await db.exec(read(f));
await db.exec('grant usage on schema public to service_role;');

const id = (s) => '00000000-0000-0000-0000-' + s.padStart(12, '0');
// S Superadmin · A Admin Firma 1 · E1 Mitarbeiter Firma 1 · B Admin Firma 2 (alle Module, zum Vergleich)
const S = id('99'), A = id('a1'), E1 = id('e1'), B = id('b1'), C1 = id('c1'), C2 = id('c2'), G1 = id('f1'), G2 = id('f2');
await db.exec(`
  insert into auth.users(id,email) values ('${S}','s'),('${A}','a'),('${E1}','e1'),('${B}','b');
  insert into companies(id,name,license_count) values ('${C1}','Firma 1 AG',3),('${C2}','Firma 2',2);
  insert into company_modules(company_id, module_key) select c.id, m.key from companies c cross join modules m;
  insert into profiles(id,company_id,role,full_name,email,active) values
    ('${S}',null,'superadmin','Sepp Super','s',true),
    ('${A}','${C1}','admin','Anna Admin','a',true), ('${E1}','${C1}','mitarbeiter','Emil Eins','e1',true),
    ('${B}','${C2}','admin','Bea Fremd','b',true);
  insert into permissions(profile_id, module_key, can_edit) values ('${E1}','zeiterfassung',true),('${E1}','mitarbeiterbereich',false),('${E1}','nachrichten',true);
`);
const mig = read('0025_module_sperre.sql');
await db.exec(mig);
ok(true, 'Migration 0025 läuft ohne Fehler');
await db.exec(mig);
ok(true, 'Migration 0025 läuft auch ein zweites Mal');

async function as(uid, q, role = 'authenticated') {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false);`);
  try { return await db.query(q); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
const rows = async (uid, q) => (await as(uid, q)).rows;
const n = async (uid, q) => Number((await as(uid, q)).rows[0].n);
async function denied(uid, q, m, re) {
  try { const r = await as(uid, q); ok(r.affectedRows === 0 && !re, m + ' (keine Zeile betroffen)'); }
  catch (e) { ok(!re || re.test(e.message), m + ': ' + e.message.slice(0, 110)); }
}
async function allowed(uid, q, m) {
  try { const r = await as(uid, q); ok(r.affectedRows !== 0, m); return r; } catch (e) { ok(false, m + ': ' + e.message.slice(0, 160)); }
}
const set = (c, arr) => as(S, `select public.set_company_modules('${c}', array[${arr.map((k) => `'${k}'`).join(',')}]::text[])`);
const mods = async (c) => (await db.query(`select module_key from company_modules where company_id='${c}' order by module_key`)).rows.map((r) => r.module_key);

// ---------- Daten in vielen Modulen von Firma 1 (direkt, wie aus der Zeit mit allen Modulen) ----------
const seed = [
  `insert into customers(company_id, name) values ('${C1}', 'Kunde Muster')`,
  `insert into jobs(company_id, title, date) values ('${C1}', 'Kontrolle', current_date)`,
  `insert into invoices(company_id, kind, number) values ('${C1}', 'rechnung', 'R-2026-001')`,
  `insert into leads(company_id, name) values ('${C1}', 'Interessent')`,
  `insert into vehicles(company_id, plate) values ('${C1}', 'ZH 1')`,
  `insert into machines(company_id, name) values ('${C1}', 'Spritze')`,
  `insert into stock_items(company_id, name) values ('${C1}', 'Köder')`,
  `insert into shift_groups(company_id, name) values ('${C1}', 'Frühdienst')`,
  `insert into flat_rates(company_id, name) values ('${C1}', 'Wespennest')`,
  `insert into planner_prefs(company_id, profile_id) values ('${C1}', '${A}')`,
  `insert into pay_settings(company_id, profile_id) values ('${C1}', '${E1}')`,
  `insert into payslips(company_id, profile_id, month, status) values ('${C1}', '${E1}', date_trunc('month', current_date)::date, 'freigegeben')`,
  `insert into leave_entries(company_id, profile_id, kind, date, amount) values ('${C1}', '${E1}', 'ferien', current_date, 1)`,
  `insert into channels(id, company_id, kind, name, created_by) values ('${G1}', '${C1}', 'gruppe', 'Team Nord', '${A}')`,
  `insert into channel_members(company_id, channel_id, profile_id) values ('${C1}', '${G1}', '${A}'), ('${C1}', '${G1}', '${E1}')`,
  `insert into messages(company_id, channel_id, sender_id, body) values ('${C1}', '${G1}', '${A}', 'Hallo Team')`,
  `insert into time_entries(company_id, profile_id, date, start_time) values ('${C1}', '${E1}', current_date, '07:00')`,
];
let seeded = 0;
for (const q of seed) { try { await db.exec(q); seeded++; } catch (e) { ok(false, 'Testdaten: ' + q.slice(0, 50) + ' → ' + e.message.slice(0, 120)); } }
ok(seeded === seed.length, `Testdaten in ${seeded} Tabellen angelegt`);

// ---------- Superadmin: Firma 1 nur noch Zeiterfassung ----------
await set(C1, ['zeiterfassung']);
ok(JSON.stringify(await mods(C1)) === '["zeiterfassung"]', 'Firma 1 hat nur noch die Zeiterfassung');

// Alle Tabellen mit Firmendaten: Der Admin sieht nur, was nicht zu einem Modul gehört, und die Zeiterfassung
const OHNE_MODUL = ['audit_log', 'company_modules', 'company_settings', 'license_requests', 'permissions', 'profiles', 'trick2_invoices', 'trick2_billing', 'time_entries'];
const tables = (await db.query(`select distinct c.table_name t from information_schema.columns c join information_schema.tables x on x.table_name = c.table_name and x.table_schema = c.table_schema
  where c.table_schema = 'public' and c.column_name = 'company_id' and x.table_type = 'BASE TABLE' order by 1`)).rows.map((r) => r.t);
let mitDaten = 0; const offen = [];
for (const t of tables) {
  if (OHNE_MODUL.includes(t)) continue;
  const total = Number((await db.query(`select count(*)::int n from public.${t} where company_id = '${C1}'`)).rows[0].n);
  if (total) mitDaten++;
  for (const who of [A, E1]) {
    let seen = 0;
    try { seen = await n(who, `select count(*)::int n from public.${t} where company_id = '${C1}'`); } catch { seen = 0; }
    if (seen) offen.push(`${t} (${who === A ? 'Admin' : 'Mitarbeiter'} sieht ${seen} von ${total})`);
  }
}
ok(offen.length === 0, `Ohne Modul sehen Admin und Mitarbeiter in keiner Modultabelle etwas (${tables.length - OHNE_MODUL.filter((t) => tables.includes(t)).length} Tabellen, ${mitDaten} davon mit Daten)` + (offen.length ? ': ' + offen.join(', ') : ''));
ok(await n(A, `select count(*)::int n from time_entries`) === 1, 'Die gebuchte Zeiterfassung sieht der Admin weiterhin');
ok(await n(E1, `select count(*)::int n from time_entries`) === 1, 'Die gebuchte Zeiterfassung sieht der Mitarbeiter weiterhin');

// Schreiben ohne Modul: auch der Admin nicht
await denied(A, `insert into customers(company_id, name) values ('${C1}', 'Neu')`, 'Admin legt ohne Modul «Kunden» keinen Kunden an', /row-level security|policy/);
await denied(A, `insert into channels(company_id, kind, name) values ('${C1}', 'gruppe', 'Neue Gruppe')`, 'Admin legt ohne Modul «Nachrichten» keine Gruppe an', /row-level security|policy/);
await denied(A, `insert into channel_members(company_id, channel_id, profile_id) values ('${C1}', '${G1}', '${E1}') on conflict do nothing`, 'Admin fügt ohne Modul niemanden einer Gruppe hinzu', /row-level security|policy/);
await denied(A, `update channels set name = 'Umbenannt' where id = '${G1}'`, 'Admin benennt ohne Modul keine Gruppe um');
await denied(A, `delete from channel_members where channel_id = '${G1}' and profile_id = '${E1}'`, 'Admin entfernt ohne Modul niemanden aus einer Gruppe');
await denied(A, `delete from messages where sender_id = '${A}'`, 'Admin löscht ohne Modul auch die eigene Nachricht nicht');
await denied(A, `update channel_members set last_read = now() where profile_id = '${A}'`, 'Ohne Modul setzt niemand «gelesen bis»');
await denied(A, `delete from channels where id = '${G1}'`, 'Admin löscht ohne Modul keine Gruppe');
await denied(A, `insert into flat_rates(company_id, name) values ('${C1}', 'Neu')`, 'Admin pflegt ohne Einsatzplanung und Buchhaltung keine Pauschalen', /row-level security|policy/);
await denied(A, `delete from planner_prefs where profile_id = '${A}'`, 'Planungs-Reihenfolge ohne Einsatzplanung nicht änderbar');
await denied(A, `select public.start_direct_chat('${E1}')`, 'Direktchat ohne Modul nicht möglich', /Nicht erlaubt/);
await denied(A, `insert into permissions(profile_id, module_key, can_edit) values ('${E1}', 'kunden', true)`, 'Admin gibt niemandem Rechte in einem abgeschalteten Modul', /nicht freigeschaltet/);
const still = (await db.query(`select (select name from channels where id = '${G1}') g, (select count(*)::int from channel_members where channel_id = '${G1}') m,
  (select count(*)::int from messages where channel_id = '${G1}') x, (select count(*)::int from flat_rates where company_id = '${C1}') f`)).rows[0];
ok(still.g === 'Team Nord' && still.m === 2 && still.x === 1 && still.f === 1, 'Die Daten der Firma bleiben unverändert gespeichert');
ok(JSON.stringify((await db.query(`select module_key from permissions where profile_id = '${E1}' order by 1`)).rows.map((r) => r.module_key)) === '["zeiterfassung"]',
  'Rechte des Mitarbeiters in abgeschalteten Modulen sind entfernt');

// Firma 2 mit allen Modulen ist nicht betroffen
await allowed(B, `insert into channels(company_id, kind, name) values ('${C2}', 'gruppe', 'Firma 2 Team')`, 'Firma 2 (alle Module): Admin legt weiterhin Gruppen an');

// ---------- Superadmin schaltet Nachrichten, Einsatzplanung und Mitarbeiterbereich ein ----------
await set(C1, ['zeiterfassung', 'nachrichten', 'einsatzplanung', 'mitarbeiterbereich']);
ok(await n(A, `select count(*)::int n from messages`) === 1, 'Nachrichten eingeschaltet: Der Admin sieht die bisherige Nachricht sofort wieder');
await allowed(A, `insert into channels(id, company_id, kind, name) values ('${G2}', '${C1}', 'gruppe', 'Team Süd')`, 'Admin legt wieder Gruppen an');
await allowed(A, `insert into channel_members(company_id, channel_id, profile_id) values ('${C1}', '${G2}', '${E1}')`, 'Admin fügt wieder Mitglieder hinzu');
await allowed(A, `update channel_members set last_read = now() where profile_id = '${A}'`, '«gelesen bis» geht wieder');
ok(await n(A, `select count(*)::int n from flat_rates`) === 1, 'Mit Einsatzplanung sieht der Admin die Pauschalen wieder');
ok(await n(A, `select count(*)::int n from planner_prefs`) === 1, 'Mit Einsatzplanung ist die eigene Reihenfolge wieder da');
ok(await n(A, `select count(*)::int n from jobs`) === 1, 'Mit Einsatzplanung sieht der Admin die Aufträge wieder');
ok(await n(A, `select count(*)::int n from customers`) === 1, 'Kundennamen liest die Einsatzplanung mit (für die Aufträge), wie bisher');
await denied(A, `insert into stock_items(company_id, name) values ('${C1}', 'Neu')`, 'Lagerartikel anlegen bleibt ohne das Modul «Lager» gesperrt', /row-level security|policy/);
ok(await n(A, `select count(*)::int n from invoices`) === 0 && await n(A, `select count(*)::int n from vehicles`) === 0, 'Rechnungen und Fahrzeuge bleiben ohne ihr Modul gesperrt');
ok(await n(E1, `select count(*)::int n from messages`) === 0, 'Der Mitarbeiter braucht nach dem Einschalten wieder ein Recht (seines wurde beim Abschalten entfernt)');
ok(await n(E1, `select count(*)::int n from payslips`) === 0, 'Eigener Lohnbeleg: ohne Recht im Mitarbeiterbereich nicht sichtbar');
await db.exec(`insert into permissions(profile_id, module_key, can_edit) values ('${E1}', 'mitarbeiterbereich', false), ('${E1}', 'nachrichten', true)`);
ok(await n(E1, `select count(*)::int n from payslips`) === 1, 'Mit Recht im Mitarbeiterbereich sieht der Mitarbeiter seinen freigegebenen Lohnbeleg');
ok(await n(E1, `select count(*)::int n from pay_settings`) === 1 && await n(E1, `select count(*)::int n from leave_entries`) === 1, 'Ebenso seine Lohnangaben und Ferien');
ok(await n(E1, `select count(*)::int n from messages`) === 1, 'Mit Recht sieht der Mitarbeiter die Nachrichten seiner Gruppe');

// ---------- Superadmin schaltet alles ab ----------
await set(C1, []);
let sichtbar = 0;
for (const t of tables) { if (OHNE_MODUL.includes(t)) continue; for (const who of [A, E1]) { try { sichtbar += await n(who, `select count(*)::int n from public.${t} where company_id = '${C1}'`); } catch { /* gesperrt */ } } }
ok(sichtbar === 0, 'Alle Module abgeschaltet: Admin und Mitarbeiter sehen in keiner Modultabelle mehr etwas');
ok(await n(A, `select count(*)::int n from time_entries`) === 0, 'Auch die Zeiterfassung ist dann für den Admin weg');
await denied(A, `insert into time_entries(company_id, profile_id, date, start_time) values ('${C1}', '${A}', current_date, '08:00')`, 'Admin erfasst ohne Modul keine Zeit', /row-level security|policy/);
await denied(A, `select public.cockpit_data(current_date - 30, current_date)`, 'Cockpit-Zahlen ohne Modul nicht abrufbar', /.+/);
ok((await db.query(`select count(*)::int n from messages where company_id = '${C1}'`)).rows[0].n === 1, 'Die Daten bleiben trotzdem gespeichert');

// ---------- Jede Regel einer Modultabelle verlangt das Modul ----------
// Erlaubt ohne Modulprüfung: Firmen- und Benutzerverwaltung, Einstellungen, Protokoll, Lizenzen, Trick2-Rechnungen und
// service_logs (sieht nur, wer das Fahrzeug oder die Maschine sieht: deren Regeln verlangen das Modul)
const GUARD = /has_module|can_person|can_payroll|scope_all|asset_visible|job_visible|claim_file_ok|expense_file_ok|receipt_file_ok|can_spesen_approve|can_fleet_all|can_price_free/;
const FREI = ['audit_log', 'companies', 'company_modules', 'company_settings', 'license_requests', 'modules', 'permissions', 'profiles', 'trick2_billing', 'trick2_invoices', 'service_logs:slog_read'];
const pol = (await db.query(`select tablename t, policyname p, coalesce(qual, '') || ' ' || coalesce(with_check, '') x from pg_policies where schemaname = 'public'`)).rows;
const ohne = pol.filter((r) => !FREI.includes(r.t) && !FREI.includes(r.t + ':' + r.p) && !GUARD.test(r.x)).map((r) => `${r.t}.${r.p}`);
ok(ohne.length === 0, `Alle ${pol.length} Regeln geprüft: jede Regel einer Modultabelle verlangt das Modul` + (ohne.length ? ' – ohne: ' + ohne.join(', ') : ''));

console.log(fails ? `\n${fails} FEHLER` : '\nAlle Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
