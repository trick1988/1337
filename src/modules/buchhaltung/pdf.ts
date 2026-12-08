// Rechnung / Offerte als PDF (A4), Rechnungen mit Schweizer QR-Zahlteil. jsPDF und der QR-Generator werden erst hier geladen.
import type { jsPDF as JsPDF } from 'jspdf';
import type { CompanySettings, Customer, Invoice, InvoiceLine, OfferLayout, OfferSection, Site } from '../../lib/data';
import { dateCH, localISO } from '../../lib/format';
import type { Logo } from '../../lib/logo';
import { ADDRESS_Y, letterhead } from '../../lib/pdfHead';
import { type Addr, customerAddr, formatIban, formatRef, lineAmount, qrBill, qrPayload, splitAddress, totals, validIban } from './invoice';
import { DUN_LABEL, dunText } from './dunning';
import { colsOf, isPlain, normLayout, orderedLines, textSections } from './offerLayout';

/** Bild für das PDF (JPEG als Data-URL) */
export interface PdfImage { data: string; w: number; h: number }

export interface PdfInput {
  inv: Invoice; customer: Customer | null; site?: Site | null;
  company: { name: string; address: string | null }; settings: CompanySettings | null;
  reminder?: boolean;
  /** Zahlungserinnerung oder Mahnung: Stufe, Datum, neue Frist, alle Mahngebühren bis zu dieser Stufe, bereits bezahlt */
  dunning?: PdfDunning | null;
  logo?: Logo | null;
  /** Bilder der gestalteten Offerte laden (höchstens maxPx Pixel); null = fehlt */
  images?: (path: string, maxPx: number) => Promise<PdfImage | null>;
}

export interface PdfDunning { level: 1 | 2 | 3; date: string; due: string; fees: number; paid: number }

const money = (n: number) => { const [i, f] = Math.abs(n).toFixed(2).split('.'); return `${n < 0 ? '-' : ''}${i.replace(/\B(?=(\d{3})+(?!\d))/g, '’')}.${f}`; };
const qty = (n: number) => (Number.isInteger(n) ? String(n) : n.toLocaleString('de-CH', { maximumFractionDigits: 2 }));
const NAVY: [number, number, number] = [18, 41, 74], MUTED: [number, number, number] = [90, 105, 125];
const L = 20, R = 190;

/** Erinnerung (auch die frühere «Zahlungserinnerung» ohne Angaben: Stufe 1, heute, Frist 10 Tage) oder Mahnung */
function dunOf(o: PdfInput): PdfDunning | null {
  if (o.dunning) return o.dunning;
  if (!o.reminder) return null;
  const now = new Date();
  return { level: 1, date: localISO(now), due: localISO(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 10)), fees: 0, paid: 0 };
}
const r2 = (n: number) => Math.round(n * 100) / 100;

export async function buildInvoicePdf(o: PdfInput): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  await render(doc, o);
  return doc.output('blob');
}

/** Mahnlauf: alle Erinnerungen und Mahnungen in einem PDF, jede beginnt auf einer neuen Seite */
export async function buildDunningPdfs(list: PdfInput[]): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  for (let k = 0; k < list.length; k++) { if (k) doc.addPage(); await render(doc, list[k]); }
  return doc.output('blob');
}

