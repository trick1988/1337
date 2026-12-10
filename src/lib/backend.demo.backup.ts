// Demo: Sicherung wie 0029_sicherung.sql und die Edge Function trick2-sicherung, im Browser.
// «Letzte Nacht» war alles gesichert; eine danach gelöschte Datei bleibt 90 Tage in der Sicherung und lässt sich zurücklegen.
// Neu hochgeladene Dateien sind erst nach der nächsten Sicherung darin. Der Datenbank-Stand enthält die aktuellen Demodaten.
import type { Backend, BackupFile, BackupRun } from './types';
import type { Row } from './data';

type BkApi = Pick<Backend, 'listBackupRuns' | 'listBackupDeleted' | 'runBackup' | 'backupDownloadUrl' | 'restoreBackupFile' | 'backupBundle'>;
type GoneFile = BackupFile & { url: string };
export interface BackupStore { runs: BackupRun[]; gone: GoneFile[]; known: string[]; seq: number }

interface Ctx {
  store: () => { bk?: BackupStore; data: Record<string, Row[]>; files: Record<string, string>; companies: unknown[]; users: { id: string; email: string; password?: string; perms?: unknown }[]; audit: unknown[] };
  isSuper: () => boolean;
  actor: () => string;
  log: (company_id: string | null, action: string) => void;
  save: () => void;
  wait: () => Promise<void>;
}

const DAY = 864e5, KEEP_FILE_DAYS = 90;
const fail = (m: string): never => { throw new Error(m); };
/** Prüfsumme wie der eTag des Speichers (hier aus dem Inhalt) */
const etagOf = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i += Math.max(1, Math.floor(s.length / 4096))) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0).toString(16).padStart(8, '0') + s.length.toString(16); };
const bytesOf = (url: string) => Math.round((url.length - url.indexOf(',') - 1) * (url.includes(';base64,') ? 0.75 : 1));
const mimeOf = (url: string) => /^data:([^;,]+)/.exec(url)?.[1] ?? null;
/** Ort eines Datenbank-Stands wie in der Edge Function (plan.ts): datenbank/2026/2026-12-10_0220.json.gz */
const snapshotPath = (d: Date) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return `datenbank/${p.year}/${p.year}-${p.month}-${p.day}_${p.hour}${p.minute}.json.gz`;
};

/** Beispiel: Foto einer Köderstation, das nach der letzten Sicherung gelöscht wurde */
const exampleSvg = (label: string) => 'data:image/svg+xml;utf8,' + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420" viewBox="0 0 640 420"><rect width="640" height="420" fill="#EAF2FE"/>`
  + `<rect x="210" y="150" width="220" height="130" rx="18" fill="#12294A"/><rect x="250" y="200" width="60" height="30" rx="6" fill="#2563EB"/>`
  + `<text x="320" y="360" font-family="Arial" font-size="22" text-anchor="middle" fill="#12294A">${label}</text></svg>`);

