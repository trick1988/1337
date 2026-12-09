// Biozid-Nachweis (0027_biozid.sql): Auswahl nach Zeitraum und Kunde, Summen pro Mittel, Stand der Fachbewilligungen und CSV.
// Ohne Abhängigkeiten zur Laufzeit (nur Typen), damit tests/biozid.test.mjs die Funktionen direkt prüft.
import type { BiocideUse, Qualification } from '../../lib/data';

/** Tage von a bis b (beides JJJJ-MM-TT) */
export const daysBetween = (a: string, b: string) => Math.round((Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10))) / 864e5);
/** 31.12.2026 */
export const dmy = (iso: string | null | undefined) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '');
/** Menge wie im Lager: ganze Zahlen ohne Komma, sonst höchstens drei Nachkommastellen (Schweizer Schreibweise) */
export const qty = (n: number | string) => {
  const v = Math.round(Number(n) * 1000) / 1000;
  const [i, f] = String(Math.abs(v)).split('.');
  return `${v < 0 ? '-' : ''}${i.replace(/\B(?=(\d{3})+(?!\d))/g, '’')}${f ? '.' + f : ''}`;
};

// Vorschläge beim Erfassen (frei ergänzbar)
export const PESTS = ['Hausmaus', 'Wanderratte', 'Hausratte', 'Deutsche Schabe', 'Orientalische Schabe', 'Ameisen', 'Pharaoameise', 'Wespen', 'Bettwanzen',
  'Flöhe', 'Kleidermotten', 'Vorratsmotten', 'Silberfischchen', 'Fliegen', 'Mücken', 'Tauben', 'Holzschädlinge'];
export const METHODS = ['Köderstation', 'Köderbox', 'Gelköder', 'Sprühen', 'Stäuben', 'Vernebeln', 'Schaum', 'Streuen', 'Falle / Klebefalle', 'Begasung'];
export const PRODUCT_TYPES = ['PT14 Rodentizide', 'PT18 Insektizide, Akarizide', 'PT19 Repellentien und Lockmittel', 'PT8 Holzschutzmittel', 'PT2 Desinfektionsmittel', 'PT20 Bekämpfung anderer Wirbeltiere'];

// ---------- Zeiträume ----------
export type PeriodKey = '12m' | 'monat' | 'vormonat' | 'quartal' | 'jahr' | 'vorjahr' | 'frei';
export const PERIODS: [PeriodKey, string][] = [['12m', 'Letzte 12 Monate'], ['monat', 'Dieser Monat'], ['vormonat', 'Letzter Monat'], ['quartal', 'Dieses Quartal'], ['jahr', 'Dieses Jahr'], ['vorjahr', 'Letztes Jahr'], ['frei', 'Frei wählen']];
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
/** Zeitraum zu einem Stichtag (heute) */
export function period(k: Exclude<PeriodKey, 'frei'>, today: string) {
  const y = +today.slice(0, 4), m = +today.slice(5, 7);
  if (k === '12m') return { from: new Date(Date.UTC(y - 1, m - 1, Math.min(+today.slice(8, 10), lastDay(y - 1, m)) + 1)).toISOString().slice(0, 10), to: today };
  if (k === 'monat') return { from: iso(y, m, 1), to: iso(y, m, lastDay(y, m)) };
  if (k === 'vormonat') { const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1; return { from: iso(py, pm, 1), to: iso(py, pm, lastDay(py, pm)) }; }
  if (k === 'quartal') { const q = Math.floor((m - 1) / 3) * 3 + 1; return { from: iso(y, q, 1), to: iso(y, q + 2, lastDay(y, q + 2)) }; }
  if (k === 'jahr') return { from: iso(y, 1, 1), to: iso(y, 12, 31) };
  return { from: iso(y - 1, 1, 1), to: iso(y - 1, 12, 31) };
}

