// Modul «Cockpit»: Kennzahlen aus Rechnungen, Offerten, Zeiterfassung, Lager, Löhnen, Fahrzeugen, Maschinen, Werbung und Ausgaben.
// Reine Rechenlogik ohne Bildschirm; die Daten liefert cockpit_data(von, bis) aus 0015_cockpit.sql (im Demo-Modus dieselbe Form).
// Alle Daten als «JJJJ-MM-TT», gerechnet in UTC, damit die Sommerzeit nichts verschiebt.
import type { ExpenseCategory, InvoiceLine } from '../../lib/data';

export interface CInvoice {
  id: string; kind: 'offerte' | 'rechnung'; number: string; title: string | null; status: string; date: string; due_date: string | null; paid_at: string | null;
  customer_id: string | null; job_id: string | null; seller_id: string | null; contract_id: string | null; vat_rate: number; lines: InvoiceLine[];
}
export interface CJob { id: string; title: string; customer_id: string | null; assignee_id: string | null; team_ids: string[] | null; date: string; start_time: string; end_time: string; status: string; contract_id: string | null }
export interface CTime { profile_id: string; date: string; start_time: string; end_time: string | null; break_min: number; job_id: string | null }
export interface CCost { date: string; cost: number; job_id?: string | null }
export interface CWage { month: string; gross: number; extra: number; n: number }
export interface CExpense { date: string; category: ExpenseCategory; amount: number; vat_rate: number }
/** Genehmigte und ausbezahlte Spesen der Mitarbeitenden (0017_spesen.sql) */
export interface CClaim { date: string; category: string; amount: number; vat_rate: number }
export interface CockpitData {
  invoices: CInvoice[]; jobs: CJob[]; time: CTime[]; material: CCost[]; wages: CWage[]; vehicles: CCost[]; machines: CCost[];
  ads: { month: string; amount: number }[]; expenses: CExpense[]; spesen?: CClaim[]; customers: { id: string; name: string }[];
  people: { id: string; full_name: string; workload: number }[];
  settings: { weekly_hours: number; hour_cost: number | null; employer_pct: number };
}

// ---------- Datum ----------
const D = (s: string) => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, d); };
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
export const addDays = (s: string, n: number) => iso(D(s) + n * 864e5);
export function addMonths(s: string, n: number) {
  const [y, m, d] = s.slice(0, 10).split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return iso(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, last)));
}
export const monthOf = (s: string) => s.slice(0, 7) + '-01';
export const endOfMonth = (s: string) => addDays(addMonths(monthOf(s), 1), -1);
export const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
export const MONTHS_SHORT = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
const mLabel = (s: string) => `${MONTHS[Number(s.slice(5, 7)) - 1]} ${s.slice(0, 4)}`;
const between = (s: string | null | undefined, from: string, to: string) => !!s && s.slice(0, 10) >= from && s.slice(0, 10) <= to;
/** Werktage Montag bis Freitag (ohne Feiertage), beide Tage eingeschlossen */
export function workdays(from: string, to: string) {
  let n = 0;
  for (let t = D(from); t <= D(to); t += 864e5) { const w = new Date(t).getUTCDay(); if (w !== 0 && w !== 6) n++; }
  return n;
}

