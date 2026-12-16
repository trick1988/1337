// Ferien und Abwesenheiten (0044_abwesenheiten.sql). Im Mitarbeiterbereich beantragen Mitarbeitende Ferien oder melden eine Abwesenheit;
// wer die Person plant (Admin, Gruppenleitung, «bearbeiten» in der Personalplanung für diese Person) bewilligt oder lehnt mit Begründung ab,
// hier und in der Personalplanung. Bewilligte Ferien bucht die Datenbank als Ferientage bei den Löhnen.
// Die Regeln gelten in der Datenbank; hier wird nur angezeigt, was erlaubt ist.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useMe } from '../../auth/AuthContext';
import { Icon } from '../../components/Icon';
import { useConfirm } from '../../components/kit';
import { ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { Absence, AbsenceKind, AbsentPerson, LeaveEntry, PaySettings, Shift, ShiftGroup, ShiftGroupMember } from '../../lib/data';
import { useRows, usePeople } from '../../lib/hooks';
import { canDelete, canPerson, canUse } from '../../lib/modules';
import type { Employee } from '../../lib/types';
import { balances, todayYm } from '../buchhaltung/payroll';
import { today } from '../shared';
import {
  ABSENCE_KINDS, checkAbsence, daysText, isReport, kindLabel, kindShort, overlap, rangeText, sortAbsences, statusOf, suggestDays
} from './absences';

/** Wessen Abwesenheiten plane (und bewillige) ich? Wie can_plan_person in der Datenbank. */
export function usePlans() {
  const me = useMe();
  const uid = me.profile.id, isAdmin = me.profile.role === 'admin';
  const planEdit = canUse(me, 'personalplanung', true);
  const groups = useRows<ShiftGroup>('shift_groups', {}, planEdit && !isAdmin);
  const members = useRows<ShiftGroupMember>('shift_group_members', {}, planEdit && !isAdmin);
  const led = useMemo(() => {
    const mine = new Set((groups.rows ?? []).filter((g) => g.leader_id === uid).map((g) => g.id));
    return new Set((members.rows ?? []).filter((m) => mine.has(m.group_id)).map((m) => m.profile_id));
  }, [groups.rows, members.rows, uid]);
  return useCallback((pid: string) => isAdmin || (pid !== uid && planEdit && (led.has(pid) || canPerson(me, 'personalplanung', pid, 'bearbeiten'))),
    [isAdmin, uid, planEdit, led, me]);
}

/** Wer ist im Zeitraum abwesend? (für die Personal- und Einsatzplanung; Grund nur, wo erlaubt) */
export function useAbsent(from: string, to: string, enabled = true) {
  const [rows, setRows] = useState<AbsentPerson[]>([]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let off = false;
    if (!enabled || !from || !to || to < from) { setRows([]); return; }
    backend.rpc<AbsentPerson[]>('absent_people', { p_from: from, p_to: to }).then((r) => { if (!off) setRows(r ?? []); }).catch(() => { if (!off) setRows([]); });
    return () => { off = true; };
  }, [from, to, enabled, tick]);
  return { rows, reload: () => setTick((t) => t + 1) };
}

type Dlg = null | { k: 'edit'; a?: Absence; others?: boolean } | { k: 'reject'; a: Absence; revoke: boolean };

