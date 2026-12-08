import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { FileButton, addr, mapsUrl, tel, useConfirm } from '../../components/kit';
import { ErrorBox, Modal, toast } from '../../components/ui';
import { SOURCES } from '../../anfrage/source';
import { backend } from '../../lib/backend';
import type { Customer, CustomerKind, Invoice, Job, Lead, LeadForm, LeadSource, LeadStatus, Site } from '../../lib/data';
import { openFile, preparePhoto } from '../../lib/files';
import { chf, dateCH, dateTimeCH } from '../../lib/format';
import { useFileUrl, usePeople, useRows } from '../../lib/hooks';
import { canDelete, canUse } from '../../lib/modules';
import { JobDialog, type JobDraft } from '../einsatz/JobDialog';
import { blankCustomer, customerRow, findExisting } from '../kunden/dialogs';
import { statusOf } from '../buchhaltung/invoice';
import { CUSTOMER_KIND, JOB_STATUS, addDays, sameAddress, today } from '../shared';
import { LOST_REASONS, STAGES, ago, sourceLabel, sourcePill, stage, topSort, valueText, who } from './lead';

const MAX_PHOTOS = 6;
interface Draft {
  problem: string; description: string; name: string; org: string; phone: string; email: string;
  street: string; zip: string; city: string; wish: string; source: LeadSource;
  status: LeadStatus; value: string; follow_up: string; note: string; lost_reason: string; photos: string[];
}
const s = (v: string | null | undefined) => v ?? '';
const draftOf = (l?: Lead): Draft => ({
  problem: s(l?.problem), description: s(l?.description), name: s(l?.name), org: s(l?.org), phone: s(l?.phone), email: s(l?.email),
  street: s(l?.street), zip: s(l?.zip), city: s(l?.city), wish: s(l?.wish), source: l?.source ?? 'telefon',
  status: l?.status ?? 'neu', value: l?.value != null ? String(l.value) : '', follow_up: s(l?.follow_up), note: s(l?.note), lost_reason: s(l?.lost_reason), photos: l?.photos ?? []
});
const nil = (v: string) => (v.trim() ? v.trim() : null);
const numOrNull = (v: string) => { const t = v.replace(/['’\s]/g, '').replace(',', '.'); return t ? Number(t) : null; };

/**
 * Eine Anfrage: ansehen, Stufe und Betrag ändern, Kunde übernehmen (ohne Doppel), Termin planen, Offerte erstellen.
 * Ohne «lead» wird eine neue Anfrage erfasst (z. B. ein Anruf).
 */
export function LeadDialog({ lead, edit, customers, sites, job, invoice, onClose, onData, onSaved, onDeleted }: {
  lead?: Lead; edit: boolean; customers: Customer[]; sites: Site[]; job?: Job; invoice?: Invoice;
  onClose: () => void; onData: () => void; onSaved: (l: Lead, msg?: string, close?: boolean) => void; onDeleted: (l: Lead) => void;
}) {
  const me = useMe();
  const nav = useNavigate();
  const isNew = !lead;
  const form = useRows<LeadForm>('lead_forms');
  const { people } = usePeople();
  const [f, setF] = useState<Draft>(() => draftOf(lead));
  const [more, setMore] = useState(isNew);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState<{ list: Customer[]; done: (c: Customer | 'neu' | null) => void } | null>(null);
  const [termin, setTermin] = useState<{ draft: JobDraft; jobs: Job[]; customers: Customer[]; sites: Site[] } | null>(null);
  const fresh = useRef<Set<string>>(new Set());   // neu hochgeladen, noch nicht gespeichert
  const dropped = useRef<Set<string>>(new Set()); // entfernt, wird nach dem Speichern gelöscht
  const { confirm, dialog } = useConfirm();
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setF((o) => ({ ...o, [k]: v }));
  const on = (k: keyof Draft) => (e: { target: { value: string } }) => set(k, e.target.value as never);
  const problems = form.rows?.[0]?.problems ?? [];
  const canJob = canUse(me, 'einsatzplanung', true), canOffer = canUse(me, 'buchhaltung', true);
  const cust = lead?.customer_id ? customers.find((c) => c.id === lead.customer_id) : undefined;
  const dirty = useMemo(() => JSON.stringify(draftOf(lead)) !== JSON.stringify(f), [lead, f]);

  function close() {
    for (const p of fresh.current) void backend.removeFile(p).catch(() => undefined);
    onClose();
  }

  function check(): string | null {
    if (!f.name.trim()) return 'Bitte den Namen eingeben.';
    if (!f.problem.trim() && !f.description.trim()) return 'Bitte das Problem wählen oder kurz beschreiben.';
    if (f.email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim())) return 'Bitte die E-Mail-Adresse prüfen.';
    const v = numOrNull(f.value);
    if (v != null && (!Number.isFinite(v) || v < 0 || v > 1e8)) return 'Bitte den Betrag prüfen.';
    return null;
  }
  function row() {
    return {
      problem: f.problem.trim(), description: nil(f.description), name: f.name.trim(), org: nil(f.org), phone: nil(f.phone), email: nil(f.email),
      street: nil(f.street), zip: nil(f.zip), city: nil(f.city), wish: nil(f.wish), source: f.source,
      status: f.status, follow_up: f.follow_up || null, note: nil(f.note), photos: f.photos,
      lost_reason: f.status === 'verloren' ? nil(f.lost_reason) : null,
      ...(lead?.invoice_id ? {} : { value: numOrNull(f.value) })
    };
  }
  /** Speichern; gibt die gespeicherte Anfrage zurück */
  async function save(closeAfter = true, msg?: string): Promise<Lead | null> {
    const e = check(); if (e) { setErr(e); setMore(true); return null; }
    setErr(null); setBusy(true);
    try {
      let saved: Lead;
      if (!lead) {
        saved = await backend.insert<Lead>('leads', { ...row(), status: f.status, sort: topSort() });
      } else {
        const r = row();
        await backend.update('leads', lead.id, r);
        saved = (await backend.list<Lead>('leads', { eq: { id: lead.id } }))[0] ?? ({ ...lead, ...r } as Lead);
      }
      fresh.current.clear();
      for (const p of dropped.current) void backend.removeFile(p).catch(() => undefined);
      dropped.current.clear();
      setF(draftOf(saved));
      onSaved(saved, msg ?? (lead ? 'Gespeichert.' : `Anfrage von ${who(saved)} erfasst.`), closeAfter);
      return saved;
    } catch (x) { setErr((x as Error).message); return null; } finally { setBusy(false); }
  }

  async function addPhotos(files: File[]) {
    const room = MAX_PHOTOS - f.photos.length;
    if (room <= 0) { toast(`Höchstens ${MAX_PHOTOS} Fotos.`, true); return; }
    setBusy(true);
    try {
      for (const file of files.slice(0, room)) {
        const img = await preparePhoto(file);
        const p = await backend.upload(img.blob, 'anfrage.jpg');
        fresh.current.add(p);
        setF((o) => ({ ...o, photos: [...o.photos, p] }));
      }
      if (files.length > room) toast(`Höchstens ${MAX_PHOTOS} Fotos, die übrigen wurden weggelassen.`);
    } catch (x) { toast((x as Error).message, true); } finally { setBusy(false); }
  }
  function dropPhoto(p: string) {
    setF((o) => ({ ...o, photos: o.photos.filter((x) => x !== p) }));
    if (fresh.current.has(p)) { fresh.current.delete(p); void backend.removeFile(p).catch(() => undefined); }
    else dropped.current.add(p);
  }

  /** Kunde aus der Anfrage: bestehender Kunde (nachfragen bei ähnlichen) oder neu, nie doppelt */
  async function ensureCustomer(l: Lead): Promise<Customer | null> {
    if (l.customer_id) {
      const c = customers.find((x) => x.id === l.customer_id) ?? (await backend.list<Customer>('customers', { eq: { id: l.customer_id } }))[0];
      if (c) return c;
    }
    const kind: CustomerKind = l.org ? 'firma' : 'privat';
    const draft = { ...blankCustomer((l.org || l.name).trim(), kind), contact: l.org ? l.name : '', street: s(l.street), zip: s(l.zip), city: s(l.city), email: s(l.email), phone: s(l.phone) };
    const found = await findExisting(draft);
    const list = [...(found.exact ? [found.exact] : []), ...found.similar];
    let c: Customer | null = null;
    if (list.length) {
      const choice = await new Promise<Customer | 'neu' | null>((done) => setPick({ list: list.slice(0, 4), done }));
      setPick(null);
      if (!choice) return null;
      if (choice !== 'neu') c = choice;
    }
    if (!c) {
      try { c = await backend.insert<Customer>('customers', customerRow(draft)); }
      catch (x) { c = (await findExisting(draft)).exact ?? null; if (!c) throw x; }
      onData();
    }
    await backend.update('leads', l.id, { customer_id: c.id });
    return c;
  }
  async function takeOver() {
    if (!lead) return;
    if (dirty) { const ok = await save(false, 'Gespeichert.'); if (!ok) return; }
    setBusy(true);
    try {
      const c = await ensureCustomer(lead);
      if (c) onSaved({ ...lead, ...row(), customer_id: c.id } as Lead, `${CUSTOMER_KIND[c.kind]} «${c.name}» ist in der Kundendatenbank.`, false);
    } catch (x) { toast((x as Error).message, true); } finally { setBusy(false); }
  }
  /** Einsatzort an der Adresse der Anfrage (bestehender wird wiederverwendet) */
  async function siteFor(c: Customer, l: Lead): Promise<Site | null> {
    if (!l.street?.trim()) return null;
    const list = await backend.list<Site>('sites', { eq: { customer_id: c.id } });
    const hit = list.find((x) => sameAddress(x, l));
    if (hit) return hit;
    const home = sameAddress(c, l);
    const site = await backend.insert<Site>('sites', {
      customer_id: c.id, name: home ? (c.kind === 'privat' ? 'Wohnadresse' : 'Hauptadresse') : l.street.trim(),
      street: l.street.trim(), zip: l.zip, city: l.city, contact_name: l.name, contact_phone: l.phone, contact_email: l.email
    });
    onData();
    return site;
  }
  async function plan() {
    if (!lead) return;
    let l = lead;
    if (dirty) { const ok = await save(false, 'Gespeichert.'); if (!ok) return; l = ok; }
    setBusy(true);
    try {
      const c = await ensureCustomer(l);
      if (!c) return;
      const site = await siteFor(c, l);
      const jobs = await backend.list<Job>('jobs', { gte: ['date', today()], lte: ['date', addDays(today(), 90)] });
      const notes = [l.description, l.wish ? `Wunschtermin: ${l.wish}` : ''].filter(Boolean).join('\n').slice(0, 1000);
      setTermin({
        draft: { customer_id: c.id, site_id: site?.id, title: l.problem || 'Besichtigung', notes, contact_name: l.name, contact_phone: s(l.phone), contact_email: s(l.email) },
        jobs, customers: customers.some((x) => x.id === c.id) ? customers : [...customers, c], sites: site && !sites.some((x) => x.id === site.id) ? [...sites, site] : sites
      });
      if (!l.customer_id) onSaved({ ...l, customer_id: c.id }, undefined, false);
    } catch (x) { toast((x as Error).message, true); } finally { setBusy(false); }
  }
  async function planned(j: Job, note?: string) {
    if (!lead) return;
    setTermin(null);
    try {
      const st: LeadStatus = ['neu', 'kontaktiert'].includes(lead.status) ? 'besichtigung' : lead.status;
      await backend.update('leads', lead.id, { job_id: j.id, status: st });
      const l = (await backend.list<Lead>('leads', { eq: { id: lead.id } }))[0] ?? { ...lead, job_id: j.id, status: st };
      setF(draftOf(l));
      onSaved(l, `${note ? note + ' ' : ''}Termin am ${dateCH(j.date)} um ${j.start_time} geplant.`, false);
    } catch (x) { toast((x as Error).message, true); }
  }
  async function offer() {
    if (!lead) return;
    let l = lead;
    if (dirty) { const ok = await save(false, 'Gespeichert.'); if (!ok) return; l = ok; }
    setBusy(true);
    try {
      const c = await ensureCustomer(l);
      if (!c) return;
      nav(`/m/buchhaltung/neu/offerte?anfrage=${l.id}`);
    } catch (x) { toast((x as Error).message, true); } finally { setBusy(false); }
  }
  async function del() {
    if (!lead) return;
    if (!(await confirm(`Anfrage von ${who(lead)} löschen? Kunde, Termin und Offerte bleiben erhalten.`))) return;
    try {
      await backend.remove('leads', lead.id);
      for (const p of new Set([...lead.photos, ...f.photos])) void backend.removeFile(p).catch(() => undefined);
      onDeleted(lead);
    } catch (x) { toast((x as Error).message, true); }
  }

  const st = stage(lead?.status ?? 'neu');
  const title = isNew ? 'Anfrage erfassen' : `${lead!.problem || 'Anfrage'} · ${who(lead!)}`;
  const fields = (
    <>
      <div className="fl"><span className="flab" id="ld-pl">Problem</span>
        {problems.length > 0 && (
          <div className="chips" role="group" aria-labelledby="ld-pl">
            {problems.map((p) => <button type="button" key={p} className={'chip' + (f.problem === p ? ' on' : '')} aria-pressed={f.problem === p} onClick={() => set('problem', f.problem === p ? '' : p)}>{p}</button>)}
          </div>
        )}
        <input id="ld-p" aria-labelledby="ld-pl" value={f.problem} maxLength={80} onChange={on('problem')} placeholder={problems.length ? 'oder eigenes Problem eingeben' : 'z. B. Wespennest am Dach'} />
      </div>
      <div className="fl"><label htmlFor="ld-d">Beschreibung</label><textarea id="ld-d" rows={3} maxLength={3000} value={f.description} onChange={on('description')} placeholder="Was ist passiert, wo genau, seit wann?" /></div>
      <div className="row2">
        <div className="fl"><label htmlFor="ld-n">Name *</label><input id="ld-n" required maxLength={120} value={f.name} onChange={on('name')} autoComplete="off" /></div>
        <div className="fl"><label htmlFor="ld-o">Firma (freiwillig)</label><input id="ld-o" maxLength={120} value={f.org} onChange={on('org')} autoComplete="off" /></div>
      </div>
      <div className="row2">
        <div className="fl"><label htmlFor="ld-t">Telefon</label><input id="ld-t" type="tel" maxLength={40} value={f.phone} onChange={on('phone')} autoComplete="off" /></div>
        <div className="fl"><label htmlFor="ld-e">E-Mail</label><input id="ld-e" type="email" maxLength={200} value={f.email} onChange={on('email')} autoComplete="off" /></div>
      </div>
      <div className="row2">
        <div className="fl"><label htmlFor="ld-s">Strasse und Nr. (Einsatzort)</label><input id="ld-s" maxLength={120} value={f.street} onChange={on('street')} autoComplete="off" /></div>
        <div className="row2 tight">
          <div className="fl"><label htmlFor="ld-z">PLZ</label><input id="ld-z" inputMode="numeric" maxLength={10} value={f.zip} onChange={on('zip')} autoComplete="off" /></div>
          <div className="fl"><label htmlFor="ld-c">Ort</label><input id="ld-c" maxLength={80} value={f.city} onChange={on('city')} autoComplete="off" /></div>
        </div>
      </div>
      <div className="row2">
        <div className="fl"><label htmlFor="ld-w">Wunschtermin</label><input id="ld-w" maxLength={200} value={f.wish} onChange={on('wish')} placeholder="z. B. so bald wie möglich, Montag Vormittag" /></div>
        <div className="fl"><label htmlFor="ld-q">Quelle</label>
          <select id="ld-q" value={f.source} onChange={on('source')}>
            {SOURCES.map((x) => <option key={x} value={x}>{sourceLabel(x)}</option>)}
          </select></div>
      </div>
      <div className="fl"><span className="flab">Fotos</span>
        <div className="lphotos">
          {f.photos.map((p) => <Photo key={p} path={p} onRemove={edit ? () => dropPhoto(p) : undefined} />)}
          {edit && f.photos.length < MAX_PHOTOS && <FileButton accept="image/*" multiple onFiles={(fs) => void addPhotos(fs)} className="btn sm" disabled={busy}>+ Foto</FileButton>}
        </div>
      </div>
    </>
  );

  const work = (
    <fieldset className="box"><legend>Bearbeitung</legend>
      <div className="row2">
        <div className="fl"><label htmlFor="ld-st">Stufe</label>
          <select id="ld-st" value={f.status} onChange={(e) => set('status', e.target.value as LeadStatus)}>
            {STAGES.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
          </select></div>
        <div className="fl"><label htmlFor="ld-v">{lead?.invoice_id ? 'Betrag (aus der Offerte)' : 'Betrag ca. (Fr.)'}</label>
          <input id="ld-v" inputMode="decimal" value={lead?.invoice_id ? String(lead.value ?? '') : f.value} disabled={!!lead?.invoice_id} onChange={on('value')} placeholder="z. B. 290" /></div>
      </div>
      {f.status === 'verloren' && (
        <div className="fl"><span className="flab" id="ld-ll">Grund (freiwillig)</span>
          <div className="chips" role="group" aria-labelledby="ld-ll">
            {LOST_REASONS.map((x) => <button type="button" key={x} className={'chip' + (f.lost_reason === x ? ' on' : '')} aria-pressed={f.lost_reason === x} onClick={() => set('lost_reason', f.lost_reason === x ? '' : x)}>{x}</button>)}
          </div>
          <input aria-labelledby="ld-ll" value={f.lost_reason} maxLength={200} onChange={on('lost_reason')} placeholder="oder eigener Grund" />
        </div>
      )}
      <div className="row2">
        <div className="fl"><label htmlFor="ld-f">Nachfassen am</label><input id="ld-f" type="date" value={f.follow_up} onChange={on('follow_up')} /></div>
        <div className="fl"><label htmlFor="ld-no">Interne Notiz</label><input id="ld-no" maxLength={2000} value={f.note} onChange={on('note')} placeholder="z. B. Rückruf nach 17 Uhr" /></div>
      </div>
    </fieldset>
  );

  return (
    <Modal title={title} onClose={close} wide
      footer={edit ? (
        <>
          {lead && canDelete(me, 'anfragen') && <button className="btn danger ghostl" onClick={() => void del()} disabled={busy}>Löschen</button>}
          <button className="btn" onClick={close}>{isNew || dirty ? 'Abbrechen' : 'Schliessen'}</button>
          <button className="btn pri" form="lead-f" disabled={busy || (!isNew && !dirty)}>{isNew ? 'Anfrage erfassen' : 'Speichern'}</button>
        </>
      ) : <button className="btn" onClick={close}>Schliessen</button>}>
      <form id="lead-f" className="form" onSubmit={(e) => { e.preventDefault(); void save(true); }} autoComplete="off">
        {lead && (
          <section className="leadhead">
            <div className="row wrap">
              <span className={'pill ' + st.pill}>{st.label}</span>
              <span className={'srcpill ' + sourcePill(lead.source)}>{sourceLabel(lead.source)}</span>
              <span className="muted small">eingegangen {ago(lead.created_at)} · {dateTimeCH(lead.created_at)}</span>
            </div>
            {lead.source_detail && <span className="muted small">Herkunft: {lead.source_detail}</span>}
            {lead.description && <p className="note">{lead.description}</p>}
            {lead.photos.length > 0 && !more && <div className="lphotos">{lead.photos.map((p) => <Photo key={p} path={p} />)}</div>}
            <div className="facts">
              <span><b>{lead.name}</b>{lead.org ? ` · ${lead.org}` : ''}</span>
              {lead.phone && <a href={tel(lead.phone)}>{lead.phone}</a>}
              {lead.email && <a href={`mailto:${lead.email}?subject=${encodeURIComponent('Ihre Anfrage' + (lead.problem ? ': ' + lead.problem : ''))}`}>{lead.email}</a>}
              {addr(lead) && <a href={mapsUrl(addr(lead))} target="_blank" rel="noreferrer">{addr(lead)}</a>}
              {lead.wish && <span>Wunschtermin: {lead.wish}</span>}
              {lead.value != null && <span>Betrag: <b>{valueText(lead, chf)}</b></span>}
            </div>
            <div className="lactions">
              {lead.phone && <a className="btn sm" href={tel(lead.phone)}>Anrufen</a>}
              {lead.email && <a className="btn sm" href={`mailto:${lead.email}?subject=${encodeURIComponent('Ihre Anfrage' + (lead.problem ? ': ' + lead.problem : ''))}`}>E-Mail</a>}
              {edit && canJob && !lead.job_id && <button type="button" className="btn sm pri" disabled={busy} onClick={() => void plan()}>Termin planen</button>}
              {edit && canOffer && !lead.invoice_id && <button type="button" className="btn sm" disabled={busy} onClick={() => void offer()}>Offerte erstellen</button>}
              {edit && !lead.customer_id && <button type="button" className="btn sm" disabled={busy} onClick={() => void takeOver()}>Kunde übernehmen</button>}
            </div>
            {(lead.customer_id || lead.job_id || lead.invoice_id) && (
              <ul className="plain llinks">
                {lead.customer_id && <li>Kunde: {canUse(me, 'kunden') ? <Link to={`/m/kunden/${lead.customer_id}`}>{cust?.name ?? 'öffnen'}</Link> : cust?.name ?? 'verknüpft'}{cust ? <span className="muted small"> · {CUSTOMER_KIND[cust.kind]}</span> : null}</li>}
                {lead.job_id && <li>Termin: {canUse(me, 'einsatzplanung') ? <Link to={`/m/einsatzplanung/auftrag/${lead.job_id}`}>{job ? `${dateCH(job.date)} ${job.start_time} · ${job.title}` : 'öffnen'}</Link> : 'geplant'}{job ? <span className={'pill ' + JOB_STATUS[job.status][1]}>{JOB_STATUS[job.status][0]}</span> : null}</li>}
                {lead.invoice_id && <li>Offerte: {canUse(me, 'buchhaltung') ? <Link to={`/m/buchhaltung/${lead.invoice_id}`}>{invoice ? `${invoice.number}` : 'öffnen'}</Link> : 'verknüpft'}{invoice ? <span className={'pill ' + statusOf(invoice)[1]}>{statusOf(invoice)[0]}</span> : null}</li>}
              </ul>
            )}
          </section>
        )}
        {edit && !isNew && work}
        {edit && !isNew && <button type="button" className="linkbtn small" onClick={() => setMore((m) => !m)} aria-expanded={more}>{more ? 'Angaben der Anfrage ausblenden' : 'Angaben der Anfrage ändern'}</button>}
        {edit && more && fields}
        {edit && isNew && (
          <fieldset className="box"><legend>Bearbeitung</legend>
            <div className="row2">
              <div className="fl"><label htmlFor="ld-v2">Betrag ca. (Fr.)</label><input id="ld-v2" inputMode="decimal" value={f.value} onChange={on('value')} placeholder="z. B. 290" /></div>
              <div className="fl"><label htmlFor="ld-f2">Nachfassen am</label><input id="ld-f2" type="date" value={f.follow_up} onChange={on('follow_up')} /></div>
            </div>
            <div className="fl"><label htmlFor="ld-no2">Interne Notiz</label><input id="ld-no2" maxLength={2000} value={f.note} onChange={on('note')} /></div>
          </fieldset>
        )}
        {!edit && lead?.note && <p className="muted small">Notiz: {lead.note}</p>}
        <ErrorBox msg={err} />
      </form>

      {pick && (
        <Modal title="Ist es ein bestehender Kunde?" onClose={() => pick.done(null)}
          footer={<><button className="btn" onClick={() => pick.done(null)}>Abbrechen</button><button className="btn" onClick={() => pick.done('neu')}>Nein, neuen Kunden anlegen</button></>}>
          <p className="muted small">In der Kundendatenbank gibt es schon ähnliche Einträge. So entsteht kein Kunde doppelt.</p>
          <div className="dup">
            {pick.list.map((c) => (
              <div key={c.id} className="duprow">
                <span><b>{c.name}</b> <span className="muted small">{CUSTOMER_KIND[c.kind] ?? ''}{addr(c) ? ` · ${addr(c)}` : ''}{c.phone ? ` · ${c.phone}` : ''}</span></span>
                <button type="button" className="btn sm" onClick={() => pick.done(c)}>Diesen verwenden</button>
              </div>
            ))}
          </div>
        </Modal>
      )}
      {termin && (
        <JobDialog draft={termin.draft} customers={termin.customers} sites={termin.sites} people={people} jobs={termin.jobs}
          onClose={() => setTermin(null)} onData={onData} onSaved={(j, note) => void planned(j, note)} />
      )}
      {dialog}
    </Modal>
  );
}

function Photo({ path, onRemove }: { path: string; onRemove?: () => void }) {
  const url = useFileUrl(path);
  return (
    <span className="lphoto">
      <button type="button" className="lph" onClick={() => void openFile(path, 'Foto.jpg')} aria-label="Foto öffnen">{url ? <img src={url} alt="" /> : null}</button>
      {onRemove && <button type="button" className="iconbtn sm lx" onClick={onRemove} aria-label="Foto entfernen">×</button>}
    </span>
  );
}
