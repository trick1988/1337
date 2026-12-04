// Rechnung / Offerte als PDF (A4), Rechnungen mit Schweizer QR-Zahlteil. jsPDF und der QR-Generator werden erst hier geladen.
import type { jsPDF as JsPDF } from 'jspdf';
import type { CompanySettings, Customer, Invoice, Site } from '../../lib/data';
import { dateCH, localISO } from '../../lib/format';
import { fitLogo, type Logo } from '../../lib/logo';
import { type Addr, customerAddr, formatIban, formatRef, lineAmount, qrBill, qrPayload, splitAddress, totals, validIban } from './invoice';

export interface PdfInput {
  inv: Invoice; customer: Customer | null; site?: Site | null;
  company: { name: string; address: string | null }; settings: CompanySettings | null;
  reminder?: boolean;
  logo?: Logo | null;
}

const money = (n: number) => { const [i, f] = Math.abs(n).toFixed(2).split('.'); return `${n < 0 ? '-' : ''}${i.replace(/\B(?=(\d{3})+(?!\d))/g, '’')}.${f}`; };
const qty = (n: number) => (Number.isInteger(n) ? String(n) : n.toLocaleString('de-CH', { maximumFractionDigits: 2 }));
const NAVY: [number, number, number] = [18, 41, 74], BLUE: [number, number, number] = [37, 99, 235], MUTED: [number, number, number] = [90, 105, 125];

