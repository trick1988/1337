import { useState } from 'react';
import { Link, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Empty, SearchBox, Tabs, useConfirm } from '../../components/kit';
import { ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { Machine } from '../../lib/data';
import { useRows, usePeople } from '../../lib/hooks';
import { moduleByKey, seesAll } from '../../lib/modules';
import type { ModProps } from '../../pages/ModulePage';
import { clean } from '../shared';
import { DocBox, DuePill, ServiceDialog, ServiceLogs, ShareField, due, useAssign } from './common';

export default function Maschinen(p: ModProps) {
  return (
    <Routes>
      <Route index element={<List {...p} />} />
      <Route path=":id" element={<Detail {...p} />} />
    </Routes>
  );
}

const KINDS = ['Sprühgerät', 'ULV-Gerät', 'Hebebühne', 'Leiter', 'Messgerät', 'Staubsauger', 'Generator', 'Werkzeug'];

function List({ edit }: ModProps) {
  const nav = useNavigate();
  const me = useMe();
  const { rows, err } = useRows<Machine>('machines', { order: ['name', 'asc'] });
  const { name } = usePeople();
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<'alle' | 'faellig'>('alle');
  const [add, setAdd] = useState(false);
  const dueList = (rows ?? []).filter((m) => due(m.service_date).level >= 2);
  // Hinweis «Wartung fällig»: wer nur sehen darf, bekommt nur die eigenen Geräte (wie auf der Startseite)
  const remind = edit ? dueList : dueList.filter((m) => m.assignee_id === me.profile.id);
  const shown = (tab === 'faellig' ? dueList : rows ?? []).filter((m) => !q || `${m.name} ${m.kind} ${m.serial} ${m.location} ${name(m.assignee_id)}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <AppShell title="Maschinenverwaltung" back="/" actions={edit && <button className="btn pri" onClick={() => setAdd(true)}><Icon name="plus" size={18} /><span className="hide-s">Neue Maschine</span></button>}>
      {remind.length > 0 && (
        <section className="card remind">
          <h2>Wartung fällig</h2>
          <ul className="plain">{remind.map((m) => <li key={m.id}><Link to={m.id}><b>{m.name}</b></Link> <span className={'pill ' + due(m.service_date).cls}>{due(m.service_date).text}</span></li>)}</ul>
        </section>
      )}
      <div className="toolbar">
        <Tabs label="Filter" value={tab} onChange={setTab} items={[['alle', seesAll(me, 'maschinen') ? 'Alle' : 'Zugeteilt', rows?.length], ['faellig', 'Wartung fällig', dueList.length]]} />
        <SearchBox id="m-q" value={q} onChange={setQ} placeholder="Name, Art, Seriennummer, Standort" />
      </div>
      <ErrorBox msg={err} />
      {!rows && !err && <Spinner />}
      {rows && !rows.length && <Empty icon={moduleByKey('maschinen')!.icon}>{seesAll(me, 'maschinen') ? 'Noch keine Maschinen erfasst.' : 'Ihnen ist noch keine Maschine zugeteilt.'}{seesAll(me, 'maschinen') && edit && ' Legen Sie oben rechts die erste an.'}</Empty>}
      {rows && rows.length > 0 && (
        <div className="list fleet">
          {shown.map((m) => (
            <Link key={m.id} to={m.id} className={'li mach' + (due(m.service_date).level === 3 ? ' over' : '')}>
              <span className="lmain"><b>{m.name}</b><span className="muted small">{[m.kind, m.serial, m.location, m.assignee_id ? name(m.assignee_id) : null].filter(Boolean).join(' · ') || '–'}</span></span>
              <span className="row wrap dues"><DuePill label="Wartung" date={m.service_date} /></span>
            </Link>
          ))}
          {!shown.length && <p className="muted">{tab === 'faellig' ? 'Keine Wartung in den nächsten 30 Tagen fällig.' : `Keine Treffer für «${q}».`}</p>}
        </div>
      )}
      {add && <MachineDialog onClose={() => setAdd(false)} onSaved={(m) => { setAdd(false); toast(`${m.name} erfasst.`); nav(m.id); }} />}
    </AppShell>
  );
}

function Detail({ edit, del: mayDel }: ModProps) {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const { name } = usePeople();
  const one = useRows<Machine>('machines', { eq: { id } });
  const [dlg, setDlg] = useState<null | 'edit' | 'log'>(null);
  const [ver, setVer] = useState(0);
  const { confirm, dialog } = useConfirm();
  const m = one.rows?.[0];
  if (one.rows && !m) return <AppShell title="Maschine" back="/m/maschinen"><Empty>Maschine nicht gefunden.</Empty></AppShell>;
  if (!m) return <AppShell title="Maschine" back="/m/maschinen"><ErrorBox msg={one.err} />{!one.err && <Spinner />}</AppShell>;
  async function del() {
    if (!(await confirm(`«${m!.name}» mit Protokoll löschen?`))) return;
    try { await backend.remove('machines', m!.id); if (m!.doc_path) await backend.removeFile(m!.doc_path).catch(() => undefined); toast('Maschine gelöscht.'); nav('/m/maschinen'); }
    catch (e) { toast((e as Error).message, true); }
  }
  return (
    <AppShell title={m.name} back="/m/maschinen" actions={edit && <button className="btn" onClick={() => setDlg('edit')}>Bearbeiten</button>}>
      <section className="card">
        <div className="vhead">
          <div className="lmain"><h2>{m.name}</h2>
            <span className="muted">{[m.kind, m.serial && `SN ${m.serial}`].filter(Boolean).join(' · ') || '–'}</span>
            <span className="muted small">{[m.location && `Standort: ${m.location}`, m.assignee_id && `Verantwortlich: ${name(m.assignee_id)}`].filter(Boolean).join(' · ')}</span></div>
          {edit && <button className="btn pri" onClick={() => setDlg('log')}>Wartung erfassen</button>}
        </div>
        <div className="row wrap dues"><DuePill label="Wartung" date={m.service_date} />{m.interval_months && <span className="pill">alle {m.interval_months} Monate</span>}</div>
        {m.notes && <p className="note">{m.notes}</p>}
      </section>
      <DocBox label="Anleitung / Prüfprotokoll" path={m.doc_path} edit={edit} onChange={async (p) => { await backend.update('machines', m.id, { doc_path: p }); await one.reload(); }} />
      <ServiceLogs machineId={m.id} edit={edit} ver={ver} />
      {edit && mayDel && <div><button className="btn danger" onClick={() => void del()}>Maschine löschen</button></div>}
      {dlg === 'edit' && <MachineDialog initial={m} onClose={() => setDlg(null)} onSaved={() => { setDlg(null); toast('Gespeichert.'); void one.reload(); }} />}
      {dlg === 'log' && <ServiceDialog machine={m} onClose={() => setDlg(null)} onDone={() => { setDlg(null); setVer((n) => n + 1); void one.reload(); }} />}
      {dialog}
    </AppShell>
  );
}

function MachineDialog({ initial, onClose, onSaved }: { initial?: Machine; onClose: () => void; onSaved: (m: Machine) => void }) {
  const asg = useAssign('maschinen', initial?.assignee_id, !initial);
  const [shared, setShared] = useState<string[]>(initial?.shared_with ?? []);
  const [f, setF] = useState({
    name: initial?.name ?? '', kind: initial?.kind ?? '', serial: initial?.serial ?? '', location: initial?.location ?? '', assignee_id: initial ? initial.assignee_id ?? '' : asg.start,
    service_date: initial?.service_date ?? '', interval_months: initial?.interval_months != null ? String(initial.interval_months) : '12', notes: initial?.notes ?? ''
  });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((o) => ({ ...o, [k]: e.target.value }));
  async function save() {
    setErr(null);
    const iv = f.interval_months ? Number(f.interval_months) : null;
    if (iv != null && (!Number.isInteger(iv) || iv < 1 || iv > 120)) { setErr('Intervall: 1 bis 120 Monate.'); return; }
    setBusy(true);
    try {
      const row = clean({ ...f, interval_months: iv, assignee_id: f.assignee_id || null, service_date: f.service_date || null,
        ...(asg.all ? { shared_with: shared.filter((x) => x !== f.assignee_id) } : {}) });
      if (initial) { await backend.update('machines', initial.id, row); onSaved({ ...initial, ...row } as Machine); }
      else onSaved(await backend.insert<Machine>('machines', row));
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  return (
    <Modal title={initial ? 'Maschine bearbeiten' : 'Neue Maschine'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="mach" disabled={busy}>Speichern</button></>}>
      <form id="mach" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="fl"><label htmlFor="mc-n">Bezeichnung *</label><input id="mc-n" required value={f.name} onChange={set('name')} placeholder="z. B. Rückensprühgerät 15 l" /></div>
        <div className="row2">
          <div className="fl"><label htmlFor="mc-k">Art</label><input id="mc-k" list="mc-kl" value={f.kind} onChange={set('kind')} /><datalist id="mc-kl">{KINDS.map((k) => <option key={k} value={k} />)}</datalist></div>
          <div className="fl"><label htmlFor="mc-s">Seriennummer</label><input id="mc-s" value={f.serial} onChange={set('serial')} /></div>
        </div>
        <div className="row2">
          <div className="fl"><label htmlFor="mc-l">Standort</label><input id="mc-l" value={f.location} onChange={set('location')} placeholder="z. B. Werkstatt, Fahrzeug ZH 555 101" /></div>
          <div className="fl"><label htmlFor="mc-a">Verantwortlich</label><select id="mc-a" value={f.assignee_id} onChange={set('assignee_id')} disabled={asg.fixed} title={asg.fixed ? 'Zuteilen dürfen der Admin und Personen, die alle Maschinen sehen.' : undefined}>{(asg.all || asg.fixed) && <option value="">– niemand –</option>}{asg.options.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></div>
        </div>
        <div className="row2">
          <div className="fl"><label htmlFor="mc-d">Nächste Wartung / Prüfung</label><input id="mc-d" type="date" value={f.service_date} onChange={set('service_date')} /></div>
          <div className="fl"><label htmlFor="mc-i">Intervall (Monate)</label><input id="mc-i" inputMode="numeric" value={f.interval_months} onChange={set('interval_months')} /><span className="muted small">Leer = keine regelmässige Wartung</span></div>
        </div>
        <div className="fl"><label htmlFor="mc-x">Notizen</label><textarea id="mc-x" rows={2} value={f.notes} onChange={set('notes')} /></div>
        {asg.all && <ShareField value={shared} onChange={setShared} owner={f.assignee_id} label="die Maschine" />}
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}
