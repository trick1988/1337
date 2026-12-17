// QR-Codes, die Trick2 öffnen: Falle (#/f/CODE), Kontrollpunkt (#/k/CODE), Schlüssel (#/s/ID), Messstelle (#/z/ID).
// Angemeldet mit Zugriff: direkt zur Falle, zum Punkt, Schlüssel oder zur Messstelle. Alle anderen (ohne Konto, andere Firma,
// ohne Berechtigung) landen auf der Website der Firma, die der Admin unter «Einstellungen» festlegt (qr_landing in 0047_qr_fallen.sql).
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMe } from '../auth/AuthContext';
import { Icon } from '../components/Icon';
import { LogoMark } from '../components/Logo';
import { ErrorBox, Spinner } from '../components/ui';
import { backend, isDemo } from '../lib/backend';
import type { PlanItem } from '../lib/data';
import { canUse } from '../lib/modules';
import { KNOWN_KEY, QR_URL_RE, isUuid, type QrKind, type QrLanding } from '../lib/qrlink';
import Login from './Login';

type Link = { kind: QrKind; code: string };
const SECONDS = 4;
const msg = (e: unknown) => (e as Error).message;

/** Angemeldet: gehört der Code zu etwas, das die Person sehen darf? Dann dorthin, sonst Weiterleitung */
export function QrResolve({ link }: { link: Link }) {
  const me = useMe();
  const nav = useNavigate();
  const [denied, setDenied] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [n, setN] = useState(0);

  useEffect(() => {
    let live = true;
    const { kind, code } = link;
    (async () => {
      // Kontrollpunkt mit Zugriff auf Rundgänge: ungültige oder unbekannte Codes meldet der Rundgang selbst (er läuft weiter).
      // Nur ein Code einer anderen Firma führt zur Weiterleitung.
      if (kind === 'k' && canUse(me, 'rundgaenge')) {
        if (!code) return '/m/rundgaenge?code=!';
        if (await backend.rpc('patrol_lookup', { p_code: code })) return `/m/rundgaenge?code=${code}`;
        return (await backend.qrLanding('k', code)) ? null : `/m/rundgaenge?code=${code}`;
      }
      if (!code) return null;
      // Schlüssel und Messstellen haben auf dem Server eine UUID (kurze Kennungen gibt es nur in der Demo)
      if ((kind === 's' || kind === 'z') && !isDemo && !isUuid(code)) return null;
      if (kind === 'f' && canUse(me, 'monitoring')) {
        const it = (await backend.list<PlanItem>('plan_items', { eq: { qr_code: code } }))[0];
        return it ? `/m/monitoring/${it.plan_id}?item=${it.id}` : null;
      }
      if (kind === 's' && canUse(me, 'schluessel')) return (await backend.list('key_items', { eq: { id: code } })).length ? `/m/schluessel?id=${code}` : null;
      if (kind === 'z' && canUse(me, 'zaehler')) return (await backend.list('meters', { eq: { id: code } })).length ? `/m/zaehler?id=${code}&ablesen=1` : null;
      return null;
    })().then((to) => { if (!live) return; if (to) nav(to, { replace: true }); else setDenied(true); }, (e) => live && setErr(msg(e)));
    return () => { live = false; };
  }, [link.kind, link.code, n]); // eslint-disable-line react-hooks/exhaustive-deps

  if (err) {
    return (
      <Frame>
        <h1>QR-Code konnte nicht geöffnet werden</h1>
        <ErrorBox msg={err} />
        <div className="qrlbtns"><button className="btn pri" onClick={() => { setErr(null); setN((x) => x + 1); }}>Erneut versuchen</button>
          <button className="btn" onClick={() => nav('/', { replace: true })}>Zur Startseite</button></div>
      </Frame>
    );
  }
  if (!denied) return <div className="boot"><LogoMark size={44} /><Spinner /></div>;
  return <QrLandingPage link={link} signedIn onBack={() => nav('/', { replace: true })} />;
}

