// Woher kommt eine Anfrage? Wird vom Anfrageformular (auch auf fremden Websites, siehe widget.ts) und von der App verwendet.
// Bewusst ohne Abhängigkeiten: Diese Datei wird für trick2.com/anfrage.js unverändert mit dem Formular ausgeliefert.

export type Source = 'google_ads' | 'google' | 'website' | 'facebook' | 'instagram' | 'verzeichnis' | 'empfehlung' | 'telefon' | 'kundenportal' | 'andere';

export const SOURCE_LABEL: Record<Source, string> = {
  google_ads: 'Google Ads', google: 'Google', website: 'Website', facebook: 'Facebook', instagram: 'Instagram',
  verzeichnis: 'local.ch / search.ch', empfehlung: 'Empfehlung', telefon: 'Telefon', kundenportal: 'Kundenportal', andere: 'Andere'
};
export const SOURCES = Object.keys(SOURCE_LABEL) as Source[];

/** Antworten auf «Wie sind Sie auf uns aufmerksam geworden?» (freiwillig) */
export const HEARD: [string, string][] = [
  ['google', 'Google-Suche'], ['empfehlung', 'Empfehlung'], ['facebook', 'Facebook / Instagram'],
  ['verzeichnis', 'local.ch / search.ch'], ['andere', 'Fahrzeug, Plakat, Zeitung, anderes']
];

/** Was eine Seite über die Herkunft verrät: Parameter der Adresse und die vorherige Seite */
export interface Touch { params: Record<string, string>; referrer: string }

/** Parameter, die für die Herkunft zählen (werden auch an den Link zum Formular weitergegeben) */
export const TRACK_PARAMS = ['quelle', 'gclid', 'gbraid', 'wbraid', 'msclkid', 'fbclid', 'utm_source', 'utm_medium', 'utm_campaign'];

