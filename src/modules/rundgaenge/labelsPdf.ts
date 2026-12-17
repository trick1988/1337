// Etiketten der Kontrollpunkte als PDF (A4 hoch, 8 Etiketten pro Seite, 2 × 4, je 95 × 68 mm): QR-Code, Name, Ort, Code zum
// Eintippen und Firma. Der QR-Code enthält die Adresse von Trick2 mit dem Code (#/k/CODE): Die Handykamera öffnet damit direkt
// den Kontrollpunkt, der Scanner in Trick2 liest denselben Code. jsPDF und qrcode-generator werden erst hier geladen.
// Dieselben Etiketten gibt es für die Fallen der Monitoringpläne (kind 'f', #/f/CODE, Überschrift = Artikel).
import { qrUrl, type QrKind } from '../../lib/qrlink';
import { fmtCode } from './rundgaenge';

export interface LabelInput {
  company: string; base: string; kind?: QrKind;
  points: { name: string; place: string; code: string; customer?: string | null; heading?: string }[];
}

// Standardschrift von jsPDF kennt nur WinAnsi: Striche und Anführungszeichen ersetzen
const plain = (s: string) => s.replace(/\u2212/g, '-').replace(/[\u2013\u2014]/g, '-').replace(/[\u00ab\u00bb]/g, '"').replace(/[\u00a0\u202f]/g, ' ').replace(/\u00ad/g, '');
const NAVY: [number, number, number] = [18, 41, 74], BLUE: [number, number, number] = [37, 99, 235], MUTED: [number, number, number] = [90, 105, 125];
const COLS = 2, ROWS = 4, LW = 95, LH = 68, X0 = (210 - COLS * LW) / 2, Y0 = (297 - ROWS * LH) / 2;

export async function buildLabelsPdf(o: LabelInput): Promise<Blob> {
  const [{ jsPDF }, qrMod] = await Promise.all([import('jspdf'), import('qrcode-generator')]);
  const qrcode = qrMod.default;
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });

  o.points.forEach((p, i) => {
    const k = i % (COLS * ROWS);
    if (i > 0 && k === 0) doc.addPage();
    if (k === 0) cutLines(doc);
    const x = X0 + (k % COLS) * LW, y = Y0 + Math.floor(k / COLS) * LH;

    // QR-Code links (Fehlerkorrektur Q: bleibt auch mit Kratzern oder Schmutz lesbar)
    const qr = qrcode(0, 'Q');
    qr.addData(qrUrl(o.base, o.kind ?? 'k', p.code), 'Byte'); qr.make();
    const n = qr.getModuleCount(), size = 40, cell = size / (n + 2), qx = x + 6, qy = y + (LH - size) / 2 - 3;
    doc.setFillColor(255, 255, 255); doc.rect(qx, qy, size, size, 'F');
    doc.setFillColor(0, 0, 0);
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) doc.rect(qx + (c + 1) * cell, qy + (r + 1) * cell, cell + 0.02, cell + 0.02, 'F');
    // Code zum Eintippen unter dem QR-Code
    doc.setFont('courier', 'bold'); doc.setFontSize(12.5); doc.setTextColor(...NAVY);
    doc.text(fmtCode(p.code), qx + size / 2, qy + size + 6, { align: 'center' });

    // Text rechts
    const tx = qx + size + 5, tw = x + LW - 6 - tx;
    let ty = y + 13;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5); doc.setTextColor(...BLUE);
    doc.text((doc.splitTextToSize(plain(p.heading ?? 'Kontrollpunkt').toUpperCase(), tw) as string[])[0], tx, ty); ty += 6;
    doc.setFontSize(13); doc.setTextColor(...NAVY);
    const name = (doc.splitTextToSize(plain(p.name), tw) as string[]).slice(0, 3);
    doc.text(name, tx, ty); ty += name.length * 5.4;
    if (p.place) {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...MUTED);
      const place = (doc.splitTextToSize(plain(p.place), tw) as string[]).slice(0, 3);
      doc.text(place, tx, ty); ty += place.length * 3.9;
    }
    // Firma und Hinweis unten
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...MUTED);
    // Kunde und Firma: eine Zeile, wenn beides Platz hat, sonst je eine eigene Zeile (sonst fehlt der Firmenname)
    const parts = [p.customer, o.company].filter((x): x is string => !!x).map(plain);
    const one = doc.splitTextToSize(parts.join(' · '), tw) as string[];
    const footLines = one.length <= 1 ? one : parts.flatMap((x) => doc.splitTextToSize(x, tw) as string[]).slice(0, 3);
    doc.text(footLines, tx, y + LH - 15 - (footLines.length - 1) * 3.2);
    doc.text(doc.splitTextToSize('Mit der Kamera oder in Trick2 scannen', tw) as string[], tx, y + LH - 11);
  });
  return doc.output('blob');
}

/** Feine Schnittlinien zwischen den Etiketten */
function cutLines(doc: import('jspdf').jsPDF) {
  doc.setDrawColor(203, 213, 225); doc.setLineWidth(0.15); doc.setLineDashPattern([1.2, 1.2], 0);
  for (let c = 0; c <= COLS; c++) doc.line(X0 + c * LW, Y0, X0 + c * LW, Y0 + ROWS * LH);
  for (let r = 0; r <= ROWS; r++) doc.line(X0, Y0 + r * LH, X0 + COLS * LW, Y0 + r * LH);
  doc.setLineDashPattern([], 0);
}
