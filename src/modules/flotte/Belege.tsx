// Tankbelege und Quittungen: Mitarbeitende fotografieren den Beleg und erfassen Datum und Kilometerstand.
// Jede Person sieht ihre eigenen Belege. Admins und Personen mit dem Recht «Alle Fahrzeugbelege sehen» sehen die Belege aller
// (Regeln in supabase/migrations/0009_fahrzeug_belege.sql). Die Bilder liegen im persönlichen Ordner der Person.
import { useEffect, useMemo, useState } from 'react';
import { useMe } from '../../auth/AuthContext';
import { Icon } from '../../components/Icon';
import { FileButton, useConfirm } from '../../components/kit';
import { ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { ReceiptKind, Vehicle, VehicleReceipt } from '../../lib/data';
import { isImagePath, openFile, prepareDocument } from '../../lib/files';
import { chf, dateCH, intCH } from '../../lib/format';
import { useFileUrl, usePeople, useRows } from '../../lib/hooks';
import { canPerson, seesOthers } from '../../lib/modules';
import { today } from '../shared';

export const RECEIPT_KIND: Record<ReceiptKind, string> = { tankkarte: 'Tankkarte', tanken: 'Getankt, selbst bezahlt', quittung: 'Andere Quittung' };
const KIND_HINT: Record<ReceiptKind, string> = {
  tankkarte: 'Mit der Tankkarte der Firma bezahlt.',
  tanken: 'Bar oder mit eigener Karte bezahlt.',
  quittung: 'z. B. Parkieren, Waschen, Laden, Vignette.'
};
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

/** Sieht die angemeldete Person neben den eigenen auch Belege anderer? (Admin, «Fahrzeuge: Alle» oder ausgewählte Personen) */
export function useSeesAll() {
  return seesOthers(useMe(), 'fahrzeuge');
}
/** Darf die Person diesen Beleg ändern? (eigener Beleg oder «bearbeiten» für diese Person) */
function useCanChange() {
  const me = useMe();
  return (r: VehicleReceipt) => r.profile_id === me.profile.id || canPerson(me, 'fahrzeuge', r.profile_id, 'bearbeiten');
}
/** Darf die Person diesen Beleg löschen? (eigener Beleg oder «löschen» für diese Person) */
function useCanRemove() {
  const me = useMe();
  return (r: VehicleReceipt) => r.profile_id === me.profile.id || canPerson(me, 'fahrzeuge', r.profile_id, 'loeschen');
}

/** Vorschaubild; ein Klick öffnet den Beleg in voller Grösse */
function Thumb({ r }: { r: VehicleReceipt }) {
  const img = isImagePath(r.file_path);
  const url = useFileUrl(img ? r.file_path : null);
  return (
    <button type="button" className="rthumb" aria-label={`Beleg vom ${dateCH(r.date)} öffnen`}
      onClick={() => void openFile(r.file_path, r.file_name ?? undefined).catch((e) => toast((e as Error).message, true))}>
      {url ? <img src={url} alt="" /> : <span>{img ? '…' : 'PDF'}</span>}
    </button>
  );
}

/** Liste der Belege: auf der Fahrzeugseite die Belege dieses Fahrzeugs, in der Übersicht alle mit Filtern */
export function ReceiptList({ vehicleId, ver, onAdd, onEdit }: { vehicleId?: string; ver: number; onAdd?: () => void; onEdit: (r: VehicleReceipt) => void }) {
  const all = useSeesAll();
  const canChange = useCanChange();
  const me = useMe();
  const list = useRows<VehicleReceipt>('vehicle_receipts', vehicleId ? { eq: { vehicle_id: vehicleId }, order: ['date', 'desc'] } : { order: ['date', 'desc'] });
  useEffect(() => { if (ver) void list.reload(); }, [ver]); // eslint-disable-line react-hooks/exhaustive-deps
  const { name } = usePeople();
  const [month, setMonth] = useState('');
  const [who, setWho] = useState('');
  const [plate, setPlate] = useState('');
  const rows = list.rows ?? [];
  const months = useMemo(() => [...new Set(rows.map((r) => r.date.slice(0, 7)))].sort().reverse(), [rows]);
  const people = useMemo(() => [...new Set(rows.map((r) => r.profile_id ?? ''))].filter(Boolean).sort((a, b) => name(a).localeCompare(name(b), 'de')), [rows, name]);
  const plates = useMemo(() => [...new Set(rows.map((r) => r.plate))].filter(Boolean).sort(), [rows]);
  const shown = rows.filter((r) => (!month || r.date.startsWith(month)) && (!who || r.profile_id === who) && (!plate || r.plate === plate));
  const total = shown.reduce((s, r) => s + Number(r.amount ?? 0), 0);
  const own = shown.filter((r) => r.kind === 'tanken').reduce((s, r) => s + Number(r.amount ?? 0), 0);
  const title = vehicleId ? 'Tankbelege & Quittungen' : all ? 'Belege aller Mitarbeitenden' : 'Meine Belege';

  return (
    <section className="card" aria-label={title}>
      <div className="sechead"><h2>{title}</h2>
        {onAdd && <button className="btn sm pri" onClick={onAdd}><Icon name="camera" size={16} />Beleg hochladen</button>}
      </div>
      {!vehicleId && rows.length > 0 && (
        <div className="rfilter">
          <label className="sr" htmlFor="rf-m">Monat</label>
          <select id="rf-m" value={month} onChange={(e) => setMonth(e.target.value)}><option value="">Alle Monate</option>{months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}</select>
          {all && people.length > 1 && <><label className="sr" htmlFor="rf-p">Person</label>
            <select id="rf-p" value={who} onChange={(e) => setWho(e.target.value)}><option value="">Alle Personen</option>{people.map((p) => <option key={p} value={p}>{name(p)}</option>)}</select></>}
          {plates.length > 1 && <><label className="sr" htmlFor="rf-v">Fahrzeug</label>
            <select id="rf-v" value={plate} onChange={(e) => setPlate(e.target.value)}><option value="">Alle Fahrzeuge</option>{plates.map((p) => <option key={p} value={p}>{p}</option>)}</select></>}
        </div>
      )}
      <ErrorBox msg={list.err} />
      {!list.rows && !list.err && <Spinner />}
      {list.rows && !rows.length && (
        <p className="muted">{vehicleId ? 'Noch keine Belege für dieses Fahrzeug.' : 'Noch keine Belege.'} Tankkarten-Belege und Quittungen fotografieren, Datum und Kilometerstand eintragen{all ? '' : '. Sie sehen hier nur Ihre eigenen Belege'}.</p>
      )}
      {shown.length > 0 && (
        <p className="muted small rsum" role="status">{shown.length === 1 ? '1 Beleg' : `${shown.length} Belege`}{total > 0 ? ` · Total ${chf(total)}` : ''}{own > 0 ? ` · davon selbst bezahlt ${chf(own)}` : ''}</p>
      )}
      <div className="moves">
        {shown.map((r) => (
          <div key={r.id} className="move rrec">
            <Thumb r={r} />
            <span className="lmain">
              <span><b>{RECEIPT_KIND[r.kind]}</b> · {dateCH(r.date)} · {intCH(r.km)} km</span>
              <span className="muted small">{[!vehicleId && (r.plate + (r.vehicle_id ? '' : ' (Fahrzeug gelöscht)')), (all || r.profile_id !== me.profile.id) && name(r.profile_id), r.note].filter(Boolean).join(' · ')}</span>
            </span>
            {r.amount != null && <span className="ramt">{chf(Number(r.amount))}</span>}
            {canChange(r) && <button className="btn sm" aria-label={`Beleg vom ${dateCH(r.date)} ändern`} onClick={() => onEdit(r)}>Ändern</button>}
          </div>
        ))}
        {rows.length > 0 && !shown.length && <p className="muted">Keine Belege für diese Auswahl.</p>}
      </div>
    </section>
  );
}

/** Beleg hochladen (Foto oder PDF) oder ändern; ein neuer Beleg erhöht den Kilometerstand des Fahrzeugs */
export function ReceiptDialog({ vehicles, vehicleId, initial, onClose, onDone }: {
  vehicles: Vehicle[]; vehicleId?: string; initial?: VehicleReceipt; onClose: () => void; onDone: (msg: string) => void;
}) {
  const me = useMe();
  const canRemove = useCanRemove();
  const mineV = vehicles.find((v) => v.driver_id === me.profile.id);
  const [f, setF] = useState({
    vehicle_id: initial?.vehicle_id ?? vehicleId ?? mineV?.id ?? (vehicles.length === 1 ? vehicles[0].id : ''),
    kind: (initial?.kind ?? 'tankkarte') as ReceiptKind, date: initial?.date ?? today(),
    km: initial ? String(initial.km) : '', amount: initial?.amount != null ? String(initial.amount) : '', note: initial?.note ?? ''
  });
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [warned, setWarned] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { confirm, dialog } = useConfirm();
  useEffect(() => {
    if (!file || !file.type.startsWith('image/')) { setPreview(null); return; }
    const u = URL.createObjectURL(file); setPreview(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  const v = vehicles.find((x) => x.id === f.vehicle_id);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((o) => ({ ...o, [k]: e.target.value }));

  function pick(x: File) {
    setErr(null);
    if (!x.type.startsWith('image/') && x.type !== 'application/pdf' && !/\.(pdf|jpe?g|png|webp|heic|heif)$/i.test(x.name)) { setErr('Bitte ein Foto (JPG, PNG) oder ein PDF wählen.'); return; }
    if (x.size > 10e6) { setErr('Die Datei ist grösser als 10 MB.'); return; }
    setFile(x);
  }

  async function save() {
    setErr(null);
    const km = Number(f.km.replace(/['’\s]/g, ''));
    const amount = f.amount.trim() ? Number(f.amount.replace(/fr\.?|chf|['’\s]/gi, '').replace(',', '.')) : null;
    if (!f.vehicle_id) { setErr('Bitte das Fahrzeug wählen.'); return; }
    if (!f.date || f.date > today() || f.date < '2000-01-01') { setErr('Bitte das Datum prüfen (nicht in der Zukunft).'); return; }
    if (!f.km.trim() || !Number.isInteger(km) || km < 0 || km > 3e6) { setErr('Bitte den Kilometerstand des Fahrzeugs angeben (ganze Kilometer).'); return; }
    if (amount != null && (!Number.isFinite(amount) || amount < 0 || amount > 1e5)) { setErr('Bitte den Betrag prüfen (z. B. 92.40).'); return; }
    if (!initial && !file) { setErr('Bitte den Beleg fotografieren oder eine Datei wählen.'); return; }
    // Unplausibler Kilometerstand: einmal nachfragen, beim zweiten «Speichern» übernehmen
    const last = v?.km ?? null, key = `${f.vehicle_id}|${km}`;
    if (!initial && last != null && warned !== key && (km < last || km > last + 10000)) {
      setWarned(key);
      setErr(km < last
        ? `Der Kilometerstand ist tiefer als der zuletzt erfasste (${intCH(last)} km). Bitte prüfen. Stimmt er, nochmals «Speichern» drücken.`
        : `Der Kilometerstand liegt über 10’000 km über dem zuletzt erfassten (${intCH(last)} km). Bitte prüfen. Stimmt er, nochmals «Speichern» drücken.`);
      return;
    }
    setBusy(true);
    let path: string | null = null;
    try {
      const row = { vehicle_id: f.vehicle_id, kind: f.kind, date: f.date, km, amount, note: f.note.trim() || null };
      if (initial) { await backend.update('vehicle_receipts', initial.id, row); onDone('Beleg gespeichert.'); return; }
      const p = await prepareDocument(file!);
      path = await backend.upload(p.blob, p.name, true);
      await backend.insert('vehicle_receipts', { ...row, file_path: path, file_name: file!.name.slice(-200) });
      onDone(last == null || km > last ? `Beleg gespeichert. Kilometerstand ${v?.plate ?? ''}: ${intCH(km)} km.` : 'Beleg gespeichert.');
    } catch (e) {
      if (path) await backend.removeFile(path).catch(() => undefined);
      setErr((e as Error).message); setBusy(false);
    }
  }

  async function del() {
    if (!initial || !(await confirm(`Beleg vom ${dateCH(initial.date)} löschen?`))) return;
    setBusy(true);
    try {
      // Zuerst das Bild (die Regel dafür prüft den Beleg), dann den Beleg
      await backend.removeFile(initial.file_path).catch(() => undefined);
      await backend.remove('vehicle_receipts', initial.id);
      onDone('Beleg gelöscht.');
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }

  return (
    <Modal title={initial ? 'Beleg ändern' : 'Beleg hochladen'} onClose={onClose}
      footer={<>
        {initial && canRemove(initial) && <button className="btn danger" style={{ marginRight: 'auto' }} onClick={() => void del()} disabled={busy}>Löschen</button>}
        <button className="btn" onClick={onClose}>Abbrechen</button>
        <button className="btn pri" form="rcpt" disabled={busy}>{busy ? 'Wird gespeichert …' : 'Speichern'}</button>
      </>}>
      <form id="rcpt" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {initial ? (
          <div className="rcap"><Thumb r={initial} /><span className="muted small">Das Bild bleibt. Für ein anderes Bild den Beleg löschen und neu hochladen.</span></div>
        ) : (
          <div className="fl"><span className="lbltxt">Beleg (Foto oder PDF) *</span>
            <div className="rcap">
              {preview && <img className="rprev" src={preview} alt="Vorschau des Belegs" />}
              {file && !preview && <span className="docfile">{file.name}</span>}
              <span className="row wrap">
                <FileButton className={file ? 'btn' : 'btn pri'} accept="image/*" capture="environment" onFile={pick} disabled={busy}><Icon name="camera" size={18} />{file ? 'Neues Foto' : 'Foto aufnehmen'}</FileButton>
                <FileButton className="btn" accept="image/*,application/pdf" onFile={pick} disabled={busy}>{file ? 'Andere Datei' : 'Datei wählen'}</FileButton>
              </span>
            </div>
          </div>
        )}
        <div className="row2">
          <div className="fl"><label htmlFor="rc-v">Fahrzeug *</label>
            <select id="rc-v" required value={f.vehicle_id} onChange={set('vehicle_id')}>
              <option value="">– wählen –</option>
              {vehicles.map((x) => <option key={x.id} value={x.id}>{x.plate}{x.make || x.model ? ` · ${[x.make, x.model].filter(Boolean).join(' ')}` : ''}{x.driver_id === me.profile.id ? ' (mein Fahrzeug)' : ''}</option>)}
            </select></div>
          <div className="fl"><label htmlFor="rc-k">Art</label>
            <select id="rc-k" value={f.kind} onChange={set('kind')}>{(Object.keys(RECEIPT_KIND) as ReceiptKind[]).map((k) => <option key={k} value={k}>{RECEIPT_KIND[k]}</option>)}</select>
            <span className="muted small">{KIND_HINT[f.kind]}</span></div>
        </div>
        <div className="row3">
          <div className="fl"><label htmlFor="rc-d">Datum *</label><input id="rc-d" type="date" required value={f.date} max={today()} onChange={set('date')} /></div>
          <div className="fl"><label htmlFor="rc-m">Kilometerstand *</label><input id="rc-m" inputMode="numeric" required value={f.km} onChange={set('km')} placeholder={v?.km != null ? `zuletzt ${intCH(v.km)}` : 'z. B. 84250'} /></div>
          <div className="fl"><label htmlFor="rc-a">Betrag (Fr.)</label><input id="rc-a" inputMode="decimal" value={f.amount} onChange={set('amount')} placeholder="z. B. 92.40" /></div>
        </div>
        <div className="fl"><label htmlFor="rc-n">Bemerkung</label><input id="rc-n" value={f.note} maxLength={300} onChange={set('note')} placeholder="z. B. Tankstelle, Parkhaus, Grund" /></div>
        <ErrorBox msg={err} />
      </form>
      {dialog}
    </Modal>
  );
}
