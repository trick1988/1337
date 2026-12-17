import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, HashRouter, MemoryRouter } from 'react-router-dom';
import { AuthProvider } from './auth/AuthContext';
import { ToastHost } from './components/ui';
import { backend } from './lib/backend';
import { watchForUpdates } from './lib/update';
import App from './App';
import './styles.css';
import './modules.css';

// Demo-Build (ohne Server): Hash-Routen, damit die Datei überall läuft.
// In einem fremden Rahmen (Vorschau) Routen nur im Speicher, damit die Adresse des Rahmens unberührt bleibt.
const framed = (() => { try { return window.self !== window.top; } catch { return true; } })();
const Router = backend.mode === 'demo' && import.meta.env.MODE === 'demo' ? (framed ? MemoryRouter : HashRouter) : BrowserRouter;

// Wird gerade von der alten Adresse auf trick2.com weitergeleitet (siehe index.html): hier nichts starten
const weiter = (window as { __trick2Weiter?: boolean }).__trick2Weiter === true;

// QR-Codes auf Etiketten enthalten …/#/k/CODE, #/f/CODE usw. (gleich wie in der Demo): auf trick2.com zur Adresse ohne # weiterführen
if (!weiter && Router === BrowserRouter && location.hash.startsWith('#/')) history.replaceState(null, '', location.hash.slice(1));

if (!weiter) {
  watchForUpdates();
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Router>
        <AuthProvider>
          <App />
          <ToastHost />
        </AuthProvider>
      </Router>
    </StrictMode>
  );
}
