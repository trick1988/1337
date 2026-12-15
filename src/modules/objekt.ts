// Objekt zuerst wählen (Kontrollrundgänge, Wachbuch): Kunde bzw. Liegenschaft und auf Wunsch der Einsatzort, auch direkt aus den
// eigenen Aufträgen von heute. Die Wahl gilt in allen Modulen, die danach fragen, bis man wechselt oder die Schicht vorbei ist.
// Ohne React, mit tests/objekt.test.mjs geprüft.

/** Gewähltes Objekt: Kunde (c), Einsatzort (s, leer = ganzes Objekt), Auftrag, aus dem es gewählt wurde (job), Zeitpunkt der Wahl (at) */
export interface WorkObject { c: string; s: string; job: string | null; at: number }
/** null = noch nicht gewählt, 'alle' = alle Objekte anzeigen */
export type ObjectChoice = WorkObject | 'alle' | null;

/** So lange gilt eine Wahl (eine lange Schicht) */
export const OBJECT_HOURS = 14;
/** Speicher im Browser, pro Person */
export const objectKey = (pid: string) => `trick2-objekt-${pid}`;

/** Gespeicherte Wahl lesen; abgelaufen, aus der Zukunft oder ungültig = null */
export function readChoice(raw: string | null, now: number): ObjectChoice {
  let v: unknown;
  try { v = JSON.parse(raw ?? 'null'); } catch { return null; }
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const at = Number(o.at);
  if (!Number.isFinite(at) || now - at > OBJECT_HOURS * 36e5 || at > now + 60e3) return null;
  if (o.all === true) return 'alle';
  if (typeof o.c !== 'string' || !o.c) return null;
  return { c: o.c, s: typeof o.s === 'string' ? o.s : '', job: typeof o.job === 'string' && o.job ? o.job : null, at };
}

/** Wahl zum Speichern */
export const writeChoice = (v: Omit<WorkObject, 'at'> | 'alle', now: number) =>
  JSON.stringify(v === 'alle' ? { all: true, at: now } : { c: v.c, s: v.s, job: v.job, at: now });

/** Gehört ein Datensatz (Kunde, Einsatzort) zum gewählten Objekt? Ohne Einsatzort gehört er zum ganzen Objekt. */
export const inObject = (o: Pick<WorkObject, 'c' | 's'>, customer: string | null | undefined, site: string | null | undefined) =>
  !!customer && customer === o.c && (!o.s || !site || site === o.s);

/** «Kunde · Einsatzort» */
export function objectLabel(o: Pick<WorkObject, 'c' | 's'>, customers: { id: string; name: string }[], sites: { id: string; name: string }[]): string {
  const c = customers.find((x) => x.id === o.c)?.name ?? 'Objekt';
  const s = o.s ? sites.find((x) => x.id === o.s)?.name ?? '' : '';
  return [c, s].filter(Boolean).join(' · ');
}

interface JobLike { id: string; date: string; status: string; customer_id: string | null; assignee_id: string | null; team_ids?: string[] | null; start_time: string }
/** Eigene Aufträge des Tages mit Kunde (verantwortlich oder im Team), nicht abgesagt, nach Beginn */
export function myJobsToday<T extends JobLike>(jobs: T[], me: string, day: string): T[] {
  return jobs.filter((j) => j.date === day && j.status !== 'abgesagt' && !!j.customer_id && (j.assignee_id === me || (j.team_ids ?? []).includes(me)))
    .sort((a, b) => a.start_time.localeCompare(b.start_time));
}

const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss');
/** Suche im Objekt-Verzeichnis: Name, Adresse, Einsatzorte; alle Wörter müssen vorkommen */
export function searchObjects<C extends { id: string; name: string; street?: string | null; zip?: string | null; city?: string | null }>(
  list: C[], sites: { customer_id: string; name: string; street?: string | null; city?: string | null }[], q: string): C[] {
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  return list.filter((c) => {
    const text = fold([c.name, c.street, c.zip, c.city, ...sites.filter((s) => s.customer_id === c.id).flatMap((s) => [s.name, s.street, s.city])].filter(Boolean).join(' '));
    return words.every((w) => text.includes(w));
  });
}
