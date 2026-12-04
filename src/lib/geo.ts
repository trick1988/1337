// Adressen → Koordinaten für die Tageskarte.
// Quelle: amtliche Adresssuche des Bundes (api3.geo.admin.ch), kostenlos, ohne Schlüssel.
// Ergebnisse werden im Browser gemerkt, damit dieselbe Adresse nur einmal gesucht wird.

export interface GeoPoint { lat: number; lng: number; /** Adresse nicht genau gefunden: Punkt in der Strasse oder Ortsmitte */ approx: boolean }
export interface Place { street?: string | null; zip?: string | null; city?: string | null }

const API = 'https://api3.geo.admin.ch/rest/services/api/SearchServer';
const KEY = 'trick2-geo-v1';
const RETRY_MISS = 24 * 3600e3;   // nicht gefundene Adressen nach einem Tag erneut suchen

/** «Tössfeldstrasse 30, 8406 Winterthur» → Strasse, PLZ, Ort */
export function parsePlace(s: string): Place {
  const parts = s.split(',').map((x) => x.trim()).filter(Boolean);
  const last = parts[parts.length - 1] ?? '';
  const m = /^(\d{4})\s+(.+)$/.exec(last);
  if (m) return { street: parts.slice(0, -1).join(', ') || null, zip: m[1], city: m[2] };
  return { street: parts[0] ?? null, zip: null, city: parts[1] ?? null };
}
export const placeKey = (p: Place) => [p.street, p.zip, p.city].map((x) => String(x ?? '').trim().toLowerCase().replace(/\s+/g, ' ')).join('|');

// Strassennamen vergleichbar machen: «Hauptstr. 3a» = «hauptstrasse3a»
const normStreet = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss')
  .replace(/str\.?(?=\s|\d|$)/g, 'strasse').replace(/[^a-z0-9]/g, '');
const splitNo = (s: string) => { const m = /^(.*?)(\d+\s*[a-z]?)?$/i.exec(s.trim()); return { name: normStreet(m?.[1] ?? s), no: (m?.[2] ?? '').replace(/\s/g, '').toLowerCase() }; };

interface Hit { attrs: { label: string; lat: number; lon: number; origin: string } }
async function search(text: string, origins: string): Promise<Hit[]> {
  const q = new URLSearchParams({ searchText: text, type: 'locations', origins, limit: '5', sr: '4326' });
  const r = await fetch(`${API}?${q}`);
  if (!r.ok) throw new Error('Adresssuche nicht erreichbar');
  return ((await r.json()) as { results?: Hit[] }).results ?? [];
}
const labelStreet = (h: Hit) => h.attrs.label.split('<b>')[0].replace(/<[^>]+>/g, '').trim();
const labelText = (h: Hit) => h.attrs.label.replace(/<[^>]+>/g, ' ');
const pt = (h: Hit, approx: boolean): GeoPoint => ({ lat: h.attrs.lat, lng: h.attrs.lon, approx });

/** Sucht eine Schweizer Adresse. Nur ein Treffer in derselben Strasse zählt, sonst die Ortsmitte (ungefähr). */
export async function geocodeSwiss(p: Place): Promise<GeoPoint | null> {
  const street = (p.street ?? '').trim(), zip = (p.zip ?? '').trim(), city = (p.city ?? '').trim();
  if (!street && !zip && !city) return null;
  if (street) {
    const want = splitNo(street);
    const hits = (await search([street, zip, city].filter(Boolean).join(' '), 'address'))
      .filter((h) => zip ? labelText(h).includes(zip) : !city || labelText(h).toLowerCase().includes(city.toLowerCase()));
    const same = hits.filter((h) => splitNo(labelStreet(h)).name === want.name);
    const exact = same.find((h) => splitNo(labelStreet(h)).no === want.no);
    if (exact) return pt(exact, !want.no);
    if (same[0]) return pt(same[0], true);   // richtige Strasse, andere Hausnummer
  }
  // Ortsmitte: zuerst die PLZ, sonst die Gemeinde
  if (zip) { const z = (await search(`${zip} ${city}`.trim(), 'zipcode')).find((h) => labelText(h).includes(zip)); if (z) return pt(z, true); }
  if (city) { const g = (await search(city, 'gg25'))[0]; if (g) return pt(g, true); }
  return null;
}

type Cache = Record<string, GeoPoint | { miss: number }>;
const readCache = (): Cache => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') as Cache; } catch { return {}; } };
const writeCache = (c: Cache) => { try { localStorage.setItem(KEY, JSON.stringify(c)); } catch { /* voll oder privat: nur im Speicher */ } };

let queue: Promise<unknown> = Promise.resolve();
/** Mit Zwischenspeicher; Anfragen nacheinander, um den Dienst zu schonen */
export function cachedGeocode(p: Place, lookup: (p: Place) => Promise<GeoPoint | null>): Promise<GeoPoint | null> {
  const k = placeKey(p);
  const hit = readCache()[k];
  if (hit && 'lat' in hit) return Promise.resolve(hit);
  if (hit && 'miss' in hit && Date.now() - hit.miss < RETRY_MISS) return Promise.resolve(null);
  const run = queue.then(async () => {
    const again = readCache()[k];
    if (again && 'lat' in again) return again;
    try {
      const g = await lookup(p);
      const c = readCache(); c[k] = g ?? { miss: Date.now() }; writeCache(c);
      return g;
    } catch { return null; }   // offline oder Dienst gestört: später erneut versuchen
  });
  queue = run.catch(() => undefined);
  return run;
}