// ---------- Zeiträume ----------
export type PeriodKey = 'monat' | 'vormonat' | 'quartal' | 'jahr' | 'vorjahr' | '12m';
export interface Period { key: PeriodKey; from: string; to: string; label: string; prevFrom: string; prevTo: string; prevLabel: string }
export const PERIODS: [PeriodKey, string][] = [['monat', 'Dieser Monat'], ['vormonat', 'Letzter Monat'], ['quartal', 'Dieses Quartal'], ['jahr', 'Dieses Jahr'], ['vorjahr', 'Letztes Jahr'], ['12m', '12 Monate']];
/** Laufende Zeiträume enden heute; verglichen wird mit demselben Zeitraum ein Jahr früher (bis zum selben Tag) */
export function period(key: PeriodKey, today: string): Period {
  const y = Number(today.slice(0, 4)), m = monthOf(today);
  let from: string, to: string, label: string;
  if (key === 'vormonat') { from = addMonths(m, -1); to = endOfMonth(from); label = mLabel(from); }
  else if (key === 'quartal') { const q = Math.floor((Number(today.slice(5, 7)) - 1) / 3); from = `${y}-${String(q * 3 + 1).padStart(2, '0')}-01`; to = today; label = `${q + 1}. Quartal ${y}`; }
  else if (key === 'jahr') { from = `${y}-01-01`; to = today; label = String(y); }
  else if (key === 'vorjahr') { from = `${y - 1}-01-01`; to = `${y - 1}-12-31`; label = String(y - 1); }
  else if (key === '12m') { from = addMonths(m, -11); to = today; label = 'Letzte 12 Monate'; }
  else { from = m; to = today; label = mLabel(m); }
  const prevFrom = addMonths(from, -12);
  const prevTo = key === 'vormonat' ? endOfMonth(prevFrom) : addMonths(to, -12);
  const prevLabel = key === '12m' ? '12 Monate davor' : key === 'jahr' || key === 'vorjahr' ? String(Number(label) - 1) : key === 'quartal' ? label.replace(/\d{4}$/, String(y - 1)) : mLabel(prevFrom);
  return { key, from, to, label, prevFrom, prevTo, prevLabel };
}
/** Die 12 Monate (erster Tag) bis und mit dem Monat von «bis» */
export const chartMonths = (to: string) => Array.from({ length: 12 }, (_, i) => addMonths(monthOf(to), i - 11));
/** Monate für die Stundenkosten: die 3 ganzen Monate vor dem Monat von «bis» */
export const hourMonths = (to: string) => [-3, -2, -1].map((k) => addMonths(monthOf(to), k));
/** Was das Cockpit für einen Zeitraum laden muss: Vorjahr, 12 Monate für den Verlauf, Monate für die Stundenkosten */
export function fetchRange(p: Period) {
  const from = [p.prevFrom, chartMonths(p.to)[0], hourMonths(p.to)[0]].sort()[0];
  return { from, to: p.to };
}

// ---------- Beträge ----------
const r2 = (n: number) => Math.round(n * 100 + Number.EPSILON * 100) / 100;
const r05 = (n: number) => Math.round(n * 20 + Number.EPSILON * 20) / 20;
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const lineNet = (l: InvoiceLine) => r2(num(l.qty) * num(l.price));
/** Betrag ohne MWST */
export const netOf = (i: Pick<CInvoice, 'lines'>) => r2((Array.isArray(i.lines) ? i.lines : []).reduce((s, l) => s + lineNet(l), 0));
/** Rechnungsbetrag mit MWST, auf 5 Rappen gerundet (wie auf der Rechnung) */
export const totalOf = (i: Pick<CInvoice, 'lines' | 'vat_rate'>) => { const n = netOf(i); return r05(r2(n + r2(n * num(i.vat_rate) / 100))); };
/** Umsatz: versendete und bezahlte Rechnungen (Entwürfe zählen nicht), nach Rechnungsdatum, ohne MWST */
export const isRevenue = (i: CInvoice) => i.kind === 'rechnung' && (i.status === 'versendet' || i.status === 'bezahlt');
/** Ausgabe ohne MWST (die Vorsteuer holt sich die Firma zurück) */
export const expenseNet = (e: Pick<CExpense, 'amount' | 'vat_rate'>) => r2(num(e.amount) / (1 + num(e.vat_rate) / 100));
export const delta = (cur: number, prev: number) => (prev > 0 ? Math.round(((cur - prev) / prev) * 1000) / 10 : null);

