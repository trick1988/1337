// Wachbuch als PDF (A4 hoch) mit Briefkopf und Logo.
// Ein Eintrag (Vorfallbericht): alle Angaben, Text, Fotos und Verlauf.
// Zeitraum: Kennzahlen, auf Wunsch die Kontrollrundgänge, danach alle Einträge Tag für Tag mit Nachträgen und bis zu zwei Fotos.
// Für den Kunden: nur Einträge «im Kundenbericht», ohne stornierte, ohne interne Vermerke (Gelesen, Kundenbericht an/aus).
// jsPDF wird erst hier geladen.
import type { CompanySettings, GuardEntry, GuardEntryNote, GuardEntryPhoto, PatrolRun } from '../../lib/data';
import { imageForPdf } from '../../lib/files';
import type { Logo } from '../../lib/logo';
import { letterhead } from '../../lib/pdfHead';
import { KIND, NOTE_LABEL, PRIORITY, SERVICES, dateCH, dayCH, dayTitle, dtCH, fmtNo, lateEntry, sortEntries, timeCH } from './wachbuch';

export interface WachbuchInput {
  company: { name: string; address: string | null }; cs: CompanySettings | null; logo: Logo | null;
  entries: GuardEntry[]; photos: GuardEntryPhoto[]; notes: GuardEntryNote[];
  /** Kontrollrundgänge im Zeitraum (nur im Bericht über einen Zeitraum) */
  runs?: { run: PatrolRun; done: number; defects: number }[];
  single: boolean;
  /** Bericht für den Kunden (ohne interne Vermerke) */
  forCustomer: boolean;
  /** Objekt und Zeitraum, z. B. «Einkaufszentrum Glatt» und «08.12.2026 – 14.12.2026» */
  object: string; period: string;
  by: string; created: string; today: string;
  photoUrl?: (path: string) => Promise<string>;
}

type RGB = [number, number, number];
const plain = (s: string) => s.replace(/−/g, '-').replace(/[–—]/g, '-').replace(/[«»]/g, '"').replace(/[  ]/g, ' ').replace(/­/g, '');
const NAVY: RGB = [18, 41, 74], MUTED: RGB = [90, 105, 125], SKY: RGB = [234, 242, 254], RED: RGB = [185, 28, 28], AMBER: RGB = [161, 98, 7];
const L = 14, R = 196, BOTTOM = 280;
/** Einträge mit Fotos im Bericht über einen Zeitraum (danach ohne Fotos) */
const PHOTO_MAX = 80;
const RUN_STATUS = { laeuft: 'läuft', abgeschlossen: 'abgeschlossen', abgebrochen: 'abgebrochen' } as const;

