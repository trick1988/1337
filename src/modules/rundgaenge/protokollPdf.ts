// Protokoll der Kontrollrundgänge als PDF (A4 hoch): pro Rundgang Kopf mit Datum, Start, Ende, Dauer und Person, danach jeder
// Kontrollpunkt mit Uhrzeit, Art der Erfassung und Ergebnis; nicht erfasste Punkte sind hervorgehoben. Bei mehreren Rundgängen
// steht vorne eine Übersicht. Wahlweise mit den Fotos der Mängel. jsPDF wird erst hier geladen.
import type { CompanySettings, PatrolRun, PatrolScan } from '../../lib/data';
import { imageForPdf } from '../../lib/files';
import type { Logo } from '../../lib/logo';
import { letterhead } from '../../lib/pdfHead';
import { METHOD_LABEL, STATUS_LABEL, dmyOf, dur, hm, runStats, summary } from './rundgaenge';

export interface ProtokollInput {
  company: { name: string; address: string | null }; cs: CompanySettings | null; logo: Logo | null;
  runs: PatrolRun[]; scans: PatrolScan[]; by: string; created: string;
  /** Text über der Übersicht, z. B. «Letzte 30 Tage · Nachtrunde EKZ» */
  scope?: string;
  /** Foto-Adresse für die Mängel (ohne: keine Fotos) */
  photoUrl?: (path: string) => Promise<string>;
}

const plain = (s: string) => s.replace(/−/g, '-').replace(/[–—]/g, '-').replace(/[«»]/g, '"').replace(/[  ]/g, ' ').replace(/­/g, '');
const NAVY: [number, number, number] = [18, 41, 74], MUTED: [number, number, number] = [90, 105, 125], SKY: [number, number, number] = [234, 242, 254];
const RED: [number, number, number] = [185, 28, 28], AMBER: [number, number, number] = [161, 98, 7];
const L = 14, R = 196, BOTTOM = 280;
const span = (r: PatrolRun) => `${hm(r.started_at)}${r.finished_at ? ` bis ${hm(r.finished_at)}` : ''} Uhr`;

