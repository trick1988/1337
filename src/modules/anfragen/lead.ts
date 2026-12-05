// Modul «Anfragen»: Stufen, Kennzahlen, Auswertung (Kosten pro Anfrage, ROI), Reihenfolge auf dem Brett, Link-Name
import type { AdCost, AdSource, Lead, LeadForm, LeadStatus } from '../../lib/data';
import { SOURCE_LABEL, type Source } from '../../anfrage/source';

export const STAGES: { key: LeadStatus; label: string; pill: string }[] = [
  { key: 'neu', label: 'Neu', pill: 'blue' },
  { key: 'kontaktiert', label: 'Kontaktiert', pill: 'blue' },
  { key: 'besichtigung', label: 'Besichtigung', pill: 'amber' },
  { key: 'offerte', label: 'Offerte gesendet', pill: 'amber' },
  { key: 'gewonnen', label: 'Gewonnen', pill: 'green' },
  { key: 'verloren', label: 'Verloren', pill: '' }
];
export const stage = (s: LeadStatus) => STAGES.find((x) => x.key === s) ?? STAGES[0];
export const OPEN: LeadStatus[] = ['kontaktiert', 'besichtigung', 'offerte'];
/** Schnelle Gründe für «Verloren» */
export const LOST_REASONS = ['Zu teuer', 'Keine Antwort', 'Anderer Anbieter', 'Selbst erledigt', 'Nicht unser Gebiet'];
/** Kanäle mit Werbekosten */
export const AD_SOURCES: AdSource[] = ['google_ads', 'facebook', 'instagram', 'verzeichnis', 'andere'];
export const AD_LABEL: Record<AdSource, string> = { google_ads: 'Google Ads', facebook: 'Facebook', instagram: 'Instagram', verzeichnis: 'local.ch / search.ch', andere: 'Andere Werbung' };
export const sourceLabel = (s: string) => SOURCE_LABEL[s as Source] ?? s;
/** Bezahlte Quellen erscheinen gelb (wie im Entwurf), die übrigen blau */
export const sourcePill = (s: string) => (s === 'google_ads' || s === 'facebook' || s === 'instagram' || s === 'verzeichnis' ? 'amber' : 'blue');

/** Probleme zur Auswahl für ein neues Formular (nach Branche) */
export function defaultProblems(branch: string | null | undefined): string[] {
  if (/schädling|kammerj|pest|desinsekt/i.test(branch ?? '')) return ['Wespen / Hornissen', 'Mäuse / Ratten', 'Schaben', 'Bettwanzen', 'Ameisen', 'Tauben', 'Monitoring-Vertrag'];
  return ['Beratung', 'Offerte', 'Reparatur', 'Wartung'];
}

/** Vorschlag für den Link-Name aus dem Firmennamen: «Verminex Pest Control GmbH» → «verminex-pest-control» */
export function slugFrom(name: string): string {
  const map: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' };
  const s = name.toLowerCase().replace(/[äöüß]/g, (c) => map[c]).normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\b(ag|gmbh|sa|sarl|sàrl|kg|co|inc|ltd|klg|genossenschaft)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/-{2,}/g, '-');
  const cut = s.slice(0, 40).replace(/-+$/, '');
  return cut.length >= 3 ? cut : (cut + '-anfrage').replace(/^-/, '');
}
export const validSlug = (s: string) => /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(s) && !s.includes('--');

/** Name, wie er auf Karte und Liste steht: Firma (falls angegeben), sonst Person */
export const who = (l: Pick<Lead, 'name' | 'org'>) => l.org?.trim() || l.name;
/** «Wespen / Hornissen · Erika Muster, Winterthur» */
export const headline = (l: Lead) => [l.problem || 'Anfrage', [who(l), l.city].filter(Boolean).join(', ')].join(' · ');

/** Betrag der Anfrage: «ca.», solange weder Offerte noch Auftrag ihn festlegen */
export function valueText(l: Pick<Lead, 'value' | 'invoice_id' | 'status'>, chf: (n: number) => string): string {
  if (l.value == null) return '';
  return (l.invoice_id || l.status === 'gewonnen' ? '' : 'ca. ') + chf(Number(l.value));
}

