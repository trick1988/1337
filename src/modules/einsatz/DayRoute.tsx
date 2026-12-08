import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useMe } from '../../auth/AuthContext';
import { Icon } from '../../components/Icon';
import { addr, routeUrl } from '../../components/kit';
import { backend } from '../../lib/backend';
import { crewOf, onJob, type Job, type Shift, type Site } from '../../lib/data';
import { parsePlace } from '../../lib/geo';
import { canUse } from '../../lib/modules';
import { RouteMap, type MapData } from './RouteMap';
import { breaksOf, hhmm, minutesText, planDay, shiftSpan, type Pt } from './route';

export interface RoutePerson { id: string; label: string; color: string }

export const CUP_ICON = 'M4 8h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 9h1.5a2.5 2.5 0 0 1 0 5H17M7 3v2M11 3v2';
/** Symbol für Aufträge mit mehreren Mitarbeitenden */
export const TEAM_ICON = 'M16 21v-2a4 4 0 0 0-8 0v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M20 21v-2a3.5 3.5 0 0 0-2.5-3.4M16.5 3.3a4 4 0 0 1 0 7.4';
const HOUSE_ICON = 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z';
const where = (s: Site | undefined) => (s ? { street: s.street, zip: s.zip, city: s.city } : null);
const placeOf = (s: Site) => `${s.id}|${addr(s)}`;

/**
 * Tageskarte: Termine eines Tages vom ersten bis zum letzten, mit Pausen, als Route auf der Landeskarte
 * und als zeitliche Liste. Für die Disposition mit allen Mitarbeitenden, für Mitarbeitende unterwegs mit der eigenen Route.
 */
