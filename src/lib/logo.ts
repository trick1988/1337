// Firmenlogo für PDFs (Rechnung, Offerte, Zahlungserinnerung, Lohnabrechnung, Rapport, Monitoringplan)
import type { jsPDF as JsPDF } from 'jspdf';
import { backend } from './backend';
import type { CompanySettings } from './data';

/** src: Pixel des eigentlichen Logos in der gespeicherten Datei (ohne weggeschnittenen Rand), bevor es für das PDF umgerechnet wird */
export interface Logo { data: string; fmt: 'PNG' | 'JPEG'; w: number; h: number; src?: { w: number; h: number } }

/** Längste Seite des Logos im PDF (Pixel): bei 62 mm Breite rund 650 dpi, scharf auch im Druck */
const OUT_MAX = 1600;
/** Kleine Logos werden weich auf mindestens so viele Pixel gerechnet, damit sie im PDF nicht pixelig wirken */
const OUT_MIN = 1000;
/** Grösser als das (Data-URL-Zeichen) wird ein undurchsichtiges Logo als JPEG abgelegt, damit das PDF klein bleibt */
const PNG_LIMIT = 450_000;

/** Einheitliche Logogrösse in allen PDFs (mm): gleiche Fläche, egal ob das Logo breit, hoch oder quadratisch ist */
export const LOGO_BOX = { area: 900, maxW: 62, maxH: 24 };

const loadImg = (src: string) => new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });

/** Logo als Data-URL mit Grösse. null ohne Logo oder wenn es nicht lädt: das PDF entsteht dann ohne Logo. */
export async function loadLogo(path?: string | null): Promise<Logo | null> {
  if (!path) return null;
  try {
    // Über einen Blob laden: so bleibt die Zeichenfläche auch bei Dateien vom Server lesbar
    const blob = await (await fetch(await backend.fileUrl(path))).blob();
    const url = URL.createObjectURL(blob);
    try { return await renderLogo(url); } finally { URL.revokeObjectURL(url); }
  } catch { return null; }
}

/**
 * Logo für das PDF aufbereiten: weissen oder durchsichtigen Rand wegschneiden (in voller Auflösung, damit nichts unscharf wird),
 * auf 1000–1600 Pixel rechnen und als PNG ablegen (Transparenz bleibt). Auch SVG wird so zu einem scharfen Bild.
 * Hintergrund = Farbe der Ecke oben links (auch leicht grau), durchsichtig oder fast weiss.
 */
export async function renderLogo(src: string): Promise<Logo | null> {
  const img = await loadImg(src);
  const W0 = img.naturalWidth, H0 = img.naturalHeight;
  if (!W0 || !H0) return null;
  // Rand auf einer verkleinerten Kopie suchen (schnell), dann im Original zuschneiden
  const k = Math.min(1, 1200 / Math.max(W0, H0));
  const W = Math.max(1, Math.round(W0 * k)), H = Math.max(1, Math.round(H0 * k));
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, W, H);
  const px = ctx.getImageData(0, 0, W, H).data;
  const [br, bg, bb, ba] = [px[0], px[1], px[2], px[3]];
  const back = (i: number) => {
    if (px[i + 3] < 24) return true;
    if (px[i] > 246 && px[i + 1] > 246 && px[i + 2] > 246) return true;
    return ba > 200 && Math.abs(px[i] - br) + Math.abs(px[i + 1] - bg) + Math.abs(px[i + 2] - bb) < 30;
  };
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (back((y * W + x) * 4)) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  let sx = 0, sy = 0, sw = W0, sh = H0;
  if (x1 >= 0) {
    const pad = Math.round(Math.max(x1 - x0, y1 - y0) * 0.03);
    x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(W - 1, x1 + pad); y1 = Math.min(H - 1, y1 + pad);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) <= W * H * 0.92) {
      sx = Math.max(0, Math.floor(x0 / k)); sy = Math.max(0, Math.floor(y0 / k));
      sw = Math.min(W0, Math.ceil((x1 + 1) / k)) - sx; sh = Math.min(H0, Math.ceil((y1 + 1) / k)) - sy;
    }
  }
  const long = Math.max(sw, sh);
  const s = long > OUT_MAX ? OUT_MAX / long : long < OUT_MIN ? Math.min(4, OUT_MIN / long) : 1;
  const w = Math.max(1, Math.round(sw * s)), h = Math.max(1, Math.round(sh * s));
  const out = document.createElement('canvas'); out.width = w; out.height = h;
  const o = out.getContext('2d')!;
  o.imageSmoothingEnabled = true; o.imageSmoothingQuality = 'high';
  const opaque = ba > 250;
  if (opaque) { o.fillStyle = `rgb(${br},${bg},${bb})`; o.fillRect(0, 0, w, h); }
  o.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
  const png = out.toDataURL('image/png');
  const content = { w: sw, h: sh };
  if (png.length <= PNG_LIMIT) return { data: png, fmt: 'PNG', w, h, src: content };
  // Foto als Logo: JPEG in hoher Qualität (auf weissem Grund, falls durchsichtig)
  if (!opaque) { o.globalCompositeOperation = 'destination-over'; o.fillStyle = '#fff'; o.fillRect(0, 0, w, h); }
  return { data: out.toDataURL('image/jpeg', 0.92), fmt: 'JPEG', w, h, src: content };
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

/**
 * Einheitsgrösse in mm: jedes Logo bekommt etwa dieselbe Fläche (900 mm²), höchstens 62 mm breit und 24 mm hoch.
 * Ein breites Logo (3:1) wird so etwa 52 × 17 mm, ein quadratisches 24 × 24 mm. scale verkleinert alles (z. B. Monitoringplan).
 */
export function logoSize(l: Logo, scale = 1) {
  const a = l.w / l.h, mw = LOGO_BOX.maxW * scale, mh = LOGO_BOX.maxH * scale;
  let h = Math.sqrt((LOGO_BOX.area * scale * scale) / a), w = h * a;
  if (h > mh) { h = mh; w = h * a; }
  if (w > mw) { w = mw; h = w / a; }
  return { w, h };
}

/** Auflösung des Logos im PDF (dpi) bei Einheitsgrösse: unter 200 dpi wirkt es im Druck unscharf */
export function logoDpi(w: number, h: number) {
  return w / (logoSize({ data: '', fmt: 'PNG', w, h }).w / 25.4);
}

/** Logo oben links zeichnen (Einheitsgrösse), gibt die Grösse in mm zurück */
export function drawLogo(doc: JsPDF, l: Logo, x: number, y: number, scale = 1) {
  const s = logoSize(l, scale);
  doc.addImage(l.data, l.fmt, x, y, s.w, s.h);
  return s;
}