async function render(doc: JsPDF, o: PdfInput): Promise<void> {
  const { inv, customer, settings: st } = o;
  const dn = dunOf(o);
  const isInv = inv.kind === 'rechnung';
  const t = totals(inv);
  const ca = splitAddress(o.company.address);

  // Absender: Logo oben links, Firmenname und Kontakt auf Höhe der Empfängeradresse
  const contact = [o.company.address, [st?.phone, st?.email].filter(Boolean).join(' · '), st?.website].filter(Boolean) as string[];
  letterhead(doc, L, o.company, contact, o.logo);

  // Empfänger (Fenster rechts)
  doc.setTextColor(...NAVY); doc.setFontSize(10.5);
  if (customer) {
    const lines = [customer.name, customer.kind !== 'privat' && customer.contact ? `z. H. ${customer.contact}` : null, customer.street, [customer.zip, customer.city].filter(Boolean).join(' ')].filter(Boolean) as string[];
    lines.forEach((line, k) => { doc.setFont('helvetica', k === 0 ? 'bold' : 'normal'); doc.text(doc.splitTextToSize(line, R - 118)[0] as string, 118, ADDRESS_Y + k * 5); });
  }

  // Titel und Angaben
  const title = dn ? DUN_LABEL[dn.level] : isInv ? 'Rechnung' : 'Offerte';
  doc.setFont('helvetica', 'bold'); doc.setFontSize(20); doc.setTextColor(...NAVY); doc.text(title, L, 88);
  doc.setFontSize(10); doc.setFont('helvetica', 'normal'); doc.setTextColor(...MUTED);
  // Erinnerung und Mahnung: eigenes Datum und eine neue Zahlungsfrist
  const open = dn ? r2(t.total + dn.fees - dn.paid) : t.total;
  const meta: [string, string][] = [
    [isInv ? 'Rechnungsnummer' : 'Offertnummer', inv.number],
    ...(dn
      ? [['Rechnung vom', dateCH(inv.date)], [`${dn.level === 1 ? 'Erinnerung' : 'Mahnung'} vom`, dateCH(dn.date)], ['Zahlbar bis', dateCH(dn.due)]] as [string, string][]
      : [['Datum', dateCH(inv.date)] as [string, string], ...(inv.due_date ? [[isInv ? 'Zahlbar bis' : 'Gültig bis', dateCH(inv.due_date)] as [string, string]] : [])]),
    ...(o.site ? [['Einsatzort', [o.site.name !== o.site.street ? o.site.name : null, [o.site.street, o.site.city].filter(Boolean).join(', ')].filter(Boolean).join(', ')] as [string, string]] : []),
    ...(st?.vat_no ? [['MWST-Nr.', st.vat_no] as [string, string]] : [])
  ];
  let y = 96;
  for (const [k, v] of meta) { doc.setTextColor(...MUTED); doc.text(k, L, y); doc.setTextColor(...NAVY); doc.text(doc.splitTextToSize(v, 120)[0], L + 38, y); y += 5; }
  if (inv.title) { y += 3; doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.text(doc.splitTextToSize(inv.title, R - L), L, y); y += 6; doc.setFont('helvetica', 'normal'); }
  if (dn) {
    y += 2; doc.setFontSize(10); doc.setTextColor(...NAVY);
    const msg = dunText(dn.level, { number: inv.number, date: inv.date, due: inv.due_date ?? inv.date, newDue: dn.due, open, fees: dn.fees, chf: (n) => `CHF ${money(n)}`, ch: (d) => dateCH(d) });
    const ls = doc.splitTextToSize(msg, R - L); doc.text(ls, L, y); y += ls.length * 4.8 + 2;
  }

  // Gestaltete Offerte: eigene Seiten mit Abschnitten (Text, Bilder, Preise) und dem Block «Positionen und Total»
  if (!isInv && !dn && !isPlain(inv.layout)) {
    await offerPages(doc, y, o, normLayout(inv.layout));
    return;
  }

  const end = positions(doc, y, o, inv.lines, dn);
  y = end.y;
  const bottom = end.bottom;

  // QR-Zahlteil (nur Rechnungen mit gültiger IBAN)
  if (isInv && validIban(st?.iban)) {
    // Zahlteil beginnt bei 192 mm: endet der Text darüber mit etwas Abstand, bleibt alles auf einer Seite
    if (bottom > 186) doc.addPage();
    const creditor: Addr = { name: o.company.name, street: ca.street, building: ca.building, zip: ca.zip, city: ca.city, country: 'CH' };
    const bill = qrBill({ iban: st!.iban!, creditor, amount: open > 0 ? open : null, debtor: customer ? customerAddr(customer) : null, number: inv.number, message: `${dn ? DUN_LABEL[dn.level] : 'Rechnung'} ${inv.number}` });
    await paymentPart(doc, bill);
  } else if (isInv) {
    if (y > 280) { doc.addPage(); y = 24; }
    doc.setFontSize(8); doc.setTextColor(...MUTED); doc.text('Für den QR-Zahlteil die IBAN unter «Einstellungen» hinterlegen.', L, Math.max(y + 4, 287));
  }
}

