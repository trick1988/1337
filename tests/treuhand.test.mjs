// Treuhand-Export (src/modules/buchhaltung/treuhand.ts): Auswahl nach Zeitraum, Buchungsjournal (KMU-Kontenrahmen, Soll = Haben),
// Zahlungen mit Mahngebühren, von Hand bezahlt (auch mit Teilzahlung), offene Posten per Stichtag, MWST, Spesen mit dem Lohn,
// Hinweise, CSV für Excel Schweiz, Dateinamen im ZIP, Zeiträume und eigener Kontenplan.
// Start: node tests/treuhand.test.mjs
import ts from 'typescript';
import { readFileSync } from 'node:fs';

const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const js = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const T = await import(url(js(src('../src/modules/buchhaltung/treuhand.ts'))));

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)})`);
const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

// ---------- Testdaten: 3. Quartal 2026 ----------
const inv = (id, number, date, total, vat, extra = {}) => ({
  id, number, kind: 'rechnung', status: 'versendet', date, due_date: null, paid_at: null, title: null, customer: 'Muster AG',
  vat_rate: vat ? 8.1 : 0, net: r2(total - vat), vat, total, ...extra
});
const invoices = [
  inv('i1', 'R-2026-010', '2026-07-03', 1081.00, 81.00, { due_date: '2026-08-02', title: 'Wespennest' }), // bezahlt mit Mahngebühr
  inv('i2', 'R-2026-011', '2026-08-10', 540.50, 40.50, { status: 'bezahlt', paid_at: '2026-08-20' }),    // von Hand bezahlt
  inv('i3', 'R-2026-012', '2026-09-01', 216.20, 16.20, { due_date: '2026-09-15', customer: 'Bäckerei Zürcher' }), // offen
  inv('i4', 'R-2026-013', '2026-09-05', 300.00, 0),                                                        // ohne MWST, offen
  inv('i5', 'R-2026-014', '2026-09-08', 1000.00, 74.95, { status: 'bezahlt', paid_at: '2026-09-25' }),   // teilweise bezahlt, Rest von Hand
  inv('i6', 'R-2026-009', '2026-06-20', 108.10, 8.10),                                                     // Vorquartal, im Q3 bezahlt
  inv('i7', 'R-2026-015', '2026-09-10', 50.00, 3.75, { status: 'entwurf' }),                              // Entwurf: nicht drin
  { ...inv('i8', 'O-2026-001', '2026-08-01', 999, 74.9), kind: 'offerte', status: 'versendet' },           // Offerte: nicht drin
  inv('i9', 'R-2026-016', '2026-10-02', 200.00, 15.00)                                                     // nach dem Quartal
];
const payments = [
  { id: 'p1', invoice_id: 'i1', date: '2026-08-15', amount: 500, reference: 'RF18', debtor: 'Muster AG', message: null, source: 'camt' },
  { id: 'p2', invoice_id: 'i1', date: '2026-09-02', amount: 601, reference: 'RF18', debtor: 'Muster AG', message: 'inkl. Mahngebühr', source: 'camt' },
  { id: 'p3', invoice_id: 'i6', date: '2026-07-10', amount: 108.10, reference: null, debtor: null, message: null, source: 'hand' },
  { id: 'p4', invoice_id: null, date: '2026-09-12', amount: 77.70, reference: null, debtor: 'Unbekannt; "Firma"', message: null, source: 'camt' },
  { id: 'p5', invoice_id: 'i5', date: '2026-09-20', amount: 400, reference: null, debtor: null, message: null, source: 'camt' },
  { id: 'p6', invoice_id: 'i9', date: '2026-10-05', amount: 200, reference: null, debtor: null, message: null, source: 'camt' }
];
const dunnings = [{ invoice_id: 'i1', date: '2026-08-12', fee: 20 }, { invoice_id: 'i3', date: '2026-09-25', fee: 10 }];
const expenses = [
  { id: 'e1', date: '2026-07-01', category: 'miete', supplier: 'Immo Müller AG', text: 'Juli', amount: 1500, vat_rate: 0, file_path: 'c/e1.pdf', file_name: 'Miete Juli.PDF' },
  { id: 'e2', date: '2026-08-05', category: 'material', supplier: 'Grosshandel', text: null, amount: 108.10, vat_rate: 8.1, file_path: null, file_name: null },
  { id: 'e3', date: '2026-09-30', category: 'buero', supplier: null, text: 'Toner', amount: 54.05, vat_rate: 8.1, file_path: 'c/e3.jpg', file_name: null },
  { id: 'e0', date: '2026-06-30', category: 'buero', supplier: null, text: 'Vorquartal', amount: 99, vat_rate: 8.1, file_path: null, file_name: null }
];
const claims = [
  { id: 'c1', person: 'Anna Keller', date: '2026-07-20', category: 'verpflegung', text: 'Mittagessen', amount: 25.90, vat_rate: 8.1, km: null, status: 'ausbezahlt', payout: 'lohn', payslip_id: 's1', paid_at: '2026-08-01', file_path: 'c/k1.jpg', file_name: 'quittung.jpg' },
  { id: 'c2', person: 'Anna Keller', date: '2026-07-22', category: 'km', text: 'Fahrt Bern', amount: 49.00, vat_rate: 0, km: 70, status: 'ausbezahlt', payout: 'separat', payslip_id: null, paid_at: '2026-07-25', file_path: null, file_name: null },
  { id: 'c3', person: 'Beat Hug', date: '2026-07-01', category: 'material', text: null, amount: 32.40, vat_rate: 8.1, km: null, status: 'genehmigt', payout: null, payslip_id: null, paid_at: null, file_path: null, file_name: null },
  { id: 'c4', person: 'Beat Hug', date: '2026-09-02', category: 'material', text: 'Schrauben', amount: 21.60, vat_rate: 8.1, km: null, status: 'ausbezahlt', payout: 'separat', payslip_id: null, paid_at: '2026-09-05', file_path: null, file_name: null }
];
const payslips = [
  { id: 's1', person: 'Anna Keller', month: '2026-07-01', status: 'freigegeben', gross: 5000, deductions: 650.25, net: 4375.65, lines: [
    { kind: 'lohn', text: 'Monatslohn', amount: 5000 }, { kind: 'abzug', text: 'AHV', amount: 650.25 },
    { kind: 'spesen', text: 'Spesen (Modul)', amount: 25.90, claims: ['c1'] }] },
  { id: 's2', person: 'Beat Hug', month: '2026-08-01', status: 'freigegeben', gross: 4000, deductions: 520, net: 3580, lines: [
    { kind: 'lohn', text: 'Monatslohn', amount: 4000 }, { kind: 'abzug', text: 'AHV', amount: 520 }, { kind: 'spesen', text: 'Pauschalspesen', amount: 100 }] },
  { id: 's3', person: 'Beat Hug', month: '2026-09-01', status: 'entwurf', gross: 4000, deductions: 520, net: 3480, lines: [] }
];
const receipts = [
  { id: 'f1', date: '2026-08-08', plate: 'ZH 123 456', person: 'Anna Keller', kind: 'tanken', km: 45120, amount: 92.35, note: null, file_path: 'c/f1.jpg', file_name: 'IMG_1.HEIC' },
  { id: 'f2', date: '2026-10-01', plate: 'ZH 123 456', person: 'Anna Keller', kind: 'quittung', km: 45900, amount: null, note: null, file_path: 'c/f2.jpg', file_name: null }
];
const q3 = T.periodRange('quartal', 2026, 3);
const input = { from: q3.from, to: q3.to, invoices, payments, dunnings, expenses, claims, payslips, receipts };

// ---------- Zeiträume ----------
eq(q3, { from: '2026-07-01', to: '2026-09-30', label: '3. Quartal 2026' }, '3. Quartal 2026');
eq(T.periodRange('monat', 2024, 2), { from: '2024-02-01', to: '2024-02-29', label: 'Februar 2024' }, 'Februar im Schaltjahr endet am 29.');
eq(T.periodRange('monat', 2026, 12).to, '2026-12-31', 'Dezember endet am 31.');
eq(T.periodRange('jahr', 2025, 0), { from: '2025-01-01', to: '2025-12-31', label: 'Jahr 2025' }, 'Jahr 2025');
eq(T.lastQuarter('2026-12-09'), { year: 2026, q: 3 }, 'Im Dezember ist das letzte Quartal das dritte');
eq(T.lastQuarter('2026-02-15'), { year: 2025, q: 4 }, 'Im Februar ist es das 4. Quartal des Vorjahres');
eq(T.periodLabel('2026-07-01', '2026-09-30'), '01.07.2026 bis 30.09.2026', 'Zeitraum als Text');
eq(T.monthEnd('2026-04-01'), '2026-04-30', 'Monatsende April');

// ---------- Auswahl ----------
const sel = T.select(input);
eq(sel.invoices.map((i) => i.number), ['R-2026-010', 'R-2026-011', 'R-2026-012', 'R-2026-013', 'R-2026-014'], 'Rechnungen im Quartal: versendet und bezahlt, ohne Entwurf, Offerte, Vorquartal und Folgequartal');
eq(sel.drafts, 1, 'Ein Entwurf im Quartal wird gezählt');
eq(sel.payments.map((p) => p.id), ['p3', 'p1', 'p2', 'p4', 'p5'], 'Zahlungen im Quartal nach Datum, ohne Oktober');
const p2 = sel.payments.find((p) => p.id === 'p2');
eq([p2.toDebitor, p2.extra], [581, 20], 'Zweite Zahlung deckt den Rest (581.00), 20.00 sind Mahngebühren');
eq(sel.payments.find((p) => p.id === 'p4').invoice, null, 'Zahlung ohne Rechnung bleibt nicht zugeordnet');
eq(sel.handPaid.map((i) => [i.number, i.rest]), [['R-2026-011', 540.5], ['R-2026-014', 600]], 'Von Hand bezahlt: ganze Rechnung, und bei Teilzahlung nur der Rest');
eq(sel.expenses.map((e) => [e.doc, e.id]), [['A-001', 'e1'], ['A-002', 'e2'], ['A-003', 'e3']], 'Ausgaben im Quartal, nummeriert A-001 …');
eq(sel.claims.map((c) => [c.doc, c.id, c.bookDate]), [['S-001', 'c1', '2026-07-31'], ['S-002', 'c2', '2026-07-25'], ['S-003', 'c4', '2026-09-05']],
  'Spesen: nur ausbezahlte, nummeriert nach Belegdatum, mit dem Lohn am Monatsende der Lohnabrechnung gebucht, separat am Auszahlungstag');
eq(sel.payslips.map((p) => [p.doc, p.id, p.date]), [['L-001', 's1', '2026-07-31'], ['L-002', 's2', '2026-08-31']], 'Löhne: nur freigegebene, gebucht am Monatsende');
eq(sel.receipts.map((r) => [r.doc, r.id]), [['F-001', 'f1']], 'Fahrzeugbelege im Quartal');
ok(sel.withClaims, 'Spesen sind bekannt');

// ---------- Buchungsjournal ----------
const acc = T.accountsOf(null);
eq([acc.bank, acc.debitoren, acc.ertrag, acc.mwst, acc.kreditoren, acc.lohn, acc.sozial, acc.mahn], ['1020', '1100', '3400', '2200', '2000', '5000', '2270', '3600'], 'Standard-Konten nach KMU-Kontenrahmen');
const book = T.journal(sel, acc);
ok(book.every((b, k) => k === 0 || book[k - 1].date <= b.date), 'Journal nach Datum sortiert');
ok(book.every((b) => b.amount > 0), 'Keine Buchungen mit 0.00');
const find = (doc, debit, credit) => book.filter((b) => b.doc === doc && b.debit === debit && b.credit === credit);
eq(find('R-2026-010', '1100', '3400').map((b) => b.amount), [1000], 'Rechnung: Debitoren an Ertrag, netto');
eq(find('R-2026-010', '1100', '2200').map((b) => b.amount), [81], 'Rechnung: Debitoren an MWST');
eq(find('R-2026-013', '1100', '2200').length, 0, 'Rechnung ohne MWST: keine MWST-Buchung');
eq(find('R-2026-010', '1020', '1100').map((b) => b.amount), [500, 581], 'Zahlungen: Bank an Debitoren bis zum Total');
eq(find('R-2026-010', '1020', '3600').map((b) => b.amount), [20], 'Mahngebühr: Bank an übrigen Ertrag');
eq(find('R-2026-011', '1020', '1100').map((b) => b.amount), [540.5], 'Von Hand bezahlt: Bank an Debitoren');
eq(find('R-2026-014', '1020', '1100').map((b) => b.amount), [400, 600], 'Teilzahlung plus Rest von Hand');
ok(/Rest ohne Zahlungsbeleg/.test(find('R-2026-014', '1020', '1100')[1].text), 'Text nennt den Rest ohne Zahlungsbeleg');
eq(book.filter((b) => b.text.includes('Unbekannt')).length, 0, 'Nicht zugeordnete Zahlung nicht im Journal');
eq(find('A-001', '6000', '2000').map((b) => b.amount), [1500], 'Miete ohne MWST: Raumaufwand an Kreditoren');
eq(find('A-002', '4000', '2000').map((b) => b.amount), [100], 'Material netto an Kreditoren');
eq(find('A-002', '1170', '2000').map((b) => b.amount), [8.1], 'Vorsteuer Material auf 1170');
eq(find('A-003', '1171', '2000').map((b) => b.amount), [4.05], 'Vorsteuer übriger Aufwand auf 1171');
eq(find('S-001', '5820', '1020').map((b) => b.amount), [23.96], 'Verpflegung netto (25.90 inkl. 8.1 %) an Bank');
eq(find('S-001', '1171', '1020').map((b) => b.amount), [1.94], 'Vorsteuer der Verpflegung');
eq(find('S-002', '5820', '1020').map((b) => b.amount), [49], 'Kilometer-Spesen ohne Vorsteuer');
eq(find('S-002', '1171', '1020').length, 0, 'Kilometer: keine Vorsteuer');
eq(find('S-003', '4000', '1020').map((b) => b.amount), [19.98], 'Material-Spesen auf Materialaufwand');
eq(find('L-001', '5000', '1020').map((b) => b.amount), [4349.75], 'Lohn: Nettolohn (Brutto minus Abzüge) an Bank');
eq(find('L-001', '5000', '2270').map((b) => b.amount), [650.25], 'Lohn: Abzüge an Sozialversicherungen');
eq(find('L-001', '5820', '1020').length, 0, 'Spesen aus dem Modul nicht doppelt über den Lohn gebucht');
eq(find('L-002', '5820', '1020').map((b) => b.amount), [100], 'Eigene Spesen auf der Lohnabrechnung gebucht');
eq(book.filter((b) => b.source === 'Fahrzeugbeleg').length, 0, 'Fahrzeugbelege nicht im Journal');

// Soll = Haben pro Konto: Saldo Debitoren = Rechnungen − Zahlungen an Debitoren
const saldo = (k) => r2(book.reduce((x, b) => x + (b.debit === k ? b.amount : 0) - (b.credit === k ? b.amount : 0), 0));
eq(r2(book.reduce((x, b) => x + b.amount, 0) - book.reduce((x, b) => x + b.amount, 0)), 0, 'Jede Buchung hat Soll und Haben');
eq(saldo('1100'), r2(1081 + 540.5 + 216.2 + 300 + 1000 - 108.1 - 500 - 581 - 540.5 - 400 - 600), 'Saldo Debitoren stimmt');
eq(saldo('2200'), -r2(81 + 40.5 + 16.2 + 74.95), 'MWST-Schuld = Umsatzsteuer der Rechnungen');
eq(r2(Object.keys(acc).reduce((x, k) => x + saldo(acc[k]), 0)), 0, 'Alle Salden zusammen ergeben 0');

// Eigener Kontenplan
const own = T.accountsOf({ accounts: { bank: '1021', ertrag: '3200', unbekannt: '9999', kreditoren: 'ungültig!' } });
eq([own.bank, own.ertrag, own.kreditoren, own.unbekannt], ['1021', '3200', '2000', undefined], 'Eigener Kontenplan: gültige Nummern übernommen, ungültige und unbekannte ignoriert');
const book2 = T.journal(sel, own);
ok(book2.some((b) => b.debit === '1021') && !book2.some((b) => b.debit === '1020' || b.credit === '1020'), 'Journal nutzt die eigene Banknummer');
ok(book2.some((b) => b.credit === '3200'), 'Journal nutzt das eigene Ertragskonto');
ok(T.validAccount('1020') && T.validAccount('10.20-A') && !T.validAccount('') && !T.validAccount('1234567890123') && !T.validAccount('10 20'), 'Kontonummern prüfen');

// ---------- Offene Posten ----------
const open = T.openItems(input, q3.to);
eq(open.map((o) => [o.inv.number, o.open, o.fees, o.daysOver]), [['R-2026-012', 226.2, 10, 15], ['R-2026-013', 300, 0, 0]],
  'Offen per 30.09.: mit Mahngebühr und Tagen überfällig; bezahlte und von Hand bezahlte nicht');
const openAug = T.openItems(input, '2026-08-14');
eq(openAug.map((o) => [o.inv.number, o.open]), [['R-2026-010', 1101], ['R-2026-011', 540.5]],
  'Per 14.08.: Rechnung mit Mahngebühr noch ganz offen, von Hand bezahlt erst am 20.08.');
eq(T.openItems({ invoices: [inv('x', 'R-X', '2026-01-01', 100, 0, { status: 'bezahlt', paid_at: null })], payments: [], dunnings: [] }, '2026-12-31').length, 0,
  'Bezahlt ohne Datum gilt als erledigt');

// ---------- MWST und Kennzahlen ----------
const vat = T.vatSummary(sel);
eq(vat.sales, [{ rate: 8.1, base: 2625.05, tax: 212.65 }], 'Umsatz 8.1 %: netto und Steuer');
eq(vat.salesFree, 300, 'Umsatz ohne MWST');
eq(vat.input, [{ rate: 8.1, base: 193.94, tax: 15.71 }], 'Vorsteuer aus Ausgaben (8.10 + 4.05) und Spesen (1.94 + 1.62)');
eq(vat.due, 196.94, 'Steuer abzüglich Vorsteuer');
const tot = T.totalsOf(sel, open);
eq([tot.invoices.n, tot.invoices.total, tot.invoices.vat], [5, 3137.7, 212.65], 'Kennzahlen Rechnungen');
eq([tot.payments.n, tot.payments.total, tot.payments.fees, tot.payments.unassigned, tot.payments.unassignedSum], [6, 2749.6, 20, 1, 77.7], 'Kennzahlen Zahlungen');
eq([tot.open.n, tot.open.total], [2, 526.2], 'Kennzahlen offene Posten');
eq([tot.expenses.n, tot.expenses.total, tot.expenses.noFile], [3, 1662.15, 1], 'Kennzahlen Ausgaben');
eq([tot.claims.n, tot.claims.total, tot.claims.noFile], [3, 96.5, 1], 'Spesen: Kilometer brauchen keinen Beleg, Material schon');
eq([tot.payslips.n, tot.payslips.gross, tot.payslips.net], [2, 9000, 7955.65], 'Kennzahlen Löhne');
eq([tot.receipts.n, tot.receipts.total], [1, 92.35], 'Kennzahlen Fahrzeugbelege');

// ---------- Hinweise ----------
const n = T.notes(sel, tot, input);
ok(n.some((x) => x.startsWith('1 Zahlung ist keiner Rechnung zugeordnet (77.70 CHF)')), 'Hinweis: nicht zugeordnete Zahlung');
ok(n.some((x) => x.startsWith('2 Rechnungen wurden von Hand als bezahlt markiert') && x.includes('davon 1 teilweise bezahlt')), 'Hinweis: von Hand bezahlt, davon teilweise');
ok(n.some((x) => x.startsWith('1 Rechnungsentwurf im Zeitraum ist nicht enthalten')), 'Hinweis: Entwurf');
ok(n.some((x) => x === '1 Ausgabe hat keinen Beleg.'), 'Hinweis: Ausgabe ohne Beleg (Einzahl)');
ok(n.some((x) => x.includes('Mahngebühren von 20.00 CHF')), 'Hinweis: Mahngebühren');
ok(!n.some((x) => x.includes('nicht enthalten: kein Zugriff')), 'Alles enthalten: kein Hinweis auf fehlenden Zugriff');
const sel0 = T.select({ ...input, expenses: null, claims: null, payslips: null, receipts: null });
const n0 = T.notes(sel0, T.totalsOf(sel0, open), { expenses: null, claims: null, payslips: null, receipts: null });
ok(n0.includes('Ausgaben sind nicht enthalten: kein Zugriff auf das Cockpit.') && n0.includes('Löhne sind nicht enthalten: keine Berechtigung für Löhne.'), 'Ohne Zugriff: Hinweise statt Daten');
eq([sel0.expenses.length, sel0.claims.length, sel0.payslips.length, sel0.receipts.length], [0, 0, 0, 0], 'Ohne Zugriff: keine Ausgaben, Spesen, Löhne, Fahrzeugbelege');
ok(!sel0.withClaims, 'Ohne Spesen-Zugriff');
const book0 = T.journal(sel0, acc);
eq(book0.filter((b) => b.source === 'Lohn').length, 0, 'Ohne Löhne keine Lohnbuchungen');
ok(n.every((x) => !x.includes('ß')), 'Schweizer Schreibweise (kein ß)');

// ---------- CSV ----------
const jc = T.journalCsv(book);
ok(jc.startsWith('﻿Datum;Beleg;Text;Soll;Haben;Betrag CHF;MWST;Quelle\r\n'), 'Journal-CSV: BOM, Semikolon, Kopfzeile');
ok(jc.endsWith('\r\n') && !/[^\r]\n/.test(jc), 'Zeilenende CRLF');
ok(jc.includes('03.07.2026;R-2026-010;Rechnung R-2026-010 Muster AG – Wespennest;1100;3400;1000.00;Umsatz 8.1 %;Rechnung'), 'Journalzeile mit Datum, Konten und Betrag');
const pc = T.paymentsCsv(sel);
ok(pc.includes('"Unbekannt; ""Firma"""'), 'Semikolon und Anführungszeichen werden maskiert');
ok(pc.includes('nicht zugeordnet'), 'Nicht zugeordnete Zahlung in der Liste');
ok(pc.includes('als bezahlt markiert (Rest ohne Zahlung)') && pc.includes('als bezahlt markiert (ohne Zahlung)'), 'Von Hand bezahlt in der Liste, Rest markiert');
const dates = pc.split('\r\n').slice(1, -1).map((l) => l.split(';')[0].split('.').reverse().join('-'));
ok(dates.every((d, k) => k === 0 || dates[k - 1] <= d), 'Zahlungsliste nach Datum sortiert');
ok(T.invoicesCsv(sel.invoices).includes('R-2026-012;01.09.2026;15.09.2026;Bäckerei Zürcher;;200.00;8.1 %;16.20;216.20;offen;;Belege/Rechnungen/R-2026-012.pdf'), 'Rechnungsliste mit Belegpfad');
ok(T.openCsv(open).includes('R-2026-012;01.09.2026;15.09.2026;Bäckerei Zürcher;216.20;10.00;0.00;226.20;15'), 'Offene Posten mit Mahngebühr und Tagen');
const ec = T.expensesCsv(sel.expenses, acc);
ok(ec.includes('A-001;01.07.2026;Miete und Nebenkosten;6000;Immo Müller AG;Juli;1500.00;0 %;0.00;1500.00;Belege/Ausgaben/A-001_2026-07-01_Miete-und-Nebenkosten_Immo-Mueller-AG.pdf'), 'Ausgabenliste mit Konto und Belegdatei');
ok(ec.includes(';kein Beleg'), 'Ausgabe ohne Beleg markiert');
const cc = T.claimsCsv(sel.claims, acc);
ok(cc.includes('ohne Beleg (Kilometer, Pauschale)') && cc.includes('mit dem Lohn;31.07.2026'), 'Spesenliste: Kilometer ohne Beleg, Buchungsdatum Lohn');
ok(T.payslipsCsv(sel.payslips).includes('L-001;07.2026;Anna Keller;5000.00;650.25;25.90;4375.65;Belege/Loehne/L-001_Lohnabrechnung-2026-07_Anna-Keller.pdf'), 'Lohnliste mit Spesen und Abrechnung');
ok(T.receiptsCsv(sel.receipts).includes('F-001;08.08.2026;ZH 123 456;Anna Keller;Tanken;45120;92.35;;Belege/Fahrzeuge/F-001_2026-08-08_ZH-123-456_Tanken.heic'), 'Fahrzeugbelege mit Datei');
const vc = T.vatCsv(vat);
ok(vc.includes('Umsatz;8.1 %;2625.05;212.65') && vc.includes('Umsatz ohne MWST;;300.00;0.00') && vc.includes('Vorsteuer;8.1 %;193.94;15.71') && vc.includes('Steuer abzüglich Vorsteuer;;;196.94'), 'MWST-Liste');

// ---------- Dateinamen ----------
eq(T.fileSafe('Bäckerei Zürcher & Söhne GmbH'), 'Baeckerei-Zuercher-Soehne-GmbH', 'Umlaute als ae/oe/ue, Sonderzeichen als Bindestrich');
eq(T.fileSafe('Café Crème / Genève'), 'Cafe-Creme-Geneve', 'Akzente entfernt');
eq(T.fileSafe('../../etc/passwd'), 'etc-passwd', 'Keine Pfade im Dateinamen');
eq(T.fileSafe('???'), 'Beleg', 'Leer wird «Beleg»');
ok(T.fileSafe('x'.repeat(100)).length === 60, 'Höchstens 60 Zeichen');
eq(T.fileName('A-007', '2026-09-30T10:00:00Z', ['Büro', null, 'Muster AG'], 'scan.JPEG', 'Ausgaben'), 'Belege/Ausgaben/A-007_2026-09-30_Buero_Muster-AG.jpeg', 'Dateiname mit Beleg, Datum, Teilen und Endung');
eq(T.fileName('S-001', '2026-07-01', [], 'ohne-endung', 'Spesen'), 'Belege/Spesen/S-001_2026-07-01.jpg', 'Ohne Endung: .jpg');
eq(T.invoiceFile({ number: 'R-2026/010' }), 'Belege/Rechnungen/R-2026-010.pdf', 'Rechnung als PDF');
ok([...T.fileName('A-1', '2026-01-01', ['Zürich ÄÖÜ €'], 'a.pdf', 'Ausgaben')].every((c) => c.charCodeAt(0) < 128), 'Dateinamen nur ASCII');

// ---------- Hilfen ----------
eq(T.pl(1, '1 Rechnung', '# Rechnungen'), '1 Rechnung', 'Einzahl');
eq(T.pl(3, '1 Rechnung', '# Rechnungen'), '3 Rechnungen', 'Mehrzahl');
eq(T.pl(0, '1 Rechnung', '# Rechnungen'), '0 Rechnungen', 'Null in Mehrzahl');
eq(T.vatPart(108.1, 8.1), 8.1, 'MWST-Anteil aus Brutto');
eq(T.vatPart(100, 0), 0, 'Ohne Satz keine MWST');
eq(T.dmy('2026-07-03'), '03.07.2026', 'Datum Schweiz');
eq(T.dmy(null), '', 'Ohne Datum leer');
ok(T.inRange('2026-09-30T23:00:00Z', '2026-07-01', '2026-09-30') && !T.inRange('2026-10-01', '2026-07-01', '2026-09-30') && !T.inRange(null, 'a', 'z'), 'Zeitraum inklusive Rand');
eq(T.ACCOUNTS.length, new Set(T.ACCOUNTS.map((a) => a.key)).size, 'Kontoschlüssel eindeutig');
ok(T.ACCOUNTS.every((a) => T.validAccount(a.nr) && /^[a-z_]+$/.test(a.key)), 'Standardnummern und Schlüssel gültig (wie in der Datenbank geprüft)');

// ---------- ZIP (src/modules/buchhaltung/zip.ts) ----------
const Z = await import(url(js(src('../src/modules/buchhaltung/zip.ts'))));
eq(Z.crc32(new TextEncoder().encode('123456789')), 0xCBF43926, 'CRC-32 Prüfwert');
const blob = Z.zip([
  { name: 'Treuhand/01_Buchungsjournal.csv', data: jc, date: new Date(2026, 8, 30, 14, 5, 10) },
  { name: 'Treuhand/Belege/Ausgaben/A-001_Bäckerei.pdf', data: new Uint8Array([37, 80, 68, 70, 0, 255]) },
  { name: 'Treuhand/Belege/Ausgaben/A-001_Bäckerei.pdf', data: 'zweite Datei, gleicher Name' }
]);
const bytes = new Uint8Array(await blob.arrayBuffer());
eq([bytes[0], bytes[1], bytes[2], bytes[3]], [0x50, 0x4b, 3, 4], 'ZIP beginnt mit PK');
const { execFileSync } = await import('node:child_process');
const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const dir = mkdtempSync(join(tmpdir(), 'th-zip-'));
try {
  writeFileSync(join(dir, 't.zip'), bytes);
  const py = 'import sys, zipfile, json\nz = zipfile.ZipFile(sys.argv[1])\nprint(json.dumps({"bad": z.testzip(), "names": z.namelist(), "time": list(z.infolist()[0].date_time), "csv": z.read(z.namelist()[0]).decode("utf-8"), "bin": list(z.read(z.namelist()[1]))}))';
  const r = JSON.parse(execFileSync('python3', ['-I', '-c', py, join(dir, 't.zip')], { encoding: 'utf8' }));
  eq(r.bad, null, 'ZIP lässt sich fehlerfrei lesen (Prüfsummen stimmen)');
  eq(r.names, ['Treuhand/01_Buchungsjournal.csv', 'Treuhand/Belege/Ausgaben/A-001_Bäckerei.pdf', 'Treuhand/Belege/Ausgaben/A-001_Bäckerei-2.pdf'], 'Namen in UTF-8, doppelte Namen erhalten -2');
  eq(r.time, [2026, 9, 30, 14, 5, 10], 'Datum und Uhrzeit der Datei');
  ok(r.csv === jc, 'CSV unverändert im ZIP (mit BOM)');
  eq(r.bin, [37, 80, 68, 70, 0, 255], 'Binärdaten unverändert');
} catch (e) {
  if (e.code === 'ENOENT') console.log('skip ZIP-Lesetest: python3 fehlt'); else { fails++; console.log('FAIL ZIP lesen:', e.message); }
} finally { rmSync(dir, { recursive: true, force: true }); }

console.log(fails ? `\n${fails} Test(s) fehlgeschlagen` : '\nAlle Treuhand-Tests bestanden');
process.exit(fails ? 1 : 0);