export async function buildWachbuchPdf(o: WachbuchInput): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
  const cs = o.cs;
  const contact = [o.company.address, [cs?.phone, cs?.email].filter(Boolean).join(' · ')].filter(Boolean) as string[];
  const lineY = letterhead(doc, L, o.company, contact, o.logo);

  let y = Math.max(lineY + 12, 58);
  const page = (need: number) => { if (y + need > BOTTOM) { doc.addPage(); y = 20; return true; } return false; };
  const font = (size: number, bold = false, color: RGB = NAVY) => { doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(...color); };
  const lines = (t: string, w: number) => doc.splitTextToSize(plain(t), w) as string[];
  const para = (t: string, size = 9.5, color: RGB = NAVY, x = L) => {
    font(size, false, color);
    const lh = size * 0.45;
    for (const ln of lines(t, R - x)) { page(lh + 1); doc.text(ln, x, y); y += lh; }
    y += 1.5;
  };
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
  const photoGrid = async (list: { path: string; caption: string }[], CW = 88, IH = 62) => {
    if (!o.photoUrl || !list.length) return;
    let col = 0;
    for (const p of list) {
      let im: { data: string; w: number; h: number } | null = null;
      try { im = await imageForPdf(await o.photoUrl(p.path), 1100, 0.75); } catch { im = null; }
      if (col === 0) page(IH + 10);
      const px = L + col * (CW + 6);
      doc.setFillColor(238, 242, 247); doc.rect(px, y, CW, IH, 'F');
      if (im) { const k = Math.min(CW / im.w, IH / im.h), w = im.w * k, h = im.h * k; doc.addImage(im.data, 'JPEG', px + (CW - w) / 2, y + (IH - h) / 2, w, h, undefined, 'FAST'); }
      else { font(8, false, MUTED); doc.text('Foto nicht verfügbar', px + CW / 2, y + IH / 2, { align: 'center' }); }
      font(8, false, MUTED); doc.text(lines(p.caption, CW)[0] ?? '', px, y + IH + 4);
      col = (col + 1) % 2;
      if (col === 0) y += IH + 8;
    }
    if (col === 1) y += IH + 8;
  };
  const facts = (list: [string, string, RGB?][]) => {
    list.forEach(([k, v, c], j) => {
      const x = L + (j % 2) * 91;
      if (j % 2 === 0) page(6);
      font(9, false, MUTED); doc.text(k, x, y);
      font(9, true, c ?? NAVY); doc.text(lines(v || '-', 62)[0] ?? '', x + 25, y);
      if (j % 2 || j === list.length - 1) y += 5.2;
    });
    y += 2;
  };
  const prioColor = (e: GuardEntry): RGB | undefined => (e.priority === 'kritisch' ? RED : e.priority === 'wichtig' ? AMBER : undefined);
  /** Vermerke im Bericht: Nachträge und Storno; für den Kunden nur Nachträge */
  const notesOf = (e: GuardEntry) => o.notes.filter((n) => n.entry_id === e.id && (o.forCustomer ? n.kind === 'nachtrag' : n.kind !== 'gelesen'));
  const reads = (e: GuardEntry) => o.notes.filter((n) => n.entry_id === e.id && n.kind === 'gelesen');

  const entries = sortEntries(o.entries).reverse();
  font(20, true);
  doc.text(plain(o.single ? `Wachbuch-Eintrag ${fmtNo(entries[0]?.no ?? 0)}` : 'Wachbuch'), L, y);
  y += 7; font(11.5, true);
  doc.text(lines(o.single ? entries[0]?.title ?? '' : o.object, R - L)[0] ?? '', L, y);
  y += 5.5; font(8.5, false, MUTED);
  doc.text(plain([o.single ? o.object : o.period, `erstellt am ${o.created} von ${o.by} mit Trick2`].filter(Boolean).join(' · ')), L, y);
  y += 9;

  if (o.single && entries[0]) {
    const e = entries[0];
    if (e.voided_at) { font(10.5, true, RED); doc.text(plain(`Storniert am ${dtCH(e.voided_at)}: ${e.void_reason}`), L, y); y += 7; }
    facts([
      ['Art', KIND[e.kind][0]], ['Priorität', PRIORITY[e.priority][0], prioColor(e)],
      ['Kategorie', e.category], ['Objekt', e.object_name],
      ['Zeitpunkt', dtCH(e.occurred_at)], ['Erfasst', `${dtCH(e.created_at)} · ${e.person_name}`],
      ['Beigezogen', e.services.map((s) => SERVICES[s]).join(', ')], ['Standort', e.lat != null && e.lng != null ? `${e.lat.toFixed(5)}, ${e.lng.toFixed(5)}` : '']
    ]);
    if (e.body) { y += 1; font(10.5, true); page(10); doc.text('Beschreibung', L, y); y += 5; para(e.body); }
    const ph = o.photos.filter((p) => p.entry_id === e.id);
    if (ph.length && o.photoUrl) { y += 2; page(80); font(10.5, true); doc.text('Fotos', L, y); y += 5; await photoGrid(ph.map((p, i) => ({ path: p.path, caption: `Foto ${i + 1} · ${dtCH(p.created_at)}` }))); }
    const ns = o.notes.filter((n) => n.entry_id === e.id && (!o.forCustomer || n.kind === 'nachtrag'));
    if (ns.length) {
      y += 2; page(24); font(10.5, true); doc.text('Nachträge und Verlauf', L, y); y += 5.5;
      table([{ t: 'Zeit', w: 30 }, { t: 'Person', w: 38 }, { t: 'Eintrag', w: R - L - 68 }],
        ns.map((n) => [dtCH(n.created_at), n.person_name, NOTE_LABEL[n.kind] + (n.text ? ': ' + n.text : '')]));
    }
    y += 2; para('Die Zeit der Erfassung setzt Trick2 beim Speichern. Wachbuch-Einträge lassen sich danach nicht mehr ändern; Ergänzungen stehen als Nachtrag mit Person und Zeit.', 8, MUTED);
  }

  if (!o.single) {
    const live = entries.filter((e) => !e.voided_at);
    const kp: [string, number, RGB][] = [
      ['Einträge', live.length, NAVY], ['Vorkommnisse', live.filter((e) => e.kind === 'vorkommnis').length, NAVY],
      ['Kritisch', live.filter((e) => e.priority === 'kritisch').length, live.some((e) => e.priority === 'kritisch') ? RED : NAVY],
      ['Blaulicht beigezogen', live.filter((e) => e.services.length > 0).length, NAVY]
    ];
    const bw = (R - L - 3 * 4) / 4;
    kp.forEach(([k, v, c], i) => {
      const x = L + i * (bw + 4);
      doc.setFillColor(...SKY); doc.roundedRect(x, y - 4, bw, 15, 2, 2, 'F');
      font(8, false, MUTED); doc.text(plain(k), x + 3, y + 0.5);
      font(15, true, c); doc.text(String(v), x + 3, y + 8);
    });
    y += 18;

    if (o.runs) {
      font(11.5, true); page(14); doc.text('Kontrollrundgänge', L, y); y += 5.5;
      if (!o.runs.length) para('Im Zeitraum wurden keine Kontrollrundgänge durchgeführt.', 9, MUTED);
      else table([{ t: 'Beginn', w: 30 }, { t: 'Rundgang', w: 52 }, { t: 'Person', w: 34 }, { t: 'Punkte', w: 20 }, { t: 'Mängel', w: 16 }, { t: 'Status', w: R - L - 152 }],
        o.runs.map(({ run: r, done, defects }) => [dtCH(r.started_at), r.route_name, r.person_name, `${done} von ${r.plan.length}`, String(defects),
          RUN_STATUS[r.status] + (r.finished_at ? `\n${timeCH(r.finished_at)}` : '')]),
        (i) => (o.runs![i].defects > 0 || o.runs![i].done < o.runs![i].run.plan.length ? AMBER : null));
    }

    font(11.5, true); page(14); doc.text('Einträge', L, y); y += 6;
    if (!entries.length) para('Für diesen Zeitraum gibt es keine Einträge.', 10, MUTED);
    let day = '', withPhotos = 0;
    for (const e of entries) {
      const d = dayCH(e.occurred_at);
      if (d !== day) {
        day = d; page(18);
        doc.setFillColor(...SKY); doc.rect(L, y - 4.2, R - L, 6.6, 'F');
        font(9.5, true); doc.text(plain(dayTitle(d, o.today)), L + 2, y); y += 7;
      }
      page(22);
      const off = !!e.voided_at;
      font(9.5, true, off ? MUTED : NAVY); doc.text(timeCH(e.occurred_at), L, y);
      font(9.5, true, off ? MUTED : prioColor(e) ?? NAVY);
      const head = `${e.title}${e.priority !== 'normal' ? ` (${PRIORITY[e.priority][0]})` : ''}`;
      const hl = lines(head, R - L - 16);
      hl.forEach((ln, j) => doc.text(ln, L + 16, y + j * 4.4)); y += hl.length * 4.4;
      font(8, false, MUTED);
      const meta = [fmtNo(e.no), KIND[e.kind][0], e.category, o.object === e.object_name ? '' : e.object_name, e.person_name,
        lateEntry(e) ? `erfasst ${dtCH(e.created_at)}` : '', e.services.length ? 'beigezogen: ' + e.services.map((s) => SERVICES[s]).join(', ') : ''].filter(Boolean).join(' · ');
      for (const ln of lines(meta, R - L - 16)) { doc.text(ln, L + 16, y); y += 3.8; }
      y += 0.8;
      if (off) para(`Storniert am ${dtCH(e.voided_at)}: ${e.void_reason}`, 8.5, RED, L + 16);
      if (e.body) para(e.body, 9, off ? MUTED : NAVY, L + 16);
      for (const n of notesOf(e)) if (n.kind !== 'storno') para(`${NOTE_LABEL[n.kind]} ${dtCH(n.created_at)}, ${n.person_name}${n.text ? ': ' + n.text : ''}`, 8.5, MUTED, L + 16);
      if (!o.forCustomer && e.kind === 'uebergabe') {
        const r = reads(e);
        para(r.length ? `Gelesen: ${r.map((n) => `${n.person_name} (${dtCH(n.created_at)})`).join(', ')}` : 'Noch von niemandem gelesen.', 8, r.length ? MUTED : AMBER, L + 16);
      }
      const ph = o.photos.filter((p) => p.entry_id === e.id);
      if (ph.length && !off && withPhotos < PHOTO_MAX) {
        withPhotos++;
        await photoGrid(ph.slice(0, 2).map((p, i) => ({ path: p.path, caption: `Foto ${i + 1}${ph.length > 2 && i === 1 ? ` (von ${ph.length})` : ''}` })), 70, 46);
      }
      y += 1.5; doc.setDrawColor(226, 232, 240); doc.setLineWidth(0.2); doc.line(L + 16, y, R, y); y += 5;
    }
    if (withPhotos >= PHOTO_MAX) para(`Fotos stehen für die ersten ${PHOTO_MAX} Einträge mit Fotos; alle Fotos sind in Trick2 abrufbar.`, 8.5, MUTED);
    if (entries.length) para('Die Zeit der Erfassung setzt Trick2 beim Speichern. Wachbuch-Einträge lassen sich danach nicht mehr ändern; Ergänzungen stehen als Nachtrag mit Person und Zeit.', 8, MUTED);
  }

  const pages = doc.getNumberOfPages();
  for (let k = 1; k <= pages; k++) {
    doc.setPage(k); font(7.5, false, MUTED);
    doc.text(plain(`${o.company.name} · Wachbuch mit Trick2`), L, 289);
    doc.text(`Seite ${k} von ${pages}`, R, 289, { align: 'right' });
  }
  return doc.output('blob');
}

/** Zeitraum als Text, z. B. «08.12.2026 – 14.12.2026» oder «15.12.2026» */
export const periodText = (from: string, to: string) => (from === to ? dateCH(from) : `${dateCH(from)} – ${dateCH(to)}`);
