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
    return { data, fmt: /^data:image\/png/.test(data) ? 'PNG' : 'JPEG', ...size };
  } catch { return null; }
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
