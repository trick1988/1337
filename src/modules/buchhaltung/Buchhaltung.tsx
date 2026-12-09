import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Empty, SearchBox, Tabs, useConfirm } from '../../components/kit';
import { ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import { flatLabel, sortRates, type CompanySettings, type Customer, type Dunning, type FlatRate, type Invoice, type InvoiceLine, type Job, type Lead, type MailKind, type MailLog, type Payment, type Site, type StockItem } from '../../lib/data';
import { openBlob } from '../../lib/files';
import { chf, dateCH, daysUntil } from '../../lib/format';
import { usePeople, useRows } from '../../lib/hooks';
import { canUse, moduleByKey } from '../../lib/modules';
import type { ModProps } from '../../pages/ModulePage';
import { addDays, today } from '../shared';
import { dunFileName, pdfInput } from './docPdf';
import { DUN_LABEL, DUN_SHORT, deadlineRunning, dunSettings, feesOf, nextStep, openOf, paidOf, pendingDunning, type DunLevel, type PendingDunning } from './dunning';
import { InvoiceMoney } from './InvoiceMoney';
import { isOverdue, lineAmount, statusOf, totals, validIban } from './invoice';
import Loehne, { canPayroll } from './Loehne';
import { MAIL_ICON, MailDialog } from './MailDialog';
import Mahnwesen from './Mahnwesen';
import type { PdfDunning } from './pdf';
import Treuhand from './Treuhand';
import Zahlungen from './Zahlungen';
import { OfferLayoutCard } from './OfferLayoutCard';
import * as O from './offerLayout';

export default function Buchhaltung(p: ModProps) {
  return (
    <Routes>
      <Route index element={<List {...p} />} />
      <Route path="neu/:kind" element={<Editor {...p} />} />
      <Route path="loehne/*" element={<Loehne />} />
      <Route path="mahnwesen" element={<Mahnwesen />} />
      <Route path="zahlungen" element={<Zahlungen />} />
      <Route path="treuhand" element={<Treuhand />} />
      <Route path=":id" element={<EditorById {...p} />} />
    </Routes>
  );
}

type Kind = 'rechnung' | 'offerte';
type Filter = 'alle' | 'entwurf' | 'offen' | 'ueberfaellig' | 'bezahlt' | 'angenommen' | 'abgelehnt';
const KIND_LABEL: Record<Kind, string> = { rechnung: 'Rechnung', offerte: 'Offerte' };
/** Zahl während der Eingabe als Text behalten (sonst lässt sich «1.5» nicht tippen), gerechnet wird mit Number() */
const numText = (s: string) => s.replace(/['’\s]/g, '').replace(',', '.') as unknown as number;

function List({ edit }: ModProps) {
  const nav = useNavigate();
  const me = useMe();
  const pay = canPayroll(me);
  const { rows, err } = useRows<Invoice>('invoices', { order: ['date', 'desc'] });
  const customers = useRows<Customer>('customers', { order: ['name', 'asc'] });
  // Teilzahlungen und Mahngebühren: offener Betrag pro Rechnung (0016_mahnwesen.sql)
  const pays = useRows<Payment>('payments');
  const duns = useRows<Dunning>('dunnings');
  const settings = useRows<CompanySettings>('company_settings');
  const [kind, setKind] = useState<Kind>('rechnung');
  const [filter, setFilter] = useState<Filter>('alle');
  const [q, setQ] = useState('');
  const cname = (id: string | null) => customers.rows?.find((c) => c.id === id)?.name ?? '–';
  const all = rows ?? [];
  const ofKind = all.filter((i) => i.kind === kind);
  const year = String(new Date().getFullYear());
  const invs = all.filter((i) => i.kind === 'rechnung');
  const open = invs.filter((i) => i.status === 'versendet'), over = open.filter(isOverdue);
  const paidBy = useMemo(() => { const m = new Map<string, number>(); for (const p of pays.rows ?? []) if (p.invoice_id) m.set(p.invoice_id, (m.get(p.invoice_id) ?? 0) + Number(p.amount)); return m; }, [pays.rows]);
  const feesBy = useMemo(() => { const m = new Map<string, number>(); for (const d of duns.rows ?? []) m.set(d.invoice_id, (m.get(d.invoice_id) ?? 0) + Number(d.fee)); return m; }, [duns.rows]);
  /** Offen: Total + Mahngebühren − Teilzahlungen (nur versendete Rechnungen) */
  const openOfInv = (i: Invoice) => openOf(totals(i).total, feesBy.get(i.id) ?? 0, paidBy.get(i.id) ?? 0);
  const sum = (l: Invoice[]) => l.reduce((s, i) => s + (i.status === 'versendet' ? openOfInv(i) : totals(i).total), 0);
  const dset = dunSettings(settings.rows?.[0]);
  const toDun = open.filter((i) => nextStep(i, today(), dset)).length;
  const paidYear = invs.filter((i) => i.status === 'bezahlt' && (i.paid_at ?? i.date).startsWith(year));
  const drafts = all.filter((i) => i.status === 'entwurf');
  const match = (i: Invoice) => {
    if (filter === 'entwurf') return i.status === 'entwurf';
    if (filter === 'offen') return i.status === 'versendet';
    if (filter === 'ueberfaellig') return isOverdue(i);
    return filter === 'alle' || i.status === filter;
  };
  const shown = ofKind.filter(match).filter((i) => !q || `${i.number} ${i.title} ${cname(i.customer_id)}`.toLowerCase().includes(q.toLowerCase()));
  const count = (f: Filter) => ofKind.filter((i) => (f === 'entwurf' ? i.status === 'entwurf' : f === 'offen' ? i.status === 'versendet' : f === 'ueberfaellig' ? isOverdue(i) : i.status === f)).length;
  const filters: [Filter, string, number?][] = kind === 'rechnung'
    ? [['alle', 'Alle', ofKind.length], ['entwurf', 'Entwürfe', count('entwurf')], ['offen', 'Offen', count('offen')], ['ueberfaellig', 'Überfällig', count('ueberfaellig')], ['bezahlt', 'Bezahlt', count('bezahlt')]]
    : [['alle', 'Alle', ofKind.length], ['entwurf', 'Entwürfe', count('entwurf')], ['offen', 'Versendet', count('offen')], ['angenommen', 'Angenommen', count('angenommen')], ['abgelehnt', 'Abgelehnt', count('abgelehnt')]];

  function csv() {
    const esc = (v: unknown) => { const s = String(v ?? ''); return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const head = ['Nummer', 'Art', 'Datum', 'Fällig', 'Kunde', 'Titel', 'Netto', 'MWST', 'Total', 'Status', 'Versendet', 'Bezahlt'];
    const lines = all.map((i) => { const t = totals(i); return [i.number, KIND_LABEL[i.kind], i.date, i.due_date, cname(i.customer_id), i.title, t.net.toFixed(2), t.vat.toFixed(2), t.total.toFixed(2), statusOf(i)[0], i.sent_at, i.paid_at].map(esc).join(';'); });
    const blob = new Blob(['﻿' + [head.join(';'), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `Trick2-Rechnungen-${today()}.csv`; a.click();
    toast(`${all.length} Belege exportiert.`);
  }

  return (
    <AppShell title="Buchhaltung" back="/" actions={(edit || pay) && <span className="row">{pay && <button className="btn" onClick={() => nav('loehne')}>Löhne</button>}{edit && <><button className="btn" onClick={() => nav('neu/offerte')}><span className="hide-s">Neue </span>Offerte</button><button className="btn pri" onClick={() => nav('neu/rechnung')}><Icon name="plus" size={18} /><span className="hide-s">Neue Rechnung</span></button></>}</span>}>
      <div className="kpis">
        <button className="kpi" onClick={() => { setKind('rechnung'); setFilter('offen'); }}><span className="muted small">Offen ({open.length})</span><b>{chf(sum(open))}</b></button>
        <button className={'kpi' + (over.length ? ' bad' : '')} onClick={() => { setKind('rechnung'); setFilter('ueberfaellig'); }}><span className="muted small">Überfällig ({over.length})</span><b>{chf(sum(over))}</b></button>
        <button className={'kpi' + (drafts.length ? ' warnk' : '')} onClick={() => setFilter('entwurf')}><span className="muted small">Entwürfe</span><b>{drafts.length}</b></button>
        <div className="kpi"><span className="muted small">Bezahlt {year}</span><b>{chf(sum(paidYear))}</b></div>
      </div>
      <div className="toolbar">
        <Tabs label="Art" value={kind} onChange={(k) => { setKind(k); setFilter('alle'); }} items={[['rechnung', 'Rechnungen', invs.length], ['offerte', 'Offerten', all.length - invs.length]]} />
        <SearchBox id="b-q" value={q} onChange={setQ} placeholder="Nummer, Kunde, Titel" />
      </div>
      <Tabs label="Status" value={filter} onChange={setFilter} items={filters} />
      <ErrorBox msg={err} />
      {!rows && !err && <Spinner />}
      {rows && !ofKind.length && <Empty icon={moduleByKey('buchhaltung')!.icon}>Noch keine {kind === 'rechnung' ? 'Rechnungen' : 'Offerten'}.{kind === 'rechnung' && ' Nach jedem erledigten Einsatz mit «Rapport mit Rechnung» entsteht hier automatisch ein Entwurf.'}</Empty>}
      {ofKind.length > 0 && (
        <div className="list invs">
          {shown.map((i) => {
            const [sl, sc] = statusOf(i);
            const lvl = Number(i.dunning_level ?? 0) as DunLevel;
            const part = i.status === 'versendet' && (paidBy.get(i.id) ?? 0) > 0;
            return (
              <Link key={i.id} to={i.id} className={'li inv' + (isOverdue(i) ? ' over' : '')}>
                <span className="lmain"><b>{i.number} · {cname(i.customer_id)}</b><span className="muted small">{i.title ?? '–'} · {dateCH(i.date)}{i.due_date && i.status === 'versendet' ? ` · ${i.kind === 'rechnung' ? 'fällig' : 'gültig bis'} ${dateCH(i.due_date)}` : ''}{i.job_id && i.status === 'entwurf' ? ' · aus Rapport' : ''}{part ? ` · Teilzahlung, offen ${chf(openOfInv(i))}` : ''}</span></span>
                <span className="amt">{chf(totals(i).total)}</span>
                <span className="row invpills">{i.status === 'versendet' && lvl > 0 && <span className="pill red">{DUN_SHORT[lvl]}</span>}<span className={'pill ' + sc}>{sl}</span></span>
              </Link>
            );
          })}
          {!shown.length && <p className="muted">Keine Belege für diese Auswahl.</p>}
        </div>
      )}
      <section className="card bexio">
        <div><h3>Mahnwesen und Zahlungseingang</h3><p className="muted small">{toDun > 0 ? `${toDun === 1 ? '1 Rechnung braucht' : `${toDun} Rechnungen brauchen`} eine Erinnerung oder Mahnung. ` : ''}Zahlungserinnerung, 1. und 2. Mahnung mit Fristen und Gebühren. Zahlungen aus der Bankdatei (camt.054) automatisch zuordnen, auch Teilzahlungen.</p></div>
        <span className="row wrap"><button className={'btn' + (toDun > 0 ? ' pri' : '')} onClick={() => nav('mahnwesen')}>Mahnwesen{toDun > 0 ? ` (${toDun})` : ''}</button><button className="btn" onClick={() => nav('zahlungen')}>Zahlungseingang</button></span>
      </section>
      {pay && (
        <section className="card bexio">
          <div><h3>Löhne</h3><p className="muted small">Monats- und Stundenlöhne, Provision, Ferien und Überstunden. Freigegebene Lohnabrechnungen sehen die Mitarbeitenden im Mitarbeiterbereich.</p></div>
          <button className="btn" onClick={() => nav('loehne')}>Löhne öffnen</button>
        </section>
      )}
      <section className="card bexio">
        <div><h3>Treuhand-Export und bexio</h3><p className="muted small">Für einen Monat, ein Quartal oder ein Jahr: Buchungsjournal, Rechnungen, Zahlungen, offene Posten, Ausgaben, Spesen und Löhne mit allen Belegen als ZIP für die Treuhand. Dazu die CSV mit allen Belegen für den Import in bexio.</p></div>
        <span className="row wrap"><button className="btn pri" onClick={() => nav('treuhand')}>Treuhand-Export</button><button className="btn" onClick={csv} disabled={!all.length}>CSV exportieren</button></span>
      </section>
    </AppShell>
  );
}

const blankLine = (): InvoiceLine => ({ text: '', qty: 1, unit: 'Stk.', price: 0 });
const UNITS = ['Stk.', 'Std.', 'Pauschal', 'Besuch', 'km', 'kg', 'l', 'm', 'm²'];

/** Ein anderer Beleg (z. B. zurück zur Offerte) beginnt mit frischem Formular statt mit dem vorherigen */
function EditorById(p: ModProps) {
  const { id } = useParams();
  return <Editor key={id} {...p} />;
}

function Editor({ edit, del: mayDel }: ModProps) {
  const { id, kind: newKind } = useParams();
  const nav = useNavigate();
  const me = useMe();
  const isNew = !id;
  // Offerte aus einer Anfrage (Modul «Anfragen»): Kunde und Titel übernehmen, nach dem Speichern verknüpfen
  const [sp] = useSearchParams();
  const leadId = isNew && newKind === 'offerte' && canUse(me, 'anfragen', true) ? sp.get('anfrage') : null;
  const leadQ = useRows<Lead>('leads', { eq: { id: leadId ?? '' } }, !!leadId);
  const lead = leadQ.rows?.[0] ?? null;
  const one = useRows<Invoice>('invoices', { eq: { id: id ?? '' } }, !isNew);
  const customers = useRows<Customer>('customers', { order: ['name', 'asc'] });
  const settingsQ = useRows<CompanySettings>('company_settings');
  const stock = useRows<StockItem>('stock_items', { order: ['name', 'asc'] }, canUse(me, 'lager'));
  const ratesQ = useRows<FlatRate>('flat_rates');
  const rates = useMemo(() => sortRates(ratesQ.rows ?? []), [ratesQ.rows]);
  const { people, name: personName } = usePeople();
  const st = settingsQ.rows?.[0] ?? null;
  const [f, setF] = useState<Invoice | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pay, setPay] = useState(false);
  const [job, setJob] = useState<Job | null>(null);
  const [site, setSite] = useState<Site | null>(null);
  const [mail, setMail] = useState<{ kind: MailKind; doc: Invoice; dunning?: PendingDunning } | null>(null);
  const mailQ = useRows<MailLog>('mail_log', { eq: { invoice_id: id ?? '' }, order: ['created_at', 'desc'] }, !isNew);
  // Zahlungen (auch Teilzahlungen) und Mahnungen dieser Rechnung (0016_mahnwesen.sql)
  const dunQ = useRows<Dunning>('dunnings', { eq: { invoice_id: id ?? '' }, order: ['level', 'asc'] }, !isNew);
  const payQ = useRows<Payment>('payments', { eq: { invoice_id: id ?? '' }, order: ['date', 'asc'] }, !isNew);
  const lastMail = mailQ.rows?.find((m) => m.kind !== 'test') ?? null;
  const { confirm, dialog } = useConfirm();
  // Offerte gestalten: Gestaltung, solange noch keine gespeichert ist (eine Seite mit den Positionen)
  const [fallback] = useState(O.defaultLayout);
  const fRef = useRef<Invoice | null>(null);
  fRef.current = f;
  // Bilder der gespeicherten Offerte und solche, die beim nächsten Speichern wegfallen
  const savedImgs = useRef<Set<string>>(new Set());
  const dropped = useRef<Set<string>>(new Set());

  // Formular füllen: bestehender Beleg oder neuer Entwurf
  useEffect(() => {
    if (isNew) {
      if (!settingsQ.rows || f) return;
      const k = (newKind === 'offerte' ? 'offerte' : 'rechnung') as Kind;
      setF({ id: '', company_id: '', created_at: '', kind: k, number: '', title: '', customer_id: null, job_id: null, date: today(), due_date: addDays(today(), k === 'rechnung' ? st?.payment_days ?? 30 : 30), status: 'entwurf', lines: [blankLine()], vat_rate: st?.vat_rate ?? 8.1, notes: null, sent_at: null, paid_at: null, seller_id: null });
    } else if (one.rows?.[0] && !dirty) { // Nachladen (z. B. Einstellungen) überschreibt keine ungespeicherten Änderungen
      const row = one.rows[0];
      savedImgs.current = new Set(O.layoutImages(row.layout));
      setF(row.kind === 'offerte' && row.layout ? { ...row, layout: O.normLayout(row.layout) } : row);
    }
  }, [one.rows, settingsQ.rows]); // eslint-disable-line react-hooks/exhaustive-deps
  // Anfrage geladen: Kunde und Titel in den neuen Entwurf übernehmen (nur solange nichts geändert wurde)
  useEffect(() => {
    if (!lead || !f || dirty || f.customer_id) return;
    setF((o) => (o ? { ...o, customer_id: lead.customer_id, title: o.title || lead.problem || 'Offerte' } : o));
  }, [lead, f?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Auftrag und Einsatzort (für den Beleg und den Link zum Auftrag)
  useEffect(() => {
    if (!f?.job_id) { setJob(null); setSite(null); return; }
    void backend.list<Job>('jobs', { eq: { id: f.job_id } }).then(async (j) => {
      setJob(j[0] ?? null);
      if (j[0]?.site_id) setSite((await backend.list<Site>('sites', { eq: { id: j[0].site_id } }))[0] ?? null);
    }).catch(() => undefined);
  }, [f?.job_id]);

  if (!isNew && one.rows && !one.rows[0]) return <AppShell title="Beleg" back="/m/buchhaltung"><Empty>Beleg nicht gefunden.</Empty></AppShell>;
  if (!f) return <AppShell title="Beleg" back="/m/buchhaltung"><ErrorBox msg={one.err ?? settingsQ.err} />{!one.err && <Spinner />}</AppShell>;
  const inv = f;
  const ro = !edit || inv.status !== 'entwurf';
  const t = totals(inv);
  const cust = customers.rows?.find((c) => c.id === inv.customer_id) ?? null;
  const set = <K extends keyof Invoice>(k: K, v: Invoice[K]) => { setF((o) => ({ ...o!, [k]: v })); setDirty(true); };
  const setLine = (n: number, patch: Partial<InvoiceLine>) => set('lines', inv.lines.map((l, k) => (k === n ? { ...l, ...patch } : l)));
  const update = (fn: (cur: Invoice) => Partial<Invoice>) => { setF((o) => ({ ...o!, ...fn(o!) })); setDirty(true); };
  const label = KIND_LABEL[inv.kind];
  const isOffer = inv.kind === 'offerte';
  const dset = dunSettings(st);
  const dns = dunQ.rows ?? [], pays = payQ.rows ?? [];
  const fees = feesOf(dns), paid = paidOf(pays), openAmt = openOf(t.total, fees, paid);
  const pend = edit && !dirty ? pendingDunning(inv, today(), dset) : null;
  const lvl = Number(inv.dunning_level ?? 0) as DunLevel;
  const layout = isOffer ? inv.layout ?? fallback : null;
  // Preise der Abschnitte stehen unter dem Abschnitt; unter «Positionen» die übrigen
  const secIds = new Set(layout ? O.textSections(layout).map((s) => s.id) : []);
  const ofSec = (l: InvoiceLine) => !!l.sec && secIds.has(l.sec);
  const free = inv.lines.map((l, n) => ({ l, n })).filter(({ l }) => !ofSec(l));
  const secLines = inv.lines.filter(ofSec);
  const kept = () => inv.lines.filter((l) => l.text.trim() || ofSec(l));
  /** Bild nicht mehr gebraucht: noch nie gespeichert = gleich löschen, sonst nach dem Speichern */
  function dropFiles(paths: string[]) {
    for (const p of paths) {
      if (savedImgs.current.has(p)) dropped.current.add(p);
      else void backend.removeFile(p).catch(() => undefined);
    }
  }

  function check() {
    if (!inv.customer_id) return 'Bitte einen Kunden wählen.';
    if (!inv.lines.length || inv.lines.every((l) => !l.text.trim())) return 'Bitte mindestens eine Position erfassen.';
    if (inv.lines.some((l) => l.text.trim() && (String(l.qty) === '' || !Number.isFinite(Number(l.qty)) || !Number.isFinite(Number(l.price))))) return 'Bitte Mengen und Preise prüfen.';
    if (!Number.isFinite(Number(inv.vat_rate)) || Number(inv.vat_rate) < 0 || Number(inv.vat_rate) > 30) return 'Bitte den MWST-Satz prüfen.';
    if (inv.due_date && inv.due_date < inv.date) return 'Das Fälligkeitsdatum liegt vor dem Belegdatum.';
    if (layout) return O.layoutProblem(layout, inv.lines);
    return null;
  }
  async function save(extra: Partial<Invoice> = {}, msg?: string) {
    const e = check(); if (e) { setErr(e); return null; }
    setErr(null); setBusy(true);
    try {
      const lines = inv.lines.filter((l) => l.text.trim()).map(({ sec, ...l }) => ({ ...l, qty: Number(l.qty), price: Number(l.price), ...(sec && secIds.has(sec) ? { sec } : {}) }));
      const row = { kind: inv.kind, title: inv.title?.trim() || null, customer_id: inv.customer_id, job_id: inv.job_id, seller_id: inv.seller_id ?? null, date: inv.date, due_date: inv.due_date || null, lines, vat_rate: Number(inv.vat_rate), notes: inv.notes?.trim() || null, ...(isOffer ? { layout: O.storedLayout(layout) } : {}), ...extra };
      let saved: Invoice;
      if (isNew) {
        const number = await backend.rpc<string>('next_invoice_number', { k: inv.kind });
        saved = await backend.insert<Invoice>('invoices', { ...row, number, status: 'entwurf', ...extra });
        let linked = false;
        if (lead && !lead.invoice_id) {
          try {
            await backend.update('leads', lead.id, { invoice_id: saved.id, ...(['neu', 'kontaktiert', 'besichtigung'].includes(lead.status) ? { status: 'offerte' } : {}) });
            linked = true;
          } catch { /* Offerte ist gespeichert, nur die Verknüpfung fehlt */ }
        }
        toast(msg ?? `${label} ${number} gespeichert${linked ? ` und mit der Anfrage von ${lead!.org || lead!.name} verknüpft` : ''}.`);
        nav(`/m/buchhaltung/${saved.id}`, { replace: true });
      } else {
        await backend.update('invoices', inv.id, row);
        saved = { ...inv, ...row } as Invoice;
        toast(msg ?? 'Gespeichert.');
      }
      // Weggefallene Bilder erst jetzt löschen (bis zum Speichern braucht sie die gespeicherte Offerte noch)
      const now = new Set(O.layoutImages(saved.layout));
      for (const p of dropped.current) if (!now.has(p)) void backend.removeFile(p).catch(() => undefined);
      dropped.current.clear(); savedImgs.current = now;
      setF(saved.layout ? { ...saved, layout: O.normLayout(saved.layout) } : saved); setDirty(false);
      return saved;
    } catch (x) { setErr((x as Error).message); return null; } finally { setBusy(false); }
  }
  async function status(s: Invoice['status'], extra: Partial<Invoice>, msg: string) {
    let cur: Invoice | null = inv;
    if (inv.status === 'entwurf' && (dirty || isNew)) { cur = await save({}, 'Gespeichert.'); if (!cur) return; }
    setBusy(true);
    try { await backend.update('invoices', cur.id, { status: s, ...extra }); setF({ ...cur, status: s, ...extra }); toast(msg); }
    catch (x) { toast((x as Error).message, true); } finally { setBusy(false); }
  }
  /** Auch bei versendeten oder bezahlten Rechnungen änderbar: wer sie verrechnet hat (Provision) */
  async function saveSeller(v: string | null) {
    setBusy(true);
    try { await backend.update('invoices', inv.id, { seller_id: v }); setF((o) => ({ ...o!, seller_id: v })); toast(v ? `Verrechnet durch ${personName(v)}.` : 'Keine Person für die Provision.'); }
    catch (x) { toast((x as Error).message, true); } finally { setBusy(false); }
  }
  async function toInvoice() {
    setBusy(true);
    try {
      const number = await backend.rpc<string>('next_invoice_number', { k: 'rechnung' });
      const r = await backend.insert<Invoice>('invoices', { kind: 'rechnung', number, title: inv.title, customer_id: inv.customer_id, job_id: inv.job_id, seller_id: inv.seller_id ?? null, date: today(), due_date: addDays(today(), st?.payment_days ?? 30), status: 'entwurf', lines: O.plainLines(inv.lines, inv.layout), vat_rate: inv.vat_rate, notes: null });
      if (inv.status !== 'angenommen') await backend.update('invoices', inv.id, { status: 'angenommen' });
      toast(`Rechnung ${number} aus Offerte ${inv.number} erstellt.`);
      setF(null); nav(`/m/buchhaltung/${r.id}`);
    } catch (x) { toast((x as Error).message, true); } finally { setBusy(false); }
  }
  async function del() {
    if (!(await confirm(`Entwurf ${inv.number} löschen?`))) return;
    try {
      await backend.remove('invoices', inv.id);
      for (const p of new Set([...savedImgs.current, ...O.layoutImages(inv.layout)])) void backend.removeFile(p).catch(() => undefined);
      toast('Entwurf gelöscht.'); nav('/m/buchhaltung');
    } catch (x) { toast((x as Error).message, true); }
  }
  /** Offerte als Vorlage für eine neue: Seiten, Abschnitte, Bilder (als eigene Kopien) und Preise; Kunde und Titel bleiben änderbar */
  async function copyOffer() {
    let cur: Invoice | null = inv;
    if (dirty) { if (inv.status !== 'entwurf') return; cur = await save({}, 'Gespeichert.'); if (!cur) return; }
    const src = cur;
    setBusy(true);
    const made: string[] = [];
    try {
      const map = new Map<string, string>();
      for (const p of O.layoutImages(src.layout)) {
        if (map.has(p)) continue;
        const blob = await (await fetch(await backend.fileUrl(p))).blob();
        const np = await backend.upload(blob.type ? blob : new Blob([blob], { type: 'image/jpeg' }), 'offerte-bild.jpg');
        made.push(np); map.set(p, np);
      }
      const number = await backend.rpc<string>('next_invoice_number', { k: 'offerte' });
      const r = await backend.insert<Invoice>('invoices', { kind: 'offerte', number, title: src.title, customer_id: src.customer_id, job_id: null, seller_id: src.seller_id ?? null, date: today(), due_date: addDays(today(), 30), status: 'entwurf', lines: src.lines, vat_rate: src.vat_rate, notes: src.notes, layout: src.layout ? O.remapImages(src.layout, map) : null });
      toast(`Offerte ${number} als Kopie von ${src.number} erstellt.`);
      setF(null); nav(`/m/buchhaltung/${r.id}`);
    } catch (x) {
      for (const p of made) void backend.removeFile(p).catch(() => undefined);
      toast((x as Error).message, true);
    } finally { setBusy(false); }
  }
  /** PDF des Belegs (oder der Erinnerung bzw. Mahnung) erstellen */
  async function buildPdf(doc: Invoice, reminder: boolean, dunning?: PdfDunning): Promise<Blob> {
    const { buildInvoicePdf } = await import('./pdf');
    return buildInvoicePdf(await pdfInput(doc, { customer: cust ?? undefined, site, settings: st, company: { name: me.company?.name ?? 'Trick2', address: me.company?.address ?? null }, reminder, dunning }));
  }
  const reloadMoney = () => Promise.all([one.reload(), dunQ.reload(), payQ.reload()]);
  /** Frist der letzten Stufe läuft noch: nachfragen */
  const early = async (p: PendingDunning) => !deadlineRunning(inv, today()) || confirm(`Die Frist der ${DUN_LABEL[lvl]} läuft noch bis ${dateCH(inv.dunning_due)}. Trotzdem die ${DUN_LABEL[p.level]} erstellen?`, `${DUN_LABEL[p.level]} erstellen`);
  /** Nächste Stufe festhalten und gleich als PDF öffnen */
  async function dunningPdf() {
    const p = pend; if (!p) return;
    if (!(await early(p))) return;
    setBusy(true);
    try {
      await openBlob(async () => {
        await backend.insert<Dunning>('dunnings', { invoice_id: inv.id, level: p.level, date: p.date, due_date: p.due, fee: p.fee, sent: 'pdf' });
        void reloadMoney();
        return buildPdf({ ...inv, dunning_level: p.level, dunning_due: p.due }, false, { level: p.level, date: p.date, due: p.due, fees: fees + p.fee, paid });
      }, dunFileName(p.level, inv.number));
      toast(`${DUN_LABEL[p.level]} erstellt, Frist bis ${dateCH(p.due)}.`);
    } catch (x) { toast((x as Error).message, true); } finally { setBusy(false); }
  }
  async function dunningMail() {
    const p = pend; if (!p) return;
    if (!(await early(p))) return;
    setMail({ kind: 'erinnerung', doc: inv, dunning: p });
  }
  /** Frühere Erinnerung oder Mahnung nochmals als PDF (mit den Zahlungen von heute) */
  async function reprint(d: Dunning) {
    await openBlob(() => buildPdf(inv, false, { level: d.level, date: d.date, due: d.due_date, fees: feesOf(dns.filter((x) => x.level <= d.level)), paid }), dunFileName(d.level, inv.number))
      .catch((x) => toast((x as Error).message, true));
  }
  async function delDunning(d: Dunning) {
    if (!(await confirm(`${DUN_LABEL[d.level]} vom ${dateCH(d.date)} löschen? Die Rechnung ist danach wieder auf der Stufe davor.`))) return;
    try { await backend.remove('dunnings', d.id); toast(`${DUN_LABEL[d.level]} gelöscht.`); await reloadMoney(); }
    catch (x) { toast((x as Error).message, true); }
  }
  async function delPayment(pm: Payment) {
    if (!(await confirm(`Zahlung von ${chf(Number(pm.amount))} vom ${dateCH(pm.date)} löschen?`))) return;
    try { await backend.remove('payments', pm.id); toast('Zahlung gelöscht.'); await reloadMoney(); }
    catch (x) { toast((x as Error).message, true); }
  }
  /** Zahlung von Hand: ganzer oder Teilbetrag; deckt sie den offenen Betrag, wird die Rechnung «bezahlt» */
  async function savePayment(date: string, amount: number) {
    setPay(false); setBusy(true);
    try {
      await backend.insert<Payment>('payments', { invoice_id: inv.id, date, amount, source: 'hand' });
      await reloadMoney();
      toast(amount >= openAmt - 0.05 ? `Zahlung von ${chf(amount)} erfasst.` : `Teilzahlung von ${chf(amount)} erfasst. Offen bleiben ${chf(openAmt - amount)}.`);
    } catch (x) { toast((x as Error).message, true); } finally { setBusy(false); }
  }
  /** Bezahlt zurücknehmen: erfasste Zahlungen löschen (von Hand bezahlt ohne Zahlungen: nur der Status) */
  async function undoPaid() {
    if (!pays.length) { await status('versendet', { paid_at: null }, 'Zahlung zurückgenommen.'); return; }
    if (!(await confirm(pays.length === 1 ? `Die Zahlung von ${chf(Number(pays[0].amount))} löschen? Die Rechnung ist danach wieder offen.` : `Alle ${pays.length} Zahlungen dieser Rechnung löschen? Die Rechnung ist danach wieder offen.`))) return;
    setBusy(true);
    try {
      for (const pm of pays) await backend.remove('payments', pm.id);
      const cur = (await backend.list<Invoice>('invoices', { eq: { id: inv.id } }))[0];
      if (cur?.status === 'bezahlt') await backend.update('invoices', inv.id, { status: 'versendet', paid_at: null });
      await reloadMoney();
      toast('Zahlung zurückgenommen.');
    } catch (x) { toast((x as Error).message, true); } finally { setBusy(false); }
  }
  async function pdf(reminder = false) {
    let cur: Invoice | null = inv;
    if (isNew || dirty) { if (!edit || inv.status !== 'entwurf') return; cur = await save({}, 'Gespeichert.'); if (!cur) return; }
    const doc = cur;
    await openBlob(() => buildPdf(doc, reminder), `${reminder ? 'Zahlungserinnerung' : label}-${doc.number}.pdf`).catch((x) => toast((x as Error).message, true));
  }
  /** Per E-Mail senden: ungespeicherte Änderungen zuerst speichern, dann den Dialog öffnen */
  async function openMail(kind: MailKind) {
    let cur: Invoice | null = inv;
    if (dirty) { if (inv.status !== 'entwurf') return; cur = await save({}, 'Gespeichert.'); if (!cur) return; }
    setMail({ kind, doc: cur });
  }
  /** Nach dem Senden: Entwurf als versendet markieren (mit Datum von heute) und das Protokoll neu laden */
  async function mailSent(markSent: boolean) {
    const doc = mail?.doc, dn = mail?.dunning;
    setMail(null);
    void mailQ.reload();
    // Erinnerung oder Mahnung per E-Mail: die Stufe festhalten
    if (dn && doc) {
      try { await backend.insert<Dunning>('dunnings', { invoice_id: doc.id, level: dn.level, date: dn.date, due_date: dn.due, fee: dn.fee, sent: 'mail' }); await reloadMoney(); }
      catch (x) { toast((x as Error).message, true); }
      return;
    }
    if (!markSent || !doc || doc.status !== 'entwurf') return;
    try { await backend.update('invoices', doc.id, { status: 'versendet', sent_at: today() }); setF((o) => ({ ...o!, status: 'versendet', sent_at: today() })); toast(`${label} als versendet markiert.`); }
    catch (x) { toast((x as Error).message, true); }
  }
  /** Pauschale als Position: der Kunde sieht den Text ohne Klammern, ohne Preis bleibt er zum Eintragen leer (0) */
  function addFlat(rateId: string) {
    const r = rates.find((x) => x.id === rateId);
    if (r) set('lines', [...kept(), { text: flatLabel(r.name, r.label), qty: 1, unit: 'Pauschal', price: Number(r.price ?? 0) }]);
  }
  function addMaterial(itemId: string) {
    const it = stock.rows?.find((s) => s.id === itemId);
    if (it) set('lines', [...kept(), { text: it.name, qty: 1, unit: it.unit, price: Number(it.sale_price ?? it.price ?? 0) }]);
  }

  const [sl, sc] = statusOf(inv);
  return (
    <AppShell title={isNew ? `Neue ${label}` : `${label} ${inv.number}`} back="/m/buchhaltung"
      actions={<button className="btn" onClick={() => void pdf()} disabled={busy}>PDF</button>}>
      <section className="card">
        <div className="sechead">
          <span className="row wrap"><span className={'pill ' + sc}>{sl}</span>
            {inv.sent_at && <span className="muted small">versendet {dateCH(inv.sent_at)}</span>}
            {inv.paid_at && <span className="muted small">bezahlt {dateCH(inv.paid_at)}</span>}
            {inv.status === 'versendet' && lvl > 0 && <span className="pill red">{DUN_LABEL[lvl]}</span>}
            {inv.status === 'versendet' && lvl > 0 && inv.dunning_due && <span className={'muted small' + (inv.dunning_due < today() ? ' neg' : '')}>Frist bis {dateCH(inv.dunning_due)}</span>}
            {inv.status === 'versendet' && paid > 0 && <span className="muted small">bezahlt {chf(paid)}, offen {chf(openAmt)}</span>}
            {isOverdue(inv) && <span className="muted small neg">seit {-daysUntil(inv.due_date)} Tagen fällig</span>}
            {lastMail && <span className="muted small">per E-Mail an {lastMail.recipients} am {dateCH(lastMail.created_at)}</span>}</span>
          {job && <span className="muted small">Aus Auftrag {canUse(me, 'einsatzplanung') ? <Link to={`/m/einsatzplanung/auftrag/${job.id}`}>«{job.title}» vom {dateCH(job.date)}</Link> : `«${job.title}» vom ${dateCH(job.date)}`}</span>}
        </div>
        {inv.status === 'entwurf' && inv.job_id && !isNew && <p className="note small">Automatisch aus dem Rapport erstellt. Bitte prüfen, ergänzen und dann als versendet markieren.</p>}
        <div className="form">
          <div className="row2">
            <div className="fl"><label htmlFor="iv-c">Kunde *</label>
              <select id="iv-c" value={inv.customer_id ?? ''} disabled={ro} onChange={(e) => set('customer_id', e.target.value || null)}>
                <option value="">– Kunde wählen –</option>{(customers.rows ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}{c.city ? `, ${c.city}` : ''}</option>)}
              </select>
              {cust && <span className="muted small">{[cust.kind !== 'privat' && cust.contact ? `z. H. ${cust.contact}` : null, cust.street, [cust.zip, cust.city].filter(Boolean).join(' ')].filter(Boolean).join(' · ')}</span>}</div>
            <div className="fl"><label htmlFor="iv-t">Titel</label><input id="iv-t" value={inv.title ?? ''} disabled={ro} onChange={(e) => set('title', e.target.value)} placeholder="z. B. Schädlingsmonitoring Januar" /></div>
          </div>
          <div className="row3">
            <div className="fl"><label htmlFor="iv-d">Datum</label><input id="iv-d" type="date" value={inv.date} disabled={ro} onChange={(e) => set('date', e.target.value)} /></div>
            <div className="fl"><label htmlFor="iv-u">{inv.kind === 'rechnung' ? 'Zahlbar bis' : 'Gültig bis'}</label><input id="iv-u" type="date" value={inv.due_date ?? ''} disabled={ro} onChange={(e) => set('due_date', e.target.value || null)} /></div>
            <div className="fl"><label htmlFor="iv-v">MWST (%)</label><input id="iv-v" inputMode="decimal" value={String(inv.vat_rate)} disabled={ro} onChange={(e) => set('vat_rate', numText(e.target.value))} /></div>
          </div>
          {inv.kind === 'rechnung' && (
            <div className="fl narrow"><label htmlFor="iv-s">Verrechnet durch</label>
              <select id="iv-s" value={inv.seller_id ?? ''} disabled={!edit} onChange={(e) => (ro ? void saveSeller(e.target.value || null) : set('seller_id', e.target.value || null))}>
                <option value="">– niemand (keine Provision) –</option>
                {people.filter((p) => p.role !== 'superadmin' && (p.active || p.id === inv.seller_id)).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
                {inv.seller_id && !people.some((p) => p.id === inv.seller_id) && <option value={inv.seller_id}>{personName(inv.seller_id)}</option>}
              </select>
              <span className="muted small">Grundlage für die Provision.{inv.job_id ? ' Aus dem Auftrag: verantwortliche Person.' : ''}</span></div>
          )}
        </div>
      </section>

      {layout && (!ro || !O.isPlain(layout)) && (
        <OfferLayoutCard inv={inv} layout={layout} ro={ro} update={update} current={() => fRef.current} rates={rates} numText={numText}
          onDropFiles={dropFiles} />
      )}

      <section className="card">
        <h2>Positionen</h2>
        {secLines.length > 0 && <p className="muted small">Dazu {secLines.length === 1 ? 'kommt 1 Preis' : `kommen ${secLines.length} Preise`} aus den Abschnitten ({chf(secLines.reduce((a, l) => a + lineAmount(l), 0))}). Das Total unten enthält alles.</p>}
        <div className="lines" role="table" aria-label="Positionen">
          <div className="lrow lhead" role="row"><span>Beschreibung</span><span>Menge</span><span>Einheit</span><span>Preis</span><span>Betrag</span><span /></div>
          {free.map(({ l, n }, k) => (
            <div key={n} className="lrow" role="row">
              <input aria-label={`Position ${k + 1} Beschreibung`} value={l.text} disabled={ro} onChange={(e) => setLine(n, { text: e.target.value })} placeholder="Beschreibung" />
              <input aria-label={`Position ${k + 1} Menge`} inputMode="decimal" value={String(l.qty)} disabled={ro} onChange={(e) => setLine(n, { qty: numText(e.target.value) })} />
              <input aria-label={`Position ${k + 1} Einheit`} list="iv-ul" value={l.unit} disabled={ro} onChange={(e) => setLine(n, { unit: e.target.value })} />
              <input aria-label={`Position ${k + 1} Preis`} inputMode="decimal" value={String(l.price)} disabled={ro} onChange={(e) => setLine(n, { price: numText(e.target.value) })} />
              <span className="lamt">{chf(lineAmount(l))}</span>
              {!ro ? <button className="iconbtn" aria-label={`Position ${k + 1} entfernen`} onClick={() => set('lines', inv.lines.filter((_, j) => j !== n))}><Icon d="M6 6l12 12M18 6L6 18" size={16} /></button> : <span />}
            </div>
          ))}
          <datalist id="iv-ul">{UNITS.map((u) => <option key={u} value={u} />)}</datalist>
        </div>
        {!ro && (
          <div className="row wrap mt">
            <button className="btn sm" onClick={() => set('lines', [...inv.lines, blankLine()])}><Icon name="plus" size={16} />Position</button>
            <button className="btn sm" onClick={() => set('lines', [...kept(), { text: 'Arbeitszeit', qty: 1, unit: 'Std.', price: Number(st?.hourly_rate ?? 120) }])}>+ Arbeitszeit</button>
            {Number(st?.travel_fee) > 0 && <button className="btn sm" onClick={() => set('lines', [...kept(), { text: 'Anfahrtspauschale', qty: 1, unit: 'Pauschal', price: Number(st!.travel_fee) }])}>+ Anfahrt</button>}
            {rates.length > 0 && <select aria-label="Pauschale einfügen" value="" onChange={(e) => addFlat(e.target.value)} className="sm"><option value="">+ Pauschale</option>{rates.map((r) => <option key={r.id} value={r.id}>{r.name}{r.price != null ? ` (${chf(Number(r.price))})` : ' (Preis eintragen)'}</option>)}</select>}
            {stock.rows && stock.rows.length > 0 && <select aria-label="Material aus dem Lager" value="" onChange={(e) => addMaterial(e.target.value)} className="sm"><option value="">+ Material aus dem Lager</option>{stock.rows.map((s) => <option key={s.id} value={s.id}>{s.name}{s.sale_price != null ? ` (${chf(Number(s.sale_price))})` : ''}</option>)}</select>}
          </div>
        )}
        <div className="totals">
          <span>Zwischentotal</span><b>{chf(t.net)}</b>
          <span>MWST {Number(inv.vat_rate).toLocaleString('de-CH')} %</span><b>{chf(t.vat)}</b>
          {t.rounding !== 0 && <><span>Rundung</span><b>{chf(t.rounding)}</b></>}
          <span className="tt">Total</span><b className="tt">{chf(t.total)}</b>
        </div>
        <div className="fl mt"><label htmlFor="iv-n">Bemerkung auf dem Beleg</label><textarea id="iv-n" rows={2} value={inv.notes ?? ''} disabled={ro} onChange={(e) => set('notes', e.target.value)} placeholder={inv.kind === 'offerte' ? 'z. B. Preise gültig für 12 Kontrollen pro Jahr' : 'z. B. Leistung gemäss Rapport vom …'} /></div>
        {inv.kind === 'rechnung' && !validIban(st?.iban) && <p className="warn small">Ohne gültige IBAN in den Einstellungen fehlt der QR-Zahlteil.{me.profile.role === 'admin' && <> <Link to="/einstellungen">Jetzt hinterlegen</Link></>}</p>}
        <ErrorBox msg={err} />
      </section>

      {inv.kind === 'rechnung' && !isNew && (pays.length > 0 || dns.length > 0) && (
        <InvoiceMoney total={t.total} fees={fees} paid={paid} open={openAmt} dunnings={dns} payments={pays} edit={edit} busy={busy}
          onReprint={(d) => void reprint(d)} onDeleteDunning={(d) => void delDunning(d)} onDeletePayment={(pm) => void delPayment(pm)} />
      )}
      {inv.kind === 'rechnung' && inv.status === 'versendet' && lvl === 3 && inv.dunning_due && inv.dunning_due < today() && (
        <p className="warn small">Die Frist der 2. Mahnung ist abgelaufen: Betreibung prüfen. <Link to="/m/buchhaltung/mahnwesen">Zum Mahnwesen</Link></p>
      )}
      {edit && (
        <div className="actions row wrap">
          {inv.status === 'entwurf' && <button className="btn" onClick={() => void save()} disabled={busy || (!dirty && !isNew)}>{isNew ? 'Entwurf speichern' : 'Speichern'}</button>}
          {inv.status === 'entwurf' && <button className="btn pri" onClick={() => void status('versendet', { sent_at: today() }, `${label} als versendet markiert.`)} disabled={busy}>Als versendet markieren</button>}
          {!isNew && <button className="btn" onClick={() => void openMail(inv.kind)} disabled={busy}><Icon d={MAIL_ICON} size={16} />Per E-Mail senden</button>}
          {inv.kind === 'rechnung' && inv.status === 'versendet' && <button className="btn pri" onClick={() => setPay(true)} disabled={busy}>Zahlung erfassen</button>}
          {pend && <button className="btn" onClick={() => void dunningPdf()} disabled={busy}>{DUN_LABEL[pend.level]} (PDF)</button>}
          {pend && <button className="btn" onClick={() => void dunningMail()} disabled={busy}><Icon d={MAIL_ICON} size={16} />{DUN_LABEL[pend.level]} per E-Mail</button>}
          {inv.kind === 'rechnung' && inv.status === 'bezahlt' && <button className="btn" onClick={() => void undoPaid()} disabled={busy}>Zahlung zurücknehmen</button>}
          {inv.kind === 'offerte' && inv.status === 'versendet' && <><button className="btn pri" onClick={() => void status('angenommen', {}, 'Offerte angenommen.')} disabled={busy}>Angenommen</button><button className="btn" onClick={() => void status('abgelehnt', {}, 'Offerte abgelehnt.')} disabled={busy}>Abgelehnt</button></>}
          {inv.kind === 'offerte' && (inv.status === 'angenommen' || inv.status === 'versendet') && <button className="btn" onClick={() => void toInvoice()} disabled={busy}>In Rechnung umwandeln</button>}
          {inv.kind === 'offerte' && !isNew && <button className="btn" onClick={() => void copyOffer()} disabled={busy}>Als neue Offerte kopieren</button>}
          {inv.status !== 'entwurf' && inv.status !== 'bezahlt' && dunQ.rows && payQ.rows && !pays.length && !dns.length && !inv.dunning_level && <button className="btn" onClick={() => void status('entwurf', { sent_at: null }, 'Zurück auf Entwurf.')} disabled={busy}>Wieder bearbeiten</button>}
          {inv.status === 'entwurf' && !isNew && mayDel && <button className="btn danger" onClick={() => void del()} disabled={busy}>Entwurf löschen</button>}
        </div>
      )}
      {mail && <MailDialog kind={mail.kind} inv={mail.doc} total={totals(mail.doc).total} customer={cust} settings={st} company={me.company?.name ?? ''}
        suggest={[job?.contact_email, site?.contact_email].filter((x): x is string => !!x)} log={mailQ.rows ?? []} isAdmin={me.profile.role === 'admin'}
        dunning={mail.dunning ? { level: mail.dunning.level, due: mail.dunning.due, fees: fees + mail.dunning.fee, paid } : null}
        makePdf={() => (mail.dunning
          ? buildPdf({ ...mail.doc, dunning_level: mail.dunning.level, dunning_due: mail.dunning.due }, false, { level: mail.dunning.level, date: mail.dunning.date, due: mail.dunning.due, fees: fees + mail.dunning.fee, paid })
          : buildPdf(mail.doc, mail.kind === 'erinnerung'))} onClose={() => setMail(null)} onSent={(m) => void mailSent(m)} />}
      {pay && <PayDialog inv={inv} open={openAmt} paid={paid} onClose={() => setPay(false)} onDone={(d, a) => void savePayment(d, a)} />}
      {dialog}
    </AppShell>
  );
}

function PayDialog({ inv, open, paid, onClose, onDone }: { inv: Invoice; open: number; paid: number; onClose: () => void; onDone: (date: string, amount: number) => void }) {
  const [d, setD] = useState(today());
  const [a, setA] = useState(open > 0 ? open.toFixed(2) : '');
  const [err, setErr] = useState<string | null>(null);
  const late = useMemo(() => (inv.due_date && d > inv.due_date ? Math.round((new Date(d).getTime() - new Date(inv.due_date).getTime()) / 864e5) : 0), [d, inv.due_date]);
  const amt = Number(a.replace(/['’\s]/g, '').replace(',', '.'));
  const part = Number.isFinite(amt) && amt > 0 && amt < open - 0.05;
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!Number.isFinite(amt) || amt <= 0 || amt > 1e8) { setErr('Bitte den erhaltenen Betrag angeben (z. B. 613.45).'); return; }
    if (!d || d > today()) { setErr('Bitte das Datum des Zahlungseingangs prüfen.'); return; }
    onDone(d, Math.round(amt * 100) / 100);
  }
  return (
    <Modal title={`Zahlung ${inv.number}`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="pay">{part ? 'Teilzahlung erfassen' : 'Als bezahlt markieren'}</button></>}>
      <form id="pay" className="form" onSubmit={submit}>
        <p>Offen: <b>{chf(open)}</b>{paid > 0 && <span className="muted small"> (bereits bezahlt {chf(paid)})</span>}</p>
        <div className="row2">
          <div className="fl"><label htmlFor="py-a">Erhaltener Betrag (Fr.)</label><input id="py-a" inputMode="decimal" value={a} onChange={(e) => { setA(e.target.value); setErr(null); }} /></div>
          <div className="fl"><label htmlFor="py-d">Zahlungseingang am</label><input id="py-d" type="date" value={d} max={today()} onChange={(e) => { setD(e.target.value); setErr(null); }} required /></div>
        </div>
        {part && <p className="muted small">Teilzahlung: offen bleiben {chf(open - amt)}. Die Rechnung bleibt offen.</p>}
        {late > 0 && <p className="muted small">{late} Tage nach Fälligkeit.</p>}
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}
