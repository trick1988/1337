// Wachbuch: Eintrag erfassen, Eintrag ansehen (Nachtrag, Gelesen, Stornieren, Kundenbericht), Dienstanweisungen, Bericht.
// Die Regeln (Zeit, Nummer, nie ändern, wer storniert) setzt die Datenbank: supabase/migrations/0038_wachbuch.sql.
import { useEffect, useMemo, useState } from 'react';
import { useMe } from '../../auth/AuthContext';
import { Icon } from '../../components/Icon';
import { FileButton, useConfirm } from '../../components/kit';
import { ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { Customer, GuardEntry, GuardEntryNote, GuardEntryPhoto, GuardKind, GuardOrder, GuardOrderAck, GuardPriority, GuardService, Site } from '../../lib/data';
import { openFile, preparePhoto } from '../../lib/files';
import { useFileUrl, useRows } from '../../lib/hooks';
import { canUse } from '../../lib/modules';
import type { Employee } from '../../lib/types';
import { today } from '../shared';
import {
  CATEGORIES, KIND, KINDS, NOTE_LABEL, PRIORITIES, PRIORITY, SERVICES, checkOccurred, dateCH, defaultTitle, defaultVisible, dtCH, fmtNo,
  fromLocalInput, hasCategory, lateEntry, localInput, shiftDay
} from './wachbuch';

const msg = (e: unknown) => (e as Error).message;
const GPS = 'M12 19a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM12 2v3M12 19v3M2 12h3M19 12h3';
const CLIP = 'M21 11.5 12.5 20a5 5 0 0 1-7-7l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7L10.2 17.7a1.7 1.7 0 0 1-2.4-2.4L15.5 7.6';
export const MAX_PHOTOS = 6;
const LAST_OBJECT = 'trick2-wachbuch-objekt';
const inSwitzerland = (lat: number, lng: number) => lat >= 45.7 && lat <= 47.9 && lng >= 5.9 && lng <= 10.6;
const mapUrl = (lat: number, lng: number) => `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lng.toFixed(6)}`;

/** Foto als kleines Bild; Antippen öffnet es gross */
function Thumb({ path, alt }: { path: string; alt: string }) {
  const url = useFileUrl(path);
  return (
    <span className="dfthumb">
      <button type="button" className="dfimg" onClick={() => void openFile(path, 'Foto.jpg')} aria-label={`${alt} gross ansehen`}>
        {url ? <img src={url} alt={alt} /> : <span className="muted small">Foto</span>}
      </button>
    </span>
  );
}
interface NewPhoto { key: string; blob: Blob; name: string; url: string }
async function toNew(files: File[]): Promise<NewPhoto[]> {
  const out: NewPhoto[] = [];
  for (const f of files) {
    if (!/^image\//.test(f.type) && !/\.(jpe?g|png|heic|webp)$/i.test(f.name)) throw new Error(`«${f.name}» ist kein Bild.`);
    const p = await preparePhoto(f);
    out.push({ key: Math.random().toString(36).slice(2), blob: p.blob, name: p.name, url: URL.createObjectURL(p.blob) });
  }
  return out;
}
async function uploadAll(entryId: string, list: NewPhoto[]) {
  for (const p of list) {
    const path = await backend.upload(p.blob, p.name);
    await backend.insert('guard_entry_photos', { entry_id: entryId, path });
  }
}

/** Objekt-Auswahl: Kunde und (falls vorhanden) Einsatzort */
function ObjectPicker({ customers, sites, customer, site, onChange, idp, required }: {
  customers: Customer[]; sites: Site[]; customer: string; site: string; onChange: (c: string, s: string) => void; idp: string; required?: boolean;
}) {
  const own = sites.filter((s) => s.customer_id === customer);
  return (
    <div className="row2">
      <div className="fl"><label htmlFor={`${idp}-cust`}>Objekt (Kunde){required ? ' *' : ''}</label>
        <select id={`${idp}-cust`} value={customer} onChange={(e) => onChange(e.target.value, '')}>
          <option value="">{required ? 'Bitte wählen' : 'Ohne Objekt'}</option>
          {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select></div>
      <div className="fl"><label htmlFor={`${idp}-site`}>Einsatzort</label>
        <select id={`${idp}-site`} value={site} onChange={(e) => onChange(customer, e.target.value)} disabled={!own.length}>
          <option value="">{own.length ? 'Ganzes Objekt' : '–'}</option>
          {own.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select></div>
    </div>
  );
}

// ---------- Eintrag erfassen ----------
export function EntryDialog({ kind: kind0, object, customers, sites, onClose, onDone }: {
  kind: GuardKind; object?: { c: string; s: string } | null; customers: Customer[]; sites: Site[]; onClose: () => void; onDone: (e: GuardEntry, m: string) => void;
}) {
  // vorausgefüllt: das gewählte Objekt, sonst das zuletzt benutzte
  const last = object ?? (() => { try { return JSON.parse(localStorage.getItem(LAST_OBJECT) ?? '{}') as { c?: string; s?: string }; } catch { return {}; } })();
  const lastC = customers.some((c) => c.id === last.c) ? last.c! : '';
  const [kind, setKind] = useState<GuardKind>(kind0);
  const [f, setF] = useState({ title: defaultTitle(kind0), body: '', category: '', customer_id: lastC, site_id: lastC && sites.some((s) => s.id === last.s && s.customer_id === lastC) ? last.s! : '' });
  const [priority, setPriority] = useState<GuardPriority>('normal');
  const [services, setServices] = useState<GuardService[]>([]);
  const [visible, setVisible] = useState(defaultVisible(kind0));
  const [past, setPast] = useState(false);
  const [when, setWhen] = useState(localInput(Date.now()));
  const [geo, setGeo] = useState(false);
  const [fresh, setFresh] = useState<NewPhoto[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => () => fresh.forEach((p) => URL.revokeObjectURL(p.url)), [fresh]);

  function pickKind(k: GuardKind) {
    setKind(k); setVisible(defaultVisible(k));
    setF((o) => ({ ...o, title: !o.title.trim() || o.title === defaultTitle(kind) ? defaultTitle(k) : o.title, category: hasCategory(k) ? o.category : '' }));
  }
  async function addPhotos(files: File[]) {
    setErr(null);
    if (fresh.length + files.length > MAX_PHOTOS) { setErr(`Höchstens ${MAX_PHOTOS} Fotos pro Eintrag.`); return; }
    try { const n = await toNew(files); setFresh((o) => [...o, ...n]); } catch (e) { setErr(msg(e)); }
  }
  const position = () => new Promise<{ lat: number; lng: number } | null>((resolve) => {
    if (!navigator.geolocation) { resolve(null); return; }
    navigator.geolocation.getCurrentPosition((p) => {
      const q = { lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6) };
      resolve(inSwitzerland(q.lat, q.lng) ? q : null);
    }, () => resolve(null), { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  });

  async function save() {
    setErr(null);
    if (f.title.trim().length < 3) { setErr('Bitte einen kurzen Titel angeben (mindestens 3 Zeichen).'); return; }
    let occurred: string | null = null;
    if (past) {
      occurred = fromLocalInput(when);
      const bad = checkOccurred(occurred, Date.now());
      if (bad) { setErr(bad); return; }
    }
    setBusy(true);
    try {
      const pt = geo ? await position() : null;
      const row: Record<string, unknown> = {
        kind, priority, title: f.title.trim(), body: f.body.trim(), category: hasCategory(kind) ? f.category : '',
        customer_id: f.customer_id || null, site_id: f.site_id || null, services, customer_visible: visible, lat: pt?.lat ?? null, lng: pt?.lng ?? null
      };
      if (occurred) row.occurred_at = occurred;
      const e = await backend.insert<GuardEntry>('guard_entries', row);
      try { localStorage.setItem(LAST_OBJECT, JSON.stringify({ c: f.customer_id, s: f.site_id })); } catch { /* ohne */ }
      let note = '';
      try { await uploadAll(e.id, fresh); } catch (x) { note = ` Fotos: ${msg(x)}`; }
      onDone(e, `${KIND[kind][0]} ${fmtNo(e.no)} im Wachbuch festgehalten.${geo && !pt ? ' Standort war nicht verfügbar.' : ''}${note}`);
    } catch (e) { setErr(msg(e)); setBusy(false); }
  }

  const titleHint = kind === 'vorkommnis' ? 'z. B. Aufbruchspuren am Notausgang Ost' : kind === 'feststellung' ? 'z. B. Rolltor Rampe 3 nicht verschlossen'
    : kind === 'info' ? 'z. B. Reinigung bis 23 Uhr im Haus' : kind === 'uebergabe' ? 'Schichtübergabe' : defaultTitle(kind);
  const bodyHint = kind === 'uebergabe' ? 'Was muss die nächste Schicht wissen? Offene Punkte, Schlüssel, Besonderheiten …'
    : kind === 'dienstbeginn' || kind === 'dienstende' ? 'Bemerkungen (freiwillig), z. B. Ausrüstung vollständig, Funkgerät geprüft'
    : 'Was, wo, wer, was wurde unternommen? Sachlich und genau.';
  return (
    <Modal title="Eintrag im Wachbuch" onClose={onClose} wide footer={<>
      <span className="muted small wbfix">Nach dem Speichern lässt sich der Eintrag nicht mehr ändern, nur ergänzen.</span>
      <span className="sp" />
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn pri" onClick={() => void save()} disabled={busy}>{busy ? 'Wird gespeichert …' : 'Festhalten'}</button>
    </>}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="fl"><span className="lbl" id="wb-kind-l">Art</span>
          <div className="seg wbkinds" role="radiogroup" aria-labelledby="wb-kind-l">
            {KINDS.map((k) => <button key={k} type="button" role="radio" aria-checked={kind === k} className={kind === k ? 'on' : ''} onClick={() => pickKind(k)}>{KIND[k][0]}</button>)}
          </div></div>
        <ObjectPicker idp="wb" customers={customers} sites={sites} customer={f.customer_id} site={f.site_id} onChange={(c, s) => setF((o) => ({ ...o, customer_id: c, site_id: s }))} />
        <div className="fl"><label htmlFor="wb-title">Titel *</label>
          <input id="wb-title" value={f.title} onChange={(e) => setF((o) => ({ ...o, title: e.target.value }))} placeholder={titleHint} maxLength={120} /></div>
        <div className="fl"><label htmlFor="wb-body">{kind === 'uebergabe' ? 'Übergabe' : 'Beschreibung'}</label>
          <textarea id="wb-body" value={f.body} onChange={(e) => setF((o) => ({ ...o, body: e.target.value }))} rows={kind === 'uebergabe' ? 6 : 4} maxLength={4000} placeholder={bodyHint} /></div>
        {hasCategory(kind) && (
          <div className="row2">
            <div className="fl"><label htmlFor="wb-cat">Kategorie</label>
              <select id="wb-cat" value={f.category} onChange={(e) => setF((o) => ({ ...o, category: e.target.value }))}>
                <option value="">Ohne Kategorie</option>
                {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select></div>
            <div className="fl"><span className="lbl" id="wb-prio-l">Priorität</span>
              <div className="seg" role="radiogroup" aria-labelledby="wb-prio-l">
                {PRIORITIES.map((p) => (
                  <button key={p} type="button" role="radio" aria-checked={priority === p} className={priority === p ? 'on' + (p === 'kritisch' ? ' bad' : '') : ''}
                    onClick={() => setPriority(p)}>{PRIORITY[p][0]}</button>
                ))}
              </div></div>
          </div>
        )}
        {kind === 'vorkommnis' && (
          <fieldset className="wbchecks"><legend>Beigezogen</legend>
            {(Object.keys(SERVICES) as GuardService[]).map((s) => (
              <label key={s} className="check"><input type="checkbox" checked={services.includes(s)}
                onChange={(e) => setServices((o) => (e.target.checked ? [...o, s] : o.filter((x) => x !== s)))} />{SERVICES[s]}</label>
            ))}
          </fieldset>
        )}
        <div className="wbchecks">
          <label className="check"><input type="checkbox" checked={past} onChange={(e) => setPast(e.target.checked)} />Ist früher geschehen</label>
          {past && <span className="fl wbwhen"><label htmlFor="wb-when" className="sr">Zeitpunkt</label>
            <input id="wb-when" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)}
              min={`${shiftDay(today(), -7)}T00:00`} max={localInput(Date.now())} /></span>}
        </div>
        <div className="wbchecks">
          <label className="check"><input type="checkbox" checked={geo} onChange={(e) => setGeo(e.target.checked)} /><Icon d={GPS} size={16} />Meinen Standort festhalten</label>
          <label className="check"><input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} />Im Bericht für den Kunden</label>
        </div>
        <div className="fl"><span className="lbl">Fotos ({fresh.length} von {MAX_PHOTOS})</span>
          <div className="dfphotos">
            {fresh.map((p, i) => (
              <span key={p.key} className="dfthumb">
                <span className="dfimg"><img src={p.url} alt={`Neues Foto ${i + 1}`} /></span>
                <button type="button" className="dfx" onClick={() => setFresh((o) => o.filter((x) => x.key !== p.key))} aria-label={`Neues Foto ${i + 1} entfernen`}><Icon name="x" size={14} /></button>
              </span>
            ))}
            {fresh.length < MAX_PHOTOS && <span className="dfadd"><FileButton accept="image/*" multiple onFiles={(x) => void addPhotos(x)}><Icon name="plus" size={18} />Foto</FileButton></span>}
          </div></div>
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}

// ---------- Eintrag ansehen ----------
export function EntryDetail({ id, edit, onClose, onChanged, onPdf }: {
  id: string; edit: boolean; onClose: () => void; onChanged: () => void; onPdf: (e: GuardEntry) => void;
}) {
  const me = useMe();
  const [tick, setTick] = useState(0);
  const rows = useRows<GuardEntry>('guard_entries', { eq: { id } });
  const photos = useRows<GuardEntryPhoto>('guard_entry_photos', { eq: { entry_id: id }, order: ['created_at', 'asc'] });
  const notes = useRows<GuardEntryNote>('guard_entry_notes', { eq: { entry_id: id }, order: ['created_at', 'asc'] });
  useEffect(() => { if (tick) { void rows.reload(); void photos.reload(); void notes.reload(); } }, [tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const [text, setText] = useState('');
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const e = rows.rows?.[0];
  if (rows.err) return <Modal title="Eintrag" onClose={onClose}><ErrorBox msg={rows.err} /></Modal>;
  if (!rows.rows) return <Modal title="Eintrag" onClose={onClose}><Spinner /></Modal>;
  if (!e) return <Modal title="Eintrag" onClose={onClose}><p>Diesen Eintrag gibt es nicht (oder Sie haben keinen Zugriff).</p></Modal>;

  const mine = e.created_by === me.profile.id;
  const ns = notes.rows ?? [];
  const reads = ns.filter((n) => n.kind === 'gelesen');
  const iRead = reads.some((n) => n.profile_id === me.profile.id);
  const canVoid = !e.voided_at && (edit || (mine && Date.now() - Date.parse(e.created_at) < 30 * 60e3));
  const canPhoto = mine && !e.voided_at && Date.now() - Date.parse(e.created_at) < 60 * 60e3 && (photos.rows?.length ?? 0) < MAX_PHOTOS;
  const refresh = (m?: string) => { setTick((n) => n + 1); onChanged(); if (m) toast(m); };
  const run = async (f: () => Promise<unknown>, m?: string) => {
    setErr(null); setBusy(true);
    try { await f(); refresh(m); return true; } catch (x) { setErr(msg(x)); return false; } finally { setBusy(false); }
  };
  async function note() {
    const t = text.trim();
    if (t.length < 2) { setErr('Bitte den Nachtrag eingeben.'); return; }
    if (await run(() => backend.rpc('guard_note', { p_id: e!.id, p_text: t }), 'Nachtrag festgehalten.')) setText('');
  }
  async function voidIt() {
    if (reason.trim().length < 3) { setErr('Bitte den Grund für das Stornieren angeben.'); return; }
    if (await run(() => backend.rpc('guard_void', { p_id: e!.id, p_reason: reason.trim() }), `${fmtNo(e!.no)} storniert.`)) { setVoiding(false); setReason(''); }
  }
  async function addPhotos(files: File[]) {
    if ((photos.rows?.length ?? 0) + files.length > MAX_PHOTOS) { setErr(`Höchstens ${MAX_PHOTOS} Fotos pro Eintrag.`); return; }
    await run(async () => uploadAll(e!.id, await toNew(files)), files.length > 1 ? 'Fotos hinzugefügt.' : 'Foto hinzugefügt.');
  }

  return (
    <Modal title={`${fmtNo(e.no)} · ${e.title}`} onClose={onClose} wide footer={<>
      {canVoid && !voiding && <button className="btn danger" onClick={() => setVoiding(true)}>Stornieren</button>}
      <span className="sp" />
      <button className="btn" onClick={() => onPdf(e)}>PDF</button>
      {edit && !e.voided_at && <button className="btn" disabled={busy} onClick={() => void run(() => backend.rpc('guard_visible', { p_id: e.id, p_on: !e.customer_visible }),
        e.customer_visible ? 'Im Kundenbericht ausgeblendet.' : 'Im Kundenbericht eingeblendet.')}>{e.customer_visible ? 'Im Kundenbericht ausblenden' : 'Im Kundenbericht zeigen'}</button>}
      {!mine && !iRead && !e.voided_at && <button className="btn pri" disabled={busy} onClick={() => void run(() => backend.rpc('guard_read', { p_id: e.id }), 'Als gelesen bestätigt.')}>
        <Icon name="check" size={18} />Gelesen</button>}
    </>}>
      <div className="dfhead">
        <span className={'pill ' + KIND[e.kind][1]}>{KIND[e.kind][0]}</span>
        {e.priority !== 'normal' && <span className={'pill ' + PRIORITY[e.priority][1]}>{PRIORITY[e.priority][0]}</span>}
        {e.category && <span className="pill">{e.category}</span>}
        {e.voided_at && <span className="pill red">Storniert</span>}
        {!e.customer_visible && <span className="pill">Nicht im Kundenbericht</span>}
      </div>
      {e.voided_at && <p className="rgnote warn"><b>Storniert am {dtCH(e.voided_at)}:</b> {e.void_reason}</p>}
      <dl className="rgfacts dffacts">
        <div><dt>Zeitpunkt</dt><dd>{dtCH(e.occurred_at)}</dd></div>
        <div><dt>Erfasst</dt><dd>{dtCH(e.created_at)} · {e.person_name || 'Unbekannt'}{lateEntry(e) && <span className="muted small"> (nachträglich)</span>}</dd></div>
        <div><dt>Objekt</dt><dd>{e.object_name || '–'}</dd></div>
        {e.services.length > 0 && <div><dt>Beigezogen</dt><dd>{e.services.map((s) => SERVICES[s]).join(', ')}</dd></div>}
        {e.lat != null && e.lng != null && <div><dt>Standort</dt><dd><a href={mapUrl(e.lat, e.lng)} target="_blank" rel="noreferrer">Auf Google Maps zeigen</a></dd></div>}
      </dl>
      {e.body && <p className="dfdesc">{e.body}</p>}

      {((photos.rows?.length ?? 0) > 0 || canPhoto) && (
        <>
          <h3 className="dfh">Fotos</h3>
          <div className="dfphotos">
            {(photos.rows ?? []).map((p, i) => <Thumb key={p.id} path={p.path} alt={`Foto ${i + 1}`} />)}
            {canPhoto && <span className="dfadd"><FileButton accept="image/*" multiple onFiles={(x) => void addPhotos(x)} disabled={busy}><Icon name="plus" size={18} />Foto</FileButton></span>}
          </div>
        </>
      )}

      {voiding && (
        <form className="wbvoid" onSubmit={(x) => { x.preventDefault(); void voidIt(); }}>
          <label htmlFor="wb-void">Grund für das Stornieren *</label>
          <input id="wb-void" value={reason} onChange={(x) => setReason(x.target.value)} maxLength={500} placeholder="z. B. falsches Objekt gewählt, doppelt erfasst" autoFocus />
          <p className="muted small">Der Eintrag bleibt im Wachbuch sichtbar und wird als storniert markiert.</p>
          <div className="row wrap"><span className="sp" />
            <button type="button" className="btn" onClick={() => { setVoiding(false); setReason(''); }}>Abbrechen</button>
            <button type="submit" className="btn danger" disabled={busy}>Stornieren</button></div>
        </form>
      )}

      <h3 className="dfh">Nachträge und Verlauf</h3>
      <ol className="dflog" aria-label="Verlauf">
        <li><span className="muted small">{dtCH(e.created_at)} · {e.person_name}</span><span><b>Erfasst</b></span></li>
        {ns.filter((n) => n.kind !== 'gelesen').map((n) => (
          <li key={n.id} className={n.kind === 'nachtrag' ? 'kom' : ''}>
            <span className="muted small">{dtCH(n.created_at)}{n.person_name ? ` · ${n.person_name}` : ''}</span>
            <span><b>{NOTE_LABEL[n.kind]}</b>{n.text && <>: {n.text}</>}</span>
          </li>
        ))}
      </ol>
      {(e.kind === 'uebergabe' || reads.length > 0) && (
        <p className="small wbreads"><b>Gelesen:</b> {reads.length ? reads.map((n) => `${n.person_name} (${dtCH(n.created_at)})`).join(', ') : 'noch von niemandem'}</p>
      )}
      <form className="dfcomment" onSubmit={(x) => { x.preventDefault(); void note(); }}>
        <label htmlFor="wb-note" className="sr">Nachtrag</label>
        <input id="wb-note" value={text} onChange={(x) => setText(x.target.value)} maxLength={2000} placeholder="Nachtrag schreiben …" />
        <button className="btn" type="submit" disabled={busy || !text.trim()}>Festhalten</button>
      </form>
      <ErrorBox msg={err} />
    </Modal>
  );
}

// ---------- Dienstanweisungen ----------
export function OrderDialog({ initial, object, customers, sites, onClose, onDone }: {
  initial?: GuardOrder; object?: { c: string; s: string } | null; customers: Customer[]; sites: Site[]; onClose: () => void; onDone: (o: GuardOrder, m: string) => void;
}) {
  const [f, setF] = useState({ customer_id: initial?.customer_id ?? object?.c ?? '', site_id: initial?.site_id ?? object?.s ?? '', title: initial?.title ?? '', body: initial?.body ?? '' });
  const [file, setFile] = useState<{ path: string; name: string } | null>(initial?.file_path ? { path: initial.file_path, name: initial.file_name ?? 'Anhang' } : null);
  const [newFile, setNewFile] = useState<File | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save() {
    setErr(null);
    if (!f.customer_id) { setErr('Bitte das Objekt (Kunde) wählen.'); return; }
    if (f.title.trim().length < 3) { setErr('Bitte einen Titel angeben (mindestens 3 Zeichen).'); return; }
    if (newFile && newFile.size > 15 * 1024 * 1024) { setErr('Der Anhang ist zu gross (höchstens 15 MB).'); return; }
    setBusy(true);
    try {
      let fp = file;
      if (newFile) fp = { path: await backend.upload(newFile, newFile.name), name: newFile.name.slice(0, 200) };
      const row = { customer_id: f.customer_id, site_id: f.site_id || null, title: f.title.trim(), body: f.body.trim(), file_path: fp?.path ?? null, file_name: fp?.name ?? null };
      let o: GuardOrder;
      if (initial) { await backend.update('guard_orders', initial.id, row); o = { ...initial, ...row } as GuardOrder; }
      else o = await backend.insert<GuardOrder>('guard_orders', row);
      onDone(o, initial ? 'Dienstanweisung gespeichert. Alle bestätigen die neue Fassung.' : 'Dienstanweisung erstellt.');
    } catch (e) { setErr(msg(e)); setBusy(false); }
  }
  return (
    <Modal title={initial ? 'Dienstanweisung bearbeiten' : 'Neue Dienstanweisung'} onClose={onClose} wide footer={<>
      <span className="sp" />
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn pri" onClick={() => void save()} disabled={busy}>{busy ? 'Wird gespeichert …' : 'Speichern'}</button>
    </>}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <ObjectPicker idp="da" required customers={customers} sites={sites} customer={f.customer_id} site={f.site_id} onChange={(c, s) => setF((o) => ({ ...o, customer_id: c, site_id: s }))} />
        <div className="fl"><label htmlFor="da-title">Titel *</label>
          <input id="da-title" value={f.title} onChange={(e) => setF((o) => ({ ...o, title: e.target.value }))} maxLength={120} placeholder="z. B. Dienstanweisung Nachtdienst Haupteingang" /></div>
        <div className="fl"><label htmlFor="da-body">Anweisung</label>
          <textarea id="da-body" value={f.body} onChange={(e) => setF((o) => ({ ...o, body: e.target.value }))} rows={12} maxLength={20000}
            placeholder={'Aufgaben und Zeiten, Kontrollen, Schliesszeiten, Verhalten bei Alarm, Ansprechpersonen und Notfallnummern (Polizei 117, Feuerwehr 118, Sanität 144) …'} /></div>
        <div className="fl"><span className="lbl">Anhang (z. B. Alarmplan, Grundriss)</span>
          <div className="row wrap">
            {newFile ? <span className="pill">{newFile.name}</span> : file ? <button type="button" className="linkbtn" onClick={() => void openFile(file.path, file.name)}>{file.name}</button> : <span className="muted small">Kein Anhang</span>}
            <FileButton accept="application/pdf,image/*" onFile={(x) => setNewFile(x)}><Icon d={CLIP} size={18} />{file || newFile ? 'Ersetzen' : 'Datei wählen'}</FileButton>
            {(file || newFile) && <button type="button" className="linkbtn" onClick={() => { setFile(null); setNewFile(null); }}>Entfernen</button>}
          </div></div>
        {initial && <p className="muted small">Ändern Sie Titel, Text oder Anhang, entsteht Fassung {initial.version + 1}. Alle bestätigen sie danach neu.</p>}
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}

export function OrderDetail({ order, edit, del, customers, sites, people, onClose, onChanged }: {
  order: GuardOrder; edit: boolean; del: boolean; customers: Customer[]; sites: Site[]; people: Employee[]; onClose: () => void; onChanged: () => void;
}) {
  const me = useMe();
  const [tick, setTick] = useState(0);
  const acks = useRows<GuardOrderAck>('guard_order_acks', { eq: { order_id: order.id } });
  useEffect(() => { if (tick) void acks.reload(); }, [tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const [editing, setEditing] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { confirm, dialog } = useConfirm();
  const cur = (acks.rows ?? []).filter((a) => a.version === order.version).sort((a, b) => a.acked_at.localeCompare(b.acked_at));
  const mineOk = cur.some((a) => a.profile_id === me.profile.id);
  const object = [customers.find((c) => c.id === order.customer_id)?.name, sites.find((s) => s.id === order.site_id)?.name].filter(Boolean).join(' · ');
  // Wer das Wachbuch hat und die aktuelle Fassung noch nicht bestätigt hat
  const open = useMemo(() => people.filter((p) => p.active && p.role !== 'superadmin' && (p.role === 'admin' || p.perms.wachbuch) && !cur.some((a) => a.profile_id === p.id)),
    [people, cur]);

  async function ack() {
    setErr(null); setBusy(true);
    try { await backend.rpc('guard_order_ack', { p_id: order.id }); setTick((n) => n + 1); onChanged(); toast('Gelesen und verstanden bestätigt.'); }
    catch (e) { setErr(msg(e)); } finally { setBusy(false); }
  }
  async function remove() {
    if (!(await confirm(`Dienstanweisung «${order.title}» löschen? Die Bestätigungen gehen mit.`))) return;
    try { await backend.remove('guard_orders', order.id); onChanged(); onClose(); toast('Dienstanweisung gelöscht.'); } catch (e) { setErr(msg(e)); }
  }
  return (
    <>
      <Modal title={order.title} onClose={onClose} wide footer={<>
        {del && <button className="btn danger" onClick={() => void remove()}>Löschen</button>}
        <span className="sp" />
        {edit && <button className="btn" onClick={() => setEditing(true)}>Bearbeiten</button>}
        {!mineOk && <button className="btn pri" onClick={() => void ack()} disabled={busy || !acks.rows}><Icon name="check" size={18} />Gelesen und verstanden</button>}
      </>}>
        <div className="dfhead">
          <span className="pill">{object || 'Objekt'}</span>
          <span className="pill">Fassung {order.version} vom {dateCH(order.updated_at.slice(0, 10))}</span>
          {mineOk ? <span className="pill blue">Von Ihnen bestätigt</span> : <span className="pill amber">Bitte lesen und bestätigen</span>}
        </div>
        {order.body ? <div className="wborder">{order.body}</div> : <p className="muted">Kein Text.</p>}
        {order.file_path && <p><button className="btn" onClick={() => void openFile(order.file_path!, order.file_name ?? 'Anhang')}><Icon d={CLIP} size={18} />{order.file_name ?? 'Anhang'}</button></p>}
        <h3 className="dfh">Bestätigt (Fassung {order.version})</h3>
        {!acks.rows ? <Spinner /> : (
          <>
            <p className="small">{cur.length ? cur.map((a) => `${a.person_name} (${dtCH(a.acked_at)})`).join(', ') : 'Noch niemand.'}</p>
            {edit && open.length > 0 && <p className="small muted">Noch nicht bestätigt: {open.map((p) => p.full_name).join(', ')}</p>}
          </>
        )}
        <ErrorBox msg={err} />
      </Modal>
      {editing && <OrderDialog initial={order} customers={customers} sites={sites} onClose={() => setEditing(false)}
        onDone={(_o, m) => { setEditing(false); toast(m); onChanged(); onClose(); }} />}
      {dialog}
    </>
  );
}

// ---------- Bericht ----------
export interface ReportChoice { customer: string; from: string; to: string; forCustomer: boolean; runs: boolean }
export function ReportDialog({ customers, initial, onClose, onMake }: {
  customers: Customer[]; initial: ReportChoice; onClose: () => void; onMake: (c: ReportChoice) => Promise<void>;
}) {
  const me = useMe();
  const [c, setC] = useState(initial);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const withRuns = canUse(me, 'rundgaenge');
  async function make() {
    setErr(null);
    if (!c.from || !c.to || c.from > c.to) { setErr('Bitte einen gültigen Zeitraum wählen (von vor bis).'); return; }
    if (Date.parse(c.to) - Date.parse(c.from) > 366 * 864e5) { setErr('Höchstens ein Jahr pro Bericht.'); return; }
    setBusy(true);
    try { await onMake(c); } catch (e) { setErr(msg(e)); } finally { setBusy(false); }
  }
  return (
    <Modal title="Bericht aus dem Wachbuch" onClose={onClose} footer={<>
      <span className="sp" />
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn pri" onClick={() => void make()} disabled={busy}>{busy ? 'PDF wird erstellt …' : 'PDF erstellen'}</button>
    </>}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); void make(); }}>
        <div className="fl"><label htmlFor="wr-cust">Objekt</label>
          <select id="wr-cust" value={c.customer} onChange={(e) => setC((o) => ({ ...o, customer: e.target.value, forCustomer: !!e.target.value && o.forCustomer }))}>
            <option value="">Alle Objekte</option>
            {customers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select></div>
        <div className="row2">
          <div className="fl"><label htmlFor="wr-from">Von</label><input id="wr-from" type="date" value={c.from} max={today()} onChange={(e) => setC((o) => ({ ...o, from: e.target.value }))} /></div>
          <div className="fl"><label htmlFor="wr-to">Bis</label><input id="wr-to" type="date" value={c.to} max={today()} onChange={(e) => setC((o) => ({ ...o, to: e.target.value }))} /></div>
        </div>
        <label className="check"><input type="checkbox" checked={c.forCustomer} disabled={!c.customer} onChange={(e) => setC((o) => ({ ...o, forCustomer: e.target.checked }))} />
          Für den Kunden: nur Einträge «im Kundenbericht», ohne stornierte und interne Vermerke</label>
        {withRuns && <label className="check"><input type="checkbox" checked={c.runs} onChange={(e) => setC((o) => ({ ...o, runs: e.target.checked }))} />Kontrollrundgänge aufnehmen</label>}
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}
