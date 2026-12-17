// QR-Codes, die Trick2 direkt öffnen (Falle, Kontrollpunkt, Schlüssel, Messstelle), und die Weiterleitung für alle ohne Zugriff.
// Wer den Code scannt und in dieser Firma kein Konto mit Berechtigung hat, landet auf der Website der Firma
// (qr_landing und qr_target_url in 0047_qr_fallen.sql). Reine Hilfsfunktionen ohne React, auch für die Tests.

/** f = Falle/Objekt im Monitoringplan, k = Kontrollpunkt, s = Schlüssel, z = Messstelle */
export type QrKind = 'f' | 'k' | 's' | 'z';

/** Ergebnis von qr_landing: Name der Firma und Ziel der Weiterleitung (null = keine Website hinterlegt) */
export interface QrLanding { company: string; url: string | null }

/** Zeichen der Codes von Fallen und Kontrollpunkten: ohne I, O, 0 und 1 */
export const QR_CODE_RE = /^[A-HJ-NP-Z2-9]{10}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Kennung eines Schlüssels oder einer Messstelle: auf dem Server eine UUID, in der Demo kurz (z. B. «d123») */
const ID_RE = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[a-z][0-9][a-z0-9]{0,15})$/;

/** Adresse für die Weiterleitung (wie company_settings_qr_url_check): http(s), ohne Leerzeichen, höchstens 300 Zeichen */
export const QR_URL_RE = /^https?:\/\/[^\s<>"]+$/i;
const DOMAIN_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,63}(\/[^\s<>"]*)?$/i;

/** Eingabe im Feld «Weiterleitung für QR-Codes»: leer = Website, «firma.ch» wird zu «https://firma.ch». Fehlertext oder Adresse. */
export function readQrUrl(input: string): { url: string | null } | { error: string } {
  const t = input.trim();
  if (!t) return { url: null };
  const url = QR_URL_RE.test(t) ? t : DOMAIN_RE.test(t) ? 'https://' + t : null;
  if (!url || url.length > 300) return { error: 'Bitte eine gültige Adresse angeben, z. B. https://www.ihre-firma.ch' };
  return { url };
}

/** Ziel wie qr_target_url: eigene Adresse, sonst die Website (auch ohne https://), sonst keins */
export function qrTargetUrl(st: { qr_url?: string | null; website?: string | null } | null | undefined): string | null {
  const own = (st?.qr_url ?? '').trim(), web = (st?.website ?? '').trim();
  if (own) return own;
  if (QR_URL_RE.test(web)) return web;
  if (DOMAIN_RE.test(web)) return 'https://' + web;
  return null;
}

/** Code wie in der Datenbank: Grossbuchstaben ohne Striche und Leerzeichen */
export const normCode = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Pfad eines solchen QR-Codes (#/f/CODE, #/k/CODE, #/s/ID, #/z/ID) oder null */
export function qrLinkOf(pathname: string): { kind: QrKind; code: string } | null {
  const m = /^\/([fksz])\/([^/?#]{1,80})\/?$/.exec(pathname);
  if (!m) return null;
  const kind = m[1] as QrKind, raw = decodeURIComponent(m[2]);
  if (kind === 'f' || kind === 'k') {
    const code = normCode(raw);
    return QR_CODE_RE.test(code) ? { kind, code } : { kind, code: '' };
  }
  const id = raw.toLowerCase();
  return { kind, code: ID_RE.test(id) ? id : '' };
}

export const isUuid = (s: string) => UUID_RE.test(s);

/** Adresse im QR-Code: öffnet Trick2 direkt (auch mit der normalen Handykamera) */
export function qrUrl(base: string, kind: QrKind, code: string) {
  const b = base.replace(/[#?].*$/, '');
  return `${/\.html?$/.test(b) || b.endsWith('/') ? b : b + '/'}#/${kind}/${code}`;
}

/** Code einer Falle aus dem Inhalt eines QR-Codes oder aus der Eingabe (Adresse, «abcde-fghij») */
export function readTrapCode(text: string): string | null {
  const t = text.trim();
  const m = t.match(/#\/f\/([A-Za-z0-9-]+)/);
  if (!m && /#\/[ksz]\//.test(t)) return null;
  const raw = normCode(m ? m[1] : t);
  return QR_CODE_RE.test(raw) ? raw : null;
}

/** Auf diesem Gerät war schon jemand bei Trick2 angemeldet: Mitarbeitende sehen dann zuerst «Anmelden» statt der Weiterleitung */
export const KNOWN_KEY = 'trick2-known';

/** Anfang der Adresse für QR-Codes: in der Demo (Hash-Routen) mit der Datei, sonst die Startadresse (z. B. https://trick2.com/) */
export const appBase = () => (location.hash.startsWith('#/') ? location.origin + location.pathname : location.origin + '/');
