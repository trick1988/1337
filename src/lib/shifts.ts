// Personalplanung: Zeiten, Pausen, Überschneidungen und Kalender-Hilfen.
// Dieselben Regeln wie shifts_guard in supabase/migrations/0003_personalplanung.sql.
import type { ShiftBreak } from './data';
import { localISO } from './format';

type Times = { start_time: string; end_time: string };
type Timed = Times & { breaks?: ShiftBreak[] | null };
type Placed = Times & { id?: string; profile_id: string; date: string };

export const hm = (t: string | null | undefined) => String(t ?? '').slice(0, 5);
export const toMin = (t: string) => { const [h, m] = hm(t).split(':').map(Number); return (h || 0) * 60 + (m || 0); };
export const fromMin = (n: number) => { const x = ((Math.round(n) % 1440) + 1440) % 1440; return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`; };
/** Beginn und Ende in Minuten ab Tagesbeginn. Endet die Schicht vor dem Beginn, geht sie über Mitternacht (Ende > 1440). */
export const span = (s: Times): [number, number] => { const a = toMin(s.start_time); let b = toMin(s.end_time); if (b <= a) b += 1440; return [a, b]; };
export const overnight = (s: Times) => toMin(s.end_time) <= toMin(s.start_time);
export const breakMin = (b: ShiftBreak[] | null | undefined) => (b ?? []).reduce((n, x) => n + (Number(x.minutes) || 0), 0);
/** Arbeitszeit ohne Pausen, in Minuten */
export const workMin = (s: Timed) => { const [a, b] = span(s); return Math.max(0, b - a - breakMin(s.breaks)); };
export const hoursText = (min: number) => `${(Math.round(min / 6) / 10).toLocaleString('de-CH')} Std.`;
export const timeText = (s: Times) => `${hm(s.start_time)}–${hm(s.end_time)}`;
export const breakText = (b: ShiftBreak) => `${hm(b.start)}–${fromMin(toMin(b.start) + Number(b.minutes))}`;
export const breaksText = (bs: ShiftBreak[] | null | undefined) =>
  (bs ?? []).length ? (bs ?? []).map((b) => `${breakText(b)} (${b.minutes} Min.)`).join(', ') : 'keine Pause';

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Fehlermeldung oder null */
export function checkShift(s: Timed): string | null {
  if (!TIME.test(hm(s.start_time)) || !TIME.test(hm(s.end_time))) return 'Bitte Beginn und Ende angeben.';
  if (hm(s.start_time) === hm(s.end_time)) return 'Beginn und Ende dürfen nicht gleich sein.';
  const bs = s.breaks ?? [];
  if (bs.length > 6) return 'Höchstens 6 Pausen pro Schicht.';
  const [a, b] = span(s);
  for (const x of bs) {
    if (!TIME.test(hm(x.start))) return 'Bitte bei jeder Pause eine Uhrzeit angeben.';
    const m = Number(x.minutes);
    if (!Number.isInteger(m) || m < 5 || m > 240) return 'Eine Pause dauert 5 bis 240 Minuten.';
    const p = toMin(x.start);
    if (!((p >= a && p + m <= b) || (p + 1440 >= a && p + 1440 + m <= b))) return `Die Pause um ${hm(x.start)} liegt ausserhalb der Schicht.`;
  }
  if (breakMin(bs) >= b - a) return 'Die Pausen sind länger als die Schicht.';
  return null;
}

/** Erste Schicht derselben Person, die sich zeitlich überschneidet (auch über Mitternacht), sonst null */
export function clash<T extends Placed>(s: Placed, others: T[]): T | null {
  const [a, b] = span(s);
  return others.find((x) => {
    if (x.profile_id !== s.profile_id || (s.id && x.id === s.id)) return false;
    const d = dayDiff(s.date, x.date);
    if (Math.abs(d) > 1) return false;
    const [xa, xb] = span(x);
    return a < xb + d * 1440 && xa + d * 1440 < b;
  }) ?? null;
}

/** Pausen in zeitlicher Reihenfolge ab Schichtbeginn (auch über Mitternacht) */
export const sortBreaks = (bs: ShiftBreak[], start: string) => {
  const a = toMin(start), rel = (b: ShiftBreak) => (toMin(b.start) - a + 1440) % 1440;
  return [...bs].sort((x, y) => rel(x) - rel(y));
};

/** Nächste noch nicht beendete Schicht, auch eine laufende Nachtschicht vom Vortag */
export function nextShift<T extends Placed>(list: T[], now = new Date()): T | null {
  const t = localISO(now), y = addDays(t, -1), m = now.getHours() * 60 + now.getMinutes();
  return list.filter((s) => s.date > t || (s.date === t && span(s)[1] > m) || (s.date === y && span(s)[1] - 1440 > m))
    .sort((a, b) => (a.date + hm(a.start_time)).localeCompare(b.date + hm(b.start_time)))[0] ?? null;
}
export function whenText(d: string, now = new Date()) {
  const t = localISO(now);
  if (d === t) return 'Heute';
  if (d === addDays(t, 1)) return 'Morgen';
  if (d === addDays(t, -1)) return 'Seit gestern';
  return `${WD_LONG[weekday(d)]}, ${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
}

// ---------- Kalender ----------
export type View = 'tag' | 'woche' | 'monat';
export const WD = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
export const WD_LONG = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
export const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
export const parseISO = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (iso: string, n: number) => { const d = parseISO(iso); d.setDate(d.getDate() + n); return localISO(d); };
export const dayDiff = (a: string, b: string) => Math.round((parseISO(b).getTime() - parseISO(a).getTime()) / 864e5);
/** 0 = Montag … 6 = Sonntag */
export const weekday = (iso: string) => (parseISO(iso).getDay() + 6) % 7;
export const weekStart = (iso: string) => addDays(iso, -weekday(iso));
export const monthStart = (iso: string) => iso.slice(0, 8) + '01';
export const monthLength = (iso: string) => { const d = parseISO(monthStart(iso)); return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); };
export function isoWeek(iso: string) {
  const d = parseISO(iso);
  d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7)); // Donnerstag derselben Woche
  const jan4 = new Date(d.getFullYear(), 0, 4);
  return 1 + Math.round(((d.getTime() - jan4.getTime()) / 864e5 - 3 + ((jan4.getDay() + 6) % 7)) / 7);
}
export function range(view: View, cur: string): [string, string] {
  if (view === 'tag') return [cur, cur];
  if (view === 'woche') { const s = weekStart(cur); return [s, addDays(s, 6)]; }
  const s = monthStart(cur);
  return [s, addDays(s, monthLength(cur) - 1)];
}
export const daysBetween = (from: string, to: string) => { const out: string[] = []; for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) out.push(d); return out; };
export const shiftBy = (view: View, cur: string, dir: number) => {
  if (view === 'tag') return addDays(cur, dir);
  if (view === 'woche') return addDays(cur, dir * 7);
  const d = parseISO(monthStart(cur)); d.setMonth(d.getMonth() + dir); return localISO(d);
};
const dm = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.`;
export function rangeLabel(view: View, cur: string) {
  const d = parseISO(cur);
  if (view === 'tag') return `${WD_LONG[weekday(cur)]}, ${d.getDate()}. ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  if (view === 'monat') return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  const [a, b] = range('woche', cur);
  return `KW ${isoWeek(cur)} · ${dm(a)}–${dm(b)}${b.slice(0, 4)}`;
}
/** Alle Daten im Zeitraum an den gewählten Wochentagen (0 = Mo) */
export const planDates = (from: string, to: string, weekdays: number[]) => daysBetween(from, to).filter((d) => weekdays.includes(weekday(d)));

// ---------- Farben ----------
export const COLORS = ['#2563EB', '#12294A', '#0E7490', '#16A34A', '#F59E0B', '#DC2626', '#7C3AED', '#DB2777'];
/** Gut lesbare Schriftfarbe auf einer Hintergrundfarbe */
export function ink(hex: string) {
  const n = parseInt(hex.replace('#', ''), 16);
  if (Number.isNaN(n)) return '#fff';
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  // höherer Kontrast gewinnt: Marineblau (Leuchtdichte ≈ 0.024) oder Weiss
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.229 ? '#12294A' : '#fff';
}