export function DayRoute({ date, jobs, shifts, people, sites, cName, origin, only, onOpen, title, showList = true, id }: {
  date: string; jobs: Job[]; shifts: Shift[]; people: RoutePerson[]; sites: Site[]; cName: (id: string | null) => string;
  origin?: string; only?: string; onOpen: (id: string) => void; title: ReactNode; showList?: boolean; id?: string;
}) {
  const me = useMe();
  const canSave = canUse(me, 'einsatzplanung', true) || canUse(me, 'kunden', true);
  const canShifts = canUse(me, 'personalplanung');
  const [sel, setSel] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [found, setFound] = useState<Record<string, Pt | null>>({});
  const [home, setHome] = useState<Pt | null>(null);
  const [busy, setBusy] = useState(0);
  const tried = useRef(new Set<string>());

  const open = useMemo(() => jobs.filter((j) => j.date === date && j.status !== 'abgesagt' && (!only || onJob(j, only))), [jobs, date, only]);
  const siteById = useMemo(() => new Map(sites.map((s) => [s.id, s])), [sites]);
  const persons = useMemo(() => people.filter((p) => open.some((j) => onJob(j, p.id))), [people, open]);
  // Ein Auftrag zu zweit steht in der Route jeder Person: Punkte und Listeneinträge pro Person unterscheiden
  const stopKey = (pid: string, jid: string) => `${pid}|${jid}`;
  const labelOf = (pid: string) => people.find((x) => x.id === pid)?.label ?? '';
  const shown = sel && persons.some((p) => p.id === sel) ? persons.filter((p) => p.id === sel) : persons;

  // Koordinaten: gespeichert am Einsatzort, sonst über die amtliche Adresssuche suchen (und speichern, wenn erlaubt)
  const daySites = useMemo(() => [...new Set(open.map((j) => j.site_id).filter((x): x is string => !!x))].map((x) => siteById.get(x)).filter((s): s is Site => !!s), [open, siteById]);
  useEffect(() => {
    for (const s of daySites) {
      if (s.lat != null && s.lng != null) continue;
      const k = placeOf(s);
      if (tried.current.has(k)) continue;
      tried.current.add(k);
      if (!s.street && !s.zip && !s.city) { setFound((o) => ({ ...o, [k]: null })); continue; }
      setBusy((n) => n + 1);
      void backend.geocode(where(s)!).then(async (g) => {
        setFound((o) => ({ ...o, [k]: g }));
        if (g && canSave) await backend.update('sites', s.id, { lat: g.lat, lng: g.lng, geo_approx: g.approx }).catch(() => undefined);
      }).finally(() => setBusy((n) => n - 1));
    }
  }, [daySites, canSave]);
  useEffect(() => {
    let live = true;
    setHome(null);
    if (origin) void backend.geocode(parsePlace(origin)).then((g) => { if (live) setHome(g); });
    return () => { live = false; };
  }, [origin]);

  const ptOf = useMemo(() => (j: Job): Pt | null => {
    const s = j.site_id ? siteById.get(j.site_id) : undefined;
    if (!s) return null;
    if (s.lat != null && s.lng != null) return { lat: s.lat, lng: s.lng, approx: !!s.geo_approx };
    return found[placeOf(s)] ?? null;
  }, [siteById, found]);

  const plans = useMemo(() => shown.map((p) => {
    const ps = p.id ? shifts.filter((s) => s.profile_id === p.id && s.date === date) : [];
    return { p, shift: shiftSpan(ps), plan: planDay(open.filter((j) => onJob(j, p.id)), breaksOf(ps), ptOf, home) };
  }), [shown, shifts, date, open, ptOf, home]);

  const data = useMemo<MapData>(() => ({
    home: home && origin ? { ...home, label: `Start: ${origin}` } : null,
    lines: plans.map(({ p, plan }) => ({ id: p.id || 'none', color: p.color, pts: plan.line.map((x) => [x.lat, x.lng] as [number, number]) })),
    // Pausen auf der Karte nur bei einer Person, sonst überdecken sich die Beschriftungen (in der Liste stehen sie immer)
    breaks: plans.length !== 1 ? [] : plans.flatMap(({ p, plan }) => plan.breaks.filter((b) => b.pt).map((b) => ({ id: `${p.id}-${b.from}`, lat: b.pt!.lat, lng: b.pt!.lng, color: p.color, label: `Pause ${hhmm(b.from)}–${hhmm(b.to)}` }))),
    stops: plans.flatMap(({ p, plan }) => plan.jobs.filter((x) => x.pt).map((x) => ({
      id: stopKey(p.id, x.job.id), lat: x.pt!.lat, lng: x.pt!.lng, n: x.n, color: p.color, title: x.job.title, approx: x.pt!.approx,
      lines: [`${x.job.start_time}–${x.job.end_time}${only ? '' : ' · ' + p.label}`, cName(x.job.customer_id), addr(x.job.site_id ? siteById.get(x.job.site_id) : null)].filter(Boolean)
    })))
  }), [plans, home, origin, only, cName, siteById]);

  const all = plans.flatMap((x) => x.plan.jobs);
  const missing = all.filter((x) => !x.pt).length;
  const approx = all.filter((x) => x.pt?.approx).length;
  const anyBreak = plans.some((x) => x.plan.breaks.length);
  const searching = busy > 0;

  return (
    <section className="card droute" id={id} aria-label="Tagesroute">
      <div className="dr-head">
        <h2>{title}</h2>
        {!only && persons.length > 1 && (
          <div className="dr-chips" role="group" aria-label="Route von">
            <button type="button" aria-pressed={!sel} className={!sel ? 'on' : ''} onClick={() => setSel(null)}>Alle <span className="cnt">{open.length}</span></button>
            {persons.map((p) => (
              <button key={p.id || 'none'} type="button" aria-pressed={sel === p.id} className={sel === p.id ? 'on' : ''} onClick={() => setSel(sel === p.id ? null : p.id)}>
                <span className="pdot" style={{ background: p.color }} />{p.label}<span className="cnt">{open.filter((j) => onJob(j, p.id)).length}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      {!open.length ? <p className="muted">Keine Termine an diesem Tag.</p> : (
        <>
          <div className={'dr-body' + (showList ? ' two' : '')}>
            <RouteMap data={data} focus={focus} onPick={setFocus} onOpen={(sid) => onOpen(sid.split('|').pop()!)} label={`Karte der Termine, ${typeof title === 'string' ? title : ''}`} />
            {showList && (
              <div className="dr-list">
                {plans.map(({ p, plan, shift }) => {
                  const first = plan.jobs[0], last = plan.jobs[plan.jobs.length - 1];
                  const url = routeUrl(plan.jobs.map((x) => addr(x.job.site_id ? siteById.get(x.job.site_id) : null)).filter(Boolean), origin);
                  return (
                    <section key={p.id || 'none'} className="rl-person">
                      <div className="rl-head">
                        <span className="pdot" style={{ background: p.color }} />
                        <span className="who"><b>{p.label}</b><span>{plan.jobs.length} {plan.jobs.length === 1 ? 'Termin' : 'Termine'}{first ? ` · ${first.job.start_time}–${last.job.end_time}` : ''}{shift ? ` · Schicht ${hhmm(shift.from)}–${hhmm(shift.to)}` : ''}{plan.km >= 1 ? ` · ca. ${Math.round(plan.km)} km` : ''}</span></span>
                        {url && <a className="btn sm" href={url} target="_blank" rel="noreferrer">Google Maps</a>}
                      </div>
                      <ol className="rlist">
                        {origin && <li className="r-start"><span className="rno home"><Icon d={HOUSE_ICON} size={14} /></span><span className="muted small">Start: {origin}</span></li>}
                        {plan.stops.map((x) => x.kind === 'job' ? (
                          <li key={x.job.id} className={'r-job' + (focus === stopKey(p.id, x.job.id) ? ' on' : '')}>
                            <button type="button" className="r-main" onClick={() => setFocus(stopKey(p.id, x.job.id))} disabled={!x.pt} title={x.pt ? 'Auf der Karte zeigen' : undefined}>
                              <span className="rno" style={{ background: p.color }}>{x.n}</span>
                              <span className="r-txt">
                                <span><span className="jt">{x.job.start_time}–{x.job.end_time}</span> <b>{x.job.title}</b></span>
                                <span className="muted small">{[cName(x.job.customer_id), addr(x.job.site_id ? siteById.get(x.job.site_id) : null)].filter(Boolean).join(' · ') || 'Ohne Einsatzort'}</span>
                                {crewOf(x.job).length > 1 && <span className="small tm"><Icon d={TEAM_ICON} size={13} />mit {crewOf(x.job).filter((o) => o !== p.id).map(labelOf).filter(Boolean).join(', ')}</span>}
                                {(!x.pt || x.pt.approx || x.clash || x.inBreak) && (
                                  <span className="r-tags">
                                    {!x.pt && <span className="pill">{x.job.site_id && searching ? 'Adresse wird gesucht …' : 'Nicht auf der Karte'}</span>}
                                    {x.pt?.approx && <span className="pill">Lage ungefähr</span>}
                                    {x.clash && <span className="pill amber">Überschneidung</span>}
                                    {x.inBreak && <span className="pill amber">In der Pause</span>}
                                  </span>
                                )}
                              </span>
                            </button>
                            <button type="button" className="iconbtn" aria-label={`Auftrag «${x.job.title}» öffnen`} onClick={() => onOpen(x.job.id)}><Icon name="chev" size={18} /></button>
                          </li>
                        ) : x.kind === 'break' ? (
                          <li key={'b' + x.from} className="r-break"><span className="rno brk"><Icon d={CUP_ICON} size={14} /></span><span><b>Pause</b> {hhmm(x.from)}–{hhmm(x.to)} <span className="muted small">· {minutesText(x.to - x.from)}</span></span></li>
                        ) : (
                          <li key={'f' + x.from} className="r-free"><span>{minutesText(x.to - x.from)} frei</span></li>
                        ))}
                      </ol>
                    </section>
                  );
                })}
              </div>
            )}
          </div>
          <p className="muted small dr-note">
            Linien: Reihenfolge der Termine als Luftlinie{home ? ' ab der Firmenadresse' : ''}. Die Fahrstrecke zeigt Google Maps.{plans.length > 1 && anyBreak ? ' Pausen auf der Karte: Person oben wählen.' : ''}
            {approx > 0 && ' Gestrichelter Rand: Lage ungefähr (Adresse nicht genau gefunden).'}
            {missing > 0 && !searching && ` ${missing === 1 ? 'Ein Termin ist' : missing + ' Termine sind'} nicht auf der Karte (ohne Einsatzort oder Adresse nicht gefunden).`}
            {!anyBreak && (canShifts ? ' Pausen erscheinen, sobald in der Personalplanung eine Schicht mit Pause eingetragen ist.' : ' Pausen kommen aus der Personalplanung.')}
          </p>
        </>
      )}
    </section>
  );
}
