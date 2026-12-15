import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { backend } from '../lib/backend';
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from '../lib/backend.demo';
import { LogoMark } from '../components/Logo';
import { Icon } from '../components/Icon';
import { ErrorBox } from '../components/ui';

// Kurzes Vorstellungsvideo (alle Module in rund 2 Minuten, 2560x1440). Musik: «Coffee or Tea» von Mixkit,
// Mixkit Stock Music Free License (gewerbliche Nutzung im Web erlaubt, ohne Kosten). Liegt in public/video/, lädt erst beim Anklicken.
const VIDEO = import.meta.env.BASE_URL + 'video/trick2-module.mp4';
const POSTER = import.meta.env.BASE_URL + 'video/trick2-module-poster.jpg';

function PlayMark({ size }: { size: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor" /></svg>;
}

// Vollbild: Computer und Android über die Fullscreen-Schnittstelle, iPhone über den eigenen Videoplayer von Safari
type VideoEl = HTMLVideoElement & { webkitEnterFullscreen?: () => void; webkitRequestFullscreen?: () => void };
function vollbild(v: VideoEl | null) {
  if (!v) return;
  if (document.fullscreenElement) { void document.exitFullscreen().catch(() => {}); return; }
  const quer = () => { (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> } | undefined)?.lock?.('landscape').catch(() => {}); };
  if (v.requestFullscreen) v.requestFullscreen().then(quer, () => v.webkitEnterFullscreen?.());
  else if (v.webkitRequestFullscreen) v.webkitRequestFullscreen();
  else v.webkitEnterFullscreen?.();
}

function FullMark({ size }: { size: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" /></svg>;
}

function VideoDialog({ onClose }: { onClose: () => void }) {
  const close = useRef(onClose);
  close.current = onClose;
  const vid = useRef<VideoEl>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.fullscreenElement) close.current(); };
    document.addEventListener('keydown', k);
    // Startet sofort; blockiert ein Browser das automatische Abspielen, bleibt der Abspielknopf sichtbar
    vid.current?.play().catch(() => {});
    return () => document.removeEventListener('keydown', k);
  }, []);
  return (
    <div className="modal vmodal" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="vsheet" role="dialog" aria-modal="true" aria-label="Video: Trick2 in 2 Minuten">
        <header>
          <h2>Trick2 in 2 Minuten</h2>
          <div className="vtools">
            <button type="button" className="vfull" onClick={() => vollbild(vid.current)} title="Video im Vollbild ansehen"><FullMark size={18} /><span>Vollbild</span></button>
            <button className="iconbtn" onClick={onClose} aria-label="Schliessen" autoFocus><Icon name="x" /></button>
          </div>
        </header>
        <video ref={vid} src={VIDEO} poster={POSTER} controls playsInline preload="auto" onDoubleClick={() => vollbild(vid.current)} />
      </div>
    </div>
  );
}

export default function Login({ authError }: { authError: string | null }) {
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [video, setVideo] = useState(false);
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
          <li><Icon name="check" size={18} />Trick2 – All in One</li>
        </ul>
        <button type="button" className="lvideo" onClick={() => setVideo(true)}>
          <span className="lvthumb">
            <img src={POSTER} alt="" width={960} height={540} />
            <span className="lvplay"><PlayMark size={26} /></span>
            <span className="lvdur">2:04</span>
          </span>
          <span className="lvtext"><b>Video ansehen</b><span>Alle Module in 2 Minuten</span></span>
        </button>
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
        <p className="lreg">Neu bei Trick2? <Link to="/registrieren">Firma registrieren</Link><span className="lfree">30 Tage kostenlos testen</span></p>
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
      {video && <VideoDialog onClose={() => setVideo(false)} />}
    </div>
  );
}
