// Tagesroute: Reihenfolge der Termine, Pausen aus der Personalplanung, freie Zeit und Überschneidungen.
// Reine Funktionen ohne Bildschirm, damit sie sich einzeln prüfen lassen (tests/route.test.mjs).
import type { Job, Shift } from '../../lib/data';

export interface Pt { lat: number; lng: number; approx?: boolean }

/** Farben der Mitarbeitenden auf Karte und Zeitachse (gut unterscheidbar, auch auf der Landeskarte) */
export const PERSON_COLORS = ['#2563EB', '#D97706', '#16A34A', '#9333EA', '#DC2626', '#0891B2', '#DB2777', '#65A30D', '#12294A', '#EA580C'];
export const NOBODY_COLOR = '#64748B';

/** Termine immer im 15-Minuten-Takt: 00:00, 00:15 … 23:45 */
export const QUARTERS = Array.from({ length: 96 }, (_, i) => hhmm(i * 15));
export const LAST_QUARTER = 23 * 60 + 45;
export const isQuarter = (t: string) => /^([01][0-9]|2[0-3]):(00|15|30|45)$/.test(t);

export function mins(t: string | null | undefined) {
  if (!t) return 0;
  const [h, m] = t.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}
export function hhmm(n: number) { return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`; }
export const snap15 = (n: number) => Math.round(n / 15) * 15;

/** Neue Zeiten beim Verschieben: Dauer bleibt, Beginn auf die Viertelstunde, nicht über 23:45 hinaus */
export function moveTimes(job: Pick<Job, 'start_time' | 'end_time'>, start?: number) {
  const from = mins(job.start_time);
  const dur = Math.min(LAST_QUARTER, Math.max(15, snap15(mins(job.end_time) - from)));
  const s = Math.max(0, Math.min(LAST_QUARTER - dur, snap15(start ?? from)));
  return { start_time: hhmm(s), end_time: hhmm(s + dur) };
}

const overlap = (a: { from: number; to: number }, b: { from: number; to: number }) => a.from < b.to && b.from < a.to;

export interface Span { from: number; to: number }
/** Pausen einer Person an diesem Tag (aus ihren Schichten). Bei Nachtschichten nur die Pausen vor Mitternacht. */
export function breaksOf(shifts: Pick<Shift, 'start_time' | 'end_time' | 'breaks'>[]): Span[] {
  return shifts.flatMap((s) => {
    const start = mins(s.start_time), night = mins(s.end_time) <= start;
    return (s.breaks ?? []).map((b) => ({ from: mins(b.start), to: mins(b.start) + Number(b.minutes || 0) }))
      .filter((b) => b.to > b.from && (!night || b.from >= start));
  }).sort((a, b) => a.from - b.from);
}
/** Arbeitszeit laut Schicht, z. B. 06:00–14:30 (bei Nachtschicht bis Mitternacht) */
export function shiftSpan(shifts: Pick<Shift, 'start_time' | 'end_time'>[]): Span | null {
  if (!shifts.length) return null;
  const from = Math.min(...shifts.map((s) => mins(s.start_time)));
  const to = Math.max(...shifts.map((s) => (mins(s.end_time) <= mins(s.start_time) ? 24 * 60 : mins(s.end_time))));
  return { from, to };
}

export type Stop =
  | { kind: 'job'; job: Job; n: number; from: number; to: number; pt: Pt | null; clash: boolean; inBreak: boolean }
  | { kind: 'break'; from: number; to: number; pt: Pt | null }
  | { kind: 'free'; from: number; to: number };

export interface DayPlan {
  stops: Stop[];
  jobs: Extract<Stop, { kind: 'job' }>[];
  breaks: Extract<Stop, { kind: 'break' }>[];
  /** Linie auf der Karte: Start (Firma) und die Termine in zeitlicher Reihenfolge */
  line: Pt[];
  km: number;
}

/** Luftlinie in Kilometern */
export function km(a: Pt, b: Pt) {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/**
 * Tagesablauf einer Person: Termine (ohne abgesagte) nach Zeit, dazwischen Pausen und freie Zeit ab 15 Minuten.
 * Pausen liegen auf der Karte zwischen dem Termin davor und dem danach.
 */
export function planDay(jobs: Job[], breaks: Span[], ptOf: (j: Job) => Pt | null, home?: Pt | null): DayPlan {
  const list = jobs.filter((j) => j.status !== 'abgesagt')
    .map((j) => ({ j, from: mins(j.start_time), to: Math.max(mins(j.end_time), mins(j.start_time) + 15) }))
    .sort((a, b) => a.from - b.from || a.to - b.to);
  const js = list.map((x, i) => ({
    kind: 'job' as const, job: x.j, n: i + 1, from: x.from, to: x.to, pt: ptOf(x.j),
    clash: list.some((y, k) => k !== i && overlap(x, y)),
    inBreak: breaks.some((b) => overlap(x, b))
  }));
  const bs = breaks.map((b) => {
    const before = [...js].reverse().find((x) => x.from < b.from && x.pt)?.pt ?? null;
    const after = js.find((x) => x.from >= b.from && x.pt)?.pt ?? null;
    const pt = before && after ? { lat: (before.lat + after.lat) / 2, lng: (before.lng + after.lng) / 2 } : before ?? after ?? home ?? null;
    return { kind: 'break' as const, from: b.from, to: b.to, pt };
  });
  const busy = [...js, ...bs].sort((a, b) => a.from - b.from || (a.kind === 'break' ? -1 : 1));
  const stops: Stop[] = [];
  // Freie Zeit nur zwischen dem ersten und dem letzten Termin
  const lo = js.length ? js[0].from : 0, hi = js.length ? Math.max(...js.map((x) => x.to)) : 0;
  let end = -1;
  for (const x of busy) {
    if (end >= lo && x.from <= hi && x.from - end >= 15) stops.push({ kind: 'free', from: end, to: x.from });
    stops.push(x);
    end = Math.max(end, x.to);
  }
  const line = [...(home ? [home] : []), ...js.map((x) => x.pt).filter((p): p is Pt => !!p)];
  let dist = 0;
  for (let i = 1; i < line.length; i++) dist += km(line[i - 1], line[i]);
  return { stops, jobs: js, breaks: bs, line, km: dist };
}

/** Spalten für Termine, die sich in der Zeitachse überschneiden */
export function lanes<T extends { id: string; from: number; to: number }>(items: T[]) {
  const out = new Map<string, { lane: number; of: number }>();
  const sorted = [...items].sort((a, b) => a.from - b.from || b.to - a.to);
  let group: T[] = [], ends: number[] = [], groupEnd = -1;
  const flush = () => { for (const g of group) out.get(g.id)!.of = ends.length; group = []; ends = []; groupEnd = -1; };
  for (const it of sorted) {
    if (group.length && it.from >= groupEnd) flush();
    let l = ends.findIndex((e) => e <= it.from);
    if (l < 0) { l = ends.length; ends.push(it.to); } else ends[l] = it.to;
    out.set(it.id, { lane: l, of: 1 });
    group.push(it); groupEnd = Math.max(groupEnd, it.to);
  }
  flush();
  return out;
}

export const minutesText = (n: number) => (n >= 60 ? `${Math.floor(n / 60)} Std.${n % 60 ? ` ${n % 60} Min.` : ''}` : `${n} Min.`);
