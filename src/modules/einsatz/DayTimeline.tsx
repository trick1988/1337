import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import { Avatar } from '../../components/ui';
import { crewOf, onJob, type Job, type Shift } from '../../lib/data';
import { CUP_ICON, TEAM_ICON } from './DayRoute';
import { breaksOf, hhmm, lanes, mins, shiftSpan } from './route';

const LANE = 48;   // Höhe eines Termins in der Zeile; überschneiden sich Termine, liegen sie untereinander

export interface TimelineRow { id: string; label: string; sub: string }

/**
 * Tagesplan als Zeitleiste: die Mitarbeitenden untereinander, ihre Termine rechts davon auf einer Zeitachse,
 * dazu Arbeitszeit und Pausen aus der Personalplanung. Termine lassen sich auf eine andere Uhrzeit (15-Minuten-Takt)
 * oder Person ziehen; ein Klick in eine freie Stelle erfasst einen Auftrag. Die Reihenfolge der Personen ändert man,
 * indem man den Namen gedrückt hält und nach oben oder unten zieht.
 */
export function DayTimeline({ date, rows, jobs, shifts, edit, bind, sortBind, onNew, routeOf, sub, today, narrow, withText }: {
  date: string; rows: TimelineRow[]; jobs: Job[]; shifts: Shift[]; edit: boolean; today: boolean; narrow: boolean;
  bind: (j: Job) => object; sortBind: (id: string) => object; onNew: (assignee: string, time: string) => void;
  routeOf: (rowId: string, list: Job[]) => string | null; sub: (j: Job) => ReactNode; withText: (j: Job, rowId: string) => string;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => setW(el.clientWidth)) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);

  const day = jobs.filter((j) => j.date === date);
  const cols = rows.filter((r) => r.id || day.some((j) => !crewOf(j).length));
  const dayShifts = shifts.filter((s) => s.date === date);
  // Zeitachse: mindestens 07:00–18:00, sonst so weit wie Termine und Pausen reichen (Arbeitszeit ausserhalb wird abgeschnitten)
  const spans = [...day.map((j) => [mins(j.start_time), mins(j.end_time)]), ...breaksOf(dayShifts).map((b) => [b.from, b.to])];
  const t0 = Math.min(7 * 60, ...spans.map((x) => Math.floor(x[0] / 60) * 60));
  const t1 = Math.min(24 * 60, Math.max(18 * 60, ...spans.map((x) => Math.ceil(x[1] / 60) * 60)));
  const hours = (t1 - t0) / 60;
  const nameW = narrow ? 128 : 250;
  // Am Computer passt der ganze Tag in die Breite; auf dem Handy waagrecht blättern
  const hourW = narrow ? 88 : Math.max(52, Math.min(160, Math.floor((w - nameW - 2) / hours) || 72));
  const ppm = hourW / 60;
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { if (!today) return; const t = setInterval(() => setNow(new Date()), 60e3); return () => clearInterval(t); }, [today]);
  const nowMin = now.getHours() * 60 + now.getMinutes();
  // Auf dem Handy zum ersten Termin (bzw. zur aktuellen Uhrzeit) blättern
  const first = day.length ? Math.min(...day.map((j) => mins(j.start_time))) : today ? nowMin : 8 * 60;
  useEffect(() => { if (narrow && wrap.current) wrap.current.scrollLeft = Math.max(0, (first - t0) * ppm - 24); }, [narrow, date]); // eslint-disable-line react-hooks/exhaustive-deps

  const style = { '--name': nameW + 'px', '--hour': hourW + 'px', width: nameW + hours * hourW } as CSSProperties;
  return (
    <div className="tl-wrap" ref={wrap} data-sort-root="">
      <div className="tlx" style={style}>
        <div className="tlx-head">
          <div className="tlx-corner">Mitarbeitende</div>
          <div className="tlx-scale">{Array.from({ length: hours }, (_, i) => <span key={i} style={{ left: i * hourW }}>{hhmm(t0 + i * 60)}</span>)}</div>
        </div>
        {cols.map((r) => {
          const list = day.filter((j) => onJob(j, r.id));
          const open = list.filter((j) => j.status !== 'abgesagt');
          const url = routeOf(r.id, open);
          const own = r.id ? dayShifts.filter((s) => s.profile_id === r.id) : [];
          const sh = shiftSpan(own);
          return (
            <div key={r.id || 'none'} className="tlx-row">
              <div className="tlx-name" {...sortBind(r.id)}>
                <div className="tl-who">
                  {!narrow && (r.id ? <Avatar name={r.label} small /> : <span className="av sm">?</span>)}
                  <span className="who"><b>{r.label}</b>
                    <span>{open.length ? `${open.length} ${open.length === 1 ? 'Einsatz' : 'Einsätze'}` : 'frei'}{sh && !narrow ? ` · ${hhmm(sh.from)}–${hhmm(sh.to)}` : ''}</span></span>
                </div>
                {(url || edit) && (
                  <div className="tl-acts">
                    {url && <a className="iconbtn" href={url} target="_blank" rel="noreferrer" aria-label={`Route von ${r.label} in Google Maps`} title="Route in Google Maps"><Icon d="M3 12h4l3-8 4 16 3-8h4" size={17} /></a>}
                    {edit && <button className="iconbtn" aria-label={`Auftrag für ${r.label}`} title="Neuer Auftrag" onClick={() => onNew(r.id, sh ? hhmm(sh.from) : '08:00')}><Icon name="plus" size={17} /></button>}
                  </div>
                )}
              </div>
              <Lane row={r} date={date} t0={t0} ppm={ppm} width={hours * hourW} edit={edit} onNew={onNew} bind={bind} sub={sub} narrow={narrow} withText={withText}
                jobs={list} shifts={own} now={today && nowMin >= t0 && nowMin <= t1 ? nowMin : null} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Lane({ row, date, t0, ppm, width, edit, onNew, bind, jobs, shifts, now, sub, narrow, withText }: {
  row: TimelineRow; date: string; t0: number; ppm: number; width: number; edit: boolean; narrow: boolean; onNew: (assignee: string, time: string) => void;
  bind: (j: Job) => object; jobs: Job[]; shifts: Shift[]; now: number | null; sub: (j: Job) => ReactNode; withText: (j: Job, rowId: string) => string;
}) {
  const hint = useRef<HTMLDivElement>(null);
  const items = jobs.map((j) => ({ id: j.id, j, from: mins(j.start_time), to: Math.max(mins(j.end_time), mins(j.start_time) + 15) }));
  const lane = lanes(items);
  const depth = Math.max(1, ...[...lane.values()].map((l) => l.of));
  const height = Math.max(narrow ? 80 : 60, depth * LANE + 8);
  const span = shiftSpan(shifts);
  const at = (e: MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(23 * 60 + 30, t0 + Math.floor((e.clientX - r.left) / ppm / 15) * 15));
  };
  const free = (e: MouseEvent) => !(e.target as HTMLElement).closest('.jcard');
  const x = (t: number) => (t - t0) * ppm;
  return (
    <div className="tlx-lane tl-lane" style={{ width, height }} data-drop="" data-drop-assignee={row.id} data-drop-date={date} data-t0={t0} data-ppm={ppm} data-axis="x"
      aria-label={`Zeitleiste ${row.label}`}
      onClick={edit ? (e) => { if (free(e)) onNew(row.id, hhmm(at(e))); } : undefined}
      onMouseMove={edit ? (e) => {
        const h = hint.current; if (!h) return;
        if (!free(e) || document.body.classList.contains('dragmode')) { h.style.display = 'none'; return; }
        const t = at(e);
        h.style.display = 'block'; h.style.left = x(t) + 'px'; h.textContent = `+ ${hhmm(t)}`;
      } : undefined}
      onMouseLeave={() => { if (hint.current) hint.current.style.display = 'none'; }}>
      {/* Arbeitszeit nur im sichtbaren Bereich (eine Nachtschicht ab 22:00 läge sonst rechts neben der Zeitachse) */}
      {span && x(span.from) < width && x(span.to) > 0 && <div className="tl-shift" style={{ left: Math.max(0, x(span.from)), width: Math.min(width, x(span.to)) - Math.max(0, x(span.from)) }} />}
      {breaksOf(shifts).map((b) => {
        const bw = Math.max(10, (b.to - b.from) * ppm);
        return (
          <div key={b.from} className="tl-break" style={{ left: x(b.from), width: bw }} title={`Pause ${hhmm(b.from)}–${hhmm(b.to)}`}>
            <span><svg className="ic" width="12" height="12" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d={CUP_ICON} /></svg>{bw >= 46 && 'Pause'}</span>
            {bw >= 70 && <small>{hhmm(b.from)}–{hhmm(b.to)}</small>}
          </div>
        );
      })}
      {now !== null && <div className="tl-now" style={{ left: x(now) }} aria-hidden="true" />}
      {items.map(({ j, from, to }) => {
        const l = lane.get(j.id)!, cw = (to - from) * ppm - 2, ch = (height - 8) / depth - 4;
        const w = withText(j, row.id), others = crewOf(j).length - 1;
        // Team-Marke «+1» in der Zeitzeile nur, wenn sie ganz hineinpasst; sonst ein kleines Symbol vor dem Titel
        const pill = !!w && cw >= 98, long = cw >= (w ? 145 : 92);
        const team = <svg className="ic" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round"><path d={TEAM_ICON} /></svg>;
        const text = `${j.start_time}–${j.end_time} ${j.title}${w ? ` (${w})` : ''}`;
        return (
          <Link key={j.id} to={`auftrag/${j.id}`} className={'jcard tl-card s-' + j.status + (cw < 92 ? ' tiny' : '')} {...bind(j)} data-from={row.id} aria-label={text}
            title={`${text}\n${String(sub(j) ?? '')}`}
            style={{ left: x(from) + 1, width: cw, top: 4 + l.lane * (ch + 4), height: ch }}>
            <span className="jt">{long ? `${j.start_time}–${j.end_time}` : j.start_time}{pill && <span className="tmark" aria-hidden="true">{team}+{others}</span>}</span>
            <b>{w && !pill && <span className="tmi" aria-hidden="true">{team}</span>}{j.title}</b>
            {ch >= 52 && cw >= 140 && <span className="small">{sub(j)}</span>}
          </Link>
        );
      })}
      {edit && <div ref={hint} className="tl-hint" aria-hidden="true" />}
    </div>
  );
}
