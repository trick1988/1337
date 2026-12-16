// Qualitätskontrolle: Arten, Bewertungen (in Ordnung 1, leichter Mangel ½, schwerer Mangel 0, «nicht vorhanden» zählt nicht),
// Bewertung in Prozent wie qc_score in 0043_qualitaet.sql, Räume und Kriterien einer neuen Kontrolle, Mängel, Text für die Nacharbeit
// (Auftrag in der Einsatzplanung), Kennzahlen, Verlauf pro Objekt, Standardvorlagen, Listen aus Text, Filter und CSV.
import type { ObjRoom, QcArea, QcCheck, QcKind, QcRating, QcRow, QcTemplate } from '../../lib/data';
import { dateCH } from '../../lib/format';
import { roomLabel, sortRooms } from '../objektbuch/objektbuch';
import { addDays, norm } from '../shared';
import { fmtNum } from '../zaehler/zaehler';

export const KINDS: QcKind[] = ['reinigung', 'abnahme', 'allgemein'];
export const KIND: Record<QcKind, string> = { reinigung: 'Reinigungskontrolle', abnahme: 'Abnahme', allgemein: 'Objektkontrolle' };

export const RATINGS: QcRating[] = ['ok', 'leicht', 'schwer', 'na'];
/** Bezeichnung, kurze Beschriftung der Knöpfe, Farbe (pill) und Gewicht für die Bewertung (null = zählt nicht) */
export const RATING: Record<QcRating, { label: string; short: string; cls: string; weight: number | null }> = {
  ok: { label: 'In Ordnung', short: 'OK', cls: 'blue', weight: 1 },
  leicht: { label: 'Leichter Mangel', short: 'Leicht', cls: 'amber', weight: 0.5 },
  schwer: { label: 'Schwerer Mangel', short: 'Schwer', cls: 'red', weight: 0 },
  na: { label: 'Nicht vorhanden', short: 'n. v.', cls: '', weight: null }
};
export const isDefect = (r: QcRating | null | undefined) => r === 'leicht' || r === 'schwer';

/** Grenzen wie in der Datenbank */
export const MAX_AREAS = 80, MAX_ROWS = 40, MAX_CRITERIA = 30, MAX_POINTS = 1500;

const r1 = (n: number) => Math.round(n * 10) / 10;

// ---------- Bewertung ----------
const allRows = (items: QcArea[]) => items.flatMap((a) => a.rows);

/** Bewertung in Prozent (eine Stelle); null, solange kein Punkt bewertet ist */
export function score(items: QcArea[] | QcRow[]): number | null {
  const rows = (items as (QcArea | QcRow)[]).flatMap((x) => ('rows' in x ? x.rows : [x]));
  const w = rows.map((r) => (r.r ? RATING[r.r].weight : null)).filter((x): x is number => x !== null);
  return w.length ? r1((100 * w.reduce((s, x) => s + x, 0)) / w.length) : null;
}

export interface Counts { total: number; rated: number; open: number; ok: number; leicht: number; schwer: number; na: number }
export function counts(items: QcArea[]): Counts {
  const c: Counts = { total: 0, rated: 0, open: 0, ok: 0, leicht: 0, schwer: 0, na: 0 };
  for (const r of allRows(items)) {
    c.total++;
    if (r.r) { c.rated++; c[r.r]++; } else c.open++;
  }
  return c;
}

/** Bewertung als Text: «70 %», «92.5 %», «–» (geschütztes Leerzeichen vor dem Prozentzeichen) */
export const fmtScore = (n: number | null | undefined) => (n == null ? '–' : `${fmtNum(Number(n), 1)}\u00a0%`);
/** «1 Mangel», «3 Mängel» */
export const defectsText = (n: number) => `${n} ${n === 1 ? 'Mangel' : 'Mängel'}`;
/** Ziel erreicht? (null = noch keine Bewertung) */
export const passed = (s: number | null | undefined, target: number) => (s == null ? null : Number(s) >= target);
/** Ergebnis einer Kontrolle für Liste und PDF */
export function result(c: Pick<QcCheck, 'status' | 'score' | 'target'>): { text: string; cls: string } {
  if (c.status !== 'abgeschlossen') return { text: 'Offen', cls: '' };
  return passed(c.score, c.target) ? { text: 'Ziel erreicht', cls: 'blue' } : { text: 'Ziel verfehlt', cls: 'red' };
}

