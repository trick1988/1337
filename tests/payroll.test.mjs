// Lohnlogik: Provision (Schwelle, Satz, bei Rechnung oder bei Zahlung, Auszahlungsrhythmus, Nachzahlung), Monats- und Stundenlohn,
// 13. Monatslohn, Abzüge, Ferien und Überstunden. Start: node tests/payroll.test.mjs
import ts from 'typescript';
import { readFileSync } from 'node:fs';

const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const js = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const format = url(js(src('../src/lib/format.ts')));
const invoice = url(js(src('../src/modules/buchhaltung/invoice.ts')).replace("'../../lib/format'", `'${format}'`));
const spesen = url(js(src('../src/modules/spesen/spesen.ts')).replace("'../../lib/format'", `'${format}'`));
const m = await import(url(js(src('../src/modules/buchhaltung/payroll.ts')).replace("'./invoice'", `'${invoice}'`).replace("'../spesen/spesen'", `'${spesen}'`)));

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)})`);

const P = 'p1';
const inv = (id, date, net, status, paid_at = null, seller = P) => ({ id, kind: 'rechnung', seller_id: seller, date, status, paid_at, vat_rate: 8.1, lines: [{ text: 'x', qty: 1, unit: 'Stk.', price: net }] });
const S = (o = {}) => ({ profile_id: P, pay_type: 'monat', monthly_salary: 5000, hourly_rate: 0, workload: 100, holiday_pct: 0, thirteenth: 'nein', vacation_days: 25,
  commission: true, comm_threshold: 20000, comm_rate: 15, comm_basis: 'zahlung', comm_interval: 1, comm_start: '2026-01-01', comm_gross: false, bvg_amount: 0, qst_pct: 0, ...o });

// ---------- Eintritt während des Jahres ----------
eq(m.yearShare(null, 2026), 1, 'Ohne Eintritt: ganzes Jahr');
eq(m.yearShare('2020-05-01', 2026), 1, 'Eintritt in einem früheren Jahr: ganzes Jahr');
eq(Math.round(m.yearShare('2026-10-01', 2026) * 1000) / 1000, 0.252, 'Eintritt 1. Oktober: 92 von 365 Tagen');
eq(m.yearShare('2027-01-01', 2026), 0, 'Eintritt erst nächstes Jahr: nichts');
{
  const dez = (e) => m.buildPayslip({ s: S({ commission: false, thirteenth: 'dezember', monthly_salary: 5200, entry_date: e }), month: '2026-12', co: null, times: [], invoices: [], earlier: [], leave: [] }).lines.filter((l) => /13\./.test(l.text));
  eq(dez(null).map((l) => [l.text, l.amount]), [['13. Monatslohn', 5200]], 'Dezember: voller 13. Monatslohn');
  eq(dez('2026-10-01').map((l) => [l.text, l.amount]), [['13. Monatslohn anteilig ab 01.10.2026', 1310.7]], 'Eintritt 1. Oktober: 13. Monatslohn anteilig');
  eq(m.balances({ vacation_days: 25, workload: 100, entry_date: '2026-07-01' }, [], '2026-12').vacation.entitlement, 12.5, 'Ferien im Eintrittsjahr anteilig (1. Juli: 12.5 Tage)');
  eq(m.balances({ vacation_days: 25, workload: 100, entry_date: '2025-07-01' }, [], '2026-12').vacation.entitlement, 25, 'Ferien im Folgejahr voll');
}

// ---------- Monate ----------
eq(m.ymAdd('2026-11', 3), '2027-02', 'Monate addieren über den Jahreswechsel');
eq(m.ymDiff('2026-11', '2027-02'), 3, 'Monatsabstand');
eq(m.monthLabel('2026-03'), 'März 2026', 'Monatsname');
eq(m.payoutMonth('2026-01', '2026-01', 2), '2026-02', 'Alle 2 Monate: Januar wird im Februar ausbezahlt');
eq(m.payoutMonth('2026-02', '2026-01', 2), '2026-02', 'Februar ebenfalls im Februar');
eq(m.payoutMonth('2026-03', '2026-01', 3), '2026-03', 'Quartal: März ist Auszahlungsmonat');
eq(m.payoutMonth('2026-04', '2026-01', 3), '2026-06', 'Quartal: April wird im Juni ausbezahlt');
eq(m.payoutMonth('2025-12', '2026-01', 1), null, 'Vor dem Start keine Provision');

// ---------- Umsatz ----------
const invs = [
  inv('a', '2026-01-10', 15000, 'bezahlt', '2026-01-28'),
  inv('b', '2026-01-20', 10000, 'versendet'),                  // noch nicht bezahlt
  inv('c', '2026-01-25', 8000, 'bezahlt', '2026-02-05'),       // im Februar bezahlt
  inv('d', '2026-01-26', 50000, 'bezahlt', '2026-01-30', 'p2'), // andere Person
  inv('e', '2026-01-27', 9000, 'entwurf'),                     // Entwurf zählt nie
  { ...inv('f', '2026-01-05', 5000, 'versendet'), kind: 'offerte' }
];
const byPay = m.revenueByMonth(invs, P, 'zahlung');
eq([byPay.get('2026-01'), byPay.get('2026-02')], [15000, 8000], 'Bei Zahlung: Umsatz im Monat der Zahlung, nur bezahlte Rechnungen der Person');
const byInv = m.revenueByMonth(invs, P, 'rechnung');
eq(byInv.get('2026-01'), 33000, 'Bei Rechnung (im Voraus): versendete und bezahlte Rechnungen im Rechnungsmonat, ohne Entwürfe und Offerten');
eq(m.revenueByMonth(invs, P, 'rechnung', true).get('2026-01'), 35673, 'Mit MWST: Betrag inkl. 8.1 %');
eq(m.commissionOf(23500, 20000, 15), 525, '15 % auf dem Umsatz über Fr. 20’000: Fr. 525');
eq(m.commissionOf(19999, 20000, 15), 0, 'Unter der Schwelle keine Provision');

// ---------- Provision monatlich ----------
let c = m.commission(S({ comm_basis: 'rechnung' }), '2026-01', invs, []);
eq([c.total, c.months.length, c.months[0].revenue, c.next_payout], [1950, 1, 33000, null], 'Im Voraus, jeden Monat: Januar Fr. 1’950 (15 % von 13’000)');
c = m.commission(S(), '2026-01', invs, []);
eq(c.total, 0, 'Erst bei Zahlung: Januar Umsatz 15’000 unter der Schwelle, keine Provision');

// ---------- Auszahlung alle 2 Monate ----------
const two = [inv('g', '2026-03-03', 25000, 'bezahlt', '2026-03-10'), inv('h', '2026-04-03', 21000, 'bezahlt', '2026-04-15')];
c = m.commission(S({ comm_interval: 2 }), '2026-03', two, []);
eq([c.total, c.accrued, c.next_payout], [0, 750, '2026-04'], 'Alle 2 Monate: März aufgelaufen Fr. 750, Auszahlung im April');
c = m.commission(S({ comm_interval: 2 }), '2026-04', two, []);
eq([c.total, c.months.map((x) => x.month)], [900, ['2026-03', '2026-04']], 'April: März und April zusammen ausbezahlt (750 + 150)');

// ---------- Nachzahlung: Kunde zahlt nach der Abrechnung ----------
const released = { profile_id: P, month: '2026-04-01', status: 'freigegeben', info: { commission: { months: [{ month: '2026-03', amount: 750 }, { month: '2026-04', amount: 150 }] } } };
const late = [...two, inv('i', '2026-04-20', 4000, 'bezahlt', '2026-04-29')]; // erst nach der April-Abrechnung erfasst
c = m.commission(S({ comm_interval: 2 }), '2026-06', late, [released]);
const apr = c.months.find((x) => x.month === '2026-04');
eq([apr.commission, apr.paid_before, apr.amount, c.total], [750, 150, 600, 600], 'Juni: April nachträglich höher, Fr. 600 Nachzahlung, nichts doppelt');
c = m.commission(S({ comm_interval: 2 }), '2026-04', two, [released]);
eq(c.total, 900, 'Neu berechnen derselben Abrechnung zählt sich nicht selbst als bezahlt');
const draft = { ...released, month: '2026-02-01', status: 'entwurf' };
eq(m.commission(S({ comm_interval: 2 }), '2026-04', two, [draft]).total, 900, 'Entwürfe gelten nicht als ausbezahlt');
const storno = [inv('g', '2026-03-03', 21000, 'bezahlt', '2026-03-10'), two[1]];
c = m.commission(S({ comm_interval: 2 }), '2026-06', storno, [released]);
eq(c.total, -600, 'Rechnung nachträglich tiefer: Korrektur −600 in der nächsten Auszahlung');
eq(m.commission(S({ commission: false }), '2026-04', two, []), null, 'Ohne Provision: nichts');

// ---------- Monatslohn mit Abzügen ----------
let p = m.buildPayslip({ month: '2026-04', s: S({ comm_interval: 2 }), co: {}, times: [], invoices: two, earlier: [], leave: [] });
const L = (t) => p.lines.find((l) => l.text.startsWith(t));
eq([L('Monatslohn').amount, L('Provision').amount, p.gross], [5000, 900, 5900], 'Monatslohn 5’000 + Provision 900 = Brutto 5’900');
eq([L('AHV').amount, L('ALV').amount], [312.7, 64.9], 'AHV/IV/EO 5.3 % und ALV 1.1 % vom Brutto (auf 5 Rappen)');
eq([p.deductions, p.net], [377.6, 5522.4], 'Abzüge und Nettolohn');
p = m.buildPayslip({ month: '2026-04', s: S({ commission: false, thirteenth: 'monatlich', bvg_amount: 210.4, qst_pct: 0 }), co: { nbu_pct: 1.2, ktg_pct: 0.5 }, times: [], invoices: [], earlier: [], leave: [] });
eq([L('Anteil 13.').amount, p.gross], [416.65, 5416.65], '13. Monatslohn monatlich: 1/12');
eq([L('NBU').amount, L('Krankentaggeld').amount, L('BVG').amount], [65, 27.1, 210.4], 'NBU, Krankentaggeld und BVG');
p = m.buildPayslip({ month: '2026-12', s: S({ commission: false, thirteenth: 'dezember' }), co: {}, times: [], invoices: [], earlier: [], leave: [] });
eq(L('13. Monatslohn').amount, 5000, '13. Monatslohn im Dezember');
p = m.buildPayslip({ month: '2026-11', s: S({ commission: false, thirteenth: 'dezember' }), co: {}, times: [], invoices: [], earlier: [], leave: [] });
ok(!L('13.'), 'Im November kein 13. Monatslohn');
p = m.buildPayslip({ month: '2026-04', s: S({ commission: false, monthly_salary: 15000 }), co: {}, times: [], invoices: [], earlier: [], leave: [] });
eq([L('ALV').base, L('ALV').amount], [12350, 135.85], 'ALV nur bis zum Höchstlohn (148’200 / 12)');

// ---------- Stundenlohn ----------
const times = [
  { profile_id: P, date: '2026-04-02', start_time: '07:30', end_time: '12:00', break_min: 0 },
  { profile_id: P, date: '2026-04-02', start_time: '13:00', end_time: '17:45', break_min: 15 },
  { profile_id: P, date: '2026-04-03', start_time: '08:00', end_time: null, break_min: 0 },          // läuft noch
  { profile_id: 'p2', date: '2026-04-02', start_time: '08:00', end_time: '17:00', break_min: 0 },
  { profile_id: P, date: '2026-03-31', start_time: '08:00', end_time: '17:00', break_min: 0 }
];
p = m.buildPayslip({ month: '2026-04', s: S({ commission: false, pay_type: 'stunde', hourly_rate: 32.5, holiday_pct: 8.33, thirteenth: 'monatlich' }), co: {}, times, invoices: [], earlier: [], leave: [] });
eq([L('Stundenlohn').base, L('Stundenlohn').amount], [9, 292.5], 'Stundenlohn: 9 Std. im April × Fr. 32.50 (laufende und andere Einträge zählen nicht)');
eq([L('Ferienentschädigung').amount, L('Anteil 13.').amount], [24.35, 24.35], 'Ferienentschädigung 8.33 % und 13. Monatslohn 8.33 %');
eq(p.info.hours, 9, 'Stunden in den Angaben');

// ---------- Von Hand ergänzte Zeilen ----------
p = m.buildPayslip({ month: '2026-04', s: S({ commission: false }), co: {}, times: [], invoices: [], earlier: [], leave: [],
  manual: [{ text: 'Bonus', kind: 'lohn', amount: 500 }, { text: 'Spesen Fahrzeug', kind: 'spesen', amount: 120 }, { text: 'Vorschuss', kind: 'abzug', amount: 300 }, { text: 'alt', kind: 'lohn', amount: 99, auto: true }] });
eq([p.gross, L('AHV').base], [5500, 5500], 'Bonus zählt zum Brutto und zu den Abzügen; alte automatische Zeilen fallen weg');
eq(p.net, 5500 - 291.5 - 60.5 - 300 + 120, 'Spesen ohne Abzüge zum Nettolohn, Vorschuss abgezogen');
eq(m.sums(p.lines), { gross: p.gross, deductions: p.deductions, net: p.net }, 'Summen aus den Zeilen (wie in der Datenbank)');

// ---------- Ferien und Überstunden ----------
eq(m.workdays('2026-12-01', '2026-12-07'), 5, 'Arbeitstage Di–Mo ohne Wochenende');
const leave = [
  { profile_id: P, kind: 'ferien', date: '2026-02-09', date_to: '2026-02-13', amount: 5 },
  { profile_id: P, kind: 'ferien', date: '2026-05-04', date_to: '2026-05-04', amount: 0.5 },
  { profile_id: P, kind: 'ferien', date: '2025-12-29', date_to: '2025-12-31', amount: 3 },
  { profile_id: P, kind: 'ferien_korrektur', date: '2026-01-01', amount: 2.5, note: 'Übertrag 2025' },
  { profile_id: P, kind: 'ueberstunden', date: '2026-03-31', amount: 6.5 },
  { profile_id: P, kind: 'ueberstunden', date: '2026-04-30', amount: -2 },
  { profile_id: P, kind: 'ueberstunden', date: '2026-05-31', amount: 4 }
];
const b = m.balances({ vacation_days: 25, workload: 80 }, leave, '2026-04');
eq(b.vacation, { year: 2026, entitlement: 20, taken: 5, correction: 2.5, rest: 17.5 }, 'Ferien April: Anspruch 25 Tage × 80 % = 20, bezogen 5, Übertrag 2.5, Rest 17.5');
eq(b.overtime, 4.5, 'Überstunden-Saldo Ende April: +6.5 − 2');
eq(m.targetHours('2026-02', 42, 100, leave, P), 126, 'Sollzeit Februar: 20 Arbeitstage − 5 Ferientage = 15 × 8.4 Std.');
eq(m.fr(20000), 'Fr. 20’000', 'Betrag ohne Rappen');
eq(m.fr(1234.5), 'Fr. 1’234.50', 'Betrag mit Rappen');

console.log(fails ? `\n${fails} Fehler` : '\nAlles ok');
process.exit(fails ? 1 : 0);
