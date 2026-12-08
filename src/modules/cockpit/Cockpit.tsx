// Cockpit: Umsatz, Kosten, Gewinn, offene Rechnungen, Umsatz nach Leistung und Kunde, Gewinn pro Auftrag und Auslastung.
// Alle Zahlen kommen in einem Aufruf (cockpit_data in supabase/migrations/0015_cockpit.sql) und werden in cockpit.ts gerechnet.
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Tabs } from '../../components/kit';
import { ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { CompanySettings, Expense } from '../../lib/data';
import { chf, dateCH } from '../../lib/format';
import { useRows } from '../../lib/hooks';
import type { ModProps } from '../../pages/ModulePage';
import { today } from '../shared';
import { LoadList, MonthChart, RankBars } from './Charts';
import {
  COST_HINT, MONTHS_SHORT, PERIODS, byCustomer, byService, costRanking, delta, fetchRange, hourCost, jobResults,
  monthOf, monthly, offers, paidIn, period, receivables, summarize, utilization, type CockpitData, type JobResult, type PeriodKey
} from './cockpit';
import { ExpenseDialog, Expenses } from './Expenses';

type View = 'uebersicht' | 'ausgaben';
const mShort = (m: string) => `${MONTHS_SHORT[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const pctText = (n: number) => `${n.toLocaleString('de-CH', { maximumFractionDigits: 1 })} %`;

/** Veränderung zum Vergleichszeitraum: Pfeil und Text (nie nur Farbe); bei Kosten ist «tiefer» gut */
function Delta({ cur, prev, label, lowerIsGood, points }: { cur: number | null; prev: number | null; label: string; lowerIsGood?: boolean; points?: boolean }) {
  if (cur == null || prev == null) return <span className="ckdelta">{label}: –</span>;
  const d = points ? Math.round((cur - prev) * 10) / 10 : delta(cur, prev);
  if (d == null) return <span className="ckdelta">{label}: {chf(prev)}</span>;
  const good = d === 0 ? null : (d > 0) !== !!lowerIsGood;
  return (
    <span className={'ckdelta' + (good == null ? '' : good ? ' good' : ' bad')}>
      <span aria-hidden="true">{d > 0 ? '▲' : d < 0 ? '▼' : '='}</span> {d > 0 ? '+' : ''}{points ? `${d.toLocaleString('de-CH')} Pp.` : pctText(d)} zu {label}
    </span>
  );
}

export default function Cockpit({ edit }: ModProps) {
  const me = useMe();
  const isAdmin = me.profile.role === 'admin';
  const [sp, setSp] = useSearchParams();
  const view: View = sp.get('ansicht') === 'ausgaben' ? 'ausgaben' : 'uebersicht';
  const pk = (PERIODS.some(([k]) => k === sp.get('zeitraum')) ? sp.get('zeitraum') : 'jahr') as PeriodKey;
  const setParam = (k: string, v: string | null) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }); };
  const day = today();
  const p = useMemo(() => period(pk, day), [pk, day]);
  const range = fetchRange(p);
  const [data, setData] = useState<CockpitData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [open, setOpen] = useState<Expense | 'neu' | null>(null);
  const [hcOpen, setHcOpen] = useState(false);
  const settings = useRows<CompanySettings>('company_settings');

  useEffect(() => {
    let live = true;
    setErr(null);
    backend.rpc<CockpitData>('cockpit_data', { p_from: range.from, p_to: range.to })
      .then((d) => { if (live) setData(d); })
      .catch((e: Error) => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [range.from, range.to, tick]);

  const done = (msg: string) => { setOpen(null); toast(msg); setTick((t) => t + 1); };

  return (
    <AppShell title="Cockpit" back="/" actions={edit && <button className="btn pri" onClick={() => setOpen('neu')}><Icon name="plus" size={18} /><span className="hide-s">Ausgabe erfassen</span></button>}>
      <div className="toolbar cktools">
        <Tabs label="Ansicht" value={view} onChange={(v) => setParam('ansicht', v === 'uebersicht' ? null : v)} items={[['uebersicht', 'Übersicht'], ['ausgaben', 'Ausgaben']]} />
        <Tabs label="Zeitraum" value={pk} onChange={(k) => setParam('zeitraum', k === 'jahr' ? null : k)} items={PERIODS} />
      </div>
      {view === 'ausgaben'
        ? <Expenses p={p} edit={edit} version={tick} onOpen={(x) => setOpen(x)} />
        : (
          <>
            <ErrorBox msg={err} />
            {!data && !err && <Spinner />}
            {data && <Overview d={data} pk={pk} day={day} isAdmin={isAdmin} edit={edit} onHourCost={() => setHcOpen(true)} onExpenses={() => setParam('ansicht', 'ausgaben')} />}
          </>
        )}
      {open && <ExpenseDialog initial={open === 'neu' ? null : open} onClose={() => setOpen(null)} onDone={done} />}
      {hcOpen && <HourCostDialog cur={settings.rows?.[0] ?? null} computed={data ? hourCost({ ...data, settings: { ...data.settings, hour_cost: null } }, p.to) : null}
        onClose={() => setHcOpen(false)} onDone={(m) => { setHcOpen(false); toast(m); void settings.reload(); setTick((t) => t + 1); }} />}
    </AppShell>
  );
}

function Overview({ d, pk, day, isAdmin, edit, onHourCost, onExpenses }: { d: CockpitData; pk: PeriodKey; day: string; isAdmin: boolean; edit: boolean; onHourCost: () => void; onExpenses: () => void }) {
  const p = period(pk, day);
  const s = useMemo(() => summarize(d, p.from, p.to), [d, p.from, p.to]);
  const prev = useMemo(() => summarize(d, p.prevFrom, p.prevTo), [d, p.prevFrom, p.prevTo]);
  const months = useMemo(() => monthly(d, p.to), [d, p.to]);
  const rec = receivables(d, day);
  const paid = paidIn(d, p.from, p.to);
  const off = offers(d, p.from, p.to);
  const hc = hourCost(d, p.to);
  const jobs = useMemo(() => jobResults(d, p.from, p.to, hc.value), [d, p.from, p.to, hc.value]);
  const load = useMemo(() => utilization(d, p.from, p.to, day), [d, p.from, p.to, day]);
  const customers = byCustomer(d, p.from, p.to);
  const services = byService(d, p.from, p.to);
  const costs = costRanking(s);
  const running = p.to === day && pk !== 'vormonat' && pk !== 'vorjahr';

  return (
    <>
      <p className="muted small ckperiod">{p.label}: {dateCH(p.from)} bis {dateCH(p.to)}{running ? ' (bis heute)' : ''} · Vergleich: {p.prevLabel} ({dateCH(p.prevFrom)} bis {dateCH(p.prevTo)})</p>
      <div className="kpis ckkpis">
        <div className="kpi"><span>Umsatz</span><b>{chf(s.revenue)}</b><Delta cur={s.revenue} prev={prev.revenue} label={p.prevLabel} /></div>
        <div className="kpi"><span>Kosten</span><b>{chf(s.costTotal)}</b><Delta cur={s.costTotal} prev={prev.costTotal} label={p.prevLabel} lowerIsGood /></div>
        <div className="kpi"><span>Gewinn</span><b className={s.profit < 0 ? 'ckneg' : ''}>{chf(s.profit)}</b><Delta cur={s.profit} prev={prev.profit} label={p.prevLabel} /></div>
        <div className="kpi"><span>Marge</span><b>{s.margin == null ? '–' : pctText(s.margin)}</b><Delta cur={s.margin} prev={prev.margin} label={p.prevLabel} points /></div>
      </div>
      <div className="kpis ckkpis">
        <div className="kpi"><span>Offene Rechnungen</span><b>{chf(rec.amount)}</b><span className="ckdelta">{rec.count} {rec.count === 1 ? 'Rechnung' : 'Rechnungen'} · heute</span></div>
        <div className="kpi"><span>Davon überfällig</span><b className={rec.lateAmount > 0 ? 'ckneg' : ''}>{chf(rec.lateAmount)}</b><span className="ckdelta">{rec.lateCount} {rec.lateCount === 1 ? 'Rechnung' : 'Rechnungen'} über der Zahlungsfrist</span></div>
        <div className="kpi"><span>Zahlungseingang</span><b>{chf(paid)}</b><span className="ckdelta">bezahlte Rechnungen inkl. MWST</span></div>
        <div className="kpi"><span>Gewinnquote Offerten</span><b>{off.rate == null ? '–' : `${off.rate} %`}</b><span className="ckdelta">{off.count ? `${off.won} angenommen, ${off.lost} abgelehnt, ${off.open} offen` : 'keine Offerten im Zeitraum'}</span></div>
      </div>

      <section className="card">
        <div className="sechead"><h2>Umsatz und Kosten pro Monat</h2></div>
        <MonthChart rows={months} current={monthOf(day)} />
      </section>

      <div className="ckgrid2">
        <section className="card">
          <div className="sechead"><h2>Kosten nach Art</h2>{edit && <button className="btn sm" onClick={onExpenses}>Ausgaben</button>}</div>
          <RankBars empty="Keine Kosten in diesem Zeitraum." items={costs.map((c) => ({
            key: c.key, label: c.label, amount: c.amount, hint: COST_HINT[c.key],
            note: c.key === 'loehne' && s.estimated.length ? `(${s.estimated.length === 1 ? mShort(s.estimated[0]) : `${s.estimated.length} Monate`} geschätzt)` : undefined
          }))} />
          <p className="muted small">Ohne MWST. Löhne mit Arbeitgeberbeiträgen AHV/ALV, BVG und Spesen; Material aus dem Lager zum Einkaufspreis; Fahrzeuge aus Tankbelegen und Service; Werbung aus «Anfragen»; dazu die erfassten Ausgaben.</p>
        </section>
        <section className="card">
          <h2>Umsatz nach Leistung</h2>
          <RankBars empty="Kein Umsatz in diesem Zeitraum." items={services.map((x) => ({ key: x.label, label: x.label, amount: x.amount }))} />
          <p className="muted small">Aus den Rechnungszeilen: Stunden = Arbeitszeit, Anfahrt, Einsätze aus Verträgen = Serviceverträge, Pauschalen mit ihrem Namen, alles andere = Material.</p>
        </section>
      </div>

      <section className="card">
        <h2>Umsatz nach Kunde</h2>
        {customers.length ? (
          <div className="tblwrap">
            <table className="ltbl cktbl">
              <thead><tr><th>Kunde</th><th>Rechnungen</th><th>Umsatz</th><th>Anteil</th></tr></thead>
              <tbody>{customers.slice(0, 10).map((c) => <tr key={c.id}><td>{c.name}</td><td>{c.count}</td><td>{chf(c.revenue)}</td><td>{Math.round(c.share * 100)} %</td></tr>)}</tbody>
            </table>
          </div>
        ) : <p className="muted">Kein Umsatz in diesem Zeitraum.</p>}
        {customers.length > 10 && <p className="muted small">Die 10 grössten von {customers.length} Kunden.</p>}
      </section>

      <section className="card">
        <div className="sechead"><h2>Gewinn pro Auftrag</h2>{isAdmin && <button className="btn sm" onClick={onHourCost}>Stundenkosten</button>}</div>
        <p className="muted small">
          {hc.value == null ? 'Stundenkosten unbekannt: Dafür braucht es Lohnabrechnungen und Zeiterfassung, oder die Firma trägt sie ein.'
            : hc.source === 'einstellung' ? `Stundenkosten ${chf(hc.value)} pro Stunde (eingetragen).`
              : `Stundenkosten ${chf(hc.value)} pro Stunde, berechnet aus Lohnkosten und erfasster Arbeitszeit (${hc.months.map(mShort).join(', ')}).`}
          {' '}Ergebnis = Umsatz ohne MWST − Stunden × Stundenkosten − Material aus dem Lager. ≈ = Stunden aus der geplanten Dauer (keine Zeit auf den Auftrag erfasst).
        </p>
        <JobTable list={jobs} />
      </section>

      <section className="card">
        <h2>Auslastung</h2>
        <LoadList rows={load} />
        <p className="muted small">Auslastung = Zeit in erledigten Einsätzen ÷ erfasste Arbeitszeit (ohne Zeiterfassung: ÷ Sollzeit nach Pensum). Verkauf = Rechnungen mit dieser Person als Verkäufer.</p>
      </section>
      <p className="muted small">Umsatz: versendete und bezahlte Rechnungen nach Rechnungsdatum, ohne MWST. Kosten ohne MWST. Laufende Zeiträume zählen bis heute und werden mit demselben Zeitraum ein Jahr früher verglichen.</p>
    </>
  );
}

function JobTable({ list }: { list: JobResult[] }) {
  if (!list.length) return <p className="muted">Keine verrechneten Aufträge in diesem Zeitraum (nur Rechnungen, die zu einem Auftrag gehören).</p>;
  const split = list.length > 10;
  const parts: [string, JobResult[]][] = split
    ? [['Beste Aufträge', list.slice(0, 5)], ['Schwächste Aufträge', [...list].reverse().slice(0, 5)]]
    : [['', list]];
  const h = (n: number) => n.toLocaleString('de-CH', { maximumFractionDigits: 2 });
  return (
    <>
      {parts.map(([title, rows]) => (
        <div key={title || 'alle'} className="tblwrap">
          {title && <h3 className="cksub">{title}</h3>}
          <table className="ltbl cktbl">
            <thead><tr><th>Auftrag</th><th>Umsatz</th><th>Stunden</th><th>Arbeit</th><th>Material</th><th>Ergebnis</th><th>Marge</th></tr></thead>
            <tbody>
              {rows.map((j) => (
                <tr key={j.id}>
                  <td className="ckwrap"><b>{j.title}</b><span className="muted small"> · {j.customer} · {dateCH(j.date)}</span></td>
                  <td>{chf(j.revenue)}</td>
                  <td>{j.hoursEstimated ? '≈ ' : ''}{h(j.hours)}</td>
                  <td>{j.labour == null ? '–' : chf(j.labour)}</td>
                  <td>{j.material ? chf(j.material) : '–'}</td>
                  <td className={j.result != null && j.result < 0 ? 'ckneg' : ''}>{j.result == null ? '–' : chf(j.result)}</td>
                  <td>{j.margin == null ? '–' : pctText(j.margin)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {split && <p className="muted small">{list.length} verrechnete Aufträge im Zeitraum.</p>}
    </>
  );
}

/** Stundenkosten der Firma eintragen (nur Admin): leer = aus Löhnen und Zeiterfassung berechnen */
function HourCostDialog({ cur, computed, onClose, onDone }: { cur: CompanySettings | null; computed: ReturnType<typeof hourCost> | null; onClose: () => void; onDone: (m: string) => void }) {
  const [v, setV] = useState(cur?.hour_cost != null ? String(cur.hour_cost) : '');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save() {
    setErr(null);
    const t = v.trim().replace(/fr\.?|['’\s]/gi, '').replace(',', '.');
    const n = t ? Number(t) : null;
    if (n != null && (!Number.isFinite(n) || n < 0 || n > 1000)) { setErr('Bitte einen Betrag zwischen 0 und 1000 Franken angeben, oder leer lassen.'); return; }
    setBusy(true);
    try {
      const hour_cost = n == null ? null : Math.round(n * 100) / 100;
      if (cur) await backend.update('company_settings', cur.id, { hour_cost }); else await backend.insert('company_settings', { hour_cost });
      onDone(hour_cost == null ? 'Stundenkosten werden berechnet.' : `Stundenkosten ${chf(hour_cost)} gespeichert.`);
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  return (
    <Modal title="Stundenkosten" onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="hc-f" disabled={busy}>Speichern</button></>}>
      <form id="hc-f" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="fl"><label htmlFor="hc-v">Kosten pro Arbeitsstunde (Fr.)</label>
          <input id="hc-v" inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} placeholder={computed?.value != null ? `berechnet: ${computed.value.toFixed(2)}` : 'z. B. 68'} /></div>
        <p className="muted small">Was eine Stunde Arbeit die Firma kostet: Lohn mit Sozialabgaben, Ferien und Feiertagen, dazu Fahrzeug und Material, die nicht verrechnet werden. Leer lassen: Trick2 rechnet aus den Lohnabrechnungen und der erfassten Arbeitszeit der letzten drei Monate{computed?.value != null ? ` (zurzeit ${chf(computed.value)})` : ' (zurzeit fehlen dafür Daten)'}.</p>
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}
