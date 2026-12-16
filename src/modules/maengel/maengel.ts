// Mängelmeldungen: Bezeichnungen, Filter, Sortierung, Kennzahlen und CSV (ohne React, mit tests/maengel.test.mjs geprüft)
import type { Defect, DefectEventKind, DefectPriority, DefectStatus } from '../../lib/data';

/** Status: Bezeichnung und Farbe der Plakette (erledigt = blau, nie grün) */
export const STATUS: Record<DefectStatus, [string, string]> = {
  neu: ['Neu', 'sky'], in_arbeit: ['In Arbeit', 'amber'], erledigt: ['Erledigt', 'blue'], abgelehnt: ['Abgelehnt', '']
};
export const PRIORITY: Record<DefectPriority, [string, string]> = {
  tief: ['Tief', ''], normal: ['Normal', ''], hoch: ['Hoch', 'amber'], dringend: ['Dringend', 'red']
};
export const PRIORITIES: DefectPriority[] = ['dringend', 'hoch', 'normal', 'tief'];
/** Kategorien, solange die Firma keine eigenen gespeichert hat (wie der Standard in 0037_maengel.sql) */
export const DEFAULT_CATEGORIES = ['Gebäude', 'Haustechnik', 'Elektro / Beleuchtung', 'Sanitär / Wasser', 'Strasse / Weg', 'Grünanlage', 'Abfall / Littering',
  'Spielplatz', 'Vandalismus / Graffiti', 'Sicherheit', 'Winterdienst', 'Sonstiges'];
export const STATUS_FILTER: [StatusFilter, string][] = [['offen', 'Offen'], ['alle', 'Alle'], ['erledigt', 'Erledigt'], ['abgelehnt', 'Abgelehnt']];

/** Kategorien aufräumen wie in der Datenbank: trimmen, leere und doppelte weg, höchstens 40 mit je 60 Zeichen */
export function cleanCategories(list: string[]): { list: string[]; err: string | null } {
  const out: string[] = [];
  for (const c of list.map((x) => x.trim().replace(/\s+/g, ' '))) {
    if (!c) continue;
    if (c.length > 60) return { list: out, err: `«${c.slice(0, 30)}…» ist zu lang (höchstens 60 Zeichen).` };
    if (!out.some((x) => x.toLowerCase() === c.toLowerCase())) out.push(c);
  }
  if (out.length > 40) return { list: out, err: 'Höchstens 40 Kategorien.' };
  return { list: out, err: null };
}
const PRIO_RANK: Record<DefectPriority, number> = { dringend: 0, hoch: 1, normal: 2, tief: 3 };
/** Farbe des Punkts auf der Karte */
export const MAP_COLOR: Record<DefectStatus, string> = { neu: '#2563EB', in_arbeit: '#D97706', erledigt: '#12294A', abgelehnt: '#94A3B8' };
export const EVENT_LABEL: Record<DefectEventKind, string> = {
  erfasst: 'Gemeldet', status: 'Status', zuteilung: 'Zugeteilt', kommentar: 'Kommentar', auftrag: 'Auftrag geplant', frist: 'Frist', prioritaet: 'Priorität'
};

export const fmtNo = (no: number) => `M-${no}`;
export const isOpen = (d: Pick<Defect, 'status'>) => d.status === 'neu' || d.status === 'in_arbeit';
/** Frist überschritten (nur offene Meldungen); today als JJJJ-MM-TT */
export const overdue = (d: Pick<Defect, 'status' | 'due_on'>, today: string) => isOpen(d) && !!d.due_on && d.due_on < today;
/** TT.MM.JJJJ aus JJJJ-MM-TT */
export const dateCH = (iso: string | null | undefined) => (iso ? iso.slice(0, 10).split('-').reverse().join('.') : '');
/** Datum und Uhrzeit in Schweizer Zeit */
export function dtCH(ts: string | null | undefined) {
  if (!ts) return '';
  const d = new Date(ts);
  const day = d.toLocaleDateString('de-CH', { timeZone: 'Europe/Zurich', day: '2-digit', month: '2-digit', year: 'numeric' });
  const t = d.toLocaleTimeString('de-CH', { timeZone: 'Europe/Zurich', hour: '2-digit', minute: '2-digit' });
  return `${day} ${t}`;
}
/** Tag (JJJJ-MM-TT) eines Zeitpunkts in Schweizer Zeit */
export const dayCH = (ts: string) => new Date(ts).toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' });

