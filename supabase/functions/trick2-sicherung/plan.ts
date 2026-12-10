// Trick2 · Reine Hilfen der Sicherung (ohne Importe, auch für tests/sicherung.test.mjs)

/** Datenbank-Stände: 30 Tage alle, danach der erste jedes Monats für 12 Monate */
export const KEEP_DB_DAYS = 30;
export const KEEP_MONTHS = 12;
/** Gelöschte oder ersetzte Dateien bleiben 90 Tage in der Sicherung */
export const KEEP_FILE_DAYS = 90;
/** Einträge im Verlauf ohne Datenbank-Stand: 400 Tage */
export const KEEP_RUN_DAYS = 400;

/** Datei im Speicher «files», wie backup_storage_list() sie liefert */
export interface SrcFile { p: string; e: string; s: number; m: string | null }
export interface RunRow { id: number; started_at: string; ok: boolean | null; db_path: string | null }

const DAY = 864e5;

/** Datum und Uhrzeit in Zürich, z. B. { date: '2026-12-10', time: '02:20' } */
export function zurich(d: Date): { date: string; time: string } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

/** Ort eines Datenbank-Stands, z. B. datenbank/2026/2026-12-10_0220.json.gz */
export function snapshotPath(d: Date): string {
  const z = zurich(d);
  return `datenbank/${z.date.slice(0, 4)}/${z.date}_${z.time.replace(':', '')}.json.gz`;
}

/** Ort der Kopie einer Datei: pro Stand (Prüfsumme) ein eigener Ordner, Pfad und Dateiname bleiben */
export function backupPath(path: string, etag: string): string {
  const e = etag.replace(/[^0-9a-zA-Z]/g, '').slice(0, 16) || 'x';
  return `dateien/${e}/${path}`;
}

export const fileKey = (path: string, etag: string) => path + '\n' + etag;

/** Was dieser Lauf kopiert: neue oder geänderte Dateien, höchstens maxFiles und maxBytes (mindestens eine Datei) */
export function pickTodo(src: SrcFile[], have: Set<string>, maxFiles: number, maxBytes: number): { todo: SrcFile[]; pending: number } {
  const missing = src.filter((f) => !have.has(fileKey(f.p, f.e)));
  const todo: SrcFile[] = [];
  let bytes = 0;
  for (const f of missing) {
    if (todo.length >= maxFiles || (todo.length > 0 && bytes + (f.s || 0) > maxBytes)) break;
    todo.push(f);
    bytes += f.s || 0;
  }
  return { todo, pending: missing.length - todo.length };
}

/** Anzahl Zeilen vorne aus der Antwort von backup_table_json lesen, ohne das ganze JSON zu verarbeiten */
export function countOf(json: string): number {
  const m = /^\s*\{\s*"n"\s*:\s*(\d+)/.exec(json.slice(0, 80));
  return m ? Number(m[1]) : 0;
}

/** Datenbank-Stände, die wegfallen: älter als 30 Tage, ausser dem ersten erfolgreichen jedes Monats (12 Monate) */
export function expiredSnapshots(runs: RunRow[], now: Date): RunRow[] {
  const ok = runs.filter((r) => r.db_path && r.ok).sort((a, b) => a.started_at.localeCompare(b.started_at));
  const firstOfMonth = new Set<number>();
  const seen = new Set<string>();
  for (const r of ok) {
    const m = zurich(new Date(r.started_at)).date.slice(0, 7);
    if (!seen.has(m)) { seen.add(m); firstOfMonth.add(r.id); }
  }
  const monthCut = new Date(now.getTime());
  monthCut.setUTCMonth(monthCut.getUTCMonth() - KEEP_MONTHS);
  return runs.filter((r) => {
    if (!r.db_path) return false;
    const t = new Date(r.started_at).getTime();
    if (now.getTime() - t <= KEEP_DB_DAYS * DAY) return false;
    if (r.ok && firstOfMonth.has(r.id) && t >= monthCut.getTime()) return false;
    return true;
  });
}

/** Firmen-ID aus dem Pfad (erster Ordner), sonst null */
export function companyOfPath(p: string): string | null {
  const s = p.split('/')[0] ?? '';
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s) ? s : null;
}
