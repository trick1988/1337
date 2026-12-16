// Objektbuch: Raumarten, Bodenbeläge, Intervalle (Text, Ausführungen pro Jahr), Geltungsbereich einer Leistung (Raum, Raumart, ganzes
// Objekt), Zeit pro Ausführung (feste Minuten und/oder Leistungswert m²/h), Stunden pro Monat, Preis (Stundensatz, Zuschlag, Material),
// Wochenplan, Standardleistungen pro Raumart, Räume aus Excel einfügen, Geschosse sortieren und CSV – wie in 0042_objektbuch.sql.
import type { FloorCover, ObjBook, ObjCalc, ObjRoom, ObjTask, RoomKind, TaskFreq } from '../../lib/data';
import { chf } from '../../lib/format';
import { WD } from '../shared';
import { fmtNum, parseNum } from '../zaehler/zaehler';

export { chf, fmtNum, parseNum };

export const ROOM_KINDS: RoomKind[] = ['buero', 'sitzung', 'empfang', 'korridor', 'treppe', 'lift', 'sanitaer', 'garderobe', 'kueche', 'aufenthalt',
  'lager', 'technik', 'schule', 'praxis', 'wohnen', 'aussen', 'garage', 'andere'];
export const ROOM_KIND: Record<RoomKind, string> = {
  buero: 'Büro', sitzung: 'Sitzungszimmer', empfang: 'Eingang / Empfang', korridor: 'Korridor / Verkehrsfläche', treppe: 'Treppenhaus', lift: 'Lift',
  sanitaer: 'Sanitär / WC', garderobe: 'Garderobe / Dusche', kueche: 'Küche / Teeküche', aufenthalt: 'Aufenthalt / Kantine', lager: 'Lager / Archiv',
  technik: 'Technikraum', schule: 'Schulzimmer', praxis: 'Praxis / Behandlung', wohnen: 'Wohnung', aussen: 'Aussenbereich', garage: 'Tiefgarage / Garage', andere: 'Andere'
};
/** Mehrzahl für «Alle Büros (3 Räume)» */
export const ROOM_KIND_PL: Record<RoomKind, string> = {
  buero: 'Büros', sitzung: 'Sitzungszimmer', empfang: 'Eingänge / Empfang', korridor: 'Korridore', treppe: 'Treppenhäuser', lift: 'Lifte',
  sanitaer: 'Sanitärräume', garderobe: 'Garderoben / Duschen', kueche: 'Küchen', aufenthalt: 'Aufenthaltsräume', lager: 'Lager / Archive',
  technik: 'Technikräume', schule: 'Schulzimmer', praxis: 'Praxisräume', wohnen: 'Wohnungen', aussen: 'Aussenbereiche', garage: 'Garagen', andere: 'übrigen Räume'
};
export const COVERS: FloorCover[] = ['teppich', 'elastisch', 'stein', 'holz', 'beton', 'andere'];
export const COVER: Record<FloorCover, string> = {
  '': '–', teppich: 'Teppich', elastisch: 'Linoleum / PVC', stein: 'Platten / Stein', holz: 'Parkett / Holz', beton: 'Beton / Kunstharz', andere: 'Anderer Belag'
};
export const FREQS: TaskFreq[] = ['woche', 'monat', 'quartal', 'jahr', 'bedarf'];
export const FREQ: Record<TaskFreq, string> = { woche: 'pro Woche', monat: 'pro Monat', quartal: 'pro Quartal', jahr: 'pro Jahr', bedarf: 'nach Bedarf' };
/** Einheit für «alle n …» */
const EVERY: Record<TaskFreq, [string, string]> = { woche: ['Woche', 'Wochen'], monat: ['Monat', 'Monate'], quartal: ['Quartal', 'Quartale'], jahr: ['Jahr', 'Jahre'], bedarf: ['', ''] };
export const WEEKS_PER_MONTH = 52 / 12;

const r2 = (n: number) => Math.round(n * 100) / 100;
/** Schweizer Rundung auf 5 Rappen */
export const round5 = (n: number) => Math.round(n * 20) / 20;

// ---------- Intervall ----------
export type Interval = Pick<ObjTask, 'freq' | 'times' | 'every' | 'days'>;

