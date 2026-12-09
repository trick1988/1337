import { useCallback, useEffect, useState } from 'react';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { SearchBox } from '../../components/kit';
import { ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import { validMail, validMailHost } from '../../lib/data';
import { chf } from '../../lib/format';
import type { Company, Trick2Billing, Trick2Invoice } from '../../lib/types';
import { cleanIban, formatIban, validIban } from '../../modules/buchhaltung/invoice';
import { NewT2InvoiceDialog, T2Table, billingReady, t2Overdue, t2Unpaid, useT2Billing } from './Trick2Invoices';

type Filter = 'alle' | 'unbezahlt' | 'bezahlt' | 'storniert';
const FILTERS: [Filter, string][] = [['alle', 'Alle'], ['unbezahlt', 'Unbezahlt'], ['bezahlt', 'Bezahlt'], ['storniert', 'Storniert']];

/** Superadmin: alle Lizenzrechnungen von Trick2 an die Firmen, Angaben von Trick2 und Versand von info@trick2.com */
export default function Billing() {
  const { billing, pwSet, err, reload } = useT2Billing();
  const [rows, setRows] = useState<Trick2Invoice[] | null>(null);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [filter, setFilter] = useState<Filter>('alle');
  const [q, setQ] = useState('');
  const [pick, setPick] = useState(false);
  const [co, setCo] = useState<Company | null>(null);
  const load = useCallback(() => backend.listTrick2Invoices().then(setRows).catch((e) => toast((e as Error).message, true)), []);
  useEffect(() => { void load(); backend.listCompanies().then(setCompanies).catch(() => undefined); }, [load]);

  const year = String(new Date().getFullYear());
  const unpaid = rows?.filter(t2Unpaid) ?? [];
  const overdue = unpaid.filter(t2Overdue);
  const paidYear = rows?.filter((i) => i.status === 'bezahlt' && (i.paid_at ?? i.date).startsWith(year)) ?? [];
  const sum = (l: Trick2Invoice[]) => l.reduce((s, i) => s + i.total, 0);
  const needle = q.trim().toLowerCase();
  const shown = (rows ?? []).filter((i) => (filter === 'alle' || (filter === 'unbezahlt' ? t2Unpaid(i) : i.status === filter))
    && (!needle || `${i.number} ${i.to_name} ${i.to_city}`.toLowerCase().includes(needle)));
  const last = (cid: string) => rows?.filter((r) => r.company_id === cid && r.status !== 'storniert').sort((a, b) => b.period_to.localeCompare(a.period_to))[0] ?? null;

  return (
    <AppShell title="Rechnungen" full actions={<button className="btn pri" onClick={() => setPick(true)} disabled={!billing}><Icon name="plus" size={18} /><span className="hide-s">Lizenzrechnung</span></button>}>
      <ErrorBox msg={err} />
      {(!rows || !billing) && !err && <Spinner />}
      {rows && billing && (
        <div className="settings">
          <div className="kpis">
            <div className="kpi"><span>Unbezahlt ({unpaid.length})</span><b>{chf(sum(unpaid))}</b></div>
            <div className="kpi"><span>Überfällig ({overdue.length})</span><b className={overdue.length ? 'amber' : ''}>{chf(sum(overdue))}</b></div>
            <div className="kpi"><span>Bezahlt {year}</span><b>{chf(sum(paidYear))}</b></div>
            <div className="kpi"><span>Rechnungen {year}</span><b>{rows.filter((i) => i.date.startsWith(year) && i.status !== 'storniert').length}</b></div>
          </div>
          {!billingReady(billing) && <p className="warn">Bevor die erste Rechnung entsteht: unten die Adresse und IBAN von Trick2 erfassen. Sie stehen auf jeder Rechnung und im QR-Zahlteil.</p>}
          <section className="card">
            <div className="sechead"><h2>Lizenzrechnungen</h2>
              <div className="seg" role="radiogroup" aria-label="Rechnungen filtern">
                {FILTERS.map(([k, l]) => <button type="button" key={k} role="radio" aria-checked={filter === k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>{l}</button>)}
              </div></div>
            {rows.length > 6 && <SearchBox id="t2-q" value={q} onChange={setQ} placeholder="Nummer, Firma oder Ort suchen" />}
            <T2Table rows={shown} billing={billing} pwSet={pwSet} showCompany onChanged={() => void load()} />
            <p className="muted small">Neue Rechnung: im Profil der Firma «Lizenzrechnung senden» oder oben «Lizenzrechnung». Zahlungen tragen Sie hier über den Status ein.</p>
          </section>
          <BillingForm billing={billing} pwSet={pwSet} onSaved={() => void reload()} />
        </div>
      )}
      {pick && <PickCompany companies={companies} onClose={() => setPick(false)} onPick={(c) => { setPick(false); setCo(c); }} />}
      {co && billing && <NewT2InvoiceDialog company={co} billing={billing} pwSet={pwSet} last={last(co.id)} onClose={() => setCo(null)} onDone={() => { setCo(null); void load(); }} />}
    </AppShell>
  );
}

function PickCompany({ companies, onClose, onPick }: { companies: Company[]; onClose: () => void; onPick: (c: Company) => void }) {
  const list = [...companies].sort((a, b) => a.name.localeCompare(b.name));
  const [id, setId] = useState(list[0]?.id ?? '');
  const c = list.find((x) => x.id === id);
  return (
    <Modal title="Lizenzrechnung an …" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" disabled={!c} onClick={() => c && onPick(c)}>Weiter</button></>}>
      <div className="fl"><label htmlFor="t2-co">Firma</label>
        <select id="t2-co" value={id} onChange={(e) => setId(e.target.value)}>{list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
      {c && <p className="muted small">{c.license_count} Lizenzen × {chf(c.price_per_license)} = {chf(c.license_count * c.price_per_license)} pro Monat</p>}
    </Modal>
  );
}

/** Angaben von Trick2 auf der Rechnung und Postfach info@trick2.com (Passwort nur schreiben, nie anzeigen) */
function BillingForm({ billing, pwSet, onSaved }: { billing: Trick2Billing; pwSet: boolean; onSaved: () => void }) {
  const str = (b: Trick2Billing) => ({ ...b, iban: b.iban ? formatIban(b.iban) : '', vat_rate: String(b.vat_rate), payment_days: String(b.payment_days), smtp_port: String(b.smtp_port) });
  const [f, setF] = useState(() => str(billing));
  const [pw, setPw] = useState('');
  const [change, setChange] = useState(false);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { setF((o) => ({ ...o, [k]: e.target.value })); setErr(null); };
  const num = (s: string) => Number(String(s).replace(',', '.'));

  function check(): string | null {
    if (!f.name.trim()) return 'Bitte den Namen angeben (z. B. Trick2).';
    if (f.iban.trim() && !validIban(f.iban)) return 'Die IBAN ist ungültig. Bitte prüfen (CH oder LI, 21 Zeichen).';
    if (!validMail(f.email)) return 'Bitte eine gültige E-Mail-Adresse angeben.';
    const v = num(f.vat_rate), d = num(f.payment_days);
    if (!(v >= 0 && v <= 30)) return 'Der MWST-Satz liegt zwischen 0 und 30 %.';
    if (!Number.isInteger(d) || d < 0 || d > 120) return 'Die Zahlungsfrist liegt zwischen 0 und 120 Tagen.';
    if (!validMailHost(f.smtp_host)) return 'Bitte den Postausgangsserver prüfen (z. B. asmtp.mail.hostpoint.ch).';
    if (!f.smtp_user.trim()) return 'Bitte den Benutzernamen des Postfachs angeben (meist die E-Mail-Adresse).';
    if (pw.length > 200 || /[\r\n]/.test(pw)) return 'Das Passwort ist zu lang.';
    return null;
  }
  async function save(): Promise<boolean> {
    const c = check(); if (c) { setErr(c); return false; }
    setBusy(true); setErr(null);
    try {
      await backend.saveTrick2Billing({
        name: f.name.trim(), street: f.street.trim(), zip: f.zip.trim(), city: f.city.trim(), email: f.email.trim(), phone: f.phone.trim(), website: f.website.trim(),
        iban: cleanIban(f.iban), vat_no: f.vat_no.trim(), vat_rate: num(f.vat_rate), payment_days: num(f.payment_days),
        smtp_host: f.smtp_host.trim(), smtp_port: Number(f.smtp_port) === 587 ? 587 : 465, smtp_user: f.smtp_user.trim(), mail_bcc: f.mail_bcc
      });
      if (pw) { await backend.setTrick2MailPassword(pw); setPw(''); setChange(false); }
      onSaved();
      return true;
    } catch (e) { setErr((e as Error).message); return false; } finally { setBusy(false); }
  }
  async function drop() {
    try { await backend.setTrick2MailPassword(''); toast('Passwort entfernt. Rechnungen entstehen jetzt als PDF zum Herunterladen.'); onSaved(); }
    catch (e) { setErr((e as Error).message); }
  }
  async function test() {
    if (!(await save())) return;
    setTesting(true);
    try { const r = await backend.testTrick2Mail(); toast(`Test-E-Mail an ${r.from} gesendet. Bitte im Posteingang prüfen.${r.demo ? ' (Demo: keine echte E-Mail)' : ''}`); }
    catch (e) { setErr((e as Error).message); } finally { setTesting(false); }
  }

  return (
    <form className="settings" onSubmit={(e) => { e.preventDefault(); void save().then((ok) => ok && toast('Gespeichert.')); }}>
      <section className="card" aria-label="Angaben von Trick2">
        <h2>Angaben von Trick2 auf der Rechnung</h2>
        <p className="muted small">Absender, Zahlungsempfänger im QR-Zahlteil und Fusszeile der E-Mail.</p>
        <div className="row2">
          <div className="fl"><label htmlFor="tb-n">Name</label><input id="tb-n" maxLength={70} value={f.name} onChange={set('name')} /></div>
          <div className="fl"><label htmlFor="tb-s">Strasse und Nr.</label><input id="tb-s" maxLength={70} value={f.street} onChange={set('street')} /></div>
        </div>
        <div className="row2">
          <div className="row2 tight">
            <div className="fl"><label htmlFor="tb-z">PLZ</label><input id="tb-z" maxLength={16} inputMode="numeric" value={f.zip} onChange={set('zip')} /></div>
            <div className="fl"><label htmlFor="tb-o">Ort</label><input id="tb-o" maxLength={35} value={f.city} onChange={set('city')} /></div>
          </div>
          <div className="fl"><label htmlFor="tb-i">IBAN (für den QR-Zahlteil)</label><input id="tb-i" value={f.iban} onChange={set('iban')} placeholder="CH.. .... .... .... .... ." autoCapitalize="characters" spellCheck={false} /></div>
        </div>
        <div className="row3">
          <div className="fl"><label htmlFor="tb-e">E-Mail (Absender)</label><input id="tb-e" type="email" value={f.email} onChange={set('email')} /></div>
          <div className="fl"><label htmlFor="tb-p">Telefon</label><input id="tb-p" type="tel" maxLength={40} value={f.phone} onChange={set('phone')} /></div>
          <div className="fl"><label htmlFor="tb-w">Website</label><input id="tb-w" maxLength={100} value={f.website} onChange={set('website')} /></div>
        </div>
        <div className="row3">
          <div className="fl"><label htmlFor="tb-v">MWST-Satz (%)</label><input id="tb-v" inputMode="decimal" value={f.vat_rate} onChange={set('vat_rate')} /><span className="muted small">0 = nicht MWST-pflichtig</span></div>
          <div className="fl"><label htmlFor="tb-u">MWST-Nummer</label><input id="tb-u" maxLength={40} value={f.vat_no} onChange={set('vat_no')} placeholder="CHE-123.456.789 MWST" /></div>
          <div className="fl"><label htmlFor="tb-d">Zahlungsfrist (Tage)</label><input id="tb-d" inputMode="numeric" value={f.payment_days} onChange={set('payment_days')} /></div>
        </div>
      </section>
      <section className="card mailset" aria-label="Versand von info@trick2.com">
        <h2>Versand von {f.email || 'info@trick2.com'}</h2>
        <p className="muted small">Trick2 sendet die Rechnungen direkt über dieses Postfach. Ohne Passwort entsteht das PDF zum Herunterladen.</p>
        <div className="row3">
          <div className="fl"><label htmlFor="tb-h">Postausgangsserver (SMTP)</label><input id="tb-h" value={f.smtp_host} autoCapitalize="off" spellCheck={false} onChange={set('smtp_host')} /></div>
          <div className="fl"><label htmlFor="tb-po">Port</label>
            <select id="tb-po" value={f.smtp_port} onChange={set('smtp_port')}><option value="465">465 (SSL)</option><option value="587">587 (STARTTLS)</option></select></div>
          <div className="fl"><label htmlFor="tb-us">Benutzername</label><input id="tb-us" value={f.smtp_user} autoCapitalize="off" spellCheck={false} autoComplete="off" onChange={set('smtp_user')} /></div>
        </div>
        <div className="fl"><label htmlFor="tb-pw">Passwort des Postfachs</label>
          {pwSet && !change ? (
            <div className="pwrow"><span className="pwstate"><Icon d="M5 12l5 5L20 7" size={16} />Passwort gespeichert</span>
              <button type="button" className="btn sm" onClick={() => setChange(true)}>Ändern</button>
              <button type="button" className="btn sm" onClick={() => void drop()}>Entfernen</button></div>
          ) : (
            <div className="pwrow"><input id="tb-pw" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder={pwSet ? 'Neues Passwort' : 'Passwort'} />
              {change && <button type="button" className="btn sm" onClick={() => { setChange(false); setPw(''); }}>Abbrechen</button>}</div>
          )}
          <span className="muted small">Wird verschlüsselt gespeichert und nie mehr angezeigt.</span></div>
        <label className="row"><input type="checkbox" checked={f.mail_bcc} onChange={(e) => setF((o) => ({ ...o, mail_bcc: e.target.checked }))} />Kopie jeder Rechnung an {f.email || 'die Absenderadresse'} (für die Ablage)</label>
        <div className="row wrap">
          <button type="button" className="btn" onClick={() => void test()} disabled={busy || testing || (!pwSet && !pw)}>{testing ? 'Wird gesendet …' : 'Speichern und Test-E-Mail senden'}</button>
        </div>
      </section>
      <ErrorBox msg={err} />
      <div><button className="btn pri" disabled={busy}>{busy ? 'Wird gespeichert …' : 'Angaben speichern'}</button></div>
    </form>
  );
}
