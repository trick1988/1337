// Personalplanung: Gruppen (z. B. Gruppe A / B), Schichten mit Pausen, Tages-, Wochen- und Monatsansicht.
// Admin plant alle, Teamleiter («Darf bearbeiten») ihre Gruppen und die vom Admin freigegebenen Personen.
// Mitarbeitende sehen ihren eigenen Plan und, falls freigegeben, den Plan ausgewählter Personen (nur ansehen).
// Die Regeln gelten in der Datenbank (0003_personalplanung.sql), hier wird nur angezeigt, was erlaubt ist.
import { Fragment, useMemo, useState } from 'react';
import { useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Empty, Tabs } from '../../components/kit';
import { Avatar, ErrorBox, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { Absence, AbsentPerson, Shift, ShiftGroup, ShiftGroupMember, ShiftType } from '../../lib/data';
import { dateCH, localISO } from '../../lib/format';
import { usePeople, useRows } from '../../lib/hooks';
import { canPerson, moduleByKey, seesOthers } from '../../lib/modules';
import {
  type View, WD, addDays, breaksText, clash, daysBetween, hm, hoursText, ink, nextShift, overnight, parseISO,
  range, rangeLabel, shiftBy, span, timeText, toMin, weekday, whenText, workMin
} from '../../lib/shifts';
import type { Employee } from '../../lib/types';
import type { ModProps } from '../../pages/ModulePage';
import { Abwesenheiten, useAbsent, usePlans } from '../personal/Abwesenheiten';
import { absentOn, absentText, kindCode } from '../personal/absences';
import { BulkDialog, GroupDialog, type Section, ShiftDialog, TypeDialog } from './dialogs';

const today = () => localISO(new Date());
type Tab = 'plan' | 'mein' | 'gruppen' | 'arten' | 'abw';
type Dlg = null | { k: 'shift'; s?: Shift; preset?: { profile_id: string; date: string } } | { k: 'bulk' } | { k: 'group'; g?: ShiftGroup } | { k: 'type'; t?: ShiftType };

export default function Personalplanung({ edit }: ModProps) {
  const me = useMe();
  const uid = me.profile.id;
  const isAdmin = me.profile.role === 'admin';
  // Ohne «bearbeiten»: den Plan freigegebener Personen nur ansehen
  const viewer = !edit && seesOthers(me, 'personalplanung');
  const [tab, setTab] = useState<Tab>(edit ? 'plan' : 'mein');
  const [view, setView] = useState<View>('woche');
  const [cur, setCur] = useState(today());
  const [gsel, setGsel] = useState('alle');
  const [dlg, setDlg] = useState<Dlg>(null);
  const [from, to] = range(view, cur);

  const groups = useRows<ShiftGroup>('shift_groups', { order: ['name', 'asc'] });
  const members = useRows<ShiftGroupMember>('shift_group_members');
  const types = useRows<ShiftType>('shift_types', { order: ['start_time', 'asc'] });
  const shifts = useRows<Shift>('shifts', { gte: ['date', addDays(from, -1)], lte: ['date', addDays(to, 1)], order: ['date', 'asc'] });
  const { active, byId } = usePeople();
  // Abwesenheiten (0044_abwesenheiten.sql): im Plan anzeigen; offene Anträge, die ich bewillige
  const absent = useAbsent(from, to, tab === 'plan' || tab === 'mein');
  const plans = usePlans();
  const openAbs = useRows<Absence>('absences', { eq: { status: 'offen' } }, edit);
  const pendingAbs = (openAbs.rows ?? []).filter((a) => plans(a.profile_id)).length;
  const err = groups.err ?? members.err ?? types.err ?? shifts.err;
  const loading = !groups.rows || !members.rows || !types.rows || !shifts.rows;

  const typeById = useMemo(() => new Map((types.rows ?? []).map((t) => [t.id, t])), [types.rows]);
  const myGroups = useMemo(() => (groups.rows ?? []).filter((g) => isAdmin || g.leader_id === uid), [groups.rows, isAdmin, uid]);
  const memberOf = (members.rows ?? []).some((m) => m.profile_id === uid);
  const people = useMemo(() => active.filter((p) => p.role !== 'superadmin'), [active]);

  // Zeilen des Plans: pro Gruppe ihre aktiven Mitglieder; der Admin sieht zusätzlich alle ohne Gruppe
  const allSections = useMemo<Section[]>(() => {
    const act = new Map(people.map((p) => [p.id, p]));
    const seen = new Set<string>();
    const out: Section[] = myGroups.map((g) => {
      const ppl = (members.rows ?? []).filter((m) => m.group_id === g.id).map((m) => act.get(m.profile_id)).filter((p): p is Employee => !!p && !seen.has(p.id))
        .sort((a, b) => a.full_name.localeCompare(b.full_name));
      ppl.forEach((p) => seen.add(p.id));
      return { key: g.id, title: g.name, color: g.color, group: g, people: ppl };
    });
    if (isAdmin) {
      const inAny = new Set((members.rows ?? []).map((m) => m.profile_id));
      const rest = people.filter((p) => !inAny.has(p.id));
      if (rest.length) out.push({ key: 'ohne', title: 'Ohne Gruppe', color: '#94A3B8', group: null, people: rest });
    } else {
      // Vom Admin freigegebene Personen (Rechte: «Wessen Einträge»), soweit nicht schon in einer eigenen Gruppe
      const extra = people.filter((p) => p.id !== uid && !seen.has(p.id) && canPerson(me, 'personalplanung', p.id, edit ? 'bearbeiten' : 'sehen'));
      if (extra.length) out.push({ key: 'frei', title: me.perms.personalplanung?.scope === 'alle' ? 'Weitere Mitarbeitende' : 'Freigegebene Personen', color: '#94A3B8', group: null, people: extra });
    }
    return out;
  }, [myGroups, members.rows, people, isAdmin, uid, me, edit]);
  const sections = gsel === 'alle' ? allSections : allSections.filter((s) => s.key === gsel);
  const plannable = useMemo(() => {
    const m = new Map<string, Employee>();
    allSections.forEach((s) => s.people.forEach((p) => m.set(p.id, p)));
    return [...m.values()].sort((a, b) => a.full_name.localeCompare(b.full_name));
  }, [allSections]);

  const reload = () => { void shifts.reload(); };
  const reloadAll = () => { void groups.reload(); void members.reload(); void types.reload(); void shifts.reload(); };
  const done = (msg: string, all = false) => { setDlg(null); toast(msg); if (all) reloadAll(); else reload(); };

  async function copyWeek() {
    const ids = new Set(sections.flatMap((s) => s.people.map((p) => p.id)));
    try {
      const prev = (await backend.list<Shift>('shifts', { gte: ['date', addDays(from, -7)], lte: ['date', addDays(to, -7)] })).filter((s) => ids.has(s.profile_id));
      if (!prev.length) { toast('In der Vorwoche ist für diese Personen nichts geplant.'); return; }
      const placed = await backend.list<Shift>('shifts', { gte: ['date', addDays(from, -1)], lte: ['date', addDays(to, 1)] });
      let n = 0, skip = 0;
      for (const s of prev) {
        const row = { profile_id: s.profile_id, type_id: s.type_id, date: addDays(s.date, 7), start_time: hm(s.start_time), end_time: hm(s.end_time), label: s.label, note: s.note, breaks: s.breaks };
        if (clash(row, placed)) { skip++; continue; }
        try { placed.push(await backend.insert<Shift>('shifts', row)); n++; } catch { skip++; }
      }
      toast(`${n} ${n === 1 ? 'Schicht' : 'Schichten'} aus der Vorwoche übernommen${skip ? `, ${skip} übersprungen (schon eingeplant)` : ''}.`);
      reload();
    } catch (e) { toast((e as Error).message, true); }
  }

  const tabs: [Tab, string, number?][] = edit
    ? [['plan', 'Schichtplan'], ...(memberOf ? [['mein', 'Mein Plan'] as [Tab, string]] : []), ['abw', 'Abwesenheiten', pendingAbs], ['gruppen', 'Gruppen'], ['arten', 'Schichtarten']]
    : viewer ? [['mein', 'Mein Plan'], ['plan', 'Team']] : [];
  const actions = edit && (tab === 'plan' || tab === 'gruppen' || tab === 'arten') && (
    tab === 'plan' ? <button className="btn pri" disabled={!plannable.length} onClick={() => setDlg({ k: 'bulk' })}><Icon name="plus" size={18} /><span className="hide-s">Einteilen</span></button>
      : tab === 'gruppen' ? <button className="btn pri" onClick={() => setDlg({ k: 'group' })}><Icon name="plus" size={18} /><span className="hide-s">Neue Gruppe</span></button>
        : <button className="btn pri" onClick={() => setDlg({ k: 'type' })}><Icon name="plus" size={18} /><span className="hide-s">Neue Schichtart</span></button>
  );
  const leaders = people.filter((p) => p.role === 'admin' || p.perms.personalplanung?.edit);
  const allShifts = shifts.rows ?? [];

  return (
    <AppShell title="Personalplanung" back="/" actions={actions}>
      {tabs.length > 0 && <Tabs label="Bereich" value={tab} onChange={setTab} items={tabs} />}
      <ErrorBox msg={err} />
      {loading && !err && <Spinner />}
      {!loading && tab === 'mein' && (
        <MyPlan uid={uid} view={view} setView={setView} cur={cur} setCur={setCur} shifts={allShifts.filter((s) => s.profile_id === uid)} typeById={typeById} absent={absent.rows}
          groups={(groups.rows ?? []).filter((g) => (members.rows ?? []).some((m) => m.group_id === g.id && m.profile_id === uid))} />
      )}
      {!loading && tab === 'plan' && viewer && !allSections.length && <Empty icon={moduleByKey('personalplanung')!.icon}>Keine weiteren Personen freigegeben.</Empty>}
      {!loading && tab === 'plan' && (edit || (viewer && allSections.length > 0)) && (
        !allSections.length
          ? <Empty icon={moduleByKey('personalplanung')!.icon}>
              Sie leiten noch keine Gruppe.<br />
              <button className="btn pri mt" onClick={() => { setTab('gruppen'); setDlg({ k: 'group' }); }}>Erste Gruppe anlegen</button>
            </Empty>
          : <>
              <div className="sp-bar-top">
                <Nav view={view} setView={setView} cur={cur} setCur={setCur} />
                <div className="sp-tools noprint">
                  <label className="sr" htmlFor="sp-g">Gruppe</label>
                  <select id="sp-g" className="sm" value={gsel} onChange={(e) => setGsel(e.target.value)}>
                    <option value="alle">{isAdmin ? 'Alle Gruppen' : viewer ? 'Alle' : 'Alle meine Gruppen'}</option>
                    {allSections.map((s) => <option key={s.key} value={s.key}>{s.title}</option>)}
                  </select>
                  {view === 'woche' && edit && <button className="btn sm" onClick={() => void copyWeek()}>Vorwoche übernehmen</button>}
                  <button className="btn sm" onClick={() => window.print()}>Drucken</button>
                </div>
              </div>
              {edit && pendingAbs > 0 && <p className="warn abs-banner noprint">{pendingAbs === 1 ? 'Ein Abwesenheitsantrag wartet' : `${pendingAbs} Abwesenheitsanträge warten`} auf Ihre Bewilligung. <button className="linkbtn" onClick={() => setTab('abw')}>Ansehen</button></p>}
              <Legend types={types.rows ?? []} />
              {view === 'tag'
                ? <DayBoard ro={!edit} day={cur} sections={sections} shifts={allShifts} typeById={typeById} absent={absent.rows} onAdd={(p, d) => setDlg({ k: 'shift', preset: { profile_id: p, date: d } })} onOpen={(s) => { if (edit) setDlg({ k: 'shift', s }); }} />
                : <GridBoard ro={!edit} month={view === 'monat'} days={daysBetween(from, to)} sections={sections} shifts={allShifts} typeById={typeById} absent={absent.rows}
                    onAdd={(p, d) => setDlg({ k: 'shift', preset: { profile_id: p, date: d } })} onOpen={(s) => { if (edit) setDlg({ k: 'shift', s }); }} />}
              {edit && <p className="muted small noprint">Klicken Sie in ein Feld, um eine Schicht einzutragen, oder auf eine Schicht, um sie samt Pausen zu ändern. Mit «Einteilen» planen Sie mehrere Personen für ganze Wochen oder Monate.</p>}
            </>
      )}
      {!loading && tab === 'gruppen' && edit && (
        <Groups groups={myGroups} members={members.rows ?? []} people={people} byId={byId} isAdmin={isAdmin}
          onEdit={(g) => setDlg({ k: 'group', g })} onChange={() => { void members.reload(); void shifts.reload(); }} />
      )}
      {!loading && tab === 'arten' && edit && <Types types={types.rows ?? []} onEdit={(t) => setDlg({ k: 'type', t })} />}
      {tab === 'abw' && edit && <Abwesenheiten own={false} onChange={() => { void openAbs.reload(); absent.reload(); }} />}

      {dlg?.k === 'shift' && <ShiftDialog initial={dlg.s} preset={dlg.preset} people={dlg.s && !plannable.some((p) => p.id === dlg.s!.profile_id) ? [...plannable, byId.get(dlg.s.profile_id)!].filter(Boolean) : plannable}
        types={types.rows ?? []} shifts={allShifts} absent={absent.rows} onClose={() => setDlg(null)} onDone={(m) => done(m)} />}
      {dlg?.k === 'bulk' && <BulkDialog sections={sections.filter((s) => s.people.length)} types={types.rows ?? []} from={view === 'tag' ? weekRange(cur)[0] : from} to={view === 'tag' ? weekRange(cur)[1] : to} onClose={() => setDlg(null)} onDone={(m) => done(m)} />}
      {dlg?.k === 'group' && <GroupDialog initial={dlg.g} isAdmin={isAdmin} uid={uid} leaders={leaders} onClose={() => setDlg(null)} onDone={(m) => done(m, true)} />}
      {dlg?.k === 'type' && <TypeDialog initial={dlg.t} onClose={() => setDlg(null)} onDone={(m) => done(m, true)} />}
    </AppShell>
  );
}
const weekRange = (d: string) => range('woche', d);

// ---------- Bausteine ----------
const NAV_LABEL: Record<View, [string, string]> = { tag: ['Vorheriger Tag', 'Nächster Tag'], woche: ['Vorherige Woche', 'Nächste Woche'], monat: ['Vorheriger Monat', 'Nächster Monat'] };
function Nav({ view, setView, cur, setCur }: { view: View; setView: (v: View) => void; cur: string; setCur: (d: string) => void }) {
  const [a, b] = range(view, cur);
  const t = today();
  return (
    <div className="sp-nav">
      <Tabs label="Ansicht" value={view} onChange={setView} items={[['tag', 'Tag'], ['woche', 'Woche'], ['monat', 'Monat']]} />
      <div className="weeknav">
        <button className="iconbtn noprint" onClick={() => setCur(shiftBy(view, cur, -1))} aria-label={NAV_LABEL[view][0]}><Icon name="back" /></button>
        <b className="sp-range">{rangeLabel(view, cur)}</b>
        <button className="iconbtn noprint" onClick={() => setCur(shiftBy(view, cur, 1))} aria-label={NAV_LABEL[view][1]}><Icon name="chev" /></button>
        {(t < a || t > b) && <button className="btn sm noprint" onClick={() => setCur(t)}>Heute</button>}
      </div>
    </div>
  );
}

function Legend({ types }: { types: ShiftType[] }) {
  if (!types.length) return null;
  return (
    <div className="sp-legend" aria-label="Schichtarten">
      {types.map((t) => <span key={t.id}><span className="sp-code sm" style={{ background: t.color, color: ink(t.color) }}>{t.code}</span>{t.name} {timeText(t)}</span>)}
    </div>
  );
}

const colorOf = (s: Shift, typeById: Map<string, ShiftType>) => (s.type_id && typeById.get(s.type_id)?.color) || '#64748B';
const nameOf = (s: Shift, typeById: Map<string, ShiftType>) => s.label || (s.type_id && typeById.get(s.type_id)?.name) || 'Schicht';
const codeOf = (s: Shift, typeById: Map<string, ShiftType>) => (s.type_id && typeById.get(s.type_id)?.code) || (s.label ? s.label.slice(0, 3) : '•');
const tip = (s: Shift, typeById: Map<string, ShiftType>) => `${nameOf(s, typeById)} ${timeText(s)} · Pausen: ${breaksText(s.breaks)} · ${hoursText(workMin(s))}${s.note ? ' · ' + s.note : ''}`;

/** Abwesenheit im Plan: bewilligt voll, beantragt gestrichelt; Grund nur, wo erlaubt (sonst «abwesend») */
function AbsChip({ a, who, day, small, track }: { a: AbsentPerson; who: string; day: string; small?: boolean; track?: boolean }) {
  const text = absentText(a);
  return (
    <span className={'sp-abs' + (a.status === 'offen' ? ' open' : '') + (small ? ' sm' : '') + (track ? ' track' : '')} title={text} aria-label={`${who}, ${dateCH(day)}: ${text}`}>
      {small ? kindCode(a.kind) : text}
    </span>
  );
}

function PersonCell({ p }: { p: Employee }) {
  return <span className="sp-person"><Avatar name={p.full_name} small /><span><b>{p.full_name}</b><small>{p.job_title ?? ''}</small></span></span>;
}

/** Woche oder Monat: Mitarbeitende untereinander, Tage nebeneinander */
function GridBoard({ ro, month, days, sections, shifts, typeById, absent, onAdd, onOpen }: {
  ro?: boolean; month: boolean; days: string[]; sections: Section[]; shifts: Shift[]; typeById: Map<string, ShiftType>; absent: AbsentPerson[];
  onAdd: (pid: string, d: string) => void; onOpen: (s: Shift) => void;
}) {
  const t = today();
  const at = useMemo(() => {
    const m = new Map<string, Shift[]>();
    shifts.forEach((s) => { const k = s.profile_id + '|' + s.date; m.set(k, [...(m.get(k) ?? []), s].sort((a, b) => toMin(a.start_time) - toMin(b.start_time))); });
    return m;
  }, [shifts]);
  const sum = (pid: string) => days.reduce((n, d) => n + (at.get(pid + '|' + d) ?? []).reduce((x, s) => x + workMin(s), 0), 0);
  return (
    <div className="sp-scroll">
      <table className={'sp-grid' + (month ? ' month' : ' week')}>
        <thead>
          <tr>
            <th className="sp-name" scope="col">Mitarbeiter/in</th>
            {days.map((d) => (
              <th key={d} scope="col" className={(d === t ? 'today ' : '') + (weekday(d) > 4 ? 'we' : '')}>
                {month ? <>{WD[weekday(d)].slice(0, 2)}<br />{parseISO(d).getDate()}</> : <>{WD[weekday(d)]}<br />{dateCH(d).slice(0, 6)}</>}
              </th>
            ))}
            <th className="sp-sum" scope="col">Std.</th>
          </tr>
        </thead>
        <tbody>
          {sections.map((sec) => (
            <Fragment key={sec.key}>
              <tr className="sp-sec"><th colSpan={days.length + 2}><span className="sp-dot" style={{ background: sec.color }} />{sec.title}<span className="muted small"> · {sec.people.length} {sec.people.length === 1 ? 'Person' : 'Personen'}</span></th></tr>
              {sec.people.map((p) => (
                <tr key={sec.key + p.id}>
                  <th className="sp-name" scope="row"><PersonCell p={p} /></th>
                  {days.map((d) => {
                    const list = at.get(p.id + '|' + d) ?? [];
                    const ab = absentOn(absent, p.id, d);
                    return (
                      <td key={d} className={'sp-cell' + (d === t ? ' today' : '') + (weekday(d) > 4 ? ' we' : '') + (ab && list.length ? ' clash' : '')}>
                        {ab && <AbsChip a={ab} who={p.full_name} day={d} small={month} />}
                        {list.map((s) => {
                          const c = colorOf(s, typeById);
                          return month
                            ? <button key={s.id} className="sp-code" style={{ background: c, color: ink(c) }} title={tip(s, typeById)} aria-label={`${p.full_name}, ${dateCH(d)}: ${tip(s, typeById)}`} onClick={() => onOpen(s)}>{codeOf(s, typeById)}</button>
                            : <button key={s.id} className="sp-chip" style={{ background: c, color: ink(c) }} title={tip(s, typeById)} aria-label={`${p.full_name}, ${dateCH(d)}: ${tip(s, typeById)}`} onClick={() => onOpen(s)}>
                                {codeOf(s, typeById)} {timeText(s)}{s.breaks.length > 0 && <small>Pause {s.breaks.map((b) => hm(b.start)).join(', ')}</small>}
                              </button>;
                        })}
                        {!ro && <button className={'sp-add noprint' + (list.length ? '' : ' none')} aria-label={`Schicht für ${p.full_name} am ${dateCH(d)} eintragen`} onClick={() => onAdd(p.id, d)}>+</button>}
                      </td>
                    );
                  })}
                  <td className="sp-sum">{(sum(p.id) / 60).toLocaleString('de-CH', { maximumFractionDigits: 1 })}</td>
                </tr>
              ))}
              {!sec.people.length && <tr><td colSpan={days.length + 2} className="muted small">Noch niemand in dieser Gruppe. Mitglieder fügen Sie unter «Gruppen» hinzu.</td></tr>}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Tag: Zeitstrahl pro Person mit Pausen */
function DayBoard({ ro, day, sections, shifts, typeById, absent, onAdd, onOpen }: {
  ro?: boolean; day: string; sections: Section[]; shifts: Shift[]; typeById: Map<string, ShiftType>; absent: AbsentPerson[];
  onAdd: (pid: string, d: string) => void; onOpen: (s: Shift) => void;
}) {
  const ids = new Set(sections.flatMap((s) => s.people.map((p) => p.id)));
  const todays = shifts.filter((s) => s.date === day && ids.has(s.profile_id));
  const fromPrev = shifts.filter((s) => s.date === addDays(day, -1) && overnight(s) && ids.has(s.profile_id));
  // sichtbarer Bereich: mindestens 06–20 Uhr, erweitert für frühe, späte und Nachtschichten
  const lo = Math.min(6 * 60, ...todays.map((s) => span(s)[0]), ...(fromPrev.length ? [0] : []));
  const hi = Math.max(20 * 60, ...todays.map((s) => Math.min(1440, span(s)[1])));
  const a0 = Math.floor(lo / 60) * 60, a1 = Math.ceil(hi / 60) * 60, w = a1 - a0;
  const pct = (m: number) => `${((Math.max(a0, Math.min(a1, m)) - a0) / w) * 100}%`;
  const step = w > 14 * 60 ? 180 : 120;
  const ticks: number[] = []; for (let m = a0; m <= a1; m += step) ticks.push(m);
  const bar = (s: Shift, prev: boolean, p: Employee) => {
    const [s0, s1] = span(s);
    // Pausen in Minuten ab Schichttag; nach Mitternacht +1440
    const all = s.breaks.map((x) => { const st = toMin(x.start); return { st: st < s0 ? st + 1440 : st, m: x.minutes }; });
    // Nachtschicht vom Vortag: nur der Teil nach Mitternacht, auf heute verschoben
    const [a, b] = prev ? [0, s1 - 1440] : [s0, s1];
    const brks = prev ? all.filter((x) => x.st >= 1440).map((x) => ({ st: x.st - 1440, m: x.m })) : all;
    const c = colorOf(s, typeById);
    return (
      <button key={s.id + (prev ? 'p' : '')} className={'sp-bar' + (prev ? ' prev' : '')} style={{ left: pct(a), width: `calc(${pct(Math.min(b, a1))} - ${pct(a)})`, background: c, color: ink(c) }}
        title={tip(s, typeById)} aria-label={`${p.full_name}: ${prev ? 'seit Vortag, ' : ''}${tip(s, typeById)}`} onClick={(e) => { e.stopPropagation(); onOpen(s); }}>
        {brks.map((x, i) => <span key={i} className="sp-brk" style={{ left: `${((x.st - a) / (Math.min(b, a1) - a)) * 100}%`, width: `${(x.m / (Math.min(b, a1) - a)) * 100}%` }} />)}
        <span className="sp-bl">{codeOf(s, typeById)} {prev ? `bis ${hm(s.end_time)}` : timeText(s)}</span>
      </button>
    );
  };
  return (
    <div className="sp-day">
      <div className="sp-drow head" aria-hidden="true"><span /><div className="sp-axis">{ticks.map((m) => <span key={m} style={{ left: pct(m) }}>{String(Math.floor(m / 60) % 24).padStart(2, '0')}</span>)}</div><span className="sp-sum">Std.</span></div>
      {sections.map((sec) => (
        <Fragment key={sec.key}>
          <div className="sp-dsec"><span className="sp-dot" style={{ background: sec.color }} />{sec.title}</div>
          {sec.people.map((p) => {
            const mine = todays.filter((s) => s.profile_id === p.id);
            const prev = fromPrev.filter((s) => s.profile_id === p.id);
            const ab = absentOn(absent, p.id, day);
            return (
              <div key={sec.key + p.id} className={'sp-drow' + (ab && mine.length ? ' clash' : '')}>
                <PersonCell p={p} />
                <div className="sp-track">
                  {ab && <AbsChip a={ab} who={p.full_name} day={day} track />}
                  {ticks.map((m) => <span key={m} className="sp-tick" style={{ left: pct(m) }} />)}
                  {prev.map((s) => bar(s, true, p))}
                  {mine.map((s) => bar(s, false, p))}
                  {ro ? (!mine.length && !ab && <span className="muted small">frei</span>) : <button className="sp-free noprint" aria-label={`Schicht für ${p.full_name} am ${dateCH(day)} eintragen`} onClick={() => onAdd(p.id, day)}>{mine.length ? '' : 'frei · + eintragen'}</button>}
                </div>
                <span className="sp-sum">{(mine.reduce((n, s) => n + workMin(s), 0) / 60).toLocaleString('de-CH', { maximumFractionDigits: 1 })}</span>
              </div>
            );
          })}
        </Fragment>
      ))}
    </div>
  );
}

/** Eigener Schichtplan (Mitarbeitende sehen nur diesen) */
function MyPlan({ uid, view, setView, cur, setCur, shifts, typeById, groups, absent }: {
  uid: string; view: View; setView: (v: View) => void; cur: string; setCur: (d: string) => void; shifts: Shift[]; typeById: Map<string, ShiftType>; groups: ShiftGroup[]; absent: AbsentPerson[];
}) {
  const abOn = (d: string) => absentOn(absent, uid, d);
  const t = today();
  const [from, to] = range(view, cur);
  const upcoming = useRows<Shift>('shifts', { eq: { profile_id: uid }, gte: ['date', addDays(t, -1)], order: ['date', 'asc'], limit: 12 });
  const next = nextShift(upcoming.rows ?? []);
  const byDay = (d: string) => shifts.filter((s) => s.date === d).sort((a, b) => toMin(a.start_time) - toMin(b.start_time));
  const total = shifts.filter((s) => s.date >= from && s.date <= to).reduce((n, s) => n + workMin(s), 0);
  const when = (d: string) => whenText(d);
  const Detail = ({ s }: { s: Shift }) => {
    const c = colorOf(s, typeById);
    return (
      <div className="sp-mys">
        <span className="sp-code" style={{ background: c, color: ink(c) }}>{codeOf(s, typeById)}</span>
        <div><b>{nameOf(s, typeById)} · {timeText(s)}</b>{overnight(s) && <span className="muted small"> (bis Folgetag)</span>}
          <span className="muted small sp-blk">Pausen: {breaksText(s.breaks)} · Arbeitszeit {hoursText(workMin(s))}</span>
          {s.note && <span className="note sp-blk">{s.note}</span>}</div>
      </div>
    );
  };
  return (
    <>
      <section className="card sp-next">
        <span className="tic"><Icon d={moduleByKey('personalplanung')!.icon} size={22} /></span>
        <div>
          <span className="muted small">Nächste Schicht</span>
          {next ? <h2>{when(next.date)} · {nameOf(next, typeById)} <span className="nowrap">{timeText(next)}</span></h2> : <h2>Keine Schicht geplant</h2>}
          {next && <span className="muted small">Pausen: {breaksText(next.breaks)}</span>}
        </div>
        {groups.length > 0 && <span className="row wrap sp-gp">{groups.map((g) => <span key={g.id} className="pill"><span className="sp-dot" style={{ background: g.color }} />{g.name}</span>)}</span>}
      </section>
      <div className="sp-bar-top">
        <Nav view={view} setView={setView} cur={cur} setCur={setCur} />
        <span className="muted sp-tools">Geplant: <b>{hoursText(total)}</b></span>
      </div>
      {view === 'tag' && (
        <section className="card">
          <h2>{when(cur)}</h2>
          {abOn(cur) && <p><AbsChip a={abOn(cur)!} who="Sie" day={cur} /></p>}
          {byDay(cur).length ? byDay(cur).map((s) => <Detail key={s.id} s={s} />) : !abOn(cur) && <p className="muted">Frei – keine Schicht geplant.</p>}
        </section>
      )}
      {view === 'woche' && (
        <div className="sp-mylist">
          {daysBetween(from, to).map((d) => {
            const list = byDay(d);
            return (
              <div key={d} className={'sp-myday' + (d === t ? ' today' : '') + (list.length ? '' : ' free')}>
                <span className="sp-mdate"><b>{WD[weekday(d)]}</b> {dateCH(d).slice(0, 6)}</span>
                <div>{abOn(d) && <AbsChip a={abOn(d)!} who="Sie" day={d} />}{list.length ? list.map((s) => <Detail key={s.id} s={s} />) : !abOn(d) && <span className="muted">frei</span>}</div>
              </div>
            );
          })}
        </div>
      )}
      {view === 'monat' && (
        <div className="sp-cal" role="grid" aria-label="Monatsplan">
          {WD.map((w) => <span key={w} className="h" role="columnheader">{w}</span>)}
          {Array.from({ length: weekday(from) }, (_, i) => <span key={'x' + i} />)}
          {daysBetween(from, to).map((d) => {
            const list = byDay(d);
            return (
              <button key={d} role="gridcell" className={'d' + (d === t ? ' today' : '') + (weekday(d) > 4 ? ' we' : '')} onClick={() => { setCur(d); setView('tag'); }}
                aria-label={`${dateCH(d)}: ${list.length ? list.map((s) => `${nameOf(s, typeById)} ${timeText(s)}`).join(', ') : 'frei'}`}>
                <span className="n">{parseISO(d).getDate()}</span>
                {abOn(d) && <AbsChip a={abOn(d)!} who="Sie" day={d} small />}
                {list.map((s) => { const c = colorOf(s, typeById); return <span key={s.id} className="sp-mini" style={{ background: c, color: ink(c) }}>{codeOf(s, typeById)} <small>{hm(s.start_time)}</small></span>; })}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}

/** Gruppen verwalten: Mitglieder hinzufügen und entfernen */
function Groups({ groups, members, people, byId, isAdmin, onEdit, onChange }: {
  groups: ShiftGroup[]; members: ShiftGroupMember[]; people: Employee[]; byId: Map<string, Employee>; isAdmin: boolean;
  onEdit: (g: ShiftGroup) => void; onChange: () => void;
}) {
  const [pick, setPick] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  async function add(g: ShiftGroup) {
    const pid = pick[g.id]; if (!pid) return;
    setBusy(true);
    try { await backend.insert('shift_group_members', { group_id: g.id, profile_id: pid }); toast(`${byId.get(pid)?.full_name ?? ''} ist jetzt in ${g.name}.`); setPick((o) => ({ ...o, [g.id]: '' })); onChange(); }
    catch (e) { toast((e as Error).message, true); }
    finally { setBusy(false); }
  }
  async function remove(m: ShiftGroupMember, g: ShiftGroup) {
    setBusy(true);
    try { await backend.remove('shift_group_members', m.id); toast(`${byId.get(m.profile_id)?.full_name ?? ''} aus ${g.name} entfernt. Geplante Schichten bleiben bestehen.`); onChange(); }
    catch (e) { toast((e as Error).message, true); }
    finally { setBusy(false); }
  }
  if (!groups.length) return <Empty icon={moduleByKey('personalplanung')!.icon}>Noch keine Gruppen. Legen Sie oben rechts die erste an, z. B. «Gruppe A».</Empty>;
  return (
    <>
      <div className="sp-groups">
        {groups.map((g) => {
          const ms = members.filter((m) => m.group_id === g.id).sort((a, b) => (byId.get(a.profile_id)?.full_name ?? '').localeCompare(byId.get(b.profile_id)?.full_name ?? ''));
          const free = people.filter((p) => !ms.some((m) => m.profile_id === p.id));
          return (
            <section key={g.id} className="card sp-group">
              <div className="sp-ghead">
                <span className="sp-dot big" style={{ background: g.color }} />
                <div className="lmain"><h2>{g.name}</h2><span className="muted small">Leitung: {g.leader_id ? byId.get(g.leader_id)?.full_name ?? '–' : 'Administration'} · {ms.length} {ms.length === 1 ? 'Mitglied' : 'Mitglieder'}</span></div>
                <button className="btn sm" onClick={() => onEdit(g)}>Bearbeiten</button>
              </div>
              <ul className="sp-members">
                {ms.map((m) => {
                  const p = byId.get(m.profile_id);
                  return (
                    <li key={m.id}>
                      <Avatar name={p?.full_name ?? '?'} small />
                      <span className="lmain"><b>{p?.full_name ?? 'Unbekannt'}</b><span className="muted small">{p?.active === false ? 'Zugang deaktiviert' : p?.job_title ?? ''}</span></span>
                      <button className="iconbtn" disabled={busy} aria-label={`${p?.full_name ?? 'Person'} aus ${g.name} entfernen`} onClick={() => void remove(m, g)}>×</button>
                    </li>
                  );
                })}
                {!ms.length && <li className="muted small">Noch niemand in dieser Gruppe.</li>}
              </ul>
              <div className="sp-addm">
                <select className="sm" aria-label={`Mitarbeiter/in zu ${g.name} hinzufügen`} value={pick[g.id] ?? ''} onChange={(e) => setPick((o) => ({ ...o, [g.id]: e.target.value }))}>
                  <option value="">Mitarbeiter/in wählen …</option>
                  {free.map((p) => <option key={p.id} value={p.id}>{p.full_name}{p.job_title ? ` · ${p.job_title}` : ''}</option>)}
                </select>
                <button className="btn sm" disabled={busy || !pick[g.id]} onClick={() => void add(g)}>Hinzufügen</button>
              </div>
            </section>
          );
        })}
      </div>
      <p className="muted small">Eingeteilt werden können alle aktiven Zugänge Ihrer Firma (mit Login und Lizenz). Mitarbeitende sehen ihren eigenen Plan, sobald sie Zugriff auf «Personalplanung» haben{isAdmin ? ' (Mitarbeiter & Rechte)' : ''}. Teamleiter/innen sehen und planen nur die Mitglieder ihrer Gruppen.</p>
    </>
  );
}

function Types({ types, onEdit }: { types: ShiftType[]; onEdit: (t: ShiftType) => void }) {
  if (!types.length) return <Empty icon={moduleByKey('personalplanung')!.icon}>Noch keine Schichtarten. Legen Sie z. B. «F · Frühschicht 06:00–14:30» mit Pause an.</Empty>;
  return (
    <div className="list">
      {types.map((t) => (
        <button key={t.id} className="li sp-type" onClick={() => onEdit(t)}>
          <span className="sp-code" style={{ background: t.color, color: ink(t.color) }}>{t.code}</span>
          <span className="lmain"><b>{t.name} · {timeText(t)}</b><span className="muted small">Pausen: {breaksText(t.breaks)} · Arbeitszeit {hoursText(workMin(t))}</span></span>
          <Icon name="chev" />
        </button>
      ))}
    </div>
  );
}
