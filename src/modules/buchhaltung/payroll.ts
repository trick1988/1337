// Lohnabrechnung: Monats- und Stundenlohn, Provision (Schwelle pro Monat, bei Rechnung oder bei Zahlung, Auszahlung alle n Monate),
// 13. Monatslohn, Abzüge, Ferien und Überstunden. Reine Rechenfunktionen ohne Datenbank (getestet in tests/payroll.test.mjs).
import type { CommMonth, ExpenseClaim, Invoice, LeaveEntry, PayCompany, PayInfo, PayLine, PaySettings, Payslip, TimeEntry } from '../../lib/data';
import { r05, totals } from './invoice';
import { claimLines } from '../spesen/spesen';

const r2 = (n: number) => Math.round(n * 100 + Number.EPSILON * 100) / 100;
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** Abzüge, wenn die Firma noch nichts eingestellt hat (Arbeitnehmeranteile Schweiz; bitte jährlich prüfen) */
export const PAY_DEFAULTS: Pick<PayCompany, 'ahv_pct' | 'alv_pct' | 'alv_max' | 'nbu_pct' | 'ktg_pct' | 'slip_text'> = { ahv_pct: 5.3, alv_pct: 1.1, alv_max: 148200, nbu_pct: 0, ktg_pct: 0, slip_text: null };
export const THIRTEENTH_PCT = 8.33;