/** «vor 4 Min.», «vor 2 Std.», «gestern», sonst Datum */
export function ago(iso: string, now = Date.now()): string {
  const d = new Date(iso), m = Math.round((now - d.getTime()) / 60000);
  if (m < 1) return 'gerade eben';
  if (m < 60) return `vor ${m} Min.`;
  if (m < 60 * 12) return `vor ${Math.round(m / 60)} Std.`;
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(new Date(now)) - day(d)) / 864e5);
  if (days === 0) return 'heute';
  if (days === 1) return 'gestern';
  if (days < 7) return `vor ${days} Tagen`;
  return `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear() !== new Date(now).getFullYear() ? d.getFullYear() : ''}`;
}

// ---------- Brett: Reihenfolge in einer Spalte ----------
/** Reihenfolge in einer Spalte: eigene Reihenfolge, sonst neueste zuerst */
export const byBoard = (a: Lead, b: Lead) => a.sort - b.sort || b.created_at.localeCompare(a.created_at);
/** Neue Anfragen erscheinen zuoberst */
export const topSort = (now = Date.now()) => -Math.round(now / 1000);
/** Reihenfolge-Wert für «zwischen» zwei Karten (index = Position in der Spalte ohne die gezogene Karte) */
export function sortAt(col: Lead[], index: number, now = Date.now()): number {
  if (!col.length) return topSort(now);
  if (index <= 0) return col[0].sort - 1000;
  if (index >= col.length) return col[col.length - 1].sort + 1000;
  const a = col[index - 1].sort, b = col[index].sort;
  return a === b ? a : (a + b) / 2;
}
/** Muss die Spalte neu nummeriert werden (gleiche Werte, Ablage dazwischen nicht möglich)? */
export function needsRenumber(col: Lead[], index: number): boolean {
  if (index <= 0 || index >= col.length) return false;
  return col[index - 1].sort === col[index].sort;
}

// ---------- Kennzahlen ----------
export const monthKey = (iso: string) => iso.slice(0, 7);
export const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
export const MONTHS_SHORT = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
/** Lokales Datum (JJJJ-MM-TT) eines Zeitpunkts */
export const localDay = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export function kpis(leads: Lead[], today: string) {
  const m = monthKey(today);
  const created = leads.filter((l) => monthKey(localDay(l.created_at)) === m);
  return {
    neu: leads.filter((l) => l.status === 'neu').length,
    open: leads.filter((l) => OPEN.includes(l.status)).length,
    monthLabel: MONTHS[Number(m.slice(5)) - 1],
    wonOf: [created.filter((l) => l.status === 'gewonnen').length, created.length] as [number, number],
    offers: leads.filter((l) => l.status === 'offerte').reduce((s, l) => s + Number(l.value ?? 0), 0)
  };
}

// ---------- Auswertung ----------
export type PeriodKind = 'vormonat' | 'monat' | 'quartal' | 'jahr';
export interface Period { from: string; to: string; label: string; months: string[] }
const ym = (y: number, m: number) => { const d = new Date(y, m, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
/** Zeitraum (Monate JJJJ-MM) zum heutigen Datum */
export function period(kind: PeriodKind, today: string): Period {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)) - 1;
  let first = m, n = 1, label = '';
  if (kind === 'vormonat') { first = m - 1; label = MONTHS[(m + 11) % 12] + (m === 0 ? ` ${y - 1}` : ''); }
  else if (kind === 'monat') label = `${MONTHS[m]} ${y}`;
  else if (kind === 'quartal') { first = m - (m % 3); n = 3; label = `${Math.floor(m / 3) + 1}. Quartal ${y}`; }
  else { first = 0; n = 12; label = `Jahr ${y}`; }
  const months = Array.from({ length: n }, (_, i) => ym(y, first + i));
  return { from: months[0], to: months[months.length - 1], label, months };
}

export interface SourceRow { source: string; cost: number; count: number; won: number; revenue: number; perLead: number | null; roi: number | null }
/**
 * Pro Quelle: Werbekosten im Zeitraum, Anfragen aus dem Zeitraum, davon gewonnen, Umsatz der gewonnenen,
 * Kosten pro Anfrage und ROI (Umsatz ÷ Werbekosten: 9.6 × = aus 1 Franken Werbung 9.60 Franken Umsatz).
 */