export type StatusFilter = 'offen' | 'alle' | 'erledigt' | 'abgelehnt';
export interface DefectFilter {
  status: StatusFilter; category: string;
  /** '' = alle, 'ich' = mir zugeteilt, 'niemand' = noch niemand, sonst Person */
  assignee: string; q: string;
  /** nur Meldungen eines QR-Codes (Meldepunkt) */
  point?: string;
}
const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss');

/** Meldungen filtern; names liefert Kunde und Person für die Suche */
export function filterDefects<T extends Defect>(list: T[], f: DefectFilter, me: string, names: (d: T) => string[] = () => []): T[] {
  const words = fold(f.q).split(/\s+/).filter(Boolean);
  return list.filter((d) => {
    if (f.status === 'offen' ? !isOpen(d) : f.status !== 'alle' && d.status !== f.status) return false;
    if (f.category && d.category !== f.category) return false;
    if (f.point && d.point_id !== f.point) return false;
    if (f.assignee === 'ich' ? d.assignee_id !== me : f.assignee === 'niemand' ? !!d.assignee_id : f.assignee && d.assignee_id !== f.assignee) return false;
    if (!words.length) return true;
    const hay = fold([fmtNo(d.no), d.title, d.description, d.place, d.category, ...names(d)].join(' '));
    return words.every((w) => hay.includes(w));
  });
}

/** Offene zuerst; darin dringend vor tief, überfällige und frühe Fristen zuerst, dann die neueste Meldung */
export function sortDefects<T extends Defect>(list: T[]): T[] {
  return [...list].sort((a, b) => Number(!isOpen(a)) - Number(!isOpen(b))
    || (isOpen(a) ? PRIO_RANK[a.priority] - PRIO_RANK[b.priority] : 0)
    || (isOpen(a) ? (a.due_on ?? '9999').localeCompare(b.due_on ?? '9999') : (b.done_at ?? '').localeCompare(a.done_at ?? ''))
    || b.no - a.no);
}

export interface DefectStats { open: number; neu: number; urgent: number; overdue: number; mine: number; done30: number }
/** Kennzahlen: offen, davon neu, dringend oder hoch, überfällig, mir zugeteilt, in den letzten 30 Tagen erledigt */
export function defectStats(list: Defect[], today: string, me: string): DefectStats {
  const from = new Date(Date.parse(today + 'T12:00:00Z') - 30 * 864e5).toISOString().slice(0, 10);
  const open = list.filter(isOpen);
  return {
    open: open.length,
    neu: open.filter((d) => d.status === 'neu').length,
    urgent: open.filter((d) => d.priority === 'dringend' || d.priority === 'hoch').length,
    overdue: open.filter((d) => overdue(d, today)).length,
    mine: open.filter((d) => d.assignee_id === me).length,
    done30: list.filter((d) => d.status === 'erledigt' && !!d.done_at && dayCH(d.done_at) >= from).length
  };
}

/** Zelle für CSV: Anführungszeichen verdoppeln, keine Formeln (=, +, -, @ am Anfang) */
const cell = (v: unknown) => {
  let s = String(v ?? '').replace(/\r?\n/g, ' ');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[";]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** CSV mit Semikolon und BOM (öffnet in Excel mit Umlauten) */
export function defectsCsv(list: Defect[], lookup: { customer: (id: string | null) => string; person: (id: string | null) => string }): string {
  const head = ['Nr.', 'Titel', 'Status', 'Priorität', 'Kategorie', 'Kunde / Objekt', 'Ort', 'Breite', 'Länge', 'Zugeteilt', 'Frist', 'Gemeldet am', 'Gemeldet von',
    'Erledigt am', 'Bemerkung', 'Beschreibung'];
  const rows = list.map((d) => [fmtNo(d.no), d.title, STATUS[d.status][0], PRIORITY[d.priority][0], d.category, lookup.customer(d.customer_id), d.place,
    d.lat ?? '', d.lng ?? '', d.assignee_id ? lookup.person(d.assignee_id) : '', dateCH(d.due_on), dtCH(d.created_at), d.created_by ? lookup.person(d.created_by) : '',
    dtCH(d.done_at), d.done_note, d.description]);
  return '﻿' + [head, ...rows].map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n';
}

/** Google-Maps-Link zu einem Punkt */
export const pointUrl = (lat: number, lng: number) => `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lng.toFixed(6)}`;
