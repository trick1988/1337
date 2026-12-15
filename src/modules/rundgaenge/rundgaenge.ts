// Kontrollrundgänge: reine Hilfsfunktionen (ohne React), auch für die Tests und das PDF.
import type { PatrolRun, PatrolScan, PlanPoint, ScanMethod } from '../../lib/data';

/** Zeichen der Codes (wie patrol_new_code in 0036_rundgaenge.sql): ohne I, O, 0 und 1 */
const CODE_RE = /^[A-HJ-NP-Z2-9]{10}$/;

/** Code für das Etikett: ABCDE-FGHIJ */
export const fmtCode = (c: string) => (c.length === 10 ? `${c.slice(0, 5)}-${c.slice(5)}` : c);

/** Adresse im QR-Code: öffnet Trick2 direkt beim Kontrollpunkt (auch mit der normalen Handykamera) */
export function codeUrl(base: string, code: string) {
  const b = base.replace(/[#?].*$/, '');
  return `${/\.html?$/.test(b) || b.endsWith('/') ? b : b + '/'}#/k/${code}`;
}

/** Code aus dem Inhalt eines QR-Codes oder aus der Eingabe lesen (Adresse, «abcde-fghij», mit Leerzeichen) */
export function readCode(text: string): string | null {
  const t = text.trim();
  const m = t.match(/#\/k\/([A-Za-z0-9-]+)/) ?? t.match(/[?&]code=([A-Za-z0-9-]+)/);
  const raw = (m ? m[1] : t).toUpperCase().replace(/[^A-Z0-9]/g, '');
  return CODE_RE.test(raw) ? raw : null;
}

export const METHOD_LABEL: Record<ScanMethod, string> = { qr: 'QR-Code', code: 'Code eingetippt', manuell: 'Manuell bestätigt' };

/** Uhrzeit (Schweizer Zeit) */
export const hm = (iso: string) => new Date(iso).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zurich' });
/** Datum (Schweizer Zeit) */
export const dmyOf = (iso: string) => new Date(iso).toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Zurich' });
/** Tag im Format JJJJ-MM-TT (Schweizer Zeit), für Filter */
export const dayOf = (iso: string) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' });

/** Dauer: «12 Min.», «1 Std. 05 Min.» */
export function dur(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 60) return `${m} Min.`;
  return `${Math.floor(m / 60)} Std. ${String(m % 60).padStart(2, '0')} Min.`;
}

export interface RunRow { point: PlanPoint; n: number; scan: PatrolScan | null }
export interface RunStats {
  rows: RunRow[]; done: number; total: number; open: RunRow[]; defects: number; manual: number;
  /** Dauer in ms (laufend: bis jetzt) */
  ms: number; overTime: boolean;
  /** Bei fester Reihenfolge: der nächste offene Punkt */
  next: RunRow | null;
}

/** Punkte des Rundgangs mit ihren Scans, Zähler und Dauer */
export function runStats(run: PatrolRun, scans: PatrolScan[], now = Date.now()): RunStats {
  const mine = scans.filter((s) => s.run_id === run.id);
  const byCp = new Map(mine.filter((s) => s.checkpoint_id).map((s) => [s.checkpoint_id!, s]));
  // Scans gelöschter Kontrollpunkte (checkpoint_id leer) über den Namen zuordnen
  const orphans = mine.filter((s) => !s.checkpoint_id);
  const rows: RunRow[] = (run.plan ?? []).map((point, i) => {
    let scan = byCp.get(point.id) ?? null;
    if (!scan) {
      const k = orphans.findIndex((s) => s.cp_name === point.name);
      if (k >= 0) scan = orphans.splice(k, 1)[0];
    }
    return { point, n: i + 1, scan };
  });
  const open = rows.filter((r) => !r.scan);
  const end = run.finished_at ? Date.parse(run.finished_at) : now;
  const ms = end - Date.parse(run.started_at);
  return {
    rows, done: rows.length - open.length, total: rows.length, open,
    defects: rows.filter((r) => r.scan?.result === 'mangel').length,
    manual: rows.filter((r) => r.scan?.method === 'manuell').length,
    ms, overTime: !!run.minutes && ms > run.minutes * 60000,
    next: run.in_order ? open[0] ?? null : null
  };
}

export const STATUS_LABEL: Record<PatrolRun['status'], string> = { laeuft: 'Läuft', abgeschlossen: 'Abgeschlossen', abgebrochen: 'Abgebrochen' };

/** Kurzer Text zum Ergebnis: «8 von 8 Punkten · 1 Mangel» */
export function summary(s: Pick<RunStats, 'done' | 'total' | 'defects'>): string {
  return [`${s.done} von ${s.total} ${s.total === 1 ? 'Punkt' : 'Punkten'}`, s.defects ? `${s.defects} ${s.defects === 1 ? 'Mangel' : 'Mängel'}` : '']
    .filter(Boolean).join(' · ');
}