/** own: im Mitarbeiterbereich mit den eigenen Abwesenheiten; sonst (Personalplanung) nur Bewilligen und Team */
export function Abwesenheiten({ own, onChange }: { own: boolean; onChange?: () => void }) {
  const me = useMe();
  const uid = me.profile.id;
  const { active, byId } = usePeople();
  const plans = usePlans();
  const payroll = canUse(me, 'buchhaltung') && (me.profile.role === 'admin' || !!me.profile.payroll);
  const mayDel = me.profile.role === 'admin' || canDelete(me, 'personalplanung');
  const list = useRows<Absence>('absences', { order: ['date_from', 'desc'] });
  const [dlg, setDlg] = useState<Dlg>(null);
  const [past, setPast] = useState(false);
  const [busy, setBusy] = useState(false);
  const { confirm, dialog } = useConfirm();
  const t = today();
  const all = list.rows ?? [];
  const name = (pid: string) => byId.get(pid)?.full_name ?? 'Unbekannt';
  const plannable = useMemo(() => active.filter((p) => p.role !== 'superadmin' && plans(p.id)).sort((a, b) => a.full_name.localeCompare(b.full_name)), [active, plans]);
  const mine = sortAbsences(all.filter((a) => a.profile_id === uid), t);
  const pending = all.filter((a) => a.status === 'offen' && plans(a.profile_id)).sort((a, b) => a.date_from.localeCompare(b.date_from));
  const team = sortAbsences(all.filter((a) => a.profile_id !== uid && a.status !== 'zurueckgezogen' && (a.status !== 'offen' || !plans(a.profile_id))
    && (past || a.date_to >= t) && (plans(a.profile_id) || payroll)), t);
  // Schichten im Zeitraum der offenen Anträge (Hinweis beim Bewilligen)
  const span = pending.length ? [pending.reduce((m, a) => (a.date_from < m ? a.date_from : m), pending[0].date_from), pending.reduce((m, a) => (a.date_to > m ? a.date_to : m), pending[0].date_to)] : ['', ''];
  const shifts = useRows<Shift>('shifts', { gte: ['date', span[0]], lte: ['date', span[1]] }, !!span[0] && canUse(me, 'personalplanung'));
  const reload = () => { void list.reload(); onChange?.(); };

  async function decide(a: Absence, status: 'bewilligt' | 'zurueckgezogen') {
    if (status === 'zurueckgezogen' && !(await confirm(`${kindShort(a.kind)} vom ${rangeText(a.date_from, a.date_to)} zurückziehen?`, 'Zurückziehen'))) return;
    setBusy(true);
    try {
      await backend.rpc('absence_decide', { p_id: a.id, p_status: status, p_reply: '' });
      toast(status === 'zurueckgezogen' ? 'Antrag zurückgezogen.' : isReport(a.kind) ? `Bestätigt: ${name(a.profile_id)}, ${kindShort(a.kind)}.`
        : a.kind === 'ferien' ? `Bewilligt. Die Ferien von ${name(a.profile_id)} sind bei den Löhnen gebucht.` : `Bewilligt: ${name(a.profile_id)}, ${kindShort(a.kind)}.`);
      reload();
    } catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
  }
  async function del(a: Absence) {
    if (!(await confirm(`${kindShort(a.kind)} von ${name(a.profile_id)} (${rangeText(a.date_from, a.date_to)}) löschen?${a.leave_id ? ' Die gebuchten Ferientage werden ebenfalls entfernt.' : ''}`))) return;
    try { await backend.remove('absences', a.id); toast('Abwesenheit gelöscht.'); reload(); } catch (e) { toast((e as Error).message, true); }
  }

  if (!list.rows) return <><ErrorBox msg={list.err} />{!list.err && <Spinner />}</>;
  const row = (a: Absence, opt: { who?: boolean; pend?: boolean }) => {
    const st = statusOf(a);
    const n = opt.pend ? (shifts.rows ?? []).filter((s) => s.profile_id === a.profile_id && s.date >= a.date_from && s.date <= a.date_to).length : 0;
    const also = opt.pend ? all.filter((b) => b.id !== a.id && b.profile_id !== a.profile_id && b.status === 'bewilligt' && b.date_from <= a.date_to && b.date_to >= a.date_from) : [];
    const mineOpen = a.profile_id === uid && a.status === 'offen';
    const planner = plans(a.profile_id);
    return (
      <div key={a.id} className="doc abs-row">
        <span className="lmain">
          <b>{opt.who ? `${name(a.profile_id)} · ` : ''}{kindLabel(a.kind)}</b> <span className={'pill ' + st.cls}>{st.text}</span>
          <span className="muted small">{rangeText(a.date_from, a.date_to)} · {daysText(Number(a.days))}{a.note ? ` · ${a.note}` : ''}</span>
          {a.reply && <span className="small abs-reply">{a.status === 'abgelehnt' ? 'Begründung' : 'Antwort'}: {a.reply}</span>}
          {opt.pend && n > 0 && <span className="small abs-warn">{n} {n === 1 ? 'Schicht ist' : 'Schichten sind'} in dieser Zeit eingeplant.</span>}
          {opt.pend && also.length > 0 && <span className="small abs-warn">Gleichzeitig abwesend: {[...new Set(also.map((b) => name(b.profile_id)))].join(', ')}</span>}
        </span>
        <span className="row wrap abs-act">
          {opt.pend && <button className="btn sm pri" disabled={busy} aria-label={`${isReport(a.kind) ? 'Bestätigen' : 'Bewilligen'}: ${name(a.profile_id)}, ${kindShort(a.kind)} ${rangeText(a.date_from, a.date_to)}`} onClick={() => void decide(a, 'bewilligt')}>{isReport(a.kind) ? 'Bestätigen' : 'Bewilligen'}</button>}
          {opt.pend && <button className="btn sm" disabled={busy} aria-label={`Ablehnen: ${name(a.profile_id)}, ${kindShort(a.kind)} ${rangeText(a.date_from, a.date_to)}`} onClick={() => setDlg({ k: 'reject', a, revoke: false })}>Ablehnen</button>}
          {mineOpen && !opt.pend && <button className="btn sm" disabled={busy} onClick={() => setDlg({ k: 'edit', a })}>Ändern</button>}
          {mineOpen && <button className="btn sm" disabled={busy} onClick={() => void decide(a, 'zurueckgezogen')}>Zurückziehen</button>}
          {!opt.pend && planner && a.status === 'bewilligt' && a.date_to >= t && <button className="btn sm" disabled={busy} aria-label={`Widerrufen: ${name(a.profile_id)}, ${kindShort(a.kind)} ${rangeText(a.date_from, a.date_to)}`} onClick={() => setDlg({ k: 'reject', a, revoke: true })}>Widerrufen</button>}
          {!opt.pend && planner && mayDel && <button className="iconbtn" aria-label={`${kindShort(a.kind)} von ${name(a.profile_id)} löschen`} onClick={() => void del(a)}><Icon d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" size={18} /></button>}
        </span>
      </div>
    );
  };
  const ownOpen = mine.filter((a) => a.status === 'offen' && a.kind === 'ferien').reduce((s, a) => s + Number(a.days), 0);
  const next = mine.find((a) => (a.status === 'bewilligt' || a.status === 'offen') && a.date_to >= t);
  return (
    <>
      {own && <OwnKpis open={ownOpen} next={next} />}
      <div className="toolbar abs-bar">
        {own && <button className="btn pri" onClick={() => setDlg({ k: 'edit' })}><Icon name="plus" size={18} />Abwesenheit beantragen</button>}
        {plannable.length > 0 && <button className={'btn' + (own ? '' : ' pri')} onClick={() => setDlg({ k: 'edit', others: true })}><Icon name="plus" size={18} />{own ? 'Für Mitarbeitende erfassen' : 'Abwesenheit erfassen'}</button>}
      </div>
      {(pending.length > 0 || (!own && plannable.length > 0)) && (
        <section className="card" aria-label="Zur Bewilligung">
          <h2>Zur Bewilligung{pending.length ? ` (${pending.length})` : ''}</h2>
          {!pending.length && <p className="muted">Keine offenen Anträge.</p>}
          <div className="docs">{pending.map((a) => row(a, { who: true, pend: true }))}</div>
        </section>
      )}
      {own && (
        <section className="card" aria-label="Meine Abwesenheiten">
          <h2>Meine Abwesenheiten</h2>
          {!mine.length && <p className="muted">Noch keine Abwesenheiten. Ferien beantragen Sie oben mit «Abwesenheit beantragen»; Krankheit oder Unfall melden Sie dort ebenfalls.</p>}
          <div className="docs">{mine.map((a) => row(a, {}))}</div>
        </section>
      )}
      {(plannable.length > 0 || payroll) && (
        <section className="card" aria-label="Team">
          <div className="sechead"><h2>Team</h2><label className="row small"><input type="checkbox" checked={past} onChange={(e) => setPast(e.target.checked)} /> Auch vergangene</label></div>
          {!team.length && <p className="muted">{past ? 'Keine Abwesenheiten.' : 'Keine kommenden Abwesenheiten.'}</p>}
          <div className="docs">{team.map((a) => row(a, { who: true }))}</div>
        </section>
      )}
      <p className="muted small privacy"><Icon d="M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6z" size={16} />Den Grund einer Abwesenheit sehen nur die Person, wer sie plant, und die Lohnverwaltung. In der Einsatzplanung erscheint nur «abwesend».</p>
      {dlg?.k === 'edit' && <AbsenceDialog initial={dlg.a} people={dlg.others ? plannable : undefined} uid={uid} list={all}
        onClose={() => setDlg(null)} onDone={(m) => { setDlg(null); toast(m); reload(); }} />}
      {dlg?.k === 'reject' && <RejectDialog a={dlg.a} who={name(dlg.a.profile_id)} revoke={dlg.revoke} onClose={() => setDlg(null)} onDone={(m) => { setDlg(null); toast(m); reload(); }} />}
      {dialog}
    </>
  );
}

const dec = (v: number) => (Math.round(v * 100) / 100).toLocaleString('de-CH', { maximumFractionDigits: 2 });
/** Restferien (wie unter «Meine Lohnabrechnungen»), beantragte Tage und nächste Abwesenheit (bewilligt oder beantragt) */
function OwnKpis({ open, next }: { open: number; next?: Absence }) {
  const me = useMe();
  const settings = useRows<PaySettings>('pay_settings', { eq: { profile_id: me.profile.id } });
  const leave = useRows<LeaveEntry>('leave_entries', { eq: { profile_id: me.profile.id } });
  const year = todayYm().slice(0, 4);
  const b = balances(settings.rows?.[0] ?? { vacation_days: 25, workload: 100 }, leave.rows ?? [], `${year}-12`);
  return (
    <div className="kpis abskpis">
      <div className={'kpi' + (b.vacation.rest < 0 ? ' bad' : '')}><span className="muted small">Restferien {year}</span><b>{leave.rows ? `${dec(b.vacation.rest)} Tage` : '…'}</b></div>
      <div className="kpi"><span className="muted small">Beantragte Ferien</span><b>{dec(open)} {open === 1 ? 'Tag' : 'Tage'}</b></div>
      <div className="kpi"><span className="muted small">Nächste Abwesenheit</span><b>{next ? rangeText(next.date_from, next.date_from) : '–'}</b>
        {next && <span className="small">{kindShort(next.kind)}{next.date_to > next.date_from ? ` bis ${rangeText(next.date_to, next.date_to)}` : ''}{next.status === 'offen' ? ` · ${statusOf(next).text.toLowerCase()}` : ''}</span>}</div>
    </div>
  );
}

/** Beantragen (eigene), ändern (offen) oder für Mitarbeitende erfassen (gleich bewilligt) */
function AbsenceDialog({ initial, people, uid, list, onClose, onDone }: {
  initial?: Absence; people?: Employee[]; uid: string; list: Absence[]; onClose: () => void; onDone: (msg: string) => void;
}) {
  const t = today();
  const [f, setF] = useState(() => initial
    ? { profile_id: initial.profile_id, kind: initial.kind, date_from: initial.date_from, date_to: initial.date_to, days: String(Number(initial.days)), note: initial.note }
    : { profile_id: people ? people[0]?.id ?? '' : uid, kind: (people ? 'krank' : 'ferien') as AbsenceKind, date_from: t, date_to: t, days: String(suggestDays(t, t)), note: '' });
  const [auto, setAuto] = useState(!initial);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const report = isReport(f.kind);
  const setDates = (date_from: string, date_to: string) => setF((o) => ({ ...o, date_from, date_to, ...(auto ? { days: String(suggestDays(date_from, date_to) || '') } : {}) }));
  const num = Number(f.days.replace(',', '.'));
  async function save() {
    setErr(null);
    const row = { kind: f.kind, date_from: f.date_from, date_to: f.date_to, days: num, note: f.note.trim() };
    const e = checkAbsence(row); if (e) { setErr(e); return; }
    if (people && !f.profile_id) { setErr('Bitte die Person wählen.'); return; }
    const o = overlap(list, { id: initial?.id, profile_id: f.profile_id, date_from: f.date_from, date_to: f.date_to });
    if (o) { setErr(`Für diese Zeit gibt es schon eine Abwesenheit (${rangeText(o.date_from, o.date_to)}).`); return; }
    setBusy(true);
    try {
      if (initial) { await backend.update('absences', initial.id, row); onDone('Antrag geändert.'); return; }
      await backend.insert('absences', { ...row, profile_id: f.profile_id, status: people ? 'bewilligt' : 'offen' });
      onDone(people ? `Erfasst: ${people.find((p) => p.id === f.profile_id)?.full_name ?? ''}, ${kindShort(f.kind)}${f.kind === 'ferien' ? ' (bei den Löhnen gebucht)' : ''}.`
        : report ? 'Abwesenheit gemeldet. Ihre Teamleitung sieht die Meldung.' : 'Antrag gestellt. Sie sehen hier, sobald er bewilligt ist.');
    } catch (x) { setErr((x as Error).message); setBusy(false); }
  }
  const title = initial ? 'Antrag ändern' : people ? 'Abwesenheit erfassen' : 'Abwesenheit beantragen';
  return (
    <Modal title={title} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="absf" disabled={busy}>{initial ? 'Speichern' : people ? 'Erfassen' : report ? 'Melden' : 'Beantragen'}</button></>}>
      <form id="absf" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {people && <div className="fl"><label htmlFor="ab-p">Mitarbeiter/in</label>
          <select id="ab-p" value={f.profile_id} onChange={(e) => setF((o) => ({ ...o, profile_id: e.target.value }))}>{people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></div>}
        <div className="fl"><label htmlFor="ab-k">Art</label>
          <select id="ab-k" value={f.kind} onChange={(e) => setF((o) => ({ ...o, kind: e.target.value as AbsenceKind }))}>{ABSENCE_KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}</select></div>
        <div className="row2">
          <div className="fl"><label htmlFor="ab-f">Von</label><input id="ab-f" type="date" required value={f.date_from} onChange={(e) => e.target.value && setDates(e.target.value, f.date_to < e.target.value ? e.target.value : f.date_to)} /></div>
          <div className="fl"><label htmlFor="ab-t">Bis</label><input id="ab-t" type="date" required value={f.date_to} min={f.date_from} onChange={(e) => e.target.value && setDates(f.date_from, e.target.value)} /></div>
        </div>
        <div className="row2 tight abs-days">
          <div className="fl"><label htmlFor="ab-d">Tage</label><input id="ab-d" inputMode="decimal" aria-describedby="ab-dh" value={f.days} onChange={(e) => { setAuto(false); setF((o) => ({ ...o, days: e.target.value })); }} /></div>
          <span id="ab-dh" className="muted small">Arbeitstage Mo–Fr, automatisch gezählt. Halbe Tage mit 0.5 eintragen.</span>
        </div>
        <div className="fl"><label htmlFor="ab-n">Bemerkung</label><input id="ab-n" maxLength={300} value={f.note} onChange={(e) => setF((o) => ({ ...o, note: e.target.value }))}
          placeholder={f.kind === 'ferien' ? 'z. B. Sommerferien' : f.kind === 'frei' ? 'z. B. Zahnarzt am Nachmittag' : f.kind === 'weiterbildung' ? 'z. B. Kurs Fachbewilligung' : ''} /></div>
        {people ? <p className="muted small">Wird gleich bewilligt erfasst, z. B. eine Krankmeldung am Telefon.{f.kind === 'ferien' ? ' Ferien werden bei den Löhnen gebucht.' : ''}</p>
          : report ? <p className="muted small">Krankheit und Unfall melden Sie hier; Ihre Teamleitung bestätigt die Meldung. Ein Arztzeugnis laden Sie unter «Meine Dokumente» hoch.</p>
            : <p className="muted small">Ihre Teamleitung oder der Admin bewilligt den Antrag. Bewilligte Ferien werden automatisch als Ferientage gebucht.</p>}
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}

/** Ablehnen (offener Antrag) oder Bewilligung widerrufen, immer mit Begründung */
function RejectDialog({ a, who, revoke, onClose, onDone }: { a: Absence; who: string; revoke: boolean; onClose: () => void; onDone: (msg: string) => void }) {
  const [reply, setReply] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save() {
    if (reply.trim().length < 3) { setErr('Bitte den Grund angeben. Die Person sieht ihn.'); return; }
    setBusy(true); setErr(null);
    try {
      await backend.rpc('absence_decide', { p_id: a.id, p_status: 'abgelehnt', p_reply: reply.trim() });
      onDone(revoke ? `Bewilligung widerrufen.${a.leave_id ? ' Die gebuchten Ferientage sind entfernt.' : ''}` : `Abgelehnt. ${who.split(' ')[0]} sieht den Grund.`);
    } catch (x) { setErr((x as Error).message); setBusy(false); }
  }
  return (
    <Modal title={revoke ? 'Bewilligung widerrufen' : 'Antrag ablehnen'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn danger" form="absr" disabled={busy}>{revoke ? 'Widerrufen' : 'Ablehnen'}</button></>}>
      <form id="absr" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <p><b>{who}</b> · {kindLabel(a.kind)} · {rangeText(a.date_from, a.date_to)} · {daysText(Number(a.days))}</p>
        <div className="fl"><label htmlFor="ab-r">Begründung *</label>
          <textarea id="ab-r" rows={3} maxLength={300} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="z. B. Inventur in dieser Woche, bitte eine andere Woche wählen" /></div>
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}
