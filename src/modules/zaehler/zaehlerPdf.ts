// Zählerstände als PDF: Bericht für einen Zeitraum (A4 quer, mit Briefkopf und Logo) und Etiketten mit QR-Code zum Ablesen.
// Bericht: Übersicht pro Messstelle (erste und letzte Ablesung im Zeitraum, Verbrauch, Vorjahr, Veränderung), danach alle Ablesungen
// pro Messstelle mit Verbrauch und Hinweisen. jsPDF und qrcode-generator werden erst hier geladen.
import type { CompanySettings } from '../../lib/data';
import type { Logo } from '../../lib/logo';
import { letterhead } from '../../lib/pdfHead';
import { KIND, READING, change, changeText, dateCH, dayCH, dtCH, flagText, fmtMeter, fmtNum, fmtQty, meterUrl, smartDigits, useWord, type ReportRow } from './zaehler';
import type { Meter } from '../../lib/data';

type RGB = [number, number, number];
const plain = (s: string) => s.replace(/−/g, '-').replace(/[–—]/g, '-').replace(/[«»]/g, '"').replace(/[  ]/g, ' ').replace(/­/g, '').replace(/→/g, '->').replace(/’/g, "'").replace(/³/g, '3');
const NAVY: RGB = [18, 41, 74], MUTED: RGB = [90, 105, 125], SKY: RGB = [234, 242, 254], RED: RGB = [185, 28, 28];

interface Head { company: { name: string; address: string | null }; cs: CompanySettings | null; logo: Logo | null; by: string; created: string }
export interface ReportInput extends Head { rows: ReportRow[]; from: string; to: string; scope: string }

export async function buildMeterReportPdf(o: ReportInput): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape', compress: true });
  const L = 14, R = 283, BOTTOM = 192;
  const contact = [o.company.address, [o.cs?.phone, o.cs?.email].filter(Boolean).join(' · ')].filter(Boolean) as string[];
  const lineY = letterhead(doc, L, o.company, contact, o.logo);
  let y = Math.max(lineY + 10, 48);
  const font = (size: number, bold = false, color: RGB = NAVY) => { doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(...color); };
  const lines = (t: string, w: number) => doc.splitTextToSize(plain(t), w) as string[];
  const page = (need: number) => { if (y + need > BOTTOM) { doc.addPage(); y = 18; return true; } return false; };
  const table = (cols: { t: string; w: number; r?: boolean }[], rows: string[][], color?: (i: number) => RGB | null, size = 8.5) => {
    const pad = 1.6, lh = size * 0.42;
    const head = () => {
      doc.setFillColor(...SKY); doc.rect(L, y - 4, R - L, 6.4, 'F');
      font(8, true);
      let x = L; cols.forEach((c) => { doc.text(plain(c.t), c.r ? x + c.w - pad : x + pad, y, c.r ? { align: 'right' } : undefined); x += c.w; });
      y += 5.4;
    };
    page(16); head();
    rows.forEach((r, i) => {
      font(size);
      const cells = r.map((v, k) => lines(v || '-', cols[k].w - 2 * pad));
      const h = Math.max(...cells.map((c) => c.length)) * lh + 2.4;
      if (page(h + 2)) head();
      font(size, false, color?.(i) ?? NAVY);
      let x = L;
      cells.forEach((c, k) => { c.forEach((ln, j) => doc.text(ln, cols[k].r ? x + cols[k].w - pad : x + pad, y + j * lh, cols[k].r ? { align: 'right' } : undefined)); x += cols[k].w; });
      y += h - lh; doc.setDrawColor(226, 232, 240); doc.setLineWidth(0.2); doc.line(L, y, R, y); y += lh + 0.6;
    });
    y += 3;
  };

  font(16, true);
  doc.text('Zählerstände', L, y);
  font(10, false, MUTED);
  doc.text(plain(`${dateCH(o.from)} – ${dateCH(o.to)} · ${o.scope} · ${o.rows.length === 1 ? '1 Messstelle' : `${o.rows.length} Messstellen`}`), L, y + 6);
  y += 15;

  // Übersicht
  const q = (n: number | null, m: Meter) => (n == null ? '-' : fmtQty(n, m.unit, smartDigits(n)));
  table([
    { t: 'Nr.', w: 14 }, { t: 'Messstelle', w: 58 }, { t: 'Objekt', w: 58 }, { t: 'Erste Ablesung', w: 32 }, { t: 'Letzte Ablesung', w: 32 },
    { t: 'Verbrauch', w: 28, r: true }, { t: 'Vorjahr', w: 28, r: true }, { t: 'Veränd.', w: 19, r: true }
  ], o.rows.map((x) => {
    const m = x.meter;
    const fl = (r: typeof x.first) => (r ? `${dateCH(dayCH(r.read_at))}\n${fmtQty(Number(r.kind === 'wechsel' ? r.value : r.value), m.unit)}` : '-');
    return [fmtMeter(m.no), `${m.label}${m.active ? '' : ' (stillgelegt)'}\n${KIND[m.kind]}${m.meter_no ? ` · Nr. ${m.meter_no}` : ''}`, m.object_name || 'Ohne Objekt',
      fl(x.first), fl(x.last), q(x.use, m), q(x.prev, m), changeText(change(x.use, x.prev))];
  }));
  font(7.5, false, MUTED);
  page(10);
  doc.text(lines('Verbrauch: zwischen der ersten und der letzten Ablesung im Zeitraum, mit Wandlerfaktor, Zählerwechsel und (beim Füllstand) Lieferungen. Vorjahr: derselbe Zeitraum ein Jahr früher, zwischen den Ablesungen geschätzt. PV-Anlagen: Produktion.', R - L), L, y);
  y += 10;

  // Ablesungen pro Messstelle
  for (const x of o.rows) {
    const m = x.meter;
    page(30);
    font(11, true);
    doc.text(plain(`${fmtMeter(m.no)} · ${m.label}`), L, y);
    font(8.5, false, MUTED);
    doc.text(plain([m.object_name, m.location, m.meter_no && `Zähler-Nr. ${m.meter_no}`, `${KIND[m.kind]} in ${m.unit}`, Number(m.factor) !== 1 && `Faktor ${fmtNum(Number(m.factor))}`].filter(Boolean).join(' · ')), L, y + 5);
    y += 10;
    if (!x.rows.length) { font(9, false, MUTED); doc.text('Keine Ablesung in diesem Zeitraum.', L, y); y += 8; continue; }
    const word = useWord(m.kind);
    table([
      { t: 'Datum', w: 30 }, { t: 'Eintrag', w: 26 }, { t: 'Stand', w: 40, r: true }, { t: word, w: 30, r: true }, { t: 'Tage', w: 14, r: true },
      { t: 'pro Tag', w: 26, r: true }, { t: 'Hinweis / Notiz', w: 64 }, { t: 'Abgelesen von', w: 39 }
    ], x.rows.map(({ r, iv }) => [
      dtCH(r.read_at), READING[r.kind],
      r.kind === 'wechsel' ? `alt ${fmtNum(Number(r.old_value))}\nneu ${fmtNum(Number(r.value))}` : r.kind === 'lieferung' ? `+ ${fmtQty(Number(r.value), m.unit)}` : fmtQty(Number(r.value), m.unit),
      iv ? fmtQty(iv.use, m.unit, smartDigits(iv.use)) : '-', iv ? fmtNum(iv.days, 0) : '-', iv && iv.days >= 1 ? fmtNum(iv.perDay, smartDigits(iv.perDay)) : '-',
      [iv?.flag ? flagText(iv, m.kind) : '', r.kind === 'wechsel' && r.new_meter_no ? `Neuer Zähler Nr. ${r.new_meter_no}` : '', r.note].filter(Boolean).join(' · '),
      r.person_name || '-'
    ]), (i) => (x.rows[i].iv?.flag ? RED : null));
  }

  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i); font(7.5, false, MUTED);
    doc.text(plain(`${o.company.name} · Zählerstände ${dateCH(o.from)} – ${dateCH(o.to)} · erstellt am ${o.created} von ${o.by} mit Trick2`), L, 203);
    doc.text(`Seite ${i} von ${n}`, R, 203, { align: 'right' });
  }
  return doc.output('blob');
}

