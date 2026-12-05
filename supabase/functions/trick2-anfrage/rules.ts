// Trick2 · Regeln des öffentlichen Anfrageformulars (ohne Abhängigkeiten, auch in Node getestet: tests/anfragen.test.mjs)
// Prüft und bereinigt eine Anfrage, erkennt Spam, schreibt die Texte der beiden E-Mails.

export const SOURCES = ['google_ads', 'google', 'website', 'facebook', 'instagram', 'verzeichnis', 'empfehlung', 'telefon', 'kundenportal', 'andere'] as const;
export const SOURCE_LABEL: Record<string, string> = {
  google_ads: 'Google Ads', google: 'Google', website: 'Website', facebook: 'Facebook', instagram: 'Instagram',
  verzeichnis: 'local.ch / search.ch', empfehlung: 'Empfehlung', telefon: 'Telefon', kundenportal: 'Kundenportal', andere: 'Andere'
};
export const SLUG = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
/** E-Mail-Adresse nur mit ASCII-Zeichen, Domain mit Endung aus Buchstaben */
export const EMAIL = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;
export const MAX_PHOTOS = 3;
export const MAX_PHOTO_BYTES = 1_500_000;
/** Wer schneller als in 2.5 s nach dem Öffnen absendet, ist ein Programm */
export const MIN_MS = 2500;
/** Grenzen: pro Absender (IP) und Stunde, pro Firma und Tag, Bestätigungen pro E-Mail-Adresse und Tag */
export const LIMITS = { perIpHour: 5, perCompanyDay: 300, confirmPerEmailDay: 3 };

export interface LeadIn {
  problem: string; description: string | null; name: string; org: string | null; phone: string | null; email: string | null;
  street: string | null; zip: string | null; city: string | null; wish: string | null; source: string; source_detail: string | null;
}
export type Checked = { spam: true } | { error: string } | { lead: LeadIn; photos: string[] };

/** Text: Steuerzeichen weg, Leerraum zusammenfassen, kürzen. Mehrzeilig nur für die Beschreibung. */
export function clean(v: unknown, max: number, multiline = false): string | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  let s = String(v).normalize('NFC').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f​-‏‪-‮⁦-⁩]/g, '');
  s = multiline ? s.replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim() : s.replace(/\s+/g, ' ').trim();
  if (!s) return null;
  return Array.from(s).slice(0, max).join('');
}

/** Anfrage aus dem Formular prüfen. Spam wird still verworfen (das Programm soll nicht merken, dass es erkannt wurde). */
export function checkPayload(b: Record<string, unknown>): Checked {
  if (clean(b.website, 200)) return { spam: true };                  // verstecktes Feld ausgefüllt
  const t = Number(b.t);
  if (!Number.isFinite(t) || t < MIN_MS) return { spam: true };       // zu schnell
  const name = clean(b.name, 120);
  const problem = clean(b.problem, 80) ?? '';
  const description = clean(b.description, 3000, true);
  const phone = clean(b.phone, 40), email = clean(b.email, 200)?.toLowerCase() ?? null;
  if (!problem && !description) return { error: 'Bitte ein Problem wählen oder kurz beschreiben, worum es geht.' };
  if (!name) return { error: 'Bitte Ihren Namen angeben.' };
  if (!phone && !email) return { error: 'Bitte Telefon oder E-Mail angeben, damit wir Sie erreichen.' };
  if (email && !EMAIL.test(email)) return { error: 'Bitte die E-Mail-Adresse prüfen.' };
  if (phone && (phone.replace(/\D/g, '').length < 9 || !/^[+\d][\d\s()/.-]*$/.test(phone))) return { error: 'Bitte die Telefonnummer prüfen (mit Vorwahl).' };
  // Links in Name oder Firma sind fast immer Werbung
  const org = clean(b.org, 120);
  if (/https?:\/\/|www\./i.test(`${name} ${org ?? ''}`)) return { spam: true };
  let source = String(b.source ?? '');
  if (!(SOURCES as readonly string[]).includes(source) || source === 'telefon') source = 'andere';
  const photos = (Array.isArray(b.photos) ? b.photos : []).filter((p): p is string => typeof p === 'string' && p.length > 0);
  if (photos.length > MAX_PHOTOS) return { error: `Höchstens ${MAX_PHOTOS} Fotos.` };
  if (photos.some((p) => p.length > MAX_PHOTO_BYTES * 1.37 + 4)) return { error: 'Ein Foto ist zu gross. Bitte ein kleineres wählen.' };
  return {
    lead: {
      problem, description, name, org, phone, email,
      street: clean(b.street, 120), zip: clean(b.zip, 10), city: clean(b.city, 80), wish: clean(b.wish, 200),
      source, source_detail: clean(b.source_detail, 300)
    },
    photos
  };
}