export interface Defect { area: string; c: string; r: 'leicht' | 'schwer'; n: string; p: string | null }
/** Mängel in der Reihenfolge der Räume (schwere zuerst innerhalb eines Raums) */
export function defects(items: QcArea[]): Defect[] {
  return items.flatMap((a) => a.rows.filter((r) => isDefect(r.r)).map((r) => ({ area: a.name, c: r.c, r: r.r as 'leicht' | 'schwer', n: r.n ?? '', p: r.p ?? null }))
    .sort((x, y) => (x.r === y.r ? 0 : x.r === 'schwer' ? -1 : 1)));
}

/** Text für den Auftrag «Nacharbeit» (höchstens 1000 Zeichen wie die Notiz eines Auftrags) */
export function reworkNotes(c: Pick<QcCheck, 'title' | 'checked_on' | 'score' | 'items'>): string {
  const head = `Nacharbeit aus «${c.title}» vom ${dateCH(c.checked_on)} (Bewertung ${fmtScore(c.score)}):`;
  const lines = defects(c.items).map((d) => `- ${d.area} · ${d.c}: ${RATING[d.r].label.toLowerCase()}${d.n ? ` – ${d.n}` : ''}`);
  let out = [head, ...lines].join('\n');
  if (out.length > 1000) out = out.slice(0, 997).trimEnd() + '...';
  return out;
}

// ---------- Räume und Kriterien ----------
/** Liste aus Text: eine Zeile pro Eintrag, ohne Leerzeichen am Rand, ohne leere und doppelte Einträge (wie qc_list) */
export function parseLines(text: string): string[] {
  const seen = new Set<string>(), out: string[] = [];
  for (const l of String(text ?? '').split(/\r?\n/)) {
    const t = l.trim();
    if (t && !seen.has(t)) { seen.add(t); out.push(t); }
  }
  return out;
}
/** Prüft eine Liste wie die Datenbank; '' = in Ordnung */
export function listError(list: string[], what: 'Räume' | 'Kriterien', max: number): string {
  if (what === 'Kriterien' && !list.length) return 'Bitte mindestens ein Kriterium angeben.';
  if (list.some((x) => x.length > 120)) return `${what}: höchstens 120 Zeichen pro Eintrag.`;
  if (list.length > max) return `Höchstens ${max} ${what}.`;
  return '';
}

export const WHOLE = 'Gesamtes Objekt';
/** Räume einer neuen Kontrolle: jedes Kriterium offen; ohne Räume ein Bereich «Gesamtes Objekt» */
export function buildItems(areas: string[], criteria: string[]): QcArea[] {
  const names = areas.length ? areas : [WHOLE];
  return names.map((name) => ({ name, rows: criteria.map((c) => ({ c, r: null, n: '', p: null })) }));
}
/** Räume aus dem Objektbuch (sortiert nach Geschoss, «EG · Büro 1») */
export const roomsFromBook = (rooms: ObjRoom[]) => [...new Set(sortRooms(rooms).map((r) => roomLabel(r).slice(0, 120)))];

// Änderungen an den Bewertungen (liefern immer eine neue Liste)
const patchRow = (items: QcArea[], ai: number, ri: number, p: Partial<QcRow>): QcArea[] =>
  items.map((a, i) => (i !== ai ? a : { ...a, rows: a.rows.map((r, j) => (j !== ri ? r : { ...r, ...p })) }));
/** Bewerten; nochmals dieselbe Bewertung tippen hebt sie auf. In Ordnung oder «nicht vorhanden» entfernt Bemerkung und Foto nicht. */
export const rate = (items: QcArea[], ai: number, ri: number, r: QcRating) =>
  patchRow(items, ai, ri, { r: items[ai]?.rows[ri]?.r === r ? null : r });