export async function buildProtokollPdf(o: ProtokollInput): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
  const cs = o.cs;
  const contact = [o.company.address, [cs?.phone, cs?.email].filter(Boolean).join(' · ')].filter(Boolean) as string[];
  const lineY = letterhead(doc, L, o.company, contact, o.logo);
  const many = o.runs.length > 1;

  let y = Math.max(lineY + 12, 58);
  const page = (need: number) => { if (y + need > BOTTOM) { doc.addPage(); y = 20; return true; } return false; };
  const text = (t: string | string[], x: number, opts?: { align: 'right' | 'center' }) => doc.text(Array.isArray(t) ? t.map(plain) : plain(t), x, y, opts);

  doc.setFont('helvetica', 'bold'); doc.setFontSize(20); doc.setTextColor(...NAVY);
  text(many ? 'Protokoll Kontrollrundgänge' : 'Protokoll Kontrollrundgang', L);
  y += 7; doc.setFontSize(11.5);
  if (many) text(o.scope ?? `${o.runs.length} Rundgänge`, L);
  else { const r = o.runs[0]; text([r.route_name, r.customer_name].filter(Boolean).join(' · '), L); }
  y += 5.5; doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...MUTED);
  text(`${many ? `${o.runs.length} Rundgänge · ` : ''}erstellt am ${o.created} von ${o.by} mit Trick2`, L);
  y += 9;

  /** Tabelle mit umbrechenden Zellen; die Kopfzeile wiederholt sich auf jeder neuen Seite. color: Farbe pro Zeile */
  const table = (cols: { t: string; w: number; right?: boolean }[], rows: string[][], color?: (i: number) => [number, number, number] | null, size = 8.5) => {
    const pad = 1.6, lh = size * 0.42;
    const drawHead = () => {
      doc.setFillColor(...SKY); doc.rect(L, y - 4, R - L, 6.4, 'F');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(...NAVY);
      let x = L; cols.forEach((c) => { doc.text(c.t, c.right ? x + c.w - pad : x + pad, y, c.right ? { align: 'right' } : undefined); x += c.w; });
      y += 5.4;
    };
    page(16); drawHead();
    rows.forEach((r, i) => {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(size);
      const cells = r.map((v, k) => doc.splitTextToSize(plain(v || '-'), cols[k].w - 2 * pad) as string[]);
      const h = Math.max(...cells.map((c) => c.length)) * lh + 2.4;
      if (page(h + 2)) drawHead();
      doc.setFont('helvetica', 'normal'); doc.setFontSize(size); doc.setTextColor(...(color?.(i) ?? NAVY));
      let x = L;
      cells.forEach((c, k) => { const col = cols[k]; c.forEach((line, j) => doc.text(line, col.right ? x + col.w - pad : x + pad, y + j * lh, col.right ? { align: 'right' } : undefined)); x += col.w; });
      y += h - lh; doc.setDrawColor(226, 232, 240); doc.setLineWidth(0.2); doc.line(L, y, R, y); y += lh + 0.6;
    });
    y += 3;
  };

  if (!o.runs.length) {
    doc.setFontSize(10.5); doc.setTextColor(...NAVY); text('Im gewählten Zeitraum sind keine Rundgänge erfasst.', L);
  }

  // ---------- Übersicht ----------
  const stats = o.runs.map((r) => runStats(r, o.scans));
  if (many) {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11.5); doc.setTextColor(...NAVY); text('Übersicht', L); y += 5.5;
    table([{ t: 'Datum', w: 20 }, { t: 'Zeit', w: 28 }, { t: 'Rundgang', w: 52 }, { t: 'Person', w: 34 }, { t: 'Ergebnis', w: R - L - 134 }],
      o.runs.map((r, i) => [dmyOf(r.started_at), span(r), [r.route_name, r.customer_name].filter(Boolean).join('\n'), r.person_name,
        [STATUS_LABEL[r.status], summary(stats[i]), stats[i].manual ? `${stats[i].manual} manuell` : ''].filter(Boolean).join(' · ')]),
      (i) => (o.runs[i].status === 'abgebrochen' || stats[i].open.length ? AMBER : stats[i].defects ? RED : null));
  }

  // ---------- jeder Rundgang ----------
  o.runs.forEach((r, i) => {
    const s = stats[i];
    page(48);
    if (many) {
      y += 2;
      doc.setFont('helvetica', 'bold'); doc.setFontSize(12.5); doc.setTextColor(...NAVY);
      text(`${r.route_name}${r.customer_name ? ` · ${r.customer_name}` : ''}`, L); y += 6;
    }
    // Kopfdaten in zwei Spalten
    const facts: [string, string][] = [
      ['Datum', dmyOf(r.started_at)], ['Person', r.person_name],
      ['Zeit', span(r)], ['Dauer', `${dur(s.ms)}${r.minutes ? ` (Soll ${r.minutes} Min.)` : ''}`],
      ['Status', STATUS_LABEL[r.status]], ['Ergebnis', summary(s) + (s.manual ? ` · ${s.manual} manuell bestätigt` : '')]
    ];
    doc.setFontSize(9);
    facts.forEach(([k, v], j) => {
      const x = L + (j % 2) * 91;
      doc.setFont('helvetica', 'normal'); doc.setTextColor(...MUTED); doc.text(k, x, y);
      doc.setFont('helvetica', 'bold'); doc.setTextColor(...NAVY); doc.text(doc.splitTextToSize(plain(v), 66)[0] as string, x + 19, y);
      if (j % 2) y += 5;
    });
    if (r.note) {
      doc.setFont('helvetica', 'normal'); doc.setTextColor(...(r.status === 'abgebrochen' ? AMBER : NAVY));
      const lines = doc.splitTextToSize(plain(`${r.status === 'abgebrochen' ? 'Grund für den Abbruch' : 'Bemerkung'}: ${r.note}`), R - L) as string[];
      page(lines.length * 4 + 2); doc.text(lines, L, y); y += lines.length * 4 + 1;
    }
    y += 4;
    table([{ t: 'Nr.', w: 9, right: true }, { t: 'Kontrollpunkt', w: 58 }, { t: 'Zeit', w: 16 }, { t: 'Erfassung', w: 34 }, { t: 'Ergebnis', w: R - L - 117 }],
      s.rows.map((row) => [
        String(row.n), [row.point.name, row.point.place].filter(Boolean).join('\n'),
        row.scan ? hm(row.scan.scanned_at) : '',
        row.scan ? [METHOD_LABEL[row.scan.method], row.scan.reason].filter(Boolean).join(': ') : 'nicht erfasst',
        row.scan ? [row.scan.result === 'mangel' ? 'Mangel' : 'In Ordnung', row.scan.note].filter(Boolean).join(': ') + (row.scan.photo_path ? ' (Foto)' : '') : 'Nicht kontrolliert'
      ]),
      (k) => (!s.rows[k].scan ? AMBER : s.rows[k].scan!.result === 'mangel' ? RED : null));
  });

  // ---------- Fotos der Mängel und Bemerkungen ----------
  if (o.photoUrl) {
    const shots = o.runs.flatMap((r, i) => stats[i].rows.filter((x) => x.scan?.photo_path).map((x) => ({ r, x }))).slice(0, 40);
    if (shots.length) {
      doc.addPage(); y = 20;
      doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(...NAVY); text('Fotos', L); y += 8;
      const CW = 88, IH = 60;
      let col = 0;
      for (const { r, x } of shots) {
        let im: { data: string; w: number; h: number } | null = null;
        try { im = await imageForPdf(await o.photoUrl(x.scan!.photo_path!), 1100, 0.75); } catch { im = null; }
        if (col === 0 && y + IH + 14 > BOTTOM) { doc.addPage(); y = 20; }
        const px = L + col * (CW + 6);
        doc.setFillColor(238, 242, 247); doc.rect(px, y, CW, IH, 'F');
        if (im) { const k = Math.min(CW / im.w, IH / im.h), w = im.w * k, h = im.h * k; doc.addImage(im.data, 'JPEG', px + (CW - w) / 2, y + (IH - h) / 2, w, h, undefined, 'FAST'); }
        else { doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...MUTED); doc.text('Foto nicht verfügbar', px + CW / 2, y + IH / 2, { align: 'center' }); }
        doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(...(x.scan!.result === 'mangel' ? RED : NAVY));
        doc.text(doc.splitTextToSize(plain(`${x.n}. ${x.point.name}${x.scan!.result === 'mangel' ? ' (Mangel)' : ''}`), CW)[0] as string, px, y + IH + 4.2);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...MUTED);
        doc.text(doc.splitTextToSize(plain(`${dmyOf(x.scan!.scanned_at)} ${hm(x.scan!.scanned_at)} Uhr · ${r.route_name}${x.scan!.note ? ' · ' + x.scan!.note : ''}`), CW)[0] as string, px, y + IH + 8.2);
        col = (col + 1) % 2;
        if (col === 0) y += IH + 14;
      }
    }
  }

  const pages = doc.getNumberOfPages();
  for (let k = 1; k <= pages; k++) {
    doc.setPage(k); doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...MUTED);
    doc.text(plain(`${o.company.name} · Die Uhrzeiten setzt der Server von Trick2 beim Scannen; sie lassen sich nicht nachträglich ändern.`), L, 289);
    doc.text(`Seite ${k} von ${pages}`, R, 289, { align: 'right' });
  }
  return doc.output('blob');
}