export function demoBackup(ctx: Ctx): BkApi & { fileGone: (path: string, url: string) => void } {
  const S = ctx.store;
  const stats = () => {
    const s = S();
    const tables = Object.keys(s.data).length + 4; // dazu Firmen, Profile, Rechte, Protokoll
    const rows = Object.values(s.data).reduce((a, l) => a + l.length, 0) + s.companies.length + s.users.length + s.audit.length;
    const files = Object.values(s.files);
    return { tables, rows, files_total: files.length, files_bytes: files.reduce((a, u) => a + bytesOf(u), 0), db_bytes: Math.round(JSON.stringify(s.data).length / 7) };
  };
  const at = (daysBack: number, h: number, m: number) => { const d = new Date(); d.setDate(d.getDate() - daysBack); d.setHours(h, m, 0, 0); return d; };

  /** Speicher der Sicherung, beim ersten Gebrauch: 14 Nächte Verlauf, alle heutigen Dateien gesichert, ein gelöschtes Beispiel */
  const st = (): BackupStore => {
    const s = S();
    if (s.bk) return s.bk;
    const bk: BackupStore = { runs: [], gone: [], known: Object.keys(s.files), seq: 0 };
    const x = stats(), today = at(0, 2, 20);
    for (let d = 14; d >= 0; d--) {
      const t = at(d, 2, 20);
      if (t.getTime() > Date.now()) continue;
      const started = new Date(t.getTime() + ((d * 7) % 50) * 1000);
      bk.runs.unshift({
        id: ++bk.seq, kind: 'auto', by_name: null, started_at: started.toISOString(), finished_at: new Date(started.getTime() + 38e3 + d * 900).toISOString(), ok: true,
        db_path: snapshotPath(started), db_bytes: x.db_bytes - d * 160, tables: x.tables, rows: Math.max(0, x.rows - d * 3),
        files_total: Math.max(0, x.files_total - (d > 6 ? 2 : 0)), files_bytes: x.files_bytes, files_new: d === 6 ? 2 : d % 4 === 0 ? 1 : 0, files_pending: 0,
        files_deleted: d < 3 ? 1 : 0, note: null, error: null
      });
    }
    const cid = (s.companies[0] as { id?: string } | undefined)?.id ?? 'c1';
    const url = exampleSvg('Köderstation 7 · Beispielfoto');
    bk.gone.push({ path: `${cid}/shared/n7demo-foto-koederstation-7.svg`, etag: etagOf(url), size: bytesOf(url), mime: 'image/svg+xml',
      copied_at: at(12, 2, 21).toISOString(), gone_at: new Date(today.getTime() - 2.6 * DAY).toISOString(), url });
    s.bk = bk;
    return bk;
  };
  const only = () => { if (!ctx.isSuper()) fail('Nur für Trick2.'); };
  /** Datenbank-Stand wie in der Edge Function: alle Tabellen als gepacktes JSON (Logins ohne Passwörter), als Link im Browser */
  const snapshotUrl = async (r: BackupRun) => {
    const s = S();
    const tables: Record<string, { n: number; rows: unknown[] }> = {};
    const put = (name: string, rows: unknown[]) => { tables[name] = { n: rows.length, rows }; };
    put('companies', s.companies);
    put('profiles', s.users.map(({ password: _p, perms: _q, ...u }) => u));
    put('audit_log', s.audit);
    for (const [k, v] of Object.entries(s.data).sort(([a], [b]) => a.localeCompare(b))) put(k, v);
    const doc = JSON.stringify({ format: 'trick2-sicherung-1', created_at: r.started_at, demo: true, tables, auth_users: s.users.map((u) => ({ id: u.id, email: u.email })) });
    const blob = typeof CompressionStream === 'function'
      ? await new Response(new Blob([doc]).stream().pipeThrough(new CompressionStream('gzip'))).blob()
      : new Blob([doc], { type: 'application/json' });
    return URL.createObjectURL(new Blob([blob], { type: 'application/gzip' }));
  };
  const purge = (bk: BackupStore) => { const cut = Date.now() - KEEP_FILE_DAYS * DAY; bk.gone = bk.gone.filter((f) => !f.gone_at || new Date(f.gone_at).getTime() >= cut); };

  return {
    /** Aufruf aus removeFile der Demo, bevor die Datei verschwindet */
    fileGone(path, url) {
      const bk = st();
      if (!bk.known.includes(path)) return; // nach der letzten Sicherung hochgeladen: nicht darin
      const etag = etagOf(url);
      if (bk.gone.some((f) => f.path === path && f.etag === etag)) return;
      bk.gone.unshift({ path, etag, size: bytesOf(url), mime: mimeOf(url), copied_at: (bk.runs.find((r) => r.ok)?.finished_at ?? new Date().toISOString()), gone_at: new Date().toISOString(), url });
      bk.known = bk.known.filter((p) => p !== path);
    },
    async listBackupRuns() {
      only(); await ctx.wait();
      return st().runs.slice(0, 60).map((r) => ({ ...r }));
    },
    async listBackupDeleted() {
      only(); await ctx.wait();
      const bk = st(); purge(bk);
      return bk.gone.map(({ url: _u, ...f }) => ({ ...f }));
    },
    async runBackup() {
      only();
      const bk = st();
      if (bk.runs.some((r) => !r.finished_at)) fail('Es läuft bereits eine Sicherung.');
      const started = new Date();
      const run: BackupRun = { id: ++bk.seq, kind: 'manuell', by_name: ctx.actor(), started_at: started.toISOString(), finished_at: null, ok: null, db_path: null, db_bytes: null,
        tables: null, rows: null, files_total: null, files_bytes: null, files_new: null, files_pending: null, files_deleted: null, note: null, error: null };
      bk.runs.unshift(run);
      ctx.save();
      await ctx.wait();
      // Die Sicherung «läuft» kurz im Hintergrund weiter, wie auf dem Server
      setTimeout(() => {
        const b = st(), r = b.runs.find((x) => x.id === run.id);
        if (!r) return;
        const x = stats(), now = Object.keys(S().files);
        purge(b);
        Object.assign(r, { finished_at: new Date().toISOString(), ok: true, db_path: snapshotPath(started), db_bytes: x.db_bytes, tables: x.tables, rows: x.rows,
          files_total: x.files_total, files_bytes: x.files_bytes, files_new: now.filter((p) => !b.known.includes(p)).length, files_pending: 0, files_deleted: b.gone.length });
        b.known = now;
        ctx.save();
      }, 1500);
    },
    async backupDownloadUrl(runId) {
      only();
      const r = st().runs.find((x) => x.id === runId && x.db_path) ?? fail('Diesen Stand gibt es nicht mehr.');
      const url = await snapshotUrl(r);
      ctx.log(null, `Datenbank-Stand heruntergeladen: trick2-sicherung-${r.db_path!.split('/').pop()}`);
      ctx.save();
      return url;
    },
    async backupBundle() {
      only();
      const bk = st(), s = S();
      const r = bk.runs.find((x) => x.ok && x.finished_at && x.db_path) ?? fail('Es gibt noch keine erfolgreiche Sicherung. Bitte zuerst «Jetzt sichern».');
      const name = 'trick2-sicherung-' + r.db_path!.split('/').pop();
      // Gesichert sind die Dateien, die bei der letzten Sicherung da waren und noch im Speicher liegen
      const files = bk.known.filter((p) => s.files[p]).sort().map((p) => ({ path: p, url: s.files[p], size: bytesOf(s.files[p]), mime: mimeOf(s.files[p]) }));
      const url = await snapshotUrl(r);
      ctx.log(null, `Alles heruntergeladen: ${name} und ${files.length} Dateien`);
      ctx.save();
      await ctx.wait();
      return { at: r.finished_at!, db: { name, url, size: r.db_bytes ?? 0 }, files };
    },
    async restoreBackupFile(path, etag) {
      only();
      const bk = st(), f = bk.gone.find((x) => x.path === path && x.etag === etag) ?? fail('Diese Datei ist nicht in der Sicherung.');
      if (S().files[path]) fail('Am Ort der Datei liegt bereits eine Datei. Sie wurde nicht überschrieben.');
      S().files[path] = f.url;
      bk.gone = bk.gone.filter((x) => x !== f);
      bk.known = [...bk.known, path];
      const cid = path.split('/')[0] ?? null;
      ctx.log(cid, `Datei aus der Sicherung zurückgelegt: ${path.split('/').pop()}`);
      ctx.save();
      await ctx.wait();
    }
  };
}
