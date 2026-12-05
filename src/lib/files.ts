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

async function fromImage(file: File, max = MAX, quality = 0.85): Promise<PreparedImage> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Dieses Bild lässt sich nicht lesen. Bitte als JPG oder PNG speichern und nochmals wählen.')); i.src = url; });
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return { blob: await canvasToBlob(c, 'image/jpeg', quality), width: c.width, height: c.height, name: file.name.replace(/\.\w+$/, '') + '.jpg' };
  } finally { URL.revokeObjectURL(url); }
}

/** Bild? Manche Handys und Dateimanager liefern keinen Dateityp, dann zählt die Endung */
const isImage = (f: File) => f.type.startsWith('image/') || (!f.type && /\.(jpe?g|png|webp|gif|bmp|heic|heif|svg)$/i.test(f.name));

/** Plan oder Karte: Bild (JPG/PNG/…) oder PDF → verkleinertes JPG */
export function prepareImage(file: File): Promise<PreparedImage> {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) return fromPdf(file);
  if (isImage(file)) return fromImage(file);
  return Promise.reject(new Error('Bitte ein Bild (JPG, PNG) oder ein PDF wählen.'));
}

/** Foto einer Falle: höchstens 1600 Pixel, JPEG. Ein Handyfoto wird so etwa 200–400 KB gross. */
export function preparePhoto(file: File): Promise<PreparedImage> {
  if (!isImage(file)) return Promise.reject(new Error(`«${file.name}» ist kein Bild.`));
  if (file.size > 40e6) return Promise.reject(new Error(`«${file.name}» ist grösser als 40 MB.`));
  return fromImage(file, 1600, 0.8);
}

/** Foto für den Rapport: höchstens 1024 Pixel (im PDF über 300 dpi), JPEG, als Data-URL fürs PDF (ein Handyfoto etwa 80–200 KB) */
export async function reportPhoto(file: File): Promise<{ data: string; w: number; h: number }> {
  if (!isImage(file)) throw new Error(`«${file.name}» ist kein Bild.`);
  if (file.size > 40e6) throw new Error(`«${file.name}» ist grösser als 40 MB.`);
  const p = await fromImage(file, 1024, 0.72);
  const data = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new Error('Foto konnte nicht gelesen werden.')); r.readAsDataURL(p.blob); });
  return { data, w: p.width, h: p.height };
}

/** Bild (auch SVG) als JPEG-Data-URL für PDFs, höchstens max Pixel. Liefert auch die Grösse. */
export async function imageForPdf(src: string, max: number, quality = 0.82): Promise<{ data: string; w: number; h: number }> {
  // Über einen Blob laden: so bleibt die Zeichenfläche auch bei Dateien vom Server lesbar
  const blob = await (await fetch(src)).blob();
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Bild konnte nicht geladen werden.')); i.src = url; });
    const w0 = img.naturalWidth || 1200, h0 = img.naturalHeight || 800;
    const k = Math.min(1, max / Math.max(w0, h0));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w0 * k)); c.height = Math.max(1, Math.round(h0 * k));
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return { data: c.toDataURL('image/jpeg', quality), w: c.width, h: c.height };
  } finally { URL.revokeObjectURL(url); }
}

/**
 * Firmenlogo: PNG (Transparenz bleibt), höchstens 2400 × 960 Pixel, damit es im PDF scharf bleibt.
 * SVG wird scharf in diese Grösse gerechnet. Ein Foto als Logo wird bei Bedarf als JPEG abgelegt (kleiner).
 */
export async function prepareLogo(file: File): Promise<PreparedImage> {
  if (!isImage(file)) throw new Error('Bitte das Logo als Bild wählen (PNG, JPG oder SVG).');
  if (file.size > 10e6) throw new Error('Das Logo ist grösser als 10 MB.');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Dieses Bild lässt sich nicht lesen. Bitte das Logo als PNG oder JPG hochladen.')); i.src = url; });
    const svg = file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);
    // SVG ohne feste Grösse meldet manchmal 0 oder 150 Pixel: dann von 300 × 150 ausgehen und gross rechnen
    const w = img.naturalWidth || (svg ? 300 : 0), h = img.naturalHeight || (svg ? 150 : 0);
    if (!w || !h) throw new Error('Dieses Bild lässt sich nicht lesen. Bitte das Logo als PNG oder JPG hochladen.');
    const fit = Math.min(2400 / w, 960 / h);
    const k = svg ? fit : Math.min(1, fit); // Fotos nicht vergrössern
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, c.width, c.height);
    let blob = await canvasToBlob(c, 'image/png');
    if (blob.size > 2e6) {
      // Sehr grosses PNG (meist ein Foto): auf weissem Grund als JPEG, gut 10-mal kleiner
      ctx.globalCompositeOperation = 'destination-over'; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      blob = await canvasToBlob(c, 'image/jpeg', 0.92);
      return { blob, width: c.width, height: c.height, name: 'firmenlogo.jpg' };
    }
    return { blob, width: c.width, height: c.height, name: 'firmenlogo.png' };
  } finally { URL.revokeObjectURL(url); }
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
      // Demo: Daten-Link als Datei öffnen (base64 oder, wie bei den Beispielbildern, als Text kodiert)
      const i = url.indexOf(','), meta = url.slice(5, i), body = url.slice(i + 1);
      let blob: Blob;
      if (meta.includes(';base64')) {
        const bin = atob(body);
        const bytes = new Uint8Array(bin.length);
        for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
        blob = new Blob([bytes], { type: meta.split(';')[0] });
      } else blob = new Blob([decodeURIComponent(body)], { type: meta.split(';')[0] });
      href = URL.createObjectURL(blob);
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
