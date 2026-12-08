// Mahnlauf: welche Rechnungen jetzt eine Zahlungserinnerung, 1. oder 2. Mahnung brauchen (nach den eigenen Fristen),
// alle auf einmal als ein PDF oder einzeln per E-Mail. Danach «Betreibung prüfen» (Trick2 betreibt nie selbst).
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { Empty } from '../../components/kit';
import { ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { CompanySettings, Customer, Dunning, Invoice, MailLog, Payment } from '../../lib/data';
import { openBlob } from '../../lib/files';
import { chf, dateCH } from '../../lib/format';
import { useRows } from '../../lib/hooks';
import { canUse, moduleByKey } from '../../lib/modules';
import { today } from '../shared';
import { pdfInput } from './docPdf';
import { DUN_LABEL, DUN_SHORT, addDays, daysOver, dunSettings, feeFor, feesOf, newDue, nextStep, openOf, paidOf, type DunLevel, type DunSettings } from './dunning';
import { totals } from './invoice';
import { MailDialog } from './MailDialog';

interface Row { inv: Invoice; customer: Customer | null; total: number; fees: number; paid: number; open: number }

export default function Mahnwesen() {
  const me = useMe();
  const edit = canUse(me, 'buchhaltung', true);
  const isAdmin = me.profile.role === 'admin';
  const invQ = useRows<Invoice>('invoices', { eq: { kind: 'rechnung', status: 'versendet' }, order: ['due_date', 'asc'] });
  const custQ = useRows<Customer>('customers', { order: ['name', 'asc'] });
  const dunQ = useRows<Dunning>('dunnings');
  const payQ = useRows<Payment>('payments');
  const stQ = useRows<CompanySettings>('company_settings');
  const logQ = useRows<MailLog>('mail_log', { order: ['created_at', 'desc'] });
  const st = stQ.rows?.[0] ?? null;
  const s = dunSettings(st);
  const day = today();
  const [sel, setSel] = useState<Set<string> | null>(null);
  const [busy, setBusy] = useState(false);
  const [mail, setMail] = useState<Row | null>(null);
  const [settings, setSettings] = useState(false);
  const err = invQ.err ?? dunQ.err ?? payQ.err ?? stQ.err;
  const ready = invQ.rows && custQ.rows && dunQ.rows && payQ.rows && stQ.rows;

  const rows: Row[] = useMemo(() => (invQ.rows ?? []).map((inv) => {
    const total = totals(inv).total;
    const fees = feesOf((dunQ.rows ?? []).filter((d) => d.invoice_id === inv.id));
    const paid = paidOf((payQ.rows ?? []).filter((p) => p.invoice_id === inv.id));
    return { inv, customer: custQ.rows?.find((c) => c.id === inv.customer_id) ?? null, total, fees, paid, open: openOf(total, fees, paid) };
  }), [invQ.rows, dunQ.rows, payQ.rows, custQ.rows]);
  const withStep = rows.map((r) => ({ r, step: nextStep(r.inv, day, s) }));
  const due = withStep.filter((x) => x.step && x.step.level !== 'betreibung').map((x) => ({ ...x.r, level: x.step!.level as 1 | 2 | 3, since: x.step!.since }));
  const legal = withStep.filter((x) => x.step?.level === 'betreibung').map((x) => x.r);
  const running = rows.filter((r) => Number(r.inv.dunning_level ?? 0) > 0 && r.inv.dunning_due && r.inv.dunning_due >= day);
  const waiting = withStep.filter((x) => !x.step && Number(x.r.inv.dunning_level ?? 0) === 0 && x.r.inv.due_date && x.r.inv.due_date < day).map((x) => x.r);

  // Am Anfang alle fälligen auswählen
  useEffect(() => { if (ready && sel === null) setSel(new Set(due.map((d) => d.inv.id))); }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps
  const chosen = due.filter((d) => sel?.has(d.inv.id));
  const reload = () => Promise.all([invQ.reload(), dunQ.reload(), payQ.reload()]);
  const company = { name: me.company?.name ?? 'Trick2', address: me.company?.address ?? null };

  /** Ausgewählte Stufen erstellen und alle Schreiben in einem PDF öffnen */
  async function run() {
    if (!chosen.length) return;
    setBusy(true);
    const errs: string[] = [];
    let made = 0;
    try {
      await openBlob(async () => {
        const inputs = [];
        for (const d of chosen) {
          const fee = feeFor(d.level, s), dueNew = newDue(day, s);
          try {
            await backend.insert<Dunning>('dunnings', { invoice_id: d.inv.id, level: d.level, date: day, due_date: dueNew, fee, sent: 'pdf' });
            made++;
            inputs.push(await pdfInput({ ...d.inv, dunning_level: d.level, dunning_due: dueNew }, { customer: d.customer, settings: st, company, dunning: { level: d.level, date: day, due: dueNew, fees: d.fees + fee, paid: d.paid } }));
          } catch (x) { errs.push(`${d.inv.number}: ${(x as Error).message}`); }
        }
        if (!inputs.length) throw new Error(errs[0] ?? 'Keine Mahnung erstellt.');
        const { buildDunningPdfs } = await import('./pdf');
        return buildDunningPdfs(inputs);
      }, `Mahnlauf-${day}.pdf`);
      toast(`${made === 1 ? '1 Schreiben' : `${made} Schreiben`} erstellt.${errs.length ? ` Nicht erstellt: ${errs.join('; ')}` : ''}`, errs.length > 0);
    } catch (x) { toast((x as Error).message, true); }
    finally { setSel(new Set()); await reload(); setBusy(false); }
  }

  /** Nach dem Senden (oder Übergabe ans Mail-Programm) die Stufe festhalten */
  async function mailed(r: Row) {
    setMail(null);
    const lvl = Math.min(3, Number(r.inv.dunning_level ?? 0) + 1) as 1 | 2 | 3;
    try { await backend.insert<Dunning>('dunnings', { invoice_id: r.inv.id, level: lvl, date: day, due_date: newDue(day, s), fee: feeFor(lvl, s), sent: 'mail' }); toast(`${DUN_LABEL[lvl]} ${r.inv.number} festgehalten.`); }
    catch (x) { toast((x as Error).message, true); }
    setSel((o) => { const n = new Set(o ?? []); n.delete(r.inv.id); return n; });
    await Promise.all([reload(), logQ.reload()]);
  }

  const cname = (r: Row) => r.customer?.name ?? '–';
  const mailLvl = mail ? (Math.min(3, Number(mail.inv.dunning_level ?? 0) + 1) as 1 | 2 | 3) : 1;
  return (
    <AppShell title="Mahnwesen" back="/m/buchhaltung" actions={isAdmin && <button className="btn" onClick={() => setSettings(true)}>Fristen und Gebühren</button>}>
      <p className="note small">Zahlungserinnerung {s.dun_days === 0 ? 'gleich nach' : `${s.dun_days} ${s.dun_days === 1 ? 'Tag' : 'Tage'} nach`} der Fälligkeit, danach 1. und 2. Mahnung, jeweils mit einer neuen Frist von {s.dun_terms} Tagen.
        Gebühren: Erinnerung {chf(s.dun_fee1)}, 1. Mahnung {chf(s.dun_fee2)}, 2. Mahnung {chf(s.dun_fee3)}. Zahlungen aus der Bankdatei: <Link to="/m/buchhaltung/zahlungen">Zahlungseingang</Link>.</p>
      <ErrorBox msg={err} />
      {!ready && !err && <Spinner />}
      {ready && !due.length && !legal.length && !running.length && !waiting.length && <Empty icon={moduleByKey('buchhaltung')!.icon}>Keine überfälligen Rechnungen. Hier erscheinen Rechnungen, sobald sie eine Erinnerung oder Mahnung brauchen.</Empty>}

      {ready && due.length > 0 && (
        <section className="card">
          <div className="sechead"><h2>Jetzt mahnen ({due.length})</h2>
            {edit && <label className="row small"><input type="checkbox" checked={chosen.length === due.length} onChange={(e) => setSel(new Set(e.target.checked ? due.map((d) => d.inv.id) : []))} /> Alle auswählen</label>}</div>
          <div className="tw"><table className="t stack" aria-label="Jetzt mahnen">
            <thead><tr>{edit && <th />}<th>Rechnung</th><th>Kunde</th><th>Neu</th><th>Fällig seit</th><th>Offen</th>{edit && <th />}</tr></thead>
            <tbody>{due.map((d) => (
              <tr key={d.inv.id}>
                {edit && <td><input type="checkbox" aria-label={`${d.inv.number} auswählen`} checked={!!sel?.has(d.inv.id)} onChange={(e) => setSel((o) => { const n = new Set(o ?? []); if (e.target.checked) n.add(d.inv.id); else n.delete(d.inv.id); return n; })} /></td>}
                <td data-l="Rechnung"><Link to={`/m/buchhaltung/${d.inv.id}`}><b>{d.inv.number}</b></Link></td>
                <td data-l="Kunde">{cname(d)}</td>
                <td data-l="Neu"><span className={'pill ' + (d.level === 1 ? 'amber' : 'red')}>{DUN_LABEL[d.level]}</span>{feeFor(d.level, s) > 0 && <span className="muted small"> + {chf(feeFor(d.level, s))}</span>}</td>
                <td data-l="Fällig seit">{dateCH(d.inv.due_date)} <span className="muted small">({daysOver(d.inv.due_date, day)} Tage)</span>{Number(d.inv.dunning_level) > 0 && <span className="muted small"> · {DUN_SHORT[Number(d.inv.dunning_level) as DunLevel]} bis {dateCH(d.inv.dunning_due)}</span>}</td>
                <td data-l="Offen"><b>{chf(d.open)}</b>{d.paid > 0 && <span className="muted small"> (Teilzahlung)</span>}</td>
                {edit && <td><button className="btn sm" onClick={() => setMail(d)} disabled={busy}><span className="sr">{d.inv.number} </span>E-Mail</button></td>}
              </tr>
            ))}</tbody>
          </table></div>
          {edit && <div className="row wrap mt">
            <button className="btn pri" onClick={() => void run()} disabled={busy || !chosen.length}>{busy ? 'Wird erstellt …' : `${chosen.length === 1 ? '1 Schreiben' : `${chosen.length} Schreiben`} erstellen (PDF)`}</button>
            <span className="muted small">Alle ausgewählten in einem PDF zum Drucken, jedes mit QR-Zahlteil über den offenen Betrag.</span>
          </div>}
        </section>
      )}

      {ready && legal.length > 0 && (
        <section className="card">
          <h2>Betreibung prüfen ({legal.length})</h2>
          <p className="muted small">Die Frist der 2. Mahnung ist abgelaufen. Trick2 betreibt nicht selbst: Das Betreibungsbegehren reichen Sie beim Betreibungsamt am Wohn- oder Geschäftssitz der Schuldnerin oder des Schuldners ein, zum Beispiel online über <a href="https://www.easygov.swiss" target="_blank" rel="noreferrer">EasyGov.swiss</a>.</p>
          <div className="tw"><table className="t stack" aria-label="Betreibung prüfen">
            <thead><tr><th>Rechnung</th><th>Kunde</th><th>2. Mahnung, Frist bis</th><th>Offen</th></tr></thead>
            <tbody>{legal.map((r) => (
              <tr key={r.inv.id}><td data-l="Rechnung"><Link to={`/m/buchhaltung/${r.inv.id}`}><b>{r.inv.number}</b></Link></td><td data-l="Kunde">{cname(r)}</td>
                <td data-l="Frist bis">{dateCH(r.inv.dunning_due)}</td><td data-l="Offen"><b>{chf(r.open)}</b></td></tr>
            ))}</tbody>
          </table></div>
        </section>
      )}

      {ready && running.length > 0 && (
        <section className="card">
          <h2>Frist läuft ({running.length})</h2>
          <div className="tw"><table className="t stack" aria-label="Frist läuft">
            <thead><tr><th>Rechnung</th><th>Kunde</th><th>Letzte Stufe</th><th>Frist bis</th><th>Offen</th></tr></thead>
            <tbody>{running.map((r) => (
              <tr key={r.inv.id}><td data-l="Rechnung"><Link to={`/m/buchhaltung/${r.inv.id}`}><b>{r.inv.number}</b></Link></td><td data-l="Kunde">{cname(r)}</td>
                <td data-l="Letzte Stufe">{DUN_LABEL[Number(r.inv.dunning_level) as DunLevel]}</td><td data-l="Frist bis">{dateCH(r.inv.dunning_due)}</td><td data-l="Offen"><b>{chf(r.open)}</b></td></tr>
            ))}</tbody>
          </table></div>
        </section>
      )}

      {ready && waiting.length > 0 && (
        <section className="card">
          <h2>Bald fällig für eine Erinnerung ({waiting.length})</h2>
          <div className="tw"><table className="t stack" aria-label="Bald fällig">
            <thead><tr><th>Rechnung</th><th>Kunde</th><th>Fällig seit</th><th>Erinnerung ab</th><th>Offen</th></tr></thead>
            <tbody>{waiting.map((r) => (
              <tr key={r.inv.id}><td data-l="Rechnung"><Link to={`/m/buchhaltung/${r.inv.id}`}><b>{r.inv.number}</b></Link></td><td data-l="Kunde">{cname(r)}</td>
                <td data-l="Fällig seit">{dateCH(r.inv.due_date)}</td><td data-l="Erinnerung ab">{dateCH(addDays(r.inv.due_date!, s.dun_days + 1))}</td><td data-l="Offen"><b>{chf(r.open)}</b></td></tr>
            ))}</tbody>
          </table></div>
        </section>
      )}

      {mail && <MailDialog kind="erinnerung" inv={mail.inv} total={mail.total} customer={mail.customer} settings={st} company={me.company?.name ?? ''}
        suggest={[]} log={(logQ.rows ?? []).filter((l) => l.invoice_id === mail.inv.id)} isAdmin={isAdmin}
        dunning={{ level: mailLvl, due: newDue(day, s), fees: mail.fees + feeFor(mailLvl, s), paid: mail.paid }}
        makePdf={async () => { const { buildInvoicePdf } = await import('./pdf'); return buildInvoicePdf(await pdfInput(mail.inv, { customer: mail.customer, settings: st, company, dunning: { level: mailLvl, date: day, due: newDue(day, s), fees: mail.fees + feeFor(mailLvl, s), paid: mail.paid } })); }}
        onClose={() => setMail(null)} onSent={() => void mailed(mail)} />}
      {settings && st && <DunSettingsDialog st={st} onClose={() => setSettings(false)} onDone={() => { setSettings(false); void stQ.reload(); }} />}
    </AppShell>
  );
}

/** Admin: Tage bis zur Erinnerung, neue Frist und Gebühren pro Stufe */
function DunSettingsDialog({ st, onClose, onDone }: { st: CompanySettings; onClose: () => void; onDone: () => void }) {
  const cur = dunSettings(st);
  const [f, setF] = useState<Record<keyof DunSettings, string>>({ dun_days: String(cur.dun_days), dun_terms: String(cur.dun_terms), dun_fee1: String(cur.dun_fee1), dun_fee2: String(cur.dun_fee2), dun_fee3: String(cur.dun_fee3) });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const num = (v: string) => Number(v.replace(',', '.').replace(/['’\s]/g, ''));
  async function save(e: FormEvent) {
    e.preventDefault();
    const v = { dun_days: num(f.dun_days), dun_terms: num(f.dun_terms), dun_fee1: num(f.dun_fee1), dun_fee2: num(f.dun_fee2), dun_fee3: num(f.dun_fee3) };
    if (!Number.isInteger(v.dun_days) || v.dun_days < 0 || v.dun_days > 90) { setErr('Tage bis zur Erinnerung: 0 bis 90.'); return; }
    if (!Number.isInteger(v.dun_terms) || v.dun_terms < 1 || v.dun_terms > 60) { setErr('Neue Zahlungsfrist: 1 bis 60 Tage.'); return; }
    if ([v.dun_fee1, v.dun_fee2, v.dun_fee3].some((x) => !Number.isFinite(x) || x < 0 || x > 500)) { setErr('Gebühren: Fr. 0.– bis Fr. 500.–.'); return; }
    setBusy(true); setErr(null);
    try { await backend.update('company_settings', st.id, v); toast('Fristen und Gebühren gespeichert.'); onDone(); }
    catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  const fld = (k: keyof DunSettings, id: string, label: string, hint?: string) => (
    <div className="fl"><label htmlFor={id}>{label}</label><input id={id} inputMode="decimal" value={f[k]} onChange={(e) => { setF((o) => ({ ...o, [k]: e.target.value })); setErr(null); }} />{hint && <span className="muted small">{hint}</span>}</div>
  );
  return (
    <Modal title="Fristen und Gebühren" onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="dn-f" disabled={busy}>Speichern</button></>}>
      <form id="dn-f" className="form" onSubmit={(e) => void save(e)}>
        <div className="row2">
          {fld('dun_days', 'dn-days', 'Erinnerung nach (Tagen)', 'Tage nach der Fälligkeit, 0 = gleich danach')}
          {fld('dun_terms', 'dn-terms', 'Neue Frist (Tage)', 'Für Erinnerung und Mahnungen')}
        </div>
        <div className="row3">
          {fld('dun_fee1', 'dn-f1', 'Gebühr Erinnerung (Fr.)')}
          {fld('dun_fee2', 'dn-f2', 'Gebühr 1. Mahnung (Fr.)')}
          {fld('dun_fee3', 'dn-f3', 'Gebühr 2. Mahnung (Fr.)')}
        </div>
        <p className="muted small">Mahngebühren müssen vereinbart sein (z. B. in den AGB oder auf der Offerte). Üblich: Erinnerung ohne Gebühr, danach Fr. 20.– bis Fr. 30.–.</p>
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}
