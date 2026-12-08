// Löhne in der Buchhaltung (Admin oder vom Admin berechtigte Person):
// Monatsübersicht, Lohnangaben pro Person (Monats-/Stundenlohn, Provision), Ferien und Überstunden, Lohnabrechnungen mit Freigabe.
import { useEffect, useMemo, useState } from 'react';
import { Link, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Empty, Tabs, useConfirm } from '../../components/kit';
import { ErrorBox, Modal, Spinner, Toggle, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { CompanySettings, ExpenseClaim, Invoice, LeaveEntry, LeaveKind, PayCompany, PayInfo, PayLine, PaySettings, Payslip, TimeEntry } from '../../lib/data';
import { dateCH } from '../../lib/format';
import { usePeople, useRows } from '../../lib/hooks';
import { canUse } from '../../lib/modules';
import type { Me } from '../../lib/types';
import { today } from '../shared';
import {
  INTERVALS, PAY_DEFAULTS, balances, buildPayslip, commissionOf, fr, hoursIn, intervalLabel, lastDay, monthLabel, monthShort,
  payLabel, revenueByMonth, sums, targetHours, todayYm, workdays, ym, ymAdd
} from './payroll';
import { openPayslipPdf } from './payslipOpen';
import { claimsForSlip } from '../spesen/spesen';

/** Löhne sehen und bearbeiten: Admin oder berechtigte Person, jeweils mit Zugriff auf die Buchhaltung (wie can_payroll in 0008) */
export const canPayroll = (me: Me) => canUse(me, 'buchhaltung') && (me.profile.role === 'admin' || !!me.profile.payroll);

export default function Loehne() {
  const me = useMe();
  if (!canPayroll(me)) return <AppShell title="Löhne" back="/m/buchhaltung"><Empty>Löhne verwaltet die Administration oder eine vom Admin berechtigte Person.</Empty></AppShell>;
  return (
    <Routes>
      <Route index element={<Overview />} />
      <Route path=":pid" element={<Person />} />
      <Route path=":pid/:month" element={<Slip />} />
    </Routes>
  );
}

// ---------- Hilfen ----------
/** Zahl aus einem Eingabefeld («1’250.50», «8,33») */
const num = (v: unknown) => Number(String(v ?? '').replace(/['’\s]/g, '').replace(',', '.'));
const dec = (v: number) => (Math.round(v * 100) / 100).toLocaleString('de-CH', { maximumFractionDigits: 2 });
const LEAVE: Record<LeaveKind, string> = { ferien: 'Ferien', ferien_korrektur: 'Ferien-Korrektur', ueberstunden: 'Überstunden' };
const STATUS: Record<Payslip['status'], [string, string]> = { entwurf: ['Entwurf', 'amber'], freigegeben: ['Freigegeben', 'green'] };
const validYm = (m: string | undefined) => (m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? m : todayYm());

interface Inputs { times: TimeEntry[]; invoices: Invoice[]; earlier: Payslip[]; leave: LeaveEntry[]; claims: ExpenseClaim[] }
/** Alles, was für die Abrechnungen eines Monats nötig ist (nur die betroffenen Personen) */
async function inputsFor(ss: PaySettings[], M: string): Promise<Inputs> {
  const ids = ss.map((s) => s.profile_id);
  const hourly = ss.filter((s) => s.pay_type === 'stunde').map((s) => s.profile_id);
  const comm = ss.filter((s) => s.commission).map((s) => s.profile_id);
  if (!ids.length) return { times: [], invoices: [], earlier: [], leave: [], claims: [] };
  const [times, invoices, earlier, leave, claims] = await Promise.all([
    hourly.length ? backend.list<TimeEntry>('time_entries', { in: ['profile_id', hourly], gte: ['date', `${M}-01`], lte: ['date', lastDay(M)] }) : Promise.resolve([] as TimeEntry[]),
    comm.length ? backend.list<Invoice>('invoices', { eq: { kind: 'rechnung' }, in: ['seller_id', comm], gte: ['date', `${ymAdd(M, -30)}-01`] }) : Promise.resolve([] as Invoice[]),
    backend.list<Payslip>('payslips', { in: ['profile_id', ids], gte: ['month', `${ymAdd(M, -24)}-01`] }),
    backend.list<LeaveEntry>('leave_entries', { in: ['profile_id', ids] }),
    // Genehmigte Spesen aus dem Modul «Spesen» (0017_spesen.sql) kommen ohne Abzüge auf die Abrechnung
    backend.list<ExpenseClaim>('expense_claims', { in: ['profile_id', ids], lte: ['date', lastDay(M)] }).then((l) => l.filter((c) => c.status === 'genehmigt' || c.status === 'ausbezahlt')).catch(() => [] as ExpenseClaim[])
  ]);
  return { times, invoices, earlier, leave, claims };
}
function build(s: PaySettings, M: string, i: Inputs, co: PayCompany | null, manual?: PayLine[], slipId: string | null = null) {
  const b = buildPayslip({ month: M, s, co, times: i.times, invoices: i.invoices, earlier: i.earlier.filter((p) => p.profile_id === s.profile_id), leave: i.leave, manual,
    claims: claimsForSlip(i.claims, s.profile_id, M, slipId) });
  return { ...b, info: { ...b.info, text: co?.slip_text ?? null } as PayInfo };
}
function MonthNav({ value, onChange }: { value: string; onChange: (m: string) => void }) {
  return (
    <span className="monthnav">
      <button className="iconbtn" aria-label="Vormonat" onClick={() => onChange(ymAdd(value, -1))}><Icon name="back" size={18} /></button>
      <b aria-live="polite">{monthLabel(value)}</b>
      <button className="iconbtn" aria-label="Nächster Monat" onClick={() => onChange(ymAdd(value, 1))}><Icon name="chev" size={18} /></button>
    </span>
  );
}

// ---------- Monatsübersicht ----------
function Overview() {
  const [M, setM] = useState(() => validYm(sessionStorage.getItem('trick2-lohnmonat') ?? undefined));
  useEffect(() => { sessionStorage.setItem('trick2-lohnmonat', M); }, [M]);
  const { people } = usePeople();
  const settings = useRows<PaySettings>('pay_settings');
  const slips = useRows<Payslip>('payslips', { eq: { month: `${M}-01` } });
  const co = useRows<PayCompany>('pay_company');
  const [busy, setBusy] = useState(false);
  const [dlg, setDlg] = useState(false);
  const setOf = (pid: string) => settings.rows?.find((s) => s.profile_id === pid);
  const slipOf = (pid: string) => slips.rows?.find((s) => s.profile_id === pid);
  const staff = people.filter((p) => p.role !== 'superadmin' && (p.active || !!slipOf(p.id)));
  const missing = staff.filter((p) => p.active && setOf(p.id) && !slipOf(p.id));
  const list = slips.rows ?? [];
  const tot = (k: 'gross' | 'deductions' | 'net') => list.reduce((x, s) => x + Number(s[k]), 0);
  const released = list.filter((s) => s.status === 'freigegeben').length;

  async function createAll() {
    setBusy(true);
    try {
      const ss = missing.map((p) => setOf(p.id)!);
      const inp = await inputsFor(ss, M);
      for (const s of ss) {
        const b = build(s, M, inp, co.rows?.[0] ?? null);
        await backend.insert('payslips', { profile_id: s.profile_id, month: `${M}-01`, status: 'entwurf', lines: b.lines, info: b.info });
      }
      toast(ss.length === 1 ? `1 Abrechnung für ${monthLabel(M)} erstellt (Entwurf).` : `${ss.length} Abrechnungen für ${monthLabel(M)} erstellt (Entwürfe).`);
    } catch (e) { toast((e as Error).message, true); }
    finally { setBusy(false); void slips.reload(); }
  }

  return (
    <AppShell title="Löhne" back="/m/buchhaltung" actions={<button className="btn" onClick={() => setDlg(true)}>Abzüge &amp; Sätze</button>}>
      <div className="toolbar">
        <MonthNav value={M} onChange={setM} />
        <span className="sp" />
        {missing.length > 0 && <button className="btn pri" onClick={() => void createAll()} disabled={busy}><Icon name="plus" size={18} />{busy ? 'Wird erstellt …' : `Abrechnungen erstellen (${missing.length})`}</button>}
      </div>
      <div className="kpis">
        <div className="kpi"><span className="muted small">Bruttolöhne</span><b>{fr(tot('gross'))}</b></div>
        <div className="kpi"><span className="muted small">Abzüge</span><b>{fr(tot('deductions'))}</b></div>
        <div className="kpi"><span className="muted small">Auszahlung</span><b>{fr(tot('net'))}</b></div>
        <div className={'kpi' + (list.length > released ? ' warnk' : '')}><span className="muted small">Freigegeben</span><b>{released} von {list.length}</b></div>
      </div>
      <ErrorBox msg={settings.err ?? slips.err} />
      {(!settings.rows || !slips.rows) && !settings.err && <Spinner />}
      {settings.rows && slips.rows && (
        <div className="list invs" aria-label={`Löhne ${monthLabel(M)}`}>
          {staff.map((p) => {
            const s = setOf(p.id), sl = slipOf(p.id);
            const [label, cls] = sl ? STATUS[sl.status] : s ? ['Nicht erstellt', ''] : ['Keine Lohnangaben', ''];
            return (
              <Link key={p.id} to={sl || s ? `${p.id}/${M}` : p.id} className="li inv">
                <span className="lmain"><b>{p.full_name}{p.active ? '' : ' (deaktiviert)'}</b><span className="muted small">{payLabel(s)}{sl?.info?.hours != null && s?.pay_type === 'stunde' ? ` · ${dec(sl.info.hours)} Std.` : ''}</span></span>
                {sl && <span className="amt" title="Auszahlung">{fr(Number(sl.net))}</span>}
                <span className={'pill ' + cls}>{label}</span>
              </Link>
            );
          })}
          {!staff.length && <p className="muted">Noch keine Mitarbeitenden.</p>}
        </div>
      )}
      <p className="muted small">Abrechnungen sind zuerst Entwürfe. Nach der Freigabe sieht die Person ihre Abrechnung im Mitarbeiterbereich unter «Meine Lohnabrechnungen». Auf eine Person tippen für Lohnangaben, Provision, Ferien und Überstunden.</p>
      {dlg && <CompanyDialog cur={co.rows?.[0] ?? null} onClose={() => setDlg(false)} onSaved={() => { setDlg(false); void co.reload(); }} />}
    </AppShell>
  );
}

/** Abzüge der Firma: AHV/IV/EO, ALV (mit Höchstlohn), NBU, Krankentaggeld, Text auf der Abrechnung */
function CompanyDialog({ cur, onClose, onSaved }: { cur: PayCompany | null; onClose: () => void; onSaved: () => void }) {
  const base = cur ?? PAY_DEFAULTS;
  const [f, setF] = useState({ ahv_pct: String(base.ahv_pct), alv_pct: String(base.alv_pct), alv_max: String(base.alv_max), nbu_pct: String(base.nbu_pct), ktg_pct: String(base.ktg_pct), slip_text: base.slip_text ?? '' });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((o) => ({ ...o, [k]: e.target.value }));
  async function save() {
    const v = { ahv_pct: num(f.ahv_pct), alv_pct: num(f.alv_pct), alv_max: num(f.alv_max), nbu_pct: num(f.nbu_pct), ktg_pct: num(f.ktg_pct) };
    if (Object.values(v).some((x) => !Number.isFinite(x) || x < 0)) { setErr('Bitte die Zahlen prüfen.'); return; }
    if (v.ahv_pct > 20 || v.alv_pct > 10 || v.nbu_pct > 10 || v.ktg_pct > 10) { setErr('Ein Prozentsatz ist zu hoch.'); return; }
    setBusy(true); setErr(null);
    try {
      const row = { ...v, slip_text: f.slip_text.trim() || null };
      if (cur) await backend.update('pay_company', cur.id, row); else await backend.insert('pay_company', row);
      toast('Abzüge gespeichert. Sie gelten für neue und neu berechnete Abrechnungen.'); onSaved();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Modal title="Abzüge & Sätze" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="payco" disabled={busy}>Speichern</button></>}>
      <form id="payco" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <p className="muted small">Arbeitnehmeranteile in Prozent vom Bruttolohn. Vorgaben: AHV/IV/EO 5.3 %, ALV 1.1 % bis Fr. 148’200 pro Jahr. NBU und Krankentaggeld gemäss Ihrer Versicherung. BVG und Quellensteuer stehen bei der Person.</p>
        <div className="row3">
          <div className="fl"><label htmlFor="pc-a">AHV/IV/EO (%)</label><input id="pc-a" inputMode="decimal" value={f.ahv_pct} onChange={set('ahv_pct')} /></div>
          <div className="fl"><label htmlFor="pc-l">ALV (%)</label><input id="pc-l" inputMode="decimal" value={f.alv_pct} onChange={set('alv_pct')} /></div>
          <div className="fl"><label htmlFor="pc-m">ALV-Höchstlohn pro Jahr (Fr.)</label><input id="pc-m" inputMode="decimal" value={f.alv_max} onChange={set('alv_max')} /></div>
        </div>
        <div className="row2">
          <div className="fl"><label htmlFor="pc-n">NBU Nichtberufsunfall (%)</label><input id="pc-n" inputMode="decimal" value={f.nbu_pct} onChange={set('nbu_pct')} /></div>
          <div className="fl"><label htmlFor="pc-k">Krankentaggeld (%)</label><input id="pc-k" inputMode="decimal" value={f.ktg_pct} onChange={set('ktg_pct')} /></div>
        </div>
        <div className="fl"><label htmlFor="pc-t">Text auf der Lohnabrechnung</label><textarea id="pc-t" rows={2} maxLength={500} value={f.slip_text} onChange={set('slip_text')} placeholder="z. B. Fragen zur Lohnabrechnung beantwortet …" /></div>
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}

// ---------- Person ----------
type PTab = 'abr' | 'lohn' | 'ferien';
function Person() {
  const { pid = '' } = useParams();
  const nav = useNavigate();
  const { byId } = usePeople();
  const person = byId.get(pid);
  const settings = useRows<PaySettings>('pay_settings', { eq: { profile_id: pid } });
  const slips = useRows<Payslip>('payslips', { eq: { profile_id: pid }, order: ['month', 'desc'] });
  const s = settings.rows?.[0] ?? null;
  const [tab, setTab] = useState<PTab | null>(null);
  const cur: PTab = tab ?? (settings.rows && !s ? 'lohn' : 'abr');
  const [M, setM] = useState(todayYm());
  return (
    <AppShell title={person?.full_name ?? 'Lohn'} back="/m/buchhaltung/loehne">
      <div className="toolbar"><Tabs label="Bereich" value={cur} onChange={setTab} items={[['abr', 'Abrechnungen', slips.rows?.length], ['lohn', 'Lohnangaben'], ['ferien', 'Ferien & Überstunden']]} /></div>
      <ErrorBox msg={settings.err ?? slips.err} />
      {!settings.rows && !settings.err && <Spinner />}
      {settings.rows && cur === 'abr' && (
        <>
          <section className="card">
            <div className="sechead"><h2>Abrechnung</h2><span className="muted small">{payLabel(s)}</span></div>
            {!s ? <p className="note">Zuerst die <button className="linkbtn" onClick={() => setTab('lohn')}>Lohnangaben</button> erfassen.</p> : (
              <div className="row wrap">
                <div className="fl narrow"><label htmlFor="ps-m">Monat</label><input id="ps-m" type="month" value={M} onChange={(e) => e.target.value && setM(e.target.value)} /></div>
                <button className="btn pri" onClick={() => nav(M)}>{slips.rows?.some((x) => ym(x.month) === M) ? 'Abrechnung öffnen' : 'Abrechnung erstellen'}</button>
              </div>
            )}
          </section>
          <div className="list invs" aria-label="Lohnabrechnungen">
            {(slips.rows ?? []).map((x) => {
              const [l, c] = STATUS[x.status];
              return (
                <Link key={x.id} to={ym(x.month)} className="li inv">
                  <span className="lmain"><b>{monthLabel(ym(x.month))}</b><span className="muted small">Brutto {fr(Number(x.gross))} · Abzüge {fr(Number(x.deductions))}{x.released_at ? ` · freigegeben ${dateCH(x.released_at)}` : ''}</span></span>
                  <span className="amt">{fr(Number(x.net))}</span><span className={'pill ' + c}>{l}</span>
                </Link>
              );
            })}
            {slips.rows && !slips.rows.length && s && <p className="muted">Noch keine Abrechnungen.</p>}
          </div>
        </>
      )}
      {settings.rows && cur === 'lohn' && <PayForm pid={pid} cur={s} onSaved={() => void settings.reload()} />}
      {settings.rows && cur === 'ferien' && <LeaveTab pid={pid} s={s} name={person?.full_name ?? ''} />}
    </AppShell>
  );
}

// ---------- Lohnangaben ----------
const HOLIDAY: [string, string][] = [['8.33', '8.33 % (4 Wochen)'], ['10.64', '10.64 % (5 Wochen)'], ['13.04', '13.04 % (6 Wochen)']];
function PayForm({ pid, cur, onSaved }: { pid: string; cur: PaySettings | null; onSaved: () => void }) {
  const c = cur;
  const [f, setF] = useState(() => ({
    pay_type: c?.pay_type ?? 'monat', monthly_salary: String(c?.monthly_salary ?? ''), hourly_rate: String(c?.hourly_rate ?? ''), workload: String(c?.workload ?? 100),
    holiday_pct: String(c?.holiday_pct ?? (c ? 0 : 8.33)), thirteenth: c?.thirteenth ?? 'dezember', vacation_days: String(c?.vacation_days ?? 25),
    commission: c?.commission ?? false, comm_threshold: String(c?.comm_threshold ?? 20000), comm_rate: String(c?.comm_rate ?? 15), comm_basis: c?.comm_basis ?? 'zahlung',
    comm_interval: String(c?.comm_interval ?? 1), comm_start: ym(c?.comm_start ?? today()), comm_gross: c?.comm_gross ?? false,
    bvg_amount: String(c?.bvg_amount ?? 0), qst_pct: String(c?.qst_pct ?? 0), ahv_no: c?.ahv_no ?? '', iban: c?.iban ?? '', note: c?.note ?? '', entry_date: c?.entry_date ?? ''
  }));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((o) => ({ ...o, [k]: v }));
  const inp = (k: keyof typeof f) => (e: { target: { value: string } }) => set(k, e.target.value as never);
  const monthly = f.pay_type === 'monat';
  const ex = num(f.comm_threshold) + 5000;

  function check() {
    const N = (k: keyof typeof f, lo: number, hi: number, name: string) => { const v = num(f[k]); return !Number.isFinite(v) || v < lo || v > hi ? `Bitte ${name} prüfen.` : null; };
    return (monthly ? N('monthly_salary', 0, 1e6, 'den Monatslohn') : N('hourly_rate', 0, 1e4, 'den Stundenlohn'))
      ?? (num(f.workload) > 0 && num(f.workload) <= 100 ? null : 'Das Pensum liegt zwischen 1 und 100 %.')
      ?? (monthly ? null : N('holiday_pct', 0, 25, 'die Ferienentschädigung'))
      ?? N('vacation_days', 0, 60, 'die Ferientage')
      ?? (f.commission ? N('comm_threshold', 0, 1e8, 'die Schwelle') ?? N('comm_rate', 0, 100, 'den Provisionssatz') : null)
      ?? N('bvg_amount', 0, 1e5, 'den BVG-Abzug') ?? N('qst_pct', 0, 50, 'die Quellensteuer')
      ?? (f.ahv_no.trim() && !/^756\.\d{4}\.\d{4}\.\d{2}$/.test(f.ahv_no.trim()) ? 'Die AHV-Nummer hat die Form 756.1234.5678.97.' : null)
      ?? (f.entry_date && !(f.entry_date >= '1950-01-01' && f.entry_date <= '2100-12-31') ? 'Bitte das Eintrittsdatum prüfen.' : null);
  }
  async function save() {
    const e = check(); if (e) { setErr(e); return; }
    setErr(null); setBusy(true);
    const row = {
      pay_type: f.pay_type, monthly_salary: monthly ? num(f.monthly_salary) : 0, hourly_rate: monthly ? 0 : num(f.hourly_rate), workload: num(f.workload),
      holiday_pct: monthly ? 0 : num(f.holiday_pct), thirteenth: f.thirteenth, vacation_days: num(f.vacation_days),
      commission: f.commission, comm_threshold: num(f.comm_threshold), comm_rate: num(f.comm_rate), comm_basis: f.comm_basis, comm_interval: num(f.comm_interval),
      comm_start: `${f.comm_start}-01`, comm_gross: f.comm_gross, bvg_amount: num(f.bvg_amount), qst_pct: num(f.qst_pct),
      ahv_no: f.ahv_no.trim() || null, iban: f.iban.trim() || null, note: f.note.trim() || null, entry_date: f.entry_date || null
    };
    try {
      if (cur) await backend.update('pay_settings', cur.id, row); else await backend.insert('pay_settings', { profile_id: pid, ...row });
      toast('Lohnangaben gespeichert.'); onSaved();
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }

  return (
    <form className="settings pform" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <section className="card">
        <h2>Lohn</h2>
        <div className="seg" role="group" aria-label="Lohnart">
          <button type="button" className={monthly ? 'on' : ''} aria-pressed={monthly} onClick={() => set('pay_type', 'monat')}>Monatslohn (Festanstellung)</button>
          <button type="button" className={!monthly ? 'on' : ''} aria-pressed={!monthly} onClick={() => set('pay_type', 'stunde')}>Stundenlohn</button>
        </div>
        <div className="row3 mt">
          {monthly
            ? <div className="fl"><label htmlFor="pf-m">Monatslohn brutto (Fr.)</label><input id="pf-m" inputMode="decimal" value={f.monthly_salary} onChange={inp('monthly_salary')} /></div>
            : <div className="fl"><label htmlFor="pf-h">Stundenlohn brutto (Fr.)</label><input id="pf-h" inputMode="decimal" value={f.hourly_rate} onChange={inp('hourly_rate')} /><span className="muted small">Stunden aus der Zeiterfassung</span></div>}
          <div className="fl"><label htmlFor="pf-w">Pensum (%)</label><input id="pf-w" inputMode="decimal" value={f.workload} onChange={inp('workload')} /></div>
          <div className="fl"><label htmlFor="pf-13">13. Monatslohn</label>
            <select id="pf-13" value={f.thirteenth} onChange={(e) => set('thirteenth', e.target.value as PaySettings['thirteenth'])}>
              <option value="nein">Kein 13. Monatslohn</option>
              <option value="dezember">{monthly ? 'Im Dezember' : 'Ja (8.33 % mit jedem Lohn)'}</option>
              <option value="monatlich">{monthly ? 'Monatlich anteilig (1/12)' : 'Ja (8.33 % mit jedem Lohn)'}</option>
            </select></div>
        </div>
        <div className="row3">
          {!monthly && <div className="fl"><label htmlFor="pf-f">Ferienentschädigung (%)</label><input id="pf-f" list="pf-fl" inputMode="decimal" value={f.holiday_pct} onChange={inp('holiday_pct')} />
            <datalist id="pf-fl">{HOLIDAY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</datalist><span className="muted small">8.33 % = 4 Wochen, 10.64 % = 5 Wochen</span></div>}
          <div className="fl"><label htmlFor="pf-v">Ferientage pro Jahr (bei 100 %)</label><input id="pf-v" inputMode="decimal" value={f.vacation_days} onChange={inp('vacation_days')} />
            <span className="muted small">Anspruch bei {dec(num(f.workload) || 100)} %: {dec(num(f.vacation_days) * (num(f.workload) || 100) / 100)} Tage</span></div>
          <div className="fl"><label htmlFor="pf-e">Eintritt</label><input id="pf-e" type="date" value={f.entry_date} onChange={inp('entry_date')} />
            <span className="muted small">Im Eintrittsjahr: 13. Monatslohn und Ferien anteilig</span></div>
        </div>
      </section>

      <section className="card" aria-label="Provision">
        <div className="setrow">
          <span><b>Provision</b><span className="muted small">Prozent vom verrechneten Umsatz über einer Schwelle pro Monat. Zählt die Rechnungen, bei denen die Person unter «Verrechnet durch» steht (aus einem Auftrag automatisch die verantwortliche Person).</span></span>
          <Toggle on={f.commission} onChange={(v) => set('commission', v)} label="Provision" />
        </div>
        {f.commission && (
          <>
            <div className="row3 mt">
              <div className="fl"><label htmlFor="pf-ct">Ab Umsatz pro Monat (Fr.)</label><input id="pf-ct" inputMode="decimal" value={f.comm_threshold} onChange={inp('comm_threshold')} /><span className="muted small">Bis zu diesem Betrag keine Provision</span></div>
              <div className="fl"><label htmlFor="pf-cr">Provision (%)</label><input id="pf-cr" inputMode="decimal" value={f.comm_rate} onChange={inp('comm_rate')} /><span className="muted small">auf jedem weiteren Franken</span></div>
              <div className="fl"><label htmlFor="pf-cg">Berechnet auf</label>
                <select id="pf-cg" value={f.comm_gross ? '1' : '0'} onChange={(e) => set('comm_gross', e.target.value === '1')}><option value="0">Betrag ohne MWST</option><option value="1">Betrag mit MWST</option></select></div>
            </div>
            <div className="row3">
              <div className="fl"><label htmlFor="pf-cb">Provision zählt</label>
                <select id="pf-cb" value={f.comm_basis} onChange={(e) => set('comm_basis', e.target.value as PaySettings['comm_basis'])}>
                  <option value="zahlung">Erst wenn der Kunde bezahlt hat</option>
                  <option value="rechnung">Schon bei der Rechnung (im Voraus)</option>
                </select></div>
              <div className="fl"><label htmlFor="pf-ci">Auszahlung</label>
                <select id="pf-ci" value={f.comm_interval} onChange={inp('comm_interval')}>{INTERVALS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
              <div className="fl"><label htmlFor="pf-cs">Ab Monat</label><input id="pf-cs" type="month" value={f.comm_start} onChange={(e) => e.target.value && set('comm_start', e.target.value)} /></div>
            </div>
            <p className="note small">Beispiel: {fr(ex)} Umsatz in einem Monat → {dec(num(f.comm_rate))} % von {fr(ex - num(f.comm_threshold))} = <b>{fr(commissionOf(ex, num(f.comm_threshold), num(f.comm_rate)))}</b> Provision.
              {' '}{f.comm_basis === 'zahlung' ? 'Gezählt wird im Monat, in dem der Kunde bezahlt.' : 'Gezählt wird im Monat der Rechnung, sobald sie versendet ist, auch wenn der Kunde noch nicht bezahlt hat.'}
              {' '}Ausbezahlt {intervalLabel(num(f.comm_interval))}{num(f.comm_interval) > 1 ? ` (ab ${monthLabel(f.comm_start)}, zusammen mit dem Lohn des letzten Monats)` : ''}. Spätere Zahlungen oder Korrekturen kommen automatisch mit der nächsten Auszahlung.</p>
            {cur?.commission && <CommPreview s={cur} />}
          </>
        )}
      </section>

      <section className="card">
        <h2>Abzüge und Angaben</h2>
        <div className="row2">
          <div className="fl"><label htmlFor="pf-b">BVG Pensionskasse pro Monat (Fr.)</label><input id="pf-b" inputMode="decimal" value={f.bvg_amount} onChange={inp('bvg_amount')} /><span className="muted small">Arbeitnehmeranteil gemäss Vorsorgeausweis</span></div>
          <div className="fl"><label htmlFor="pf-q">Quellensteuer (%)</label><input id="pf-q" inputMode="decimal" value={f.qst_pct} onChange={inp('qst_pct')} /><span className="muted small">0 = keine</span></div>
        </div>
        <div className="row2">
          <div className="fl"><label htmlFor="pf-a">AHV-Nummer</label><input id="pf-a" value={f.ahv_no} onChange={inp('ahv_no')} placeholder="756.1234.5678.97" /></div>
          <div className="fl"><label htmlFor="pf-i">IBAN für die Lohnzahlung</label><input id="pf-i" value={f.iban} onChange={inp('iban')} placeholder="CH.. .... .... .... .... ." /></div>
        </div>
        <div className="fl"><label htmlFor="pf-n">Notiz</label><input id="pf-n" maxLength={500} value={f.note} onChange={inp('note')} /><span className="muted small">Sichtbar für die Lohnverwaltung und die Person selbst</span></div>
        <p className="muted small">AHV/IV/EO, ALV, NBU und Krankentaggeld gelten für alle und stehen unter «Abzüge &amp; Sätze».</p>
      </section>
      <ErrorBox msg={err} />
      <div><button className="btn pri" disabled={busy}>{busy ? 'Wird gespeichert …' : 'Lohnangaben speichern'}</button></div>
    </form>
  );
}

/** Umsatz und Provision der letzten 6 Monate (nach den gespeicherten Angaben) */
function CommPreview({ s }: { s: PaySettings }) {
  const M = todayYm();
  const inv = useRows<Invoice>('invoices', { eq: { kind: 'rechnung', seller_id: s.profile_id }, gte: ['date', `${ymAdd(M, -12)}-01`] });
  const months = useMemo(() => Array.from({ length: 6 }, (_, k) => ymAdd(M, -k)), [M]);
  const rev = useMemo(() => revenueByMonth(inv.rows ?? [], s.profile_id, s.comm_basis, s.comm_gross), [inv.rows, s]);
  if (!inv.rows) return null;
  return (
    <div className="tw mt"><table className="t stack" aria-label="Umsatz und Provision">
      <thead><tr><th>Monat</th><th className="num">Umsatz {s.comm_basis === 'zahlung' ? 'bezahlt' : 'verrechnet'}</th><th className="num">Provision</th></tr></thead>
      <tbody>{months.map((m) => {
        const r = rev.get(m) ?? 0;
        return <tr key={m}><td>{monthLabel(m)}{m === M ? ' (bisher)' : ''}</td><td className="num" data-l="Umsatz">{fr(r)}</td><td className="num" data-l="Provision">{fr(commissionOf(r, s.comm_threshold, s.comm_rate))}</td></tr>;
      })}</tbody>
    </table></div>
  );
}

// ---------- Ferien und Überstunden ----------
function LeaveTab({ pid, s, name }: { pid: string; s: PaySettings | null; name: string }) {
  const leave = useRows<LeaveEntry>('leave_entries', { eq: { profile_id: pid }, order: ['date', 'desc'] });
  const cs = useRows<CompanySettings>('company_settings');
  const [year, setYear] = useState(new Date().getFullYear());
  const [kind, setKind] = useState<LeaveKind>('ferien');
  const [f, setF] = useState({ date: today(), date_to: today(), amount: '1', note: '' });
  const [auto, setAuto] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { confirm, dialog } = useConfirm();
  const all = leave.rows ?? [];
  const b = balances(s ?? { vacation_days: 25, workload: 100 }, all, `${year}-12`);
  const years = [...new Set([new Date().getFullYear(), ...all.map((e) => Number(e.date.slice(0, 4)))])].sort((a, c) => c - a);
  const shown = all.filter((e) => e.date.startsWith(String(year)));
  const setDates = (date: string, date_to: string) => setF((o) => ({ ...o, date, date_to, ...(kind === 'ferien' && auto && date_to >= date ? { amount: String(workdays(date, date_to)) } : {}) }));

  async function add(override?: { kind: LeaveKind; date: string; amount: number; note: string }) {
    const k = override?.kind ?? kind, a = override ? override.amount : num(f.amount);
    if (!Number.isFinite(a) || a === 0 || Math.abs(a) > 1000) { setErr(k === 'ueberstunden' ? 'Bitte Stunden angeben (nicht 0).' : 'Bitte Tage angeben (nicht 0).'); return; }
    if (k === 'ferien' && a < 0) { setErr('Ferientage sind positiv. Für eine Korrektur «Ferien-Korrektur» wählen.'); return; }
    if (k === 'ferien' && f.date_to < f.date) { setErr('Das Ende liegt vor dem Beginn.'); return; }
    setErr(null); setBusy(true);
    try {
      const date = override?.date ?? f.date;
      await backend.insert('leave_entries', { profile_id: pid, kind: k, date, date_to: k === 'ferien' ? f.date_to : null, amount: a, note: (override?.note ?? f.note).trim() || null });
      toast(`${LEAVE[k]} eingetragen.`); setF((o) => ({ ...o, note: '' })); void leave.reload();
      if (Number(date.slice(0, 4)) !== year) setYear(Number(date.slice(0, 4)));
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  async function del(e: LeaveEntry) {
    if (!(await confirm(`${LEAVE[e.kind]} vom ${dateCH(e.date)} löschen?`))) return;
    try { await backend.remove('leave_entries', e.id); toast('Eintrag gelöscht.'); void leave.reload(); } catch (x) { toast((x as Error).message, true); }
  }

  return (
    <>
      <div className="toolbar">
        <div className="fl"><select aria-label="Jahr" className="sm" value={year} onChange={(e) => setYear(Number(e.target.value))}>{years.map((y) => <option key={y} value={y}>{y}</option>)}</select></div>
        {!s && <span className="muted small">Ohne Lohnangaben gilt ein Anspruch von 25 Tagen bei 100 %.</span>}
      </div>
      <div className="kpis">
        <div className="kpi"><span className="muted small">Ferienanspruch {year}</span><b>{dec(b.vacation.entitlement + b.vacation.correction)} Tage</b></div>
        <div className="kpi"><span className="muted small">Bezogen</span><b>{dec(b.vacation.taken)} Tage</b></div>
        <div className={'kpi' + (b.vacation.rest < 0 ? ' bad' : '')}><span className="muted small">Restferien</span><b>{dec(b.vacation.rest)} Tage</b></div>
        <div className={'kpi' + (b.overtime < 0 ? ' bad' : '')}><span className="muted small">Überstunden-Saldo</span><b>{dec(b.overtime)} Std.</b></div>
      </div>

      <section className="card" aria-label="Eintragen">
        <h2>Eintragen</h2>
        <div className="seg" role="group" aria-label="Art">
          {(['ferien', 'ueberstunden', 'ferien_korrektur'] as LeaveKind[]).map((k) => (
            <button key={k} type="button" className={kind === k ? 'on' : ''} aria-pressed={kind === k} onClick={() => { setKind(k); setF((o) => ({ ...o, amount: k === 'ferien' ? String(workdays(o.date, o.date_to >= o.date ? o.date_to : o.date)) : '' })); }}>{LEAVE[k]}</button>
          ))}
        </div>
        <form className="form mt" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <div className="row3">
            <div className="fl"><label htmlFor="lv-f">{kind === 'ferien' ? 'Von' : 'Datum'}</label><input id="lv-f" type="date" value={f.date} onChange={(e) => e.target.value && setDates(e.target.value, kind === 'ferien' && f.date_to < e.target.value ? e.target.value : f.date_to)} /></div>
            {kind === 'ferien' && <div className="fl"><label htmlFor="lv-t">Bis</label><input id="lv-t" type="date" value={f.date_to} min={f.date} onChange={(e) => e.target.value && setDates(f.date, e.target.value)} /></div>}
            <div className="fl"><label htmlFor="lv-n">{kind === 'ueberstunden' ? 'Stunden' : 'Tage'}</label><input id="lv-n" inputMode="decimal" value={f.amount} onChange={(e) => { setAuto(false); setF((o) => ({ ...o, amount: e.target.value })); }} />
              <span className="muted small">{kind === 'ferien' ? 'Mo–Fr gezählt, halbe Tage mit 0.5' : kind === 'ueberstunden' ? 'Minus = kompensiert oder ausbezahlt' : 'z. B. Übertrag Vorjahr (+) oder Kürzung (−)'}</span></div>
          </div>
          <div className="fl"><label htmlFor="lv-x">Notiz</label><input id="lv-x" maxLength={300} value={f.note} onChange={(e) => setF((o) => ({ ...o, note: e.target.value }))} placeholder={kind === 'ferien' ? 'z. B. Sommerferien' : kind === 'ueberstunden' ? 'z. B. Pikett-Einsatz' : 'z. B. Übertrag 2026'} /></div>
          <ErrorBox msg={err} />
          <div><button className="btn pri" disabled={busy}>{LEAVE[kind]} eintragen</button></div>
        </form>
      </section>

      <OvertimeHint pid={pid} s={s} weekly={Number(cs.rows?.[0]?.weekly_hours ?? 42)} leave={all} name={name} onAdd={(date, amount, note) => void add({ kind: 'ueberstunden', date, amount, note })} />

      <div className="tw"><table className="t stack" aria-label={`Einträge ${year}`}>
        <thead><tr><th>Datum</th><th>Art</th><th className="num">Anzahl</th><th>Notiz</th><th /></tr></thead>
        <tbody>
          {shown.map((e) => (
            <tr key={e.id}>
              <td>{dateCH(e.date)}{e.date_to && e.date_to !== e.date ? ` – ${dateCH(e.date_to)}` : ''}</td>
              <td data-l="Art">{LEAVE[e.kind]}</td>
              <td className="num" data-l="Anzahl">{e.amount > 0 && e.kind !== 'ferien' ? '+' : ''}{dec(Number(e.amount))} {e.kind === 'ueberstunden' ? 'Std.' : Math.abs(Number(e.amount)) === 1 ? 'Tag' : 'Tage'}</td>
              <td data-l="Notiz">{e.note ?? ''}</td>
              <td className="acts"><button className="iconbtn" aria-label={`${LEAVE[e.kind]} vom ${dateCH(e.date)} löschen`} onClick={() => void del(e)}><Icon name="x" size={16} /></button></td>
            </tr>
          ))}
          {!shown.length && <tr><td colSpan={5} className="muted">Keine Einträge {year}.</td></tr>}
        </tbody>
      </table></div>
      {dialog}
    </>
  );
}

/** Vorschlag aus der Zeiterfassung: gearbeitete Stunden gegen Sollzeit (Pensum, Ferien abgezogen) */
function OvertimeHint({ pid, s, weekly, leave, name, onAdd }: { pid: string; s: PaySettings | null; weekly: number; leave: LeaveEntry[]; name: string; onAdd: (date: string, amount: number, note: string) => void }) {
  const [M, setM] = useState(ymAdd(todayYm(), -1));
  const times = useRows<TimeEntry>('time_entries', { eq: { profile_id: pid }, gte: ['date', `${M}-01`], lte: ['date', lastDay(M)] });
  if (!times.rows) return null;
  const worked = hoursIn(times.rows, M, pid);
  const target = targetHours(M, weekly, Number(s?.workload ?? 100), leave, pid);
  const diff = Math.round((worked - target) * 4) / 4;
  const booked = leave.some((e) => e.kind === 'ueberstunden' && e.note?.startsWith(`Zeiterfassung ${monthShort(M)}`));
  return (
    <section className="card" aria-label="Überstunden aus der Zeiterfassung">
      <div className="sechead"><h2>Überstunden aus der Zeiterfassung</h2><MonthNav value={M} onChange={setM} /></div>
      {!times.rows.length ? <p className="muted small">{name || 'Diese Person'} hat im {monthLabel(M)} keine Zeit erfasst.</p> : (
        <div className="row wrap">
          <span>Gearbeitet <b>{dec(worked)} Std.</b> · Soll {dec(target)} Std. ({dec(weekly)} Std./Woche{Number(s?.workload ?? 100) < 100 ? `, ${dec(Number(s?.workload))} %` : ''}, Ferien abgezogen) · Differenz <b className={diff < 0 ? 'neg' : ''}>{diff > 0 ? '+' : ''}{dec(diff)} Std.</b></span>
          {diff !== 0 && <button className="btn sm" disabled={booked} onClick={() => onAdd(lastDay(M), diff, `Zeiterfassung ${monthShort(M)}`)}>{booked ? 'Schon eingetragen' : `${diff > 0 ? '+' : ''}${dec(diff)} Std. eintragen`}</button>}
        </div>
      )}
    </section>
  );
}

// ---------- Abrechnung ----------
const ADD: [PayLine['kind'], string][] = [['lohn', 'Zulage / Bonus'], ['abzug', 'Abzug'], ['spesen', 'Spesen']];
const GROUP: Record<PayLine['kind'], string> = { lohn: 'Lohn', abzug: 'Abzüge', spesen: 'Spesen (ohne Abzüge)' };
/** Eigene Zeilen behalten ihre Eingabe (z. B. «12.» beim Tippen), die Reihenfolge kommt aus der Berechnung */
function keepRaw(built: PayLine[], manual: PayLine[]) {
  const q: Record<PayLine['kind'], PayLine[]> = { lohn: [], abzug: [], spesen: [] };
  manual.forEach((l) => q[l.kind].push(l));
  return built.map((l) => (l.auto ? l : q[l.kind].shift() ?? l));
}
const detail = (l: PayLine) => [l.base != null ? (l.unit ? `${dec(l.base)} ${l.unit}` : fr(l.base)) : null, l.rate != null ? (l.unit ? `à ${fr(l.rate)}` : `${dec(l.rate)} %`) : null].filter(Boolean).join(' · ');

function Slip() {
  const { pid = '', month } = useParams();
  const M = validYm(month);
  const me = useMe();
  const nav = useNavigate();
  const { byId } = usePeople();
  const person = byId.get(pid);
  const [st, setSt] = useState<{ s: PaySettings | null; co: PayCompany | null; slip: Payslip | null; inp: Inputs | null } | null>(null);
  const [lines, setLines] = useState<PayLine[]>([]);
  const [info, setInfo] = useState<PayInfo>({});
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const { confirm, dialog } = useConfirm();

  async function load(recalc = false) {
    try {
      const [ss, cos, ex] = await Promise.all([
        backend.list<PaySettings>('pay_settings', { eq: { profile_id: pid } }),
        backend.list<PayCompany>('pay_company'),
        backend.list<Payslip>('payslips', { eq: { profile_id: pid, month: `${M}-01` } })
      ]);
      const s = ss[0] ?? null, co = cos[0] ?? null, slip = ex[0] ?? null;
      const inp = s && slip?.status !== 'freigegeben' ? await inputsFor([s], M) : null;
      setSt({ s, co, slip, inp });
      if (slip && !recalc) { setLines(slip.lines ?? []); setInfo(slip.info ?? {}); setDirty(false); return; }
      if (s && inp) {
        const manual = (recalc ? lines : slip?.lines ?? []).filter((l) => !l.auto);
        const b = build(s, M, inp, co, manual.map((l) => ({ ...l, amount: num(l.amount) || 0 })), slip?.id ?? null);
        setLines(keepRaw(b.lines, manual)); setInfo(b.info); setDirty(true);
      }
    } catch (e) { setErr((e as Error).message); }
  }
  useEffect(() => { setSt(null); void load(); }, [pid, M]); // eslint-disable-line react-hooks/exhaustive-deps

  const title = `${person?.full_name ?? 'Lohn'} · ${monthLabel(M)}`;
  const back = `/m/buchhaltung/loehne/${pid}`;
  if (!st) return <AppShell title={title} back={back}><ErrorBox msg={err} />{!err && <Spinner />}</AppShell>;
  if (!st.s && !st.slip) return <AppShell title={title} back={back}><Empty>Für diese Person gibt es noch keine Lohnangaben. <Link to={back}>Lohnangaben erfassen</Link></Empty></AppShell>;
  const slip = st.slip;
  const ro = slip?.status === 'freigegeben';
  const t = sums(lines.map((l) => ({ ...l, amount: num(l.amount) })));
  const spesen = lines.filter((l) => l.kind === 'spesen').reduce((x, l) => x + num(l.amount), 0);
  /** Eigene Zeilen ändern: Lohn, Abzüge (AHV, ALV …) und Summen gleich neu rechnen, mit den beim Öffnen geladenen Daten */
  const change = (next: PayLine[]) => {
    setDirty(true);
    if (!st.s || !st.inp || ro) { setLines(next); return; }
    const manual = next.filter((l) => !l.auto);
    const b = build(st.s, M, st.inp, st.co, manual.map((l) => ({ ...l, amount: num(l.amount) || 0 })), st.slip?.id ?? null);
    setLines(keepRaw(b.lines, manual)); setInfo(b.info);
  };
  /** Genehmigte Spesen, die noch nicht in dieser Abrechnung stehen (z. B. nach dem Erstellen genehmigt) */
  const newClaims = !ro && st.inp ? claimsForSlip(st.inp.claims, pid, M, slip?.id ?? null).filter((c) => !lines.some((l) => l.claims?.includes(c.id))) : [];
  const setLine = (k: number, p: Partial<PayLine>) => change(lines.map((l, i) => (i === k ? { ...l, ...p } : l)));
  const c = info.commission;

  function check() {
    for (const l of lines) {
      if (l.auto) continue;
      if (!l.text.trim() || l.text.trim().length > 120) return 'Jede Zeile braucht eine Bezeichnung (höchstens 120 Zeichen).';
      if (!Number.isFinite(num(l.amount)) || Math.abs(num(l.amount)) > 1e7) return `Bitte den Betrag bei «${l.text.trim()}» prüfen.`;
    }
    return null;
  }
  async function save(status?: Payslip['status'], msg = 'Abrechnung gespeichert.') {
    const e = check(); if (e) { setErr(e); return false; }
    setErr(null); setBusy(true);
    const clean = lines.map((l) => ({ ...l, text: l.text.trim(), amount: Math.round(num(l.amount) * 100) / 100 }));
    const row = { lines: clean, info: { ...info, text: st!.co?.slip_text ?? info.text ?? null }, ...(status ? { status } : {}) };
    try {
      if (slip) await backend.update('payslips', slip.id, row);
      else await backend.insert('payslips', { profile_id: pid, month: `${M}-01`, status: status ?? 'entwurf', ...row });
      await load(); toast(msg); return true;
    } catch (x) { setErr((x as Error).message); return false; } finally { setBusy(false); }
  }
  async function release() {
    if (!(await confirm(`Abrechnung ${monthLabel(M)} freigeben? ${person ? person.full_name.split(' ')[0] : 'Die Person'} sieht sie danach im Mitarbeiterbereich.`, 'Freigeben'))) return;
    await save('freigegeben', 'Abrechnung freigegeben.');
  }
  async function unrelease() {
    if (!(await confirm('Freigabe aufheben? Die Person sieht die Abrechnung erst nach der nächsten Freigabe wieder.', 'Freigabe aufheben'))) return;
    setBusy(true);
    try { await backend.update('payslips', slip!.id, { status: 'entwurf' }); await load(); toast('Freigabe aufgehoben, wieder Entwurf.'); }
    catch (x) { toast((x as Error).message, true); } finally { setBusy(false); }
  }
  async function del() {
    if (!slip || !(await confirm(`Entwurf ${monthLabel(M)} löschen?`))) return;
    try { await backend.remove('payslips', slip.id); toast('Entwurf gelöscht.'); nav(back); } catch (x) { toast((x as Error).message, true); }
  }
  async function pdf() {
    if (!slip || dirty) { if (ro || !(await save())) return; }
    const cur = (await backend.list<Payslip>('payslips', { eq: { profile_id: pid, month: `${M}-01` } }))[0];
    if (cur) await openPayslipPdf(cur, { full_name: person?.full_name ?? '', job_title: person?.job_title }, st!.s, me).catch((x) => toast((x as Error).message, true));
  }

  return (
    <AppShell title={title} back={back} actions={<button className="btn" onClick={() => void pdf()} disabled={busy}>PDF</button>}>
      <section className="card">
        <div className="sechead">
          <span className="row wrap"><span className={'pill ' + (slip ? STATUS[slip.status][1] : '')}>{slip ? STATUS[slip.status][0] : 'Noch nicht gespeichert'}</span>
            {slip?.released_at && <span className="muted small">freigegeben {dateCH(slip.released_at)}</span>}
            <span className="muted small">{payLabel(st.s)}</span></span>
          {!ro && st.s && <button className="btn sm" onClick={() => void load(true)} disabled={busy} title="Lohn, Stunden, Provision und Abzüge neu berechnen. Eigene Zeilen bleiben."><Icon name="refresh" size={16} />Neu berechnen</button>}
        </div>
        {!slip && <p className="note small">Vorschlag aus Lohnangaben{st.s?.pay_type === 'stunde' ? ', Zeiterfassung' : ''}{st.s?.commission ? ' und Rechnungen' : ''}. Prüfen, ergänzen und speichern.</p>}
        {newClaims.length > 0 && <p className="note small" role="status">{newClaims.length === 1 ? '1 genehmigter Spesen-Eintrag ist' : `${newClaims.length} genehmigte Spesen-Einträge sind`} noch nicht in dieser Abrechnung. «Neu berechnen» nimmt sie auf.</p>}
        {ro && <p className="note small">Freigegeben: {person?.full_name.split(' ')[0] ?? 'Die Person'} sieht diese Abrechnung im Mitarbeiterbereich. Zum Ändern zuerst die Freigabe aufheben.</p>}
        <div className="payl">
          {(['lohn', 'abzug', 'spesen'] as PayLine['kind'][]).map((kind) => {
            const idx = lines.map((l, i) => [l, i] as const).filter(([l]) => l.kind === kind);
            if (!idx.length) return null;
            return (
              <div key={kind} className="pgroup" role="group" aria-label={GROUP[kind]}>
                <h3>{GROUP[kind]}</h3>
                {idx.map(([l, i]) => l.auto || ro ? (
                  <div key={i} className="prow">
                    <span className="pt">{l.text}{detail(l) && <small className="muted">{detail(l)}</small>}</span>
                    <span className="b">{l.base != null ? (l.unit ? `${dec(l.base)} ${l.unit}` : fr(l.base)) : ''}</span>
                    <span className="r">{l.rate != null ? (l.unit ? fr(l.rate) : `${dec(l.rate)} %`) : ''}</span>
                    <span className="a">{kind === 'abzug' ? '−' : ''}{fr(num(l.amount)).slice(4)}</span><span />
                  </div>
                ) : (
                  <div key={i} className="prow edit">
                    <input aria-label={`${GROUP[kind]}: Bezeichnung`} disabled={busy} value={l.text} maxLength={120} placeholder={kind === 'lohn' ? 'z. B. Bonus, Zulage Pikett' : kind === 'abzug' ? 'z. B. Vorschuss, Parkplatz' : 'z. B. Spesen Verpflegung'} onChange={(e) => setLine(i, { text: e.target.value })} />
                    <span className="b" /><span className="r" />
                    <input className="a" aria-label={`${GROUP[kind]}: Betrag`} disabled={busy} inputMode="decimal" value={String(l.amount)} onChange={(e) => setLine(i, { amount: e.target.value as unknown as number })} />
                    <button className="iconbtn" aria-label={`${l.text || GROUP[kind]} entfernen`} onClick={() => change(lines.filter((_, k) => k !== i))}><Icon name="x" size={16} /></button>
                  </div>
                ))}
              </div>
            );
          })}
          {!ro && <div className="row wrap">{ADD.map(([k, l]) => <button key={k} className="btn sm" disabled={busy} onClick={() => change([...lines, { text: '', kind: k, amount: 0 }])}><Icon name="plus" size={16} />{l}</button>)}</div>}
        </div>
        <div className="totals">
          <span>Bruttolohn</span><b>{fr(t.gross)}</b>
          <span>Abzüge</span><b>{t.deductions ? '−' : ''}{fr(t.deductions).slice(4)}</b>
          {spesen !== 0 && <><span>Spesen</span><b>{fr(spesen)}</b></>}
          <span className="tt">Auszahlung</span><b className="tt">{fr(t.net)}</b>
        </div>
        <ErrorBox msg={err} />
      </section>

      {(c || info.vacation || info.hours != null) && (
        <section className="card" aria-label="Angaben zur Abrechnung">
          <h2>Grundlagen</h2>
          {info.hours != null && <p>Arbeitsstunden laut Zeiterfassung: <b>{dec(info.hours)} Std.</b>{info.hourly_rate ? ` à ${fr(info.hourly_rate)}` : ''}</p>}
          {info.vacation && <p>Ferien {info.vacation.year}: Anspruch {dec(info.vacation.entitlement + info.vacation.correction)} Tage, bezogen {dec(info.vacation.taken)}, Rest <b>{dec(info.vacation.rest)} Tage</b> · Überstunden-Saldo <b>{dec(info.overtime ?? 0)} Std.</b></p>}
          {c && (
            <>
              <p className="muted small">Provision {dec(c.rate)} % über {fr(c.threshold)} pro Monat ({c.gross ? 'mit' : 'ohne'} MWST), {c.basis === 'zahlung' ? 'erst nach Zahlung des Kunden' : 'ab Rechnung (im Voraus)'}, Auszahlung {intervalLabel(c.interval)}.</p>
              {c.months.length > 0 ? (
                <div className="tw"><table className="t stack" aria-label="Provision pro Monat">
                  <thead><tr><th>Monat</th><th className="num">Umsatz</th><th className="num">Provision</th><th className="num">Bereits bezahlt</th><th className="num">Jetzt</th></tr></thead>
                  <tbody>{c.months.map((m) => (
                    <tr key={m.month}><td>{monthLabel(m.month)}</td><td className="num" data-l="Umsatz">{fr(m.revenue)}</td><td className="num" data-l="Provision">{fr(m.commission)}</td><td className="num" data-l="Bereits bezahlt">{m.paid_before ? fr(m.paid_before) : '–'}</td><td className="num" data-l="Jetzt"><b>{fr(m.amount)}</b></td></tr>
                  ))}</tbody>
                </table></div>
              ) : <p className="muted small">In diesem Monat ist keine Provision fällig.</p>}
              {c.accrued > 0 && <p className="note small">Aufgelaufen, noch nicht ausbezahlt: <b>{fr(c.accrued)}</b>{c.next_payout ? ` – kommt mit dem Lohn ${monthLabel(c.next_payout)}` : ''}.</p>}
            </>
          )}
        </section>
      )}

      <div className="actions row wrap">
        {!ro && <button className="btn" onClick={() => void save()} disabled={busy || (!dirty && !!slip)}>{slip ? 'Speichern' : 'Als Entwurf speichern'}</button>}
        {!ro && <button className="btn pri" onClick={() => void release()} disabled={busy}>Freigeben</button>}
        {ro && <button className="btn" onClick={() => void unrelease()} disabled={busy}>Freigabe aufheben</button>}
        {slip && !ro && <button className="btn danger" onClick={() => void del()} disabled={busy}>Entwurf löschen</button>}
      </div>
      {dialog}
    </AppShell>
  );
}
