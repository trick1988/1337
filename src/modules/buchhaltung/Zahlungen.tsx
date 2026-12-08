// Zahlungseingang: camt-Datei aus dem E-Banking einlesen (camt.054, .053 oder .052, als XML oder ZIP), Gutschriften
// den Rechnungen zuordnen (QR-/RF-Referenz, Nummer in der Mitteilung, Vorschlag über den Betrag) und als Zahlungen verbuchen.
// Gedeckte Rechnungen werden automatisch «bezahlt» (0016_mahnwesen.sql). Darunter alle verbuchten Zahlungen.
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { Empty, FileButton, useConfirm } from '../../components/kit';
import { ErrorBox, Spinner, toast } from '../../components/ui';
import { backend, isDemo } from '../../lib/backend';
import type { CompanySettings, Customer, Dunning, Invoice, Payment } from '../../lib/data';
import { chf, dateCH } from '../../lib/format';
import { useRows } from '../../lib/hooks';
import { canUse, moduleByKey } from '../../lib/modules';
import { today } from '../shared';
import { matchCredits, openAmount, parseCamt, type BankCredit, type Match, type OpenInvoice } from './camt';
import { feesOf, paidOf } from './dunning';
import { cleanIban, qrReference } from './invoice';
import { isZip, unzip } from './unzip';

interface ImportRow { c: BankCredit; invoice_id: string; how: Match['how']; take: boolean; dup: boolean }
const HOW: Record<string, [string, string]> = { referenz: ['Referenz', 'green'], nummer: ['Nummer in der Mitteilung', 'green'], betrag: ['Vorschlag: gleicher Betrag', 'amber'] };
const MAX_FILE = 20e6;