/** Wochentage als Text: zusammenhängende ab 3 Tagen als Bereich (Mo–Mi, Fr) */
export function dayList(days: number[]): string {
  const d = [...new Set(days)].filter((x) => x >= 1 && x <= 7).sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < d.length;) {
    let j = i;
    while (j + 1 < d.length && d[j + 1] === d[j] + 1) j++;
    if (j - i >= 2) out.push(`${WD[d[i] - 1]}–${WD[d[j] - 1]}`);
    else for (let k = i; k <= j; k++) out.push(WD[d[k] - 1]);
    i = j + 1;
  }
  return out.join(', ');
}

/** Intervall so, wie es die Datenbank speichert (Wochentage sortiert, Anzahl = Anzahl Tage, «nach Bedarf» ohne Anzahl) */
export function normInterval(t: Interval): Interval {
  const freq = t.freq;
  let days = freq === 'woche' ? [...new Set(t.days ?? [])].filter((x) => x >= 1 && x <= 7).sort((a, b) => a - b) : [];
  let times = Math.max(1, Math.round(Number(t.times) || 1)), every = Math.max(1, Math.round(Number(t.every) || 1));
  if (freq === 'woche' && days.length) times = days.length;
  if (freq === 'bedarf') { times = 1; every = 1; days = []; }
  return { freq, times, every, days };
}

export function freqText(t0: Interval): string {
  const t = normInterval(t0), n = t.times, e = t.every;
  if (t.freq === 'bedarf') return 'nach Bedarf';
  if (t.freq === 'woche') {
    const dt = t.days.length ? ` (${dayList(t.days)})` : '';
    if (e > 1) return `${t.days.length || n === 1 ? '' : n + '× '}alle ${e} Wochen${dt}`;
    const j = t.days.join(',');
    if (j === '1,2,3,4,5,6,7') return 'täglich';
    if (j === '1,2,3,4,5') return 'täglich (Mo–Fr)';
    if (j === '1,2,3,4,5,6') return 'täglich (Mo–Sa)';
    return `${n}× pro Woche${dt}`;
  }
  const [one, many] = EVERY[t.freq];
  if (e > 1) return `${n > 1 ? n + '× ' : ''}alle ${e} ${many}`;
  return `${n}× pro ${one}`;
}

/** Ausführungen pro Jahr (nach Bedarf: 0, zählt nicht in die Stunden) */
export function perYear(t0: Interval): number {
  const t = normInterval(t0);
  switch (t.freq) {
    case 'woche': return (t.times * 52) / t.every;
    case 'monat': return (t.times * 12) / t.every;
    case 'quartal': return (t.times * 4) / t.every;
    case 'jahr': return t.times / t.every;
    default: return 0;
  }
}
export const perMonth = (t: Interval) => perYear(t) / 12;

/** Schnellwahl für das Intervall */
export const PRESETS: { label: string; v: Interval }[] = [
  { label: 'täglich Mo–Fr', v: { freq: 'woche', times: 5, every: 1, days: [1, 2, 3, 4, 5] } },
  { label: '3× pro Woche', v: { freq: 'woche', times: 3, every: 1, days: [1, 3, 5] } },
  { label: '2× pro Woche', v: { freq: 'woche', times: 2, every: 1, days: [1, 4] } },
  { label: '1× pro Woche', v: { freq: 'woche', times: 1, every: 1, days: [1] } },
  { label: 'alle 2 Wochen', v: { freq: 'woche', times: 1, every: 2, days: [1] } },
  { label: '1× pro Monat', v: { freq: 'monat', times: 1, every: 1, days: [] } },
  { label: '1× pro Quartal', v: { freq: 'quartal', times: 1, every: 1, days: [] } },
  { label: '2× pro Jahr', v: { freq: 'jahr', times: 2, every: 1, days: [] } },
  { label: '1× pro Jahr', v: { freq: 'jahr', times: 1, every: 1, days: [] } },
  { label: 'nach Bedarf', v: { freq: 'bedarf', times: 1, every: 1, days: [] } }
];
export const samePreset = (a: Interval, b: Interval) => JSON.stringify(normInterval(a)) === JSON.stringify(normInterval(b));

