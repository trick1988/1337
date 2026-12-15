// Mängelbericht als PDF (A4 hoch) mit Briefkopf und Logo.
// Eine Meldung: alle Angaben, Beschreibung, Fotos bei der Meldung und nachher, Verlauf.
// Mehrere Meldungen: Kennzahlen, Übersicht als Tabelle, danach jede Meldung kurz mit bis zu zwei Fotos (vorher, nachher).
// jsPDF wird erst hier geladen.
import type { CompanySettings, Defect, DefectEvent, DefectPhoto } from '../../lib/data';
import { imageForPdf } from '../../lib/files';
import type { Logo } from '../../lib/logo';
import { letterhead } from '../../lib/pdfHead';
import { EVENT_LABEL, PRIORITY, STATUS, dateCH, dtCH, fmtNo, isOpen, overdue } from './maengel';

export interface MaengelInput {
  company: { name: string; address: string | null }; cs: CompanySettings | null; logo: Logo | null;
  defects: Defect[]; photos: DefectPhoto[]; events: DefectEvent[];
  /** eine Meldung ausführlich (mit Verlauf) statt Bericht über mehrere */
  single: boolean;
  /** Auswahl, z. B. «Offen · Strasse / Weg» */
  scope?: string;
  lookup: { customer: (id: string | null) => string; person: (id: string | null) => string };
  by: string; created: string; today: string;
  /** Foto-Adresse (ohne: keine Fotos) */
  photoUrl?: (path: string) => Promise<string>;
}

type RGB = [number, number, number];
const plain = (s: string) => s.replace(/−/g, '-').replace(/[–—]/g, '-').replace(/[«»]/g, '"').replace(/[  ]/g, ' ').replace(/­/g, '');
const NAVY: RGB = [18, 41, 74], MUTED: RGB = [90, 105, 125], SKY: RGB = [234, 242, 254], RED: RGB = [185, 28, 28], AMBER: RGB = [161, 98, 7], BLUE: RGB = [37, 99, 235];
const L = 14, R = 196, BOTTOM = 280;
/** Meldungen mit Einzelheiten im Bericht über mehrere (danach nur noch die Übersicht) */
const DETAIL_MAX = 60;

