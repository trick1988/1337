// Ferien und Abwesenheiten (0044_abwesenheiten.sql): Arten, Status, Tage vorschlagen, prüfen und anzeigen.
// Die Regeln gelten in der Datenbank; hier nur, was die Oberfläche vorher prüft und anzeigt.
import type { Absence, AbsenceKind, AbsenceStatus, AbsentPerson } from '../../lib/data';
import { dateCH } from '../../lib/format';
import { workdays } from '../buchhaltung/payroll';

/** report: wird gemeldet (Krankheit, Unfall), nicht beantragt */
export const ABSENCE_KINDS: { key: AbsenceKind; label: string; short: string; code: string; report?: boolean }[] = [
  { key: 'ferien', label: 'Ferien', short: 'Ferien', code: 'Fe' },
  { key: 'kompensation', label: 'Kompensation (Überstunden)', short: 'Kompensation', code: 'Ko' },
  { key: 'frei', label: 'Bezahlte Freizeit (z. B. Arzt, Umzug)', short: 'Frei', code: 'Fr' },
  { key: 'unbezahlt', label: 'Unbezahlter Urlaub', short: 'Unbezahlt', code: 'UU' },
  { key: 'weiterbildung', label: 'Weiterbildung', short: 'Weiterbildung', code: 'WB' },
  { key: 'militaer', label: 'Militär / Zivilschutz', short: 'Militär', code: 'Mi' },
  { key: 'krank', label: 'Krankheit', short: 'Krank', code: 'Kr', report: true },
  { key: 'unfall', label: 'Unfall', short: 'Unfall', code: 'Un', report: true }
];
const kindOf = (k: AbsenceKind | 'abwesend') => ABSENCE_KINDS.find((x) => x.key === k);
export const kindLabel = (k: AbsenceKind | 'abwesend') => kindOf(k)?.label ?? 'Abwesend';
export const kindShort = (k: AbsenceKind | 'abwesend') => kindOf(k)?.short ?? 'Abwesend';
export const kindCode = (k: AbsenceKind | 'abwesend') => kindOf(k)?.code ?? 'Ab';
export const isReport = (k: AbsenceKind) => !!kindOf(k)?.report;

/** Status für die Anzeige: Krankheit und Unfall werden gemeldet und bestätigt, alles andere beantragt und bewilligt */
export function statusOf(a: Pick<Absence, 'kind' | 'status'>): { text: string; cls: string } {
  const r = isReport(a.kind);
  const m: Record<AbsenceStatus, { text: string; cls: string }> = {
    offen: { text: r ? 'Gemeldet' : 'Beantragt', cls: 'amber' },
    bewilligt: { text: r ? 'Bestätigt' : 'Bewilligt', cls: 'blue' },
    abgelehnt: { text: 'Abgelehnt', cls: 'red' },
    zurueckgezogen: { text: 'Zurückgezogen', cls: '' }
  };
  return m[a.status];
}

const dayNo = (s: string) => Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10))) / 864e5;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
/** Kalendertage (beide inklusive) */
export const calendarDays = (from: string, to: string) => (ISO.test(from) && ISO.test(to) && to >= from ? dayNo(to) - dayNo(from) + 1 : 0);
/** Vorschlag Tage: Mo–Fr; nur Wochenende (Schichtbetrieb) → Kalendertage */
export const suggestDays = (from: string, to: string) => (calendarDays(from, to) ? workdays(from, to) || calendarDays(from, to) : 0);

/** Tage als Text: «1 Tag», «0.5 Tage», «4.5 Tage» */
export const daysText = (n: number) => `${(Math.round(n * 2) / 2).toLocaleString('de-CH', { maximumFractionDigits: 1 })} ${Number(n) === 1 ? 'Tag' : 'Tage'}`;
/** Zeitraum: «Mo 05.07.2027» oder «05.07. – 16.07.2027» */
export function rangeText(from: string, to: string) {
  if (from === to) return dateCH(from);
  return from.slice(0, 4) === to.slice(0, 4) ? `${dateCH(from).slice(0, 6)} – ${dateCH(to)}` : `${dateCH(from)} – ${dateCH(to)}`;
}

/** Prüft die Angaben wie die Datenbank; Fehlermeldung oder null */
export function checkAbsence(f: { kind: string; date_from: string; date_to: string; days: number; note: string }): string | null {
  if (!ABSENCE_KINDS.some((k) => k.key === f.kind)) return 'Bitte die Art wählen.';
  if (!ISO.test(f.date_from) || !ISO.test(f.date_to)) return 'Bitte Beginn und Ende angeben.';
  if (f.date_to < f.date_from) return 'Das Enddatum liegt vor dem Beginn.';
  if (calendarDays(f.date_from, f.date_to) > 367) return 'Eine Abwesenheit dauert höchstens ein Jahr.';
  if (!(f.days > 0) || !Number.isInteger(f.days * 2)) return 'Bitte die Tage angeben (ganze oder halbe Tage, z. B. 0.5).';
  if (f.days > calendarDays(f.date_from, f.date_to)) return `Höchstens ${calendarDays(f.date_from, f.date_to)} Tage in diesem Zeitraum.`;
  if (f.note.trim().length > 300) return 'Die Bemerkung ist zu lang (höchstens 300 Zeichen).';
  return null;
}

/** Überschneidet sich der Zeitraum mit einer offenen oder bewilligten Abwesenheit derselben Person? */
export function overlap(list: Pick<Absence, 'id' | 'profile_id' | 'date_from' | 'date_to' | 'status'>[], x: { id?: string; profile_id: string; date_from: string; date_to: string }) {
  return list.find((a) => a.id !== x.id && a.profile_id === x.profile_id && (a.status === 'offen' || a.status === 'bewilligt')
    && a.date_from <= x.date_to && a.date_to >= x.date_from) ?? null;
}

/** Abwesenheit einer Person an einem Tag (bewilligte zuerst) */
export function absentOn(list: AbsentPerson[], pid: string, day: string): AbsentPerson | null {
  const hits = list.filter((a) => a.profile_id === pid && a.date_from <= day && a.date_to >= day);
  return hits.find((a) => a.status === 'bewilligt') ?? hits[0] ?? null;
}

/** Text für Hinweise: «Ferien (bewilligt)», «abwesend», «Ferien (beantragt)» */
export function absentText(a: AbsentPerson) {
  const k = a.kind === 'abwesend' ? 'abwesend' : kindShort(a.kind);
  return a.status === 'offen' ? `${k} (beantragt)` : a.kind === 'abwesend' ? k : `${k} (bewilligt)`;
}

/** Für Sätze: «abwesend (Ferien)», «abwesend (Ferien, beantragt)» oder nur «abwesend» */
export function absentPhrase(a: AbsentPerson) {
  if (a.kind === 'abwesend') return a.status === 'offen' ? 'abwesend (beantragt)' : 'abwesend';
  return `abwesend (${kindShort(a.kind)}${a.status === 'offen' ? ', beantragt' : ''})`;
}

/** Zuerst kommende und laufende (aufsteigend), dann vergangene (neueste zuerst) */
export function sortAbsences<T extends Pick<Absence, 'date_from' | 'date_to'>>(list: T[], today: string): T[] {
  const up = list.filter((a) => a.date_to >= today).sort((a, b) => a.date_from.localeCompare(b.date_from));
  const past = list.filter((a) => a.date_to < today).sort((a, b) => b.date_from.localeCompare(a.date_from));
  return [...up, ...past];
}
