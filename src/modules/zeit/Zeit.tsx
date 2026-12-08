import { useEffect, useMemo, useState } from 'react';
import { Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Tabs, useConfirm } from '../../components/kit';
import { Avatar, ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import { onJob, type CompanySettings, type Job, type TimeEntry } from '../../lib/data';
import { useRows, usePeople } from '../../lib/hooks';
import { canPerson, canUse, seesOthers } from '../../lib/modules';
import type { ModProps } from '../../pages/ModulePage';
import { addDays, clean, dayLabel, fromMin, isoWeek, mondayOf, nowTime, toMin, today, weekday } from '../shared';

export default function Zeit(p: ModProps) {
  return (
    <Routes>
      <Route index element={<Home {...p} />} />
      <Route path="person/:pid" element={<PersonPage {...p} />} />
    </Routes>
  );
}

// ---------- Rechnen ----------
/** Arbeitszeit eines Eintrags in Minuten (laufende Einträge bis jetzt) */
export const worked = (e: TimeEntry) => {
  const end = e.end_time ? toMin(e.end_time) : e.date === today() ? toMin(nowTime()) : toMin(e.start_time);
  return Math.max(0, end - toMin(e.start_time) - (e.break_min || 0));
};
/** Stunden mit Vorzeichen, z. B. «+1:15 h» */
const hm = (min: number, sign = false) => {
  const a = Math.abs(Math.round(min));
  return `${sign ? (min < 0 ? '−' : '+') : min < 0 ? '−' : ''}${Math.floor(a / 60)}:${String(a % 60).padStart(2, '0')} h`;
};
/** Gesetzliche Mindestpause (ArG Art. 15) als Vorschlag */
const minBreak = (min: number) => (min > 9 * 60 ? 60 : min > 7 * 60 ? 30 : min > 5.5 * 60 ? 15 : 0);
const dailyTarget = (weekly: number, iso: string) => (weekday(iso) < 5 ? (weekly * 60) / 5 : 0);

function useWeekly() {
  const s = useRows<CompanySettings>('company_settings');
  return Number(s.rows?.[0]?.weekly_hours ?? 42);
}
/** Neu zeichnen, solange eine Zeit läuft */
function useTick(on: boolean) {
  const [, set] = useState(0);
  useEffect(() => { if (!on) return; const t = setInterval(() => set((n) => n + 1), 30e3); return () => clearInterval(t); }, [on]);
}

function WeekNav({ mon, setMon }: { mon: string; setMon: (s: string) => void }) {
  const sun = addDays(mon, 6);
  return (
    <div className="weeknav">
      <button className="iconbtn" onClick={() => setMon(addDays(mon, -7))} aria-label="Vorherige Woche"><Icon name="back" /></button>
      <b>KW {isoWeek(mon)} · {dayLabel(mon).slice(4)} – {dayLabel(sun).slice(4)}</b>
      <button className="iconbtn" onClick={() => setMon(addDays(mon, 7))} aria-label="Nächste Woche"><Icon name="chev" /></button>
      {mon !== mondayOf(today()) && <button className="btn sm" onClick={() => setMon(mondayOf(today()))}>Heute</button>}
    </div>
  );
}

// ---------- Seiten ----------
function Home(_: ModProps) {
  const me = useMe();
  // Team: wer die Zeiten anderer sehen darf (Admin, «Alle» oder ausgewählte Personen)
  const team = seesOthers(me, 'zeiterfassung');
  const [tab, setTab] = useState<'mein' | 'team'>('mein');
  const [ver, setVer] = useState(0);
  const bump = () => setVer((v) => v + 1);
  return (
    <AppShell title="Zeiterfassung" back="/">
      {team && <Tabs label="Ansicht" value={tab} onChange={setTab} items={[['mein', 'Meine Zeit'], ['team', 'Team']]} />}
      {tab === 'mein' || !team ? <><Clock ver={ver} onChange={bump} /><Week pid={me.profile.id} ver={ver} onChange={bump} /></> : <Team />}
    </AppShell>
  );
}

function PersonPage(_: ModProps) {
  const { pid = '' } = useParams();
  const { byId } = usePeople();
  const p = byId.get(pid);
  return (
    <AppShell title={p ? `Zeiten · ${p.full_name}` : 'Zeiten'} back="/m/zeiterfassung">
      <Week pid={pid} />
    </AppShell>
  );
}

/** Stempeluhr für die eigene Zeit */
function Clock({ ver, onChange }: { ver: number; onChange: () => void }) {
  const me = useMe();
  const uid = me.profile.id;
  const open = useRows<TimeEntry>('time_entries', { eq: { profile_id: uid, end_time: null } });
  const todays = useRows<TimeEntry>('time_entries', { eq: { profile_id: uid, date: today() } });
  const seeJobs = canUse(me, 'einsatzplanung');
  // Eigene Aufträge von heute (verantwortlich oder als weitere Person eingeteilt)
  const dayJobs = useRows<Job>('jobs', { eq: { date: today() }, order: ['start_time', 'asc'] }, seeJobs);
  const jobs = { rows: dayJobs.rows && dayJobs.rows.filter((j) => onJob(j, uid)) };
  const [job, setJob] = useState('');
  const [busy, setBusy] = useState(false);
  const [fix, setFix] = useState<TimeEntry | null>(null);
  const running = open.rows?.find((e) => e.date === today());
  const stale = open.rows?.find((e) => e.date < today());
  useTick(!!running);
  const total = (todays.rows ?? []).reduce((s, e) => s + worked(e), 0);
  useEffect(() => { if (ver) { void open.reload(); void todays.reload(); } }, [ver]); // eslint-disable-line react-hooks/exhaustive-deps

  async function stamp() {
    setBusy(true);
    try {
      if (running) {
        const end = nowTime();
        await backend.update('time_entries', running.id, { end_time: toMin(end) > toMin(running.start_time) ? end : fromMin(toMin(running.start_time) + 1) });
        toast(`Ausgestempelt um ${end}.`);
      } else {
        await backend.insert('time_entries', { date: today(), start_time: nowTime(), job_id: job || null });
        toast(`Eingestempelt um ${nowTime()}.`);
      }
      onChange();
    } catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
  }

  if (!open.rows || !todays.rows) return <div className="card"><Spinner /></div>;
  return (
    <section className={'card clock' + (running ? ' on' : '')}>
      {stale && (
        <p className="warn">Sie sind seit {dayLabel(stale.date, true)}, {stale.start_time} eingestempelt. <button className="linkbtn" onClick={() => setFix(stale)}>Endzeit eintragen</button></p>
      )}
      <div className="clockmain">
        <div>
          <span className="muted small">{dayLabel(today(), true)}</span>
          <b className="clocktime">{hm(total)}</b>
          <span className="muted">{running ? <>Eingestempelt seit <b>{running.start_time}</b>{running.job_id && jobs.rows?.find((j) => j.id === running.job_id) ? ` · ${jobs.rows.find((j) => j.id === running.job_id)!.title}` : ''}</> : total ? 'heute erfasst' : 'Noch nicht eingestempelt'}</span>
        </div>
        <button className={'btn big ' + (running ? 'stop' : 'pri')} onClick={() => void stamp()} disabled={busy}>
          <Icon d={running ? 'M7 7h10v10H7z' : 'M8 5v14l11-7z'} size={22} />{running ? 'Ausstempeln' : 'Einstempeln'}
        </button>
      </div>
      {!running && seeJobs && jobs.rows && jobs.rows.length > 0 && (
        <div className="fl"><label htmlFor="z-j">Auftrag (optional)</label>
          <select id="z-j" value={job} onChange={(e) => setJob(e.target.value)}><option value="">– ohne Auftrag –</option>{jobs.rows.map((j) => <option key={j.id} value={j.id}>{j.start_time} {j.title}</option>)}</select></div>
      )}
      {running && <p className="muted small">Für die Mittagspause aus- und danach wieder einstempeln.</p>}
      {fix && <EntryDialog pid={uid} initial={fix} onClose={() => setFix(null)} onSaved={() => { setFix(null); onChange(); }} />}
    </section>
  );
}

/** Wochenübersicht einer Person mit Soll/Ist */
function Week({ pid, ver = 0, onChange }: { pid: string; ver?: number; onChange?: () => void }) {
  const me = useMe();
  const [mon, setMon] = useState(() => mondayOf(today()));
  const sun = addDays(mon, 6);
  const q = { eq: { profile_id: pid }, gte: ['date', mon] as [string, string], lte: ['date', sun] as [string, string] };
  const { rows, err, reload } = useRows<TimeEntry>('time_entries', q);
  const seeJobs = canUse(me, 'einsatzplanung');
  const jobs = useRows<Job>('jobs', { gte: ['date', mon], lte: ['date', sun] }, seeJobs);
  const weekly = useWeekly();
  const [dlg, setDlg] = useState<null | { date: string } | TimeEntry>(null);
  useEffect(() => { if (ver) void reload(); }, [ver]); // eslint-disable-line react-hooks/exhaustive-deps
  useTick(!!rows?.some((e) => !e.end_time));
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(mon, i)), [mon]);
  const byDay = useMemo(() => {
    const m = new Map<string, TimeEntry[]>();
    [...(rows ?? [])].sort((a, b) => toMin(a.start_time) - toMin(b.start_time)).forEach((e) => m.set(e.date, [...(m.get(e.date) ?? []), e]));
    return m;
  }, [rows]);
  const ist = (rows ?? []).reduce((s, e) => s + worked(e), 0);
  // Soll nur bis heute zählen, damit der Saldo während der Woche stimmt
  const sollBisHeute = days.filter((d) => d <= today()).reduce((s, d) => s + dailyTarget(weekly, d), 0);
  const soll = days.reduce((s, d) => s + dailyTarget(weekly, d), 0);
  const jobTitle = (id: string | null) => (id ? jobs.rows?.find((j) => j.id === id)?.title : undefined);
  // Eigene Zeiten immer; die anderer nur mit «bearbeiten» für diese Person
  const mayEdit = pid === me.profile.id || canPerson(me, 'zeiterfassung', pid, 'bearbeiten');

  return (
    <section className="card">
      <div className="sechead">
        <WeekNav mon={mon} setMon={setMon} />
        {mayEdit && <button className="btn sm" onClick={() => setDlg({ date: today() >= mon && today() <= sun ? today() : mon })}><Icon name="plus" size={16} />Zeit nachtragen</button>}
      </div>
      <div className="sums">
        <span><span className="muted small">Ist</span><b>{hm(ist)}</b></span>
        <span><span className="muted small">Soll Woche</span><b>{hm(soll)}</b></span>
        <span><span className="muted small">Saldo bis heute</span><b className={ist - sollBisHeute < 0 ? 'neg' : 'pos'}>{hm(ist - sollBisHeute, true)}</b></span>
      </div>
      <ErrorBox msg={err} />
      {!rows && !err && <Spinner />}
      {rows && (
        <div className="zdays">
          {days.filter((d) => weekday(d) < 5 || byDay.has(d)).map((d) => {
            const list = byDay.get(d) ?? [];
            const sum = list.reduce((s, e) => s + worked(e), 0);
            const target = dailyTarget(weekly, d);
            return (
              <div key={d} className={'zday' + (d === today() ? ' today' : '')}>
                <span className="zdl"><b>{dayLabel(d)}</b>{target > 0 && <span className="muted small">Soll {hm(target)}</span>}</span>
                <span className="zents">
                  {list.map((e) => (
                    <button key={e.id} className={'zent' + (e.end_time ? '' : ' run')} onClick={() => setDlg(e)} disabled={!mayEdit} title={e.note ?? undefined}>
                      {e.start_time}–{e.end_time ?? 'läuft'}{e.break_min ? ` · ${e.break_min}′ Pause` : ''}{jobTitle(e.job_id) ? ` · ${jobTitle(e.job_id)}` : ''}
                    </button>
                  ))}
                  {!list.length && d <= today() && target > 0 && <span className="muted small">keine Zeit erfasst</span>}
                  {mayEdit && <button className="zadd" onClick={() => setDlg({ date: d })} aria-label={`Zeit am ${dayLabel(d)} erfassen`}>+</button>}
                </span>
                <b className="zsum">{sum ? hm(sum) : '–'}</b>
              </div>
            );
          })}
        </div>
      )}
      {dlg && mayEdit && <EntryDialog pid={pid} initial={'id' in dlg ? dlg : undefined} date={'id' in dlg ? undefined : dlg.date} others={rows ?? []}
        onClose={() => setDlg(null)} onSaved={() => { setDlg(null); if (onChange) onChange(); else void reload(); }} />}
    </section>
  );
}