export default function Zahlungen() {
  const me = useMe();
  const edit = canUse(me, 'buchhaltung', true);
  const invQ = useRows<Invoice>('invoices', { eq: { kind: 'rechnung' }, order: ['date', 'desc'] });
  const custQ = useRows<Customer>('customers', { order: ['name', 'asc'] });
  const payQ = useRows<Payment>('payments', { order: ['date', 'desc'] });
  const dunQ = useRows<Dunning>('dunnings');
  const stQ = useRows<CompanySettings>('company_settings');
  const { confirm, dialog } = useConfirm();
  const [file, setFile] = useState<{ name: string; kind: string; skipped: number; rows: ImportRow[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);
  const loadErr = invQ.err ?? payQ.err ?? custQ.err;
  const ready = invQ.rows && custQ.rows && payQ.rows && dunQ.rows;

  const cname = (id: string | null) => custQ.rows?.find((c) => c.id === id)?.name ?? '–';
  /** Rechnungen mit Kunde, bisher bezahlt und Mahngebühren (für Zuordnung und offenen Betrag) */
  const open: OpenInvoice[] = useMemo(() => (invQ.rows ?? []).filter((i) => i.status === 'versendet' || i.status === 'bezahlt').map((i) => ({
    id: i.id, number: i.number, customer: cname(i.customer_id), lines: i.lines, vat_rate: i.vat_rate, status: i.status, kind: i.kind,
    paid: paidOf((payQ.rows ?? []).filter((p) => p.invoice_id === i.id)), fees: feesOf((dunQ.rows ?? []).filter((d) => d.invoice_id === i.id))
  })), [invQ.rows, payQ.rows, dunQ.rows, custQ.rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const byId = new Map(open.map((i) => [i.id, i]));

  function load(name: string, texts: string[]) {
    const credits: BankCredit[] = [];
    let skipped = 0, kind = '';
    for (const t of texts) {
      const r = parseCamt(t);
      kind = kind && kind !== r.kind ? 'camt' : r.kind;
      skipped += r.skipped;
      for (const c of r.credits) if (!credits.some((x) => x.key === c.key)) credits.push(c);
    }
    const keys = new Set((payQ.rows ?? []).map((p) => p.bank_key).filter(Boolean));
    const rows = matchCredits(credits, open).map((m): ImportRow => {
      const dup = keys.has(m.credit.key);
      const sure = m.how === 'referenz' || m.how === 'nummer';
      return { c: m.credit, invoice_id: m.invoice?.id ?? '', how: m.how, dup, take: !dup && sure && m.invoice?.status === 'versendet' && m.credit.currency === 'CHF' };
    });
    setFile({ name, kind, skipped, rows });
    if (!credits.length) setErr('In dieser Datei sind keine Gutschriften.');
  }

  async function pick(f: File) {
    setErr(null); setFile(null);
    if (f.size > MAX_FILE) { setErr('Die Datei ist zu gross (höchstens 20 MB).'); return; }
    try {
      const buf = new Uint8Array(await f.arrayBuffer());
      const texts = isZip(buf)
        ? (await unzip(buf, (n) => /\.xml$/i.test(n))).map((e) => new TextDecoder().decode(e.data))
        : [new TextDecoder().decode(buf)];
      if (!texts.length) throw new Error('In der ZIP-Datei ist keine XML-Datei.');
      load(f.name, texts);
    } catch (x) { setErr((x as Error).message); }
  }

  /** Nur in der Demo: Beispieldatei der Bank mit Gutschriften zu offenen Rechnungen */
  function sample() {
    const iban = cleanIban(stQ.rows?.[0]?.iban) || 'CH4431999123000889012';
    const due = open.filter((i) => i.status === 'versendet').slice(0, 2);
    const day = today();
    const tx = (n: number, amt: number, name: string, inner: string) => ({ amt, xml: `<TxDtls><Refs><AcctSvcrRef>DEMO-${day}-${n}</AcctSvcrRef></Refs><Amt Ccy="CHF">${amt.toFixed(2)}</Amt><CdtDbtInd>CRDT</CdtDbtInd><RltdPties><Dbtr><Nm>${name.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</Nm></Dbtr></RltdPties><RmtInf>${inner}</RmtInf></TxDtls>` });
    const parts = [
      ...(due[0] ? [tx(1, openAmount(due[0]), due[0].customer, `<Strd><CdtrRefInf><Tp><CdOrPrtry><Prtry>QRR</Prtry></CdOrPrtry></Tp><Ref>${qrReference(due[0].number)}</Ref></CdtrRefInf></Strd>`)] : []),
      ...(due[1] ? [tx(2, Math.round(openAmount(due[1]) * 50) / 100, due[1].customer, `<Ustrd>Teilzahlung Rechnung ${due[1].number}</Ustrd>`)] : []),
      tx(3, 48.5, 'Unbekannte Absenderin', '<Ustrd>Spende</Ustrd>')
    ];
    const xml = `<?xml version="1.0" encoding="UTF-8"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.054.001.04"><BkToCstmrDbtCdtNtfctn><GrpHdr><MsgId>DEMO</MsgId><CreDtTm>${day}T06:00:00</CreDtTm></GrpHdr><Ntfctn><Id>DEMO-1</Id><Acct><Id><IBAN>${iban}</IBAN></Id></Acct>`
      + parts.map((p, k) => `<Ntry><NtryRef>DEMO-E${k + 1}</NtryRef><Amt Ccy="CHF">${p.amt.toFixed(2)}</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>${day}</Dt></BookgDt><NtryDtls>${p.xml}</NtryDtls></Ntry>`).join('')
      + '</Ntfctn></BkToCstmrDbtCdtNtfctn></Document>';
    setErr(null);
    try { load(`Beispiel-camt054-${day}.xml`, [xml]); } catch (x) { setErr((x as Error).message); }
  }

  const setRow = (k: number, patch: Partial<ImportRow>) => setFile((f) => (f ? { ...f, rows: f.rows.map((r, j) => (j === k ? { ...r, ...patch } : r)) } : f));
  const takeRows = file?.rows.filter((r) => r.take && r.invoice_id && !r.dup) ?? [];

  async function book() {
    if (!file || !takeRows.length) return;
    setBusy(true);
    let n = 0;
    const errs: string[] = [];
    const before = new Set((invQ.rows ?? []).filter((i) => i.status === 'bezahlt').map((i) => i.id));
    for (const r of takeRows) {
      try {
        await backend.insert<Payment>('payments', { invoice_id: r.invoice_id, date: r.c.date, amount: r.c.amount, currency: r.c.currency, reference: r.c.reference || null, debtor: r.c.debtor || null, message: r.c.message.slice(0, 280) || null, source: 'camt', bank_key: r.c.key });
        n++;
      } catch (x) { errs.push(`${chf(r.c.amount)} vom ${dateCH(r.c.date)}: ${(x as Error).message}`); }
    }
    const fresh = await backend.list<Invoice>('invoices', { eq: { kind: 'rechnung', status: 'bezahlt' } }).catch(() => [] as Invoice[]);
    const nowPaid = fresh.filter((i) => !before.has(i.id)).length;
    toast(`${n === 1 ? '1 Zahlung' : `${n} Zahlungen`} verbucht.${nowPaid ? ` ${nowPaid === 1 ? '1 Rechnung ist' : `${nowPaid} Rechnungen sind`} jetzt bezahlt.` : ''}${errs.length ? ` Nicht verbucht: ${errs.join('; ')}` : ''}`, errs.length > 0);
    setFile(null); setBusy(false);
    await Promise.all([invQ.reload(), payQ.reload()]);
  }

  async function del(p: Payment) {
    const inv = (invQ.rows ?? []).find((i) => i.id === p.invoice_id);
    if (!(await confirm(`Zahlung von ${chf(Number(p.amount))} vom ${dateCH(p.date)} löschen?${inv ? ` Die Rechnung ${inv.number} ist danach wieder offen, falls der Rest nicht reicht.` : ''}`))) return;
    try { await backend.remove('payments', p.id); toast('Zahlung gelöscht.'); await Promise.all([invQ.reload(), payQ.reload()]); }
    catch (x) { toast((x as Error).message, true); }
  }

  const pays = payQ.rows ?? [];
  const shown = all ? pays : pays.slice(0, 30);
  const invNum = (id: string | null) => (invQ.rows ?? []).find((i) => i.id === id)?.number;
  return (
    <AppShell title="Zahlungseingang" back="/m/buchhaltung">
      <ErrorBox msg={loadErr} />
      {!ready && !loadErr && <Spinner />}
      {ready && edit && (
        <section className="card">
          <h2>Bankdatei einlesen</h2>
          <p className="muted small">Laden Sie im E-Banking die Gutschriftsanzeige <b>camt.054</b> (oder den Kontoauszug camt.053 / camt.052) als XML oder ZIP herunter. Trick2 ordnet die Zahlungen über die QR- oder RF-Referenz den Rechnungen zu, auch Teilzahlungen. Die Datei bleibt auf Ihrem Gerät, gespeichert werden nur die verbuchten Zahlungen.</p>
          <div className="row wrap mt">
            <FileButton accept=".xml,.zip,.camt,application/xml,text/xml,application/zip" onFile={(f) => void pick(f)} className="btn pri">Datei wählen</FileButton>
            {isDemo && <button className="btn" onClick={sample}>Beispieldatei (Demo)</button>}
          </div>
          <ErrorBox msg={err} />
        </section>
      )}

      {file && file.rows.length > 0 && (
        <section className="card">
          <div className="sechead"><h2>{file.rows.length === 1 ? '1 Gutschrift' : `${file.rows.length} Gutschriften`}</h2><span className="muted small">{file.name} · {file.kind}{file.skipped ? ` · ${file.skipped === 1 ? '1 Belastung oder vorgemerkte Buchung' : `${file.skipped} Belastungen oder vorgemerkte Buchungen`} übersprungen` : ''}</span></div>
          <div className="tw"><table className="t stack" aria-label="Gutschriften">
            <thead><tr><th>Übernehmen</th><th>Datum</th><th>Betrag</th><th>Von</th><th>Rechnung</th><th>Hinweis</th></tr></thead>
            <tbody>{file.rows.map((r, k) => {
              const inv = r.invoice_id ? byId.get(r.invoice_id) : undefined;
              const rest = inv ? Math.round((openAmount(inv) - r.c.amount) * 100) / 100 : 0;
              const chf_ = r.c.currency === 'CHF';
              const hint: [string, string] = r.dup ? ['Schon eingelesen', '']
                : !chf_ ? [`In ${r.c.currency}: nicht zuordenbar`, '']
                : !inv ? ['Keine Rechnung gefunden', '']
                : inv.status === 'bezahlt' ? ['Rechnung schon bezahlt', 'amber']
                : rest > 0.05 ? [`Teilzahlung, offen bleiben ${chf(rest)}`, 'amber']
                : rest < -0.05 ? [`${chf(-rest)} zu viel bezahlt`, 'amber']
                : HOW[r.how ?? ''] ? [r.how === 'betrag' ? HOW.betrag[0] : `Passt (${HOW[r.how!][0]})`, HOW[r.how!][1]] : ['Von Hand zugeordnet', 'blue'];
              return (
                <tr key={r.c.key} className={r.dup ? 'muted' : ''}>
                  <td data-l="Übernehmen"><input type="checkbox" aria-label={`Gutschrift ${chf(r.c.amount)} von ${r.c.debtor || 'unbekannt'} übernehmen`} checked={r.take && !!r.invoice_id && !r.dup} disabled={r.dup || !r.invoice_id || !chf_} onChange={(e) => setRow(k, { take: e.target.checked })} /></td>
                  <td data-l="Datum">{dateCH(r.c.date)}</td>
                  <td data-l="Betrag"><b style={{ whiteSpace: 'nowrap' }}>{r.c.currency === 'CHF' ? chf(r.c.amount) : `${r.c.currency} ${r.c.amount.toFixed(2)}`}</b></td>
                  <td data-l="Von">{r.c.debtor || '–'}{(r.c.message || r.c.reference) && <span className="muted small"> · {r.c.message || r.c.reference}</span>}</td>
                  <td data-l="Rechnung">
                    <select aria-label={`Rechnung für ${chf(r.c.amount)} von ${r.c.debtor || 'unbekannt'}`} value={r.invoice_id} disabled={r.dup || !chf_} onChange={(e) => setRow(k, { invoice_id: e.target.value, how: null, take: !!e.target.value })}>
                      <option value="">– nicht zuordnen –</option>
                      {open.filter((i) => i.status === 'versendet' || i.id === r.invoice_id).map((i) => <option key={i.id} value={i.id}>{i.number} · {i.customer} · {i.status === 'bezahlt' ? 'bezahlt' : `offen ${chf(openAmount(i))}`}</option>)}
                    </select>
                  </td>
                  <td data-l="Hinweis"><span className={'pill ' + hint[1]}>{hint[0]}</span></td>
                </tr>
              );
            })}</tbody>
          </table></div>
          <div className="row wrap mt">
            <button className="btn pri" onClick={() => void book()} disabled={busy || !takeRows.length}>{busy ? 'Wird verbucht …' : `${takeRows.length === 1 ? '1 Zahlung' : `${takeRows.length} Zahlungen`} verbuchen`}</button>
            <button className="btn" onClick={() => setFile(null)} disabled={busy}>Verwerfen</button>
          </div>
        </section>
      )}

      {ready && (
        <section className="card">
          <h2>Verbuchte Zahlungen</h2>
          {!pays.length && <Empty icon={moduleByKey('buchhaltung')!.icon}>Noch keine Zahlungen. Zahlungen entstehen beim Einlesen der Bankdatei oder mit «Zahlung erfassen» auf der Rechnung.</Empty>}
          {pays.length > 0 && (
            <div className="tw"><table className="t stack" aria-label="Verbuchte Zahlungen">
              <thead><tr><th>Datum</th><th>Betrag</th><th>Rechnung</th><th>Von</th><th>Quelle</th>{edit && <th />}</tr></thead>
              <tbody>{shown.map((p) => (
                <tr key={p.id}>
                  <td data-l="Datum">{dateCH(p.date)}</td>
                  <td data-l="Betrag"><b style={{ whiteSpace: 'nowrap' }}>{p.currency === 'CHF' ? chf(Number(p.amount)) : `${p.currency} ${Number(p.amount).toFixed(2)}`}</b></td>
                  <td data-l="Rechnung">{p.invoice_id && invNum(p.invoice_id) ? <Link to={`/m/buchhaltung/${p.invoice_id}`}>{invNum(p.invoice_id)}</Link> : <span className="muted">nicht zugeordnet</span>}</td>
                  <td data-l="Von">{p.debtor ?? '–'}{p.message && <span className="muted small"> · {p.message}</span>}</td>
                  <td data-l="Quelle">{p.source === 'camt' ? 'Bankdatei' : 'von Hand'}</td>
                  {edit && <td><button className="linkbtn neg" onClick={() => void del(p)} aria-label={`Zahlung von ${chf(Number(p.amount))} vom ${dateCH(p.date)} löschen`}>Löschen</button></td>}
                </tr>
              ))}</tbody>
            </table></div>
          )}
          {pays.length > shown.length && <button className="btn sm mt" onClick={() => setAll(true)}>Alle {pays.length} anzeigen</button>}
          {pays.length > 0 && <p className="muted small mt">Total {chf(pays.filter((p) => p.currency === 'CHF').reduce((a, p) => a + Number(p.amount), 0))} · offene Rechnungen: {chf(open.filter((i) => i.status === 'versendet').reduce((a, i) => a + openAmount(i), 0))}</p>}
        </section>
      )}
      {dialog}
    </AppShell>
  );
}

