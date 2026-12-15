// Dialoge der Kontrollrundgänge: Kontrollpunkt, Rundgang (Punkte in Reihenfolge), Ergebnis nach dem Scan (in Ordnung oder Mangel
// mit Foto) und eine Begründung (manuell bestätigen, abbrechen). Die Regeln prüft die Datenbank (0036_rundgaenge.sql).
import { useEffect, useMemo, useState } from 'react';
import { Icon } from '../../components/Icon';
import { FileButton, useConfirm } from '../../components/kit';
import { ErrorBox, Modal, Toggle, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { Checkpoint, CheckpointCode, Customer, PatrolRoute, PatrolScan, ScanReply } from '../../lib/data';
import { openFile, preparePhoto } from '../../lib/files';
import { fmtCode, hm } from './rundgaenge';

const msg = (e: unknown) => (e as Error).message;

// ---------- Kontrollpunkt ----------
export function CheckpointDialog({ initial, customers, code, del, onClose, onDone, onLabel }: {
  initial?: Checkpoint; customers: Customer[]; code?: string; del: boolean; onClose: () => void; onDone: (msg: string) => void; onLabel?: (c: Checkpoint) => void;
}) {
  const [f, setF] = useState({ name: initial?.name ?? '', place: initial?.place ?? '', task: initial?.task ?? '', customer_id: initial?.customer_id ?? '', active: initial?.active ?? true });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cur, setCur] = useState(code);
  const { confirm, dialog } = useConfirm();
  const set = (k: 'name' | 'place' | 'task' | 'customer_id') => (e: { target: { value: string } }) => setF((o) => ({ ...o, [k]: e.target.value }));

  async function save() {
    setErr(null);
    if (f.name.trim().length < 2) { setErr('Bitte den Namen des Kontrollpunkts angeben (mindestens 2 Zeichen).'); return; }
    setBusy(true);
    try {
      const row = { name: f.name.trim(), place: f.place.trim(), task: f.task.trim(), customer_id: f.customer_id || null, active: f.active };
      if (initial) await backend.update('checkpoints', initial.id, row);
      else await backend.insert('checkpoints', row);
      onDone(initial ? 'Kontrollpunkt gespeichert.' : `Kontrollpunkt «${row.name}» angelegt. Drucken Sie jetzt das Etikett mit dem QR-Code.`);
    } catch (e) { setErr(msg(e)); setBusy(false); }
  }
  async function newCode() {
    if (!initial || !(await confirm(`Neuen Code für «${initial.name}» erstellen? Das bisherige Etikett gilt danach nicht mehr und muss ersetzt werden.`, 'Neuen Code erstellen'))) return;
    try { setCur(await backend.rpc<string>('checkpoint_new_code', { p_id: initial.id })); toast('Neuer Code erstellt. Bitte das Etikett neu drucken.'); }
    catch (e) { setErr(msg(e)); }
  }
  async function remove() {
    if (!initial || !(await confirm(`Kontrollpunkt «${initial.name}» löschen? Er verschwindet aus allen Rundgängen. Bisherige Protokolle behalten den Namen. Tipp: «Aktiv» ausschalten blendet ihn nur aus.`))) return;
    try { await backend.remove('checkpoints', initial.id); onDone('Kontrollpunkt gelöscht.'); } catch (e) { setErr(msg(e)); }
  }

  return (
    <Modal title={initial ? 'Kontrollpunkt' : 'Neuer Kontrollpunkt'} onClose={onClose} footer={<>
      {initial && del && <button className="btn danger" onClick={() => void remove()}>Löschen</button>}
      <span className="sp" />
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn pri" onClick={() => void save()} disabled={busy}>Speichern</button>
    </>}>
      <form id="cp" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="fl"><label htmlFor="cp-name">Name *</label>
          <input id="cp-name" value={f.name} onChange={set('name')} placeholder="z. B. Haupteingang Ost" maxLength={120} /></div>
        <div className="row2">
          <div className="fl"><label htmlFor="cp-place">Ort (wo das Etikett hängt)</label>
            <input id="cp-place" value={f.place} onChange={set('place')} placeholder="z. B. Türrahmen innen, 1. OG" maxLength={200} /></div>
          <div className="fl"><label htmlFor="cp-cust">Kunde</label>
            <select id="cp-cust" value={f.customer_id} onChange={set('customer_id')}>
              <option value="">Ohne Kunde</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></div>
        </div>
        <div className="fl"><label htmlFor="cp-task">Was ist zu prüfen?</label>
          <textarea id="cp-task" value={f.task} onChange={set('task')} rows={3} placeholder="z. B. Türe verschlossen, Licht aus, Fenster zu" maxLength={1000} /></div>
        <div className="swrow"><span>Aktiv (kommt in neue Rundgänge)</span><Toggle on={f.active} onChange={(v) => setF((o) => ({ ...o, active: v }))} label="Aktiv (kommt in neue Rundgänge)" /></div>
      </form>
      {initial && cur && (
        <div className="cpcode">
          <span className="muted small">Code auf dem Etikett</span>
          <b id="cp-code">{fmtCode(cur)}</b>
          <div className="row wrap">
            {onLabel && <button className="btn" onClick={() => onLabel(initial)}><Icon d={QR_ICON} size={18} />Etikett (PDF)</button>}
            <button className="btn" onClick={() => void newCode()}><Icon name="refresh" size={18} />Neuer Code</button>
          </div>
          <p className="muted small">Ist ein Etikett beschädigt oder abfotografiert worden, erstellen Sie einen neuen Code. Der alte gilt sofort nicht mehr.</p>
        </div>
      )}
      <ErrorBox msg={err} />
      {dialog}
    </Modal>
  );
}

