// Modul «Objektbuch»: pro Objekt die Angaben vor Ort (Kontakt, Zutritt, Reinigungszeiten, Entsorgung, Putzraum), das Raumbuch
// (Geschoss, Raum, Raumart, Fläche, Bodenbelag), die Leistungen mit Intervall und Zeit (für einen Raum, eine Raumart oder das ganze
// Objekt), der Wochenplan für die Mitarbeitenden und – nur mit «bearbeiten» – die Kalkulation (Stundensatz, Zuschlag, Material → Preis
// pro Monat). PDFs: Leistungsverzeichnis (für den Kunden, auf Wunsch mit Preis) und Arbeitsplan (ohne Preise). CSV: Raumbuch, Leistungen.
// Die Regeln setzt die Datenbank: supabase/migrations/0042_objektbuch.sql. Link auf ein Objektbuch: #/m/objektbuch?id=…
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Empty, SearchBox, Tabs, useConfirm } from '../../components/kit';
import { ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { CompanySettings, Customer, ObjBook, ObjCalc, ObjRoom, ObjTask, Site } from '../../lib/data';
import { dateCH } from '../../lib/format';
import { openBlob } from '../../lib/files';
import { useRows } from '../../lib/hooks';
import type { ModProps } from '../../pages/ModulePage';
import { WD, WD_LONG, today } from '../shared';
import { BookDialog, CatalogDialog, RoomDialog, RoomsImport, TaskDialog } from './dialogs';
import {
  COVER, ROOM_KIND, byFloor, byKind, chf, copyTitle, execMinutes, filterBooks, fmtArea, fmtHours, fmtMin, fmtNum, freqText, groupTasks, monthMinutes, parseNum,
  price, roomsCsv, taskWarn, tasksCsv, totals, weekPlan, type PlanItem
} from './objektbuch';

export const BOOK_ICON = 'M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5zM5 19.5A1.5 1.5 0 0 0 6.5 21H19v-3M9 7h6M9 10.5h6M9 14h3.5';
const PDF_ICON = 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6';
const CSV_ICON = 'M4 4h16v16H4zM4 9.5h16M4 15h16M9.5 4v16';
const EDIT_ICON = 'M4 20h4l10.5-10.5-4-4L4 16zM13.5 6.5l4 4';
const COPY_ICON = 'M8 8h11v12H8zM5 16V4h11';
const msg = (e: unknown) => (e as Error).message;
const fileSafe = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'Objekt';
function download(name: string, text: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export default function Objektbuch({ edit, del }: ModProps) {
  const [sp, setSp] = useSearchParams();
  const openId = sp.get('id');
  const setOpen = (id: string | null) => { const n = new URLSearchParams(sp); if (id) n.set('id', id); else n.delete('id'); setSp(n, { replace: !id }); };
  const books = useRows<ObjBook>('obj_books', { order: ['title', 'asc'] });
  const customers = useRows<Customer>('customers', { order: ['name', 'asc'] });
  const sites = useRows<Site>('sites');
  const [q, setQ] = useState('');
  const [inactive, setInactive] = useState(false);
  const [editing, setEditing] = useState<{ b?: ObjBook } | null>(null);

  const all = books.rows ?? [];
  const shown = useMemo(() => filterBooks(all, q, inactive), [all, q, inactive]);
  const open = openId ? all.find((b) => b.id === openId) : undefined;

  return (
    <AppShell title="Objektbuch" back="/">
      <ErrorBox msg={books.err ?? customers.err} />
      {!books.rows && !books.err && <Spinner />}
      {books.rows && openId && !open && <Empty icon={BOOK_ICON}><p><b>Dieses Objektbuch gibt es nicht mehr.</b></p><button className="btn" onClick={() => setOpen(null)}>Alle Objektbücher</button></Empty>}
      {books.rows && open && <BookView key={open.id} book={open} all={all} edit={edit} del={del} onBack={() => setOpen(null)} onEdit={() => setEditing({ b: open })}
        onChanged={() => void books.reload()} onOpen={(id) => { void books.reload().then(() => setOpen(id)); }} />}
      {books.rows && !openId && (
        <>
          <div className="toolbar row wrap kybar">
            {edit && <button className="btn pri" onClick={() => setEditing({})}><Icon name="plus" size={18} />Neues Objektbuch</button>}
          </div>
          {all.length > 0 && (
            <div className="rfilter" aria-label="Filter">
              <SearchBox id="ob-q" value={q} onChange={setQ} placeholder="Objekt, Titel, Kontakt" />
              {all.some((b) => !b.active) && <label className="check"><input type="checkbox" checked={inactive} onChange={(e) => setInactive(e.target.checked)} /> Inaktive zeigen</label>}
            </div>
          )}
          {!all.length
            ? <Empty icon={BOOK_ICON}>
              <p><b>Noch keine Objektbücher.</b> {edit
                ? 'Legen Sie pro Objekt ein Objektbuch an: Räume mit Fläche, Leistungen mit Intervall, Wochenplan für das Personal und die Kalkulation für die Offerte.'
                : 'Die Einsatzleitung legt die Objektbücher an. Danach sehen Sie hier, was wann zu tun ist.'}</p>
              {edit && <button className="btn pri" onClick={() => setEditing({})}><Icon name="plus" size={18} />Neues Objektbuch</button>}
            </Empty>
            : !shown.length
              ? <Empty icon={BOOK_ICON}><p><b>Kein Objektbuch für diese Suche.</b></p></Empty>
              : <ul className="cards oblist">
                {shown.map((b) => (
                  <li key={b.id} className={'card' + (b.active ? '' : ' off')}>
                    <button className="linkbtn" onClick={() => setOpen(b.id)}><b>{b.object_name || 'Ohne Objekt'}</b></button>
                    <div>{b.title}{!b.active && <span className="pill">Inaktiv</span>}</div>
                    {(b.work_hours || b.contact) && <div className="muted small">{[b.work_hours, b.contact].filter(Boolean).join(' · ')}</div>}
                  </li>
                ))}
              </ul>}
        </>
      )}
      {editing && <BookDialog initial={editing.b} customers={customers.rows ?? []} sites={sites.rows ?? []} onClose={() => setEditing(null)}
        onDone={(b, t) => { const neu = !editing.b; setEditing(null); toast(t); void books.reload().then(() => { if (neu) setOpen(b.id); }); }} />}
    </AppShell>
  );
}

type Tab = 'objekt' | 'raeume' | 'leistungen' | 'plan' | 'kalk';

function BookView({ book, all, edit, del, onBack, onEdit, onChanged, onOpen }: {
  book: ObjBook; all: ObjBook[]; edit: boolean; del: boolean; onBack: () => void; onEdit: () => void; onChanged: () => void; onOpen: (id: string) => void;
}) {
  const me = useMe();
  const rooms = useRows<ObjRoom>('obj_rooms', { eq: { book_id: book.id }, order: ['sort', 'asc'] });
  const tasks = useRows<ObjTask>('obj_tasks', { eq: { book_id: book.id }, order: ['sort', 'asc'] });
  const calc = useRows<ObjCalc>('obj_calc', { eq: { book_id: book.id } }, edit);
  const [tab, setTab] = useState<Tab>('leistungen');
  const [room, setRoom] = useState<{ r?: ObjRoom } | null>(null);
  const [imp, setImp] = useState(false);
  const [task, setTask] = useState<{ t?: ObjTask; scope?: string } | null>(null);
  const [cat, setCat] = useState(false);
  const [pdf, setPdf] = useState(false);
  const [busy, setBusy] = useState(false);
  const { confirm, dialog } = useConfirm();
  const R = rooms.rows ?? [], T = tasks.rows ?? [], C = calc.rows?.[0] ?? null;
  const tot = totals(R, T);
  const pr = C ? price(C, tot.minMonth, tot.area) : null;
  useEffect(() => { if (rooms.rows && tasks.rows && !rooms.rows.length && !tasks.rows.length && edit) setTab('raeume'); }, [rooms.rows === null, tasks.rows === null]); // eslint-disable-line react-hooks/exhaustive-deps

  const head = async () => {
    const [{ loadLogo }, settings] = await Promise.all([import('../../lib/logo'), backend.list<CompanySettings>('company_settings').catch(() => [] as CompanySettings[])]);
    const cs = settings[0] ?? null;
    return { company: { name: me.company?.name ?? 'Firma', address: me.company?.address ?? null }, cs, logo: await loadLogo(cs?.logo_path), by: me.profile.full_name, created: dateCH(today()), book, rooms: R, tasks: T };
  };
  const name = fileSafe(book.object_name || book.title);
  async function servicePdf(withPrice: boolean) {
    await openBlob(async () => {
      const [h, { buildServicePdf }] = await Promise.all([head(), import('./objektbuchPdf')]);
      return buildServicePdf({ ...h, price: withPrice ? pr : null });
    }, `Leistungsverzeichnis_${name}.pdf`);
  }
  async function planPdf() {
    try {
      await openBlob(async () => { const [h, { buildPlanPdf }] = await Promise.all([head(), import('./objektbuchPdf')]); return buildPlanPdf(h); }, `Arbeitsplan_${name}.pdf`);
    } catch (e) { toast(msg(e), true); }
  }
  async function copy() {
    setBusy(true);
    try {
      const { id: _i, company_id: _c, created_at: _a, created_by: _b, updated_at: _u, object_name: _o, ...rest } = book;
      const nb = await backend.insert<ObjBook>('obj_books', { ...rest, title: copyTitle(book.title, all), active: true });
      const map = new Map<string, string>();
      for (const r of R) {
        const n = await backend.insert<ObjRoom>('obj_rooms', { book_id: nb.id, floor: r.floor, name: r.name, kind: r.kind, area: r.area, cover: r.cover, notes: r.notes, sort: r.sort });
        map.set(r.id, n.id);
      }
      for (const t of T) {
        if (t.room_id && !map.has(t.room_id)) continue;
        await backend.insert('obj_tasks', { book_id: nb.id, room_id: t.room_id ? map.get(t.room_id) : null, room_kind: t.room_kind, title: t.title, freq: t.freq, times: t.times,
          every: t.every, days: t.days, minutes: t.minutes, perf: t.perf, notes: t.notes, sort: t.sort });
      }
      if (C) await backend.insert('obj_calc', { book_id: nb.id, rate: C.rate, extra_pct: C.extra_pct, material: C.material, notes: C.notes });
      toast(`Kopie erstellt: «${nb.title}». Wählen Sie unter «Bearbeiten» das Objekt.`);
      onOpen(nb.id);
    } catch (e) { toast(msg(e), true); setBusy(false); }
  }
  async function remove() {
    if (!await confirm(`Objektbuch «${book.title}»${book.object_name ? ` (${book.object_name})` : ''} mit allen Räumen, Leistungen und der Kalkulation löschen?`)) return;
    try { await backend.remove('obj_books', book.id); toast('Objektbuch gelöscht.'); onChanged(); onBack(); } catch (e) { toast(msg(e), true); }
  }
  async function removeRoom(r: ObjRoom) {
    const n = T.filter((t) => t.room_id === r.id).length;
    if (!await confirm(`Raum «${r.name}» entfernen?${n ? ` ${n === 1 ? 'Die Leistung' : `Die ${n} Leistungen`} nur für diesen Raum ${n === 1 ? 'geht' : 'gehen'} mit.` : ''}`, 'Entfernen')) return;
    try { await backend.remove('obj_rooms', r.id); await Promise.all([rooms.reload(), tasks.reload()]); toast(`${r.name} entfernt.`); } catch (e) { toast(msg(e), true); }
  }
  async function removeTask(t: ObjTask) {
    if (!await confirm(`Leistung «${t.title}» entfernen?`, 'Entfernen')) return;
    try { await backend.remove('obj_tasks', t.id); await tasks.reload(); toast('Leistung entfernt.'); } catch (e) { toast(msg(e), true); }
  }

  const loading = !rooms.rows || !tasks.rows;
  const tabs: [Tab, string, number?][] = [['objekt', 'Objekt'], ['raeume', 'Räume', R.length], ['leistungen', 'Leistungen', T.length], ['plan', 'Wochenplan']];
  if (edit) tabs.push(['kalk', 'Kalkulation']);
  return (
    <>
      <div className="toolbar row wrap">
        <button className="linkbtn" onClick={onBack}><Icon name="back" size={16} />Alle Objektbücher</button>
      </div>
      <section className="card obhead" aria-label="Objektbuch">
        <h2>{book.object_name || 'Ohne Objekt'}{!book.active && <span className="pill">Inaktiv</span>}</h2>
        <div className="muted">{book.title}{book.work_hours ? ` · ${book.work_hours}` : ''}</div>
        <div className="row wrap obact">
          {edit && <button className="btn" onClick={onEdit}><Icon d={EDIT_ICON} size={16} />Bearbeiten</button>}
          <button className="btn" onClick={() => (edit ? setPdf(true) : void servicePdf(false))} disabled={loading}><Icon d={PDF_ICON} size={16} />Leistungsverzeichnis (PDF)</button>
          <button className="btn" onClick={() => void planPdf()} disabled={loading}><Icon d={PDF_ICON} size={16} />Arbeitsplan (PDF)</button>
          {edit && <button className="btn" onClick={() => void copy()} disabled={loading || busy}><Icon d={COPY_ICON} size={16} />{busy ? 'Wird kopiert …' : 'Kopie erstellen'}</button>}
          {del && <button className="btn danger" onClick={() => void remove()}>Löschen</button>}
        </div>
      </section>
      <ErrorBox msg={rooms.err ?? tasks.err ?? calc.err} />
      {loading ? <Spinner /> : (
        <>
          <div className="kpis obkpis">
            <div className="kpi"><span>Räume</span><b>{tot.rooms}</b></div>
            <div className="kpi"><span>Fläche</span><b>{fmtArea(tot.area)}</b></div>
            <div className="kpi"><span>Stunden pro Monat</span><b>{fmtNum(tot.hMonth, 1)}</b><small className="muted">Ø {fmtNum(tot.hWeek, 1)} h pro Woche</small></div>
            {edit && <div className="kpi"><span>Preis pro Monat</span><b>{pr && pr.month > 0 ? chf(pr.month) : '–'}</b>{!(pr && pr.month > 0) && <small className="muted">unter «Kalkulation»</small>}</div>}
          </div>
          <Tabs value={tab} onChange={setTab} items={tabs} label="Objektbuch" />
          {tab === 'objekt' && <ObjektTab book={book} edit={edit} onEdit={onEdit} />}
          {tab === 'raeume' && <RaeumeTab rooms={R} edit={edit} onAdd={() => setRoom({})} onImport={() => setImp(true)} onEdit={(r) => setRoom({ r })} onRemove={(r) => void removeRoom(r)}
            onCsv={() => download(`Raumbuch_${name}.csv`, roomsCsv(R))} />}
          {tab === 'leistungen' && <LeistungenTab rooms={R} tasks={T} edit={edit} onAdd={(scope) => setTask({ scope })} onCatalog={() => setCat(true)} onEdit={(t) => setTask({ t })}
            onRemove={(t) => void removeTask(t)} onCsv={() => download(`Leistungen_${name}.csv`, tasksCsv(T, R))} />}
          {tab === 'plan' && <PlanTab rooms={R} tasks={T} />}
          {tab === 'kalk' && edit && <KalkTab key={C?.id ?? 'neu'} book={book} calc={C} rooms={R} tasks={T} onSaved={() => void calc.reload()} />}
        </>
      )}
      {room && <RoomDialog book={book} initial={room.r} rooms={R} onClose={() => setRoom(null)}
        onDone={(t, again) => { toast(t); void rooms.reload(); if (!again) setRoom(null); }} />}
      {imp && <RoomsImport book={book} rooms={R} onClose={() => setImp(false)} onDone={(t) => { setImp(false); toast(t); void rooms.reload(); }} />}
      {task && <TaskDialog book={book} rooms={R} tasks={T} initial={task.t} scope={task.scope} onClose={() => setTask(null)} onDone={(t) => { setTask(null); toast(t); void tasks.reload(); }} />}
      {cat && <CatalogDialog book={book} rooms={R} tasks={T} onClose={() => setCat(false)} onDone={(t) => { setCat(false); toast(t); void tasks.reload(); }} />}
      {pdf && (
        <Modal title="Leistungsverzeichnis (PDF)" onClose={() => setPdf(false)} footer={<>
          <span className="sp" />
          <button className="btn" onClick={() => { setPdf(false); void servicePdf(false); }}>Ohne Preis</button>
          <button className="btn pri" onClick={() => { setPdf(false); void servicePdf(true); }} disabled={!(pr && pr.month > 0)}>Mit Preis</button>
        </>}>
          <p>Das Leistungsverzeichnis zeigt dem Kunden die Räume und alle Leistungen mit Intervall.</p>
          {pr && pr.month > 0
            ? <p className="muted small">Mit Preis: zusätzlich der Pauschalpreis von {chf(pr.month)} pro Monat (exkl. MWST). Stundensatz und Zuschlag stehen nicht im PDF.</p>
            : <p className="muted small">Für den Preis zuerst unter «Kalkulation» den Stundensatz erfassen.</p>}
        </Modal>
      )}
      {dialog}
    </>
  );
}

// ---------- Objekt ----------
function ObjektTab({ book, edit, onEdit }: { book: ObjBook; edit: boolean; onEdit: () => void }) {
  const rows: [string, string][] = [['Titel', book.title], ['Objekt', book.object_name || 'Ohne Objekt'], ['Reinigungszeiten', book.work_hours], ['Kontakt vor Ort', book.contact],
    ['Zutritt, Schlüssel, Alarm', book.access], ['Entsorgung', book.waste], ['Putzraum, Material, Wasser', book.storage], ['Notizen', book.notes]];
  return (
    <section className="card">
      <dl className="obinfo">
        {rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd className={v ? '' : 'muted'}>{v || '–'}</dd></div>)}
      </dl>
      {edit && <button className="btn" onClick={onEdit}><Icon d={EDIT_ICON} size={16} />Angaben bearbeiten</button>}
    </section>
  );
}

// ---------- Räume ----------
function RaeumeTab({ rooms, edit, onAdd, onImport, onEdit, onRemove, onCsv }: {
  rooms: ObjRoom[]; edit: boolean; onAdd: () => void; onImport: () => void; onEdit: (r: ObjRoom) => void; onRemove: (r: ObjRoom) => void; onCsv: () => void;
}) {
  const floors = byFloor(rooms), kinds = byKind(rooms);
  return (
    <>
      <div className="toolbar row wrap">
        <span className="muted small">{rooms.length === 1 ? '1 Raum' : `${rooms.length} Räume`}{rooms.length ? ` · ${fmtArea(floors.reduce((s, g) => s + g.area, 0))}` : ''}</span>
        <span className="sp" />
        {edit && <button className="btn pri" onClick={onAdd}><Icon name="plus" size={18} />Raum erfassen</button>}
        {edit && <button className="btn" onClick={onImport}><Icon d={CSV_ICON} size={18} />Räume einfügen</button>}
        {rooms.length > 0 && <button className="btn" onClick={onCsv}><Icon d={CSV_ICON} size={18} />Raumbuch (CSV)</button>}
      </div>
      {!rooms.length && <Empty icon={BOOK_ICON}><p><b>Noch keine Räume.</b> {edit ? 'Erfassen Sie die Räume einzeln oder fügen Sie die Raumliste aus Excel ein. Mit der Fläche rechnet Trick2 die Zeit für die Leistungen.' : 'Die Einsatzleitung erfasst die Räume.'}</p></Empty>}
      {floors.map((g) => (
        <section key={g.floor || '-'} className="card" aria-label={g.floor || 'Ohne Geschoss'}>
          <h3 className="wbdayh">{g.floor || 'Ohne Geschoss'}<span className="muted small">{g.rooms.length === 1 ? '1 Raum' : `${g.rooms.length} Räume`} · {fmtArea(g.area)}</span></h3>
          <div className="tblwrap"><table className="ltbl obtbl obstack obrooms">
            <thead><tr><th>Raum</th><th>Raumart</th><th className="r">Fläche</th><th>Belag</th><th>Bemerkung</th>{edit && <th><span className="sr">Aktionen</span></th>}</tr></thead>
            <tbody>{g.rooms.map((r) => (
              <tr key={r.id}>
                <td><b>{r.name}</b></td><td>{ROOM_KIND[r.kind]}</td><td className={'r' + (r.area ? '' : ' obna')}>{fmtArea(r.area)}</td><td className={r.cover ? '' : 'obna'}>{COVER[r.cover]}</td><td className="muted obnote">{r.notes || ''}</td>
                {edit && <td className="obrowact">
                  <button className="iconbtn" aria-label={`${r.name} bearbeiten`} title="Bearbeiten" onClick={() => onEdit(r)}><Icon d={EDIT_ICON} size={16} /></button>
                  <button className="iconbtn" aria-label={`${r.name} entfernen`} title="Entfernen" onClick={() => onRemove(r)}><Icon name="trash" size={16} /></button>
                </td>}
              </tr>
            ))}</tbody>
          </table></div>
        </section>
      ))}
      {kinds.length > 1 && (
        <section className="card" aria-label="Raumarten">
          <h3 className="wbdayh">Raumarten</h3>
          <div className="tblwrap"><table className="ltbl obtbl">
            <thead><tr><th>Raumart</th><th className="r">Räume</th><th className="r">Fläche</th></tr></thead>
            <tbody>{kinds.map((k) => <tr key={k.kind}><td>{ROOM_KIND[k.kind]}</td><td className="r">{k.count}</td><td className="r">{fmtArea(k.area)}</td></tr>)}</tbody>
          </table></div>
        </section>
      )}
    </>
  );
}

// ---------- Leistungen ----------
function LeistungenTab({ rooms, tasks, edit, onAdd, onCatalog, onEdit, onRemove, onCsv }: {
  rooms: ObjRoom[]; tasks: ObjTask[]; edit: boolean; onAdd: (scope?: string) => void; onCatalog: () => void; onEdit: (t: ObjTask) => void; onRemove: (t: ObjTask) => void; onCsv: () => void;
}) {
  const groups = groupTasks(tasks, rooms);
  const sum = groups.reduce((s, g) => s + g.minMonth, 0);
  return (
    <>
      <div className="toolbar row wrap">
        <span className="muted small">{tasks.length === 1 ? '1 Leistung' : `${tasks.length} Leistungen`}{tasks.length ? ` · ${fmtHours(sum)} pro Monat` : ''}</span>
        <span className="sp" />
        {edit && <button className="btn pri" onClick={() => onAdd()}><Icon name="plus" size={18} />Leistung erfassen</button>}
        {edit && <button className="btn" onClick={onCatalog}><Icon name="list" size={18} />Standardleistungen</button>}
        {tasks.length > 0 && <button className="btn" onClick={onCsv}><Icon d={CSV_ICON} size={18} />Leistungen (CSV)</button>}
      </div>
      {!tasks.length && <Empty icon={BOOK_ICON}><p><b>Noch keine Leistungen.</b> {edit ? 'Übernehmen Sie die Standardleistungen für die Raumarten im Objekt und passen Sie Intervall und Zeit an – oder erfassen Sie eigene.' : 'Die Einsatzleitung erfasst die Leistungen.'}</p>
        {edit && <button className="btn pri" onClick={onCatalog}><Icon name="list" size={18} />Standardleistungen</button>}</Empty>}
      {groups.map((g) => (
        <section key={g.key} className="card" aria-label={g.label}>
          <h3 className="wbdayh">{g.label}<span className="muted small">{fmtHours(g.minMonth)} pro Monat</span></h3>
          <div className="tblwrap"><table className="ltbl obtbl obstack obtasks">
            <thead><tr><th>Leistung</th><th>Intervall</th><th className="r">Zeit pro Ausführung</th><th className="r">pro Monat</th>{edit && <th><span className="sr">Aktionen</span></th>}</tr></thead>
            <tbody>{g.tasks.map((t) => {
              const warn = taskWarn(t, rooms);
              return (
                <tr key={t.id}>
                  <td><b>{t.title}</b>{t.notes && <div className="muted small">{t.notes}</div>}{warn && <div className="small kylate">{warn}</div>}</td>
                  <td>{freqText(t)}</td>
                  <td className="r" data-l="pro Ausführung">{fmtMin(execMinutes(t, rooms))}</td>
                  <td className={'r' + (t.freq === 'bedarf' ? ' obna' : '')} data-l="pro Monat">{t.freq === 'bedarf' ? '–' : fmtHours(monthMinutes(t, rooms))}</td>
                  {edit && <td className="obrowact">
                    <button className="iconbtn" aria-label={`${t.title} bearbeiten`} title="Bearbeiten" onClick={() => onEdit(t)}><Icon d={EDIT_ICON} size={16} /></button>
                    <button className="iconbtn" aria-label={`${t.title} entfernen`} title="Entfernen" onClick={() => onRemove(t)}><Icon name="trash" size={16} /></button>
                  </td>}
                </tr>
              );
            })}</tbody>
          </table></div>
          {edit && g.key !== 'r:-' && <button className="linkbtn small" onClick={() => onAdd(g.key)}><Icon name="plus" size={14} />Leistung für {g.kind === 'objekt' ? 'das ganze Objekt' : g.kind === 'art' ? 'diese Raumart' : 'diesen Raum'}</button>}
        </section>
      ))}
    </>
  );
}

// ---------- Wochenplan ----------
function PlanList({ items, emptyText }: { items: PlanItem[]; emptyText?: string }) {
  if (!items.length) return <p className="muted small">{emptyText ?? 'Nichts geplant.'}</p>;
  return (
    <ul className="obplan">
      {items.map((x, i) => (
        <li key={x.task.id + '-' + i}>
          <span><b>{x.task.title}</b><span className="muted small">{x.scope}{x.note ? ` · ${x.note}` : ''}</span></span>
          <span className="obmin">{x.minutes ? fmtMin(x.minutes) : '–'}</span>
        </li>
      ))}
    </ul>
  );
}
function PlanTab({ rooms, tasks }: { rooms: ObjRoom[]; tasks: ObjTask[] }) {
  const p = weekPlan(tasks, rooms);
  const used = p.days.map((d, i) => [d, i] as const).filter(([d, i]) => d.length || i < 5);
  const now = (new Date().getDay() + 6) % 7;
  const [pick, setPick] = useState<number | null>(null);
  const day = pick != null && used.some(([, i]) => i === pick) ? pick : used.some(([, i]) => i === now) ? now : 0;
  if (!tasks.length) return <Empty icon={BOOK_ICON}><p><b>Noch keine Leistungen.</b> Der Wochenplan entsteht aus den Leistungen mit Wochentagen.</p></Empty>;
  const items = p.days[day];
  return (
    <>
      <section className="card" aria-label="Wochenplan">
        <div className="obdaysel" role="group" aria-label="Wochentag">
          {used.map(([d, i]) => (
            <button key={i} type="button" className={'obdaybtn' + (i === day ? ' on' : '')} aria-pressed={i === day} aria-label={WD_LONG[i]} onClick={() => setPick(i)}>
              <b>{WD[i]}</b><span>{d.length ? fmtMin(p.dayMin[i]) : 'frei'}</span>
            </button>
          ))}
        </div>
        <h3 className="wbdayh"><span>{WD_LONG[day]}{day === now && <span className="pill blue">Heute</span>}</span>
          <span className="muted small">{items.length ? `${items.length === 1 ? '1 Arbeit' : `${items.length} Arbeiten`} · ${fmtMin(p.dayMin[day])}` : 'frei'}</span></h3>
        <PlanList items={items} emptyText="Keine Arbeiten an diesem Tag." />
      </section>
      {p.flex.length > 0 && <section className="card" aria-label="Jede Woche, Tag frei wählbar"><h3 className="wbdayh">Jede Woche, Tag frei wählbar</h3><PlanList items={p.flex} /></section>}
      {p.periodic.length > 0 && <section className="card" aria-label="Periodische Arbeiten"><h3 className="wbdayh">Periodische Arbeiten</h3><PlanList items={p.periodic} /></section>}
      {p.need.length > 0 && <section className="card" aria-label="Nach Bedarf"><h3 className="wbdayh">Nach Bedarf</h3><PlanList items={p.need} /></section>}
    </>
  );
}

// ---------- Kalkulation ----------
function KalkTab({ book, calc, rooms, tasks, onSaved }: { book: ObjBook; calc: ObjCalc | null; rooms: ObjRoom[]; tasks: ObjTask[]; onSaved: () => void }) {
  const [f, setF] = useState({ rate: calc ? String(calc.rate) : '', extra: calc ? String(calc.extra_pct) : '0', material: calc ? String(calc.material) : '0', notes: calc?.notes ?? '' });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (o: Partial<typeof f>) => setF((x) => ({ ...x, ...o }));
  const num = (s: string) => (s.trim() ? parseNum(s) : 0);
  const extraNum = (() => { const t = f.extra.trim().replace(/%/, ''); if (!t) return 0; const neg = t.startsWith('-') || t.startsWith('−'); const v = parseNum(t.replace(/^[-−]/, '')); return v == null ? null : neg ? -v : v; })();
  const draft = { rate: num(f.rate) ?? 0, extra_pct: extraNum ?? 0, material: num(f.material) ?? 0 };
  const tot = totals(rooms, tasks), p = price(draft, tot.minMonth, tot.area);
  const groups = groupTasks(tasks, rooms);
  const dirty = !calc || Number(calc.rate) !== draft.rate || Number(calc.extra_pct) !== draft.extra_pct || Number(calc.material) !== draft.material || calc.notes !== f.notes.trim();
  async function save() {
    setErr(null);
    if (num(f.rate) == null || draft.rate > 1000) { setErr('Bitte den Stundensatz in Franken angeben, z. B. 48.50.'); return; }
    if (extraNum == null || draft.extra_pct < -50 || draft.extra_pct > 300) { setErr('Bitte den Zuschlag in Prozent angeben (−50 bis 300), z. B. 12.'); return; }
    if (num(f.material) == null) { setErr('Bitte Material und Pauschalen in Franken pro Monat angeben, z. B. 80.'); return; }
    setBusy(true);
    try {
      const row = { ...draft, notes: f.notes.trim() };
      if (calc) await backend.update('obj_calc', calc.id, row);
      else await backend.insert('obj_calc', { ...row, book_id: book.id });
      toast('Kalkulation gespeichert.'); onSaved();
    } catch (e) { setErr(msg(e)); }
    setBusy(false);
  }
  return (
    <div className="obcalc">
      <section className="card" aria-label="Ansätze">
        <h3 className="wbdayh">Ansätze</h3>
        <form className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <div className="row2">
            <div className="fl"><label htmlFor="ob-rate">Stundensatz (Fr.)</label>
              <input id="ob-rate" inputMode="decimal" value={f.rate} onChange={(e) => set({ rate: e.target.value })} placeholder="z. B. 48.50" /></div>
            <div className="fl"><label htmlFor="ob-extra">Zuschlag (%)</label>
              <input id="ob-extra" inputMode="decimal" value={f.extra} onChange={(e) => set({ extra: e.target.value })} placeholder="z. B. 12" />
              <span className="muted small">Verwaltung, Wegzeit, Gewinn.</span></div>
          </div>
          <div className="fl"><label htmlFor="ob-mat">Material und Pauschalen (Fr. pro Monat)</label>
            <input id="ob-mat" inputMode="decimal" value={f.material} onChange={(e) => set({ material: e.target.value })} placeholder="z. B. 80" /></div>
          <div className="fl"><label htmlFor="ob-cnotes">Notiz zur Kalkulation</label>
            <input id="ob-cnotes" value={f.notes} onChange={(e) => set({ notes: e.target.value })} maxLength={1000} placeholder="z. B. Offerte vom März, inkl. Verbrauchsmaterial" /></div>
          <ErrorBox msg={err} />
          <button className="btn pri" type="submit" disabled={busy || !dirty}>{busy ? 'Wird gespeichert …' : 'Kalkulation speichern'}</button>
          <p className="muted small">Nur sichtbar für Personen, die das Objektbuch bearbeiten dürfen.</p>
        </form>
      </section>
      <section className="card" aria-label="Preis">
        <h3 className="wbdayh">Preis</h3>
        <div className="tblwrap"><table className="ltbl obsum">
          <tbody>
            <tr><td>Aufwand pro Monat</td><td>{fmtHours(tot.minMonth)}</td></tr>
            <tr><td>Arbeit ({fmtNum(p.hours, 1)} h × {chf(draft.rate)})</td><td>{chf(p.labor)}</td></tr>
            <tr><td>Zuschlag ({fmtNum(draft.extra_pct, 1)} %)</td><td>{chf(p.extra)}</td></tr>
            <tr><td>Material und Pauschalen</td><td>{chf(p.material)}</td></tr>
          </tbody>
          <tfoot>
            <tr><td>Preis pro Monat (exkl. MWST)</td><td>{chf(p.month)}</td></tr>
            <tr className="muted"><td>Preis pro Jahr</td><td>{chf(p.year)}</td></tr>
            {p.perM2 != null && <tr className="muted"><td>pro m² und Monat</td><td>{chf(p.perM2)}</td></tr>}
            {p.perHour != null && <tr className="muted"><td>effektiv pro Stunde</td><td>{chf(p.perHour)}</td></tr>}
          </tfoot>
        </table></div>
        {groups.filter((g) => g.minMonth > 0).length > 1 && p.month > 0 && (
          <div className="tblwrap"><table className="ltbl obtbl">
            <thead><tr><th>Bereich</th><th className="r">Stunden</th><th className="r">Anteil pro Monat</th></tr></thead>
            <tbody>{groups.filter((g) => g.minMonth > 0).map((g) => <tr key={g.key}><td>{g.label}</td><td className="r">{fmtHours(g.minMonth)}</td>
              <td className="r">{tot.minMonth > 0 ? chf(Math.round((g.minMonth / tot.minMonth) * (p.month - p.material) * 20) / 20) : '–'}</td></tr>)}</tbody>
          </table></div>
        )}
        <p className="muted small">Arbeiten «nach Bedarf» sind nicht eingerechnet. Gerundet auf 5 Rappen.</p>
      </section>
    </div>
  );
}