export const setNote = (items: QcArea[], ai: number, ri: number, n: string) => patchRow(items, ai, ri, { n: n.slice(0, 500) });
export const setPhoto = (items: QcArea[], ai: number, ri: number, p: string | null) => patchRow(items, ai, ri, { p });
/** Alle offenen Punkte eines Raums «in Ordnung» */
export const restOk = (items: QcArea[], ai: number) =>
  items.map((a, i) => (i !== ai ? a : { ...a, rows: a.rows.map((r) => (r.r ? r : { ...r, r: 'ok' as const })) }));
/** Raum dazu (mit den Kriterien des ersten Raums oder den übergebenen) */
export function addArea(items: QcArea[], name: string, criteria?: string[]): QcArea[] {
  const crit = criteria?.length ? criteria : items[0]?.rows.map((r) => r.c) ?? [];
  return [...items, { name: name.trim().slice(0, 120), rows: crit.map((c) => ({ c, r: null, n: '', p: null })) }];
}
export const removeArea = (items: QcArea[], ai: number) => items.filter((_, i) => i !== ai);
export const areaCounts = (a: QcArea) => counts([a]);

/** Fehler vor dem Abschliessen (wie die Datenbank); '' = bereit */
export function closeError(items: QcArea[]): string {
  if (!items.length) return 'Die Kontrolle hat noch keine Räume.';
  const c = counts(items);
  if (c.open) return `Bitte zuerst alle Punkte bewerten (${c.open} offen).`;
  if (score(items) == null) return 'Mindestens ein Punkt muss bewertet sein (nicht alles «nicht vorhanden»).';
  return '';
}

// ---------- Standardvorlagen ----------
export interface StdTemplate { name: string; kind: QcKind; target: number; areas: string[]; criteria: string[]; notes: string }
export const STANDARD: StdTemplate[] = [
  { name: 'Unterhaltsreinigung Büro', kind: 'reinigung', target: 85, areas: [],
    criteria: ['Boden', 'Tische und Arbeitsflächen', 'Oberflächen und Ablagen', 'Türen und Griffe', 'Abfall und Recycling', 'Fenster und Glas (innen)'],
    notes: 'Räume aus dem Objektbuch übernehmen oder bei der Kontrolle erfassen.' },
  { name: 'Sanitärreinigung', kind: 'reinigung', target: 90, areas: ['WC Damen', 'WC Herren', 'WC IV', 'Duschen / Garderobe'],
    criteria: ['Boden', 'WC und Urinal', 'Lavabo und Armaturen', 'Spiegel', 'Wände und Plättli', 'Verbrauchsmaterial aufgefüllt', 'Abfall', 'Geruch'], notes: '' },
  { name: 'Treppenhaus und Allgemeinflächen', kind: 'reinigung', target: 85, areas: ['Eingang', 'Treppenhaus', 'Lift', 'Keller / Waschküche', 'Umgebung'],
    criteria: ['Boden', 'Geländer und Handläufe', 'Briefkästen und Sonnerie', 'Glas und Türen', 'Spinnweben', 'Abfall'], notes: '' },
  { name: 'Wohnungsabnahme', kind: 'abnahme', target: 95,
    areas: ['Eingang / Korridor', 'Küche', 'Bad / WC', 'Wohnzimmer', 'Zimmer 1', 'Zimmer 2', 'Balkon / Sitzplatz', 'Keller / Estrich'],
    criteria: ['Boden', 'Wände und Decke', 'Fenster und Storen', 'Türen und Schlösser', 'Einbauten und Schränke', 'Apparate und Armaturen', 'Sauberkeit'],
    notes: 'Bei Auszug oder Einzug; Mängel mit Foto festhalten und beide Parteien unterschreiben lassen.' }
];
export const stdRow = (t: StdTemplate) => ({ name: t.name, kind: t.kind, target: t.target, areas: t.areas, criteria: t.criteria, notes: t.notes });
/** Standardvorlagen, die es mit diesem Namen noch nicht gibt */
export const missingStd = (have: Pick<QcTemplate, 'name'>[]) => STANDARD.filter((s) => !have.some((h) => norm(h.name) === norm(s.name)));

