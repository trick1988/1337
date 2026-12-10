// Trick2 · Anzeige der Sicherung (0029_sicherung.sql), ohne Laufzeit-Importe (auch für tests/sicherung.test.mjs)
import type { BackupRun } from './types';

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
