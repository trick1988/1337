// Mängelmeldungen: melden/bearbeiten, Detail mit Fotos, Karte und Verlauf, erledigen/ablehnen.
// Die Regeln (wer was darf, Nummer, Status, Verlauf) setzt die Datenbank: supabase/migrations/0037_maengel.sql.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { Icon } from '../../components/Icon';
import { FileButton, useConfirm } from '../../components/kit';
import { ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { Customer, Defect, DefectEvent, DefectPhoto, DefectPriority, Job, Site } from '../../lib/data';
import type { Employee } from '../../lib/types';
import { openFile, preparePhoto } from '../../lib/files';
import { geocodeSwiss, parsePlace } from '../../lib/geo';
import { useFileUrl, useRows } from '../../lib/hooks';
import { canUse } from '../../lib/modules';
import { JobDialog, type JobDraft } from '../einsatz/JobDialog';
import { addDays, today } from '../shared';
import { DefectMap, inSwitzerland } from './DefectMap';
import { EVENT_LABEL, PRIORITIES, PRIORITY, STATUS, dateCH, dtCH, fmtNo, isOpen, overdue, pointUrl } from './maengel';

const msg = (e: unknown) => (e as Error).message;
const PIN = 'M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5';
const GPS = 'M12 19a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM12 2v3M12 19v3M2 12h3M19 12h3';
export const MAX_PHOTOS = 6;

/** Foto als kleines Bild; Antippen öffnet es gross */
export function Thumb({ path, alt, onRemove }: { path: string; alt: string; onRemove?: () => void }) {
  const url = useFileUrl(path);
  return (
    <span className="dfthumb">
      <button type="button" className="dfimg" onClick={() => void openFile(path, 'Foto.jpg')} aria-label={`${alt} gross ansehen`}>
        {url ? <img src={url} alt={alt} /> : <span className="muted small">Foto</span>}
      </button>
      {onRemove && <button type="button" className="dfx" onClick={onRemove} aria-label={`${alt} entfernen`}><Icon name="x" size={14} /></button>}
    </span>
  );
}

/** Neue Fotos vor dem Speichern (Vorschau im Browser) */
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
async function uploadAll(defectId: string, list: NewPhoto[], phase: 'meldung' | 'erledigt') {
  for (const p of list) {
    const path = await backend.upload(p.blob, p.name);
    await backend.insert('defect_photos', { defect_id: defectId, path, phase });
  }
}
function NewThumbs({ list, onRemove }: { list: NewPhoto[]; onRemove: (k: string) => void }) {
  useEffect(() => () => list.forEach((p) => URL.revokeObjectURL(p.url)), [list]);
  return <>{list.map((p, i) => (
    <span key={p.key} className="dfthumb">
      <span className="dfimg"><img src={p.url} alt={`Neues Foto ${i + 1}`} /></span>
      <button type="button" className="dfx" onClick={() => onRemove(p.key)} aria-label={`Neues Foto ${i + 1} entfernen`}><Icon name="x" size={14} /></button>
    </span>
  ))}</>;
}

// ---------- Melden / bearbeiten ----------
export function DefectDialog({ initial, photos = [], edit, customers, sites, people, categories, onClose, onDone }: {
  initial?: Defect; photos?: DefectPhoto[]; edit: boolean; customers: Customer[]; sites: Site[]; people: Employee[]; categories: string[];
  onClose: () => void; onDone: (d: Defect, msg: string) => void;
}) {
  const me = useMe();
  const [f, setF] = useState({
    title: initial?.title ?? '', description: initial?.description ?? '', category: initial?.category ?? '', priority: (initial?.priority ?? 'normal') as DefectPriority,
    customer_id: initial?.customer_id ?? '', place: initial?.place ?? '', assignee_id: initial?.assignee_id ?? '', due_on: initial?.due_on ?? ''
  });
  const [pt, setPt] = useState<{ lat: number; lng: number } | null>(initial?.lat != null && initial.lng != null ? { lat: initial.lat, lng: initial.lng } : null);
  const [showMap, setShowMap] = useState(!!pt);
  const [hint, setHint] = useState<{ lat: number; lng: number } | null>(null);
  const [fresh, setFresh] = useState<NewPhoto[]>([]);
  const [gone, setGone] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((o) => ({ ...o, [k]: e.target.value }));
  const own = photos.filter((p) => p.phase === 'meldung' && !gone.includes(p.id));
  const canRemove = (p: DefectPhoto) => edit || p.created_by === me.profile.id;
  const cats = useMemo(() => (f.category && !categories.includes(f.category) ? [...categories, f.category] : categories), [categories, f.category]);
  const pickable = people.filter((p) => p.active && p.role !== 'superadmin' && (p.role === 'admin' || p.perms.maengel) || p.id === initial?.assignee_id);

  async function addPhotos(files: File[]) {
    setErr(null);
    if (own.length + fresh.length + files.length > MAX_PHOTOS) { setErr(`Höchstens ${MAX_PHOTOS} Fotos pro Meldung.`); return; }
    try { const n = await toNew(files); setFresh((o) => [...o, ...n]); } catch (e) { setErr(msg(e)); }
  }
  function locate() {
    setErr(null);
    if (!navigator.geolocation) { setErr('Dieses Gerät kann den Standort nicht bestimmen. Tippen Sie den Punkt auf der Karte an.'); setShowMap(true); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition((p) => {
      setLocating(false);
      const q = { lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6) };
      if (!inSwitzerland(q.lat, q.lng)) { setErr('Ihr Standort liegt ausserhalb der Schweiz. Tippen Sie den Punkt auf der Karte an.'); setShowMap(true); return; }
      setPt(q); setShowMap(true);
    }, () => { setLocating(false); setErr('Standort nicht verfügbar (Freigabe im Browser erlauben). Tippen Sie den Punkt auf der Karte an.'); setShowMap(true); },
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  }
  async function openMap() {
    setShowMap(true);
    if (pt || hint) return;
    // Vorschlag: Adresse im Feld «Ort» oder Einsatzort des Kunden
    const site = sites.find((s) => s.customer_id === f.customer_id && s.lat != null);
    if (site?.lat != null && site.lng != null) { setHint({ lat: site.lat, lng: site.lng }); return; }
    const c = customers.find((x) => x.id === f.customer_id);
    const place = f.place.trim() ? parsePlace(f.place) : c ? { street: c.street, zip: c.zip, city: c.city } : null;
    if (place && (place.street || place.city)) {
      try { const g = await geocodeSwiss(place); if (g) setHint({ lat: g.lat, lng: g.lng }); } catch { /* ohne Vorschlag */ }
    }
  }

  async function save() {
    setErr(null);
    if (f.title.trim().length < 3) { setErr('Bitte kurz sagen, was defekt ist (mindestens 3 Zeichen).'); return; }
    if (!f.place.trim() && !pt) { setErr('Bitte den Ort angeben oder den Punkt auf der Karte setzen.'); return; }
    if (f.due_on && !initial && f.due_on < today()) { setErr('Die Frist liegt in der Vergangenheit.'); return; }
    setBusy(true);
    try {
      const row: Record<string, unknown> = {
        title: f.title.trim(), description: f.description.trim(), category: f.category, priority: f.priority, customer_id: f.customer_id || null,
        place: f.place.trim(), lat: pt?.lat ?? null, lng: pt?.lng ?? null
      };
      if (edit) Object.assign(row, { assignee_id: f.assignee_id || null, due_on: f.due_on || null });
      let d: Defect;
      if (initial) { await backend.update('defects', initial.id, row); d = { ...initial, ...row } as Defect; }
      else d = await backend.insert<Defect>('defects', row);
      for (const id of gone) await backend.remove('defect_photos', id);
      await uploadAll(d.id, fresh, 'meldung');
      onDone(d, initial ? 'Meldung gespeichert.' : `Mangel ${fmtNo(d.no)} gemeldet.${edit ? '' : ' Das Büro kümmert sich darum.'}`);
    } catch (e) { setErr(msg(e)); setBusy(false); }
  }

  return (
    <Modal title={initial ? `Meldung ${fmtNo(initial.no)} bearbeiten` : 'Mangel melden'} onClose={onClose} wide footer={<>
      <span className="sp" />
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn pri" onClick={() => void save()} disabled={busy}>{busy ? 'Wird gespeichert …' : initial ? 'Speichern' : 'Melden'}</button>
    </>}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="fl"><label htmlFor="df-title">Was ist defekt? *</label>
          <input id="df-title" value={f.title} onChange={set('title')} placeholder="z. B. Strassenlampe defekt, Schlagloch, Graffiti" maxLength={120} autoFocus={!initial} /></div>
        <div className="fl"><label htmlFor="df-desc">Beschreibung</label>
          <textarea id="df-desc" value={f.description} onChange={set('description')} rows={3} maxLength={2000} placeholder="Was genau, wie gross, seit wann, Gefahr für Personen?" /></div>
        <div className="row2">
          <div className="fl"><label htmlFor="df-cat">Kategorie</label>
            <select id="df-cat" value={f.category} onChange={set('category')}>
              <option value="">Ohne Kategorie</option>
              {cats.map((c) => <option key={c} value={c}>{c}</option>)}
            </select></div>
          <div className="fl"><span className="lbl" id="df-prio-l">Priorität</span>
            <div className="seg" role="radiogroup" aria-labelledby="df-prio-l">
              {PRIORITIES.map((p) => (
                <button key={p} type="button" role="radio" aria-checked={f.priority === p} className={f.priority === p ? 'on' + (p === 'dringend' ? ' bad' : '') : ''}
                  onClick={() => setF((o) => ({ ...o, priority: p }))}>{PRIORITY[p][0]}</button>
              ))}
            </div></div>
        </div>
        <div className="row2">
          <div className="fl"><label htmlFor="df-place">Ort *</label>
            <input id="df-place" value={f.place} onChange={set('place')} placeholder="z. B. Bahnhofstrasse 12, beim Brunnen" maxLength={200} /></div>
          <div className="fl"><label htmlFor="df-cust">Kunde / Objekt</label>
            <select id="df-cust" value={f.customer_id} onChange={set('customer_id')}>
              <option value="">Ohne Kunde</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></div>
        </div>
        <div className="dfloc">
          <button type="button" className="btn" onClick={locate} disabled={locating}><Icon d={GPS} size={18} />{locating ? 'Standort wird gesucht …' : 'Mein Standort'}</button>
          <button type="button" className="btn" onClick={() => void openMap()}><Icon d={PIN} size={18} />{pt ? 'Punkt auf der Karte ändern' : 'Auf der Karte wählen'}</button>
          {pt && <span className="pill blue" id="df-pt">Punkt gesetzt</span>}
          {pt && <button type="button" className="linkbtn" onClick={() => setPt(null)}>Punkt entfernen</button>}
        </div>
        {showMap && (
          <>
            <p className="small muted">Tippen Sie auf die Stelle des Mangels. Den Punkt können Sie danach ziehen.</p>
            <DefectMap label="Standort des Mangels wählen" pick={pt} onPick={setPt} center={hint} small />
          </>
        )}
        {edit && (
          <div className="row2">
            <div className="fl"><label htmlFor="df-who">Zuteilen an</label>
              <select id="df-who" value={f.assignee_id} onChange={set('assignee_id')}>
                <option value="">Noch niemand</option>
                {pickable.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
              </select></div>
            <div className="fl"><label htmlFor="df-due">Frist</label>
              <input id="df-due" type="date" value={f.due_on} onChange={set('due_on')} min={initial ? undefined : today()} max={addDays(today(), 730)} /></div>
          </div>
        )}
        <div className="fl"><span className="lbl">Fotos ({own.length + fresh.length} von {MAX_PHOTOS})</span>
          <div className="dfphotos">
            {own.map((p, i) => <Thumb key={p.id} path={p.path} alt={`Foto ${i + 1}`} onRemove={canRemove(p) ? () => setGone((g) => [...g, p.id]) : undefined} />)}
            <NewThumbs list={fresh} onRemove={(k) => setFresh((o) => o.filter((p) => p.key !== k))} />
            {own.length + fresh.length < MAX_PHOTOS && (
              <span className="dfadd">
                <FileButton accept="image/*" capture="environment" onFile={(x) => void addPhotos([x])}><Icon name="camera" size={18} />Foto aufnehmen</FileButton>
                <FileButton accept="image/*" multiple onFiles={(x) => void addPhotos(x)}>Bilder wählen</FileButton>
              </span>
            )}
          </div></div>
        {!edit && !initial && <p className="small muted">Das Büro teilt die Meldung zu und setzt die Frist. Sie sehen den Stand jederzeit hier.</p>}
      </form>
      <ErrorBox msg={err} />
    </Modal>
  );
}

// ---------- Erledigen / ablehnen ----------
export function StatusDialog({ defect, to, onClose, onDone }: {
  defect: Defect; to: 'erledigt' | 'abgelehnt'; onClose: () => void; onDone: (msg: string) => void;
}) {
  const [note, setNote] = useState('');
  const [fresh, setFresh] = useState<NewPhoto[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const done = to === 'erledigt';

  async function save() {
    setErr(null);
    if (!done && note.trim().length < 3) { setErr('Bitte den Grund für die Ablehnung angeben.'); return; }
    setBusy(true);
    try {
      // Fotos «nachher» zuerst (danach darf die zugeteilte Person keine mehr anhängen)
      if (done) await uploadAll(defect.id, fresh, 'erledigt');
      await backend.rpc('defect_status', { p_id: defect.id, p_status: to, p_note: note.trim() });
      onDone(done ? `${fmtNo(defect.no)} ist erledigt.` : `${fmtNo(defect.no)} wurde abgelehnt.`);
    } catch (e) { setErr(msg(e)); setBusy(false); }
  }
  return (
    <Modal title={done ? `${fmtNo(defect.no)} erledigt` : `${fmtNo(defect.no)} ablehnen`} onClose={onClose} footer={<>
      <span className="sp" />
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className={'btn ' + (done ? 'pri' : 'danger')} onClick={() => void save()} disabled={busy}>{done ? 'Als erledigt melden' : 'Ablehnen'}</button>
    </>}>
      <p className="small muted">{defect.title}</p>
      <div className="fl"><label htmlFor="ds-note">{done ? 'Was wurde gemacht?' : 'Grund *'}</label>
        <textarea id="ds-note" rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} autoFocus
          placeholder={done ? 'z. B. Leuchtmittel ersetzt, Loch provisorisch gefüllt' : 'z. B. Privatgrund, nicht unsere Zuständigkeit'} /></div>
      {done && (
        <div className="fl"><span className="lbl">Fotos nachher (freiwillig, höchstens {MAX_PHOTOS})</span>
          <div className="dfphotos">
            <NewThumbs list={fresh} onRemove={(k) => setFresh((o) => o.filter((p) => p.key !== k))} />
            {fresh.length < MAX_PHOTOS && (
              <span className="dfadd">
                <FileButton accept="image/*" capture="environment" onFile={(x) => void toNew([x]).then((n) => setFresh((o) => [...o, ...n]), (e) => setErr(msg(e)))}><Icon name="camera" size={18} />Foto aufnehmen</FileButton>
                <FileButton accept="image/*" multiple onFiles={(x) => {
                  if (fresh.length + x.length > MAX_PHOTOS) { setErr(`Höchstens ${MAX_PHOTOS} Fotos.`); return; }
                  void toNew(x).then((n) => setFresh((o) => [...o, ...n]), (e) => setErr(msg(e)));
                }}>Bilder wählen</FileButton>
              </span>
            )}
          </div></div>
      )}
      <ErrorBox msg={err} />
    </Modal>
  );
}

// ---------- Detail ----------
export function DefectDetail({ id, edit, del, customers, sites, people, categories, onClose, onChanged, onPdf }: {
  id: string; edit: boolean; del: boolean; customers: Customer[]; sites: Site[]; people: Employee[]; categories: string[];
  onClose: () => void; onChanged: () => void; onPdf: (d: Defect) => void;
}) {
  const me = useMe();
  const [tick, setTick] = useState(0);
  const rows = useRows<Defect>('defects', { eq: { id } }, true);
  const photos = useRows<DefectPhoto>('defect_photos', { eq: { defect_id: id }, order: ['created_at', 'asc'] });
  const events = useRows<DefectEvent>('defect_events', { eq: { defect_id: id }, order: ['created_at', 'asc'] });
  const d = rows.rows?.[0] ?? null;
  const job = useRows<Job>('jobs', { eq: { id: d?.job_id ?? '' } }, !!d?.job_id && canUse(me, 'einsatzplanung'));
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [dlg, setDlg] = useState<null | 'edit' | 'erledigt' | 'abgelehnt'>(null);
  const [termin, setTermin] = useState<{ draft: JobDraft; jobs: Job[] } | null>(null);
  const { confirm, dialog } = useConfirm();
  useEffect(() => { if (tick) { void rows.reload(); void photos.reload(); void events.reload(); } }, [tick]); // eslint-disable-line react-hooks/exhaustive-deps

  if (rows.err) return <Modal title="Meldung" onClose={onClose}><ErrorBox msg={rows.err} /></Modal>;
  if (!rows.rows) return <Modal title="Meldung" onClose={onClose}><Spinner /></Modal>;
  if (!d) return <Modal title="Meldung" onClose={onClose}><p>Diese Meldung gibt es nicht mehr.</p></Modal>;

  const mineToDo = d.assignee_id === me.profile.id;
  const canWork = isOpen(d) && (edit || mineToDo);
  const canPhoto = edit || (mineToDo && isOpen(d)) || (d.created_by === me.profile.id && d.status === 'neu');
  const person = (pid: string | null) => (pid ? people.find((p) => p.id === pid)?.full_name ?? 'Unbekannt' : '');
  const cust = customers.find((c) => c.id === d.customer_id);
  const before = (photos.rows ?? []).filter((p) => p.phase === 'meldung'), after = (photos.rows ?? []).filter((p) => p.phase === 'erledigt');
  const refresh = (m?: string) => { setDlg(null); setTick((n) => n + 1); onChanged(); if (m) toast(m); };
  const late = overdue(d, today());

  async function setStatus(st: 'neu' | 'in_arbeit') {
    setErr(null); setBusy(true);
    try { await backend.rpc('defect_status', { p_id: d!.id, p_status: st, p_note: '' }); refresh(st === 'neu' ? `${fmtNo(d!.no)} ist wieder offen.` : `${fmtNo(d!.no)} ist in Arbeit.`); }
    catch (e) { setErr(msg(e)); } finally { setBusy(false); }
  }
  async function addComment() {
    const t = comment.trim();
    if (!t) return;
    setErr(null); setBusy(true);
    try { await backend.rpc('defect_comment', { p_id: d!.id, p_text: t }); setComment(''); refresh(); }
    catch (e) { setErr(msg(e)); } finally { setBusy(false); }
  }
  async function addPhotos(files: File[], phase: 'meldung' | 'erledigt') {
    setErr(null);
    const have = (phase === 'meldung' ? before : after).length;
    if (have + files.length > MAX_PHOTOS) { setErr(`Höchstens ${MAX_PHOTOS} Fotos.`); return; }
    setBusy(true);
    try { await uploadAll(d!.id, await toNew(files), phase); refresh(files.length > 1 ? 'Fotos hinzugefügt.' : 'Foto hinzugefügt.'); }
    catch (e) { setErr(msg(e)); } finally { setBusy(false); }
  }
  async function removePhoto(p: DefectPhoto) {
    if (!(await confirm('Dieses Foto entfernen?', 'Entfernen'))) return;
    try { await backend.remove('defect_photos', p.id); refresh('Foto entfernt.'); } catch (e) { setErr(msg(e)); }
  }
  async function remove() {
    if (!(await confirm(`Meldung ${fmtNo(d!.no)} «${d!.title}» samt Fotos und Verlauf löschen? Das lässt sich nicht rückgängig machen.`))) return;
    try { await backend.remove('defects', d!.id); onChanged(); onClose(); toast(`Meldung ${fmtNo(d!.no)} gelöscht.`); } catch (e) { setErr(msg(e)); }
  }
  async function plan() {
    setErr(null);
    try {
      const jobs = await backend.list<Job>('jobs', { gte: ['date', today()], lte: ['date', addDays(today(), 90)] });
      const site = sites.find((s) => s.customer_id === d!.customer_id);
      const notes = [`Mangel ${fmtNo(d!.no)}: ${d!.title}`, d!.place ? `Ort: ${d!.place}` : '', d!.description].filter(Boolean).join('\n').slice(0, 1000);
      setTermin({ jobs, draft: { customer_id: d!.customer_id ?? undefined, site_id: site?.id, title: d!.title.slice(0, 120), notes, assignee_id: d!.assignee_id ?? undefined } });
    } catch (e) { setErr(msg(e)); }
  }
  async function planned(j: Job) {
    setTermin(null);
    try { await backend.update('defects', d!.id, { job_id: j.id }); refresh(`Auftrag am ${dateCH(j.date)} um ${j.start_time} geplant.`); }
    catch (e) { setErr(msg(e)); }
  }
  const canJob = edit && canUse(me, 'einsatzplanung', true) && !d.job_id && isOpen(d);

  return (
    <>
      <Modal title={`${fmtNo(d.no)} · ${d.title}`} onClose={onClose} wide footer={<>
        {del && <button className="btn danger" onClick={() => void remove()}>Löschen</button>}
        <span className="sp" />
        <button className="btn" onClick={() => onPdf(d)}>PDF</button>
        {edit && <button className="btn" onClick={() => setDlg('edit')}>Bearbeiten</button>}
        {edit && !isOpen(d) && <button className="btn" onClick={() => void setStatus('neu')} disabled={busy}>Wieder öffnen</button>}
      </>}>
        <div className="dfhead">
          <span className={'pill ' + STATUS[d.status][1]}>{STATUS[d.status][0]}</span>
          <span className={'pill ' + PRIORITY[d.priority][1]}>{PRIORITY[d.priority][0]}</span>
          {late && <span className="pill red">Frist überschritten</span>}
          {d.source === 'rundgang' && <span className="pill">Aus Kontrollrundgang</span>}
          {d.source === 'qr' && <span className="pill sky">Per QR-Code gemeldet</span>}
          {d.category && <span className="pill">{d.category}</span>}
        </div>
        {canWork && (
          <div className="dfacts">
            {d.status === 'neu' && <button className="btn" onClick={() => void setStatus('in_arbeit')} disabled={busy}>In Arbeit</button>}
            <button className="btn pri" onClick={() => setDlg('erledigt')} disabled={busy}><Icon name="check" size={18} />Erledigt</button>
            {edit && <button className="btn" onClick={() => setDlg('abgelehnt')} disabled={busy}>Ablehnen</button>}
            {canJob && <button className="btn" onClick={() => void plan()} disabled={busy}>Auftrag planen</button>}
          </div>
        )}
        <dl className="rgfacts dffacts">
          <div><dt>Ort</dt><dd>{d.place || '–'}{d.lat != null && d.lng != null && <> · <a href={pointUrl(d.lat, d.lng)} target="_blank" rel="noreferrer">Google Maps</a></>}</dd></div>
          <div><dt>Kunde / Objekt</dt><dd>{cust?.name ?? '–'}</dd></div>
          <div><dt>Zugeteilt</dt><dd>{d.assignee_id ? person(d.assignee_id) : 'Noch niemand'}</dd></div>
          <div><dt>Frist</dt><dd className={late ? 'bad' : ''}>{d.due_on ? dateCH(d.due_on) : '–'}</dd></div>
          <div><dt>Gemeldet</dt><dd>{dtCH(d.created_at)}{d.created_by ? ` · ${person(d.created_by)}` : d.source === 'qr' ? ` · ${d.reporter_name || 'ohne Namen'} (per QR-Code)` : ''}</dd></div>
          {d.source === 'qr' && d.reporter_contact && <div><dt>Kontakt</dt><dd>{/@/.test(d.reporter_contact)
            ? <a href={`mailto:${d.reporter_contact}`}>{d.reporter_contact}</a>
            : <a href={`tel:${d.reporter_contact.replace(/[^\d+]/g, '')}`}>{d.reporter_contact}</a>}</dd></div>}
          {d.job_id && <div><dt>Auftrag</dt><dd>{canUse(me, 'einsatzplanung') ? <Link to={`/m/einsatzplanung/auftrag/${d.job_id}`}>{job.rows?.[0] ? `${dateCH(job.rows[0].date)} ${job.rows[0].start_time} · ${job.rows[0].title}` : 'öffnen'}</Link> : 'geplant'}</dd></div>}
          {!isOpen(d) && <div><dt>{d.status === 'erledigt' ? 'Erledigt' : 'Abgelehnt'}</dt><dd>{dtCH(d.done_at)}{d.done_by ? ` · ${person(d.done_by)}` : ''}</dd></div>}
        </dl>
        {d.description && <p className="dfdesc">{d.description}</p>}
        {!isOpen(d) && d.done_note && <p className={'rgnote' + (d.status === 'abgelehnt' ? ' warn' : '')}><b>{d.status === 'erledigt' ? 'Erledigt: ' : 'Grund: '}</b>{d.done_note}</p>}

        <h3 className="dfh">Fotos</h3>
        <div className="dfphotos">
          {before.map((p, i) => <Thumb key={p.id} path={p.path} alt={`Foto ${i + 1}`} onRemove={edit || (p.created_by === me.profile.id && isOpen(d)) ? () => void removePhoto(p) : undefined} />)}
          {!before.length && <span className="muted small">Keine Fotos.</span>}
          {canPhoto && before.length < MAX_PHOTOS && (
            <span className="dfadd"><FileButton accept="image/*" multiple onFiles={(x) => void addPhotos(x, 'meldung')} disabled={busy}><Icon name="plus" size={18} />Foto</FileButton></span>
          )}
        </div>
        {(after.length > 0 || d.status === 'erledigt') && (
          <>
            <h3 className="dfh">Fotos nachher</h3>
            <div className="dfphotos">
              {after.map((p, i) => <Thumb key={p.id} path={p.path} alt={`Foto nachher ${i + 1}`} onRemove={edit ? () => void removePhoto(p) : undefined} />)}
              {!after.length && <span className="muted small">Keine Fotos.</span>}
              {edit && after.length < MAX_PHOTOS && (
                <span className="dfadd"><FileButton accept="image/*" multiple onFiles={(x) => void addPhotos(x, 'erledigt')} disabled={busy}><Icon name="plus" size={18} />Foto</FileButton></span>
              )}
            </div>
          </>
        )}
        {d.lat != null && d.lng != null && (
          <>
            <h3 className="dfh">Karte</h3>
            <DefectMap label={`Standort von ${fmtNo(d.no)}`} small
              pins={[{ id: d.id, lat: d.lat, lng: d.lng, label: String(d.no), title: `${fmtNo(d.no)} · ${d.title}`, lines: [d.place].filter(Boolean), color: '#2563EB' }]} />
          </>
        )}

        <h3 className="dfh">Verlauf</h3>
        <ol className="dflog" aria-label="Verlauf">
          {(events.rows ?? []).map((e) => (
            <li key={e.id} className={e.kind === 'kommentar' ? 'kom' : ''}>
              <span className="muted small">{dtCH(e.created_at)}{e.person_name ? ` · ${e.person_name}` : ''}</span>
              <span><b>{EVENT_LABEL[e.kind]}</b>{e.text && (e.kind === 'kommentar' ? <>: {e.text}</> : <> · {e.text}</>)}</span>
            </li>
          ))}
        </ol>
        <form className="dfcomment" onSubmit={(e) => { e.preventDefault(); void addComment(); }}>
          <label htmlFor="df-com" className="sr">Kommentar</label>
          <input id="df-com" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} placeholder="Kommentar schreiben …" />
          <button className="btn" type="submit" disabled={busy || !comment.trim()}>Senden</button>
        </form>
        <ErrorBox msg={err} />
      </Modal>
      {dlg === 'edit' && <DefectDialog initial={d} photos={photos.rows ?? []} edit={edit} customers={customers} sites={sites} people={people} categories={categories}
        onClose={() => setDlg(null)} onDone={(_x, m) => refresh(m)} />}
      {(dlg === 'erledigt' || dlg === 'abgelehnt') && <StatusDialog defect={d} to={dlg} onClose={() => setDlg(null)} onDone={(m) => refresh(m)} />}
      {termin && (
        <JobDialog draft={termin.draft} customers={customers} sites={sites} people={people} jobs={termin.jobs}
          onClose={() => setTermin(null)} onData={onChanged} onSaved={(j) => void planned(j)} />
      )}
      {dialog}
    </>
  );
}
