// Zählerstände: Bezeichnungen, Zahlen lesen und schreiben, Verbrauch pro Ablesung (mit Wandlerfaktor, Zählerwechsel und beim Füllstand
// mit Lieferungen), Ausreisser (gleicher Zeitraum im Vorjahr, sonst Median der letzten Ablesungen), Fälligkeit, Eichfrist, Tankinhalt,
// Monate und Jahre für die Grafik, Kennzahlen, Filter, Bericht, CSV und QR-Adresse (ohne React, mit tests/zaehler.test.mjs geprüft).
// Die Regeln beim Speichern setzt die Datenbank: supabase/migrations/0041_zaehler.sql.
import type { Meter, MeterCycle, MeterKind, MeterMode, MeterReading, ReadingKind } from '../../lib/data';
import { dateCH, dayCH, dtCH, fromLocalInput, localInput, shiftDay, timeCH } from '../wachbuch/wachbuch';

export { dateCH, dayCH, dtCH, fromLocalInput, localInput, shiftDay, timeCH };

/** Für die Suche: klein und ohne Umlaut-Punkte («Wärme» findet man auch mit «warme») */
const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss');

/** Nummer auf dem Etikett: Z-12 */
export const fmtMeter = (no: number) => `Z-${no}`;

export const KIND: Record<MeterKind, string> = {
  strom: 'Strom', wasser: 'Kaltwasser', warmwasser: 'Warmwasser', gas: 'Gas', waerme: 'Wärme', kaelte: 'Kälte', oel: 'Heizöl / Tank', pv: 'PV-Produktion', andere: 'Andere'
};
export const KINDS: MeterKind[] = ['strom', 'wasser', 'warmwasser', 'gas', 'waerme', 'kaelte', 'oel', 'pv', 'andere'];
/** Vorschlag für die Einheit je Art */
export const UNIT: Record<MeterKind, string> = { strom: 'kWh', wasser: 'm³', warmwasser: 'm³', gas: 'm³', waerme: 'kWh', kaelte: 'kWh', oel: 'l', pv: 'kWh', andere: '' };
export const UNITS = ['kWh', 'MWh', 'm³', 'l', 'kg', 'h', 'Stück'];
/** Vorschlag für die Messart je Art */
export const KIND_MODE: Record<MeterKind, MeterMode> = {
  strom: 'zaehler', wasser: 'zaehler', warmwasser: 'zaehler', gas: 'zaehler', waerme: 'zaehler', kaelte: 'zaehler', oel: 'bestand', pv: 'zaehler', andere: 'zaehler'
};
export const MODE: Record<MeterMode, string> = { zaehler: 'Zählwerk (der Stand steigt)', bestand: 'Füllstand (z. B. Öltank, mit Lieferungen)' };
export const CYCLE: Record<MeterCycle, string> = {
  woche: 'Wöchentlich', monat: 'Monatlich', quartal: 'Quartalsweise', halbjahr: 'Halbjährlich', jahr: 'Jährlich', keins: 'Nach Bedarf'
};
export const CYCLES: MeterCycle[] = ['woche', 'monat', 'quartal', 'halbjahr', 'jahr', 'keins'];
export const READING: Record<ReadingKind, string> = { ablesung: 'Ablesung', wechsel: 'Zählerwechsel', lieferung: 'Lieferung' };
/** Verbrauch oder (bei PV) Produktion */
export const useWord = (k: MeterKind) => (k === 'pv' ? 'Produktion' : 'Verbrauch');

