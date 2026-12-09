import { Fragment, useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import { useConfirm } from '../../components/kit';
import { ErrorBox, Modal, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import { validMail } from '../../lib/data';
import { chf, dateCH, daysUntil, localISO } from '../../lib/format';
import type { Company, Trick2Billing, Trick2Invoice, Trick2InvoiceStatus } from '../../lib/types';
import { r05, splitAddress } from '../../modules/buchhaltung/invoice';
import { splitRecipients } from '../../modules/buchhaltung/mail';
import { buildTrick2Pdf, periodShort, t2FileName, t2Mail } from './trick2Pdf';

export const T2_STATUS: Record<Trick2InvoiceStatus, [string, string]> = {
  offen: ['Nicht versendet', 'amber'], versendet: ['Versendet', 'blue'], bezahlt: ['Bezahlt', 'green'], storniert: ['Storniert', '']
};
export const t2Unpaid = (i: Trick2Invoice) => i.status === 'offen' || i.status === 'versendet';
export const t2Overdue = (i: Trick2Invoice) => t2Unpaid(i) && daysUntil(i.due_date) < 0;
export const t2StatusOf = (i: Trick2Invoice): [string, string] => (t2Overdue(i) ? ['Überfällig', 'red'] : T2_STATUS[i.status]);
/** Für den QR-Zahlteil braucht es Adresse und IBAN von Trick2 */
export const billingReady = (b: Trick2Billing | null) => !!b && !!b.iban && !!b.street.trim() && !!b.zip.trim() && !!b.city.trim();
const MAIL_MAX_PDF = 4.5e6;
const r2 = (n: number) => Math.round(n * 100 + Number.EPSILON * 100) / 100;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

/** Angaben von Trick2 und ob das Passwort von info@trick2.com hinterlegt ist */
export function useT2Billing() {
  const [billing, setBilling] = useState<Trick2Billing | null>(null);
  const [pwSet, setPwSet] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      const [b, p] = await Promise.all([backend.getTrick2Billing(), backend.trick2MailPasswordSet()]);
      setBilling(b); setPwSet(p); setErr(null);
    } catch (e) { setErr((e as Error).message); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  return { billing, pwSet, err, reload };
}

/** Lizenzrechnungen: PDF, senden, Status (bezahlt, storniert …) */
export function T2Table({ rows, billing, pwSet, showCompany, onChanged }: {
  rows: Trick2Invoice[]; billing: Trick2Billing; pwSet: boolean; showCompany?: boolean; onChanged: () => void;
}) {
  const [send, setSend] = useState<Trick2Invoice | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const { confirm, dialog } = useConfirm();
  async function pdf(i: Trick2Invoice) {
    setBusy(i.id);
    try { download(await buildTrick2Pdf(i, billing), t2FileName(i)); }
    catch (e) { toast((e as Error).message, true); } finally { setBusy(null); }
  }
  async function status(i: Trick2Invoice, s: Trick2InvoiceStatus) {
    if (s === i.status) return;
    if (s === 'storniert' && !(await confirm(`Rechnung ${i.number} über ${chf(i.total)} stornieren? Sie bleibt in der Liste und lässt sich nicht mehr senden.`, 'Stornieren'))) return;
    try {
      await backend.setTrick2InvoiceStatus(i.id, s);
      toast(s === 'bezahlt' ? `Rechnung ${i.number} ist bezahlt (heute).` : `Rechnung ${i.number}: ${T2_STATUS[s][0]}.`);
      onChanged();
    } catch (e) { toast((e as Error).message, true); }
  }
  if (!rows.length) return <p className="muted small">Noch keine Rechnungen.</p>;
  return (
    <>
      <div className="tw">
        <table className="t stack t2tbl">
          <thead><tr><th>Rechnung</th>{showCompany && <th>Firma</th>}<th>Zeitraum</th><th className="num">Lizenzen</th><th className="num">Total</th><th>Status</th><th><span className="sr">Aktionen</span></th></tr></thead>
          <tbody>
            {rows.map((i) => {
              return (
                <tr key={i.id}>
                  <td data-l="Rechnung"><b className="t2no">{i.number}</b><br /><span className="muted small">{dateCH(i.date)}, zahlbar bis {dateCH(i.due_date)}</span></td>
                  {showCompany && <td data-l="Firma">{i.company_id ? <Link to={`/superadmin/firma/${i.company_id}`}>{i.to_name}</Link> : i.to_name}</td>}
                  <td data-l="Zeitraum" className="t2per">{periodShort(i).split(' – ').map((x, k, a) => <Fragment key={k}>{k ? ' ' : ''}<span className="nowrap">{x}{k < a.length - 1 ? ' –' : ''}</span></Fragment>)}</td>
                  <td data-l="Lizenzen" className="num">{i.licenses} × {plural(i.months, 'Monat', 'Monate')}</td>
                  <td data-l="Total" className="num"><b>{chf(i.total)}</b></td>
                  <td data-l="Status"><span className="t2st">
                    <label className="sr" htmlFor={'t2s-' + i.id}>Status von {i.number}</label>
                    <select id={'t2s-' + i.id} className={'t2sel ' + T2_STATUS[i.status][1]} value={i.status} onChange={(e) => void status(i, e.target.value as Trick2InvoiceStatus)}>
                      {(Object.keys(T2_STATUS) as Trick2InvoiceStatus[]).map((k) => <option key={k} value={k}>{T2_STATUS[k][0]}</option>)}
                    </select>
                    {t2Overdue(i) && <span className="pill red">Überfällig</span>}
                    {i.status === 'bezahlt' && i.paid_at ? <span className="muted small">am {dateCH(i.paid_at)}</span>
                      : i.sent_at ? <span className="muted small">{dateCH(i.sent_at)} an {i.sent_to}</span> : null}</span></td>
                  <td className="acts">
                    <button className="btn sm" onClick={() => void pdf(i)} disabled={busy === i.id}>{busy === i.id ? 'PDF …' : 'PDF'}</button>
                    {i.status !== 'storniert' && <button className="btn sm" onClick={() => setSend(i)}>{i.sent_at ? 'Erneut senden' : 'Senden'}</button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {send && <T2SendDialog inv={send} billing={billing} pwSet={pwSet} onClose={() => setSend(null)} onDone={() => { setSend(null); onChanged(); }} />}
      {dialog}
    </>
  );
}

/** Monate zur Auswahl: 6 zurück bis 12 voraus (und der Vorschlag, falls weiter weg) */
function monthOptions(pick: string) {
  const now = new Date(), out: string[] = [];
  for (let k = -6; k <= 12; k++) out.push(localISO(new Date(now.getFullYear(), now.getMonth() + k, 1)));
  if (!out.includes(pick)) out.push(pick);
  return out.sort();
}
const monthLabel = (iso: string) => new Date(iso + 'T12:00:00').toLocaleDateString('de-CH', { month: 'long', year: 'numeric' });
const periodEnd = (from: string, months: number) => { const d = new Date(from + 'T12:00:00'); return localISO(new Date(d.getFullYear(), d.getMonth() + months, 0)); };
/** Vorschlag für den Beginn: nach der letzten Rechnung weiter, sonst der laufende Monat */
function nextStart(last: Trick2Invoice | null) {
  if (last) { const d = new Date(last.period_to + 'T12:00:00'); return localISO(new Date(d.getFullYear(), d.getMonth() + 1, 1)); }
  const n = new Date(); return localISO(new Date(n.getFullYear(), n.getMonth(), 1));
}

/**
 * Lizenzrechnung an eine Firma: alles ist vorausgefüllt (Lizenzen und Preis der Firma, Zeitraum nach der letzten Rechnung,
 * Rechnungsadresse und E-Mail). Ein Klick erstellt die Rechnung mit QR-Zahlteil und sendet sie von info@trick2.com.
 */
export function NewT2InvoiceDialog({ company, billing, pwSet, last, onClose, onDone }: {
  company: Company; billing: Trick2Billing; pwSet: boolean; last: Trick2Invoice | null; onClose: () => void; onDone: () => void;
}) {
  const [f, setF] = useState(() => ({
    from: nextStart(last), months: (last?.months ?? 12) as 1 | 3 | 6 | 12, licenses: String(company.license_count), price: String(company.price_per_license),
    name: last?.to_name ?? company.name, contact: last?.to_contact ?? '', street: last?.to_street ?? '', zip: last?.to_zip ?? '', city: last?.to_city ?? '',
    to: last?.sent_to ?? last?.to_email ?? '', note: ''
  }));
  const [emails, setEmails] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const ready = billingReady(billing);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { setF((o) => ({ ...o, [k]: e.target.value })); setErr(null); };

  // Rechnungsadresse und E-Mail der Firma (ohne frühere Rechnung aus der Firmenadresse und vom Admin)
  useEffect(() => {
    let live = true;
    backend.trick2BillingContact(company.id).then((c) => {
      if (!live) return;
      setEmails(c.emails);
      if (last) return;
      const a = splitAddress(c.address);
      setF((o) => ({ ...o, name: c.name || o.name, contact: o.contact || c.contact, street: o.street || [a.street, a.building].filter(Boolean).join(' '),
        zip: o.zip || a.zip, city: o.city || a.city, to: o.to || c.emails[0] || '' }));
    }).catch((e) => live && setErr((e as Error).message));
    return () => { live = false; };
  }, [company.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const lic = Number(f.licenses), price = Number(f.price.replace(',', '.'));
  const net = r2(lic * price * f.months), vat = r2(net * billing.vat_rate / 100), total = r05(net + vat);
  const list = splitRecipients(f.to);
  const more = [...new Set(emails.map((s) => s.trim().toLowerCase()).filter((s) => validMail(s) && !list.some((x) => x.toLowerCase() === s)))];

  function check(send: boolean): string | null {
    if (!Number.isInteger(lic) || lic < 1 || lic > 500) return 'Bitte 1 bis 500 Lizenzen verrechnen.';
    if (!(price >= 0 && price <= 10000)) return 'Bitte einen gültigen Preis pro Lizenz angeben.';
    if (!f.name.trim()) return 'Bitte den Namen der Firma angeben.';
    if (!f.street.trim() || !f.zip.trim() || !f.city.trim()) return 'Bitte die Rechnungsadresse vollständig angeben (Strasse, PLZ und Ort).';
    if (send || list.length) {
      if (!list.length) return 'Bitte die E-Mail-Adresse der Firma angeben.';
      if (list.length > 5) return 'Höchstens 5 Empfänger.';
      const bad = list.find((a) => !validMail(a));
      if (bad) return `«${bad}» ist keine gültige E-Mail-Adresse.`;
    }
    return null;
  }

  async function go(send: boolean, e?: FormEvent) {
    e?.preventDefault();
    const c = check(send); if (c) { setErr(c); return; }
    setErr(null); setBusy(send ? 'Wird gesendet …' : 'Wird erstellt …');
    let inv: Trick2Invoice | null = null;
    try {
      inv = await backend.createTrick2Invoice({
        company_id: company.id, from: f.from, months: f.months, licenses: lic, price,
        to: { name: f.name.trim(), contact: f.contact.trim(), street: f.street.trim(), zip: f.zip.trim(), city: f.city.trim(), email: list[0] ?? '' }
      });
      const pdf = await buildTrick2Pdf(inv, billing);
      if (send) {
        const m = t2Mail(inv, billing, f.note);
        const r = await backend.sendTrick2Invoice({ invoice_id: inv.id, to: list, subject: m.subject, text: m.text, filename: t2FileName(inv), pdf });
        toast(`Rechnung ${inv.number} über ${chf(inv.total)} an ${r.to.join(', ')} gesendet${r.bcc ? ', Kopie an ' + r.from : ''}.${r.demo ? ' (Demo: keine echte E-Mail)' : ''}`);
      } else {
        download(pdf, t2FileName(inv));
        toast(`Rechnung ${inv.number} über ${chf(inv.total)} erstellt. Das PDF wurde heruntergeladen.`);
      }
      onDone();
    } catch (x) {
      const m = (x as Error).message;
      if (inv) { toast(`Rechnung ${inv.number} ist erstellt, aber nicht gesendet: ${m} In der Liste lässt sie sich erneut senden.`, true); onDone(); }
      else setErr(m);
    } finally { setBusy(null); }
  }

  const sendable = ready && pwSet;
  return (
    <Modal title={`Lizenzrechnung an ${company.name}`} onClose={onClose} wide footer={<>
      <button type="button" className="btn" onClick={onClose} disabled={!!busy}>Abbrechen</button>
      <button type="button" className={'btn' + (sendable ? '' : ' pri')} onClick={() => void go(false)} disabled={!!busy || !ready}>Nur PDF erstellen</button>
      {sendable && <button className="btn pri" form="t2-new" disabled={!!busy}>{busy ?? 'Rechnung senden'}</button>}
    </>}>
      <form id="t2-new" className="form t2new" onSubmit={(e) => void go(true, e)}>
        {!ready && <p className="warn">Für Rechnungen mit QR-Zahlteil zuerst unter <Link to="/superadmin/rechnungen">Rechnungen</Link> die Adresse und IBAN von Trick2 erfassen.</p>}
        <div className="row2 t2per-row">
          <div className="fl"><label htmlFor="t2-f">Abo ab</label>
            <select id="t2-f" value={f.from} onChange={set('from')}>{monthOptions(f.from).map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}</select></div>
          <div className="fl"><span className="flab" id="t2-ml">Zeitraum</span>
            <div className="seg" role="radiogroup" aria-labelledby="t2-ml">
              {([1, 3, 6, 12] as const).map((m) => <button type="button" key={m} role="radio" aria-checked={f.months === m} className={f.months === m ? 'on' : ''} onClick={() => setF((o) => ({ ...o, months: m }))}>{m === 12 ? '1 Jahr' : plural(m, 'Monat', 'Monate')}</button>)}
            </div></div>
        </div>
        <div className="row2">
          <div className="fl"><label htmlFor="t2-l">Lizenzen ({company.used} genutzt)</label><input id="t2-l" type="number" min={1} max={500} value={f.licenses} onChange={set('licenses')} /></div>
          <div className="fl"><label htmlFor="t2-p">Preis pro Lizenz und Monat (Fr.)</label><input id="t2-p" inputMode="decimal" value={f.price} onChange={set('price')} /></div>
        </div>
        <div className="t2sum" aria-live="polite">
          <span>{dateCH(f.from)} bis {dateCH(periodEnd(f.from, f.months))}</span>
          <span>{plural(lic || 0, 'Lizenz', 'Lizenzen')} × {plural(f.months, 'Monat', 'Monate')} × {chf(price || 0)} = {chf(net || 0)}</span>
          {billing.vat_rate > 0 && <span>MWST {billing.vat_rate.toLocaleString('de-CH')} %: {chf(vat || 0)}</span>}
          <b>Total {chf(total || 0)}</b>
        </div>
        <h3>Rechnungsadresse</h3>
        <div className="row2">
          <div className="fl"><label htmlFor="t2-n">Firma</label><input id="t2-n" maxLength={70} value={f.name} onChange={set('name')} /></div>
          <div className="fl"><label htmlFor="t2-c">z. H. (freiwillig)</label><input id="t2-c" maxLength={70} value={f.contact} onChange={set('contact')} /></div>
        </div>
        <div className="row3">
          <div className="fl"><label htmlFor="t2-s">Strasse und Nr.</label><input id="t2-s" maxLength={70} value={f.street} onChange={set('street')} /></div>
          <div className="fl"><label htmlFor="t2-z">PLZ</label><input id="t2-z" maxLength={16} inputMode="numeric" value={f.zip} onChange={set('zip')} /></div>
          <div className="fl"><label htmlFor="t2-o">Ort</label><input id="t2-o" maxLength={35} value={f.city} onChange={set('city')} /></div>
        </div>
        <div className="fl"><label htmlFor="t2-e">E-Mail der Firma</label>
          <input id="t2-e" type="text" inputMode="email" autoComplete="off" value={f.to} onChange={set('to')} placeholder="buchhaltung@firma.ch" />
          {more.length > 0 && <span className="row wrap mailsug">{more.map((s) => <button type="button" key={s} className="btn sm" onClick={() => setF((o) => ({ ...o, to: [...splitRecipients(o.to), s].join(', ') }))}>+ {s}</button>)}</span>}
          <span className="muted small">Mehrere Adressen mit Komma trennen.</span></div>
        <div className="fl"><label htmlFor="t2-x">Persönlicher Satz in der E-Mail (freiwillig)</label>
          <input id="t2-x" maxLength={300} value={f.note} onChange={set('note')} placeholder="z. B. Danke für die 5 zusätzlichen Lizenzen." /></div>
        <p className="muted small">{sendable
          ? <>Von: <b>{billing.name} &lt;{billing.email}&gt;</b>{billing.mail_bcc ? ' · Kopie an diese Adresse' : ''}. Die Rechnung kommt als PDF mit QR-Zahlteil, zahlbar in {billing.payment_days} Tagen.</>
          : ready ? <>Direkt von {billing.email} senden: unter <Link to="/superadmin/rechnungen">Rechnungen</Link> das Passwort des Postfachs speichern. Bis dahin entsteht das PDF zum Herunterladen.</> : null}</p>
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}

/** Bestehende Rechnung (erneut) senden: direkt von info@trick2.com oder über das eigene Mail-Programm */
export function T2SendDialog({ inv, billing, pwSet, onClose, onDone }: { inv: Trick2Invoice; billing: Trick2Billing; pwSet: boolean; onClose: () => void; onDone: () => void }) {
  const first = useMemo(() => t2Mail(inv, billing), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [to, setTo] = useState(inv.sent_to ?? inv.to_email ?? '');
  const [subject, setSubject] = useState(first.subject);
  const [text, setText] = useState(first.text);
  const [pdf, setPdf] = useState<{ blob: Blob; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [asked, setAsked] = useState(false);
  const name = t2FileName(inv);
  useEffect(() => {
    let url = '';
    buildTrick2Pdf(inv, billing).then((b) => { url = URL.createObjectURL(b); setPdf({ blob: b, url }); }).catch((e) => setErr((e as Error).message));
    return () => { if (url) URL.revokeObjectURL(url); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const list = splitRecipients(to);
  function check() {
    if (!list.length) return 'Bitte eine Empfänger-Adresse angeben.';
    if (list.length > 5) return 'Höchstens 5 Empfänger.';
    const bad = list.find((a) => !validMail(a));
    if (bad) return `«${bad}» ist keine gültige E-Mail-Adresse.`;
    if (!subject.trim() || subject.length > 200) return 'Bitte einen Betreff angeben (höchstens 200 Zeichen).';
    if (!text.trim()) return 'Bitte eine Nachricht schreiben.';
    return null;
  }
  async function send(e: FormEvent) {
    e.preventDefault();
    const c = check(); if (c) { setErr(c); return; }
    if (!pdf) return;
    if (!pwSet) {
      // Eigenes Mail-Programm: PDF herunterladen, E-Mail öffnen, danach fragen, ob versendet
      download(pdf.blob, name);
      const m = document.createElement('a');
      m.href = `mailto:${list.join(',')}?subject=${encodeURIComponent(subject.trim())}&body=${encodeURIComponent(text)}`; m.click();
      toast(`Das PDF «${name}» wurde heruntergeladen. Bitte in der E-Mail anhängen.`);
      if (inv.status === 'offen') setAsked(true); else onDone();
      return;
    }
    if (pdf.blob.size > MAIL_MAX_PDF) { setErr('Das PDF ist zu gross für den Versand.'); return; }
    setErr(null); setBusy(true);
    try {
      const r = await backend.sendTrick2Invoice({ invoice_id: inv.id, to: list, subject: subject.trim(), text, filename: name, pdf: pdf.blob });
      toast(`Rechnung ${inv.number} an ${r.to.join(', ')} gesendet${r.bcc ? ', Kopie an ' + r.from : ''}.${r.demo ? ' (Demo: keine echte E-Mail)' : ''}`);
      onDone();
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  async function markSent() {
    try { await backend.setTrick2InvoiceStatus(inv.id, 'versendet'); toast(`Rechnung ${inv.number} ist als versendet markiert.`); onDone(); }
    catch (x) { toast((x as Error).message, true); }
  }
  if (asked) {
    return (
      <Modal title={`Rechnung ${inv.number}`} onClose={onDone} footer={<><button className="btn" onClick={onDone}>Noch nicht</button><button className="btn pri" onClick={() => void markSent()}>Als versendet markieren</button></>}>
        <p>Haben Sie die E-Mail an {list.join(', ')} gesendet?</p>
      </Modal>
    );
  }
  return (
    <Modal title={`Rechnung ${inv.number} senden`} onClose={onClose} wide footer={<>
      <button type="button" className="btn" onClick={onClose} disabled={busy}>Abbrechen</button>
      <button className="btn pri" form="t2-send" disabled={busy || !pdf}>{busy ? 'Wird gesendet …' : pwSet ? 'Senden' : 'Mail-Programm öffnen'}</button></>}>
      <form id="t2-send" className="form mailform" onSubmit={(e) => void send(e)}>
        {pwSet ? <p className="muted small mailfrom">Von: <b>{billing.name} &lt;{billing.email}&gt;</b>{billing.mail_bcc ? ' · Kopie an diese Adresse' : ''}</p>
          : <p className="note small">Das Passwort von {billing.email} ist nicht hinterlegt: Trick2 öffnet Ihr Mail-Programm und lädt das PDF herunter. Direkt senden: unter <Link to="/superadmin/rechnungen">Rechnungen</Link> das Passwort speichern.</p>}
        <div className="fl"><label htmlFor="t2-to">An</label><input id="t2-to" type="text" inputMode="email" autoComplete="off" value={to} onChange={(e) => { setTo(e.target.value); setErr(null); }} /></div>
        <div className="fl"><label htmlFor="t2-su">Betreff</label><input id="t2-su" maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value.replace(/[\r\n]+/g, ' '))} /></div>
        <div className="fl"><label htmlFor="t2-tx">Nachricht</label><textarea id="t2-tx" rows={10} value={text} onChange={(e) => setText(e.target.value)} /></div>
        <div className="mailatt"><Icon d="M14 3H6v18h12V7zM14 3v4h4" size={18} />
          <span><b>{name}</b><span className="muted small">{pdf ? `${Math.max(1, Math.round(pdf.blob.size / 1e3))} KB · ${chf(inv.total)}` : 'PDF wird erstellt …'}</span></span>
          {pdf && <a href={pdf.url} target="_blank" rel="noreferrer" className="small">Ansehen</a>}</div>
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}

/** Firmenprofil: Lizenzrechnungen dieser Firma und der Knopf «Lizenzrechnung senden» */
export function T2CompanyCard({ company }: { company: Company }) {
  const { billing, pwSet, err } = useT2Billing();
  const [rows, setRows] = useState<Trick2Invoice[] | null>(null);
  const [open, setOpen] = useState(false);
  const load = useCallback(() => backend.listTrick2Invoices(company.id).then(setRows).catch((e) => toast((e as Error).message, true)), [company.id]);
  useEffect(() => { void load(); }, [load]);
  const last = rows?.filter((r) => r.status !== 'storniert').sort((a, b) => b.period_to.localeCompare(a.period_to))[0] ?? null;
  const unpaid = rows?.filter(t2Unpaid) ?? [];
  return (
    <section className="card t2card" aria-label="Rechnungen von Trick2">
      <div className="sechead">
        <h2>Rechnungen von Trick2</h2>
        <button className="btn pri" onClick={() => setOpen(true)} disabled={!billing}><Icon d="M3 6h18v12H3zM3 6l9 7 9-7" size={18} />Lizenzrechnung senden</button>
      </div>
      <p className="muted small">{company.license_count} Lizenzen × {chf(company.price_per_license)} = <b>{chf(company.license_count * company.price_per_license)}</b> pro Monat.
        {' '}Die Rechnung kommt als PDF mit QR-Zahlteil{billing ? ` von ${billing.email}` : ''}.
        {last && <> Letzte Rechnung bis {dateCH(last.period_to)}.</>}
        {unpaid.length > 0 && <> Offen: <b>{chf(unpaid.reduce((s, i) => s + i.total, 0))}</b>.</>}</p>
      <ErrorBox msg={err} />
      {billing && rows && <T2Table rows={rows} billing={billing} pwSet={pwSet} onChanged={() => void load()} />}
      {open && billing && <NewT2InvoiceDialog company={company} billing={billing} pwSet={pwSet} last={last} onClose={() => setOpen(false)} onDone={() => { setOpen(false); void load(); }} />}
    </section>
  );
}
