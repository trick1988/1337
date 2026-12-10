// Trick2 · Anzeige der Sicherung (0029_sicherung.sql), ohne Laufzeit-Importe (auch für tests/sicherung.test.mjs)
import type { BackupBundle, BackupRun } from './types';

/** Läuft ein Lauf länger als 15 Minuten, hat der Server ihn abgebrochen */
export const STALE_MS = 15 * 60e3;
/** Ohne erfolgreiche Sicherung seit 36 Stunden gibt es eine Warnung */
export const WARN_MS = 36 * 3600e3;

export type RunState = 'ok' | 'fehler' | 'laeuft' | 'abgebrochen';
export function runState(r: BackupRun, now: number): RunState {
  if (!r.finished_at) return now - new Date(r.started_at).getTime() > STALE_MS ? 'abgebrochen' : 'laeuft';
  return r.ok ? 'ok' : 'fehler';
}

export interface BackupStatus {
  state: 'ok' | 'warnung' | 'fehler' | 'laeuft' | 'keine';
  /** letzte erfolgreiche Sicherung */
  lastOk: BackupRun | null;
  /** neuester Lauf */
  latest: BackupRun | null;
}
/** Gesamtstand: läuft · Fehler (neuester Lauf misslungen) · Warnung (seit 36 h keine erfolgreiche) · ok · keine */
export function backupStatus(runs: BackupRun[], now: number): BackupStatus {
  const sorted = [...runs].sort((a, b) => b.started_at.localeCompare(a.started_at));
  const latest = sorted[0] ?? null;
  const lastOk = sorted.find((r) => r.finished_at && r.ok) ?? null;
  if (!latest) return { state: 'keine', lastOk, latest };
  const st = runState(latest, now);
  if (st === 'laeuft') return { state: 'laeuft', lastOk, latest };
  if (st !== 'ok') return { state: 'fehler', lastOk, latest };
  const age = now - new Date(lastOk!.finished_at!).getTime();
  return { state: age > WARN_MS ? 'warnung' : 'ok', lastOk, latest };
}

