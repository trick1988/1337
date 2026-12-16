// Trick2 · Prüfungen der Edge Function "trick2-meldung" (ohne Deno, mit tests/qrmeldung.test.mjs geprüft)

/** Schlüssel im Link trick2.com/melden/<schluessel> (wie defect_point_token in 0046_qr_meldung.sql) */
export const TOKEN = /^[a-z2-9]{16}$/;
export const MAX_PHOTOS = 3;
export const MAX_PHOTO_BYTES = 1_500_000;
/** Mindestzeit zwischen Öffnen und Absenden (Programme sind schneller) */
export const MIN_MS = 2000;
const EMAIL = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;

export interface ReportIn { title: string; description: string; category: string; room: string; name: string; contact: string }
export type Checked = { spam: true } | { error: string } | { report: ReportIn; photos: string[] };

/** Text: Steuerzeichen weg, Leerraum zusammenfassen, kürzen. Mehrzeilig nur für die Beschreibung. */
export function clean(v: unknown, max: number, multiline = false): string {
  if (typeof v !== 'string' && typeof v !== 'number') return '';
  let s = String(v).normalize('NFC').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '');
  s = multiline ? s.replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim() : s.replace(/\s+/g, ' ').trim();
  return Array.from(s).slice(0, max).join('');
}

/** Telefon oder E-Mail (freiwillig); leer ist erlaubt */
export function contactError(c: string): string | null {
  if (!c) return null;
  if (c.includes('@')) return EMAIL.test(c) ? null : 'Bitte die E-Mail-Adresse prüfen.';
  return c.replace(/\D/g, '').length >= 9 && /^[+\d][\d\s()/.-]*$/.test(c) ? null : 'Bitte Telefon (mit Vorwahl) oder E-Mail prüfen.';
}

/** Meldung aus dem Formular prüfen. Spam wird still verworfen (das Programm soll nicht merken, dass es erkannt wurde). */
export function checkReport(b: Record<string, unknown>): Checked {
  if (clean(b.website, 200)) return { spam: true };                  // verstecktes Feld ausgefüllt
  const t = Number(b.t);
  if (!Number.isFinite(t) || t < MIN_MS) return { spam: true };       // zu schnell
  const title = clean(b.title, 120);
  if (Array.from(title).length < 3) return { error: 'Bitte kurz beschreiben, was defekt ist.' };
  const name = clean(b.name, 80), contact = clean(b.contact, 120);
  // Links im Titel, Namen oder Kontakt sind fast immer Werbung
  if (/https?:\/\/|www\./i.test(`${title} ${name} ${contact}`)) return { spam: true };
  const ce = contactError(contact);
  if (ce) return { error: ce };
  const photos = (Array.isArray(b.photos) ? b.photos : []).filter((p): p is string => typeof p === 'string' && p.length > 0);
  if (photos.length > MAX_PHOTOS) return { error: `Höchstens ${MAX_PHOTOS} Fotos.` };
  if (photos.some((p) => p.length > MAX_PHOTO_BYTES * 1.37 + 4)) return { error: 'Ein Foto ist zu gross. Bitte ein kleineres wählen.' };
  return {
    report: { title, description: clean(b.description, 2000, true), category: clean(b.category, 60), room: clean(b.room, 80), name, contact },
    photos
  };
}

/** Bildformat an den ersten Bytes erkennen (nur JPEG und PNG) */
export function imageKind(b: Uint8Array): 'jpg' | 'png' | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  return null;
}

/** Erste Adresse aus den Kopfzeilen des Proxys */
export function clientIp(h: { get(n: string): string | null }): string {
  return (h.get('cf-connecting-ip') || h.get('x-real-ip') || (h.get('x-forwarded-for') ?? '').split(',')[0] || 'unbekannt').trim().slice(0, 64);
}

/** Meldungen der Datenbank, die die meldende Person sehen darf (alles andere: allgemeiner Fehler) */
const PUBLIC_ERRORS = ['Dieser QR-Code ist nicht', 'Bitte kurz beschreiben', 'Der Titel ist zu lang', 'Die Beschreibung ist zu lang', 'Die Angabe zum Ort',
  'Der Name ist zu lang', 'Telefon oder E-Mail ist zu lang', 'Sie haben in der letzten Stunde', 'Heute sind hier schon'];
export function publicError(msg: string | null | undefined): string | null {
  const m = String(msg ?? '');
  return PUBLIC_ERRORS.some((p) => m.startsWith(p)) ? m : null;
}