function EntryDialog({ pid, initial, date, others = [], onClose, onSaved }: { pid: string; initial?: TimeEntry; date?: string; others?: TimeEntry[]; onClose: () => void; onSaved: () => void }) {
  const me = useMe();
  const [f, setF] = useState({
    date: initial?.date ?? date ?? today(), start_time: initial?.start_time ?? '07:30', end_time: initial?.end_time ?? (initial ? nowTime() : '12:00'),
    break_min: String(initial?.break_min ?? 0), job_id: initial?.job_id ?? '', note: initial?.note ?? ''
  });
  const seeJobs = canUse(me, 'einsatzplanung');
  const dayJobs = useRows<Job>('jobs', { eq: { date: f.date }, order: ['start_time', 'asc'] }, seeJobs);
  const jobs = { rows: dayJobs.rows && dayJobs.rows.filter((j) => onJob(j, pid)) };
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { confirm, dialog } = useConfirm();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((o) => ({ ...o, [k]: e.target.value }));
  const span = toMin(f.end_time) - toMin(f.start_time);
  const brk = Number(f.break_min) || 0;
  const need = minBreak(span);
  const clash = others.find((o) => o.id !== initial?.id && o.date === f.date && toMin(o.start_time) < toMin(f.end_time) && toMin(f.start_time) < (o.end_time ? toMin(o.end_time) : 24 * 60));

  async function save() {
    setErr(null);
    if (!f.end_time || span <= 0) { setErr('Die Endzeit muss nach der Startzeit liegen.'); return; }
    if (brk < 0 || brk >= span) { setErr('Die Pause ist länger als die Arbeitszeit.'); return; }
    setBusy(true);
    try {
      const row = clean({ ...f, break_min: brk, job_id: f.job_id || null, profile_id: pid });
      if (initial) await backend.update('time_entries', initial.id, row); else await backend.insert('time_entries', row);
      toast('Zeit gespeichert.'); onSaved();
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  async function del() {
    if (!initial || !(await confirm(`Eintrag ${initial.start_time}–${initial.end_time ?? ''} vom ${dayLabel(initial.date)} löschen?`))) return;
    try { await backend.remove('time_entries', initial.id); toast('Eintrag gelöscht.'); onSaved(); } catch (e) { setErr((e as Error).message); }
  }
  return (
    <Modal title={initial ? 'Zeit bearbeiten' : 'Zeit erfassen'} onClose={onClose}
      footer={<>{initial && (pid === me.profile.id || canPerson(me, 'zeiterfassung', pid, 'loeschen')) && <button className="btn danger" onClick={() => void del()}>Löschen</button>}<span className="sp" /><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="te" disabled={busy}>Speichern</button></>}>
      <form id="te" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="fl"><label htmlFor="te-d">Datum</label><input id="te-d" type="date" required value={f.date} onChange={set('date')} max={addDays(today(), 31)} /></div>
        <div className="row2">
          <div className="fl"><label htmlFor="te-s">Von</label><input id="te-s" type="time" required value={f.start_time} onChange={set('start_time')} /></div>
          <div className="fl"><label htmlFor="te-e">Bis</label><input id="te-e" type="time" required value={f.end_time} onChange={set('end_time')} /></div>
        </div>
        <div className="fl"><label htmlFor="te-b">Pause in Minuten</label><input id="te-b" type="number" min={0} step={5} inputMode="numeric" value={f.break_min} onChange={set('break_min')} />
          {span > 0 && <span className="muted small">Arbeitszeit {hm(span - brk)}{need > brk ? ` · Hinweis: Über ${({ 15: '5½', 30: '7', 60: '9' } as Record<number, string>)[need]} Stunden sind mindestens ${need} Minuten Pause vorgeschrieben.` : ''}</span>}</div>
        {seeJobs && jobs.rows && jobs.rows.length > 0 && (
          <div className="fl"><label htmlFor="te-j">Auftrag</label><select id="te-j" value={f.job_id} onChange={set('job_id')}><option value="">– ohne Auftrag –</option>{jobs.rows.map((j) => <option key={j.id} value={j.id}>{j.start_time} {j.title}</option>)}</select></div>
        )}
        <div className="fl"><label htmlFor="te-n">Bemerkung</label><input id="te-n" value={f.note} onChange={set('note')} placeholder="z. B. Weiterbildung, Werkstatt" /></div>
        {clash && <p className="warn">Überschneidet sich mit {clash.start_time}–{clash.end_time ?? 'läuft'}.</p>}
        <ErrorBox msg={err} />
      </form>
      {dialog}
    </Modal>
  );
}

/** Teamübersicht: alle Personen, deren Zeiten man sehen darf */
function Team() {
  const nav = useNavigate();
  const me = useMe();
  const active = usePeople().active.filter((p) => canPerson(me, 'zeiterfassung', p.id));
  const [mon, setMon] = useState(() => mondayOf(today()));
  const sun = addDays(mon, 6);
  const { rows, err } = useRows<TimeEntry>('time_entries', { gte: ['date', mon], lte: ['date', sun] });
  const weekly = useWeekly();
  const { name } = usePeople();
  useTick(!!rows?.some((e) => !e.end_time));
  const days = Array.from({ length: 7 }, (_, i) => addDays(mon, i)).filter((d, i) => i < 5 || rows?.some((e) => e.date === d));
  const sollBisHeute = days.filter((d) => d <= today()).reduce((s, d) => s + dailyTarget(weekly, d), 0);
  const sum = (pid: string, d?: string) => (rows ?? []).filter((e) => e.profile_id === pid && (!d || e.date === d)).reduce((s, e) => s + worked(e), 0);

  function csv() {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [['Mitarbeiter/in', 'Datum', 'Von', 'Bis', 'Pause (Min.)', 'Stunden', 'Bemerkung'].join(';'),
      ...[...(rows ?? [])].sort((a, b) => name(a.profile_id).localeCompare(name(b.profile_id)) || a.date.localeCompare(b.date) || toMin(a.start_time) - toMin(b.start_time))
        .map((e) => [name(e.profile_id), e.date.split('-').reverse().join('.'), e.start_time, e.end_time ?? '', e.break_min, (worked(e) / 60).toFixed(2), e.note ?? ''].map(esc).join(';'))];
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = `Zeiten-KW${isoWeek(mon)}-${mon.slice(0, 4)}.csv`;
    a.click();
  }

  return (
    <section className="card">
      <div className="sechead">
        <WeekNav mon={mon} setMon={setMon} />
        <button className="btn sm" onClick={csv} disabled={!rows?.length}><Icon d="M12 4v11M7 10l5 5 5-5M5 20h14" size={16} />CSV für Lohn</button>
      </div>
      <ErrorBox msg={err} />
      {!rows && !err && <Spinner />}
      {rows && (
        <div className="tw">
          <table className="t stack zteam">
            <thead><tr><th>Mitarbeiter/in</th>{days.map((d) => <th key={d} className={d === today() ? 'today' : ''}>{dayLabel(d)}</th>)}<th>Woche</th><th>Saldo</th></tr></thead>
            <tbody>
              {active.map((p) => {
                const run = rows.find((e) => e.profile_id === p.id && !e.end_time && e.date === today());
                const tot = sum(p.id);
                return (
                  <tr key={p.id} onClick={() => nav(`person/${p.id}`)} className="click">
                    <td><span className="pcell"><Avatar name={p.full_name} small /><span><b>{p.full_name}</b>{run && <span className="runbadge">seit {run.start_time}</span>}</span></span></td>
                    {days.map((d) => <td key={d} data-l={dayLabel(d)} className={d === today() ? 'today' : ''}>{sum(p.id, d) ? hm(sum(p.id, d)).replace(' h', '') : '–'}</td>)}
                    <td data-l="Woche"><b>{hm(tot)}</b></td>
                    <td data-l="Saldo bis heute" className={tot - sollBisHeute < 0 ? 'neg' : 'pos'}>{hm(tot - sollBisHeute, true)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted small">Soll {weekly} h pro Woche (Mo–Fr). Zeile antippen für Details{canPerson(me, 'zeiterfassung', active.find((p) => p.id !== me.profile.id)?.id, 'bearbeiten') ? ' und Korrekturen' : ''}.</p>
    </section>
  );
}
