import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { FileButton, useConfirm } from '../../components/kit';
import { Icon } from '../../components/Icon';
import { ErrorBox, Modal, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { Customer, CustomerDoc, CustomerDocKind, Invoice, Site } from '../../lib/data';
import { openFile, prepareDocument } from '../../lib/files';
import { chf, dateCH } from '../../lib/format';
import { useRows } from '../../lib/hooks';
import { canDelete, canUse } from '../../lib/modules';
import { totals } from '../buchhaltung/invoice';

export const DOC_KIND: Record<CustomerDocKind, string> = { rapport: 'Rapport', vertrag: 'Vertrag', offerte: 'Offerte', rechnung: 'Rechnung', andere: 'Dokument' };
const ICON_DOC = 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6';
const INV_STATUS: Record<string, [string, string]> = { entwurf: ['Entwurf', 'amber'], versendet: ['Versendet', 'blue'], angenommen: ['Angenommen', 'green'], abgelehnt: ['Abgelehnt', ''], bezahlt: ['Bezahlt', 'green'] };
export const invoiceTotal = (i: Invoice) => totals(i).total;

/** Dokumente eines Kunden: Rapporte nach jedem Einsatz, Verträge, eigene Uploads, dazu Rechnungen und Offerten */
export function CustomerDocs({ customer, sites, edit }: { customer: Customer; sites: Site[]; edit: boolean }) {
  const me = useMe();
  const docs = useRows<CustomerDoc>('customer_documents', { eq: { customer_id: customer.id }, order: ['created_at', 'desc'] });
  const invs = useRows<Invoice>('invoices', { eq: { customer_id: customer.id }, order: ['date', 'desc'] }, canUse(me, 'buchhaltung'));
  const [site, setSite] = useState('');
  const [kind, setKind] = useState<'' | CustomerDocKind>('');
  const [up, setUp] = useState(false);
  const { confirm, dialog } = useConfirm();
  const siteName = (id: string | null) => { const s = sites.find((x) => x.id === id); return s ? (s.street || s.name) : ''; };
  const shown = (docs.rows ?? []).filter((d) => (!site || d.site_id === site) && (!kind || d.kind === kind));
  const open = (d: CustomerDoc) => void openFile(d.file_path, d.file_name).catch((e) => toast((e as Error).message, true));
  async function del(d: CustomerDoc) {
    if (!(await confirm(`«${d.title}» löschen?`))) return;
    try { await backend.remove('customer_documents', d.id); await backend.removeFile(d.file_path).catch(() => undefined); toast('Dokument gelöscht.'); void docs.reload(); }
    catch (e) { toast((e as Error).message, true); }
  }
  const usedSites = sites.filter((s) => docs.rows?.some((d) => d.site_id === s.id));

  return (
    <section className="card">
      <div className="sechead"><h2>Dokumente</h2>{edit && <button className="btn sm" onClick={() => setUp(true)}><Icon name="plus" size={16} />Dokument hochladen</button>}</div>
      {(usedSites.length > 1 || (docs.rows?.length ?? 0) > 4) && (
        <div className="row wrap docfilter">
          {usedSites.length > 1 && <select aria-label="Einsatzort" value={site} onChange={(e) => setSite(e.target.value)}><option value="">Alle Einsatzorte</option>{usedSites.map((s) => <option key={s.id} value={s.id}>{s.street || s.name}</option>)}</select>}
          <select aria-label="Art" value={kind} onChange={(e) => setKind(e.target.value as CustomerDocKind | '')}><option value="">Alle Arten</option>{Object.entries(DOC_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </div>
      )}
      <ErrorBox msg={docs.err} />
      {docs.rows && !docs.rows.length && <p className="muted">Noch keine Dokumente. Nach jedem erledigten Einsatz wird der Rapport hier automatisch abgelegt.</p>}
      <div className="docs">
        {shown.map((d) => (
          <div key={d.id} className="doc">
            <span className={'dic ' + d.kind}><Icon d={ICON_DOC} size={18} /></span>
            <button className="lmain linkish" onClick={() => open(d)}><b>{d.title}</b><span className="muted small">{DOC_KIND[d.kind]} · {dateCH(d.created_at)}{d.site_id && siteName(d.site_id) && !d.title.includes(siteName(d.site_id)) ? ` · ${siteName(d.site_id)}` : ''}</span></button>
            <button className="btn sm" onClick={() => open(d)}>Öffnen</button>
            {edit && canDelete(me, 'kunden') && <button className="iconbtn" aria-label={`${d.title} löschen`} onClick={() => void del(d)}><Icon d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" size={18} /></button>}
          </div>
        ))}
        {docs.rows && docs.rows.length > 0 && !shown.length && <p className="muted">Keine Dokumente für diese Auswahl.</p>}
      </div>
      {invs.rows && invs.rows.length > 0 && (
        <>
          <h3 className="mt">Rechnungen und Offerten</h3>
          <div className="docs">
            {invs.rows.map((i) => (
              <div key={i.id} className="doc">
                <span className={'dic ' + i.kind}><Icon d={ICON_DOC} size={18} /></span>
                <Link className="lmain" to={`/m/buchhaltung/${i.id}`}><b>{i.number} · {i.title ?? ''}</b><span className="muted small">{i.kind === 'offerte' ? 'Offerte' : 'Rechnung'} vom {dateCH(i.date)} · {chf(invoiceTotal(i))}</span></Link>
                <span className={'pill ' + (INV_STATUS[i.status]?.[1] ?? '')}>{INV_STATUS[i.status]?.[0] ?? i.status}</span>
              </div>
            ))}
          </div>
        </>
      )}
      {up && <UploadDoc customer={customer} sites={sites} onClose={() => setUp(false)} onDone={() => { setUp(false); toast('Dokument abgelegt.'); void docs.reload(); }} />}
      {dialog}
    </section>
  );
}

function UploadDoc({ customer, sites, onClose, onDone }: { customer: Customer; sites: Site[]; onClose: () => void; onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [f, setF] = useState({ title: '', kind: 'vertrag' as CustomerDocKind, site_id: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    if (!file) { setErr('Bitte eine Datei wählen.'); return; }
    setBusy(true); setErr(null);
    try {
      const p = await prepareDocument(file);
      const path = await backend.upload(p.blob, p.name);
      await backend.insert('customer_documents', { customer_id: customer.id, site_id: f.site_id || null, kind: f.kind, title: f.title.trim() || p.name.replace(/\.\w+$/, ''), file_path: path, file_name: p.name });
      onDone();
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  return (
    <Modal title={`Dokument · ${customer.name}`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="udoc" disabled={busy}>{busy ? 'Wird hochgeladen …' : 'Ablegen'}</button></>}>
      <form id="udoc" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="row wrap"><FileButton accept="application/pdf,image/*,.doc,.docx,.xls,.xlsx" onFile={(fl) => { setFile(fl); if (!f.title) setF((o) => ({ ...o, title: fl.name.replace(/\.\w+$/, '').replace(/[_-]+/g, ' ') })); }}>{file ? 'Andere Datei' : 'Datei wählen'}</FileButton>{file && <span className="muted small">{file.name}</span>}</div>
        <div className="fl"><label htmlFor="ud-t">Titel</label><input id="ud-t" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></div>
        <div className="row2">
          <div className="fl"><label htmlFor="ud-k">Art</label><select id="ud-k" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as CustomerDocKind })}>{Object.entries(DOC_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          <div className="fl"><label htmlFor="ud-s">Einsatzort</label><select id="ud-s" value={f.site_id} onChange={(e) => setF({ ...f, site_id: e.target.value })}><option value="">– alle –</option>{sites.map((s) => <option key={s.id} value={s.id}>{s.street || s.name}</option>)}</select></div>
        </div>
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}
