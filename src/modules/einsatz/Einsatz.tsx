import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Empty, Tabs, addr, mapsUrl, routeUrl, tel, useConfirm } from '../../components/kit';
import { Avatar, ErrorBox, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import { crewOf, onJob, type Customer, type CustomerDoc, type Job, type JobStatus, type Machine, type Plan, type PlannerPrefs, type Shift, type Site } from '../../lib/data';
import { firstName } from '../../lib/format';
import { useNarrow, usePeople, useRows } from '../../lib/hooks';
import { canDelete, canPerson, canUse, seesAll } from '../../lib/modules';
import type { ModProps } from '../../pages/ModulePage';
import { JOB_STATUS, WD, addDays, dayLabel, isoWeek, mondayOf, today, weekday } from '../shared';
import { JobDialog, type JobDraft } from './JobDialog';
import { JobMaterial } from '../lager/dialogs';
import { JobBiocides } from '../biozid/dialogs';
import { CompleteDialog } from './Rapport';
import { NotifyDialog } from './Notify';
import { openFile } from '../../lib/files';
import { DayRoute, CUP_ICON, TEAM_ICON, type RoutePerson } from './DayRoute';
import { DayTimeline } from './DayTimeline';
import { useJobDrag, type DropTarget } from './drag';
import { useRowSort } from './sort';
import { NOBODY_COLOR, PERSON_COLORS, breaksOf, hhmm, mins, minutesText, moveTimes } from './route';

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
  const { people, active, name, byId } = usePeople();
  const [view, setView] = useState<'dispo' | 'meine'>(edit ? 'dispo' : 'meine');
  const [mode, setMode] = useState<'woche' | 'tag'>(narrow ? 'tag' : 'woche');
  const [day, setDay] = useState(today());
  const mon = mondayOf(day);
  const week = useRows<Job>('jobs', { gte: ['date', mon], lte: ['date', addDays(mon, 6)], order: ['start_time', 'asc'] });
  // Eigene Einsätze: verantwortlich oder als weitere Person eingeteilt
  const mine = useRows<Job>('jobs', { gte: ['date', today()], lte: ['date', addDays(today(), 21)], order: ['date', 'asc'] }, view === 'meine');
  const customers = useRows<Customer>('customers', { order: ['name', 'asc'] });
  const sites = useRows<Site>('sites');
  // Pausen und Arbeitszeit aus der Personalplanung (sichtbar je nach Recht)
  const shifts = useRows<Shift>('shifts', { gte: ['date', mon], lte: ['date', addDays(mon, 6)] }, canUse(me, 'personalplanung') && view === 'dispo');
  const myShifts = useRows<Shift>('shifts', { eq: { profile_id: me.profile.id }, gte: ['date', today()], lte: ['date', addDays(today(), 21)] }, canUse(me, 'personalplanung') && view === 'meine');
  const [dlg, setDlg] = useState<JobDraft | null>(null);
  const reloadAll = () => { void week.reload(); void mine.reload(); };
  const st = useStatus(reloadAll);

  useEffect(() => { const c = sp.get('neu'); if (c !== null && edit) { setDlg({ customer_id: c || undefined, date: today() }); setSp({}, { replace: true }); } }, [sp, edit, setSp]);
  useEffect(() => { if (narrow) setMode('tag'); }, [narrow]);

  const cName = (id: string | null) => customers.rows?.find((c) => c.id === id)?.name ?? '';
  const siteOf = (id: string | null) => sites.rows?.find((s) => s.id === id);
  const jobs = week.rows ?? [];
  const days = Array.from({ length: jobs.some((j) => weekday(j.date) === 6) ? 7 : 6 }, (_, i) => addDays(mon, i));
  // Eigene Reihenfolge der Mitarbeitenden (Namen gedrückt halten und nach oben oder unten ziehen), pro Person gespeichert
  const prefs = useRows<PlannerPrefs>('planner_prefs', {}, edit);
  const [order, setOrder] = useState<string[] | null>(null);
  const myOrder = order ?? prefs.rows?.[0]?.people_order ?? [];
  const rank = new Map(myOrder.map((id, i) => [id, i]));
  // Disposition: ohne «Alle» nur die Personen, deren Einsätze man sehen darf
  const sorted = active.filter((p) => seesAll(me, 'einsatzplanung') || canPerson(me, 'einsatzplanung', p.id)).map((p, i) => ({ p, k: rank.get(p.id) ?? 1e6 + i })).sort((a, b) => a.k - b.k).map((x) => x.p);
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  function saveOrder(ids: string[]) {
    setOrder(ids);
    saving.current = saving.current.then(async () => {
      try {
        const mine = prefs.rows?.[0] ?? (await backend.list<PlannerPrefs>('planner_prefs'))[0];
        if (mine) await backend.update('planner_prefs', mine.id, { people_order: ids });
        else prefs.setRows([await backend.insert<PlannerPrefs>('planner_prefs', { people_order: ids })]);
        toast('Reihenfolge gespeichert.');
      } catch (e) { toast((e as Error).message, true); }
    });
  }
  const sort = useRowSort(edit, saveOrder);
  const rows = [...sorted.map((p) => ({ id: p.id, label: p.full_name, sub: p.job_title ?? '' })), ...(jobs.some((j) => !crewOf(j).length) ? [{ id: '', label: 'Nicht zugeteilt', sub: '' }] : [])];
  // Feste Farbe pro Person auf Karte und Zeitachse
  const colorOf = (id: string) => (id ? PERSON_COLORS[Math.max(0, people.findIndex((p) => p.id === id)) % PERSON_COLORS.length] : NOBODY_COLOR);
  const routePeople: RoutePerson[] = rows.map((r) => ({ id: r.id, label: r.label, color: colorOf(r.id) }));

  const names = (ids: string[]) => ids.map((x) => firstName(name(x))).join(', ');
  /** «mit Lea, Daniel»: die anderen Mitarbeitenden eines Auftrags, von dieser Zeile aus gesehen (erst wenn die Namen geladen sind) */
  const withText = (j: Job, rowId: string) => { const o = crewOf(j).filter((x) => x !== rowId && byId.has(x)); return rowId && o.length ? `mit ${names(o)}` : ''; };
  /**
   * Einteilung nach dem Ziehen: Die Person, aus deren Zeile der Auftrag gezogen wird, wird durch die Zielperson ersetzt.
   * Die übrigen Mitarbeitenden bleiben. Ist die Zielperson schon dabei, fällt nur die bisherige weg.
   */
  const crewAfter = (j: Job, t: DropTarget) => {
    const crew = crewOf(j), to = t.assignee, from = t.from ?? j.assignee_id ?? '';
    if (to === undefined || to === from) return crew;
    if (!from) return to ? [to, ...crew.filter((x) => x !== to)] : crew;
    return crew.flatMap((x) => (x === from ? (to && !crew.includes(to) ? [to] : []) : [x]));
  };
  /** Verschieben per Ziehen: andere Person, anderer Tag und/oder andere Uhrzeit (15-Minuten-Takt, Dauer bleibt) */
  async function move(j: Job, t: DropTarget) {
    const date = t.date ?? j.date, next = crewAfter(j, t);
    const times = moveTimes(j, t.start);
    const patch = { assignee_id: next[0] ?? null, team_ids: next.slice(1), date, ...times };
    if (next.join() === crewOf(j).join() && j.date === date && j.start_time === times.start_time && j.end_time === times.end_time) return;
    const clash = next.map((p) => ({ p, x: jobs.find((x) => x.id !== j.id && onJob(x, p) && x.date === date && x.status !== 'abgesagt'
      && mins(x.start_time) < mins(times.end_time) && mins(times.start_time) < mins(x.end_time)) })).find((c) => c.x);
    week.setRows((l) => l!.map((x) => (x.id === j.id ? { ...x, ...patch } : x)));
    try {
      await backend.update('jobs', j.id, patch);
      toast(`${j.title} → ${next.length ? names(next) : 'nicht zugeteilt'}, ${dayLabel(date)}, ${times.start_time}–${times.end_time}${clash ? `. Achtung: ${next.length > 1 ? firstName(name(clash.p)) + ' hat zur selben Zeit' : 'überschneidet sich mit'} «${clash.x!.title}»` : ''}`);
    } catch (e) { toast((e as Error).message, true); void week.reload(); }
  }
  const describe = (j: Job, t: DropTarget) => {
    const next = crewAfter(j, t);
    const tm = moveTimes(j, t.start);
    return `${next.length ? next.map((x) => firstName(name(x))).join(' + ') : 'Nicht zugeteilt'} · ${dayLabel(t.date ?? j.date)} · ${tm.start_time}–${tm.end_time}`;
  };
  const drag = useJobDrag(edit, (j, t) => void move(j, t), describe);
  const card = (j: Job, compact = false, rowId = j.assignee_id ?? '') => {
    const s = siteOf(j.site_id), w = withText(j, rowId);
    return (
      <Link key={j.id} to={`auftrag/${j.id}`} className={'jcard s-' + j.status + (compact ? ' compact' : '')} {...drag.bind(j)} data-from={rowId}>
        <span className="jt">{j.start_time}–{j.end_time}</span>
        <b>{j.title}</b>
        <span className="small">{cName(j.customer_id)}{s?.city ? `, ${s.city}` : ''}</span>
        {w && <span className="small tm"><Icon d={TEAM_ICON} size={13} />{w}</span>}
      </Link>
    );
  };
  /** Ablageziel für das Verschieben */
  const drop = (assignee: string | undefined, date: string) => (edit ? { 'data-drop': '', 'data-drop-assignee': assignee, 'data-drop-date': date } : {});
  const routeCard = (
    <DayRoute id="tagesroute" date={day} jobs={jobs} shifts={shifts.rows ?? []} people={routePeople} sites={sites.rows ?? []} cName={cName}
      origin={me.company?.address ?? undefined} onOpen={(id) => nav(`auftrag/${id}`)} title={`Tagesroute · ${dayLabel(day, true)}`} />
  );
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
          <div className="board" data-sort-root="" style={{ gridTemplateColumns: `200px repeat(${days.length}, minmax(150px, 1fr))` }}>
            <div className="bh corner">Mitarbeitende</div>
            {days.map((d) => <div key={d} className={'bh' + (d === today() ? ' today' : '') + (d === day ? ' sel' : '')}><button type="button" className="bhday" aria-pressed={d === day} onClick={() => setDay(d)} title="Route dieses Tages auf der Karte zeigen">{dayLabel(d)}</button></div>)}
            {rows.map((r) => (
              <div key={r.id || 'none'} className="brow">
                <div className="bname" {...sort.bind(r.id)}>{r.id ? <Avatar name={r.label} small /> : <span className="av sm">?</span>}<span className="who"><b>{r.label}</b><span>{r.sub}</span></span></div>
                {days.map((d) => {
                  const list = jobs.filter((j) => onJob(j, r.id) && j.date === d).sort(byTime);
                  return (
                    <div key={d} className={'bcell' + (d === today() ? ' today' : '')} {...drop(r.id, d)}>
                      {list.map((j) => card(j, true, r.id))}
                      {edit && <button className="addin" aria-label={`Auftrag für ${r.label} am ${dayLabel(d)}`} onClick={() => setDlg({ assignee_id: r.id || undefined, date: d })}><Icon name="plus" size={16} /></button>}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          {edit && <p className="muted small">Aufträge verschieben: mit der Maus ziehen, auf Handy und Tablet kurz gedrückt halten und ziehen, auf eine andere Person oder einen anderen Tag. Mit + direkt einen Auftrag für diese Person und diesen Tag erfassen. Reihenfolge der Mitarbeitenden: Namen links gedrückt halten und nach oben oder unten ziehen.</p>}
          <p className="muted small">Tag in der Kopfzeile antippen: Die Termine dieses Tages erscheinen unten auf der Karte.</p>
          {routeCard}
        </>
      )}

      {!loading && view === 'dispo' && mode === 'tag' && (
        <>
          {weekNav}
          <div className="daychips" role="tablist" aria-label="Wochentag">
            {Array.from({ length: 7 }, (_, i) => addDays(mon, i)).map((d) => {
              const n = jobs.filter((j) => j.date === d).length;
              return <button key={d} role="tab" aria-selected={d === day} className={(d === day ? 'on' : '') + (d === today() ? ' today' : '')} onClick={() => setDay(d)} {...drop(undefined, d)}>{WD[weekday(d)]}<b>{Number(d.slice(8))}</b>{n > 0 && <span className="dot">{n}</span>}</button>;
            })}
          </div>
          <DayTimeline date={day} rows={rows} jobs={jobs} shifts={shifts.rows ?? []} edit={edit} today={day === today()} narrow={narrow}
            bind={drag.bind} sortBind={sort.bind} onNew={(a, t) => setDlg({ assignee_id: a || undefined, date: day, start_time: t })}
            routeOf={(_id, list) => routeUrl(dayStops(list), me.company?.address ?? undefined)} withText={withText}
            sub={(j) => { const s = siteOf(j.site_id); return `${cName(j.customer_id)}${s?.city ? `, ${s.city}` : ''}`; }} />
          {edit && <p className="muted small">{narrow ? 'Auftrag kurz gedrückt halten und' : 'Aufträge'} nach links oder rechts (andere Uhrzeit, 15-Minuten-Takt), auf eine andere Person oder oben auf einen anderen Tag ziehen. {narrow ? 'In eine freie Stelle tippen' : 'Klick in eine freie Stelle'}: neuer Auftrag zu dieser Zeit. Reihenfolge der Mitarbeitenden: Namen gedrückt halten und nach oben oder unten ziehen.</p>}
          {routeCard}
        </>
      )}

      {view === 'meine' && (
        <MyJobs jobs={mine.rows && mine.rows.filter((j) => onJob(j, me.profile.id))} cName={cName} withText={(j) => withText(j, me.profile.id)} siteOf={siteOf} origin={me.company?.address ?? undefined} onStatus={st.set} onDone={st.done}
          shifts={myShifts.rows ?? []} sites={sites.rows ?? []} me={me.profile.id} onOpen={(id) => nav(`auftrag/${id}`)} />
      )}

      {dlg && customers.rows && sites.rows && (
        <JobDialog draft={dlg} customers={customers.rows} sites={sites.rows} people={people} jobs={jobs}
          onClose={() => setDlg(null)} onData={() => { void customers.reload(); void sites.reload(); }}
          onSaved={(j, note) => { setDlg(null); toast(`${note ? note + ' ' : ''}Auftrag erfasst${crewOf(j).length ? ` und im Kalender von ${names(crewOf(j))} eingetragen` : ''}.`); setDay(j.date); reloadAll(); if (narrow) nav(`auftrag/${j.id}`); }} />
      )}
      {st.dialog}
    </AppShell>
  );
}

function MyJobs({ jobs, cName, siteOf, origin, onStatus, onDone, shifts, sites, me, onOpen, withText }: {
  jobs: Job[] | null; cName: (id: string | null) => string; withText: (j: Job) => string; siteOf: (id: string | null) => Site | undefined; origin?: string;
  onStatus: (j: Job, s: JobStatus) => void; onDone: (j: Job) => void;
  shifts: Shift[]; sites: Site[]; me: string; onOpen: (id: string) => void;
}) {
  const [mapDay, setMapDay] = useState<string | null>(null);
  if (!jobs) return <Spinner />;
  const open = jobs.filter((j) => j.status !== 'abgesagt');
  if (!open.length) return <Empty icon="M3 5h18v16H3zM3 10h18M8 3v4M16 3v4">Keine Einsätze in den nächsten drei Wochen.</Empty>;
  const dates = [...new Set(open.map((j) => j.date))];
  const shown = mapDay && dates.includes(mapDay) ? mapDay : dates.includes(today()) ? today() : dates[0];
  const label = (d: string) => (d === today() ? 'Heute' : d === addDays(today(), 1) ? 'Morgen' : dayLabel(d, true));
  return (
    <div className="myjobs">
      <DayRoute id="meine-route" date={shown} jobs={open} shifts={shifts} people={[{ id: me, label: 'Meine Route', color: PERSON_COLORS[0] }]} only={me} showList={false}
        sites={sites} cName={cName} origin={origin} onOpen={onOpen} title={`Meine Route · ${label(shown)}`} />
      {dates.map((d) => {
        const list = open.filter((j) => j.date === d).sort(byTime);
        const url = routeUrl(list.map((j) => addr(siteOf(j.site_id))).filter(Boolean), origin);
        // Pausen aus der eigenen Schicht zwischen die Einsätze setzen
        const brk = breaksOf(shifts.filter((x) => x.date === d));
        const items: ({ j: Job } | { b: { from: number; to: number } })[] = [...list.map((j) => ({ j })), ...brk.map((b) => ({ b }))]
          .sort((a, b) => ('j' in a ? mins(a.j.start_time) : a.b.from) - ('j' in b ? mins(b.j.start_time) : b.b.from));
        return (
          <section key={d}>
            <div className="dayhead"><h2>{label(d)}</h2>
              <span className="row wrap">
                <button type="button" className={'btn sm' + (d === shown ? ' on' : '')} aria-pressed={d === shown}
                  onClick={() => { setMapDay(d); document.getElementById('meine-route')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>
                  <Icon d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14" size={16} />Karte</button>
                {url && <a className="btn sm" href={url} target="_blank" rel="noreferrer"><Icon d="M3 12h4l3-8 4 16 3-8h4" size={16} />Route des Tages</a>}
              </span></div>
            {items.map((it) => {
              if ('b' in it) return <div key={'b' + it.b.from} className="mybreak"><Icon d={CUP_ICON} size={16} /><b>Pause</b> {hhmm(it.b.from)}–{hhmm(it.b.to)} <span className="muted small">· {minutesText(it.b.to - it.b.from)}</span></div>;
              const j = it.j;
              const s = siteOf(j.site_id);
              return (
                <div key={j.id} className={'mycard s-' + j.status}>
                  <Link to={`auftrag/${j.id}`} className="mymain">
                    <span className="jt">{j.start_time}–{j.end_time}</span>
                    <b>{j.title}</b>
                    <span>{cName(j.customer_id)}</span>
                    {s && <span className="muted small">{addr(s)}</span>}
                    {j.contact_name && <span className="muted small">Vor Ort: {j.contact_name}</span>}
                    {withText(j) && <span className="small tm"><Icon d={TEAM_ICON} size={14} />{withText(j)}</span>}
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
  // Wartungsauftrag: Anlage beim Kunden (sichtbar mit der Maschinenverwaltung)
  const plant = useRows<Machine>('machines', { eq: { id: j?.machine_id ?? '-' } }, !!j?.machine_id && canUse(me, 'maschinen')).rows?.[0];
  const [editing, setEditing] = useState(false);
  const [notify, setNotify] = useState(false);
  const { confirm, dialog } = useConfirm();
  const st = useStatus(() => void job.reload());
  const s = useMemo(() => sites.rows?.find((x) => x.id === j?.site_id), [sites.rows, j]);
  const c = customers.rows?.find((x) => x.id === j?.customer_id);

  if (job.rows && !j) return <AppShell title="Auftrag" back="/m/einsatzplanung"><Empty>Auftrag nicht gefunden.</Empty></AppShell>;
  if (!j) return <AppShell title="Auftrag" back="/m/einsatzplanung"><ErrorBox msg={job.err} />{!job.err && <Spinner />}</AppShell>;
  const mineJob = onJob(j, me.profile.id);
  const team = crewOf(j).slice(1);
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
            <p className="muted">{j.assignee_id ? <>Mitarbeiter/in: <b>{name(j.assignee_id)}</b>{team.length > 0 && <> · mit {team.map((x, i) => <span key={x}>{i > 0 && ', '}<b>{name(x)}</b></span>)}</>}</> : 'Noch nicht zugeteilt'}</p>
          </div>
        </div>
        {canStatus && j.status !== 'erledigt' && j.status !== 'abgesagt' && (
          <div className="row wrap">
            {j.status === 'geplant' && <button className="btn" onClick={() => void st.set(j, 'unterwegs')}>Ich bin unterwegs</button>}
            <button className="btn pri" onClick={() => st.done(j)}>Erledigt melden</button>
            {edit && <button className="btn" onClick={() => void st.set(j, 'abgesagt')}>Absagen</button>}
          </div>
        )}
        {canStatus && (j.status === 'erledigt' || j.status === 'abgesagt') && (
          <div className="row wrap">
            {j.status === 'erledigt' && <button className="btn sm" onClick={() => setNotify(true)}><Icon name="bell" size={16} />Meldung senden</button>}
            <button className="btn sm" onClick={() => void st.set(j, 'geplant')}>Wieder öffnen</button>
          </div>
        )}
      </section>

      <div className="cogrid">
        <section className="card">
          <h2>Einsatzort</h2>
          {s ? <><p><b>{s.name}</b><br />{where || <span className="muted">Keine Adresse</span>}</p>{s.notes && <p className="note">{s.notes}</p>}</> : <p className="muted">Kein Einsatzort angegeben.</p>}
          {plant && <p className="jplant">Anlage: <Link to={`/m/maschinen/${plant.id}`}><b>{plant.name}</b></Link>{[plant.kind, plant.location].filter(Boolean).map((x) => ` · ${x}`).join('')}
            {j.status !== 'erledigt' && j.status !== 'abgesagt' && <><br /><span className="muted small">Erledigt = Wartung im Protokoll der Anlage, nächster Termin wird gesetzt.</span></>}</p>}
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
      {canUse(me, 'biozid') && <JobBiocides job={j} />}

      {edit && canDelete(me, 'einsatzplanung') && <div><button className="btn danger" onClick={() => void del()}>Auftrag löschen</button></div>}
      {editing && customers.rows && sites.rows && (
        <JobDialog initial={j} customers={customers.rows} sites={sites.rows} people={people} jobs={dayJobs.rows ?? []}
          onClose={() => setEditing(false)} onData={() => { void customers.reload(); void sites.reload(); }}
          onSaved={(_j, note) => { setEditing(false); toast(note ? `${note} Auftrag gespeichert.` : 'Gespeichert.'); void job.reload(); }} />
      )}
      {notify && <NotifyDialog job={j} customer={c} site={s} onClose={() => { setNotify(false); void docs.reload(); }} />}
      {st.dialog}
      {dialog}
    </AppShell>
  );
}
