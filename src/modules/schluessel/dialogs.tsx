// Schlüssel: erfassen und bearbeiten, ansehen (Verlauf, Aktionen), ausgeben, übergeben, vom Kunden übernehmen, dem Kunden zurückgeben
// (auf Wunsch mit Unterschrift für die Quittung), verloren melden und Inventur.
// Die Regeln (wer was darf, wer den Schlüssel hat) setzt die Datenbank: supabase/migrations/0039_schluessel.sql.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useMe } from '../../auth/AuthContext';
import { Icon } from '../../components/Icon';
import { FileButton, useConfirm } from '../../components/kit';
import { ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { Customer, KeyItem, KeyKind, KeyMove, Site } from '../../lib/data';
import { openFile, preparePhoto } from '../../lib/files';
import { useFileUrl, useRows } from '../../lib/hooks';
import type { Employee } from '../../lib/types';
import {
  KIND, KINDS, STATUS, byObject, checkedText, duePresets, dtCH, fmtKey, fromLocalInput, localInput, moveText, overdue, whereText
} from './schluessel';

const msg = (e: unknown) => (e as Error).message;
export type HandMode = 'aus' | 'pass' | 'vom' | 'an';
/** Verlaufseinträge, zu denen es eine Quittung gibt */
export const RECEIPT_KINDS: KeyMove['kind'][] = ['ausgabe', 'uebergabe', 'vom_kunden', 'an_kunde'];

/** Wer Schlüssel erhalten kann: aktiv, mit dem Modul */
export const holders = (people: Employee[]) =>
  people.filter((p) => p.active && !p.closed_at && (p.role === 'admin' || !!p.perms.schluessel)).sort((a, b) => a.full_name.localeCompare(b.full_name, 'de-CH'));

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

/** Unterschrift mit Finger oder Maus; liefert ein kleines JPEG (weisser Grund) */
function SignaturePad({ label, onChange }: { label: string; onChange: (b: Blob | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const dirty = useRef(false);
  useEffect(() => {
    const c = ref.current!; const r = c.getBoundingClientRect(); const k = window.devicePixelRatio || 1;
    c.width = r.width * k; c.height = r.height * k;
    const g = c.getContext('2d')!; g.scale(k, k); g.lineWidth = 2.2; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#12294A';
  }, []);
  const pos = (e: React.PointerEvent) => { const r = ref.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] as const; };
  const done = () => {
    drawing.current = false;
    if (!dirty.current) return;
    const c = ref.current!, o = document.createElement('canvas'); o.width = 560; o.height = 176;
    const g = o.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, o.width, o.height);
    const k = Math.min(o.width / c.width, o.height / c.height);
    g.drawImage(c, 0, 0, c.width * k, c.height * k);
    o.toBlob((b) => onChange(b), 'image/jpeg', 0.85);
  };
  const clear = () => { const c = ref.current!; c.getContext('2d')!.clearRect(0, 0, c.width, c.height); dirty.current = false; onChange(null); };
  return (
    <div className="sig">
      <canvas ref={ref} aria-label={label}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drawing.current = true; const g = ref.current!.getContext('2d')!; const [x, y] = pos(e); g.beginPath(); g.moveTo(x, y); }}
        onPointerMove={(e) => { if (!drawing.current) return; const g = ref.current!.getContext('2d')!; const [x, y] = pos(e); g.lineTo(x, y); g.stroke(); dirty.current = true; }}
        onPointerUp={done} onPointerCancel={done} />
      <span className="sigline">{label}</span>
      <button type="button" className="linkbtn small" onClick={clear}>Löschen</button>
    </div>
  );
}

