// Monitoringplan als PDF für den Kunden: Plan mit allen Fallen, Beschriftungen und Flächen, Legende,
// Liste aller Fallen und (auf Wunsch) die Fotos der letzten Kontrolle. jsPDF wird erst hier geladen.
import type { jsPDF as JsPDF } from 'jspdf';
import { backend } from '../../lib/backend';
import { isAssetKey, itemLabel, type ArticleLook, type Customer, type Plan, type PlanArea, type PlanItem, type PlanPhoto, type Site } from '../../lib/data';
import { imageForPdf } from '../../lib/files';
import { dateCH } from '../../lib/format';
import { drawLogo, type Logo } from '../../lib/logo';
import { shapePoints, STATUS } from './articles';
import { byDate } from './photos';

export interface PlanPdfInput {
  plan: Plan; items: PlanItem[]; areas: PlanArea[]; photos: PlanPhoto[]; of: (key: string) => ArticleLook;
  company: { name: string; address: string | null }; customer: Customer | null; site: Site | null; logo: Logo | null;
  withList: boolean; withPhotos: boolean;
  /** Name der zuständigen Person einer Fläche (0030_zonen_zuweisen.sql) */
  person?: (id: string | null | undefined) => string | null;
  /** Titel oben rechts, sonst «Monitoringplan» (ohne Fallen «Zonenplan») */
  title?: string;
}

type RGB = [number, number, number];
const NAVY: RGB = [18, 41, 74], BLUE: RGB = [37, 99, 235], MUTED: RGB = [90, 105, 125], LINE: RGB = [200, 210, 222];
const OPEN = '#94a3b8';
/** Nur Zeichen, die die PDF-Standardschrift kennt */
const t = (s: string | null | undefined) => (s ?? '').replace(/[–—]/g, '-').replace(/[‘’]/g, "'").replace(/[“”„]/g, '"').replace(/…/g, '...').replace(/[^\x20-\xff€•]/g, '');
const natural = (a: PlanItem, b: PlanItem) => a.code.localeCompare(b.code, 'de', { numeric: true });
const label = (i: PlanItem, of: PlanPdfInput['of']) => t(itemLabel(i, of));
/** Name in der Liste: Artikel, bei Fahrzeug und Maschine ihr Name (0035_plan_objekte.sql) */
const nameOf = (i: PlanItem, of: PlanPdfInput['of']) => (isAssetKey(i.article) ? i.ref_name || of(i.article).name : of(i.article).name);

// Beschriftung im Plan: feste Grösse in mm, egal wie gross der Plan ist
const FS = 6.6, BH = 4.4, PADL = 2.2, PADR = 1.6, MK = 1.15;

function poly(doc: JsPDF, pts: [number, number][], style: 'F' | 'S' | 'FD') {
  const segs = pts.slice(1).map(([x, y], i) => [x - pts[i][0], y - pts[i][1]]);
  doc.lines(segs, pts[0][0], pts[0][1], [1, 1], style, true);
}
function marker(doc: JsPDF, a: ArticleLook, x: number, y: number, s: number, stroke = true) {
  doc.setFillColor(a.color); doc.setDrawColor(255, 255, 255); doc.setLineWidth(stroke ? 0.3 : 0);
  const style = stroke ? 'FD' : 'F';
  if (a.shape === 'square') {
    doc.roundedRect(x - s, y - s, 2 * s, 2 * s, s * 0.28, s * 0.28, style);
    // Fahrzeug und Maschine: weisser Punkt in der Mitte, damit sie sich von quadratischen Artikeln abheben
    if (isAssetKey(a.key)) { doc.setFillColor(255, 255, 255); doc.circle(x, y, s * 0.38, 'F'); }
    return;
  }
  const p = shapePoints(a.shape, s);
  if (!p) doc.circle(x, y, s * 1.1, style);
  else poly(doc, p.map(([u, v]) => [x + u, y + v]), style);
}
function opacity(doc: JsPDF, o: number) {
  const GS = (doc as unknown as { GState: new (x: { opacity: number }) => unknown }).GState;
  doc.setGState(new GS({ opacity: o }) as never);
}