// ---------- Ausgaben und Kostenarten ----------
export const EXPENSE_CATS: { key: ExpenseCategory; label: string; vat: number }[] = [
  { key: 'miete', label: 'Miete und Nebenkosten', vat: 0 },
  { key: 'versicherung', label: 'Versicherungen', vat: 0 },
  { key: 'telefon', label: 'Telefon und Internet', vat: 8.1 },
  { key: 'buero', label: 'Büro und Software', vat: 8.1 },
  { key: 'fahrzeug', label: 'Fahrzeuge (Treibstoff, Leasing, Steuern)', vat: 8.1 },
  { key: 'werbung', label: 'Werbung (Inserate, Drucksachen)', vat: 8.1 },
  { key: 'material', label: 'Material und Einkauf', vat: 8.1 },
  { key: 'unterhalt', label: 'Unterhalt und Reparaturen', vat: 8.1 },
  { key: 'weiterbildung', label: 'Weiterbildung', vat: 8.1 },
  { key: 'beratung', label: 'Treuhand und Beratung', vat: 8.1 },
  { key: 'gebuehren', label: 'Gebühren und Bank', vat: 0 },
  { key: 'andere', label: 'Andere', vat: 8.1 }
];
export const catLabel = (k: string) => EXPENSE_CATS.find((c) => c.key === k)?.label ?? k;
export type CostGroup = 'loehne' | 'spesen' | 'material' | 'fahrzeuge' | 'maschinen' | 'werbung' | Exclude<ExpenseCategory, 'material' | 'fahrzeug' | 'werbung'>;
export const COST_LABEL: Record<CostGroup, string> = {
  loehne: 'Löhne', spesen: 'Spesen', material: 'Material', fahrzeuge: 'Fahrzeuge', maschinen: 'Maschinen', werbung: 'Werbung',
  miete: 'Miete', versicherung: 'Versicherungen', telefon: 'Telefon und Internet', buero: 'Büro und Software', unterhalt: 'Unterhalt',
  weiterbildung: 'Weiterbildung', beratung: 'Treuhand und Beratung', gebuehren: 'Gebühren und Bank', andere: 'Andere Ausgaben'
};
/** Woraus sich eine Kostenart zusammensetzt (für den Hinweis beim Zeigen) */
export const COST_HINT: Partial<Record<CostGroup, string>> = {
  loehne: 'Bruttolöhne mit Arbeitgeberbeitrag AHV/ALV, BVG und Spesen von Hand',
  spesen: 'Genehmigte und ausbezahlte Spesen der Mitarbeitenden, ohne Vorsteuer',
  material: 'Lager-Abgänge zum Einkaufspreis und Ausgaben «Material»',
  fahrzeuge: 'Tankbelege, Service und Reparaturen, Ausgaben «Fahrzeuge»',
  maschinen: 'Wartung und Prüfung der Maschinen',
  werbung: 'Werbekosten aus «Anfragen» und Ausgaben «Werbung»'
};
const groupOf = (c: ExpenseCategory): CostGroup => (c === 'material' ? 'material' : c === 'fahrzeug' ? 'fahrzeuge' : c === 'werbung' ? 'werbung' : c);

// ---------- Löhne ----------
const wageCostOf = (w: CWage, pct: number) => r2(num(w.gross) * (1 + num(pct) / 100) + num(w.extra));
/** Monate mit Daten (Umsatz oder Zeiterfassung): nur dort werden fehlende Löhne geschätzt */
function activeMonths(d: CockpitData) {
  const s = new Set<string>();
  d.invoices.forEach((i) => { if (isRevenue(i)) s.add(monthOf(i.date)); });
  d.time.forEach((t) => s.add(monthOf(t.date)));
  return s;
}
/**
 * Lohnkosten eines Monats: aus den Lohnabrechnungen. Fehlt die Abrechnung (z. B. der laufende Monat), wird mit dem
 * nächstgelegenen abgerechneten Monat geschätzt (zuerst früher, sonst später), aber nur in Monaten mit Umsatz oder Zeiterfassung.
 */
export function wageFor(d: CockpitData, month: string, active = activeMonths(d)): { cost: number; estimated: boolean } {
  const pct = d.settings.employer_pct;
  const hit = d.wages.find((w) => w.month.slice(0, 10) === month);
  if (hit) return { cost: wageCostOf(hit, pct), estimated: false };
  if (!d.wages.length || !active.has(month)) return { cost: 0, estimated: false };
  const sorted = [...d.wages].sort((a, b) => a.month.localeCompare(b.month));
  const near = [...sorted].reverse().find((w) => w.month.slice(0, 10) < month) ?? sorted[0];
  return { cost: wageCostOf(near, pct), estimated: true };
}

