// Mängelmeldungen › QR-Codes: Meldepunkte am Objekt. Wer den QR-Code scannt (Mieter, Nutzer, Besucher), meldet einen Mangel
// ohne Anmeldung; die Meldung landet hier als «neu». Plakat als PDF zum Aufhängen, Link zum Kopieren oder Testen.
// Regeln: supabase/migrations/0046_qr_meldung.sql, öffentliche Seite: src/pages/PublicDefect.tsx.
import { useMemo, useState } from 'react';
import { useMe } from '../../auth/AuthContext';
import { Icon } from '../../components/Icon';
import { Empty, useConfirm } from '../../components/kit';
import { ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { CompanySettings, Customer, Defect, DefectPoint, Site } from '../../lib/data';
import { openBlob } from '../../lib/files';
import { parsePlace } from '../../lib/geo';
import { useRows } from '../../lib/hooks';
import { publicOrigin } from '../anfragen/FormSettings';
import { isOpen } from './maengel';
import { meldenUrl } from './qr';

const QR = 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2v2h-2zM14 18h2v2h-2zM18 18h2v2h-2zM6.5 6.5h1M16.5 6.5h1M6.5 16.5h1';
const PDF_ICON = 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6';
const EDIT = 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4';
const PAUSE = 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM10 9v6M14 9v6';
const PLAY = 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM10 8.5v7l6-3.5z';
const msg = (e: unknown) => (e as Error).message;
const fileSafe = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'QR';

/** Link im QR-Code: trick2.com/melden/…; in der Demo die Adresse dieser Seite mit # */
export const pointUrl = (token: string) =>
  backend.mode === 'demo' ? meldenUrl(location.origin + location.pathname, token, true) : meldenUrl(publicOrigin(), token);

async function copy(text: string) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const t = document.createElement('textarea');
    t.value = text; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove();
  }
  toast('Link kopiert.');
}

