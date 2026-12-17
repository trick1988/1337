import { useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './auth/AuthContext';
import { LogoMark } from './components/Logo';
import { Spinner } from './components/ui';
import Login from './pages/Login';
import Home from './pages/Home';
import ModulePage from './pages/ModulePage';
import Team from './pages/admin/Team';
import Settings from './pages/admin/Settings';
import Overview from './pages/superadmin/Overview';
import CompanyDetail from './pages/superadmin/CompanyDetail';
import Users from './pages/superadmin/Users';
import Audit from './pages/superadmin/Audit';
import Billing from './pages/superadmin/Billing';
import Backup from './pages/superadmin/Backup';
import { RecoveryScreen, ResetFromLink } from './pages/Account';
import PublicLead from './pages/PublicLead';
import PublicDefect from './pages/PublicDefect';
import { tokenOf } from './modules/maengel/qr';
import { KNOWN_KEY, qrLinkOf } from './lib/qrlink';
import { QrGate, QrResolve } from './pages/QrLink';
import Register from './pages/Register';

export default function App() {
  const { loading, me, error, signOut, recovery } = useAuth();
  const { pathname } = useLocation();
  // Auf diesem Gerät war jemand angemeldet: beim Scannen eines QR-Codes ohne Sitzung zuerst «Anmelden» statt Weiterleitung
  useEffect(() => { if (me) try { localStorage.setItem(KNOWN_KEY, '1'); } catch { /* privat */ } }, [me]);

  // Link «Neues Passwort festlegen» aus der Mail: immer zuerst, auch wenn auf dem Gerät schon jemand angemeldet ist
  if (pathname === '/passwort-neu') return <ResetFromLink />;
  // Anfrageformular für Kundinnen und Kunden: ohne Login, auch wenn auf dem Gerät jemand angemeldet ist
  const pub = /^\/anfrage\/([a-z0-9-]{3,40})\/?$/i.exec(pathname);
  if (pub) return <PublicLead slug={pub[1].toLowerCase()} />;
  // Mangel per QR-Code melden (trick2.com/melden/<schluessel>): ohne Login, auch wenn auf dem Gerät jemand angemeldet ist
  const qr = tokenOf(pathname);
  if (qr) return <PublicDefect token={qr} />;
  // Firma registrieren: öffentlich, nur eine Anmeldung bei Trick2 (0034_registrierung.sql)
  if (/^\/registrieren\/?$/.test(pathname)) return <Register />;
  if (loading) return <div className="boot"><LogoMark size={44} /><Spinner /></div>;
  if (!me) {
    // QR-Code einer Falle, eines Kontrollpunkts, Schlüssels oder einer Messstelle ohne Anmeldung: Website der Firma oder anmelden
    const ql = qrLinkOf(pathname);
    if (ql) return <QrGate key={pathname} link={ql} authError={error} />;
    return <Routes><Route path="*" element={<Login authError={error} />} /></Routes>;
  }

  // Gesperrte Firma oder deaktivierter Zugang (auch Superadmin): nur Hinweis und Abmelden
  const blocked = !me.profile.active ? 'Ihr Zugang ist deaktiviert.'
    : me.profile.role !== 'superadmin' && me.company?.status === 'gesperrt' ? `Der Zugang für ${me.company.name} ist gesperrt.` : null;
  if (blocked) {
    return (
      <div className="boot">
        <LogoMark size={44} />
        <div className="card blocked">
          <h1>{blocked}</h1>
          <p className="muted">Bitte wenden Sie sich an Ihre Administration oder an Trick2. Ihre Daten bleiben erhalten.</p>
          <button className="btn pri" onClick={() => void signOut()}>Abmelden</button>
        </div>
      </div>
    );
  }

  // Über den Link «Passwort vergessen» gekommen: zuerst neues Passwort festlegen
  if (recovery) return <RecoveryScreen />;

  if (me.profile.role === 'superadmin') {
    return (
      <Routes>
        <Route path="/superadmin" element={<Overview />} />
        <Route path="/superadmin/firma/:id" element={<CompanyDetail />} />
        <Route path="/superadmin/rechnungen" element={<Billing />} />
        <Route path="/superadmin/benutzer" element={<Users />} />
        <Route path="/superadmin/protokoll" element={<Audit />} />
        <Route path="/superadmin/sicherung" element={<Backup />} />
        <Route path="*" element={<Navigate to="/superadmin" replace />} />
      </Routes>
    );
  }

  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/m/:key/*" element={<ModulePage />} />
      {/* QR-Codes (auch mit der normalen Handykamera gescannt): Falle, Kontrollpunkt, Schlüssel, Messstelle */}
      <Route path="/f/:code" element={<QrRoute />} />
      <Route path="/k/:code" element={<QrRoute />} />
      <Route path="/s/:id" element={<QrRoute />} />
      <Route path="/z/:id" element={<QrRoute />} />
      {me.profile.role === 'admin' && <Route path="/verwaltung" element={<Team />} />}
      {me.profile.role === 'admin' && <Route path="/einstellungen" element={<Settings />} />}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

/** QR-Code gescannt: mit Zugriff weiter zur Falle (Monitoring), zum Kontrollpunkt (Rundgänge), Schlüssel oder zur Messstelle (Ablesen),
 *  ohne Zugriff zur Website der Firma */
function QrRoute() {
  const { pathname } = useLocation();
  const l = qrLinkOf(pathname);
  return l ? <QrResolve key={pathname} link={l} /> : <Navigate to="/" replace />;
}
