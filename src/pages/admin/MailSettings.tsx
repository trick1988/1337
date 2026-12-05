import { useState } from 'react';
import { Icon } from '../../components/Icon';
import { ErrorBox } from '../../components/ui';
import { MAIL_PROVIDERS, type MailMode } from '../../lib/data';

export interface MailForm { mail_from: string; mail_name: string; smtp_host: string; smtp_port: string; smtp_user: string }

/**
 * Einstellungen «E-Mail-Versand»: Belege über das eigene Mail-Programm oder direkt aus Trick2 über das Postfach der Firma.
 * Eigene Absenderadresse für die Buchhaltung (z. B. buchhaltung@ statt info@). Das Passwort wird nur geschrieben, nie angezeigt.
 */
export function MailSettingsCard({ f, set, email, company, mode, setMode, bcc, setBcc, pw, setPw, pwSet, pwDrop, setPwDrop, testing, err, onTest }: {
  f: MailForm; set: (k: keyof MailForm, v: string) => void; email: string; company: string;
  mode: MailMode; setMode: (m: MailMode) => void; bcc: boolean; setBcc: (b: boolean) => void;
  pw: string; setPw: (s: string) => void; pwSet: boolean | null; pwDrop: boolean; setPwDrop: (b: boolean) => void;
  testing: boolean; err: string | null; onTest: () => void;
}) {
  const [change, setChange] = useState(false);
  const host = f.smtp_host.trim().toLowerCase();
  const prov = MAIL_PROVIDERS.find((p) => p.host === host);
  const from = f.mail_from.trim() || email.trim();
  function pick(key: string) {
    const p = MAIL_PROVIDERS.find((x) => x.key === key);
    if (p) { set('smtp_host', p.host); set('smtp_port', String(p.port)); }
    else set('smtp_host', '');
  }
  const showPwInput = !pwSet || change || pwDrop;
  return (
    <section className="card mailset" aria-label="E-Mail-Versand">
      <h2>E-Mail-Versand der Buchhaltung</h2>
      <p className="muted small">Rechnungen, Offerten und Zahlungserinnerungen gehen von Ihrer eigenen E-Mail-Adresse an die Kunden, nicht von Trick2.</p>
      <div className="fl"><span className="flab" id="s-mm">Belege senden über</span>
        <div className="seg" role="radiogroup" aria-labelledby="s-mm">
          <button type="button" role="radio" aria-checked={mode === 'programm'} className={mode === 'programm' ? 'on' : ''} onClick={() => setMode('programm')}>Eigenes Mail-Programm</button>
          <button type="button" role="radio" aria-checked={mode === 'smtp'} className={mode === 'smtp' ? 'on' : ''} onClick={() => setMode('smtp')}>Direkt aus Trick2</button>
        </div>
        <span className="muted small">{mode === 'programm'
          ? 'Beim Senden öffnet Trick2 Ihr Mail-Programm (Outlook, Apple Mail, Gmail …) mit Empfänger, Betreff und Text. Das PDF wird heruntergeladen und von Ihnen angehängt.'
          : 'Trick2 sendet die E-Mail mit dem PDF direkt über Ihr Postfach. Dafür braucht es die Angaben Ihres Postausgangsservers (SMTP), wie im Mail-Programm.'}</span>
      </div>
      {mode === 'smtp' && <>
        <div className="row2">
          <div className="fl"><label htmlFor="s-mf">Absender-E-Mail für Belege</label><input id="s-mf" type="email" value={f.mail_from} onChange={(e) => set('mail_from', e.target.value)} placeholder={email || 'buchhaltung@firma.ch'} />
            <span className="muted small">{email ? `Leer = ${email} (aus «Angaben auf Rechnungen»).` : 'Zum Beispiel buchhaltung@firma.ch.'} Darf von der Firmen-E-Mail abweichen.</span></div>
          <div className="fl"><label htmlFor="s-mn">Absendername</label><input id="s-mn" value={f.mail_name} maxLength={80} onChange={(e) => set('mail_name', e.target.value)} placeholder={company} />
            <span className="muted small">So sehen die Kunden den Absender. Leer = Firmenname.</span></div>
        </div>
        <div className="fl narrow"><label htmlFor="s-mp">Anbieter</label>
          <select id="s-mp" value={prov?.key ?? (host ? 'andere' : '')} onChange={(e) => pick(e.target.value)}>
            <option value="">– wählen –</option>
            {MAIL_PROVIDERS.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
            <option value="andere">Anderer Anbieter (Angaben selbst eintragen)</option>
          </select>
          {prov?.hint && <span className="warn small">{prov.hint}</span>}
        </div>
        <div className="row3">
          <div className="fl"><label htmlFor="s-mh">Postausgangsserver (SMTP)</label><input id="s-mh" value={f.smtp_host} autoCapitalize="off" spellCheck={false} onChange={(e) => set('smtp_host', e.target.value)} placeholder="z. B. asmtp.mail.hostpoint.ch" /></div>
          <div className="fl"><label htmlFor="s-mo">Port</label>
            <select id="s-mo" value={f.smtp_port} onChange={(e) => set('smtp_port', e.target.value)}>
              <option value="465">465 (SSL)</option><option value="587">587 (STARTTLS)</option>
            </select></div>
          <div className="fl"><label htmlFor="s-mu">Benutzername</label><input id="s-mu" value={f.smtp_user} autoCapitalize="off" spellCheck={false} autoComplete="off" onChange={(e) => set('smtp_user', e.target.value)} placeholder={from || 'meist die E-Mail-Adresse'} />
            <span className="muted small">Leer = Absender-E-Mail.</span></div>
        </div>
        <div className="fl"><label htmlFor="s-mw">Passwort des Postfachs</label>
          {pwSet && !change && !pwDrop && (
            <div className="pwrow"><span className="pwstate"><Icon d="M5 12l5 5L20 7" size={16} />Passwort gespeichert</span>
              <button type="button" className="btn sm" onClick={() => setChange(true)}>Ändern</button>
              <button type="button" className="btn sm" onClick={() => setPwDrop(true)}>Entfernen</button></div>
          )}
          {pwDrop && <div className="pwrow"><span className="warn small">Das Passwort wird beim Speichern entfernt. Danach sendet Trick2 keine E-Mails mehr.</span><button type="button" className="btn sm" onClick={() => setPwDrop(false)}>Rückgängig</button></div>}
          {showPwInput && !pwDrop && (
            <div className="pwrow"><input id="s-mw" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder={pwSet ? 'Neues Passwort' : 'Passwort'} />
              {change && <button type="button" className="btn sm" onClick={() => { setChange(false); setPw(''); }}>Abbrechen</button>}</div>
          )}
          <span className="muted small">Wird verschlüsselt gespeichert und nie mehr angezeigt. Gmail, iCloud und Microsoft verlangen ein App-Passwort.</span>
        </div>
        <label className="row"><input type="checkbox" checked={bcc} onChange={(e) => setBcc(e.target.checked)} />Kopie jeder E-Mail an die Absenderadresse (für Ihre Ablage)</label>
        <div className="row wrap">
          <button type="button" className="btn" onClick={onTest} disabled={testing}>{testing ? 'Wird gesendet …' : 'Speichern und Test-E-Mail senden'}</button>
          <span className="muted small">{from ? `Die Test-E-Mail geht an ${from}.` : ''}</span>
        </div>
      </>}
      <ErrorBox msg={err} />
    </section>
  );
}
