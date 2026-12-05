import { useState } from 'react';
import { Tabs } from '../../components/kit';
import { ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { AdCost, AdSource, Lead } from '../../lib/data';
import { chf } from '../../lib/format';
import { useRows } from '../../lib/hooks';
import { today } from '../shared';
import { AD_LABEL, AD_SOURCES, MONTHS, perMonth, period, sourceLabel, sourcePill, sourceStats, winRate, type PeriodKind } from './lead';

/** Auswertung: Woher kommen die Aufträge, was kostet eine Anfrage, was bringt die Werbung (ROI)? */
export function Stats({ leads, edit }: { leads: Lead[]; edit: boolean }) {
  const costs = useRows<AdCost>('ad_costs', { order: ['month', 'desc'] });
  const [kind, setKind] = useState<PeriodKind>('monat');
  const [dlg, setDlg] = useState(false);
  const day = today();
  const per = (k: PeriodKind) => period(k, day);
  const p = per(kind);
  const { rows, total } = sourceStats(leads, costs.rows ?? [], p);
  const win = winRate(leads, p.months);
  const bars = perMonth(leads, day, 6);
  const max = Math.max(1, ...bars.map((b) => b.count));
  const first = (costs.rows ?? []).filter((c) => Number(c.amount) > 0).map((c) => c.month).sort()[0];
  const roiClass = (r: number | null) => (r == null ? '' : r >= 3 ? 'good' : r >= 1 ? 'mid' : 'bad');
  const x = (r: number | null) => (r == null ? '–' : `${r.toFixed(1)} ×`);

  return (
    <>
      <div className="kpis">
        <div className="kpi"><span className="muted small">Werbekosten {kind === 'monat' || kind === 'vormonat' ? MONTHS[Number(p.from.slice(5)) - 1] : p.label}</span><b>{chf(total.cost)}</b></div>
        <div className="kpi"><span className="muted small">Umsatz aus Anfragen</span><b>{chf(total.revenue)}</b></div>
        <div className="kpi"><span className="muted small">Gewinnquote</span><b>{win == null ? '–' : `${win} %`}</b></div>
        <div className="kpi"><span className="muted small">Kosten pro Anfrage (Werbung)</span><b>{total.perLead == null ? '–' : chf(total.perLead)}</b></div>
      </div>
      <Tabs label="Zeitraum" value={kind} onChange={setKind} items={[['vormonat', MONTHS[Number(per('vormonat').from.slice(5)) - 1]], ['monat', per('monat').label], ['quartal', 'Quartal'], ['jahr', 'Jahr']]} />
      <ErrorBox msg={costs.err} />
      {!costs.rows && !costs.err && <Spinner />}
      <section className="card">
        <div className="sechead"><h2>Woher kommen die Aufträge?</h2>{edit && <button className="btn sm" onClick={() => setDlg(true)}>Werbekosten erfassen</button>}</div>
        <div className="tblwrap">
          <table className="ltbl">
            <thead><tr><th>Quelle</th><th>Werbekosten</th><th>Anfragen</th><th>Aufträge</th><th>Umsatz</th><th>Kosten pro Anfrage</th><th>ROI</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.source}>
                  <td><span className={'srcpill ' + sourcePill(r.source)}>{r.source === 'website' ? 'Website (ohne Werbung)' : sourceLabel(r.source)}</span></td>
                  <td>{r.cost ? chf(r.cost) : '–'}</td>
                  <td>{r.count}</td>
                  <td>{r.won}</td>
                  <td>{r.revenue ? chf(r.revenue) : '–'}</td>
                  <td>{r.perLead == null ? '–' : chf(r.perLead)}</td>
                  <td className={'roi ' + roiClass(r.roi)}>{x(r.roi)}</td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={7} className="muted">Keine Anfragen und keine Werbekosten in diesem Zeitraum.</td></tr>}
            </tbody>
            {rows.length > 0 && (
              <tfoot><tr><td>Total</td><td>{chf(total.cost)}</td><td>{total.count}</td><td>{total.won}</td><td>{chf(total.revenue)}</td><td>{total.perLead == null ? '–' : chf(total.perLead)}</td><td className={'roi ' + roiClass(total.roi)}>{x(total.roi)}</td></tr></tfoot>
            )}
          </table>
        </div>
        <p className="muted small">Aufträge = gewonnene Anfragen, Umsatz = Betrag der gewonnenen Anfragen (aus Offerte oder Rechnung). ROI = Umsatz ÷ Werbekosten: 9.6 × heisst, aus 1 Franken Werbung wurden 9.60 Franken Umsatz. Gezählt wird nach dem Monat, in dem die Anfrage einging.</p>
      </section>
      <section className="card">
        <h2>Anfragen pro Monat</h2>
        <div className="lbars" role="img" aria-label={bars.map((b) => `${b.label}: ${b.count}`).join(', ')}>
          {bars.map((b, i) => (
            <div key={b.key} className="lbar">
              <b>{b.count}</b>
              <i className={i === bars.length - 1 ? '' : 'o'} style={{ height: Math.max(4, Math.round((b.count / max) * 100)) + 'px' }} />
              <span>{b.label}</span>
            </div>
          ))}
        </div>
        <p className="muted small">{first ? `Werbekosten erfasst seit ${MONTHS[Number(first.slice(5, 7)) - 1]} ${first.slice(0, 4)}. ` : ''}Werbekosten tragen Sie einmal pro Monat ein (Betrag von der Google- oder Facebook-Abrechnung).</p>
      </section>
      {dlg && <CostDialog costs={costs.rows ?? []} onClose={() => setDlg(false)} onSaved={() => { setDlg(false); void costs.reload(); toast('Werbekosten gespeichert.'); }} />}
    </>
  );
}

