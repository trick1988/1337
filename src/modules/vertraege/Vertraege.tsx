import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Empty, SearchBox, Tabs } from '../../components/kit';
import { Check, ErrorBox, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { CompanySettings, Contract, Customer, Invoice, Job, Site } from '../../lib/data';
import { chf, dateCH } from '../../lib/format';
import { usePeople, useRows } from '../../lib/hooks';
import { canUse, moduleByKey } from '../../lib/modules';
import type { ModProps } from '../../pages/ModulePage';
import { addDays, dayLabel, norm, today } from '../shared';
import { ContractDialog } from './ContractDialog';
import {
  TERM_LABEL, annualValue, billAfter, billPer, deadlineSoon, dueBills, dueVisitBills, dueVisits, intervalText, periodLine,
  running, stepVisit, term, termText, visitJob, visitLine, type BillPeriod, type DueVisit
} from './contract';

type View = 'liste' | 'einsaetze' | 'rechnungen';
type Filter = 'laufend' | 'frist' | 'beendet' | 'alle';
const VIEWS: View[] = ['liste', 'einsaetze', 'rechnungen'];
const HORIZONS: [string, string][] = [['14', '2 Wochen'], ['28', '4 Wochen'], ['56', '8 Wochen'], ['91', '3 Monate']];
/** Abo-Rechnungen: Perioden, die in den nächsten Tagen beginnen, schon zeigen */
const BILL_AHEAD = 30;

/** Auswahl pro Vertrag nur von vorne: wer einen späteren Einsatz wählt, wählt die früheren mit (nichts geht vergessen) */
function togglePrefix<T extends { contract: Contract; index: number }>(sel: Set<string>, all: T[], item: T, key: (x: T) => string): Set<string> {
  const next = new Set(sel), on = !sel.has(key(item));
  for (const x of all.filter((y) => y.contract.id === item.contract.id)) {
    if (on && x.index <= item.index) next.add(key(x));
    if (!on && x.index >= item.index) next.delete(key(x));
  }
  return next;
}

export default function Vertraege({ edit }: ModProps) {
  const me = useMe();
  const [sp, setSp] = useSearchParams();
  const view: View = VIEWS.includes(sp.get('ansicht') as View) ? (sp.get('ansicht') as View) : 'liste';
  const setView = (v: View) => setSp(v === 'liste' ? {} : { ansicht: v }, { replace: true });
  const { rows, err, reload, setRows } = useRows<Contract>('contracts', { order: ['created_at', 'desc'] });
  const customers = useRows<Customer>('customers', { order: ['name', 'asc'] });
  const sites = useRows<Site>('sites');
  const settings = useRows<CompanySettings>('company_settings');
  const { people, name } = usePeople();
  const seeJobs = canUse(me, 'einsatzplanung') || canUse(me, 'buchhaltung'), seeInv = canUse(me, 'buchhaltung');
  const canPlan = edit && canUse(me, 'einsatzplanung', true), canBill = edit && canUse(me, 'buchhaltung', true);
  const ids = useMemo(() => (rows ?? []).map((c) => c.id).sort(), [rows]);
  const jobs = useRows<Job>('jobs', { in: ['contract_id', ids] }, seeJobs && ids.length > 0);
  const invs = useRows<Invoice>('invoices', { in: ['contract_id', ids] }, seeInv && ids.length > 0);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('laufend');
  const [horizon, setHorizon] = useState('28');
  const [open, setOpen] = useState<Contract | 'neu' | null>(null);
  const [busy, setBusy] = useState(false);
  const day = today();
  const all = rows ?? [];
  const custOf = (id: string) => customers.rows?.find((c) => c.id === id);
  const siteOf = (id: string | null) => (id ? sites.rows?.find((s) => s.id === id) : undefined);
  const label = (c: Contract) => `${custOf(c.customer_id)?.name ?? 'Kunde'} · ${c.title}`;

  const terms = useMemo(() => new Map(all.map((c) => [c.id, term(c, day)])), [all, day]);
  const T = (c: Contract) => terms.get(c.id) ?? term(c, day);
  const live = all.filter((c) => running(T(c)));
  const soon = live.filter((c) => deadlineSoon(T(c), day));
  const yearly = live.reduce((s, c) => s + annualValue(c), 0);
  const visits4 = live.flatMap((c) => dueVisits(c, day, addDays(day, 28))).length;

  // ---------- Einsätze planen ----------
  const until = addDays(day, Number(horizon));
  const due: DueVisit[] = useMemo(() => all.flatMap((c) => dueVisits(c, day, until)).sort((a, b) => a.date.localeCompare(b.date) || a.contract.id.localeCompare(b.contract.id)), [all, day, until]);
  const vKey = (v: DueVisit) => `${v.contract.id}|${v.date}`;
  const [vSel, setVSel] = useState<Set<string> | null>(null);
  const vChosen = vSel ?? new Set(due.map(vKey));

  async function planVisits() {
    const pick = due.filter((v) => vChosen.has(vKey(v)));
    if (!pick.length) return;
    setBusy(true);
    let made = 0, had = 0;
    try {
      for (const c of all.filter((x) => pick.some((v) => v.contract.id === x.id))) {
        const mine = pick.filter((v) => v.contract.id === c.id).sort((a, b) => a.index - b.index);
        for (const v of mine) {
          if ((jobs.rows ?? []).some((j) => j.contract_id === c.id && j.date === v.date)) { had++; continue; }
          try { await backend.insert<Job>('jobs', visitJob(c, v.date, siteOf(c.site_id))); made++; }
          catch (e) { if (/schon ein Einsatz geplant/.test((e as Error).message)) had++; else throw e; }
        }
        await backend.update('contracts', c.id, { next_visit: stepVisit(c, c.next_visit!, mine[mine.length - 1].index + 1) });
      }
      toast(`${made} ${made === 1 ? 'Einsatz' : 'Einsätze'} eingeplant${had ? `, ${had} schon vorhanden` : ''}. Sie stehen in der Einsatzplanung.`);
      setVSel(null);
    } catch (e) { toast((e as Error).message, true); }
    finally { setBusy(false); void reload(); void jobs.reload(); }
  }
  async function skipVisit(v: DueVisit) {
    try {
      await backend.update('contracts', v.contract.id, { next_visit: stepVisit(v.contract, v.contract.next_visit!, 1) });
      toast(`Einsatz vom ${dateCH(v.date)} ausgelassen.`);
      setVSel(null); void reload();
    } catch (e) { toast((e as Error).message, true); }
  }

  // ---------- Abo-Rechnungen ----------
  const billsDue: BillPeriod[] = useMemo(() => all.flatMap((c) => dueBills(c, day, addDays(day, BILL_AHEAD))).sort((a, b) => a.start.localeCompare(b.start)), [all, day]);
  const perVisit = useMemo(() => all.flatMap((c) => dueVisitBills(c, jobs.rows ?? [], invs.rows ?? []).map((j) => ({ c, j }))), [all, jobs.rows, invs.rows]);
  const bKey = (p: BillPeriod) => `${p.contract.id}|${p.start}`;
  const [bSel, setBSel] = useState<Set<string> | null>(null);
  const bChosen = bSel ?? new Set([...billsDue.filter((p) => p.start <= day).map(bKey), ...perVisit.map((x) => 'j|' + x.j.id)]);
  const bCount = billsDue.filter((p) => bChosen.has(bKey(p))).length + perVisit.filter((x) => bChosen.has('j|' + x.j.id)).length;

  async function makeBills() {
    const st = settings.rows?.[0];
    const vat = st?.vat_rate ?? 8.1, payDays = st?.payment_days ?? 30;
    setBusy(true);
    let made = 0, had = 0;
    const one = async (row: Partial<Invoice>) => {
      const number = await backend.rpc<string>('next_invoice_number', { k: 'rechnung' });
      try { await backend.insert<Invoice>('invoices', { kind: 'rechnung', number, date: day, due_date: addDays(day, payDays), status: 'entwurf', vat_rate: vat, notes: null, ...row }); made++; }
      catch (e) { if (/schon verrechnet/.test((e as Error).message)) had++; else throw e; }
    };
    try {
      for (const c of all) {
        const mine = billsDue.filter((p) => p.contract.id === c.id && bChosen.has(bKey(p))).sort((a, b) => a.index - b.index);
        if (!mine.length) continue;
        for (const p of mine) await one({ title: c.title, customer_id: c.customer_id, lines: [periodLine(c, p)], contract_id: c.id, contract_period: p.start });
        await backend.update('contracts', c.id, { next_bill: billAfter(c, mine[mine.length - 1].index + 1) });
      }
      for (const { c, j } of perVisit.filter((x) => bChosen.has('j|' + x.j.id))) {
        await one({ title: c.title, customer_id: c.customer_id, job_id: j.id, lines: [visitLine(c, j)], contract_id: c.id, contract_period: j.date });
      }
      toast(`${made} ${made === 1 ? 'Rechnungsentwurf' : 'Rechnungsentwürfe'} erstellt${had ? `, ${had} schon verrechnet` : ''}. Sie stehen in der Buchhaltung.`);
      setBSel(null);
    } catch (e) { toast((e as Error).message, true); }
    finally { setBusy(false); void reload(); void invs.reload(); }
  }

  // ---------- Liste ----------
  const n = norm(q);
  const hit = (c: Contract) => {
    if (!n) return true;
    const k = custOf(c.customer_id), s = siteOf(c.site_id);
    return norm(`${c.title} ${k?.name ?? ''} ${k?.city ?? ''} ${s?.name ?? ''} ${s?.street ?? ''} ${s?.city ?? ''} ${c.bill_text ?? ''}`).includes(n);
  };
  const inFilter = (c: Contract, f: Filter) => f === 'alle' || (f === 'laufend' ? running(T(c)) : f === 'frist' ? deadlineSoon(T(c), day) : !running(T(c)));
  const found = all.filter(hit);
  const cnt = (f: Filter) => found.filter((c) => inFilter(c, f)).length;
  const shown = found.filter((c) => inFilter(c, filter)).sort((a, b) => label(a).localeCompare(label(b), 'de'));

  const kpiBar = (
    <div className="kpis">
      <button className="kpi" onClick={() => { setView('liste'); setFilter('laufend'); }}><span className="muted small">Laufende Verträge</span><b>{live.length}</b></button>
      <div className="kpi"><span className="muted small">Wiederkehrender Umsatz pro Jahr</span><b>{chf(yearly)}</b></div>
      <button className={'kpi' + (visits4 ? ' warnk' : '')} onClick={() => setView('einsaetze')}><span className="muted small">Einsätze fällig (4 Wochen)</span><b>{visits4}</b></button>
      <button className={'kpi' + (soon.length ? ' warnk' : '')} onClick={() => { setView('liste'); setFilter('frist'); }}><span className="muted small">Kündigungsfrist bald</span><b>{soon.length}</b></button>
    </div>
  );

  const ready = rows && customers.rows && sites.rows;
  return (
    <AppShell title="Serviceverträge" back="/" actions={edit && <button className="btn pri" onClick={() => setOpen('neu')}><Icon name="plus" size={18} /><span className="hide-s">Vertrag erfassen</span></button>}>
      {kpiBar}
      <div className="toolbar">
        <Tabs label="Ansicht" value={view} onChange={setView} items={[['liste', 'Verträge'], ['einsaetze', 'Einsätze planen', due.length], ['rechnungen', 'Abo-Rechnungen', billsDue.filter((p) => p.start <= day).length + perVisit.length]]} />
        {view === 'liste' && <SearchBox id="v-q" value={q} onChange={setQ} placeholder="Kunde, Ort, Leistung" />}
      </div>
      <ErrorBox msg={err ?? customers.err} />
      {!ready && !err && <Spinner />}

      {view === 'liste' && ready && (
        <>
          <Tabs label="Auswahl" value={filter} onChange={setFilter} items={[['laufend', 'Laufend', cnt('laufend')], ['frist', 'Kündigungsfrist bald', cnt('frist')], ['beendet', 'Beendet / pausiert', cnt('beendet')], ['alle', 'Alle', cnt('alle')]]} />
          {!all.length && (
            <Empty icon={moduleByKey('vertraege')!.icon}>
              Noch keine Serviceverträge. Ein Vertrag hält fest, wie oft Sie beim Kunden vorbeigehen, wie lange er läuft und was er kostet.
              {edit && ' Trick2 schlägt die Einsätze vor und erstellt die Abo-Rechnungen.'}
            </Empty>
          )}
          {all.length > 0 && (
            <div className="list vtlist">
              {shown.map((c) => {
                const t = T(c), s = siteOf(c.site_id), [tl, tp] = TERM_LABEL[t.state];
                const facts = [
                  s ? s.name : null,
                  intervalText(c),
                  c.next_visit && running(t) ? `nächster Einsatz ${dayLabel(c.next_visit)} ${dateCH(c.next_visit)}` : null,
                  c.assignee_id ? name(c.assignee_id) : null
                ].filter(Boolean);
                return (
                  <button key={c.id} className="li vtrow" onClick={() => setOpen(c)}>
                    <span className="lmain"><b>{label(c)}</b>
                      <span className="muted small">{facts.join(' · ')}</span>
                      <span className="muted small">{termText(c, t)}{deadlineSoon(t, day) && t.deadline ? <span className="vtlate"> · Kündigungsfrist bis {dateCH(t.deadline)}</span> : null}</span>
                    </span>
                    <span className="amt">{c.bill_every === 'keine' ? <span className="muted small">nach Aufwand</span> : <>{chf(Number(c.price))}<span className="muted small"> {billPer(c.bill_every)}</span></>}</span>
                    <span className={'pill ' + tp}>{tl}</span>
                  </button>
                );
              })}
              {!shown.length && <p className="muted">{q ? `Keine Treffer für «${q}».` : 'Keine Verträge in dieser Auswahl.'}</p>}
            </div>
          )}
        </>
      )}

      {view === 'einsaetze' && ready && (
        <div className="card vtplan">
          <div className="vthead">
            <h2>Fällige Einsätze</h2>
            <Tabs label="Zeitraum" value={horizon} onChange={(h) => { setHorizon(h); setVSel(null); }} items={HORIZONS} />
          </div>
          {!canPlan && <p className="warn small">Einplanen dürfen Personen, die Serviceverträge und die Einsatzplanung bearbeiten dürfen.</p>}
          {!due.length && <p className="muted">In diesem Zeitraum sind keine Einsätze fällig.</p>}
          {due.length > 0 && (
            <div className="vtitems" role="list">
              {due.map((v) => {
                const c = v.contract, k = vKey(v);
                return (
                  <div key={k} className={'vtitem' + (vChosen.has(k) ? ' on' : '')} role="listitem">
                    {canPlan && <Check on={vChosen.has(k)} onChange={() => setVSel(togglePrefix(vChosen, due, v, vKey))} label={`${label(c)} am ${dateCH(v.date)} einplanen`} />}
                    <span className="vtdate"><b>{dayLabel(v.date)} {dateCH(v.date).slice(0, 6)}</b><span className="muted small">{c.visit_time}</span></span>
                    <span className="lmain"><b>{label(c)}</b>
                      <span className="muted small">{[siteOf(c.site_id)?.name, intervalText(c), c.assignee_id ? name(c.assignee_id) : 'noch nicht zugeteilt'].filter(Boolean).join(' · ')}</span></span>
                    {v.overdue && <span className="pill red">überfällig</span>}
                    {canPlan && v.index === 0 && <button className="btn sm" onClick={() => void skipVisit(v)} title="Diesen Einsatz nicht durchführen, der nächste folgt im Intervall">Auslassen</button>}
                  </div>
                );
              })}
            </div>
          )}
          {canPlan && due.length > 0 && (
            <div className="row wrap vtfoot">
              <span className="muted small">Die Einsätze erscheinen in der Einsatzplanung (Uhrzeit, Dauer und Person aus dem Vertrag) und lassen sich dort verschieben.</span>
              <button className="btn pri" disabled={busy || !vChosen.size} onClick={() => void planVisits()}>{vChosen.size === 1 ? '1 Einsatz einplanen' : `${vChosen.size} Einsätze einplanen`}</button>
            </div>
          )}
          {canUse(me, 'einsatzplanung') && <Link className="linkbtn small" to="/m/einsatzplanung">Zur Einsatzplanung</Link>}
        </div>
      )}

      {view === 'rechnungen' && ready && (
        <div className="card vtplan">
          <h2>Abo-Rechnungen</h2>
          {!canBill && <p className="warn small">Rechnungen erstellen dürfen Personen, die Serviceverträge und die Buchhaltung bearbeiten dürfen.</p>}
          {!billsDue.length && !perVisit.length && <p className="muted">Keine Rechnungen fällig. Perioden, die in den nächsten {BILL_AHEAD} Tagen beginnen, erscheinen hier schon vorher.</p>}
          {(billsDue.length > 0 || perVisit.length > 0) && (
            <div className="vtitems" role="list">
              {billsDue.map((p) => {
                const c = p.contract, k = bKey(p);
                return (
                  <div key={k} className={'vtitem' + (bChosen.has(k) ? ' on' : '')} role="listitem">
                    {canBill && <Check on={bChosen.has(k)} onChange={() => setBSel(togglePrefix(bChosen, billsDue, p, bKey))} label={`${label(c)}, ${p.label} verrechnen`} />}
                    <span className="lmain"><b>{label(c)}</b><span className="muted small">{p.label}{p.partial ? ' (anteilig bis Vertragsende)' : ''}</span></span>
                    <span className="amt">{chf(p.price)}</span>
                    {p.start <= day ? <span className="pill amber">fällig</span> : <span className="pill">ab {dateCH(p.start).slice(0, 6)}</span>}
                  </div>
                );
              })}
              {perVisit.map(({ c, j }) => {
                const k = 'j|' + j.id;
                return (
                  <div key={k} className={'vtitem' + (bChosen.has(k) ? ' on' : '')} role="listitem">
                    {canBill && <Check on={bChosen.has(k)} onChange={(v) => { const s = new Set(bChosen); if (v) s.add(k); else s.delete(k); setBSel(s); }} label={`${label(c)}, Einsatz vom ${dateCH(j.date)} verrechnen`} />}
                    <span className="lmain"><b>{label(c)}</b><span className="muted small">Einsatz vom {dateCH(j.date)} (erledigt)</span></span>
                    <span className="amt">{chf(Number(c.price))}</span>
                    <span className="pill amber">fällig</span>
                  </div>
                );
              })}
            </div>
          )}
          {canBill && bCount > 0 && (
            <div className="row wrap vtfoot">
              <span className="muted small">Trick2 erstellt Entwürfe mit MWST und Zahlungsfrist aus den Firmeneinstellungen. Prüfen und senden Sie sie in der Buchhaltung.</span>
              <button className="btn pri" disabled={busy} onClick={() => void makeBills()}>{bCount === 1 ? '1 Rechnungsentwurf erstellen' : `${bCount} Rechnungsentwürfe erstellen`}</button>
            </div>
          )}
          {seeInv && <Link className="linkbtn small" to="/m/buchhaltung">Zur Buchhaltung</Link>}
        </div>
      )}

      {open && ready && (
        <ContractDialog contract={open === 'neu' ? undefined : open} edit={edit} customers={customers.rows!} sites={sites.rows!} people={people}
          jobs={open === 'neu' ? [] : (jobs.rows ?? []).filter((j) => j.contract_id === open.id)}
          invoices={open === 'neu' ? [] : (invs.rows ?? []).filter((i) => i.contract_id === open.id)}
          onClose={() => setOpen(null)}
          onSaved={(c, msg) => {
            setRows((o) => (open === 'neu' ? [c, ...(o ?? [])] : (o ?? []).map((x) => (x.id === c.id ? c : x))));
            setVSel(null); setBSel(null);
            toast(msg); setOpen(null);
          }}
          onDeleted={(c) => { setRows((o) => (o ?? []).filter((x) => x.id !== c.id)); toast('Vertrag gelöscht.'); setOpen(null); void jobs.reload(); void invs.reload(); }} />
      )}
    </AppShell>
  );
}