// ---------- Zusammenfassung eines Zeitraums ----------
export interface Summary { revenue: number; costs: Record<CostGroup, number>; costTotal: number; profit: number; margin: number | null; estimated: string[] }
const zero = (): Record<CostGroup, number> => Object.fromEntries(Object.keys(COST_LABEL).map((k) => [k, 0])) as Record<CostGroup, number>;
export function summarize(d: CockpitData, from: string, to: string): Summary {
  const costs = zero(), estimated: string[] = [], active = activeMonths(d);
  const revenue = r2(d.invoices.filter((i) => isRevenue(i) && between(i.date, from, to)).reduce((s, i) => s + netOf(i), 0));
  for (let m = monthOf(from); m <= to; m = addMonths(m, 1)) {
    const w = wageFor(d, m, active);
    if (!w.estimated) { costs.loehne += w.cost; continue; }
    // Geschätzter Lohn: im angebrochenen Monat (z. B. der laufende bis heute) nur der Anteil der Tage
    const e = endOfMonth(m), a = m < from ? from : m, b = e > to ? to : e;
    costs.loehne += r2(w.cost * ((D(b) - D(a)) / 864e5 + 1) / ((D(e) - D(m)) / 864e5 + 1));
    estimated.push(m);
  }
  d.material.filter((x) => between(x.date, from, to)).forEach((x) => { costs.material += num(x.cost); });
  d.vehicles.filter((x) => between(x.date, from, to)).forEach((x) => { costs.fahrzeuge += num(x.cost); });
  d.machines.filter((x) => between(x.date, from, to)).forEach((x) => { costs.maschinen += num(x.cost); });
  d.ads.filter((x) => x.month.slice(0, 10) >= monthOf(from) && x.month.slice(0, 10) <= to).forEach((x) => { costs.werbung += num(x.amount); });
  d.expenses.filter((x) => between(x.date, from, to)).forEach((x) => { costs[groupOf(x.category)] += expenseNet(x); });
  (d.spesen ?? []).filter((x) => between(x.date, from, to)).forEach((x) => { costs.spesen += expenseNet(x); });
  (Object.keys(costs) as CostGroup[]).forEach((k) => { costs[k] = r2(costs[k]); });
  const costTotal = r2(Object.values(costs).reduce((s, x) => s + x, 0));
  const profit = r2(revenue - costTotal);
  return { revenue, costs, costTotal, profit, margin: revenue > 0 ? Math.round((profit / revenue) * 1000) / 10 : null, estimated };
}
/** Umsatz und Kosten pro Monat (12 Monate bis «bis»); der laufende Monat zählt bis heute */
export function monthly(d: CockpitData, to: string) {
  return chartMonths(to).map((m) => {
    const s = summarize(d, m, m === monthOf(to) ? to : endOfMonth(m));
    return { month: m, label: MONTHS_SHORT[Number(m.slice(5, 7)) - 1], long: mLabel(m), revenue: s.revenue, cost: s.costTotal, profit: s.profit, estimated: s.estimated.length > 0 };
  });
}
/** Kostenarten absteigend, ohne leere */
export const costRanking = (s: Summary) =>
  (Object.entries(s.costs) as [CostGroup, number][]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ key: k, label: COST_LABEL[k], amount: v, share: s.costTotal > 0 ? v / s.costTotal : 0 }));

// ---------- Rechnungen und Offerten ----------
/** Offene Rechnungen heute (versendet, nicht bezahlt), mit MWST; überfällig = Zahlungsfrist vorbei */
export function receivables(d: CockpitData, today: string) {
  const open = d.invoices.filter((i) => i.kind === 'rechnung' && i.status === 'versendet');
  const late = open.filter((i) => i.due_date && i.due_date.slice(0, 10) < today);
  const sum = (l: CInvoice[]) => r2(l.reduce((s, i) => s + totalOf(i), 0));
  return { count: open.length, amount: sum(open), lateCount: late.length, lateAmount: sum(late) };
}
/** Zahlungseingang: im Zeitraum bezahlte Rechnungen, mit MWST */
export const paidIn = (d: CockpitData, from: string, to: string) =>
  r2(d.invoices.filter((i) => i.kind === 'rechnung' && i.status === 'bezahlt' && between(i.paid_at, from, to)).reduce((s, i) => s + totalOf(i), 0));
/** Offerten im Zeitraum: Gewinnquote = angenommen ÷ (angenommen + abgelehnt) */
export function offers(d: CockpitData, from: string, to: string) {
  const l = d.invoices.filter((i) => i.kind === 'offerte' && between(i.date, from, to));
  const won = l.filter((i) => i.status === 'angenommen'), lost = l.filter((i) => i.status === 'abgelehnt'), open = l.filter((i) => i.status === 'versendet');
  return {
    count: l.length, won: won.length, lost: lost.length, open: open.length,
    rate: won.length + lost.length ? Math.round((won.length / (won.length + lost.length)) * 100) : null,
    wonAmount: r2(won.reduce((s, i) => s + netOf(i), 0)), openAmount: r2(open.reduce((s, i) => s + netOf(i), 0))
  };
}

