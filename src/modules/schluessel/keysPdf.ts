// Schlüssel als PDF (A4 hoch, mit Briefkopf und Logo): Schlüsselquittung (Ausgabe, Übergabe, vom Kunden, an den Kunden) mit Unterschrift,
// Schlüsselliste (Inventar pro Objekt oder alle) und Etiketten mit QR-Code. Die Etiketten tragen nur die Nummer (S-12) und den QR-Code,
// nie Kunde oder Adresse: Ein verlorener Schlüssel verrät nicht, wozu er gehört. jsPDF und qrcode-generator werden erst hier geladen.
import type { CompanySettings, KeyItem, KeyMove } from '../../lib/data';
import { imageForPdf } from '../../lib/files';
import type { Logo } from '../../lib/logo';
import { letterhead } from '../../lib/pdfHead';
import { KIND, STATUS, checkedText, dateCH, dayCH, dtCH, fmtKey, keyUrl, overdue } from './schluessel';

type RGB = [number, number, number];
const plain = (s: string) => s.replace(/−/g, '-').replace(/[–—]/g, '-').replace(/[«»]/g, '"').replace(/[  ]/g, ' ').replace(/­/g, '').replace(/→/g, '->');
const NAVY: RGB = [18, 41, 74], MUTED: RGB = [90, 105, 125], SKY: RGB = [234, 242, 254], RED: RGB = [185, 28, 28], AMBER: RGB = [161, 98, 7];
const L = 14, R = 196, BOTTOM = 280;

interface Head { company: { name: string; address: string | null }; cs: CompanySettings | null; logo: Logo | null; by: string; created: string }

async function start(o: Head) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
  const contact = [o.company.address, [o.cs?.phone, o.cs?.email].filter(Boolean).join(' · ')].filter(Boolean) as string[];
  const lineY = letterhead(doc, L, o.company, contact, o.logo);
  const st = { y: Math.max(lineY + 12, 58) };
  const font = (size: number, bold = false, color: RGB = NAVY) => { doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(...color); };
  const lines = (t: string, w: number) => doc.splitTextToSize(plain(t), w) as string[];
  const page = (need: number) => { if (st.y + need > BOTTOM) { doc.addPage(); st.y = 20; return true; } return false; };
  const table = (cols: { t: string; w: number }[], rows: string[][], color?: (i: number) => RGB | null, size = 8.5) => {
    const pad = 1.6, lh = size * 0.42;
    const head = () => {
      doc.setFillColor(...SKY); doc.rect(L, st.y - 4, R - L, 6.4, 'F');
      font(8, true);
      let x = L; cols.forEach((c) => { doc.text(c.t, x + pad, st.y); x += c.w; });
      st.y += 5.4;
    };
    page(16); head();
    rows.forEach((r, i) => {
      font(size);
      const cells = r.map((v, k) => lines(v || '-', cols[k].w - 2 * pad));
      const h = Math.max(...cells.map((c) => c.length)) * lh + 2.4;
      if (page(h + 2)) head();
      font(size, false, color?.(i) ?? NAVY);
      let x = L;
      cells.forEach((c, k) => { c.forEach((ln, j) => doc.text(ln, x + pad, st.y + j * lh)); x += cols[k].w; });
      st.y += h - lh; doc.setDrawColor(226, 232, 240); doc.setLineWidth(0.2); doc.line(L, st.y, R, st.y); st.y += lh + 0.6;
    });
    st.y += 3;
  };
  const footer = () => {
    const n = doc.getNumberOfPages();
    for (let i = 1; i <= n; i++) {
      doc.setPage(i); font(7.5, false, MUTED);
      doc.text(plain(`${o.company.name} · erstellt am ${o.created} von ${o.by} mit Trick2`), L, 291);
      doc.text(`Seite ${i} von ${n}`, R, 291, { align: 'right' });
    }
  };
  return { doc, st, font, lines, page, table, footer };
}

// ---------- Schlüsselquittung ----------
export interface QuittungInput extends Head {
  /** Alle Verlaufseinträge einer Übergabe (gleiche batch) mit ihrem Schlüssel */
  moves: { move: KeyMove; key: KeyItem }[];
  signUrl?: (path: string) => Promise<string>;
}

