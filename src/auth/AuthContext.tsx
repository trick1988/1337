import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { backend } from '../lib/backend';
import type { Me } from '../lib/types';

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
  const [recovery, setRecovery] = useState(false);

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
    if (!signedIn) { uid.current = null; setMe(null); setLoading(false); return; }
    // Dieselbe Person meldet sich erneut, z. B. wenn der Tab nach der Bildauswahl auf dem Handy wieder sichtbar wird:
    // nur still aktualisieren. Ein Neuaufbau würde offene Dialoge schliessen und die gewählte Datei verwerfen.
    if (userId && userId === uid.current) { if (Date.now() - loadedAt.current > 5000) void refresh(true); return; }
    uid.current = userId; setLoading(true); void refresh();
  }), [refresh]);
  useEffect(() => backend.onRecovery(() => setRecovery(true)), []);
  const endRecovery = useCallback(() => setRecovery(false), []);

  const signOut = useCallback(async () => { await backend.signOut(); uid.current = null; setMe(null); setError(null); setRecovery(false); }, []);
  return <Ctx.Provider value={{ loading, me, error, refresh, signOut, recovery, endRecovery }}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth ausserhalb von AuthProvider');
  return c;
}
/** Nur innerhalb geschützter Seiten verwenden: dort ist "me" immer gesetzt. */
export function useMe() { const { me } = useAuth(); if (!me) throw new Error('Nicht angemeldet'); return me; }