// ---------- Umsatz nach Leistung und Kunde ----------
/** Leistung einer Rechnungszeile: Arbeitszeit, Anfahrt, Serviceverträge, die Pauschale mit ihrem Namen, sonst Material */
export function serviceOf(l: InvoiceLine, inv: Pick<CInvoice, 'contract_id'>) {
  const unit = String(l.unit ?? '').trim().toLowerCase().replace(/\.$/, '');
  const text = String(l.text ?? '').trim().replace(/\s+/g, ' ');
  if (unit === 'std' || unit === 'h' || unit === 'stunden') return 'Arbeitszeit';
  if (/^anfahrt/i.test(text)) return 'Anfahrt';
  if (inv.contract_id || unit === 'einsatz') return 'Serviceverträge';
  if (unit === 'pauschal') return text.slice(0, 60) || 'Pauschalen';
  return 'Material';
}
/** Umsatz nach Leistung, absteigend; nach «max» Einträgen der Rest als «Übrige» */
export function byService(d: CockpitData, from: string, to: string, max = 8) {
  const m = new Map<string, number>();
  d.invoices.filter((i) => isRevenue(i) && between(i.date, from, to)).forEach((i) => (Array.isArray(i.lines) ? i.lines : []).forEach((l) => {
    const k = serviceOf(l, i); m.set(k, r2((m.get(k) ?? 0) + lineNet(l)));
  }));
  const all = [...m].filter(([, v]) => v !== 0).sort((a, b) => b[1] - a[1]);
  const top = all.slice(0, max).map(([label, amount]) => ({ label, amount }));
  const rest = r2(all.slice(max).reduce((s, [, v]) => s + v, 0));
  if (rest) top.push({ label: `Übrige (${all.length - max})`, amount: rest });
  return top;
}
/** Umsatz pro Kunde, absteigend */
export function byCustomer(d: CockpitData, from: string, to: string) {
  const m = new Map<string, { revenue: number; count: number }>();
  const inv = d.invoices.filter((i) => isRevenue(i) && between(i.date, from, to));
  const total = inv.reduce((s, i) => s + netOf(i), 0);
  inv.forEach((i) => { const k = i.customer_id ?? ''; const o = m.get(k) ?? { revenue: 0, count: 0 }; o.revenue = r2(o.revenue + netOf(i)); o.count++; m.set(k, o); });
  const name = (id: string) => d.customers.find((c) => c.id === id)?.name ?? 'Ohne Kunde';
  return [...m].map(([id, o]) => ({ id, name: name(id), revenue: o.revenue, count: o.count, share: total > 0 ? o.revenue / total : 0 })).sort((a, b) => b.revenue - a.revenue);
}

// ---------- Stunden ----------
const toMin = (t: string | null | undefined) => { const x = /^(\d{1,2}):(\d{2})/.exec(String(t ?? '')); return x ? Number(x[1]) * 60 + Number(x[2]) : NaN; };
/** Arbeitszeit eines Zeiteintrags in Stunden (ohne Pause, über Mitternacht möglich); laufende Einträge zählen nicht */
export function entryHours(t: Pick<CTime, 'start_time' | 'end_time' | 'break_min'>) {
  const a = toMin(t.start_time), b = toMin(t.end_time);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  const min = (b - a + 1440) % 1440 - num(t.break_min);
  return Math.max(0, min) / 60;
}
/** Dauer eines Einsatzes × Anzahl Personen (Schätzung, wenn keine Zeit am Auftrag erfasst ist) */
export const jobHours = (j: Pick<CJob, 'start_time' | 'end_time' | 'team_ids'>) =>
  entryHours({ start_time: j.start_time, end_time: j.end_time, break_min: 0 }) * (1 + (Array.isArray(j.team_ids) ? j.team_ids.length : 0));

/**
 * Kosten pro Arbeitsstunde: von Hand (Einstellungen) oder berechnet aus den Lohnkosten und den erfassten Stunden
 * der 3 ganzen Monate vor dem Monat von «bis» (nur Monate mit Lohnabrechnungen und Zeiterfassung).
 */