const QUITTUNG: Partial<Record<KeyMove['kind'], [string, string]>> = {
  ausgabe: ['Schlüsselquittung · Ausgabe', 'Die unten aufgeführten Schlüssel wurden vollständig und unbeschädigt erhalten. Sie werden sorgfältig aufbewahrt, nicht an Dritte weitergegeben und nicht kopiert. Ein Verlust wird sofort gemeldet.'],
  uebergabe: ['Schlüsselquittung · Übergabe', 'Die unten aufgeführten Schlüssel wurden innerhalb des Teams übergeben. Ab jetzt ist die übernehmende Person dafür verantwortlich.'],
  vom_kunden: ['Schlüsselquittung · Übernahme vom Kunden', 'Wir bestätigen, die unten aufgeführten Schlüssel vom Kunden erhalten zu haben. Sie werden gesichert aufbewahrt und nur für die vereinbarten Arbeiten verwendet. Die Etiketten tragen keine Adresse.'],
  an_kunde: ['Schlüsselquittung · Rückgabe an den Kunden', 'Der Kunde bestätigt, die unten aufgeführten Schlüssel vollständig zurückerhalten zu haben.']
};

export async function buildQuittungPdf(o: QuittungInput): Promise<Blob> {
  const { doc, st, font, lines, page, table, footer } = await start(o);
  const first = o.moves[0]?.move;
  if (!first) throw new Error('Keine Übergabe gefunden.');
  const [title, text] = QUITTUNG[first.kind] ?? ['Schlüsselquittung', ''];
  font(19, true); doc.text(plain(title), L, st.y); st.y += 8;
  font(9.5, false, MUTED);
  const objects = [...new Set(o.moves.map((m) => m.key.object_name).filter(Boolean))];
  const facts: [string, string][] = [
    ['Datum', dtCH(first.created_at)],
    ['Objekt', objects.join(', ') || '-'],
    first.kind === 'vom_kunden' ? ['Übergeben von', first.from_name || first.signer] : first.kind === 'uebergabe' ? ['Von', first.from_name] : ['Ausgehändigt durch', first.person_name],
    first.kind === 'vom_kunden' ? ['Entgegengenommen', first.person_name] : ['Erhalten von', first.to_name || first.signer],
    ...(first.due_at ? [['Rückgabe bis', dtCH(first.due_at)] as [string, string]] : []),
    ...(first.note ? [['Notiz', first.note] as [string, string]] : [])
  ];
  facts.forEach(([k, v]) => {
    const ls = lines(v || '-', R - L - 40);
    page(ls.length * 4.6 + 1);
    font(9.5, false, MUTED); doc.text(k, L, st.y);
    font(9.5, true); ls.forEach((ln, i) => doc.text(ln, L + 40, st.y + i * 4.6));
    st.y += ls.length * 4.6 + 1.2;
  });
  st.y += 4;
  table([{ t: 'Nr.', w: 18 }, { t: 'Bezeichnung', w: 70 }, { t: 'Art', w: 34 }, { t: 'Anzahl', w: 16 }, { t: 'Objekt', w: 44 }],
    o.moves.map(({ key: k }) => [fmtKey(k.no), k.label, KIND[k.kind], String(k.qty), k.object_name]));
  const total = o.moves.reduce((s, m) => s + m.key.qty, 0);
  font(9.5, true); doc.text(plain(`Total: ${o.moves.length} ${o.moves.length === 1 ? 'Position' : 'Positionen'}, ${total} ${total === 1 ? 'Stück' : 'Stück'}`), L, st.y); st.y += 8;
  if (text) {
    font(9.5);
    for (const ln of lines(text, R - L)) { page(5); doc.text(ln, L, st.y); st.y += 4.5; }
    st.y += 6;
  }
  // Unterschrift
  page(48);
  let sig: { data: string; w: number; h: number } | null = null;
  if (first.sign_path && o.signUrl) { try { sig = await imageForPdf(await o.signUrl(first.sign_path), 900, 0.85); } catch { sig = null; } }
  const sx = L, sw = 80, sh = 26;
  if (sig) { const k = Math.min(sw / sig.w, sh / sig.h); doc.addImage(sig.data, 'JPEG', sx, st.y, sig.w * k, sig.h * k, undefined, 'FAST'); }
  doc.setDrawColor(...MUTED); doc.setLineWidth(0.3); doc.line(sx, st.y + sh + 2, sx + sw, st.y + sh + 2);
  doc.line(R - sw, st.y + sh + 2, R, st.y + sh + 2);
  font(8.5, false, MUTED);
  doc.text(plain(`Unterschrift${first.signer ? ': ' + first.signer : ''}`), sx, st.y + sh + 6.5);
  doc.text(plain(`Ort, Datum`), R - sw, st.y + sh + 6.5);
  font(9.5); doc.text(plain(dateCH(dayCH(first.created_at))), R - sw, st.y + sh);
  st.y += sh + 14;
  if (!sig) { font(8.5, false, MUTED); doc.text(plain('Ohne Unterschrift in Trick2 erfasst. Zum Unterschreiben ausdrucken.'), L, st.y); }
  footer();
  return doc.output('blob');
}

