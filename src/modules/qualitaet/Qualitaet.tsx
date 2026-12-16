// Modul «Qualitätskontrolle»: Objekte vor Ort prüfen (Reinigungskontrolle, Abnahme, Objektkontrolle). Pro Raum und Kriterium
// «in Ordnung», «leichter Mangel», «schwerer Mangel» oder «nicht vorhanden», bei Mängeln Bemerkung und Foto; die Bewertung in Prozent
// rechnet die Datenbank. Abschliessen mit Bemerkung und auf Wunsch Unterschrift, danach gesperrt. Nacharbeit wird ein Auftrag in der
// Einsatzplanung (kein eigenes Aufgabenmodul). Verlauf pro Objekt, Vorlagen (auch Wohnungsabnahme), PDF und CSV.
// Die Regeln setzt die Datenbank: supabase/migrations/0043_qualitaet.sql. Link auf eine Kontrolle: #/m/qualitaet?id=…
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Empty, FileButton, SearchBox, Tabs, useConfirm } from '../../components/kit';
import { ErrorBox, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { CompanySettings, Customer, Job, QcArea, QcCheck, QcRating, QcTemplate, Site } from '../../lib/data';
import { dateCH } from '../../lib/format';
import { openBlob, preparePhoto } from '../../lib/files';
import { useFileUrl, usePeople, useRows } from '../../lib/hooks';
import { canUse } from '../../lib/modules';
import type { ModProps } from '../../pages/ModulePage';
import { JobDialog, type JobDraft } from '../einsatz/JobDialog';
import { Thumb } from '../maengel/dialogs';
import { addDays, today } from '../shared';
import { CheckInfoDialog, CloseDialog, NewCheckDialog, TemplateDialog } from './dialogs';
import {
  KIND, RATING, RATINGS, addArea, areaCounts, checksCsv, closeError, counts, defects, defectsText, filterChecks, fmtScore, isDefect, missingStd, rate, removeArea,
  restOk, result, reworkNotes, score, setNote, setPhoto, stats, stdRow, trends, type StatusFilter, type Trend
} from './qualitaet';

export const QC_ICON = 'M9 3.5h6v3H9zM7 5H5v16h14V5h-2M8.5 13.5l2.5 2.5 4.5-5';
const PDF_ICON = 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6';
const CSV_ICON = 'M4 4h16v16H4zM4 9.5h16M4 15h16M9.5 4v16';
const EDIT_ICON = 'M4 20h4l10.5-10.5-4-4L4 16zM13.5 6.5l4 4';
const msg = (e: unknown) => (e as Error).message;
const fileSafe = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'Kontrolle';
function download(name: string, text: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

type Tab = 'kontrollen' | 'verlauf' | 'vorlagen';
const STATUS: [StatusFilter, string][] = [['alle', 'Alle'], ['offen', 'Offen'], ['abgeschlossen', 'Abgeschlossen'], ['verfehlt', 'Ziel verfehlt']];

export default function Qualitaet({ edit, del }: ModProps) {
  const [sp, setSp] = useSearchParams();
  const openId = sp.get('id');
  const setOpen = (id: string | null) => { const n = new URLSearchParams(sp); if (id) n.set('id', id); else n.delete('id'); setSp(n, { replace: !id }); };
  const checks = useRows<QcCheck>('qc_checks', { order: ['checked_on', 'desc'] });
  const templates = useRows<QcTemplate>('qc_templates', { order: ['name', 'asc'] });
  const customers = useRows<Customer>('customers', { order: ['name', 'asc'] });
  const sites = useRows<Site>('sites');
  const [tab, setTab] = useState<Tab>('kontrollen');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<StatusFilter>('alle');
  const [creating, setCreating] = useState(false);
  const [tpl, setTpl] = useState<{ t?: QcTemplate } | null>(null);
  const [busy, setBusy] = useState(false);

  const all = checks.rows ?? [];
  const T = templates.rows ?? [];
  const shown = useMemo(() => filterChecks(all, q, status), [all, q, status]);
  const st = useMemo(() => stats(all, today()), [all]);
  const tr = useMemo(() => trends(all), [all]);
  const open = openId ? all.find((c) => c.id === openId) : undefined;
  const missing = missingStd(T);

  async function addStandard() {
    setBusy(true);
    try {
      for (const s of missing) await backend.insert('qc_templates', stdRow(s));
      toast(missing.length === 1 ? 'Standardvorlage eingefügt.' : `${missing.length} Standardvorlagen eingefügt.`);
      await templates.reload();
    } catch (e) { toast(msg(e), true); } finally { setBusy(false); }
  }

  const tabs: [Tab, string, number?][] = [['kontrollen', 'Kontrollen', all.length], ['verlauf', 'Verlauf'], ['vorlagen', 'Vorlagen', T.length]];
  return (
    <AppShell title="Qualitätskontrolle" back="/">
      <ErrorBox msg={checks.err ?? templates.err ?? customers.err} />
      {!checks.rows && !checks.err && <Spinner />}
      {checks.rows && openId && !open && <Empty icon={QC_ICON}><p><b>Diese Kontrolle gibt es nicht mehr.</b></p><button className="btn" onClick={() => setOpen(null)}>Alle Kontrollen</button></Empty>}
      {checks.rows && open && <CheckView key={open.id} check={open} edit={edit} del={del} customers={customers.rows ?? []} sites={sites.rows ?? []}
        onBack={() => { setOpen(null); void checks.reload(); }} onChanged={() => checks.reload()} />}
      {checks.rows && !openId && (
        <>
          <div className="toolbar row wrap kybar">
            <button className="btn pri" onClick={() => setCreating(true)} disabled={!templates.rows}><Icon name="plus" size={18} />Neue Kontrolle</button>
            {all.length > 0 && <button className="btn" onClick={() => download(`Qualitaetskontrollen_${today()}.csv`, checksCsv(shown))}><Icon d={CSV_ICON} size={16} />CSV</button>}
          </div>
          <div className="kpis qckpis">
            <div className="kpi"><span>Kontrollen (90 Tage)</span><b>{st.count}</b></div>
            <div className="kpi"><span>Durchschnitt</span><b>{fmtScore(st.avg)}</b></div>
            <div className="kpi"><span>Ziel verfehlt</span><b className={st.below ? 'qcbad' : ''}>{st.below}</b></div>
            <div className="kpi"><span>Offen</span><b>{st.open}</b></div>
          </div>
          <Tabs value={tab} onChange={setTab} items={tabs} label="Qualitätskontrolle" />
          {tab === 'kontrollen' && (
            <>
              {all.length > 0 && (
                <div className="rfilter" aria-label="Filter">
                  <SearchBox id="qc-q" value={q} onChange={setQ} placeholder="Objekt, Kontrolle, Prüfer" />
                  <label className="sr" htmlFor="qc-status">Status</label>
                  <select id="qc-status" value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)}>
                    {STATUS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
                  </select>
                </div>
              )}
              {!all.length
                ? <Empty icon={QC_ICON}>
                  <p><b>Noch keine Kontrollen.</b> Prüfen Sie ein Objekt Raum für Raum: «in Ordnung», leichter oder schwerer Mangel, mit Foto und Bemerkung.
                    Die Bewertung in Prozent zeigt, ob der Zielwert erreicht ist.</p>
                  <button className="btn pri" onClick={() => setCreating(true)} disabled={!templates.rows}><Icon name="plus" size={18} />Neue Kontrolle</button>
                </Empty>
                : !shown.length
                  ? <Empty icon={QC_ICON}><p><b>Keine Kontrolle für diese Auswahl.</b></p></Empty>
                  : <ul className="cards qclist">
                    {shown.map((c) => {
                      const r = result(c), k = counts(c.items);
                      return (
                        <li key={c.id} className="card">
                          <div className="qcrow">
                            <button className="linkbtn" onClick={() => setOpen(c.id)}><b>{c.object_name || 'Ohne Objekt'}</b></button>
                            <span className={'pill ' + r.cls}>{r.text}</span>
                          </div>
                          <div>{c.title} <span className="muted">· {KIND[c.kind]}</span></div>
                          <div className="muted small">
                            {dateCH(c.checked_on)} · {c.inspector_name || 'Unbekannt'}
                            {c.status === 'abgeschlossen'
                              ? <> · <b className="qcval">{fmtScore(c.score)}</b> (Ziel&nbsp;{c.target}&nbsp;%){k.schwer + k.leicht ? ` · ${defectsText(k.schwer + k.leicht)}` : ''}</>
                              : <> · {k.rated} von {k.total} bewertet</>}
                          </div>
                        </li>
                      );
                    })}
                  </ul>}
            </>
          )}
          {tab === 'verlauf' && <TrendView trends={tr} onOpen={setOpen} />}
          {tab === 'vorlagen' && (
            <>
              {edit && (
                <div className="toolbar row wrap">
                  <button className="btn" onClick={() => setTpl({})}><Icon name="plus" size={18} />Neue Vorlage</button>
                  {missing.length > 0 && <button className="btn" onClick={() => void addStandard()} disabled={busy}>Standardvorlagen einfügen ({missing.length})</button>}
                </div>
              )}
              {!T.length
                ? <Empty icon={QC_ICON}><p><b>Noch keine Vorlagen.</b> {edit
                  ? 'Eine Vorlage legt Kriterien, Räume und Zielwert fest. «Standardvorlagen einfügen» bringt Büroreinigung, Sanitär, Treppenhaus und Wohnungsabnahme.'
                  : 'Die Einsatzleitung legt die Vorlagen an. Eine Kontrolle geht auch ohne Vorlage.'}</p></Empty>
                : <ul className="cards qclist">
                  {T.map((t) => (
                    <li key={t.id} className={'card' + (t.active ? '' : ' off')}>
                      <div className="qcrow">
                        {edit ? <button className="linkbtn" onClick={() => setTpl({ t })}><b>{t.name}</b></button> : <b>{t.name}</b>}
                        {!t.active && <span className="pill">Inaktiv</span>}
                      </div>
                      <div className="muted small">{KIND[t.kind]} · Ziel&nbsp;{t.target}&nbsp;% · {t.criteria.length} Kriterien{t.areas.length ? ` · ${t.areas.length} Räume` : ''}</div>
                      <div className="small qccrit">{t.criteria.join(' · ')}</div>
                    </li>
                  ))}
                </ul>}
            </>
          )}
        </>
      )}
      {creating && <NewCheckDialog templates={T} customers={customers.rows ?? []} sites={sites.rows ?? []} onClose={() => setCreating(false)}
        onDone={(c) => { setCreating(false); toast('Kontrolle gestartet.'); void checks.reload().then(() => setOpen(c.id)); }} />}
      {tpl && <TemplateDialog initial={tpl.t} del={del} onClose={() => setTpl(null)} onDone={(t) => { setTpl(null); toast(t); void templates.reload(); }} />}
    </AppShell>
  );
}

// ---------- Verlauf pro Objekt ----------
function TrendView({ trends: list, onOpen }: { trends: Trend[]; onOpen: (id: string) => void }) {
  if (!list.length) return <Empty icon={QC_ICON}><p><b>Noch kein Verlauf.</b> Sobald Kontrollen abgeschlossen sind, sehen Sie hier pro Objekt die Bewertungen im Vergleich zum Zielwert.</p></Empty>;
  return (
    <>
      <div className="qclegend muted small" aria-hidden="true">
        <span><i className="qcsw ok" />Ziel erreicht</span><span><i className="qcsw miss" />Ziel verfehlt</span><span><i className="qcsw line" />Zielwert</span>
      </div>
      <ul className="cards qctrend">
        {list.map((t) => {
          const goal = t.last.target;
          return (
            <li key={t.key} className="card">
              <div className="qcrow">
                <b>{t.name}</b>
                <span className="muted small">Ø {fmtScore(t.avg)}{t.delta != null ? ` · ${t.delta > 0 ? '+' : ''}${t.delta.toFixed(1)} Punkte zur vorherigen` : ''}</span>
              </div>
              <div className="qcbars" role="list" aria-label={`Bewertungen ${t.name}, Zielwert ${goal} %`}>
                <span className="qcgoal" style={{ bottom: `calc(20px + (100% - 38px) * ${goal / 100})` }}><span>Ziel {goal}&nbsp;%</span></span>
                {t.checks.map((c) => {
                  const ok = Number(c.score) >= c.target;
                  return (
                    <button key={c.id} role="listitem" className={'qcbar' + (ok ? ' ok' : ' miss')} onClick={() => onOpen(c.id)}
                      aria-label={`${dateCH(c.checked_on)}: ${fmtScore(c.score)}, ${ok ? 'Ziel erreicht' : 'Ziel verfehlt'}`} title={`${dateCH(c.checked_on)} · ${c.title}`}>
                      <span className="qcbf" style={{ height: `${Math.max(2, Number(c.score))}%` }}><span className="qcbv">{Math.round(Number(c.score))}</span></span>
                      <span className="qcbd">{dateCH(c.checked_on).slice(0, 5)}</span>
                    </button>
                  );
                })}
              </div>
              {t.below > 0 && <div className="small"><span className="pill red">{t.below}× Ziel verfehlt</span></div>}
            </li>
          );
        })}
      </ul>
    </>
  );
}

// ---------- Eine Kontrolle ----------
function SignatureImg({ path, name }: { path: string; name: string }) {
  const url = useFileUrl(path);
  return <figure className="qcsig">{url ? <img src={url} alt={`Unterschrift ${name}`} /> : <span className="muted small">Unterschrift</span>}<figcaption className="small">{name}</figcaption></figure>;
}

function CheckView({ check, edit, del, customers, sites, onBack, onChanged }: {
  check: QcCheck; edit: boolean; del: boolean; customers: Customer[]; sites: Site[]; onBack: () => void; onChanged: () => Promise<unknown>;
}) {
  const me = useMe();
  const { people } = usePeople();
  const own = check.created_by === me.profile.id;
  const closed = check.status === 'abgeschlossen';
  const canRate = !closed && (edit || own);
  const canDel = del || (own && !closed);
  const [items, setItems] = useState<QcArea[]>(check.items);
  const [saving, setSaving] = useState<'ok' | 'busy' | 'err'>('ok');
  const [err, setErr] = useState<string | null>(null);
  const [dlg, setDlg] = useState<'close' | 'info' | null>(null);
  const [termin, setTermin] = useState<{ draft: JobDraft; jobs: Job[] } | null>(null);
  const [area, setArea] = useState('');
  const [upl, setUpl] = useState<string | null>(null);
  const [allRows, setAllRows] = useState(false);
  const { confirm, dialog } = useConfirm();
  const job = useRows<Job>('jobs', { eq: { id: check.job_id ?? '' } }, !!check.job_id && canUse(me, 'einsatzplanung'));

  // Speichern im Hintergrund: 600 ms nach der letzten Änderung, der Reihe nach (nie zwei Speicherungen gleichzeitig)
  const pending = useRef<QcArea[] | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const chain = useRef<Promise<void>>(Promise.resolve());
  const flush = () => {
    window.clearTimeout(timer.current);
    chain.current = chain.current.then(async () => {
      const it = pending.current;
      if (!it) return;
      pending.current = null;
      try {
        await backend.update('qc_checks', check.id, { items: it });
        if (!pending.current) setSaving('ok');
      } catch (e) {
        if (!pending.current) pending.current = it;
        setSaving('err'); setErr(msg(e));
      }
    });
    return chain.current;
  };
  const change = (next: QcArea[]) => {
    setItems(next); setErr(null);
    pending.current = next; setSaving('busy');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), 600);
  };
  useEffect(() => () => { void flush(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const back = async () => { await flush(); onBack(); };

  const view = closed ? check.items : items;
  const c = counts(view);
  const s = closed ? (check.score == null ? null : Number(check.score)) : score(view);
  const r = result(check);
  const def = defects(view);

  async function photo(ai: number, ri: number, f: File) {
    setErr(null); setUpl(`${ai}:${ri}`);
    try {
      const p = await preparePhoto(f);
      const path = await backend.upload(p.blob, p.name);
      change(setPhoto(items, ai, ri, path));
      await flush();
    } catch (e) { setErr(msg(e)); } finally { setUpl(null); }
  }
  async function startClose() {
    await flush();
    if (pending.current) return;
    const e = closeError(items);
    if (e) { setErr(e); return; }
    setDlg('close');
  }
  async function reopen() {
    if (!(await confirm('Kontrolle wieder öffnen? Bewertung und Unterschrift gelten dann nicht mehr; nach dem Ändern wird sie neu abgeschlossen.', 'Wieder öffnen'))) return;
    try { await backend.update('qc_checks', check.id, { status: 'offen' }); await onChanged(); toast('Kontrolle wieder geöffnet.'); } catch (e) { setErr(msg(e)); }
  }
  async function remove() {
    const what = closed ? 'Abgeschlossene Kontrolle' : 'Kontrolle';
    if (!(await confirm(`${what} «${check.title}»${check.object_name ? ` (${check.object_name})` : ''} vom ${dateCH(check.checked_on)} löschen?`))) return;
    window.clearTimeout(timer.current); pending.current = null;
    try { await backend.remove('qc_checks', check.id); toast('Kontrolle gelöscht.'); onBack(); } catch (e) { setErr(msg(e)); }
  }
  async function removeArea_(ai: number) {
    const a = items[ai];
    if (areaCounts(a).rated && !(await confirm(`Raum «${a.name}» mit den Bewertungen entfernen?`, 'Entfernen'))) return;
    change(removeArea(items, ai));
  }
  function addArea_(e: React.FormEvent) {
    e.preventDefault();
    const n = area.trim();
    if (!n) return;
    if (items.some((a) => a.name === n)) { setErr(`Den Raum «${n}» gibt es schon.`); return; }
    if (!items[0]?.rows.length) { setErr('Die Kontrolle hat keine Kriterien.'); return; }
    change(addArea(items, n)); setArea('');
  }
  async function plan() {
    setErr(null);
    try {
      const jobs = await backend.list<Job>('jobs', { gte: ['date', today()], lte: ['date', addDays(today(), 90)] });
      setTermin({ jobs, draft: { customer_id: check.customer_id ?? undefined, site_id: check.site_id ?? undefined, title: `Nacharbeit: ${check.title}`.slice(0, 120), notes: reworkNotes(check) } });
    } catch (e) { setErr(msg(e)); }
  }
  async function planned(j: Job) {
    setTermin(null);
    try { await backend.update('qc_checks', check.id, { job_id: j.id }); await onChanged(); toast(`Nacharbeit am ${dateCH(j.date)} um ${j.start_time} geplant.`); }
    catch (e) { setErr(msg(e)); }
  }
  async function pdf() {
    try {
      await openBlob(async () => {
        const [{ loadLogo }, settings, { buildQcPdf }] = await Promise.all([import('../../lib/logo'),
          backend.list<CompanySettings>('company_settings').catch(() => [] as CompanySettings[]), import('./qualitaetPdf')]);
        const cs = settings[0] ?? null;
        return buildQcPdf({ company: { name: me.company?.name ?? 'Firma', address: me.company?.address ?? null }, cs, logo: await loadLogo(cs?.logo_path), check: { ...check, items: view, score: s } });
      }, `Qualitaetskontrolle_${fileSafe(check.object_name || check.title)}_${check.checked_on}.pdf`);
    } catch (e) { toast(msg(e), true); }
  }
  const canJob = closed && !check.job_id && def.length > 0 && (edit || own) && canUse(me, 'einsatzplanung', true);

  return (
    <>
      <div className="toolbar row wrap">
        <button className="linkbtn" onClick={() => void back()}><Icon name="back" size={16} />Alle Kontrollen</button>
      </div>
      <section className="card qchead" aria-label="Kontrolle">
        <div className="qcrow">
          <h2>{check.object_name || 'Ohne Objekt'}</h2>
          <span className={'pill ' + r.cls}>{r.text}</span>
        </div>
        <div className="muted">{check.title} · {KIND[check.kind]} · {dateCH(check.checked_on)} · {check.inspector_name || 'Unbekannt'}</div>
        {check.present && <div className="muted small">Anwesend: {check.present}</div>}
        <div className="row wrap obact">
          {canRate && <button className="btn pri" onClick={() => void startClose()} disabled={saving === 'busy' && !!pending.current}><Icon name="check" size={16} />Abschliessen</button>}
          {canRate && <button className="btn" onClick={() => setDlg('info')}><Icon d={EDIT_ICON} size={16} />Angaben</button>}
          <button className="btn" onClick={() => void pdf()}><Icon d={PDF_ICON} size={16} />PDF</button>
          {canJob && <button className="btn" onClick={() => void plan()}>Nacharbeit planen</button>}
          {closed && edit && <button className="btn" onClick={() => void reopen()}>Wieder öffnen</button>}
          {canDel && <button className="btn danger" onClick={() => void remove()}>Löschen</button>}
        </div>
      </section>
      <div className="kpis qckpis">
        <div className="kpi"><span>Bewertung</span><b className={s != null && s < check.target ? 'qcbad' : ''}>{fmtScore(s)}</b><small className="muted">Zielwert {check.target}&nbsp;%</small></div>
        <div className="kpi"><span>Bewertet</span><b>{c.rated} / {c.total}</b>{!closed && c.open > 0 && <small className="muted">{c.open} offen</small>}</div>
        <div className="kpi"><span>Leichte Mängel</span><b>{c.leicht}</b></div>
        <div className="kpi"><span>Schwere Mängel</span><b className={c.schwer ? 'qcbad' : ''}>{c.schwer}</b></div>
      </div>
      {!closed && <div className="qcsave small" role="status" aria-live="polite">
        {saving === 'busy' ? 'Wird gespeichert …' : saving === 'err' ? <>Nicht gespeichert. <button className="linkbtn" onClick={() => void flush()}>Erneut versuchen</button></> : canRate ? 'Alles gespeichert' : 'Nur ansehen: Bewerten kann, wer die Kontrolle begonnen hat oder sie bearbeiten darf.'}
      </div>}
      <ErrorBox msg={err ?? job.err} />
      {check.job_id && (
        <div className="card qcjob"><b>Nacharbeit:</b> {canUse(me, 'einsatzplanung')
          ? <Link to={`/m/einsatzplanung/auftrag/${check.job_id}`}>{job.rows?.[0] ? `${dateCH(job.rows[0].date)} ${job.rows[0].start_time} · ${job.rows[0].title}` : 'Auftrag öffnen'}</Link>
          : 'als Auftrag geplant'}</div>
      )}
      {closed && (check.note || check.sign_path) && (
        <section className="card qcclosed" aria-label="Abschluss">
          {check.note && <p className="qcnote">{check.note}</p>}
          {check.sign_path && <SignatureImg path={check.sign_path} name={check.signer_name} />}
          <div className="muted small">Abgeschlossen {check.closed_at ? `am ${dateCH(check.closed_at.slice(0, 10))}` : ''}</div>
        </section>
      )}
      {closed && (
        <div className="row wrap qcshow">
          <span className="muted small">{allRows ? 'Alle Punkte' : 'Nur Mängel und «nicht vorhanden»'}</span>
          <button className="linkbtn small" onClick={() => setAllRows((v) => !v)} aria-pressed={allRows}>{allRows ? 'Nur Mängel zeigen' : 'Alle Punkte zeigen'}</button>
        </div>
      )}
      <div className="qcareas">
        {view.map((a, ai) => {
          const ac = areaCounts(a);
          const short = closed && !allRows;
          return (
            <section key={ai} className="card qcarea" aria-label={a.name}>
              <header className="qcrow">
                <h3>{a.name}</h3>
                <span className="muted small">{ac.rated} / {ac.total}{ac.schwer + ac.leicht ? ` · ${defectsText(ac.schwer + ac.leicht)}` : ''}</span>
              </header>
              {short && !a.rows.some((x) => x.r !== 'ok') && <p className="muted small qcallok">Alles in Ordnung.</p>}
              <ul className="qcitems">
                {a.rows.map((row, ri) => short && row.r === 'ok' ? null : (
                  <li key={ri} className={'qcitem' + (row.r ? ' r-' + row.r : '')}>
                    <div className="qcline">
                      <span className="qcc">{row.c}</span>
                      {canRate
                        ? <span className="qcbtns" role="group" aria-label={`${a.name}: ${row.c}`}>
                          {RATINGS.map((k: QcRating) => (
                            <button key={k} type="button" className={'qcb ' + k} aria-pressed={row.r === k} title={RATING[k].label}
                              onClick={() => change(rate(items, ai, ri, k))}>{RATING[k].short}</button>
                          ))}
                        </span>
                        : <span className={'pill ' + (row.r ? RATING[row.r].cls : '')}>{row.r ? RATING[row.r].label : 'Offen'}</span>}
                    </div>
                    {(isDefect(row.r) || row.n || row.p) && (
                      <div className="qcdef">
                        {canRate
                          ? <input aria-label={`Bemerkung ${a.name}: ${row.c}`} placeholder="Bemerkung zum Mangel" maxLength={500} value={row.n ?? ''}
                            onChange={(e) => change(setNote(items, ai, ri, e.target.value))} />
                          : row.n && <span className="small">{row.n}</span>}
                        {row.p && <Thumb path={row.p} alt={`Foto ${a.name}: ${row.c}`} onRemove={canRate ? () => change(setPhoto(items, ai, ri, null)) : undefined} />}
                        {canRate && !row.p && (
                          <FileButton accept="image/*" capture="environment" className="btn small" disabled={upl !== null} onFile={(f) => void photo(ai, ri, f)}>
                            <Icon name="camera" size={16} />{upl === `${ai}:${ri}` ? 'Wird geladen …' : 'Foto'}
                          </FileButton>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              {canRate && (
                <div className="row wrap qcareaact">
                  {ac.open > 0 && <button className="btn small" onClick={() => change(restOk(items, ai))}>Rest in Ordnung ({ac.open})</button>}
                  {items.length > 1 && <button className="linkbtn small" onClick={() => void removeArea_(ai)}>Raum entfernen</button>}
                </div>
              )}
            </section>
          );
        })}
      </div>
      {canRate && (
        <form className="row wrap qcadd" onSubmit={addArea_}>
          <label className="sr" htmlFor="qc-newarea">Weiterer Raum</label>
          <input id="qc-newarea" value={area} maxLength={120} placeholder="Weiterer Raum, z. B. Lift" onChange={(e) => setArea(e.target.value)} />
          <button className="btn" type="submit" disabled={!area.trim()}><Icon name="plus" size={16} />Raum dazu</button>
        </form>
      )}
      {dlg === 'close' && <CloseDialog check={check} items={items} onClose={() => setDlg(null)}
        onDone={(t) => { setDlg(null); toast(t); void onChanged(); }} />}
      {dlg === 'info' && <CheckInfoDialog check={check} customers={customers} sites={sites} onClose={() => setDlg(null)}
        onDone={(t) => { setDlg(null); toast(t); void onChanged(); }} />}
      {termin && (
        <JobDialog draft={termin.draft} customers={customers} sites={sites} people={people} jobs={termin.jobs}
          onClose={() => setTermin(null)} onData={() => undefined} onSaved={(j) => void planned(j)} />
      )}
      {dialog}
    </>
  );
}
