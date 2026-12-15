// Wachbuch: Bezeichnungen, Zeiträume, Filter, Gruppen pro Tag, Kennzahlen und CSV (ohne React, mit tests/wachbuch.test.mjs geprüft)
import type { GuardEntry, GuardKind, GuardNoteKind, GuardOrder, GuardOrderAck, GuardPriority, GuardService } from '../../lib/data';

/** Art des Eintrags: Bezeichnung und Farbe der Plakette (nie grün) */
export const KIND: Record<GuardKind, [string, string]> = {
  vorkommnis: ['Vorkommnis', 'sky'], feststellung: ['Feststellung', ''], info: ['Information', ''], uebergabe: ['Übergabe', 'blue'],
  dienstbeginn: ['Dienstbeginn', ''], dienstende: ['Dienstende', '']
};
export const KINDS: GuardKind[] = ['vorkommnis', 'feststellung', 'info', 'uebergabe', 'dienstbeginn', 'dienstende'];
export const PRIORITY: Record<GuardPriority, [string, string]> = { normal: ['Normal', ''], wichtig: ['Wichtig', 'amber'], kritisch: ['Kritisch', 'red'] };
export const PRIORITIES: GuardPriority[] = ['normal', 'wichtig', 'kritisch'];
export const SERVICES: Record<GuardService, string> = { polizei: 'Polizei', feuerwehr: 'Feuerwehr', sanitaet: 'Sanität' };
export const NOTE_LABEL: Record<GuardNoteKind, string> = {
  nachtrag: 'Nachtrag', storno: 'Storniert', kunde_an: 'Im Kundenbericht eingeblendet', kunde_aus: 'Im Kundenbericht ausgeblendet', gelesen: 'Gelesen'
};
/** Kategorien für Vorkommnisse und Feststellungen */
export const CATEGORIES = ['Einbruch / Einbruchversuch', 'Diebstahl', 'Sachbeschädigung / Vandalismus', 'Brand / Rauch', 'Wasser / Leck',
  'Technische Störung', 'Alarm ausgelöst', 'Türe / Fenster offen', 'Licht / Strom', 'Verdächtige Person / Fahrzeug', 'Hausverbot / Wegweisung',
  'Unfall / Erste Hilfe', 'Lärm / Ruhestörung', 'Sonstiges'];
/** Arten mit Kategorie */
export const hasCategory = (k: GuardKind) => k === 'vorkommnis' || k === 'feststellung';
/** Vorschlag «im Kundenbericht»: interne Arten (Information, Übergabe) nicht */
export const defaultVisible = (k: GuardKind) => k !== 'info' && k !== 'uebergabe';
/** Vorschlag für den Titel bei Dienstbeginn und -ende */
export const defaultTitle = (k: GuardKind) => (k === 'dienstbeginn' ? 'Dienstbeginn' : k === 'dienstende' ? 'Dienstende' : k === 'uebergabe' ? 'Schichtübergabe' : '');

