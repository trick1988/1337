import type { Customer, CustomerKind, JobStatus } from '../lib/data';
import { localISO } from '../lib/format';

export const JOB_STATUS: Record<JobStatus, [string, string]> = {
  geplant: ['Geplant', 'blue'], unterwegs: ['Unterwegs', 'amber'], erledigt: ['Erledigt', 'green'], abgesagt: ['Abgesagt', '']
};
export const CUSTOMER_KIND: Record<CustomerKind, string> = { liegenschaft: 'Liegenschaftskunde', privat: 'Privatperson', firma: 'Unternehmen' };
export const CUSTOMER_KIND_HINT: Record<CustomerKind, string> = {
  liegenschaft: 'Verwaltung oder Eigentümer mit mehreren Liegenschaften. Einmal erfassen, danach nur neue Einsatzorte.',
  privat: 'Einsatz meist an der Wohnadresse.',
  firma: 'Firma, Restaurant, Hotel, Schule …'
};

// ---------- Doppelte Kunden und Einsatzorte erkennen ----------
/** Name zum Vergleichen: ohne Gross/Klein, Akzente, Rechtsform, Satzzeichen */
/** Vergleichsschlüssel: ohne Akzente, «ae/oe/ue» = «ä/ö/ü», ohne Rechtsform, «strasse» = «str» */
export const norm = (s: string | null | undefined) => (s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss').replace(/([aou])e/g, '$1')
  .replace(/\b(ag|gmbh|sa|sarl|kg|co|und|&)\b/g, ' ').replace(/strasse\b/g, 'str').replace(/[^a-z0-9]+/g, ' ').trim();
const digits = (s: string | null | undefined) => (s ?? '').replace(/\D/g, '').replace(/^0041/, '0').replace(/^41/, '0');
/** Wie der Schutz in der Datenbank: gleicher Name und gleiche PLZ */
export const sameCustomer = (a: { name: string; zip?: string | null }, b: { name: string; zip?: string | null }) =>
  a.name.trim().replace(/\s+/g, ' ').toLowerCase() === b.name.trim().replace(/\s+/g, ' ').toLowerCase() && (a.zip ?? '') === (b.zip ?? '');
/** Bestehende Kunden, die dem Entwurf gleichen (Name, Telefon oder E-Mail) */
export function similarCustomers<T extends Customer>(list: T[], d: { name: string; zip?: string | null; phone?: string | null; email?: string | null }, exceptId?: string) {
  const n = norm(d.name), ph = digits(d.phone), em = (d.email ?? '').trim().toLowerCase();
  return list.filter((c) => c.id !== exceptId && (
    (n.length >= 3 && (norm(c.name) === n || (n.length >= 5 && (norm(c.name).includes(n) || n.includes(norm(c.name)))))) ||
    (ph.length >= 9 && digits(c.phone) === ph) || (em.length > 3 && (c.email ?? '').toLowerCase() === em)));
}
export const sameAddress = (a: { street?: string | null; zip?: string | null }, b: { street?: string | null; zip?: string | null }) =>
  !!norm(a.street) && norm(a.street) === norm(b.street) && (a.zip ?? '') === (b.zip ?? '');
export const WD = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
export const WD_LONG = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];

export const parseDay = (iso: string) => new Date(iso + 'T00:00:00');
export const addDays = (iso: string, n: number) => { const d = parseDay(iso); d.setDate(d.getDate() + n); return localISO(d); };
export const mondayOf = (iso: string) => { const d = parseDay(iso); return addDays(iso, -((d.getDay() + 6) % 7)); };
export const today = () => localISO(new Date());
export const weekday = (iso: string) => (parseDay(iso).getDay() + 6) % 7;
export const dayLabel = (iso: string, long = false) => {
  const d = parseDay(iso);
  return `${(long ? WD_LONG : WD)[weekday(iso)]}, ${d.getDate()}.${d.getMonth() + 1}.${long ? d.getFullYear() : ''}`;
};
export const isoWeek = (iso: string) => {
  const d = parseDay(iso); d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7));
  const y = new Date(d.getFullYear(), 0, 4);
  return 1 + Math.round(((d.getTime() - y.getTime()) / 864e5 - 3 + ((y.getDay() + 6) % 7)) / 7);
};
export const toMin = (t: string | null | undefined) => { if (!t) return 0; const [h, m] = t.split(':').map(Number); return h * 60 + (m || 0); };
export const fromMin = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(Math.round(n % 60)).padStart(2, '0')}`;
export const hours = (min: number) => `${Math.floor(min / 60)}:${String(Math.round(min % 60)).padStart(2, '0')} h`;
export const nowTime = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
export const clean = <T extends Record<string, unknown>>(o: T) =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' ? (v.trim() || null) : v])) as T;
