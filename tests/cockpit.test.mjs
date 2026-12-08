// Modul «Cockpit»: Zeiträume mit Vorjahr, Umsatz (ohne Entwürfe, ohne MWST), Kostenarten, geschätzte Löhne, Verlauf,
// offene Rechnungen, Zahlungseingang, Offerten, Umsatz nach Leistung und Kunde, Stundenkosten, Gewinn pro Auftrag, Auslastung.
// Start: node tests/cockpit.test.mjs
import ts from 'typescript';
import { readFileSync } from 'node:fs';

const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const js = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const C = await import(url(js(src('../src/modules/cockpit/cockpit.ts'))));

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)})`);

// ---------- Zeiträume ----------
const T = '2027-03-17';
let p = C.period('monat', T);
eq([p.from, p.to, p.label, p.prevFrom, p.prevTo, p.prevLabel], ['2027-03-01', '2027-03-17', 'März 2027', '2026-03-01', '2026-03-17', 'März 2026'], 'Dieser Monat bis heute, Vorjahr bis zum selben Tag');
p = C.period('vormonat', T);
eq([p.from, p.to, p.prevFrom, p.prevTo], ['2027-02-01', '2027-02-28', '2026-02-01', '2026-02-28'], 'Letzter Monat ganz');
p = C.period('vormonat', '2028-03-05');
eq([p.to, p.prevTo], ['2028-02-29', '2027-02-28'], 'Schaltjahr: Februar bis 29., Vorjahr bis 28.');
p = C.period('quartal', '2027-05-20');
eq([p.from, p.to, p.label, p.prevLabel], ['2027-04-01', '2027-05-20', '2. Quartal 2027', '2. Quartal 2026'], 'Quartal');
p = C.period('jahr', T);
eq([p.from, p.to, p.label, p.prevFrom, p.prevTo, p.prevLabel], ['2027-01-01', '2027-03-17', '2027', '2026-01-01', '2026-03-17', '2026'], 'Dieses Jahr bis heute');
p = C.period('vorjahr', T);
eq([p.from, p.to, p.prevFrom, p.prevTo], ['2026-01-01', '2026-12-31', '2025-01-01', '2025-12-31'], 'Letztes Jahr');
p = C.period('12m', T);
eq([p.from, p.to, p.prevFrom], ['2026-04-01', '2027-03-17', '2025-04-01'], '12 Monate');
eq(C.chartMonths('2027-03-17').slice(0, 2).concat(C.chartMonths('2027-03-17').slice(-1)), ['2026-04-01', '2026-05-01', '2027-03-01'], 'Verlauf: 12 Monate bis zum laufenden');
eq(C.hourMonths('2027-03-17'), ['2026-12-01', '2027-01-01', '2027-02-01'], 'Stundenkosten: 3 ganze Monate davor');
eq(C.fetchRange(C.period('monat', T)), { from: '2026-03-01', to: '2027-03-17' }, 'Laden: ab Vorjahr bzw. Verlauf');
eq(C.workdays('2027-03-01', '2027-03-07'), 5, 'Werktage Mo–Fr');

// ---------- Daten ----------
const L = (text, qty, unit, price) => ({ text, qty, unit, price });
const inv = (o) => ({ kind: 'rechnung', title: null, status: 'bezahlt', due_date: null, paid_at: null, customer_id: 'k1', job_id: null, seller_id: null, contract_id: null, vat_rate: 8.1, lines: [], ...o });
const d = {
  invoices: [
    inv({ id: 'i1', number: 'R-1', date: '2027-03-03', job_id: 'j1', seller_id: 'p1', paid_at: '2027-03-10', lines: [L('Arbeitszeit', 2, 'Std.', 120), L('Anfahrtspauschale', 1, 'Pauschal', 45), L('Köderbox', 4, 'Stk.', 12.5)] }),
    inv({ id: 'i2', number: 'R-2', date: '2027-03-05', status: 'versendet', due_date: '2027-03-10', customer_id: 'k2', lines: [L('Wespennest entfernen', 1, 'Pauschal', 220)] }),
    inv({ id: 'i3', number: 'R-3', date: '2027-03-06', status: 'entwurf', lines: [L('Entwurf', 1, 'Pauschal', 999)] }),
    inv({ id: 'i4', number: 'R-4', date: '2027-03-07', contract_id: 'c1', lines: [L('Monitoring, März 2027', 1, 'Pauschal', 95)] }),
    inv({ id: 'i5', number: 'R-5', date: '2027-02-10', status: 'versendet', due_date: '2027-04-30', lines: [L('Arbeitszeit', 1, 'Std.', 100)] }),
    inv({ id: 'i6', number: 'R-6', date: '2026-03-04', lines: [L('Arbeitszeit', 3, 'Std.', 100)] }),
    inv({ id: 'o1', kind: 'offerte', number: 'O-1', date: '2027-03-02', status: 'angenommen', lines: [L('A', 1, 'Pauschal', 500)] }),
    inv({ id: 'o2', kind: 'offerte', number: 'O-2', date: '2027-03-03', status: 'abgelehnt', lines: [L('B', 1, 'Pauschal', 300)] }),
    inv({ id: 'o3', kind: 'offerte', number: 'O-3', date: '2027-03-04', status: 'versendet', lines: [L('C', 2, 'Pauschal', 150)] }),
    inv({ id: 'o4', kind: 'offerte', number: 'O-4', date: '2027-03-04', status: 'angenommen', lines: [] })
  ],
  jobs: [
    { id: 'j1', title: 'Kontrolle', customer_id: 'k1', assignee_id: 'p1', team_ids: ['p2'], date: '2027-03-02', start_time: '08:00', end_time: '10:00', status: 'erledigt', contract_id: null },
    { id: 'j2', title: 'Ohne Rechnung', customer_id: 'k2', assignee_id: 'p2', team_ids: [], date: '2027-03-04', start_time: '13:00', end_time: '14:30', status: 'erledigt', contract_id: null },
    { id: 'j3', title: 'Geplant', customer_id: 'k2', assignee_id: 'p1', team_ids: [], date: '2027-03-20', start_time: '08:00', end_time: '09:00', status: 'geplant', contract_id: null }
  ],
  time: [
    { profile_id: 'p1', date: '2027-03-02', start_time: '07:30', end_time: '12:00', break_min: 0, job_id: null },
    { profile_id: 'p1', date: '2027-03-03', start_time: '08:00', end_time: '17:00', break_min: 60, job_id: null },
    { profile_id: 'p2', date: '2027-03-02', start_time: '22:00', end_time: '02:00', break_min: 0, job_id: null },
    { profile_id: 'p2', date: '2027-03-17', start_time: '08:00', end_time: null, break_min: 0, job_id: null },
    { profile_id: 'p1', date: '2027-02-10', start_time: '08:00', end_time: '16:00', break_min: 0, job_id: null }
  ],
  material: [{ date: '2027-03-02', cost: 25, job_id: 'j1' }, { date: '2027-02-02', cost: 10, job_id: null }],
  wages: [{ month: '2027-02-01', gross: 10000, extra: 500, n: 2 }],
  vehicles: [{ date: '2027-03-04', cost: 85.5 }, { date: '2027-03-08', cost: 640 }],
  machines: [{ date: '2027-03-09', cost: 180 }],
  ads: [{ month: '2027-03-01', amount: 450 }, { month: '2027-02-01', amount: 400 }],
  expenses: [
    { date: '2027-03-01', category: 'miete', amount: 3200, vat_rate: 0 },
    { date: '2027-03-15', category: 'telefon', amount: 108.1, vat_rate: 8.1 },
    { date: '2027-03-16', category: 'fahrzeug', amount: 216.2, vat_rate: 8.1 },
    { date: '2027-03-16', category: 'werbung', amount: 54.05, vat_rate: 8.1 }
  ],
  customers: [{ id: 'k1', name: 'Bäckerei' }, { id: 'k2', name: 'Hotel' }],
  people: [{ id: 'p1', full_name: 'Marco', workload: 100 }, { id: 'p2', full_name: 'Lea', workload: 50 }, { id: 'p3', full_name: 'Ohne', workload: 100 }],
  settings: { weekly_hours: 40, hour_cost: null, employer_pct: 6.4 }
};

// ---------- Beträge ----------
eq(C.netOf(d.invoices[0]), 335, 'Betrag ohne MWST');
eq(C.totalOf(d.invoices[0]), 362.15, 'Betrag mit MWST, auf 5 Rappen');
eq(C.expenseNet({ amount: 108.1, vat_rate: 8.1 }), 100, 'Ausgabe ohne MWST');
eq(C.delta(120, 100), 20, 'Veränderung +20 %');
eq(C.delta(5, 0), null, 'Ohne Vorjahr: keine Veränderung');

// ---------- Löhne ----------
eq(C.wageFor(d, '2027-02-01'), { cost: 11140, estimated: false }, 'Lohnkosten: brutto + 6.4 % AG + Spesen/BVG');
eq(C.wageFor(d, '2027-03-01'), { cost: 11140, estimated: true }, 'Monat ohne Abrechnung (mit Umsatz): geschätzt mit dem Vormonat');
eq(C.wageFor(d, '2026-11-01'), { cost: 0, estimated: false }, 'Monat ohne Daten: keine Schätzung');
eq(C.wageFor(d, '2026-03-01'), { cost: 11140, estimated: true }, 'Vor der ersten Abrechnung (mit Umsatz): mit dem ersten Monat geschätzt');

// ---------- Zusammenfassung ----------
const s = C.summarize(d, '2027-03-01', '2027-03-17');
eq(s.revenue, 650, 'Umsatz März: versendet + bezahlt, ohne Entwurf, ohne MWST (335 + 220 + 95)');
eq([s.costs.loehne, s.costs.material, s.costs.fahrzeuge, s.costs.maschinen, s.costs.werbung, s.costs.miete, s.costs.telefon], [6109.03, 25, 925.5, 180, 500, 3200, 100], 'Kostenarten (geschätzter Lohn anteilig 17 von 31 Tagen, Fahrzeuge mit Ausgabe, Werbung mit Ausgabe)');
eq(s.costTotal, 11039.53, 'Kosten total');
eq([s.profit, s.margin, s.estimated], [-10389.53, -1598.4, ['2027-03-01']], 'Gewinn, Marge, geschätzter Lohnmonat');
eq(C.summarize(d, '2027-03-01', '2027-03-31').costs.loehne, 11140, 'Ganzer Monat: ganzer geschätzter Lohn');
eq(C.summarize(d, '2027-02-01', '2027-02-10').costs.loehne, 11140, 'Abgerechneter Lohn zählt ganz, auch im angebrochenen Monat');
// Spesen (0017_spesen.sql): eigene Kostenart ohne Vorsteuer, nur im Zeitraum
const ds = { ...d, spesen: [{ date: '2027-03-05', category: 'verpflegung', amount: 108.1, vat_rate: 8.1 }, { date: '2027-03-06', category: 'km', amount: 29.4, vat_rate: 0 }, { date: '2027-03-20', category: 'km', amount: 50, vat_rate: 0 }] };
const ss = C.summarize(ds, '2027-03-01', '2027-03-17');
eq([ss.costs.spesen, ss.costTotal, s.costs.spesen], [129.4, 11168.93, 0], 'Spesen als Kostenart ohne Vorsteuer (100 + 29.40), nicht ausserhalb des Zeitraums, ohne Spesen 0');
eq(C.COST_LABEL.spesen, 'Spesen', 'Bezeichnung der Kostenart');
const r = C.costRanking(s);
eq(r.slice(0, 2).map((x) => x.key), ['loehne', 'miete'], 'Kostenarten absteigend');
ok(r.every((x) => x.amount > 0) && Math.abs(r.reduce((a, x) => a + x.share, 0) - 1) < 1e-9, 'Anteile ergeben 100 %, keine leeren');
const mo = C.monthly(d, '2027-03-17');
eq([mo.length, mo[11].month, mo[11].revenue, mo[10].revenue, mo[10].cost, mo[10].estimated], [12, '2027-03-01', 650, 100, 11550, false], 'Verlauf: März und Februar (Lohn, Material, Werbung)');
eq(mo[11].label, 'Mär', 'Monatskürzel');

// ---------- Rechnungen und Offerten ----------
eq(C.receivables(d, T), { count: 2, amount: 345.9, lateCount: 1, lateAmount: 237.8 }, 'Offene Rechnungen mit MWST, davon überfällig');
eq(C.paidIn(d, '2027-03-01', '2027-03-17'), 362.15, 'Zahlungseingang im Zeitraum');
const o = C.offers(d, '2027-03-01', '2027-03-17');
eq([o.count, o.won, o.lost, o.open, o.rate, o.wonAmount, o.openAmount], [4, 2, 1, 1, 67, 500, 300], 'Offerten: Gewinnquote 2 von 3 entschiedenen');

// ---------- Leistung und Kunde ----------
eq(C.serviceOf(L('Arbeitszeit Kontrolle (08:00–10:00)', 2, 'Std.', 120), {}), 'Arbeitszeit', 'Leistung: Stunden');
eq(C.serviceOf(L('Anfahrtspauschale', 1, 'Pauschal', 45), {}), 'Anfahrt', 'Leistung: Anfahrt');
eq(C.serviceOf(L('Monitoring, März', 1, 'Pauschal', 95), { contract_id: 'c1' }), 'Serviceverträge', 'Leistung: Abo aus dem Vertrag');
eq(C.serviceOf(L('  Wespennest   entfernen ', 1, 'Pauschal', 220), {}), 'Wespennest entfernen', 'Leistung: Pauschale mit Namen');
eq(C.serviceOf(L('Köderbox', 4, 'Stk.', 12.5), {}), 'Material', 'Leistung: Material');
eq(C.byService(d, '2027-03-01', '2027-03-17'), [{ label: 'Arbeitszeit', amount: 240 }, { label: 'Wespennest entfernen', amount: 220 }, { label: 'Serviceverträge', amount: 95 }, { label: 'Material', amount: 50 }, { label: 'Anfahrt', amount: 45 }], 'Umsatz nach Leistung');
eq(C.byService(d, '2027-03-01', '2027-03-17', 2).slice(-1), [{ label: 'Übrige (3)', amount: 190 }], 'Rest als «Übrige»');
const bc = C.byCustomer(d, '2027-03-01', '2027-03-17');
eq(bc.map((x) => [x.name, x.revenue, x.count]), [['Bäckerei', 430, 2], ['Hotel', 220, 1]], 'Umsatz pro Kunde');

// ---------- Stunden ----------
eq(C.entryHours({ start_time: '08:00', end_time: '17:00', break_min: 60 }), 8, 'Arbeitszeit ohne Pause');
eq(C.entryHours({ start_time: '22:00', end_time: '02:00', break_min: 0 }), 4, 'Über Mitternacht');
eq(C.entryHours({ start_time: '08:00', end_time: null, break_min: 0 }), 0, 'Laufender Eintrag zählt nicht');
eq(C.jobHours(d.jobs[0]), 4, 'Einsatz 2 Std. × 2 Personen');
eq(C.hourCost(d, '2027-03-17'), { value: 1392.5, source: 'berechnet', months: ['2027-02-01'] }, 'Stundenkosten aus Löhnen und Stunden (Februar)');
eq(C.hourCost({ ...d, settings: { ...d.settings, hour_cost: 68 } }, '2027-03-17'), { value: 68, source: 'einstellung', months: [] }, 'Stundenkosten von Hand');
eq(C.hourCost({ ...d, wages: [] }, '2027-03-17').value, null, 'Ohne Löhne: keine Stundenkosten');

// ---------- Gewinn pro Auftrag ----------
let jr = C.jobResults(d, '2027-03-01', '2027-03-17', 60);
eq(jr.map((x) => [x.title, x.revenue, x.hours, x.hoursEstimated, x.labour, x.material, x.result, x.margin]), [['Kontrolle', 335, 4, true, 240, 25, 70, 20.9]], 'Auftrag: Umsatz − 4 Std. × 60 − Material');
const d2 = { ...d, time: [...d.time, { profile_id: 'p1', date: '2027-03-02', start_time: '08:00', end_time: '09:30', break_min: 0, job_id: 'j1' }] };
jr = C.jobResults(d2, '2027-03-01', '2027-03-17', 60);
eq([jr[0].hours, jr[0].hoursEstimated, jr[0].result], [1.5, false, 220], 'Zeit am Auftrag erfasst: diese Stunden zählen');
eq(C.jobResults(d, '2027-03-01', '2027-03-17', null)[0].result, null, 'Ohne Stundenkosten: kein Ergebnis');

// ---------- Auslastung ----------
const u = C.utilization(d, '2027-03-01', '2027-03-31', T);
const m = u.find((x) => x.id === 'p1'), l = u.find((x) => x.id === 'p2');
eq([m.target, m.hours, m.jobs, m.jobHours, m.load, m.revenue], [104, 12.5, 1, 2, 16, 335], 'Marco: Soll 13 Werktage × 8 Std., erfasst, Einsätze, Auslastung, Umsatz');
eq([l.target, l.hours, l.jobs, l.jobHours, l.load], [52, 4, 2, 3.5, 88], 'Lea: Pensum 50 %, als weitere Person eingeteilt');
ok(!u.some((x) => x.id === 'p3'), 'Personen ohne Zeit, Einsatz und Umsatz erscheinen nicht');
ok(!u.some((x) => x.jobs === 3), 'Geplante Einsätze und Einsätze nach heute zählen nicht');

console.log(fails ? `\n${fails} Prüfungen fehlgeschlagen` : '\nAlle Prüfungen zum Cockpit bestanden.');
process.exit(fails ? 1 : 0);
