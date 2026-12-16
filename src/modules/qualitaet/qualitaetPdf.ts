// Qualitätskontrolle als PDF (A4 hoch, mit Briefkopf und Logo): Angaben, Bewertung mit Zielwert, Tabelle pro Raum,
// Mängel mit Fotos, Bemerkung und Unterschrift (oder Linien zum Unterschreiben, solange die Kontrolle offen ist).
// jsPDF wird erst hier geladen.
import type { CompanySettings, QcCheck } from '../../lib/data';
import { backend } from '../../lib/backend';
import { imageForPdf } from '../../lib/files';
import { dateCH } from '../../lib/format';
import type { Logo } from '../../lib/logo';
import { letterhead } from '../../lib/pdfHead';
import { KIND, RATING, counts, defects, defectsText, fmtScore, passed, score } from './qualitaet';

type RGB = [number, number, number];
const plain = (s: string) => s.replace(/−/g, '-').replace(/[–—]/g, '-').replace(/[«»]/g, '"').replace(/[  ]/g, ' ').replace(/­/g, '').replace(/’/g, "'").replace(/½/g, '1/2');
const NAVY: RGB = [18, 41, 74], MUTED: RGB = [90, 105, 125], SKY: RGB = [234, 242, 254], RED: RGB = [185, 28, 28], AMBER: RGB = [161, 98, 7], BLUE: RGB = [37, 99, 235];
const COLOR: Record<string, RGB> = { ok: BLUE, leicht: AMBER, schwer: RED, na: MUTED };
/** Höchstens so viele Mängelfotos im PDF (danach ein Hinweis) */
const PHOTO_MAX = 24;

export interface QcPdfInput {
  company: { name: string; address: string | null }; cs: CompanySettings | null; logo: Logo | null; check: QcCheck;
}

