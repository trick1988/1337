// Zählerstände: Messstelle erfassen und bearbeiten, ablesen (auch mehrere nacheinander), Zählerwechsel, Lieferung, Ablesung korrigieren,
// Messstelle ansehen (Monatsgrafik mit Vorjahr, Jahresvergleich, alle Ablesungen) und Bericht (PDF, CSV) für einen Zeitraum.
// Die Regeln (wer was darf, Stand nie rückwärts …) setzt die Datenbank: supabase/migrations/0041_zaehler.sql.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useMe } from '../../auth/AuthContext';
import { Icon } from '../../components/Icon';
import { FileButton, useConfirm } from '../../components/kit';
import { ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { Customer, Meter, MeterCycle, MeterKind, MeterMode, MeterReading, ReadingKind, Site } from '../../lib/data';
import { openFile, preparePhoto } from '../../lib/files';
import { useFileUrl, useRows } from '../../lib/hooks';
import { today } from '../shared';
import { MeterChart } from './MeterChart';
import {
  CYCLE, CYCLES, KIND, KINDS, KIND_MODE, MODE, READING, UNIT, UNITS, calibState, change, changeText, dateCH, dayCH, dtCH, dueState, dueText, flagText, fmtMeter, fmtNum,
  fmtQty, fromLocalInput, localInput, monthly, parseNum, preview, series, shiftDay, smartDigits, tankPct, TANK_LOW, useWord, yearly
} from './zaehler';

const msg = (e: unknown) => (e as Error).message;

function Thumb({ path, alt }: { path: string; alt: string }) {
  const url = useFileUrl(path);
  return (
    <button type="button" className="dfimg zmthumb" onClick={() => void openFile(path, 'Foto.jpg')} aria-label={`${alt} gross ansehen`}>
      {url ? <img src={url} alt={alt} /> : <span className="muted small">Foto</span>}
    </button>
  );
}

/** Objekt-Auswahl: Kunde und (falls vorhanden) Einsatzort */
function ObjectPicker({ customers, sites, customer, site, onChange }: {
  customers: Customer[]; sites: Site[]; customer: string; site: string; onChange: (c: string, s: string) => void;
}) {
  const own = sites.filter((s) => s.customer_id === customer);
  return (
    <div className="row2">
      <div className="fl"><label htmlFor="zm-cust">Objekt (Kunde)</label>
        <select id="zm-cust" value={customer} onChange={(e) => onChange(e.target.value, '')}>
          <option value="">Ohne Objekt</option>
          {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select></div>
      <div className="fl"><label htmlFor="zm-site">Einsatzort</label>
        <select id="zm-site" value={site} onChange={(e) => onChange(customer, e.target.value)} disabled={!own.length}>
          <option value="">{own.length ? 'Ganzes Objekt' : '–'}</option>
          {own.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select></div>
    </div>
  );
}

/** Pillen einer Messstelle: fällig, auffällig, Eichung, Tank, stillgelegt */
export function MeterPills({ m, flag, now }: { m: Meter; flag?: string; now: string }) {
  const due = dueState(m, now), cal = calibState(m, now), tank = tankPct(m);
  return (
    <div className="wbpills">
      {!m.active && <span className="pill">Stillgelegt</span>}
      {m.active && due === 'faellig' && <span className="pill amber">{m.last_at ? 'Fällig' : 'Noch nie abgelesen'}</span>}
      {m.active && due === 'bald' && <span className="pill">Bald fällig</span>}
      {m.active && flag && <span className="pill red" title={flag}>Auffällig</span>}
      {m.active && tank != null && <span className={'pill' + (tank < TANK_LOW ? ' red' : ' blue')}>Tank {tank} %</span>}
      {m.active && cal === 'abgelaufen' && <span className="pill red">Eichung abgelaufen</span>}
      {m.active && cal === 'bald' && <span className="pill amber">Eichung bis {dateCH(m.calib_until)}</span>}
      <span className="pill">{KIND[m.kind]}</span>
    </div>
  );
}

// ---------- Messstelle erfassen und bearbeiten ----------
export function MeterDialog({ initial, hasReadings, customers, sites, onClose, onDone }: {
  initial?: Meter; hasReadings: boolean; customers: Customer[]; sites: Site[]; onClose: () => void; onDone: (m: Meter, text: string) => void;
}) {
  const [f, setF] = useState({
    label: initial?.label ?? '', kind: initial?.kind ?? 'strom' as MeterKind, mode: initial?.mode ?? 'zaehler' as MeterMode, unit: initial?.unit ?? 'kWh',
    factor: String(initial?.factor ?? 1), meter_no: initial?.meter_no ?? '', customer_id: initial?.customer_id ?? '', site_id: initial?.site_id ?? '',
    location: initial?.location ?? '', cycle: initial?.cycle ?? 'monat' as MeterCycle, capacity: initial?.capacity != null ? String(initial.capacity) : '',
    calib_until: initial?.calib_until ?? '', notes: initial?.notes ?? '', start: ''
  });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (o: Partial<typeof f>) => setF((x) => ({ ...x, ...o }));
  /** Art gewählt: Einheit und Messart vorschlagen, solange sie noch dem Vorschlag der alten Art entsprechen */
  function kind(k: MeterKind) {
    setF((x) => ({ ...x, kind: k, unit: !x.unit || x.unit === UNIT[x.kind] ? UNIT[k] || x.unit : x.unit, mode: hasReadings ? x.mode : KIND_MODE[k] }));
  }
  async function save() {
    setErr(null);
    const factor = parseNum(f.factor), cap = f.capacity.trim() ? parseNum(f.capacity) : null, start = f.start.trim() ? parseNum(f.start) : null;
    if (f.label.trim().length < 2) { setErr('Bitte eine Bezeichnung angeben, z. B. «Allgemeinstrom Treppenhaus».'); return; }
    if (!f.unit.trim()) { setErr('Bitte die Einheit angeben, z. B. kWh oder m³.'); return; }
    if (factor == null || factor <= 0 || factor > 100000) { setErr('Der Faktor ist eine Zahl grösser als 0 (ohne Wandler: 1).'); return; }
    if (f.mode === 'bestand' && f.capacity.trim() && (cap == null || cap <= 0)) { setErr('Bitte den Tankinhalt als Zahl angeben, z. B. 8000.'); return; }
    if (f.start.trim() && start == null) { setErr('Bitte den Anfangsstand als Zahl angeben, z. B. 12345.6.'); return; }
    setBusy(true);
    try {
      const row: Record<string, unknown> = {
        label: f.label.trim(), kind: f.kind, mode: f.mode, unit: f.unit.trim(), factor, meter_no: f.meter_no.trim(), customer_id: f.customer_id || null, site_id: f.site_id || null,
        location: f.location.trim(), cycle: f.cycle, capacity: f.mode === 'bestand' ? cap : null, calib_until: f.calib_until || null, notes: f.notes.trim()
      };
      let m: Meter;
      if (initial) { await backend.update('meters', initial.id, row); m = { ...initial, ...row } as Meter; }
      else {
        m = await backend.insert<Meter>('meters', row);
        if (start != null) {
          try { await backend.insert('meter_readings', { meter_id: m.id, kind: 'ablesung', value: start, read_at: new Date().toISOString(), note: 'Anfangsstand' }); }
          catch (e) { onDone(m, `${fmtMeter(m.no)} erfasst, der Anfangsstand aber nicht: ${msg(e)}`); return; }
        }
      }
      onDone(m, initial ? `${fmtMeter(m.no)} gespeichert.` : `${fmtMeter(m.no)} erfasst. Kleben Sie das Etikett mit dieser Nummer an den Zähler.`);
    } catch (e) { setErr(msg(e)); setBusy(false); }
  }
  return (
    <Modal title={initial ? `${fmtMeter(initial.no)} bearbeiten` : 'Neue Messstelle'} onClose={onClose} wide footer={<>
      <span className="sp" />
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn pri" onClick={() => void save()} disabled={busy}>{busy ? 'Wird gespeichert …' : 'Speichern'}</button>
    </>}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="fl"><label htmlFor="zm-label">Bezeichnung *</label>
          <input id="zm-label" value={f.label} onChange={(e) => set({ label: e.target.value })} maxLength={120} placeholder="z. B. Allgemeinstrom Treppenhaus" /></div>
        <div className="row2">
          <div className="fl"><label htmlFor="zm-kind">Art</label>
            <select id="zm-kind" value={f.kind} onChange={(e) => kind(e.target.value as MeterKind)}>
              {KINDS.map((k) => <option key={k} value={k}>{KIND[k]}</option>)}
            </select></div>
          <div className="fl"><label htmlFor="zm-mode">Messart</label>
            <select id="zm-mode" value={f.mode} onChange={(e) => set({ mode: e.target.value as MeterMode })} disabled={hasReadings}>
              {(['zaehler', 'bestand'] as MeterMode[]).map((k) => <option key={k} value={k}>{MODE[k]}</option>)}
            </select>
            {hasReadings && <span className="muted small">Nach der ersten Ablesung nicht mehr änderbar.</span>}</div>
        </div>
        <div className="row2">
          <div className="fl"><label htmlFor="zm-unit">Einheit *</label>
            <input id="zm-unit" value={f.unit} onChange={(e) => set({ unit: e.target.value })} maxLength={12} list="zm-units" placeholder="kWh" />
            <datalist id="zm-units">{UNITS.map((u) => <option key={u} value={u} />)}</datalist></div>
          <div className="fl"><label htmlFor="zm-factor">Faktor (Wandler)</label>
            <input id="zm-factor" inputMode="decimal" value={f.factor} onChange={(e) => set({ factor: e.target.value })} />
            <span className="muted small">Verbrauch = Differenz der Anzeige × Faktor. Ohne Wandler: 1.</span></div>
        </div>
        <ObjectPicker customers={customers} sites={sites} customer={f.customer_id} site={f.site_id} onChange={(c, s) => set({ customer_id: c, site_id: s })} />
        <div className="row2">
          <div className="fl"><label htmlFor="zm-loc">Standort</label>
            <input id="zm-loc" value={f.location} onChange={(e) => set({ location: e.target.value })} maxLength={120} placeholder="z. B. Keller, Raum 3" /></div>
          <div className="fl"><label htmlFor="zm-no">Zählernummer</label>
            <input id="zm-no" value={f.meter_no} onChange={(e) => set({ meter_no: e.target.value })} maxLength={60} placeholder="Nummer auf dem Zähler" /></div>
        </div>
        <div className="row2">
          <div className="fl"><label htmlFor="zm-cycle">Ablesen</label>
            <select id="zm-cycle" value={f.cycle} onChange={(e) => set({ cycle: e.target.value as MeterCycle })}>
              {CYCLES.map((c) => <option key={c} value={c}>{CYCLE[c]}</option>)}
            </select></div>
          <div className="fl"><label htmlFor="zm-calib">Eichung gültig bis</label>
            <input id="zm-calib" type="date" value={f.calib_until} onChange={(e) => set({ calib_until: e.target.value })} /></div>
        </div>
        {f.mode === 'bestand' && (
          <div className="fl"><label htmlFor="zm-cap">Tankinhalt ({f.unit || 'Einheit'})</label>
            <input id="zm-cap" inputMode="decimal" value={f.capacity} onChange={(e) => set({ capacity: e.target.value })} placeholder="z. B. 8000" />
            <span className="muted small">Für die Anzeige in Prozent. Unter {TANK_LOW} % meldet Trick2 «Tank fast leer».</span></div>
        )}
        <div className="fl"><label htmlFor="zm-notes">Notiz</label>
          <textarea id="zm-notes" value={f.notes} onChange={(e) => set({ notes: e.target.value })} rows={2} maxLength={2000} placeholder="z. B. Zugang über die Tiefgarage" /></div>
        {!initial && (
          <div className="fl"><label htmlFor="zm-start">{f.mode === 'bestand' ? 'Aktueller Füllstand' : 'Anfangsstand'} (freiwillig)</label>
            <input id="zm-start" inputMode="decimal" value={f.start} onChange={(e) => set({ start: e.target.value })} placeholder={`z. B. 12’345.6 ${f.unit}`} />
            <span className="muted small">Wird als erste Ablesung mit dem heutigen Datum gespeichert.</span></div>
        )}
        <p className="muted small">Trick2 vergibt eine Nummer (Z-1, Z-2 …) für das Etikett mit QR-Code. Wer den Code scannt, kann sofort ablesen.</p>
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}

// ---------- Ablesen, Zählerwechsel, Lieferung, korrigieren ----------
const TITLE: Record<ReadingKind, string> = { ablesung: 'Ablesen', wechsel: 'Zählerwechsel', lieferung: 'Lieferung erfassen' };

export function ReadingDialog({ meter, kind, initial, step, onClose, onSaved, onSkip }: {
  meter: Meter; kind: ReadingKind; initial?: MeterReading;
  /** beim Ablesen mehrerer Messstellen: «2 von 5» */
  step?: [number, number];
  onClose: () => void; onSaved: (text: string) => void; onSkip?: () => void;
}) {
  const readings = useRows<MeterReading>('meter_readings', { eq: { meter_id: meter.id }, order: ['read_at', 'asc'] });
  const [f, setF] = useState({
    value: initial ? fmtNum(Number(initial.value)).replace(/’/g, '') : kind === 'wechsel' ? '0' : '',
    old: initial?.old_value != null ? String(initial.old_value) : '', no: initial?.new_meter_no ?? '',
    at: localInput(initial ? Date.parse(initial.read_at) : Date.now()), note: initial?.note ?? ''
  });
  const [photo, setPhoto] = useState<{ blob: Blob; name: string; url: string } | null>(null);
  const [dropPhoto, setDropPhoto] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const valueRef = useRef<HTMLInputElement>(null);
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url); }, [photo]);
  useEffect(() => { if (!matchMedia('(pointer: coarse)').matches || kind === 'ablesung') valueRef.current?.focus(); }, [kind]);

  const value = parseNum(f.value), old = kind === 'wechsel' ? parseNum(f.old) : null;
  const iso = fromLocalInput(f.at);
  const list = readings.rows ?? [];
  const last = [...list].reverse().find((r) => r.kind !== 'lieferung' && r.id !== initial?.id && (!iso || Date.parse(r.read_at) <= Date.parse(iso)));
  const pv = value != null && iso && (kind !== 'wechsel' || old != null) ? preview(meter, list, { kind, value, old_value: old, read_at: iso, id: initial?.id }) : null;
  const pvErr = pv && 'error' in pv ? pv.error : null;
  const iv = pv && 'interval' in pv ? pv.interval : null;
  const over = meter.mode === 'bestand' && kind === 'ablesung' && meter.capacity && value != null && value > Number(meter.capacity);

  async function pick(file: File) {
    setErr(null);
    try { const p = await preparePhoto(file); setPhoto({ blob: p.blob, name: p.name, url: URL.createObjectURL(p.blob) }); setDropPhoto(false); }
    catch (e) { setErr(msg(e)); }
  }
  async function save() {
    setErr(null);
    if (value == null) { setErr(kind === 'lieferung' ? 'Bitte die gelieferte Menge als Zahl angeben.' : kind === 'wechsel' ? 'Bitte den Startstand des neuen Zählers angeben (meist 0).' : 'Bitte den Stand als Zahl angeben, z. B. 12345.6.'); valueRef.current?.focus(); return; }
    if (kind === 'wechsel' && old == null) { setErr('Bitte den Endstand des alten Zählers angeben.'); return; }
    if (!iso) { setErr('Bitte Datum und Uhrzeit angeben.'); return; }
    if (Date.parse(iso) > Date.now() + 10 * 60e3) { setErr('Der Zeitpunkt liegt in der Zukunft.'); return; }
    if (pvErr) { setErr(pvErr); return; }
    setBusy(true);
    try {
      const row: Record<string, unknown> = { value, read_at: iso, note: f.note.trim() };
      if (kind === 'wechsel') { row.old_value = old; row.new_meter_no = f.no.trim(); }
      if (photo) row.photo_path = await backend.upload(photo.blob, photo.name);
      else if (dropPhoto) row.photo_path = null;
      if (initial) await backend.update('meter_readings', initial.id, row);
      else await backend.insert('meter_readings', { ...row, meter_id: meter.id, kind });
      const what = kind === 'lieferung' ? `Lieferung ${fmtQty(value, meter.unit)}` : kind === 'wechsel' ? 'Zählerwechsel' : `Stand ${fmtQty(value, meter.unit)}`;
      onSaved(`${fmtMeter(meter.no)}: ${what} ${initial ? 'korrigiert' : 'gespeichert'}.`);
    } catch (e) { setErr(msg(e)); setBusy(false); }
  }
  const shownPhoto = photo?.url ?? null;
  const unit = meter.unit;
  const title = `${initial ? (kind === 'ablesung' ? 'Ablesung korrigieren' : `${READING[kind]} korrigieren`) : TITLE[kind]} · ${fmtMeter(meter.no)}`;
  const valueLabel = kind === 'lieferung' ? `Gelieferte Menge (${unit}) *` : kind === 'wechsel' ? `Startstand neuer Zähler (${unit}) *` : meter.mode === 'bestand' ? `Füllstand (${unit}) *` : `Stand (${unit}) *`;
  return (
    <Modal title={title} onClose={onClose} footer={<>
      {step && <span className="muted small">{step[0]} von {step[1]}</span>}
      <span className="sp" />
      {step && onSkip && <button className="btn" onClick={onSkip}>Überspringen</button>}
      {!step && <button className="btn" onClick={onClose}>Abbrechen</button>}
      <button className="btn pri" onClick={() => void save()} disabled={busy || !readings.rows}>{busy ? 'Wird gespeichert …' : step && step[0] < step[1] ? 'Speichern und weiter' : 'Speichern'}</button>
    </>}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="zmhead">
          <b>{meter.label}</b>
          <span className="muted small">{[meter.object_name, meter.location, meter.meter_no && `Zähler-Nr. ${meter.meter_no}`, meter.factor !== 1 && `Faktor ${fmtNum(Number(meter.factor))}`].filter(Boolean).join(' · ')}</span>
        </div>
        {!readings.rows && <Spinner />}
        {readings.err && <ErrorBox msg={readings.err} />}
        {readings.rows && kind !== 'lieferung' && (
          <p className="zmlast">{last ? <>Letzte Ablesung: <b>{fmtQty(Number(last.value), unit)}</b> am {dtCH(last.read_at)}{last.person_name ? ` (${last.person_name})` : ''}</> : 'Noch keine Ablesung.'}</p>
        )}
        {kind === 'wechsel' && (
          <div className="row2">
            <div className="fl"><label htmlFor="zm-old">Endstand alter Zähler ({unit}) *</label>
              <input id="zm-old" inputMode="decimal" value={f.old} onChange={(e) => setF((o) => ({ ...o, old: e.target.value }))} autoComplete="off" /></div>
            <div className="fl"><label htmlFor="zm-newno">Nummer neuer Zähler</label>
              <input id="zm-newno" value={f.no} onChange={(e) => setF((o) => ({ ...o, no: e.target.value }))} maxLength={60} placeholder={meter.meter_no || 'Zählernummer'} /></div>
          </div>
        )}
        <div className="fl"><label htmlFor="zm-value">{valueLabel}</label>
          <input id="zm-value" ref={valueRef} className="zmvalue" inputMode="decimal" value={f.value} onChange={(e) => setF((o) => ({ ...o, value: e.target.value }))} autoComplete="off"
            placeholder={kind === 'ablesung' && last ? fmtNum(Number(last.value)).replace(/’/g, '') : ''} /></div>
        <div className="fl"><label htmlFor="zm-at">Datum und Uhrzeit</label>
          <input id="zm-at" type="datetime-local" value={f.at} max={localInput(Date.now() + 5 * 60e3)} onChange={(e) => setF((o) => ({ ...o, at: e.target.value }))} /></div>

        {pvErr && <p className="zmwarn bad" role="alert">{pvErr}</p>}
        {iv && (
          <p className={'zmhint' + (iv.flag ? ' warn' : '')} role="status">
            {useWord(meter.kind)} seit {dateCH(dayCH(new Date(iv.from).toISOString()))}: <b>{fmtQty(iv.use, unit, smartDigits(iv.use))}</b> in {fmtNum(iv.days, iv.days < 3 ? 1 : 0)} Tagen
            {iv.days >= 1 && <> ({fmtQty(iv.perDay, unit, smartDigits(iv.perDay))} pro Tag)</>}
            {iv.delivered > 0 && <>, mit Lieferung {fmtQty(iv.delivered, unit)}</>}
            {iv.flag && <><br /><b>Bitte prüfen: {flagText(iv, meter.kind)}.</b> Stimmt der Stand, speichern Sie trotzdem.</>}
          </p>
        )}
        {over && <p className="zmhint warn" role="status">Mehr als der Tankinhalt ({fmtQty(Number(meter.capacity), unit)}). Bitte prüfen.</p>}

        <div className="fl"><span className="lbl">Foto vom Zählwerk (freiwillig)</span>
          <div className="dfphotos">
            {shownPhoto && <span className="dfthumb"><span className="dfimg"><img src={shownPhoto} alt="Neues Foto" /></span>
              <button type="button" className="dfx" onClick={() => setPhoto(null)} aria-label="Neues Foto entfernen"><Icon name="x" size={14} /></button></span>}
            {!shownPhoto && initial?.photo_path && !dropPhoto && <span className="dfthumb"><Thumb path={initial.photo_path} alt="Foto" />
              <button type="button" className="dfx" onClick={() => setDropPhoto(true)} aria-label="Foto entfernen"><Icon name="x" size={14} /></button></span>}
            {!shownPhoto && (!initial?.photo_path || dropPhoto) && <span className="dfadd"><FileButton accept="image/*" capture="environment" onFile={(x) => void pick(x)}><Icon name="camera" size={18} />Foto</FileButton></span>}
          </div></div>
        <div className="fl"><label htmlFor="zm-note">Notiz</label>
          <input id="zm-note" value={f.note} onChange={(e) => setF((o) => ({ ...o, note: e.target.value }))} maxLength={500}
            placeholder={kind === 'lieferung' ? 'z. B. Lieferschein-Nr. 2417' : kind === 'wechsel' ? 'z. B. Zähler vom Werk getauscht' : 'z. B. Zähler schwer zugänglich'} /></div>
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}

// ---------- Messstelle ansehen ----------
export function MeterDetail({ id, ver, edit, del, onClose, onChanged, onEdit, onRead }: {
  /** ver: zählt hoch, wenn ein anderes Fenster (Ablesen, Bearbeiten) etwas geändert hat → neu laden */
  id: string; ver: number; edit: boolean; del: boolean; onClose: () => void; onChanged: () => void;
  onEdit: (m: Meter, hasReadings: boolean) => void; onRead: (m: Meter, kind: ReadingKind, initial?: MeterReading) => void;
}) {
  const me = useMe();
  const rows = useRows<Meter>('meters', { eq: { id } });
  const readings = useRows<MeterReading>('meter_readings', { eq: { meter_id: id }, order: ['read_at', 'asc'] });
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    void rows.reload(); void readings.reload();
  }, [ver]); // eslint-disable-line react-hooks/exhaustive-deps
  const [year, setYear] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const { confirm, dialog } = useConfirm();
  const m = rows.rows?.[0];
  const list = useMemo(() => readings.rows ?? [], [readings.rows]);
  const s = useMemo(() => (m ? series(m, list) : null), [m, list]);
  if (rows.err) return <Modal title="Messstelle" onClose={onClose}><ErrorBox msg={rows.err} /></Modal>;
  if (!rows.rows) return <Modal title="Messstelle" onClose={onClose}><Spinner /></Modal>;
  if (!m || !s) return <Modal title="Messstelle" onClose={onClose}><p>Diese Messstelle gibt es nicht (oder Sie haben keinen Zugriff).</p></Modal>;

  const now = today();
  const thisYear = Number(now.slice(0, 4));
  const years = yearly(s.pts);
  const y = year ?? (years.some((x) => x.year === thisYear) || !years.length ? thisYear : years[0].year);
  const cur = monthly(s.pts, y), prev = monthly(s.pts, y - 1);
  const word = useWord(m.kind);
  const lastIv = s.intervals[s.intervals.length - 1];
  const flag = lastIv?.flag ? flagText(lastIv, m.kind) : '';
  const tank = tankPct(m);
  const ivOf = new Map(s.intervals.map((iv) => [iv.end.id, iv]));
  const newest = [...list].reverse();
  const shown = all ? newest : newest.slice(0, 24);
  const own = (r: MeterReading) => r.profile_id === me.profile.id && Date.now() - Date.parse(r.created_at) < 864e5;

  async function remove() {
    if (!await confirm(`${fmtMeter(m!.no)} «${m!.label}» mit allen ${list.length} Ablesungen löschen? Das lässt sich nicht rückgängig machen. Ausgebaute Zähler besser stilllegen.`)) return;
    setErr(null);
    try { await backend.remove('meters', m!.id); onChanged(); onClose(); toast(`${fmtMeter(m!.no)} gelöscht.`); } catch (e) { setErr(msg(e)); }
  }
  async function active(on: boolean) {
    setErr(null);
    try { await backend.update('meters', m!.id, { active: on }); await rows.reload(); onChanged(); toast(on ? `${fmtMeter(m!.no)} ist wieder aktiv.` : `${fmtMeter(m!.no)} stillgelegt. Die Ablesungen bleiben erhalten.`); }
    catch (e) { setErr(msg(e)); }
  }
  async function removeReading(r: MeterReading) {
    if (!await confirm(`${READING[r.kind]} vom ${dtCH(r.read_at)} (${fmtQty(Number(r.value), m!.unit)}) löschen?`)) return;
    setErr(null);
    try { await backend.remove('meter_readings', r.id); await Promise.all([readings.reload(), rows.reload()]); onChanged(); toast('Ablesung gelöscht.'); } catch (e) { setErr(msg(e)); }
  }
  return (
    <Modal title={`${fmtMeter(m.no)} · ${m.label}`} onClose={onClose} wide footer={<>
      {del && <button className="btn danger" onClick={() => void remove()}>Löschen</button>}
      {edit && <button className="btn" onClick={() => onEdit(m, list.length > 0)}>Bearbeiten</button>}
      {edit && <button className="btn" onClick={() => void active(!m.active)}>{m.active ? 'Stilllegen' : 'Wieder aktivieren'}</button>}
      <span className="sp" />
      {m.active && edit && m.mode === 'zaehler' && <button className="btn" onClick={() => onRead(m, 'wechsel')}>Zählerwechsel</button>}
      {m.active && m.mode === 'bestand' && <button className="btn" onClick={() => onRead(m, 'lieferung')}>Lieferung</button>}
      {m.active && <button className="btn pri" onClick={() => onRead(m, 'ablesung')}>Ablesen</button>}
    </>}>
      <MeterPills m={m} flag={flag} now={now} />
      <dl className="rgfacts dffacts zmfacts">
        <div><dt>Letzter Stand</dt><dd>{m.last_at ? <><b>{fmtQty(m.last_value, m.unit)}</b><span className="muted small">am {dtCH(m.last_at)}</span></> : 'Noch keine Ablesung'}</dd></div>
        <div><dt>Ablesen</dt><dd>{CYCLE[m.cycle]} · {dueText(m, now)}</dd></div>
        <div><dt>Objekt</dt><dd>{m.object_name || '–'}{m.location ? ` · ${m.location}` : ''}</dd></div>
        <div><dt>Zähler</dt><dd>{[m.meter_no && `Nr. ${m.meter_no}`, m.mode === 'bestand' ? 'Füllstand' : 'Zählwerk', m.unit, Number(m.factor) !== 1 && `Faktor ${fmtNum(Number(m.factor))}`].filter(Boolean).join(' · ')}</dd></div>
        {m.mode === 'bestand' && <div><dt>Tank</dt><dd>{m.capacity ? `${fmtQty(Number(m.capacity), m.unit)}${tank != null ? ` · jetzt ${tank} %` : ''}` : 'Inhalt nicht erfasst'}</dd></div>}
        {m.calib_until && <div><dt>Eichung bis</dt><dd className={calibState(m, now) === 'abgelaufen' ? 'kylate' : ''}>{dateCH(m.calib_until)}</dd></div>}
      </dl>
      {flag && <p className="zmhint warn">Letzte Ablesung auffällig: <b>{flag}</b>.</p>}
      {m.notes && <p className="dfdesc">{m.notes}</p>}

      {!readings.rows && <Spinner />}
      {readings.rows && s.pts.length >= 2 && (
        <section aria-label={`${word} pro Monat`}>
          <div className="row wrap zmyear">
            <h3 className="dfh">{word} pro Monat</h3>
            <span className="sp" />
            <button className="iconbtn" aria-label="Jahr zurück" onClick={() => setYear(y - 1)} disabled={!years.some((x) => x.year < y)}><Icon name="back" size={16} /></button>
            <b className="zmy">{y}</b>
            <button className="iconbtn" aria-label="Jahr vor" onClick={() => setYear(y + 1)} disabled={y >= thisYear}><Icon name="chev" size={16} /></button>
          </div>
          <MeterChart year={y} cur={cur} prev={prev} unit={m.unit} word={word} />
          <p className="muted small">Zwischen zwei Ablesungen verteilt Trick2 den {word} gleichmässig auf die Tage.</p>
          {years.length > 0 && (
            <div className="tblwrap">
              <table className="ltbl zmyears">
                <thead><tr><th>Jahr</th><th>{word}</th><th>Gegenüber Vorjahr</th></tr></thead>
                <tbody>
                  {years.map((x, i) => {
                    const p = years[i + 1]?.year === x.year - 1 ? years[i + 1] : null;
                    return <tr key={x.year}><td>{x.year}{x.partial ? ' (teilweise)' : ''}</td><td>{fmtQty(x.value, m.unit, 0)}</td>
                      <td>{x.partial || !p || p.partial ? '–' : changeText(change(x.value, p.value))}</td></tr>;
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <h3 className="dfh">Ablesungen</h3>
      {readings.rows && !list.length && <p className="muted">Noch keine Ablesung. {m.active ? 'Tippen Sie auf «Ablesen».' : ''}</p>}
      {list.length > 0 && (
        <div className="tblwrap">
          <table className="ltbl zmtbl">
            <thead><tr><th>Datum</th><th>Stand</th><th>{word}</th><th>Hinweis</th><th>Von</th><th><span className="sr">Aktionen</span></th></tr></thead>
            <tbody>
              {shown.map((r) => {
                const iv = ivOf.get(r.id);
                const canEdit = edit || own(r), canDel = del || own(r);
                return (
                  <tr key={r.id} className={iv?.flag ? 'zmflag' : ''}>
                    <td>{dtCH(r.read_at)}</td>
                    <td>{r.kind === 'ablesung' ? <b>{fmtQty(Number(r.value), m.unit)}</b> : <span>{r.kind === 'wechsel' ? <>Zählerwechsel<br /><span className="muted small">alt {fmtNum(Number(r.old_value))} → neu {fmtNum(Number(r.value))}{r.new_meter_no ? ` (Nr. ${r.new_meter_no})` : ''}</span></> : <>Lieferung + {fmtQty(Number(r.value), m.unit)}</>}</span>}</td>
                    <td>{iv ? <>{fmtQty(iv.use, m.unit, smartDigits(iv.use))}{iv.days >= 1 && <span className="muted small"><br />{fmtNum(iv.days, 0)} Tage</span>}</> : '–'}</td>
                    <td className="zmnote">{iv?.flag && <b className="kylate">{flagText(iv, m.kind)}</b>}{iv?.flag && r.note && <br />}{r.note}{r.updated_at && <span className="muted small"> (korrigiert)</span>}</td>
                    <td>{r.person_name || '–'}</td>
                    <td className="zmact">
                      {r.photo_path && <Thumb path={r.photo_path} alt={`Foto ${dtCH(r.read_at)}`} />}
                      {canEdit && <button className="iconbtn" aria-label={`Ablesung vom ${dtCH(r.read_at)} korrigieren`} title="Korrigieren" onClick={() => onRead(m, r.kind, r)}><Icon d="M4 20h4l10.5-10.5-4-4L4 16zM13.5 6.5l4 4" size={16} /></button>}
                      {canDel && <button className="iconbtn" aria-label={`Ablesung vom ${dtCH(r.read_at)} löschen`} title="Löschen" onClick={() => void removeReading(r)}><Icon name="trash" size={16} /></button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {newest.length > shown.length && <button className="linkbtn" onClick={() => setAll(true)}>Alle {newest.length} Ablesungen anzeigen</button>}
      <ErrorBox msg={err} />
      {dialog}
    </Modal>
  );
}

// ---------- Bericht ----------
export function ReportDialog({ meters, onClose, onPdf, onCsv }: {
  meters: Meter[]; onClose: () => void;
  onPdf: (from: string, to: string) => Promise<void>; onCsv: (from: string, to: string) => Promise<void>;
}) {
  const now = today(), y = Number(now.slice(0, 4));
  const PRESETS: [string, string, string][] = [
    ['Dieses Jahr', `${y}-01-01`, now], ['Letztes Jahr', `${y - 1}-01-01`, `${y - 1}-12-31`], ['Letzte 12 Monate', shiftDay(now, -364), now]
  ];
  const [from, setFrom] = useState(`${y}-01-01`);
  const [to, setTo] = useState(now);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (f: (a: string, b: string) => Promise<void>) => {
    setErr(null);
    if (!from || !to || from > to) { setErr('Bitte einen gültigen Zeitraum wählen (von vor bis).'); return; }
    setBusy(true);
    try { await f(from, to); } catch (e) { setErr(msg(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title="Bericht Zählerstände" onClose={onClose} footer={<>
      <span className="sp" />
      <button className="btn" onClick={() => void run(onCsv)} disabled={busy || !meters.length}>CSV (Excel)</button>
      <button className="btn pri" onClick={() => void run(onPdf)} disabled={busy || !meters.length}>{busy ? 'Wird erstellt …' : 'PDF'}</button>
    </>}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); void run(onPdf); }}>
        <p>{meters.length === 1 ? '1 Messstelle' : `${meters.length} Messstellen`} aus der aktuellen Auswahl: Verbrauch zwischen der ersten und der letzten Ablesung im Zeitraum, mit Vergleich zum Vorjahr und allen Ablesungen. Für Nebenkosten und Energienachweis.</p>
        <div className="row wrap zmpresets">
          {PRESETS.map(([l, a, b]) => <button key={l} type="button" className={'btn sm' + (from === a && to === b ? ' on' : '')} aria-pressed={from === a && to === b} onClick={() => { setFrom(a); setTo(b); }}>{l}</button>)}
        </div>
        <div className="row2">
          <div className="fl"><label htmlFor="zm-from">Von</label><input id="zm-from" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></div>
          <div className="fl"><label htmlFor="zm-to">Bis</label><input id="zm-to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></div>
        </div>
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}
