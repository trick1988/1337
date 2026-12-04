// Rechnungen und Offerten: Beträge, Status, Schweizer QR-Rechnung (Swiss Payment Standards, Version 2.x)
import type { Customer, Invoice, InvoiceLine, InvoiceStatus } from '../../lib/data';
import { daysUntil } from '../../lib/format';

const r2 = (n: number) => Math.round(n * 100 + Number.EPSILON * 100) / 100;
/** Auf 5 Rappen runden (Schweizer Barzahlungsrundung, üblich auf Rechnungen) */
export const r05 = (n: number) => Math.round(n * 20 + Number.EPSILON * 20) / 20;

export const lineAmount = (l: InvoiceLine) => r2(Number(l.qty) * Number(l.price));
export function totals(i: Pick<Invoice, 'lines' | 'vat_rate'>) {
  const net = r2(i.lines.reduce((s, l) => s + lineAmount(l), 0));
  const vat = r2(net * Number(i.vat_rate) / 100);
  const raw = r2(net + vat);
  const total = r05(raw);
  return { net, vat, rounding: r2(total - raw), total };
}

export const STATUS: Record<InvoiceStatus, [string, string]> = {
  entwurf: ['Entwurf', 'amber'], versendet: ['Versendet', 'blue'], angenommen: ['Angenommen', 'green'], abgelehnt: ['Abgelehnt', ''], bezahlt: ['Bezahlt', 'green']
};
export const isOverdue = (i: Invoice) => i.kind === 'rechnung' && i.status === 'versendet' && !!i.due_date && daysUntil(i.due_date) < 0;
export const statusOf = (i: Invoice): [string, string] => (isOverdue(i) ? ['Überfällig', 'red'] : STATUS[i.status] ?? [i.status, '']);

// ---------- Adressen ----------
export interface Addr { name: string; street: string; building: string; zip: string; city: string; country: string }
/** «Tössfeldstrasse 30, 8406 Winterthur» → Strasse, Hausnummer, PLZ, Ort */
export function splitAddress(s: string | null | undefined): Omit<Addr, 'name' | 'country'> {
  const t = (s ?? '').trim();
  const m = t.match(/^(.*?),?\s*(\d{4})\s+(.+)$/);
  const streetPart = (m ? m[1] : t).replace(/,\s*$/, '').trim();
  const sm = streetPart.match(/^(.*?)\s+(\d+\s?[a-zA-Z]?(?:[-/]\d+[a-zA-Z]?)?)$/);
  return { street: sm ? sm[1] : streetPart, building: sm ? sm[2] : '', zip: m ? m[2] : '', city: m ? m[3].trim() : '' };
}
export function customerAddr(c: Customer): Addr {
  const s = splitAddress(c.street);
  return { name: c.name, street: s.street, building: s.building, zip: c.zip ?? '', city: c.city ?? '', country: 'CH' };
}

// ---------- IBAN und Referenzen ----------
export const cleanIban = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, '').toUpperCase();
const mod97 = (digits: string) => { let r = 0; for (const ch of digits) r = (r * 10 + Number(ch)) % 97; return r; };
const toDigits = (s: string) => s.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
export function validIban(s: string | null | undefined) {
  const i = cleanIban(s);
  if (!/^(CH|LI)\d{2}[0-9A-Z]{17}$/.test(i)) return false;
  return mod97(toDigits(i.slice(4) + i.slice(0, 4))) === 1;
}
/** QR-IBAN: Institutsidentifikation 30000–31999, verlangt eine QR-Referenz */
export const isQrIban = (s: string | null | undefined) => { const iid = Number(cleanIban(s).slice(4, 9)); return iid >= 30000 && iid <= 31999; };
/** Prüfziffer Modulo 10 rekursiv (QR-Referenz / ESR) */
export function mod10(digits: string) {
  const t = [0, 9, 4, 6, 8, 2, 7, 1, 3, 5];
  let c = 0;
  for (const ch of digits) c = t[(c + Number(ch)) % 10];
  return String((10 - c) % 10);
}
/** 27-stellige QR-Referenz aus der Rechnungsnummer */
export function qrReference(number: string) {
  const d = number.replace(/\D/g, '').slice(-26).padStart(26, '0');
  return d + mod10(d);
}
/** ISO-11649-Creditor-Reference (RF…) aus der Rechnungsnummer, für normale IBAN */
export function scorReference(number: string) {
  const body = number.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 21);
  const check = 98 - mod97(toDigits(body + 'RF00'));
  return 'RF' + String(check).padStart(2, '0') + body;
}
export const formatRef = (ref: string) => (ref.startsWith('RF') ? ref.replace(/(.{4})/g, '$1 ').trim() : ref.replace(/^(\d{2})(\d{5})(\d{5})(\d{5})(\d{5})(\d{5})$/, '$1 $2 $3 $4 $5 $6'));
export const formatIban = (s: string) => cleanIban(s).replace(/(.{4})/g, '$1 ').trim();

/** Nur Zeichen, die der Standard erlaubt */
const qrText = (s: string | null | undefined, max: number) =>
  (s ?? '').replace(/[–—]/g, '-').replace(/[’‘]/g, "'").replace(/[«»“”„]/g, '"').replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

export interface QrBill { iban: string; creditor: Addr; amount: number | null; debtor: Addr | null; refType: 'QRR' | 'SCOR' | 'NON'; reference: string; message: string }

export function qrBill(o: { iban: string; creditor: Addr; amount: number | null; debtor: Addr | null; number: string; message: string }): QrBill {
  const qr = isQrIban(o.iban);
  return { iban: cleanIban(o.iban), creditor: o.creditor, amount: o.amount, debtor: o.debtor, refType: qr ? 'QRR' : 'SCOR', reference: qr ? qrReference(o.number) : scorReference(o.number), message: o.message };
}

/** Inhalt des Swiss QR Code (Elemente mit Zeilenumbruch getrennt) */
export function qrPayload(b: QrBill) {
  const a = (x: Addr | null) => (x ? ['S', qrText(x.name, 70), qrText(x.street, 70), qrText(x.building, 16), qrText(x.zip, 16), qrText(x.city, 35), x.country || 'CH'] : ['', '', '', '', '', '', '']);
  return [
    'SPC', '0200', '1', b.iban,
    ...a(b.creditor),
    '', '', '', '', '', '', '', // endgültiger Zahlungsempfänger (nicht verwendet)
    b.amount != null ? b.amount.toFixed(2) : '', 'CHF',
    ...a(b.debtor),
    b.refType, b.refType === 'NON' ? '' : b.reference,
    qrText(b.message, 140), 'EPD'
  ].join('\r\n');
}
