// Modul «Serviceverträge»: Laufzeit und Kündigungsfrist, Intervall der Einsätze, Abo-Perioden und Jahreswert.
// Alle Daten als «JJJJ-MM-TT» (ohne Uhrzeit), gerechnet in UTC, damit die Sommerzeit nichts verschiebt.
import type { BillEvery, Contract, Invoice, InvoiceLine, Job, Site } from '../../lib/data';

const D = (s: string) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
export const addDays = (s: string, n: number) => iso(D(s) + n * 864e5);
/** Monate addieren; gibt es den Tag nicht (31. Februar), gilt der letzte Tag des Monats */
export function addMonths(s: string, n: number): string {
  const [y, m, d] = s.split('-').map(Number);
  const total = y * 12 + (m - 1) + n, ny = Math.floor(total / 12), nm = total - ny * 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return iso(Date.UTC(ny, nm, Math.min(d, last)));
}
export const daysBetween = (a: string, b: string) => Math.round((D(b) - D(a)) / 864e5);
export const endOfMonth = (s: string) => { const [y, m] = s.split('-').map(Number); return iso(Date.UTC(y, m, 0)); };
/** 2027-03-31 → 31.03.2027 */
export const ch = (s: string) => s.split('-').reverse().join('.');
const r05 = (n: number) => Math.round(n * 20 + Number.EPSILON * 20) / 20;
const r2 = (n: number) => Math.round(n * 100 + Number.EPSILON * 100) / 100;

export type PeriodKey = 'monat' | 'quartal' | 'halbjahr' | 'jahr';
export const PERIOD_MONTHS: Record<PeriodKey, number> = { monat: 1, quartal: 3, halbjahr: 6, jahr: 12 };
export const isPeriod = (b: BillEvery): b is PeriodKey => b in PERIOD_MONTHS;
export const BILL_EVERY: { key: BillEvery; label: string; per: string }[] = [
  { key: 'monat', label: 'Monatlich', per: 'pro Monat' },
  { key: 'quartal', label: 'Pro Quartal', per: 'pro Quartal' },
  { key: 'halbjahr', label: 'Pro Halbjahr', per: 'pro Halbjahr' },
  { key: 'jahr', label: 'Jährlich', per: 'pro Jahr' },
  { key: 'einsatz', label: 'Pro Einsatz', per: 'pro Einsatz' },
  { key: 'keine', label: 'Nach Aufwand', per: 'nach Aufwand' }
];
export const billLabel = (b: BillEvery) => BILL_EVERY.find((x) => x.key === b)?.label ?? b;
export const billPer = (b: BillEvery) => BILL_EVERY.find((x) => x.key === b)?.per ?? '';

// ---------- Laufzeit und Kündigung ----------
/** Ende der nächsten Laufzeit: 31.12.2027 + 12 Monate → 31.12.2028, 30.06. bleibt 30.06. */
export const renewEnd = (end: string, months: number) => addDays(addMonths(addDays(end, 1), months), -1);
/** Bis zu diesem Tag muss die Kündigung eintreffen, damit der Vertrag am end endet (3 Monate vor 31.12. → 30.09.) */
export const noticeDeadline = (end: string, notice: number) => addDays(addMonths(addDays(end, 1), -notice), -1);

