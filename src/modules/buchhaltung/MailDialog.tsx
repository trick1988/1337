import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import { ErrorBox, Modal, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import { validMail, type CompanySettings, type Customer, type Invoice, type MailKind, type MailLog } from '../../lib/data';
import { dateCH } from '../../lib/format';
import { DUN_LABEL } from './dunning';
import { mailDefaults, mailFileName, splitRecipients, type MailDunning } from './mail';

export const MAIL_ICON = 'M3 6h18v12H3zM3 6l9 7 9-7';
const LABEL: Record<MailKind, string> = { rechnung: 'Rechnung', offerte: 'Offerte', erinnerung: 'Zahlungserinnerung' };
const kb = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
const when = (iso: string) => `${dateCH(iso)} ${new Date(iso).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' })}`;

/**
 * Beleg per E-Mail: Empfänger, Betreff und Text (Vorschlag, frei änderbar), PDF als Anhang.
 * «smtp»: Trick2 sendet direkt über das Postfach der Firma (Absender aus den Einstellungen).
 * «programm»: Trick2 öffnet das eigene Mail-Programm (bzw. «Teilen» auf dem Handy), das PDF wird heruntergeladen.
 */
export function MailDialog({ kind, inv, total, customer, suggest, settings, company, log, isAdmin, makePdf, onClose, onSent, dunning }: {
  kind: MailKind; inv: Invoice; total: number; customer: Customer | null; suggest: string[]; settings: CompanySettings | null; company: string;
  log: MailLog[]; isAdmin: boolean; makePdf: () => Promise<Blob>; onClose: () => void;
  /** Gesendet (oder dem eigenen Mail-Programm übergeben); markSent: Entwurf als versendet markieren */
  onSent: (markSent: boolean) => void;
  /** Erinnerung oder Mahnung: Stufe, Frist, Gebühren und Teilzahlungen für Betreff, Text und Dateinamen */
  dunning?: MailDunning | null;
}) {
  const smtp = settings?.mail_mode === 'smtp';
  const from = (settings?.mail_from || settings?.email || '').trim();
  const fromName = (settings?.mail_name || company).trim();
  const first = useMemo(() => mailDefaults({ kind, inv, total, customer, settings, company, dunning }), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [to, setTo] = useState(customer?.email?.trim() ?? '');
  const [subject, setSubject] = useState(first.subject);
  const [text, setText] = useState(first.text);
  const [pdf, setPdf] = useState<{ blob: Blob; url: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [asked, setAsked] = useState(false);
  const fileName = mailFileName(kind, inv.number, dunning?.level ?? 1);
  const label = kind === 'erinnerung' && dunning ? DUN_LABEL[dunning.level] : LABEL[kind];
  // «Als versendet markieren» nur bei Entwürfen (eine Erinnerung ändert den Status nicht)
  const canMark = kind !== 'erinnerung' && inv.status === 'entwurf';

  // PDF gleich erstellen: so ist der Anhang bereit und lässt sich vorher ansehen
  useEffect(() => {
    let url = '';
    makePdf().then((blob) => { url = URL.createObjectURL(blob); setPdf({ blob, url }); }).catch((e) => setErr((e as Error).message));
    return () => { if (url) URL.revokeObjectURL(url); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const list = splitRecipients(to);
  const more = [...new Set(suggest.map((s) => s.trim().toLowerCase()).filter((s) => validMail(s) && !list.some((x) => x.toLowerCase() === s)))];
  function check(): string | null {
    if (!list.length) return 'Bitte eine Empfänger-Adresse angeben.';
    if (list.length > 5) return 'Höchstens 5 Empfänger.';
    const bad = list.find((a) => !validMail(a));
    if (bad) return `«${bad}» ist keine gültige E-Mail-Adresse.`;
    if (!subject.trim()) return 'Bitte einen Betreff angeben.';
    if (subject.length > 200) return 'Der Betreff ist zu lang (höchstens 200 Zeichen).';
    if (!text.trim()) return 'Bitte eine Nachricht schreiben.';
    if (text.length > 20000) return 'Die Nachricht ist zu lang.';
    return null;
  }

  async function send(e?: FormEvent) {
    e?.preventDefault();
    const c = check(); if (c) { setErr(c); return; }
    if (!pdf) return;
    // Grenze der Edge Function trick2-mail (z. B. Offerte mit sehr vielen Bildern)
    if (pdf.blob.size > 4.5e6) { setErr(`Das PDF ist mit ${kb(pdf.blob.size)} zu gross für den Versand aus Trick2 (höchstens 4.5 MB). Bitte weniger Bilder verwenden oder das PDF herunterladen und mit dem eigenen Mail-Programm senden.`); return; }
    setErr(null); setBusy('Wird gesendet …');
    try {
      const r = await backend.sendMail({ kind, invoice_id: inv.id, to: list, subject: subject.trim(), text, filename: fileName, pdf: pdf.blob });
      toast(`${label} ${inv.number} an ${r.to.join(', ')} gesendet${r.bcc ? ', Kopie an ' + r.from : ''}.${r.demo ? ' (Demo: keine echte E-Mail)' : ''}`);
      onSent(canMark);
    } catch (x) { setErr((x as Error).message); } finally { setBusy(null); }
  }

  /** Eigenes Mail-Programm: PDF herunterladen, E-Mail mit Empfänger, Betreff und Text öffnen */
  function openProgram() {
    const c = check(); if (c) { setErr(c); return; }
    if (!pdf) return;
    setErr(null);
    const a = document.createElement('a');
    a.href = pdf.url; a.download = fileName; a.click();
    const m = document.createElement('a');
    m.href = `mailto:${list.join(',')}?subject=${encodeURIComponent(subject.trim())}&body=${encodeURIComponent(text)}`;
    m.click();
    toast(`Das PDF «${fileName}» wurde heruntergeladen. Bitte in der E-Mail anhängen.`);
    if (canMark) setAsked(true); else onSent(false);
  }
  const file = pdf ? new File([pdf.blob], fileName, { type: 'application/pdf' }) : null;
  const canShare = !!file && typeof navigator !== 'undefined' && !!navigator.canShare && navigator.canShare({ files: [file] });
  async function share() {
    if (!file) return;
    try { await navigator.share({ files: [file], title: subject.trim(), text }); if (canMark) setAsked(true); else onSent(false); }
    catch (e) { if ((e as Error).name !== 'AbortError') toast('Teilen ist hier nicht möglich. Bitte «Mail-Programm öffnen» wählen.', true); }
  }

  if (asked) {
    return (
      <Modal title={`${label} ${inv.number} per E-Mail`} onClose={onClose}
        footer={<><button className="btn" onClick={onClose}>Noch nicht</button><button className="btn pri" onClick={() => onSent(true)}>Als versendet markieren</button></>}>
        <p>Haben Sie die E-Mail an {list.join(', ')} gesendet?</p>
        <p className="muted small">Dann wird die {label} als versendet markiert (mit Datum von heute).</p>
      </Modal>
    );
  }

  const attach = (
    <div className="mailatt">
      <Icon d="M14 3H6v18h12V7zM14 3v4h4" size={18} />
      <span><b>{fileName}</b><span className="muted small">{pdf ? kb(pdf.blob.size) : 'PDF wird erstellt …'}</span></span>
      {pdf && <a href={pdf.url} target="_blank" rel="noreferrer" className="small">Ansehen</a>}
    </div>
  );
  const sent = log.filter((l) => l.kind !== 'test');
  return (
    <Modal title={`${label} ${inv.number} per E-Mail`} onClose={onClose} wide
      footer={smtp ? <>
        <button type="button" className="btn" onClick={onClose} disabled={!!busy}>Abbrechen</button>
        <button className="btn pri" form="mail-f" disabled={!!busy || !pdf}>{busy ?? 'Senden'}</button>
      </> : <>
        <button type="button" className="btn" onClick={onClose}>Abbrechen</button>
        {canShare && <button type="button" className="btn" onClick={() => void share()}>Teilen</button>}
        <button className="btn pri" form="mail-f" disabled={!pdf}>Mail-Programm öffnen</button>
      </>}>
      <form id="mail-f" className="form mailform" onSubmit={(e) => { e.preventDefault(); if (smtp) void send(); else openProgram(); }}>
        {smtp ? (
          <p className="muted small mailfrom">Von: <b>{fromName ? `${fromName} <${from}>` : from}</b>{settings?.mail_bcc !== false ? ' · Kopie an diese Adresse' : ''}</p>
        ) : (
          <p className="note small">Trick2 öffnet Ihr Mail-Programm: die E-Mail geht von Ihrer eigenen Adresse weg. Das PDF wird heruntergeladen, bitte in der E-Mail anhängen.
            {isAdmin && <> Direkt aus Trick2 senden: in den <Link to="/einstellungen">Einstellungen</Link> unter «E-Mail-Versand» einrichten.</>}</p>
        )}
        <div className="fl"><label htmlFor="ml-to">An</label>
          <input id="ml-to" type="text" inputMode="email" autoComplete="off" value={to} onChange={(e) => { setTo(e.target.value); setErr(null); }} placeholder="kunde@beispiel.ch" />
          {more.length > 0 && <span className="row wrap mailsug">{more.map((s) => <button type="button" key={s} className="btn sm" onClick={() => setTo((t) => [...splitRecipients(t), s].join(', '))}>+ {s}</button>)}</span>}
          <span className="muted small">{customer && !customer.email ? 'Beim Kunden ist keine E-Mail hinterlegt. ' : ''}Mehrere Adressen mit Komma trennen.</span></div>
        <div className="fl"><label htmlFor="ml-s">Betreff</label><input id="ml-s" value={subject} maxLength={200} onChange={(e) => { setSubject(e.target.value.replace(/[\r\n]+/g, ' ')); setErr(null); }} /></div>
        <div className="fl"><label htmlFor="ml-t">Nachricht</label><textarea id="ml-t" rows={11} value={text} onChange={(e) => { setText(e.target.value); setErr(null); }} /></div>
        {attach}
        {sent.length > 0 && (
          <div className="maillog"><span className="flab">Bereits per E-Mail gesendet</span>
            <ul>{sent.slice(0, 5).map((l) => <li key={l.id} className="small"><span className="muted">{when(l.created_at)}</span> {LABEL[l.kind as MailKind] ?? ''} an {l.recipients}</li>)}</ul></div>
        )}
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}