export const fmtNo = (no: number) => `W-${no}`;
const TZ = 'Europe/Zurich';
/** Tag (JJJJ-MM-TT) eines Zeitpunkts in Schweizer Zeit */
export const dayCH = (ts: string) => new Date(ts).toLocaleDateString('sv-SE', { timeZone: TZ });
/** Uhrzeit HH:MM in Schweizer Zeit */
export const timeCH = (ts: string) => new Date(ts).toLocaleTimeString('de-CH', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
/** TT.MM.JJJJ aus JJJJ-MM-TT */
export const dateCH = (iso: string | null | undefined) => (iso ? iso.slice(0, 10).split('-').reverse().join('.') : '');
/** Datum und Uhrzeit in Schweizer Zeit */
export const dtCH = (ts: string | null | undefined) => (ts ? `${dateCH(dayCH(ts))} ${timeCH(ts)}` : '');
/** Tag ± n (JJJJ-MM-TT, ohne Zeitzone) */
export const shiftDay = (iso: string, n: number) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const WD_LONG = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
/** Überschrift eines Tages: «Heute», «Gestern» oder Wochentag, dazu das Datum */
export function dayTitle(day: string, today: string) {
  const wd = WD_LONG[new Date(day + 'T12:00:00Z').getUTCDay()];
  const rel = day === today ? 'Heute' : day === shiftDay(today, -1) ? 'Gestern' : wd;
  return `${rel}, ${rel === wd ? '' : wd + ', '}${dateCH(day)}`;
}
/** Wurde der Eintrag später erfasst (mehr als 10 Minuten nach dem Ereignis)? */
export const lateEntry = (e: Pick<GuardEntry, 'occurred_at' | 'created_at'>) => Date.parse(e.created_at) - Date.parse(e.occurred_at) > 10 * 60e3;

/** Zeitpunkt aus dem Feld «Datum und Uhrzeit» (Schweizer Zeit, JJJJ-MM-TTTHH:MM) prüfen: höchstens 7 Tage zurück, nicht in der Zukunft */
export function checkOccurred(isoUtc: string, now: number): string | null {
  const t = Date.parse(isoUtc);
  if (Number.isNaN(t)) return 'Bitte Datum und Uhrzeit angeben.';
  if (t > now + 5 * 60e3) return 'Der Zeitpunkt liegt in der Zukunft. Bitte prüfen.';
  if (t < now - 7 * 864e5) return 'Der Zeitpunkt darf höchstens 7 Tage zurückliegen. Ältere Ereignisse als Nachtrag festhalten.';
  return null;
}
/** Wert für <input type="datetime-local"> in Schweizer Zeit */
export function localInput(ts: number) {
  const d = new Date(ts);
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  // zweistellig auffüllen: einzelne Teile kommen je nach Browser auch einstellig («14:0»)
  const p = (t: Intl.DateTimeFormatPartTypes) => (parts.find((x) => x.type === t)?.value ?? '0').padStart(2, '0');
  return `${d.toLocaleDateString('sv-SE', { timeZone: TZ })}T${p('hour')}:${p('minute')}`;
}
/** Feldwert «JJJJ-MM-TTTHH:MM» (Schweizer Zeit) als Zeitpunkt (ISO, UTC) */
export function fromLocalInput(v: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v);
  if (!m) return '';
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  // Abstand der Schweizer Zeit zu UTC an diesem Tag (Winter 1 h, Sommer 2 h)
  for (const off of [60, 120]) {
    const t = guess - off * 60e3;
    if (localInput(t) === v) return new Date(t).toISOString();
  }
  return new Date(guess - 60 * 60e3).toISOString();
}

export type Period = 'heute' | '7' | '30' | 'alle';
export const PERIODS: [Period, string][] = [['heute', 'Heute'], ['7', 'Letzte 7 Tage'], ['30', 'Letzte 30 Tage'], ['alle', 'Alle']];
/** Erster Tag des Zeitraums (JJJJ-MM-TT) oder null für alle */
export const periodFrom = (p: Period, today: string) => (p === 'heute' ? today : p === '7' ? shiftDay(today, -6) : p === '30' ? shiftDay(today, -29) : null);

export interface EntryFilter {
  period: Period;
  /** '' = alle, 'ohne' = ohne Objekt, sonst Kunde */
  object: string;
  kind: '' | GuardKind;
  /** '' = alle, 'ich', sonst Person */
  person: string;
  q: string;
  /** nur ungelesene Übergaben */
  unread: boolean;
}
export const NO_FILTER: EntryFilter = { period: '7', object: '', kind: '', person: '', q: '', unread: false };
const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss');

/** Einträge filtern; unread = IDs der Übergaben, die ich noch nicht gelesen habe */
export function filterEntries<T extends GuardEntry>(list: T[], f: EntryFilter, me: string, today: string, unread: Set<string> = new Set()): T[] {
  const from = periodFrom(f.period, today);
  const words = fold(f.q).split(/\s+/).filter(Boolean);
  return list.filter((e) => {
    if (f.unread) return unread.has(e.id);
    if (from && dayCH(e.occurred_at) < from) return false;
    if (f.object === 'ohne' ? !!e.customer_id || !!e.object_name : f.object && e.customer_id !== f.object) return false;
    if (f.kind && e.kind !== f.kind) return false;
    if (f.person === 'ich' ? e.created_by !== me : f.person && e.created_by !== f.person) return false;
    if (!words.length) return true;
    const hay = fold([fmtNo(e.no), e.title, e.body, e.category, e.object_name, e.person_name, KIND[e.kind][0], e.void_reason].join(' '));
    return words.every((w) => hay.includes(w));
  });
}

