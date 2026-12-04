import { useState } from 'react';
import { ErrorBox, Modal } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { Customer, CustomerKind, Site } from '../../lib/data';
import { addr } from '../../components/kit';
import { CUSTOMER_KIND, CUSTOMER_KIND_HINT, clean, sameAddress, sameCustomer, similarCustomers } from '../shared';

// ---------- Kundenart ----------
export const KIND_ICON: Record<CustomerKind, string> = {
  liegenschaft: 'M3 21h18M5 21V7l7-4 7 4v14M9 21v-4h6v4M9 9h.01M15 9h.01M9 13h.01M15 13h.01',
  privat: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1',
  firma: 'M3 21V9l6-3v3l6-3v3l6-3v15zM7 17h2M11 17h2M15 17h2'
};
export function KindPicker({ value, onChange, idp }: { value: CustomerKind; onChange: (k: CustomerKind) => void; idp: string }) {
  return (
    <div className="kinds" role="radiogroup" aria-label="Kundenart">
      {(Object.keys(CUSTOMER_KIND) as CustomerKind[]).map((k) => (
        <button key={k} type="button" id={`${idp}-${k}`} role="radio" aria-checked={value === k} className={'kind' + (value === k ? ' on' : '')} onClick={() => onChange(k)}>
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={KIND_ICON[k]} /></svg>
          <b>{CUSTOMER_KIND[k]}</b>
        </button>
      ))}
      <p className="muted small kindhint">{CUSTOMER_KIND_HINT[value]}</p>
    </div>
  );
}

export interface CustomerDraft { name: string; kind: CustomerKind; contact: string; street: string; zip: string; city: string; email: string; phone: string; notes: string }
export const blankCustomer = (name = '', kind: CustomerKind = 'firma'): CustomerDraft => ({ name, kind, contact: '', street: '', zip: '', city: '', email: '', phone: '', notes: '' });
const NAME_LABEL: Record<CustomerKind, [string, string]> = {
  liegenschaft: ['Verwaltung / Eigentümer *', 'z. B. Immobilien Verwaltung AG'],
  privat: ['Vorname und Name *', 'z. B. Erika Beispiel'],
  firma: ['Firmenname *', 'z. B. Restaurant Sonne GmbH']
};

/** Eingabefelder eines Kunden (im Kundendialog und direkt im Auftrag) */
export function CustomerFields({ f, set, idp, notes = true }: { f: CustomerDraft; set: (patch: Partial<CustomerDraft>) => void; idp: string; notes?: boolean }) {
  const on = (k: keyof CustomerDraft) => (e: { target: { value: string } }) => set({ [k]: e.target.value });
  return (
    <>
      <KindPicker value={f.kind} onChange={(kind) => set({ kind })} idp={idp + '-k'} />
      <div className="fl"><label htmlFor={idp + '-n'}>{NAME_LABEL[f.kind][0]}</label><input id={idp + '-n'} required value={f.name} onChange={on('name')} placeholder={NAME_LABEL[f.kind][1]} autoComplete="off" /></div>
      <div className="row2">
        <div className="fl"><label htmlFor={idp + '-s'}>{f.kind === 'liegenschaft' ? 'Adresse der Verwaltung' : 'Strasse, Nr.'}</label><input id={idp + '-s'} value={f.street} onChange={on('street')} autoComplete="off" /></div>
        <div className="row2 tight">
          <div className="fl"><label htmlFor={idp + '-z'}>PLZ</label><input id={idp + '-z'} inputMode="numeric" value={f.zip} onChange={on('zip')} autoComplete="off" /></div>
          <div className="fl"><label htmlFor={idp + '-c'}>Ort</label><input id={idp + '-c'} value={f.city} onChange={on('city')} autoComplete="off" /></div>
        </div>
      </div>
      <div className="row2">
        {f.kind !== 'privat' && <div className="fl"><label htmlFor={idp + '-p'}>{f.kind === 'liegenschaft' ? 'Bewirtschafter/in' : 'Ansprechperson'}</label><input id={idp + '-p'} value={f.contact} onChange={on('contact')} /></div>}
        <div className="fl"><label htmlFor={idp + '-t'}>Telefon</label><input id={idp + '-t'} type="tel" value={f.phone} onChange={on('phone')} /></div>
        {f.kind === 'privat' && <div className="fl"><label htmlFor={idp + '-e'}>E-Mail (für Rechnungen)</label><input id={idp + '-e'} type="email" value={f.email} onChange={on('email')} /></div>}
      </div>
      {f.kind !== 'privat' && <div className="fl"><label htmlFor={idp + '-e'}>E-Mail (für Rechnungen)</label><input id={idp + '-e'} type="email" value={f.email} onChange={on('email')} /></div>}
      {notes && <div className="fl"><label htmlFor={idp + '-x'}>Notizen</label><textarea id={idp + '-x'} rows={2} value={f.notes} onChange={on('notes')} /></div>}
    </>
  );
}