/** Werbekosten eines Monats pro Kanal */
function CostDialog({ costs, onClose, onSaved }: { costs: AdCost[]; onClose: () => void; onSaved: () => void }) {
  const day = today();
  const months = Array.from({ length: 13 }, (_, i) => { const d = new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1 - i, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`; });
  const [m, setM] = useState(months[0]);
  const of = (month: string) => Object.fromEntries(AD_SOURCES.map((s) => [s, String(costs.find((c) => c.month.slice(0, 10) === month && c.source === s)?.amount ?? '')])) as Record<AdSource, string>;
  const [v, setV] = useState(() => of(months[0]));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const num = (t: string) => Number(t.replace(/['’\s]/g, '').replace(',', '.'));

  async function save() {
    setErr(null);
    for (const s of AD_SOURCES) { const t = v[s].trim(); if (t && (!Number.isFinite(num(t)) || num(t) < 0 || num(t) > 1e7)) { setErr(`Bitte den Betrag für ${AD_LABEL[s]} prüfen.`); return; } }
    setBusy(true);
    try {
      for (const s of AD_SOURCES) {
        const old = costs.find((c) => c.month.slice(0, 10) === m && c.source === s);
        const amount = v[s].trim() ? Math.round(num(v[s]) * 100) / 100 : 0;
        if (old && !amount) await backend.remove('ad_costs', old.id);
        else if (old && Number(old.amount) !== amount) await backend.update('ad_costs', old.id, { amount });
        else if (!old && amount) await backend.insert('ad_costs', { month: m, source: s, amount });
      }
      onSaved();
    } catch (x) { setErr((x as Error).message); setBusy(false); }
  }
  return (
    <Modal title="Werbekosten erfassen" onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="cost-f" disabled={busy}>Speichern</button></>}>
      <form id="cost-f" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="fl"><label htmlFor="cost-m">Monat</label>
          <select id="cost-m" value={m} onChange={(e) => { setM(e.target.value); setV(of(e.target.value)); }}>
            {months.map((x) => <option key={x} value={x}>{MONTHS[Number(x.slice(5, 7)) - 1]} {x.slice(0, 4)}</option>)}
          </select></div>
        {AD_SOURCES.map((s) => (
          <div className="fl" key={s}><label htmlFor={'cost-' + s}>{AD_LABEL[s]} (Fr.)</label>
            <input id={'cost-' + s} inputMode="decimal" value={v[s]} placeholder="0" onChange={(e) => setV((o) => ({ ...o, [s]: e.target.value }))} /></div>
        ))}
        <p className="muted small">Den Betrag finden Sie in der Abrechnung von Google Ads, Meta (Facebook und Instagram) oder local.ch. Leer lassen, wenn es keine Werbung gab.</p>
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}
