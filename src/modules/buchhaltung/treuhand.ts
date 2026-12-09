// Treuhand-Export: alle Buchhaltungsdaten eines Zeitraums für die Treuhand. Reine Rechenlogik ohne Laufzeit-Importe
// (so testet tests/treuhand.test.mjs sie direkt): Buchungsjournal nach Schweizer KMU-Kontenrahmen, Listen als CSV
// (Excel Schweiz: Semikolon, UTF-8 mit BOM), offene Posten, MWST-Übersicht und Hinweise für die Treuhand.
//
// Jede Zahlung, jede Ausgabe und jede Spesenposition steht genau einmal im Journal:
//  · Rechnungen (versendet oder bezahlt) am Rechnungsdatum: Debitoren an Ertrag und an geschuldete MWST.
//  · Zahlungen am Zahlungsdatum: Bank an Debitoren, bis die Rechnung gedeckt ist; der Rest (Mahngebühren) an übrigen Ertrag.
//    Von Hand als bezahlt markiert ohne Zahlung: Bank an Debitoren am Tag «bezahlt». Nicht zugeordnete Zahlungen nur als Hinweis.
//  · Ausgaben (Cockpit) am Belegdatum: Aufwand und Vorsteuer an Kreditoren.
//  · Spesen, wenn ausbezahlt: separat am Auszahlungstag, mit dem Lohn zusammen mit der Lohnabrechnung (Lohnmonat).
//  · Löhne (freigegeben) am Monatsende: Lohnaufwand an Bank (Nettolohn) und an Sozialversicherungen (Abzüge).
//    Spesen auf der Abrechnung, die aus dem Modul «Spesen» stammen, sind schon oben gebucht.
import type { ClaimCategory, ExpenseCategory, InvoiceStatus, TreuhandSettings } from '../../lib/data';
export type { TreuhandSettings };

// ---------- Konten ----------
export interface Account { key: string; nr: string; label: string; group: 'Bilanz' | 'Ertrag' | 'Aufwand' }
/** Schweizer KMU-Kontenrahmen. Die Treuhand kann jede Nummer an den eigenen Kontenplan anpassen. */
export const ACCOUNTS: Account[] = [
  { key: 'bank', nr: '1020', label: 'Bank', group: 'Bilanz' },
  { key: 'debitoren', nr: '1100', label: 'Forderungen aus Lieferungen und Leistungen (Debitoren)', group: 'Bilanz' },
  { key: 'vst_mat', nr: '1170', label: 'Vorsteuer MWST Material, Waren, Dienstleistungen', group: 'Bilanz' },
  { key: 'vst', nr: '1171', label: 'Vorsteuer MWST Investitionen, übriger Betriebsaufwand', group: 'Bilanz' },
  { key: 'kreditoren', nr: '2000', label: 'Verbindlichkeiten aus Lieferungen und Leistungen (Kreditoren)', group: 'Bilanz' },
  { key: 'mwst', nr: '2200', label: 'Geschuldete MWST (Umsatzsteuer)', group: 'Bilanz' },
  { key: 'sozial', nr: '2270', label: 'Sozialversicherungen und Vorsorge', group: 'Bilanz' },
  { key: 'ertrag', nr: '3400', label: 'Ertrag aus Dienstleistungen', group: 'Ertrag' },
  { key: 'mahn', nr: '3600', label: 'Übrige Erträge (Mahngebühren)', group: 'Ertrag' },
  { key: 'exp_material', nr: '4000', label: 'Materialaufwand', group: 'Aufwand' },
  { key: 'lohn', nr: '5000', label: 'Lohnaufwand', group: 'Aufwand' },
  { key: 'exp_weiterbildung', nr: '5810', label: 'Aus- und Weiterbildung', group: 'Aufwand' },
  { key: 'spesen', nr: '5820', label: 'Spesenentschädigung effektiv', group: 'Aufwand' },
  { key: 'spesen_pauschal', nr: '5830', label: 'Spesenentschädigung pauschal', group: 'Aufwand' },
  { key: 'exp_miete', nr: '6000', label: 'Raumaufwand (Miete, Nebenkosten)', group: 'Aufwand' },
  { key: 'exp_unterhalt', nr: '6100', label: 'Unterhalt und Reparaturen', group: 'Aufwand' },
  { key: 'exp_fahrzeug', nr: '6200', label: 'Fahrzeugaufwand', group: 'Aufwand' },
  { key: 'exp_versicherung', nr: '6300', label: 'Sachversicherungen', group: 'Aufwand' },
  { key: 'exp_buero', nr: '6500', label: 'Verwaltungsaufwand (Büro, Software)', group: 'Aufwand' },
  { key: 'exp_telefon', nr: '6510', label: 'Telefon und Internet', group: 'Aufwand' },
  { key: 'exp_beratung', nr: '6530', label: 'Treuhand und Beratung', group: 'Aufwand' },
  { key: 'exp_werbung', nr: '6600', label: 'Werbeaufwand', group: 'Aufwand' },
  { key: 'exp_andere', nr: '6700', label: 'Übriger Betriebsaufwand', group: 'Aufwand' },
  { key: 'exp_gebuehren', nr: '6940', label: 'Bankspesen und Gebühren', group: 'Aufwand' }
];
export type Accounts = Record<string, string>;
export const validAccount = (s: string) => /^[0-9A-Za-z.\-]{1,12}$/.test(s.trim());
/** Kontonummern: eigene Nummern der Firma, sonst KMU-Kontenrahmen */
export function accountsOf(t: TreuhandSettings | null | undefined): Accounts {
  const own = t?.accounts ?? {};
  return Object.fromEntries(ACCOUNTS.map((a) => [a.key, typeof own[a.key] === 'string' && validAccount(own[a.key]) ? own[a.key].trim() : a.nr]));
}
export const accountLabel = (key: string) => ACCOUNTS.find((a) => a.key === key)?.label ?? key;