// ---------- Geschosse und Räume ----------
const low = (s: string | null | undefined) => (s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Reihenfolge der Geschosse: 2. UG, 1. UG, EG, 1. OG, 2. OG, DG; Unbekanntes danach, ohne Geschoss zuletzt */
export function floorRank(f: string | null | undefined): number {
  const s = low(f).replace(/\s+/g, '');
  if (!s) return 1000;
  let m = s.match(/^(\d+)\.?(ug|u|kg)$/) ?? s.match(/^(ug|u)(\d+)$/);
  if (m) return -Number(/\d/.test(m[1]) ? m[1] : m[2]);
  if (/^(ug|kg|keller|untergeschoss|souterrain)$/.test(s)) return -1;
  if (/^(eg|e|erdgeschoss|parterre|pt|hp|hochparterre|0)$/.test(s)) return 0;
  m = s.match(/^(\d+)\.?(og|o|stock)$/) ?? s.match(/^(og|o)(\d+)$/);
  if (m) return Number(/\d/.test(m[1]) ? m[1] : m[2]);
  if (/^(og|obergeschoss)$/.test(s)) return 1;
  if (/^(dg|dach|dachgeschoss|attika|estrich)$/.test(s)) return 90;
  if (/^-?\d+$/.test(s)) return Number(s);
  return 500;
}
export function sortRooms<T extends Pick<ObjRoom, 'floor' | 'name' | 'sort'>>(rooms: T[]): T[] {
  return [...rooms].sort((a, b) => floorRank(a.floor) - floorRank(b.floor) || a.floor.localeCompare(b.floor, 'de')
    || (a.sort ?? 0) - (b.sort ?? 0) || a.name.localeCompare(b.name, 'de', { numeric: true }));
}
export const roomLabel = (r: Pick<ObjRoom, 'floor' | 'name'>) => (r.floor ? `${r.floor} · ${r.name}` : r.name);
export const sumArea = (rooms: Pick<ObjRoom, 'area'>[]) => r2(rooms.reduce((s, r) => s + (Number(r.area) || 0), 0));
export const fmtArea = (n: number | null | undefined) => (n == null || !Number(n) ? '–' : `${fmtNum(Number(n), 1)} m²`);

/** Geschosse mit ihren Räumen (Reihenfolge wie im Gebäude) */
export function byFloor<T extends ObjRoom>(rooms: T[]): { floor: string; rooms: T[]; area: number }[] {
  const out: { floor: string; rooms: T[]; area: number }[] = [];
  for (const r of sortRooms(rooms)) {
    const g = out.find((x) => x.floor === r.floor) ?? (out.push({ floor: r.floor, rooms: [], area: 0 }), out[out.length - 1]);
    g.rooms.push(r);
  }
  out.forEach((g) => { g.area = sumArea(g.rooms); });
  return out;
}
/** Raumarten mit Anzahl und Fläche */
export function byKind(rooms: ObjRoom[]): { kind: RoomKind; count: number; area: number }[] {
  return ROOM_KINDS.map((kind) => { const rs = rooms.filter((r) => r.kind === kind); return { kind, count: rs.length, area: sumArea(rs) }; }).filter((x) => x.count > 0);
}

// ---------- Geltungsbereich und Zeit ----------
export type TaskLike = Pick<ObjTask, 'room_id' | 'room_kind' | 'minutes' | 'perf'> & Interval;
export function scopeRooms(t: Pick<ObjTask, 'room_id' | 'room_kind'>, rooms: ObjRoom[]): ObjRoom[] {
  if (t.room_id) return rooms.filter((r) => r.id === t.room_id);
  if (t.room_kind) return rooms.filter((r) => r.kind === t.room_kind);
  return rooms;
}
const raeume = (n: number) => (n === 1 ? '1 Raum' : `${n} Räume`);
export function scopeText(t: Pick<ObjTask, 'room_id' | 'room_kind'>, rooms: ObjRoom[]): string {
  if (t.room_id) { const r = rooms.find((x) => x.id === t.room_id); return r ? roomLabel(r) : 'Raum entfernt'; }
  if (t.room_kind) { const n = rooms.filter((r) => r.kind === t.room_kind).length; return `Alle ${ROOM_KIND_PL[t.room_kind]} (${raeume(n)})`; }
  return 'Ganzes Objekt';
}
/** Schlüssel für Gruppen: o = ganzes Objekt, k:<Raumart>, r:<Raum> */
export const scopeKey = (t: Pick<ObjTask, 'room_id' | 'room_kind'>) => (t.room_id ? 'r:' + t.room_id : t.room_kind ? 'k:' + t.room_kind : 'o');

/** Minuten pro Ausführung: feste Minuten (bei einer Raumart je Raum) plus Fläche ÷ Leistungswert */
export function execMinutes(t: TaskLike, rooms: ObjRoom[]): number {
  const sc = scopeRooms(t, rooms);
  const fixed = (Number(t.minutes) || 0) * (t.room_kind && !t.room_id ? sc.length : 1);
  const perf = Number(t.perf) || 0;
  return r2(fixed + (perf > 0 ? (sumArea(sc) / perf) * 60 : 0));
}
export const monthMinutes = (t: TaskLike, rooms: ObjRoom[]) => perMonth(t) * execMinutes(t, rooms);
/** Hinweis, wenn eine Leistung keine Zeit ergibt */
export function taskWarn(t: TaskLike, rooms: ObjRoom[]): string {
  const sc = scopeRooms(t, rooms);
  if (t.room_kind && !t.room_id && !sc.length) return `Im Objekt gibt es keine Räume der Art «${ROOM_KIND[t.room_kind]}».`;
  if (t.room_id && !sc.length) return 'Der Raum wurde entfernt.';
  if (t.freq === 'bedarf') return '';
  if (!(Number(t.minutes) > 0) && !(Number(t.perf) > 0)) return 'Ohne Zeitangabe: zählt nicht in die Stunden.';
  if (Number(t.perf) > 0 && !(Number(t.minutes) > 0) && !sumArea(sc)) return 'Leistungswert ohne Fläche: bitte die Fläche der Räume angeben.';
  return '';
}

/** Minuten als Text: 45 min, 1 h 30 min */
export function fmtMin(m: number): string {
  const v = Math.round(m);
  if (m > 0 && v < 1) return '< 1 min';
  if (v < 60) return `${v} min`;
  const h = Math.floor(v / 60), mm = v % 60;
  return mm ? `${h} h ${mm} min` : `${h} h`;
}
export const fmtHours = (min: number) => (min > 0 && min < 3 ? '< 0.1 h' : `${fmtNum(r2(min / 60), 1)} h`);

// ---------- Summen und Preis ----------
export interface Totals { rooms: number; area: number; minMonth: number; hMonth: number; hWeek: number; tasks: number }
export function totals(rooms: ObjRoom[], tasks: ObjTask[]): Totals {
  const minMonth = tasks.reduce((s, t) => s + monthMinutes(t, rooms), 0);
  return { rooms: rooms.length, area: sumArea(rooms), minMonth, hMonth: r2(minMonth / 60), hWeek: r2(minMonth / 60 / WEEKS_PER_MONTH), tasks: tasks.length };
}
export interface Price { hours: number; labor: number; extra: number; material: number; month: number; year: number; perM2: number | null; perHour: number | null }
export function price(calc: Pick<ObjCalc, 'rate' | 'extra_pct' | 'material'> | null | undefined, minMonth: number, area: number): Price {
  const hours = r2(minMonth / 60), rate = Number(calc?.rate) || 0, pct = Number(calc?.extra_pct) || 0, material = Number(calc?.material) || 0;
  const labor = r2((minMonth / 60) * rate), extra = r2(labor * pct / 100);
  const month = round5(labor + extra + material);
  return { hours, labor, extra, material, month, year: r2(month * 12), perM2: area > 0 ? r2(month / area) : null, perHour: hours > 0 ? r2(month / hours) : null };
}

// ---------- Gruppen der Leistungen ----------
export interface TaskGroup { key: string; label: string; kind: 'objekt' | 'art' | 'raum'; tasks: ObjTask[]; minMonth: number }
const bySort = (a: ObjTask, b: ObjTask) => (a.sort ?? 0) - (b.sort ?? 0) || a.title.localeCompare(b.title, 'de');
export function groupTasks(tasks: ObjTask[], rooms: ObjRoom[]): TaskGroup[] {
  const out: TaskGroup[] = [];
  const push = (key: string, label: string, kind: TaskGroup['kind'], list: ObjTask[]) => {
    if (list.length) out.push({ key, label, kind, tasks: [...list].sort(bySort), minMonth: list.reduce((s, t) => s + monthMinutes(t, rooms), 0) });
  };
  push('o', 'Ganzes Objekt', 'objekt', tasks.filter((t) => !t.room_id && !t.room_kind));
  for (const k of ROOM_KINDS) push('k:' + k, scopeText({ room_id: null, room_kind: k }, rooms), 'art', tasks.filter((t) => !t.room_id && t.room_kind === k));
  for (const r of sortRooms(rooms)) push('r:' + r.id, roomLabel(r), 'raum', tasks.filter((t) => t.room_id === r.id));
  const lost = tasks.filter((t) => t.room_id && !rooms.some((r) => r.id === t.room_id));
  push('r:-', 'Raum entfernt', 'raum', lost);
  return out;
}

// ---------- Wochenplan ----------
export interface PlanItem { task: ObjTask; scope: string; minutes: number; note: string }
export interface WeekPlan { days: PlanItem[][]; dayMin: number[]; flex: PlanItem[]; periodic: PlanItem[]; need: PlanItem[] }
export function weekPlan(tasks: ObjTask[], rooms: ObjRoom[]): WeekPlan {
  const days: PlanItem[][] = Array.from({ length: 7 }, () => []);
  const flex: PlanItem[] = [], periodic: PlanItem[] = [], need: PlanItem[] = [];
  const groups = groupTasks(tasks, rooms);
  for (const g of groups) {
    for (const t of g.tasks) {
      const n = normInterval(t);
      const item: PlanItem = { task: t, scope: scopeText(t, rooms), minutes: execMinutes(t, rooms), note: n.every > 1 ? freqText(n) : '' };
      if (n.freq === 'woche' && n.days.length) n.days.forEach((d) => days[d - 1].push(item));
      else if (n.freq === 'woche') flex.push({ ...item, note: freqText(n) });
      else if (n.freq === 'bedarf') need.push(item);
      else periodic.push({ ...item, note: freqText(n) });
    }
  }
  const rank: Record<TaskFreq, number> = { woche: 0, monat: 1, quartal: 2, jahr: 3, bedarf: 4 };
  periodic.sort((a, b) => rank[a.task.freq] - rank[b.task.freq] || perYear(b.task) - perYear(a.task));
  return { days, dayMin: days.map((d) => d.reduce((s, x) => s + x.minutes, 0)), flex, periodic, need };
}

// ---------- Standardleistungen ----------
export interface CatItem { title: string; freq: TaskFreq; times?: number; every?: number; days?: number[]; minutes?: number; perf?: number }
const MOFR = [1, 2, 3, 4, 5];
const ct = (title: string, iv: Partial<Interval>, time: { min?: number; perf?: number }): CatItem =>
  ({ title, freq: iv.freq ?? 'woche', times: iv.times ?? 1, every: iv.every ?? 1, days: iv.days ?? [], minutes: time.min, perf: time.perf });
const daily = { freq: 'woche' as const, days: MOFR }, w2 = { freq: 'woche' as const, days: [1, 4] }, w1 = (d = 1) => ({ freq: 'woche' as const, days: [d] });
const m1 = { freq: 'monat' as const }, q1 = { freq: 'quartal' as const }, y2 = { freq: 'jahr' as const, times: 2 };
/** Übliche Leistungen der Unterhaltsreinigung mit Richtwerten (Minuten je Raum bzw. m² pro Stunde) – im Objekt anpassen */
export const CATALOG: Record<RoomKind | 'objekt', CatItem[]> = {
  objekt: [ct('Abfall und Altpapier zur Sammelstelle bringen', daily, { min: 10 }), ct('Kontrollgang, Mängel melden', w1(5), { min: 10 })],
  buero: [ct('Papierkörbe leeren, Abfall trennen', daily, { min: 1 }), ct('Böden saugen bzw. feucht wischen', w2, { perf: 250 }),
    ct('Freie Arbeitsflächen feucht reinigen', w1(1), { min: 3 }), ct('Türen, Griffe und Schalter reinigen', w1(3), { min: 1 }),
    ct('Heizkörper und Fensterbänke abstauben, Spinnweben entfernen', m1, { perf: 400 }), ct('Fenster innen und aussen reinigen', y2, { perf: 80 })],
  sitzung: [ct('Tische reinigen, Stühle ausrichten', daily, { min: 3 }), ct('Whiteboard reinigen', w1(1), { min: 2 }), ct('Boden saugen bzw. feucht wischen', w2, { perf: 250 }),
    ct('Fenster innen und aussen reinigen', y2, { perf: 80 })],
  empfang: [ct('Glas der Eingangstüre beidseitig reinigen', daily, { min: 3 }), ct('Sauberlaufzone saugen', daily, { perf: 300 }),
    ct('Boden feucht wischen', daily, { perf: 300 }), ct('Briefkästen und Klingelanlage reinigen', w1(1), { min: 3 })],
  korridor: [ct('Boden saugen bzw. feucht wischen', w2, { perf: 400 }), ct('Fingerabdrücke an Glastüren entfernen', w1(1), { min: 2 }),
    ct('Handläufe, Schalter und Türgriffe reinigen', w1(3), { min: 2 })],
  treppe: [ct('Treppen und Podeste feucht wischen', w1(2), { perf: 120 }), ct('Handläufe und Geländer reinigen', w1(2), { min: 5 }),
    ct('Fenster im Treppenhaus reinigen', y2, { perf: 80 })],
  lift: [ct('Liftkabine reinigen (Boden, Wände, Spiegel, Tableau)', w2, { min: 8 }), ct('Lifttüren und Schwellen reinigen', w1(1), { min: 3 })],
  sanitaer: [ct('WC, Urinale und Lavabos reinigen und desinfizieren', daily, { min: 8 }), ct('Spiegel und Armaturen reinigen', daily, { min: 2 }),
    ct('Papier und Seife auffüllen', daily, { min: 2 }), ct('Boden nass reinigen', daily, { perf: 80 }), ct('Wandplatten abwaschen, entkalken', m1, { perf: 40 })],
  garderobe: [ct('Duschen reinigen und entkalken', daily, { min: 6 }), ct('Boden nass reinigen', daily, { perf: 100 }), ct('Bänke und Kästen aussen reinigen', w1(1), { min: 3 })],
  kueche: [ct('Geschirrspüler ein- und ausräumen', daily, { min: 5 }), ct('Arbeitsflächen, Spüle und Fronten reinigen', daily, { min: 4 }),
    ct('Kaffeemaschine aussen reinigen', daily, { min: 2 }), ct('Boden feucht wischen', daily, { perf: 150 }), ct('Kühlschrank leeren und reinigen', m1, { min: 15 })],
  aufenthalt: [ct('Tische und Stühle reinigen', daily, { perf: 200 }), ct('Abfall leeren', daily, { min: 2 }), ct('Boden feucht wischen', daily, { perf: 250 })],
  lager: [ct('Abfall leeren', w1(1), { min: 1 }), ct('Boden saugen bzw. wischen', m1, { perf: 400 })],
  technik: [ct('Boden wischen', q1, { perf: 400 })],
  schule: [ct('Papierkörbe leeren', daily, { min: 1 }), ct('Wandtafel reinigen', daily, { min: 2 }), ct('Boden saugen bzw. feucht wischen', daily, { perf: 250 }),
    ct('Tische und Stühle feucht reinigen', w1(5), { min: 5 }), ct('Fenster innen und aussen reinigen', y2, { perf: 80 })],
  praxis: [ct('Liegen und Kontaktflächen desinfizieren', daily, { min: 5 }), ct('Abfall entsorgen (Sonderabfall getrennt)', daily, { min: 2 }),
    ct('Boden nass reinigen', daily, { perf: 150 })],
  wohnen: [ct('Böden saugen und feucht wischen', w1(1), { perf: 150 }), ct('Bad und WC reinigen', w1(1), { min: 20 }), ct('Küche reinigen', w1(1), { min: 15 }),
    ct('Staub wischen', w1(1), { perf: 200 })],
  aussen: [ct('Eingangsbereich wischen, Abfall auflesen', w1(1), { perf: 600 }), ct('Abfallbehälter leeren', w1(1), { min: 3 })],
  garage: [ct('Ein- und Ausfahrt reinigen', m1, { min: 20 }), ct('Tiefgarage maschinell reinigen', q1, { perf: 1000 })],
  andere: [ct('Boden reinigen', w1(1), { perf: 250 })]
};
const same = (a: string, b: string) => low(a).replace(/\s+/g, ' ').trim() === low(b).replace(/\s+/g, ' ').trim();
export interface CatGroup { key: RoomKind | 'objekt'; label: string; items: (CatItem & { have: boolean })[] }
/** Vorschläge für die Raumarten im Objekt (und das ganze Objekt); «have»: gibt es im Objekt schon */
export function catalogFor(rooms: ObjRoom[], tasks: ObjTask[]): CatGroup[] {
  const kinds = ROOM_KINDS.filter((k) => rooms.some((r) => r.kind === k));
  return (['objekt', ...kinds] as (RoomKind | 'objekt')[]).map((key) => ({
    key,
    label: key === 'objekt' ? 'Ganzes Objekt' : scopeText({ room_id: null, room_kind: key }, rooms),
    items: CATALOG[key].map((c) => ({
      ...c, have: tasks.some((x) => !x.room_id && (key === 'objekt' ? !x.room_kind : x.room_kind === key) && same(x.title, c.title))
    }))
  }));
}
/** Zeile zum Einfügen einer Standardleistung */
export function catalogRow(key: RoomKind | 'objekt', c: CatItem, sort: number): Record<string, unknown> {
  const iv = normInterval({ freq: c.freq, times: c.times ?? 1, every: c.every ?? 1, days: c.days ?? [] });
  return { room_id: null, room_kind: key === 'objekt' ? null : key, title: c.title, ...iv, minutes: c.minutes ?? 0, perf: c.perf ?? null, notes: '', sort };
}

// ---------- Räume einfügen (aus Excel oder einer Liste) ----------
const KIND_WORDS: [RegExp, RoomKind][] = [
  [/sitzung|besprech|konferenz|meeting/, 'sitzung'], [/empfang|eingang|foyer|entree|lobby|windfang/, 'empfang'],
  [/treppe/, 'treppe'], [/lift|aufzug/, 'lift'], [/garderobe|dusche|umkleide/, 'garderobe'],
  [/\bwc\b|sanit|toilette|\bbad\b|pissoir|urinal/, 'sanitaer'], [/kuche|kitchen|kaffee|pantry/, 'kueche'],
  [/aufenthalt|kantine|cafeteria|pausen|personalraum|mensa/, 'aufenthalt'], [/korridor|gang|flur|verkehr|halle|passage/, 'korridor'],
  [/lager|archiv|abstell|keller|estrich|reduit/, 'lager'], [/technik|heizung|server|elektro|haustechnik|lueftung|luftung/, 'technik'],
  [/schul|klassen|unterricht|werkraum/, 'schule'], [/praxis|behandlung|labor|untersuch/, 'praxis'],
  [/wohnung|wohn|appartement|studio/, 'wohnen'], [/aussen|umgebung|vorplatz|\bhof\b|parkplatz|terrasse/, 'aussen'],
  [/garage|parking|einstell|tiefgarage/, 'garage'], [/buro|office|arbeitsplatz|chef|sekretariat/, 'buero']
];
export function guessKind(text: string): RoomKind | null {
  const s = low(text).trim();
  if (!s) return null;
  for (const k of ROOM_KINDS) if (same(ROOM_KIND[k], s) || same(ROOM_KIND_PL[k], s) || s === k) return k;
  for (const [re, k] of KIND_WORDS) if (re.test(s)) return k;
  return null;
}
export function guessCover(text: string): FloorCover {
  const s = low(text).trim();
  if (!s || s === '-' || s === '–') return '';
  if (/teppich|textil|nadelfilz/.test(s)) return 'teppich';
  if (/linol|pvc|vinyl|kautschuk|elast|gummi/.test(s)) return 'elastisch';
  if (/platt|stein|keramik|fliese|granit|marmor|terrazzo|feinstein/.test(s)) return 'stein';
  if (/parkett|holz|laminat|kork/.test(s)) return 'holz';
  if (/beton|kunstharz|epox|industrie|asphalt/.test(s)) return 'beton';
  return 'andere';
}
export interface ParsedRoom { floor: string; name: string; kind: RoomKind; area: number | null; cover: FloorCover; notes: string }
/**
 * Zeilen «Geschoss; Raum; Raumart; Fläche; Bodenbelag; Bemerkung» (Tabulator aus Excel oder Strichpunkt). Eine Kopfzeile wird übersprungen.
 * Nur ein Feld: der Raumname. Raumart leer: aus dem Namen erraten (z. B. «WC Damen» → Sanitär).
 */
export function parseRooms(text: string): { rooms: ParsedRoom[]; errors: string[] } {
  const rooms: ParsedRoom[] = [], errors: string[] = [];
  const lines = String(text ?? '').split(/\r?\n/);
  lines.forEach((line, i) => {
    if (!line.trim()) return;
    const sep = line.includes('\t') ? '\t' : line.includes(';') ? ';' : null;
    const c = (sep ? line.split(sep) : [line]).map((x) => x.trim().replace(/^"(.*)"$/, '$1').trim());
    // Kopfzeile (vor dem ersten Raum): Spaltennamen, keine Fläche
    const h = low(c.join(' '));
    if (!rooms.length && !errors.length && /raum|bezeichnung|name/.test(h) && /geschoss|stock|flache|m2|art|belag/.test(h)
      && parseNum((c[3] ?? '').replace(/m(²|2)/gi, '')) == null) return;
    const [floor, name, kindText, areaText, coverText, notes] = c.length === 1 ? ['', c[0], '', '', '', ''] : [c[0], c[1] ?? '', c[2] ?? '', c[3] ?? '', c[4] ?? '', c[5] ?? ''];
    const nr = `Zeile ${i + 1}`;
    if (!name) { errors.push(`${nr}: Raumname fehlt.`); return; }
    if (name.length > 120 || floor.length > 40) { errors.push(`${nr}: Raumname oder Geschoss ist zu lang.`); return; }
    const a = areaText.replace(/m(²|2)/gi, '').trim();
    const area = a ? parseNum(a) : null;
    if (a && (area == null || area <= 0 || area >= 1000000)) { errors.push(`${nr}: Fläche «${areaText}» ist keine gültige Zahl.`); return; }
    rooms.push({ floor, name, kind: guessKind(kindText) ?? guessKind(name) ?? 'andere', area, cover: guessCover(coverText), notes: (notes ?? '').slice(0, 500) });
  });
  return { rooms, errors };
}

// ---------- CSV (Excel, keine Formeln) ----------
const cell = (v: unknown) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csv = (rows: unknown[][]) => '﻿' + rows.map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n';
const dec = (n: number, d = 1) => (Number.isFinite(n) ? (Math.round(n * 10 ** d) / 10 ** d).toFixed(d) : '');
export function roomsCsv(rooms: ObjRoom[]): string {
  return csv([['Geschoss', 'Raum', 'Raumart', 'Fläche m²', 'Bodenbelag', 'Bemerkung'],
    ...sortRooms(rooms).map((r) => [r.floor, r.name, ROOM_KIND[r.kind], r.area != null ? dec(Number(r.area), 2) : '', r.cover ? COVER[r.cover] : '', r.notes])]);
}
export function tasksCsv(tasks: ObjTask[], rooms: ObjRoom[]): string {
  return csv([['Bereich', 'Leistung', 'Intervall', 'Minuten pro Ausführung', 'Ausführungen pro Monat', 'Stunden pro Monat', 'Bemerkung'],
    ...groupTasks(tasks, rooms).flatMap((g) => g.tasks.map((x) => [g.label, x.title, freqText(x), dec(execMinutes(x, rooms)), dec(perMonth(x), 2), dec(monthMinutes(x, rooms) / 60, 2), x.notes]))]);
}

// ---------- Liste ----------
export function filterBooks(books: ObjBook[], q: string, inactive: boolean): ObjBook[] {
  const s = low(q).trim();
  return books.filter((b) => (inactive || b.active) && (!s || [b.title, b.object_name, b.contact, b.work_hours].some((x) => low(x).includes(s))))
    .sort((a, b) => Number(b.active) - Number(a.active) || (a.object_name || '~').localeCompare(b.object_name || '~', 'de') || a.title.localeCompare(b.title, 'de'));
}
/** Titel für eine Kopie: «… (Kopie)», «… (Kopie 2)» */
export function copyTitle(title: string, all: Pick<ObjBook, 'title'>[]): string {
  const base = title.replace(/\s*\(Kopie(?: \d+)?\)$/, '').slice(0, 100);
  for (let i = 1; ; i++) {
    const c = `${base} (Kopie${i > 1 ? ' ' + i : ''})`;
    if (!all.some((b) => b.title === c)) return c;
  }
}
