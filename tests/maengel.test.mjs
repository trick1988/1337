// Mängelmeldungen: Nummer, offen/überfällig, Datum in Schweizer Zeit, Filter (Status, Kategorie, Person, Suche ohne Umlaute),
// Sortierung, Kennzahlen, CSV (Excel, keine Formeln), Kategorien aufräumen und Vorschlag wie in 0037_maengel.sql und im Demo.
// Start: node tests/maengel.test.mjs
import ts from 'typescript';
import { readFileSync } from 'node:fs';

const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const js = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const M = await import(url(js(src('../src/modules/maengel/maengel.ts'))));

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)})`);

const ME = 'p-me', OTHER = 'p-2';
let n = 0;
const d = (o) => ({
  id: 'd' + ++n, company_id: 'c1', no: n, title: 'Mangel ' + n, description: '', category: '', priority: 'normal', status: 'neu', customer_id: null, place: '',
  lat: null, lng: null, assignee_id: null, due_on: null, source: 'intern', patrol_scan_id: null, job_id: null, done_note: '', done_at: null, done_by: null,
  created_by: ME, created_at: '2026-12-01T08:00:00Z', updated_at: '2026-12-01T08:00:00Z', ...o
});
const TODAY = '2026-12-15';

// ---------- Grundlagen ----------
eq(M.fmtNo(7), 'M-7', 'Nummer M-7');
ok(M.isOpen({ status: 'neu' }) && M.isOpen({ status: 'in_arbeit' }) && !M.isOpen({ status: 'erledigt' }) && !M.isOpen({ status: 'abgelehnt' }), 'Offen sind neu und in Arbeit');
ok(M.overdue({ status: 'neu', due_on: '2026-12-14' }, TODAY), 'Frist gestern: überschritten');
ok(!M.overdue({ status: 'neu', due_on: TODAY }, TODAY), 'Frist heute: noch nicht überschritten');
ok(!M.overdue({ status: 'erledigt', due_on: '2026-12-01' }, TODAY), 'Erledigt: nie überschritten');
ok(!M.overdue({ status: 'in_arbeit', due_on: null }, TODAY), 'Ohne Frist: nie überschritten');
eq(M.dateCH('2026-12-14'), '14.12.2026', 'Datum TT.MM.JJJJ');
eq(M.dateCH(null), '', 'Ohne Datum leer');
eq(M.dtCH('2026-12-11T06:55:00Z'), '11.12.2026 07:55', 'Zeitpunkt in Schweizer Winterzeit');
eq(M.dtCH('2026-07-01T06:55:00Z'), '01.07.2026 08:55', 'Zeitpunkt in Schweizer Sommerzeit');
eq(M.dayCH('2026-12-14T23:30:00Z'), '2026-12-15', 'Tag nach Schweizer Zeit (kurz nach Mitternacht)');
eq(M.pointUrl(47.5, 8.75), 'https://www.google.com/maps/search/?api=1&query=47.500000,8.750000', 'Google-Maps-Link zum Punkt');
ok(M.STATUS.erledigt[1] === 'blue' && !Object.values(M.STATUS).some(([, c]) => c === 'green'), 'Erledigt ist blau, nirgends grün');
eq(M.PRIORITIES, ['dringend', 'hoch', 'normal', 'tief'], 'Prioritäten von dringend bis tief');

// ---------- Filter ----------
n = 0;
const list = [
  d({ title: 'Kühlraumtüre: Dichtung beschädigt', category: 'Haustechnik', priority: 'dringend', status: 'in_arbeit', assignee_id: ME, due_on: '2026-12-14', customer_id: 'k1' }),
  d({ title: 'Beleuchtung Parkplatz defekt', category: 'Elektro / Beleuchtung', place: 'Parkplatz Ost', due_on: '2026-12-20' }),
  d({ title: 'Graffiti an der Fassade', category: 'Vandalismus / Graffiti', priority: 'tief', assignee_id: OTHER }),
  d({ title: 'Abfallcontainer beschädigt', status: 'erledigt', done_at: '2026-12-10T10:00:00Z', assignee_id: ME }),
  d({ title: 'Wasserfleck', status: 'abgelehnt', done_at: '2026-12-12T10:00:00Z', done_note: 'Privatgrund' }),
  d({ title: 'Alter Mangel', status: 'erledigt', done_at: '2026-10-01T10:00:00Z' }),
  d({ title: 'Schlagloch in der Zufahrt', category: 'Strasse / Weg', priority: 'hoch', place: 'Zufahrt Tor 1', due_on: '2026-12-18' })
];
const names = (x) => [x.customer_id === 'k1' ? 'Hotel Seeblick AG' : '', x.assignee_id === OTHER ? 'Marco Keller' : ''];
const F = (o) => M.filterDefects(list, { status: 'offen', category: '', assignee: '', q: '', ...o }, ME, names).map((x) => x.no);
eq(F({}), [1, 2, 3, 7], 'Offen: neu und in Arbeit');
eq(F({ status: 'alle' }), [1, 2, 3, 4, 5, 6, 7], 'Alle');
eq(F({ status: 'erledigt' }), [4, 6], 'Erledigt');
eq(F({ status: 'abgelehnt' }), [5], 'Abgelehnt');
eq(F({ category: 'Strasse / Weg' }), [7], 'Nach Kategorie');
eq(F({ assignee: 'ich' }), [1], 'Mir zugeteilt (offen)');
eq(F({ assignee: 'ich', status: 'alle' }), [1, 4], 'Mir zugeteilt (alle)');
eq(F({ assignee: 'niemand' }), [2, 7], 'Noch niemand zugeteilt');
eq(F({ assignee: OTHER }), [3], 'Bestimmte Person');
eq(F({ q: 'kuhlraum' }), [1], 'Suche ohne Umlaute findet «Kühlraum»');
eq(F({ q: 'KÜHLRAUM dichtung' }), [1], 'Mehrere Wörter, gross geschrieben');
eq(F({ q: 'm-7' }), [7], 'Suche nach Nummer');
eq(F({ q: 'seeblick' }), [1], 'Suche nach Kunde');
eq(F({ q: 'marco' }), [3], 'Suche nach Person');
eq(F({ q: 'parkplatz ost' }), [2], 'Suche im Ort');
eq(F({ q: 'gibtsnicht' }), [], 'Nichts gefunden');

// ---------- Sortierung und Kennzahlen ----------
eq(M.sortDefects(list).map((x) => x.no), [1, 7, 2, 3, 5, 4, 6], 'Offene zuerst (dringend, hoch, Frist), dann zuletzt erledigte');
const st = M.defectStats(list, TODAY, ME);
eq(st, { open: 4, neu: 3, urgent: 2, overdue: 1, mine: 1, done30: 1 }, 'Kennzahlen: offen, neu, dringend/hoch, überfällig, mir, erledigt in 30 Tagen');
eq(M.defectStats([], TODAY, ME), { open: 0, neu: 0, urgent: 0, overdue: 0, mine: 0, done30: 0 }, 'Kennzahlen ohne Meldungen');

// ---------- CSV ----------
n = 0;
const csv = M.defectsCsv([
  d({ title: '=HYPERLINK("x")', description: 'Zeile 1\nZeile 2; mit Semikolon', category: 'Gebäude', place: '+41 Ort', lat: 47.5, lng: 8.7, assignee_id: OTHER, due_on: '2026-12-20' })
], { customer: () => 'Kunde «A»', person: (id) => (id === OTHER ? 'Marco Keller' : 'Sandra Meier') });
const lines = csv.split('\r\n');
ok(csv.startsWith('﻿'), 'CSV mit BOM (Umlaute in Excel)');
ok(lines[0].replace('﻿', '').split(';').length === 16 && lines[0].includes('Priorität'), 'Kopfzeile mit 16 Spalten');
ok(lines[1].startsWith('M-1;"\'=HYPERLINK(""x"")"'), 'Formel wird entschärft, Anführungszeichen verdoppelt');
ok(lines[1].includes(";'+41 Ort;"), 'Plus am Anfang entschärft');
ok(lines[1].includes('"Zeile 1 Zeile 2; mit Semikolon"'), 'Zeilenumbruch entfernt, Semikolon in Anführungszeichen');
ok(lines[1].includes(';Marco Keller;20.12.2026;') && lines[1].includes(';Sandra Meier;'), 'Person und Frist');
eq(lines.length, 3, 'Eine Zeile pro Meldung, Zeilenende CRLF');

// ---------- Kategorien ----------
eq(M.cleanCategories([' Strasse ', 'strasse', '', 'Brunnen', 'A  B']), { list: ['Strasse', 'Brunnen', 'A B'], err: null }, 'Kategorien: trimmen, doppelte und leere weg, Reihenfolge bleibt');
ok(!!M.cleanCategories(['x'.repeat(61)]).err, 'Kategorie über 60 Zeichen: Fehler');
ok(!!M.cleanCategories(Array.from({ length: 41 }, (_, i) => 'K' + i)).err && !M.cleanCategories(Array.from({ length: 40 }, (_, i) => 'K' + i)).err, 'Höchstens 40 Kategorien');
const sql = src('../supabase/migrations/0037_maengel.sql');
const sqlCats = [...sql.match(/categories\s+text\[\] not null default array\[([^\]]+)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
eq(sqlCats, M.DEFAULT_CATEGORIES, 'Vorschlag der App gleich wie der Standard in der Datenbank');
const demo = src('../src/lib/backend.demo.data.ts');
const demoCats = [...demo.match(/defect_settings: \{ categories: \[([^\]]+)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
eq(demoCats, M.DEFAULT_CATEGORIES, 'Vorschlag gleich wie im Demo');

console.log(fails ? `\n${fails} Prüfung(en) fehlgeschlagen.` : '\nAlle Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
