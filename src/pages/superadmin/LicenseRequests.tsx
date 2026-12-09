import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import { Modal, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import { chf, dateCH } from '../../lib/format';
import { LICENSE_PRICE, type Company, type LicenseRequest } from '../../lib/types';

export const REQ_STATUS: Record<LicenseRequest['status'], [string, string]> = {
  offen: ['Offen', 'amber'], freigeschaltet: ['Freigeschaltet', 'blue'], abgelehnt: ['Abgelehnt', 'red'], zurueckgezogen: ['Zurückgezogen', 'sky']
};

/**
 * Superadmin: Anfragen der Firmen für weitere Lizenzen. Ohne companyId alle offenen (Übersicht),
 * mit companyId die offenen und die letzten erledigten dieser Firma (Firmenprofil).
 */
export function LicenseRequests({ companyId, companies, onChanged }: { companyId?: string; companies?: Company[]; onChanged?: () => void }) {
  const [rows, setRows] = useState<LicenseRequest[] | null>(null);
  const [pick, setPick] = useState<LicenseRequest | null>(null);
  const load = useCallback(() => backend.listLicenseRequests(companyId).then(setRows).catch((x) => toast((x as Error).message, true)), [companyId]);
  useEffect(() => { void load(); }, [load]);
  if (!rows) return null;
  const open = rows.filter((r) => r.status === 'offen');
  const done = companyId ? rows.filter((r) => r.status !== 'offen').slice(0, 5) : [];
  if (!open.length && !done.length) return companyId ? <p className="muted small">Keine Anfragen für weitere Lizenzen.</p> : null;
  const co = (r: LicenseRequest) => companies?.find((c) => c.id === r.company_id);
  const price = (r: LicenseRequest) => co(r)?.price_per_license ?? LICENSE_PRICE;
  // Heute: aktuelle Zahl der Firma (kann sich seit der Anfrage geändert haben), sonst die Zahl beim Anfordern
  const now = (r: LicenseRequest) => co(r)?.license_count ?? r.licenses_before;

  return (
    <div className={'lreqs' + (companyId ? '' : ' card')}>
      {!companyId && <h2>Lizenz-Anfragen <span className="pill amber">{open.length} offen</span></h2>}
      {open.map((r) => (
        <div key={r.id} className="lreq">
          <div className="lreq-main">
            <b>{!companyId && <><Link to={`/superadmin/firma/${r.company_id}`}>{r.company_name ?? 'Firma'}</Link>: </>}{r.additional} weitere {r.additional === 1 ? 'Lizenz' : 'Lizenzen'}</b>
            <span className="muted small">heute {now(r)}, neu {now(r) + r.additional} · + {chf(r.additional * price(r))} pro Monat · {r.requested_by_name}, {dateCH(r.created_at)}</span>
            {r.note && <span className="small">«{r.note}»</span>}
          </div>
          <button className="btn pri sm" onClick={() => setPick(r)}>Bearbeiten</button>
        </div>
      ))}
      {done.length > 0 && (
        <ul className="plain lreq-done">
          {done.map((r) => (
            <li key={r.id} className="small">
              <span className={'pill ' + REQ_STATUS[r.status][1]}>{REQ_STATUS[r.status][0]}</span>{' '}
              {dateCH(r.created_at)}: {r.additional} angefragt{r.status === 'freigeschaltet' && r.granted !== r.additional ? `, ${r.granted} freigeschaltet` : ''} · {r.requested_by_name}
              {r.answer && <span className="muted"> · «{r.answer}»</span>}
            </li>
          ))}
        </ul>
      )}
      {pick && <HandleDialog r={pick} price={price(pick)} current={now(pick)} onClose={() => setPick(null)} onDone={() => { setPick(null); void load(); onChanged?.(); }} />}
    </div>
  );
}

function HandleDialog({ r, price, current, onClose, onDone }: { r: LicenseRequest; price: number; current: number; onClose: () => void; onDone: () => void }) {
  const [n, setN] = useState(r.additional);
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  async function go(approve: boolean) {
    setBusy(true);
    try {
      await backend.handleLicenseRequest(r.id, approve, approve ? n : undefined, answer);
      toast(approve ? `${r.company_name ?? 'Die Firma'} hat jetzt ${current + n} Lizenzen.` : 'Anfrage abgelehnt.');
      onDone();
    } catch (x) { toast((x as Error).message, true); setBusy(false); }
  }
  return (
    <Modal title={`Lizenz-Anfrage: ${r.company_name ?? 'Firma'}`} onClose={onClose} footer={<>
      <button className="btn" onClick={() => void go(false)} disabled={busy}>Ablehnen</button>
      <button className="btn pri" onClick={() => void go(true)} disabled={busy || n < 1}>{n} {n === 1 ? 'Lizenz' : 'Lizenzen'} freischalten</button></>}>
      <p>{r.requested_by_name} fordert am {dateCH(r.created_at)} <b>{r.additional} weitere {r.additional === 1 ? 'Lizenz' : 'Lizenzen'}</b> an (heute {current}).</p>
      {r.note && <p className="note">«{r.note}»</p>}
      <div className="licedit">
        <button className="btn" onClick={() => setN(Math.max(1, n - 1))} aria-label="Eine Lizenz weniger" disabled={n <= 1}><Icon name="minus" /></button>
        <label htmlFor="lr-n" className="sr">Freizuschaltende Lizenzen</label>
        <input id="lr-n" type="number" min={1} max={200} value={n} onChange={(e) => setN(Math.max(1, Math.min(200, Number(e.target.value) || 1)))} />
        <button className="btn" onClick={() => setN(Math.min(200, n + 1))} aria-label="Eine Lizenz mehr"><Icon name="plus" /></button>
      </div>
      <p className="lictotal">neu <b>{current + n} Lizenzen</b> · <b>{chf((current + n) * price)}</b> pro Monat <span className="muted">(+ {chf(n * price)})</span></p>
      <div className="fl"><label htmlFor="lr-a">Mitteilung an die Firma (freiwillig)</label>
        <input id="lr-a" maxLength={500} value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="z. B. Rechnung folgt per E-Mail" /></div>
      <p className="muted small">Freischalten erst nach der Bezahlung bzw. wenn die Rechnung gestellt ist. Die Firma sieht den Entscheid unter «Mitarbeiter &amp; Rechte».</p>
    </Modal>
  );
}