export const QR_ICON = 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2.5v2.5H14zM17.5 17.5H20V20h-2.5zM14 18.5h2M18.5 14H20';

// ---------- Rundgang ----------
export function RouteDialog({ initial, customers, points, del, onClose, onDone }: {
  initial?: PatrolRoute; customers: Customer[]; points: Checkpoint[]; del: boolean; onClose: () => void; onDone: (msg: string) => void;
}) {
  const [f, setF] = useState({
    name: initial?.name ?? '', customer_id: initial?.customer_id ?? '', notes: initial?.notes ?? '', minutes: initial?.minutes ? String(initial.minutes) : '',
    in_order: initial?.in_order ?? false, active: initial?.active ?? true
  });
  const [list, setList] = useState<string[]>(initial?.points ?? []);
  const [add, setAdd] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { confirm, dialog } = useConfirm();
  const byId = useMemo(() => new Map(points.map((p) => [p.id, p])), [points]);
  // zur Auswahl: aktive Punkte, die noch fehlen; die des gewählten Kunden zuerst
  const free = points.filter((p) => p.active && !list.includes(p.id))
    .sort((a, b) => Number(b.customer_id === f.customer_id && !!f.customer_id) - Number(a.customer_id === f.customer_id && !!f.customer_id) || a.name.localeCompare(b.name, 'de'));
  const ofCustomer = f.customer_id ? free.filter((p) => p.customer_id === f.customer_id) : [];
  const move = (i: number, d: -1 | 1) => setList((l) => { const n = [...l]; [n[i], n[i + d]] = [n[i + d], n[i]]; return n; });

  async function save() {
    setErr(null);
    const min = f.minutes.trim() ? Number(f.minutes) : null;
    if (f.name.trim().length < 2) { setErr('Bitte den Namen des Rundgangs angeben (mindestens 2 Zeichen).'); return; }
    if (!list.length) { setErr('Bitte mindestens einen Kontrollpunkt hinzufügen.'); return; }
    if (min !== null && (!Number.isInteger(min) || min < 1 || min > 1440)) { setErr('Sollzeit in ganzen Minuten (1 bis 1440).'); return; }
    setBusy(true);
    try {
      const row = { name: f.name.trim(), customer_id: f.customer_id || null, notes: f.notes.trim(), minutes: min, in_order: f.in_order, active: f.active, points: list };
      if (initial) await backend.update('patrol_routes', initial.id, row);
      else await backend.insert('patrol_routes', row);
      onDone(initial ? 'Rundgang gespeichert.' : `Rundgang «${row.name}» angelegt.`);
    } catch (e) { setErr(msg(e)); setBusy(false); }
  }
  async function remove() {
    if (!initial || !(await confirm(`Rundgang «${initial.name}» löschen? Die bisherigen Protokolle bleiben erhalten.`))) return;
    try { await backend.remove('patrol_routes', initial.id); onDone('Rundgang gelöscht.'); } catch (e) { setErr(msg(e)); }
  }

  return (
    <Modal title={initial ? 'Rundgang' : 'Neuer Rundgang'} onClose={onClose} wide footer={<>
      {initial && del && <button className="btn danger" onClick={() => void remove()}>Löschen</button>}
      <span className="sp" />
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn pri" onClick={() => void save()} disabled={busy}>Speichern</button>
    </>}>
      <form id="rt" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="fl"><label htmlFor="rt-name">Name *</label>
          <input id="rt-name" value={f.name} onChange={(e) => setF((o) => ({ ...o, name: e.target.value }))} placeholder="z. B. Nachtrunde Einkaufszentrum" maxLength={120} /></div>
        <div className="row2">
          <div className="fl"><label htmlFor="rt-cust">Kunde</label>
            <select id="rt-cust" value={f.customer_id} onChange={(e) => setF((o) => ({ ...o, customer_id: e.target.value }))}>
              <option value="">Ohne Kunde</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></div>
          <div className="fl"><label htmlFor="rt-min">Sollzeit (Minuten)</label>
            <input id="rt-min" inputMode="numeric" value={f.minutes} onChange={(e) => setF((o) => ({ ...o, minutes: e.target.value.replace(/\D/g, '') }))} placeholder="z. B. 45" /></div>
        </div>
        <div className="fl"><label htmlFor="rt-notes">Hinweise für den Rundgang</label>
          <textarea id="rt-notes" rows={2} value={f.notes} onChange={(e) => setF((o) => ({ ...o, notes: e.target.value }))} maxLength={1000} placeholder="z. B. Schlüssel im Tresor Nr. 3" /></div>
        <div className="swrow"><span>Reihenfolge einhalten (Punkte nur der Reihe nach scannen)</span><Toggle on={f.in_order} onChange={(v) => setF((o) => ({ ...o, in_order: v }))} label="Reihenfolge einhalten (Punkte nur der Reihe nach scannen)" /></div>
        <div className="swrow"><span>Aktiv (kann gestartet werden)</span><Toggle on={f.active} onChange={(v) => setF((o) => ({ ...o, active: v }))} label="Aktiv (kann gestartet werden)" /></div>
      </form>
      <h3 className="rth">Kontrollpunkte ({list.length})</h3>
      {list.length === 0 && <p className="muted small">Noch keine Kontrollpunkte. Fügen Sie sie in der Reihenfolge des Rundgangs hinzu.</p>}
      <ol className="rtlist" aria-label="Kontrollpunkte des Rundgangs">
        {list.map((id, i) => {
          const p = byId.get(id);
          return (
            <li key={id}>
              <span className="ptn">{i + 1}</span>
              <span className="lmain"><b>{p?.name ?? 'Gelöschter Punkt'}</b>{p?.place && <span className="muted small">{p.place}</span>}{p && !p.active && <span className="pill">nicht aktiv</span>}</span>
              <button className="iconbtn" aria-label={`${p?.name ?? 'Punkt'} nach oben`} disabled={i === 0} onClick={() => move(i, -1)}><Icon name="up" size={16} /></button>
              <button className="iconbtn" aria-label={`${p?.name ?? 'Punkt'} nach unten`} disabled={i === list.length - 1} onClick={() => move(i, 1)}><span className="flip"><Icon name="up" size={16} /></span></button>
              <button className="iconbtn" aria-label={`${p?.name ?? 'Punkt'} entfernen`} onClick={() => setList((l) => l.filter((x) => x !== id))}><Icon name="x" size={16} /></button>
            </li>
          );
        })}
      </ol>
      <div className="row wrap rtadd">
        <label className="sr" htmlFor="rt-add">Kontrollpunkt hinzufügen</label>
        <select id="rt-add" value={add} onChange={(e) => { if (e.target.value) setList((l) => [...l, e.target.value]); setAdd(''); }} disabled={!free.length}>
          <option value="">{free.length ? '+ Kontrollpunkt hinzufügen' : 'Alle aktiven Kontrollpunkte sind im Rundgang'}</option>
          {free.map((p) => <option key={p.id} value={p.id}>{p.name}{p.place ? ` (${p.place})` : ''}</option>)}
        </select>
        {ofCustomer.length > 1 && <button className="btn" onClick={() => setList((l) => [...l, ...ofCustomer.map((p) => p.id)])}>Alle {ofCustomer.length} Punkte dieses Kunden</button>}
      </div>
      <ErrorBox msg={err} />
      {dialog}
    </Modal>
  );
}

