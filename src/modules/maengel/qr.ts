// Mängel per QR-Code melden (ohne Anmeldung): Typen, Link, Prüfungen und Texte des Plakats (ohne React, mit tests/qrmeldung.test.mjs geprüft).
// Server: Edge Function trick2-meldung und 0046_qr_meldung.sql.

/** Was das öffentliche Formular vom Server bekommt */
export interface QrForm {
  company: string; logo: string | null; phone: string | null;
  /** Meldepunkt, z. B. «Wohnüberbauung Lindenhof – Haus A» */
  name: string; place: string;
  /** vorgewählte Kategorie (leer = frei) und Auswahl */
  category: string; categories: string[];
}
/** Was das Formular sendet; photos als Base64 (JPEG) ohne «data:»-Vorspann */
export interface QrPayload {
  p: string; title: string; description: string; category: string; room: string; name: string; contact: string;
  photos: string[];
  /** verstecktes Feld (Programme füllen es aus) und Millisekunden seit dem Öffnen */
  website: string; t: number;
}
export interface QrApi {
  load(token: string): Promise<QrForm | null>;
  /** Nummer der neuen Meldung (null: still verworfen) */
  submit(p: QrPayload): Promise<{ no: number | null }>;
}

/** Schlüssel im Link (wie defect_point_token in 0046_qr_meldung.sql): 16 Zeichen ohne verwechselbare Zeichen */
export const TOKEN_RE = /^[a-z2-9]{16}$/;
export const MAX_PHOTOS = 3;

/** Link im QR-Code: trick2.com/melden/<schluessel>; in der Demo (ohne Server) mit # */
export function meldenUrl(origin: string, token: string, hash = false): string {
  const o = origin.replace(/[#?].*$/, '').replace(/\/+$/, '');
  return hash ? `${o}/#/melden/${token}` : `${o}/melden/${token}`;
}

/** Schlüssel aus einem Pfad /melden/<schluessel> (sonst null) */
export function tokenOf(path: string): string | null {
  const m = /^\/melden\/([A-Za-z2-9]{16})\/?$/.exec(path);
  return m && TOKEN_RE.test(m[1].toLowerCase()) ? m[1].toLowerCase() : null;
}

/** Telefon oder E-Mail (freiwillig); wie contactError in trick2-meldung/rules.ts */
export function contactError(c: string): string | null {
  const v = c.trim();
  if (!v) return null;
  if (v.includes('@')) return /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,63}$/.test(v) ? null : 'Bitte die E-Mail-Adresse prüfen.';
  return v.replace(/\D/g, '').length >= 9 && /^[+\d][\d\s()/.-]*$/.test(v) ? null : 'Bitte Telefon (mit Vorwahl) oder E-Mail prüfen.';
}

/** Eingaben vor dem Senden prüfen (die Datenbank prüft noch einmal) */
export function formError(p: Pick<QrPayload, 'title' | 'description' | 'room' | 'name' | 'contact' | 'photos'>): string | null {
  const title = p.title.trim();
  if (title.length < 3) return 'Bitte kurz beschreiben, was defekt ist.';
  if (title.length > 120) return 'Der Titel ist zu lang (höchstens 120 Zeichen).';
  if (p.description.length > 2000) return 'Die Beschreibung ist zu lang (höchstens 2000 Zeichen).';
  if (p.room.trim().length > 80) return 'Die Angabe zum Ort ist zu lang (höchstens 80 Zeichen).';
  if (p.name.trim().length > 80) return 'Der Name ist zu lang (höchstens 80 Zeichen).';
  if (p.photos.length > MAX_PHOTOS) return `Höchstens ${MAX_PHOTOS} Fotos.`;
  return contactError(p.contact);
}

/** Ort der Meldung: Ort des Meldepunkts und die Angabe der meldenden Person (wie defect_qr_report) */
export function reportPlace(pointPlace: string, pointName: string, room: string): string {
  const p = [pointPlace.trim(), room.trim().replace(/\s+/g, ' ')].filter(Boolean).join(' – ').slice(0, 200);
  return p || pointName.trim().slice(0, 200);
}

/** Texte auf dem Plakat am Objekt */
export function posterText(company: string, point: string) {
  return {
    title: 'Schaden oder Mangel entdeckt?',
    lead: 'Melden Sie ihn hier – ohne Anmeldung, in einer Minute.',
    steps: ['QR-Code mit der Handykamera scannen', 'Kurz beschreiben, was defekt ist, und ein Foto anhängen', 'Absenden – die Verwaltung kümmert sich darum'],
    point,
    footer: `${company} · Bei Gefahr (Feuer, Wasser, Gas, Verletzte) bitte sofort den Notruf wählen.`
  };
}
