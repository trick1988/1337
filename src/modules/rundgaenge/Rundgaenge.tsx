// Modul «Kontrollrundgänge»: Kontrollpunkte mit QR-Etikett, Rundgänge (Punkte in Reihenfolge, Sollzeit), Durchführung auf dem Handy
// (QR-Code scannen, Code eintippen oder mit Begründung manuell bestätigen, Mangel mit Foto) und Protokolle mit Uhrzeit als PDF.
// Die Uhrzeit jedes Scans setzt die Datenbank; die Regeln stehen in supabase/migrations/0036_rundgaenge.sql.
// Ein QR-Code mit der normalen Handykamera öffnet #/k/CODE und damit diese Seite mit ?code=.
// Zuerst wählt man das Objekt (eigener Auftrag von heute oder Objekt/Liegenschaft), danach sieht man nur dessen Rundgänge und Protokolle.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Empty, SearchBox, Tabs, useConfirm } from '../../components/kit';
import { ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { Checkpoint, CodeLookup, CompanySettings, Customer, Defect, Job, PatrolRoute, PatrolRun, PatrolScan, ScanMethod, ScanReply, Site } from '../../lib/data';
import { openBlob, openFile } from '../../lib/files';
import { useRows } from '../../lib/hooks';
import { canUse } from '../../lib/modules';
import type { ModProps } from '../../pages/ModulePage';
import { ObjectBar, ObjectChooser, useWorkObject } from '../ObjectChoice';
import { myJobsToday, objectLabel } from '../objekt';
import { norm, today } from '../shared';
import { CheckpointDialog, QR_ICON, ReasonDialog, RouteDialog, ScanDialog, useCodes } from './dialogs';
import { METHOD_LABEL, STATUS_LABEL, dayOf, dmyOf, dur, fmtCode, hm, readCode, runStats, summary } from './rundgaenge';
import { Scanner } from './Scanner';

type View = 'rundgang' | 'protokolle' | 'punkte' | 'routen';
const PENCIL = 'M4 20h4L18.5 9.5a2.8 2.8 0 0 0-4-4L4 16v4zM13.5 6.5l4 4';
const PDF_ICON = 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6';
const msg = (e: unknown) => (e as Error).message;
const fileSafe = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'Rundgang';
const STATUS_PILL: Record<PatrolRun['status'], string> = { laeuft: 'sky', abgeschlossen: 'blue', abgebrochen: 'amber' };

/** Adresse von Trick2 für die QR-Codes (ohne #/…) */
const appBase = () => location.origin + location.pathname;

export default function Rundgaenge({ edit, del }: ModProps) {
  const me = useMe();
  const [sp, setSp] = useSearchParams();
  const views: View[] = edit ? ['rundgang', 'protokolle', 'punkte', 'routen'] : ['rundgang', 'protokolle'];
  const view: View = views.includes(sp.get('ansicht') as View) ? (sp.get('ansicht') as View) : 'rundgang';
  const setView = (v: View) => setSp(v === 'rundgang' ? {} : { ansicht: v }, { replace: true });

  const [tick, setTick] = useState(0);
  const routes = useRows<PatrolRoute>('patrol_routes', { order: ['name', 'asc'] });
  const points = useRows<Checkpoint>('checkpoints', { order: ['name', 'asc'] });
  const customers = useRows<Customer>('customers', { order: ['name', 'asc'] });
  const running = useRows<PatrolRun>('patrol_runs', { eq: { status: 'laeuft' }, order: ['started_at', 'desc'] });
  const codes = useCodes(edit, tick);
  const mine = running.rows?.find((r) => r.profile_id === me.profile.id) ?? null;
  const cname = (id: string | null) => (id ? customers.rows?.find((c) => c.id === id)?.name ?? null : null);

  // Objekt zuerst: eigener Auftrag von heute oder Objekt mit Rundgängen; gilt auch im Wachbuch
  const [obj, setObj] = useWorkObject();
  const sites = useRows<Site>('sites');
  const day = today();
  const jobs = useRows<Job>('jobs', { eq: { date: day } }, canUse(me, 'einsatzplanung'));
  const myJobs = myJobsToday(jobs.rows ?? [], me.profile.id, day);
  const choice = obj && obj !== 'alle' && customers.rows && !customers.rows.some((c) => c.id === obj.c) ? null : obj;
  const scope = choice && choice !== 'alle' ? choice.c : null;
  const objLabel = choice === 'alle' ? 'Alle Objekte' : choice ? objectLabel(choice, customers.rows ?? [], sites.rows ?? []) : '';
  const withRoutes = new Set((routes.rows ?? []).filter((r) => r.active && r.customer_id).map((r) => r.customer_id));
  const objCustomers = (customers.rows ?? []).filter((c) => withRoutes.has(c.id));
  const choose = !choice && !!routes.rows?.some((r) => r.active) && !!customers.rows;

  const [scanner, setScanner] = useState(false);
  const [reply, setReply] = useState<ScanReply | null>(null);
  const [lookup, setLookup] = useState<CodeLookup | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [dlg, setDlg] = useState<null | { t: 'cp'; initial?: Checkpoint } | { t: 'rt'; initial?: PatrolRoute }>(null);
  const [busy, setBusy] = useState(false);

  const refresh = () => { setTick((n) => n + 1); void running.reload(); };
  const done = (m: string) => { setDlg(null); toast(m); setTick((n) => n + 1); void points.reload(); void routes.reload(); };

  /** Gescannter oder eingetippter Code: im laufenden Rundgang erfassen, sonst den Kontrollpunkt suchen (Rundgang starten) */
  async function onCode(code: string, how: Exclude<ScanMethod, 'manuell'>): Promise<string | null> {
    try {
      if (mine) {
        const r = await backend.rpc<ScanReply>('patrol_scan', { p_run: mine.id, p_method: how, p_code: code });
        setScanner(false); setReply(r); setTick((n) => n + 1);
        return null;
      }
      const l = await backend.rpc<CodeLookup | null>('patrol_lookup', { p_code: code });
      if (!l) return 'Unbekannter Code: Er gehört zu keinem Kontrollpunkt Ihrer Firma.';
      setScanner(false); setLookup(l);
      return null;
    } catch (e) { return msg(e); }
  }

  async function start(route: { id: string; name: string }) {
    setBusy(true);
    try {
      await backend.rpc<string>('patrol_start', { p_route: route.id });
      // Rundgang an einem anderen Objekt (z. B. per QR-Code gestartet): dieses Objekt gilt ab jetzt, auch im Wachbuch
      const c = routes.rows?.find((r) => r.id === route.id)?.customer_id;
      if (c && choice !== 'alle' && choice?.c !== c) setObj({ c, s: '', job: null });
      setLookup(null); setView('rundgang');
      toast(`Rundgang «${route.name}» gestartet. Scannen Sie jetzt die Kontrollpunkte.`);
      await running.reload(); setTick((n) => n + 1);
    } catch (e) { toast(msg(e), true); } finally { setBusy(false); }
  }

  // QR-Code mit der Handykamera: #/k/CODE führt hierher mit ?code=. Erst verarbeiten, wenn bekannt ist, ob ein Rundgang läuft.
  const [pending, setPending] = useState<string | null>(null);
  const link = sp.get('code');
  useEffect(() => {
    if (!link) return;
    setPending(readCode(link) ?? '!');
    const n = new URLSearchParams(sp); n.delete('code'); setSp(n, { replace: true });
  }, [link]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!pending || !running.rows) return;
    const c = pending;
    setPending(null);
    if (c === '!') { toast('Dieser Link enthält keinen gültigen Code eines Kontrollpunkts.', true); return; }
    void onCode(c, 'qr').then((err) => err && toast(err, true));
  }, [pending, running.rows]); // eslint-disable-line react-hooks/exhaustive-deps

  async function labels(list: Checkpoint[], name: string) {
    const pts = list.map((p) => ({ name: p.name, place: p.place, code: codes.get(p.id) ?? '', customer: cname(p.customer_id) })).filter((p) => p.code);
    if (!pts.length) { toast('Für diese Kontrollpunkte sind keine Codes vorhanden.', true); return; }
    try {
      await openBlob(async () => (await import('./labelsPdf')).buildLabelsPdf({ company: me.company?.name ?? '', base: appBase(), points: pts }), `Etiketten_${fileSafe(name)}.pdf`);
    } catch (e) { toast(msg(e), true); }
  }

  const chooser = (
    <ObjectChooser title="Wo machen Sie den Rundgang?" hint="Wählen Sie Ihren Auftrag oder das Objekt. Danach sehen Sie nur die Rundgänge und Protokolle dieses Objekts."
      customers={objCustomers} names={customers.rows ?? []} sites={sites.rows ?? []} jobs={myJobs} empty="Es ist noch kein Rundgang einem Objekt zugeordnet. Wählen Sie «Alle Objekte anzeigen»."
      onPick={setObj} onAll={() => setObj('alle')} />
  );

  return (
    <AppShell title="Kontrollrundgänge" back="/">
      {view === 'punkte' && <div className="toolbar row wrap"><button className="btn pri" onClick={() => setDlg({ t: 'cp' })}><Icon name="plus" size={18} />Neuer Kontrollpunkt</button></div>}
      {view === 'routen' && <div className="toolbar row wrap"><button className="btn pri" onClick={() => setDlg({ t: 'rt' })}><Icon name="plus" size={18} />Neuer Rundgang</button></div>}
      {choice && (view === 'protokolle' || (view === 'rundgang' && !mine && running.rows)) && <ObjectBar label={objLabel} onChange={() => setObj(null)} />}
      <Tabs label="Ansicht" value={view} onChange={setView} items={[
        ['rundgang', mine ? 'Rundgang läuft' : 'Rundgang'], ['protokolle', 'Protokolle'],
        ...(edit ? [['punkte', 'Kontrollpunkte'], ['routen', 'Rundgänge']] as [View, string][] : [])
      ]} />
      <ErrorBox msg={running.err ?? routes.err} />
      {view === 'rundgang' && (!running.rows || !routes.rows ? !running.err && <Spinner /> : mine
        ? <RunView run={mine} route={routes.rows.find((r) => r.id === mine.route_id) ?? null} tick={tick} onScan={() => setScanner(true)} onReply={setReply}
          onChanged={refresh} onFinished={(id) => { refresh(); setDetail(id); }} />
        : choose ? chooser
          : <StartView routes={scope ? routes.rows.filter((r) => r.customer_id === scope) : routes.rows} running={scope ? running.rows.filter((r) => r.customer_id === scope) : running.rows}
            scoped={scope ? objLabel : null} edit={edit} busy={busy} cname={cname} tick={tick}
            onStart={(r) => void start(r)} onScan={() => setScanner(true)} onOpen={setDetail} onSetup={() => setView(points.rows?.length ? 'routen' : 'punkte')} />)}
      {view === 'protokolle' && (choose ? chooser : <Protokolle key={tick} del={del} routes={scope ? (routes.rows ?? []).filter((r) => r.customer_id === scope) : routes.rows ?? []} customer={scope} onOpen={setDetail} />)}
      {view === 'punkte' && <Punkte points={points} routes={routes.rows ?? []} codes={codes} cname={cname} customers={customers.rows ?? []}
        onNew={() => setDlg({ t: 'cp' })} onEdit={(c) => setDlg({ t: 'cp', initial: c })} onLabels={(l, n) => void labels(l, n)} />}
      {view === 'routen' && <Routen routes={routes} points={points.rows ?? []} cname={cname} onNew={() => setDlg({ t: 'rt' })}
        onEdit={(r) => setDlg({ t: 'rt', initial: r })} onLabels={(l, n) => void labels(l, n)} hasPoints={!!points.rows?.length} onPoints={() => setView('punkte')} />}

      {scanner && <Scanner title={mine ? 'Kontrollpunkt scannen' : 'QR-Code scannen'}
        hint={mine ? `${mine.route_name}: Halten Sie die Kamera auf das Etikett des Kontrollpunkts.` : 'Scannen Sie einen Kontrollpunkt, um den passenden Rundgang zu starten.'}
        onCode={onCode} onClose={() => setScanner(false)} />}
      {reply && <ScanDialog reply={reply} editable onClose={() => { setReply(null); setTick((n) => n + 1); }} onSaved={() => { setReply(null); setTick((n) => n + 1); }} />}
      {lookup && <LookupDialog l={lookup} busy={busy} onStart={(r) => void start(r)} onClose={() => setLookup(null)} />}
      {detail && <RunDetail id={detail} edit={edit} del={del} onClose={() => setDetail(null)} onChanged={() => { refresh(); }} />}
      {dlg?.t === 'cp' && <CheckpointDialog initial={dlg.initial} customers={customers.rows ?? []} code={dlg.initial ? codes.get(dlg.initial.id) : undefined} del={del}
        onClose={() => setDlg(null)} onDone={done} onLabel={(c) => void labels([c], c.name)} />}
      {dlg?.t === 'rt' && <RouteDialog initial={dlg.initial} customers={customers.rows ?? []} points={points.rows ?? []} del={del} onClose={() => setDlg(null)} onDone={done} />}
    </AppShell>
  );
}

