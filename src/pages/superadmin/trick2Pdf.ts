// Lizenzrechnung von Trick2 an eine Firma: derselbe Rechnungsaufbau wie in der Buchhaltung (A4 mit Schweizer QR-Zahlteil),
// Absender ist Trick2 mit dem Trick2-Logo. Betreff und Text der E-Mail.
import type { CompanySettings, Customer, Invoice, InvoiceLine } from '../../lib/data';
import type { Trick2Billing, Trick2Invoice } from '../../lib/types';
import { LOGO_PATH } from '../../components/Logo';
import { renderLogo, type Logo } from '../../lib/logo';
import { chf, dateCH } from '../../lib/format';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const month = (iso: string) => new Date(iso + 'T12:00:00').toLocaleDateString('de-CH', { month: 'long', year: 'numeric' });
/** «Dezember 2026» oder «Dezember 2026 bis Februar 2027» */
export const periodName = (i: Pick<Trick2Invoice, 'period_from' | 'period_to'>) =>
  month(i.period_from) === month(i.period_to) ? month(i.period_from) : `${month(i.period_from)} bis ${month(i.period_to)}`;
const monthShort = (iso: string) => new Date(iso + 'T12:00:00').toLocaleDateString('de-CH', { month: 'short', year: 'numeric' });
/** Für Listen: «Dez. 2026» oder «Dez. 2026 – Feb. 2027» */
export const periodShort = (i: Pick<Trick2Invoice, 'period_from' | 'period_to'>) =>
  monthShort(i.period_from) === monthShort(i.period_to) ? monthShort(i.period_from) : `${monthShort(i.period_from)} – ${monthShort(i.period_to)}`;
export const t2FileName = (i: Pick<Trick2Invoice, 'number'>) => `Rechnung-${i.number}.pdf`;
/** Absenderadresse in einer Zeile: «Beispielweg 1, 8000 Zürich» */
export const billingAddress = (b: Trick2Billing) => [b.street.trim(), [b.zip.trim(), b.city.trim()].filter(Boolean).join(' ')].filter(Boolean).join(', ');

/** Position: Lizenzen × Monate zum Preis pro Lizenz und Monat (Betrag wie in der Datenbank: lic × Preis × Monate) */
export function t2Lines(i: Pick<Trick2Invoice, 'licenses' | 'months' | 'price' | 'period_from' | 'period_to'>): InvoiceLine[] {
  return [{
    text: `Trick2 Software-Abo: ${plural(i.licenses, 'Lizenz', 'Lizenzen')} × ${plural(i.months, 'Monat', 'Monate')}\nZeitraum ${dateCH(i.period_from)} bis ${dateCH(i.period_to)}, Preis pro Lizenz und Monat`,
    qty: i.licenses * i.months, unit: 'Lizenzmonate', price: Number(i.price)
  }];
}

let logo: Promise<Logo | null> | null = null;
/** Trick2-Logo (Marineblau) für das PDF, einmal aufbereitet */
function trick2Logo() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="864" height="1000" viewBox="0 0 86.4 100"><path d="${LOGO_PATH}" fill="#12294A"/></svg>`;
  logo ??= renderLogo('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)).catch(() => null);
  return logo;
}

export async function buildTrick2Pdf(i: Trick2Invoice, b: Trick2Billing): Promise<Blob> {
  const { buildInvoicePdf } = await import('../../modules/buchhaltung/pdf');
  const inv = {
    id: i.id, company_id: '', created_at: i.created_at, kind: 'rechnung', number: i.number,
    title: `Trick2 Software-Abo, ${periodName(i)}`, customer_id: null, job_id: null,
    date: i.date, due_date: i.due_date, status: 'versendet', lines: t2Lines(i), vat_rate: Number(i.vat_rate),
    notes: 'Eine Lizenz pro aktivem Zugang. Deaktivierte Zugänge belegen keine Lizenz.', sent_at: null, paid_at: null
  } as Invoice;
  const customer = {
    id: '', company_id: '', created_at: '', name: i.to_name, kind: 'firma', contact: i.to_contact || null,
    street: i.to_street, zip: i.to_zip, city: i.to_city, email: i.to_email || null, phone: null, notes: null
  } as Customer;
  const settings = {
    iban: b.iban, email: b.email, phone: b.phone || null, vat_no: b.vat_no || null, website: b.website || null,
    invoice_text: 'Vielen Dank, dass Sie mit Trick2 arbeiten.', payment_days: b.payment_days
  } as CompanySettings;
  return buildInvoicePdf({ inv, customer, company: { name: b.name, address: billingAddress(b) }, settings, logo: await trick2Logo() });
}

/** Betreff und Text der E-Mail an die Firma */
export function t2Mail(i: Trick2Invoice, b: Trick2Billing, note = '') {
  const subject = `Rechnung ${i.number}: Trick2 Software-Abo, ${periodName(i)}`;
  const text = [
    `Guten Tag${i.to_contact ? ' ' + i.to_contact : ''}`,
    '',
    ...(note.trim() ? [note.trim(), ''] : []),
    `Im Anhang erhalten Sie die Rechnung ${i.number} für Ihr Trick2 Software-Abo:`,
    `${plural(i.licenses, 'Lizenz', 'Lizenzen')}, ${dateCH(i.period_from)} bis ${dateCH(i.period_to)}, Total ${chf(i.total)}.`,
    '',
    `Bitte bezahlen Sie bis ${dateCH(i.due_date)} mit dem QR-Zahlteil auf der Rechnung.`,
    '',
    'Vielen Dank, dass Sie mit Trick2 arbeiten.',
    '',
    'Freundliche Grüsse',
    b.name || 'Trick2',
    [b.email, b.phone, b.website].filter(Boolean).join(' · ')
  ].join('\n');
  return { subject, text };
}
