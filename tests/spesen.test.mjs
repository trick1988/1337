// Spesen: Reglement, Kilometer, Belegpflicht, Hinweise (Höchstbetrag, ohne Beleg, doppelt), Spesen für den Lohn (Monat, andere
// Abrechnung, separat ausbezahlt), Lohnzeilen pro Kategorie, Lohnabrechnung mit Spesen, Auswertung, Lohnausweis und CSV.
// Start: node tests/spesen.test.mjs
import ts from 'typescript';
import { readFileSync } from 'node:fs';

const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const js = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const format = url(js(src('../src/lib/format.ts')));
const spesenUrl = url(js(src('../src/modules/spesen/spesen.ts')).replace("'../../lib/format'", `'${format}'`));
const S = await import(spesenUrl);
const invoice = url(js(src('../src/modules/buchhaltung/invoice.ts')).replace("'../../lib/format'", `'${format}'`));
const P = await import(url(js(src('../src/modules/buchhaltung/payroll.ts')).replace("'./invoice'", `'${invoice}'`).replace("'../spesen/spesen'", `'${spesenUrl}'`)));

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)})`);

// ---------- Reglement ----------
eq(S.rulesOf(null), { kmRate: 0.7, receiptMin: 0, limits: {}, flats: [] }, 'Ohne Einstellungen: Fr. 0.70 pro km, Beleg immer, keine Höchstbeträge und Pauschalen');
const R = S.rulesOf({ km_rate: '0.75', exp_receipt_min: 20, exp_limits: { verpflegung: 30, km: 99, foo: 1 }, exp_flats: [{ label: 'Znüni', amount: '8' }] });
eq(R, { kmRate: 0.75, receiptMin: 20, limits: { verpflegung: 30 }, flats: [{ label: 'Znüni', amount: 8 }] }, 'Reglement der Firma (nur Höchstbeträge für Belege)');
eq(S.rulesOf({ exp_receipt_min: null }).receiptMin, null, 'Beleg freiwillig');
eq([S.receiptRule(S.rulesOf(null)), S.receiptRule(R), S.receiptRule(S.rulesOf({ exp_receipt_min: null }))], ['Beleg immer Pflicht', 'Beleg Pflicht über Fr. 20.–', 'Beleg freiwillig'], 'Text zur Belegpflicht');
eq([S.kmAmount(42, 0.7), S.kmAmount(12.5, 0.75), S.kmAmount(1, 0.705)], [29.4, 9.38, 0.71], 'Kilometer × Ansatz auf Rappen');
eq([S.needsReceipt('verpflegung', 20, R), S.needsReceipt('verpflegung', 20.05, R), S.needsReceipt('km', 500, R), S.needsReceipt('pauschale', 500, R)], [false, true, false, false], 'Belegpflicht über dem Betrag, nie bei Kilometern und Pauschalen');
eq([S.catLabel('oev'), S.defaultVat('uebernachtung'), S.defaultVat('km'), S.CATS.length, S.RECEIPT_CATS.length], ['Bahn / ÖV', 3.8, 0, 9, 7], 'Kategorien und MWST-Vorschlag');

// ---------- Hinweise ----------
const c = (o) => ({ id: 'x', profile_id: 'p1', date: '2026-11-10', category: 'verpflegung', amount: 25, status: 'offen', file_path: 'f', vat_rate: 8.1, km: null, km_rate: null, payout: null, payslip_id: null, paid_at: null, text: null, file_name: null, ...o });
const list = [c({ id: 'a' }), c({ id: 'b', amount: 25 }), c({ id: 'd', amount: 25, status: 'abgelehnt' }), c({ id: 'e', profile_id: 'p2' })];
eq(S.dupesOf(list[0], list).map((x) => x.id), ['b'], 'Doppelt: gleiche Person, Tag, Kategorie und Betrag (abgelehnte zählen nicht)');
eq(S.warnings(c({ id: 'a', amount: 35, file_path: null }), R, list).map((w) => w.key), ['limit', 'beleg'], 'Hinweise: über dem Höchstbetrag, ohne Beleg');
eq(S.warnings(list[0], R, list).map((w) => w.text), ['Vielleicht doppelt (gleicher Tag und Betrag)'], 'Hinweis: vielleicht doppelt');
eq(S.warnings(c({ amount: 30 }), R, []), [], 'Genau der Höchstbetrag: kein Hinweis');

// ---------- Spesen für den Lohn ----------
const claims = [
  c({ id: 'k1', category: 'km', km: 42, km_rate: 0.7, amount: 29.4, status: 'genehmigt', date: '2026-11-03', text: 'Winterthur – Zürich' }),
  c({ id: 'k2', category: 'km', km: 10.5, km_rate: 0.7, amount: 7.35, status: 'genehmigt', date: '2026-10-28' }),
  c({ id: 'v1', amount: 24.5, status: 'genehmigt', date: '2026-11-04' }),
  c({ id: 'v2', amount: 31, status: 'genehmigt', date: '2026-11-02' }),
  c({ id: 'h1', category: 'uebernachtung', amount: 145, status: 'genehmigt', date: '2026-11-20', vat_rate: 3.8 }),
  c({ id: 'p1', category: 'pauschale', amount: 20, status: 'genehmigt', date: '2026-11-05', text: 'Mittagessen auswärts' }),
  c({ id: 'o1', amount: 12, status: 'offen' }),
  c({ id: 'r1', amount: 12, status: 'abgelehnt' }),
  c({ id: 's1', amount: 18, status: 'ausbezahlt', payout: 'separat', paid_at: '2026-11-08' }),
  c({ id: 'n1', amount: 40, status: 'genehmigt', date: '2026-12-01' }),
  c({ id: 'x1', amount: 50, status: 'genehmigt', payslip_id: 'anders' }),
  c({ id: 'm1', amount: 60, status: 'genehmigt', payslip_id: 'diese' }),
  c({ id: 'z1', amount: 70, status: 'genehmigt', profile_id: 'p2' })
];
eq(S.claimsForSlip(claims, 'p1', '2026-11', null).map((x) => x.id), ['k1', 'k2', 'v1', 'v2', 'h1', 'p1'], 'November: genehmigte Spesen bis Monatsende (nicht offen, abgelehnt, separat, Dezember, andere Abrechnung, andere Person)');
eq(S.claimsForSlip(claims, 'p1', '2026-11', 'diese').map((x) => x.id), ['k1', 'k2', 'v1', 'v2', 'h1', 'p1', 'm1'], 'Bestehende Abrechnung: ihre eigenen Spesen bleiben dabei');
const lines = S.claimLines(S.claimsForSlip(claims, 'p1', '2026-11', null));
eq(lines.map((l) => [l.text, l.amount, l.claims]), [
  ['Spesen Verpflegung (2 Belege)', 55.5, ['v2', 'v1']],
  ['Spesen Übernachtung', 145, ['h1']],
  ['Kilometer Privatauto (52.5 km)', 36.75, ['k2', 'k1']],
  ['Pauschale Mittagessen auswärts', 20, ['p1']]
], 'Eine Zeile pro Kategorie, nach Datum, Betrag = Summe');
ok(lines.every((l) => l.kind === 'spesen' && l.auto === true), 'Spesenzeilen ohne Abzüge, automatisch');
eq([lines[2].base, lines[2].unit, lines[2].rate], [52.5, 'km', 0.7], 'Kilometer: Anzahl und Ansatz auf der Abrechnung');
eq(S.claimLines([c({ id: 'q1', category: 'km', km: 5, km_rate: 0.7, amount: 3.5 }), c({ id: 'q2', category: 'km', km: 5, km_rate: 0.8, amount: 4 })])[0].rate, undefined, 'Verschiedene Ansätze: kein gemeinsamer Ansatz');
eq(S.claimLines([c({ id: 'q1', category: 'pauschale', amount: 20 }), c({ id: 'q2', category: 'pauschale', amount: 50 })])[0].text, 'Pauschalen (2)', 'Mehrere Pauschalen');

const set = { profile_id: 'p1', pay_type: 'monat', monthly_salary: 5000, hourly_rate: 0, workload: 100, holiday_pct: 0, thirteenth: 'nein', vacation_days: 25,
  commission: false, comm_threshold: 0, comm_rate: 0, comm_basis: 'zahlung', comm_interval: 1, comm_start: '2026-01-01', comm_gross: false, bvg_amount: 0, qst_pct: 0 };
const b = P.buildPayslip({ month: '2026-11', s: set, co: { ahv_pct: 5.3, alv_pct: 1.1, alv_max: 148200, nbu_pct: 0, ktg_pct: 0 }, times: [], invoices: [], earlier: [], leave: [],
  manual: [{ text: 'Spesen bar', kind: 'spesen', amount: 15 }, { text: 'alt', kind: 'spesen', amount: 99, auto: true, claims: ['v1'] }], claims: S.claimsForSlip(claims, 'p1', '2026-11', null) });
eq(b.gross, 5000, 'Spesen erhöhen den Bruttolohn nicht');
eq(b.lines.filter((l) => l.kind === 'abzug').map((l) => l.base), [5000, 5000], 'AHV und ALV nur auf dem Lohn');
eq(b.lines.filter((l) => l.kind === 'spesen').map((l) => l.text), ['Spesen Verpflegung (2 Belege)', 'Spesen Übernachtung', 'Kilometer Privatauto (52.5 km)', 'Pauschale Mittagessen auswärts', 'Spesen bar'], 'Spesen aus dem Modul, dann von Hand (alte automatische Zeile fällt weg)');
eq(b.net, Math.round((5000 - 265 - 55 + 55.5 + 145 + 36.75 + 20 + 15) * 100) / 100, 'Auszahlung: Lohn − Abzüge + Spesen');

// ---------- Auswertung und Lohnausweis ----------
const y = S.yearSummary(claims, 2026);
const p1 = y.people.find((p) => p.profile_id === 'p1');
eq([p1.total, p1.open, p1.km, p1.cats.verpflegung, p1.months[9], p1.months[10], p1.months[11]], [425.25, 12, 52.5, 223.5, 7.35, 377.9, 40], 'Pro Person: genehmigt und ausbezahlt, offen getrennt, Kilometer, Kategorie und Monat');
eq([y.total, y.open, y.cats.km], [495.25, 12, 36.75], 'Firma: Summe, offen, pro Kategorie');
eq([S.vatOf({ amount: 108.1, vat_rate: 8.1 }), S.vatOf({ amount: 145, vat_rate: 3.8 }), S.vatOf({ amount: 29.4, vat_rate: 0 })], [8.1, 5.31, 0], 'Vorsteuer im Betrag');
const paid = [
  c({ id: 'a1', status: 'ausbezahlt', paid_at: '2026-11-30', amount: 100 }), c({ id: 'a2', category: 'km', status: 'ausbezahlt', paid_at: '2026-12-31', amount: 50 }),
  c({ id: 'a3', category: 'telefon', status: 'ausbezahlt', paid_at: '2026-06-30', amount: 30 }), c({ id: 'a4', category: 'pauschale', status: 'ausbezahlt', paid_at: '2026-03-31', amount: 20 }),
  c({ id: 'a5', status: 'ausbezahlt', paid_at: '2027-01-31', date: '2026-12-20', amount: 999 }), c({ id: 'a6', status: 'genehmigt', amount: 77 })
];
eq(S.lohnausweis(paid, 'p1', 2026), { '13.1.1': 150, '13.1.2': 30, '13.2.3': 20 }, 'Lohnausweis: im Jahr ausbezahlt, nach Ziffer 13.1.1 / 13.1.2 / 13.2.3');

// ---------- CSV ----------
const csv = S.claimsCsv([c({ id: 'c1', text: '=SUMME(A1)', amount: 108.1, status: 'ausbezahlt', payout: 'lohn', paid_at: '2026-11-30', file_name: 'quittung;1.jpg' }),
  c({ id: 'c2', category: 'km', km: 42, amount: 29.4, vat_rate: 0, date: '2026-11-01', profile_id: 'p2', text: 'Fahrt "Zürich"', file_path: null })], (id) => ({ p1: 'Anna', p2: 'Beat' })[id]);
const rows = csv.replace(/^﻿/, '').trim().split('\r\n');
eq(rows[0], 'Datum;Person;Kategorie;Beschreibung;Kilometer;Betrag;MWST %;Vorsteuer;Status;Auszahlung;Ausbezahlt am;Beleg', 'CSV: Kopfzeile');
eq(rows[1], '01.11.2026;Beat;Kilometer Privatauto;"Fahrt ""Zürich""";42;29.40;0;0.00;Offen;;;', 'CSV: Kilometer, Anführungszeichen maskiert, nach Datum');
eq(rows[2], `10.11.2026;Anna;Verpflegung;'=SUMME(A1);;108.10;8.1;8.10;Ausbezahlt;mit dem Lohn;30.11.2026;"quittung;1.jpg"`, 'CSV: keine Formeln, Semikolon im Feld');
ok(csv.startsWith('﻿'), 'CSV mit BOM (Umlaute in Excel)');

console.log(fails ? `\n${fails} Prüfung(en) fehlgeschlagen` : '\nAlles ok');
process.exit(fails ? 1 : 0);
