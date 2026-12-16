// Plakat «Mangel melden» als PDF (A4 hoch, ein Meldepunkt pro Seite): grosser QR-Code, kurze Anleitung, Name des Meldepunkts,
// Link zum Eintippen und Firma. Zum Aufhängen am Objekt (Treppenhaus, Waschküche, Lift …). jsPDF und qrcode-generator werden
// erst hier geladen.
import type { Logo } from '../../lib/logo';
import { posterText } from './qr';

export interface PosterInput { company: string; logo: Logo | null; points: { name: string; url: string }[] }

// Standardschrift von jsPDF kennt nur WinAnsi: Striche und Anführungszeichen ersetzen
const plain = (s: string) => s.replace(/\u2212/g, '-').replace(/[\u2013\u2014]/g, '-').replace(/[\u00ab\u00bb]/g, '"').replace(/[\u00a0\u202f]/g, ' ').replace(/\u00ad/g, '');
const NAVY: [number, number, number] = [18, 41, 74], BLUE: [number, number, number] = [37, 99, 235], MUTED: [number, number, number] = [79, 96, 121];
const SKY: [number, number, number] = [234, 242, 254];

export async function buildPosterPdf(o: PosterInput): Promise<Blob> {
  const [{ jsPDF }, qrMod] = await Promise.all([import('jspdf'), import('qrcode-generator')]);
  const qrcode = qrMod.default;
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
  const W = 210, M = 20;

  o.points.forEach((p, i) => {
    if (i > 0) doc.addPage();
    const t = posterText(o.company, p.name);
    let y = 22;
    // Logo oder Firmenname oben
    if (o.logo) {
      const k = Math.min(60 / o.logo.w, 18 / o.logo.h), w = o.logo.w * k, h = o.logo.h * k;
      doc.addImage(o.logo.data, o.logo.fmt, (W - w) / 2, y, w, h);
      y += h + 8;
    } else {
      doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(...MUTED);
      doc.text(plain(o.company), W / 2, y + 6, { align: 'center' });
      y += 16;
    }
    // Titel
    doc.setFont('helvetica', 'bold'); doc.setFontSize(30); doc.setTextColor(...NAVY);
    const title = doc.splitTextToSize(plain(t.title), W - 2 * M) as string[];
    doc.text(title, W / 2, y + 8, { align: 'center' }); y += 8 + title.length * 12;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(15); doc.setTextColor(...NAVY);
    doc.text(plain(t.lead), W / 2, y, { align: 'center' }); y += 10;

    // QR-Code gross in der Mitte (Fehlerkorrektur Q: bleibt auch mit Kratzern oder Schmutz lesbar)
    const qr = qrcode(0, 'Q');
    qr.addData(p.url, 'Byte'); qr.make();
    const n = qr.getModuleCount(), size = 92, cell = size / (n + 4), qx = (W - size) / 2, qy = y;
    doc.setFillColor(...SKY); doc.roundedRect(qx - 6, qy - 6, size + 12, size + 12, 4, 4, 'F');
    doc.setFillColor(255, 255, 255); doc.rect(qx, qy, size, size, 'F');
    doc.setFillColor(0, 0, 0);
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) doc.rect(qx + (c + 2) * cell, qy + (r + 2) * cell, cell + 0.02, cell + 0.02, 'F');
    y = qy + size + 16;

    // Meldepunkt
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(...BLUE);
    doc.text('MELDEPUNKT', W / 2, y, { align: 'center' }); y += 7;
    doc.setFontSize(17); doc.setTextColor(...NAVY);
    const name = (doc.splitTextToSize(plain(t.point), W - 2 * M) as string[]).slice(0, 2);
    doc.text(name, W / 2, y, { align: 'center' }); y += name.length * 7 + 6;

    // drei Schritte
    doc.setFontSize(12.5);
    const sx = 48;
    t.steps.forEach((s, k) => {
      doc.setFillColor(...BLUE); doc.circle(sx, y - 1.6, 3.6, 'F');
      doc.setFont('helvetica', 'bold'); doc.setTextColor(255, 255, 255); doc.text(String(k + 1), sx, y - 0.2, { align: 'center' });
      doc.setFont('helvetica', 'normal'); doc.setTextColor(...NAVY);
      doc.text(doc.splitTextToSize(plain(s), W - sx - 8 - M)[0] as string, sx + 7, y);
      y += 9;
    });

    // Link zum Eintippen und Hinweis unten
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(...MUTED);
    doc.text(plain('Ohne Kamera: ' + p.url.replace(/^https?:\/\//, '')), W / 2, 270, { align: 'center' });
    doc.setFontSize(8.5);
    doc.text(doc.splitTextToSize(plain(t.footer), W - 2 * M) as string[], W / 2, 277, { align: 'center' });
  });
  return doc.output('blob');
}
