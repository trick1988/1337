// Modul «Mängelmeldungen»: Wer unterwegs einen Schaden sieht (Strassenlampe, Schlagloch, Graffiti, defekte Türe …), meldet ihn
// mit Foto und Standort. Das Büro teilt die Meldung zu, setzt eine Frist, plant bei Bedarf einen Auftrag und sieht alles in
// Liste und Karte. Erledigt wird mit Bemerkung und Foto «nachher»; der Verlauf hält jeden Schritt fest. Bericht als PDF und CSV.
// Die Regeln (Nummer, Rechte, Status, Verlauf) setzt die Datenbank: supabase/migrations/0037_maengel.sql.
// Link auf eine Meldung: #/m/maengel?id=…
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Empty, SearchBox, Tabs } from '../../components/kit';
import { ErrorBox, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { CompanySettings, Customer, Defect, DefectEvent, DefectPhoto, DefectPoint, DefectSettings, Site } from '../../lib/data';
import { openBlob } from '../../lib/files';
import { usePeople, useRows } from '../../lib/hooks';
import type { ModProps } from '../../pages/ModulePage';
import { today } from '../shared';
import { DefectMap, type DefectPin } from './DefectMap';
import { DefectDialog, DefectDetail } from './dialogs';
import { QrPoints } from './QrPoints';
import {
  DEFAULT_CATEGORIES, MAP_COLOR, PRIORITY, STATUS, STATUS_FILTER, cleanCategories, dateCH, defectStats, defectsCsv, filterDefects, fmtNo, isOpen, overdue,
  sortDefects, type DefectFilter, type StatusFilter
} from './maengel';

type View = 'liste' | 'karte' | 'qr' | 'kategorien';
const WARN = 'M10.3 4.2 2.6 18a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0zM12 9.5v4.5M12 17.5h.01';
const PDF_ICON = 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6';
const CSV_ICON = 'M12 3v12M7 10l5 5 5-5M5 21h14';
const msg = (e: unknown) => (e as Error).message;
const fileSafe = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'Maengel';

export default function Maengel({ edit, del }: ModProps) {
  const me = useMe();
  const [sp, setSp] = useSearchParams();
  const views: View[] = edit ? ['liste', 'karte', 'qr', 'kategorien'] : ['liste', 'karte'];
  const view: View = views.includes(sp.get('ansicht') as View) ? (sp.get('ansicht') as View) : 'liste';
  const param = (k: string, v: string | null) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }); };
  const setView = (v: View) => param('ansicht', v === 'liste' ? null : v);
  const openId = sp.get('id');
  const setOpen = (id: string | null) => param('id', id);

  const defects = useRows<Defect>('defects', { order: ['no', 'desc'] });
  const customers = useRows<Customer>('customers', { order: ['name', 'asc'] });
  const sites = useRows<Site>('sites');
  const settings = useRows<DefectSettings>('defect_settings');
  const { people, name } = usePeople();
  const categories = settings.rows?.[0]?.categories ?? DEFAULT_CATEGORIES;
  const cname = (id: string | null) => (id ? customers.rows?.find((c) => c.id === id)?.name ?? '' : '');

  const [f, setF] = useState<DefectFilter>({ status: 'offen', category: '', assignee: '', q: '' });
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);

  const all = defects.rows ?? [];
  const shown = useMemo(() => sortDefects(filterDefects(all, f, me.profile.id, (d) => [cname(d.customer_id), d.assignee_id ? name(d.assignee_id) : ''])),
    [all, f, me.profile.id, customers.rows, name]); // eslint-disable-line react-hooks/exhaustive-deps
  const stats = useMemo(() => defectStats(all, today(), me.profile.id), [all, me.profile.id]);
  const usedCats = useMemo(() => [...new Set([...categories, ...all.map((d) => d.category).filter(Boolean)])], [categories, all]);
  const assignees = useMemo(() => people.filter((p) => all.some((d) => d.assignee_id === p.id)), [people, all]);
  const filtered = f.status !== 'offen' || !!f.category || !!f.assignee || !!f.q.trim() || !!f.point;

  /** Beschreibung der Auswahl für Bericht und Dateiname */
  const [pointName, setPointName] = useState('');
  const scope = [STATUS_FILTER.find((s) => s[0] === f.status)![1], f.point && pointName ? `QR-Code «${pointName}»` : '', f.category, f.assignee === 'ich' ? 'mir zugeteilt' : f.assignee === 'niemand' ? 'noch niemand zugeteilt'
    : f.assignee ? `zugeteilt an ${name(f.assignee)}` : '', f.q.trim() ? `Suche «${f.q.trim()}»` : ''].filter(Boolean).join(' · ');

  const reload = () => { void defects.reload(); };

  function csv() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([defectsCsv(shown, { customer: cname, person: (id) => (id ? name(id) : '') })], { type: 'text/csv;charset=utf-8' }));
    a.download = `Maengel_${fileSafe(me.company?.name ?? '')}_${today()}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  async function pdf(list: Defect[], single: boolean) {
    setBusy(true);
    try {
      const file = single ? `Maengelmeldung_${fmtNo(list[0].no)}_${fileSafe(list[0].title)}.pdf` : `Maengelbericht_${fileSafe(me.company?.name ?? '')}_${today()}.pdf`;
      await openBlob(() => berichtBlob(me, list, single, single ? undefined : scope, { customer: cname, person: (id) => (id ? name(id) : '') }), file);
    } catch (e) { toast(msg(e), true); } finally { setBusy(false); }
  }

  const filters = (
    <div className="rfilter" aria-label="Filter">
      <label className="sr" htmlFor="mf-status">Status</label>
      <select id="mf-status" value={f.status} onChange={(e) => setF((o) => ({ ...o, status: e.target.value as StatusFilter }))}>
        {STATUS_FILTER.map(([k, l]) => <option key={k} value={k}>{k === 'alle' ? 'Alle Meldungen' : l}</option>)}
      </select>
      <label className="sr" htmlFor="mf-cat">Kategorie</label>
      <select id="mf-cat" value={f.category} onChange={(e) => setF((o) => ({ ...o, category: e.target.value }))}>
        <option value="">Alle Kategorien</option>
        {usedCats.map((c) => <option key={c} value={c}>{c}</option>)}
      </select>
      <label className="sr" htmlFor="mf-who">Zugeteilt</label>
      <select id="mf-who" value={f.assignee} onChange={(e) => setF((o) => ({ ...o, assignee: e.target.value }))}>
        <option value="">Alle Personen</option>
        <option value="ich">Mir zugeteilt</option>
        <option value="niemand">Noch niemand zugeteilt</option>
        {assignees.filter((p) => p.id !== me.profile.id).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
      </select>
      {f.point && <span className="pill sky">QR-Code «{pointName || 'gewählt'}»</span>}
      <SearchBox id="mf-q" value={f.q} onChange={(q) => setF((o) => ({ ...o, q }))} placeholder="Nr., Titel, Ort, Kunde" />
      {filtered && <button className="linkbtn" onClick={() => setF({ status: 'offen', category: '', assignee: '', q: '' })}>Filter zurücksetzen</button>}
    </div>
  );

  return (
    <AppShell title="Mängelmeldungen" back="/">
      <div className="toolbar row wrap">
        <button className="btn pri" onClick={() => setCreating(true)}><Icon name="plus" size={18} />Mangel melden</button>
      </div>
      <Tabs label="Ansicht" value={view} onChange={setView} items={[
        ['liste', 'Meldungen', stats.open], ['karte', 'Karte'], ...(edit ? [['qr', 'QR-Codes'], ['kategorien', 'Kategorien']] as [View, string][] : [])
      ]} />
      <ErrorBox msg={defects.err ?? customers.err} />
      {!defects.rows && !defects.err && <Spinner />}

      {defects.rows && view !== 'kategorien' && view !== 'qr' && (
        <>
          <div className="kpis dfkpis">
            <button className="kpi" onClick={() => setF({ status: 'offen', category: '', assignee: '', q: '' })} aria-label={`${stats.open} offene Meldungen anzeigen`}>
              <span>Offen</span><b>{stats.open}</b><span>{stats.neu ? `davon ${stats.neu} neu` : 'alle in Bearbeitung'}</span>
            </button>
            <div className={'kpi' + (stats.urgent ? ' warnk' : '')}><span>Dringend oder hoch</span><b>{stats.urgent}</b></div>
            <div className={'kpi' + (stats.overdue ? ' bad' : '')}><span>Frist überschritten</span><b>{stats.overdue}</b></div>
            <div className="kpi"><span>Erledigt (30 Tage)</span><b>{stats.done30}</b></div>
          </div>
          {stats.mine > 0 && f.assignee !== 'ich' && (
            <p className="dfmine">
              <span><b>{stats.mine === 1 ? 'Ihnen ist 1 offene Meldung' : `Ihnen sind ${stats.mine} offene Meldungen`}</b> zugeteilt.</span>
              <button className="btn sm" onClick={() => setF({ status: 'offen', category: '', assignee: 'ich', q: '' })}>Anzeigen</button>
            </p>
          )}
          {all.length > 0 && filters}
        </>
      )}

      {defects.rows && view === 'liste' && (
        !all.length
          ? <Empty icon={WARN}>
            <p><b>Noch keine Mängel gemeldet.</b> Sehen Sie unterwegs einen Schaden, z. B. eine defekte Lampe, ein Schlagloch oder Graffiti?
              Melden Sie ihn mit Foto und Standort. Das Büro teilt die Meldung zu und Sie sehen jederzeit, wie weit sie ist.</p>
            <button className="btn pri" onClick={() => setCreating(true)}><Icon name="plus" size={18} />Mangel melden</button>
          </Empty>
          : <Liste list={shown} edit={edit} busy={busy} cname={cname} name={name} me={me.profile.id}
            onOpen={setOpen} onCsv={csv} onPdf={() => void pdf([...shown].reverse(), false)} />
      )}
      {defects.rows && view === 'karte' && <Karte list={shown} onOpen={setOpen} />}
      {view === 'qr' && edit && <QrPoints edit={edit} del={del} customers={customers.rows ?? []} sites={sites.rows ?? []} categories={categories} defects={all}
        onShow={(p: DefectPoint) => { setPointName(p.name); setF({ status: 'alle', category: '', assignee: '', q: '', point: p.id }); setView('liste'); }} />}
      {view === 'kategorien' && edit && <Kategorien settings={settings} used={all} onSaved={() => void settings.reload()} />}

      {creating && <DefectDialog edit={edit} customers={customers.rows ?? []} sites={sites.rows ?? []} people={people} categories={categories}
        onClose={() => setCreating(false)} onDone={(d, m) => { setCreating(false); toast(m); reload(); setOpen(d.id); }} />}
      {openId && <DefectDetail key={openId} id={openId} edit={edit} del={del} customers={customers.rows ?? []} sites={sites.rows ?? []} people={people}
        categories={categories} onClose={() => setOpen(null)} onChanged={reload} onPdf={(d) => void pdf([d], true)} />}
    </AppShell>
  );
}

// ---------- Liste ----------
function Liste({ list, edit, busy, cname, name, me, onOpen, onCsv, onPdf }: {
  list: Defect[]; edit: boolean; busy: boolean; cname: (id: string | null) => string; name: (id: string | null) => string; me: string;
  onOpen: (id: string) => void; onCsv: () => void; onPdf: () => void;
}) {
  const now = today();
  return (
    <>
      <div className="toolbar row wrap">
        <span className="muted small">{list.length} {list.length === 1 ? 'Meldung' : 'Meldungen'}</span>
        <span className="sp" />
        {edit && <button className="btn" onClick={onCsv} disabled={!list.length}><Icon d={CSV_ICON} size={18} />CSV</button>}
        <button className="btn" onClick={onPdf} disabled={busy || !list.length}><Icon d={PDF_ICON} size={18} />{busy ? 'PDF wird erstellt …' : 'Bericht (PDF)'}</button>
      </div>
      {!list.length && <Empty icon={WARN}><p><b>Keine Meldungen für diese Auswahl.</b> Ändern Sie den Filter oder zeigen Sie alle Meldungen an.</p></Empty>}
      {list.length > 0 && (
        <section className="card" aria-label="Meldungen">
          <div className="tw"><table className="t stack dftable" aria-label="Meldungen">
            <thead><tr><th>Nr.</th><th>Meldung</th><th>Kategorie</th><th>Priorität</th><th>Status</th><th>Zugeteilt</th><th>Frist</th><th /></tr></thead>
            <tbody>{list.map((d) => {
              const late = overdue(d, now);
              const c = cname(d.customer_id);
              return (
                <tr key={d.id} className={isOpen(d) ? '' : 'off'}>
                  <td className="dfno">{fmtNo(d.no)}</td>
                  <td className="dfmain">
                    <button className="linkbtn" onClick={() => onOpen(d.id)}><b>{d.title}</b></button>
                    <div className="muted small">{[d.place, c].filter(Boolean).join(' · ') || 'Punkt auf der Karte'}</div>
                    {d.source === 'rundgang' && <span className="pill">Kontrollrundgang</span>}
                    {d.source === 'qr' && <span className="pill sky">QR-Code</span>}
                  </td>
                  <td data-l="Kategorie">{d.category || <span className="muted">–</span>}</td>
                  <td data-l="Priorität"><span className={'pill ' + PRIORITY[d.priority][1]}>{PRIORITY[d.priority][0]}</span></td>
                  <td data-l="Status"><span className={'pill ' + STATUS[d.status][1]}>{STATUS[d.status][0]}</span></td>
                  <td data-l="Zugeteilt">{d.assignee_id ? (d.assignee_id === me ? <b>Ich</b> : name(d.assignee_id)) : <span className="muted">noch niemand</span>}</td>
                  <td data-l="Frist">{d.due_on ? <span className={late ? 'dflate' : ''}>{dateCH(d.due_on)}{late && <span className="small"> überschritten</span>}</span> : <span className="muted">–</span>}</td>
                  <td className="acts">
                    <button className="iconbtn" aria-label={`Meldung ${fmtNo(d.no)} öffnen`} title="Öffnen" onClick={() => onOpen(d.id)}><Icon name="list" size={16} /></button>
                  </td>
                </tr>
              );
            })}</tbody>
          </table></div>
        </section>
      )}
    </>
  );
}

// ---------- Karte ----------
function Karte({ list, onOpen }: { list: Defect[]; onOpen: (id: string) => void }) {
  const pins: DefectPin[] = useMemo(() => list.filter((d) => d.lat != null && d.lng != null).map((d) => ({
    id: d.id, lat: d.lat!, lng: d.lng!, label: String(d.no), title: `${fmtNo(d.no)} · ${d.title}`, color: MAP_COLOR[d.status],
    lines: [`${STATUS[d.status][0]} · ${PRIORITY[d.priority][0]}`, d.place].filter(Boolean)
  })), [list]);
  const without = list.length - pins.length;
  return (
    <>
      <DefectMap label="Karte der Mängel" pins={pins} onOpen={onOpen} />
      <div className="dflegend" aria-label="Legende">
        {(Object.keys(STATUS) as (keyof typeof STATUS)[]).map((s) => <span key={s}><i style={{ background: MAP_COLOR[s] }} />{STATUS[s][0]}</span>)}
        <span className="sp" />
        <span className="muted small">{pins.length} auf der Karte{without ? ` · ${without} ohne Standort` : ''}</span>
      </div>
      {without > 0 && (
        <ul className="dfnopt" aria-label="Meldungen ohne Standort">
          {list.filter((d) => d.lat == null || d.lng == null).map((d) => (
            <li key={d.id}><button className="linkbtn" onClick={() => onOpen(d.id)}>{fmtNo(d.no)} · {d.title}</button><span className="muted small">{d.place}</span></li>
          ))}
        </ul>
      )}
    </>
  );
}

// ---------- Kategorien ----------
function Kategorien({ settings, used, onSaved }: { settings: { rows: DefectSettings[] | null; err: string | null }; used: Defect[]; onSaved: () => void }) {
  const row = settings.rows?.[0] ?? null;
  const [list, setList] = useState<string[] | null>(null);
  const [add, setAdd] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (settings.err) return <ErrorBox msg={settings.err} />;
  if (!settings.rows) return <Spinner />;
  const cur = list ?? row?.categories ?? DEFAULT_CATEGORIES;
  const count = (c: string) => used.filter((d) => d.category === c).length;
  const dirty = list !== null;

  function plus() {
    const t = add.trim();
    if (!t) return;
    if (cur.some((c) => c.toLowerCase() === t.toLowerCase())) { setErr(`«${t}» gibt es schon.`); return; }
    const r = cleanCategories([...cur, t]);
    if (r.err) { setErr(r.err); return; }
    setErr(null); setList(r.list); setAdd('');
  }
  const move = (i: number, by: number) => { const n = [...cur]; [n[i], n[i + by]] = [n[i + by], n[i]]; setList(n); };
  async function save() {
    const r = cleanCategories(cur);
    if (r.err) { setErr(r.err); return; }
    setErr(null); setBusy(true);
    try {
      if (row) await backend.update('defect_settings', row.id, { categories: r.list });
      else await backend.insert('defect_settings', { categories: r.list });
      setList(null); toast('Kategorien gespeichert.'); onSaved();
    } catch (e) { setErr(msg(e)); } finally { setBusy(false); }
  }

  return (
    <section className="card dfcats" aria-label="Kategorien">
      <h2>Kategorien</h2>
      <p className="muted small">Die Kategorien stehen beim Melden zur Auswahl. Entfernen Sie eine Kategorie, behalten bestehende Meldungen ihre Kategorie.</p>
      <ol className="dfcatlist">
        {cur.map((c, i) => (
          <li key={c}>
            <span className="lmain">{c}{count(c) > 0 && <span className="muted small">{count(c)} {count(c) === 1 ? 'Meldung' : 'Meldungen'}</span>}</span>
            <button className="iconbtn" aria-label={`${c} nach oben`} title="Nach oben" disabled={i === 0} onClick={() => move(i, -1)}><Icon name="up" size={16} /></button>
            <button className="iconbtn" aria-label={`${c} entfernen`} title="Entfernen" onClick={() => setList(cur.filter((x) => x !== c))}><Icon name="trash" size={16} /></button>
          </li>
        ))}
        {!cur.length && <li className="muted">Keine Kategorien. Meldungen sind dann ohne Kategorie.</li>}
      </ol>
      <form className="dfcomment" onSubmit={(e) => { e.preventDefault(); plus(); }}>
        <label htmlFor="mk-add" className="sr">Neue Kategorie</label>
        <input id="mk-add" value={add} onChange={(e) => setAdd(e.target.value)} maxLength={60} placeholder="Neue Kategorie, z. B. Brunnen" />
        <button className="btn" type="submit" disabled={!add.trim() || cur.length >= 40}><Icon name="plus" size={18} />Hinzufügen</button>
      </form>
      <ErrorBox msg={err} />
      <div className="toolbar row wrap">
        <button className="linkbtn" onClick={() => setList(DEFAULT_CATEGORIES)}>Vorschlag von Trick2 wiederherstellen</button>
        <span className="sp" />
        {dirty && <button className="btn" onClick={() => { setList(null); setErr(null); }}>Verwerfen</button>}
        <button className="btn pri" onClick={() => void save()} disabled={busy || !dirty}>Speichern</button>
      </div>
    </section>
  );
}

// ---------- Bericht ----------
/** PDF mit Briefkopf: eine Meldung (mit allen Fotos und Verlauf) oder eine Liste (Übersicht, je Meldung die wichtigsten Fotos) */
async function berichtBlob(me: ReturnType<typeof useMe>, list: Defect[], single: boolean, scope: string | undefined,
  lookup: { customer: (id: string | null) => string; person: (id: string | null) => string }) {
  const ids = list.map((d) => d.id);
  const [{ buildMaengelPdf }, { loadLogo }, settings, photos, events] = await Promise.all([
    import('./berichtPdf'), import('../../lib/logo'), backend.list<CompanySettings>('company_settings').catch(() => [] as CompanySettings[]),
    ids.length ? backend.list<DefectPhoto>('defect_photos', { in: ['defect_id', ids], order: ['created_at', 'asc'] }) : Promise.resolve([] as DefectPhoto[]),
    single ? backend.list<DefectEvent>('defect_events', { eq: { defect_id: ids[0] }, order: ['created_at', 'asc'] }) : Promise.resolve([] as DefectEvent[])
  ]);
  const cs = settings[0] ?? null;
  return buildMaengelPdf({
    company: { name: me.company?.name ?? 'Firma', address: me.company?.address ?? null }, cs, logo: await loadLogo(cs?.logo_path),
    defects: list, photos, events, single, scope, lookup, by: me.profile.full_name, created: dateCH(today()), today: today(), photoUrl: (p) => backend.fileUrl(p)
  });
}
