// Modul «Serviceverträge»: Datumsrechnung, Laufzeit mit Verlängerung und Kündigungsfrist, fällige Einsätze,
// Abo-Perioden (Bezeichnung, anteilig am Vertragsende), Rechnung pro Einsatz, Jahreswert.
// Start: node tests/vertraege.test.mjs
import ts from 'typescript';
import { readFileSync } from 'node:fs';

const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const js = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const V = await import(url(js(src('../src/modules/vertraege/contract.ts'))));

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)})`);

// ---------- Datum ----------
eq(V.addMonths('2027-01-31', 1), '2027-02-28', '31. Januar + 1 Monat → 28. Februar');
eq(V.addMonths('2028-01-31', 1), '2028-02-29', 'Schaltjahr: 29. Februar');
eq(V.addMonths('2027-11-15', 3), '2028-02-15', 'Über den Jahreswechsel');
eq(V.addMonths('2027-03-31', -1), '2027-02-28', 'Rückwärts');
eq(V.addDays('2027-03-27', 2), '2027-03-29', 'Tage über die Sommerzeit');
eq(V.endOfMonth('2027-02-10'), '2027-02-28', 'Monatsende');
eq(V.ch('2027-03-31'), '31.03.2027', 'Schweizer Datum');

// ---------- Laufzeit ----------
const C = (o = {}) => ({ id: 'v1', company_id: 'c1', created_at: '', customer_id: 'k1', site_id: 's1', title: 'Monitoring HACCP', status: 'aktiv',
  start_date: '2027-01-01', end_date: '2027-12-31', renew_months: 12, notice_months: 3, cancel_date: null,
  visit_every: 6, visit_unit: 'woche', next_visit: '2027-01-11', visit_time: '07:30', visit_minutes: 90, assignee_id: 'e2',
  bill_every: 'quartal', price: 480, bill_text: null, next_bill: '2027-01-01', notes: null, created_by: null, updated_at: '', ...o });
eq(V.renewEnd('2027-12-31', 12), '2028-12-31', 'Verlängerung um 12 Monate: 31.12. bleibt 31.12.');
eq(V.renewEnd('2027-06-30', 6), '2027-12-31', 'Verlängerung um 6 Monate: 30.06. → 31.12.');
eq(V.noticeDeadline('2027-12-31', 3), '2027-09-30', 'Kündigungsfrist 3 Monate auf 31.12. → bis 30.09.');
eq(V.noticeDeadline('2027-12-31', 0), '2027-12-31', 'Ohne Frist: bis zum letzten Tag');
let t = V.term(C(), '2027-05-10');
eq([t.state, t.termEnd, t.earliestEnd, t.deadline], ['aktiv', '2027-12-31', '2027-12-31', '2027-09-30'], 'Erste Laufzeit: Ende 31.12.2027, Kündigung bis 30.09.2027');
t = V.term(C(), '2027-10-01');
eq([t.termEnd, t.earliestEnd, t.deadline], ['2027-12-31', '2028-12-31', '2028-09-30'], 'Frist verpasst: frühestens auf 31.12.2028');
ok(V.deadlineSoon(V.term(C(), '2027-08-15'), '2027-08-15') && !V.deadlineSoon(V.term(C(), '2027-05-10'), '2027-05-10'), 'Kündigungsfrist bald (60 Tage)');
t = V.term(C(), '2030-02-01');
eq([t.state, t.termEnd], ['aktiv', '2030-12-31'], 'Mehrmals verlängert: Laufzeit bis 31.12.2030');
t = V.term(C(), '2026-12-05');
eq(t.state, 'startet', 'Beginnt erst später');
t = V.term(C({ end_date: null }), '2027-05-10');
eq([t.state, t.end, t.earliestEnd, t.deadline], ['aktiv', null, '2027-08-31', null], 'Unbefristet: kündbar auf Ende Monat nach der Frist');
t = V.term(C({ renew_months: 0 }), '2027-05-10');
eq([t.state, t.end], ['endet', '2027-12-31'], 'Ohne Verlängerung: läuft aus');
eq(V.term(C({ renew_months: 0 }), '2028-01-01').state, 'beendet', 'Ohne Verlängerung, nach dem Ende: beendet');
t = V.term(C({ status: 'gekuendigt', cancel_date: '2027-12-31' }), '2027-11-01');
eq([t.state, t.end, t.deadline], ['gekuendigt', '2027-12-31', null], 'Gekündigt: endet am 31.12.2027');
eq(V.term(C({ status: 'gekuendigt', cancel_date: '2027-12-31' }), '2028-01-01').state, 'beendet', 'Gekündigt, danach: beendet');
eq(V.term(C({ status: 'pausiert' }), '2027-05-10').state, 'pausiert', 'Pausiert');
ok(/Läuft bis 31\.12\.2027, verlängert sich um 1 Jahr/.test(V.termText(C(), V.term(C(), '2027-05-10'))), 'Text: Laufzeit und Verlängerung');
ok(/Unbefristet, kündbar mit 3 Monate/.test(V.termText(C({ end_date: null }), V.term(C({ end_date: null }), '2027-05-10'))), 'Text: unbefristet');
eq([V.months(1), V.months(3), V.months(12), V.months(24)], ['1 Monat', '3 Monate', '1 Jahr', '2 Jahre'], 'Monate in Worten');

// ---------- Einsätze ----------
eq(V.stepVisit(C(), '2027-01-11', 1), '2027-02-22', 'Alle 6 Wochen');
eq(V.stepVisit(C({ visit_unit: 'monat', visit_every: 1 }), '2027-01-31', 1), '2027-02-28', 'Jeden Monat am Monatsende');
eq(V.stepVisit(C({ visit_unit: 'monat', visit_every: 1 }), '2027-01-31', 2), '2027-03-31', 'Vom gleichen Ausgangstag gerechnet: kein Verschieben');
eq([V.intervalText(C()), V.intervalText(C({ visit_every: 1 })), V.intervalText(C({ visit_unit: 'monat', visit_every: 3 }))], ['alle 6 Wochen', 'jede Woche', 'alle 3 Monate'], 'Intervall in Worten');
let dv = V.dueVisits(C({ next_visit: '2027-04-26' }), '2027-05-10', '2027-07-05');
eq(dv.map((x) => [x.date, x.overdue, x.index]), [['2027-04-26', true, 0], ['2027-06-07', false, 1]], 'Fällige Einsätze: überfällig und in 8 Wochen');
dv = V.dueVisits(C({ status: 'gekuendigt', cancel_date: '2027-06-01', next_visit: '2027-04-26' }), '2027-05-10', '2027-12-31');
eq(dv.map((x) => x.date), ['2027-04-26'], 'Nach dem Vertragsende keine Einsätze mehr');
eq(V.dueVisits(C({ status: 'pausiert' }), '2027-01-01', '2027-12-31').length, 0, 'Pausiert: keine Einsätze');
eq(V.dueVisits(C({ next_visit: null }), '2027-01-01', '2027-12-31').length, 0, 'Ohne nächsten Einsatz: keine');
eq(V.endTime('07:30', 90), '09:00', 'Ende = Beginn + Dauer');
eq(V.endTime('23:00', 120), '23:45', 'Ende höchstens 23:45');
const site = { contact_name: 'Urs', contact_email: null, contact_phone: '079' };
const vj = V.visitJob(C(), '2027-01-11', site);
eq([vj.title, vj.contract_id, vj.assignee_id, vj.start_time, vj.end_time, vj.billing, vj.contact_name], ['Monitoring HACCP', 'v1', 'e2', '07:30', '09:00', 'ohne', 'Urs'], 'Einsatz aus dem Vertrag (Abo: ohne eigene Rechnung)');
eq(V.visitJob(C({ bill_every: 'keine' }), '2027-01-11', null).billing, 'rechnung', 'Nach Aufwand: normale Rechnung nach dem Einsatz');

// ---------- Abo-Rechnungen ----------
eq(V.periodLabel('monat', '2027-01-01', '2027-01-31'), 'Januar 2027', 'Monat');
eq(V.periodLabel('quartal', '2027-04-01', '2027-06-30'), '2. Quartal 2027', 'Quartal');
eq(V.periodLabel('halbjahr', '2027-07-01', '2027-12-31'), '2. Halbjahr 2027', 'Halbjahr');
eq(V.periodLabel('jahr', '2027-01-01', '2027-12-31'), 'Jahr 2027', 'Jahr');
eq(V.periodLabel('quartal', '2027-02-01', '2027-04-30'), '01.02.2027 – 30.04.2027', 'Quartal ab Februar: mit Daten');
let bills = V.dueBills(C(), '2027-04-05', '2027-04-05');
eq(bills.map((b) => [b.label, b.price, b.partial]), [['1. Quartal 2027', 480, false], ['2. Quartal 2027', 480, false]], 'Fällige Quartale bis heute');
eq(V.billAfter(C(), 2), '2027-07-01', 'Nach 2 Quartalen: nächste Rechnung 01.07.2027');
bills = V.dueBills(C({ status: 'gekuendigt', cancel_date: '2027-05-15', next_bill: '2027-04-01' }), '2027-04-05', '2027-12-31');
eq(bills.map((b) => [b.label, b.price, b.partial, b.end]), [['01.04.2027 – 15.05.2027', 237.35, true, '2027-05-15']], 'Gekündigt mitten im Quartal: anteilig nach Tagen (45 von 91)');
eq(V.periodLine(C(), bills[0]).text, 'Monitoring HACCP, 01.04.2027 – 15.05.2027 (anteilig)', 'Rechnungszeile anteilig');
eq(V.periodLine(C({ bill_text: 'Schädlingsmonitoring' }), V.dueBills(C(), '2027-01-02', '2027-01-02')[0]).text, 'Schädlingsmonitoring, 1. Quartal 2027', 'Eigener Text auf der Rechnung');
eq(V.dueBills(C({ status: 'pausiert' }), '2027-04-05', '2027-04-05').length, 0, 'Pausiert: keine Rechnungen');
eq(V.dueBills(C({ bill_every: 'einsatz', next_bill: null }), '2027-04-05', '2027-04-05').length, 0, 'Pro Einsatz: keine Perioden');
eq(V.dueBills(C({ bill_every: 'monat', next_bill: '2027-01-01' }), '2027-03-10', '2027-03-10').map((b) => b.label), ['Januar 2027', 'Februar 2027', 'März 2027'], 'Monatlich: drei fällige Monate');
const jobs = [
  { id: 'j1', contract_id: 'v1', status: 'erledigt', date: '2027-02-22' }, { id: 'j2', contract_id: 'v1', status: 'erledigt', date: '2027-01-11' },
  { id: 'j3', contract_id: 'v1', status: 'geplant', date: '2027-04-05' }, { id: 'j4', contract_id: 'v2', status: 'erledigt', date: '2027-01-12' },
  { id: 'j5', contract_id: 'v1', status: 'erledigt', date: '2027-03-08' }];
const invs = [{ kind: 'rechnung', contract_id: 'v1', contract_period: '2027-02-22', job_id: 'j1' }, { kind: 'rechnung', contract_id: null, contract_period: null, job_id: 'j5' }];
eq(V.dueVisitBills(C({ bill_every: 'einsatz' }), jobs, invs).map((j) => j.id), ['j2'], 'Pro Einsatz: erledigt, vom Vertrag, noch ohne Rechnung');
eq(V.dueVisitBills(C(), jobs, invs).length, 0, 'Abo pro Quartal: keine Rechnung pro Einsatz');
eq(V.visitLine(C(), { date: '2027-01-11' }), { text: 'Monitoring HACCP, Einsatz vom 11.01.2027', qty: 1, unit: 'Einsatz', price: 480 }, 'Rechnungszeile pro Einsatz');

// ---------- Jahreswert ----------
eq(V.annualValue(C()), 1920, 'Quartal 480 → 1920 pro Jahr');
eq(V.annualValue(C({ bill_every: 'monat', price: 95 })), 1140, 'Monatlich 95 → 1140');
eq(V.annualValue(C({ bill_every: 'jahr', price: 2400 })), 2400, 'Jährlich');
eq(V.annualValue(C({ bill_every: 'einsatz', price: 180, visit_every: 4, visit_unit: 'woche' })), 2340, 'Pro Einsatz alle 4 Wochen: 13 × 180');
eq(V.annualValue(C({ bill_every: 'keine' })), 0, 'Nach Aufwand: kein fester Wert');
eq(V.billLabel('halbjahr'), 'Pro Halbjahr', 'Abrechnung in Worten');

console.log(fails ? `\n${fails} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen bestanden');
process.exit(fails ? 1 : 0);
