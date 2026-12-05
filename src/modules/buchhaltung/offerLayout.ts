// Offerte frei gestalten: Seiten mit Abschnitten (Titel, Text, Bilder, Preise) und dem Block «Positionen und Total».
// Gespeichert in invoices.layout (0012_offerte_gestalten.sql). Die Preise eines Abschnitts stehen als normale Positionen
// in invoices.lines (mit sec = Abschnitt): so stimmen Total, MWST, Liste, CSV und Provision ohne Sonderfälle.
import type { InvoiceLine, OfferImage, OfferLayout, OfferPage, OfferSection } from '../../lib/data';

/** Gleiche Grenzen wie die Prüfung in der Datenbank */
export const LIMITS = { pages: 20, sections: 60, images: 12, allImages: 60, title: 200, text: 5000 } as const;

export const newId = () => {
  const u = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36);
  return u.replace(/-/g, '').slice(0, 12);
};

/** Neue Gestaltung: eine Seite mit den Positionen (sieht aus wie bisher) */
export const defaultLayout = (): OfferLayout => ({ pages: [{ id: newId(), sections: [{ id: newId(), kind: 'total' }] }] });

/** Mindestens eine Seite, der Block «Positionen und Total» genau einmal (fehlt er, kommt er ans Ende) */
export function normLayout(l: OfferLayout | null | undefined): OfferLayout {
  const pages: OfferPage[] = (Array.isArray(l?.pages) ? l!.pages : []).map((p) => ({ id: p.id || newId(), sections: Array.isArray(p.sections) ? [...p.sections] : [] }));
  if (!pages.length) pages.push({ id: newId(), sections: [] });
  let seen = false;
  for (const p of pages) p.sections = p.sections.filter((s) => s.kind !== 'total' || (!seen && (seen = true)));
  if (!seen) pages[pages.length - 1].sections.push({ id: newId(), kind: 'total' });
  return { pages };
}

/** Wie bisher: eine Seite und darauf nur die Positionen */
export const isPlain = (l: OfferLayout | null | undefined) => !l || !Array.isArray(l.pages) || (l.pages.length <= 1 && (l.pages[0]?.sections ?? []).every((s) => s.kind === 'total'));

export const allSections = (l: OfferLayout) => l.pages.flatMap((p) => p.sections);
export const textSections = (l: OfferLayout) => allSections(l).filter((s) => s.kind === 'text');
export const layoutImages = (l: OfferLayout | null | undefined): string[] => (l ? allSections(l).flatMap((s) => (s.images ?? []).map((i) => i.path)) : []);
/** Bilder pro Zeile: gewählt, sonst eines gross und mehrere zu zweit */
export const colsOf = (s: OfferSection): 1 | 2 | 3 => s.cols ?? ((s.images?.length ?? 0) > 1 ? 2 : 1);
export const hasContent = (s: OfferSection, lines: InvoiceLine[]) => !!(s.title?.trim() || s.text?.trim() || s.images?.length || lines.some((l) => l.sec === s.id));

/** Wo steht der Abschnitt? */
export function findSection(l: OfferLayout, id: string): { page: number; index: number } | null {
  for (const [page, p] of l.pages.entries()) { const index = p.sections.findIndex((s) => s.id === id); if (index >= 0) return { page, index }; }
  return null;
}

/** Positionen in der Reihenfolge der Offerte: zuerst die Preise der Abschnitte (von oben nach unten), dann die übrigen */
export function orderedLines(lines: InvoiceLine[], l: OfferLayout | null | undefined): InvoiceLine[] {
  if (!l) return lines;
  const ids = textSections(l).map((s) => s.id), known = new Set(ids);
  return [...ids.flatMap((id) => lines.filter((x) => x.sec === id)), ...lines.filter((x) => !x.sec || !known.has(x.sec))];
}
/** Für die Rechnung aus der Offerte: alle Positionen in derselben Reihenfolge, ohne Bezug zu Abschnitten */
export const plainLines = (lines: InvoiceLine[], l: OfferLayout | null | undefined): InvoiceLine[] =>
  orderedLines(lines, l).map(({ sec: _sec, ...x }) => x); // eslint-disable-line @typescript-eslint/no-unused-vars

// ---------- Ändern (immer eine neue Gestaltung zurück, die alte bleibt unverändert) ----------
const clone = (l: OfferLayout): OfferLayout => ({ pages: l.pages.map((p) => ({ ...p, sections: [...p.sections] })) });

export function addPage(l: OfferLayout): OfferLayout {
  if (l.pages.length >= LIMITS.pages) return l;
  const n = clone(l); n.pages.push({ id: newId(), sections: [] }); return n;
}

/** Seite entfernen: ihre Abschnitte fallen weg, der Block «Positionen und Total» rückt auf die Nachbarseite */
export function removePage(l: OfferLayout, i: number): { layout: OfferLayout; removed: OfferSection[] } {
  if (l.pages.length <= 1 || !l.pages[i]) return { layout: l, removed: [] };
  const n = clone(l);
  const [gone] = n.pages.splice(i, 1);
  const total = gone.sections.find((s) => s.kind === 'total');
  if (total) { const to = n.pages[Math.max(0, i - 1)]; if (i === 0) to.sections.unshift(total); else to.sections.push(total); }
  return { layout: n, removed: gone.sections.filter((s) => s.kind !== 'total') };
}