export function hourCost(d: CockpitData, to: string): { value: number | null; source: 'einstellung' | 'berechnet' | null; months: string[] } {
  if (d.settings.hour_cost != null && Number.isFinite(Number(d.settings.hour_cost))) return { value: Number(d.settings.hour_cost), source: 'einstellung', months: [] };
  let cost = 0, hours = 0; const used: string[] = [];
  for (const m of hourMonths(to)) {
    const w = d.wages.find((x) => x.month.slice(0, 10) === m);
    const h = d.time.filter((t) => monthOf(t.date) === m).reduce((s, t) => s + entryHours(t), 0);
    if (w && h > 0) { cost += wageCostOf(w, d.settings.employer_pct); hours += h; used.push(m); }
  }
  return hours > 0 ? { value: r2(cost / hours), source: 'berechnet', months: used } : { value: null, source: null, months: [] };
}

// ---------- Gewinn pro Auftrag ----------
export interface JobResult { id: string; title: string; customer: string; date: string; revenue: number; hours: number; hoursEstimated: boolean; labour: number | null; material: number; result: number | null; margin: number | null }
/** Aufträge mit Rechnung im Zeitraum: Umsatz − Stunden × Stundenkosten − Material (Einkaufspreis) */
export function jobResults(d: CockpitData, from: string, to: string, rate: number | null): JobResult[] {
  const rev = new Map<string, number>();
  d.invoices.filter((i) => isRevenue(i) && i.job_id && between(i.date, from, to)).forEach((i) => rev.set(i.job_id!, r2((rev.get(i.job_id!) ?? 0) + netOf(i))));
  const name = (id: string | null) => d.customers.find((c) => c.id === id)?.name ?? '–';
  const out: JobResult[] = [];
  for (const [id, revenue] of rev) {
    const j = d.jobs.find((x) => x.id === id);
    if (!j) continue;
    const logged = d.time.filter((t) => t.job_id === id).reduce((s, t) => s + entryHours(t), 0);
    const hours = Math.round((logged > 0 ? logged : jobHours(j)) * 100) / 100;
    const material = r2(d.material.filter((m) => m.job_id === id).reduce((s, m) => s + num(m.cost), 0));
    const labour = rate == null ? null : r2(hours * rate);
    const result = labour == null ? null : r2(revenue - labour - material);
    out.push({ id, title: j.title, customer: name(j.customer_id), date: j.date, revenue, hours, hoursEstimated: !(logged > 0), labour, material, result, margin: result == null || revenue <= 0 ? null : Math.round((result / revenue) * 1000) / 10 });
  }
  return out.sort((a, b) => (b.result ?? b.revenue) - (a.result ?? a.revenue));
}

// ---------- Auslastung ----------
export interface PersonLoad { id: string; name: string; target: number; hours: number; jobs: number; jobHours: number; load: number | null; revenue: number }
/**
 * Pro Person im Zeitraum (bis heute): Sollzeit (Werktage × Wochenstunden ÷ 5 × Pensum), erfasste Arbeitszeit,
 * erledigte Einsätze mit ihrer Dauer, Auslastung = Einsatzzeit ÷ erfasste Zeit (ohne Zeiterfassung ÷ Sollzeit), verrechneter Umsatz.
 */
export function utilization(d: CockpitData, from: string, to: string, today: string): PersonLoad[] {
  const end = to < today ? to : today;
  const days = end >= from ? workdays(from, end) : 0;
  return d.people.map((p) => {
    const target = Math.round(days * (num(d.settings.weekly_hours) / 5) * (num(p.workload || 100) / 100) * 10) / 10;
    const hours = Math.round(d.time.filter((t) => t.profile_id === p.id && between(t.date, from, end)).reduce((s, t) => s + entryHours(t), 0) * 10) / 10;
    const mine = d.jobs.filter((j) => j.status === 'erledigt' && between(j.date, from, end) && (j.assignee_id === p.id || (Array.isArray(j.team_ids) && j.team_ids.includes(p.id))));
    const jh = Math.round(mine.reduce((s, j) => s + entryHours({ start_time: j.start_time, end_time: j.end_time, break_min: 0 }), 0) * 10) / 10;
    const base = hours > 0 ? hours : target;
    const revenue = r2(d.invoices.filter((i) => isRevenue(i) && i.seller_id === p.id && between(i.date, from, end)).reduce((s, i) => s + netOf(i), 0));
    return { id: p.id, name: p.full_name, target, hours, jobs: mine.length, jobHours: jh, load: base > 0 ? Math.min(999, Math.round((jh / base) * 100)) : null, revenue };
  }).filter((x) => x.hours > 0 || x.jobs > 0 || x.revenue > 0).sort((a, b) => (b.load ?? -1) - (a.load ?? -1));
}
