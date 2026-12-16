import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { FileButton, useConfirm } from '../../components/kit';
import { ErrorBox, Modal, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { Machine, ServiceKind, ServiceLog, Vehicle } from '../../lib/data';
import { isImagePath, openFile, prepareDocument } from '../../lib/files';
import { chf, dateCH, daysUntil, intCH, localISO } from '../../lib/format';
import { useFileUrl, usePeople, useRows } from '../../lib/hooks';
import { canPerson, canUse, seesAll } from '../../lib/modules';
import type { Employee } from '../../lib/types';
import { clean, today } from '../shared';

/** Ab wie vielen Tagen vor dem Termin erinnert wird */
export const SOON_DAYS = 30;

export const SERVICE_KIND: Record<ServiceKind, string> = { service: 'Service / Wartung', mfk: 'MFK', reparatur: 'Reparatur', pruefung: 'Prüfung' };

/** Fälligkeit: 3 überfällig, 2 bald fällig, 1 später, 0 kein Termin */
export function due(iso: string | null | undefined, soon = SOON_DAYS) {
  if (!iso) return { level: 0, cls: '', text: 'kein Termin', days: Infinity };
  const d = daysUntil(iso);
  if (d < 0) return { level: 3, cls: 'red', text: `seit ${-d === 1 ? '1 Tag' : `${-d} Tagen`} fällig`, days: d };
  if (d === 0) return { level: 3, cls: 'red', text: 'heute fällig', days: d };
  if (d <= soon) return { level: 2, cls: 'amber', text: `in ${d === 1 ? '1 Tag' : `${d} Tagen`}`, days: d };
  return { level: 1, cls: '', text: dateCH(iso), days: d };
}

/** Pille «MFK 12.12.2026 · in 8 Tagen» */
export function DuePill({ label, date }: { label: string; date: string | null | undefined }) {
  const x = due(date);
  if (!x.level) return <span className="pill">{label}: kein Termin</span>;
  return <span className={'pill ' + x.cls}>{label} {x.level === 1 ? x.text : `${dateCH(date)} · ${x.text}`}</span>;
}

export const addMonths = (iso: string, n: number) => {
  const d = new Date(iso + 'T00:00:00');
  const day = d.getDate();
  d.setDate(1); d.setMonth(d.getMonth() + n);
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return localISO(d);
};

/** Fahrzeugausweis, Prüfprotokoll o. ä.: ansehen, hochladen, ersetzen */
export function DocBox({ label, path, edit, onChange }: { label: string; path: string | null; edit: boolean; onChange: (path: string | null) => Promise<void> }) {
  const url = useFileUrl(path && isImagePath(path) ? path : null);
  const [busy, setBusy] = useState(false);
  const { confirm, dialog } = useConfirm();
  async function upload(f: File) {
    setBusy(true);
    try {
      const p = await prepareDocument(f);
      const np = await backend.upload(p.blob, p.name);
      await onChange(np);
      if (path) await backend.removeFile(path).catch(() => undefined);
      toast(`${label} gespeichert.`);
    } catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
  }
  async function remove() {
    if (!path || !(await confirm(`${label} entfernen?`))) return;
    try { await onChange(null); await backend.removeFile(path).catch(() => undefined); toast(`${label} entfernt.`); }
    catch (e) { toast((e as Error).message, true); }
  }
  return (
    <section className="card docbox">
      <div className="sechead"><h2>{label}</h2>
        {edit && <span className="row"><FileButton className="btn sm" accept="application/pdf,image/*" onFile={(f) => void upload(f)} disabled={busy}>{busy ? 'Wird hochgeladen …' : path ? 'Ersetzen' : 'Hochladen'}</FileButton>
          {path && <button className="btn sm" onClick={() => void remove()}>Entfernen</button>}</span>}
      </div>
      {!path && <p className="muted">Noch nicht hinterlegt.{edit && ' Foto oder PDF hochladen, dann ist es unterwegs immer griffbereit.'}</p>}
      {path && (
        <button className="docprev" onClick={() => void openFile(path).catch((e) => toast((e as Error).message, true))} aria-label={`${label} öffnen`}>
          {url ? <img src={url} alt={label} /> : <span className="docfile">{label} (PDF) öffnen</span>}
        </button>
      )}
      {dialog}
    </section>
  );
}

/** Protokoll von Service, MFK, Reparaturen und Prüfungen */
export function ServiceLogs({ vehicleId, machineId, edit, ver }: { vehicleId?: string; machineId?: string; edit: boolean; ver: number }) {
  const q: Record<string, string> = vehicleId ? { vehicle_id: vehicleId } : { machine_id: machineId! };
  const logs = useRows<ServiceLog>('service_logs', { eq: q, order: ['date', 'desc'] });
  useEffect(() => { if (ver) void logs.reload(); }, [ver]); // eslint-disable-line react-hooks/exhaustive-deps
  const { name } = usePeople();
  const seeJobs = canUse(useMe(), 'einsatzplanung');
  const { confirm, dialog } = useConfirm();
  const total = (logs.rows ?? []).reduce((s, l) => s + Number(l.cost ?? 0), 0);
  async function del(l: ServiceLog) {
    if (!(await confirm(`Eintrag «${SERVICE_KIND[l.kind]}» vom ${dateCH(l.date)} löschen?`))) return;
    try { await backend.remove('service_logs', l.id); toast('Eintrag gelöscht.'); void logs.reload(); } catch (e) { toast((e as Error).message, true); }
  }
  return (
    <section className="card">
      <div className="sechead"><h2>Protokoll</h2>{total > 0 && <span className="muted small">Kosten total {chf(total)}</span>}</div>
      <ErrorBox msg={logs.err} />
      {logs.rows && !logs.rows.length && <p className="muted">Noch keine Einträge. Service, {vehicleId ? 'MFK, ' : ''}Reparaturen und Prüfungen hier erfassen.</p>}
      <div className="moves">
        {(logs.rows ?? []).map((l) => (
          <div key={l.id} className="move slog">
            <span className={'skind ' + l.kind}>{SERVICE_KIND[l.kind]}</span>
            <span className="lmain"><span>{dateCH(l.date)}{l.km != null ? ` · ${intCH(l.km)} km` : ''}{l.cost != null ? ` · ${chf(Number(l.cost))}` : ''}</span>
              <span className="muted small">{[l.note, l.created_by ? name(l.created_by) : null].filter(Boolean).join(' · ')}{l.job_id && seeJobs && <> · <Link to={`/m/einsatzplanung/auftrag/${l.job_id}`}>Auftrag ansehen</Link></>}</span></span>
            {edit && <button className="iconbtn" aria-label="Eintrag löschen" onClick={() => void del(l)}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg></button>}
          </div>
        ))}
      </div>
      {dialog}
    </section>
  );
}

/** Service, MFK, Reparatur oder Prüfung erfassen; setzt den nächsten Termin am Fahrzeug bzw. an der Maschine */
export function ServiceDialog({ vehicle, machine, onClose, onDone }: { vehicle?: Vehicle; machine?: Machine; onClose: () => void; onDone: () => void }) {
  const isV = !!vehicle;
  const nextFor = (k: ServiceKind, d: string) => {
    if (k === 'service') return addMonths(d, isV ? 12 : machine?.interval_months ?? 12);
    if (k === 'pruefung' && !isV) return addMonths(d, machine?.interval_months ?? 12);
    return '';
  };
  const [f, setF] = useState(() => {
    const k: ServiceKind = isV ? (due(vehicle!.mfk_date).level >= 2 && due(vehicle!.mfk_date).days <= due(vehicle!.service_date).days ? 'mfk' : 'service') : 'pruefung';
    return { kind: k, date: today(), km: vehicle?.km != null ? String(vehicle.km) : '', cost: '', note: '', next: nextFor(k, today()) };
  });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((o) => {
    const n = { ...o, [k]: e.target.value };
    if (k === 'kind' || k === 'date') n.next = nextFor(n.kind as ServiceKind, n.date);
    return n;
  });
  const sets = f.kind === 'service' || (f.kind === 'pruefung' && !isV) || (f.kind === 'mfk' && isV);
  async function save() {
    setErr(null);
    const km = f.km ? Number(f.km.replace(/['’\s]/g, '')) : null, cost = f.cost ? Number(f.cost.replace(',', '.')) : null;
    if ((km != null && (!Number.isInteger(km) || km < 0)) || (cost != null && (!Number.isFinite(cost) || cost < 0))) { setErr('Bitte Kilometer und Kosten prüfen.'); return; }
    if (f.next && f.next <= f.date) { setErr('Der nächste Termin muss nach dem Datum liegen.'); return; }
    setBusy(true);
    try {
      await backend.insert('service_logs', clean({ vehicle_id: vehicle?.id, machine_id: machine?.id, kind: f.kind, date: f.date, km, cost, note: f.note }));
      if (vehicle) {
        const patch: Partial<Vehicle> = {};
        if (km != null && km > Number(vehicle.km ?? 0)) patch.km = km;
        if (f.kind === 'service' && f.next) patch.service_date = f.next;
        if (f.kind === 'mfk') patch.mfk_date = f.next || null;
        if (Object.keys(patch).length) await backend.update('vehicles', vehicle.id, patch);
      }
      if (machine && sets && f.next) await backend.update('machines', machine.id, { service_date: f.next });
      toast(`${SERVICE_KIND[f.kind as ServiceKind]} erfasst${sets && f.next ? `, nächster Termin ${dateCH(f.next)}` : ''}.`);
      onDone();
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  const kinds: ServiceKind[] = isV ? ['service', 'mfk', 'reparatur'] : ['pruefung', 'service', 'reparatur'];
  return (
    <Modal title={`${isV ? vehicle!.plate : machine!.name}: Eintrag erfassen`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="svc" disabled={busy}>Speichern</button></>}>
      <form id="svc" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="row2">
          <div className="fl"><label htmlFor="sv-k">Art</label><select id="sv-k" value={f.kind} onChange={set('kind')}>{kinds.map((k) => <option key={k} value={k}>{SERVICE_KIND[k]}</option>)}</select></div>
          <div className="fl"><label htmlFor="sv-d">Datum</label><input id="sv-d" type="date" required value={f.date} max={today()} onChange={set('date')} /></div>
        </div>
        <div className="row2">
          {isV && <div className="fl"><label htmlFor="sv-m">Kilometerstand</label><input id="sv-m" inputMode="numeric" value={f.km} onChange={set('km')} /></div>}
          <div className="fl"><label htmlFor="sv-c">Kosten (Fr.)</label><input id="sv-c" inputMode="decimal" value={f.cost} onChange={set('cost')} /></div>
        </div>
        <div className="fl"><label htmlFor="sv-n">Bemerkung</label><input id="sv-n" value={f.note} onChange={set('note')} placeholder={f.kind === 'mfk' ? 'z. B. ohne Beanstandung' : 'z. B. Ölwechsel, Bremsen, Düsen ersetzt'} /></div>
        {sets && (
          <div className="fl"><label htmlFor="sv-x">{f.kind === 'mfk' ? 'Nächste MFK' : isV ? 'Nächster Service' : 'Nächste Wartung / Prüfung'}</label>
            <input id="sv-x" type="date" value={f.next} min={f.date} onChange={set('next')} />
            <span className="muted small">{f.kind === 'mfk' ? 'Datum aus dem nächsten Aufgebot des Strassenverkehrsamts, falls schon bekannt.' : isV ? 'Vorschlag: in 12 Monaten.' : `Vorschlag: in ${machine?.interval_months ?? 12} Monaten.`} Trick2 erinnert {SOON_DAYS} Tage vorher.</span></div>
        )}
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}

/**
 * Zuteilung im Fahrzeug- bzw. Maschinen-Dialog. Wer im Modul «Alle» sieht (Admin), teilt frei zu und gibt für weitere Personen frei.
 * Alle anderen legen nur für sich oder für Personen an, die sie sehen dürfen, und ändern die Zuteilung nicht.
 */
export function useAssign(key: 'fahrzeuge' | 'maschinen', owner: string | null | undefined, isNew: boolean) {
  const me = useMe();
  const { active } = usePeople();
  const all = seesAll(me, key);
  const options = all || !isNew ? active : active.filter((p) => canPerson(me, key, p.id));
  return { all, options, fixed: !all && !isNew, start: owner ?? (all ? '' : me.profile.id) };
}

/** «Zusätzlich freigegeben für»: weitere Personen, die das Fahrzeug bzw. die Maschine sehen */
export function ShareField({ value, onChange, owner, label }: { value: string[]; onChange: (v: string[]) => void; owner: string; label: string }) {
  const { active } = usePeople();
  const list: Employee[] = active.filter((p) => p.id !== owner && p.role !== 'admin');
  return (
    <div className="fl"><span className="lbltxt" id="shr-l">Zusätzlich freigegeben für</span>
      <div className="chips" role="group" aria-labelledby="shr-l">
        {list.map((p) => {
          const on = value.includes(p.id);
          return <button type="button" key={p.id} className={'chip' + (on ? ' on' : '')} aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== p.id) : [...value, p.id])}>{p.full_name}</button>;
        })}
        {!list.length && <span className="muted small">Keine weiteren Mitarbeitenden.</span>}
      </div>
      <span className="muted small">Diese Personen sehen {label} auch mit dem Recht «Nur eigene». Administratoren sehen alles.</span>
    </div>
  );
}
