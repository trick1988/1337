// Objektbuch als PDF (A4 hoch, mit Briefkopf und Logo):
//   Leistungsverzeichnis für den Kunden: Objekt, Reinigungszeiten, Räume nach Geschoss, Leistungen nach Bereich mit Intervall,
//   auf Wunsch mit dem Pauschalpreis pro Monat (ohne Stundensatz und Zuschlag).
//   Arbeitsplan für die Mitarbeitenden: Angaben vor Ort, Wochenplan Tag für Tag mit Zeiten, periodische Arbeiten – ohne Preise.
// jsPDF wird erst hier geladen.
import type { CompanySettings, ObjBook, ObjRoom, ObjTask } from '../../lib/data';
import type { Logo } from '../../lib/logo';
import { letterhead } from '../../lib/pdfHead';
import { WD_LONG } from '../shared';
import { COVER, ROOM_KIND, byFloor, chf, execMinutes, fmtArea, fmtHours, fmtMin, freqText, groupTasks, sumArea, totals, weekPlan, type Price } from './objektbuch';

type RGB = [number, number, number];
const plain = (s: string) => s.replace(/−/g, '-').replace(/[–—]/g, '-').replace(/[«»]/g, '"').replace(/[  ]/g, ' ').replace(/­/g, '').replace(/→/g, '->').replace(/’/g, "'").replace(/²/g, '2').replace(/×/g, 'x');
const NAVY: RGB = [18, 41, 74], MUTED: RGB = [90, 105, 125], SKY: RGB = [234, 242, 254];

export interface PdfInput {
  company: { name: string; address: string | null }; cs: CompanySettings | null; logo: Logo | null; by: string; created: string;
  book: ObjBook; rooms: ObjRoom[]; tasks: ObjTask[];
}

async function setup(o: PdfInput) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
  const L = 16, R = 194, BOTTOM = 278;
  const contact = [o.company.address, [o.cs?.phone, o.cs?.email].filter(Boolean).join(' · ')].filter(Boolean) as string[];
  const lineY = letterhead(doc, L, o.company, contact, o.logo);
  const st = { y: Math.max(lineY + 10, 48) };
  const font = (size: number, bold = false, color: RGB = NAVY) => { doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(...color); };
  const lines = (t: string, w: number) => doc.splitTextToSize(plain(t), w) as string[];
  const page = (need: number) => { if (st.y + need > BOTTOM) { doc.addPage(); st.y = 20; return true; } return false; };
  const heading = (t: string, sub?: string) => {
    page(22); font(12, true); doc.text(plain(t), L, st.y);
    if (sub) { font(8.5, false, MUTED); doc.text(plain(sub), R, st.y, { align: 'right' }); }
    st.y += 6;
  };
  const table = (cols: { t: string; w: number; r?: boolean }[], rows: string[][], size = 8.5, foot?: string[]) => {
    const pad = 1.6, lh = size * 0.42;
    const head = () => {
      doc.setFillColor(...SKY); doc.rect(L, st.y - 4, R - L, 6.4, 'F');
      font(8, true);
      let x = L; cols.forEach((c) => { doc.text(plain(c.t), c.r ? x + c.w - pad : x + pad, st.y, c.r ? { align: 'right' } : undefined); x += c.w; });
      st.y += 5.4;
    };
    page(16); head();
    const draw = (r: string[], bold: boolean) => {
      font(size, bold);
      const cells = r.map((v, k) => lines(v || '-', cols[k].w - 2 * pad));
      const h = Math.max(...cells.map((c) => c.length)) * lh + 2.4;
      if (page(h + 2)) { head(); font(size, bold); }
      let x = L;
      cells.forEach((c, k) => { c.forEach((ln, j) => doc.text(ln, cols[k].r ? x + cols[k].w - pad : x + pad, st.y + j * lh, cols[k].r ? { align: 'right' } : undefined)); x += cols[k].w; });
      st.y += h - lh; doc.setDrawColor(226, 232, 240); doc.setLineWidth(0.2); doc.line(L, st.y, R, st.y); st.y += lh + 0.6;
    };
    rows.forEach((r) => draw(r, false));
    if (foot) draw(foot, true);
    st.y += 3;
  };
  const facts = (pairs: [string, string][]) => {
    for (const [k, v] of pairs) {
      if (!v) continue;
      const ls = lines(v, R - L - 46);
      page(ls.length * 4.2 + 3);
      font(9, true); doc.text(plain(k), L, st.y);
      font(9); doc.text(ls, L + 46, st.y);
      st.y += ls.length * 4.2 + 2;
    }
    st.y += 2;
  };
  const finish = (what: string) => {
    const n = doc.getNumberOfPages();
    for (let i = 1; i <= n; i++) {
      doc.setPage(i); font(7.5, false, MUTED);
      let t = plain(`${o.company.name} · ${what} · erstellt am ${o.created} von ${o.by} mit Trick2`);
      while (t.length > 20 && doc.getTextWidth(t) > R - L - 26) t = t.slice(0, -4).trimEnd() + '...';
      doc.text(t, L, 289);
      doc.text(`Seite ${i} von ${n}`, R, 289, { align: 'right' });
    }
    return doc.output('blob');
  };
  return { doc, L, R, st, font, lines, page, heading, table, facts, finish };
}