/** Prüft vor dem Anlegen: gibt es den Kunden schon? */
export async function findExisting(d: Pick<CustomerDraft, 'name' | 'zip' | 'phone' | 'email'>, exceptId?: string) {
  const all = await backend.list<Customer>('customers');
  const zip = d.zip.trim() || null;
  const exact = all.find((c) => c.id !== exceptId && sameCustomer(c, { name: d.name, zip }));
  const similar = similarCustomers(all, { ...d, zip }, exceptId).filter((c) => c.id !== exact?.id);
  return { exact, similar };
}
export const customerRow = (f: CustomerDraft) => clean({ ...f, contact: f.kind === 'privat' ? '' : f.contact });

/** Hinweis auf bestehende Kunden mit «Diesen verwenden» */
export function DupHint({ exact, similar, onUse, onForce }: { exact?: Customer; similar: Customer[]; onUse: (c: Customer) => void; onForce?: () => void }) {
  if (!exact && !similar.length) return null;
  return (
    <div className={exact ? 'dup bad' : 'dup'} role="alert">
      <b>{exact ? 'Diesen Kunden gibt es schon:' : 'Ähnliche Kunden gefunden. Ist es einer davon?'}</b>
      {[...(exact ? [exact] : []), ...similar].slice(0, 4).map((c) => (
        <div key={c.id} className="duprow">
          <span><b>{c.name}</b> <span className="muted small">{CUSTOMER_KIND[c.kind] ?? ''}{addr(c) ? ` · ${addr(c)}` : ''}</span></span>
          <button type="button" className="btn sm" onClick={() => onUse(c)}>Diesen verwenden</button>
        </div>
      ))}
      {!exact && onForce && <button type="button" className="linkbtn small" onClick={onForce}>Nein, trotzdem neuen Kunden anlegen</button>}
    </div>
  );
}

