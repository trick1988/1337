// Bilder und PDFs für Pläne vorbereiten: verkleinern, PDF-Seite 1 als Bild.
export interface PreparedImage { blob: Blob; width: number; height: number; name: string }

const MAX = 2400;

async function canvasToBlob(c: HTMLCanvasElement, type = 'image/jpeg', q = 0.85) {
  return new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Bild konnte nicht erstellt werden.'))), type, q));
}

async function fromPdf(file: File): Promise<PreparedImage> {
  const pdfjs = await import('pdfjs-dist');
  const worker = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const page = await doc.getPage(1);
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(4, MAX / Math.max(base.width, base.height));
  const vp = page.getViewport({ scale });
  const c = document.createElement('canvas');
  c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport: vp, canvas: c }).promise;
  return { blob: await canvasToBlob(c), width: c.width, height: c.height, name: file.name.replace(/\.pdf$/i, '') + '.jpg' };
}

async function fromImage(file: File): Promise<PreparedImage> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Bild konnte nicht gelesen werden.')); i.src = url; });
    const k = Math.min(1, MAX / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return { blob: await canvasToBlob(c), width: c.width, height: c.height, name: file.name.replace(/\.\w+$/, '') + '.jpg' };
  } finally { URL.revokeObjectURL(url); }
}

/** Plan oder Karte: Bild (JPG/PNG/…) oder PDF → verkleinertes JPG */
export function prepareImage(file: File): Promise<PreparedImage> {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) return fromPdf(file);
  if (file.type.startsWith('image/')) return fromImage(file);
  return Promise.reject(new Error('Bitte ein Bild (JPG, PNG) oder ein PDF wählen.'));
}

/** Dokument (Ausweis, Auszug): Fotos verkleinern, PDFs unverändert */
export async function prepareDocument(file: File): Promise<{ blob: Blob; name: string }> {
  if (file.size > 10e6) throw new Error('Die Datei ist grösser als 10 MB.');
  if (file.type.startsWith('image/') && file.type !== 'image/svg+xml') { const p = await fromImage(file); return { blob: p.blob, name: p.name }; }
  return { blob: file, name: file.name };
}

export const isImagePath = (p: string) => /\.(jpe?g|png|webp|gif|svg)$/i.test(p);

/** Datei in neuem Tab öffnen (Demo: aus dem Browser-Speicher, sonst signierter Link) */
export async function openFile(path: string, name?: string) {
  const { backend } = await import('./backend');
  const w = window.open('', '_blank');
  try {
    const url = await backend.fileUrl(path);
    let href = url;
    if (url.startsWith('data:')) {
      const [meta, b64] = url.split(',');
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      href = URL.createObjectURL(new Blob([bytes], { type: meta.slice(5).split(';')[0] }));
    }
    if (w) w.location.href = href;
    else { const a = document.createElement('a'); a.href = href; a.download = name ?? ''; a.target = '_blank'; a.click(); }
  } catch (e) { w?.close(); throw e; }
}

/** Erzeugtes PDF in neuem Fenster öffnen. Das Fenster wird sofort geöffnet (sonst blockiert der Browser), der Inhalt folgt. */
export async function openBlob(make: () => Promise<Blob>, name: string) {
  const w = window.open('', '_blank');
  try {
    const href = URL.createObjectURL(await make());
    if (w) w.location.href = href;
    else { const a = document.createElement('a'); a.href = href; a.download = name; a.click(); }
  } catch (e) { w?.close(); throw e; }
}
