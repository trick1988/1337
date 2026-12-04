import { useEffect, useState } from 'react';
import { backend } from './backend';
import type { ChannelMember, Message } from './data';

/**
 * Ungelesene Nachrichten: ein gemeinsamer Abfragezyklus für Menü und Kachel.
 * Abfrage alle 30 s, nur solange die Seite sichtbar ist (spart Gratis-Kontingent).
 */
type Fn = (n: Record<string, number>) => void;
const subs = new Set<Fn>();
let state: Record<string, number> = {};
let uid = '';
let timer: ReturnType<typeof setInterval> | undefined;

export const after = (a: string, b: string) => Date.parse(a) > Date.parse(b);

/** Ungelesen pro Kanal aus Mitgliedschaften und neuesten Nachrichten */
export function countUnread(me: string, members: ChannelMember[], msgs: Message[]) {
  const last = new Map(members.filter((m) => m.profile_id === me).map((m) => [m.channel_id, m.last_read]));
  const out: Record<string, number> = {};
  for (const m of msgs) {
    const lr = last.get(m.channel_id);
    if (lr && m.sender_id !== me && after(m.created_at, lr)) out[m.channel_id] = (out[m.channel_id] ?? 0) + 1;
  }
  return out;
}

let lastAt = 0;
export async function refreshUnread() {
  if (!uid) return;
  lastAt = Date.now();
  try {
    const [mem, msgs] = await Promise.all([
      backend.list<ChannelMember>('channel_members', { eq: { profile_id: uid } }),
      backend.list<Message>('messages', { order: ['created_at', 'desc'], limit: 300 })
    ]);
    state = countUnread(uid, mem, msgs);
    subs.forEach((f) => f(state));
  } catch { /* offline: alten Stand behalten */ }
}

/** Anzahl ungelesener Nachrichten total (0 wenn kein Zugriff) */
export function useUnread(me: string, enabled: boolean) {
  const [s, set] = useState(state);
  useEffect(() => {
    if (!enabled) return;
    if (uid !== me) { uid = me; state = {}; lastAt = 0; }
    subs.add(set);
    set(state);
    if (Date.now() - lastAt > 20e3) void refreshUnread();
    timer ??= setInterval(() => { if (subs.size && document.visibilityState === 'visible') void refreshUnread(); }, 30e3);
    return () => { subs.delete(set); };
  }, [me, enabled]);
  return enabled ? Object.values(s).reduce((a, b) => a + b, 0) : 0;
}
