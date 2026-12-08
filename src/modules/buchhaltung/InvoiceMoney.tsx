// Beleg: Zahlungen (auch Teilzahlungen) und Mahnverlauf einer Rechnung, mit offenem Betrag samt Mahngebühren.
import { Link } from 'react-router-dom';
import type { Dunning, Payment } from '../../lib/data';
import { chf, dateCH } from '../../lib/format';
import { DUN_LABEL } from './dunning';

export function InvoiceMoney({ total, fees, paid, open, dunnings, payments, edit, busy, onReprint, onDeleteDunning, onDeletePayment }: {
  total: number; fees: number; paid: number; open: number; dunnings: Dunning[]; payments: Payment[]; edit: boolean; busy: boolean;
  onReprint: (d: Dunning) => void; onDeleteDunning: (d: Dunning) => void; onDeletePayment: (p: Payment) => void;
}) {
  const last = [...dunnings].sort((a, b) => b.level - a.level)[0];
  return (
    <section className="card">
      <h2>Zahlungen und Mahnungen</h2>
      <div className="totals dnsum">
        <span>Rechnungsbetrag</span><b>{chf(total)}</b>
        {fees > 0 && <><span>Mahngebühren</span><b>{chf(fees)}</b></>}
        {paid > 0 && <><span>Bezahlt</span><b>−{chf(paid)}</b></>}
        <span className="tt">{open < 0 ? 'Zu viel bezahlt' : 'Offen'}</span><b className={'tt' + (open > 0.05 ? ' neg' : '')}>{chf(Math.abs(open))}</b>
      </div>
      {payments.length > 0 && (
        <div className="tw mt"><table className="t stack" aria-label="Zahlungen">
          <thead><tr><th>Zahlung vom</th><th>Betrag</th><th>Von</th><th>Quelle</th>{edit && <th />}</tr></thead>
          <tbody>{payments.map((p) => (
            <tr key={p.id}>
              <td data-l="Zahlung vom">{dateCH(p.date)}</td><td data-l="Betrag"><b>{chf(Number(p.amount))}</b></td>
              <td data-l="Von">{p.debtor ?? '–'}{p.message ? <span className="muted small"> · {p.message}</span> : null}</td>
              <td data-l="Quelle">{p.source === 'camt' ? <Link to="/m/buchhaltung/zahlungen">Bankdatei</Link> : 'von Hand'}</td>
              {edit && <td><button className="linkbtn neg" onClick={() => onDeletePayment(p)} disabled={busy} aria-label={`Zahlung vom ${dateCH(p.date)} löschen`}>Löschen</button></td>}
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {dunnings.length > 0 && (
        <div className="tw mt"><table className="t stack" aria-label="Mahnungen">
          <thead><tr><th>Stufe</th><th>Vom</th><th>Frist bis</th><th>Gebühr</th><th>Versand</th><th /></tr></thead>
          <tbody>{dunnings.map((d) => (
            <tr key={d.id}>
              <td data-l="Stufe"><b>{DUN_LABEL[d.level]}</b></td><td data-l="Vom">{dateCH(d.date)}</td><td data-l="Frist bis">{dateCH(d.due_date)}</td>
              <td data-l="Gebühr">{Number(d.fee) > 0 ? chf(Number(d.fee)) : '–'}</td><td data-l="Versand">{d.sent === 'mail' ? 'per E-Mail' : 'PDF'}</td>
              <td><span className="row">
                <button className="linkbtn" onClick={() => onReprint(d)} disabled={busy} aria-label={`${DUN_LABEL[d.level]} als PDF`}>PDF</button>
                {edit && d.id === last?.id && <button className="linkbtn neg" onClick={() => onDeleteDunning(d)} disabled={busy} aria-label={`${DUN_LABEL[d.level]} löschen`}>Löschen</button>}
              </span></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </section>
  );
}