// ---------- Eingaben ----------
export interface TInvoice {
  id: string; number: string; kind: 'rechnung' | 'offerte'; status: InvoiceStatus; date: string; due_date: string | null; paid_at: string | null;
  title: string | null; customer: string; vat_rate: number; net: number; vat: number; total: number;
}
export interface TPayment { id: string; invoice_id: string | null; date: string; amount: number; reference: string | null; debtor: string | null; message: string | null; source: 'camt' | 'hand' }
export interface TDunning { invoice_id: string; date: string; fee: number }
export interface TExpense { id: string; date: string; category: ExpenseCategory; supplier: string | null; text: string | null; amount: number; vat_rate: number; file_path: string | null; file_name: string | null }
export interface TClaim {
  id: string; person: string; date: string; category: ClaimCategory; text: string | null; amount: number; vat_rate: number; km: number | null;
  status: 'offen' | 'genehmigt' | 'abgelehnt' | 'ausbezahlt'; payout: 'lohn' | 'separat' | null; payslip_id: string | null; paid_at: string | null;
  file_path: string | null; file_name: string | null;
}
export interface TPayLine { kind: 'lohn' | 'abzug' | 'spesen'; text: string; amount: number; claims?: string[] }
export interface TPayslip { id: string; person: string; month: string; status: 'entwurf' | 'freigegeben'; gross: number; deductions: number; net: number; lines: TPayLine[] }
export interface TReceipt { id: string; date: string; plate: string; person: string; kind: 'tankkarte' | 'tanken' | 'quittung'; km: number; amount: number | null; note: string | null; file_path: string; file_name: string | null }
export interface TreuhandInput {
  from: string; to: string;
  invoices: TInvoice[]; payments: TPayment[]; dunnings: TDunning[];
  expenses: TExpense[] | null;      // null = kein Zugriff (Cockpit)
  claims: TClaim[] | null;          // null = kein Zugriff (Spesen)
  payslips: TPayslip[] | null;      // null = keine Berechtigung für Löhne
  receipts: TReceipt[] | null;      // null = kein Zugriff (Fahrzeuge)
}

