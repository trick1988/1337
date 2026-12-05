import { useEffect, useState } from 'react';
import { backend } from './backend';
import type { Lead } from './data';

/**
 * Neue Anfragen (Status «Neu») für das Zeichen im Menü und auf der Kachel.
 * Ein gemeinsamer Abfragezyklus, alle 60 s und nur solange die Seite sichtbar ist (spart Gratis-Kontingent).
 */
type Fn = (n: number) => void;
const subs = new Set<Fn>();
let count = 0;
let uid = '';
let lastAt = 0;
let timer: ReturnType<typeof setInterval> | undefined;

export async function refreshNewLeads() {
  if (!uid) return;
  lastAt = Date.now();
  try {
    count = (await backend.list<Lead>('leads', { eq: { status: 'neu' }, limit: 500 })).length;
    subs.forEach((f) => f(count));
  } catch { /* offline: alten Stand behalten */ }
}

/** Anzahl neuer Anfragen (0 ohne Zugriff aufs Modul) */
export function useNewLeads(me: string, enabled: boolean) {
  const [n, set] = useState(count);
  useEffect(() => {
    if (!enabled) return;
    if (uid !== me) { uid = me; count = 0; lastAt = 0; }
    subs.add(set);
    set(count);
    if (Date.now() - lastAt > 20e3) void refreshNewLeads();
    timer ??= setInterval(() => { if (subs.size && document.visibilityState === 'visible') void refreshNewLeads(); }, 60e3);
    return () => { subs.delete(set); };
  }, [me, enabled]);
  return enabled ? n : 0;
}
