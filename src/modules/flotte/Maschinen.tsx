import { useMemo, useState } from 'react';
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Empty, SearchBox, Tabs, useConfirm } from '../../components/kit';
import { ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { Customer, Job, Machine, Site } from '../../lib/data';
import { dateCH } from '../../lib/format';
import { useRows, usePeople } from '../../lib/hooks';
import { canUse, moduleByKey, seesAll } from '../../lib/modules';
import type { ModProps } from '../../pages/ModulePage';
import { JobDialog } from '../einsatz/JobDialog';
import { JOB_STATUS, clean, today } from '../shared';
import { PLANT_KINDS, isPlant, makerModel, warranty } from './anlagen';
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

/** Kunden und Einsatzorte für Anlagen (nur lesen; ohne passendes Modul leer) */
function usePlaces(on = true) {
  const customers = useRows<Customer>('customers', { order: ['name', 'asc'] }, on);
  const sites = useRows<Site>('sites', { order: ['name', 'asc'] }, on);
  return useMemo(() => {
    const c = new Map((customers.rows ?? []).map((x) => [x.id, x])), s = new Map((sites.rows ?? []).map((x) => [x.id, x]));
    return { customers: customers.rows ?? [], sites: sites.rows ?? [], cust: (id?: string | null) => (id ? c.get(id) : undefined), site: (id?: string | null) => (id ? s.get(id) : undefined),
      reload: () => { void customers.reload(); void sites.reload(); } };
  }, [customers, sites]);
}
/** «Hotel Seeblick AG, Hauptgebäude» */
const placeOf = (m: Machine, pl: ReturnType<typeof usePlaces>) => [pl.cust(m.customer_id)?.name, pl.site(m.site_id)?.name].filter(Boolean).join(', ');

function List({ edit }: ModProps) {
  const nav = useNavigate();
  const me = useMe();
  const { rows, err } = useRows<Machine>('machines', { order: ['name', 'asc'] });
  const { name } = usePeople();
  const pl = usePlaces();
  const [sp, setSp] = useSearchParams();
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<'alle' | 'eigene' | 'anlagen' | 'faellig'>('alle');
  // «+ Anlage» beim Kunden: Dialog mit diesem Kunden öffnen
  const [add, setAdd] = useState<boolean | string>(() => (edit && sp.get('kunde')) || false);
  const dueList = (rows ?? []).filter((m) => due(m.service_date).level >= 2);
  // Hinweis «Wartung fällig»: wer nur sehen darf, bekommt nur die eigenen Geräte (wie auf der Startseite)
  const remind = edit ? dueList : dueList.filter((m) => m.assignee_id === me.profile.id);
  // Anlagen bei Kunden: eigene Filter erst, wenn es welche gibt
  const plants = (rows ?? []).filter(isPlant), own = (rows ?? []).filter((m) => !isPlant(m));
  const base = tab === 'faellig' ? dueList : tab === 'anlagen' ? plants : tab === 'eigene' ? own : rows ?? [];
  const shown = base.filter((m) => !q || `${m.name} ${m.kind} ${m.serial} ${m.location} ${name(m.assignee_id)} ${placeOf(m, pl)} ${makerModel(m)}`.toLowerCase().includes(q.toLowerCase()));
  const closeAdd = () => { setAdd(false); if (sp.get('kunde')) setSp({}, { replace: true }); };
  return (
    <AppShell title="Maschinenverwaltung" back="/" actions={edit && <button className="btn pri" onClick={() => setAdd(true)}><Icon name="plus" size={18} /><span className="hide-s">Neue Maschine</span></button>}>
      {remind.length > 0 && (
        <section className="card remind">
          <h2>Wartung fällig</h2>
          <ul className="plain">{remind.map((m) => <li key={m.id}><Link to={m.id}><b>{m.name}</b></Link> <span className={'pill ' + due(m.service_date).cls}>{due(m.service_date).text}</span></li>)}</ul>
        </section>
      )}
      <div className="toolbar">
        <Tabs label="Filter" value={tab} onChange={setTab} items={[['alle', seesAll(me, 'maschinen') ? 'Alle' : 'Zugeteilt', rows?.length],
          ...(plants.length ? [['eigene', 'Eigene Geräte', own.length], ['anlagen', 'Anlagen bei Kunden', plants.length]] as ['eigene' | 'anlagen', string, number][] : []),
          ['faellig', 'Wartung fällig', dueList.length]]} />
        <SearchBox id="m-q" value={q} onChange={setQ} placeholder={plants.length ? 'Name, Art, Kunde, Hersteller, Standort' : 'Name, Art, Seriennummer, Standort'} />
      </div>
      <ErrorBox msg={err} />
      {!rows && !err && <Spinner />}
      {rows && !rows.length && <Empty icon={moduleByKey('maschinen')!.icon}>{seesAll(me, 'maschinen') ? 'Noch keine Maschinen erfasst.' : 'Ihnen ist noch keine Maschine zugeteilt.'}{seesAll(me, 'maschinen') && edit && ' Legen Sie oben rechts die erste an.'}</Empty>}
      {rows && rows.length > 0 && (
        <div className="list fleet">
          {shown.map((m) => (
            <Link key={m.id} to={m.id} className={'li mach' + (due(m.service_date).level === 3 ? ' over' : '')}>
              <span className="lmain"><b>{m.name}</b><span className="muted small">{(isPlant(m)
                ? [m.kind, placeOf(m, pl) || 'Anlage beim Kunden', makerModel(m), m.assignee_id ? name(m.assignee_id) : null]
                : [m.kind, m.serial, m.location, m.assignee_id ? name(m.assignee_id) : null]).filter(Boolean).join(' · ') || '–'}</span></span>
              <span className="row wrap dues"><DuePill label="Wartung" date={m.service_date} /></span>
            </Link>
          ))}
          {!shown.length && <p className="muted">{tab === 'faellig' ? 'Keine Wartung in den nächsten 30 Tagen fällig.' : q ? `Keine Treffer für «${q}».` : 'Keine Einträge.'}</p>}
        </div>
      )}
      {add && <MachineDialog customerId={typeof add === 'string' ? add : undefined} pl={pl} onClose={closeAdd} onSaved={(m) => { setAdd(false); toast(`${m.name} erfasst.`); nav(m.id, { replace: !!sp.get('kunde') }); }} />}
    </AppShell>
  );
}

function Detail({ edit, del: mayDel }: ModProps) {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const me = useMe();
  const { name, people } = usePeople();
  const one = useRows<Machine>('machines', { eq: { id } });
  const pl = usePlaces();
  const [dlg, setDlg] = useState<null | 'edit' | 'log' | 'job'>(null);
  const [ver, setVer] = useState(0);
  const { confirm, dialog } = useConfirm();
  const m = one.rows?.[0];
  // Wartungsaufträge zu dieser Anlage (mit der Einsatzplanung)
  const seeJobs = canUse(me, 'einsatzplanung'), planJobs = canUse(me, 'einsatzplanung', true);
  const jobs = useRows<Job>('jobs', { eq: { machine_id: id }, order: ['date', 'desc'], limit: 20 }, seeJobs);
  const dayJobs = useRows<Job>('jobs', { gte: ['date', today()] }, dlg === 'job');
  if (one.rows && !m) return <AppShell title="Maschine" back="/m/maschinen"><Empty>Maschine nicht gefunden.</Empty></AppShell>;
  if (!m) return <AppShell title="Maschine" back="/m/maschinen"><ErrorBox msg={one.err} />{!one.err && <Spinner />}</AppShell>;
  async function del() {
    if (!(await confirm(`«${m!.name}» mit Protokoll löschen?${isPlant(m!) ? ' Aufträge bleiben erhalten.' : ''}`))) return;
    try { await backend.remove('machines', m!.id); if (m!.doc_path) await backend.removeFile(m!.doc_path).catch(() => undefined); toast(isPlant(m!) ? 'Anlage gelöscht.' : 'Maschine gelöscht.'); nav('/m/maschinen'); }
    catch (e) { toast((e as Error).message, true); }
  }
  const plant = isPlant(m), c = pl.cust(m.customer_id), s = pl.site(m.site_id), w = warranty(m.warranty_until);
  const upcoming = (jobs.rows ?? []).filter((j) => j.date >= today() && j.status !== 'erledigt' && j.status !== 'abgesagt').reverse();
  const recent = (jobs.rows ?? []).filter((j) => !upcoming.includes(j)).slice(0, 5);
  return (
    <AppShell title={m.name} back="/m/maschinen" actions={edit && <button className="btn" onClick={() => setDlg('edit')}>Bearbeiten</button>}>
      <section className="card">
        <div className="vhead">
          <div className="lmain"><h2>{m.name}</h2>
            <span className="muted">{[m.kind, makerModel(m), m.serial && `SN ${m.serial}`].filter(Boolean).join(' · ') || '–'}</span>
            {plant && <span className="small plantat">{'Kunde: '}{c ? (canUse(me, 'kunden') ? <Link to={`/m/kunden/${c.id}`}><b>{c.name}</b></Link> : <b>{c.name}</b>) : 'Anlage beim Kunden'}{s ? ` · ${s.name}` : ''}</span>}
            <span className="muted small">{[m.location && `Standort: ${m.location}`, m.built_year && `Baujahr ${m.built_year}`, m.assignee_id && `Verantwortlich: ${name(m.assignee_id)}`].filter(Boolean).join(' · ')}</span></div>
          <span className="row wrap">
            {plant && planJobs && <button className="btn" onClick={() => setDlg('job')}>Wartungsauftrag planen</button>}
            {edit && <button className="btn pri" onClick={() => setDlg('log')}>Wartung erfassen</button>}
          </span>
        </div>
        <div className="row wrap dues"><DuePill label="Wartung" date={m.service_date} />{m.interval_months && <span className="pill">alle {m.interval_months} Monate</span>}{w && <span className={'pill ' + w.cls}>{w.text}</span>}</div>
        {m.notes && <p className="note">{m.notes}</p>}
      </section>
      {seeJobs && (plant || (jobs.rows ?? []).length > 0) && (
        <section className="card">
          <h2>Wartungsaufträge</h2>
          {jobs.rows && !jobs.rows.length && <p className="muted">Noch keine Aufträge zu dieser Anlage.{planJobs && ' Mit «Wartungsauftrag planen» einplanen; ist der Auftrag erledigt, steht die Wartung automatisch im Protokoll.'}</p>}
          {[...upcoming, ...recent].map((j) => (
            <Link key={j.id} to={`/m/einsatzplanung/auftrag/${j.id}`} className="jrow">
              <span className="jdate">{dateCH(j.date)}<br /><span className="muted small">{j.start_time}–{j.end_time}</span></span>
              <span className="lmain"><b>{j.title}</b><span className="muted small">{j.assignee_id ? name(j.assignee_id) : 'Noch nicht zugeteilt'}</span></span>
              <span className={'pill ' + (j.status === 'erledigt' ? 'blue' : JOB_STATUS[j.status][1])}>{JOB_STATUS[j.status][0]}</span>
            </Link>
          ))}
        </section>
      )}
      <DocBox label="Anleitung / Prüfprotokoll" path={m.doc_path} edit={edit} onChange={async (p) => { await backend.update('machines', m.id, { doc_path: p }); await one.reload(); }} />
      <ServiceLogs machineId={m.id} edit={edit} ver={ver} />
      {edit && mayDel && <div><button className="btn danger" onClick={() => void del()}>{plant ? 'Anlage löschen' : 'Maschine löschen'}</button></div>}
      {dlg === 'edit' && <MachineDialog initial={m} pl={pl} onClose={() => setDlg(null)} onSaved={() => { setDlg(null); toast('Gespeichert.'); void one.reload(); }} />}
      {dlg === 'job' && dayJobs.rows && (
        <JobDialog draft={{ customer_id: m.customer_id ?? undefined, site_id: m.site_id ?? undefined, machine_id: m.id, title: `Wartung: ${m.name}`, notes: [m.location && `Standort: ${m.location}`, makerModel(m)].filter(Boolean).join(' · ') || undefined,
          contact_name: s?.contact_name ?? undefined, contact_phone: s?.contact_phone ?? undefined, contact_email: s?.contact_email ?? undefined }}
          customers={pl.customers} sites={pl.sites} people={people} jobs={dayJobs.rows} onClose={() => setDlg(null)} onData={pl.reload}
          onSaved={(j) => { setDlg(null); toast(`Wartungsauftrag am ${dateCH(j.date)} geplant.`); void jobs.reload(); }} />
      )}
      {dlg === 'log' && <ServiceDialog machine={m} onClose={() => setDlg(null)} onDone={() => { setDlg(null); setVer((n) => n + 1); void one.reload(); }} />}
      {dialog}
    </AppShell>
  );
}

function MachineDialog({ initial, customerId, pl, onClose, onSaved }: { initial?: Machine; customerId?: string; pl: ReturnType<typeof usePlaces>; onClose: () => void; onSaved: (m: Machine) => void }) {
  const asg = useAssign('maschinen', initial?.assignee_id, !initial);
  const [shared, setShared] = useState<string[]>(initial?.shared_with ?? []);
  // Eigenes Gerät oder Anlage beim Kunden (Kunde, Einsatzort/Liegenschaft); Kunden nur, wenn man sie lesen darf
  const [plant, setPlant] = useState(initial ? isPlant(initial) : !!customerId);
  const [cust, setCust] = useState(initial?.customer_id ?? customerId ?? '');
  const [site, setSite] = useState(initial?.site_id ?? '');
  const [f, setF] = useState({
    name: initial?.name ?? '', kind: initial?.kind ?? '', serial: initial?.serial ?? '', location: initial?.location ?? '', assignee_id: initial ? initial.assignee_id ?? '' : asg.start,
    service_date: initial?.service_date ?? '', interval_months: initial?.interval_months != null ? String(initial.interval_months) : '12', notes: initial?.notes ?? '',
    maker: initial?.maker ?? '', model: initial?.model ?? '', built_year: initial?.built_year != null ? String(initial.built_year) : '', warranty_until: initial?.warranty_until ?? ''
  });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((o) => ({ ...o, [k]: e.target.value }));
  const custSites = pl.sites.filter((x) => x.customer_id === cust);
  const canPlant = pl.customers.length > 0 || plant;
  const what = plant ? 'Anlage' : 'Maschine';
  async function save() {
    setErr(null);
    const iv = f.interval_months ? Number(f.interval_months) : null;
    if (iv != null && (!Number.isInteger(iv) || iv < 1 || iv > 120)) { setErr('Intervall: 1 bis 120 Monate.'); return; }
    const by = f.built_year.trim() ? Number(f.built_year.trim()) : null;
    if (by != null && (!Number.isInteger(by) || by < 1900 || by > 2100)) { setErr('Baujahr: vierstellig, z. B. 2018.'); return; }
    if (plant && !cust) { setErr('Bitte den Kunden wählen, bei dem die Anlage steht.'); return; }
    setBusy(true);
    try {
      const row = clean({ ...f, interval_months: iv, assignee_id: f.assignee_id || null, service_date: f.service_date || null, built_year: by, warranty_until: f.warranty_until || null,
        customer_id: plant ? cust : null, site_id: plant ? site || null : null,
        ...(asg.all ? { shared_with: shared.filter((x) => x !== f.assignee_id) } : {}) });
      if (initial) { await backend.update('machines', initial.id, row); onSaved({ ...initial, ...row } as Machine); }
      else onSaved(await backend.insert<Machine>('machines', row));
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  return (
    <Modal title={initial ? `${what} bearbeiten` : `Neue ${what}`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="mach" disabled={busy}>Speichern</button></>}>
      <form id="mach" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {canPlant && (
          <div className="fl"><span className="flab" id="mc-pl">Was wird erfasst?</span>
            <div className="seg" role="radiogroup" aria-labelledby="mc-pl">
              <button type="button" role="radio" aria-checked={!plant} className={!plant ? 'on' : ''} onClick={() => setPlant(false)}>Eigenes Gerät</button>
              <button type="button" role="radio" aria-checked={plant} className={plant ? 'on' : ''} onClick={() => setPlant(true)}>Anlage beim Kunden</button>
            </div>
            {plant && <span className="muted small">Heizung, Lift, Lüftung, Brandschutz usw. Wartungsaufträge lassen sich direkt aus der Anlage planen.</span>}
          </div>
        )}
        {plant && (
          <div className="row2">
            <div className="fl"><label htmlFor="mc-c">Kunde *</label>
              <select id="mc-c" required value={cust} onChange={(e) => { setCust(e.target.value); setSite(''); }}>
                <option value="">– Kunde wählen –</option>
                {pl.customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select></div>
            <div className="fl"><label htmlFor="mc-o">Einsatzort / Liegenschaft</label>
              <select id="mc-o" value={site} onChange={(e) => setSite(e.target.value)} disabled={!cust}>
                <option value="">{custSites.length ? '– wählen –' : '– keiner –'}</option>
                {custSites.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select></div>
          </div>
        )}
        <div className="fl"><label htmlFor="mc-n">Bezeichnung *</label><input id="mc-n" required value={f.name} onChange={set('name')} placeholder={plant ? 'z. B. Heizung Haus A' : 'z. B. Rückensprühgerät 15 l'} /></div>
        <div className="row2">
          <div className="fl"><label htmlFor="mc-k">Art</label><input id="mc-k" list="mc-kl" value={f.kind} onChange={set('kind')} /><datalist id="mc-kl">{(plant ? PLANT_KINDS : KINDS).map((k) => <option key={k} value={k} />)}</datalist></div>
          <div className="fl"><label htmlFor="mc-s">Seriennummer</label><input id="mc-s" value={f.serial} onChange={set('serial')} /></div>
        </div>
        <div className="row2">
          <div className="fl"><label htmlFor="mc-mk">Hersteller</label><input id="mc-mk" value={f.maker} onChange={set('maker')} maxLength={120} placeholder={plant ? 'z. B. Hoval, Schindler' : ''} /></div>
          <div className="fl"><label htmlFor="mc-md">Modell / Typ</label><input id="mc-md" value={f.model} onChange={set('model')} maxLength={120} /></div>
        </div>
        <div className="row2">
          <div className="fl"><label htmlFor="mc-l">Standort</label><input id="mc-l" value={f.location} onChange={set('location')} placeholder={plant ? 'z. B. Heizraum UG, Dach, Liftschacht' : 'z. B. Werkstatt, Fahrzeug ZH 555 101'} /></div>
          <div className="fl"><label htmlFor="mc-a">Verantwortlich</label><select id="mc-a" value={f.assignee_id} onChange={set('assignee_id')} disabled={asg.fixed} title={asg.fixed ? 'Zuteilen dürfen der Admin und Personen, die alle Maschinen sehen.' : undefined}>{(asg.all || asg.fixed) && <option value="">– niemand –</option>}{asg.options.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></div>
        </div>
        <div className="row2">
          <div className="fl"><label htmlFor="mc-d">Nächste Wartung / Prüfung</label><input id="mc-d" type="date" value={f.service_date} onChange={set('service_date')} /></div>
          <div className="fl"><label htmlFor="mc-i">Intervall (Monate)</label><input id="mc-i" inputMode="numeric" value={f.interval_months} onChange={set('interval_months')} /><span className="muted small">Leer = keine regelmässige Wartung</span></div>
        </div>
        <div className="row2">
          <div className="fl"><label htmlFor="mc-y">Baujahr</label><input id="mc-y" inputMode="numeric" maxLength={4} value={f.built_year} onChange={set('built_year')} placeholder="z. B. 2018" /></div>
          <div className="fl"><label htmlFor="mc-g">Garantie bis</label><input id="mc-g" type="date" value={f.warranty_until} onChange={set('warranty_until')} /></div>
        </div>
        <div className="fl"><label htmlFor="mc-x">Notizen</label><textarea id="mc-x" rows={2} value={f.notes} onChange={set('notes')} /></div>
        {asg.all && <ShareField value={shared} onChange={setShared} owner={f.assignee_id} label={plant ? 'die Anlage' : 'die Maschine'} />}
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}
