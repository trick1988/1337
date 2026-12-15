import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { SearchBox, useConfirm } from '../../components/kit';
import { ErrorBox, Spinner, toast } from '../../components/ui';
import { backend, isDemo } from '../../lib/backend';
import { backupStatus, buildBundle, companyOfPath, fileLabel, fmtBytes, runState, type BackupStatus, type RunState } from '../../lib/backup';
import { dateCH, dateTimeCH, intCH } from '../../lib/format';
import type { BackupFile, BackupRun, Company } from '../../lib/types';
import { zip } from '../../modules/buchhaltung/zip';

const STATE: Record<RunState, [string, string]> = {
  ok: ['Erfolgreich', 'blue'], fehler: ['Fehler', 'red'], laeuft: ['Läuft …', 'sky'], abgebrochen: ['Abgebrochen', 'amber']
};
const KEEP_FILE_DAYS = 90;
const addDays = (iso: string, n: number) => new Date(new Date(iso).getTime() + n * 864e5).toISOString();
const plural = (n: number, one: string, many: string) => `${intCH(n)} ${n === 1 ? one : many}`;
const scope = (r: BackupRun) => [r.tables != null ? plural(r.tables, 'Tabelle', 'Tabellen') : '', r.rows != null ? plural(r.rows, 'Eintrag', 'Einträge') : '',
  r.files_total != null ? `${plural(r.files_total, 'Datei', 'Dateien')} (${fmtBytes(r.files_bytes)})` : ''].filter(Boolean).join(' · ');
const who = (r: BackupRun) => (r.kind === 'auto' ? 'automatisch' : `manuell${r.by_name ? ' von ' + r.by_name : ''}`);
/** fertige ZIP-Datei zum Speichern */
interface Ready { url: string; name: string; size: number; files: number; file: File; share: boolean }
/** Gerät mit Finger statt Maus (Handy, Tablet) */
const touch = () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;
/** Inhalt eines kurz gültigen Links laden */
const fetchBytes = async (url: string) => { const r = await fetch(url); if (!r.ok) throw new Error(String(r.status)); return new Uint8Array(await r.arrayBuffer()); };

