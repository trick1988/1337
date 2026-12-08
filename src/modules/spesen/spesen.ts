// Modul «Spesen»: Kategorien, Reglement, Hinweise (Höchstbetrag, Beleg, doppelt), Lohnzeilen, Auswertung, Lohnausweis und CSV.
// Reine Rechenlogik ohne Bildschirm (getestet in tests/spesen.test.mjs). Regeln in der Datenbank: supabase/migrations/0017_spesen.sql.
import type { ClaimCategory, ClaimStatus, CompanySettings, ExpenseClaim, FlatAllowance, PayLine } from '../../lib/data';
import { chf } from '../../lib/format';

const r2 = (n: number) => Math.round(n * 100 + Number.EPSILON * 100) / 100;
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

/** Ziffern im Lohnausweis: 13.1.1 Reise, Verpflegung, Übernachtung · 13.1.2 übrige effektive Spesen · 13.2.3 übrige Pauschalspesen */
export type Ziffer = '13.1.1' | '13.1.2' | '13.2.3';
export interface CatDef { key: ClaimCategory; label: string; vat: number; hint: string; ziffer: Ziffer }
export const CATS: CatDef[] = [
  { key: 'verpflegung', label: 'Verpflegung', vat: 8.1, hint: 'Mittag- oder Abendessen unterwegs', ziffer: '13.1.1' },
  { key: 'uebernachtung', label: 'Übernachtung', vat: 3.8, hint: 'Hotel, auswärtige Einsätze', ziffer: '13.1.1' },
  { key: 'oev', label: 'Bahn / ÖV', vat: 8.1, hint: 'Billett, Tageskarte', ziffer: '13.1.1' },
  { key: 'parkieren', label: 'Parkgebühr', vat: 8.1, hint: 'Parkhaus, Parkuhr', ziffer: '13.1.1' },
  { key: 'km', label: 'Kilometer Privatauto', vat: 0, hint: 'Fahrten mit dem eigenen Auto', ziffer: '13.1.1' },
  { key: 'material', label: 'Kleinmaterial', vat: 8.1, hint: 'Im Laden selbst bezahlt', ziffer: '13.1.2' },
  { key: 'telefon', label: 'Telefon', vat: 8.1, hint: 'Geschäftsanteil Handy', ziffer: '13.1.2' },
  { key: 'uebriges', label: 'Übriges', vat: 8.1, hint: 'Alles andere', ziffer: '13.1.2' },
  { key: 'pauschale', label: 'Pauschale', vat: 0, hint: 'Fester Betrag aus dem Spesenreglement', ziffer: '13.2.3' }
];
/** Kategorien mit Beleg (ohne Kilometer und Pauschalen) */
export const RECEIPT_CATS = CATS.filter((c) => c.key !== 'km' && c.key !== 'pauschale');
export const catLabel = (k: string) => CATS.find((c) => c.key === k)?.label ?? k;
export const defaultVat = (k: ClaimCategory) => CATS.find((c) => c.key === k)?.vat ?? 8.1;
export const VAT_RATES = [8.1, 3.8, 2.6, 0];
export const STATUS: Record<ClaimStatus, [string, string]> = {
  offen: ['Offen', 'amber'], genehmigt: ['Genehmigt', 'blue'], abgelehnt: ['Abgelehnt', 'red'], ausbezahlt: ['Ausbezahlt', 'green']
};

// ---------- Reglement ----------
export interface Rules { kmRate: number; receiptMin: number | null; limits: Partial<Record<ClaimCategory, number>>; flats: FlatAllowance[] }
export const RULES_DEFAULT: Rules = { kmRate: 0.7, receiptMin: 0, limits: {}, flats: [] };
/** Reglement der Firma (Standard: Fr. 0.70 pro km, Beleg immer, keine Höchstbeträge, keine Pauschalen) */
export function rulesOf(cs?: Partial<CompanySettings> | null): Rules {
  if (!cs) return { ...RULES_DEFAULT };
  const limits: Rules['limits'] = {};
  for (const [k, v] of Object.entries(cs.exp_limits ?? {})) if (RECEIPT_CATS.some((c) => c.key === k) && v != null && Number.isFinite(Number(v))) limits[k as ClaimCategory] = Number(v);
  return {
    kmRate: cs.km_rate != null && Number.isFinite(Number(cs.km_rate)) ? Number(cs.km_rate) : RULES_DEFAULT.kmRate,
    receiptMin: cs.exp_receipt_min === undefined ? 0 : cs.exp_receipt_min === null ? null : num(cs.exp_receipt_min),
    limits,
    flats: Array.isArray(cs.exp_flats) ? cs.exp_flats.filter((f) => f && typeof f.label === 'string').map((f) => ({ label: f.label, amount: num(f.amount) })) : []
  };
}
/** Kilometer × Ansatz, auf Rappen gerundet (wie die Datenbank) */
export const kmAmount = (km: number, rate: number) => r2(num(km) * num(rate));
/** Braucht diese Spese einen Beleg? */
export const needsReceipt = (cat: ClaimCategory, amount: number, r: Rules) => cat !== 'km' && cat !== 'pauschale' && r.receiptMin != null && num(amount) > r.receiptMin;
/** Text zur Belegpflicht für das Reglement und das Formular */
export const receiptRule = (r: Rules) => r.receiptMin == null ? 'Beleg freiwillig' : r.receiptMin === 0 ? 'Beleg immer Pflicht' : `Beleg Pflicht über ${chf(r.receiptMin)}`;

