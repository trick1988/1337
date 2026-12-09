// Biozid-Nachweis als PDF (A4 quer) für Kontrollen: Zeitraum, Kunde, Summen pro Mittel und jeder Einsatz mit Ort, Einsatzstelle,
// Mittel und Zulassung, Menge, Zielorganismus, Anwender/in und Fachbewilligung. jsPDF wird erst hier geladen.
import type { BiocideUse, CompanySettings } from '../../lib/data';
import type { Logo } from '../../lib/logo';
import { letterhead } from '../../lib/pdfHead';
import { dmy, qty, sums } from './biozid';

export interface NachweisInput {
  company: { name: string; address: string | null }; cs: CompanySettings | null; logo: Logo | null;
  from: string; to: string; label: string; customer: string | null; by: string; created: string;
  uses: BiocideUse[]; permit: (u: BiocideUse) => string;
}

// Standardschrift von jsPDF kennt nur WinAnsi: Striche und Anführungszeichen ersetzen
const plain = (s: string) => s.replace(/−/g, '-').replace(/[–—]/g, '-').replace(/[«»]/g, '"').replace(/[  ]/g, ' ');
const NAVY: [number, number, number] = [18, 41, 74], MUTED: [number, number, number] = [90, 105, 125], SKY: [number, number, number] = [234, 242, 254];
const L = 14, R = 283, BOTTOM = 196;

export async function buildNachweisPdf(o: NachweisInput): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape', compress: true });
  const cs = o.cs;
  const contact = [o.company.address, [cs?.phone, cs?.email].filter(Boolean).join(' · ')].filter(Boolean) as string[];
  const lineY = letterhead(doc, L, o.company, contact, o.logo);

  let y = Math.max(lineY + 12, 58);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(20); doc.setTextColor(...NAVY); doc.text('Biozid-Nachweis', L, y);
  y += 7; doc.setFontSize(11.5);
  doc.text(plain(`${o.customer ? o.customer + ' · ' : ''}${o.label} (${dmy(o.from)} bis ${dmy(o.to)})`), L, y);
  y += 5.5; doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...MUTED);
  doc.text(plain(`${o.uses.length === 1 ? '1 Einsatz' : `${o.uses.length} Einsätze`} · erstellt am ${o.created} von ${o.by} mit Trick2`), L, y);
  y += 9;

  const page = (need: number) => { if (y + need > BOTTOM) { doc.addPage(); y = 18; return true; } return false; };
  const head = (t: string) => { page(16); doc.setFont('helvetica', 'bold'); doc.setFontSize(11.5); doc.setTextColor(...NAVY); doc.text(t, L, y); y += 5.5; };
  /** Tabelle mit umbrechenden Zellen; die Kopfzeile wiederholt sich auf jeder neuen Seite */
  const table = (cols: { t: string; w: number; right?: boolean }[], rows: string[][], size = 8.5) => {
    const pad = 1.6, lh = size * 0.42;
    const drawHead = () => {
      doc.setFillColor(...SKY); doc.rect(L, y - 4, R - L, 6.4, 'F');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(...NAVY);
      let x = L; cols.forEach((c) => { doc.text(c.t, c.right ? x + c.w - pad : x + pad, y, c.right ? { align: 'right' } : undefined); x += c.w; });
      y += 5.4;
    };
    page(16); drawHead();
    doc.setFontSize(size);
    rows.forEach((r) => {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(size);
      const cells = r.map((v, k) => doc.splitTextToSize(plain(v || '–'), cols[k].w - 2 * pad) as string[]);
      const h = Math.max(...cells.map((c) => c.length)) * lh + 2.4;
      if (page(h + 2)) drawHead();
      doc.setFont('helvetica', 'normal'); doc.setFontSize(size); doc.setTextColor(...NAVY);
      let x = L;
      cells.forEach((c, k) => { const col = cols[k]; c.forEach((line, i) => doc.text(line, col.right ? x + col.w - pad : x + pad, y + i * lh, col.right ? { align: 'right' } : undefined)); x += col.w; });
      y += h - lh; doc.setDrawColor(226, 232, 240); doc.setLineWidth(0.2); doc.line(L, y, R, y); y += lh + 0.6;
    });
    y += 3;
  };

  if (!o.uses.length) {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10.5); doc.setTextColor(...NAVY);
    doc.text('Im gewählten Zeitraum sind keine Einsätze erfasst.', L, y);
  } else {
    head('Menge pro Mittel');
    table([{ t: 'Mittel', w: 120 }, { t: 'Zulassungsnummer', w: 50 }, { t: 'Einsätze', w: 30, right: true }, { t: 'Menge', w: R - L - 200, right: true }],
      sums(o.uses).map((s) => [s.product, s.approval_no ?? '', String(s.count), `${qty(s.qty)} ${s.unit}`]));
    head('Einsätze');
    table([
      { t: 'Datum', w: 19 }, { t: 'Kunde / Einsatzort', w: 56 }, { t: 'Einsatzstelle', w: 36 }, { t: 'Mittel und Zulassung', w: 50 },
      { t: 'Menge', w: 19, right: true }, { t: 'Zielorganismus', w: 33 }, { t: 'Anwender/in, Fachbewilligung', w: R - L - 213 }
    ], o.uses.map((u) => [
      dmy(u.date), u.place ?? '', [u.location, u.note].filter(Boolean).join(' – '), [u.product, u.approval_no, u.active_substance].filter(Boolean).join('\n'),
      `${qty(u.qty)} ${u.unit}`, [u.pest, u.method].filter(Boolean).join('\n'), [u.applicator, o.permit(u)].filter(Boolean).join('\n')
    ]));
  }

  const pages = doc.getNumberOfPages();
  for (let k = 1; k <= pages; k++) {
    doc.setPage(k); doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...MUTED);
    doc.text(plain(`${o.company.name} · Biozid-Nachweis ${dmy(o.from)} bis ${dmy(o.to)}`), L, 204); doc.text(`Seite ${k} von ${pages}`, R, 204, { align: 'right' });
  }
  return doc.output('blob');
}
