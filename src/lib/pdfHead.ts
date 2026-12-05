// Briefkopf für Rechnung, Offerte, Zahlungserinnerung und Lohnabrechnung (A4, mm):
// Firmenlogo gross oben links, darunter Firmenname und Kontakt, rechts das Adressfenster.
import type { jsPDF as JsPDF } from 'jspdf';
import { fitLogo, type Logo } from './logo';

const NAVY: [number, number, number] = [18, 41, 74], BLUE: [number, number, number] = [37, 99, 235], MUTED: [number, number, number] = [90, 105, 125];
/** Linke Spalte bis kurz vor das Adressfenster (x = 118 mm) */
const MAXW = 92;
/** Oberkante der Empfängeradresse (Fenster rechts) */
export const ADDRESS_Y = 46;

export function letterhead(doc: JsPDF, L: number, company: { name: string }, contact: string[], logo?: Logo | null) {
  let y = 22;
  if (logo) {
    // Logo bis 80 × 28 mm (weisser Rand ist schon weggeschnitten), Firmenname rückt darunter
    const s = fitLogo(logo, 80, 28);
    doc.addImage(logo.data, logo.fmt, L, 12, s.w, s.h);
    y = 12 + s.h + 8;
  }
  doc.setTextColor(...NAVY); doc.setFont('helvetica', 'bold');
  let size = logo ? 13 : 15;
  doc.setFontSize(size);
  while (size > 9 && doc.getTextWidth(company.name) > MAXW) { size -= 0.5; doc.setFontSize(size); }
  doc.text(company.name, L, y);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...MUTED);
  contact.forEach((line, k) => doc.text(doc.splitTextToSize(line, MAXW)[0] as string, L, y + 6 + k * 4.4));
  const lineY = y + 6 + Math.max(0, contact.length - 1) * 4.4 + 5.2;
  doc.setDrawColor(...BLUE); doc.setLineWidth(0.8); doc.line(L, lineY, L + 14, lineY);
  return lineY;
}