// ---------- Hinweise ----------
type ClaimLike = Pick<ExpenseClaim, 'id' | 'profile_id' | 'date' | 'category' | 'amount' | 'status' | 'file_path'>;
/** Gleiche Person, gleicher Tag, gleiche Kategorie, gleicher Betrag (abgelehnte zählen nicht) */
export const dupesOf = (c: ClaimLike, list: ClaimLike[]) =>
  list.filter((o) => o.id !== c.id && o.profile_id === c.profile_id && o.date === c.date && o.category === c.category && Math.abs(num(o.amount) - num(c.amount)) < 0.005 && o.status !== 'abgelehnt');
export interface Warn { key: 'limit' | 'beleg' | 'doppelt'; text: string }
/** Hinweise nach Reglement: über dem Höchstbetrag, ohne Beleg, vielleicht doppelt erfasst. Sie blockieren nicht. */
export function warnings(c: ClaimLike, r: Rules, list: ClaimLike[] = []): Warn[] {
  const out: Warn[] = [];
  const lim = r.limits[c.category];
  if (lim != null && num(c.amount) > lim) out.push({ key: 'limit', text: `Über dem Höchstbetrag von ${chf(lim)}` });
  if (needsReceipt(c.category, c.amount, r) && !c.file_path) out.push({ key: 'beleg', text: 'Ohne Beleg' });
  if (dupesOf(c, list).length) out.push({ key: 'doppelt', text: 'Vielleicht doppelt (gleicher Tag und Betrag)' });
  return out;
}

// ---------- Lohnabrechnung ----------
const lastDayOf = (m: string) => { const [y, mo] = m.split('-').map(Number); return `${m}-${String(new Date(y, mo, 0).getDate()).padStart(2, '0')}`; };
const dec = (v: number) => (Math.round(v * 10) / 10).toLocaleString('de-CH', { maximumFractionDigits: 1 });
/**
 * Spesen für die Lohnabrechnung des Monats «JJJJ-MM»: genehmigte Spesen der Person bis Ende des Monats, die nicht separat
 * ausbezahlt wurden und in keiner anderen Abrechnung stehen. Die Datenbank prüft dasselbe (payslip_claims_fix).
 */
export function claimsForSlip(claims: ExpenseClaim[], profileId: string, month: string, slipId?: string | null) {
  const end = lastDayOf(month);
  return claims.filter((c) => c.profile_id === profileId && c.date <= end && c.payout !== 'separat'
    && (c.status === 'genehmigt' || (c.status === 'ausbezahlt' && !!slipId && c.payslip_id === slipId))
    && (!c.payslip_id || c.payslip_id === slipId));
}
/** Eine Lohnzeile pro Kategorie (ohne AHV-Abzüge), mit den Spesen in «claims» */
export function claimLines(claims: ExpenseClaim[]): PayLine[] {
  const out: PayLine[] = [];
  for (const cat of CATS) {
    const l = claims.filter((c) => c.category === cat.key).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    if (!l.length) continue;
    const amount = r2(l.reduce((s, c) => s + num(c.amount), 0)), ids = l.map((c) => c.id);
    if (cat.key === 'km') {
      const km = Math.round(l.reduce((s, c) => s + num(c.km), 0) * 10) / 10, rates = [...new Set(l.map((c) => num(c.km_rate)))];
      out.push({ text: `Kilometer Privatauto (${dec(km)} km)`, kind: 'spesen', ...(rates.length === 1 ? { base: km, unit: 'km', rate: rates[0] } : {}), amount, auto: true, claims: ids });
    } else if (cat.key === 'pauschale') {
      out.push({ text: l.length === 1 ? `Pauschale ${l[0].text ?? ''}`.trim() : `Pauschalen (${l.length})`, kind: 'spesen', amount, auto: true, claims: ids });
    } else {
      out.push({ text: `Spesen ${cat.label}${l.length > 1 ? ` (${l.length} Belege)` : ''}`, kind: 'spesen', amount, auto: true, claims: ids });
    }
  }
  return out;
}