// ---------- Kennzahlen und Verlauf ----------
export interface Stats { count: number; avg: number | null; below: number; open: number }
/** Abgeschlossene Kontrollen der letzten `days` Tage: Anzahl, Durchschnitt, unter dem Ziel; dazu alle offenen */
export function stats(checks: QcCheck[], day: string, days = 90): Stats {
  const from = addDays(day, -days);
  const done = checks.filter((c) => c.status === 'abgeschlossen' && c.score != null && c.checked_on > from && c.checked_on <= day);
  const avg = done.length ? r1(done.reduce((s, c) => s + Number(c.score), 0) / done.length) : null;
  return { count: done.length, avg, below: done.filter((c) => !passed(c.score, c.target)).length, open: checks.filter((c) => c.status !== 'abgeschlossen').length };
}

export interface Trend { key: string; name: string; checks: QcCheck[]; avg: number; last: QcCheck; delta: number | null; below: number }
export const objectKey = (c: Pick<QcCheck, 'customer_id' | 'site_id' | 'object_name'>) =>
  c.customer_id ? `${c.customer_id}:${c.site_id ?? ''}` : c.object_name ? 'n:' + norm(c.object_name) : 'ohne';
/** Verlauf pro Objekt: abgeschlossene Kontrollen (älteste zuerst, höchstens `max`), Durchschnitt, Veränderung zur vorherigen */
export function trends(checks: QcCheck[], max = 8): Trend[] {
  const map = new Map<string, QcCheck[]>();
  for (const c of checks) {
    if (c.status !== 'abgeschlossen' || c.score == null) continue;
    const k = objectKey(c);
    map.set(k, [...(map.get(k) ?? []), c]);
  }
  return [...map.entries()].map(([key, list]) => {
    const all = [...list].sort((a, b) => a.checked_on.localeCompare(b.checked_on) || (a.closed_at ?? '').localeCompare(b.closed_at ?? ''));
    const last = all[all.length - 1], prev = all[all.length - 2];
    return {
      key, name: last.object_name || 'Ohne Objekt', checks: all.slice(-max), last,
      avg: r1(all.reduce((s, c) => s + Number(c.score), 0) / all.length),
      delta: prev ? r1(Number(last.score) - Number(prev.score)) : null,
      below: all.filter((c) => !passed(c.score, c.target)).length
    };
  }).sort((a, b) => a.name.localeCompare(b.name, 'de-CH'));
}

// ---------- Liste ----------
export type StatusFilter = 'alle' | 'offen' | 'abgeschlossen' | 'verfehlt';
export function filterChecks(checks: QcCheck[], q: string, status: StatusFilter): QcCheck[] {
  const t = norm(q).trim();
  return checks.filter((c) => {
    if (status === 'offen' && c.status !== 'offen') return false;
    if (status === 'abgeschlossen' && c.status !== 'abgeschlossen') return false;
    if (status === 'verfehlt' && !(c.status === 'abgeschlossen' && !passed(c.score, c.target))) return false;
    return !t || norm(`${c.title} ${c.object_name} ${c.inspector_name} ${KIND[c.kind]}`).includes(t);
  }).sort((a, b) => b.checked_on.localeCompare(a.checked_on) || b.created_at.localeCompare(a.created_at));
}

// CSV wie im Objektbuch: Strichpunkt, BOM für Excel, keine Formeln
const cell = (v: unknown) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csv = (rows: unknown[][]) => '\ufeff' + rows.map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n';
export function checksCsv(checks: QcCheck[]): string {
  const head = ['Datum', 'Kontrolle', 'Art', 'Objekt', 'Prüfer', 'Status', 'Bewertung %', 'Zielwert %', 'Ergebnis', 'Leichte Mängel', 'Schwere Mängel'];
  const rows = checks.map((c) => {
    const k = counts(c.items);
    return [dateCH(c.checked_on), c.title, KIND[c.kind], c.object_name, c.inspector_name, c.status === 'abgeschlossen' ? 'Abgeschlossen' : 'Offen',
      c.score == null ? '' : fmtNum(Number(c.score), 1), c.target, result(c).text, k.leicht, k.schwer];
  });
  return csv([head, ...rows]);
}
