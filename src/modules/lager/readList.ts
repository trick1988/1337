// Bestellliste aus einer Datei lesen: Foto (Texterkennung im Browser), PDF (Text, sonst Texterkennung), Excel, CSV oder Text.
// Die Texterkennung (Tesseract, gratis, ohne fremden Server) wird erst beim ersten Foto geladen und danach vom Browser gespeichert.
import { parseCsv, parseDoc, parseTable, parseText, readXlsx, type ImportRow } from './importer';

export type Progress = (label: string, pct: number | null) => void;
/** skipped: Zeilen mit Text, die nicht als Position gelten (Kopf, Adressen, Zusatzzeilen, Hinweise); lassen sich von Hand übernehmen */
export interface ReadResult { rows: ImportRow[]; text: string; how: 'foto' | 'pdf' | 'tabelle' | 'text'; skipped?: string[] }

const MAX_PAGES = 5;
const ext = (f: File) => (f.name.match(/\.(\w+)$/)?.[1] ?? '').toLowerCase();

/** Eingefügter Text oder .txt: Zeilen mit Zahlen bevorzugen (E-Mails haben Gruss- und Textzeilen) */
export function rowsFromText(text: string): ImportRow[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => /[a-zäöü]{2,}/i.test(l));
  const withNum = lines.filter((l) => /\d/.test(l)).length;
  const looksTable = lines.length > 1 && lines.filter((l) => l.split(/;|\t/).length >= 2).length >= lines.length * 0.6;
  if (looksTable) return parseTable(parseCsv(text));
  return parseText(text, withNum >= lines.length / 2);
}

export async function readOrderFile(file: File, progress: Progress): Promise<ReadResult> {
  const e = ext(file), type = file.type;
  if (['csv', 'tsv', 'txt'].includes(e) || type === 'text/csv' || type === 'text/plain') {
    const text = await file.text();
    return { rows: e === 'txt' ? rowsFromText(text) : parseTable(parseCsv(text)), text, how: e === 'txt' ? 'text' : 'tabelle' };
  }
  if (e === 'xlsx' || type.includes('spreadsheetml')) {
    progress('Excel-Datei wird gelesen', null);
    const rows = await readXlsx(await file.arrayBuffer());
    return { rows: parseTable(rows), text: rows.map((r) => r.join(' · ')).join('\n'), how: 'tabelle' };
  }
  if (['xls', 'ods', 'numbers', 'doc', 'docx'].includes(e)) throw new Error('Dieses Dateiformat lässt sich nicht lesen. Bitte als .xlsx, CSV, PDF oder Foto speichern.');
  if (e === 'pdf' || type === 'application/pdf') return readPdf(file, progress);
  if (type.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif', 'gif', 'bmp'].includes(e)) {
    const text = await ocr([await imageCanvas(file)], progress);
    const d = parseDoc(text);
    return { rows: d.rows, skipped: d.skipped, text, how: 'foto' };
  }
  throw new Error('Bitte ein Foto, ein PDF, eine Excel-Datei (.xlsx) oder eine CSV-Datei wählen.');
}