export async function buildPlanPdf(o: PlanPdfInput): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const W = o.plan.width, H = o.plan.height;
  const items = [...o.items].sort(natural);
  const img = await imageForPdf(await backend.fileUrl(o.plan.file_path), 2400, 0.85);

  // Breite jeder Beschriftung messen
  const probe = new jsPDF({ unit: 'mm', format: 'a4' });
  probe.setFont('helvetica', 'bold'); probe.setFontSize(FS);
  const bw = new Map(items.map((i) => [i.id, probe.getTextWidth(label(i, o.of)) + PADL + PADR]));

  // Ausschnitt: Plan plus alle Beschriftungen, auch die ausserhalb des Plans
  const layout = (aw: number, ah: number) => {
    let x0 = 0, y0 = 0, x1 = W, y1 = H, sc = 1;
    for (let n = 0; n < 4; n++) {
      sc = Math.min(aw / (x1 - x0), ah / (y1 - y0));
      [x0, y0, x1, y1] = [0, 0, W, H];
      for (const i of items) {
        const w = bw.get(i.id)! / sc, h = BH / sc, ax = i.x + i.lx, ay = i.y + i.ly;
        const l = i.lx < 0 ? ax - w : ax;
        x0 = Math.min(x0, l, i.x - 3 / sc); x1 = Math.max(x1, l + w, i.x + 3 / sc);
        y0 = Math.min(y0, ay - h / 2, i.y - 3 / sc); y1 = Math.max(y1, ay + h / 2, i.y + 3 / sc);
      }
    }
    sc = Math.min(aw / (x1 - x0), ah / (y1 - y0));
    return { x0, y0, x1, y1, sc };
  };
  const M = 12, HEAD = 27, FOOT = 9;
  const used = [...new Set(items.map((i) => i.article))].map((k) => o.of(k));
  const TITLE = o.title ?? (items.length || !o.areas.length ? 'Monitoringplan' : 'Zonenplan');
  // Zuständige Person einer Fläche, nur wenn sie nicht schon der Name der Fläche ist
  const who = (a: PlanArea) => { const p = a.assignee_id ? o.person?.(a.assignee_id) ?? null : null; return p && p !== a.name ? p : null; };
  const legendRows = Math.max(1, Math.ceil(((items.length ? used.length + 4 : 0) + o.areas.length) / 5));
  const LEG = 4 + legendRows * 5.2;
  const area = (pw: number, ph: number) => ({ x: M, y: M + HEAD, w: pw - 2 * M, h: ph - 2 * M - HEAD - FOOT - LEG });
  const L1 = layout(area(297, 210).w, area(297, 210).h), L2 = layout(area(210, 297).w, area(210, 297).h);
  const land = L1.sc >= L2.sc;
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: land ? 'landscape' : 'portrait', compress: true });
  const pw = land ? 297 : 210, ph = land ? 210 : 297;
  const A = area(pw, ph), Lx = land ? L1 : L2, sc = Lx.sc;
  const ox = A.x + (A.w - (Lx.x1 - Lx.x0) * sc) / 2 - Lx.x0 * sc;
  const oy = A.y + (A.h - (Lx.y1 - Lx.y0) * sc) / 2 - Lx.y0 * sc;
  const P = (x: number, y: number): [number, number] => [ox + x * sc, oy + y * sc];

  // ---------- Kopf ----------
  let hx = M;
  // Logo in der Einheitsgrösse der anderen PDFs, hier im schmalen Kopf auf 70 % verkleinert
  if (o.logo) { const s = drawLogo(doc, o.logo, M, M, 0.7); hx = M + s.w + 5; }
  doc.setTextColor(...NAVY); doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.text(t(o.company.name), hx, M + 5);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...MUTED);
  if (o.company.address) doc.text(t(o.company.address), hx, M + 9.5);
  doc.setTextColor(...NAVY); doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.text(TITLE, pw - M, M + 5.5, { align: 'right' });
  doc.setFontSize(10.5); doc.text(doc.splitTextToSize(t(o.plan.name), 140)[0] as string, pw - M, M + 11, { align: 'right' });
  const where = [o.customer?.name, o.site ? [o.site.name !== o.site.street ? o.site.name : null, [o.site.street, [o.site.zip, o.site.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')].filter(Boolean).join(', ') : null].filter(Boolean).join(' · ');
  const bad = items.filter((i) => i.status === 'befall' || i.status === 'defekt').length;
  const last = items.map((i) => i.checked_at).filter(Boolean).sort().pop();
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...MUTED);
  const meta = [where, items.length || !o.areas.length
    ? `Stand ${dateCH(new Date().toISOString())}${last ? ` · letzte Kontrolle ${dateCH(last)}` : ''} · ${items.length} Fallen · ${bad ? `${bad} mit Befund` : 'keine Befunde'}`
    : `Stand ${dateCH(new Date().toISOString())} · ${o.areas.length} ${o.areas.length === 1 ? 'Fläche' : 'Flächen'}`].filter(Boolean);
  meta.forEach((m, k) => doc.text(doc.splitTextToSize(t(m), pw - 2 * M - 60)[0] as string, pw - M, M + 16 + k * 4.2, { align: 'right' }));
  doc.setDrawColor(...BLUE); doc.setLineWidth(0.6); doc.line(M, M + HEAD - 3, pw - M, M + HEAD - 3);

  // ---------- Plan ----------
  const [px, py] = P(0, 0);
  doc.addImage(img.data, 'JPEG', px, py, W * sc, H * sc, undefined, 'FAST');
  doc.setDrawColor(...LINE); doc.setLineWidth(0.2); doc.rect(px, py, W * sc, H * sc);
  for (const a of o.areas) {
    const pts = a.points.map(([x, y]) => P(x, y));
    if (pts.length < 3) continue;
    doc.setFillColor(a.color); opacity(doc, 0.2); poly(doc, pts, 'F'); opacity(doc, 1);
    doc.setDrawColor(a.color); doc.setLineWidth(0.5); poly(doc, pts, 'S');
    const cx = pts.reduce((s, q) => s + q[0], 0) / pts.length, cy = pts.reduce((s, q) => s + q[1], 0) / pts.length;
    const p = who(a);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7); doc.setTextColor(...NAVY); doc.text(t(a.name), cx, p ? cy - 1.5 : cy, { align: 'center', baseline: 'middle' });
    if (p) { doc.setFont('helvetica', 'normal'); doc.setFontSize(6); doc.text(t(p), cx, cy + 1.6, { align: 'center', baseline: 'middle' }); }
  }
  // Linien zuerst, dann Beschriftungen, dann die Punkte obenauf
  const boxes = items.map((i) => {
    const [ax, ay] = P(i.x + i.lx, i.y + i.ly), w = bw.get(i.id)!;
    const l = i.lx < 0 ? ax - w : ax, top = ay - BH / 2;
    const [mx, my] = P(i.x, i.y);
    return { i, l, top, w, mx, my, nx: Math.max(l, Math.min(mx, l + w)), ny: Math.max(top, Math.min(my, top + BH)) };
  });
  doc.setDrawColor(...NAVY); doc.setLineWidth(0.22);
  for (const b of boxes) doc.line(b.mx, b.my, b.nx, b.ny);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(FS);
  for (const b of boxes) {
    doc.setFillColor(255, 255, 255); doc.setDrawColor(...NAVY); doc.setLineWidth(0.2);
    doc.roundedRect(b.l, b.top, b.w, BH, 0.7, 0.7, 'FD');
    if (b.i.status) { doc.setFillColor(STATUS[b.i.status][1]); doc.rect(b.l + 0.1, b.top + 0.1, 1, BH - 0.2, 'F'); }
    doc.setTextColor(...NAVY); doc.text(label(b.i, o.of), b.l + PADL, b.top + BH / 2, { baseline: 'middle' });
  }
  for (const b of boxes) {
    marker(doc, o.of(b.i.article), b.mx, b.my, MK);
    doc.setFillColor(b.i.status ? STATUS[b.i.status][1] : OPEN); doc.setDrawColor(255, 255, 255); doc.setLineWidth(0.25);
    if (b.i.status) doc.circle(b.mx + MK, b.my - MK, 0.62, 'FD');
  }

  // ---------- Legende ----------
  const ly0 = A.y + A.h + 4;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5); doc.setTextColor(...MUTED); doc.text('LEGENDE', M, ly0);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...NAVY);
  const cnt = (s: string | null) => items.filter((i) => i.status === s).length;
  const entries: [(x: number, y: number) => void, string][] = !items.length ? [] : [
    ...used.map((a) => [(x: number, y: number) => marker(doc, a, x, y, 1.3, false), `${t(a.key === '_fz' ? 'Fahrzeuge' : a.key === '_ma' ? 'Maschinen' : a.name)} (${items.filter((i) => i.article === a.key).length})`] as [(x: number, y: number) => void, string]),
    ...(['ok', 'befall', 'defekt'] as const).map((s) => [(x: number, y: number) => { doc.setFillColor(STATUS[s][1]); doc.circle(x, y, 1.1, 'F'); }, `${STATUS[s][0]} (${cnt(s)})`] as [(x: number, y: number) => void, string]),
    [(x: number, y: number) => { doc.setFillColor(OPEN); doc.circle(x, y, 1.1, 'F'); }, `Nicht kontrolliert (${cnt(null)})`]
  ];
  // Flächen mit Farbe und zuständiger Person
  for (const a of o.areas) {
    const p = who(a);
    entries.push([(x: number, y: number) => { doc.setFillColor(a.color); doc.rect(x - 1.4, y - 1.1, 2.8, 2.2, 'F'); }, t(`${a.name}${p ? ` · ${p}` : ''}`)]);
  }
  const colW = (pw - 2 * M - 18) / 5;
  entries.forEach(([draw, txt], k) => {
    const x = M + 18 + (k % 5) * colW, y = ly0 + Math.floor(k / 5) * 5.2;
    draw(x + 1.4, y - 1.1); doc.setTextColor(...NAVY); doc.text(doc.splitTextToSize(txt, colW - 6)[0] as string, x + 4.2, y);
  });

  // ---------- Liste aller Fallen ----------
  const pcount = new Map<string, number>();
  o.photos.forEach((p) => pcount.set(p.item_id, (pcount.get(p.item_id) ?? 0) + 1));
  if (o.withList && items.length) {
    doc.addPage('a4', 'portrait');
    const R = 198, cols: [string, number, 'left' | 'right'][] = [['Nr.', 12, 'left'], [items.some((i) => isAssetKey(i.article)) ? 'Objekt' : 'Artikel', 30, 'left'], ['Status', 66, 'left'], ['Kontrolliert', 86, 'left'], ['Fotos', 120, 'right'], ['Bemerkung', 124, 'left']];
    let y = 20;
    const title = () => { doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(...NAVY); doc.text(`Fallen im Plan: ${t(o.plan.name)}`, 12, y); y += 8; };
    const head = () => {
      doc.setFillColor(234, 242, 254); doc.rect(12, y - 4.5, R - 12, 7, 'F');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(...NAVY);
      cols.forEach(([h, x, al]) => doc.text(h, al === 'right' ? x : x + 1, y, { align: al }));
      y += 6.5; doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
    };
    title(); head();
    for (const i of items) {
      const note = doc.splitTextToSize(t(i.note), R - 126) as string[];
      const art = doc.splitTextToSize(t(nameOf(i, o.of)), 34) as string[];
      const h = Math.max(1, note.length, art.length) * 4.1 + 1.6;
      if (y + h > 282) { doc.addPage('a4', 'portrait'); y = 20; head(); }
      doc.setTextColor(...NAVY); doc.setFont('helvetica', 'bold'); doc.text(i.code, 13, y); doc.setFont('helvetica', 'normal');
      doc.text(art, 31, y);
      if (i.status) { doc.setFillColor(STATUS[i.status][1]); doc.circle(68.5, y - 1.1, 1.2, 'F'); }
      doc.text(i.status ? STATUS[i.status][0] : '-', 71, y);
      doc.text(i.checked_at ? dateCH(i.checked_at) : '-', 87, y);
      doc.text(String(pcount.get(i.id) ?? 0), 120, y, { align: 'right' });
      doc.text(note.length ? note : ['-'], 125, y);
      y += h; doc.setDrawColor(230, 235, 242); doc.setLineWidth(0.2); doc.line(12, y - 3.6, R, y - 3.6);
    }
  }

  // ---------- Fotos der letzten Kontrolle ----------
  if (o.withPhotos) {
    const sets = items.map((i) => ({ i, g: byDate(o.photos.filter((p) => p.item_id === i.id))[0] })).filter((x) => x.g);
    let left = 60;
    if (sets.length) {
      doc.addPage('a4', 'portrait');
      let y = 20, col = 0;
      const CW = 90, IH = 62;
      doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(...NAVY); doc.text('Fotos der letzten Kontrolle', 12, y); y += 8;
      for (const { i, g } of sets) {
        for (const p of g!.list.slice(0, 4)) {
          if (left-- <= 0) break;
          let im: { data: string; w: number; h: number } | null = null;
          try { im = await imageForPdf(await backend.fileUrl(p.file_path), 1100, 0.75); } catch { im = null; }
          if (y + IH + 12 > 285) { doc.addPage('a4', 'portrait'); y = 20; col = 0; }
          const x = 12 + col * (CW + 6);
          doc.setFillColor(238, 242, 247); doc.rect(x, y, CW, IH, 'F');
          if (im) { const k = Math.min(CW / im.w, IH / im.h), w = im.w * k, h = im.h * k; doc.addImage(im.data, 'JPEG', x + (CW - w) / 2, y + (IH - h) / 2, w, h, undefined, 'FAST'); }
          else { doc.setFontSize(8); doc.setTextColor(...MUTED); doc.text('Foto nicht verfügbar', x + CW / 2, y + IH / 2, { align: 'center' }); }
          doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(...NAVY);
          doc.text(doc.splitTextToSize(label(i, o.of), CW)[0] as string, x, y + IH + 4.2);
          doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...MUTED);
          doc.text(doc.splitTextToSize(`Aufnahme ${dateCH(p.taken_on)}${p.note ? ' · ' + t(p.note) : ''}`, CW)[0] as string, x, y + IH + 8.2);
          col = (col + 1) % 2;
          if (col === 0) y += IH + 14;
        }
      }
    }
  }

  // ---------- Fusszeile ----------
  const n = doc.getNumberOfPages();
  for (let k = 1; k <= n; k++) {
    doc.setPage(k);
    const w = doc.internal.pageSize.getWidth(), h = doc.internal.pageSize.getHeight();
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...MUTED);
    doc.text(`${t(o.company.name)} · ${TITLE} ${t(o.plan.name)}`, M, h - 7);
    doc.text(`Seite ${k} von ${n}`, w - M, h - 7, { align: 'right' });
  }
  return doc.output('blob');
}
