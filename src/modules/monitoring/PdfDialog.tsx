// «PDF für Kunden»: Plan mit allen Fallen als PDF erstellen, öffnen, teilen und im Kundendossier ablegen
import { useEffect, useState } from 'react';
import { useMe } from '../../auth/AuthContext';
import { ErrorBox, Modal, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { ArticleLook, Customer, Plan, PlanArea, PlanItem, PlanPhoto, Site } from '../../lib/data';
import { dateCH, localISO } from '../../lib/format';
import { companyLogo } from '../../lib/logo';
import { canUse } from '../../lib/modules';

export function PdfDialog({ plan, items, areas, photos, of, onClose }: { plan: Plan; items: PlanItem[]; areas: PlanArea[]; photos: PlanPhoto[]; of: (k: string) => ArticleLook; onClose: () => void }) {
  const me = useMe();
  const canDoc = !!plan.customer_id && canUse(me, 'kunden', true);
  const [withList, setWithList] = useState(true);
  const [withPhotos, setWithPhotos] = useState(photos.length > 0);
  const [toDossier, setToDossier] = useState(canDoc);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [out, setOut] = useState<{ blob: Blob; url: string; name: string; saved: boolean } | null>(null);
  useEffect(() => () => { if (out) URL.revokeObjectURL(out.url); }, [out]);
  const file = out ? new File([out.blob], out.name, { type: 'application/pdf' }) : null;
  const canShare = !!file && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });

  async function make() {
    setBusy('PDF wird erstellt …'); setErr(null);
    try {
      const [cs, ss, logo] = await Promise.all([
        plan.customer_id ? backend.list<Customer>('customers', { eq: { id: plan.customer_id } }).catch(() => [] as Customer[]) : Promise.resolve([] as Customer[]),
        plan.site_id ? backend.list<Site>('sites', { eq: { id: plan.site_id } }).catch(() => [] as Site[]) : Promise.resolve([] as Site[]),
        companyLogo()
      ]);
      const { buildPlanPdf } = await import('./planPdf');
      const blob = await buildPlanPdf({
        plan, items, areas, photos, of, logo, withList, withPhotos: withPhotos && photos.length > 0,
        company: { name: me.company?.name ?? '', address: me.company?.address ?? null }, customer: cs[0] ?? null, site: ss[0] ?? null
      });
      const name = `Monitoringplan ${plan.name} ${localISO(new Date())}`.replace(/[^\wäöüÄÖÜ .-]+/g, ' ').replace(/\s+/g, ' ').trim() + '.pdf';
      let saved = false;
      if (toDossier && canDoc) {
        setBusy('Wird im Kundendossier abgelegt …');
        const path = await backend.upload(blob, name);
        try {
          await backend.insert('customer_documents', { customer_id: plan.customer_id, site_id: plan.site_id, kind: 'andere', title: `Monitoringplan ${plan.name} – ${dateCH(localISO(new Date()))}`, file_path: path, file_name: name });
          saved = true;
        } catch (e) { await backend.removeFile(path).catch(() => undefined); throw e; }
      }
      setOut({ blob, url: URL.createObjectURL(blob), name, saved });
    } catch (e) { setErr((e as Error).message); } finally { setBusy(null); }
  }
  function open() {
    if (!out) return;
    if (!window.open(out.url, '_blank')) { const a = document.createElement('a'); a.href = out.url; a.download = out.name; a.click(); }
  }
  async function share() {
    if (!file) return;
    try { await navigator.share({ files: [file], title: out!.name }); }
    catch (e) { if ((e as Error).name !== 'AbortError') toast('Teilen ist hier nicht möglich. Bitte herunterladen und anhängen.', true); }
  }

  return (
    <Modal title="Plan als PDF für den Kunden" onClose={onClose}
      footer={out ? <>
        <button key="close" type="button" className="btn" onClick={onClose}>Schliessen</button>
        <a className="btn" href={out.url} download={out.name}>Herunterladen</a>
        {canShare && <button className="btn" onClick={() => void share()}>Teilen</button>}
        <button key="open" type="button" className="btn pri" onClick={open}>PDF öffnen</button>
      </> : <>
        <button key="cancel" type="button" className="btn" onClick={onClose} disabled={!!busy}>Abbrechen</button>
        <button key="make" type="button" className="btn pri" onClick={() => void make()} disabled={!!busy || (!items.length && !areas.length)}>{busy ?? 'PDF erstellen'}</button>
      </>}>
      {!out ? (
        <div className="form">
          {items.length > 0
            ? <p className="muted small">Das PDF zeigt den ganzen Plan mit allen {items.length} Fallen, ihren Beschriftungen{areas.length ? ', den Flächen' : ''} und einer Legende. Darunter können Sie die Liste und die Fotos der letzten Kontrolle beilegen.</p>
            : areas.length > 0 && <p className="muted small">Das PDF zeigt den ganzen Plan mit allen {areas.length} Flächen und einer Legende.</p>}
          {!items.length && !areas.length && <p className="muted">Im Plan sind noch keine Fallen eingetragen.</p>}
          <label className="row"><input type="checkbox" checked={withList} onChange={(e) => setWithList(e.target.checked)} />Liste aller Fallen (Status, Kontrolle, Bemerkung)</label>
          <label className="row"><input type="checkbox" checked={withPhotos && photos.length > 0} disabled={!photos.length} onChange={(e) => setWithPhotos(e.target.checked)} />Fotos der letzten Kontrolle{photos.length ? '' : ' (noch keine Fotos)'}</label>
          {canDoc && <label className="row"><input type="checkbox" checked={toDossier} onChange={(e) => setToDossier(e.target.checked)} />Im Kundendossier ablegen (unter «Dokumente»)</label>}
          <ErrorBox msg={err} />
        </div>
      ) : (
        <div className="form">
          <p><b>Das PDF ist bereit.</b> {out.saved ? 'Es liegt auch im Kundendossier unter «Dokumente».' : ''}</p>
          <p className="muted small">{out.name} · {Math.max(1, Math.round(out.blob.size / 1024))} KB. {canShare ? 'Mit «Teilen» schicken Sie es direkt per E-Mail oder Nachricht an den Kunden.' : 'Laden Sie es herunter und hängen Sie es an Ihre E-Mail an den Kunden.'}</p>
        </div>
      )}
    </Modal>
  );
}
