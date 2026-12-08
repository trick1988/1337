import { useState, type FormEvent } from 'react';
import { backend } from '../lib/backend';
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from '../lib/backend.demo';
import { LogoMark } from '../components/Logo';
import { Icon } from '../components/Icon';
import { ErrorBox } from '../components/ui';

export default function Login({ authError }: { authError: string | null }) {
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const demo = backend.mode === 'demo';

  async function go(e?: FormEvent, em = email, p = pw) {
    e?.preventDefault();
    setBusy(true); setErr(null); setInfo(null);
    try { await backend.signIn(em, p); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  async function forgot() {
    if (!email.includes('@')) { setErr('Bitte zuerst Ihre E-Mail-Adresse eingeben.'); return; }
    setErr(null);
    try { await backend.resetPassword(email); setInfo('Falls die Adresse bekannt ist, erhalten Sie in Kürze eine E-Mail zum Zurücksetzen.'); }
    catch (x) { setErr((x as Error).message); }
  }

  return (
    <div className="login">
      <section className="lbrand">
        <div className="lmark"><LogoMark size={56} /><span>Trick2</span></div>
        <p className="lclaim">Einsatzplanung, Monitoringpläne und Team. Für jeden Betrieb, mit den Modulen, die Sie brauchen.</p>
        <ul className="lpoints">
          <li><Icon name="check" size={18} />Auf Handy und Computer</li>
          <li><Icon name="check" size={18} />Jede Person sieht nur ihre Module</li>
          <li><Icon name="check" size={18} />Fr. 40.– pro Lizenz und Monat</li>
        </ul>
      </section>
      <section className="lform">
        <form className="card form" onSubmit={go}>
          <h1>Anmelden</h1>
          <div className="fl"><label htmlFor="l-e">E-Mail</label><input id="l-e" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@firma.ch" /></div>
          <div className="fl"><label htmlFor="l-p">Passwort</label><input id="l-p" type="password" autoComplete="current-password" required value={pw} onChange={(e) => setPw(e.target.value)} /></div>
          <ErrorBox msg={err ?? authError} />
          {info && <p className="ok">{info}</p>}
          <button className="btn pri" disabled={busy}>{busy ? 'Anmelden …' : 'Anmelden'}</button>
          <button type="button" className="linkbtn" onClick={() => void forgot()}>Passwort vergessen?</button>
        </form>
        {demo && (
          <div className="card demo-acc">
            <h2>Demo-Zugänge</h2>
            <p className="muted small">Ohne Server: Beispieldaten im Browser. Passwort überall <code>{DEMO_PASSWORD}</code>.</p>
            {DEMO_ACCOUNTS.map((a) => (
              <button key={a.email} className="acc" onClick={() => void go(undefined, a.email, DEMO_PASSWORD)} disabled={busy}>
                <span><b>{a.label}</b><span>{a.who}</span></span><Icon name="chev" size={18} />
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
