import { useState } from 'react';
import { Link, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Empty, SearchBox, Tabs, useConfirm } from '../../components/kit';
import { ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { Vehicle, VehicleReceipt } from '../../lib/data';
import { intCH } from '../../lib/format';
import { useRows, usePeople } from '../../lib/hooks';
import { moduleByKey, seesAll as allEntries } from '../../lib/modules';
import type { ModProps } from '../../pages/ModulePage';
import { clean } from '../shared';
import { ReceiptDialog, ReceiptList, useSeesAll } from './Belege';
import { DocBox, DuePill, ServiceDialog, ServiceLogs, ShareField, due, useAssign } from './common';

export default function Fahrzeuge(p: ModProps) {
  return (
    <Routes>
      <Route index element={<List {...p} />} />
      <Route path=":id" element={<Detail {...p} />} />
    </Routes>
  );
}

/** Höchste Fälligkeit (MFK oder Service) eines Fahrzeugs */
export const vehicleDue = (v: Vehicle) => Math.max(due(v.mfk_date).level, due(v.service_date).level);
const km = (n: number | null) => (n != null ? `${intCH(n)} km` : null);

function Plate({ v }: { v: Pick<Vehicle, 'plate'> }) {
  const [canton, ...rest] = v.plate.split(' ');
  return <span className="plate"><b>{canton}</b>{rest.join(' ')}</span>;
}

function List({ edit }: ModProps) {
  const nav = useNavigate();
  const me = useMe();
  const { rows, err, reload } = useRows<Vehicle>('vehicles', { order: ['plate', 'asc'] });
  const { name } = usePeople();
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<'alle' | 'mein' | 'faellig' | 'belege'>('alle');
  const [add, setAdd] = useState(false);
  const seesAll = useSeesAll();
  // Ohne «Fahrzeuge: Alle» stehen hier nur die zugeteilten und freigegebenen Fahrzeuge
  const fleetAll = allEntries(me, 'fahrzeuge');
  // Tankbelege: neu hochladen (null = zu) oder einen bestehenden ändern
  const [rc, setRc] = useState<VehicleReceipt | 'neu' | null>(null);
  const [ver, setVer] = useState(0);
  const dueList = (rows ?? []).filter((v) => vehicleDue(v) >= 2);
  const mine = (rows ?? []).filter((v) => v.driver_id === me.profile.id);
  // Hinweis «Bald fällig»: wer nur sehen darf, bekommt nur das eigene Fahrzeug (wie auf der Startseite)
  const remind = edit ? dueList : dueList.filter((v) => v.driver_id === me.profile.id);
  const base = tab === 'faellig' ? dueList : tab === 'mein' ? mine : rows ?? [];
  const shown = base.filter((v) => !q || `${v.plate} ${v.make} ${v.model} ${name(v.driver_id)}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <AppShell title="Fahrzeugverwaltung" back="/" actions={<>
      {!!rows?.length && <button className="btn" onClick={() => setRc('neu')}><Icon name="camera" size={18} />Beleg<span className="hide-s"> hochladen</span></button>}
      {edit && <button className="btn pri" onClick={() => setAdd(true)}><Icon name="plus" size={18} /><span className="hide-s">Neues Fahrzeug</span></button>}
    </>}>
      {remind.length > 0 && (
        <section className="card remind">
          <h2>Bald fällig</h2>
          <ul className="plain">
            {remind.flatMap((v) => [['MFK', v.mfk_date] as const, ['Service', v.service_date] as const].filter(([, d]) => due(d).level >= 2).map(([l, d]) => (
              <li key={v.id + l}><Link to={v.id}><b>{l} {v.plate}</b></Link> <span className={'pill ' + due(d).cls}>{due(d).text}</span></li>
            )))}
          </ul>
        </section>
      )}
      <div className="toolbar">
        <Tabs label="Filter" value={tab} onChange={setTab} items={[['alle', fleetAll ? 'Alle' : 'Zugeteilt', rows?.length], ...(mine.length ? [['mein', 'Mein Fahrzeug', mine.length] as ['mein', string, number]] : []), ['faellig', 'Fällig', dueList.length], ['belege', seesAll ? 'Belege' : 'Meine Belege']]} />
        {tab !== 'belege' && <SearchBox id="v-q" value={q} onChange={setQ} placeholder="Kennzeichen, Marke, Fahrer/in" />}
      </div>
      <ErrorBox msg={err} />
      {!rows && !err && <Spinner />}
      {tab !== 'belege' && rows && !rows.length && <Empty icon={moduleByKey('fahrzeuge')!.icon}>{fleetAll ? 'Noch keine Fahrzeuge erfasst.' : 'Ihnen ist noch kein Fahrzeug zugeteilt.'}{fleetAll && edit && ' Legen Sie oben rechts das erste an.'}</Empty>}
      {tab === 'belege' && rows && <ReceiptList ver={ver} onEdit={setRc} />}
      {tab !== 'belege' && rows && rows.length > 0 && (
        <div className="list fleet">
          {shown.map((v) => (
            <Link key={v.id} to={v.id} className={'li veh' + (vehicleDue(v) === 3 ? ' over' : '')}>
              <Plate v={v} />
              <span className="lmain"><b>{[v.make, v.model].filter(Boolean).join(' ') || 'Fahrzeug'}</b><span className="muted small">{[v.driver_id ? name(v.driver_id) : 'kein fester Fahrer', km(v.km)].filter(Boolean).join(' · ')}</span></span>
              <span className="row wrap dues"><DuePill label="MFK" date={v.mfk_date} /><DuePill label="Service" date={v.service_date} /></span>
            </Link>
          ))}
          {!shown.length && <p className="muted">{tab === 'faellig' ? 'Nichts fällig in den nächsten 30 Tagen.' : `Keine Treffer für «${q}».`}</p>}
        </div>
      )}
      {add && <VehicleDialog onClose={() => setAdd(false)} onSaved={(v) => { setAdd(false); toast(`${v.plate} erfasst.`); nav(v.id); }} />}
      {rc && rows && <ReceiptDialog vehicles={rows} initial={rc === 'neu' ? undefined : rc} onClose={() => setRc(null)}
        onDone={(m) => { setRc(null); toast(m); setVer((n) => n + 1); void reload(); if (rc === 'neu') setTab('belege'); }} />}
    </AppShell>
  );
}

function Detail({ edit, del: mayDel }: ModProps) {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const { name } = usePeople();
  const one = useRows<Vehicle>('vehicles', { eq: { id } });
  const [dlg, setDlg] = useState<null | 'edit' | 'log'>(null);
  const [ver, setVer] = useState(0);
  const [rc, setRc] = useState<VehicleReceipt | 'neu' | null>(null);
  const [rver, setRver] = useState(0);
  const { confirm, dialog } = useConfirm();
  const v = one.rows?.[0];
  if (one.rows && !v) return <AppShell title="Fahrzeug" back="/m/fahrzeuge"><Empty>Fahrzeug nicht gefunden.</Empty></AppShell>;
  if (!v) return <AppShell title="Fahrzeug" back="/m/fahrzeuge"><ErrorBox msg={one.err} />{!one.err && <Spinner />}</AppShell>;
  async function del() {
    if (!(await confirm(`Fahrzeug ${v!.plate} mit Protokoll löschen? Die Tankbelege bleiben mit dem Kennzeichen erhalten.`))) return;
    try { await backend.remove('vehicles', v!.id); if (v!.doc_path) await backend.removeFile(v!.doc_path).catch(() => undefined); toast('Fahrzeug gelöscht.'); nav('/m/fahrzeuge'); }
    catch (e) { toast((e as Error).message, true); }
  }
  return (
    <AppShell title={v.plate} back="/m/fahrzeuge" actions={edit && <button className="btn" onClick={() => setDlg('edit')}>Bearbeiten</button>}>
      <section className="card">
        <div className="vhead">
          <Plate v={v} />
          <div className="lmain"><h2>{[v.make, v.model].filter(Boolean).join(' ') || 'Fahrzeug'}</h2>
            <span className="muted">{v.driver_id ? `Fahrer/in: ${name(v.driver_id)}` : 'Kein fester Fahrer'}{v.km != null ? ` · ${km(v.km)}` : ''}</span></div>
          {edit && <button className="btn pri" onClick={() => setDlg('log')}>Service / MFK erfassen</button>}
        </div>
        <div className="row wrap dues"><DuePill label="MFK" date={v.mfk_date} /><DuePill label="Service" date={v.service_date} /></div>
        {v.insurance && <p className="muted small">Versicherung: {v.insurance}</p>}
        {v.notes && <p className="note">{v.notes}</p>}
      </section>
      <DocBox label="Fahrzeugausweis" path={v.doc_path} edit={edit} onChange={async (p) => { await backend.update('vehicles', v.id, { doc_path: p }); await one.reload(); }} />
      <ReceiptList vehicleId={v.id} ver={rver} onAdd={() => setRc('neu')} onEdit={setRc} />
      <ServiceLogs vehicleId={v.id} edit={edit} ver={ver} />
      {edit && mayDel && <div><button className="btn danger" onClick={() => void del()}>Fahrzeug löschen</button></div>}
      {dlg === 'edit' && <VehicleDialog initial={v} onClose={() => setDlg(null)} onSaved={() => { setDlg(null); toast('Gespeichert.'); void one.reload(); }} />}
      {dlg === 'log' && <ServiceDialog vehicle={v} onClose={() => setDlg(null)} onDone={() => { setDlg(null); setVer((n) => n + 1); void one.reload(); }} />}
      {rc && <ReceiptDialog vehicles={[v]} vehicleId={v.id} initial={rc === 'neu' ? undefined : rc} onClose={() => setRc(null)}
        onDone={(m) => { setRc(null); toast(m); setRver((n) => n + 1); void one.reload(); }} />}
      {dialog}
    </AppShell>
  );
}

function VehicleDialog({ initial, onClose, onSaved }: { initial?: Vehicle; onClose: () => void; onSaved: (v: Vehicle) => void }) {
  const asg = useAssign('fahrzeuge', initial?.driver_id, !initial);
  const [shared, setShared] = useState<string[]>(initial?.shared_with ?? []);
  const [f, setF] = useState({
    plate: initial?.plate ?? '', make: initial?.make ?? '', model: initial?.model ?? '', driver_id: initial ? initial.driver_id ?? '' : asg.start,
    km: initial?.km != null ? String(initial.km) : '', mfk_date: initial?.mfk_date ?? '', service_date: initial?.service_date ?? '', insurance: initial?.insurance ?? '', notes: initial?.notes ?? ''
  });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((o) => ({ ...o, [k]: e.target.value }));
  async function save() {
    setErr(null);
    // «zh555101» → «ZH 555 101»
    const raw = f.plate.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const m = raw.match(/^([A-Z]{2})(\d{1,6})$/);
    const plate = m ? `${m[1]} ${m[2].length > 3 ? m[2].slice(0, -3) + ' ' + m[2].slice(-3) : m[2]}` : f.plate.trim().toUpperCase();
    const kmN = f.km ? Number(f.km.replace(/['’\s]/g, '')) : null;
    if (kmN != null && (!Number.isInteger(kmN) || kmN < 0)) { setErr('Bitte den Kilometerstand prüfen.'); return; }
    setBusy(true);
    try {
      const row = clean({ ...f, plate, km: kmN, driver_id: f.driver_id || null, mfk_date: f.mfk_date || null, service_date: f.service_date || null,
        ...(asg.all ? { shared_with: shared.filter((x) => x !== f.driver_id) } : {}) });
      if (initial) { await backend.update('vehicles', initial.id, row); onSaved({ ...initial, ...row } as Vehicle); }
      else onSaved(await backend.insert<Vehicle>('vehicles', row));
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  return (
    <Modal title={initial ? 'Fahrzeug bearbeiten' : 'Neues Fahrzeug'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="veh" disabled={busy}>Speichern</button></>}>
      <form id="veh" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="row2">
          <div className="fl"><label htmlFor="v-p">Kennzeichen *</label><input id="v-p" required value={f.plate} onChange={set('plate')} placeholder="ZH 123 456" autoCapitalize="characters" /></div>
          <div className="fl"><label htmlFor="v-d">Fahrer/in</label><select id="v-d" value={f.driver_id} onChange={set('driver_id')} disabled={asg.fixed} title={asg.fixed ? 'Zuteilen dürfen der Admin und Personen, die alle Fahrzeuge sehen.' : undefined}>{(asg.all || asg.fixed) && <option value="">– kein fester –</option>}{asg.options.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></div>
        </div>
        <div className="row2">
          <div className="fl"><label htmlFor="v-m">Marke</label><input id="v-m" value={f.make} onChange={set('make')} placeholder="z. B. VW" /></div>
          <div className="fl"><label htmlFor="v-t">Modell</label><input id="v-t" value={f.model} onChange={set('model')} placeholder="z. B. Crafter Kastenwagen" /></div>
        </div>
        <div className="row3">
          <div className="fl"><label htmlFor="v-f">Nächste MFK</label><input id="v-f" type="date" value={f.mfk_date} onChange={set('mfk_date')} /></div>
          <div className="fl"><label htmlFor="v-s">Nächster Service</label><input id="v-s" type="date" value={f.service_date} onChange={set('service_date')} /></div>
          <div className="fl"><label htmlFor="v-k">Kilometerstand</label><input id="v-k" inputMode="numeric" value={f.km} onChange={set('km')} /></div>
        </div>
        <div className="fl"><label htmlFor="v-i">Versicherung</label><input id="v-i" value={f.insurance} onChange={set('insurance')} placeholder="Gesellschaft, Policennummer" /></div>
        <div className="fl"><label htmlFor="v-n">Notizen</label><textarea id="v-n" rows={2} value={f.notes} onChange={set('notes')} placeholder="z. B. Pikettfahrzeug, Ladekabel im Kofferraum" /></div>
        {asg.all && <ShareField value={shared} onChange={setShared} owner={f.driver_id} label="das Fahrzeug samt Belegen" />}
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}
