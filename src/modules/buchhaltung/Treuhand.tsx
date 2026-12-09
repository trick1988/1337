// Treuhand-Export: Zeitraum wählen (Monat, Quartal, Jahr oder frei), Vorschau mit Kennzahlen, MWST und Hinweisen,
// dann ein ZIP mit Übersicht (PDF), Buchungsjournal und Listen (CSV für Excel) sowie allen Belegen: Rechnungen als PDF,
// Fotos und PDFs der Ausgaben, Spesen und Fahrzeugbelege, Lohnabrechnungen. Rechenlogik: treuhand.ts.
// Kontenplan und E-Mail der Treuhand: company_settings.treuhand (0022_treuhand.sql), nur der Admin ändert sie.
import { useEffect, useMemo, useState } from 'react';
import { useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { Tabs } from '../../components/kit';
import { ErrorBox, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { CompanySettings, Customer, Dunning, Expense, ExpenseClaim, Invoice, PaySettings, Payment, Payslip, VehicleReceipt } from '../../lib/data';
import { validMail } from '../../lib/data';
import { chf } from '../../lib/format';
import { canUse, seesOthers } from '../../lib/modules';
import type { Employee } from '../../lib/types';
import { today } from '../shared';
import { totals } from './invoice';
import { canPayroll } from './Loehne';
import * as T from './treuhand';
import { zip, type ZipEntry } from './zip';

interface Base {
  cs: CompanySettings | null; invoices: Invoice[]; payments: Payment[]; dunnings: Dunning[]; customers: Customer[]; people: Employee[];
  expenses: Expense[] | null; claims: ExpenseClaim[] | null; payslips: Payslip[] | null; receipts: VehicleReceipt[] | null; pay: PaySettings[];
}
const YEARS = (() => { const y = new Date().getFullYear(); return [y, y - 1, y - 2, y - 3, y - 4, y - 5]; })();
const safe = <X,>(p: Promise<X>) => p.catch(() => null);

export default function Treuhand() {
  const me = useMe();
  const admin = me.profile.role === 'admin';
  const pay = canPayroll(me);
  // Spesen und Fahrzeugbelege nur, wenn alle sichtbar sind: Teilmengen wären für die Treuhand irreführend
  const withExp = canUse(me, 'cockpit'), withClaims = canUse(me, 'spesen') && seesOthers(me, 'spesen'), withVeh = canUse(me, 'fahrzeuge') && seesOthers(me, 'fahrzeuge');
  const [base, setBase] = useState<Base | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const lq = T.lastQuarter(today());
  const [kind, setKind] = useState<T.PeriodKind>('quartal');
  const [year, setYear] = useState(lq.year);
  const [n, setN] = useState(lq.q);
  const [month, setMonth] = useState(() => { const m = Number(today().slice(5, 7)) - 1; return m || 12; });
  const [free, setFree] = useState({ from: `${lq.year}-01-01`, to: today() });
  const [withFiles, setWithFiles] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function load() {
    try {
      const cid = me.company?.id ?? '';
      const [cs, invoices, payments, dunnings, customers, people, expenses, claims, payslips, receipts, paySet] = await Promise.all([
        backend.list<CompanySettings>('company_settings'),
        backend.list<Invoice>('invoices', { eq: { kind: 'rechnung' } }),
        backend.list<Payment>('payments'),
        backend.list<Dunning>('dunnings'),
        backend.list<Customer>('customers'),
        backend.listEmployees(cid).catch(() => [] as Employee[]),
        withExp ? safe(backend.list<Expense>('expenses')) : null,
        withClaims ? safe(backend.list<ExpenseClaim>('expense_claims')) : null,
        pay ? safe(backend.list<Payslip>('payslips')) : null,
        withVeh ? safe(backend.list<VehicleReceipt>('vehicle_receipts')) : null,
        pay ? backend.list<PaySettings>('pay_settings').catch(() => [] as PaySettings[]) : [] as PaySettings[]
      ]);
      setBase({ cs: cs[0] ?? null, invoices, payments, dunnings, customers, people, expenses, claims, payslips, receipts, pay: paySet });
    } catch (e) { setErr((e as Error).message); }
  }
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const range = useMemo(() => {
    if (kind === 'frei') return { from: free.from, to: free.to, label: T.periodLabel(free.from, free.to) };
    return T.periodRange(kind, year, kind === 'monat' ? month : kind === 'quartal' ? n : 1);
  }, [kind, year, n, month, free]);
  const badRange = !range.from || !range.to || range.from > range.to;

  const people = useMemo(() => new Map((base?.people ?? []).map((p) => [p.id, p.full_name])), [base]);
  const input = useMemo<T.TreuhandInput | null>(() => {
    if (!base) return null;
    const cname = new Map(base.customers.map((c) => [c.id, c.name]));
    const who = (id: string | null | undefined) => (id && people.get(id)) || 'Unbekannt';
    return {
      from: range.from, to: range.to,
      invoices: base.invoices.map((i) => { const t = totals(i); return { id: i.id, number: i.number, kind: i.kind, status: i.status, date: i.date, due_date: i.due_date, paid_at: i.paid_at, title: i.title, customer: (i.customer_id && cname.get(i.customer_id)) || '–', vat_rate: Number(i.vat_rate), net: t.net, vat: t.vat, total: t.total }; }),
      payments: base.payments.map((p) => ({ id: p.id, invoice_id: p.invoice_id, date: p.date, amount: Number(p.amount), reference: p.reference, debtor: p.debtor, message: p.message, source: p.source })),
      dunnings: base.dunnings.map((d) => ({ invoice_id: d.invoice_id, date: d.date, fee: Number(d.fee) })),
      expenses: base.expenses && base.expenses.map((e) => ({ id: e.id, date: e.date, category: e.category, supplier: e.supplier, text: e.text, amount: Number(e.amount), vat_rate: Number(e.vat_rate), file_path: e.file_path, file_name: e.file_name })),
      claims: base.claims && base.claims.map((c) => ({ id: c.id, person: who(c.profile_id), date: c.date, category: c.category, text: c.text, amount: Number(c.amount), vat_rate: Number(c.vat_rate), km: c.km, status: c.status, payout: c.payout, payslip_id: c.payslip_id, paid_at: c.paid_at, file_path: c.file_path, file_name: c.file_name })),
      payslips: base.payslips && base.payslips.map((s) => ({ id: s.id, person: who(s.profile_id), month: s.month, status: s.status, gross: Number(s.gross), deductions: Number(s.deductions), net: Number(s.net), lines: (s.lines ?? []).map((l) => ({ kind: l.kind, text: l.text, amount: Number(l.amount), claims: l.claims })) })),
      receipts: base.receipts && base.receipts.map((r) => ({ id: r.id, date: r.date, plate: r.plate, person: who(r.profile_id), kind: r.kind, km: Number(r.km), amount: r.amount == null ? null : Number(r.amount), note: r.note, file_path: r.file_path, file_name: r.file_name }))
    };
  }, [base, range, people]);

  const acc = useMemo(() => T.accountsOf(base?.cs?.treuhand), [base]);
  const calc = useMemo(() => {
    if (!input || badRange) return null;
    const sel = T.select(input), open = T.openItems(input, range.to), tot = T.totalsOf(sel, open);
    return { sel, open, tot, book: T.journal(sel, acc), vat: T.vatSummary(sel), notes: T.notes(sel, tot, input) };
  }, [input, acc, badRange, range.to]);

  async function download() {
    if (!calc || !base || !input) return;
    setDone(null);
    const { sel, open, tot, book, vat } = calc;
    const company = { name: me.company?.name ?? 'Firma', address: me.company?.address ?? null };
    const root = `Treuhand_${T.fileSafe(company.name)}_${range.from}_bis_${range.to}`;
    const entries: ZipEntry[] = [];
    const add = (name: string, data: Uint8Array | string) => entries.push({ name: `${root}/${name}`, data });
    const missing: string[] = [];
    try {
      setBusy('Listen erstellen …');
      const openFile = `04_Offene_Posten_per_${T.dmy(range.to)}.csv`;
      const files: [string, string][] = [['00_Uebersicht.pdf', 'Diese Übersicht'], ['01_Buchungsjournal.csv', T.pl(book.length, '1 Buchung', '# Buchungen')], ['02_Rechnungen.csv', T.pl(tot.invoices.n, '1 Rechnung', '# Rechnungen')],
        ['03_Zahlungseingaenge.csv', T.pl(sel.payments.length + sel.handPaid.length, '1 Zahlung', '# Zahlungen')], [openFile, T.pl(tot.open.n, '1 offene Rechnung', '# offene Rechnungen')]];
      add('01_Buchungsjournal.csv', T.journalCsv(book));
      add('02_Rechnungen.csv', T.invoicesCsv(sel.invoices));
      add('03_Zahlungseingaenge.csv', T.paymentsCsv(sel));
      add(openFile, T.openCsv(open));
      if (input.expenses) { add('05_Ausgaben.csv', T.expensesCsv(sel.expenses, acc)); files.push(['05_Ausgaben.csv', T.pl(tot.expenses.n, '1 Ausgabe', '# Ausgaben')]); }
      if (input.claims) { add('06_Spesen.csv', T.claimsCsv(sel.claims, acc)); files.push(['06_Spesen.csv', T.pl(tot.claims.n, '1 Spesenposition', '# Spesenpositionen')]); }
      if (input.payslips) { add('07_Loehne.csv', T.payslipsCsv(sel.payslips)); files.push(['07_Loehne.csv', T.pl(tot.payslips.n, '1 Lohnabrechnung', '# Lohnabrechnungen')]); }
      if (input.receipts) { add('08_Fahrzeugbelege.csv', T.receiptsCsv(sel.receipts)); files.push(['08_Fahrzeugbelege.csv', T.pl(tot.receipts.n, '1 Fahrzeugbeleg', '# Fahrzeugbelege')]); }
      add('09_MWST.csv', T.vatCsv(vat)); files.push(['09_MWST.csv', 'MWST-Übersicht']);

      if (withFiles) {
        const [{ buildInvoicePdf }, { pdfInput }, { buildPayslipPdf }, { loadLogo }] = await Promise.all([import('./pdf'), import('./docPdf'), import('./payslipPdf'), import('../../lib/logo')]);
        const logo = await loadLogo(base.cs?.logo_path);
        const jobs: { name: string; label: string; make: () => Promise<Uint8Array> }[] = [];
        const custById = new Map(base.customers.map((c) => [c.id, c]));
        const invById = new Map(base.invoices.map((i) => [i.id, i]));
        for (const i of sel.invoices) {
          const inv = invById.get(i.id)!;
          jobs.push({ name: T.invoiceFile(i), label: `Rechnung ${i.number}`, make: async () => new Uint8Array(await (await buildInvoicePdf(await pdfInput(inv, { customer: inv.customer_id ? custById.get(inv.customer_id) ?? null : null, settings: base.cs, company }))).arrayBuffer()) });
        }
        const fetchFile = async (path: string) => { const r = await fetch(await backend.fileUrl(path)); if (!r.ok) throw new Error(String(r.status)); return new Uint8Array(await r.arrayBuffer()); };
        for (const e of sel.expenses) if (e.file_path) jobs.push({ name: T.fileName(e.doc, e.date, [T.EXPENSE_LABEL[e.category], e.supplier], e.file_name ?? e.file_path, 'Ausgaben'), label: `Ausgabe ${e.doc}`, make: () => fetchFile(e.file_path!) });
        for (const c of sel.claims) if (c.file_path) jobs.push({ name: T.fileName(c.doc, c.date, [c.person, T.CLAIM_LABEL[c.category]], c.file_name ?? c.file_path, 'Spesen'), label: `Spesen ${c.doc}`, make: () => fetchFile(c.file_path!) });
        for (const r of sel.receipts) jobs.push({ name: T.fileName(r.doc, r.date, [r.plate, T.RECEIPT_LABEL[r.kind]], r.file_name ?? r.file_path, 'Fahrzeuge'), label: `Fahrzeugbeleg ${r.doc}`, make: () => fetchFile(r.file_path) });
        const slipById = new Map((base.payslips ?? []).map((s) => [s.id, s]));
        for (const p of sel.payslips) {
          const slip = slipById.get(p.id)!, person = base.people.find((x) => x.id === slip.profile_id);
          const ps = base.pay.find((x) => x.profile_id === slip.profile_id) ?? null;
          jobs.push({ name: T.payslipFile(p), label: `Lohnabrechnung ${p.doc}`, make: async () => new Uint8Array(await (await buildPayslipPdf({ slip, person: { full_name: person?.full_name ?? p.person, job_title: (person as { job_title?: string | null } | undefined)?.job_title ?? null }, settings: ps, company, cs: base.cs, logo })).arrayBuffer()) });
        }
        let k = 0;
        for (const j of jobs) {
          setBusy(`Belege ${++k} von ${jobs.length} …`);
          try { add(j.name, await j.make()); } catch { missing.push(j.label); }
        }
        const count = (f: string) => jobs.filter((j) => j.name.startsWith(`Belege/${f}/`) && !missing.includes(j.label)).length;
        for (const [f, one, many] of [['Rechnungen', 'Rechnung als PDF', 'Rechnungen als PDF'], ['Ausgaben', 'Beleg der Ausgaben', 'Belege der Ausgaben'], ['Spesen', 'Beleg der Spesen', 'Belege der Spesen'], ['Fahrzeuge', 'Fahrzeugbeleg', 'Fahrzeugbelege'], ['Loehne', 'Lohnabrechnung als PDF', 'Lohnabrechnungen als PDF']] as const) {
          const c = count(f); if (c) files.push([`Belege/${f}/`, T.pl(c, `1 ${one}`, `# ${many}`)]);
        }
      }

      setBusy('Übersicht erstellen …');
      const { buildTreuhandPdf } = await import('./treuhandPdf');
      const { loadLogo } = await import('../../lib/logo');
      const notes = [...calc.notes];
      if (missing.length) notes.unshift(`${missing.length === 1 ? '1 Beleg konnte' : `${missing.length} Belege konnten`} nicht geladen werden: ${missing.slice(0, 8).join(', ')}${missing.length > 8 ? ' …' : ''}.`);
      const used = [...new Set(book.flatMap((b) => [b.debit, b.credit]))];
      const usedKeys = T.ACCOUNTS.filter((a) => used.includes(acc[a.key])).map((a) => a.key);
      const pdf = await buildTreuhandPdf({
        company, cs: base.cs, logo: await loadLogo(base.cs?.logo_path), from: range.from, to: range.to, label: range.label,
        by: me.profile.full_name, created: T.dmy(today()), totals: tot, vat, notes, accounts: acc, usedAccounts: usedKeys, files, withFiles
      });
      entries.unshift({ name: `${root}/00_Uebersicht.pdf`, data: new Uint8Array(await pdf.arrayBuffer()) });

      setBusy('ZIP erstellen …');
      const blob = zip(entries);
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${root}.zip`; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
      const mb = blob.size / 1e6;
      setDone(`${root}.zip heruntergeladen (${mb < 1 ? `${Math.max(1, Math.round(blob.size / 1e3))} KB` : `${mb.toFixed(1)} MB`}, ${entries.length} Dateien).${missing.length ? ` ${T.pl(missing.length, '1 Beleg fehlt', '# Belege fehlen')}, siehe Übersicht.` : ''}`);
      toast('Treuhand-Export heruntergeladen.');
    } catch (e) { setErr((e as Error).message); } finally { setBusy(null); }
  }

  const th = base?.cs?.treuhand ?? null;
  const mailto = th?.email && validMail(th.email)
    ? `mailto:${encodeURIComponent(th.email.trim())}?subject=${encodeURIComponent(`Buchhaltung ${range.label} – ${me.company?.name ?? ''}`)}&body=${encodeURIComponent(`Guten Tag${th.name ? ` ${th.name}` : ''}\n\nIm Anhang der Treuhand-Export für ${range.label} (${T.periodLabel(range.from, range.to)}): Übersicht, Buchungsjournal, Listen und Belege.\n\nFreundliche Grüsse\n${me.profile.full_name}\n${me.company?.name ?? ''}`)}`
    : null;

  return (
    <AppShell title="Treuhand-Export" back="/m/buchhaltung">
      <ErrorBox msg={err} />
      <section className="card th-period" aria-label="Zeitraum">
        <h2>Zeitraum</h2>
        <Tabs label="Zeitraum" value={kind} onChange={setKind} items={[['monat', 'Monat'], ['quartal', 'Quartal'], ['jahr', 'Jahr'], ['frei', 'Frei wählen']]} />
        <div className="row wrap th-pick">
          {kind !== 'frei' && <div className="fl"><label htmlFor="th-y">Jahr</label><select id="th-y" value={year} onChange={(e) => setYear(Number(e.target.value))}>{YEARS.map((y) => <option key={y} value={y}>{y}</option>)}</select></div>}
          {kind === 'quartal' && <div className="fl"><label htmlFor="th-q">Quartal</label><select id="th-q" value={n} onChange={(e) => setN(Number(e.target.value))}>{[1, 2, 3, 4].map((q) => <option key={q} value={q}>{q}. Quartal ({['Jan.–März', 'Apr.–Juni', 'Juli–Sept.', 'Okt.–Dez.'][q - 1]})</option>)}</select></div>}
          {kind === 'monat' && <div className="fl"><label htmlFor="th-m">Monat</label><select id="th-m" value={month} onChange={(e) => setMonth(Number(e.target.value))}>{Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>{T.monthName(i + 1)}</option>)}</select></div>}
          {kind === 'frei' && <>
            <div className="fl"><label htmlFor="th-f">Von</label><input id="th-f" type="date" value={free.from} onChange={(e) => setFree((f) => ({ ...f, from: e.target.value }))} /></div>
            <div className="fl"><label htmlFor="th-t">Bis</label><input id="th-t" type="date" value={free.to} onChange={(e) => setFree((f) => ({ ...f, to: e.target.value }))} /></div>
          </>}
        </div>
        <p className="muted small">{badRange ? 'Bitte einen gültigen Zeitraum wählen.' : `${range.label}: ${T.periodLabel(range.from, range.to)}. Für die MWST-Abrechnung meist das letzte Quartal.`}</p>
      </section>

      {!base && !err && <Spinner />}
      {calc && (
        <>
          <div className="kpis">
            <div className="kpi"><span className="muted small">Rechnungen ({calc.tot.invoices.n})</span><b>{chf(calc.tot.invoices.total)}</b></div>
            <div className="kpi"><span className="muted small">Zahlungseingänge ({calc.tot.payments.n})</span><b>{chf(calc.tot.payments.total)}</b></div>
            <div className="kpi"><span className="muted small">{input?.expenses ? `Ausgaben (${calc.tot.expenses.n})` : 'Ausgaben'}</span><b>{input?.expenses ? chf(calc.tot.expenses.total) : '–'}</b></div>
            <div className="kpi"><span className="muted small">MWST abzüglich Vorsteuer</span><b>{chf(calc.vat.due)}</b></div>
          </div>

          <section className="card" aria-label="Inhalt des Exports">
            <div className="sechead"><h2>Inhalt</h2></div>
            <div className="th-grid">
              <Part t="Buchungsjournal" d={`${T.pl(calc.book.length, '1 Buchung', '# Buchungen')} nach KMU-Kontenrahmen, als CSV für Excel und den Import in die Buchhaltung`} />
              <Part t="Rechnungen" d={`${T.pl(calc.tot.invoices.n, '1 Rechnung', '# Rechnungen')}, netto ${chf(calc.tot.invoices.net)}, MWST ${chf(calc.tot.invoices.vat)}`} />
              <Part t="Zahlungseingänge" d={`${T.pl(calc.tot.payments.n, '1 Zahlung', '# Zahlungen')}, ${chf(calc.tot.payments.total)}${calc.tot.payments.unassigned ? `, dazu ${calc.tot.payments.unassigned} nicht zugeordnet` : ''}`} />
              <Part t={`Offene Posten per ${T.dmy(range.to)}`} d={`${T.pl(calc.tot.open.n, '1 offene Rechnung', '# offene Rechnungen')}, ${chf(calc.tot.open.total)}`} />
              <Part t="Ausgaben" d={input?.expenses ? `${T.pl(calc.tot.expenses.n, '1 Ausgabe', '# Ausgaben')}, ${chf(calc.tot.expenses.total)}, Vorsteuer ${chf(calc.tot.expenses.vat)}` : 'Nicht enthalten: kein Zugriff auf das Cockpit'} off={!input?.expenses} />
              <Part t="Spesen" d={input?.claims ? `${T.pl(calc.tot.claims.n, '1 ausbezahlte Position', '# ausbezahlte Positionen')}, ${chf(calc.tot.claims.total)}` : 'Nicht enthalten: Zugriff auf alle Spesen nötig'} off={!input?.claims} />
              <Part t="Löhne" d={input?.payslips ? `${T.pl(calc.tot.payslips.n, '1 freigegebene Abrechnung', '# freigegebene Abrechnungen')}, brutto ${chf(calc.tot.payslips.gross)}` : 'Nicht enthalten: keine Berechtigung für Löhne'} off={!input?.payslips} />
              <Part t="Fahrzeugbelege" d={input?.receipts ? `${T.pl(calc.tot.receipts.n, '1 Beleg', '# Belege')}${calc.tot.receipts.total ? `, ${chf(calc.tot.receipts.total)}` : ''}` : 'Nicht enthalten: Zugriff auf alle Fahrzeuge nötig'} off={!input?.receipts} />
              <Part t="MWST" d={`Umsatzsteuer ${chf(calc.vat.tax)}, Vorsteuer ${chf(calc.vat.inputTax)}`} />
            </div>
            <label className="row th-files"><input type="checkbox" checked={withFiles} onChange={(e) => setWithFiles(e.target.checked)} />Belege mitliefern: Rechnungen und Lohnabrechnungen als PDF, Fotos und PDFs der Ausgaben, Spesen und Fahrzeugbelege</label>
            <div className="row wrap">
              <button className="btn pri" disabled={!!busy || badRange} onClick={() => void download()}>{busy ?? 'ZIP herunterladen'}</button>
              {mailto && <a className="btn" href={mailto}>E-Mail an {th?.name || th?.email}</a>}
            </div>
            {done && <p className="ok small" role="status">{done}{mailto ? ' Die ZIP-Datei an die E-Mail anhängen.' : ''}</p>}
          </section>

          {calc.notes.length > 0 && (
            <section className="card" aria-label="Hinweise für die Treuhand">
              <h2>Hinweise für die Treuhand</h2>
              <ul className="th-notes">{calc.notes.map((x) => <li key={x}>{x}</li>)}</ul>
            </section>
          )}

          <section className="card" aria-label="Buchungsjournal">
            <details>
              <summary><b>Buchungsjournal ansehen</b> <span className="muted small">({T.pl(calc.book.length, '1 Buchung', '# Buchungen')})</span></summary>
              {calc.book.length ? (
                <div className="tw th-journal"><table className="t">
                  <thead><tr><th>Datum</th><th>Beleg</th><th>Text</th><th>Soll</th><th>Haben</th><th className="num">Betrag</th></tr></thead>
                  <tbody>{calc.book.slice(0, 300).map((b, k) => <tr key={k}><td className="nowrap">{T.dmy(b.date)}</td><td className="nowrap">{b.doc}</td><td>{b.text}</td><td>{b.debit}</td><td>{b.credit}</td><td className="num">{T.money(b.amount)}</td></tr>)}</tbody>
                </table></div>
              ) : <p className="muted">Keine Buchungen in diesem Zeitraum.</p>}
              {calc.book.length > 300 && <p className="muted small">Die ersten 300 Buchungen. Alle stehen im ZIP.</p>}
            </details>
          </section>
        </>
      )}

      {base && <TreuhandSettings cs={base.cs} admin={admin} onSaved={() => void load()} />}
    </AppShell>
  );
}

function Part({ t, d, off }: { t: string; d: string; off?: boolean }) {
  return <div className={'th-part' + (off ? ' off' : '')}><b>{t}</b><span className="muted small">{d}</span></div>;
}

/** Treuhand und Kontenplan: E-Mail für «E-Mail an …», eigene Kontonummern im Journal */
function TreuhandSettings({ cs, admin, onSaved }: { cs: CompanySettings | null; admin: boolean; onSaved: () => void }) {
  const th = cs?.treuhand ?? null;
  const [name, setName] = useState(th?.name ?? '');
  const [email, setEmail] = useState(th?.email ?? '');
  const [accs, setAccs] = useState<T.Accounts>(() => T.accountsOf(th));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const bad = T.ACCOUNTS.filter((a) => !T.validAccount(accs[a.key] ?? ''));
  const ownCount = T.ACCOUNTS.filter((a) => (accs[a.key] ?? '').trim() !== a.nr).length;

  async function save() {
    setErr(null);
    if (email.trim() && !validMail(email)) { setErr('Bitte eine gültige E-Mail-Adresse der Treuhand eingeben.'); return; }
    if (bad.length) { setErr(`Bitte eine gültige Kontonummer eingeben: ${bad.map((a) => a.label).join(', ')}.`); return; }
    // Nur abweichende Nummern speichern: Standard bleibt Standard, auch wenn der Kontenrahmen später ergänzt wird
    const own = Object.fromEntries(T.ACCOUNTS.filter((a) => accs[a.key].trim() !== a.nr).map((a) => [a.key, accs[a.key].trim()]));
    const row = { treuhand: { name: name.trim() || null, email: email.trim() || null, accounts: own } };
    setBusy(true);
    try {
      if (cs) await backend.update('company_settings', cs.id, row); else await backend.insert('company_settings', row);
      toast('Treuhand und Konten gespeichert.'); onSaved();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <section className="card" aria-label="Treuhand und Konten">
      <h2>Treuhand und Konten</h2>
      <p className="muted small">{admin ? 'Die Kontonummern stehen im Buchungsjournal. Standard ist der Schweizer KMU-Kontenrahmen; passen Sie einzelne Nummern an den Kontenplan Ihrer Treuhand an.' : 'Ändern kann die Administration.'}</p>
      <div className="row2">
        <div className="fl"><label htmlFor="th-n">Treuhand (Name)</label><input id="th-n" maxLength={80} value={name} disabled={!admin} onChange={(e) => setName(e.target.value)} placeholder="z. B. Muster Treuhand AG" /></div>
        <div className="fl"><label htmlFor="th-e">E-Mail der Treuhand</label><input id="th-e" type="email" maxLength={120} value={email} disabled={!admin} onChange={(e) => setEmail(e.target.value)} /></div>
      </div>
      <details className="th-acc">
        <summary><b>Kontenplan</b> <span className="muted small">({ownCount ? T.pl(ownCount, '1 eigene Nummer', '# eigene Nummern') : 'Standard KMU-Kontenrahmen'})</span></summary>
        <div className="th-accs">
          {T.ACCOUNTS.map((a) => (
            <div key={a.key} className="th-accrow">
              <label htmlFor={'th-a-' + a.key}>{a.label}</label>
              <input id={'th-a-' + a.key} value={accs[a.key] ?? ''} disabled={!admin} inputMode="numeric" maxLength={12} aria-invalid={!T.validAccount(accs[a.key] ?? '')}
                onChange={(e) => setAccs((o) => ({ ...o, [a.key]: e.target.value }))} />
              {(accs[a.key] ?? '') !== a.nr && <span className="muted small">Standard {a.nr}</span>}
            </div>
          ))}
        </div>
        {admin && <button type="button" className="btn sm" onClick={() => setAccs(T.accountsOf(null))}>Alle auf Standard</button>}
      </details>
      <ErrorBox msg={err} />
      {admin && <button className="btn" disabled={busy} onClick={() => void save()}>Speichern</button>}
    </section>
  );
}