export async function buildInvoicePdf(o: PdfInput): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  const { inv, customer, settings: st } = o;
  const isInv = inv.kind === 'rechnung';
  const t = totals(inv);
  const L = 20, R = 190;
  const ca = splitAddress(o.company.address);

  // Absender
  doc.setTextColor(...NAVY); doc.setFont('helvetica', 'bold'); doc.setFontSize(15); doc.text(o.company.name, L, 22);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...MUTED);
  const contact = [o.company.address, [st?.phone, st?.email].filter(Boolean).join(' · '), st?.website].filter(Boolean) as string[];
  contact.forEach((line, k) => doc.text(line, L, 28 + k * 4.4));
  doc.setDrawColor(...BLUE); doc.setLineWidth(0.8); doc.line(L, 42, L + 14, 42);
  // Firmenlogo oben rechts (höchstens 62 × 24 mm), darunter beginnt das Adressfenster
  if (o.logo) { const s = fitLogo(o.logo, 62, 24); doc.addImage(o.logo.data, o.logo.fmt, R - s.w, 12, s.w, s.h); }

  // Empfänger (Fenster rechts)
  doc.setTextColor(...NAVY); doc.setFontSize(10.5);
  if (customer) {
    const lines = [customer.name, customer.kind !== 'privat' && customer.contact ? `z. H. ${customer.contact}` : null, customer.street, [customer.zip, customer.city].filter(Boolean).join(' ')].filter(Boolean) as string[];
    doc.setFontSize(7); doc.setTextColor(...MUTED); doc.text(`${o.company.name}, ${o.company.address ?? ''}`.slice(0, 80), 118, 49);
    doc.setFontSize(10.5); doc.setTextColor(...NAVY);
    lines.forEach((line, k) => { doc.setFont('helvetica', k === 0 ? 'bold' : 'normal'); doc.text(line, 118, 56 + k * 5); });
  }

  // Titel und Angaben
  const title = o.reminder ? 'Zahlungserinnerung' : isInv ? 'Rechnung' : 'Offerte';
  doc.setFont('helvetica', 'bold'); doc.setFontSize(20); doc.setTextColor(...NAVY); doc.text(title, L, 88);
  doc.setFontSize(10); doc.setFont('helvetica', 'normal'); doc.setTextColor(...MUTED);
  // Erinnerung: neues Datum und eine neue Frist von 10 Tagen ab heute
  const now = new Date();
  const remindDue = localISO(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 10));
  const meta: [string, string][] = [
    [isInv ? 'Rechnungsnummer' : 'Offertnummer', inv.number],
    ...(o.reminder
      ? [['Rechnung vom', dateCH(inv.date)], ['Erinnerung vom', dateCH(localISO(now))], ['Zahlbar bis', dateCH(remindDue)]] as [string, string][]
      : [['Datum', dateCH(inv.date)] as [string, string], ...(inv.due_date ? [[isInv ? 'Zahlbar bis' : 'Gültig bis', dateCH(inv.due_date)] as [string, string]] : [])]),
    ...(o.site ? [['Einsatzort', [o.site.name !== o.site.street ? o.site.name : null, [o.site.street, o.site.city].filter(Boolean).join(', ')].filter(Boolean).join(', ')] as [string, string]] : []),
    ...(st?.vat_no ? [['MWST-Nr.', st.vat_no] as [string, string]] : [])
  ];
  let y = 96;
  for (const [k, v] of meta) { doc.setTextColor(...MUTED); doc.text(k, L, y); doc.setTextColor(...NAVY); doc.text(doc.splitTextToSize(v, 120)[0], L + 38, y); y += 5; }
  if (inv.title) { y += 3; doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.text(doc.splitTextToSize(inv.title, R - L), L, y); y += 6; doc.setFont('helvetica', 'normal'); }
  if (o.reminder) {
    y += 2; doc.setFontSize(10); doc.setTextColor(...NAVY);
    const msg = `Unsere Rechnung vom ${dateCH(inv.date)} war am ${dateCH(inv.due_date)} fällig. Vielleicht ist sie untergegangen. Bitte überweisen Sie den offenen Betrag bis ${dateCH(remindDue)}. Falls Sie bereits bezahlt haben, betrachten Sie dieses Schreiben als gegenstandslos.`;
    const ls = doc.splitTextToSize(msg, R - L); doc.text(ls, L, y); y += ls.length * 4.8 + 2;
  }

  // Positionen
  y += 4;
  const head = () => {
    doc.setFillColor(234, 242, 254); doc.rect(L, y - 4.5, R - L, 7, 'F');
    doc.setFontSize(8.5); doc.setFont('helvetica', 'bold'); doc.setTextColor(...NAVY);
    doc.text('Beschreibung', L + 2, y); doc.text('Menge', 128, y, { align: 'right' }); doc.text('Einheit', 131, y); doc.text('Preis', 166, y, { align: 'right' }); doc.text('Betrag', R - 2, y, { align: 'right' });
    doc.setFont('helvetica', 'normal'); y += 7;
  };
  head();
  doc.setFontSize(9.5);
  for (const l of inv.lines) {
    const txt = doc.splitTextToSize(l.text || '–', 100) as string[];
    if (y + txt.length * 4.4 > 272) { doc.addPage(); y = 24; head(); doc.setFontSize(9.5); }
    doc.setTextColor(...NAVY);
    doc.text(txt, L + 2, y);
    doc.text(qty(Number(l.qty)), 128, y, { align: 'right' }); doc.text(l.unit ?? '', 131, y);
    doc.text(money(Number(l.price)), 166, y, { align: 'right' }); doc.text(money(lineAmount(l)), R - 2, y, { align: 'right' });
    y += txt.length * 4.4 + 1.6;
    doc.setDrawColor(226, 232, 240); doc.setLineWidth(0.2); doc.line(L, y - 2.6, R, y - 2.6);
  }

  // Total
  if (y > 250) { doc.addPage(); y = 24; }
  y += 3;
  const row = (k: string, v: string, bold = false) => { doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.text(k, 130, y); doc.text(v, R - 2, y, { align: 'right' }); y += 5.2; };
  doc.setFontSize(9.5); doc.setTextColor(...NAVY);
  row('Zwischentotal', money(t.net));
  row(`MWST ${Number(inv.vat_rate).toLocaleString('de-CH')} %`, money(t.vat));
  if (t.rounding) row('Rundung', money(t.rounding));
  doc.setDrawColor(...NAVY); doc.setLineWidth(0.5); doc.line(130, y - 3.4, R, y - 3.4); y += 1;
  doc.setFontSize(11); row('Total CHF', money(t.total), true);
  let bottom = y - 5.2; // Grundlinie der letzten gedruckten Zeile

  // Text
  y += 4; doc.setFontSize(9.5); doc.setFont('helvetica', 'normal'); doc.setTextColor(...NAVY);
  // Die Erinnerung nennt die neue Frist schon im Brieftext
  const foot = o.reminder ? [] : [
    isInv ? (inv.due_date ? `Zahlbar bis ${dateCH(inv.due_date)} netto.` : `Zahlbar innert ${st?.payment_days ?? 30} Tagen netto.`) : inv.due_date ? `Diese Offerte ist gültig bis ${dateCH(inv.due_date)}.` : null,
    inv.notes, st?.invoice_text
  ].filter(Boolean) as string[];
  for (const f of foot) { const ls = doc.splitTextToSize(f, R - L); if (y + ls.length * 4.6 > 285) { doc.addPage(); y = 24; } doc.text(ls, L, y); bottom = y + (ls.length - 1) * 4.6; y += ls.length * 4.6 + 1.4; }

  // QR-Zahlteil (nur Rechnungen mit gültiger IBAN)
  if (isInv && validIban(st?.iban)) {
    // Zahlteil beginnt bei 192 mm: endet der Text darüber mit etwas Abstand, bleibt alles auf einer Seite
    if (bottom > 186) doc.addPage();
    const creditor: Addr = { name: o.company.name, street: ca.street, building: ca.building, zip: ca.zip, city: ca.city, country: 'CH' };
    const bill = qrBill({ iban: st!.iban!, creditor, amount: t.total, debtor: customer ? customerAddr(customer) : null, number: inv.number, message: `${o.reminder ? 'Zahlungserinnerung' : 'Rechnung'} ${inv.number}` });
    await paymentPart(doc, bill);
  } else if (isInv) {
    if (y > 280) { doc.addPage(); y = 24; }
    doc.setFontSize(8); doc.setTextColor(...MUTED); doc.text('Für den QR-Zahlteil die IBAN unter «Einstellungen» hinterlegen.', L, Math.max(y + 4, 287));
  }
  return doc.output('blob');
}

