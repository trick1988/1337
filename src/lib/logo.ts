// Firmenlogo für PDFs (Rechnung, Offerte, Zahlungserinnerung, Rapport)
import { backend } from './backend';
import type { CompanySettings } from './data';

export interface Logo { data: string; fmt: 'PNG' | 'JPEG'; w: number; h: number }

/** Logo als Data-URL mit Grösse. null ohne Logo oder wenn es nicht lädt: das PDF entsteht dann ohne Logo. */
export async function loadLogo(path?: string | null): Promise<Logo | null> {
  if (!path) return null;
  try {
    const blob = await (await fetch(await backend.fileUrl(path))).blob();
    const data = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
    const size = await new Promise<{ w: number; h: number }>((res, rej) => { const i = new Image(); i.onload = () => res({ w: i.naturalWidth, h: i.naturalHeight }); i.onerror = rej; i.src = data; });
    if (!size.w || !size.h) return null;
    return (await trimLogo(data).catch(() => null)) ?? { data, fmt: /^data:image\/png/.test(data) ? 'PNG' : 'JPEG', ...size };
  } catch { return null; }
}

/**
 * Weissen oder durchsichtigen Rand um das Logo wegschneiden, damit es im PDF so gross wie möglich erscheint.
 * Hintergrund = Farbe der Ecke oben links (auch leicht grau), durchsichtig oder fast weiss. null, wenn nichts wegzuschneiden ist.
 */
export async function trimLogo(src: string): Promise<Logo | null> {
  const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
  const k = Math.min(1, 1200 / Math.max(img.naturalWidth, img.naturalHeight));
  const W = Math.max(1, Math.round(img.naturalWidth * k)), H = Math.max(1, Math.round(img.naturalHeight * k));
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, W, H);
  const px = ctx.getImageData(0, 0, W, H).data;
  const [br, bg, bb, ba] = [px[0], px[1], px[2], px[3]];
  const back = (i: number) => {
    const a = px[i + 3];
    if (a < 24) return true;
    if (px[i] > 246 && px[i + 1] > 246 && px[i + 2] > 246) return true;
    return ba > 200 && Math.abs(px[i] - br) + Math.abs(px[i + 1] - bg) + Math.abs(px[i + 2] - bb) < 30;
  };
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (back((y * W + x) * 4)) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (x1 < 0) return null;
  const pad = Math.round(Math.max(x1 - x0, y1 - y0) * 0.03);
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(W - 1, x1 + pad); y1 = Math.min(H - 1, y1 + pad);
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  if (w * h > W * H * 0.92) return null;
  const out = document.createElement('canvas'); out.width = w; out.height = h;
  const o = out.getContext('2d')!;
  const opaque = ba > 250;
  if (opaque) { o.fillStyle = `rgb(${br},${bg},${bb})`; o.fillRect(0, 0, w, h); }
  o.drawImage(c, x0, y0, w, h, 0, 0, w, h);
  return opaque ? { data: out.toDataURL('image/jpeg', 0.92), fmt: 'JPEG', w, h } : { data: out.toDataURL('image/png'), fmt: 'PNG', w, h };
}

/** Logo der eigenen Firma (aus den Einstellungen, lesbar für alle der Firma) */
export async function companyLogo(): Promise<Logo | null> {
  const cs = await backend.list<CompanySettings>('company_settings').catch(() => [] as CompanySettings[]);
  return loadLogo(cs[0]?.logo_path);
}

/** Grösse in mm innerhalb eines Rahmens, das Seitenverhältnis bleibt */
export function fitLogo(l: Logo, maxW: number, maxH: number) {
  const k = Math.min(maxW / l.w, maxH / l.h);
  return { w: l.w * k, h: l.h * k };
}