/** 850 B · 12 KB · 6.4 MB · 1.2 GB */
export function fmtBytes(n: number | null | undefined): string {
  const v = Number(n) || 0;
  if (v < 1024) return `${v} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let x = v / 1024, i = 0;
  while (x >= 1024 && i < units.length - 1) { x /= 1024; i++; }
  return `${x >= 100 || i === 0 ? Math.round(x) : x.toFixed(1)} ${units[i]}`;
}

/** Dateiname ohne Ordner und ohne die ID vorne, die beim Hochladen dazukommt («<uuid>-plan.jpg» → «plan.jpg») */
export function fileLabel(path: string): string {
  const name = path.split('/').pop() ?? path;
  return name.replace(/^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|n\d+[0-9a-z]{4})-(?=.)/i, '');
}

/** Firmen-ID aus dem Pfad (erster Ordner) */
export const companyOfPath = (path: string) => path.split('/')[0] ?? '';

// ---------- «Alles herunterladen»: eine ZIP-Datei mit Datenbank-Stand und allen Dateien (wird im Browser gepackt) ----------

/** «trick2-sicherung-2026-12-10_0220.json.gz» → «trick2-alles-2026-12-10_0220.zip» */
export function bundleName(dbName: string): string {
  const m = /(\d{4}-\d{2}-\d{2}_\d{4})/.exec(dbName);
  return `trick2-alles-${m ? m[1] : 'stand'}.zip`;
}

/** Ort einer Datei in der ZIP: «dateien/» und der Pfad wie im Speicher «files», ohne «..» und leere Teile */
export function bundlePath(path: string): string {
  return 'dateien/' + path.replace(/\\/g, '_').split('/').filter((x) => x && x !== '.' && x !== '..').join('/');
}

const whenCH = (d: Date) => new Intl.DateTimeFormat('de-CH', { timeZone: 'Europe/Zurich', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  .format(d) + ' Uhr';

export interface BundleInfo {
  at: string; created: Date; dbName: string;
  /** enthaltene Dateien */
  files: { path: string; size: number }[];
  /** Dateien, die sich nicht laden liessen */
  missing: string[];
  companies: { id: string; name: string }[];
}

/** Text der Datei LIESMICH.txt (Zeilenenden für Windows, mit BOM für ältere Editoren) */
export function bundleReadme(o: BundleInfo): string {
  const bytes = o.files.reduce((a, f) => a + (f.size || 0), 0);
  const nameOf = (id: string) => o.companies.find((c) => c.id === id)?.name ?? 'Firma nicht mehr vorhanden';
  const folders = [...new Set(o.files.map((f) => companyOfPath(f.path)).filter(Boolean))]
    .map((id) => ({ id, name: nameOf(id) })).sort((a, b) => a.name.localeCompare(b.name, 'de') || a.id.localeCompare(b.id));
  const L: string[] = [
    'Trick2 · Kopie aller Daten',
    '',
    `Stand der Sicherung: ${whenCH(new Date(o.at))}`,
    `Heruntergeladen: ${whenCH(o.created)}`,
    '',
    'INHALT',
    `- datenbank/${o.dbName}: die ganze Datenbank (Kunden, Aufträge, Rechnungen, Pläne, Zeiten, Löhne und alles andere) als gepackte JSON-Datei, jede Tabelle mit allen Einträgen. Logins ohne Passwörter.`,
    `- dateien/: alle hochgeladenen Dateien (Pläne, Fotos, Dokumente, Belege, Logos), ${o.files.length} ${o.files.length === 1 ? 'Datei' : 'Dateien'} (${fmtBytes(bytes)}), ein Ordner pro Firma.`,
    ''
  ];
  if (folders.length) {
    L.push('ORDNER DER FIRMEN');
    for (const f of folders) L.push(`- ${f.id}: ${f.name}`);
    L.push('');
  }
  if (o.missing.length) {
    L.push(`FEHLENDE DATEIEN (${o.missing.length}, liessen sich beim Herunterladen nicht laden; bitte später nochmals herunterladen)`);
    for (const m of o.missing) L.push(`- ${m}`);
    L.push('');
  }
  L.push(
    'AUFBEWAHREN',
    'Legen Sie diese ZIP-Datei an einem sicheren Ort ausserhalb von Supabase ab, z. B. auf Ihrem Computer und zusätzlich auf einer externen Festplatte.',
    'Sie enthält vertrauliche Daten Ihrer Kunden und Mitarbeitenden: nicht per E-Mail versenden und nicht öffentlich ablegen.',
    '',
    'WIEDERHERSTELLEN',
    'Die Dateien gehören mit denselben Ordnern in den Speicher «files» eines Supabase-Projekts.',
    'Der Datenbank-Stand enthält jede Tabelle als Liste von Einträgen und lässt sich nach den Migrationen von Trick2 wieder einspielen; Logins setzen danach ihr Passwort neu.'
  );
  return '\ufeff' + L.join('\r\n') + '\r\n';
}

export interface BundleDeps {
  /** Inhalt eines Links laden (wirft bei einem Fehler) */
  get: (url: string) => Promise<Uint8Array>;
  /** ZIP-Datei schreiben (modules/buchhaltung/zip.ts) */
  zip: (entries: { name: string; data: Uint8Array | string; date?: Date }[]) => Blob;
  companies: { id: string; name: string }[];
  onProgress?: (done: number, total: number) => void;
  now?: Date;
  /** gleichzeitige Downloads */
  parallel?: number;
}
export interface BundleResult { blob: Blob; name: string; files: number; bytes: number; missing: string[] }

/** Datenbank-Stand und alle Dateien laden (jede mit einem zweiten Versuch) und als ZIP packen.
 *  Fehlt der Datenbank-Stand, gibt es keine ZIP; fehlende Dateien stehen in LIESMICH.txt. */
export async function buildBundle(b: BackupBundle, d: BundleDeps): Promise<BundleResult> {
  const total = b.files.length + 1;
  let done = 0;
  const tick = () => d.onProgress?.(++done, total);
  const load = async (url: string) => { try { return await d.get(url); } catch { return await d.get(url); } };
  let db: Uint8Array;
  try { db = await load(b.db.url); } catch { throw new Error('Der Datenbank-Stand liess sich nicht laden. Bitte nochmals versuchen.'); }
  tick();
  const files = [...b.files].sort((x, y) => x.path.localeCompare(y.path));
  const got: (Uint8Array | null)[] = files.map(() => null);
  let next = 0;
  const worker = async () => {
    while (next < files.length) {
      const i = next++;
      try { got[i] = await load(files[i].url); } catch { got[i] = null; }
      tick();
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(d.parallel ?? 4, files.length)) }, worker));
  const have = files.flatMap((f, i) => (got[i] ? [{ path: f.path, data: got[i]! }] : []));
  const missing = files.filter((_, i) => !got[i]).map((f) => f.path);
  const date = new Date(b.at), dbName = b.db.name.replace(/[\\/]/g, '_');
  const readme = bundleReadme({ at: b.at, created: d.now ?? new Date(), dbName, files: have.map((f) => ({ path: f.path, size: f.data.length })), missing, companies: d.companies });
  const blob = d.zip([
    { name: 'LIESMICH.txt', data: readme, date },
    { name: 'datenbank/' + dbName, data: db, date },
    ...have.map((f) => ({ name: bundlePath(f.path), data: f.data, date }))
  ]);
  return { blob, name: bundleName(dbName), files: have.length, bytes: db.length + have.reduce((a, f) => a + f.data.length, 0), missing };
}