/** Objekt-Auswahl: Kunde und (falls vorhanden) Einsatzort */
function ObjectPicker({ customers, sites, customer, site, onChange }: {
  customers: Customer[]; sites: Site[]; customer: string; site: string; onChange: (c: string, s: string) => void;
}) {
  const own = sites.filter((s) => s.customer_id === customer);
  return (
    <div className="row2">
      <div className="fl"><label htmlFor="ky-cust">Objekt (Kunde)</label>
        <select id="ky-cust" value={customer} onChange={(e) => onChange(e.target.value, '')}>
          <option value="">Ohne Objekt</option>
          {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select></div>
      <div className="fl"><label htmlFor="ky-site">Einsatzort</label>
        <select id="ky-site" value={site} onChange={(e) => onChange(customer, e.target.value)} disabled={!own.length}>
          <option value="">{own.length ? 'Ganzes Objekt' : '–'}</option>
          {own.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select></div>
    </div>
  );
}

// ---------- Erfassen und bearbeiten ----------
export function KeyDialog({ initial, customers, sites, onClose, onDone }: {
  initial?: KeyItem; customers: Customer[]; sites: Site[]; onClose: () => void; onDone: (k: KeyItem, m: string, receipt: boolean) => void;
}) {
  const [f, setF] = useState({
    label: initial?.label ?? '', kind: initial?.kind ?? 'schluessel' as KeyKind, qty: String(initial?.qty ?? 1), customer_id: initial?.customer_id ?? '',
    site_id: initial?.site_id ?? '', storage: initial?.storage ?? '', notes: initial?.notes ?? ''
  });
  const [photo, setPhoto] = useState<{ blob: Blob; name: string; url: string } | null>(null);
  const [dropPhoto, setDropPhoto] = useState(false);
  const [receipt, setReceipt] = useState(!initial);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url); }, [photo]);

  async function pick(file: File) {
    setErr(null);
    try { const p = await preparePhoto(file); setPhoto({ blob: p.blob, name: p.name, url: URL.createObjectURL(p.blob) }); setDropPhoto(false); }
    catch (e) { setErr(msg(e)); }
  }
  async function save() {
    setErr(null);
    const qty = Number(f.qty);
    if (f.label.trim().length < 2) { setErr('Bitte eine Bezeichnung angeben, z. B. «Haupteingang und Keller».'); return; }
    if (!Number.isInteger(qty) || qty < 1 || qty > 99) { setErr('Die Anzahl liegt zwischen 1 und 99.'); return; }
    setBusy(true);
    try {
      const row: Record<string, unknown> = {
        label: f.label.trim(), kind: f.kind, qty, customer_id: f.customer_id || null, site_id: f.site_id || null, storage: f.storage.trim(), notes: f.notes.trim()
      };
      if (photo) row.photo_path = await backend.upload(photo.blob, photo.name);
      else if (dropPhoto) row.photo_path = null;
      let k: KeyItem;
      if (initial) { await backend.update('key_items', initial.id, row); k = { ...initial, ...row } as KeyItem; }
      else k = await backend.insert<KeyItem>('key_items', row);
      onDone(k, initial ? `${fmtKey(k.no)} gespeichert.` : `${fmtKey(k.no)} erfasst. Schreiben Sie diese Nummer auf das Etikett.`, !initial && receipt && !!f.customer_id);
    } catch (e) { setErr(msg(e)); setBusy(false); }
  }
  const shownPhoto = photo?.url ?? null;
  return (
    <Modal title={initial ? `${fmtKey(initial.no)} bearbeiten` : 'Neuer Schlüssel'} onClose={onClose} wide footer={<>
      <span className="sp" />
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn pri" onClick={() => void save()} disabled={busy}>{busy ? 'Wird gespeichert …' : 'Speichern'}</button>
    </>}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="fl"><label htmlFor="ky-label">Bezeichnung *</label>
          <input id="ky-label" value={f.label} onChange={(e) => setF((o) => ({ ...o, label: e.target.value }))} maxLength={120}
            placeholder="z. B. Haupteingang, Keller und Technikraum" /></div>
        <div className="row2">
          <div className="fl"><label htmlFor="ky-kind">Art</label>
            <select id="ky-kind" value={f.kind} onChange={(e) => setF((o) => ({ ...o, kind: e.target.value as KeyKind }))}>
              {KINDS.map((k) => <option key={k} value={k}>{KIND[k]}</option>)}
            </select></div>
          <div className="fl"><label htmlFor="ky-qty">Anzahl (Stück)</label>
            <input id="ky-qty" type="number" inputMode="numeric" min={1} max={99} value={f.qty} onChange={(e) => setF((o) => ({ ...o, qty: e.target.value }))} /></div>
        </div>
        <ObjectPicker customers={customers} sites={sites} customer={f.customer_id} site={f.site_id} onChange={(c, s) => setF((o) => ({ ...o, customer_id: c, site_id: s }))} />
        <div className="fl"><label htmlFor="ky-storage">Aufbewahrung im Tresor</label>
          <input id="ky-storage" value={f.storage} onChange={(e) => setF((o) => ({ ...o, storage: e.target.value }))} maxLength={120} placeholder="z. B. Schlüsseltresor Büro, Fach 12" /></div>
        <div className="fl"><label htmlFor="ky-notes">Notiz</label>
          <textarea id="ky-notes" value={f.notes} onChange={(e) => setF((o) => ({ ...o, notes: e.target.value }))} rows={3} maxLength={2000}
            placeholder="z. B. öffnet Haupteingang und Velokeller, nicht den Estrich" /></div>
        <div className="fl"><span className="lbl">Foto (freiwillig)</span>
          <div className="dfphotos">
            {shownPhoto && <span className="dfthumb"><span className="dfimg"><img src={shownPhoto} alt="Neues Foto" /></span>
              <button type="button" className="dfx" onClick={() => setPhoto(null)} aria-label="Neues Foto entfernen"><Icon name="x" size={14} /></button></span>}
            {!shownPhoto && initial?.photo_path && !dropPhoto && <span className="dfthumb"><Thumb path={initial.photo_path} alt="Foto" />
              <button type="button" className="dfx" onClick={() => setDropPhoto(true)} aria-label="Foto entfernen"><Icon name="x" size={14} /></button></span>}
            {!shownPhoto && (!initial?.photo_path || dropPhoto) && <span className="dfadd"><FileButton accept="image/*" onFile={(x) => void pick(x)}><Icon name="plus" size={18} />Foto</FileButton></span>}
          </div></div>
        {!initial && (
          <label className="check kycheck"><input type="checkbox" checked={receipt} onChange={(e) => setReceipt(e.target.checked)} disabled={!f.customer_id} />
            Danach die Übernahme vom Kunden quittieren (mit Unterschrift)</label>
        )}
        <p className="muted small">Trick2 vergibt eine Nummer (S-1, S-2 …). Schreiben Sie nur diese Nummer auf das Etikett, nie die Adresse.</p>
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}