/** Tabelle mit Kopfzeile (Beschreibung, Menge, Einheit, Preis, Betrag); bricht bei Bedarf auf die nächste Seite um */
function table(doc: JsPDF, y0: number, lines: InvoiceLine[]): number {
  let y = y0;
  // Kopfzeile nicht allein unten auf der Seite (bei Rechnungen und einfachen Offerten steht sie immer weit oben)
  if (y + 14 > 272) { doc.addPage(); y = 24; }
  const head = () => {
    doc.setFillColor(234, 242, 254); doc.rect(L, y - 4.5, R - L, 7, 'F');
    doc.setFontSize(8.5); doc.setFont('helvetica', 'bold'); doc.setTextColor(...NAVY);
    doc.text('Beschreibung', L + 2, y); doc.text('Menge', 128, y, { align: 'right' }); doc.text('Einheit', 131, y); doc.text('Preis', 166, y, { align: 'right' }); doc.text('Betrag', R - 2, y, { align: 'right' });
    doc.setFont('helvetica', 'normal'); y += 7;
  };
  head();
  doc.setFontSize(9.5);
  for (const l of lines) {
    const txt = doc.splitTextToSize(l.text || '–', 100) as string[];
    if (y + txt.length * 4.4 > 272) { doc.addPage(); y = 24; head(); doc.setFontSize(9.5); }
    doc.setTextColor(...NAVY);
    doc.text(txt, L + 2, y);
    doc.text(qty(Number(l.qty)), 128, y, { align: 'right' }); doc.text(l.unit ?? '', 131, y);
    doc.text(money(Number(l.price)), 166, y, { align: 'right' }); doc.text(money(lineAmount(l)), R - 2, y, { align: 'right' });
    y += txt.length * 4.4 + 1.6;
    doc.setDrawColor(226, 232, 240); doc.setLineWidth(0.2); doc.line(L, y - 2.6, R, y - 2.6);
  }
  return y;
}

/** Positionen, Total und der Text darunter (Zahlungsfrist bzw. Gültigkeit, Bemerkung, Text aus den Einstellungen) */
function positions(doc: JsPDF, y0: number, o: PdfInput, lines: InvoiceLine[], dn: PdfDunning | null = null): { y: number; bottom: number } {
  const { inv, settings: st } = o;
  const isInv = inv.kind === 'rechnung';
  const t = totals(inv);
  let y = y0;
  // Positionen
  y = table(doc, y + 4, lines);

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
  // Mahnung: bereits bezahlt und Mahngebühren, darunter der offene Betrag (wie im QR-Zahlteil)
  if (dn && (dn.paid > 0 || dn.fees > 0)) {
    doc.setFontSize(9.5);
    if (dn.paid > 0) row('Bereits bezahlt', '-' + money(dn.paid));
    if (dn.fees > 0) row('Mahngebühren', money(dn.fees));
    doc.setDrawColor(...NAVY); doc.setLineWidth(0.5); doc.line(130, y - 3.4, R, y - 3.4); y += 1;
    doc.setFontSize(11); row('Offen CHF', money(r2(t.total + dn.fees - dn.paid)), true);
  }
  let bottom = y - 5.2; // Grundlinie der letzten gedruckten Zeile

  // Text
  y += 4; doc.setFontSize(9.5); doc.setFont('helvetica', 'normal'); doc.setTextColor(...NAVY);
  // Die Erinnerung nennt die neue Frist schon im Brieftext
  const foot = dn ? [] : [
    isInv ? (inv.due_date ? `Zahlbar bis ${dateCH(inv.due_date)} netto.` : `Zahlbar innert ${st?.payment_days ?? 30} Tagen netto.`) : inv.due_date ? `Diese Offerte ist gültig bis ${dateCH(inv.due_date)}.` : null,
    inv.notes, st?.invoice_text
  ].filter(Boolean) as string[];
  for (const f of foot) { const ls = doc.splitTextToSize(f, R - L); if (y + ls.length * 4.6 > 285) { doc.addPage(); y = 24; } doc.text(ls, L, y); bottom = y + (ls.length - 1) * 4.6; y += ls.length * 4.6 + 1.4; }
  return { y, bottom };
}

