import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { backend } from '../lib/backend';
import type { Me } from '../lib/types';

interface AuthState {
  loading: boolean; me: Me | null; error: string | null; refresh: () => Promise<void>; signOut: () => Promise<void>;
  /** über den Link «Passwort vergessen» angemeldet: zuerst ein neues Passwort festlegen */
  recovery: boolean; endRecovery: () => void;
}
const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recovery, setRecovery] = useState(false);

  const refresh = useCallback(async () => {
    try { setMe(await backend.loadMe()); setError(null); }
    catch (e) { setMe(null); setError((e as Error).message); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => backend.onAuth((signedIn) => {
    if (signedIn) { setLoading(true); void refresh(); } else { setMe(null); setLoading(false); }
  }), [refresh]);
  useEffect(() => backend.onRecovery(() => setRecovery(true)), []);
  const endRecovery = useCallback(() => setRecovery(false), []);

  const signOut = useCallback(async () => { await backend.signOut(); setMe(null); setError(null); setRecovery(false); }, []);
  return <Ctx.Provider value={{ loading, me, error, refresh, signOut, recovery, endRecovery }}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth ausserhalb von AuthProvider');
  return c;
}
/** Nur innerhalb geschützter Seiten verwenden: dort ist "me" immer gesetzt. */
export function useMe() { const { me } = useAuth(); if (!me) throw new Error('Nicht angemeldet'); return me; }