// ---------- Ansehen ----------
export function KeyDetail({ id, ver, edit, del, onClose, onChanged, onEdit, onHand, onReceipt }: {
  /** ver: zählt hoch, wenn ein anderes Fenster (Ausgeben, Bearbeiten …) etwas geändert hat → neu laden */
  id: string; ver: number; edit: boolean; del: boolean; onClose: () => void; onChanged: () => void;
  onEdit: (k: KeyItem) => void; onHand: (mode: HandMode, k: KeyItem) => void; onReceipt: (batch: string) => void;
}) {
  const me = useMe();
  const [tick, setTick] = useState(0);
  const rows = useRows<KeyItem>('key_items', { eq: { id } });
  const moves = useRows<KeyMove>('key_moves', { eq: { key_id: id }, order: ['created_at', 'desc'] });
  const loaded = useRef(false);
  useEffect(() => {
    if (!loaded.current) { loaded.current = true; return; }
    void rows.reload(); void moves.reload();
  }, [tick, ver]); // eslint-disable-line react-hooks/exhaustive-deps
  const [mode, setMode] = useState<'lost' | 'back' | 'found' | null>(null);
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { confirm, dialog } = useConfirm();
  const k = rows.rows?.[0];
  if (rows.err) return <Modal title="Schlüssel" onClose={onClose}><ErrorBox msg={rows.err} /></Modal>;
  if (!rows.rows) return <Modal title="Schlüssel" onClose={onClose}><Spinner /></Modal>;
  if (!k) return <Modal title="Schlüssel" onClose={onClose}><p>Diesen Schlüssel gibt es nicht (oder Sie haben keinen Zugriff).</p></Modal>;

  const now = Date.now();
  const mine = k.status === 'aus' && k.holder_id === me.profile.id;
  const late = overdue(k, now);
  const run = async (f: () => Promise<unknown>, m: string) => {
    setErr(null); setBusy(true);
    try { await f(); setTick((n) => n + 1); onChanged(); toast(m); setMode(null); setNote(''); return true; }
    catch (x) { setErr(msg(x)); return false; } finally { setBusy(false); }
  };
  async function submit() {
    if (mode === 'lost') {
      if (note.trim().length < 3) { setErr('Bitte kurz beschreiben, wann und wo der Schlüssel verloren ging.'); return; }
      await run(() => backend.rpc('key_lost', { p_id: k!.id, p_note: note.trim() }), `${fmtKey(k!.no)} als verloren gemeldet. Informieren Sie die Einsatzleitung und den Kunden.`);
    } else if (mode === 'back') await run(() => backend.rpc('key_back', { p_id: k!.id, p_note: note.trim() }), `${fmtKey(k!.no)} ist zurück im Tresor.`);
    else if (mode === 'found') await run(() => backend.rpc('key_found', { p_id: k!.id, p_note: note.trim() }), `${fmtKey(k!.no)} ist wieder im Tresor.`);
  }
  async function remove() {
    if (!await confirm(`${fmtKey(k!.no)} «${k!.label}» mit dem ganzen Verlauf löschen? Das lässt sich nicht rückgängig machen.`)) return;
    setErr(null);
    try { await backend.remove('key_items', k!.id); onChanged(); onClose(); toast(`${fmtKey(k!.no)} gelöscht.`); } catch (e) { setErr(msg(e)); }
  }
  const ms = moves.rows ?? [];
  const MODE_TEXT = {
    lost: ['Was ist passiert? *', 'z. B. am 12.12. im Bus Linie 31 verloren', 'Verloren melden', 'danger'],
    back: ['Notiz (freiwillig)', 'z. B. in Fach 12 gelegt', 'Zurück in den Tresor', 'pri'],
    found: ['Notiz (freiwillig)', 'z. B. vom Fundbüro abgeholt', 'Gefunden', 'pri']
  } as const;
  return (
    <Modal title={`${fmtKey(k.no)} · ${k.label}`} onClose={onClose} wide footer={<>
      {del && k.status !== 'aus' && <button className="btn danger" onClick={() => void remove()}>Löschen</button>}
      {edit && <button className="btn" onClick={() => onEdit(k)}>Bearbeiten</button>}
      <span className="sp" />
      {(edit || mine) && k.status !== 'verloren' && k.status !== 'kunde' && !mode && <button className="btn" onClick={() => setMode('lost')}>Verloren melden</button>}
      {edit && k.status === 'da' && <button className="btn" onClick={() => onHand('an', k)}>Dem Kunden zurückgeben</button>}
      {edit && k.status === 'kunde' && <button className="btn" onClick={() => onHand('vom', k)}>Vom Kunden übernehmen</button>}
      {edit && k.status === 'verloren' && !mode && <button className="btn pri" onClick={() => setMode('found')}>Gefunden</button>}
      {(edit || mine) && k.status === 'aus' && k.holder_id && <button className="btn" onClick={() => onHand('pass', k)}>Übergeben</button>}
      {(edit || mine) && k.status === 'aus' && !mode && <button className="btn pri" onClick={() => setMode('back')}>Zurück in den Tresor</button>}
      {edit && k.status === 'da' && <button className="btn pri" onClick={() => onHand('aus', k)}>Ausgeben</button>}
    </>}>
      <div className="dfhead">
        <span className={'pill ' + STATUS[k.status][1]}>{STATUS[k.status][0]}</span>
        {late && <span className="pill red">Überfällig</span>}
        {mine && <span className="pill blue">Bei mir</span>}
        <span className="pill">{KIND[k.kind]}{k.qty > 1 ? ` · ${k.qty} Stück` : ''}</span>
      </div>
      <dl className="rgfacts dffacts">
        <div><dt>Wo</dt><dd className={late ? 'kylate' : ''}>{whereText(k, now)}</dd></div>
        <div><dt>Objekt</dt><dd>{k.object_name || '–'}</dd></div>
        {k.storage && k.status !== 'da' && <div><dt>Aufbewahrung</dt><dd>{k.storage}</dd></div>}
        <div><dt>Inventur</dt><dd>{k.checked_at ? `${checkedText(k, now)} (${dtCH(k.checked_at)})` : checkedText(k, now)}</dd></div>
      </dl>
      {k.notes && <p className="dfdesc">{k.notes}</p>}
      {k.photo_path && <div className="dfphotos"><Thumb path={k.photo_path} alt={`Foto ${fmtKey(k.no)}`} /></div>}

      {mode && (
        <form className="wbvoid" onSubmit={(x) => { x.preventDefault(); void submit(); }}>
          <label htmlFor="ky-note">{MODE_TEXT[mode][0]}</label>
          <input id="ky-note" value={note} onChange={(x) => setNote(x.target.value)} maxLength={1000} placeholder={MODE_TEXT[mode][1]} autoFocus />
          {mode === 'lost' && <p className="muted small">Der Schlüssel steht danach als verloren in der Liste. Wird er gefunden, meldet ihn die Einsatzleitung zurück.</p>}
          <div className="row wrap"><span className="sp" />
            <button type="button" className="btn" onClick={() => { setMode(null); setNote(''); }}>Abbrechen</button>
            <button type="submit" className={'btn ' + MODE_TEXT[mode][3]} disabled={busy}>{MODE_TEXT[mode][2]}</button></div>
        </form>
      )}

      <h3 className="dfh">Verlauf</h3>
      {!moves.rows && <Spinner />}
      <ol className="dflog" aria-label="Verlauf">
        {ms.map((m) => (
          <li key={m.id} className={m.kind === 'verloren' ? 'kom' : ''}>
            <span className="muted small">{dtCH(m.created_at)}{m.person_name ? ` · ${m.person_name}` : ''}</span>
            <span><b>{moveText(m)}</b>{m.note && <>: {m.note}</>}{m.signer && <span className="muted small"> · unterschrieben von {m.signer}</span>}</span>
            {m.batch && RECEIPT_KINDS.includes(m.kind) && <button className="linkbtn small kyrec" onClick={() => onReceipt(m.batch!)}>Quittung (PDF)</button>}
          </li>
        ))}
      </ol>
      <ErrorBox msg={err} />
      {dialog}
    </Modal>
  );
}