/** Zahlteil mit Empfangsschein unten auf der Seite (210 × 105 mm) */
async function paymentPart(doc: JsPDF, b: ReturnType<typeof qrBill>) {
  const qrMod = await import('qrcode-generator');
  const qrcode = qrMod.default;
  qrcode.stringToBytes = (s: string) => Array.from(new TextEncoder().encode(s));
  const qr = qrcode(0, 'M'); qr.addData(qrPayload(b), 'Byte'); qr.make();

  const top = 192;
  doc.setDrawColor(0); doc.setLineWidth(0.2);
  doc.setLineDashPattern([1, 1], 0); doc.line(0, top, 210, top); doc.line(62, top, 62, 297); doc.setLineDashPattern([], 0);
  doc.setFontSize(6.5); doc.setTextColor(0); doc.setFont('helvetica', 'normal');
  doc.text('Vor der Einzahlung abzutrennen', 105, top - 1.5, { align: 'center' });

  const addrLines = (a: Addr) => [a.name, [a.street, a.building].filter(Boolean).join(' '), [a.zip, a.city].filter(Boolean).join(' ')].filter(Boolean);
  const block = (x: number, y: number, head: string, lines: string[], hs: number, vs: number, w: number) => {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(hs); doc.text(head, x, y); y += hs * 0.42 + 0.6;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(vs);
    for (const l of lines) { const ls = doc.splitTextToSize(l, w) as string[]; doc.text(ls, x, y); y += ls.length * vs * 0.4; }
    return y + 2.2;
  };
  const amount = b.amount != null ? b.amount.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') : '';

  // Empfangsschein
  let y = top + 9;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.text('Empfangsschein', 5, y); y += 6;
  y = block(5, y, 'Konto / Zahlbar an', [formatIban(b.iban), ...addrLines(b.creditor)], 6, 8, 52);
  if (b.refType !== 'NON') y = block(5, y, 'Referenz', [formatRef(b.reference)], 6, 8, 52);
  block(5, y, 'Zahlbar durch', b.debtor ? addrLines(b.debtor) : [''], 6, 8, 52);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(6); doc.text('Währung', 5, top + 70); doc.text('Betrag', 20, top + 70);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.text('CHF', 5, top + 74); doc.text(amount, 20, top + 74);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(6); doc.text('Annahmestelle', 57, top + 85, { align: 'right' });

  // Zahlteil: Titel, QR-Code (46 × 46 mm) mit Schweizer Kreuz
  doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.text('Zahlteil', 67, top + 9);
  const n = qr.getModuleCount(), size = 46, x0 = 67, y0 = top + 17, m = size / n;
  doc.setFillColor(0, 0, 0);
  for (let r = 0; r < n; r++) {
    let c = 0;
    while (c < n) {
      if (!qr.isDark(r, c)) { c++; continue; }
      let e = c; while (e < n && qr.isDark(r, e)) e++;
      doc.rect(x0 + c * m, y0 + r * m, (e - c) * m + 0.01, m + 0.01, 'F');
      c = e;
    }
  }
  const cx = x0 + size / 2, cy = y0 + size / 2;
  doc.setFillColor(255, 255, 255); doc.rect(cx - 3.5, cy - 3.5, 7, 7, 'F');
  doc.setFillColor(0, 0, 0); doc.rect(cx - 3, cy - 3, 6, 6, 'F');
  doc.setFillColor(255, 255, 255); doc.rect(cx - 0.6, cy - 1.95, 1.2, 3.9, 'F'); doc.rect(cx - 1.95, cy - 0.6, 3.9, 1.2, 'F');
  doc.setFillColor(0, 0, 0);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.text('Währung', 67, top + 70); doc.text('Betrag', 87, top + 70);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.text('CHF', 67, top + 75); doc.text(amount, 87, top + 75);

  // Angaben rechts
  y = top + 9;
  y = block(118, y, 'Konto / Zahlbar an', [formatIban(b.iban), ...addrLines(b.creditor)], 8, 10, 87);
  if (b.refType !== 'NON') y = block(118, y, 'Referenz', [formatRef(b.reference)], 8, 10, 87);
  if (b.message) y = block(118, y, 'Zusätzliche Informationen', [b.message], 8, 10, 87);
  block(118, y, 'Zahlbar durch', b.debtor ? addrLines(b.debtor) : [''], 8, 10, 87);
}