export function CustomerDialog({ initial, onClose, onSaved }: { initial?: Customer; onClose: () => void; onSaved: (c: Customer) => void }) {
  const [f, setF] = useState<CustomerDraft>(() => initial
    ? { ...blankCustomer(), ...Object.fromEntries(Object.entries(initial).filter(([k]) => k in blankCustomer()).map(([k, v]) => [k, v ?? ''])), kind: (initial.kind in CUSTOMER_KIND ? initial.kind : 'firma') } as CustomerDraft
    : blankCustomer());
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dup, setDup] = useState<{ exact?: Customer; similar: Customer[] } | null>(null);
  const [force, setForce] = useState(false);

  async function save(ok = force) {
    setBusy(true); setErr(null);
    try {
      const found = await findExisting(f, initial?.id);
      if (found.exact || (!initial && !ok && found.similar.length)) { setDup(found); setBusy(false); return; }
      const row = customerRow(f);
      if (initial) { await backend.update('customers', initial.id, row); onSaved({ ...initial, ...row } as Customer); }
      else onSaved(await backend.insert<Customer>('customers', row));
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  return (
    <Modal title={initial ? 'Kunde bearbeiten' : 'Neuer Kunde'} onClose={onClose} wide
      footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="cust" disabled={busy}>Speichern</button></>}>
      <form id="cust" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <CustomerFields f={f} set={(p) => { setF((o) => ({ ...o, ...p })); setDup(null); setForce(false); }} idp="cu" />
        {dup && <DupHint {...dup} onUse={(c) => (initial ? setErr(`«${c.name}» gibt es schon. Bitte Namen oder PLZ anpassen.`) : onSaved(c))} onForce={initial ? undefined : () => { setForce(true); void save(true); }} />}
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}

export interface SiteDraft { name: string; street: string; zip: string; city: string; contact_name: string; contact_phone: string; contact_email: string; notes: string }
export const blankSite = (): SiteDraft => ({ name: '', street: '', zip: '', city: '', contact_name: '', contact_phone: '', contact_email: '', notes: '' });
export const siteRow = (f: SiteDraft) => clean({ ...f, name: f.name.trim() || f.street.trim() || 'Einsatzort' });

/** Eingabefelder eines Einsatzorts */
export function SiteFields({ f, set, idp, liegenschaft, contact = true }: { f: SiteDraft; set: (p: Partial<SiteDraft>) => void; idp: string; liegenschaft?: boolean; contact?: boolean }) {
  const on = (k: keyof SiteDraft) => (e: { target: { value: string } }) => set({ [k]: e.target.value });
  return (
    <>
      <div className="row2">
        <div className="fl"><label htmlFor={idp + '-s'}>Strasse, Nr. *</label><input id={idp + '-s'} required value={f.street} onChange={on('street')} autoComplete="off" /></div>
        <div className="row2 tight">
          <div className="fl"><label htmlFor={idp + '-z'}>PLZ</label><input id={idp + '-z'} inputMode="numeric" value={f.zip} onChange={on('zip')} autoComplete="off" /></div>
          <div className="fl"><label htmlFor={idp + '-c'}>Ort</label><input id={idp + '-c'} value={f.city} onChange={on('city')} autoComplete="off" /></div>
        </div>
      </div>
      <div className="fl"><label htmlFor={idp + '-n'}>Bezeichnung</label><input id={idp + '-n'} value={f.name} onChange={on('name')} placeholder={liegenschaft ? 'z. B. MFH Lindenstrasse, Überbauung Wiesenpark' : 'z. B. Hauptgebäude, Lager Nord (sonst Strasse)'} /></div>
      {contact && (
        <div className="row2">
          <div className="fl"><label htmlFor={idp + '-p'}>{liegenschaft ? 'Hauswart / Kontakt vor Ort' : 'Kontakt vor Ort'}</label><input id={idp + '-p'} value={f.contact_name} onChange={on('contact_name')} /></div>
          <div className="fl"><label htmlFor={idp + '-t'}>Telefon vor Ort</label><input id={idp + '-t'} type="tel" value={f.contact_phone} onChange={on('contact_phone')} /></div>
        </div>
      )}
    </>
  );
}

export function SiteDialog({ customer, initial, onClose, onSaved }: { customer: Customer; initial?: Site; onClose: () => void; onSaved: (s: Site) => void }) {
  const own = customer.kind !== 'liegenschaft';
  const [f, setF] = useState<SiteDraft>(() => initial
    ? { ...blankSite(), ...Object.fromEntries(Object.entries(initial).filter(([k]) => k in blankSite()).map(([k, v]) => [k, v ?? ''])) } as SiteDraft
    : own ? { ...blankSite(), name: '', street: customer.street ?? '', zip: customer.zip ?? '', city: customer.city ?? '', contact_name: customer.contact ?? (customer.kind === 'privat' ? customer.name : ''), contact_phone: customer.phone ?? '', contact_email: customer.email ?? '' }
      : blankSite());
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [same, setSame] = useState<Site | null>(null);
  async function save() {
    setBusy(true); setErr(null);
    try {
      const row = siteRow(f);
      if (initial) { await backend.update('sites', initial.id, row); onSaved({ ...initial, ...row } as Site); return; }
      const exist = (await backend.list<Site>('sites', { eq: { customer_id: customer.id } })).find((s) => sameAddress(s, f));
      if (exist) { setSame(exist); setBusy(false); return; }
      onSaved(await backend.insert<Site>('sites', { ...row, customer_id: customer.id }));
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  return (
    <Modal title={initial ? 'Einsatzort bearbeiten' : `${customer.kind === 'liegenschaft' ? 'Neue Liegenschaft' : 'Neuer Einsatzort'} · ${customer.name}`} onClose={onClose} wide
      footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="site" disabled={busy}>Speichern</button></>}>
      <form id="site" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <SiteFields f={f} set={(p) => { setF((o) => ({ ...o, ...p })); setSame(null); }} idp="si" liegenschaft={!own} />
        <div className="fl"><label htmlFor="si-e">E-Mail vor Ort</label><input id="si-e" type="email" value={f.contact_email} onChange={(e) => setF({ ...f, contact_email: e.target.value })} /></div>
        <div className="fl"><label htmlFor="si-x">Hinweise (Zugang, Schlüssel …)</label><textarea id="si-x" rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></div>
        {same && (
          <div className="dup bad" role="alert"><b>Diesen Einsatzort gibt es schon:</b>
            <div className="duprow"><span><b>{same.name}</b> <span className="muted small">{addr(same)}</span></span><button type="button" className="btn sm" onClick={() => onSaved(same)}>Diesen verwenden</button></div>
          </div>
        )}
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}