// ---------- Schlüsselliste ----------
export interface ListInput extends Head { keys: KeyItem[]; object: string; now: number; withHolder: boolean }

export async function buildKeyListPdf(o: ListInput): Promise<Blob> {
  const { doc, st, font, table, footer } = await start(o);
  font(19, true); doc.text('Schlüsselliste', L, st.y); st.y += 7;
  font(11.5, true); doc.text(plain(o.object), L, st.y); st.y += 5.5;
  const n = o.keys.reduce((s, k) => s + k.qty, 0);
  font(8.5, false, MUTED); doc.text(plain(`Stand ${dtCH(new Date(o.now).toISOString())} · ${o.keys.length} Positionen, ${n} Stück`), L, st.y); st.y += 9;
  const groups = new Map<string, KeyItem[]>();
  [...o.keys].sort((a, b) => (a.object_name || '~').localeCompare(b.object_name || '~', 'de-CH') || a.no - b.no)
    .forEach((k) => { const g = k.object_name || 'Ohne Objekt'; if (!groups.has(g)) groups.set(g, []); groups.get(g)!.push(k); });
  for (const [g, list] of groups) {
    if (groups.size > 1) { font(11, true); st.y += 1; doc.text(plain(g), L, st.y); st.y += 6; }
    const rows = list.map((k) => [fmtKey(k.no), k.label, `${KIND[k.kind]}${k.qty > 1 ? ` (${k.qty})` : ''}`,
      overdue(k, o.now) ? 'Überfällig' : STATUS[k.status][0],
      o.withHolder ? (k.status === 'da' ? k.storage : k.status === 'aus' || k.status === 'kunde' ? k.holder_name : '') : (k.status === 'da' ? 'vorhanden' : ''),
      k.checked_at ? dateCH(dayCH(k.checked_at)) : checkedText(k, o.now).replace('Noch nie in der Inventur', 'nie')]);
    table([{ t: 'Nr.', w: 16 }, { t: 'Bezeichnung', w: 56 }, { t: 'Art', w: 32 }, { t: 'Status', w: 24 }, { t: o.withHolder ? 'Wo / bei wem' : 'Bemerkung', w: 34 }, { t: 'Inventur', w: 20 }],
      rows, (i) => (overdue(list[i], o.now) || list[i].status === 'verloren' ? RED : list[i].status === 'aus' ? AMBER : null));
  }
  footer();
  return doc.output('blob');
}

// ---------- Etiketten ----------
export interface KeyLabelInput { company: string; base: string; keys: Pick<KeyItem, 'id' | 'no'>[] }
// 3 × 8 Etiketten pro A4-Seite (je 70 × 37 mm), passend für gängige Etikettenbogen
const COLS = 3, ROWS = 8, LW = 70, LH = 37, X0 = (210 - COLS * LW) / 2, Y0 = (297 - ROWS * LH) / 2;

export async function buildKeyLabelsPdf(o: KeyLabelInput): Promise<Blob> {
  const [{ jsPDF }, qrMod] = await Promise.all([import('jspdf'), import('qrcode-generator')]);
  const qrcode = qrMod.default;
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
  o.keys.forEach((k, i) => {
    const p = i % (COLS * ROWS);
    if (i > 0 && p === 0) doc.addPage();
    const x = X0 + (p % COLS) * LW, y = Y0 + Math.floor(p / COLS) * LH;
    doc.setDrawColor(210, 218, 230); doc.setLineWidth(0.15); doc.setLineDashPattern([1, 1], 0); doc.rect(x, y, LW, LH); doc.setLineDashPattern([], 0);
    const qr = qrcode(0, 'M');
    qr.addData(keyUrl(o.base, k.id), 'Byte'); qr.make();
    const n = qr.getModuleCount(), size = 29, cell = size / (n + 2), qx = x + 4, qy = y + (LH - size) / 2;
    doc.setFillColor(0, 0, 0);
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) doc.rect(qx + (c + 1) * cell, qy + (r + 1) * cell, cell + 0.02, cell + 0.02, 'F');
    doc.setTextColor(...NAVY); doc.setFont('helvetica', 'bold'); doc.setFontSize(22);
    doc.text(fmtKey(k.no), x + 37, y + LH / 2 + 1);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(...MUTED);
    doc.text(doc.splitTextToSize(plain(`Gefunden? Bitte an ${o.company}`), LW - 38) as string[], x + 37, y + LH / 2 + 7);
  });
  return doc.output('blob');
}