// ---------- Ergebnis nach dem Scan ----------
/** Nach dem Scan: bestätigt den Punkt; wahlweise Mangel oder Bemerkung mit Foto. Auch für einen schon erfassten Punkt (scan). */
export function ScanDialog({ reply, scan, editable, onClose, onSaved }: {
  reply?: ScanReply; scan?: PatrolScan; editable: boolean; onClose: () => void; onSaved: () => void;
}) {
  const id = reply?.scan ?? scan!.id;
  const [open, setOpen] = useState(!!scan && (scan.result === 'mangel' || !!scan.note));
  const [result, setResult] = useState<'ok' | 'mangel'>(scan?.result ?? 'ok');
  const [note, setNote] = useState(scan?.note ?? '');
  const [photo, setPhoto] = useState<string | null>(scan?.photo_path ?? null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const name = reply?.name ?? scan!.cp_name;
  const at = reply?.at ?? scan!.scanned_at;

  async function addPhoto(file: File) {
    setBusy(true); setErr(null);
    try { const img = await preparePhoto(file); setPhoto(await backend.upload(img.blob, img.name)); }
    catch (e) { setErr(msg(e)); } finally { setBusy(false); }
  }
  async function save() {
    setErr(null);
    if (result === 'mangel' && note.trim().length < 3) { setErr('Bitte den Mangel kurz beschreiben.'); return; }
    setBusy(true);
    try {
      await backend.rpc('patrol_scan_set', { p_scan: id, p_result: result, p_note: note.trim(), p_photo: photo });
      toast(result === 'mangel' ? `Mangel bei «${name}» festgehalten.` : 'Bemerkung gespeichert.');
      onSaved();
    } catch (e) { setErr(msg(e)); setBusy(false); }
  }

  return (
    <Modal title={reply ? (reply.again ? 'Schon erfasst' : 'Kontrollpunkt erfasst') : name} onClose={onClose} footer={open && editable ? <>
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn pri" onClick={() => void save()} disabled={busy}>Speichern</button>
    </> : <button className="btn pri wide" onClick={onClose} autoFocus>{reply ? 'Weiter' : 'Schliessen'}</button>}>
      <div className={'scanok' + (reply?.again ? ' again' : '')} id="scan-ok">
        <span className="scanic" aria-hidden="true"><Icon name="check" size={26} /></span>
        <div>
          <b>{name}</b>
          <span className="muted small">{reply?.again ? `Bereits um ${hm(at)} Uhr erfasst` : `Erfasst um ${hm(at)} Uhr`}{reply ? ` · ${reply.done} von ${reply.total}` : ''}</span>
        </div>
      </div>
      {reply?.task && <div className="ptask"><span className="muted small">Zu prüfen</span><p>{reply.task}</p></div>}
      {editable && !open && <button className="linkbtn" onClick={() => { setOpen(true); }}>Mangel oder Bemerkung erfassen</button>}
      {editable && open && (
        <div className="form scanform">
          <div className="seg" role="radiogroup" aria-label="Ergebnis">
            <button role="radio" aria-checked={result === 'ok'} className={result === 'ok' ? 'on' : ''} onClick={() => setResult('ok')}>In Ordnung</button>
            <button role="radio" aria-checked={result === 'mangel'} className={result === 'mangel' ? 'on bad' : ''} onClick={() => setResult('mangel')}>Mangel</button>
          </div>
          <div className="fl"><label htmlFor="scan-note">{result === 'mangel' ? 'Was ist nicht in Ordnung? *' : 'Bemerkung'}</label>
            <textarea id="scan-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000}
              placeholder={result === 'mangel' ? 'z. B. Fenster im UG offen, geschlossen' : ''} /></div>
          <div className="row wrap">
            <FileButton accept="image/*" capture="environment" onFile={(f) => void addPhoto(f)} disabled={busy}><Icon name="camera" size={18} />{photo ? 'Anderes Foto' : 'Foto'}</FileButton>
            {photo && <button className="btn" onClick={() => void openFile(photo, 'Foto.jpg')}>Foto ansehen</button>}
            {photo && <button className="linkbtn" onClick={() => setPhoto(null)}>Foto entfernen</button>}
          </div>
        </div>
      )}
      {!editable && scan && (scan.note || scan.photo_path) && (
        <div className="ptask">
          {scan.note && <p>{scan.note}</p>}
          {scan.photo_path && <button className="btn" onClick={() => void openFile(scan.photo_path!, 'Foto.jpg')}>Foto ansehen</button>}
        </div>
      )}
      <ErrorBox msg={err} />
    </Modal>
  );
}

// ---------- Begründung ----------
export function ReasonDialog({ title, text, label, ok, need, danger, onClose, onOk }: {
  title: string; text: string; label: string; ok: string; need: boolean; danger?: boolean; onClose: () => void; onOk: (reason: string) => Promise<void>;
}) {
  const [v, setV] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function go() {
    if (need && v.trim().length < 3) { setErr('Bitte kurz begründen (mindestens 3 Zeichen).'); return; }
    setBusy(true); setErr(null);
    try { await onOk(v.trim()); } catch (e) { setErr(msg(e)); setBusy(false); }
  }
  return (
    <Modal title={title} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Zurück</button>
      <button className={'btn ' + (danger ? 'danger' : 'pri')} onClick={() => void go()} disabled={busy}>{ok}</button>
    </>}>
      <p>{text}</p>
      <div className="form">
        <div className="fl"><label htmlFor="rs-text">{label}</label>
          <textarea id="rs-text" rows={3} value={v} onChange={(e) => setV(e.target.value)} maxLength={need ? 500 : 2000} /></div>
      </div>
      <ErrorBox msg={err} />
    </Modal>
  );
}

/** Codes der Kontrollpunkte (nur mit «bearbeiten» lesbar) */
export function useCodes(enabled: boolean, tick: number) {
  const [codes, setCodes] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    if (!enabled) return;
    backend.list<CheckpointCode>('checkpoint_codes').then((l) => setCodes(new Map(l.map((c) => [c.checkpoint_id, c.code])))).catch(() => setCodes(new Map()));
  }, [enabled, tick]);
  return codes;
}