// ---------- PDF ----------
async function readPdf(file: File, progress: Progress): Promise<ReadResult> {
  progress('PDF wird gelesen', null);
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pages = Math.min(doc.numPages, MAX_PAGES);
  const lines: string[] = [];
  for (let n = 1; n <= pages; n++) {
    const page = await doc.getPage(n);
    const tc = await page.getTextContent();
    // Textstücke nach Zeilen (Höhe) gruppieren und von links nach rechts zusammensetzen
    const items = (tc.items as { str?: string; transform?: number[]; width?: number }[]).filter((i) => i.str?.trim() && i.transform);
    const rows: { y: number; parts: { x: number; s: string; w: number }[] }[] = [];
    for (const i of items) {
      const y = i.transform![5], x = i.transform![4];
      let r = rows.find((q) => Math.abs(q.y - y) < 3);
      if (!r) { r = { y, parts: [] }; rows.push(r); }
      r.parts.push({ x, s: i.str!.trim(), w: i.width ?? 0 });
    }
    rows.sort((a, b) => b.y - a.y).forEach((r) => lines.push(r.parts.sort((a, b) => a.x - b.x).map((p) => p.s).join(' ')));
  }
  const text = lines.join('\n');
  if (text.replace(/\s/g, '').length > 30) { const d = parseDoc(text); return { rows: d.rows, skipped: d.skipped, text, how: 'pdf' }; }
  // Eingescanntes PDF ohne Text: Seiten als Bild lesen
  const canvases: HTMLCanvasElement[] = [];
  for (let n = 1; n <= pages; n++) {
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: Math.min(4, 2600 / Math.max(base.width, base.height)) });
    const c = document.createElement('canvas');
    c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp, canvas: c }).promise;
    canvases.push(c);
  }
  const t2 = await ocr(canvases, progress);
  const d2 = parseDoc(t2);
  return { rows: d2.rows, skipped: d2.skipped, text: t2, how: 'foto' };
}

// ---------- Foto ----------
/** Foto als Graustufenbild in einer Grösse, die die Texterkennung gut liest (lange Seite höchstens 2600 Pixel, kurze mindestens 1200) */
async function imageCanvas(file: File): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Dieses Bild lässt sich nicht lesen. Bitte als JPG oder PNG speichern oder nochmals fotografieren.')); i.src = url; });
    const w = img.naturalWidth, h = img.naturalHeight;
    const k = Math.min(2600 / Math.max(w, h), Math.max(1, 1200 / Math.min(w, h)));
    const c = document.createElement('canvas');
    c.width = Math.round(w * k); c.height = Math.round(h * k);
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.filter = 'grayscale(1) contrast(1.25)';
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return c;
  } finally { URL.revokeObjectURL(url); }
}

const LABELS: Record<string, string> = {
  'loading tesseract core': 'Texterkennung wird geladen',
  'initializing tesseract': 'Texterkennung wird gestartet',
  'loading language traineddata': 'Deutsche Sprachdaten werden geladen',
  'initializing api': 'Texterkennung wird gestartet',
  'recognizing text': 'Text wird gelesen'
};

/** Texterkennung (Deutsch) für ein oder mehrere Bilder */
async function ocr(images: HTMLCanvasElement[], progress: Progress): Promise<string> {
  progress('Texterkennung wird geladen', 0);
  const { createWorker } = await import('tesseract.js');
  // Vom Hauptordner der App aus (nicht von der aktuellen Seite wie /m/lager/einlesen); in der Demo relativ zur index.html
  const base = new URL(import.meta.env.BASE_URL + 'ocr/', document.baseURI).href;
  let page = 0;
  const worker = await createWorker('deu', 1, {
    workerPath: base + 'worker.min.js', corePath: base, langPath: base, gzip: true,
    logger: (m: { status: string; progress: number }) => {
      const label = LABELS[m.status] ?? 'Texterkennung';
      const p = m.status === 'recognizing text' ? (page + m.progress) / images.length : m.progress;
      progress(images.length > 1 && m.status === 'recognizing text' ? `${label} (Seite ${page + 1} von ${images.length})` : label, Math.round(p * 100));
    }
  }).catch(() => { throw new Error('Die Texterkennung lässt sich nicht laden. Bitte Internetverbindung prüfen und nochmals versuchen.'); });
  try {
    // Ein Textblock Zeile für Zeile: so bleiben Menge, Bezeichnung und Preis einer Zeile zusammen
    await worker.setParameters({ tessedit_pageseg_mode: '6' as never, preserve_interword_spaces: '1' });
    const out: string[] = [];
    for (; page < images.length; page++) out.push((await worker.recognize(images[page])).data.text);
    return out.join('\n');
  } finally { await worker.terminate().catch(() => undefined); }
}
