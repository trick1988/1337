import { useMemo, useState } from 'react';
import { Link, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Empty, SearchBox, Tabs, addr, mapsUrl, tel, useConfirm } from '../../components/kit';
import { ErrorBox, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import { crewOf, type Customer, type CustomerKind, type Job, type Machine, type Plan, type Site } from '../../lib/data';
import { dateCH } from '../../lib/format';
import { useRows, usePeople } from '../../lib/hooks';
import { canDelete, canUse, moduleByKey } from '../../lib/modules';
import type { ModProps } from '../../pages/ModulePage';
import { CUSTOMER_KIND, JOB_STATUS, today } from '../shared';
import { CustomerDialog, KIND_ICON, SiteDialog } from './dialogs';
import { CustomerDocs } from './Docs';
import { makerModel } from '../flotte/anlagen';
import { DuePill } from '../flotte/common';

export default function Kunden(p: ModProps) {
  return (
    <Routes>
      <Route index element={<List {...p} />} />
      <Route path=":id" element={<Detail {...p} />} />
    </Routes>
  );
}

function List({ edit }: ModProps) {
  const nav = useNavigate();
  const { rows, err, reload } = useRows<Customer>('customers', { order: ['name', 'asc'] });
  const sites = useRows<Site>('sites');
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<'alle' | CustomerKind>('alle');
  const [add, setAdd] = useState(false);
  const n = (k: CustomerKind) => (rows ?? []).filter((c) => c.kind === k).length;
  const count = useMemo(() => { const m = new Map<string, number>(); (sites.rows ?? []).forEach((s) => m.set(s.customer_id, (m.get(s.customer_id) ?? 0) + 1)); return m; }, [sites.rows]);
  const shown = (rows ?? []).filter((c) => (kind === 'alle' || c.kind === kind) && (!q || `${c.name} ${c.city} ${c.contact} ${c.zip} ${c.street}`.toLowerCase().includes(q.toLowerCase())));
  return (
    <AppShell title="Kunden" back="/" actions={edit && <button className="btn pri" onClick={() => setAdd(true)}><Icon name="plus" size={18} /><span className="hide-s">Neuer Kunde</span></button>}>
      <div className="toolbar">
        <Tabs label="Kundenart" value={kind} onChange={setKind} items={[['alle', 'Alle', rows?.length], ['liegenschaft', 'Liegenschaftskunden', n('liegenschaft')], ['privat', 'Privatpersonen', n('privat')], ['firma', 'Unternehmen', n('firma')]]} />
        <SearchBox id="k-q" value={q} onChange={setQ} placeholder="Name, Ort oder Ansprechperson" />
      </div>
      <ErrorBox msg={err} />
      {!rows && !err && <Spinner />}
      {rows && !rows.length && <Empty icon={moduleByKey('kunden')!.icon}>Noch keine Kunden erfasst.{edit && ' Legen Sie oben rechts den ersten an.'}</Empty>}
      {rows && rows.length > 0 && (
        <div className="list">
          {shown.map((c) => (
            <Link key={c.id} to={c.id} className="li">
              <span className={'av kav ' + c.kind} title={CUSTOMER_KIND[c.kind]}><svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={KIND_ICON[c.kind] ?? KIND_ICON.firma} /></svg></span>
              <span className="lmain"><b>{c.name}</b><span className="muted small">{[CUSTOMER_KIND[c.kind], [c.zip, c.city].filter(Boolean).join(' '), c.contact].filter(Boolean).join(' · ')}</span></span>
              <span className="pill">{count.get(c.id) ?? 0} {c.kind === 'liegenschaft' ? (count.get(c.id) === 1 ? 'Liegenschaft' : 'Liegenschaften') : count.get(c.id) === 1 ? 'Einsatzort' : 'Einsatzorte'}</span>
              <Icon name="chev" size={18} />
            </Link>
          ))}
          {!shown.length && <p className="muted">{q ? `Keine Treffer für «${q}».` : 'Keine Kunden in dieser Auswahl.'}</p>}
        </div>
      )}
      {add && <CustomerDialog onClose={() => setAdd(false)} onSaved={(c) => { setAdd(false); toast(`${c.name} ist erfasst.`); void reload(); nav(c.id); }} />}
    </AppShell>
  );
}

function Detail({ edit }: ModProps) {
  const { id = '' } = useParams();
  const me = useMe();
  const nav = useNavigate();
  const { name } = usePeople();
  const cust = useRows<Customer>('customers', { eq: { id } });
  const sites = useRows<Site>('sites', { eq: { customer_id: id }, order: ['name', 'asc'] });
  const seeJobs = canUse(me, 'einsatzplanung'), seePlans = canUse(me, 'monitoring');
  const jobs = useRows<Job>('jobs', { eq: { customer_id: id }, order: ['date', 'desc'], limit: 30 }, seeJobs);
  const plans = useRows<Plan>('plans', { eq: { customer_id: id } }, seePlans);
  // Anlagen beim Kunden (Maschinenverwaltung): Karte nur, wenn der Kunde Anlagen hat oder die Firma Anlagen führt
  const seePlants = canUse(me, 'maschinen'), addPlants = canUse(me, 'maschinen', true);
  const machines = useRows<Machine>('machines', { order: ['name', 'asc'] }, seePlants);
  const plants = (machines.rows ?? []).filter((m) => m.customer_id === id);
  const usesPlants = (machines.rows ?? []).some((m) => !!m.customer_id);
  const [dlg, setDlg] = useState<null | 'edit' | 'site' | Site>(null);
  const { confirm, dialog } = useConfirm();
  const c = cust.rows?.[0];

  if (cust.rows && !c) return <AppShell title="Kunde" back="/m/kunden"><Empty>Kunde nicht gefunden.</Empty></AppShell>;
  if (!c) return <AppShell title="Kunde" back="/m/kunden"><ErrorBox msg={cust.err} />{!cust.err && <Spinner />}</AppShell>;

  async function del() {
    if (!(await confirm(`${c!.name} mit allen Einsatzorten und Dokumenten löschen? Aufträge und Rechnungen bleiben erhalten.`))) return;
    try { await backend.remove('customers', c!.id); toast(`${c!.name} gelöscht.`); nav('/m/kunden'); } catch (e) { toast((e as Error).message, true); }
  }
  const upcoming = (jobs.rows ?? []).filter((j) => j.date >= today()).reverse();
  const past = (jobs.rows ?? []).filter((j) => j.date < today()).slice(0, 8);

  return (
    <AppShell title={c.name} back="/m/kunden" actions={edit && <button className="btn" onClick={() => setDlg('edit')}>Bearbeiten</button>}>
      <section className="card">
        <div className="dhead">
          <div><span className="pill blue">{CUSTOMER_KIND[c.kind]}</span><h2>{c.name}</h2>{c.contact && <p className="muted">{c.contact}</p>}</div>
        </div>
        <div className="facts">
          {addr(c) && <a href={mapsUrl(addr(c))} target="_blank" rel="noreferrer"><Icon d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5" size={18} />{addr(c)}</a>}
          {c.phone && <a href={tel(c.phone)}><Icon d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" size={18} />{c.phone}</a>}
          {c.email && <a href={'mailto:' + c.email}><Icon d="M3 6h18v12H3zM3 6l9 7 9-7" size={18} />{c.email}</a>}
        </div>
        {c.notes && <p className="note">{c.notes}</p>}
      </section>

      <section className="card">
        <div className="sechead"><h2>{c.kind === 'liegenschaft' ? 'Liegenschaften' : 'Einsatzorte'}</h2>{edit && <button className="btn sm" onClick={() => setDlg('site')}><Icon name="plus" size={16} />{c.kind === 'liegenschaft' ? 'Liegenschaft' : 'Einsatzort'}</button>}</div>
        {sites.rows && !sites.rows.length && <p className="muted">{c.kind === 'liegenschaft' ? 'Noch keine Liegenschaft. Neue Liegenschaften lassen sich auch direkt beim Auftrag erfassen.' : 'Noch kein Einsatzort. Beim Auftrag kann die Kundenadresse verwendet werden.'}</p>}
        <div className="sites">
          {(sites.rows ?? []).map((s) => (
            <div key={s.id} className="site">
              <div><b>{s.name}</b><br /><span className="muted small">{addr(s) || 'Keine Adresse'}</span></div>
              {(s.contact_name || s.contact_phone) && <div className="small">Vor Ort: {s.contact_name}{s.contact_phone && <> · <a href={tel(s.contact_phone)}>{s.contact_phone}</a></>}</div>}
              {s.notes && <div className="small muted">{s.notes}</div>}
              <div className="row wrap">
                {addr(s) && <a className="btn sm" href={mapsUrl(addr(s))} target="_blank" rel="noreferrer">Karte</a>}
                {edit && <button className="btn sm" onClick={() => setDlg(s)}>Bearbeiten</button>}
              </div>
            </div>
          ))}
        </div>
      </section>

      {seeJobs && (
        <section className="card">
          <div className="sechead"><h2>Aufträge</h2>{canUse(me, 'einsatzplanung', true) && <Link className="btn sm" to={`/m/einsatzplanung?neu=${c.id}`}><Icon name="plus" size={16} />Neuer Auftrag</Link>}</div>
          {jobs.rows && !jobs.rows.length && <p className="muted">Noch keine Aufträge.</p>}
          {[...upcoming, ...past].map((j) => (
            <Link key={j.id} to={`/m/einsatzplanung/auftrag/${j.id}`} className="jrow">
              <span className="jdate">{dateCH(j.date)}<br /><span className="muted small">{j.start_time}–{j.end_time}</span></span>
              <span className="lmain"><b>{j.title}</b><span className="muted small">{crewOf(j).map(name).join(', ')}</span></span>
              <span className={'pill ' + JOB_STATUS[j.status][1]}>{JOB_STATUS[j.status][0]}</span>
            </Link>
          ))}
        </section>
      )}

      {seePlants && (plants.length > 0 || (addPlants && usesPlants)) && (
        <section className="card">
          <div className="sechead"><h2>Anlagen</h2>{addPlants && <Link className="btn sm" to={`/m/maschinen?kunde=${c.id}`}><Icon name="plus" size={16} />Anlage</Link>}</div>
          {!plants.length && <p className="muted">Noch keine Anlagen bei diesem Kunden (z. B. Heizung, Lift, Lüftung, Brandschutz).</p>}
          {plants.map((m) => (
            <Link key={m.id} to={`/m/maschinen/${m.id}`} className="jrow">
              <span className="lmain"><b>{m.name}</b><span className="muted small">{[m.kind, sites.rows?.find((x) => x.id === m.site_id)?.name, makerModel(m)].filter(Boolean).join(' · ') || '–'}</span></span>
              <DuePill label="Wartung" date={m.service_date} />
            </Link>
          ))}
        </section>
      )}

      {seePlans && plans.rows && plans.rows.length > 0 && (
        <section className="card">
          <h2>Monitoringpläne</h2>
          {plans.rows.map((p) => <Link key={p.id} to={`/m/monitoring/${p.id}`} className="jrow"><span className="lmain"><b>{p.name}</b><span className="muted small">{p.kind === 'karte' ? 'Karte' : 'Gebäudeplan'}</span></span><Icon name="chev" size={18} /></Link>)}
        </section>
      )}
      {canUse(me, 'biozid') && (
        <section className="card">
          <h2>Biozid-Nachweis</h2>
          <Link to={`/m/biozid?kunde=${c.id}`} className="jrow"><span className="lmain"><b>Eingesetzte Mittel bei diesem Kunden</b><span className="muted small">Liste, PDF für Kontrollen und CSV</span></span><Icon name="chev" size={18} /></Link>
        </section>
      )}

      <CustomerDocs customer={c} sites={sites.rows ?? []} edit={edit} />

      {edit && canDelete(me, 'kunden') && <div><button className="btn danger" onClick={() => void del()}>Kunde löschen</button></div>}

      {dlg === 'edit' && <CustomerDialog initial={c} onClose={() => setDlg(null)} onSaved={() => { setDlg(null); toast('Gespeichert.'); void cust.reload(); }} />}
      {dlg === 'site' && <SiteDialog customer={c} onClose={() => setDlg(null)} onSaved={() => { setDlg(null); toast(c.kind === 'liegenschaft' ? 'Liegenschaft erfasst.' : 'Einsatzort erfasst.'); void sites.reload(); }} />}
      {dlg && typeof dlg === 'object' && <SiteDialog customer={c} initial={dlg} onClose={() => setDlg(null)} onSaved={() => { setDlg(null); toast('Gespeichert.'); void sites.reload(); }} />}
      {dialog}
    </AppShell>
  );
}
