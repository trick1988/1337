import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Empty, SearchBox, Tabs } from '../../components/kit';
import { ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { Customer, Invoice, Job, Lead, LeadStatus, Site } from '../../lib/data';
import { chf, dateCH } from '../../lib/format';
import { useFileUrl, useRows } from '../../lib/hooks';
import { canUse, moduleByKey } from '../../lib/modules';
import { refreshNewLeads } from '../../lib/newLeads';
import type { ModProps } from '../../pages/ModulePage';
import { dayLabel, norm, today } from '../shared';
import { useCardDrag } from './drag';
import { FormSettings } from './FormSettings';
import { LeadDialog } from './LeadDialog';
import { LOST_REASONS, OPEN, STAGES, ago, byBoard, headline, kpis, needsRenumber, sortAt, sourceLabel, sourcePill, stage, valueText, who } from './lead';
import { Stats } from './Stats';

type View = 'eingang' | 'brett' | 'auswertung' | 'formular';
type Filter = 'alle' | 'neu' | 'offen' | 'gewonnen' | 'verloren';
const VIEWS: View[] = ['eingang', 'brett', 'auswertung', 'formular'];
/** Abgeschlossene Spalten zeigen nur die letzten Karten */
const DONE_SHOWN = 4;

export default function Anfragen({ edit }: ModProps) {
  const me = useMe();
  const [sp, setSp] = useSearchParams();
  const view: View = VIEWS.includes(sp.get('ansicht') as View) ? (sp.get('ansicht') as View) : 'eingang';
  const setView = (v: View) => setSp(v === 'eingang' ? {} : { ansicht: v }, { replace: true });
  const { rows, err, reload, setRows } = useRows<Lead>('leads', { order: ['created_at', 'desc'] });
  const customers = useRows<Customer>('customers', { order: ['name', 'asc'] });
  const sites = useRows<Site>('sites');
  const seeJobs = canUse(me, 'einsatzplanung'), seeInv = canUse(me, 'buchhaltung');
  const jobIds = useMemo(() => [...new Set((rows ?? []).map((l) => l.job_id).filter(Boolean) as string[])].sort(), [rows]);
  const invIds = useMemo(() => [...new Set((rows ?? []).map((l) => l.invoice_id).filter(Boolean) as string[])].sort(), [rows]);
  const jobs = useRows<Job>('jobs', { in: ['id', jobIds] }, seeJobs && jobIds.length > 0);
  const invs = useRows<Invoice>('invoices', { in: ['id', invIds] }, seeInv && invIds.length > 0);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('alle');
  const [open, setOpen] = useState<Lead | 'neu' | null>(null);
  const [lost, setLost] = useState<{ lead: Lead; index: number } | null>(null);
  const day = today();
  const all = rows ?? [];
  const k = kpis(all, day);
  const jobOf = (id: string | null) => (id ? jobs.rows?.find((j) => j.id === id) : undefined);
  const invOf = (id: string | null) => (id ? invs.rows?.find((i) => i.id === id) : undefined);

  const n = norm(q);
  const hit = (l: Lead) => !n || norm(`${l.name} ${l.org ?? ''} ${l.problem} ${l.street ?? ''} ${l.zip ?? ''} ${l.city ?? ''} ${l.description ?? ''} ${l.phone ?? ''} ${l.email ?? ''}`).includes(n);
  const found = all.filter(hit);
  const inFilter = (l: Lead, f: Filter) => f === 'alle' || (f === 'offen' ? OPEN.includes(l.status) : l.status === f);
  const cnt = (f: Filter) => found.filter((l) => inFilter(l, f)).length;
  const shown = found.filter((l) => inFilter(l, filter));

  function reloadAll() { void reload(); void refreshNewLeads(); }
  function changed(l: Lead) {
    setRows((o) => (o ?? []).map((x) => (x.id === l.id ? l : x)));
    void refreshNewLeads();
  }

  /** Karte auf dem Brett abgelegt */
  async function drop(l: Lead, status: LeadStatus, index: number, lostReason?: string) {
    if (status === 'verloren' && l.status !== 'verloren' && lostReason == null) { setLost({ lead: l, index }); return; }
    const col = all.filter((x) => x.status === status && x.id !== l.id && hit(x)).sort(byBoard);
    if (status === l.status) {
      const before = all.filter((x) => x.status === status && hit(x)).sort(byBoard);
      if (before.findIndex((x) => x.id === l.id) === index) return;
    }
    try {
      if (needsRenumber(col, index)) {
        // Gleiche Werte (ältere Karten): Spalte einmal neu nummerieren
        for (const [i, x] of col.entries()) { x.sort = i * 1000; await backend.update('leads', x.id, { sort: x.sort }); }
      }
      const patch: Partial<Lead> = { status, sort: sortAt(col, index) };
      if (status === 'verloren') patch.lost_reason = lostReason ?? l.lost_reason ?? null;
      setRows((o) => (o ?? []).map((x) => (x.id === l.id ? { ...x, ...patch } : x)));
      await backend.update('leads', l.id, patch);
      if (status !== l.status) toast(`${who(l)}: ${stage(status).label}.`);
      void refreshNewLeads();
      if (status === 'gewonnen' || l.status === 'gewonnen' || status === 'verloren') void reload(); // Abschlussdatum aus der Datenbank
    } catch (e) { toast((e as Error).message, true); void reload(); }
  }
  const bind = useCardDrag(edit, (l, s, i) => void drop(l, s, i), (s) => stage(s).label);

  const kpiBar = (
    <div className="kpis">
      <button className={'kpi' + (k.neu ? ' warnk' : '')} onClick={() => { setView('eingang'); setFilter('neu'); }}><span className="muted small">Neue Anfragen</span><b>{k.neu}</b></button>
      <button className="kpi" onClick={() => setView('brett')}><span className="muted small">In Bearbeitung</span><b>{k.open}</b></button>
      <div className="kpi"><span className="muted small">Gewonnen im {k.monthLabel}</span><b>{k.wonOf[0]} von {k.wonOf[1]}</b></div>
      <button className="kpi" onClick={() => { setView('eingang'); setFilter('offen'); }}><span className="muted small">Offene Offerten</span><b>{chf(k.offers)}</b></button>
    </div>
  );

  /** Was unter dem Titel einer Anfrage steht */
  function facts(l: Lead): string[] {
    const out: string[] = [];
    const j = jobOf(l.job_id), inv = invOf(l.invoice_id);
    if (l.status === 'neu') {
      out.push(ago(l.created_at));
      out.push(l.customer_id ? 'Kunde bekannt' : 'Neukunde');
    }
    if (l.description) out.push(`«${l.description.length > 90 ? l.description.slice(0, 88) + '…' : l.description}»`);
    if (l.status === 'neu' && l.wish) out.push(l.wish);
    if (j && (l.status === 'besichtigung' || l.status === 'kontaktiert')) out.push(`Termin ${dayLabel(j.date)} ${dateCH(j.date).slice(0, 6)} ${j.start_time}${j.status === 'erledigt' ? ' erledigt' : ' geplant'}`);
    if (inv && l.status === 'offerte') out.push(`Offerte ${inv.number}${inv.sent_at ? ` gesendet am ${dateCH(inv.sent_at.slice(0, 10)).slice(0, 6)}` : ''}`);
    if (l.status === 'gewonnen' && l.won_at) out.push(`gewonnen am ${dateCH(l.won_at.slice(0, 10))}`);
    if (l.status === 'verloren') out.push(l.lost_reason ? `verloren: ${l.lost_reason}` : 'verloren');
    if (l.follow_up && OPEN.concat('neu').includes(l.status)) out.push(followText(l.follow_up, day));
    return out;
  }

  return (
    <AppShell title="Anfragen" back="/" actions={
      <span className="row">
        <button className="btn" onClick={() => setView('formular')}>Formular und Link</button>
        {edit && <button className="btn pri" onClick={() => setOpen('neu')}><Icon name="plus" size={18} /><span className="hide-s">Anfrage erfassen</span></button>}
      </span>}>
      {view !== 'auswertung' && view !== 'formular' && kpiBar}
      <div className="toolbar">
        <Tabs label="Ansicht" value={view} onChange={setView} items={[['eingang', 'Eingang', k.neu], ['brett', 'Verkaufschancen'], ['auswertung', 'Auswertung'], ['formular', 'Formular und Link']]} />
        {(view === 'eingang' || view === 'brett') && <SearchBox id="a-q" value={q} onChange={setQ} placeholder="Name, Adresse, Problem" />}
      </div>
      <ErrorBox msg={err} />
      {!rows && !err && view !== 'formular' && <Spinner />}

      {view === 'eingang' && rows && (
        <>
          <Tabs label="Status" value={filter} onChange={setFilter} items={[['alle', 'Alle', cnt('alle')], ['neu', 'Neu', cnt('neu')], ['offen', 'In Bearbeitung', cnt('offen')], ['gewonnen', 'Gewonnen', cnt('gewonnen')], ['verloren', 'Verloren', cnt('verloren')]]} />
          {!all.length && (
            <Empty icon={moduleByKey('anfragen')!.icon}>
              Noch keine Anfragen. Unter «Formular und Link» finden Sie den Link für Ihre Website, Google und Facebook.{edit && ' Telefonische Anfragen erfassen Sie oben rechts.'}
            </Empty>
          )}
          {all.length > 0 && (
            <div className="list leads">
              {shown.map((l) => (
                <button key={l.id} className="li leadrow" onClick={() => setOpen(l)}>
                  <Thumb path={l.photos[0]} />
                  <span className="lmain"><b>{headline(l)}</b>
                    <span className="muted small"><span className={'srcpill ' + sourcePill(l.source)}>{sourceLabel(l.source)}</span>{facts(l).join(' · ')}</span></span>
                  {l.value != null && <span className="amt">{valueText(l, chf)}</span>}
                  <span className={'pill ' + stage(l.status).pill}>{stage(l.status).label}</span>
                </button>
              ))}
              {!shown.length && <p className="muted">{q ? `Keine Treffer für «${q}».` : 'Keine Anfragen in dieser Auswahl.'}</p>}
            </div>
          )}
        </>
      )}

      {view === 'brett' && rows && (
        <>
          <div className="lboard" aria-label="Verkaufschancen">
            {STAGES.map((s) => {
              const col = found.filter((l) => l.status === s.key).sort(byBoard);
              const done = s.key === 'gewonnen' || s.key === 'verloren';
              const vis = done ? col.slice(0, DONE_SHOWN) : col;
              return (
                <section key={s.key} className={'lcol ' + s.key} data-col={s.key} aria-label={s.label}>
                  <h3>{s.label}<span>{col.length}</span></h3>
                  <div className="lcards" data-cards="">
                    {vis.map((l) => {
                      const j = jobOf(l.job_id);
                      const due = l.follow_up && !done ? followText(l.follow_up, day) : '';
                      return (
                        <button key={l.id} className="lcard" data-lead={l.id} onClick={() => setOpen(l)} {...bind(l)}>
                          <b>{who(l)}</b>
                          <span className="muted">{[l.problem || 'Anfrage', l.city].filter(Boolean).join(' · ')}</span>
                          <span><span className={'srcpill ' + sourcePill(l.source)}>{sourceLabel(l.source)}</span></span>
                          <span className="v">{l.value != null ? valueText(l, chf) : 'offen'}</span>
                          {j && s.key === 'besichtigung' && <span className="muted small">{dayLabel(j.date)} {dateCH(j.date).slice(0, 6)} {j.start_time}</span>}
                          {s.key === 'verloren' && l.lost_reason && <span className="muted small">{l.lost_reason}</span>}
                          {due && <span className={'due' + (l.follow_up! <= day ? ' late' : '')}>{due}</span>}
                        </button>
                      );
                    })}
                    {!col.length && <p className="muted small lempty">{edit ? 'Karte hierher ziehen' : 'Keine'}</p>}
                  </div>
                  {done && col.length > vis.length && <button className="linkbtn small lmore" onClick={() => { setView('eingang'); setFilter(s.key as Filter); }}>+ {col.length - vis.length} weitere</button>}
                </section>
              );
            })}
          </div>
          {edit && <p className="muted small">Karte mit der Maus ziehen oder auf dem Handy kurz gedrückt halten und in die nächste Spalte schieben. Antippen öffnet die Anfrage.</p>}
        </>
      )}

      {view === 'auswertung' && rows && <Stats leads={all} edit={edit} />}
      {view === 'formular' && <FormSettings edit={edit} onLead={reloadAll} />}

      {open && customers.rows && sites.rows && (
        <LeadDialog lead={open === 'neu' ? undefined : open} edit={edit} customers={customers.rows} sites={sites.rows} job={open === 'neu' ? undefined : jobOf(open.job_id)} invoice={open === 'neu' ? undefined : invOf(open.invoice_id)}
          onClose={() => setOpen(null)}
          onData={() => { void customers.reload(); void sites.reload(); }}
          onSaved={(l, msg, close = true) => {
            if (open === 'neu') { setRows((o) => [l, ...(o ?? [])]); void refreshNewLeads(); setFilter('alle'); } else changed(l);
            if (msg) toast(msg);
            if (close) setOpen(null); else setOpen(l);
            if (l.job_id) void jobs.reload();
          }}
          onDeleted={(l) => { setOpen(null); setRows((o) => (o ?? []).filter((x) => x.id !== l.id)); void refreshNewLeads(); toast('Anfrage gelöscht.'); }} />
      )}
      {lost && <LostDialog lead={lost.lead} onClose={() => setLost(null)} onOk={(r) => { const x = lost; setLost(null); void drop(x.lead, 'verloren', x.index, r); }} />}
    </AppShell>
  );
}

/** «Nachfassen heute», «Nachfassen seit 3.3.», «nachfassen 11.03.» */
export function followText(d: string, day: string) {
  if (d === day) return 'Nachfassen heute';
  if (d < day) return `Nachfassen seit ${dateCH(d).slice(0, 6)}`;
  return `nachfassen ${dateCH(d).slice(0, 6)}`;
}

function Thumb({ path }: { path?: string }) {
  const url = useFileUrl(path);
  return <span className={'lthumb' + (path ? '' : ' none')} aria-hidden="true">{url && <img src={url} alt="" loading="lazy" />}</span>;
}

/** Grund für «Verloren» (hilft später in der Auswertung) */
export function LostDialog({ lead, onClose, onOk }: { lead: Lead; onClose: () => void; onOk: (reason: string) => void }) {
  const [r, setR] = useState(lead.lost_reason ?? '');
  return (
    <Modal title={`${who(lead)}: verloren`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="lost-f">Als verloren markieren</button></>}>
      <form id="lost-f" className="form" onSubmit={(e) => { e.preventDefault(); onOk(r.trim()); }}>
        <span className="flab">Warum? (freiwillig)</span>
        <div className="chips">
          {LOST_REASONS.map((x) => <button type="button" key={x} className={'chip' + (r === x ? ' on' : '')} aria-pressed={r === x} onClick={() => setR(r === x ? '' : x)}>{x}</button>)}
        </div>
        <div className="fl"><label htmlFor="lost-r">Eigener Grund</label><input id="lost-r" value={r} maxLength={200} onChange={(e) => setR(e.target.value)} /></div>
      </form>
    </Modal>
  );
}
