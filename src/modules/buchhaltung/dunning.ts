// Mahnwesen: Stufen, Fristen, Gebühren und offener Betrag einer Rechnung.
// Stufe 1 = Zahlungserinnerung (freundlich, ohne Gebühr), Stufe 2 = 1. Mahnung, Stufe 3 = 2. und letzte Mahnung
// (mit Hinweis auf die Betreibung). Danach schlägt Trick2 «Betreibung prüfen» vor, betreibt aber nie selbst.
// Regeln in supabase/migrations/0016_mahnwesen.sql.

export type DunLevel = 0 | 1 | 2 | 3;
export const DUN_LABEL: Record<DunLevel, string> = { 0: 'Keine', 1: 'Zahlungserinnerung', 2: '1. Mahnung', 3: '2. Mahnung' };
export const DUN_SHORT: Record<DunLevel, string> = { 0: '–', 1: 'Erinnerung', 2: '1. Mahnung', 3: '2. Mahnung' };

export interface DunSettings { dun_days: number; dun_terms: number; dun_fee1: number; dun_fee2: number; dun_fee3: number }
/** Üblich in der Schweiz: Erinnerung einige Tage nach Fälligkeit ohne Gebühr, Mahnungen mit 10 Tagen Frist und Gebühr */
export const DUN_DEFAULT: DunSettings = { dun_days: 5, dun_terms: 10, dun_fee1: 0, dun_fee2: 20, dun_fee3: 30 };
export const dunSettings = (s: Partial<Record<keyof DunSettings, unknown>> | null | undefined): DunSettings => {
  const n = (v: unknown, d: number) => (v == null || v === '' || !Number.isFinite(Number(v)) ? d : Number(v));
  return { dun_days: n(s?.dun_days, 5), dun_terms: n(s?.dun_terms, 10), dun_fee1: n(s?.dun_fee1, 0), dun_fee2: n(s?.dun_fee2, 20), dun_fee3: n(s?.dun_fee3, 30) };
};
export const feeFor = (level: DunLevel, s: DunSettings) => (level === 1 ? s.dun_fee1 : level === 2 ? s.dun_fee2 : level === 3 ? s.dun_fee3 : 0);

const D = (s: string) => Date.parse(s.slice(0, 10) + 'T00:00:00Z');
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
export const addDays = (s: string, n: number) => iso(D(s) + n * 864e5);
/** Tage seit der Fälligkeit (negativ: noch nicht fällig) */
export const daysOver = (due: string | null | undefined, today: string) => (due ? Math.round((D(today) - D(due)) / 864e5) : 0);

export interface DunInvoice { kind: string; status: string; due_date: string | null; dunning_level?: number | null; dunning_due?: string | null }
export type NextStep = { level: 1 | 2 | 3; since: string } | { level: 'betreibung'; since: string } | null;
/**
 * Nächster Schritt einer Rechnung am Tag «today»: Erinnerung, sobald die Fälligkeit plus «dun_days» vorbei ist;
 * jede weitere Stufe, sobald die Frist der letzten vorbei ist. Nach der 2. Mahnung: Betreibung prüfen.
 */
export function nextStep(i: DunInvoice, today: string, s: DunSettings): NextStep {
  if (i.kind !== 'rechnung' || i.status !== 'versendet' || !i.due_date) return null;
  const lvl = Math.max(0, Math.min(3, Number(i.dunning_level ?? 0))) as DunLevel;
  if (lvl === 0) {
    const since = addDays(i.due_date, s.dun_days);
    return today > since ? { level: 1, since } : null;
  }
  const since = (i.dunning_due ?? i.due_date).slice(0, 10);
  if (today <= since) return null;
  return lvl === 3 ? { level: 'betreibung', since } : { level: (lvl + 1) as 2 | 3, since };
}
/** Neue Zahlungsfrist einer Mahnung: heute + «dun_terms» Tage */
export const newDue = (today: string, s: DunSettings) => addDays(today, Math.max(1, Math.round(s.dun_terms)));

/** Text im PDF und in der E-Mail, je nach Stufe */
export function dunText(level: 1 | 2 | 3, o: { number: string; date: string; due: string; newDue: string; open: number; fees: number; chf: (n: number) => string; ch: (s: string) => string }) {
  const fee = o.fees > 0 ? ` Für den Aufwand verrechnen wir ${o.chf(o.fees)} Mahngebühren.` : '';
  if (level === 1) return `Unsere Rechnung ${o.number} vom ${o.ch(o.date)} war am ${o.ch(o.due)} fällig. Vielleicht ist sie untergegangen. Bitte überweisen Sie den offenen Betrag von ${o.chf(o.open)} bis ${o.ch(o.newDue)}.${fee} Falls Sie bereits bezahlt haben, betrachten Sie dieses Schreiben als gegenstandslos.`;
  if (level === 2) return `Trotz unserer Zahlungserinnerung ist die Rechnung ${o.number} vom ${o.ch(o.date)} noch nicht bezahlt. Bitte überweisen Sie den offenen Betrag von ${o.chf(o.open)} bis spätestens ${o.ch(o.newDue)}.${fee} Falls Sie bereits bezahlt haben, betrachten Sie dieses Schreiben als gegenstandslos.`;
  return `Leider haben wir trotz Erinnerung und Mahnung noch keine Zahlung für die Rechnung ${o.number} vom ${o.ch(o.date)} erhalten. Wir bitten Sie letztmals, den offenen Betrag von ${o.chf(o.open)} bis ${o.ch(o.newDue)} zu überweisen.${fee} Erhalten wir bis dahin keine Zahlung, leiten wir ohne weitere Mitteilung die Betreibung ein.`;
}

// ---------- Offener Betrag und nächste Mahnung einer Rechnung ----------
const r2 = (n: number) => Math.round(n * 100) / 100;
/** Summe der Mahngebühren (alle Stufen) */
export const feesOf = (ds: { fee: number | string }[]) => r2(ds.reduce((a, d) => a + Number(d.fee), 0));
/** Summe der Zahlungen */
export const paidOf = (ps: { amount: number | string }[]) => r2(ps.reduce((a, p) => a + Number(p.amount), 0));
/** Offen: Total mit MWST + Mahngebühren − Zahlungen */
export const openOf = (total: number, fees: number, paid: number) => r2(total + fees - paid);

export interface PendingDunning { level: 1 | 2 | 3; date: string; due: string; fee: number }
/**
 * Nächste Stufe, die sich jetzt von Hand erstellen lässt: versendete, überfällige Rechnung unter der 2. Mahnung.
 * Unabhängig vom Zeitplan (nextStep); läuft die Frist der letzten Stufe noch, fragt die App vorher nach.
 */
export function pendingDunning(i: DunInvoice, today: string, s: DunSettings): PendingDunning | null {
  if (i.kind !== 'rechnung' || i.status !== 'versendet' || !i.due_date || i.due_date >= today) return null;
  const lvl = Math.max(0, Math.min(3, Number(i.dunning_level ?? 0)));
  if (lvl >= 3) return null;
  const level = (lvl + 1) as 1 | 2 | 3;
  return { level, date: today, due: newDue(today, s), fee: feeFor(level, s) };
}
/** Läuft die Frist der letzten Erinnerung oder Mahnung noch (bis und mit heute)? */
export const deadlineRunning = (i: DunInvoice, today: string) => Number(i.dunning_level ?? 0) > 0 && !!i.dunning_due && i.dunning_due >= today;