export function sourceStats(leads: Lead[], costs: AdCost[], p: Pick<Period, 'months'>): { rows: SourceRow[]; total: SourceRow } {
  const inP = (k: string) => p.months.includes(k);
  const map = new Map<string, SourceRow>();
  const row = (s: string) => {
    let r = map.get(s);
    if (!r) { r = { source: s, cost: 0, count: 0, won: 0, revenue: 0, perLead: null, roi: null }; map.set(s, r); }
    return r;
  };
  for (const c of costs) if (inP(c.month.slice(0, 7))) row(c.source).cost += Number(c.amount);
  for (const l of leads) {
    if (!inP(monthKey(localDay(l.created_at)))) continue;
    const r = row(l.source);
    r.count++;
    if (l.status === 'gewonnen') { r.won++; r.revenue += Number(l.value ?? 0); }
  }
  const fin = (r: SourceRow): SourceRow => ({
    ...r, cost: round2(r.cost), revenue: round2(r.revenue),
    perLead: r.cost > 0 && r.count > 0 ? round2(r.cost / r.count) : null,
    roi: r.cost > 0 ? Math.round((r.revenue / r.cost) * 10) / 10 : null
  });
  const rows = [...map.values()].map(fin).sort((a, b) => b.cost - a.cost || b.count - a.count || a.source.localeCompare(b.source));
  const t = rows.reduce((s, r) => ({ ...s, cost: s.cost + r.cost, count: s.count + r.count, won: s.won + r.won, revenue: s.revenue + r.revenue }),
    { source: 'total', cost: 0, count: 0, won: 0, revenue: 0, perLead: null, roi: null } as SourceRow);
  // Kosten pro Anfrage (Werbung): nur Anfragen aus Kanälen mit Werbekosten
  const paidCount = rows.filter((r) => r.cost > 0).reduce((s, r) => s + r.count, 0);
  const total = fin(t);
  total.perLead = t.cost > 0 && paidCount > 0 ? round2(t.cost / paidCount) : null;
  return { rows, total };
}
const round2 = (n: number) => Math.round(n * 100) / 100;
/** Gewinnquote: gewonnen ÷ entschieden (gewonnen + verloren) */
export function winRate(leads: Lead[], months: string[]): number | null {
  const d = leads.filter((l) => months.includes(monthKey(localDay(l.created_at))) && (l.status === 'gewonnen' || l.status === 'verloren'));
  return d.length ? Math.round((d.filter((l) => l.status === 'gewonnen').length / d.length) * 100) : null;
}
/** Anfragen pro Monat (die letzten n Monate bis heute) */
export function perMonth(leads: Lead[], today: string, n = 6): { key: string; label: string; count: number }[] {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)) - 1;
  return Array.from({ length: n }, (_, i) => {
    const k = ym(y, m - (n - 1 - i));
    return { key: k, label: MONTHS_SHORT[Number(k.slice(5)) - 1], count: leads.filter((l) => monthKey(localDay(l.created_at)) === k).length };
  });
}

/** Formular, wie es Kundinnen und Kunden sehen (für die Vorschau) */
export function publicView(f: Pick<LeadForm, 'title' | 'intro' | 'problems' | 'privacy_url' | 'confirm_customer'>, company: string, logo: string | null, phone: string | null, website: string | null) {
  return { company, logo, title: f.title, intro: f.intro, problems: f.problems, privacy_url: f.privacy_url, phone, website, confirm: f.confirm_customer };
}

/** Textbaustein für die Datenschutzerklärung auf der eigenen Website */
export function privacyText(company: string): string {
  return `Anfrageformular
Wenn Sie uns über das Anfrageformular kontaktieren, bearbeiten wir Ihre Angaben (Name, Telefon, E-Mail, Adresse des Einsatzorts, Beschreibung und Fotos), um Ihre Anfrage zu beantworten, einen Termin oder eine Offerte zu vereinbaren und für allfällige Rückfragen. Die Angaben werden nicht an Dritte weitergegeben und gelöscht, sobald sie für die Bearbeitung und die gesetzlichen Aufbewahrungspflichten nicht mehr nötig sind.

Das Formular wird von Trick2 bereitgestellt, der Software, mit der ${company} Aufträge plant. Die Daten werden verschlüsselt übertragen und beim Hosting-Anbieter Supabase in einem Rechenzentrum in Zürich gespeichert.

Damit wir wissen, wie Sie auf uns aufmerksam geworden sind (z. B. über eine Anzeige oder eine Suchmaschine), merkt sich Ihr Browser diese Angabe bis zu 30 Tage im lokalen Speicher dieser Website. Es werden dafür keine Cookies gesetzt und keine Daten an Werbenetzwerke gesendet.`;
}
