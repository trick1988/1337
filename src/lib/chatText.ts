import type { Channel, Message } from './data';
import { firstName, localISO } from './format';
import { addDays, today } from '../modules/shared';

/** Gemeinsame Texte für die Chatliste (Modul «Interne Nachrichten» und Nachrichten-Symbol oben) */
export const ICON_CHAT = 'M21 12a8 8 0 0 1-12 7l-6 2 2-6A8 8 0 1 1 21 12';
export const ICON_GROUP = 'M16 21v-2a4 4 0 0 0-8 0v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M20 21v-2a3.5 3.5 0 0 0-2.5-3.4M16.5 3.3a4 4 0 0 1 0 7.4M4 21v-2a3.5 3.5 0 0 1 2.5-3.4M7.5 3.3a4 4 0 0 0 0 7.4';

export const clock = (iso: string) => new Date(iso).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' });

/** Zeitpunkt in der Liste: heute die Uhrzeit, gestern «Gestern», sonst das Datum */
export const when = (iso: string) => {
  const d = localISO(new Date(iso));
  return d === today() ? clock(iso) : d === addDays(today(), -1) ? 'Gestern' : new Date(iso).toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit' });
};

/** Titel eines Chats: im Direktchat der Name der anderen Person */
export const chatTitle = (ch: Channel, members: string[], uid: string, name: (id: string) => string) => {
  const other = members.find((x) => x !== uid);
  return ch.kind === 'direkt' ? (other ? name(other) : 'Direktchat') : ch.name ?? 'Gruppe';
};

/** Vorschau der letzten Nachricht («Sie: …», in Gruppen mit Vorname) */
export const chatPreview = (last: Message | undefined, kind: Channel['kind'], uid: string, name: (id: string) => string, member: boolean) => {
  if (!last) return member ? 'Noch keine Nachrichten' : 'Sie sind nicht Mitglied';
  const mine = last.sender_id === uid;
  const who = mine ? 'Sie' : kind === 'direkt' ? '' : firstName(name(last.sender_id));
  return `${who}${mine || kind !== 'direkt' ? ': ' : ''}${last.body}`;
};