/** Bildformat an den ersten Bytes erkennen (nur JPEG und PNG) */
export function imageKind(b: Uint8Array): 'jpg' | 'png' | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  return null;
}

/** Erste Adresse aus X-Forwarded-For (vom Proxy gesetzt) */
export function clientIp(h: { get(n: string): string | null }): string {
  return (h.get('cf-connecting-ip') || h.get('x-real-ip') || (h.get('x-forwarded-for') ?? '').split(',')[0] || 'unbekannt').trim().slice(0, 64);
}

const line = (label: string, v: string | null | undefined) => (v ? `${label}: ${v}\n` : '');

/** E-Mail ans Büro: alles Wichtige auf einen Blick, «Antworten» geht an die Kundin */
export function officeMail(l: LeadIn, company: string, photos: number, appUrl: string) {
  const where = [l.street, [l.zip, l.city].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const subject = `Neue Anfrage: ${l.problem || 'Anfrage'} · ${l.org || l.name}${l.city ? ', ' + l.city : ''}`.slice(0, 180);
  const text = `Neue Anfrage über das Formular von ${company}\n\n`
    + line('Problem', l.problem || 'nicht gewählt')
    + (l.description ? `Beschreibung:\n${l.description}\n` : '')
    + (photos ? `Fotos: ${photos} (in Trick2 ansehen)\n` : '')
    + '\n'
    + line('Name', l.name) + line('Firma', l.org) + line('Telefon', l.phone) + line('E-Mail', l.email)
    + line('Einsatzort', where) + line('Wunschtermin', l.wish)
    + `Herkunft: ${SOURCE_LABEL[l.source] ?? l.source}${l.source_detail ? ` (${l.source_detail})` : ''}\n\n`
    + `In Trick2 öffnen: ${appUrl}\n`
    + (l.email ? '\n«Antworten» geht direkt an die Kundin bzw. den Kunden.\n' : '');
  return { subject, text };
}

/** Bestätigung an die Kundin oder den Kunden */
export function confirmMail(l: LeadIn, company: string, phone: string | null) {
  const subject = `Ihre Anfrage bei ${company}`.slice(0, 180);
  const where = [l.street, [l.zip, l.city].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const text = `Guten Tag ${l.name}\n\n`
    + `Vielen Dank für Ihre Anfrage. Sie ist bei uns angekommen, wir melden uns so bald wie möglich.\n\n`
    + 'Ihre Angaben:\n'
    + line('Problem', l.problem) + (l.description ? `Beschreibung: ${l.description}\n` : '')
    + line('Einsatzort', where) + line('Wunschtermin', l.wish) + line('Telefon', l.phone)
    + (phone ? `\nDringend? Rufen Sie uns an: ${phone}\n` : '')
    + `\nFreundliche Grüsse\n${company}\n\n`
    + 'Sie erhalten diese E-Mail, weil diese Adresse im Anfrageformular angegeben wurde. War das nicht Sie? Dann können Sie die E-Mail ignorieren.\n';
  return { subject, text };
}