/** Superadmin: nächtliche Sicherung von Datenbank und Dateien (0029_sicherung.sql, Edge Function trick2-sicherung) */
export default function Backup() {
  const [runs, setRuns] = useState<BackupRun[] | null>(null);
  const [gone, setGone] = useState<BackupFile[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [q, setQ] = useState('');
  /** «Alles herunterladen» läuft: geladen / gesamt */
  const [pack, setPack] = useState<[number, number] | null>(null);
  /** fertig gepackte ZIP-Datei: bleibt zum (nochmaligen) Speichern stehen */
  const [ready, setReady] = useState<Ready | null>(null);
  useEffect(() => () => { if (ready) URL.revokeObjectURL(ready.url); }, [ready]);
  const { confirm, dialog } = useConfirm();

  const load = useCallback(async () => {
    try {
      const [r, g] = await Promise.all([backend.listBackupRuns(), backend.listBackupDeleted()]);
      setRuns(r); setGone(g); setNow(Date.now()); setErr(null);
    } catch (e) { setErr((e as Error).message); }
  }, []);
  useEffect(() => { void load(); backend.listCompanies().then(setCompanies).catch(() => undefined); }, [load]);
  const st = useMemo(() => backupStatus(runs ?? [], now), [runs, now]);
  const running = st.state === 'laeuft';
  // Während eine Sicherung läuft, regelmässig nachsehen
  useEffect(() => {
    if (!running) return;
    const t = setTimeout(() => void load(), isDemo ? 700 : 3000);
    return () => clearTimeout(t);
  }, [running, runs, load]);

  async function start() {
    setBusy('run');
    try { await backend.runBackup(); await load(); toast('Sicherung gestartet. Sie läuft im Hintergrund weiter und landet im geschützten Speicher bei Supabase. Für eine Kopie auf Ihrem Computer: «Alles herunterladen».'); }
    catch (e) { toast((e as Error).message, true); }
    finally { setBusy(null); }
  }
  async function download(r: BackupRun) {
    setBusy('dl' + r.id);
    try {
      const url = await backend.backupDownloadUrl(r.id);
      const a = document.createElement('a');
      a.href = url; a.download = 'trick2-sicherung-' + (r.db_path?.split('/').pop() ?? 'stand.json.gz'); a.rel = 'noopener';
      document.body.appendChild(a); a.click(); a.remove();
    } catch (e) { toast((e as Error).message, true); }
    finally { setBusy(null); }
  }
  /** Letzter Datenbank-Stand und alle gesicherten Dateien als eine ZIP-Datei (im Browser gepackt) */
  async function downloadAll() {
    setPack([0, 1]); setReady(null);
    try {
      const b = await backend.backupBundle();
      setPack([0, b.files.length + 1]);
      const cos = companies.length ? companies : await backend.listCompanies().catch(() => [] as Company[]);
      const r = await buildBundle(b, { get: fetchBytes, zip, companies: cos.map((c) => ({ id: c.id, name: c.name })), onProgress: (d, t) => setPack([d, t]) });
      const url = URL.createObjectURL(r.blob);
      const file = new File([r.blob], r.name, { type: 'application/zip' });
      // Handy und Tablet (v. a. iPhone, auch als App auf dem Home-Bildschirm): über «Teilen» → «In Dateien sichern»,
      // dort speichert ein Download-Link oft nichts. Am Computer gleich in den Ordner «Downloads».
      const share = touch() && !!navigator.canShare?.({ files: [file] });
      setReady({ url, name: r.name, size: r.blob.size, files: r.files, file, share });
      if (!share) {
        const a = document.createElement('a');
        a.href = url; a.download = r.name; a.rel = 'noopener';
        document.body.appendChild(a); a.click(); a.remove();
      }
      if (r.missing.length) toast(`ZIP-Datei erstellt, aber ${plural(r.missing.length, 'Datei liess', 'Dateien liessen')} sich nicht laden (Liste in LIESMICH.txt). Bitte später nochmals herunterladen.`, true);
      else if (share) toast('ZIP-Datei ist bereit. Tippen Sie auf «Speichern» und wählen Sie «In Dateien sichern».');
      else toast(`ZIP-Datei mit Datenbank-Stand und ${plural(r.files, 'Datei', 'Dateien')} (${fmtBytes(r.bytes)}) heruntergeladen.`);
    } catch (e) { toast((e as Error).message, true); }
    finally { setPack(null); }
  }
  async function shareZip(r: Ready) {
    try { await navigator.share({ files: [r.file], title: r.name }); }
    catch (e) { if ((e as Error).name !== 'AbortError') toast('Teilen ist hier nicht möglich. Bitte «Herunterladen» verwenden.', true); }
  }
  async function restore(f: BackupFile) {
    const name = fileLabel(f.path);
    if (!await confirm(`«${name}» wieder an den alten Ort legen? Liegt dort schon eine Datei, bleibt sie unverändert.`, 'Zurücklegen')) return;
    setBusy('rs' + f.path + f.etag);
    try { await backend.restoreBackupFile(f.path, f.etag); toast(`«${name}» ist wieder an ihrem Ort.`); await load(); }
    catch (e) { toast((e as Error).message, true); }
    finally { setBusy(null); }
  }

  const coName = (p: string) => companies.find((c) => c.id === companyOfPath(p))?.name ?? '–';
  const needle = q.trim().toLowerCase();
  const shownGone = gone.filter((f) => !needle || `${fileLabel(f.path)} ${coName(f.path)}`.toLowerCase().includes(needle));
  const snapshots = (runs ?? []).filter((r) => r.db_path).length;

  return (
    <AppShell title="Sicherung" actions={
      <button className="btn pri" onClick={() => void start()} disabled={!runs || running || busy === 'run'}>
        <Icon name="refresh" size={18} /><span className="hide-s">{running ? 'Sicherung läuft …' : 'Jetzt sichern'}</span>
      </button>}>
      <p className="muted">Jede Nacht zwischen 2 und 4 Uhr sichert Trick2 die Daten aller Firmen in einen eigenen, geschützten Speicher: die ganze Datenbank
        (Kunden, Aufträge, Rechnungen, Pläne, Zeiten, Löhne und alles andere; Logins ohne Passwörter) und alle hochgeladenen Dateien (Pläne, Fotos, Dokumente,
        Belege, Logos). Datenbank-Stände bleiben 30 Tage, danach einer pro Monat für ein Jahr. Gelöschte oder ersetzte Dateien bleiben {KEEP_FILE_DAYS} Tage
        und lassen sich unten zurücklegen.</p>
      <ErrorBox msg={err} />
      {!runs && !err && <Spinner />}
      {runs && (
        <div className="settings">
          <StatusCard st={st} />
          <div className="kpis">
            <div className="kpi"><span>Datenbank-Stände</span><b>{snapshots}</b></div>
            <div className="kpi"><span>Dateien gesichert</span><b>{intCH(st.lastOk?.files_total ?? 0)}</b></div>
            <div className="kpi"><span>Gelöschte Dateien ({KEEP_FILE_DAYS} Tage)</span><b>{gone.length}</b></div>
            <div className="kpi"><span>Letzter Datenbank-Stand</span><b>{st.lastOk?.db_bytes ? fmtBytes(st.lastOk.db_bytes) : '–'}</b></div>
          </div>

          <section className="card bkall" id="bk-alles">
            <div className="sechead"><h2>Kopie auf Ihrem Computer</h2></div>
            <p>Eine ZIP-Datei mit dem letzten Datenbank-Stand und allen gesicherten Dateien. Legen Sie sie z. B. einmal pro Woche auf Ihrem Computer
              und einer externen Festplatte ab: So haben Sie eine Kopie ausserhalb von Supabase, auch wenn das ganze Projekt verloren ginge.</p>
            <p className="muted small">{st.lastOk
              ? <>Stand der letzten Sicherung: {dateTimeCH(st.lastOk.finished_at!)} · {plural(st.lastOk.files_total ?? 0, 'Datei', 'Dateien')} ({fmtBytes(st.lastOk.files_bytes)}) und Datenbank-Stand.
                Für den neuesten Stand vorher «Jetzt sichern». Die ZIP-Datei enthält vertrauliche Daten Ihrer Kunden: nicht per E-Mail versenden.</>
              : 'Möglich nach der ersten erfolgreichen Sicherung.'}</p>
            <div className="row">
              <button className="btn pri" onClick={() => void downloadAll()} disabled={!st.lastOk || running || !!pack} aria-live="polite">
                <Icon d="M12 4v11M7 10l5 5 5-5M5 20h14" size={18} /><span>{pack ? `Wird gepackt … ${intCH(pack[0])} von ${intCH(pack[1])}` : 'Alles herunterladen'}</span>
              </button>
            </div>
            {ready && (
              <div className="bkready" id="bk-ready" role="status">
                <span className="bkric" aria-hidden="true"><Icon name="check" size={18} /></span>
                <div className="bkrtx">
                  <b>ZIP-Datei bereit</b>
                  <span className="bkname">{ready.name}</span>
                  <span className="muted small">{fmtBytes(ready.size)} · Datenbank-Stand und {plural(ready.files, 'Datei', 'Dateien')}</span>
                  <span className="small">{ready.share
                    ? <>Tippen Sie auf «Speichern» und wählen Sie «In Dateien sichern», z. B. «Auf meinem iPhone» oder «iCloud Drive». Danach liegt die Datei in der App «Dateien».</>
                    : <>Die Datei liegt im Ordner «Downloads» Ihres Computers (oder dort, wo Ihr Browser Downloads ablegt). Ist dort nichts angekommen: «Nochmals speichern».</>}</span>
                </div>
                <div className="bkracts">
                  {ready.share && <button className="btn pri" onClick={() => void shareZip(ready)}>Speichern</button>}
                  <a className={'btn' + (ready.share ? '' : ' pri')} href={ready.url} download={ready.name}>{ready.share ? 'Herunterladen' : 'Nochmals speichern'}</a>
                </div>
              </div>
            )}
          </section>

          <section className="card" id="bk-wo">
            <div className="sechead"><h2>Wo Ihre Daten gesichert sind</h2></div>
            <ul className="bkwo">
              <li><b>Supabase (Pro-Abo)</b><span>Jeden Tag ein Backup der ganzen Datenbank, 7 Tage lang. Läuft automatisch und ist im Pro-Abo enthalten.
                Hochgeladene Dateien (Pläne, Fotos, Dokumente) sind darin nicht enthalten.</span></li>
              <li><b>Trick2-Sicherung</b><span>Jede Nacht die ganze Datenbank und alle Dateien, in einen eigenen, geschützten Speicher bei Supabase (Zürich).
                «Jetzt sichern» macht dasselbe sofort. Diese Sicherung liegt nicht auf Ihrem Computer.</span></li>
              <li><b>Ihr Computer</b><span>Nur mit «Alles herunterladen». Die ZIP-Datei landet im Ordner «Downloads», auf dem iPhone in der App «Dateien».
                Am besten einmal pro Woche, und zusätzlich auf eine externe Festplatte kopieren.</span></li>
            </ul>
          </section>

          <section className="card">
            <div className="sechead"><h2>Verlauf</h2></div>
            {!runs.length ? <p className="muted small">Noch keine Sicherung. Die erste läuft heute Nacht, mit «Jetzt sichern» sofort.</p> : (
              <div className="tw">
                <table className="t stack bktbl">
                  <thead><tr><th>Zeitpunkt</th><th>Status</th><th>Umfang</th><th className="num">Datenbank-Stand</th></tr></thead>
                  <tbody>
                    {runs.map((r) => {
                      const s = runState(r, now);
                      return (
                        <tr key={r.id}>
                          <td data-l="Zeitpunkt"><b>{dateTimeCH(r.started_at)}</b><br /><span className="muted small">{who(r)}</span></td>
                          <td data-l="Status"><span className={'pill ' + STATE[s][1]}>{STATE[s][0]}</span></td>
                          <td data-l="Umfang">{scope(r) || <span className="muted">–</span>}
                            {r.files_new ? <><br /><span className="muted small">{plural(r.files_new, 'Datei', 'Dateien')} neu gesichert</span></> : null}
                            {r.note && <><br /><span className="muted small">{r.note}</span></>}
                            {r.error && s !== 'laeuft' && <><br /><span className="bkerr small">{r.error}</span></>}</td>
                          <td data-l="Datenbank-Stand" className="num">
                            {r.db_path ? <span className="bkdl"><span className="muted small">{fmtBytes(r.db_bytes)}</span>
                              <button className="btn sm" onClick={() => void download(r)} disabled={busy === 'dl' + r.id}>{busy === 'dl' + r.id ? 'Lädt …' : 'Herunterladen'}</button></span>
                              : <span className="muted small">{s === 'ok' ? 'abgelaufen' : '–'}</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <p className="muted small">Der Datenbank-Stand ist eine gepackte JSON-Datei mit allen Tabellen. Jedes Herunterladen steht im Protokoll.</p>
          </section>

          <section className="card">
            <div className="sechead"><h2>Gelöschte Dateien</h2></div>
            {gone.length > 8 && <SearchBox id="bk-q" value={q} onChange={setQ} placeholder="Datei oder Firma suchen" />}
            {!gone.length ? <p className="muted small">Keine gelöschten oder ersetzten Dateien in den letzten {KEEP_FILE_DAYS} Tagen.</p> : (
              <div className="tw">
                <table className="t stack bktbl">
                  <thead><tr><th>Datei</th><th>Firma</th><th>Gelöscht</th><th className="num">Grösse</th><th><span className="sr">Aktionen</span></th></tr></thead>
                  <tbody>
                    {shownGone.map((f) => (
                      <tr key={f.path + f.etag}>
                        <td data-l="Datei"><b className="bkname">{fileLabel(f.path)}</b></td>
                        <td data-l="Firma">{coName(f.path)}</td>
                        <td data-l="Gelöscht">{f.gone_at ? dateCH(f.gone_at) : '–'}<br /><span className="muted small">in der Sicherung bis {dateCH(addDays(f.gone_at ?? f.copied_at, KEEP_FILE_DAYS))}</span></td>
                        <td data-l="Grösse" className="num">{fmtBytes(f.size)}</td>
                        <td className="acts"><button className="btn sm" onClick={() => void restore(f)} disabled={busy === 'rs' + f.path + f.etag}>Zurücklegen</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="muted small">«Zurücklegen» legt die Datei wieder an ihren alten Ort und überschreibt nie. Gehörte sie zu einem gelöschten Eintrag
              (z. B. einem Plan), lässt sich der Eintrag aus dem Datenbank-Stand zurückholen.</p>
          </section>
          {isDemo && <p className="note small">Demo: Die Sicherung läuft hier im Browser. Der Datenbank-Stand enthält die aktuellen Demodaten.</p>}
        </div>
      )}
      {dialog}
    </AppShell>
  );
}

function StatusCard({ st }: { st: BackupStatus }) {
  const last = st.lastOk;
  const lastText = last ? `Letzte erfolgreiche Sicherung: ${dateTimeCH(last.finished_at!)} · ${scope(last)}` : 'Noch keine erfolgreiche Sicherung.';
  const head: Record<BackupStatus['state'], [string, string]> = {
    ok: ['Letzte Sicherung erfolgreich', 'check'],
    laeuft: ['Sicherung läuft …', 'refresh'],
    fehler: ['Letzte Sicherung fehlgeschlagen', 'x'],
    warnung: ['Seit über einem Tag keine erfolgreiche Sicherung', 'lock'],
    keine: ['Noch keine Sicherung', 'lock']
  };
  const [title, icon] = head[st.state];
  return (
    <section className={'card bkstat bk-' + st.state} aria-live="polite">
      <span className="bkic"><Icon name={icon as 'check'} size={22} /></span>
      <div>
        <h2>{title}</h2>
        {st.state === 'ok' && last && <p>{dateTimeCH(last.finished_at!)} · {scope(last)}</p>}
        {st.state === 'laeuft' && st.latest && <p>Gestartet {dateTimeCH(st.latest.started_at)} ({who(st.latest)}). Die Seite zeigt das Ergebnis, sobald die Sicherung fertig ist.</p>}
        {st.state === 'fehler' && <><p className="bkerr">{st.latest?.error ?? 'Unbekannter Fehler.'}</p><p className="muted small">{lastText}</p></>}
        {(st.state === 'warnung' || st.state === 'keine') && <p className="muted">{st.state === 'keine' ? 'Die erste Sicherung läuft heute Nacht. Mit «Jetzt sichern» sofort.' : lastText}</p>}
        {st.latest?.note && st.state === 'ok' && <p className="muted small">{st.latest.note}</p>}
      </div>
    </section>
  );
}

/** Hinweis in der Übersicht, wenn mit der Sicherung etwas nicht stimmt */
export function BackupAlert() {
  const [st, setSt] = useState<BackupStatus | null>(null);
  useEffect(() => { backend.listBackupRuns().then((r) => setSt(backupStatus(r, Date.now()))).catch(() => undefined); }, []);
  if (!st || st.state === 'ok' || st.state === 'laeuft') return null;
  const text = st.state === 'fehler' ? 'Die letzte Sicherung ist fehlgeschlagen.' : st.state === 'warnung' ? 'Seit über einem Tag gab es keine erfolgreiche Sicherung.' : 'Es gibt noch keine Sicherung.';
  return <p className="warn bkalert">{text} <Link to="/superadmin/sicherung">Zur Sicherung</Link></p>;
}