export async function buildServicePdf(o: PdfInput & { price?: Price | null }): Promise<Blob> {
  const p = await setup(o);
  const { doc, L, st, font } = p;
  const tot = totals(o.rooms, o.tasks);
  font(16, true); doc.text('Leistungsverzeichnis', L, st.y);
  font(10, false, MUTED);
  doc.text(p.lines([o.book.title, o.book.object_name].filter(Boolean).join(' · '), 178), L, st.y + 6);
  st.y += 15;
  p.facts([['Objekt', o.book.object_name || '-'], ['Reinigungszeiten', o.book.work_hours], ['Räume', `${tot.rooms} ${tot.rooms === 1 ? 'Raum' : 'Räume'}${tot.area ? `, ${fmtArea(tot.area)}` : ''}`]]);

  if (o.rooms.length) {
    p.heading('Räume', fmtArea(sumArea(o.rooms)));
    for (const g of byFloor(o.rooms)) {
      p.table([{ t: g.floor || 'Ohne Geschoss', w: 64 }, { t: 'Raumart', w: 46 }, { t: 'Fläche', w: 24, r: true }, { t: 'Bodenbelag', w: 44 }],
        g.rooms.map((r) => [r.name, ROOM_KIND[r.kind], fmtArea(r.area), r.cover ? COVER[r.cover] : '-']), 8.5,
        g.rooms.length > 1 ? [`${g.rooms.length} Räume`, ' ', fmtArea(g.area), ' '] : undefined);
    }
  }

  p.heading('Leistungen');
  const groups = groupTasks(o.tasks, o.rooms);
  if (!groups.length) { font(9, false, MUTED); doc.text('Noch keine Leistungen erfasst.', L, st.y); st.y += 8; }
  for (const g of groups) {
    p.page(20); font(10, true); doc.text(plain(g.label), L, st.y); st.y += 5;
    p.table([{ t: 'Leistung', w: 118 }, { t: 'Intervall', w: 60 }], g.tasks.map((t) => [t.title + (t.notes ? `\n${t.notes}` : ''), freqText(t)]));
  }

  if (o.price) {
    p.page(40);
    p.heading('Preis');
    p.table([{ t: '', w: 118 }, { t: 'Betrag', w: 60, r: true }], [
      ['Aufwand pro Monat (ca.)', fmtHours(tot.minMonth)],
      ['Pauschalpreis pro Monat, exkl. MWST', chf(o.price.month)],
      ['Pauschalpreis pro Jahr, exkl. MWST', chf(o.price.year)]
    ]);
    font(7.5, false, MUTED);
    doc.text(p.lines('Arbeiten «nach Bedarf» werden nach Aufwand verrechnet. Mehrleistungen auf Wunsch nach Absprache.', 178), L, st.y);
    st.y += 8;
  }
  return p.finish('Leistungsverzeichnis');
}

export async function buildPlanPdf(o: PdfInput): Promise<Blob> {
  const p = await setup(o);
  const { doc, L, st, font } = p;
  const plan = weekPlan(o.tasks, o.rooms), tot = totals(o.rooms, o.tasks);
  font(16, true); doc.text('Arbeitsplan', L, st.y);
  font(10, false, MUTED);
  doc.text(p.lines([o.book.title, o.book.object_name].filter(Boolean).join(' · '), 178), L, st.y + 6);
  st.y += 15;
  p.facts([['Reinigungszeiten', o.book.work_hours], ['Kontakt vor Ort', o.book.contact], ['Zutritt, Schlüssel', o.book.access], ['Entsorgung', o.book.waste],
    ['Putzraum, Material', o.book.storage], ['Notizen', o.book.notes]]);
  p.facts([['Aufwand', `${fmtHours(tot.minMonth)} pro Monat, im Schnitt ${fmtHours(tot.hWeek * 60)} pro Woche`]]);

  const row = (x: { task: ObjTask; scope: string; minutes: number; note: string }) => [x.task.title + (x.task.notes ? `\n${x.task.notes}` : ''), x.scope + (x.note ? `\n${x.note}` : ''), x.minutes ? fmtMin(x.minutes) : '-'];
  const cols = [{ t: 'Leistung', w: 92 }, { t: 'Bereich', w: 62 }, { t: 'Zeit', w: 24, r: true }];
  plan.days.forEach((items, i) => {
    if (!items.length) return;
    p.heading(WD_LONG[i], `${fmtMin(plan.dayMin[i])}`);
    p.table(cols, items.map(row));
  });
  if (plan.flex.length) { p.heading('Jede Woche, Tag frei wählbar'); p.table(cols, plan.flex.map(row)); }
  if (plan.periodic.length) { p.heading('Periodische Arbeiten'); p.table(cols, plan.periodic.map(row)); }
  if (plan.need.length) { p.heading('Nach Bedarf'); p.table(cols, plan.need.map((x) => row({ ...x, minutes: execMinutes(x.task, o.rooms) }))); }
  if (!o.tasks.length) { font(9, false, MUTED); doc.text('Noch keine Leistungen erfasst.', L, st.y); }
  return p.finish('Arbeitsplan');
}
