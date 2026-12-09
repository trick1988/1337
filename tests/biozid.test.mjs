// Biozid-Nachweis: Zeiträume, Auswahl nach Zeitraum, Kunde und Suche, Menge pro Mittel, Stand der Fachbewilligungen
// (Ablauf, gültige Bewilligung am Tag des Einsatzes, ersetzte Einträge) und CSV für Excel.
// Start: node tests/biozid.test.mjs
import ts from 'typescript';
import { readFileSync } from 'node:fs';

const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const js = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const B = await import(url(js(src('../src/modules/biozid/biozid.ts'))));

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)})`);

// ---------- Hilfen ----------
eq([B.daysBetween('2026-12-09', '2026-12-31'), B.daysBetween('2026-03-01', '2026-02-28'), B.daysBetween('2024-02-28', '2024-03-01')], [22, -1, 2], 'Tage zwischen zwei Daten (auch Schaltjahr)');
eq([B.dmy('2026-12-09'), B.dmy(null), B.dmy('')], ['09.12.2026', '', ''], 'Datum Schweizer Schreibweise');
eq([B.qty(150), B.qty('12.5'), B.qty(1234567), B.qty(0.12345), B.qty(-2)], ['150', '12.5', '1’234’567', '0.123', '-2'], 'Mengen mit Tausender-Apostroph, höchstens drei Nachkommastellen');
eq(B.fileSafe('Bäckerei Frischknecht AG / Zürich'), 'Backerei_Frischknecht_AG_Zurich', 'Dateiname ohne Umlaute und Sonderzeichen');
eq(B.fileSafe('***'), 'Nachweis', 'Leerer Dateiname: «Nachweis»');

// ---------- Zeiträume ----------
eq(B.period('12m', '2026-12-09'), { from: '2025-12-10', to: '2026-12-09' }, 'Letzte 12 Monate');
eq(B.period('12m', '2024-02-29'), { from: '2023-03-01', to: '2024-02-29' }, 'Letzte 12 Monate ab dem 29. Februar');
eq(B.period('monat', '2026-02-10'), { from: '2026-02-01', to: '2026-02-28' }, 'Dieser Monat (Februar)');
eq(B.period('monat', '2024-02-10'), { from: '2024-02-01', to: '2024-02-29' }, 'Februar im Schaltjahr');
eq(B.period('vormonat', '2026-01-15'), { from: '2025-12-01', to: '2025-12-31' }, 'Letzter Monat über den Jahreswechsel');
eq(B.period('quartal', '2026-11-05'), { from: '2026-10-01', to: '2026-12-31' }, 'Dieses Quartal');
eq(B.period('jahr', '2026-06-01'), { from: '2026-01-01', to: '2026-12-31' }, 'Dieses Jahr');
eq(B.period('vorjahr', '2026-06-01'), { from: '2025-01-01', to: '2025-12-31' }, 'Letztes Jahr');
eq(B.PERIODS.map((p) => p[0]), ['12m', 'monat', 'vormonat', 'quartal', 'jahr', 'vorjahr', 'frei'], 'Auswahl der Zeiträume');

// ---------- Auswahl und Summen ----------
let n = 0;
const U = (o) => ({ id: 'u' + ++n, company_id: 'c1', created_at: `2026-11-0${n}T10:00:00Z`, biocide_id: 'b1', product: 'Köderblock', approval_no: 'CHZB9001', active_substance: 'Difenacoum', qty: 100, unit: 'g',
  job_id: null, customer_id: 'k1', site_id: null, place: 'Bäckerei Frischknecht AG', location: 'Lager', pest: 'Hausmaus', method: 'Köderstation', profile_id: 'p1', applicator: 'Marco Keller', note: null, stock_move_id: null, created_by: 'p1', ...o });
const uses = [
  U({ date: '2026-11-03' }),
  U({ date: '2026-11-20', qty: 50.5 }),
  U({ date: '2026-11-20', product: 'Schabengel', approval_no: 'CHZB9002', qty: 12, customer_id: 'k2', place: 'Hotel Seeblick AG', pest: 'Deutsche Schabe', method: 'Gelköder', applicator: 'Lea Brunner', profile_id: 'p2' }),
  U({ date: '2026-10-31', qty: 7 }),
  U({ date: '2026-11-25', product: 'Köderblock', approval_no: 'CHZB9001', unit: 'kg', qty: 0.2, customer_id: null, place: null, location: 'Eigener Werkhof' })
];
const nov = { from: '2026-11-01', to: '2026-11-30' };
eq(B.select(uses, nov).map((u) => u.id), ['u5', 'u3', 'u2', 'u1'], 'Zeitraum: neueste zuerst, gleicher Tag nach Erfassung');
eq(B.select(uses, { ...nov, customer: 'k1' }).map((u) => u.id), ['u2', 'u1'], 'Nur ein Kunde');
eq(B.select(uses, { ...nov, q: 'schabe' }).map((u) => u.id), ['u3'], 'Suche im Zielorganismus');
eq(B.select(uses, { ...nov, q: 'LEA' }).map((u) => u.id), ['u3'], 'Suche nach Person (Gross/Klein egal)');
eq(B.select(uses, { ...nov, q: 'werkhof' }).map((u) => u.id), ['u5'], 'Suche in der Einsatzstelle');
eq(B.select(uses, { from: '2026-10-31', to: '2026-10-31' }).map((u) => u.id), ['u4'], 'Erster und letzter Tag zählen mit');
eq(B.sums(B.select(uses, nov)), [
  { product: 'Köderblock', approval_no: 'CHZB9001', unit: 'g', qty: 150.5, count: 2 },
  { product: 'Köderblock', approval_no: 'CHZB9001', unit: 'kg', qty: 0.2, count: 1 },
  { product: 'Schabengel', approval_no: 'CHZB9002', unit: 'g', qty: 12, count: 1 }
], 'Menge pro Mittel (andere Einheit separat), nach Name');
eq(B.sums([U({ qty: 0.1 }), U({ qty: 0.2 })])[0].qty, 0.3, 'Summe ohne Rundungsfehler');

// ---------- Fachbewilligungen ----------
const Q = (o) => ({ id: 'q' + ++n, company_id: 'c1', created_at: '2026-01-01T00:00:00Z', profile_id: 'p1', kind: 'fachbewilligung', title: 'Fachbewilligung Schädlingsbekämpfung', number: null, issued_on: null, valid_until: null, file_path: null, file_name: null, note: null, ...o });
const day = '2026-12-09';
eq(B.qualState(Q({}), day).level, 0, 'Ohne Ablaufdatum: unbefristet');
eq(B.qualState(Q({ valid_until: '2027-03-01' }), day), { level: 1, cls: 'green', text: 'Gültig bis 01.03.2027', days: 82 }, 'Gültig');
eq(B.qualState(Q({ valid_until: '2027-02-07' }), day), { level: 2, cls: 'amber', text: 'Läuft in 60 Tagen ab (07.02.2027)', days: 60 }, 'Läuft in 60 Tagen ab: Meldung');
eq(B.qualState(Q({ valid_until: '2026-12-10' }), day).text, 'Läuft in 1 Tag ab (10.12.2026)', 'Morgen');
eq(B.qualState(Q({ valid_until: day }), day).text, 'Läuft heute ab', 'Heute (noch gültig)');
eq(B.qualState(Q({ valid_until: '2026-12-08' }), day), { level: 3, cls: 'red', text: 'Abgelaufen am 08.12.2026', days: -1 }, 'Abgelaufen');
eq(B.qualState(Q({ valid_until: '2027-02-08' }), day).level, 1, '61 Tage: noch keine Meldung');

const quals = [
  Q({ id: 'old', valid_until: '2025-12-31', number: 'A-1' }),
  Q({ id: 'new', issued_on: '2026-01-01', valid_until: '2030-12-31', number: 'A-2' }),
  Q({ id: 'kurs', kind: 'schulung', title: 'Weiterbildung Rodentizide', valid_until: '2026-12-20' }),
  Q({ id: 'lea', profile_id: 'p2', valid_until: '2026-06-30' })
];
eq(B.permitOn(quals, 'p1', '2025-06-01')?.id, 'old', 'Bewilligung am Tag des Einsatzes (alte war damals gültig)');
eq(B.permitOn(quals, 'p1', '2026-12-09')?.id, 'new', 'Heute gilt die neue');
eq(B.permitOn(quals, 'p1', '2025-12-31')?.id, 'old', 'Am letzten Tag noch gültig, neue erst ab Ausstellung');
eq(B.permitOn(quals, 'p2', '2026-12-09'), null, 'Abgelaufen: keine gültige Bewilligung');
eq(B.permitOn(quals, 'p3', '2026-12-09'), null, 'Ohne Eintrag: keine');
eq(B.permitOn(quals, null, '2026-12-09'), null, 'Ohne Person: keine');
eq(B.permitOn([Q({ id: 'kurs2', kind: 'schulung' })], 'p1', day), null, 'Eine Schulung ist keine Fachbewilligung');
eq(B.permitOn([Q({ id: 'a', valid_until: '2027-01-01' }), Q({ id: 'b' })], 'p1', day)?.id, 'b', 'Unbefristete zuerst');
eq(B.current(quals).map((q) => q.id).sort(), ['kurs', 'lea', 'new'], 'Ersetzte Bewilligung zählt für «Fällig» nicht mehr');
eq(B.current([Q({ id: 'x', title: ' Erste Hilfe ', kind: 'schulung', valid_until: '2026-01-01' }), Q({ id: 'y', title: 'erste hilfe', kind: 'schulung', valid_until: '2028-01-01' })]).map((q) => q.id), ['y'], 'Gleicher Titel (Gross/Klein, Leerzeichen) = ersetzt');
eq(B.current(quals).filter((q) => B.qualState(q, day).level >= 2).map((q) => q.id).sort(), ['kurs', 'lea'], 'Fällig: läuft bald ab oder abgelaufen');

// ---------- CSV ----------
const out = B.usesCsv([U({ date: '2026-11-03', qty: 12.5, note: 'Köder; ersetzt', place: '=HYPERLINK("x")' })], () => 'Nr. SB-1, bis 31.12.2030');
const rows = out.slice(1).split('\r\n');
ok(out.startsWith('﻿'), 'CSV mit BOM (Umlaute in Excel)');
eq(rows[0], 'Datum;Kunde / Einsatzort;Einsatzstelle;Mittel;Zulassungsnummer;Wirkstoff;Menge;Einheit;Zielorganismus;Ausbringung;Anwender/in;Fachbewilligung;Bemerkung', 'Spalten');
eq(rows[1], `03.11.2026;"'=HYPERLINK(""x"")";Lager;Köderblock;CHZB9001;Difenacoum;12,5;g;Hausmaus;Köderstation;Marco Keller;Nr. SB-1, bis 31.12.2030;"Köder; ersetzt"`, 'Zeile: Komma als Dezimaltrennzeichen, keine Formeln, Semikolon im Feld');
ok(out.endsWith('\r\n') && rows.length === 3, 'Zeilenende CRLF');
eq(B.csv(['a'], [[null], [undefined], ['-5'], ['@x']]).slice(1).split('\r\n').slice(1, 5), ['', '', "'-5", "'@x"], 'Leere Felder, Minus und @ werden nicht als Formel gelesen');

console.log(fails ? `\n${fails} Prüfung(en) fehlgeschlagen` : '\nAlles ok');
process.exit(fails ? 1 : 0);
