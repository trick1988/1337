import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { backend } from '../lib/backend';
import type { Me } from '../lib/types';
import { toast } from '../components/ui';
import { pushSignOut } from '../lib/push';

// «Neues Passwort festlegen» bleibt im Tab gemerkt (eine Stunde), damit ein Neuladen der Seite
// (neue App-Version, iPhone beim Wechsel zwischen Apps) nicht direkt ins Menü führt.
const RKEY = 'trick2-recovery';
const recoveryStored = () => { try { const t = Number(sessionStorage.getItem(RKEY)); return t > 0 && Date.now() - t < 3600_000; } catch { return false; } };
const storeRecovery = (on: boolean) => { try { if (on) sessionStorage.setItem(RKEY, String(Date.now())); else sessionStorage.removeItem(RKEY); } catch { /* ohne Speicher eben nicht */ } };

interface AuthState {
  loading: boolean; me: Me | null; error: string | null; refresh: (quiet?: boolean) => Promise<void>; signOut: () => Promise<void>;
  /** über den Link «Passwort vergessen» angemeldet: zuerst ein neues Passwort festlegen */
  recovery: boolean; endRecovery: () => void;
}
const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recovery, setRecovery] = useState(recoveryStored);
  const linkMsg = useRef<string | null>(backend.takeLinkError());

  const uid = useRef<string | null>(null);   // Person, deren Daten geladen sind
  const loadedAt = useRef(0);

  /** quiet: im Hintergrund aktualisieren, ohne Ladeanzeige; bei einem Fehler bleibt alles, wie es ist */
  const refresh = useCallback(async (quiet = false) => {
    try {
      const m = await backend.loadMe();
      loadedAt.current = Date.now();
      setMe((old) => (old && m && JSON.stringify(old) === JSON.stringify(m) ? old : m)); setError(null);
    } catch (e) { if (!quiet) { setMe(null); setError((e as Error).message); } }
    finally { if (!quiet) setLoading(false); }
  }, []);

  useEffect(() => backend.onAuth((signedIn, userId) => {
    // Abgelaufener Link aus einer Mail: auf der Anmeldung als Fehler, sonst als Hinweis
    const msg = linkMsg.current; linkMsg.current = null;
    if (msg) { if (signedIn) setTimeout(() => toast(msg, true), 400); else setError(msg); }
    if (!signedIn) { uid.current = null; setMe(null); setLoading(false); storeRecovery(false); setRecovery(false); return; }
    // Dieselbe Person meldet sich erneut, z. B. wenn der Tab nach der Bildauswahl auf dem Handy wieder sichtbar wird:
    // nur still aktualisieren. Ein Neuaufbau würde offene Dialoge schliessen und die gewählte Datei verwerfen.
    if (userId && userId === uid.current) { if (Date.now() - loadedAt.current > 5000) void refresh(true); return; }
    uid.current = userId; setLoading(true); void refresh();
  }), [refresh]);
  useEffect(() => backend.onRecovery(() => { storeRecovery(true); setRecovery(true); }), []);
  // Alle 5 Minuten still nachsehen, solange die App offen ist: Ein geschlossenes Konto oder eine gesperrte Firma
  // sieht so bald den Hinweis statt leerer Listen (die Daten sperrt die Datenbank ohnehin sofort).
  const signedIn = !!me;
  useEffect(() => {
    if (!signedIn) return;
    const t = setInterval(() => { if (document.visibilityState === 'visible') void refresh(true); }, 5 * 60_000);
    return () => clearInterval(t);
  }, [signedIn, refresh]);
  const endRecovery = useCallback(() => { storeRecovery(false); setRecovery(false); }, []);

  const signOut = useCallback(async () => {
    // dieses Gerät erhält keine Push-Nachrichten mehr für diese Person (höchstens 3 Sekunden warten, z. B. ohne Netz)
    await Promise.race([pushSignOut().catch(() => undefined), new Promise((r) => setTimeout(r, 3000))]);
    await backend.signOut(); uid.current = null; setMe(null); setError(null); storeRecovery(false); setRecovery(false);
  }, []);
  return <Ctx.Provider value={{ loading, me, error, refresh, signOut, recovery, endRecovery }}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth ausserhalb von AuthProvider');
  return c;
}
/** Nur innerhalb geschützter Seiten verwenden: dort ist "me" immer gesetzt. */
export function useMe() { const { me } = useAuth(); if (!me) throw new Error('Nicht angemeldet'); return me; }