// ---------- Auswahl und Summen ----------
export interface Filter { from: string; to: string; customer?: string | null; q?: string }
/** Einsätze im Zeitraum (und beim Kunden), neueste zuerst; q sucht in Mittel, Zulassung, Ort, Einsatzstelle, Schädling und Person */
export function select(uses: BiocideUse[], f: Filter) {
  const q = (f.q ?? '').trim().toLowerCase();
  return uses
    .filter((u) => u.date >= f.from && u.date <= f.to && (!f.customer || u.customer_id === f.customer))
    .filter((u) => !q || [u.product, u.approval_no, u.place, u.location, u.pest, u.method, u.applicator, u.note].some((x) => (x ?? '').toLowerCase().includes(q)))
    .sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at));
}
export interface ProductSum { product: string; approval_no: string | null; unit: string; qty: number; count: number }
/** Menge pro Mittel (gleicher Name, gleiche Zulassung, gleiche Einheit), nach Name sortiert */
export function sums(uses: BiocideUse[]): ProductSum[] {
  const m = new Map<string, ProductSum>();
  for (const u of uses) {
    const k = `${u.product}|${u.approval_no ?? ''}|${u.unit}`;
    const s = m.get(k) ?? { product: u.product, approval_no: u.approval_no, unit: u.unit, qty: 0, count: 0 };
    s.qty = Math.round((s.qty + Number(u.qty)) * 1000) / 1000; s.count++;
    m.set(k, s);
  }
  return [...m.values()].sort((a, b) => a.product.localeCompare(b.product, 'de') || (a.approval_no ?? '').localeCompare(b.approval_no ?? '') || a.unit.localeCompare(b.unit));
}

// ---------- Fachbewilligungen ----------
export const SOON = 60;
/** Stand einer Bewilligung am Stichtag: 0 ohne Ablauf, 1 gültig, 2 läuft in SOON Tagen ab, 3 abgelaufen */
export function qualState(q: Pick<Qualification, 'valid_until'>, today: string, soon = SOON) {
  if (!q.valid_until) return { level: 0 as const, cls: 'green', text: 'Unbefristet', days: Infinity };
  const d = daysBetween(today, q.valid_until);
  if (d < 0) return { level: 3 as const, cls: 'red', text: `Abgelaufen am ${dmy(q.valid_until)}`, days: d };
  if (d <= soon) return { level: 2 as const, cls: 'amber', text: d === 0 ? 'Läuft heute ab' : `Läuft in ${d === 1 ? '1 Tag' : `${d} Tagen`} ab (${dmy(q.valid_until)})`, days: d };
  return { level: 1 as const, cls: 'green', text: `Gültig bis ${dmy(q.valid_until)}`, days: d };
}
/** Gültige Fachbewilligung der Person an diesem Tag (die am längsten gültige), sonst null */
export function permitOn(quals: Qualification[], profileId: string | null | undefined, day: string) {
  if (!profileId) return null;
  return quals
    .filter((q) => q.profile_id === profileId && q.kind === 'fachbewilligung' && (!q.issued_on || q.issued_on <= day) && (!q.valid_until || q.valid_until >= day))
    .sort((a, b) => (b.valid_until ?? '9999').localeCompare(a.valid_until ?? '9999'))[0] ?? null;
}
/** Neueste Bewilligung jeder Art und jedes Titels pro Person (ältere, ersetzte Einträge zählen für «Fällig» nicht) */
export function current(quals: Qualification[]) {
  const m = new Map<string, Qualification>();
  for (const q of quals) {
    const k = `${q.profile_id}|${q.kind}|${q.title.trim().toLowerCase()}`;
    const o = m.get(k);
    if (!o || (q.valid_until ?? '9999') > (o.valid_until ?? '9999')) m.set(k, q);
  }
  return [...m.values()];
}

// ---------- CSV für Excel Schweiz (Semikolon, CRLF, UTF-8 mit BOM) ----------
const esc = (v: unknown) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;   // keine Formeln beim Öffnen in Excel
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const csv = (head: string[], rows: unknown[][]) => '﻿' + [head, ...rows].map((r) => r.map(esc).join(';')).join('\r\n') + '\r\n';
export function usesCsv(uses: BiocideUse[], permit: (u: BiocideUse) => string = () => '') {
  return csv(['Datum', 'Kunde / Einsatzort', 'Einsatzstelle', 'Mittel', 'Zulassungsnummer', 'Wirkstoff', 'Menge', 'Einheit', 'Zielorganismus', 'Ausbringung', 'Anwender/in', 'Fachbewilligung', 'Bemerkung'],
    uses.map((u) => [dmy(u.date), u.place ?? '', u.location ?? '', u.product, u.approval_no ?? '', u.active_substance ?? '', String(Number(u.qty)).replace('.', ','), u.unit,
      u.pest ?? '', u.method ?? '', u.applicator ?? '', permit(u), u.note ?? '']));
}
/** Dateiname ohne Sonderzeichen */
export const fileSafe = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'Nachweis';