export type TermState = 'aktiv' | 'startet' | 'endet' | 'gekuendigt' | 'beendet' | 'pausiert';
export const TERM_LABEL: Record<TermState, [string, string]> = {
  aktiv: ['Aktiv', 'green'], startet: ['Beginnt später', 'blue'], endet: ['Läuft aus', 'amber'],
  gekuendigt: ['Gekündigt', 'amber'], beendet: ['Beendet', ''], pausiert: ['Pausiert', '']
};
export interface Term {
  state: TermState;
  /** letzter Tag des Vertrags, falls er feststeht (gekündigt oder ohne Verlängerung) */
  end: string | null;
  /** Ende der laufenden Laufzeit eines Vertrags, der sich verlängert */
  termEnd: string | null;
  /** Frühestes Ende bei Kündigung heute, und bis wann die Kündigung dafür eintreffen muss */
  earliestEnd: string | null;
  deadline: string | null;
}
type TermFields = Pick<Contract, 'status' | 'start_date' | 'end_date' | 'renew_months' | 'notice_months' | 'cancel_date'>;
export function term(c: TermFields, today: string): Term {
  let end: string | null = null, termEnd: string | null = null, earliestEnd: string | null = null, deadline: string | null = null;
  if (c.status === 'gekuendigt' && c.cancel_date) end = c.cancel_date;
  else if (c.end_date && c.renew_months > 0) {
    termEnd = c.end_date;
    for (let i = 0; termEnd < today && i < 2000; i++) termEnd = renewEnd(termEnd, c.renew_months);
    earliestEnd = termEnd;
    for (let i = 0; noticeDeadline(earliestEnd, c.notice_months) < today && i < 2000; i++) earliestEnd = renewEnd(earliestEnd, c.renew_months);
    deadline = noticeDeadline(earliestEnd, c.notice_months);
  } else if (c.end_date) end = c.end_date;
  // unbefristet: kündbar mit Frist auf Ende eines Monats
  else earliestEnd = endOfMonth(addMonths(today, c.notice_months));
  const state: TermState = end && end < today ? 'beendet'
    : c.status === 'pausiert' ? 'pausiert'
    : c.status === 'gekuendigt' ? 'gekuendigt'
    : c.start_date > today ? 'startet'
    : end ? 'endet' : 'aktiv';
  return { state, end, termEnd, earliestEnd, deadline };
}
/** Läuft der Vertrag (Einsätze und Umsatz)? */
export const running = (t: Term) => t.state !== 'beendet' && t.state !== 'pausiert';
/** Kündigungsfrist läuft in den nächsten days Tagen ab */
export const deadlineSoon = (t: Term, today: string, days = 60) => !!t.deadline && running(t) && t.state !== 'gekuendigt' && daysBetween(today, t.deadline) <= days;
/** Laufzeit in Worten für Liste und Dialog */
export function termText(c: TermFields, t: Term): string {
  if (t.state === 'beendet') return `Beendet am ${ch(t.end!)}`;
  if (t.state === 'gekuendigt') return `Gekündigt auf ${ch(t.end!)}`;
  if (t.end) return `Endet am ${ch(t.end)} (ohne Verlängerung)`;
  if (t.termEnd) return `Läuft bis ${ch(t.termEnd)}, verlängert sich um ${months(c.renew_months)}`;
  return `Unbefristet, kündbar mit ${months(c.notice_months)} Frist auf Monatsende`;
}
export const months = (n: number) => (n === 1 ? '1 Monat' : n % 12 === 0 && n > 0 ? (n === 12 ? '1 Jahr' : `${n / 12} Jahre`) : `${n} Monate`);

// ---------- Einsätze ----------
type VisitFields = Pick<Contract, 'visit_every' | 'visit_unit'>;
/** k Intervalle nach from (Monate ab dem gleichen Ausgangstag, damit sich der Tag nicht verschiebt) */
export const stepVisit = (c: VisitFields, from: string, k = 1) =>
  c.visit_unit === 'woche' ? addDays(from, 7 * c.visit_every * k) : addMonths(from, c.visit_every * k);
export const visitsPerYear = (c: VisitFields) => (c.visit_unit === 'woche' ? 52 / c.visit_every : 12 / c.visit_every);
export const intervalText = (c: VisitFields) => c.visit_unit === 'woche'
  ? (c.visit_every === 1 ? 'jede Woche' : `alle ${c.visit_every} Wochen`)
  : (c.visit_every === 1 ? 'jeden Monat' : `alle ${c.visit_every} Monate`);
export interface DueVisit { contract: Contract; date: string; index: number; overdue: boolean }
/** Fällige Einsätze ab next_visit bis until (auch überfällige), nie nach dem Vertragsende */
export function dueVisits(c: Contract, today: string, until: string): DueVisit[] {
  const t = term(c, today);
  if (!c.next_visit || !running(t)) return [];
  const out: DueVisit[] = [];
  for (let k = 0; k < 60; k++) {
    const date = stepVisit(c, c.next_visit, k);
    if (date > until || (t.end && date > t.end)) break;
    out.push({ contract: c, date, index: k, overdue: date < today });
  }
  return out;
}
/** Ende des Einsatzes: Beginn + Dauer, höchstens 23:45 (15-Minuten-Takt wie in der Einsatzplanung) */
export function endTime(start: string, minutes: number): string {
  const [h, m] = start.split(':').map(Number);
  const t = Math.min(h * 60 + m + minutes, 23 * 60 + 45);
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}
/** Neuer Einsatz aus dem Vertrag (Kontakt vom Einsatzort). Abrechnung «nach Aufwand»: normale Rechnung nach dem Einsatz */
export function visitJob(c: Contract, date: string, site: Site | null | undefined): Partial<Job> {
  return {
    title: c.title, customer_id: c.customer_id, site_id: c.site_id, contract_id: c.id,
    contact_name: site?.contact_name ?? null, contact_email: site?.contact_email ?? null, contact_phone: site?.contact_phone ?? null,
    assignee_id: c.assignee_id, team_ids: [], date, start_time: c.visit_time, end_time: endTime(c.visit_time, c.visit_minutes),
    notes: null, billing: c.bill_every === 'keine' ? 'rechnung' : 'ohne'
  };
}