// ---------- Zahlen ----------
const group = (i: string) => i.replace(/\B(?=(\d{3})+(?!\d))/g, '’');
/** Zahl mit Schweizer Tausendertrennung, höchstens `digits` Nachkommastellen ohne Nullen am Schluss: 12’345.6 */
export function fmtNum(n: number | null | undefined, digits = 3): string {
  if (n == null || !Number.isFinite(Number(n))) return '–';
  const v = Number(n);
  const [i, f = ''] = Math.abs(v).toFixed(digits).split('.');
  const frac = f.replace(/0+$/, '');
  const neg = v < 0 && (Number(i) > 0 || !!frac);
  return `${neg ? '−' : ''}${group(i)}${frac ? '.' + frac : ''}`;
}
/** Menge mit Einheit: 1’234.5 kWh */
export const fmtQty = (n: number | null | undefined, unit: string, digits = 3) => (n == null || !Number.isFinite(Number(n)) ? '–' : `${fmtNum(n, digits)}${unit ? ' ' + unit : ''}`);
/** Für Verbrauch: je nach Grösse 0 bis 2 Nachkommastellen */
export const smartDigits = (n: number) => (Math.abs(n) >= 1000 ? 0 : Math.abs(n) >= 10 ? 1 : 2);
/** Eingabe lesen: «12'345,6», «12 345.6», «12’345» → 12345.6 (höchstens 3 Nachkommastellen); sonst null */
export function parseNum(text: string): number | null {
  let t = String(text ?? '').trim().replace(/[\s'’`´]/g, '');
  if (!t) return null;
  if (t.includes(',') && t.includes('.')) t = t.replace(/,/g, '');
  else if ((t.match(/,/g) ?? []).length === 1) t = t.replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const v = Number(t);
  return Number.isFinite(v) && v < 1e12 ? Math.round(v * 1000) / 1000 : null;
}
const r3 = (n: number) => Math.round(n * 1000) / 1000;

// ---------- Verbrauch ----------
const DAY = 864e5;
export const YEAR = 365 * DAY;
/** Abweichung, ab der eine Ablesung auffällt: mehr als das 1.5-Fache oder weniger als die Hälfte */
export const HIGH = 1.5, LOW = 0.5;
/** Hier schwankt der Verbrauch mit der Jahreszeit: nur mit dem Vorjahr vergleichen */
const SEASONAL: MeterKind[] = ['waerme', 'kaelte', 'gas', 'oel', 'pv'];

export type Flag = '' | 'hoch' | 'tief' | 'minus';
export interface Interval {
  /** Ablesung am Ende (beim Zählerwechsel: der Wechsel) */
  end: MeterReading;
  from: number; to: number; days: number;
  /** Verbrauch mit Faktor; beim Füllstand: Stand davor + Lieferungen − Stand jetzt */
  use: number; perDay: number;
  /** Lieferungen in diesem Zeitraum (nur Füllstand) */
  delivered: number;
  /** Vergleichswert für denselben Zeitraum: Vorjahr oder Median der letzten Ablesungen (pro Tag × Tage) */
  ref: number | null; refKind: 'vorjahr' | 'median' | null; ratio: number | null;
  /** hoch, tief (gegenüber dem Vergleich) oder minus (Füllstand gestiegen ohne Lieferung) */
  flag: Flag;
}
export interface Point { t: number; c: number }
export interface Series { pts: Point[]; intervals: Interval[] }

const tms = (r: Pick<MeterReading, 'read_at'>) => Date.parse(r.read_at);
const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Summenverbrauch zu einem Zeitpunkt (linear zwischen den Ablesungen); null ausserhalb */
export function cumAt(pts: Point[], t: number): number | null {
  if (!pts.length || t < pts[0].t || t > pts[pts.length - 1].t) return null;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    if (t <= b.t) return b.t === a.t ? b.c : a.c + ((b.c - a.c) * (t - a.t)) / (b.t - a.t);
  }
  return pts[pts.length - 1].c;
}
/** Verbrauch zwischen zwei Zeitpunkten (nur, wenn beide von Ablesungen abgedeckt sind) */
export function useBetween(pts: Point[], a: number, b: number): number | null {
  const x = cumAt(pts, a), y = cumAt(pts, b);
  return x == null || y == null ? null : r3(y - x);
}

/** Verbrauch pro Ablesung, Summenkurve und Vergleich (Vorjahr oder Median) */
export function series(m: Pick<Meter, 'mode' | 'factor' | 'kind'>, readings: MeterReading[]): Series {
  const f = Number(m.factor) || 1;
  const sorted = [...readings].sort((a, b) => tms(a) - tms(b));
  const reads = sorted.filter((r) => (m.mode === 'bestand' ? r.kind === 'ablesung' : r.kind !== 'lieferung'));
  const deliveries = m.mode === 'bestand' ? sorted.filter((r) => r.kind === 'lieferung') : [];
  const pts: Point[] = [];
  const intervals: Interval[] = [];
  let c = 0;
  reads.forEach((r, i) => {
    const t = tms(r);
    if (i === 0) { pts.push({ t, c: 0 }); return; }
    const p = reads[i - 1], from = tms(p);
    const endV = r.kind === 'wechsel' ? Number(r.old_value ?? r.value) : Number(r.value);
    let use: number, delivered = 0;
    if (m.mode === 'bestand') {
      delivered = deliveries.filter((d) => tms(d) > from && tms(d) <= t).reduce((s, d) => s + Number(d.value), 0);
      use = (Number(p.value) + delivered - endV) * f;
    } else use = (endV - Number(p.value)) * f;
    use = r3(use);
    c = r3(c + use);
    pts.push({ t, c });
    const days = Math.max((t - from) / DAY, 1 / 24);
    intervals.push({ end: r, from, to: t, days, use, perDay: use / days, delivered: r3(delivered * f), ref: null, refKind: null, ratio: null, flag: use < 0 ? 'minus' : '' });
  });
  intervals.forEach((iv, i) => {
    if (iv.flag || iv.days < 1) return;
    const ly = useBetween(pts, iv.from - YEAR, iv.to - YEAR);
    if (ly != null && ly > 0) { iv.ref = ly; iv.refKind = 'vorjahr'; }
    else if (!SEASONAL.includes(m.kind)) {
      const prev = intervals.slice(Math.max(0, i - 12), i).filter((x) => x.days >= 1 && x.use >= 0);
      if (prev.length >= 3) {
        const med = median(prev.map((x) => x.perDay));
        if (med > 0) { iv.ref = r3(med * iv.days); iv.refKind = 'median'; }
      }
    }
    if (iv.ref != null && iv.ref > 0) {
      iv.ratio = iv.use / iv.ref;
      iv.flag = iv.ratio > HIGH ? 'hoch' : iv.ratio < LOW ? 'tief' : '';
    }
  });
  return { pts, intervals };
}

/** Hinweis zu einer Ablesung in Worten */
export function flagText(iv: Pick<Interval, 'flag' | 'ratio' | 'refKind'>, kind: MeterKind): string {
  const w = useWord(kind);
  if (iv.flag === 'minus') return 'Füllstand gestiegen: Lieferung fehlt?';
  if (!iv.flag || iv.ratio == null) return '';
  const ly = iv.refKind === 'vorjahr';
  if (iv.flag === 'hoch') return `${w} ${fmtNum(iv.ratio, 1)}-mal so hoch wie ${ly ? 'im Vorjahr' : 'üblich'}`;
  if (iv.ratio === 0) return kind === 'pv' ? 'Keine Produktion: Anlage prüfen' : `Kein ${w}: Zähler prüfen`;
  return `${w} nur ${Math.max(1, Math.round(iv.ratio * 100))} % ${ly ? 'des Vorjahres' : 'des Üblichen'}`;
}

/** Was eine neue Ablesung ergäbe (für die Anzeige beim Erfassen): Fehler wie in der Datenbank oder Verbrauch seit der letzten */
export function preview(m: Pick<Meter, 'mode' | 'factor' | 'kind'>, readings: MeterReading[],
  x: { kind: ReadingKind; value: number; old_value?: number | null; read_at: string; id?: string }): { error: string } | { interval: Interval | null } {
  const others = readings.filter((r) => r.id !== x.id);
  const t = Date.parse(x.read_at);
  if (!Number.isFinite(t)) return { error: 'Bitte einen gültigen Zeitpunkt angeben.' };
  // Lieferung und Ablesung dürfen denselben Zeitpunkt haben (die Lieferung zählt dann schon mit), zwei Ablesungen nicht
  if (others.some((r) => tms(r) === t && (r.kind === 'lieferung') === (x.kind === 'lieferung'))) return { error: 'Für diesen Zeitpunkt gibt es schon eine Ablesung.' };
  if (x.kind === 'lieferung') return { interval: null };
  if (m.mode === 'zaehler') {
    const line = others.filter((r) => r.kind !== 'lieferung').sort((a, b) => tms(a) - tms(b));
    const prev = [...line].reverse().find((r) => tms(r) < t), next = line.find((r) => tms(r) > t);
    const base = x.kind === 'wechsel' ? Number(x.old_value ?? NaN) : x.value;
    if (prev && base < Number(prev.value)) {
      return { error: `Der Stand ${fmtNum(base)} ist kleiner als die Ablesung vom ${dtCH(prev.read_at)} (${fmtNum(Number(prev.value))}). Ein Zählwerk läuft nicht rückwärts.`
        + (x.kind === 'wechsel' ? '' : ' Bei einem neuen Zähler «Zählerwechsel» wählen.') };
    }
    const nv = next ? Number(next.kind === 'wechsel' ? next.old_value : next.value) : null;
    if (next && nv != null && x.value > nv) return { error: `Der Stand ${fmtNum(x.value)} ist grösser als die spätere Ablesung vom ${dtCH(next.read_at)} (${fmtNum(nv)}).` };
  }
  const id = x.id ?? '__neu__';
  const fake = { ...(readings.find((r) => r.id === x.id) ?? {}), id, kind: x.kind, value: x.value, old_value: x.old_value ?? null, read_at: new Date(t).toISOString() } as MeterReading;
  const s = series(m, [...others, fake]);
  return { interval: s.intervals.find((iv) => iv.end.id === id) ?? null };
}

// ---------- Monate und Jahre ----------
const monthStart = (y: number, mo: number) => Date.parse(fromLocalInput(`${y}-${String(mo).padStart(2, '0')}-01T00:00`));
export const MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
export const MONTHS_LONG = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
export interface Period { value: number | null; partial: boolean }
/** Verbrauch von a bis b, soweit Ablesungen den Zeitraum abdecken (partial = nur ein Teil abgedeckt) */
export function periodUse(pts: Point[], a: number, b: number): Period {
  if (pts.length < 2) return { value: null, partial: false };
  const x = Math.max(a, pts[0].t), y = Math.min(b, pts[pts.length - 1].t);
  if (y <= x) return { value: null, partial: false };
  return { value: useBetween(pts, x, y), partial: x > a || y < b };
}
/** Verbrauch pro Monat eines Jahres (Schweizer Zeit) */
export const monthly = (pts: Point[], year: number): Period[] =>
  MONTHS.map((_, i) => periodUse(pts, monthStart(year, i + 1), i === 11 ? monthStart(year + 1, 1) : monthStart(year, i + 2)));
/** Verbrauch pro Kalenderjahr (neuestes zuerst) */
export function yearly(pts: Point[]): ({ year: number } & Period)[] {
  if (pts.length < 2) return [];
  const y0 = Number(dayCH(new Date(pts[0].t).toISOString()).slice(0, 4)), y1 = Number(dayCH(new Date(pts[pts.length - 1].t).toISOString()).slice(0, 4));
  const out: ({ year: number } & Period)[] = [];
  for (let y = y1; y >= y0; y--) { const p = periodUse(pts, monthStart(y, 1), monthStart(y + 1, 1)); if (p.value != null) out.push({ year: y, ...p }); }
  return out;
}

// ---------- Fällig, Eichung, Tank ----------
function addMonths(day: string, n: number) {
  const [y, m, d] = day.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return `${first.getUTCFullYear()}-${String(first.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
const MONTHS_OF: Record<Exclude<MeterCycle, 'woche' | 'keins'>, number> = { monat: 1, quartal: 3, halbjahr: 6, jahr: 12 };
/** Tag der nächsten Ablesung (JJJJ-MM-TT); null ohne Intervall, stillgelegt oder noch nie abgelesen */
export function dueDay(m: Pick<Meter, 'cycle' | 'last_at' | 'active'>): string | null {
  if (!m.active || m.cycle === 'keins' || !m.last_at) return null;
  const d = dayCH(m.last_at);
  return m.cycle === 'woche' ? shiftDay(d, 7) : addMonths(d, MONTHS_OF[m.cycle]);
}
export type DueState = 'faellig' | 'bald' | 'ok' | 'keins';
/** fällig (auch: noch nie abgelesen), bald (in den nächsten 3 Tagen), ok oder keins (nach Bedarf, stillgelegt) */
export function dueState(m: Pick<Meter, 'cycle' | 'last_at' | 'active'>, today: string): DueState {
  if (!m.active || m.cycle === 'keins') return 'keins';
  const d = dueDay(m);
  if (!d || d <= today) return 'faellig';
  return d <= shiftDay(today, 3) ? 'bald' : 'ok';
}
export function dueText(m: Pick<Meter, 'cycle' | 'last_at' | 'active'>, today: string): string {
  if (!m.active) return 'Stillgelegt';
  if (!m.last_at) return 'Noch nie abgelesen';
  if (m.cycle === 'keins') return 'Ablesen nach Bedarf';
  const d = dueDay(m)!;
  return d < today ? `Ablesung fällig seit ${dateCH(d)}` : d === today ? 'Ablesung heute fällig' : `Nächste Ablesung am ${dateCH(d)}`;
}
export type CalibState = 'abgelaufen' | 'bald' | 'ok' | null;
/** Eichung: abgelaufen, bald (in 90 Tagen) oder ok; null ohne Datum */
export const calibState = (m: Pick<Meter, 'calib_until'>, today: string): CalibState =>
  !m.calib_until ? null : m.calib_until < today ? 'abgelaufen' : m.calib_until <= shiftDay(today, 90) ? 'bald' : 'ok';
/** Füllstand in Prozent des Tankinhalts */
export const tankPct = (m: Pick<Meter, 'mode' | 'capacity' | 'last_value'>) =>
  m.mode === 'bestand' && m.capacity && m.last_value != null ? Math.max(0, Math.round((Number(m.last_value) / Number(m.capacity)) * 100)) : null;
/** Tank unter 20 %: nachbestellen */
export const TANK_LOW = 20;

// ---------- Übersicht ----------
/** Was die Übersicht pro Messstelle braucht: letzter Hinweis aus den Ablesungen */
export interface MeterInfo { last: Interval | null }
export function meterInfo(m: Meter, readings: MeterReading[]): MeterInfo {
  const s = series(m, readings.filter((r) => r.meter_id === m.id));
  return { last: s.intervals[s.intervals.length - 1] ?? null };
}
/** Auffällig: letzte Ablesung weicht ab oder Tank fast leer */
export const odd = (m: Meter, info: MeterInfo | undefined) => m.active && (!!info?.last?.flag || (tankPct(m) ?? 100) < TANK_LOW);

export interface MeterStats { active: number; due: number; soon: number; odd: number; calib: number }
export function meterStats(list: Meter[], infos: Map<string, MeterInfo>, today: string): MeterStats {
  const s: MeterStats = { active: 0, due: 0, soon: 0, odd: 0, calib: 0 };
  for (const m of list) {
    if (!m.active) continue;
    s.active++;
    const d = dueState(m, today);
    if (d === 'faellig') s.due++; else if (d === 'bald') s.soon++;
    if (odd(m, infos.get(m.id))) s.odd++;
    const c = calibState(m, today);
    if (c === 'abgelaufen' || c === 'bald') s.calib++;
  }
  return s;
}

export type StatusFilter = 'aktiv' | 'faellig' | 'auffaellig' | 'eichung' | 'stillgelegt' | 'alle';
export const STATUS_FILTERS: [StatusFilter, string][] = [
  ['aktiv', 'Alle aktiven'], ['faellig', 'Fällig'], ['auffaellig', 'Auffällig'], ['eichung', 'Eichung fällig'], ['stillgelegt', 'Stillgelegt'], ['alle', 'Alle, auch stillgelegte']
];
export interface MeterFilter { status: StatusFilter; object: string; kind: '' | MeterKind; q: string }
export const NO_FILTER: MeterFilter = { status: 'aktiv', object: '', kind: '', q: '' };

/** Filter: Status, Objekt (Kunden-ID oder «ohne»), Art, Suche (Nummer, Bezeichnung, Zählernummer, Ort, Objekt; auch ohne Umlaute) */
export function filterMeters<T extends Meter>(list: T[], f: MeterFilter, infos: Map<string, MeterInfo>, today: string): T[] {
  const words = fold(f.q).split(/\s+/).filter(Boolean);
  return list.filter((m) => {
    if (f.status === 'stillgelegt' ? m.active : f.status !== 'alle' && !m.active) return false;
    if (f.status === 'faellig' && dueState(m, today) !== 'faellig') return false;
    if (f.status === 'auffaellig' && !odd(m, infos.get(m.id))) return false;
    if (f.status === 'eichung' && !['abgelaufen', 'bald'].includes(String(calibState(m, today)))) return false;
    if (f.object === 'ohne' ? !!m.customer_id || !!m.object_name : f.object && m.customer_id !== f.object) return false;
    if (f.kind && m.kind !== f.kind) return false;
    if (words.length) {
      const hay = fold([fmtMeter(m.no), String(m.no), m.label, m.meter_no, m.location, m.object_name, KIND[m.kind], m.unit, m.notes].join(' '));
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return true;
  });
}

/** Nach Objekt gruppieren (Objekte nach Name, «Ohne Objekt» am Schluss), innerhalb nach Nummer */
export function byObject<T extends Meter>(list: T[]): { object: string; meters: T[] }[] {
  const g = new Map<string, T[]>();
  for (const m of list) {
    const o = m.object_name || '';
    if (!g.has(o)) g.set(o, []);
    g.get(o)!.push(m);
  }
  return [...g.entries()]
    .sort(([a], [b]) => (!a ? 1 : !b ? -1 : a.localeCompare(b, 'de-CH')))
    .map(([object, meters]) => ({ object, meters: meters.sort((x, y) => x.no - y.no) }));
}

// ---------- Bericht ----------
export interface ReportRow {
  meter: Meter; readings: MeterReading[];
  first: MeterReading | null; last: MeterReading | null;
  /** Verbrauch zwischen erster und letzter Ablesung im Zeitraum (mit Wechsel und Lieferungen) */
  use: number | null;
  /** gleicher Zeitraum ein Jahr früher (zwischen den Ablesungen geschätzt) */
  prev: number | null;
  /** Ablesungen im Zeitraum mit ihrem Verbrauch */
  rows: { r: MeterReading; iv: Interval | null }[];
}
/** Bericht für einen Zeitraum (from, to: JJJJ-MM-TT, Schweizer Zeit, beide Tage eingeschlossen) */
export function report(meters: Meter[], readings: MeterReading[], from: string, to: string): ReportRow[] {
  const a = Date.parse(fromLocalInput(`${from}T00:00`)), b = Date.parse(fromLocalInput(`${shiftDay(to, 1)}T00:00`));
  return meters.map((m) => {
    const own = readings.filter((r) => r.meter_id === m.id);
    const s = series(m, own);
    const inside = own.filter((r) => tms(r) >= a && tms(r) < b).sort((x, y) => tms(x) - tms(y));
    const line = inside.filter((r) => (m.mode === 'bestand' ? r.kind === 'ablesung' : r.kind !== 'lieferung'));
    const first = line[0] ?? null, last = line[line.length - 1] ?? null;
    const use = first && last && first !== last ? useBetween(s.pts, tms(first), tms(last)) : null;
    const prev = first && last && first !== last ? useBetween(s.pts, tms(first) - YEAR, tms(last) - YEAR) : null;
    const rows = inside.map((r) => ({ r, iv: s.intervals.find((iv) => iv.end.id === r.id) ?? null }));
    return { meter: m, readings: inside, first, last, use, prev, rows };
  });
}
/** Veränderung gegenüber dem Vorjahr in Prozent (gerundet); null ohne Vergleich */
export const change = (use: number | null, prev: number | null) => (use == null || prev == null || prev <= 0 ? null : Math.round(((use - prev) / prev) * 100));
export const changeText = (p: number | null) => (p == null ? '–' : `${p > 0 ? '+' : p < 0 ? '−' : '±'}${Math.abs(p)} %`);

/** Eine Ablesung in Worten (Stand, Wechsel oder Lieferung) */
export function readingText(r: MeterReading, unit: string): string {
  if (r.kind === 'wechsel') return `Zählerwechsel: alter Zähler ${fmtQty(r.old_value, unit)}, neuer Zähler ab ${fmtQty(r.value, unit)}${r.new_meter_no ? ` (Nr. ${r.new_meter_no})` : ''}`;
  if (r.kind === 'lieferung') return `Lieferung + ${fmtQty(r.value, unit)}`;
  return fmtQty(r.value, unit);
}

const cell = (v: string | number) => {
  const s = String(v ?? '');
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[";\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
/** Zahl für Excel (Schweizer Excel: Punkt als Dezimaltrennzeichen, ohne Tausendertrennung) */
const xn = (n: number | null | undefined) => (n == null || !Number.isFinite(Number(n)) ? '' : String(r3(Number(n))));
/** CSV für Excel (Semikolon, mit BOM): alle Ablesungen im Zeitraum mit Verbrauch */
export function readingsCsv(rows: ReportRow[]): string {
  const head = ['Nr.', 'Messstelle', 'Objekt', 'Art', 'Zählernummer', 'Einheit', 'Datum', 'Zeit', 'Eintrag', 'Stand', 'Endstand alter Zähler', 'Lieferung',
    'Verbrauch seit letzter Ablesung', 'Tage', 'Verbrauch pro Tag', 'Hinweis', 'Abgelesen von', 'Notiz'];
  const out: (string | number)[][] = [];
  for (const x of rows) {
    const m = x.meter;
    for (const { r, iv } of x.rows) {
      out.push([fmtMeter(m.no), m.label, m.object_name, KIND[m.kind], m.meter_no, m.unit, dateCH(dayCH(r.read_at)), timeCH(r.read_at), READING[r.kind],
        r.kind === 'lieferung' ? '' : xn(r.value), r.kind === 'wechsel' ? xn(r.old_value) : '', r.kind === 'lieferung' ? xn(r.value) : '',
        iv ? xn(iv.use) : '', iv ? xn(Math.round(iv.days * 10) / 10) : '', iv ? xn(iv.perDay) : '', iv ? flagText(iv, m.kind) : '', r.person_name, r.note.replace(/\s+/g, ' ')]);
    }
  }
  return '﻿' + [head, ...out].map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n';
}

// ---------- QR-Code ----------
/** Adresse im QR-Code des Etiketts: öffnet die Messstelle zum Ablesen (#/z/ID) */
export function meterUrl(base: string, id: string) {
  const b = base.replace(/[#?].*$/, '');
  return `${/\.html?$/.test(b) || b.endsWith('/') ? b : b + '/'}#/z/${id}`;
}
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
/** Messstelle aus einem QR-Code (Adresse) oder einer Eingabe («Z-12», «12») lesen */
export function readMeter(text: string): { id: string } | { no: number } | null {
  const t = text.trim();
  const m = t.match(/#\/z\/([0-9a-z-]{1,40})(?:[?#/]|$)/i) ?? (UUID.test(t) && t.length <= 40 ? [t, t.match(UUID)![0]] : null);
  if (m) return { id: m[1].toLowerCase() };
  const n = t.match(/^\s*z?\s*-?\s*(\d{1,6})\s*$/i);
  return n ? { no: Number(n[1]) } : null;
}