const host = (url: string) => {
  try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; }
};
/** «https://www.muster.ch/kontakt» oder «muster.ch» → «muster.ch» */
export const siteHostOf = (s: string) => (s.trim() ? host(/^https?:\/\//i.test(s.trim()) ? s.trim() : 'https://' + s.trim()) : '');
const isGoogle = (h: string) => /(^|\.)google\.[a-z.]{2,6}$/.test(h);
const isFacebook = (h: string) => /(^|\.)(facebook\.com|fb\.com|fb\.me)$/.test(h);
const isInstagram = (h: string) => /(^|\.)instagram\.com$/.test(h);
const isDirectory = (h: string) => /(^|\.)(local\.ch|search\.ch)$/.test(h);
const isSearch = (h: string) => /(^|\.)(bing\.com|duckduckgo\.com|ecosia\.org|yahoo\.com|startpage\.com|qwant\.com|brave\.com)$/.test(h);
const PAID_MEDIUM = /^(cpc|ppc|paid|paidsearch|paid_search|paidsocial|paid_social|ads?|display|sem)$/i;
const clip = (s: string, n = 120) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

type Hit = { source: Source; detail: string } | null;

/** Bezahlte Werbung: Klick-Kennungen von Google und Microsoft, oder utm_medium=cpc */
function paid(t: Touch): Hit {
  const p = t.params, camp = p.utm_campaign ? ` · Kampagne «${clip(p.utm_campaign, 60)}»` : '';
  if (p.gclid || p.gbraid || p.wbraid) return { source: 'google_ads', detail: 'Klick auf eine Google-Anzeige' + camp };
  if (p.msclkid) return { source: 'andere', detail: 'Klick auf eine Bing-Anzeige' + camp };
  if (p.utm_medium && PAID_MEDIUM.test(p.utm_medium)) {
    const s = (p.utm_source ?? '').toLowerCase();
    if (/google|adwords/.test(s)) return { source: 'google_ads', detail: 'Google-Anzeige' + camp };
    if (/insta|^ig$/.test(s)) return { source: 'instagram', detail: 'Instagram-Anzeige' + camp };
    if (/facebook|^fb$|meta/.test(s)) return { source: 'facebook', detail: 'Facebook-Anzeige' + camp };
    if (/local|search\.ch/.test(s)) return { source: 'verzeichnis', detail: 'Anzeige auf ' + clip(s, 40) + camp };
    return { source: 'andere', detail: `Anzeige (${clip(s || p.utm_medium, 40)})` + camp };
  }
  return null;
}

/** Ohne Werbung: Facebook-Link, utm_source, vorherige Seite */
function organic(t: Touch, pageHost: string, siteHost = ''): Hit {
  const p = t.params, s = (p.utm_source ?? '').toLowerCase(), r = host(t.referrer);
  const camp = p.utm_campaign ? ` · Kampagne «${clip(p.utm_campaign, 60)}»` : '';
  if (p.fbclid) return /insta|^ig$/.test(s) || isInstagram(r) ? { source: 'instagram', detail: 'Link auf Instagram' + camp } : { source: 'facebook', detail: 'Link auf Facebook' + camp };
  if (s) {
    if (/google/.test(s)) return { source: 'google', detail: 'Google' + camp };
    if (/insta|^ig$/.test(s)) return { source: 'instagram', detail: 'Instagram' + camp };
    if (/facebook|^fb$|meta/.test(s)) return { source: 'facebook', detail: 'Facebook' + camp };
    if (/local|search\.ch/.test(s)) return { source: 'verzeichnis', detail: clip(s, 40) + camp };
    return { source: 'andere', detail: `Link «${clip(s, 40)}»` + camp };
  }
  if (!r || r === pageHost) return null;
  if (siteHost && (r === siteHost || r.endsWith('.' + siteHost))) return { source: 'website', detail: 'Link auf ' + siteHost };
  if (isGoogle(r)) return { source: 'google', detail: 'Google-Suche oder Google Maps' };
  if (isFacebook(r)) return { source: 'facebook', detail: 'Facebook' };
  if (isInstagram(r)) return { source: 'instagram', detail: 'Instagram' };
  if (isDirectory(r)) return { source: 'verzeichnis', detail: r };
  if (isSearch(r)) return { source: 'andere', detail: 'Suchmaschine ' + r };
  if (/(^|\.)trick2\.(com|ch)$|onrender\.com$/.test(r)) return null;
  return { source: 'andere', detail: 'Verweis von ' + clip(r, 60) };
}

export interface DetectInput {
  /** die Seite jetzt (bei eingebautem Formular: die Seite der Firmen-Website) */
  now: Touch;
  /** früherer Besuch auf der Firmen-Website (z. B. Klick auf eine Anzeige, dann zur Kontaktseite gewechselt) */
  stored?: Touch | null;
  /** Domain der Seite mit dem Formular */
  pageHost: string;
  /** Formular steckt in der Firmen-Website (statt eigener Link) */
  embedded: boolean;
  /** Antwort auf «Wie sind Sie auf uns aufmerksam geworden?» */
  heard?: string;
  /** Website der Firma (Einstellungen): Wer von dort auf den Link klickt, kommt von der Website */
  siteHost?: string;
}

/**
 * Quelle der Anfrage. Reihenfolge: Link mit «?quelle=…» › bezahlte Werbung (jetzt, dann früher) ›
 * Antwort der Kundin / des Kunden › Facebook-Link, utm_source, vorherige Seite (jetzt, dann früher) › Website › direkter Link.
 */
export function detectSource(d: DetectInput): { source: Source; detail: string } {
  const q = (d.now.params.quelle ?? '').toLowerCase();
  if ((SOURCES as string[]).includes(q) && q !== 'telefon') return { source: q as Source, detail: `Link für ${SOURCE_LABEL[q as Source]}` };
  const hit = paid(d.now) ?? (d.stored ? paid(d.stored) : null);
  if (hit) return hit;
  const heard = HEARD.find(([k]) => k === d.heard);
  if (heard) return { source: heard[0] as Source, detail: `Angabe im Formular: ${heard[1]}` };
  const site = siteHostOf(d.siteHost ?? '');
  const org = organic(d.now, d.pageHost, site) ?? (d.stored ? organic(d.stored, d.pageHost, site) : null);
  if (org) return org;
  if (d.embedded) return { source: 'website', detail: 'Formular auf ' + (d.pageHost || 'der Website') };
  return { source: 'andere', detail: 'Direkter Link zum Formular' };
}

/** Parameter einer Adresse, die für die Herkunft zählen */
export function trackParams(search: string): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    const sp = new URLSearchParams(search);
    for (const k of TRACK_PARAMS) { const v = sp.get(k); if (v) out[k] = v.slice(0, 200); }
  } catch { /* ungültige Adresse */ }
  return out;
}
/** Hat dieser Besuch etwas über die Herkunft verraten (für den Merker auf der Firmen-Website)? */
export const telling = (t: Touch, pageHost: string) => !!(paid(t) || organic(t, pageHost) || t.params.quelle);