// ---------- Auswertung ----------
/** Zählen für Auswertung und Kosten: genehmigt und ausbezahlt (offene getrennt, abgelehnte nie) */
export const counts = (c: Pick<ExpenseClaim, 'status'>) => c.status === 'genehmigt' || c.status === 'ausbezahlt';
export interface PersonSum { profile_id: string; total: number; open: number; months: number[]; cats: Partial<Record<ClaimCategory, number>>; km: number }
/** Summen pro Person (Monate Januar–Dezember und Kategorien) im Jahr, nach Datum der Spesen */
export function yearSummary(claims: ExpenseClaim[], year: number) {
  const y = String(year), per = new Map<string, PersonSum>();
  const cats: Partial<Record<ClaimCategory, number>> = {};
  const months = Array<number>(12).fill(0);
  let total = 0, open = 0;
  for (const c of claims) {
    if (c.date.slice(0, 4) !== y || c.status === 'abgelehnt') continue;
    const p = per.get(c.profile_id) ?? { profile_id: c.profile_id, total: 0, open: 0, months: Array<number>(12).fill(0), cats: {}, km: 0 };
    const a = num(c.amount);
    if (c.status === 'offen') { p.open = r2(p.open + a); open = r2(open + a); }
    else {
      const m = Number(c.date.slice(5, 7)) - 1;
      p.total = r2(p.total + a); p.months[m] = r2(p.months[m] + a); p.cats[c.category] = r2((p.cats[c.category] ?? 0) + a);
      if (c.category === 'km') p.km = Math.round((p.km + num(c.km)) * 10) / 10;
      total = r2(total + a); months[m] = r2(months[m] + a); cats[c.category] = r2((cats[c.category] ?? 0) + a);
    }
    per.set(c.profile_id, p);
  }
  return { people: [...per.values()], cats, months, total, open };
}
/** Vorsteuer im Betrag (MWST, die sich die Firma zurückholt) */
export const vatOf = (c: Pick<ExpenseClaim, 'amount' | 'vat_rate'>) => r2(num(c.amount) - num(c.amount) / (1 + num(c.vat_rate) / 100));
/**
 * Hilfe für den Lohnausweis (Ziffer 13): im Jahr ausbezahlte Spesen einer Person nach Ziffer.
 * Ob und wie sie anzugeben sind, hängt vom Spesenreglement ab (z. B. genehmigtes Reglement) – bitte mit dem Treuhand prüfen.
 */
export function lohnausweis(claims: ExpenseClaim[], profileId: string, year: number): Record<Ziffer, number> {
  const out: Record<Ziffer, number> = { '13.1.1': 0, '13.1.2': 0, '13.2.3': 0 };
  for (const c of claims) {
    if (c.profile_id !== profileId || c.status !== 'ausbezahlt' || String(c.paid_at ?? '').slice(0, 4) !== String(year)) continue;
    const z = CATS.find((k) => k.key === c.category)?.ziffer ?? '13.1.2';
    out[z] = r2(out[z] + num(c.amount));
  }
  return out;
}

// ---------- CSV ----------
const cell = (v: unknown) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;   // keine Formeln beim Öffnen in Excel
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const amt = (n: number) => num(n).toFixed(2);
const dmy = (iso: string | null | undefined) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '');
/** Spesen als CSV (Semikolon, für Excel und Treuhand) */
export function claimsCsv(claims: ExpenseClaim[], name: (id: string) => string) {
  const head = ['Datum', 'Person', 'Kategorie', 'Beschreibung', 'Kilometer', 'Betrag', 'MWST %', 'Vorsteuer', 'Status', 'Auszahlung', 'Ausbezahlt am', 'Beleg'];
  const rows = [...claims].sort((a, b) => a.date.localeCompare(b.date) || name(a.profile_id).localeCompare(name(b.profile_id), 'de')).map((c) => [
    dmy(c.date), name(c.profile_id), catLabel(c.category), c.text ?? '', c.km != null ? String(c.km) : '', amt(c.amount), String(num(c.vat_rate)), amt(vatOf(c)),
    STATUS[c.status][0], c.payout === 'lohn' ? 'mit dem Lohn' : c.payout === 'separat' ? 'separat' : '', dmy(c.paid_at), c.file_name ?? (c.file_path ? 'ja' : '')
  ]);
  return '﻿' + [head, ...rows].map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n';
}