export async function buildQcPdf(o: QcPdfInput): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
  const L = 16, R = 194, BOTTOM = 278;
  const c = o.check, k = counts(c.items), closed = c.status === 'abgeschlossen';
  const contact = [o.company.address, [o.cs?.phone, o.cs?.email].filter(Boolean).join(' · ')].filter(Boolean) as string[];
  let y = Math.max(letterhead(doc, L, o.company, contact, o.logo) + 10, 48);
  const font = (size: number, bold = false, color: RGB = NAVY) => { doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(...color); };
  const lines = (t: string, w: number) => doc.splitTextToSize(plain(t), w) as string[];
  const page = (need: number) => { if (y + need > BOTTOM) { doc.addPage(); y = 20; return true; } return false; };

  // Titel und Ergebnis
  font(15, true); doc.text(lines(`${KIND[c.kind]}: ${c.object_name || 'Ohne Objekt'}`, R - L - 50), L, y);
  const ok = passed(c.score, c.target);
  const label = !closed ? 'Offen' : ok ? 'Ziel erreicht' : 'Ziel verfehlt';
  font(10, true, !closed ? MUTED : ok ? BLUE : RED); doc.text(plain(label), R, y, { align: 'right' });
  y += 8;

  // Angaben in zwei Spalten
  const facts: [string, string][] = [['Kontrolle', c.title], ['Datum', dateCH(c.checked_on)], ['Geprüft von', c.inspector_name || '-'], ['Anwesend', c.present || '-'],
    ['Bewertung', `${fmtScore(c.score)} (Zielwert ${c.target} %)`], ['Punkte', `${k.ok} in Ordnung, ${k.leicht} leicht, ${k.schwer} schwer${k.na ? `, ${k.na} n. v.` : ''}${k.open ? `, ${k.open} offen` : ''}`]];
  facts.forEach(([key, v], j) => {
    const x = L + (j % 2) * 91;
    font(9, false, MUTED); doc.text(plain(key), x, y);
    font(9, true); doc.text(lines(v, 62)[0] ?? '', x + 25, y);
    if (j % 2) y += 5.4;
  });
  y += 3;

  // Balken: Bewertung und Zielwert
  const bw = R - L, by = y;
  doc.setFillColor(...SKY); doc.rect(L, by, bw, 4, 'F');
  if (c.score != null) { doc.setFillColor(...(ok ? BLUE : RED)); doc.rect(L, by, (bw * Math.min(100, Number(c.score))) / 100, 4, 'F'); }
  doc.setDrawColor(...NAVY); doc.setLineWidth(0.5); const gx = L + (bw * c.target) / 100; doc.line(gx, by - 1.5, gx, by + 5.5);
  font(7.5, false, MUTED); doc.text(plain(`Ziel ${c.target} %`), gx, by + 9, { align: gx > R - 20 ? 'right' : 'center' });
  y += 15;
  font(8, false, MUTED);
  doc.text(lines('Bewertung: in Ordnung = 1 Punkt, leichter Mangel = 1/2 Punkt, schwerer Mangel = 0 Punkte; "nicht vorhanden" zählt nicht.', R - L), L, y);
  y += 8;

  // Tabelle pro Raum
  const cols = [{ t: 'Kriterium', w: 62 }, { t: 'Bewertung', w: 34 }, { t: 'Bemerkung', w: R - L - 96 }];
  const pad = 1.6, lh = 3.6;
  const head = () => {
    doc.setFillColor(...SKY); doc.rect(L, y - 4, R - L, 6.4, 'F'); font(8, true);
    let x = L; cols.forEach((col) => { doc.text(col.t, x + pad, y); x += col.w; }); y += 5.4;
  };
  for (const a of c.items) {
    page(24);
    const ac = counts([a]);
    font(10.5, true); doc.text(lines(a.name, R - L - 40)[0] ?? '', L, y);
    font(8, false, MUTED); doc.text(plain(`${fmtScore(score(a.rows))} · ${defectsText(ac.leicht + ac.schwer)}`), R, y, { align: 'right' });
    y += 5;
    head();
    for (const r of a.rows) {
      const cells = [lines(r.c, cols[0].w - 2 * pad), [r.r ? RATING[r.r].label : 'Offen'], lines(r.n || (r.p ? 'Foto' : ''), cols[2].w - 2 * pad)];
      const h = Math.max(...cells.map((x) => x.length)) * lh + 2.2;
      if (page(h + 2)) head();
      font(8.5); cells[0].forEach((ln, j) => doc.text(ln, L + pad, y + j * lh));
      font(8.5, true, r.r ? COLOR[r.r] : MUTED); doc.text(plain(cells[1][0]), L + cols[0].w + pad, y);
      font(8.5); cells[2].forEach((ln, j) => doc.text(ln, L + cols[0].w + cols[1].w + pad, y + j * lh));
      y += h - lh; doc.setDrawColor(226, 232, 240); doc.setLineWidth(0.2); doc.line(L, y, R, y); y += lh + 0.4;
    }
    y += 4;
  }

  // Mängel mit Fotos
  const withPhoto = defects(c.items).filter((d) => d.p);
  if (withPhoto.length) {
    page(80); font(12, true); doc.text('Fotos der Mängel', L, y); y += 6;
    const CW = 86, IH = 58;
    let col = 0;
    for (const d of withPhoto.slice(0, PHOTO_MAX)) {
      let im: { data: string; w: number; h: number } | null = null;
      try { im = await imageForPdf(await backend.fileUrl(d.p!), 1100, 0.75); } catch { im = null; }
      if (col === 0) page(IH + 13);
      const px = L + col * (CW + 6);
      doc.setFillColor(238, 242, 247); doc.rect(px, y, CW, IH, 'F');
      if (im) { const s = Math.min(CW / im.w, IH / im.h), w = im.w * s, h = im.h * s; doc.addImage(im.data, 'JPEG', px + (CW - w) / 2, y + (IH - h) / 2, w, h, undefined, 'FAST'); }
      else { font(8, false, MUTED); doc.text('Foto nicht verfügbar', px + CW / 2, y + IH / 2, { align: 'center' }); }
      font(8.5, true); doc.text(lines(`${d.area} · ${d.c}`, CW)[0] ?? '', px, y + IH + 4.2);
      font(8, false, COLOR[d.r]); doc.text(lines(`${RATING[d.r].label}${d.n ? `: ${d.n}` : ''}`, CW)[0] ?? '', px, y + IH + 8.2);
      col = (col + 1) % 2;
      if (col === 0) y += IH + 13;
    }
    if (col === 1) y += IH + 13;
    if (withPhoto.length > PHOTO_MAX) { font(8.5, false, MUTED); doc.text(plain(`Die ersten ${PHOTO_MAX} von ${withPhoto.length} Fotos.`), L, y); y += 6; }
  }

  // Bemerkung und Unterschrift
  if (c.note) {
    const ls = lines(c.note, R - L);
    page(ls.length * 4.4 + 12); font(11, true); doc.text('Bemerkung', L, y); y += 5.5;
    font(9.5); doc.text(ls, L, y); y += ls.length * 4.4 + 4;
  }
  page(40);
  y += 4;
  if (closed && c.sign_path) {
    let im: { data: string; w: number; h: number } | null = null;
    try { im = await imageForPdf(await backend.fileUrl(c.sign_path), 800, 0.85); } catch { im = null; }
    if (im) { const w = 70, h = Math.min(24, (im.h / im.w) * w); doc.addImage(im.data, 'JPEG', L, y, w, h, undefined, 'FAST'); y += h + 1; }
    doc.setDrawColor(...MUTED); doc.setLineWidth(0.3); doc.line(L, y, L + 80, y);
    font(8.5, false, MUTED); doc.text(plain(`${c.signer_name}${c.closed_at ? `, ${dateCH(c.closed_at.slice(0, 10))}` : ''}`), L, y + 4.5);
    doc.line(R - 80, y, R, y); doc.text(plain(`Geprüft: ${c.inspector_name || '-'}`), R - 80, y + 4.5);
  } else {
    y += 16;
    doc.setDrawColor(...MUTED); doc.setLineWidth(0.3); doc.line(L, y, L + 80, y); doc.line(R - 80, y, R, y);
    font(8.5, false, MUTED); doc.text('Ort, Datum, Unterschrift Kunde', L, y + 4.5); doc.text(plain(`Geprüft: ${c.inspector_name || '-'}`), R - 80, y + 4.5);
  }

  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i); font(7.5, false, MUTED);
    let t = plain(`${o.company.name} · ${KIND[c.kind]} ${dateCH(c.checked_on)} · ${c.object_name || c.title} · mit Trick2`);
    while (t.length > 20 && doc.getTextWidth(t) > R - L - 26) t = t.slice(0, -4).trimEnd() + '...';
    doc.text(t, L, 289);
    doc.text(`Seite ${i} von ${n}`, R, 289, { align: 'right' });
  }
  return doc.output('blob');
}