// ---------- Start: Rundgang wählen oder Kontrollpunkt scannen ----------
function StartView({ routes, running, scoped, edit, busy, cname, tick, onStart, onScan, onOpen, onSetup }: {
  routes: PatrolRoute[]; running: PatrolRun[]; scoped: string | null; edit: boolean; busy: boolean; cname: (id: string | null) => string | null; tick: number;
  onStart: (r: PatrolRoute) => void; onScan: () => void; onOpen: (id: string) => void; onSetup: () => void;
}) {
  const active = routes.filter((r) => r.active);
  const ids = running.map((r) => r.id);
  const scans = useRows<PatrolScan>('patrol_scans', { in: ['run_id', ids] }, ids.length > 0);
  useEffect(() => { if (ids.length) void scans.reload(); }, [tick]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      {active.length > 0 && (
        <div className="rgscan">
          <button className="btn pri big" onClick={onScan}><Icon d={QR_ICON} size={22} />Kontrollpunkt scannen</button>
          <span className="muted small">Startet den Rundgang, zu dem der Punkt gehört. Oder wählen Sie unten einen Rundgang.</span>
        </div>
      )}
      {!active.length && scoped && (
        <Empty icon={QR_ICON}>
          <p><b>Für {scoped} ist kein Rundgang eingerichtet.</b> {edit
            ? 'Stellen Sie unter «Rundgänge» einen zusammen, oder wählen Sie oben ein anderes Objekt.'
            : 'Wählen Sie oben ein anderes Objekt oder melden Sie sich bei der Einsatzleitung.'}</p>
        </Empty>
      )}
      {!active.length && !scoped && (
        <Empty icon={QR_ICON}>
          {edit ? <>
            <p><b>Noch kein Rundgang bereit.</b> So geht es: Kontrollpunkte anlegen, Etiketten mit QR-Code drucken und aufhängen, dann die Punkte zu einem Rundgang zusammenstellen.</p>
            <button className="btn pri" onClick={onSetup}>Jetzt einrichten</button>
          </> : <p><b>Noch kein Rundgang bereit.</b> Die Rundgänge legt die Disposition oder der Admin an.</p>}
        </Empty>
      )}
      {active.length > 0 && (
        <div className="rgcards" aria-label="Rundgänge">
          {active.map((r) => {
            const c = cname(r.customer_id);
            return (
              <article key={r.id} className="card rgcard">
                <div className="lmain">
                  <h2>{r.name}</h2>
                  {c && <span className="muted small">{c}</span>}
                </div>
                <div className="row wrap rgmeta">
                  <span className="pill">{r.points.length} {r.points.length === 1 ? 'Kontrollpunkt' : 'Kontrollpunkte'}</span>
                  {r.minutes && <span className="pill">Soll {r.minutes} Min.</span>}
                  {r.in_order && <span className="pill sky">Feste Reihenfolge</span>}
                </div>
                {r.notes && <p className="small rgnote">{r.notes}</p>}
                <button className="btn pri" onClick={() => onStart(r)} disabled={busy} aria-label={`Rundgang ${r.name} starten`}>Starten</button>
              </article>
            );
          })}
        </div>
      )}
      {running.length > 0 && (
        <section className="card" aria-label="Laufende Rundgänge">
          <h2>Laufen gerade</h2>
          <ul className="rglive">
            {running.map((r) => {
              const s = runStats(r, scans.rows ?? []);
              return (
                <li key={r.id}>
                  <button className="linkbtn" onClick={() => onOpen(r.id)}><b>{r.route_name}</b></button>
                  <span className="muted small">{r.person_name} · seit {hm(r.started_at)} Uhr · {s.done} von {s.total}</span>
                  {s.overTime && <span className="pill amber">Sollzeit überschritten</span>}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
}

// ---------- Laufender Rundgang ----------
function RunView({ run, route, tick, onScan, onReply, onChanged, onFinished }: {
  run: PatrolRun; route: PatrolRoute | null; tick: number; onScan: () => void; onReply: (r: ScanReply) => void; onChanged: () => void; onFinished: (id: string) => void;
}) {
  const scans = useRows<PatrolScan>('patrol_scans', { eq: { run_id: run.id }, order: ['scanned_at', 'asc'] });
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } void scans.reload(); }, [tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 10000); return () => clearInterval(t); }, []);
  const [ask, setAsk] = useState<null | { t: 'manual'; id: string; name: string } | { t: 'finish' } | { t: 'abort' }>(null);
  const [show, setShow] = useState<PatrolScan | null>(null);
  const s = runStats(run, scans.rows ?? [], now);
  const pct = s.total ? Math.round((s.done / s.total) * 100) : 0;

  async function manual(id: string, reason: string) {
    const r = await backend.rpc<ScanReply>('patrol_scan', { p_run: run.id, p_method: 'manuell', p_checkpoint: id, p_reason: reason });
    setAsk(null); onReply(r); void scans.reload();
  }
  async function finish(abort: boolean, note: string) {
    await backend.rpc('patrol_finish', { p_run: run.id, p_abort: abort, p_note: note });
    setAsk(null);
    toast(abort ? 'Rundgang abgebrochen.' : 'Rundgang abgeschlossen. Das Protokoll ist gespeichert.');
    onFinished(run.id);
  }

  return (
    <>
      <section className="card rgrun" aria-label="Laufender Rundgang">
        <div className="rghead">
          <div className="lmain">
            <h2>{run.route_name}</h2>
            <span className="muted small">{[run.customer_name, `gestartet um ${hm(run.started_at)} Uhr`].filter(Boolean).join(' · ')}</span>
          </div>
          <div className={'rgtime' + (s.overTime ? ' over' : '')} aria-label="Dauer">
            <b>{dur(s.ms)}</b>
            <span className="small">{run.minutes ? `Soll ${run.minutes} Min.` : 'Dauer'}</span>
          </div>
        </div>
        <div className="rgprog" role="progressbar" aria-valuemin={0} aria-valuemax={s.total} aria-valuenow={s.done} aria-label="Fortschritt">
          <span style={{ width: `${pct}%` }} />
        </div>
        <p className="small"><span><b>{s.done} von {s.total}</b> Kontrollpunkten erfasst{s.defects ? ` · ${s.defects} ${s.defects === 1 ? 'Mangel' : 'Mängel'}` : ''}</span>
          {s.overTime && <span className="pill amber">Sollzeit überschritten</span>}</p>
        {route?.notes && <p className="small rgnote">{route.notes}</p>}
        <button className="btn pri big wide" onClick={onScan} id="rg-scan"><Icon d={QR_ICON} size={22} />{s.next ? `Scannen: ${s.next.point.name}` : 'Kontrollpunkt scannen'}</button>
      </section>

      <ErrorBox msg={scans.err} />
      <ol className="rgpoints" aria-label="Kontrollpunkte">
        {s.rows.map((r) => {
          const next = s.next?.point.id === r.point.id;
          return (
            <li key={r.point.id} className={(r.scan ? 'ok' : '') + (r.scan?.result === 'mangel' ? ' bad' : '') + (next ? ' next' : '')}>
              <span className="ptn">{r.scan ? <Icon name="check" size={16} /> : r.n}</span>
              <span className="lmain">
                <b>{r.point.name}</b>
                <span className="muted small">{r.scan
                  ? `${hm(r.scan.scanned_at)} Uhr · ${METHOD_LABEL[r.scan.method]}${r.scan.result === 'mangel' ? ' · Mangel' : ''}`
                  : [next ? 'Als Nächstes' : '', r.point.place].filter(Boolean).join(' · ') || 'offen'}</span>
              </span>
              {r.scan
                ? <button className="btn" onClick={() => setShow(r.scan)} aria-label={`${r.point.name}: Ergebnis ansehen oder Mangel erfassen`}>{r.scan.result === 'mangel' || r.scan.note ? 'Ansehen' : 'Mangel?'}</button>
                : <button className="btn" onClick={() => setAsk({ t: 'manual', id: r.point.id, name: r.point.name })} aria-label={`${r.point.name} manuell bestätigen`}>Manuell</button>}
            </li>
          );
        })}
      </ol>

      <div className="toolbar row wrap rgend">
        <button className="btn danger" onClick={() => setAsk({ t: 'abort' })}>Abbrechen</button>
        <span className="sp" />
        <button className="btn pri" onClick={() => setAsk({ t: 'finish' })}>Rundgang abschliessen</button>
      </div>

      {ask?.t === 'manual' && <ReasonDialog title={`«${ask.name}» manuell bestätigen`} need ok="Bestätigen"
        text="Nur wenn der QR-Code fehlt oder nicht lesbar ist. Im Protokoll steht «Manuell bestätigt» mit Ihrer Begründung."
        label="Warum kein Scan? *" onClose={() => setAsk(null)} onOk={(v) => manual(ask.id, v)} />}
      {ask?.t === 'finish' && <ReasonDialog title="Rundgang abschliessen" need={false} ok="Abschliessen"
        text={s.open.length ? `${s.open.length} ${s.open.length === 1 ? 'Kontrollpunkt ist' : 'Kontrollpunkte sind'} noch nicht erfasst. ${s.open.length === 1 ? 'Er erscheint' : 'Sie erscheinen'} im Protokoll als «nicht erfasst».` : 'Alle Kontrollpunkte sind erfasst.'}
        label="Bemerkung zum Rundgang (freiwillig)" onClose={() => setAsk(null)} onOk={(v) => finish(false, v)} />}
      {ask?.t === 'abort' && <ReasonDialog title="Rundgang abbrechen" need danger ok="Rundgang abbrechen"
        text="Der Rundgang wird beendet und als «abgebrochen» protokolliert. Die bisher erfassten Punkte bleiben im Protokoll."
        label="Grund für den Abbruch *" onClose={() => setAsk(null)} onOk={(v) => finish(true, v)} />}
      {show && <ScanDialog scan={show} editable onClose={() => setShow(null)} onSaved={() => { setShow(null); void scans.reload(); onChanged(); }} />}
    </>
  );
}

// ---------- Kontrollpunkt gescannt, kein Rundgang läuft ----------
function LookupDialog({ l, busy, onStart, onClose }: { l: CodeLookup; busy: boolean; onStart: (r: { id: string; name: string }) => void; onClose: () => void }) {
  return (
    <Modal title="Kontrollpunkt" onClose={onClose} footer={<button className="btn" onClick={onClose}>Schliessen</button>}>
      <div className="scanok" id="lookup">
        <span className="scanic" aria-hidden="true"><Icon d={QR_ICON} size={24} /></span>
        <div><b>{l.name}</b>{l.place && <span className="muted small">{l.place}</span>}</div>
      </div>
      {!l.active && <p className="pill amber">Dieser Kontrollpunkt ist ausgeschaltet.</p>}
      {l.routes.length > 0 ? <>
        <p>Es läuft kein Rundgang. Starten Sie den Rundgang, zu dem dieser Punkt gehört:</p>
        <div className="rgpick">
          {l.routes.map((r) => <button key={r.id} className="btn pri wide" disabled={busy} onClick={() => onStart(r)}>{r.name} starten</button>)}
        </div>
      </> : <p className="muted">Dieser Kontrollpunkt gehört zu keinem aktiven Rundgang.</p>}
    </Modal>
  );
}

// ---------- Protokolle ----------
const PERIODS: [string, string, number][] = [['7', 'Letzte 7 Tage', 7], ['30', 'Letzte 30 Tage', 30], ['90', 'Letzte 3 Monate', 91], ['365', 'Letzte 12 Monate', 366]];

function Protokolle({ del, routes, customer, onOpen }: { del: boolean; routes: PatrolRoute[]; customer: string | null; onOpen: (id: string) => void }) {
  const me = useMe();
  const [per, setPer] = useState('30');
  const [route, setRoute] = useState('');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const days = PERIODS.find((p) => p[0] === per)![2];
  // Beginn des Zeitraums: Mitternacht vor «days» Tagen (Schweizer Datum genügt für die Auswahl)
  const from = useMemo(() => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - days + 1); return d.toISOString(); }, [days]);
  const runs = useRows<PatrolRun>('patrol_runs', { gte: ['started_at', from], order: ['started_at', 'desc'] });
  const scans = useRows<PatrolScan>('patrol_scans', { gte: ['scanned_at', from] });
  const { confirm, dialog } = useConfirm();
  const shown = useMemo(() => {
    const t = norm(q);
    return (runs.rows ?? []).filter((r) => (!customer || r.customer_id === customer) && (!route || r.route_id === route)
      && (!t || norm([r.route_name, r.customer_name, r.person_name, r.note].join(' ')).includes(t)));
  }, [runs.rows, route, q, customer]);
  const stats = useMemo(() => new Map(shown.map((r) => [r.id, runStats(r, scans.rows ?? [])])), [shown, scans.rows]);
  const all = [...stats.values()];
  const complete = shown.filter((r) => r.status === 'abgeschlossen' && !stats.get(r.id)!.open.length).length;
  const defects = all.reduce((n, s) => n + s.defects, 0);
  const manual = all.reduce((n, s) => n + s.manual, 0);
  const label = PERIODS.find((p) => p[0] === per)![1];
  const rname = routes.find((r) => r.id === route)?.name;

  async function pdf() {
    setBusy(true);
    try {
      const list = [...shown].reverse();
      await openBlob(() => protokollBlob(me, list, scans.rows ?? [], [label, rname].filter(Boolean).join(' · ')),
        `Protokolle_${fileSafe(rname ?? me.company?.name ?? '')}_${dayOf(from)}.pdf`);
    } catch (e) { toast(msg(e), true); } finally { setBusy(false); }
  }
  async function remove(r: PatrolRun) {
    if (!(await confirm(`Protokoll «${r.route_name}» vom ${dmyOf(r.started_at)} löschen? Das lässt sich nicht rückgängig machen.`))) return;
    try { await backend.remove('patrol_runs', r.id); toast('Protokoll gelöscht.'); void runs.reload(); } catch (e) { toast(msg(e), true); }
  }

  return (
    <>
      <div className="rfilter">
        <label className="sr" htmlFor="rg-per">Zeitraum</label>
        <select id="rg-per" value={per} onChange={(e) => setPer(e.target.value)}>{PERIODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <label className="sr" htmlFor="rg-route">Rundgang</label>
        <select id="rg-route" value={route} onChange={(e) => setRoute(e.target.value)}><option value="">Alle Rundgänge</option>{routes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
        <SearchBox id="rg-q" value={q} onChange={setQ} placeholder="Rundgang, Kunde, Person" />
      </div>
      <ErrorBox msg={runs.err ?? scans.err} />
      {!runs.rows && !runs.err && <Spinner />}
      {runs.rows && (
        <>
          <div className="kpis">
            <div className="kpi"><span className="muted small">Rundgänge</span><b>{shown.length}</b></div>
            <div className="kpi"><span className="muted small">Vollständig</span><b>{complete}</b></div>
            <div className={'kpi' + (defects ? ' bad' : '')}><span className="muted small">Mängel</span><b>{defects}</b></div>
            <div className={'kpi' + (manual ? ' warnk' : '')}><span className="muted small">Manuell bestätigt</span><b>{manual}</b></div>
          </div>
          <div className="toolbar row wrap">
            <span className="muted small">{label}{rname ? ` · ${rname}` : ''}</span>
            <span className="sp" />
            <button className="btn" onClick={() => void pdf()} disabled={busy || !shown.length}><Icon d={PDF_ICON} size={18} />PDF (alle angezeigten)</button>
          </div>
          {!shown.length && <Empty icon={QR_ICON}><p><b>Keine Rundgänge in diesem Zeitraum.</b> Jeder gestartete Rundgang erscheint hier mit allen Uhrzeiten.</p></Empty>}
          {shown.length > 0 && (
            <section className="card" aria-label="Protokolle">
              <div className="tw"><table className="t stack" aria-label="Protokolle">
                <thead><tr><th>Datum</th><th>Rundgang</th><th>Person</th><th>Ergebnis</th><th>Status</th><th /></tr></thead>
                <tbody>{shown.map((r) => {
                  const s = stats.get(r.id)!;
                  return (
                    <tr key={r.id}>
                      <td>{dmyOf(r.started_at)}<div className="muted small">{hm(r.started_at)}{r.finished_at ? ` bis ${hm(r.finished_at)}` : ''} Uhr</div></td>
                      <td data-l="Rundgang"><button className="linkbtn" onClick={() => onOpen(r.id)}><b>{r.route_name}</b></button>{r.customer_name && <div className="muted small">{r.customer_name}</div>}</td>
                      <td data-l="Person">{r.person_name}</td>
                      <td data-l="Ergebnis">{summary(s)}
                        <div className="row wrap rgpills">
                          {s.open.length > 0 && r.status !== 'laeuft' && <span className="pill amber">{s.open.length} nicht erfasst</span>}
                          {s.manual > 0 && <span className="pill sky">{s.manual} manuell</span>}
                          {s.overTime && <span className="pill amber">über Sollzeit</span>}
                        </div>
                      </td>
                      <td data-l="Status"><span className={'pill ' + STATUS_PILL[r.status]}>{STATUS_LABEL[r.status]}</span></td>
                      <td className="acts">
                        <button className="iconbtn" aria-label={`Protokoll ${r.route_name} vom ${dmyOf(r.started_at)} öffnen`} title="Öffnen" onClick={() => onOpen(r.id)}><Icon name="list" size={16} /></button>
                        {del && r.status !== 'laeuft' && <button className="iconbtn" aria-label={`Protokoll ${r.route_name} vom ${dmyOf(r.started_at)} löschen`} title="Löschen" onClick={() => void remove(r)}><Icon name="trash" size={16} /></button>}
                      </td>
                    </tr>
                  );
                })}</tbody>
              </table></div>
            </section>
          )}
        </>
      )}
      {dialog}
    </>
  );
}

/** PDF eines oder mehrerer Protokolle mit Briefkopf, Logo und den Fotos */
async function protokollBlob(me: ReturnType<typeof useMe>, runs: PatrolRun[], scans: PatrolScan[], scope?: string) {
  const [{ buildProtokollPdf }, { loadLogo }, settings] = await Promise.all([
    import('./protokollPdf'), import('../../lib/logo'), backend.list<CompanySettings>('company_settings').catch(() => [] as CompanySettings[])
  ]);
  const cs = settings[0] ?? null;
  return buildProtokollPdf({
    company: { name: me.company?.name ?? 'Firma', address: me.company?.address ?? null }, cs, logo: await loadLogo(cs?.logo_path),
    runs, scans, by: me.profile.full_name, created: dmyOf(new Date().toISOString()), scope, photoUrl: (p) => backend.fileUrl(p)
  });
}

// ---------- Ein Protokoll ----------
function RunDetail({ id, edit, del, onClose, onChanged }: { id: string; edit: boolean; del: boolean; onClose: () => void; onChanged: () => void }) {
  const me = useMe();
  const runQ = useRows<PatrolRun>('patrol_runs', { eq: { id } });
  const scans = useRows<PatrolScan>('patrol_scans', { eq: { run_id: id }, order: ['scanned_at', 'asc'] });
  const [ask, setAsk] = useState<null | 'finish' | 'abort'>(null);
  const [show, setShow] = useState<PatrolScan | null>(null);
  const [busy, setBusy] = useState(false);
  const { confirm, dialog } = useConfirm();
  const run = runQ.rows?.[0];
  const s = run ? runStats(run, scans.rows ?? []) : null;
  const mineRun = run?.profile_id === me.profile.id;
  const other = !!run && run.status === 'laeuft' && !mineRun && edit;
  // Mängel als Mängelmeldung weitergeben (Modul «Mängelmeldungen»)
  const nav = useNavigate();
  const toDefects = canUse(me, 'maengel');
  const badIds = (scans.rows ?? []).filter((x) => x.result === 'mangel').map((x) => x.id);
  const linked = useRows<Defect>('defects', { in: ['patrol_scan_id', badIds] }, toDefects && badIds.length > 0);
  async function toDefect(scanId: string) {
    setBusy(true);
    try { const did = await backend.rpc<string>('defect_from_scan', { p_scan: scanId }); nav(`/m/maengel?id=${did}`); }
    catch (e) { toast(msg(e), true); setBusy(false); }
  }

  async function pdf() {
    if (!run) return;
    setBusy(true);
    try { await openBlob(() => protokollBlob(me, [run], scans.rows ?? []), `Protokoll_${fileSafe(run.route_name)}_${dayOf(run.started_at)}.pdf`); }
    catch (e) { toast(msg(e), true); } finally { setBusy(false); }
  }
  async function finish(abort: boolean, note: string) {
    await backend.rpc('patrol_finish', { p_run: id, p_abort: abort, p_note: note });
    setAsk(null); toast(abort ? 'Rundgang abgebrochen.' : 'Rundgang abgeschlossen.');
    void runQ.reload(); onChanged();
  }
  async function remove() {
    if (!run || !(await confirm(`Protokoll «${run.route_name}» vom ${dmyOf(run.started_at)} löschen? Das lässt sich nicht rückgängig machen.`))) return;
    try { await backend.remove('patrol_runs', run.id); toast('Protokoll gelöscht.'); onChanged(); onClose(); } catch (e) { toast(msg(e), true); }
  }

  return (
    <Modal title={run ? run.route_name : 'Protokoll'} wide onClose={onClose} footer={<>
      {run && del && run.status !== 'laeuft' && <button className="btn danger" onClick={() => void remove()}>Löschen</button>}
      {other && <button className="btn danger" onClick={() => setAsk('abort')}>Abbrechen</button>}
      <span className="sp" />
      {other && <button className="btn" onClick={() => setAsk('finish')}>Abschliessen</button>}
      <button className="btn pri" onClick={() => void pdf()} disabled={!run || busy}><Icon d={PDF_ICON} size={18} />PDF</button>
    </>}>
      <ErrorBox msg={runQ.err ?? scans.err} />
      {(!runQ.rows || !scans.rows) && !runQ.err && <Spinner />}
      {runQ.rows && !run && <p className="muted">Dieses Protokoll gibt es nicht mehr.</p>}
      {run && s && scans.rows && <>
        <dl className="rgfacts">
          <div><dt>Datum</dt><dd>{dmyOf(run.started_at)}</dd></div>
          <div><dt>Zeit</dt><dd>{hm(run.started_at)}{run.finished_at ? ` bis ${hm(run.finished_at)}` : ''} Uhr</dd></div>
          <div><dt>Dauer</dt><dd>{dur(s.ms)}{run.minutes ? ` (Soll ${run.minutes} Min.)` : ''}{s.overTime && <span className="pill amber">über Sollzeit</span>}</dd></div>
          <div><dt>Person</dt><dd>{run.person_name}</dd></div>
          {run.customer_name && <div><dt>Kunde</dt><dd>{run.customer_name}</dd></div>}
          <div><dt>Status</dt><dd><span className={'pill ' + STATUS_PILL[run.status]}>{STATUS_LABEL[run.status]}</span></dd></div>
          <div><dt>Ergebnis</dt><dd>{summary(s)}{s.manual ? ` · ${s.manual} manuell` : ''}</dd></div>
        </dl>
        {run.note && <p className={'rgnote' + (run.status === 'abgebrochen' ? ' warn' : '')}><b>{run.status === 'abgebrochen' ? 'Grund für den Abbruch' : 'Bemerkung'}:</b> {run.note}</p>}
        {run.status === 'laeuft' && mineRun && <p className="muted small">Dieser Rundgang läuft noch. Weiter geht es unter «Rundgang läuft».</p>}
        <div className="tw"><table className="t stack rgtable" aria-label="Kontrollpunkte">
          <thead><tr><th className="num">Nr.</th><th>Kontrollpunkt</th><th>Zeit</th><th>Erfassung</th><th>Ergebnis</th></tr></thead>
          <tbody>{s.rows.map((r) => (
            <tr key={r.point.id} className={!r.scan ? 'miss' : r.scan.result === 'mangel' ? 'bad' : ''}>
              <td className="num">{r.n}</td>
              <td data-l="Kontrollpunkt"><b>{r.point.name}</b>{r.point.place && <div className="muted small">{r.point.place}</div>}</td>
              <td data-l="Zeit">{r.scan ? `${hm(r.scan.scanned_at)} Uhr` : '–'}</td>
              <td data-l="Erfassung">{r.scan ? <>{METHOD_LABEL[r.scan.method]}{r.scan.reason && <div className="muted small">{r.scan.reason}</div>}</> : <span className="pill amber">nicht erfasst</span>}</td>
              <td data-l="Ergebnis">{r.scan ? <>
                {r.scan.result === 'mangel' ? <span className="pill red">Mangel</span> : <span className="pill blue">In Ordnung</span>}
                {r.scan.note && <div className="small">{r.scan.note}</div>}
                {r.scan.photo_path && <button className="linkbtn" onClick={() => void openFile(r.scan!.photo_path!, 'Foto.jpg')}>Foto ansehen</button>}
                {r.scan.result === 'mangel' && toDefects && linked.rows && (() => {
                  const d = linked.rows.find((x) => x.patrol_scan_id === r.scan!.id);
                  return <button className="linkbtn" disabled={busy} onClick={() => (d ? nav(`/m/maengel?id=${d.id}`) : void toDefect(r.scan!.id))}>
                    {d ? `Mängelmeldung M-${d.no} öffnen` : 'Mängelmeldung erstellen'}</button>;
                })()}
                {run.status === 'laeuft' && mineRun && <button className="linkbtn" onClick={() => setShow(r.scan)}>Ändern</button>}
              </> : '–'}</td>
            </tr>
          ))}</tbody>
        </table></div>
        <p className="muted small">Die Uhrzeiten setzt der Server beim Scannen. Sie lassen sich nachträglich nicht ändern.</p>
      </>}
      {ask === 'finish' && <ReasonDialog title="Rundgang abschliessen" need={false} ok="Abschliessen" text={`Sie schliessen den Rundgang von ${run?.person_name ?? ''} ab. Offene Punkte erscheinen als «nicht erfasst».`}
        label="Bemerkung (freiwillig)" onClose={() => setAsk(null)} onOk={(v) => finish(false, v)} />}
      {ask === 'abort' && <ReasonDialog title="Rundgang abbrechen" need danger ok="Rundgang abbrechen" text={`Der Rundgang von ${run?.person_name ?? ''} wird als «abgebrochen» protokolliert.`}
        label="Grund für den Abbruch *" onClose={() => setAsk(null)} onOk={(v) => finish(true, v)} />}
      {show && <ScanDialog scan={show} editable onClose={() => setShow(null)} onSaved={() => { setShow(null); void scans.reload(); }} />}
      {dialog}
    </Modal>
  );
}

// ---------- Kontrollpunkte ----------
function Punkte({ points, routes, codes, cname, customers, onNew, onEdit, onLabels }: {
  points: { rows: Checkpoint[] | null; err: string | null }; routes: PatrolRoute[]; codes: Map<string, string>; cname: (id: string | null) => string | null;
  customers: Customer[]; onNew: () => void; onEdit: (c: Checkpoint) => void; onLabels: (l: Checkpoint[], name: string) => void;
}) {
  const [cust, setCust] = useState('');
  const [q, setQ] = useState('');
  const t = norm(q);
  const shown = (points.rows ?? []).filter((p) => (!cust || p.customer_id === cust) && (!t || norm([p.name, p.place, p.task, cname(p.customer_id)].join(' ')).includes(t)))
    .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, 'de'));
  const inRoutes = (id: string) => routes.filter((r) => r.points.includes(id)).map((r) => r.name);
  const printable = shown.filter((p) => p.active);
  const used = new Set(points.rows?.map((p) => p.customer_id).filter(Boolean));

  return (
    <>
      <ErrorBox msg={points.err} />
      {!points.rows && !points.err && <Spinner />}
      {points.rows && !points.rows.length && (
        <Empty icon={QR_ICON}>
          <p><b>Noch keine Kontrollpunkte.</b> Ein Kontrollpunkt ist eine Stelle, die bei jedem Rundgang geprüft wird, z. B. ein Eingang, ein Notausgang oder ein Technikraum.
            Trick2 erstellt für jeden Punkt ein Etikett mit QR-Code zum Ausdrucken.</p>
          <button className="btn pri" onClick={onNew}><Icon name="plus" size={18} />Neuer Kontrollpunkt</button>
        </Empty>
      )}
      {!!points.rows?.length && (
        <>
          <div className="rfilter">
            <label className="sr" htmlFor="cp-fc">Kunde</label>
            <select id="cp-fc" value={cust} onChange={(e) => setCust(e.target.value)}>
              <option value="">Alle Kunden</option>
              {customers.filter((c) => used.has(c.id)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <SearchBox id="cp-q" value={q} onChange={setQ} placeholder="Name, Ort, Aufgabe" />
          </div>
          <div className="toolbar row wrap">
            <span className="muted small">{shown.length} {shown.length === 1 ? 'Kontrollpunkt' : 'Kontrollpunkte'}</span>
            <span className="sp" />
            <button className="btn" disabled={!printable.length} onClick={() => onLabels(printable, cname(cust) ?? 'Kontrollpunkte')}><Icon d={QR_ICON} size={18} />Etiketten (PDF)</button>
          </div>
          <section className="card" aria-label="Kontrollpunkte">
            <div className="tw"><table className="t stack" aria-label="Kontrollpunkte">
              <thead><tr><th>Kontrollpunkt</th><th>Kunde</th><th>Code</th><th>In Rundgängen</th><th /></tr></thead>
              <tbody>{shown.map((p) => {
                const rs = inRoutes(p.id);
                return (
                  <tr key={p.id} className={p.active ? '' : 'off'}>
                    <td><button className="linkbtn" onClick={() => onEdit(p)}><b>{p.name}</b></button>{p.place && <div className="muted small">{p.place}</div>}{!p.active && <span className="pill">nicht aktiv</span>}</td>
                    <td data-l="Kunde">{cname(p.customer_id) ?? '–'}</td>
                    <td data-l="Code"><code className="rgcode">{codes.has(p.id) ? fmtCode(codes.get(p.id)!) : '…'}</code></td>
                    <td data-l="In Rundgängen">{rs.length ? rs.join(', ') : <span className="muted">in keinem</span>}</td>
                    <td className="acts">
                      <button className="iconbtn" aria-label={`Etikett für ${p.name}`} title="Etikett (PDF)" onClick={() => onLabels([p], p.name)}><Icon d={QR_ICON} size={16} /></button>
                      <button className="iconbtn" aria-label={`${p.name} ändern`} title="Ändern" onClick={() => onEdit(p)}><Icon d={PENCIL} size={16} /></button>
                    </td>
                  </tr>
                );
              })}</tbody>
            </table></div>
            <p className="muted small">Etiketten im Format A4 (8 pro Seite) ausdrucken, ausschneiden und an der Stelle aufkleben, am besten laminiert oder auf Klebefolie.</p>
          </section>
        </>
      )}
    </>
  );
}

// ---------- Rundgänge ----------
function Routen({ routes, points, cname, onNew, onEdit, onLabels, hasPoints, onPoints }: {
  routes: { rows: PatrolRoute[] | null; err: string | null }; points: Checkpoint[]; cname: (id: string | null) => string | null;
  onNew: () => void; onEdit: (r: PatrolRoute) => void; onLabels: (l: Checkpoint[], name: string) => void; hasPoints: boolean; onPoints: () => void;
}) {
  const byId = new Map(points.map((p) => [p.id, p]));
  const list = [...(routes.rows ?? [])].sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, 'de'));
  return (
    <>
      <ErrorBox msg={routes.err} />
      {!routes.rows && !routes.err && <Spinner />}
      {routes.rows && !routes.rows.length && (
        <Empty icon={QR_ICON}>
          <p><b>Noch keine Rundgänge.</b> Ein Rundgang besteht aus Kontrollpunkten in einer festen oder freien Reihenfolge, wahlweise mit Sollzeit.</p>
          {hasPoints ? <button className="btn pri" onClick={onNew}><Icon name="plus" size={18} />Neuer Rundgang</button>
            : <button className="btn pri" onClick={onPoints}>Zuerst Kontrollpunkte anlegen</button>}
        </Empty>
      )}
      {!!routes.rows?.length && (
        <section className="card" aria-label="Rundgänge">
          <div className="tw"><table className="t stack" aria-label="Rundgänge">
            <thead><tr><th>Rundgang</th><th>Kunde</th><th className="num">Punkte</th><th>Reihenfolge</th><th>Sollzeit</th><th /></tr></thead>
            <tbody>{list.map((r) => {
              const pts = r.points.map((id) => byId.get(id)).filter(Boolean) as Checkpoint[];
              return (
                <tr key={r.id} className={r.active ? '' : 'off'}>
                  <td><button className="linkbtn" onClick={() => onEdit(r)}><b>{r.name}</b></button>{!r.active && <span className="pill">nicht aktiv</span>}
                    {r.notes && <div className="muted small">{r.notes}</div>}</td>
                  <td data-l="Kunde">{cname(r.customer_id) ?? '–'}</td>
                  <td className="num" data-l="Punkte">{r.points.length}</td>
                  <td data-l="Reihenfolge">{r.in_order ? 'fest' : 'frei'}</td>
                  <td data-l="Sollzeit">{r.minutes ? `${r.minutes} Min.` : '–'}</td>
                  <td className="acts">
                    <button className="iconbtn" aria-label={`Etiketten für ${r.name}`} title="Etiketten (PDF)" disabled={!pts.length} onClick={() => onLabels(pts, r.name)}><Icon d={QR_ICON} size={16} /></button>
                    <button className="iconbtn" aria-label={`${r.name} ändern`} title="Ändern" onClick={() => onEdit(r)}><Icon d={PENCIL} size={16} /></button>
                  </td>
                </tr>
              );
            })}</tbody>
          </table></div>
        </section>
      )}
    </>
  );
}