// ---------- Abo-Rechnungen ----------
const MONTH_NAMES = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
export interface BillPeriod { contract: Contract; start: string; end: string; label: string; price: number; partial: boolean; index: number }
/** «Januar 2027», «1. Quartal 2027», «2. Halbjahr 2027», «Jahr 2027», sonst «15.01.2027 – 14.04.2027» */
export function periodLabel(every: PeriodKey, start: string, end: string, partial = false): string {
  const [y, m, d] = start.split('-').map(Number);
  if (!partial && d === 1) {
    if (every === 'monat') return `${MONTH_NAMES[m - 1]} ${y}`;
    if (every === 'quartal' && (m - 1) % 3 === 0) return `${(m - 1) / 3 + 1}. Quartal ${y}`;
    if (every === 'halbjahr' && (m - 1) % 6 === 0) return `${(m - 1) / 6 + 1}. Halbjahr ${y}`;
    if (every === 'jahr' && m === 1) return `Jahr ${y}`;
  }
  return `${ch(start)} – ${ch(end)}`;
}
/** Zu verrechnende Perioden ab next_bill, deren Beginn bis until liegt. Endet der Vertrag in einer Periode, anteilig nach Tagen. */
export function dueBills(c: Contract, today: string, until: string): BillPeriod[] {
  if (!isPeriod(c.bill_every) || !c.next_bill) return [];
  const t = term(c, today);
  if (t.state === 'pausiert') return [];
  const m = PERIOD_MONTHS[c.bill_every], out: BillPeriod[] = [];
  for (let k = 0; k < 36; k++) {
    const start = addMonths(c.next_bill, k * m), full = addDays(addMonths(c.next_bill, (k + 1) * m), -1);
    if (start > until || (t.end && start > t.end)) break;
    const partial = !!t.end && t.end < full, end = partial ? t.end! : full;
    const price = partial ? r05(Number(c.price) * (daysBetween(start, end) + 1) / (daysBetween(start, full) + 1)) : Number(c.price);
    out.push({ contract: c, start, end, label: periodLabel(c.bill_every, start, end, partial), price, partial, index: k });
  }
  return out;
}
/** next_bill nach n verrechneten Perioden */
export const billAfter = (c: Contract, n: number) => (isPeriod(c.bill_every) && c.next_bill ? addMonths(c.next_bill, n * PERIOD_MONTHS[c.bill_every]) : c.next_bill);
export const periodLine = (c: Contract, p: BillPeriod): InvoiceLine =>
  ({ text: `${c.bill_text || c.title}, ${p.label}${p.partial ? ' (anteilig)' : ''}`, qty: 1, unit: 'Pauschal', price: p.price });
/** Pro Einsatz: erledigte Einsätze des Vertrags, die noch keine Rechnung haben */
export function dueVisitBills(c: Contract, jobs: Job[], invoices: Pick<Invoice, 'kind' | 'contract_id' | 'contract_period' | 'job_id'>[]): Job[] {
  if (c.bill_every !== 'einsatz') return [];
  return jobs.filter((j) => j.contract_id === c.id && j.status === 'erledigt'
    && !invoices.some((i) => i.kind === 'rechnung' && (i.job_id === j.id || (i.contract_id === c.id && i.contract_period === j.date))))
    .sort((a, b) => a.date.localeCompare(b.date));
}
export const visitLine = (c: Contract, j: Pick<Job, 'date'>): InvoiceLine =>
  ({ text: `${c.bill_text || c.title}, Einsatz vom ${ch(j.date)}`, qty: 1, unit: 'Einsatz', price: Number(c.price) });

/** Wiederkehrender Umsatz pro Jahr (ohne MWST) */
export function annualValue(c: Pick<Contract, 'bill_every' | 'price' | 'visit_every' | 'visit_unit'>): number {
  if (isPeriod(c.bill_every)) return r2(Number(c.price) * 12 / PERIOD_MONTHS[c.bill_every]);
  if (c.bill_every === 'einsatz') return r2(Number(c.price) * visitsPerYear(c));
  return 0;
}
