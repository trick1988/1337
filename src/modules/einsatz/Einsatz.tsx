import { useEffect, useMemo, useState, type DragEvent } from 'react';
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Empty, Tabs, addr, mapsUrl, routeUrl, tel, useConfirm } from '../../components/kit';
import { Avatar, ErrorBox, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { Customer, CustomerDoc, Job, JobStatus, Plan, Site } from '../../lib/data';
import { firstName } from '../../lib/format';
import { useNarrow, usePeople, useRows } from '../../lib/hooks';
import { canUse } from '../../lib/modules';
import type { ModProps } from '../../pages/ModulePage';
import { JOB_STATUS, WD, addDays, dayLabel, isoWeek, mondayOf, today, weekday } from '../shared';
import { JobDialog, type JobDraft } from './JobDialog';
import { JobMaterial } from '../lager/dialogs';
import { CompleteDialog } from './Rapport';
import { openFile } from '../../lib/files';

export default function Einsatz(p: ModProps) {
  return (
    <Routes>
      <Route index element={<Planner {...p} />} />
      <Route path="auftrag/:id" element={<JobDetail {...p} />} />
    </Routes>
  );
}

const byTime = (a: Job, b: Job) => (a.date + a.start_time).localeCompare(b.date + b.start_time);

/** Status setzen; bei "erledigt" mit Rapport */
function useStatus(onDone: () => void) {
  const [ask, setAsk] = useState<Job | null>(null);
  async function set(j: Job, status: JobStatus) {
    try {
      await backend.update('jobs', j.id, { status });
      toast(`${j.title}: ${JOB_STATUS[status][0]}`); onDone();
    } catch (e) { toast((e as Error).message, true); }
  }
  // Erledigt = Rapport erfassen; er wird als PDF beim Kunden abgelegt (je nach Abrechnung mit Rechnungsentwurf)
  const done = (j: Job) => setAsk(j);
  const dialog = ask && <CompleteDialog job={ask} onClose={() => setAsk(null)} onDone={() => { setAsk(null); onDone(); }} />;
  return { set, done, dialog };
}

function Planner({ edit }: ModProps) {
  const me = useMe();
  const nav = useNavigate();
  const narrow = useNarrow();
  const [sp, setSp] = useSearchParams();
  const { people, active, name } = usePeople();
  const [view, setView] = useState<'dispo' | 'meine'>(edit ? 'dispo' : 'meine');
  const [mode, setMode] = useState<'woche' | 'tag'>(narrow ? 'tag' : 'woche');
  const [day, setDay] = useState(today());
  const mon = mondayOf(day);
  const week = useRows<Job>('jobs', { gte: ['date', mon], lte: ['date', addDays(mon, 6)], order: ['start_time', 'asc'] });
  const mine = useRows<Job>('jobs', { eq: { assignee_id: me.profile.id }, gte: ['date', today()], lte: ['date', addDays(today(), 21)], order: ['date', 'asc'] }, view === 'meine');
  const customers = useRows<Customer>('customers', { order: ['name', 'asc'] });
  const sites = useRows<Site>('sites');
  const [dlg, setDlg] = useState<JobDraft | null>(null);
  const reloadAll = () => { void week.reload(); void mine.reload(); };
  const st = useStatus(reloadAll);

  useEffect(() => { const c = sp.get('neu'); if (c !== null && edit) { setDlg({ customer_id: c || undefined, date: today() }); setSp({}, { replace: true }); } }, [sp, edit, setSp]);
  useEffect(() => { if (narrow) setMode('tag'); }, [narrow]);

  const cName = (id: string | null) => customers.rows?.find((c) => c.id === id)?.name ?? '';
  const siteOf = (id: string | null) => sites.rows?.find((s) => s.id === id);
  const jobs = week.rows ?? [];
  const days = Array.from({ length: jobs.some((j) => weekday(j.date) === 6) ? 7 : 6 }, (_, i) => addDays(mon, i));
  const rows = [...active.map((p) => ({ id: p.id, label: p.full_name, sub: p.job_title ?? '' })), ...(jobs.some((j) => !j.assignee_id) ? [{ id: '', label: 'Nicht zugeteilt', sub: '' }] : [])];

  async function move(jobId: string, assignee: string, date: string) {
    const j = jobs.find((x) => x.id === jobId);
    if (!j || (j.assignee_id ?? '') === assignee && j.date === date) return;
    week.setRows((l) => l!.map((x) => (x.id === jobId ? { ...x, assignee_id: assignee || null, date } : x)));
    try { await backend.update('jobs', jobId, { assignee_id: assignee || null, date }); toast(`${j.title} → ${assignee ? firstName(name(assignee)) : 'nicht zugeteilt'}, ${dayLabel(date)}`); }
    catch (e) { toast((e as Error).message, true); void week.reload(); }
  }
  const card = (j: Job, compact = false) => {
    const s = siteOf(j.site_id);
    return (
      <Link key={j.id} to={`auftrag/${j.id}`} className={'jcard s-' + j.status + (compact ? ' compact' : '')} draggable={edit}
        onDragStart={(e: DragEvent) => { e.dataTransfer.setData('text/job', j.id); e.dataTransfer.effectAllowed = 'move'; }}>
        <span className="jt">{j.start_time}–{j.end_time}</span>
        <b>{j.title}</b>
        <span className="small">{cName(j.customer_id)}{s?.city ? `, ${s.city}` : ''}</span>
      </Link>
    );
  };
  const drop = (assignee: string, date: string) => ({
    onDragOver: (e: DragEvent) => { if (edit && e.dataTransfer.types.includes('text/job')) { e.preventDefault(); e.currentTarget.classList.add('over'); } },
    onDragLeave: (e: DragEvent) => e.currentTarget.classList.remove('over'),
    onDrop: (e: DragEvent) => { e.preventDefault(); e.currentTarget.classList.remove('over'); const id = e.dataTransfer.getData('text/job'); if (id) void move(id, assignee, date); }
  });
  const dayStops = (list: Job[]) => list.filter((j) => j.status !== 'abgesagt').sort(byTime).map((j) => addr(siteOf(j.site_id))).filter(Boolean);

  const loading = !week.rows || !customers.rows || !sites.rows;
  const weekNav = (
    <div className="weeknav">
      <button className="iconbtn" aria-label={mode === 'tag' ? 'Vorheriger Tag' : 'Vorherige Woche'} onClick={() => setDay(addDays(day, mode === 'tag' ? -1 : -7))}><Icon name="back" /></button>
      <b>{mode === 'tag' ? dayLabel(day, true) : `KW ${isoWeek(mon)} · ${dayLabel(mon)} – ${dayLabel(addDays(mon, 5))}`}</b>
      <button className="iconbtn" aria-label={mode === 'tag' ? 'Nächster Tag' : 'Nächste Woche'} onClick={() => setDay(addDays(day, mode === 'tag' ? 1 : 7))}><Icon name="chev" /></button>
      {day !== today() && <button className="btn sm" onClick={() => setDay(today())}>Heute</button>}
    </div>
  );

  return (
    <AppShell title="Einsatzplanung" back="/" full={view === 'dispo' && mode === 'woche'}
      actions={edit && <button className="btn pri" onClick={() => setDlg({ date: day >= today() ? day : today() })}><Icon name="plus" size={18} /><span className="hide-s">Neuer Auftrag</span></button>}>
      <div className="toolbar">
        <Tabs label="Ansicht" value={view} onChange={setView} items={[['dispo', edit ? 'Disposition' : 'Alle Einsätze'], ['meine', 'Meine Einsätze']]} />
        {view === 'dispo' && !narrow && <Tabs label="Zeitraum" value={mode} onChange={setMode} items={[['woche', 'Woche'], ['tag', 'Tag']]} />}
      </div>
      <ErrorBox msg={week.err ?? customers.err} />
      {loading && <Spinner />}

      {!loading && view === 'dispo' && mode === 'woche' && (
        <>
          {weekNav}
          <div className="board" style={{ gridTemplateColumns: `200px repeat(${days.length}, minmax(150px, 1fr))` }}>
            <div className="bh corner">Mitarbeitende</div>
            {days.map((d) => <div key={d} className={'bh' + (d === today() ? ' today' : '')}>{dayLabel(d)}</div>)}
            {rows.map((r) => (
              <div key={r.id || 'none'} className="brow">
                <div className="bname">{r.id ? <Avatar name={r.label} small /> : <span className="av sm">?</span>}<span className="who"><b>{r.label}</b><span>{r.sub}</span></span></div>
                {days.map((d) => {
                  const list = jobs.filter((j) => (j.assignee_id ?? '') === r.id && j.date === d).sort(byTime);
                  return (
                    <div key={d} className={'bcell' + (d === today() ? ' today' : '')} {...drop(r.id, d)}>
                      {list.map((j) => card(j, true))}
                      {edit && <button className="addin" aria-label={`Auftrag für ${r.label} am ${dayLabel(d)}`} onClick={() => setDlg({ assignee_id: r.id || undefined, date: d })}><Icon name="plus" size={16} /></button>}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          {edit && <p className="muted small">Aufträge per Ziehen auf eine andere Person oder einen anderen Tag verschieben. Mit + direkt einen Auftrag für diese Person und diesen Tag erfassen.</p>}
        </>
      )}

      {!loading && view === 'dispo' && mode === 'tag' && (
        <>
          {weekNav}
          <div className="daychips" role="tablist" aria-label="Wochentag">
            {Array.from({ length: 7 }, (_, i) => addDays(mon, i)).map((d) => {
              const n = jobs.filter((j) => j.date === d).length;
              return <button key={d} role="tab" aria-selected={d === day} className={(d === day ? 'on' : '') + (d === today() ? ' today' : '')} onClick={() => setDay(d)}>{WD[weekday(d)]}<b>{Number(d.slice(8))}</b>{n > 0 && <span className="dot">{n}</span>}</button>;
            })}
          </div>
          <div className="people">
            {rows.map((r) => {
              const list = jobs.filter((j) => (j.assignee_id ?? '') === r.id && j.date === day).sort(byTime);
              if (!r.id && !list.length) return null;
              const url = routeUrl(dayStops(list), me.company?.address ?? undefined);
              return (
                <section key={r.id || 'none'} className="person" {...drop(r.id, day)}>
                  <div className="phead">
                    {r.id ? <Avatar name={r.label} small /> : <span className="av sm">?</span>}
                    <span className="who"><b>{r.label}</b><span>{list.length ? `${list.length} ${list.length === 1 ? 'Einsatz' : 'Einsätze'}` : 'frei'}</span></span>
                    {url && <a className="btn sm" href={url} target="_blank" rel="noreferrer">Route</a>}
                    {edit && <button className="btn sm" aria-label={`Auftrag für ${r.label}`} onClick={() => setDlg({ assignee_id: r.id || undefined, date: day })}><Icon name="plus" size={16} /></button>}
                  </div>
                  {list.map((j) => card(j))}
                </section>
              );
            })}
          </div>
        </>
      )}

      {view === 'meine' && (
        <MyJobs jobs={mine.rows} cName={cName} siteOf={siteOf} origin={me.company?.address ?? undefined} onStatus={st.set} onDone={st.done} />
      )}

      {dlg && customers.rows && sites.rows && (
        <JobDialog draft={dlg} customers={customers.rows} sites={sites.rows} people={people} jobs={jobs}
          onClose={() => setDlg(null)} onData={() => { void customers.reload(); void sites.reload(); }}
          onSaved={(j, note) => { setDlg(null); toast(`${note ? note + ' ' : ''}Auftrag erfasst${j.assignee_id ? ` und im Kalender von ${firstName(name(j.assignee_id))} eingetragen` : ''}.`); setDay(j.date); reloadAll(); if (narrow) nav(`auftrag/${j.id}`); }} />
      )}
      {st.dialog}
    </AppShell>
  );
}

function MyJobs({ jobs, cName, siteOf, origin, onStatus, onDone }: {
  jobs: Job[] | null; cName: (id: string | null) => string; siteOf: (id: string | null) => Site | undefined; origin?: string;
  onStatus: (j: Job, s: JobStatus) => void; onDone: (j: Job) => void;
}) {
  if (!jobs) return <Spinner />;
  const open = jobs.filter((j) => j.status !== 'abgesagt');
  if (!open.length) return <Empty icon="M3 5h18v16H3zM3 10h18M8 3v4M16 3v4">Keine Einsätze in den nächsten drei Wochen.</Empty>;
  const dates = [...new Set(open.map((j) => j.date))];
  return (
    <div className="myjobs">
      {dates.map((d) => {
        const list = open.filter((j) => j.date === d).sort(byTime);
        const url = routeUrl(list.map((j) => addr(siteOf(j.site_id))).filter(Boolean), origin);
        return (
          <section key={d}>
            <div className="dayhead"><h2>{d === today() ? 'Heute' : d === addDays(today(), 1) ? 'Morgen' : dayLabel(d, true)}</h2>{url && <a className="btn sm" href={url} target="_blank" rel="noreferrer"><Icon d="M3 12h4l3-8 4 16 3-8h4" size={16} />Route des Tages</a>}</div>
            {list.map((j) => {
              const s = siteOf(j.site_id);
              return (
                <div key={j.id} className={'mycard s-' + j.status}>
                  <Link to={`auftrag/${j.id}`} className="mymain">
                    <span className="jt">{j.start_time}–{j.end_time}</span>
                    <b>{j.title}</b>
                    <span>{cName(j.customer_id)}</span>
                    {s && <span className="muted small">{addr(s)}</span>}
                    {j.contact_name && <span className="muted small">Vor Ort: {j.contact_name}</span>}
                  </Link>
                  <div className="myacts">
                    <span className={'pill ' + JOB_STATUS[j.status][1]}>{JOB_STATUS[j.status][0]}</span>
                    <span className="sp" />
                    {j.contact_phone && <a className="btn sm" href={tel(j.contact_phone)}>Anrufen</a>}
                    {j.status === 'geplant' && <button className="btn sm" onClick={() => onStatus(j, 'unterwegs')}>Unterwegs</button>}
                    {j.status !== 'erledigt' && <button className="btn sm pri" onClick={() => onDone(j)}>Erledigt</button>}
                  </div>
                </div>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}

function JobDetail({ edit }: ModProps) {
  const { id = '' } = useParams();
  const me = useMe();
  const nav = useNavigate();
  const { people, name } = usePeople();
  const job = useRows<Job>('jobs', { eq: { id } });
  const customers = useRows<Customer>('customers', { order: ['name', 'asc'] });
  const sites = useRows<Site>('sites');
  const j = job.rows?.[0];
  const plans = useRows<Plan>('plans', j?.site_id ? { eq: { site_id: j.site_id } } : { eq: { id: '-' } }, !!j?.site_id && canUse(me, 'monitoring'));
  const dayJobs = useRows<Job>('jobs', { eq: { date: j?.date ?? '-' } }, !!j);
  const docs = useRows<CustomerDoc>('customer_documents', { eq: { job_id: id } }, canUse(me, 'kunden') || canUse(me, 'einsatzplanung', true));
  const [editing, setEditing] = useState(false);
  const { confirm, dialog } = useConfirm();
  const st = useStatus(() => void job.reload());
  const s = useMemo(() => sites.rows?.find((x) => x.id === j?.site_id), [sites.rows, j]);
  const c = customers.rows?.find((x) => x.id === j?.customer_id);

  if (job.rows && !j) return <AppShell title="Auftrag" back="/m/einsatzplanung"><Empty>Auftrag nicht gefunden.</Empty></AppShell>;
  if (!j) return <AppShell title="Auftrag" back="/m/einsatzplanung"><ErrorBox msg={job.err} />{!job.err && <Spinner />}</AppShell>;
  const mineJob = j.assignee_id === me.profile.id;
  const canStatus = edit || mineJob;
  const where = addr(s);

  async function del() {
    if (!(await confirm(`Auftrag «${j!.title}» vom ${dayLabel(j!.date)} löschen?`))) return;
    try { await backend.remove('jobs', j!.id); toast('Auftrag gelöscht.'); nav('/m/einsatzplanung'); } catch (e) { toast((e as Error).message, true); }
  }

  return (
    <AppShell title={j.title} back="/m/einsatzplanung" actions={edit && <button className="btn" onClick={() => setEditing(true)}>Bearbeiten</button>}>
      <section className="card">
        <div className="dhead">
          <div>
            <span className="row wrap"><span className={'pill ' + JOB_STATUS[j.status][1]}>{JOB_STATUS[j.status][0]}</span><span className="pill">{j.billing === 'ohne' ? 'Rapport ohne Rechnung' : 'Rapport mit Rechnung'}</span></span>
            <h2>{j.title}</h2>
            <p className="big">{dayLabel(j.date, true)} · {j.start_time}–{j.end_time} Uhr</p>
            <p className="muted">{j.assignee_id ? <>Mitarbeiter/in: <b>{name(j.assignee_id)}</b></> : 'Noch nicht zugeteilt'}</p>
          </div>
        </div>
        {canStatus && j.status !== 'erledigt' && j.status !== 'abgesagt' && (
          <div className="row wrap">
            {j.status === 'geplant' && <button className="btn" onClick={() => void st.set(j, 'unterwegs')}>Ich bin unterwegs</button>}
            <button className="btn pri" onClick={() => st.done(j)}>Erledigt melden</button>
            {edit && <button className="btn" onClick={() => void st.set(j, 'abgesagt')}>Absagen</button>}
          </div>
        )}
        {canStatus && (j.status === 'erledigt' || j.status === 'abgesagt') && <div><button className="btn sm" onClick={() => void st.set(j, 'geplant')}>Wieder öffnen</button></div>}
      </section>

      <div className="cogrid">
        <section className="card">
          <h2>Einsatzort</h2>
          {s ? <><p><b>{s.name}</b><br />{where || <span className="muted">Keine Adresse</span>}</p>{s.notes && <p className="note">{s.notes}</p>}</> : <p className="muted">Kein Einsatzort angegeben.</p>}
          {where && <div className="row wrap"><a className="btn sm" href={mapsUrl(where)} target="_blank" rel="noreferrer">Karte</a><a className="btn sm" href={routeUrl([where])!} target="_blank" rel="noreferrer">Route planen</a></div>}
          <h3 className="mt">Kontaktperson vor Ort</h3>
          {j.contact_name || j.contact_phone || j.contact_email ? (
            <div className="facts">
              {j.contact_name && <span><Icon d="M16 21v-2a4 4 0 0 0-8 0v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8" size={18} />{j.contact_name}</span>}
              {j.contact_phone && <a href={tel(j.contact_phone)}><Icon d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" size={18} />{j.contact_phone}</a>}
              {j.contact_email && <a href={'mailto:' + j.contact_email}><Icon d="M3 6h18v12H3zM3 6l9 7 9-7" size={18} />{j.contact_email}</a>}
            </div>
          ) : <p className="muted">Keine Angaben.</p>}
        </section>
        <section className="card">
          <h2>Rechnungsnehmer</h2>
          {c ? <p>{canUse(me, 'kunden') ? <Link to={`/m/kunden/${c.id}`}><b>{c.name}</b></Link> : <b>{c.name}</b>}<br /><span className="muted">{addr(c)}</span></p> : <p className="muted">Kein Kunde angegeben.</p>}
          {j.notes && <><h3 className="mt">Bemerkung</h3><p className="pre">{j.notes}</p></>}
          {docs.rows && docs.rows.length > 0 && <><h3 className="mt">Rapport (PDF)</h3><div className="row wrap">{docs.rows.map((d) => <button key={d.id} className="btn sm" onClick={() => void openFile(d.file_path, d.file_name).catch((e) => toast((e as Error).message, true))}>{d.title}</button>)}</div></>}
          {j.report && <><h3 className="mt">Rapport</h3><p className="pre">{j.report}</p></>}
          {plans.rows && plans.rows.length > 0 && <><h3 className="mt">Monitoringpläne</h3>{plans.rows.map((p) => <Link key={p.id} className="btn sm" to={`/m/monitoring/${p.id}`}>{p.name}</Link>)}</>}
        </section>
      </div>
      {canUse(me, 'lager') && <JobMaterial job={j} />}

      {edit && <div><button className="btn danger" onClick={() => void del()}>Auftrag löschen</button></div>}
      {editing && customers.rows && sites.rows && (
        <JobDialog initial={j} customers={customers.rows} sites={sites.rows} people={people} jobs={dayJobs.rows ?? []}
          onClose={() => setEditing(false)} onData={() => { void customers.reload(); void sites.reload(); }}
          onSaved={(_j, note) => { setEditing(false); toast(note ? `${note} Auftrag gespeichert.` : 'Gespeichert.'); void job.reload(); }} />
      )}
      {st.dialog}
      {dialog}
    </AppShell>
  );
}