/** Bildgrösse im PDF: gross (1 pro Zeile) schärfer, kleine Bilder mit weniger Pixeln (kleineres PDF für den E-Mail-Versand) */
const IMG_PX = { 1: 1300, 2: 900, 3: 640 } as const;
const IMG_MAXH = { 1: 115, 2: 80, 3: 56 } as const;
/** Unterste Grundlinie für Abschnitte (darunter steht die Seitenzahl) */
const BOTTOM = 277;

/** Gestaltete Offerte: Seite 1 unter Briefkopf und Angaben, jede weitere Seite auf einem neuen Blatt. Seitenzahlen unten. */
async function offerPages(doc: JsPDF, y0: number, o: PdfInput, layout: OfferLayout) {
  // Bilder parallel laden; dasselbe Bild in mehreren Abschnitten nur einmal (in der grössten gebrauchten Auflösung)
  const want = new Map<string, number>();
  for (const s of textSections(layout)) for (const im of s.images ?? []) want.set(im.path, Math.max(want.get(im.path) ?? 0, IMG_PX[colsOf(s)]));
  const loaded = new Map<string, PdfImage | null>(await Promise.all([...want].map(async ([p, px]) => [p, o.images ? await o.images(p, px).catch(() => null) : null] as const)));
  const all = orderedLines(o.inv.lines, layout);
  let y = y0;
  for (const [pi, page] of layout.pages.entries()) {
    if (pi > 0) { doc.addPage(); y = 24; }
    for (const s of page.sections) {
      if (s.kind === 'total') y = positions(doc, y, o, all).y;
      else y = section(doc, y, s, o.inv.lines.filter((l) => l.sec === s.id), loaded);
    }
  }
  const n = doc.getNumberOfPages();
  if (n > 1) {
    for (let i = 1; i <= n; i++) {
      doc.setPage(i);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...MUTED);
      doc.text(`Offerte ${o.inv.number}`, L, 290); doc.text(`Seite ${i} von ${n}`, R, 290, { align: 'right' });
    }
  }
}

/** Abschnitt: Titel, Text, Bilder (1–3 pro Zeile, Seitenverhältnis bleibt) und eigene Preise mit Summe */
function section(doc: JsPDF, y0: number, s: OfferSection, lines: InvoiceLine[], imgs: Map<string, PdfImage | null>): number {
  let y = y0 + 5;
  const room = (h: number) => { if (y + h > BOTTOM) { doc.addPage(); y = 24; } };
  const title = s.title?.trim();
  if (title) {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(12.5); doc.setTextColor(...NAVY);
    const ls = doc.splitTextToSize(title, R - L) as string[];
    room(ls.length * 5.6 + 12); // Titel nicht allein unten auf der Seite
    doc.text(ls, L, y); y += ls.length * 5.6 + 0.6;
  }
  const text = s.text?.trim();
  if (text) {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(...NAVY);
    for (const line of doc.splitTextToSize(text, R - L) as string[]) { room(4.6); doc.text(line, L, y); y += 4.6; }
    y += 1.4;
  }
  const list = (s.images ?? []).map((im) => imgs.get(im.path)).filter((x): x is PdfImage => !!x);
  if (list.length) {
    const c = colsOf(s), gap = 4, cw = (R - L - gap * (c - 1)) / c, maxH = IMG_MAXH[c];
    y -= 2; // Bilder beginnen oben bündig mit dem Text darüber
    for (let i = 0; i < list.length; i += c) {
      const row = list.slice(i, i + c);
      const dims = row.map((im) => { const k = Math.min(cw / im.w, maxH / im.h); return { w: im.w * k, h: im.h * k }; });
      const rh = Math.max(...dims.map((d) => d.h));
      if (y + rh > BOTTOM + 4) { doc.addPage(); y = 20; }
      row.forEach((im, k) => doc.addImage(im.data, 'JPEG', L + k * (cw + gap) + (cw - dims[k].w) / 2, y, dims[k].w, dims[k].h, undefined, 'FAST'));
      y += rh + gap;
    }
    y += 3;
  }
  if (lines.length) {
    y = table(doc, y + 2, lines);
    if (lines.length > 1) {
      room(6);
      const sum = lines.reduce((a, l) => a + lineAmount(l), 0);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); doc.setTextColor(...NAVY);
      doc.text('Summe', 130, y); doc.text(money(sum), R - 2, y, { align: 'right' });
      doc.setFont('helvetica', 'normal'); y += 5.2;
    }
  }
  return y;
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