// ---------- Etiketten ----------
const COLS = 2, ROWS = 6, LW = 90, LH = 44, X0 = 15, Y0 = 16;
export async function buildMeterLabelsPdf(o: { company: string; base: string; meters: Meter[] }): Promise<Blob> {
  const [{ jsPDF }, qrMod] = await Promise.all([import('jspdf'), import('qrcode-generator')]);
  const qrcode = qrMod.default;
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
  o.meters.forEach((m, i) => {
    const p = i % (COLS * ROWS);
    if (i > 0 && p === 0) doc.addPage();
    const x = X0 + (p % COLS) * LW, y = Y0 + Math.floor(p / COLS) * LH;
    doc.setDrawColor(210, 218, 230); doc.setLineWidth(0.15); doc.setLineDashPattern([1, 1], 0); doc.rect(x, y, LW, LH); doc.setLineDashPattern([], 0);
    const qr = qrcode(0, 'M');
    qr.addData(meterUrl(o.base, m.id), 'Byte'); qr.make();
    const n = qr.getModuleCount(), size = 32, cell = size / (n + 2), qx = x + 3, qy = y + (LH - size) / 2;
    doc.setFillColor(0, 0, 0);
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) doc.rect(qx + (c + 1) * cell, qy + (r + 1) * cell, cell + 0.02, cell + 0.02, 'F');
    const tx = x + 38, tw = LW - 41;
    doc.setTextColor(...NAVY); doc.setFont('helvetica', 'bold'); doc.setFontSize(20);
    doc.text(fmtMeter(m.no), tx, y + 12);
    doc.setFontSize(9);
    const lab = doc.splitTextToSize(plain(m.label), tw) as string[];
    doc.text(lab.slice(0, 2), tx, y + 18);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...MUTED);
    const info = doc.splitTextToSize(plain([m.object_name, m.meter_no && `Zähler-Nr. ${m.meter_no}`].filter(Boolean).join(' · ')), tw) as string[];
    doc.text(info.slice(0, 2), tx, y + 18 + Math.min(2, lab.length) * 4 + 1);
    doc.text(plain(`Scannen und ablesen · ${o.company}`), tx, y + LH - 4);
  });
  return doc.output('blob');
}