/** Neueste zuerst (Zeitpunkt des Ereignisses, dann Nummer) */
export const sortEntries = <T extends GuardEntry>(list: T[]): T[] =>
  [...list].sort((a, b) => b.occurred_at.localeCompare(a.occurred_at) || b.no - a.no);

/** Nach Tag gruppieren (Schweizer Zeit), neueste zuerst */
export function byDay<T extends GuardEntry>(list: T[]): { day: string; entries: T[] }[] {
  const out: { day: string; entries: T[] }[] = [];
  for (const e of sortEntries(list)) {
    const d = dayCH(e.occurred_at);
    if (out.at(-1)?.day === d) out.at(-1)!.entries.push(e); else out.push({ day: d, entries: [e] });
  }
  return out;
}

/** Übergaben der letzten 3 Tage, die ich bestätigen soll: nicht meine, nicht storniert, noch nicht gelesen */
export function unreadHandovers(list: GuardEntry[], readIds: Set<string>, me: string, now: number): GuardEntry[] {
  return list.filter((e) => e.kind === 'uebergabe' && !e.voided_at && e.created_by !== me && !readIds.has(e.id)
    && now - Date.parse(e.created_at) < 3 * 864e5);
}

/** Dienstanweisungen, deren aktuelle Fassung ich noch nicht bestätigt habe */
export const ordersToConfirm = (orders: GuardOrder[], acks: Pick<GuardOrderAck, 'order_id' | 'profile_id' | 'version'>[], me: string) =>
  orders.filter((o) => !acks.some((a) => a.order_id === o.id && a.profile_id === me && a.version === o.version));

export interface GuardStats { today: number; critical7: number; unread: number; orders: number }
/** Kennzahlen: Einträge heute, kritische der letzten 7 Tage (ohne stornierte), ungelesene Übergaben, zu bestätigende Anweisungen */
export function guardStats(list: GuardEntry[], today: string, unread: number, orders: number): GuardStats {
  const live = list.filter((e) => !e.voided_at);
  const from = shiftDay(today, -6);
  return {
    today: live.filter((e) => dayCH(e.occurred_at) === today).length,
    critical7: live.filter((e) => e.priority === 'kritisch' && dayCH(e.occurred_at) >= from).length,
    unread, orders
  };
}

/** Zelle für CSV: Anführungszeichen verdoppeln, keine Formeln (=, +, -, @ am Anfang) */
const cell = (v: unknown) => {
  let s = String(v ?? '').replace(/\r?\n/g, ' ');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[";]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** CSV mit Semikolon und BOM (öffnet in Excel mit Umlauten) */
export function entriesCsv(list: GuardEntry[]): string {
  const head = ['Nr.', 'Datum', 'Uhrzeit', 'Erfasst am', 'Art', 'Kategorie', 'Priorität', 'Objekt', 'Titel', 'Beschreibung', 'Beigezogen', 'Erfasst von',
    'Im Kundenbericht', 'Storniert am', 'Grund', 'Breite', 'Länge'];
  const rows = sortEntries(list).reverse().map((e) => [fmtNo(e.no), dateCH(dayCH(e.occurred_at)), timeCH(e.occurred_at), dtCH(e.created_at), KIND[e.kind][0],
    e.category, PRIORITY[e.priority][0], e.object_name, e.title, e.body, e.services.map((s) => SERVICES[s]).join(', '), e.person_name,
    e.customer_visible ? 'ja' : 'nein', dtCH(e.voided_at), e.void_reason, e.lat ?? '', e.lng ?? '']);
  return '\uFEFF' + [head, ...rows].map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n';
}
