import { Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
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
import Register from './pages/Register';

export default function App() {
  const { loading, me, error, signOut, recovery } = useAuth();
  const { pathname } = useLocation();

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
  if (!me) return <Routes><Route path="*" element={<Login authError={error} />} /></Routes>;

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
      {/* QR-Code eines Kontrollpunkts (auch mit der normalen Handykamera gescannt) */}
      <Route path="/k/:code" element={<CodeLink />} />
      <Route path="/s/:id" element={<KeyLink />} />
      <Route path="/z/:id" element={<MeterLink />} />
      {me.profile.role === 'admin' && <Route path="/verwaltung" element={<Team />} />}
      {me.profile.role === 'admin' && <Route path="/einstellungen" element={<Settings />} />}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

/** QR-Code eines Kontrollpunkts (#/k/CODE): weiter zu den Kontrollrundgängen, die den Punkt erfassen oder anzeigen */
function CodeLink() {
  const { code = '' } = useParams();
  return <Navigate to={`/m/rundgaenge?code=${encodeURIComponent(code)}`} replace />;
}

/** QR-Code auf einem Schlüssel-Etikett (#/s/ID): weiter zum Schlüssel */
function KeyLink() {
  const { id = '' } = useParams();
  return <Navigate to={`/m/schluessel?id=${encodeURIComponent(id)}`} replace />;
}

/** QR-Code auf dem Etikett einer Messstelle (#/z/ID): weiter zum Ablesen */
function MeterLink() {
  const { id = '' } = useParams();
  return <Navigate to={`/m/zaehler?id=${encodeURIComponent(id)}&ablesen=1`} replace />;
}