// ---------- Ausgeben, übergeben, Kunde ----------
const HAND: Record<HandMode, { title: string; ok: string; status: KeyItem['status'][] }> = {
  aus: { title: 'Schlüssel ausgeben', ok: 'Ausgeben', status: ['da'] },
  pass: { title: 'Schlüssel übergeben', ok: 'Übergeben', status: ['aus'] },
  vom: { title: 'Schlüssel vom Kunden übernehmen', ok: 'Übernehmen', status: ['kunde', 'da'] },
  an: { title: 'Schlüssel dem Kunden zurückgeben', ok: 'Zurückgeben', status: ['da'] }
};

export function HandDialog({ mode, keys, start, people, edit, customers, onClose, onDone, onReceipt }: {
  mode: HandMode; keys: KeyItem[]; start: string[]; people: Employee[]; edit: boolean; customers: Customer[];
  onClose: () => void; onDone: () => void; onReceipt: (batch: string) => void;
}) {
  const me = useMe();
  const cfg = HAND[mode];
  const first = keys.find((k) => k.id === start[0]);
  const [object, setObject] = useState<string>(first ? first.customer_id ?? 'ohne' : '');
  const [sel, setSel] = useState<Set<string>>(new Set(start));
  const [toWho, setToWho] = useState<'person' | 'extern'>('person');
  const [to, setTo] = useState('');
  const [ext, setExt] = useState('');
  const [due, setDue] = useState('');
  const [note, setNote] = useState('');
  const [sig, setSig] = useState<Blob | null>(null);
  const [signer, setSigner] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ batch: string; text: string } | null>(null);
  const now = Date.now();

  const eligible = useMemo(() => keys.filter((k) => cfg.status.includes(k.status)
    && (mode !== 'pass' || edit || k.holder_id === me.profile.id) && (mode !== 'pass' || !!k.holder_id || edit)), [keys, cfg, mode, edit, me.profile.id]);
  const shown = eligible.filter((k) => sel.has(k.id) || !object || (object === 'ohne' ? !k.customer_id : k.customer_id === object));
  const groups = byObject(shown);
  const objects = customers.filter((c) => eligible.some((k) => k.customer_id === c.id));
  const chosen = eligible.filter((k) => sel.has(k.id));
  const team = holders(people).filter((p) => mode !== 'pass' || !chosen.some((k) => k.holder_id === p.id));
  const withSign = mode !== 'pass';
  const toggle = (id: string) => setSel((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  async function save() {
    setErr(null);
    if (!chosen.length) { setErr('Bitte mindestens einen Schlüssel wählen.'); return; }
    if ((mode === 'pass' || (mode === 'aus' && toWho === 'person')) && !to) { setErr('Bitte wählen, wer den Schlüssel erhält.'); return; }
    if (mode === 'aus' && toWho === 'extern' && ext.trim().length < 2) { setErr('Bitte Name und Firma der Person angeben, die den Schlüssel erhält.'); return; }
    if (sig && signer.trim().length < 2) { setErr('Bitte den Namen der Person angeben, die unterschreibt.'); return; }
    const dueIso = mode === 'aus' && due ? fromLocalInput(due) : null;
    if (dueIso && Date.parse(dueIso) < now) { setErr('Die Rückgabe liegt in der Vergangenheit.'); return; }
    setBusy(true);
    try {
      const sign = sig ? await backend.upload(sig, 'Unterschrift.jpg') : null;
      const ids = chosen.map((k) => k.id);
      let batch: string;
      if (mode === 'aus') batch = await backend.rpc<string>('key_out', { p_ids: ids, p_to: toWho === 'person' ? to : null, p_name: toWho === 'extern' ? ext.trim() : '', p_due: dueIso,
        p_note: note.trim(), p_sign: sign, p_signer: sign ? signer.trim() : '' });
      else if (mode === 'pass') batch = await backend.rpc<string>('key_pass', { p_ids: ids, p_to: to, p_note: note.trim() });
      else batch = await backend.rpc<string>('key_customer', { p_ids: ids, p_dir: mode, p_note: note.trim(), p_sign: sign, p_signer: sign ? signer.trim() : '' });
      const who = mode === 'aus' ? (toWho === 'person' ? people.find((p) => p.id === to)?.full_name ?? '' : ext.trim()) : mode === 'pass' ? people.find((p) => p.id === to)?.full_name ?? '' : '';
      const list = chosen.map((k) => fmtKey(k.no)).join(', ');
      const text = mode === 'aus' ? `${list} an ${who} ausgegeben.` : mode === 'pass' ? `${list} an ${who} übergeben.`
        : mode === 'vom' ? `${list} vom Kunden übernommen.` : `${list} dem Kunden zurückgegeben.`;
      onDone();
      setDone({ batch, text });
    } catch (e) { setErr(msg(e)); } finally { setBusy(false); }
  }

  if (done) return (
    <Modal title={cfg.title} onClose={onClose} footer={<>
      <span className="sp" />
      <button className="btn" onClick={() => onReceipt(done.batch)}><Icon d="M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6" size={18} />Quittung (PDF)</button>
      <button className="btn pri" onClick={onClose}>Fertig</button>
    </>}>
      <p className="kydone"><Icon name="check" size={20} /><b>{done.text}</b></p>
      <p className="muted small">Die Quittung finden Sie auch später im Verlauf jedes Schlüssels.</p>
    </Modal>
  );

  return (
    <Modal title={cfg.title} onClose={onClose} wide footer={<>
      <span className="muted small">{chosen.length} {chosen.length === 1 ? 'Schlüssel' : 'Schlüssel'} gewählt</span>
      <span className="sp" />
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn pri" onClick={() => void save()} disabled={busy || !chosen.length}>{busy ? 'Wird gespeichert …' : cfg.ok}</button>
    </>}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <fieldset className="kypick"><legend>Schlüssel</legend>
          {eligible.length > 0 && objects.length > 0 && (
            <div className="fl"><label htmlFor="kh-obj" className="sr">Objekt</label>
              <select id="kh-obj" value={object} onChange={(e) => setObject(e.target.value)}>
                <option value="">Alle Objekte</option>
                <option value="ohne">Ohne Objekt</option>
                {objects.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select></div>
          )}
          {!eligible.length && <p className="muted">{mode === 'pass' ? 'Sie haben zurzeit keine Schlüssel, die Sie übergeben können.' : mode === 'vom' ? 'Es gibt keine Schlüssel beim Kunden. Neue Schlüssel erfassen Sie mit «Neuer Schlüssel».' : 'Es liegen keine Schlüssel im Tresor.'}</p>}
          {groups.map((g) => (
            <div key={g.object} className="kygroup">
              <span className="muted small">{g.object || 'Ohne Objekt'}</span>
              {g.keys.map((k) => (
                <label key={k.id} className="check"><input type="checkbox" checked={sel.has(k.id)} onChange={() => toggle(k.id)} />
                  <b>{fmtKey(k.no)}</b> {k.label}{k.qty > 1 ? ` (${k.qty} Stück)` : ''}{mode === 'pass' && k.holder_name ? <span className="muted small"> · bei {k.holder_name}</span> : null}</label>
              ))}
            </div>
          ))}
        </fieldset>

        {mode === 'aus' && (
          <div className="fl"><span className="lbl" id="kh-who-l">An wen?</span>
            <div className="seg" role="radiogroup" aria-labelledby="kh-who-l">
              <button type="button" role="radio" aria-checked={toWho === 'person'} className={toWho === 'person' ? 'on' : ''} onClick={() => setToWho('person')}>Mitarbeitende</button>
              <button type="button" role="radio" aria-checked={toWho === 'extern'} className={toWho === 'extern' ? 'on' : ''} onClick={() => setToWho('extern')}>Externe Person</button>
            </div></div>
        )}
        {(mode === 'pass' || (mode === 'aus' && toWho === 'person')) && (
          <div className="fl"><label htmlFor="kh-to">{mode === 'pass' ? 'Übergeben an *' : 'Ausgeben an *'}</label>
            <select id="kh-to" value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">Bitte wählen</option>
              {team.map((p) => <option key={p.id} value={p.id}>{p.full_name}{p.id === me.profile.id ? ' (ich)' : ''}</option>)}
            </select>
            {!team.length && <span className="muted small">Niemand hat Zugriff auf die Schlüssel. Vergeben Sie das Recht unter Verwaltung → Team.</span>}</div>
        )}
        {mode === 'aus' && toWho === 'extern' && (
          <div className="fl"><label htmlFor="kh-ext">Name und Firma *</label>
            <input id="kh-ext" value={ext} onChange={(e) => setExt(e.target.value)} maxLength={160} placeholder="z. B. Elektro Meier AG, Herr Kunz" /></div>
        )}
        {mode === 'aus' && (
          <div className="fl"><label htmlFor="kh-due">Zurück bis</label>
            <div className="row wrap kydue">
              {duePresets(now).map(([l, iso]) => (
                <button key={l} type="button" className={'btn sm' + (due === localInput(Date.parse(iso)) ? ' on' : '')} onClick={() => setDue(localInput(Date.parse(iso)))}>{l}</button>
              ))}
              <input id="kh-due" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} min={localInput(now)} />
              {due && <button type="button" className="linkbtn small" onClick={() => setDue('')}>Ohne Datum</button>}
            </div></div>
        )}
        <div className="fl"><label htmlFor="kh-note">Notiz</label>
          <input id="kh-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000}
            placeholder={mode === 'pass' ? 'z. B. Schichtwechsel 22 Uhr' : mode === 'aus' ? 'z. B. für den Unterhalt Liftanlage' : 'z. B. Vertrag beendet'} /></div>
        {withSign && (
          <div className="fl kysign"><span className="lbl">Unterschrift (freiwillig, für die Quittung)</span>
            <SignaturePad label={mode === 'vom' || mode === 'an' ? 'Unterschrift Kunde' : 'Unterschrift Empfänger'} onChange={(b) => {
              setSig(b);
              // Name vorschlagen: wer den Schlüssel erhält
              if (b && !signer.trim() && mode === 'aus') setSigner(toWho === 'extern' ? ext.trim() : people.find((p) => p.id === to)?.full_name ?? '');
            }} />
            {sig && <><label htmlFor="kh-signer" className="sr">Name der Person, die unterschreibt</label>
              <input id="kh-signer" value={signer} onChange={(e) => setSigner(e.target.value)} maxLength={120} placeholder="Name der Person, die unterschreibt" /></>}
          </div>
        )}
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}

// ---------- Inventur ----------
export function InventoryDialog({ keys, onClose, onDone }: { keys: KeyItem[]; onClose: () => void; onDone: (m: string) => void }) {
  const inSafe = keys.filter((k) => k.status === 'da');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const now = Date.now();
  const toggle = (id: string) => setSel((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  async function save() {
    setErr(null);
    if (!sel.size) { setErr('Bitte die Schlüssel ankreuzen, die im Tresor liegen.'); return; }
    setBusy(true);
    try {
      const n = await backend.rpc<number>('key_check', { p_ids: [...sel] });
      const miss = inSafe.length - sel.size;
      onDone(`${n} ${n === 1 ? 'Schlüssel' : 'Schlüssel'} als vorhanden bestätigt.${miss ? ` ${miss} nicht gefunden: Bitte suchen oder als verloren melden.` : ''}`);
    } catch (e) { setErr(msg(e)); setBusy(false); }
  }
  return (
    <Modal title="Inventur" onClose={onClose} wide footer={<>
      <span className="muted small">{sel.size} von {inSafe.length} vorhanden</span>
      <span className="sp" />
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn pri" onClick={() => void save()} disabled={busy || !sel.size}>{busy ? 'Wird gespeichert …' : 'Inventur abschliessen'}</button>
    </>}>
      <p className="muted small">Kreuzen Sie jeden Schlüssel an, der im Tresor liegt. Ausgegebene Schlüssel zählen nicht dazu.</p>
      <div className="row wrap"><button className="btn sm" onClick={() => setSel(new Set(inSafe.map((k) => k.id)))}>Alle ankreuzen</button>
        {sel.size > 0 && <button className="linkbtn small" onClick={() => setSel(new Set())}>Keine</button>}</div>
      {!inSafe.length && <p>Im Tresor liegen zurzeit keine Schlüssel.</p>}
      {byObject(inSafe).map((g) => (
        <fieldset key={g.object} className="kypick"><legend>{g.object || 'Ohne Objekt'}</legend>
          {g.keys.map((k) => (
            <label key={k.id} className="check"><input type="checkbox" checked={sel.has(k.id)} onChange={() => toggle(k.id)} />
              <b>{fmtKey(k.no)}</b> {k.label}{k.qty > 1 ? ` (${k.qty} Stück)` : ''}<span className="muted small"> · {k.storage || 'ohne Fach'} · {checkedText(k, now)}</span></label>
          ))}
        </fieldset>
      ))}
      <ErrorBox msg={err} />
    </Modal>
  );
}

