import { useEffect, useRef, useState } from 'react';
import { useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { FileButton } from '../../components/kit';
import { ErrorBox, Spinner, Toggle, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import { BILL_MODES, validMail, validMailHost, type BillMode, type CompanySettings, type MailMode } from '../../lib/data';
import type { ModuleKey } from '../../lib/types';
import { prepareLogo } from '../../lib/files';
import { loadLogo, logoDpi } from '../../lib/logo';
import { useRows } from '../../lib/hooks';
import { qrTargetUrl, readQrUrl } from '../../lib/qrlink';
import { FlatRatesCard } from './FlatRates';
import { MailSettingsCard, type MailForm } from './MailSettings';

const num = (s: string) => Number(String(s).replace(',', '.'));
/** Schweizer MWST-Sätze ab 2024 */
const VAT_PRESETS: [number, string][] = [[8.1, 'Normalsatz'], [2.6, 'reduziert'], [3.8, 'Beherbergung'], [0, 'nicht pflichtig']];

/** Firmeneinstellungen (nur Admin): Firmenlogo, Rapport & Rechnung, Pauschalen, Ansätze, Mehrwertsteuer, Angaben für Rechnungen, E-Mail-Versand, Arbeitszeit.
 *  Ein Bereich erscheint nur, wenn die Firma ein Modul hat, das ihn braucht (die Module schaltet der Superadmin frei). */
export default function Settings() {
  const me = useMe();
  const booked = (...k: ModuleKey[]) => k.some((m) => !!me.company?.modules.includes(m));
  const show = {
    report: booked('einsatzplanung'),
    rates: booked('einsatzplanung', 'buchhaltung'),
    vat: booked('buchhaltung', 'einsatzplanung', 'vertraege'),
    invoice: booked('buchhaltung', 'einsatzplanung', 'vertraege', 'anfragen'),
    mail: booked('buchhaltung', 'anfragen', 'einsatzplanung'),
    work: booked('zeiterfassung', 'buchhaltung', 'cockpit'),
    // Weiterleitung für QR-Codes, die Trick2 öffnen (0047_qr_fallen.sql)
    qr: booked('monitoring', 'rundgaenge', 'schluessel', 'zaehler')
  };
  const anyForm = Object.values(show).some(Boolean);
  const { rows, err, reload } = useRows<CompanySettings>('company_settings');
  const cur = rows?.[0];
  const [f, setF] = useState<Record<string, string> | null>(null);
  const [inv, setInv] = useState(true);
  const [mode, setMode] = useState<BillMode>('pauschal');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  // E-Mail-Versand: Passwort nur schreiben (pw), gespeichert ja/nein (pwSet), beim Speichern entfernen (pwDrop)
  const [mailMode, setMailMode] = useState<MailMode>('programm');
  const [mailBcc, setMailBcc] = useState(true);
  const [pw, setPw] = useState('');
  const [pwSet, setPwSet] = useState<boolean | null>(null);
  const [pwDrop, setPwDrop] = useState(false);
  const [testing, setTesting] = useState(false);
  const [mailErr, setMailErr] = useState<string | null>(null);
  useEffect(() => { backend.mailPasswordSet().then(setPwSet, () => setPwSet(false)); }, []);
  const filled = useRef(false);
  useEffect(() => {
    // Nur beim ersten Laden füllen: ein neues Logo lädt die Einstellungen neu, ohne Eingaben zu überschreiben
    if (!rows || filled.current) return;
    filled.current = true;
    const c = rows[0];
    setInv(c?.report_invoice ?? true);
    setMode(c?.bill_mode ?? 'pauschal');
    setMailMode(c?.mail_mode ?? 'programm');
    setMailBcc(c?.mail_bcc ?? true);
    setF({
      mail_from: c?.mail_from ?? '', mail_name: c?.mail_name ?? '', smtp_host: c?.smtp_host ?? '', smtp_port: String(c?.smtp_port ?? 465), smtp_user: c?.smtp_user ?? '',
      hourly_rate: String(c?.hourly_rate ?? 120), travel_fee: String(c?.travel_fee ?? 0), vat_rate: String(c?.vat_rate ?? 8.1), payment_days: String(c?.payment_days ?? 30),
      weekly_hours: String(c?.weekly_hours ?? 42), central_email: c?.central_email ?? '', iban: c?.iban ?? '', vat_no: c?.vat_no ?? '', email: c?.email ?? '', phone: c?.phone ?? '', website: c?.website ?? '', qr_url: c?.qr_url ?? '', invoice_text: c?.invoice_text ?? ''
    });
  }, [rows]);
  const set = (k: string) => (e: { target: { value: string } }) => setF((o) => ({ ...o!, [k]: e.target.value }));

  /** Angaben zum E-Mail-Versand prüfen (wie in 0011_mailversand.sql) */
  function mailCheck(): string | null {
    if (!f) return null;
    const from = f.mail_from.trim(), host = f.smtp_host.trim();
    if (from && !validMail(from)) return 'Bitte die Absender-E-Mail prüfen.';
    if (f.mail_name.trim().length > 80 || /[<>"]/.test(f.mail_name)) return 'Der Absendername darf höchstens 80 Zeichen und keine Zeichen < > " enthalten.';
    if (host && !validMailHost(host)) return 'Bitte den Postausgangsserver prüfen (nur der Name, z. B. asmtp.mail.hostpoint.ch, ohne Port).';
    if (f.smtp_user.length > 200) return 'Der Benutzername ist zu lang.';
    if (pw.length > 200) return 'Das Passwort ist zu lang (höchstens 200 Zeichen).';
    if (mailMode !== 'smtp') return null;
    if (!validMail(from || f.email.trim())) return 'Für den Versand aus Trick2 bitte die Absender-E-Mail angeben.';
    if (!host) return 'Für den Versand aus Trick2 bitte den Postausgangsserver (SMTP) angeben.';
    if ((!pwSet || pwDrop) && !pw) return 'Für den Versand aus Trick2 bitte das Passwort des Postfachs eingeben.';
    return null;
  }
  async function save(): Promise<boolean> {
    if (!f) return false;
    setMsg(null); setMailErr(null);
    const nums = ['hourly_rate', 'travel_fee', 'vat_rate', 'payment_days', 'weekly_hours'].map((k) => [k, num(f[k])] as const);
    if (nums.some(([, v]) => !Number.isFinite(v) || v < 0)) { setMsg('Bitte die Zahlen prüfen.'); return false; }
    if (num(f.weekly_hours) > 80) { setMsg('Höchstens 80 Stunden pro Woche.'); return false; }
    if (num(f.vat_rate) > 30) { setMsg('Der MWST-Satz liegt zwischen 0 und 30 %.'); return false; }
    if (f.central_email.trim() && !validMail(f.central_email)) { setMsg('Bitte die E-Mail der Zentrale prüfen.'); return false; }
    const qr = readQrUrl(f.qr_url ?? '');
    if (show.qr && 'error' in qr) { setMsg(`Weiterleitung für QR-Codes: ${qr.error}`); return false; }
    const me2 = show.mail ? mailCheck() : null; if (me2) { setMailErr(me2); setMsg('Bitte die Angaben zum E-Mail-Versand prüfen (siehe oben).'); return false; }
    setBusy(true);
    try {
      const mailRow = { mail_mode: mailMode, mail_bcc: mailBcc, smtp_port: Number(f.smtp_port) === 587 ? 587 : 465, smtp_host: f.smtp_host.trim().toLowerCase() || null, ...Object.fromEntries(['mail_from', 'mail_name', 'smtp_user'].map((k) => [k, f[k].trim() || null])) };
      const row = { ...Object.fromEntries(nums), report_invoice: inv, bill_mode: mode, ...mailRow, central_email: f.central_email.trim().toLowerCase() || null, ...Object.fromEntries(['iban', 'vat_no', 'email', 'phone', 'website', 'invoice_text'].map((k) => [k, f[k].trim() || null])),
        ...(show.qr && 'url' in qr ? { qr_url: qr.url } : {}) };
      if (cur) await backend.update('company_settings', cur.id, row); else await backend.insert('company_settings', row);
      // Passwort des Postfachs: verschlüsselt speichern oder entfernen (nie zurücklesbar)
      if (pwDrop) { setPwSet(await backend.setMailPassword('')); setPwDrop(false); }
      else if (pw) { setPwSet(await backend.setMailPassword(pw)); setPw(''); }
      toast('Einstellungen gespeichert.'); void reload();
      return true;
    } catch (e) { setMsg((e as Error).message); return false; } finally { setBusy(false); }
  }
  /** Einstellungen speichern, dann eine Test-E-Mail an die Absenderadresse */
  async function testMail() {
    if (!(await save())) return;
    setTesting(true); setMailErr(null);
    try {
      const r = await backend.testMail();
      toast(`Test-E-Mail an ${r.from} gesendet. Bitte im Posteingang prüfen.${r.demo ? ' (Demo: keine echte E-Mail)' : ''}`);
    } catch (e) { setMailErr((e as Error).message); } finally { setTesting(false); }
  }

  return (
    <AppShell title="Einstellungen" back="/">
      <ErrorBox msg={err} />
      {!f ? <Spinner /> : (
        <form className="settings" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <LogoCard cur={cur} reload={reload} />
          {show.report && <section className="card">
            <h2>Rapport und Rechnung nach dem Einsatz</h2>
            <p className="muted">Wenn ein Einsatz erledigt ist, legt Trick2 den Rapport als PDF beim Kunden unter «Dokumente» ab (mit Strasse und Datum). Hier bestimmen Sie, ob dazu automatisch ein Rechnungsentwurf entsteht.</p>
            <div className="setrow">
              <span><b>Standard: Rapport mit Rechnung</b><span className="muted small">{inv ? `Neue Aufträge erzeugen nach «Erledigt» einen Rechnungsentwurf ${mode === 'pauschal' ? 'mit der gewählten Pauschale' : 'mit Arbeitszeit, Anfahrt und Material'}.` : 'Neue Aufträge legen nur den Rapport ab, ohne Rechnung.'} Pro Auftrag änderbar.</span></span>
              <Toggle on={inv} onChange={setInv} label="Standard: Rapport mit Rechnung" />
            </div>
            <div className="fl"><span className="flab" id="s-bm">Standard-Abrechnung nach dem Einsatz</span>
              <div className="seg" role="radiogroup" aria-labelledby="s-bm">
                {BILL_MODES.map(([k, l]) => <button type="button" key={k} role="radio" aria-checked={mode === k} className={mode === k ? 'on' : ''} onClick={() => setMode(k)}>{k === 'stunden' ? 'Stundensatz und Anfahrt' : l}</button>)}
              </div>
              <span className="muted small">{mode === 'pauschal' ? 'Beim Abschliessen übernehmen die Mitarbeitenden mit einem Klick eine Pauschale aus der Liste unten.' : 'Die Rechnung rechnet Arbeitszeit mal Stundenansatz, dazu Anfahrt und Material.'} Pro Auftrag und beim Abschliessen jederzeit umschaltbar.</span>
            </div>
            <div className="row2">
              <div className="fl"><label htmlFor="s-h">Stundenansatz (Fr.)</label><input id="s-h" inputMode="decimal" value={f.hourly_rate} onChange={set('hourly_rate')} /></div>
              <div className="fl"><label htmlFor="s-t">Anfahrtspauschale (Fr.)</label><input id="s-t" inputMode="decimal" value={f.travel_fee} onChange={set('travel_fee')} /><span className="muted small">0 = keine</span></div>
            </div>
            <div className="fl"><label htmlFor="s-ze">E-Mail der Zentrale</label><input id="s-ze" type="email" maxLength={200} value={f.central_email} onChange={set('central_email')} placeholder="z. B. zentrale@firma.ch" />
              <span className="muted small">Beim Abschliessen eines Auftrags kann man freiwillig «Meldung an …» wählen, auch an die Zentrale. Die E-Mail geht über das Postfach unter «E-Mail-Versand» (Direkt aus Trick2). Leer = Zentrale nicht wählbar.</span></div>
          </section>}
          {show.rates && <FlatRatesCard />}
          {show.vat && <section className="card" aria-label="Mehrwertsteuer">
            <h2>Mehrwertsteuer</h2>
            <p className="muted small">Gilt für neue Rechnungen und Offerten und für Rechnungen aus Rapporten. Auf jedem Beleg einzeln änderbar.</p>
            <div className="dr-chips" role="group" aria-label="MWST-Satz wählen">
              {VAT_PRESETS.map(([v, l]) => (
                <button type="button" key={v} className={num(f.vat_rate) === v ? 'on' : ''} aria-pressed={num(f.vat_rate) === v} onClick={() => setF((o) => ({ ...o!, vat_rate: String(v) }))}>{v.toLocaleString('de-CH')} % {l}</button>
              ))}
            </div>
            <div className="row2 mt">
              <div className="fl"><label htmlFor="s-v">MWST-Satz (%)</label><input id="s-v" inputMode="decimal" value={f.vat_rate} onChange={set('vat_rate')} /><span className="muted small">0 = nicht MWST-pflichtig (keine MWST auf Belegen)</span></div>
              <div className="fl"><label htmlFor="s-u">MWST-Nummer</label><input id="s-u" value={f.vat_no} onChange={set('vat_no')} placeholder="CHE-123.456.789 MWST" /></div>
            </div>
          </section>}
          {show.invoice && <section className="card">
            <h2>Angaben auf Rechnungen</h2>
            <p className="muted small">{me.company?.name}{me.company?.address ? ` · ${me.company.address}` : ''}</p>
            <div className="fl"><label htmlFor="s-i">IBAN (für QR-Rechnung)</label><input id="s-i" value={f.iban} onChange={set('iban')} placeholder="CH.. .... .... .... .... ." /></div>
            <div className="row3">
              <div className="fl"><label htmlFor="s-e">E-Mail</label><input id="s-e" type="email" value={f.email} onChange={set('email')} /></div>
              <div className="fl"><label htmlFor="s-p">Telefon</label><input id="s-p" type="tel" value={f.phone} onChange={set('phone')} /></div>
              <div className="fl"><label htmlFor="s-w">Website</label><input id="s-w" value={f.website} onChange={set('website')} /></div>
            </div>
            <div className="row2">
              <div className="fl"><label htmlFor="s-d">Zahlungsfrist (Tage)</label><input id="s-d" inputMode="numeric" value={f.payment_days} onChange={set('payment_days')} /></div>
              <div className="fl"><label htmlFor="s-x">Schlusstext</label><input id="s-x" value={f.invoice_text} onChange={set('invoice_text')} placeholder="Vielen Dank für Ihren Auftrag." /></div>
            </div>
          </section>}
          {show.mail && <MailSettingsCard f={f as unknown as MailForm} set={(k, v) => setF((o) => ({ ...o!, [k]: v }))} email={f.email} company={me.company?.name ?? ''}
            mode={mailMode} setMode={setMailMode} bcc={mailBcc} setBcc={setMailBcc} pw={pw} setPw={setPw} pwSet={pwSet} pwDrop={pwDrop} setPwDrop={setPwDrop}
            testing={testing || busy} err={mailErr} onTest={() => void testMail()} />}
          {show.qr && <section className="card" aria-label="QR-Codes">
            <h2>QR-Codes</h2>
            <p className="muted small">Die QR-Codes auf Fallen, Kontrollpunkten, Schlüsseln und Messstellen öffnen die Angaben in Trick2, aber nur für Mitarbeitende Ihrer Firma mit Berechtigung. Alle anderen werden auf diese Website weitergeleitet.</p>
            <div className="fl"><label htmlFor="s-qr">Weiterleitung für QR-Codes</label>
              <input id="s-qr" type="text" inputMode="url" autoCapitalize="off" spellCheck={false} maxLength={300} value={f.qr_url} onChange={set('qr_url')} placeholder={qrTargetUrl({ website: f.website }) ?? 'https://www.ihre-firma.ch'} />
              <span className="muted small">{(() => {
                const t = readQrUrl(f.qr_url), web = qrTargetUrl({ website: f.website });
                if ('error' in t) return t.error;
                if (t.url) return `Wer keinen Zugriff hat, landet auf ${t.url}.`;
                return web ? `Leer = Ihre Website (${web}).` : 'Leer = keine Weiterleitung: Wer keinen Zugriff hat, sieht nur den Namen Ihrer Firma.';
              })()}</span></div>
          </section>}
          {show.work && <section className="card">
            <h2>Arbeitszeit</h2>
            <div className="fl narrow"><label htmlFor="s-a">Sollzeit pro Woche (Stunden, Mo–Fr)</label><input id="s-a" inputMode="decimal" value={f.weekly_hours} onChange={set('weekly_hours')} /></div>
          </section>}
          <ErrorBox msg={msg} />
          {anyForm && <div><button className="btn pri" disabled={busy}>{busy ? 'Wird gespeichert …' : 'Einstellungen speichern'}</button></div>}
        </form>
      )}
    </AppShell>
  );
}

/** Firmenlogo: wird sofort gespeichert und erscheint auf Rechnungen, Offerten, Zahlungserinnerungen und Rapporten */
function LogoCard({ cur, reload }: { cur: CompanySettings | undefined; reload: () => Promise<unknown> | void }) {
  const path = cur?.logo_path ?? null;
  const [url, setUrl] = useState<string | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setUrl(null); setSize(null);
    if (path) backend.fileUrl(path).then((u) => live && setUrl(u)).catch(() => live && setErr('Das Logo konnte nicht geladen werden.'));
    // Schärfe nach dem Wegschneiden des Randes beurteilen: so wie das Logo im PDF erscheint
    if (path) void loadLogo(path).then((l) => live && setSize(l?.src ?? null));
    return () => { live = false; };
  }, [path]);

  async function put(next: string | null) {
    if (cur) await backend.update('company_settings', cur.id, { logo_path: next });
    else await backend.insert('company_settings', { logo_path: next });
  }
  async function upload(file: File) {
    setBusy(true); setErr(null);
    let fresh: string | null = null;
    try {
      const p = await prepareLogo(file);
      fresh = await backend.upload(p.blob, p.name);
      await put(fresh);
      if (path) await backend.removeFile(path).catch(() => undefined);
      toast('Logo gespeichert. Es erscheint ab sofort auf Rechnungen, Offerten und Rapporten.');
      await reload();
    } catch (e) {
      if (fresh) await backend.removeFile(fresh).catch(() => undefined);
      setErr((e as Error).message);
    } finally { setBusy(false); }
  }
  async function remove() {
    if (!path) return;
    setBusy(true); setErr(null);
    try {
      await put(null);
      await backend.removeFile(path).catch(() => undefined);
      toast('Logo entfernt. Neue PDFs entstehen ohne Logo.');
      await reload();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <section className="card" aria-label="Firmenlogo">
      <h2>Firmenlogo</h2>
      <p className="muted">Erscheint automatisch auf Rechnungen, Offerten, Zahlungserinnerungen und Rapporten. Am besten als PNG mit transparentem Hintergrund, JPG oder SVG geht auch.</p>
      <div className="logoset">
        <div className={'logobox' + (path ? '' : ' none')}>
          {path ? (url ? <img src={url} alt="Firmenlogo" /> : <Spinner />) : <span className="muted small">Noch kein Logo</span>}
        </div>
        <div className="row wrap">
          <FileButton accept="image/png,image/jpeg,image/webp,image/svg+xml" onFile={(file) => void upload(file)} disabled={busy} className={'btn' + (path ? '' : ' pri')}>
            {busy ? 'Wird gespeichert …' : path ? 'Anderes Logo wählen' : 'Logo hochladen'}
          </FileButton>
          {path && <button type="button" className="btn" onClick={() => void remove()} disabled={busy}>Entfernen</button>}
        </div>
      </div>
      {path && size && size.w > 0 && logoDpi(size.w, size.h) < 200 && (
        <p className="warn small lowres">Das Logo hat ohne Rand nur {size.w} × {size.h} Pixel und wirkt im PDF eher unscharf. Für ein gestochen scharfes Logo eine grössere Datei (mindestens 1000 Pixel breit) oder SVG hochladen.</p>
      )}
      <p className="muted small">Auf allen PDFs gleich gross: höchstens 62 × 24 mm oben links, weisser Rand wird automatisch weggeschnitten.</p>
      <ErrorBox msg={err} />
    </section>
  );
}
