// Briefkopf für Rechnung, Offerte, Zahlungserinnerung, Lohnabrechnung und Arbeitsrapport (A4, mm):
// Firmenlogo oben links in Einheitsgrösse. Mit Logo stehen Firmenname und Kontakt auf derselben Höhe wie die
// Empfängeradresse rechts (Zeile für Zeile), damit das Logo darüber genug Platz und Abstand hat.
import type { jsPDF as JsPDF } from 'jspdf';
import { drawLogo, type Logo } from './logo';

const NAVY: [number, number, number] = [18, 41, 74], BLUE: [number, number, number] = [37, 99, 235], MUTED: [number, number, number] = [90, 105, 125];
/** Linke Spalte bis kurz vor das Adressfenster (x = 118 mm) */
const MAXW = 92;
/** Erste Zeile der Empfängeradresse (Fenster rechts, Grundlinie) */
export const ADDRESS_Y = 46;
/** Zeilenabstand der Empfängeradresse: die Kontaktzeilen links stehen auf denselben Linien */
export const ADDRESS_LINE = 5;

export function letterhead(doc: JsPDF, L: number, company: { name: string }, contact: string[], logo?: Logo | null) {
  // Ohne Logo bleibt der Absender oben; mit Logo (oben, höchstens 62 × 24 mm, bis y = 36) rückt er auf die Höhe der Kundenadresse
  const y = logo ? ADDRESS_Y : 22;
  const pitch = logo ? ADDRESS_LINE : 4.4;
  if (logo) drawLogo(doc, logo, L, 12);
  doc.setTextColor(...NAVY); doc.setFont('helvetica', 'bold');
  let size = logo ? 13 : 15;
  doc.setFontSize(size);
  while (size > 9 && doc.getTextWidth(company.name) > MAXW) { size -= 0.5; doc.setFontSize(size); }
  doc.text(company.name, L, y);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...MUTED);
  const first = logo ? y + ADDRESS_LINE : y + 6;
  contact.forEach((line, k) => doc.text(doc.splitTextToSize(line, MAXW)[0] as string, L, first + k * pitch));
  const lineY = first + Math.max(0, contact.length - 1) * pitch + 5.2;
  doc.setDrawColor(...BLUE); doc.setLineWidth(0.8); doc.line(L, lineY, L + 14, lineY);
  return lineY;
}