// ---------- Hilfen ----------
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
export const inRange = (d: string | null | undefined, from: string, to: string) => !!d && d.slice(0, 10) >= from && d.slice(0, 10) <= to;
/** 2026-11-03 → 03.11.2026 */
export const dmy = (d: string | null | undefined) => (d ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : '');
export const money = (n: number) => r2(n).toFixed(2);
/** Letzter Tag des Monats von «2026-11-01» */
export function monthEnd(month: string) {
  const y = Number(month.slice(0, 4)), m = Number(month.slice(5, 7));
  return `${month.slice(0, 7)}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
}
/** MWST-Anteil eines Bruttobetrags */
export const vatPart = (gross: number, rate: number) => (rate > 0 ? r2(gross * rate / (100 + rate)) : 0);
const rateText = (r: number) => `${String(r2(r))} %`;

export const EXPENSE_LABEL: Record<ExpenseCategory, string> = {
  miete: 'Miete und Nebenkosten', versicherung: 'Versicherungen', telefon: 'Telefon und Internet', buero: 'Büro und Software',
  fahrzeug: 'Fahrzeuge', werbung: 'Werbung', material: 'Material und Einkauf', unterhalt: 'Unterhalt und Reparaturen',
  weiterbildung: 'Weiterbildung', beratung: 'Treuhand und Beratung', gebuehren: 'Gebühren und Bank', andere: 'Andere'
};
export const CLAIM_LABEL: Record<ClaimCategory, string> = {
  verpflegung: 'Verpflegung', uebernachtung: 'Übernachtung', oev: 'ÖV-Billett', parkieren: 'Parkieren', material: 'Material',
  telefon: 'Telefon', uebriges: 'Übriges', km: 'Kilometer Privatauto', pauschale: 'Pauschale'
};
export const RECEIPT_LABEL: Record<TReceipt['kind'], string> = { tankkarte: 'Tankkarte', tanken: 'Tanken', quittung: 'Quittung' };
const claimAccount = (c: ClaimCategory) => (c === 'pauschale' ? 'spesen_pauschal' : c === 'material' ? 'exp_material' : 'spesen');
const vstAccount = (materialish: boolean) => (materialish ? 'vst_mat' : 'vst');

// ---------- Auswahl ----------
export const isBooked = (i: TInvoice) => i.kind === 'rechnung' && (i.status === 'versendet' || i.status === 'bezahlt');
/** Belegnummern im Export: A-001 (Ausgaben), S-001 (Spesen), L-001 (Löhne), F-001 (Fahrzeugbelege) */
const numbered = <T extends { date: string; id: string }>(l: T[], p: string) =>
  [...l].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)).map((x, i) => ({ ...x, doc: `${p}-${String(i + 1).padStart(3, '0')}` }));

export interface Selection {
  invoices: TInvoice[];
  payments: (TPayment & { invoice: TInvoice | null; toDebitor: number; extra: number })[];
  /** Von Hand als bezahlt markiert: rest = Total abzüglich erfasster Zahlungen (ohne Zahlungen: das ganze Total) */
  handPaid: (TInvoice & { rest: number })[];
  expenses: (TExpense & { doc: string })[];
  claims: (TClaim & { doc: string; bookDate: string })[];
  payslips: (TPayslip & { doc: string; date: string })[];
  receipts: (TReceipt & { doc: string })[];
  drafts: number;
  /** Spesen bekannt: dann sind Spesen auf den Lohnabrechnungen, die aus dem Modul «Spesen» stammen, schon einzeln gebucht */
  withClaims: boolean;
}

export function select(d: TreuhandInput): Selection {
  const { from, to } = d;
  const invById = new Map(d.invoices.map((i) => [i.id, i]));
  const invoices = d.invoices.filter((i) => isBooked(i) && inRange(i.date, from, to)).sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number));
  const drafts = d.invoices.filter((i) => i.kind === 'rechnung' && i.status === 'entwurf' && inRange(i.date, from, to)).length;
  // Zahlungen pro Rechnung der Reihe nach: zuerst an Debitoren, bis das Rechnungstotal gedeckt ist, der Rest sind Mahngebühren
  const covered = new Map<string, number>();
  const payments: Selection['payments'] = [];
  for (const p of [...d.payments].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))) {
    const inv = p.invoice_id ? invById.get(p.invoice_id) ?? null : null;
    const amount = num(p.amount);
    let toDebitor = amount, extra = 0;
    if (inv) {
      const before = covered.get(inv.id) ?? 0;
      toDebitor = r2(Math.max(0, Math.min(amount, inv.total - before)));
      extra = r2(amount - toDebitor);
      covered.set(inv.id, r2(before + amount));
    }
    if (inRange(p.date, from, to)) payments.push({ ...p, amount, invoice: inv, toDebitor, extra });
  }
  // Von Hand als bezahlt markiert: der Teil, den keine erfasste Zahlung deckt
  const handPaid = d.invoices.filter((i) => isBooked(i) && i.status === 'bezahlt' && inRange(i.paid_at, from, to))
    .map((i) => ({ ...i, rest: r2(i.total - (covered.get(i.id) ?? 0)) })).filter((i) => i.rest > 0.04);
  const payslips = d.payslips ? numbered(d.payslips.filter((s) => s.status === 'freigegeben' && inRange(monthEnd(s.month), from, to)).map((s) => ({ ...s, date: monthEnd(s.month) })), 'L') : [];
  const slipDate = new Map(payslips.map((s) => [s.id, s.date]));
  const claims = d.claims ? numbered(d.claims.filter((c) => c.status === 'ausbezahlt').map((c) => {
    // Mit dem Lohn: zusammen mit der Lohnabrechnung, sonst am Auszahlungstag
    const bookDate = c.payout === 'lohn' && d.payslips && c.payslip_id ? slipDate.get(c.payslip_id) ?? '' : (c.paid_at ?? '').slice(0, 10);
    return { ...c, bookDate };
  }).filter((c) => inRange(c.bookDate, from, to)), 'S') : [];
  return {
    invoices, payments, handPaid, drafts, payslips, claims, withClaims: !!d.claims,
    expenses: d.expenses ? numbered(d.expenses.filter((e) => inRange(e.date, from, to)), 'A') : [],
    receipts: d.receipts ? numbered(d.receipts.filter((r) => inRange(r.date, from, to)), 'F') : []
  };
}

// ---------- Buchungsjournal ----------
export interface Booking { date: string; doc: string; text: string; debit: string; credit: string; amount: number; vat: string; source: string }

export function journal(s: Selection, acc: Accounts): Booking[] {
  const out: Booking[] = [];
  const add = (b: Booking) => { if (r2(b.amount) !== 0) out.push({ ...b, amount: r2(b.amount), debit: acc[b.debit] ?? b.debit, credit: acc[b.credit] ?? b.credit }); };
  for (const i of s.invoices) {
    const text = `Rechnung ${i.number} ${i.customer}${i.title ? ` – ${i.title}` : ''}`;
    add({ date: i.date, doc: i.number, text, debit: 'debitoren', credit: 'ertrag', amount: i.total - i.vat, vat: i.vat > 0 ? `Umsatz ${rateText(i.vat_rate)}` : 'ohne MWST', source: 'Rechnung' });
    add({ date: i.date, doc: i.number, text: `MWST ${rateText(i.vat_rate)} ${i.number}`, debit: 'debitoren', credit: 'mwst', amount: i.vat, vat: `Steuer ${rateText(i.vat_rate)}`, source: 'Rechnung' });
  }
  for (const p of s.payments) {
    if (!p.invoice) continue; // nicht zugeordnet: nur als Hinweis
    const via = p.source === 'camt' ? 'Bankdatei' : 'von Hand erfasst';
    add({ date: p.date, doc: p.invoice.number, text: `Zahlung ${p.invoice.number} ${p.invoice.customer} (${via})`, debit: 'bank', credit: 'debitoren', amount: p.toDebitor, vat: '', source: 'Zahlung' });
    add({ date: p.date, doc: p.invoice.number, text: `Mahngebühren ${p.invoice.number} ${p.invoice.customer}`, debit: 'bank', credit: 'mahn', amount: p.extra, vat: 'nicht steuerbar', source: 'Zahlung' });
  }
  for (const i of s.handPaid) add({ date: (i.paid_at ?? i.date).slice(0, 10), doc: i.number, text: `Zahlung ${i.number} ${i.customer} (als bezahlt markiert, ${i.rest < i.total ? 'Rest ' : ''}ohne Zahlungsbeleg: bitte prüfen)`, debit: 'bank', credit: 'debitoren', amount: i.rest, vat: '', source: 'Zahlung' });
  for (const e of s.expenses) {
    const vat = vatPart(num(e.amount), num(e.vat_rate)), mat = e.category === 'material';
    const text = `${EXPENSE_LABEL[e.category]}${e.supplier ? ` ${e.supplier}` : ''}${e.text ? ` – ${e.text}` : ''}`;
    add({ date: e.date, doc: e.doc, text, debit: `exp_${e.category}`, credit: 'kreditoren', amount: num(e.amount) - vat, vat: vat > 0 ? `Aufwand ${rateText(e.vat_rate)}` : 'ohne MWST', source: 'Ausgabe' });
    add({ date: e.date, doc: e.doc, text: `Vorsteuer ${rateText(e.vat_rate)} ${e.doc}`, debit: vstAccount(mat), credit: 'kreditoren', amount: vat, vat: `Vorsteuer ${rateText(e.vat_rate)}`, source: 'Ausgabe' });
  }
  for (const c of s.claims) {
    const vat = vatPart(num(c.amount), num(c.vat_rate));
    const text = `Spesen ${c.person}: ${CLAIM_LABEL[c.category]}${c.text ? ` – ${c.text}` : ''}${c.payout === 'lohn' ? ' (mit dem Lohn)' : ' (separat)'}`;
    add({ date: c.bookDate, doc: c.doc, text, debit: claimAccount(c.category), credit: 'bank', amount: num(c.amount) - vat, vat: vat > 0 ? `Aufwand ${rateText(c.vat_rate)}` : '', source: 'Spesen' });
    add({ date: c.bookDate, doc: c.doc, text: `Vorsteuer ${rateText(c.vat_rate)} ${c.doc}`, debit: vstAccount(c.category === 'material'), credit: 'bank', amount: vat, vat: `Vorsteuer ${rateText(c.vat_rate)}`, source: 'Spesen' });
  }
  for (const p of s.payslips) {
    const own = r2(p.lines.filter((l) => l.kind === 'spesen' && !(s.withClaims && l.claims?.length)).reduce((x, l) => x + num(l.amount), 0));
    const m = `${p.month.slice(5, 7)}.${p.month.slice(0, 4)}`;
    add({ date: p.date, doc: p.doc, text: `Nettolohn ${m} ${p.person}`, debit: 'lohn', credit: 'bank', amount: num(p.gross) - num(p.deductions), vat: '', source: 'Lohn' });
    add({ date: p.date, doc: p.doc, text: `Abzüge AN ${m} ${p.person} (AHV, ALV, NBU, KTG, BVG)`, debit: 'lohn', credit: 'sozial', amount: num(p.deductions), vat: '', source: 'Lohn' });
    add({ date: p.date, doc: p.doc, text: `Spesen auf der Lohnabrechnung ${m} ${p.person}`, debit: 'spesen', credit: 'bank', amount: own, vat: '', source: 'Lohn' });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.doc.localeCompare(b.doc));
}

// ---------- Offene Posten ----------
export interface OpenItem { inv: TInvoice; paid: number; fees: number; open: number; daysOver: number }
const days = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
/** Debitoren per Stichtag: Rechnungen bis zum Stichtag, Zahlungen und Mahngebühren bis zum Stichtag.
 *  Bezahlt am oder vor dem Stichtag (oder ohne Datum) gilt als erledigt, auch wenn von Hand markiert. */
export function openItems(d: Pick<TreuhandInput, 'invoices' | 'payments' | 'dunnings'>, at: string): OpenItem[] {
  const paid = new Map<string, number>(), fees = new Map<string, number>();
  for (const p of d.payments) if (p.invoice_id && p.date.slice(0, 10) <= at) paid.set(p.invoice_id, r2((paid.get(p.invoice_id) ?? 0) + num(p.amount)));
  for (const x of d.dunnings) if (x.date.slice(0, 10) <= at) fees.set(x.invoice_id, r2((fees.get(x.invoice_id) ?? 0) + num(x.fee)));
  return d.invoices.filter((i) => isBooked(i) && i.date <= at && !(i.status === 'bezahlt' && (!i.paid_at || i.paid_at.slice(0, 10) <= at)))
    .map((inv) => { const p = paid.get(inv.id) ?? 0, f = fees.get(inv.id) ?? 0; return { inv, paid: p, fees: f, open: r2(inv.total + f - p), daysOver: inv.due_date ? days(inv.due_date, at) : 0 }; })
    .filter((o) => o.open > 0.04)
    .sort((a, b) => a.inv.date.localeCompare(b.inv.date) || a.inv.number.localeCompare(b.inv.number));
}

// ---------- MWST ----------
export interface VatRow { rate: number; base: number; tax: number }
export interface VatSummary { sales: VatRow[]; input: VatRow[]; salesFree: number; tax: number; inputTax: number; due: number }
/** Vereinbartes Entgelt (Rechnungsdatum), effektive Methode. Vorsteuer aus Ausgaben und Spesen. */
export function vatSummary(s: Selection): VatSummary {
  const sales = new Map<number, VatRow>(), input = new Map<number, VatRow>();
  let salesFree = 0;
  const put = (m: Map<number, VatRow>, rate: number, base: number, tax: number) => { const r = m.get(rate) ?? { rate, base: 0, tax: 0 }; r.base = r2(r.base + base); r.tax = r2(r.tax + tax); m.set(rate, r); };
  for (const i of s.invoices) { if (i.vat > 0) put(sales, num(i.vat_rate), i.total - i.vat, i.vat); else salesFree = r2(salesFree + i.total); }
  for (const e of s.expenses) { const v = vatPart(num(e.amount), num(e.vat_rate)); if (v > 0) put(input, num(e.vat_rate), num(e.amount) - v, v); }
  for (const c of s.claims) { const v = vatPart(num(c.amount), num(c.vat_rate)); if (v > 0) put(input, num(c.vat_rate), num(c.amount) - v, v); }
  const byRate = (m: Map<number, VatRow>) => [...m.values()].sort((a, b) => b.rate - a.rate);
  const tax = r2(byRate(sales).reduce((x, r) => x + r.tax, 0)), inputTax = r2(byRate(input).reduce((x, r) => x + r.tax, 0));
  return { sales: byRate(sales), input: byRate(input), salesFree, tax, inputTax, due: r2(tax - inputTax) };
}

// ---------- Kennzahlen und Hinweise ----------
export interface Totals {
  invoices: { n: number; net: number; vat: number; total: number };
  payments: { n: number; total: number; fees: number; unassigned: number; unassignedSum: number };
  open: { n: number; total: number };
  expenses: { n: number; net: number; vat: number; total: number; noFile: number };
  claims: { n: number; total: number; noFile: number };
  payslips: { n: number; gross: number; deductions: number; net: number };
  receipts: { n: number; total: number };
}
export function totalsOf(s: Selection, open: OpenItem[]): Totals {
  const sum = <T>(l: T[], f: (x: T) => number) => r2(l.reduce((x, y) => x + f(y), 0));
  const assigned = s.payments.filter((p) => p.invoice), un = s.payments.filter((p) => !p.invoice);
  return {
    invoices: { n: s.invoices.length, net: sum(s.invoices, (i) => i.total - i.vat), vat: sum(s.invoices, (i) => i.vat), total: sum(s.invoices, (i) => i.total) },
    payments: { n: assigned.length + s.handPaid.length, total: r2(sum(assigned, (p) => p.amount) + sum(s.handPaid, (i) => i.rest)), fees: sum(assigned, (p) => p.extra), unassigned: un.length, unassignedSum: sum(un, (p) => p.amount) },
    open: { n: open.length, total: sum(open, (o) => o.open) },
    expenses: { n: s.expenses.length, net: sum(s.expenses, (e) => num(e.amount) - vatPart(num(e.amount), num(e.vat_rate))), vat: sum(s.expenses, (e) => vatPart(num(e.amount), num(e.vat_rate))), total: sum(s.expenses, (e) => num(e.amount)), noFile: s.expenses.filter((e) => !e.file_path).length },
    claims: { n: s.claims.length, total: sum(s.claims, (c) => num(c.amount)), noFile: s.claims.filter((c) => !c.file_path && c.category !== 'km' && c.category !== 'pauschale').length },
    payslips: { n: s.payslips.length, gross: sum(s.payslips, (p) => num(p.gross)), deductions: sum(s.payslips, (p) => num(p.deductions)), net: sum(s.payslips, (p) => num(p.net)) },
    receipts: { n: s.receipts.length, total: sum(s.receipts, (r) => num(r.amount)) }
  };
}

/** Einzahl oder Mehrzahl: pl(1, '1 Rechnung', '# Rechnungen') */
export const pl = (k: number, one: string, many: string) => (k === 1 ? one : many.replace('#', String(k)));

/** Hinweise für die Treuhand (stehen auch in der Übersicht) */
export function notes(s: Selection, t: Totals, d: Pick<TreuhandInput, 'expenses' | 'claims' | 'payslips' | 'receipts'>): string[] {
  const n: string[] = [];
  if (t.payments.unassigned) n.push(`${pl(t.payments.unassigned, '1 Zahlung ist', '# Zahlungen sind')} keiner Rechnung zugeordnet (${money(t.payments.unassignedSum)} CHF). Sie stehen in der Liste der Zahlungen, nicht im Journal.`);
  if (s.handPaid.length) {
    const part = s.handPaid.filter((i) => i.rest < i.total).length;
    n.push(`${pl(s.handPaid.length, '1 Rechnung wurde', '# Rechnungen wurden')} von Hand als bezahlt markiert, ohne erfasste Zahlung${part ? ` (${part === s.handPaid.length ? '' : `davon ${part} `}teilweise bezahlt: gebucht ist der Rest)` : ''}. Gebucht auf Bank, bitte mit dem Kontoauszug prüfen.`);
  }
  if (s.drafts) n.push(`${pl(s.drafts, '1 Rechnungsentwurf', '# Rechnungsentwürfe')} im Zeitraum ${s.drafts === 1 ? 'ist' : 'sind'} nicht enthalten (noch nicht versendet).`);
  if (t.expenses.noFile) n.push(`${pl(t.expenses.noFile, '1 Ausgabe hat', '# Ausgaben haben')} keinen Beleg.`);
  if (t.claims.noFile) n.push(`${pl(t.claims.noFile, '1 Spesenposition hat', '# Spesenpositionen haben')} keinen Beleg.`);
  if (t.payments.fees) n.push(`Mahngebühren von ${money(t.payments.fees)} CHF sind als übriger Ertrag gebucht (nicht MWST-pflichtig).`);
  if (d.expenses === null) n.push('Ausgaben sind nicht enthalten: kein Zugriff auf das Cockpit.');
  if (d.claims === null) n.push('Spesen sind nicht enthalten: kein Zugriff auf die Spesen.');
  if (d.payslips === null) n.push('Löhne sind nicht enthalten: keine Berechtigung für Löhne.');
  if (d.receipts === null) n.push('Fahrzeugbelege sind nicht enthalten: kein Zugriff auf die Fahrzeuge.');
  if (s.payslips.length) n.push('Löhne: gebucht sind Nettolohn und Abzüge der Mitarbeitenden. Die Arbeitgeberbeiträge folgen aus den Abrechnungen der Sozialversicherungen.');
  if (s.receipts.length) n.push('Fahrzeugbelege (Tankkarte, Tanken, Quittungen) sind als Liste und Belege dabei, aber nicht im Journal: Die Kosten kommen über die Ausgaben, die Tankkarten-Rechnung oder die Spesen.');
  n.push('Das Buchungsjournal ist ein Vorschlag aus Trick2 (Schweizer KMU-Kontenrahmen). Gegenkonto der Ausgaben ist «Kreditoren», Zahlungen und Spesen laufen über «Bank».');
  return n;
}

// ---------- CSV ----------
const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
/** CSV für Excel Schweiz: Semikolon, Zeilenende CRLF, UTF-8 mit BOM */
export const csv = (head: string[], rows: unknown[][]) => '﻿' + [head, ...rows].map((r) => r.map(esc).join(';')).join('\r\n') + '\r\n';

export function journalCsv(b: Booking[]) {
  return csv(['Datum', 'Beleg', 'Text', 'Soll', 'Haben', 'Betrag CHF', 'MWST', 'Quelle'], b.map((x) => [dmy(x.date), x.doc, x.text, x.debit, x.credit, money(x.amount), x.vat, x.source]));
}
export function invoicesCsv(l: TInvoice[]) {
  const st: Record<string, string> = { versendet: 'offen', bezahlt: 'bezahlt' };
  return csv(['Nummer', 'Datum', 'Fällig', 'Kunde', 'Titel', 'Netto', 'MWST-Satz', 'MWST', 'Total', 'Status', 'Bezahlt am', 'Beleg'],
    l.map((i) => [i.number, dmy(i.date), dmy(i.due_date), i.customer, i.title ?? '', money(i.total - i.vat), rateText(i.vat_rate), money(i.vat), money(i.total), st[i.status] ?? i.status, dmy(i.paid_at), `Belege/Rechnungen/${fileSafe(i.number)}.pdf`]));
}
export function paymentsCsv(s: Selection) {
  const rows: unknown[][] = s.payments.map((p) => [dmy(p.date), money(p.amount), p.invoice?.number ?? 'nicht zugeordnet', p.invoice?.customer ?? '', money(p.toDebitor), money(p.extra), p.source === 'camt' ? 'Bankdatei (camt)' : 'von Hand', p.debtor ?? '', p.reference ?? '', p.message ?? '']);
  for (const i of s.handPaid) rows.push([dmy(i.paid_at), money(i.rest), i.number, i.customer, money(i.rest), money(0), i.rest < i.total ? 'als bezahlt markiert (Rest ohne Zahlung)' : 'als bezahlt markiert (ohne Zahlung)', '', '', '']);
  rows.sort((a, b) => String(a[0]).split('.').reverse().join('').localeCompare(String(b[0]).split('.').reverse().join('')));
  return csv(['Datum', 'Betrag', 'Rechnung', 'Kunde', 'an Debitoren', 'Mahngebühren', 'Erfasst', 'Zahler', 'Referenz', 'Mitteilung'], rows);
}
export function openCsv(l: OpenItem[]) {
  return csv(['Nummer', 'Datum', 'Fällig', 'Kunde', 'Total', 'Mahngebühren', 'Bezahlt', 'Offen', 'Tage überfällig'],
    l.map((o) => [o.inv.number, dmy(o.inv.date), dmy(o.inv.due_date), o.inv.customer, money(o.inv.total), money(o.fees), money(o.paid), money(o.open), o.daysOver > 0 ? o.daysOver : '']));
}
export function expensesCsv(l: Selection['expenses'], acc: Accounts) {
  return csv(['Beleg', 'Datum', 'Kategorie', 'Konto', 'Lieferant', 'Text', 'Brutto', 'MWST-Satz', 'Vorsteuer', 'Netto', 'Belegdatei'],
    l.map((e) => { const v = vatPart(num(e.amount), num(e.vat_rate)); return [e.doc, dmy(e.date), EXPENSE_LABEL[e.category], acc[`exp_${e.category}`], e.supplier ?? '', e.text ?? '', money(num(e.amount)), rateText(num(e.vat_rate)), money(v), money(num(e.amount) - v), e.file_path ? fileName(e.doc, e.date, [EXPENSE_LABEL[e.category], e.supplier], e.file_name ?? e.file_path, 'Ausgaben') : 'kein Beleg']; }));
}
export function claimsCsv(l: Selection['claims'], acc: Accounts) {
  return csv(['Beleg', 'Datum', 'Person', 'Kategorie', 'Konto', 'Text', 'Kilometer', 'Betrag', 'MWST-Satz', 'Vorsteuer', 'Auszahlung', 'Gebucht am', 'Belegdatei'],
    l.map((c) => [c.doc, dmy(c.date), c.person, CLAIM_LABEL[c.category], acc[claimAccount(c.category)], c.text ?? '', c.km ?? '', money(num(c.amount)), rateText(num(c.vat_rate)), money(vatPart(num(c.amount), num(c.vat_rate))), c.payout === 'lohn' ? 'mit dem Lohn' : 'separat', dmy(c.bookDate), c.file_path ? fileName(c.doc, c.date, [c.person, CLAIM_LABEL[c.category]], c.file_name ?? c.file_path, 'Spesen') : (c.category === 'km' || c.category === 'pauschale' ? 'ohne Beleg (Kilometer, Pauschale)' : 'kein Beleg')]));
}
export function payslipsCsv(l: Selection['payslips']) {
  return csv(['Beleg', 'Lohnmonat', 'Person', 'Brutto', 'Abzüge', 'Spesen', 'Auszahlung', 'Abrechnung'],
    l.map((p) => { const sp = r2(p.lines.filter((x) => x.kind === 'spesen').reduce((x, y) => x + num(y.amount), 0)); return [p.doc, `${p.month.slice(5, 7)}.${p.month.slice(0, 4)}`, p.person, money(num(p.gross)), money(num(p.deductions)), money(sp), money(num(p.net)), payslipFile(p)]; }));
}
export function receiptsCsv(l: Selection['receipts']) {
  return csv(['Beleg', 'Datum', 'Fahrzeug', 'Person', 'Art', 'Kilometerstand', 'Betrag', 'Notiz', 'Belegdatei'],
    l.map((r) => [r.doc, dmy(r.date), r.plate, r.person, RECEIPT_LABEL[r.kind], r.km, r.amount == null ? '' : money(num(r.amount)), r.note ?? '', fileName(r.doc, r.date, [r.plate, RECEIPT_LABEL[r.kind]], r.file_name ?? r.file_path, 'Fahrzeuge')]));
}
export function vatCsv(v: VatSummary) {
  const rows: unknown[][] = [];
  for (const r of v.sales) rows.push(['Umsatz', rateText(r.rate), money(r.base), money(r.tax)]);
  if (v.salesFree) rows.push(['Umsatz ohne MWST', '', money(v.salesFree), money(0)]);
  for (const r of v.input) rows.push(['Vorsteuer', rateText(r.rate), money(r.base), money(r.tax)]);
  rows.push(['Steuer abzüglich Vorsteuer', '', '', money(v.due)]);
  return csv(['Art', 'Satz', 'Betrag netto', 'Steuer'], rows);
}

// ---------- Dateinamen im ZIP ----------
/** Für Dateinamen: nur Buchstaben, Ziffern, Punkt und Bindestrich (ä → ae), damit jedes Programm das ZIP richtig entpackt */
const UML: Record<string, string> = { ä: 'ae', Ä: 'Ae', ö: 'oe', Ö: 'Oe', ü: 'ue', Ü: 'Ue' };
export const fileSafe = (s: string) => s.replace(/[äÄöÖüÜ]/g, (c) => UML[c] ?? c).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^A-Za-z0-9.]+/g, '-').replace(/-+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 60) || 'Beleg';
const extOf = (name: string) => { const m = /\.([A-Za-z0-9]{1,5})$/.exec(name); return m ? m[1].toLowerCase() : 'jpg'; };
/** Belege/Ausgaben/A-001_2026-11-03_Miete-und-Nebenkosten_Muster-AG.pdf */
export function fileName(doc: string, date: string, parts: (string | null | undefined)[], original: string, folder: string) {
  return `Belege/${folder}/${[doc, date.slice(0, 10), ...parts.filter(Boolean).map((x) => fileSafe(String(x)))].join('_')}.${extOf(original)}`;
}
export const payslipFile = (p: { doc: string; month: string; person: string }) => `Belege/Loehne/${p.doc}_Lohnabrechnung-${p.month.slice(0, 7)}_${fileSafe(p.person)}.pdf`;
export const invoiceFile = (i: { number: string }) => `Belege/Rechnungen/${fileSafe(i.number)}.pdf`;

// ---------- Zeiträume ----------
export type PeriodKind = 'monat' | 'quartal' | 'jahr' | 'frei';
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
export const monthName = (m: number) => MONTHS[m - 1] ?? '';
/** Monat 1–12, Quartal 1–4 */
export function periodRange(kind: Exclude<PeriodKind, 'frei'>, year: number, n: number): { from: string; to: string; label: string } {
  const pad = (x: number) => String(x).padStart(2, '0');
  if (kind === 'monat') return { from: `${year}-${pad(n)}-01`, to: monthEnd(`${year}-${pad(n)}-01`), label: `${monthName(n)} ${year}` };
  if (kind === 'quartal') { const m = (n - 1) * 3 + 1; return { from: `${year}-${pad(m)}-01`, to: monthEnd(`${year}-${pad(m + 2)}-01`), label: `${n}. Quartal ${year}` }; }
  return { from: `${year}-01-01`, to: `${year}-12-31`, label: `Jahr ${year}` };
}
/** Letztes abgeschlossenes Quartal (die übliche MWST-Periode) */
export function lastQuarter(today: string) {
  const y = Number(today.slice(0, 4)), q = Math.floor((Number(today.slice(5, 7)) - 1) / 3) + 1;
  return q === 1 ? { year: y - 1, q: 4 } : { year: y, q: q - 1 };
}
export const periodLabel = (from: string, to: string) => `${dmy(from)} bis ${dmy(to)}`;