export function QrPoints({ edit, del, customers, sites, categories, defects, onShow }: {
  edit: boolean; del: boolean; customers: Customer[]; sites: Site[]; categories: string[]; defects: Defect[];
  /** Meldungen dieses Meldepunkts in der Liste zeigen */
  onShow: (p: DefectPoint) => void;
}) {
  const me = useMe();
  const points = useRows<DefectPoint>('defect_points', { order: ['name', 'asc'] });
  const [dlg, setDlg] = useState<DefectPoint | 'neu' | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const { confirm, dialog } = useConfirm();
  const cname = (id: string | null) => (id ? customers.find((c) => c.id === id)?.name ?? '' : '');
  const counts = useMemo(() => {
    const m = new Map<string, { all: number; open: number }>();
    for (const d of defects) {
      if (!d.point_id) continue;
      const c = m.get(d.point_id) ?? { all: 0, open: 0 };
      c.all++; if (isOpen(d)) c.open++;
      m.set(d.point_id, c);
    }
    return m;
  }, [defects]);

  async function poster(list: DefectPoint[]) {
    setBusy(list.length === 1 ? list[0].id : 'alle');
    try {
      const file = list.length === 1 ? `QR-Plakat_${fileSafe(list[0].name)}.pdf` : `QR-Plakate_${fileSafe(me.company?.name ?? '')}.pdf`;
      await openBlob(async () => {
        const [{ buildPosterPdf }, { loadLogo }, settings] = await Promise.all([
          import('./posterPdf'), import('../../lib/logo'), backend.list<CompanySettings>('company_settings').catch(() => [] as CompanySettings[])
        ]);
        return buildPosterPdf({ company: me.company?.name ?? 'Firma', logo: await loadLogo(settings[0]?.logo_path), points: list.map((p) => ({ name: p.name, url: pointUrl(p.token) })) });
      }, file);
    } catch (e) { toast(msg(e), true); } finally { setBusy(null); }
  }
  async function toggle(p: DefectPoint) {
    try {
      await backend.update('defect_points', p.id, { active: !p.active });
      toast(p.active ? 'QR-Code ausgeschaltet. Wer ihn scannt, kann nichts mehr melden.' : 'QR-Code wieder eingeschaltet.');
      void points.reload();
    } catch (e) { toast(msg(e), true); }
  }
  async function remove(p: DefectPoint) {
    const n = counts.get(p.id)?.all ?? 0;
    if (!(await confirm(`«${p.name}» löschen? Der QR-Code funktioniert danach nicht mehr.${n ? ` ${n === 1 ? 'Die Meldung bleibt' : `Die ${n} Meldungen bleiben`} erhalten.` : ''}`))) return;
    try { await backend.remove('defect_points', p.id); toast('QR-Code gelöscht.'); void points.reload(); } catch (e) { toast(msg(e), true); }
  }

  const list = points.rows ?? [];
  return (
    <>
      <section className="card qrintro" aria-label="So funktioniert es">
        <span className="qricon"><Icon d={QR} size={26} /></span>
        <div>
          <h2>Mängel per QR-Code melden</h2>
          <p className="muted small">Hängen Sie am Objekt ein Plakat mit QR-Code auf, z. B. im Treppenhaus, in der Waschküche oder beim Lift.
            Mieter, Nutzer und Besucher scannen ihn mit der Handykamera und melden einen Schaden <b>ohne Anmeldung</b>, mit Foto.
            Die Meldung erscheint hier als «Neu», mit Kunde und Ort des QR-Codes.</p>
        </div>
      </section>
      <div className="toolbar row wrap">
        {edit && <button className="btn pri" onClick={() => setDlg('neu')}><Icon name="plus" size={18} />Neuer QR-Code</button>}
        <span className="sp" />
        {list.length > 1 && <button className="btn" onClick={() => void poster(list.filter((p) => p.active))} disabled={!!busy || !list.some((p) => p.active)}>
          <Icon d={PDF_ICON} size={18} />{busy === 'alle' ? 'PDF wird erstellt …' : 'Alle Plakate (PDF)'}</button>}
      </div>
      <ErrorBox msg={points.err} />
      {!points.rows && !points.err && <Spinner />}
      {points.rows && !list.length && (
        <Empty icon={QR}>
          <p><b>Noch keine QR-Codes.</b> {edit ? 'Legen Sie für ein Objekt einen QR-Code an und drucken Sie das Plakat aus.' : 'Das Büro legt die QR-Codes für die Objekte an.'}</p>
          {edit && <button className="btn pri" onClick={() => setDlg('neu')}><Icon name="plus" size={18} />Neuer QR-Code</button>}
        </Empty>
      )}
      {list.length > 0 && (
        <ul className="card qrlist" aria-label="QR-Codes">
          {list.map((p) => {
            const c = counts.get(p.id);
            return (
              <li key={p.id} className={p.active ? '' : 'off'}>
                <div className="lmain">
                  <b>{p.name}</b>
                  <span className="muted small">{[p.place, cname(p.customer_id)].filter(Boolean).join(' · ') || 'Ohne Ort'}{p.category ? ` · ${p.category}` : ''}</span>
                  <span className="qrmeta">
                    {!p.active && <span className="pill">Ausgeschaltet</span>}
                    {c ? <button className="linkbtn small" onClick={() => onShow(p)}>{c.all} {c.all === 1 ? 'Meldung' : 'Meldungen'}{c.open ? `, ${c.open} offen` : ''}</button>
                      : <span className="muted small">Noch keine Meldungen</span>}
                  </span>
                </div>
                <div className="qracts">
                  <button className="btn sm" onClick={() => void poster([p])} disabled={!!busy || !p.active} title="Plakat mit QR-Code zum Aufhängen">
                    <Icon d={PDF_ICON} size={16} />{busy === p.id ? 'PDF …' : 'Plakat'}</button>
                  <button className="btn sm" onClick={() => void copy(pointUrl(p.token))} disabled={!p.active}>Link kopieren</button>
                  <a className="btn sm" href={pointUrl(p.token)} target="_blank" rel="noopener" aria-disabled={!p.active}
                    onClick={(e) => { if (!p.active) e.preventDefault(); }}>Testen</a>
                  {edit && <button className="iconbtn" aria-label={`${p.name} bearbeiten`} title="Bearbeiten" onClick={() => setDlg(p)}><Icon d={EDIT} size={16} /></button>}
                  {edit && <button className="iconbtn" aria-label={p.active ? `${p.name} ausschalten` : `${p.name} einschalten`} title={p.active ? 'Ausschalten' : 'Einschalten'}
                    onClick={() => void toggle(p)}><Icon d={p.active ? PAUSE : PLAY} size={16} /></button>}
                  {del && <button className="iconbtn" aria-label={`${p.name} löschen`} title="Löschen" onClick={() => void remove(p)}><Icon name="trash" size={16} /></button>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {dialog}
      {dlg && <PointDialog initial={dlg === 'neu' ? undefined : dlg} customers={customers} sites={sites} categories={categories}
        onClose={() => setDlg(null)} onDone={(m) => { setDlg(null); toast(m); void points.reload(); }} />}
    </>
  );
}

function PointDialog({ initial, customers, sites, categories, onClose, onDone }: {
  initial?: DefectPoint; customers: Customer[]; sites: Site[]; categories: string[]; onClose: () => void; onDone: (m: string) => void;
}) {
  const [f, setF] = useState({
    name: initial?.name ?? '', customer_id: initial?.customer_id ?? '', site_id: initial?.site_id ?? '', place: initial?.place ?? '', category: initial?.category ?? ''
  });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { confirm, dialog } = useConfirm();
  const own = sites.filter((s) => s.customer_id === f.customer_id);

  /** Neuer Schlüssel im Link (0047_qr_fallen.sql): z. B. Plakat abfotografiert oder missbraucht. Das alte Plakat gilt sofort nicht mehr. */
  async function renew() {
    if (!initial || !(await confirm(`Neuen QR-Code für «${initial.name}» erzeugen? Das bisherige Plakat funktioniert danach nicht mehr und muss ersetzt werden.`, 'Neuen QR-Code erzeugen'))) return;
    setBusy(true);
    try { await backend.rpc<string>('defect_point_new_token', { p_id: initial.id }); onDone('Neuer QR-Code erzeugt. Bitte das neue Plakat drucken und das alte ersetzen.'); }
    catch (x) { setErr(msg(x)); setBusy(false); }
  }
  const addr = (s: Site) => [s.street, [s.zip, s.city].filter(Boolean).join(' ')].filter(Boolean).join(', ');

  function pickCustomer(id: string) {
    const c = customers.find((x) => x.id === id);
    setF((o) => ({
      ...o, customer_id: id, site_id: '',
      place: o.place || (c ? [c.street, [c.zip, c.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') : ''),
      name: o.name || (c?.name ?? '')
    }));
  }
  function pickSite(id: string) {
    const s = sites.find((x) => x.id === id);
    const c = customers.find((x) => x.id === f.customer_id);
    setF((o) => ({
      ...o, site_id: id,
      place: s ? addr(s) || o.place : o.place,
      name: s && (!o.name || o.name === c?.name) ? `${c?.name ? c.name + ' – ' : ''}${s.name}`.slice(0, 80) : o.name
    }));
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (f.name.trim().length < 2) { setErr('Bitte einen Namen angeben, z. B. «Lindenhof – Haus A».'); return; }
    setErr(null); setBusy(true);
    const row = { name: f.name.trim(), customer_id: f.customer_id || null, site_id: f.site_id || null, place: f.place.trim(), category: f.category };
    try {
      // Standort für die Karte der Mängel (ungefähr genügt; ohne Treffer bleibt er leer)
      let geo: { lat: number | null; lng: number | null } = { lat: initial?.lat ?? null, lng: initial?.lng ?? null };
      if (row.place && row.place !== initial?.place) {
        const site = sites.find((s) => s.id === row.site_id);
        if (site?.lat != null && site.lng != null) geo = { lat: Number(site.lat), lng: Number(site.lng) };
        else {
          const g = await backend.geocode(parsePlace(row.place)).catch(() => null);
          geo = g ? { lat: g.lat, lng: g.lng } : { lat: null, lng: null };
        }
      } else if (!row.place) geo = { lat: null, lng: null };
      if (initial) await backend.update('defect_points', initial.id, { ...row, ...geo });
      else await backend.insert('defect_points', { ...row, ...geo });
      onDone(initial ? 'QR-Code gespeichert.' : 'QR-Code angelegt. Jetzt das Plakat drucken und am Objekt aufhängen.');
    } catch (x) { setErr(msg(x)); } finally { setBusy(false); }
  }

  return (
    <Modal title={initial ? 'QR-Code bearbeiten' : 'Neuer QR-Code'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" type="submit" form="qp-form" disabled={busy}>{busy ? 'Wird gespeichert …' : 'Speichern'}</button></>}>
      <form id="qp-form" className="form" onSubmit={(e) => void save(e)}>
        <div className="row2">
          <div className="fl"><label htmlFor="qp-cust">Kunde / Objekt</label>
            <select id="qp-cust" value={f.customer_id} onChange={(e) => pickCustomer(e.target.value)}>
              <option value="">Ohne Kunde</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></div>
          <div className="fl"><label htmlFor="qp-site">Einsatzort / Liegenschaft</label>
            <select id="qp-site" value={f.site_id} onChange={(e) => pickSite(e.target.value)} disabled={!own.length}>
              <option value="">{own.length ? 'Kein bestimmter' : 'Keine erfasst'}</option>
              {own.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select></div>
        </div>
        <div className="fl"><label htmlFor="qp-name">Name auf dem Plakat und im Formular *</label>
          <input id="qp-name" value={f.name} onChange={(e) => setF((o) => ({ ...o, name: e.target.value }))} maxLength={80} placeholder="z. B. Wohnüberbauung Lindenhof – Haus A" /></div>
        <div className="fl"><label htmlFor="qp-place">Ort / Adresse</label>
          <input id="qp-place" value={f.place} onChange={(e) => setF((o) => ({ ...o, place: e.target.value }))} maxLength={200} placeholder="z. B. Lindenstrasse 5, 8500 Frauenfeld" />
          <span className="small muted">Kommt in jede Meldung. Die meldende Person ergänzt, wo genau (z. B. 2. Stock).</span></div>
        <div className="fl"><label htmlFor="qp-cat">Kategorie vorwählen</label>
          <select id="qp-cat" value={f.category} onChange={(e) => setF((o) => ({ ...o, category: e.target.value }))}>
            <option value="">Keine (die meldende Person wählt)</option>
            {[...new Set([f.category, ...categories].filter(Boolean))].map((c) => <option key={c} value={c}>{c}</option>)}
          </select></div>
      </form>
      {initial && (
        <div className="cpcode">
          <span className="muted small">QR-Code auf dem Plakat</span>
          <div className="row wrap"><button type="button" className="btn" onClick={() => void renew()} disabled={busy}><Icon name="refresh" size={18} />Neuen QR-Code erzeugen</button></div>
          <p className="muted small">Ist ein Plakat beschädigt, abfotografiert oder missbraucht worden, erzeugen Sie einen neuen QR-Code. Der alte gilt sofort nicht mehr.</p>
        </div>
      )}
      <ErrorBox msg={err} />
      {dialog}
    </Modal>
  );
}