export async function buildMaengelPdf(o: MaengelInput): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
  const cs = o.cs;
  const contact = [o.company.address, [cs?.phone, cs?.email].filter(Boolean).join(' · ')].filter(Boolean) as string[];
  const lineY = letterhead(doc, L, o.company, contact, o.logo);
  const { customer, person } = o.lookup;

  let y = Math.max(lineY + 12, 58);
  const page = (need: number) => { if (y + need > BOTTOM) { doc.addPage(); y = 20; return true; } return false; };
  const font = (size: number, bold = false, color: RGB = NAVY) => { doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(...color); };
  const lines = (t: string, w: number) => doc.splitTextToSize(plain(t), w) as string[];
  /** Absatz mit Umbruch (auch über Seiten) */
  const para = (t: string, size = 9.5, color: RGB = NAVY, w = R - L) => {
    font(size, false, color);
    const lh = size * 0.45;
    for (const ln of lines(t, w)) { page(lh + 1); doc.text(ln, L, y); y += lh; }
    y += 1.5;
  };
  const colorOf = (d: Defect): RGB | null => (overdue(d, o.today) ? RED : d.priority === 'dringend' && isOpen(d) ? RED : d.status === 'abgelehnt' ? MUTED : null);

  /** Tabelle mit umbrechenden Zellen; die Kopfzeile wiederholt sich auf jeder neuen Seite */
  const table = (cols: { t: string; w: number }[], rows: string[][], color?: (i: number) => RGB | null, size = 8.5) => {
    const pad = 1.6, lh = size * 0.42;
    const head = () => {
      doc.setFillColor(...SKY); doc.rect(L, y - 4, R - L, 6.4, 'F');
      font(8, true);
      let x = L; cols.forEach((c) => { doc.text(c.t, x + pad, y); x += c.w; });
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
      cells.forEach((c, k) => { c.forEach((ln, j) => doc.text(ln, x + pad, y + j * lh)); x += cols[k].w; });
      y += h - lh; doc.setDrawColor(226, 232, 240); doc.setLineWidth(0.2); doc.line(L, y, R, y); y += lh + 0.6;
    });
    y += 3;
  };

  /** Fotos in zwei Spalten mit Beschriftung */
  const photoGrid = async (list: { path: string; caption: string; sub?: string }[], CW = 88, IH = 62) => {
    if (!o.photoUrl || !list.length) return;
    let col = 0;
    for (const p of list) {
      let im: { data: string; w: number; h: number } | null = null;
      try { im = await imageForPdf(await o.photoUrl(p.path), 1100, 0.75); } catch { im = null; }
      if (col === 0) page(IH + 12);
      const px = L + col * (CW + 6);
      doc.setFillColor(238, 242, 247); doc.rect(px, y, CW, IH, 'F');
      if (im) { const k = Math.min(CW / im.w, IH / im.h), w = im.w * k, h = im.h * k; doc.addImage(im.data, 'JPEG', px + (CW - w) / 2, y + (IH - h) / 2, w, h, undefined, 'FAST'); }
      else { font(8, false, MUTED); doc.text('Foto nicht verfügbar', px + CW / 2, y + IH / 2, { align: 'center' }); }
      font(8.5, true); doc.text(lines(p.caption, CW)[0] ?? '', px, y + IH + 4.2);
      if (p.sub) { font(8, false, MUTED); doc.text(lines(p.sub, CW)[0] ?? '', px, y + IH + 8.2); }
      col = (col + 1) % 2;
      if (col === 0) y += IH + (p.sub ? 12 : 8);
    }
    if (col === 1) y += IH + 12;
  };

  /** Angaben in zwei Spalten */
  const facts = (list: [string, string, RGB?][]) => {
    font(9);
    list.forEach(([k, v, c], j) => {
      const x = L + (j % 2) * 91;
      if (j % 2 === 0) page(6);
      font(9, false, MUTED); doc.text(k, x, y);
      font(9, true, c ?? NAVY); doc.text(lines(v || '-', 62)[0] ?? '', x + 25, y);
      if (j % 2 || j === list.length - 1) y += 5.2;
    });
    y += 2;
  };
  const factsOf = (d: Defect): [string, string, RGB?][] => {
    const late = overdue(d, o.today);
    const out: [string, string, RGB?][] = [
      ['Status', STATUS[d.status][0], d.status === 'erledigt' ? BLUE : undefined], ['Priorität', PRIORITY[d.priority][0], d.priority === 'dringend' ? RED : d.priority === 'hoch' ? AMBER : undefined],
      ['Kategorie', d.category], ['Kunde / Objekt', customer(d.customer_id)],
      ['Ort', d.place], ['Koordinaten', d.lat != null && d.lng != null ? `${d.lat.toFixed(5)}, ${d.lng.toFixed(5)}` : ''],
      ['Zugeteilt', d.assignee_id ? person(d.assignee_id) : 'noch niemand'], ['Frist', d.due_on ? dateCH(d.due_on) + (late ? ' (überschritten)' : '') : '', late ? RED : undefined],
      ['Gemeldet', `${dtCH(d.created_at)}${d.created_by ? ' · ' + person(d.created_by) : ''}`], ['Herkunft', d.source === 'rundgang' ? 'Kontrollrundgang' : 'Meldung']
    ];
    if (!isOpen(d)) out.push([d.status === 'erledigt' ? 'Erledigt' : 'Abgelehnt', `${dtCH(d.done_at)}${d.done_by ? ' · ' + person(d.done_by) : ''}`]);
    return out;
  };

  const many = !o.single;
  font(20, true);
  doc.text(plain(many ? 'Mängelbericht' : `Mängelmeldung ${fmtNo(o.defects[0]?.no ?? 0)}`), L, y);
  y += 7; font(11.5, true);
  doc.text(lines(many ? o.scope || 'Alle Meldungen' : o.defects[0]?.title ?? '', R - L)[0] ?? '', L, y);
  y += 5.5; font(8.5, false, MUTED);
  doc.text(plain(`${many ? `${o.defects.length} ${o.defects.length === 1 ? 'Meldung' : 'Meldungen'} · ` : ''}erstellt am ${o.created} von ${o.by} mit Trick2`), L, y);
  y += 9;

  if (!o.defects.length) { para('Für diese Auswahl gibt es keine Meldungen.', 10.5); }

  if (many && o.defects.length) {
    // Kennzahlen
    const open = o.defects.filter(isOpen).length, done = o.defects.filter((d) => d.status === 'erledigt').length;
    const rej = o.defects.filter((d) => d.status === 'abgelehnt').length, late = o.defects.filter((d) => overdue(d, o.today)).length;
    const kp: [string, number, RGB][] = [['Offen', open, NAVY], ['Erledigt', done, BLUE], ['Abgelehnt', rej, MUTED], ['Frist überschritten', late, late ? RED : NAVY]];
    const bw = (R - L - 3 * 4) / 4;
    kp.forEach(([k, v, c], i) => {
      const x = L + i * (bw + 4);
      doc.setFillColor(...SKY); doc.roundedRect(x, y - 4, bw, 15, 2, 2, 'F');
      font(8, false, MUTED); doc.text(plain(k), x + 3, y + 0.5);
      font(15, true, c); doc.text(String(v), x + 3, y + 8);
    });
    y += 18;

    font(11.5, true); doc.text('Übersicht', L, y); y += 5.5;
    table([{ t: 'Nr.', w: 13 }, { t: 'Meldung', w: 58 }, { t: 'Kategorie', w: 27 }, { t: 'Priorität', w: 17 }, { t: 'Status', w: 18 }, { t: 'Zugeteilt', w: 27 }, { t: 'Frist', w: R - L - 160 }],
      o.defects.map((d) => [fmtNo(d.no), [d.title, [d.place, customer(d.customer_id)].filter(Boolean).join(' · ')].filter(Boolean).join('\n'), d.category,
        PRIORITY[d.priority][0], STATUS[d.status][0], d.assignee_id ? person(d.assignee_id) : '', d.due_on ? dateCH(d.due_on) + (overdue(d, o.today) ? '\nüberschritten' : '') : '']),
      (i) => colorOf(o.defects[i]));

    // jede Meldung kurz
    const detail = o.defects.slice(0, DETAIL_MAX);
    doc.addPage(); y = 20;
    font(13, true); doc.text('Meldungen im Einzelnen', L, y); y += 8;
    for (const d of detail) {
      page(40);
      font(11.5, true, colorOf(d) ?? NAVY);
      doc.text(lines(`${fmtNo(d.no)} · ${d.title}`, R - L)[0] ?? '', L, y); y += 6;
      facts(factsOf(d));
      if (d.description) para(d.description.length > 600 ? d.description.slice(0, 600) + ' …' : d.description, 9);
      if (!isOpen(d) && d.done_note) para(`${d.status === 'erledigt' ? 'Erledigt' : 'Grund'}: ${d.done_note}`, 9, d.status === 'abgelehnt' ? AMBER : NAVY);
      const ph = o.photos.filter((p) => p.defect_id === d.id);
      const pick = [ph.find((p) => p.phase === 'meldung'), ph.find((p) => p.phase === 'erledigt')].filter(Boolean) as DefectPhoto[];
      await photoGrid(pick.map((p) => ({ path: p.path, caption: p.phase === 'erledigt' ? 'Nachher' : 'Bei der Meldung' })), 88, 52);
      y += 2; doc.setDrawColor(203, 213, 225); doc.setLineWidth(0.3); doc.line(L, y, R, y); y += 7;
    }
    if (o.defects.length > detail.length) para(`Einzelheiten und Fotos stehen für die ersten ${DETAIL_MAX} Meldungen; alle ${o.defects.length} sind in der Übersicht.`, 9, MUTED);
  }

  if (!many && o.defects[0]) {
    const d = o.defects[0];
    facts(factsOf(d));
    if (d.description) { y += 1; font(10.5, true); page(10); doc.text('Beschreibung', L, y); y += 5; para(d.description); }
    if (!isOpen(d) && d.done_note) { y += 1; font(10.5, true); page(10); doc.text(d.status === 'erledigt' ? 'Was wurde gemacht' : 'Grund für die Ablehnung', L, y); y += 5; para(d.done_note, 9.5, d.status === 'abgelehnt' ? AMBER : NAVY); }
    const ph = o.photos.filter((p) => p.defect_id === d.id);
    for (const [phase, title] of [['meldung', 'Fotos bei der Meldung'], ['erledigt', 'Fotos nachher']] as const) {
      const list = ph.filter((p) => p.phase === phase);
      if (!list.length || !o.photoUrl) continue;
      y += 2; page(80); font(10.5, true); doc.text(title, L, y); y += 5;
      await photoGrid(list.map((p, i) => ({ path: p.path, caption: `Foto ${i + 1}`, sub: `${dtCH(p.created_at)}${p.created_by ? ' · ' + person(p.created_by) : ''}` })));
    }
    if (o.events.length) {
      y += 2; page(24); font(10.5, true); doc.text('Verlauf', L, y); y += 5.5;
      table([{ t: 'Zeit', w: 30 }, { t: 'Person', w: 38 }, { t: 'Eintrag', w: R - L - 68 }],
        o.events.map((e) => [dtCH(e.created_at), e.person_name, EVENT_LABEL[e.kind] + (e.text ? (e.kind === 'kommentar' ? ': ' : ' · ') + e.text : '')]));
    }
  }

  const pages = doc.getNumberOfPages();
  for (let k = 1; k <= pages; k++) {
    doc.setPage(k); font(7.5, false, MUTED);
    doc.text(plain(`${o.company.name} · Mängelmeldungen mit Trick2`), L, 289);
    doc.text(`Seite ${k} von ${pages}`, R, 289, { align: 'right' });
  }
  return doc.output('blob');
}