// ---------- Monate als «JJJJ-MM» ----------
export const ym = (iso: string) => iso.slice(0, 7);
const parts = (m: string) => { const [y, mo] = m.split('-').map(Number); return y * 12 + (mo - 1); };
export const ymAdd = (m: string, n: number) => { const t = parts(m) + n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };
/** Anzahl Monate von a bis b (b − a) */
export const ymDiff = (a: string, b: string) => parts(b) - parts(a);
export const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
export const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
export const monthShort = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1].slice(0, 3)}. ${m.slice(0, 4)}`;
export const lastDay = (m: string) => { const [y, mo] = m.split('-').map(Number); return `${m}-${String(new Date(y, mo, 0).getDate()).padStart(2, '0')}`; };

// ---------- Provision ----------
/** In welchem Monat wird der Umsatz dieses Monats ausbezahlt? Alle n Monate, gezählt ab dem Startmonat. */
export function payoutMonth(m: string, start: string, interval: number): string | null {
  const n = Math.max(1, Math.round(interval || 1)), d = ymDiff(start, m);
  if (d < 0) return null;
  return ymAdd(start, Math.floor(d / n) * n + n - 1);
}
export const isPayoutMonth = (m: string, start: string, interval: number) => payoutMonth(m, start, interval) === m;

/**
 * Umsatz pro Monat, den eine Person verrechnet hat.
 * «rechnung»: zählt ab dem Rechnungsdatum, sobald die Rechnung versendet ist (Provision im Voraus, auch wenn der Kunde noch nicht bezahlt hat).
 * «zahlung»: zählt erst im Monat, in dem der Kunde bezahlt hat.
 */
export function revenueByMonth(invoices: Invoice[], sellerId: string, basis: 'zahlung' | 'rechnung', gross = false) {
  const out = new Map<string, number>();
  for (const inv of invoices) {
    if (inv.kind !== 'rechnung' || inv.seller_id !== sellerId) continue;
    let day: string | null = null;
    if (basis === 'zahlung') { if (inv.status === 'bezahlt') day = inv.paid_at ?? inv.date; }
    else if (inv.status === 'versendet' || inv.status === 'bezahlt') day = inv.date;
    if (!day) continue;
    const t = totals(inv);
    out.set(ym(day), r2((out.get(ym(day)) ?? 0) + (gross ? t.total : t.net)));
  }
  return out;
}
/** Provision eines Monats: Satz auf dem Umsatz über der Schwelle, auf 5 Rappen gerundet */
export const commissionOf = (revenue: number, threshold: number, rate: number) => r05(Math.max(0, revenue - num(threshold)) * num(rate) / 100);

/**
 * Provision in der Abrechnung des Monats M: alle Monate, deren Auszahlungsmonat erreicht ist, abzüglich dem, was frühere
 * freigegebene Abrechnungen schon ausbezahlt haben. So kommen spät bezahlte Rechnungen als Nachzahlung und
 * Korrekturen automatisch in die nächste Auszahlung. Rückblick höchstens 24 Monate.
 */
export function commission(s: PaySettings, M: string, invoices: Invoice[], earlier: Payslip[]): NonNullable<PayInfo['commission']> | null {
  if (!s.commission) return null;
  const start = ym(s.comm_start), n = Math.max(1, Number(s.comm_interval) || 1);
  const rev = revenueByMonth(invoices, s.profile_id, s.comm_basis, s.comm_gross);
  const paid = new Map<string, number>();
  for (const p of earlier) {
    if (p.status !== 'freigegeben' || ym(p.month) === M || p.profile_id !== s.profile_id) continue;
    for (const c of p.info?.commission?.months ?? []) paid.set(c.month, r2((paid.get(c.month) ?? 0) + num(c.amount)));
  }
  const back = ymAdd(M, -23), from = ymDiff(start, back) > 0 ? back : start;
  const months: CommMonth[] = [];
  let accrued = 0;
  for (let m = from; ymDiff(m, M) >= 0; m = ymAdd(m, 1)) {
    const r = rev.get(m) ?? 0, c = commissionOf(r, s.comm_threshold, s.comm_rate), po = payoutMonth(m, start, n);
    if (!po) continue;
    if (ymDiff(po, M) >= 0) {
      const before = r2(paid.get(m) ?? 0), due = r2(c - before);
      if (r || c || before) months.push({ month: m, revenue: r2(r), commission: c, paid_before: before, amount: due });
    } else accrued = r2(accrued + c);
  }
  const total = r2(months.reduce((x, c) => x + c.amount, 0));
  const nextPayout = ymDiff(start, M) >= 0 && !isPayoutMonth(M, start, n) ? payoutMonth(M, start, n) : null;
  return { basis: s.comm_basis, threshold: num(s.comm_threshold), rate: num(s.comm_rate), interval: n, gross: !!s.comm_gross, months, total, accrued, next_payout: nextPayout };
}

// ---------- Ferien und Überstunden ----------
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** Arbeitstage Mo–Fr zwischen zwei Daten (beide inklusive) */
export function workdays(from: string, to: string) {
  let n = 0;
  for (let d = new Date(from + 'T12:00:00'), end = new Date(to + 'T12:00:00'); d <= end; d.setDate(d.getDate() + 1)) if (d.getDay() % 6 !== 0) n++;
  return n;
}
/** Anteil des Jahres ab dem Eintritt (1 = ganzes Jahr, z. B. 0.25 bei Eintritt am 1. Oktober) */
export function yearShare(entry: string | null | undefined, year: number) {
  if (!entry || entry <= `${year}-01-01`) return 1;
  if (entry > `${year}-12-31`) return 0;
  const day = (s: string) => Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)));
  return (day(`${year}-12-31`) - day(entry) + 86400000) / (day(`${year}-12-31`) - day(`${year}-01-01`) + 86400000);
}
const dmy = (s: string) => `${s.slice(8, 10)}.${s.slice(5, 7)}.${s.slice(0, 4)}`;
/** Ferien im Jahr des Monats (Stand Monatsende) und Überstunden-Saldo (Stand Monatsende). Im Eintrittsjahr anteilig (auf halbe Tage gerundet). */
export function balances(s: Pick<PaySettings, 'vacation_days' | 'workload'> & { entry_date?: string | null }, leave: LeaveEntry[], M: string) {
  const year = Number(M.slice(0, 4)), end = lastDay(M), y0 = `${year}-01-01`;
  const inYear = (e: LeaveEntry) => e.date >= y0 && e.date <= end;
  const share = yearShare(s.entry_date, year);
  const full = num(s.vacation_days) * num(s.workload || 100) / 100;
  const entitlement = share < 1 ? Math.round(full * share * 2) / 2 : r2(full);
  const taken = r2(leave.filter((e) => e.kind === 'ferien' && inYear(e)).reduce((x, e) => x + num(e.amount), 0));
  const correction = r2(leave.filter((e) => e.kind === 'ferien_korrektur' && inYear(e)).reduce((x, e) => x + num(e.amount), 0));
  const overtime = r2(leave.filter((e) => e.kind === 'ueberstunden' && e.date <= end).reduce((x, e) => x + num(e.amount), 0));
  return { vacation: { year, entitlement, taken, correction, rest: r2(entitlement + correction - taken) }, overtime };
}

/** Gearbeitete Minuten eines Eintrags (nur abgeschlossene Einträge) */
const minutes = (e: TimeEntry) => {
  if (!e.end_time) return 0;
  const t = (x: string) => { const [h, m] = x.split(':').map(Number); return h * 60 + (m || 0); };
  return Math.max(0, t(e.end_time) - t(e.start_time) - num(e.break_min));
};
export const hoursIn = (times: TimeEntry[], M: string, pid: string) => r2(times.filter((e) => e.profile_id === pid && ym(e.date) === M).reduce((x, e) => x + minutes(e), 0) / 60);

/** Sollstunden eines Monats (Mo–Fr, Pensum), Ferientage abgezogen: Vorschlag für die Überstunden */
export function targetHours(M: string, weeklyHours: number, workload: number, leave: LeaveEntry[], pid: string) {
  const days = workdays(`${M}-01`, lastDay(M));
  const vac = leave.filter((e) => e.profile_id === pid && e.kind === 'ferien' && ym(e.date) === M).reduce((x, e) => x + num(e.amount), 0);
  return r2(Math.max(0, days - vac) * num(weeklyHours) / 5 * num(workload || 100) / 100);
}

// ---------- Abrechnung ----------
export interface BuildInput {
  month: string;                     // «JJJJ-MM»
  s: PaySettings;
  co?: Partial<PayCompany> | null;
  times: TimeEntry[];
  invoices: Invoice[];
  earlier: Payslip[];                // frühere Abrechnungen der Person (für bereits ausbezahlte Provision)
  leave: LeaveEntry[];
  manual?: PayLine[];                // von Hand ergänzte Zeilen (Bonus, Spesen, Abzug …), bleiben beim Neuberechnen erhalten
  claims?: ExpenseClaim[];           // genehmigte Spesen aus dem Modul «Spesen» für diese Abrechnung (claimsForSlip)
}

/** Lohnzeilen, Summen und Angaben einer Abrechnung */
export function buildPayslip(i: BuildInput): { lines: PayLine[]; info: PayInfo; gross: number; deductions: number; net: number } {
  const { s, month: M } = i;
  const co = { ...PAY_DEFAULTS, ...Object.fromEntries(Object.entries(i.co ?? {}).filter(([, v]) => v != null)) };
  const auto = (l: Omit<PayLine, 'auto'>): PayLine => ({ ...l, auto: true });
  const manual = (i.manual ?? []).filter((l) => !l.auto).map((l) => ({ ...l, amount: r2(num(l.amount)), auto: false }));
  const lines: PayLine[] = [];
  const hours = hoursIn(i.times, M, s.profile_id);
  const workload = num(s.workload) || 100;

  if (s.pay_type === 'monat') {
    const sal = r05(num(s.monthly_salary));
    lines.push(auto({ text: `Monatslohn${workload < 100 ? ` (Pensum ${workload} %)` : ''}`, kind: 'lohn', amount: sal }));
    if (s.thirteenth === 'monatlich') lines.push(auto({ text: 'Anteil 13. Monatslohn', kind: 'lohn', base: sal, rate: THIRTEENTH_PCT, amount: r05(sal / 12) }));
    if (s.thirteenth === 'dezember' && M.endsWith('-12')) {
      // Bei Eintritt während des Jahres anteilig (pro rata temporis)
      const share = yearShare(s.entry_date, Number(M.slice(0, 4)));
      if (share > 0) lines.push(auto({ text: share < 1 ? `13. Monatslohn anteilig ab ${dmy(s.entry_date!)}` : '13. Monatslohn', kind: 'lohn', ...(share < 1 ? { base: sal, rate: r2(share * 100) } : {}), amount: r05(sal * share) }));
    }
  } else {
    const wage = r05(hours * num(s.hourly_rate));
    lines.push(auto({ text: 'Stundenlohn', kind: 'lohn', base: hours, unit: 'Std.', rate: num(s.hourly_rate), amount: wage }));
    if (num(s.holiday_pct) > 0) lines.push(auto({ text: `Ferienentschädigung ${num(s.holiday_pct)} %`, kind: 'lohn', base: wage, rate: num(s.holiday_pct), amount: r05(wage * num(s.holiday_pct) / 100) }));
    if (s.thirteenth !== 'nein') lines.push(auto({ text: `Anteil 13. Monatslohn ${THIRTEENTH_PCT} %`, kind: 'lohn', base: wage, rate: THIRTEENTH_PCT, amount: r05(wage * THIRTEENTH_PCT / 100) }));
  }
  const comm = commission(s, M, i.invoices, i.earlier);
  if (comm && comm.total !== 0) {
    lines.push(auto({ text: `Provision ${comm.rate} % über ${fr(comm.threshold)} pro Monat`, kind: 'lohn', amount: comm.total }));
  }
  lines.push(...manual.filter((l) => l.kind === 'lohn'));

  const gross = r2(lines.filter((l) => l.kind === 'lohn').reduce((x, l) => x + l.amount, 0));
  const g = Math.max(0, gross), insured = Math.min(g, num(co.alv_max) / 12);
  const pct = (text: string, base: number, rate: number) => { if (rate > 0 && base > 0) lines.push(auto({ text, kind: 'abzug', base: r2(base), rate, amount: r05(base * rate / 100) })); };
  pct('AHV/IV/EO', g, num(co.ahv_pct));
  pct('ALV', insured, num(co.alv_pct));
  pct('NBU (Nichtberufsunfall)', insured, num(co.nbu_pct));
  pct('Krankentaggeld', g, num(co.ktg_pct));
  if (num(s.bvg_amount) > 0) lines.push(auto({ text: 'BVG (Pensionskasse)', kind: 'abzug', amount: r05(num(s.bvg_amount)) }));
  pct('Quellensteuer', g, num(s.qst_pct));
  lines.push(...manual.filter((l) => l.kind === 'abzug'), ...claimLines(i.claims ?? []), ...manual.filter((l) => l.kind === 'spesen'));

  const deductions = r2(lines.filter((l) => l.kind === 'abzug').reduce((x, l) => x + l.amount, 0));
  const spesen = r2(lines.filter((l) => l.kind === 'spesen').reduce((x, l) => x + l.amount, 0));
  const b = balances(s, i.leave.filter((e) => e.profile_id === s.profile_id), M);
  const info: PayInfo = {
    pay_type: s.pay_type, workload, ...(hours > 0 || s.pay_type === 'stunde' ? { hours } : {}),
    ...(s.pay_type === 'stunde' ? { hourly_rate: num(s.hourly_rate) } : {}),
    vacation: b.vacation, overtime: b.overtime, ...(comm ? { commission: comm } : {})
  };
  return { lines, info, gross, deductions, net: r2(gross - deductions + spesen) };
}

/** Summen wie in der Datenbank (payslips: immer aus den Zeilen) */
export function sums(lines: PayLine[]) {
  const s = (k: PayLine['kind']) => r2(lines.filter((l) => l.kind === k).reduce((x, l) => x + num(l.amount), 0));
  return { gross: s('lohn'), deductions: s('abzug'), net: r2(s('lohn') - s('abzug') + s('spesen')) };
}

/** «Fr. 20’000» bzw. «Fr. 1’234.50» */
export const fr = (n: number) => { const v = r2(n), [a, b] = Math.abs(v).toFixed(2).split('.'); return `Fr. ${v < 0 ? '−' : ''}${a.replace(/\B(?=(\d{3})+(?!\d))/g, '’')}${b === '00' ? '' : '.' + b}`; };
/** Kurzbeschreibung der Lohnart */
export function payLabel(s: PaySettings | undefined | null) {
  if (!s) return 'Keine Lohnangaben';
  const base = s.pay_type === 'monat' ? `Monatslohn ${fr(num(s.monthly_salary))}${num(s.workload) < 100 ? ` · ${num(s.workload)} %` : ''}` : `Stundenlohn ${fr(num(s.hourly_rate))}`;
  return s.commission ? `${base} · Provision ${num(s.comm_rate)} %` : base;
}
export const INTERVALS: [number, string][] = [[1, 'jeden Monat'], [2, 'alle 2 Monate'], [3, 'alle 3 Monate (Quartal)'], [4, 'alle 4 Monate'], [6, 'alle 6 Monate'], [12, 'einmal im Jahr']];
export const intervalLabel = (n: number) => INTERVALS.find(([k]) => k === Number(n))?.[1] ?? `alle ${n} Monate`;
/** Erster Tag eines Datums, z. B. für comm_start */
export const firstOf = (iso: string) => `${ym(iso)}-01`;
export const todayYm = () => ym(ymd(new Date()));