/** Neuer Abschnitt am Ende der Seite, aber vor «Positionen und Total», wenn dieser Block zuunterst steht */
export function addSection(l: OfferLayout, page: number, s: Partial<OfferSection> = {}): { layout: OfferLayout; id: string } {
  const n = clone(l), p = n.pages[page];
  if (!p || allSections(l).length >= LIMITS.sections) return { layout: l, id: '' };
  const sec: OfferSection = { title: '', text: '', images: [], ...s, id: newId(), kind: 'text' };
  const last = p.sections[p.sections.length - 1];
  if (last?.kind === 'total') p.sections.splice(p.sections.length - 1, 0, sec); else p.sections.push(sec);
  return { layout: n, id: sec.id };
}

export function patchSection(l: OfferLayout, id: string, patch: (s: OfferSection) => Partial<OfferSection>): OfferLayout {
  if (!findSection(l, id)) return l;
  return { pages: l.pages.map((p) => ({ ...p, sections: p.sections.map((s) => (s.id === id ? { ...s, ...patch(s), id: s.id, kind: s.kind } : s)) })) };
}

export function removeSection(l: OfferLayout, id: string): { layout: OfferLayout; removed: OfferSection | null } {
  const at = findSection(l, id);
  if (!at || l.pages[at.page].sections[at.index].kind === 'total') return { layout: l, removed: null };
  const n = clone(l);
  const [removed] = n.pages[at.page].sections.splice(at.index, 1);
  return { layout: n, removed };
}

/** Kann der Abschnitt nach oben (-1) bzw. unten (1)? Über den Seitenrand hinweg geht es auf die Nachbarseite. */
export function canMove(l: OfferLayout, id: string, dir: -1 | 1) {
  const at = findSection(l, id);
  if (!at) return false;
  return dir < 0 ? at.index > 0 || at.page > 0 : at.index < l.pages[at.page].sections.length - 1 || at.page < l.pages.length - 1;
}
export function moveSection(l: OfferLayout, id: string, dir: -1 | 1): OfferLayout {
  const at = findSection(l, id);
  if (!at || !canMove(l, id, dir)) return l;
  const n = clone(l), list = n.pages[at.page].sections;
  const j = at.index + dir;
  if (j >= 0 && j < list.length) { [list[at.index], list[j]] = [list[j], list[at.index]]; return n; }
  const [s] = list.splice(at.index, 1);
  if (dir < 0) n.pages[at.page - 1].sections.push(s); else n.pages[at.page + 1].sections.unshift(s);
  return n;
}

/** Zum Speichern: null, wenn die Offerte aussieht wie bisher; sonst Texte ohne Leerraum am Rand und ohne leere Felder */
export function storedLayout(l: OfferLayout | null | undefined): OfferLayout | null {
  if (isPlain(l)) return null;
  const n = normLayout(l);
  return {
    pages: n.pages.map((p) => ({
      id: p.id,
      sections: p.sections.map((s): OfferSection => s.kind === 'total' ? { id: s.id, kind: 'total' } : {
        id: s.id, kind: 'text',
        ...(s.title?.trim() ? { title: s.title.trim() } : {}),
        ...(s.text?.trim() ? { text: s.text.replace(/\s+$/, '').replace(/^\s*\n/, '') } : {}),
        ...(s.images?.length ? { images: s.images.map((i): OfferImage => ({ path: i.path, w: Math.round(i.w), h: Math.round(i.h) })) } : {}),
        ...(s.cols ? { cols: s.cols } : {})
      })
    }))
  };
}

/** Bilder auf neue Dateien umschreiben (Kopie einer Offerte) */
export const remapImages = (l: OfferLayout, map: Map<string, string>): OfferLayout =>
  ({ pages: l.pages.map((p) => ({ ...p, sections: p.sections.map((s) => (s.images?.length ? { ...s, images: s.images.filter((i) => map.has(i.path)).map((i) => ({ ...i, path: map.get(i.path)! })) } : s)) })) });

/** Prüfung vor dem Speichern (Meldung) – wie in der Datenbank, aber mit Hinweis, wo es klemmt */
export function layoutProblem(l: OfferLayout | null | undefined, lines: InvoiceLine[]): string | null {
  if (!l) return null;
  if (l.pages.length > LIMITS.pages) return `Höchstens ${LIMITS.pages} Seiten.`;
  const secs = textSections(l);
  if (secs.length > LIMITS.sections) return `Höchstens ${LIMITS.sections} Abschnitte.`;
  if (layoutImages(l).length > LIMITS.allImages) return `Höchstens ${LIMITS.allImages} Bilder pro Offerte.`;
  for (const [k, s] of secs.entries()) {
    const name = s.title?.trim() ? `Abschnitt «${s.title.trim()}»` : `Abschnitt ${k + 1}`;
    if ((s.title ?? '').length > LIMITS.title) return `${name}: Der Titel ist zu lang (höchstens ${LIMITS.title} Zeichen).`;
    if ((s.text ?? '').length > LIMITS.text) return `${name}: Der Text ist zu lang (höchstens ${LIMITS.text} Zeichen).`;
    if ((s.images?.length ?? 0) > LIMITS.images) return `${name}: Höchstens ${LIMITS.images} Bilder.`;
    const own = lines.filter((x) => x.sec === s.id);
    if (own.some((x) => !x.text.trim() && Number(x.price) !== 0)) return `${name}: Bitte jedem Preis eine Beschreibung geben.`;
    if (own.some((x) => x.text.trim() && (String(x.qty) === '' || !Number.isFinite(Number(x.qty)) || !Number.isFinite(Number(x.price))))) return `${name}: Bitte Mengen und Preise prüfen.`;
  }
  return null;
}
