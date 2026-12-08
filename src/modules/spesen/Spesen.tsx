// Modul «Spesen»: Mitarbeitende erfassen ihre Spesen unterwegs (Beleg fotografieren, Kilometer mit dem Privatauto, Pauschale)
// und sehen nur die eigenen. Mit «Spesen bearbeiten» (und als Admin): Spesen aller sehen, genehmigen oder mit Grund ablehnen,
// separat auszahlen; sonst kommen genehmigte Spesen mit dem nächsten Lohn (ohne AHV-Abzüge). Auswertung pro Person, Monat und
// Kategorie mit Vorsteuer und Hilfe für den Lohnausweis, CSV für das Treuhand. Das Spesenreglement legt der Admin fest.
// Regeln in der Datenbank: supabase/migrations/0017_spesen.sql.
import { useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Empty, Tabs, useConfirm } from '../../components/kit';
import { ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { ClaimCategory, CompanySettings, ExpenseClaim, FlatAllowance } from '../../lib/data';
import { chf, dateCH, firstName } from '../../lib/format';
import { usePeople, useRows } from '../../lib/hooks';
import { canPerson, seesOthers } from '../../lib/modules';
import type { ModProps } from '../../pages/ModulePage';
import { today } from '../shared';
import { ClaimDialog, kindOf, type ClaimKind } from './ClaimDialog';
import { ClaimThumb } from './ClaimThumb';
import {
  CATS, RECEIPT_CATS, STATUS, VAT_RATES, catLabel, claimsCsv, counts, lohnausweis, receiptRule, rulesOf, vatOf, warnings, yearSummary, type Rules
} from './spesen';

type View = 'meine' | 'freigeben' | 'auswertung' | 'reglement';
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const sum = (l: ExpenseClaim[]) => Math.round(l.reduce((s, c) => s + Number(c.amount), 0) * 100) / 100;
const kmText = (c: ExpenseClaim) => (c.km != null ? `${Number(c.km).toLocaleString('de-CH')} km à ${chf(Number(c.km_rate ?? 0))}` : '');
/** Wie und wann ausbezahlt */
function payText(c: ExpenseClaim) {
  if (c.status === 'ausbezahlt') return c.payout === 'separat' ? `separat ausbezahlt am ${dateCH(c.paid_at)}` : `mit dem Lohn ausbezahlt (${dateCH(c.paid_at)})`;
  if (c.status === 'genehmigt') return c.payslip_id ? 'in der Lohnabrechnung (Entwurf)' : 'kommt mit dem nächsten Lohn';
  return '';
}

export default function Spesen({ edit }: ModProps) {
  const me = useMe();
  const admin = me.profile.role === 'admin';
  const [sp, setSp] = useSearchParams();
  // Freigeben und Auswertung: wer Spesen anderer bearbeiten (freigeben) darf, für die freigegebenen Personen
  const approver = edit && seesOthers(me, 'spesen');
  const views: View[] = approver ? ['meine', 'freigeben', 'auswertung', 'reglement'] : ['meine', 'reglement'];
  const view: View = views.includes(sp.get('ansicht') as View) ? (sp.get('ansicht') as View) : 'meine';
  const setView = (v: View) => setSp(v === 'meine' ? {} : { ansicht: v }, { replace: true });
  const settings = useRows<CompanySettings>('company_settings');
  const rules = useMemo(() => rulesOf(settings.rows?.[0]), [settings.rows]);
  const claims = useRows<ExpenseClaim>('expense_claims', { order: ['date', 'desc'] });
  const [dlg, setDlg] = useState<{ kind: ClaimKind; initial?: ExpenseClaim } | null>(null);
  const all = claims.rows ?? [];
  const mine = all.filter((c) => c.profile_id === me.profile.id);
  const toApprove = all.filter((c) => c.status === 'offen' && (c.profile_id !== me.profile.id || admin) && canPerson(me, 'spesen', c.profile_id, 'bearbeiten'));
  const done = (msg: string) => { setDlg(null); toast(msg); void claims.reload(); };

  return (
    <AppShell title="Spesen" back="/">
      <div className="toolbar row wrap">
        <button className="btn pri" onClick={() => setDlg({ kind: 'beleg' })}><Icon name="camera" size={18} />Beleg erfassen</button>
        <button className="btn" onClick={() => setDlg({ kind: 'km' })}><Icon name="plus" size={18} />Kilometer</button>
        {rules.flats.length > 0 && <button className="btn" onClick={() => setDlg({ kind: 'pauschale' })}><Icon name="plus" size={18} />Pauschale</button>}
      </div>
      <Tabs label="Ansicht" value={view} onChange={setView} items={[
        ['meine', 'Meine Spesen'],
        ...(approver ? [['freigeben', 'Freigeben', toApprove.length] as [View, string, number], ['auswertung', 'Auswertung'] as [View, string]] : []),
        ['reglement', 'Reglement']
      ]} />
      <ErrorBox msg={claims.err ?? settings.err} />
      {!claims.rows && !claims.err && <Spinner />}
      {claims.rows && view === 'meine' && <MyClaims list={mine} rules={rules} onEdit={(c) => setDlg({ kind: kindOf(c), initial: c })} onNew={() => setDlg({ kind: 'beleg' })} />}
      {claims.rows && view === 'freigeben' && approver && <Approve all={all} rules={rules} onChanged={() => void claims.reload()} />}
      {claims.rows && view === 'auswertung' && approver && <Report all={all} />}
      {view === 'reglement' && settings.rows && <RulesView cur={settings.rows[0] ?? null} rules={rules} canEdit={admin} onSaved={() => void settings.reload()} />}
      {dlg && <ClaimDialog kind={dlg.kind} initial={dlg.initial} rules={rules} mine={mine} onClose={() => setDlg(null)} onDone={done} />}
    </AppShell>
  );
}

/** Eine Zeile: Beleg, Kategorie, Datum, Beschreibung, Status, Betrag */
function ClaimRow({ c, who, extra, children }: { c: ExpenseClaim; who?: string; extra?: ReactNode; children?: ReactNode }) {
  const [label, cls] = STATUS[c.status];
  return (
    <div className="move rrec sprow">
      <ClaimThumb c={c} />
      <span className="lmain">
        <span><b>{c.category === 'pauschale' ? `Pauschale ${c.text ?? ''}` : catLabel(c.category)}</b> · {dateCH(c.date)} <span className={'pill ' + cls}>{label}</span></span>
        <span className="muted small">{[who, c.category === 'km' ? `${c.text ?? ''} · ${kmText(c)}` : c.category !== 'pauschale' ? c.text : null, payText(c)].filter(Boolean).join(' · ')}</span>
        {c.status === 'abgelehnt' && c.reason && <span className="small sp-reason">Abgelehnt: {c.reason}</span>}
        {extra}
      </span>
      <span className="ramt">{chf(Number(c.amount))}</span>
      {children}
    </div>
  );
}

// ---------- Meine Spesen ----------
function MyClaims({ list, rules, onEdit, onNew }: { list: ExpenseClaim[]; rules: Rules; onEdit: (c: ExpenseClaim) => void; onNew: () => void }) {
  const [month, setMonth] = useState('');
  const months = useMemo(() => [...new Set(list.map((c) => c.date.slice(0, 7)))].sort().reverse(), [list]);
  const shown = list.filter((c) => !month || c.date.startsWith(month));
  const by = (s: ExpenseClaim['status']) => sum(shown.filter((c) => c.status === s));
  if (!list.length) {
    return (
      <Empty>
        <p><b>Noch keine Spesen.</b> Beleg fotografieren, Betrag eintragen, fertig. Genehmigte Spesen kommen mit dem nächsten Lohn.</p>
        <p className="muted small">{receiptRule(rules)} · Privatauto {chf(rules.kmRate)} pro km.</p>
        <button className="btn pri" onClick={onNew}><Icon name="camera" size={18} />Beleg erfassen</button>
      </Empty>
    );
  }
  return (
    <section className="card" aria-label="Meine Spesen">
      <div className="kpis">
        <div className="kpi"><span className="muted small">Offen</span><b>{chf(by('offen'))}</b></div>
        <div className="kpi"><span className="muted small">Genehmigt</span><b>{chf(by('genehmigt'))}</b></div>
        <div className="kpi"><span className="muted small">Ausbezahlt</span><b>{chf(by('ausbezahlt'))}</b></div>
        <div className={'kpi' + (shown.some((c) => c.status === 'abgelehnt') ? ' warnk' : '')}><span className="muted small">Abgelehnt</span><b>{shown.filter((c) => c.status === 'abgelehnt').length}</b></div>
      </div>
      {months.length > 1 && (
        <div className="rfilter">
          <label className="sr" htmlFor="sp-m">Monat</label>
          <select id="sp-m" value={month} onChange={(e) => setMonth(e.target.value)}><option value="">Alle Monate</option>{months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}</select>
        </div>
      )}
      <div className="moves">
        {shown.map((c) => (
          <ClaimRow key={c.id} c={c}>
            {(c.status === 'offen' || c.status === 'abgelehnt') && <button className="btn sm" aria-label={`Spesen vom ${dateCH(c.date)} ${c.status === 'abgelehnt' ? 'korrigieren' : 'ändern'}`} onClick={() => onEdit(c)}>{c.status === 'abgelehnt' ? 'Korrigieren' : 'Ändern'}</button>}
          </ClaimRow>
        ))}
      </div>
      <p className="muted small">Offene Spesen lassen sich ändern oder löschen. Genehmigte kommen ohne Abzüge mit dem nächsten Lohn oder werden separat ausbezahlt.</p>
    </section>
  );
}

// ---------- Freigeben ----------
function Approve({ all, rules, onChanged }: { all: ExpenseClaim[]; rules: Rules; onChanged: () => void }) {
  const me = useMe();
  const admin = me.profile.role === 'admin';
  const { name } = usePeople();
  const [who, setWho] = useState('');
  const [busy, setBusy] = useState(false);
  const [reject, setReject] = useState<ExpenseClaim | null>(null);
  const [detail, setDetail] = useState<ExpenseClaim | null>(null);
  const may = (c: ExpenseClaim) => (c.profile_id !== me.profile.id || admin) && canPerson(me, 'spesen', c.profile_id, 'bearbeiten');
  const people = useMemo(() => [...new Set(all.map((c) => c.profile_id))].sort((a, b) => name(a).localeCompare(name(b), 'de')), [all, name]);
  const pick = (l: ExpenseClaim[]) => l.filter((c) => !who || c.profile_id === who);
  const open = pick(all.filter((c) => c.status === 'offen'));
  const approved = pick(all.filter((c) => c.status === 'genehmigt'));
  const groups = [...new Set(open.map((c) => c.profile_id))].sort((a, b) => name(a).localeCompare(name(b), 'de'));

  async function run(f: () => Promise<unknown>, msg: string) {
    setBusy(true);
    try { await f(); toast(msg); onChanged(); } catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
  }
  const approve = (l: ExpenseClaim[]) => run(async () => { for (const c of l) await backend.update('expense_claims', c.id, { status: 'genehmigt' }); },
    l.length === 1 ? `Genehmigt: ${chf(Number(l[0].amount))} für ${firstName(name(l[0].profile_id))}.` : `${l.length} Spesen genehmigt (${chf(sum(l))}).`);

  return (
    <>
      {people.length > 1 && (
        <div className="rfilter">
          <label className="sr" htmlFor="sp-p">Person</label>
          <select id="sp-p" value={who} onChange={(e) => setWho(e.target.value)}><option value="">Alle Personen</option>{people.map((p) => <option key={p} value={p}>{name(p)}</option>)}</select>
        </div>
      )}
      <section className="card" aria-label="Zur Freigabe">
        <div className="sechead"><h2>Zur Freigabe</h2>{open.length > 0 && <span className="muted small">{open.length} · {chf(sum(open))}</span>}</div>
        {!open.length && <p className="muted">Keine offenen Spesen. Neue Spesen erscheinen hier und auf der Startseite.</p>}
        {groups.map((pid) => {
          const l = open.filter((c) => c.profile_id === pid);
          const clean = l.filter((c) => may(c) && !warnings(c, rules, all).length);
          return (
            <div key={pid} className="spgroup" role="group" aria-label={`Spesen ${name(pid)}`}>
              <div className="sechead"><h3>{name(pid)} <span className="muted small">{chf(sum(l))}</span></h3>
                {clean.length > 1 && <button className="btn sm" disabled={busy} onClick={() => void approve(clean)}>Alle ohne Hinweis genehmigen ({clean.length})</button>}
              </div>
              <div className="moves">
                {l.map((c) => {
                  const w = warnings(c, rules, all);
                  return (
                    <ClaimRow key={c.id} c={c} extra={w.length > 0 && <span className="row wrap sp-warn">{w.map((x) => <span key={x.key} className="pill amber">{x.text}</span>)}</span>}>
                      <span className="row sp-act">
                        {may(c) ? <>
                          <button className="btn sm pri" disabled={busy} aria-label={`Spesen ${name(c.profile_id)} vom ${dateCH(c.date)} genehmigen`} onClick={() => void approve([c])}>Genehmigen</button>
                          <button className="btn sm" disabled={busy} aria-label={`Spesen ${name(c.profile_id)} vom ${dateCH(c.date)} ablehnen`} onClick={() => setReject(c)}>Ablehnen</button>
                        </> : <span className="muted small">Eigene Spesen gibt eine andere Person frei</span>}
                        <button className="btn sm" aria-label={`Details Spesen ${name(c.profile_id)} vom ${dateCH(c.date)}`} onClick={() => setDetail(c)}>Details</button>
                      </span>
                    </ClaimRow>
                  );
                })}
              </div>
            </div>
          );
        })}
      </section>
      <section className="card" aria-label="Genehmigt, noch nicht ausbezahlt">
        <div className="sechead"><h2>Genehmigt, noch nicht ausbezahlt</h2>{approved.length > 0 && <span className="muted small">{chf(sum(approved))}</span>}</div>
        {!approved.length && <p className="muted">Nichts offen. Genehmigte Spesen kommen automatisch auf die nächste Lohnabrechnung.</p>}
        <div className="moves">
          {approved.map((c) => (
            <ClaimRow key={c.id} c={c} who={name(c.profile_id)}>
              <button className="btn sm" aria-label={`Details Spesen ${name(c.profile_id)} vom ${dateCH(c.date)}`} onClick={() => setDetail(c)}>Details</button>
            </ClaimRow>
          ))}
        </div>
        <p className="muted small">Mit dem Lohn: in der Buchhaltung unter «Löhne» die Abrechnung erstellen oder neu berechnen – die Spesen kommen ohne Abzüge dazu und gelten mit der Freigabe des Lohns als ausbezahlt. Bar oder per Überweisung bezahlt: unter «Details» als separat ausbezahlt markieren.</p>
      </section>
      {reject && <RejectDialog c={reject} who={name(reject.profile_id)} onClose={() => setReject(null)} onDone={() => { setReject(null); onChanged(); }} />}
      {detail && <DetailDialog c={detail} who={name(detail.profile_id)} rules={rules} all={all} may={may(detail)} onClose={() => setDetail(null)} onDone={() => { setDetail(null); onChanged(); }} />}
    </>
  );
}

function RejectDialog({ c, who, onClose, onDone }: { c: ExpenseClaim; who: string; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save() {
    if (!reason.trim()) { setErr('Bitte einen Grund angeben. Die Person sieht ihn und kann die Spesen korrigieren.'); return; }
    setBusy(true);
    try { await backend.update('expense_claims', c.id, { status: 'abgelehnt', reason: reason.trim() }); toast(`Abgelehnt. ${firstName(who)} sieht den Grund.`); onDone(); }
    catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  return (
    <Modal title="Spesen ablehnen" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn danger" form="rej" disabled={busy}>Ablehnen</button></>}>
      <form id="rej" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <p>{who} · {catLabel(c.category)} vom {dateCH(c.date)} · <b>{chf(Number(c.amount))}</b></p>
        <div className="fl"><label htmlFor="rj-r">Grund *</label>
          <input id="rj-r" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="z. B. Beleg unleserlich, privat, über dem Höchstbetrag" autoFocus /></div>
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}

/** Details für wer freigibt: Beleg, Hinweise, MWST-Satz und je nach Status genehmigen, ablehnen, separat auszahlen, zurücksetzen */
function DetailDialog({ c, who, rules, all, may, onClose, onDone }: { c: ExpenseClaim; who: string; rules: Rules; all: ExpenseClaim[]; may: boolean; onClose: () => void; onDone: () => void }) {
  const [vat, setVat] = useState(String(Number(c.vat_rate)));
  const [paid, setPaid] = useState(today());
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [rej, setRej] = useState(false);
  const { confirm, dialog } = useConfirm();
  const w = warnings(c, rules, all);
  const linked = !!c.payslip_id;
  const vatEdit = c.category !== 'km' && c.category !== 'pauschale' && !linked && (c.status === 'offen' || c.status === 'genehmigt');
  async function set(patch: Record<string, unknown>, msg: string) {
    setErr(null); setBusy(true);
    try { await backend.update('expense_claims', c.id, patch); toast(msg); onDone(); } catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  if (rej) return <RejectDialog c={c} who={who} onClose={() => setRej(false)} onDone={onDone} />;
  return (
    <Modal title={`Spesen ${who}`} onClose={onClose} footer={<button className="btn" onClick={onClose}>Schliessen</button>}>
      <div className="form">
        <div className="rcap"><ClaimThumb c={c} /></div>
        <p><b>{c.category === 'pauschale' ? `Pauschale ${c.text ?? ''}` : catLabel(c.category)}</b> · {dateCH(c.date)} · <b>{chf(Number(c.amount))}</b> <span className={'pill ' + STATUS[c.status][1]}>{STATUS[c.status][0]}</span></p>
        {c.category === 'km' && <p className="muted small">{c.text} · {kmText(c)}</p>}
        {c.category !== 'km' && c.category !== 'pauschale' && c.text && <p className="muted small">{c.text}</p>}
        {payText(c) && <p className="muted small">{payText(c)}</p>}
        {c.reason && <p className="small sp-reason">Abgelehnt: {c.reason}</p>}
        {w.length > 0 && <p className="row wrap sp-warn">{w.map((x) => <span key={x.key} className="pill amber">{x.text}</span>)}</p>}
        {vatEdit && (
          <div className="row2">
            <div className="fl"><label htmlFor="dt-v">MWST im Betrag</label>
              <select id="dt-v" value={vat} onChange={(e) => setVat(e.target.value)}>{VAT_RATES.map((v) => <option key={v} value={String(v)}>{v ? `${v.toLocaleString('de-CH')} %` : 'keine'}</option>)}</select>
              <span className="muted small">Vorsteuer {chf(vatOf({ amount: c.amount, vat_rate: Number(vat) }))}</span></div>
            {Number(vat) !== Number(c.vat_rate) && <div className="fl"><span className="lbltxt">&nbsp;</span><button className="btn" disabled={busy} onClick={() => void set({ vat_rate: Number(vat) }, 'MWST-Satz gespeichert.')}>MWST speichern</button></div>}
          </div>
        )}
        {linked && <p className="note small">Diese Spesen stehen in einer Lohnabrechnung. Ändern lässt sich der Status erst, wenn sie dort entfernt sind (Abrechnung neu berechnen oder löschen).</p>}
        {!may && <p className="note small">Eigene Spesen gibt eine andere Person frei.</p>}
        {may && !linked && (
          <div className="row wrap">
            {(c.status === 'offen' || c.status === 'abgelehnt') && <button className="btn pri" disabled={busy} onClick={() => void set({ status: 'genehmigt' }, 'Genehmigt.')}>Genehmigen</button>}
            {(c.status === 'offen' || c.status === 'genehmigt') && <button className="btn" disabled={busy} onClick={() => setRej(true)}>Ablehnen</button>}
            {(c.status === 'genehmigt' || c.status === 'abgelehnt') && <button className="btn" disabled={busy} onClick={() => void set({ status: 'offen' }, 'Wieder offen.')}>Zurück auf offen</button>}
            {c.status === 'ausbezahlt' && c.payout === 'separat' && <button className="btn" disabled={busy} onClick={async () => { if (await confirm('Auszahlung rückgängig machen? Die Spesen sind danach wieder genehmigt und kommen mit dem nächsten Lohn.', 'Rückgängig')) void set({ status: 'genehmigt' }, 'Auszahlung rückgängig gemacht.'); }}>Auszahlung rückgängig</button>}
          </div>
        )}
        {may && !linked && c.status === 'genehmigt' && (
          <div className="row2 sp-pay">
            <div className="fl"><label htmlFor="dt-p">Separat ausbezahlt am</label><input id="dt-p" type="date" value={paid} max={today()} min={c.date} onChange={(e) => setPaid(e.target.value)} /></div>
            <div className="fl"><span className="lbltxt">&nbsp;</span><button className="btn" disabled={busy || !paid} onClick={() => void set({ status: 'ausbezahlt', paid_at: paid }, 'Als separat ausbezahlt markiert.')}>Separat ausbezahlt</button></div>
          </div>
        )}
        <ErrorBox msg={err} />
      </div>
      {dialog}
    </Modal>
  );
}

// ---------- Auswertung ----------
function Report({ all }: { all: ExpenseClaim[] }) {
  const { name } = usePeople();
  const years = useMemo(() => [...new Set([new Date().getFullYear(), ...all.map((c) => Number(c.date.slice(0, 4))), ...all.filter((c) => c.paid_at).map((c) => Number(String(c.paid_at).slice(0, 4)))])].sort((a, b) => b - a), [all]);
  const [year, setYear] = useState(years[0]);
  const y = useMemo(() => yearSummary(all, year), [all, year]);
  const inYear = all.filter((c) => c.date.startsWith(String(year)));
  const vat = Math.round(inYear.filter(counts).reduce((s, c) => s + vatOf(c), 0) * 100) / 100;
  const km = y.people.reduce((s, p) => s + p.km, 0);
  const people = [...y.people].sort((a, b) => name(a.profile_id).localeCompare(name(b.profile_id), 'de'));
  const la = [...new Set(all.filter((c) => c.status === 'ausbezahlt' && String(c.paid_at ?? '').startsWith(String(year))).map((c) => c.profile_id))]
    .sort((a, b) => name(a).localeCompare(name(b), 'de')).map((pid) => ({ pid, z: lohnausweis(all, pid, year) }));
  function csv() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([claimsCsv(inYear, name)], { type: 'text/csv;charset=utf-8' }));
    a.download = `Spesen-${year}.csv`;
    a.click();
  }
  return (
    <>
      <div className="toolbar row wrap">
        <label className="sr" htmlFor="sp-y">Jahr</label>
        <select id="sp-y" value={year} onChange={(e) => setYear(Number(e.target.value))} style={{ width: 'auto' }}>{years.map((x) => <option key={x} value={x}>{x}</option>)}</select>
        <span className="sp" />
        <button className="btn" onClick={csv} disabled={!inYear.length}>CSV für Treuhand</button>
      </div>
      <div className="kpis">
        <div className="kpi"><span className="muted small">Spesen {year}</span><b>{chf(y.total)}</b></div>
        <div className="kpi"><span className="muted small">Davon Vorsteuer</span><b>{chf(vat)}</b></div>
        <div className="kpi"><span className="muted small">Kilometer Privatauto</span><b>{km.toLocaleString('de-CH')} km</b></div>
        <div className={'kpi' + (y.open ? ' warnk' : '')}><span className="muted small">Noch offen</span><b>{chf(y.open)}</b></div>
      </div>
      {!people.length && <Empty>Keine Spesen im Jahr {year}.</Empty>}
      {people.length > 0 && (
        <section className="card" aria-label="Pro Person">
          <h2>Pro Person</h2>
          <div className="tw"><table className="t stack" aria-label={`Spesen pro Person ${year}`}>
            <thead><tr><th>Person</th><th className="num">Genehmigt und ausbezahlt</th><th className="num">Kilometer</th><th className="num">Noch offen</th></tr></thead>
            <tbody>{people.map((p) => (
              <tr key={p.profile_id}><td>{name(p.profile_id)}</td><td className="num" data-l="Genehmigt und ausbezahlt"><b>{chf(p.total)}</b></td>
                <td className="num" data-l="Kilometer">{p.km ? `${p.km.toLocaleString('de-CH')} km` : '–'}</td><td className="num" data-l="Noch offen">{p.open ? chf(p.open) : '–'}</td></tr>
            ))}</tbody>
          </table></div>
        </section>
      )}
      {y.total > 0 && (
        <section className="card" aria-label="Pro Kategorie und Monat">
          <h2>Pro Kategorie</h2>
          <div className="tw"><table className="t stack" aria-label={`Spesen pro Kategorie ${year}`}>
            <thead><tr><th>Kategorie</th><th className="num">Betrag</th><th className="num">Vorsteuer</th></tr></thead>
            <tbody>{CATS.filter((c) => y.cats[c.key]).map((c) => {
              const v = Math.round(inYear.filter((x) => counts(x) && x.category === c.key).reduce((s, x) => s + vatOf(x), 0) * 100) / 100;
              return <tr key={c.key}><td>{c.label}</td><td className="num" data-l="Betrag">{chf(y.cats[c.key]!)}</td><td className="num" data-l="Vorsteuer">{v ? chf(v) : '–'}</td></tr>;
            })}</tbody>
          </table></div>
          <h2>Pro Monat</h2>
          <div className="tw"><table className="t stack" aria-label={`Spesen pro Monat ${year}`}>
            <thead><tr><th>Monat</th><th className="num">Betrag</th></tr></thead>
            <tbody>{y.months.map((v, i) => v ? <tr key={i}><td>{MONTHS[i]}</td><td className="num" data-l="Betrag">{chf(v)}</td></tr> : null)}</tbody>
          </table></div>
        </section>
      )}
      {la.length > 0 && (
        <section className="card" aria-label="Hilfe für den Lohnausweis">
          <h2>Hilfe für den Lohnausweis {year}</h2>
          <div className="tw"><table className="t stack" aria-label={`Lohnausweis Ziffer 13 ${year}`}>
            <thead><tr><th>Person</th><th className="num">13.1.1 Reise, Verpflegung, Übernachtung</th><th className="num">13.1.2 Übrige effektive Spesen</th><th className="num">13.2.3 Übrige Pauschalspesen</th></tr></thead>
            <tbody>{la.map(({ pid, z }) => (
              <tr key={pid}><td>{name(pid)}</td><td className="num" data-l="13.1.1">{z['13.1.1'] ? chf(z['13.1.1']) : '–'}</td><td className="num" data-l="13.1.2">{z['13.1.2'] ? chf(z['13.1.2']) : '–'}</td><td className="num" data-l="13.2.3">{z['13.2.3'] ? chf(z['13.2.3']) : '–'}</td></tr>
            ))}</tbody>
          </table></div>
          <p className="muted small">Im Jahr {year} ausbezahlte Spesen. Ob sie im Lohnausweis stehen müssen (z. B. bei einem von der Steuerverwaltung genehmigten Spesenreglement), bitte mit dem Treuhand klären.</p>
        </section>
      )}
    </>
  );
}

// ---------- Reglement ----------
type ReceiptMode = 'immer' | 'ab' | 'frei';
const dec = (v: number) => String(Math.round(v * 100) / 100);
function RulesView({ cur, rules, canEdit, onSaved }: { cur: CompanySettings | null; rules: Rules; canEdit: boolean; onSaved: () => void }) {
  const [f, setF] = useState(() => ({
    km: dec(rules.kmRate), mode: (rules.receiptMin == null ? 'frei' : rules.receiptMin === 0 ? 'immer' : 'ab') as ReceiptMode, min: rules.receiptMin ? dec(rules.receiptMin) : '',
    limits: Object.fromEntries(RECEIPT_CATS.map((c) => [c.key, rules.limits[c.key] != null ? dec(rules.limits[c.key]!) : ''])) as Record<string, string>,
    flats: rules.flats.map((x) => ({ label: x.label, amount: dec(x.amount) }))
  }));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const n = (s: string) => Number(s.replace(/fr\.?|chf|['’\s]/gi, '').replace(',', '.'));
  if (!canEdit) {
    return (
      <section className="card" aria-label="Spesenreglement">
        <h2>Spesenreglement</h2>
        <ul className="sp-rules">
          <li>Privatauto: <b>{chf(rules.kmRate)}</b> pro Kilometer</li>
          <li>{receiptRule(rules)} (Kilometer und Pauschalen ohne Beleg)</li>
          {RECEIPT_CATS.filter((c) => rules.limits[c.key] != null).map((c) => <li key={c.key}>{c.label}: höchstens <b>{chf(rules.limits[c.key]!)}</b></li>)}
          {rules.flats.map((x) => <li key={x.label}>Pauschale «{x.label}»: <b>{chf(x.amount)}</b></li>)}
        </ul>
        <p className="muted small">Das Reglement legt der Admin fest.</p>
      </section>
    );
  }
  async function save() {
    setErr(null);
    const km = n(f.km), min = n(f.min);
    if (!Number.isFinite(km) || km < 0 || km > 5) { setErr('Bitte den Ansatz pro Kilometer prüfen (zwischen Fr. 0.– und Fr. 5.–).'); return; }
    if (f.mode === 'ab' && (!f.min.trim() || !Number.isFinite(min) || min <= 0 || min > 10000)) { setErr('Bitte den Betrag für die Belegpflicht angeben (z. B. 20).'); return; }
    const limits: Partial<Record<ClaimCategory, number>> = {};
    for (const c of RECEIPT_CATS) {
      const v = f.limits[c.key].trim();
      if (!v) continue;
      const x = n(v);
      if (!Number.isFinite(x) || x < 0 || x > 100000) { setErr(`Bitte den Höchstbetrag bei «${c.label}» prüfen.`); return; }
      limits[c.key] = Math.round(x * 100) / 100;
    }
    const flats: FlatAllowance[] = [];
    for (const x of f.flats) {
      const label = x.label.trim().replace(/\s+/g, ' ');
      if (!label && !x.amount.trim()) continue;
      const a = n(x.amount);
      if (!label || label.length > 60) { setErr('Jede Pauschale braucht einen Namen (höchstens 60 Zeichen).'); return; }
      if (!Number.isFinite(a) || a < 0 || a > 1000) { setErr(`Bitte den Betrag der Pauschale «${label}» prüfen (höchstens Fr. 1000.–).`); return; }
      if (flats.some((y) => y.label.toLowerCase() === label.toLowerCase())) { setErr(`Die Pauschale «${label}» gibt es zweimal.`); return; }
      flats.push({ label, amount: Math.round(a * 100) / 100 });
    }
    if (flats.length > 20) { setErr('Höchstens 20 Pauschalen.'); return; }
    const row = { km_rate: Math.round(km * 100) / 100, exp_receipt_min: f.mode === 'frei' ? null : f.mode === 'immer' ? 0 : Math.round(min * 100) / 100, exp_limits: limits, exp_flats: flats };
    setBusy(true);
    try {
      if (cur) await backend.update('company_settings', cur.id, row); else await backend.insert('company_settings', row);
      toast('Spesenreglement gespeichert.'); onSaved();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <section className="card" aria-label="Spesenreglement">
      <h2>Spesenreglement</h2>
      <form className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="row2">
          <div className="fl"><label htmlFor="rg-km">Privatauto: Fr. pro Kilometer</label><input id="rg-km" inputMode="decimal" value={f.km} onChange={(e) => setF({ ...f, km: e.target.value })} placeholder="0.70" />
            <span className="muted small">Gilt für neue Kilometer-Einträge.</span></div>
          <div className="fl"><label htmlFor="rg-b">Beleg</label>
            <select id="rg-b" value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value as ReceiptMode })}>
              <option value="immer">immer Pflicht</option><option value="ab">Pflicht über einem Betrag</option><option value="frei">freiwillig</option>
            </select>
            {f.mode === 'ab' && <><label className="sr" htmlFor="rg-min">Beleg Pflicht über (Fr.)</label><input id="rg-min" inputMode="decimal" value={f.min} onChange={(e) => setF({ ...f, min: e.target.value })} placeholder="z. B. 20" /></>}
          </div>
        </div>
        <fieldset className="sp-fs"><legend>Höchstbetrag pro Beleg (leer = kein Höchstbetrag)</legend>
          <div className="sp-limits">
            {RECEIPT_CATS.map((c) => (
              <div key={c.key} className="fl"><label htmlFor={`rg-l-${c.key}`}>{c.label}</label>
                <input id={`rg-l-${c.key}`} inputMode="decimal" value={f.limits[c.key]} onChange={(e) => setF({ ...f, limits: { ...f.limits, [c.key]: e.target.value } })} placeholder="–" /></div>
            ))}
          </div>
          <span className="muted small">Darüber sehen Erfassende und wer freigibt einen Hinweis. Gesperrt wird nichts.</span>
        </fieldset>
        <fieldset className="sp-fs"><legend>Pauschalen (fester Betrag, ohne Beleg)</legend>
          {f.flats.map((x, i) => (
            <div key={i} className="row sp-flat">
              <input aria-label={`Pauschale ${i + 1}: Name`} value={x.label} maxLength={60} placeholder="z. B. Mittagessen auswärts" onChange={(e) => setF({ ...f, flats: f.flats.map((y, k) => (k === i ? { ...y, label: e.target.value } : y)) })} />
              <input aria-label={`Pauschale ${i + 1}: Betrag`} inputMode="decimal" value={x.amount} placeholder="Fr." className="sp-amt" onChange={(e) => setF({ ...f, flats: f.flats.map((y, k) => (k === i ? { ...y, amount: e.target.value } : y)) })} />
              <button type="button" className="iconbtn" aria-label={`Pauschale ${x.label || i + 1} entfernen`} onClick={() => setF({ ...f, flats: f.flats.filter((_, k) => k !== i) })}><Icon name="x" size={16} /></button>
            </div>
          ))}
          {f.flats.length < 20 && <button type="button" className="btn sm" onClick={() => setF({ ...f, flats: [...f.flats, { label: '', amount: '' }] })}><Icon name="plus" size={16} />Pauschale</button>}
        </fieldset>
        <ErrorBox msg={err} />
        <div className="actions"><button className="btn pri" disabled={busy}>{busy ? 'Wird gespeichert …' : 'Reglement speichern'}</button></div>
      </form>
    </section>
  );
}
