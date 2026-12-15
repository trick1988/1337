import { useCallback, useEffect, useState } from 'react';
import { Icon } from '../../components/Icon';
import { Modal, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import { dateTimeCH } from '../../lib/format';
import { maskByKey } from '../../lib/masks';
import type { CompanyRegistration } from '../../lib/types';

/** Superadmin: Firmen, die sich selbst angemeldet haben (0034_registrierung.sql). «Firma anlegen» öffnet den Dialog
 *  «Neues Unternehmen» mit den Angaben und der Maske der Anmeldung; die Module wählt der Superadmin. */
export function Registrations({ onCreate }: { onCreate: (r: CompanyRegistration) => void }) {
  const [rows, setRows] = useState<CompanyRegistration[] | null>(null);
  const [no, setNo] = useState<CompanyRegistration | null>(null);
  const load = useCallback(() => backend.listRegistrations().then(setRows).catch((x) => toast((x as Error).message, true)), []);
  useEffect(() => { void load(); }, [load]);
  const open = (rows ?? []).filter((r) => r.status === 'offen');
  if (!open.length) return null;
  return (
    <div className="lreqs card regs">
      <h2>Neue Anmeldungen <span className="pill amber">{open.length} offen</span></h2>
      {open.map((r) => {
        const m = maskByKey(r.mask);
        return (
          <div key={r.id} className="lreq">
            <span className="tic sm" aria-hidden="true"><Icon d={m?.icon ?? ''} size={16} /></span>
            <div className="lreq-main">
              <b>{r.company_name} <span className="pill sky">Maske: {m?.label ?? r.mask}</span></b>
              <span className="muted small">{r.admin_name} · <a href={`mailto:${r.admin_email}`}>{r.admin_email}</a>{r.phone && <> · <a href={`tel:${r.phone.replace(/\s+/g, '')}`}>{r.phone}</a></>} · {r.licenses} {r.licenses === 1 ? 'Person' : 'Personen'} · {dateTimeCH(r.created_at)}</span>
              {r.address && <span className="muted small">{r.address}</span>}
              {r.note && <span className="small">«{r.note}»</span>}
            </div>
            <div className="regacts">
              <button className="btn sm" onClick={() => setNo(r)}>Ablehnen</button>
              <button className="btn pri sm" onClick={() => onCreate(r)}>Firma anlegen</button>
            </div>
          </div>
        );
      })}
      {no && <RejectDialog r={no} onClose={() => setNo(null)} onDone={() => { setNo(null); void load(); }} />}
    </div>
  );
}

function RejectDialog({ r, onClose, onDone }: { r: CompanyRegistration; onClose: () => void; onDone: () => void }) {
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    try { await backend.handleRegistration(r.id, null, answer); toast(`Anmeldung von ${r.company_name} abgelehnt.`); onDone(); }
    catch (x) { toast((x as Error).message, true); setBusy(false); }
  }
  return (
    <Modal title="Anmeldung ablehnen?" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn pri" disabled={busy} onClick={() => void go()}>Ablehnen</button></>}>
      <p>Die Anmeldung von <b>{r.company_name}</b> ({r.admin_name}) verschwindet aus der Liste. Es entsteht keine Firma und kein Login.</p>
      <div className="fl"><label htmlFor="rg-a">Notiz (nur für Trick2)</label><textarea id="rg-a" rows={3} maxLength={500} value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="z. B. doppelte Anmeldung" /></div>
      <p className="muted small">Trick2 schreibt der Firma keine automatische E-Mail. Bei Bedarf: <a href={`mailto:${r.admin_email}`}>{r.admin_email}</a></p>
    </Modal>
  );
}