/** Nicht angemeldet: Weiterleitung zur Website der Firma, Mitarbeitende können sich anmelden (danach öffnet sich der Code) */
export function QrGate({ link, authError }: { link: Link; authError?: string | null }) {
  const [login, setLogin] = useState(!!authError);
  if (login) return <Login authError={authError ?? null} />;
  return <QrLandingPage link={link} onLogin={() => setLogin(true)} />;
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <main className="pubform">
      <div className="pubin">
        <div className="card qrcard qrland">{children}</div>
        <p className="qrby small muted"><LogoMark size={16} /> Trick2</p>
      </div>
    </main>
  );
}

function QrLandingPage({ link, signedIn, onLogin, onBack }: { link: Link; signedIn?: boolean; onLogin?: () => void; onBack?: () => void }) {
  const [res, setRes] = useState<QrLanding | null | undefined>(undefined);
  const [err, setErr] = useState<string | null>(null);
  // Auf diesem Gerät war schon jemand angemeldet (z. B. abgelaufene Sitzung): keine automatische Weiterleitung, zuerst «Anmelden»
  const known = useRef(!signedIn && (() => { try { return localStorage.getItem(KNOWN_KEY) === '1'; } catch { return false; } })()).current;
  const [left, setLeft] = useState<number | null>(null);

  useEffect(() => {
    document.title = 'QR-Code';
    let live = true;
    (link.code ? backend.qrLanding(link.kind, link.code) : Promise.resolve(null))
      .then((x) => { if (!live) return; setRes(x); if (x?.url && QR_URL_RE.test(x.url) && !known) setLeft(SECONDS); }, (e) => live && setErr(msg(e)));
    return () => { live = false; };
  }, [link.kind, link.code, known]);

  useEffect(() => {
    if (left == null || !res?.url) return;
    if (left <= 0) { location.replace(res.url); return; }
    const t = setTimeout(() => setLeft((x) => (x == null ? null : x - 1)), 1000);
    return () => clearTimeout(t);
  }, [left, res]);

  const stop = () => setLeft(null);
  const login = onLogin && <button className={'btn' + (known || !res?.url ? ' pri' : '')} onClick={() => { stop(); onLogin(); }}>Mitarbeitende: anmelden</button>;
  const back = onBack && <button className="btn" onClick={() => { stop(); onBack(); }}>Zurück zu Trick2</button>;

  if (err) return <Frame><h1>QR-Code</h1><ErrorBox msg={err} /><div className="qrlbtns">{login}{back}</div></Frame>;
  if (res === undefined) return <Frame><Spinner /></Frame>;
  if (res === null) {
    return (
      <Frame>
        <span className="qricon"><Icon name="x" size={22} /></span>
        <h1>QR-Code nicht gültig</h1>
        <p>Dieser QR-Code ist nicht (mehr) gültig. Vielleicht wurde er ersetzt oder gelöscht.</p>
        <div className="qrlbtns">{login}{back}</div>
      </Frame>
    );
  }
  return (
    <Frame>
      <span className="qricon"><Icon name="lock" size={22} /></span>
      <h1>{res.company}</h1>
      {signedIn && <p>Ihr Konto hat keinen Zugriff auf diesen QR-Code.</p>}
      {res.url ? <>
        {left != null
          ? <p aria-live="polite">Sie werden in <b>{left}</b> Sekunde{left === 1 ? '' : 'n'} zur Website von {res.company} weitergeleitet.</p>
          : <p>Die Angaben zu diesem QR-Code sehen nur Mitarbeitende von {res.company} mit Berechtigung.</p>}
        <div className="qrlbtns">
          <a className={'btn' + (known ? '' : ' pri')} href={res.url} rel="noopener">Zur Website von {res.company}</a>
          {login}{back}
        </div>
      </> : <>
        <p>Die Angaben zu diesem QR-Code sehen nur Mitarbeitende von {res.company} mit Berechtigung.</p>
        <div className="qrlbtns">{login}{back}</div>
      </>}
    </Frame>
  );
}
