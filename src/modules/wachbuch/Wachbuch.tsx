// Modul «Wachbuch»: Was auf einem Objekt geschieht, steht hier mit Uhrzeit und Person: Vorkommnisse, Feststellungen, Informationen,
// Dienstbeginn und -ende, Schichtübergaben. Die Zeit setzt die Datenbank, Einträge lassen sich nicht ändern (nur ergänzen oder mit Grund
// stornieren). Übergaben bestätigt die nächste Schicht mit «Gelesen». Dazu Dienstanweisungen pro Objekt mit Bestätigung pro Fassung,
// Bericht als PDF (auch für den Kunden, wahlweise mit den Kontrollrundgängen) und CSV.
// Die Regeln setzt die Datenbank: supabase/migrations/0038_wachbuch.sql. Link auf einen Eintrag: #/m/wachbuch?id=…
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Empty, SearchBox, Tabs } from '../../components/kit';
import { ErrorBox, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { CompanySettings, Customer, GuardEntry, GuardEntryNote, GuardEntryPhoto, GuardKind, GuardOrder, GuardOrderAck, Job, PatrolRun, PatrolScan, Site } from '../../lib/data';
import { openBlob } from '../../lib/files';
import { usePeople, useRows } from '../../lib/hooks';
import { canUse } from '../../lib/modules';
import type { ModProps } from '../../pages/ModulePage';
import { ObjectBar, ObjectChooser, useWorkObject } from '../ObjectChoice';
import { inObject, myJobsToday, objectLabel } from '../objekt';
import { today } from '../shared';
import { EntryDetail, EntryDialog, OrderDetail, OrderDialog, ReportDialog, type ReportChoice } from './dialogs';
import {
  KIND, KINDS, NO_FILTER, PERIODS, PRIORITY, SERVICES, byDay, dateCH, dayTitle, entriesCsv, filterEntries, fmtNo, guardStats, lateEntry, ordersToConfirm,
  periodFrom, shiftDay, timeCH, unreadHandovers, type EntryFilter, type Period
} from './wachbuch';

type View = 'eintraege' | 'anweisungen';
const BOOK = 'M12 2.5l7.5 3v6c0 4.6-3.2 8.6-7.5 10-4.3-1.4-7.5-5.4-7.5-10v-6zM9 9.5h6M9 13h6M9 16.5h3.5';
const PDF_ICON = 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6';
const CSV_ICON = 'M12 3v12M7 10l5 5 5-5M5 21h14';
const IN = 'M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3';
const OUT = 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9';
const HANDOVER = 'M17 3l4 4-4 4M21 7H9M7 21l-4-4 4-4M3 17h12';
const msg = (e: unknown) => (e as Error).message;
const fileSafe = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'Wachbuch';
/** Beginn eines Tages (Schweizer Zeit, grosszügig: ein Tag früher) als ISO-Zeitpunkt für die Abfrage */
const since = (day: string) => `${shiftDay(day, -1)}T00:00:00Z`;

export default function Wachbuch({ edit, del }: ModProps) {
  const me = useMe();
  const [sp, setSp] = useSearchParams();
  const view: View = sp.get('ansicht') === 'anweisungen' ? 'anweisungen' : 'eintraege';
  const param = (k: string, v: string | null) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }); };
  const openId = sp.get('id');
  const setOpen = (id: string | null) => param('id', id);

  const [f, setF] = useState<EntryFilter>(NO_FILTER);
  const now = today();
  // geladen werden mindestens die letzten 10 Tage (für Kennzahlen und ungelesene Übergaben), sonst der gewählte Zeitraum
  const from = periodFrom(f.period, now);
  const loadFrom = from && from < shiftDay(now, -9) ? from : f.period === 'alle' ? null : shiftDay(now, -9);
  const entries = useRows<GuardEntry>('guard_entries', loadFrom ? { gte: ['occurred_at', since(loadFrom)], order: ['occurred_at', 'desc'] } : { order: ['occurred_at', 'desc'], limit: 5000 });
  const reads = useRows<GuardEntryNote>('guard_entry_notes', { eq: { kind: 'gelesen', profile_id: me.profile.id }, gte: ['created_at', since(shiftDay(now, -14))] });
  const orders = useRows<GuardOrder>('guard_orders', { order: ['title', 'asc'] });
  const myAcks = useRows<GuardOrderAck>('guard_order_acks', { eq: { profile_id: me.profile.id } });
  const customers = useRows<Customer>('customers', { order: ['name', 'asc'] });
  const sites = useRows<Site>('sites');
  const { people } = usePeople();

  // Objekt zuerst: eigener Auftrag von heute oder Objekt; gilt auch in den Kontrollrundgängen
  const [obj, setObj] = useWorkObject();
  const jobs = useRows<Job>('jobs', { eq: { date: now } }, canUse(me, 'einsatzplanung'));
  const myJobs = myJobsToday(jobs.rows ?? [], me.profile.id, now);
  const choice = obj && obj !== 'alle' && customers.rows && !customers.rows.some((c) => c.id === obj.c) ? null : obj;
  const scope = choice && choice !== 'alle' ? choice : null;
  const objLabel = choice === 'alle' ? 'Alle Objekte' : choice ? objectLabel(choice, customers.rows ?? [], sites.rows ?? []) : '';
  const choose = !choice && !!customers.rows?.length;

  const [creating, setCreating] = useState<GuardKind | null>(null);
  const [order, setOrder] = useState<'neu' | GuardOrder | null>(null);
  const [report, setReport] = useState<ReportChoice | null>(null);

  const all = useMemo(() => (entries.rows ?? []).filter((e) => !scope || inObject(scope, e.customer_id, e.site_id)), [entries.rows, scope]);
  const objOrders = useMemo(() => orders.rows?.filter((o) => !scope || inObject(scope, o.customer_id, o.site_id)) ?? null, [orders.rows, scope]);
  const readIds = useMemo(() => new Set((reads.rows ?? []).map((n) => n.entry_id)), [reads.rows]);
  const unread = useMemo(() => unreadHandovers(all, readIds, me.profile.id, Date.now()), [all, readIds, me.profile.id]);
  const unreadIds = useMemo(() => new Set(unread.map((e) => e.id)), [unread]);
  const toConfirm = useMemo(() => ordersToConfirm(objOrders ?? [], myAcks.rows ?? [], me.profile.id), [objOrders, myAcks.rows, me.profile.id]);
  const shown = useMemo(() => filterEntries(all, f, me.profile.id, now, unreadIds), [all, f, me.profile.id, now, unreadIds]);
  const stats = guardStats(all, now, unread.length, toConfirm.length);
  const objects = useMemo(() => (customers.rows ?? []).filter((c) => all.some((e) => e.customer_id === c.id) || f.object === c.id), [customers.rows, all, f.object]);
  const writers = useMemo(() => people.filter((p) => p.id !== me.profile.id && all.some((e) => e.created_by === p.id)), [people, all, me.profile.id]);
  const filtered = f.period !== NO_FILTER.period || !!f.object || !!f.kind || !!f.person || !!f.q.trim() || f.unread;
  const cname = (id: string | null) => (id ? customers.rows?.find((c) => c.id === id)?.name ?? '' : '');

  const reload = () => { void entries.reload(); void reads.reload(); };
  const reloadOrders = () => { void orders.reload(); void myAcks.reload(); };

  function csv() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([entriesCsv(shown)], { type: 'text/csv;charset=utf-8' }));
    a.download = `Wachbuch_${fileSafe(me.company?.name ?? '')}_${now}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  async function pdfOne(e: GuardEntry) {
    try { await openBlob(() => berichtBlob(me, { single: e }), `Wachbuch_${fmtNo(e.no)}_${fileSafe(e.title)}.pdf`); }
    catch (x) { toast(msg(x), true); }
  }
  async function pdfMany(c: ReportChoice) {
    const obj = c.customer ? cname(c.customer) : 'Alle Objekte';
    await openBlob(() => berichtBlob(me, { choice: c, object: obj }), `Wachbuch_${fileSafe(obj)}_${c.from}_${c.to}.pdf`);
    setReport(null);
  }

  const filters = (
    <div className="rfilter" aria-label="Filter">
      <label className="sr" htmlFor="wf-period">Zeitraum</label>
      <select id="wf-period" value={f.period} onChange={(e) => setF((o) => ({ ...o, period: e.target.value as Period, unread: false }))}>
        {PERIODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
      {!scope && <>
        <label className="sr" htmlFor="wf-obj">Objekt</label>
        <select id="wf-obj" value={f.object} onChange={(e) => setF((o) => ({ ...o, object: e.target.value, unread: false }))}>
          <option value="">Alle Objekte</option>
          <option value="ohne">Ohne Objekt</option>
          {objects.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </>}
      <label className="sr" htmlFor="wf-kind">Art</label>
      <select id="wf-kind" value={f.kind} onChange={(e) => setF((o) => ({ ...o, kind: e.target.value as GuardKind | '', unread: false }))}>
        <option value="">Alle Arten</option>
        {KINDS.map((k) => <option key={k} value={k}>{KIND[k][0]}</option>)}
      </select>
      <label className="sr" htmlFor="wf-who">Erfasst von</label>
      <select id="wf-who" value={f.person} onChange={(e) => setF((o) => ({ ...o, person: e.target.value, unread: false }))}>
        <option value="">Alle Personen</option>
        <option value="ich">Von mir</option>
        {writers.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
      </select>
      <SearchBox id="wf-q" value={f.q} onChange={(q) => setF((o) => ({ ...o, q, unread: false }))} placeholder="Nr., Titel, Text, Objekt" />
      {filtered && <button className="linkbtn" onClick={() => setF(NO_FILTER)}>Filter zurücksetzen</button>}
    </div>
  );

  return (
    <AppShell title="Wachbuch" back="/">
      {choose && <ObjectChooser title="Für welches Objekt führen Sie das Wachbuch?"
        hint="Wählen Sie Ihren Auftrag oder das Objekt. Danach sehen Sie nur dessen Einträge und Dienstanweisungen, neue Einträge gehören automatisch dazu."
        customers={customers.rows ?? []} sites={sites.rows ?? []} jobs={myJobs} empty=""
        onPick={(o) => { setObj(o); setF(NO_FILTER); }} onAll={() => setObj('alle')} />}
      {!choose && <>
      {choice && <ObjectBar label={objLabel} onChange={() => { setObj(null); setF(NO_FILTER); }} />}
      <div className="toolbar row wrap wbbar">
        <button className="btn pri" onClick={() => setCreating('vorkommnis')}><Icon name="plus" size={18} />Neuer Eintrag</button>
        <button className="btn" onClick={() => setCreating('dienstbeginn')}><Icon d={IN} size={18} />Dienstbeginn</button>
        <button className="btn" onClick={() => setCreating('uebergabe')}><Icon d={HANDOVER} size={18} />Übergabe</button>
        <button className="btn" onClick={() => setCreating('dienstende')}><Icon d={OUT} size={18} />Dienstende</button>
      </div>
      <Tabs label="Ansicht" value={view} onChange={(v) => param('ansicht', v === 'eintraege' ? null : v)} items={[
        ['eintraege', 'Einträge'], ['anweisungen', 'Dienstanweisungen', toConfirm.length]
      ]} />
      <ErrorBox msg={entries.err ?? orders.err ?? customers.err} />

      {view === 'eintraege' && (
        <>
          {!entries.rows && !entries.err && <Spinner />}
          {entries.rows && (
            <>
              <div className="kpis wbkpis">
                <div className="kpi"><span>Heute</span><b>{stats.today}</b><span>{stats.today === 1 ? 'Eintrag' : 'Einträge'}</span></div>
                <div className={'kpi' + (stats.critical7 ? ' bad' : '')}><span>Kritisch (7 Tage)</span><b>{stats.critical7}</b></div>
                <button className={'kpi' + (stats.unread ? ' warnk' : '')} onClick={() => setF({ ...NO_FILTER, unread: true })} disabled={!stats.unread}
                  aria-label={`${stats.unread} ungelesene Übergaben anzeigen`}><span>Übergaben zu lesen</span><b>{stats.unread}</b></button>
                <button className={'kpi' + (stats.orders ? ' warnk' : '')} onClick={() => param('ansicht', 'anweisungen')}
                  aria-label={`${stats.orders} Dienstanweisungen zu bestätigen`}><span>Anweisungen zu bestätigen</span><b>{stats.orders}</b></button>
              </div>
              {unread.length > 0 && !f.unread && (
                <p className="dfmine">
                  <span><b>{unread.length === 1 ? '1 Übergabe' : `${unread.length} Übergaben`}</b> noch nicht gelesen.</span>
                  <button className="btn sm" onClick={() => setF({ ...NO_FILTER, unread: true })}>Anzeigen</button>
                </p>
              )}
              {f.unread && <p className="dfmine"><span>Angezeigt: Übergaben, die Sie noch nicht gelesen haben.</span>
                <button className="btn sm" onClick={() => setF(NO_FILTER)}>Alle Einträge</button></p>}
              {all.length > 0 && !f.unread && filters}
              {!all.length && f.period !== 'alle' && !filtered
                ? <Empty icon={BOOK}>
                  <p><b>{scope ? `Für ${objLabel} noch keine Einträge in den letzten Tagen.` : 'Noch keine Einträge in den letzten Tagen.'}</b> Halten Sie Dienstbeginn, Vorkommnisse, Feststellungen und die Übergabe an die nächste Schicht fest.
                    Die Uhrzeit setzt Trick2, ein Eintrag lässt sich danach nicht mehr ändern, nur ergänzen.</p>
                  <button className="btn pri" onClick={() => setCreating('vorkommnis')}><Icon name="plus" size={18} />Neuer Eintrag</button>
                </Empty>
                : <Liste list={shown} edit={edit} unread={unreadIds} today={now} onOpen={setOpen} onCsv={csv}
                  onPdf={() => setReport({ customer: scope ? scope.c : f.object && f.object !== 'ohne' ? f.object : '', from: from ?? shiftDay(now, -29), to: now, forCustomer: false, runs: canUse(me, 'rundgaenge') })} />}
            </>
          )}
        </>
      )}

      {view === 'anweisungen' && (
        <Anweisungen orders={objOrders} acks={myAcks.rows ?? []} me={me.profile.id} edit={edit} customers={customers.rows ?? []} sites={sites.rows ?? []}
          onNew={() => setOrder('neu')} onOpen={setOrder} />
      )}
      </>}

      {creating && <EntryDialog kind={creating} object={scope} customers={customers.rows ?? []} sites={sites.rows ?? []} onClose={() => setCreating(null)}
        onDone={(_e, m) => { setCreating(null); toast(m); reload(); }} />}
      {openId && <EntryDetail key={openId} id={openId} edit={edit} onClose={() => setOpen(null)} onChanged={reload} onPdf={(e) => void pdfOne(e)} />}
      {order === 'neu' && <OrderDialog object={scope} customers={customers.rows ?? []} sites={sites.rows ?? []} onClose={() => setOrder(null)}
        onDone={(o, m) => { setOrder(o); toast(m); reloadOrders(); }} />}
      {order && order !== 'neu' && <OrderDetail key={order.id + order.version} order={order} edit={edit} del={del} customers={customers.rows ?? []} sites={sites.rows ?? []}
        people={people} onClose={() => setOrder(null)} onChanged={reloadOrders} />}
      {report && <ReportDialog customers={customers.rows ?? []} initial={report} onClose={() => setReport(null)} onMake={pdfMany} />}
    </AppShell>
  );
}

// ---------- Einträge, Tag für Tag ----------
function Liste({ list, edit, unread, today: now, onOpen, onCsv, onPdf }: {
  list: GuardEntry[]; edit: boolean; unread: Set<string>; today: string; onOpen: (id: string) => void; onCsv: () => void; onPdf: () => void;
}) {
  const days = byDay(list);
  return (
    <>
      <div className="toolbar row wrap">
        <span className="muted small">{list.length} {list.length === 1 ? 'Eintrag' : 'Einträge'}</span>
        <span className="sp" />
        {edit && <button className="btn" onClick={onCsv} disabled={!list.length}><Icon d={CSV_ICON} size={18} />CSV</button>}
        <button className="btn" onClick={onPdf}><Icon d={PDF_ICON} size={18} />Bericht (PDF)</button>
      </div>
      {!list.length && <Empty icon={BOOK}><p><b>Keine Einträge für diese Auswahl.</b> Ändern Sie den Filter oder wählen Sie einen längeren Zeitraum.</p></Empty>}
      {days.map(({ day, entries }) => (
        <section key={day} className="card wbday" aria-label={dayTitle(day, now)}>
          <h2 className="wbdayh">{dayTitle(day, now)}<span className="muted small">{entries.length} {entries.length === 1 ? 'Eintrag' : 'Einträge'}</span></h2>
          <ol className="wblist">
            {entries.map((e) => (
              <li key={e.id} className={(e.voided_at ? 'off ' : '') + (e.priority === 'kritisch' && !e.voided_at ? 'crit' : '')}>
                <span className="wbtime">{timeCH(e.occurred_at)}</span>
                <div className="wbmain">
                  <button className="linkbtn" onClick={() => onOpen(e.id)}><b>{e.title}</b></button>
                  <div className="wbpills">
                    {e.title !== KIND[e.kind][0] && <span className={'pill ' + KIND[e.kind][1]}>{KIND[e.kind][0]}</span>}
                    {e.priority !== 'normal' && <span className={'pill ' + PRIORITY[e.priority][1]}>{PRIORITY[e.priority][0]}</span>}
                    {e.voided_at && <span className="pill red">Storniert</span>}
                    {unread.has(e.id) && <span className="pill amber">Ungelesen</span>}
                    {e.services.map((s) => <span key={s} className="pill">{SERVICES[s]}</span>)}
                    {edit && !e.customer_visible && !e.voided_at && <span className="pill">Intern</span>}
                  </div>
                  {e.body && <p className="wbbody">{e.body}</p>}
                  <div className="muted small">{[fmtNo(e.no), e.object_name, e.person_name, lateEntry(e) ? `erfasst ${timeCH(e.created_at)}${dateCH(e.created_at.slice(0, 10)) !== dateCH(e.occurred_at.slice(0, 10)) ? ' am ' + dateCH(e.created_at.slice(0, 10)) : ''}` : ''].filter(Boolean).join(' · ')}</div>
                </div>
                <button className="iconbtn" aria-label={`Eintrag ${fmtNo(e.no)} öffnen`} title="Öffnen" onClick={() => onOpen(e.id)}><Icon name="list" size={16} /></button>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </>
  );
}

// ---------- Dienstanweisungen ----------
function Anweisungen({ orders, acks, me, edit, customers, sites, onNew, onOpen }: {
  orders: GuardOrder[] | null; acks: GuardOrderAck[]; me: string; edit: boolean; customers: Customer[]; sites: Site[];
  onNew: () => void; onOpen: (o: GuardOrder) => void;
}) {
  if (!orders) return <Spinner />;
  const ok = (o: GuardOrder) => acks.some((a) => a.order_id === o.id && a.profile_id === me && a.version === o.version);
  const groups = customers.map((c) => ({ c, list: orders.filter((o) => o.customer_id === c.id) })).filter((g) => g.list.length);
  return (
    <>
      <div className="toolbar row wrap">
        <span className="muted small">Pro Objekt: Aufgaben, Zeiten, Verhalten bei Alarm, Ansprechpersonen. Bitte lesen und bestätigen.</span>
        <span className="sp" />
        {edit && <button className="btn pri" onClick={onNew}><Icon name="plus" size={18} />Neue Dienstanweisung</button>}
      </div>
      {!orders.length && <Empty icon={BOOK}><p><b>Noch keine Dienstanweisungen.</b> {edit ? 'Legen Sie pro Objekt fest, was zu tun ist. Wer das Wachbuch nutzt, liest und bestätigt jede Fassung.' : 'Die Einsatzleitung legt sie pro Objekt fest.'}</p></Empty>}
      {groups.map(({ c, list }) => (
        <section key={c.id} className="card" aria-label={c.name}>
          <h2>{c.name}</h2>
          <ul className="wborders">
            {list.map((o) => (
              <li key={o.id}>
                <button className="linkbtn" onClick={() => onOpen(o)}><b>{o.title}</b></button>
                <span className="muted small">{[sites.find((s) => s.id === o.site_id)?.name, `Fassung ${o.version} vom ${dateCH(o.updated_at.slice(0, 10))}`, o.file_name ? 'mit Anhang' : ''].filter(Boolean).join(' · ')}</span>
                {ok(o) ? <span className="pill blue">Bestätigt</span> : <span className="pill amber">Zu bestätigen</span>}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

// ---------- Bericht ----------
/** PDF: ein Eintrag (Vorfallbericht) oder ein Zeitraum (mit Fotos, Nachträgen und auf Wunsch den Kontrollrundgängen) */
async function berichtBlob(me: ReturnType<typeof useMe>, o: { single?: GuardEntry; choice?: ReportChoice; object?: string }) {
  const [{ buildWachbuchPdf, periodText }, { loadLogo }, settings] = await Promise.all([
    import('./berichtPdf'), import('../../lib/logo'), backend.list<CompanySettings>('company_settings').catch(() => [] as CompanySettings[])
  ]);
  const cs = settings[0] ?? null;
  const c = o.choice;
  let entries: GuardEntry[];
  if (o.single) entries = [o.single];
  else {
    const q = { gte: ['occurred_at', since(c!.from)] as [string, string], lte: ['occurred_at', `${shiftDay(c!.to, 1)}T23:59:59Z`] as [string, string], order: ['occurred_at', 'asc'] as [string, 'asc'] };
    entries = await backend.list<GuardEntry>('guard_entries', c!.customer ? { ...q, eq: { customer_id: c!.customer } } : q);
    const { dayCH } = await import('./wachbuch');
    entries = entries.filter((e) => dayCH(e.occurred_at) >= c!.from && dayCH(e.occurred_at) <= c!.to && (!c!.forCustomer || (e.customer_visible && !e.voided_at)));
  }
  const ids = entries.map((e) => e.id);
  const chunks = <T,>(f: (part: string[]) => Promise<T[]>) => Promise.all(Array.from({ length: Math.ceil(ids.length / 100) }, (_x, i) => f(ids.slice(i * 100, i * 100 + 100)))).then((r) => r.flat());
  const [photos, notes] = await Promise.all([
    chunks((p) => backend.list<GuardEntryPhoto>('guard_entry_photos', { in: ['entry_id', p], order: ['created_at', 'asc'] })),
    chunks((p) => backend.list<GuardEntryNote>('guard_entry_notes', { in: ['entry_id', p], order: ['created_at', 'asc'] }))
  ]);
  let runs: { run: PatrolRun; done: number; defects: number }[] | undefined;
  if (c?.runs && canUse(me, 'rundgaenge')) {
    const q = { gte: ['started_at', since(c.from)] as [string, string], lte: ['started_at', `${shiftDay(c.to, 1)}T23:59:59Z`] as [string, string], order: ['started_at', 'asc'] as [string, 'asc'] };
    const { dayCH } = await import('./wachbuch');
    const list = (await backend.list<PatrolRun>('patrol_runs', c.customer ? { ...q, eq: { customer_id: c.customer } } : q))
      .filter((r) => dayCH(r.started_at) >= c.from && dayCH(r.started_at) <= c.to);
    const rids = list.map((r) => r.id);
    const scans: PatrolScan[] = [];
    for (let i = 0; i < rids.length; i += 100) scans.push(...await backend.list<PatrolScan>('patrol_scans', { in: ['run_id', rids.slice(i, i + 100)] }));
    runs = list.map((r) => {
      const s = scans.filter((x) => x.run_id === r.id);
      return { run: r, done: new Set(s.map((x) => x.checkpoint_id ?? x.id)).size, defects: s.filter((x) => x.result === 'mangel').length };
    });
  }
  return buildWachbuchPdf({
    company: { name: me.company?.name ?? 'Firma', address: me.company?.address ?? null }, cs, logo: await loadLogo(cs?.logo_path),
    entries, photos, notes, runs, single: !!o.single, forCustomer: !!c?.forCustomer,
    object: o.single ? o.single.object_name : o.object ?? 'Alle Objekte', period: c ? periodText(c.from, c.to) : '',
    by: me.profile.full_name, created: dateCH(today()), today: today(), photoUrl: (p) => backend.fileUrl(p)
  });
}
