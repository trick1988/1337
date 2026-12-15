// Schlüssel: Bezeichnungen, Status, Filter, Gruppen pro Objekt, Kennzahlen, CSV und QR-Adresse (ohne React, mit tests/schluessel.test.mjs geprüft)
import type { KeyItem, KeyKind, KeyMove, KeyMoveKind, KeyStatus } from '../../lib/data';
import { dateCH, dayCH, dtCH, fromLocalInput, localInput, timeCH } from '../wachbuch/wachbuch';

export { dateCH, dayCH, dtCH, fromLocalInput, localInput, timeCH };

/** Für die Suche: klein und ohne Umlaut-Punkte («Büro» findet man auch mit «buro») */
const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss');

/** Nummer auf dem Etikett: S-12 */
export const fmtKey = (no: number) => `S-${no}`;

export const KIND: Record<KeyKind, string> = {
  schluessel: 'Schlüssel', bund: 'Schlüsselbund', badge: 'Badge', karte: 'Zutrittskarte', fernbedienung: 'Fernbedienung', code: 'Code / Zahlenschloss', andere: 'Anderes'
};
export const KINDS: KeyKind[] = ['schluessel', 'bund', 'badge', 'karte', 'fernbedienung', 'code', 'andere'];

/** Status: Bezeichnung und Farbe der Pille */
export const STATUS: Record<KeyStatus, [string, string]> = {
  da: ['Im Tresor', 'blue'], aus: ['Ausgegeben', 'amber'], verloren: ['Verloren', 'red'], kunde: ['Beim Kunden', '']
};

export const MOVE: Record<KeyMoveKind, string> = {
  neu: 'Erfasst', geaendert: 'Geändert', ausgabe: 'Ausgegeben', rueckgabe: 'Zurück im Tresor', uebergabe: 'Übergeben', verloren: 'Verloren gemeldet',
  gefunden: 'Gefunden', vom_kunden: 'Vom Kunden übernommen', an_kunde: 'Dem Kunden zurückgegeben', kontrolle: 'Inventur: vorhanden'
};

/** Rückgabe überfällig? */
export const overdue = (k: Pick<KeyItem, 'status' | 'due_at'>, now: number) => k.status === 'aus' && !!k.due_at && Date.parse(k.due_at) < now;

/** Wo der Schlüssel ist, in einem Satz */
export function whereText(k: KeyItem, now: number): string {
  if (k.status === 'da') return k.storage ? `Im Tresor · ${k.storage}` : 'Im Tresor';
  if (k.status === 'verloren') return 'Als verloren gemeldet';
  if (k.status === 'kunde') return `Beim Kunden${k.holder_name ? ` (${k.holder_name})` : ''}${k.out_at ? ` seit ${dateCH(dayCH(k.out_at))}` : ''}`;
  const bis = k.due_at ? `${overdue(k, now) ? 'überfällig seit' : 'zurück bis'} ${dtCH(k.due_at)}` : '';
  return [`Bei ${k.holder_name || 'unbekannt'}`, k.out_at ? `seit ${dtCH(k.out_at)}` : '', bis].filter(Boolean).join(' · ');
}

/** Ein Eintrag im Verlauf, in einem Satz */
export function moveText(m: KeyMove): string {
  const due = m.due_at ? ` (zurück bis ${dtCH(m.due_at)})` : '';
  switch (m.kind) {
    case 'ausgabe': return `Ausgegeben an ${m.to_name}${due}`;
    case 'uebergabe': return `Übergeben von ${m.from_name || 'unbekannt'} an ${m.to_name}`;
    case 'rueckgabe': return `Zurück im Tresor${m.from_name ? ` (war bei ${m.from_name})` : ''}`;
    case 'verloren': return `Verloren gemeldet${m.from_name ? ` (war bei ${m.from_name})` : ''}`;
    case 'vom_kunden': return `Vom Kunden übernommen${m.from_name ? ` (${m.from_name})` : ''}`;
    case 'an_kunde': return `Dem Kunden zurückgegeben${m.to_name ? ` (${m.to_name})` : ''}`;
    default: return MOVE[m.kind];
  }
}

export interface KeyStats { da: number; aus: number; overdue: number; lost: number; kunde: number; mine: number }
export function keyStats(list: KeyItem[], me: string, now: number): KeyStats {
  const s: KeyStats = { da: 0, aus: 0, overdue: 0, lost: 0, kunde: 0, mine: 0 };
  for (const k of list) {
    if (k.status === 'da') s.da++;
    else if (k.status === 'aus') { s.aus++; if (overdue(k, now)) s.overdue++; if (k.holder_id === me) s.mine++; }
    else if (k.status === 'verloren') s.lost++;
    else s.kunde++;
  }
  return s;
}

export type StatusFilter = '' | KeyStatus | 'ueberfaellig' | 'mine' | 'aktiv';
export const STATUS_FILTERS: [StatusFilter, string][] = [
  ['aktiv', 'Alle bei uns'], ['da', 'Im Tresor'], ['aus', 'Ausgegeben'], ['ueberfaellig', 'Überfällig'], ['mine', 'Meine Schlüssel'],
  ['verloren', 'Verloren'], ['kunde', 'Beim Kunden'], ['', 'Alle, auch zurückgegebene']
];
export interface KeyFilter { status: StatusFilter; object: string; q: string }
export const NO_FILTER: KeyFilter = { status: 'aktiv', object: '', q: '' };

/** Filter: Status, Objekt (Kunden-ID oder «ohne»), Suche (Nummer, Bezeichnung, Aufbewahrung, Person, Objekt; auch ohne Umlaute) */
export function filterKeys<T extends KeyItem>(list: T[], f: KeyFilter, me: string, now: number): T[] {
  const words = fold(f.q).split(/\s+/).filter(Boolean);
  return list.filter((k) => {
    if (f.status === 'aktiv' && k.status === 'kunde') return false;
    if (f.status === 'ueberfaellig' && !overdue(k, now)) return false;
    if (f.status === 'mine' && !(k.status === 'aus' && k.holder_id === me)) return false;
    if ((f.status === 'da' || f.status === 'aus' || f.status === 'verloren' || f.status === 'kunde') && k.status !== f.status) return false;
    if (f.object === 'ohne' ? !!k.customer_id || !!k.object_name : f.object && k.customer_id !== f.object) return false;
    if (words.length) {
      const hay = fold([fmtKey(k.no), String(k.no), k.label, k.storage, k.holder_name, k.object_name, KIND[k.kind], k.notes].join(' '));
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return true;
  });
}

/** Nach Objekt gruppieren (Objekte nach Name, «Ohne Objekt» am Schluss), innerhalb nach Nummer */
export function byObject<T extends KeyItem>(list: T[]): { object: string; keys: T[] }[] {
  const m = new Map<string, T[]>();
  for (const k of list) {
    const o = k.object_name || '';
    if (!m.has(o)) m.set(o, []);
    m.get(o)!.push(k);
  }
  return [...m.entries()]
    .sort(([a], [b]) => (!a ? 1 : !b ? -1 : a.localeCompare(b, 'de-CH')))
    .map(([object, keys]) => ({ object, keys: keys.sort((x, y) => x.no - y.no) }));
}

/** Zuletzt in der Inventur bestätigt: «nie» oder vor wie vielen Tagen */
export function checkedText(k: Pick<KeyItem, 'checked_at'>, now: number): string {
  if (!k.checked_at) return 'Noch nie in der Inventur';
  const d = Math.floor((now - Date.parse(k.checked_at)) / 864e5);
  return `Inventur ${d <= 0 ? 'heute' : d === 1 ? 'gestern' : `vor ${d} Tagen`}`;
}

/** Rückgabe-Vorschläge für die Ausgabe: heute Abend, morgen früh und abend, in einer Woche (Zeitpunkte als ISO, Schweizer Zeit) */
export function duePresets(now: number): [string, string][] {
  const day = dayCH(new Date(now).toISOString());
  const add = (n: number) => new Date(Date.parse(day + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const list: [string, string][] = [];
  const tonight = fromLocalInput(`${day}T18:00`);
  if (Date.parse(tonight) > now + 30 * 60e3) list.push(['Heute 18:00', tonight]);
  list.push(['Morgen 08:00', fromLocalInput(`${add(1)}T08:00`)]);
  list.push(['Morgen 18:00', fromLocalInput(`${add(1)}T18:00`)]);
  list.push(['In einer Woche', fromLocalInput(`${add(7)}T18:00`)]);
  return list;
}

const cell = (v: string | number) => {
  const s = String(v ?? '');
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** CSV für Excel (Semikolon, mit BOM) */
export function keysCsv(list: KeyItem[], now: number): string {
  const head = ['Nr.', 'Bezeichnung', 'Art', 'Anzahl', 'Objekt', 'Aufbewahrung', 'Status', 'Bei', 'Seit', 'Zurück bis', 'Letzte Inventur', 'Notiz'];
  const rows = list.map((k) => [fmtKey(k.no), k.label, KIND[k.kind], k.qty, k.object_name, k.storage, overdue(k, now) ? 'Überfällig' : STATUS[k.status][0],
    k.status === 'aus' || k.status === 'kunde' ? k.holder_name : '', k.out_at && k.status !== 'da' ? dtCH(k.out_at) : '', k.due_at ? dtCH(k.due_at) : '',
    k.checked_at ? dateCH(dayCH(k.checked_at)) : '', k.notes.replace(/\s+/g, ' ')]);
  return '﻿' + [head, ...rows].map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n';
}

/** Adresse im QR-Code des Etiketts: öffnet den Schlüssel in Trick2 (#/s/ID). Die ID verrät weder Kunde noch Adresse. */
export function keyUrl(base: string, id: string) {
  const b = base.replace(/[#?].*$/, '');
  return `${/\.html?$/.test(b) || b.endsWith('/') ? b : b + '/'}#/s/${id}`;
}
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
/** Schlüssel aus dem Inhalt eines QR-Codes (Adresse) oder einer Eingabe («S-12», «12») lesen */
export function readKey(text: string): { id: string } | { no: number } | null {
  const t = text.trim();
  const m = t.match(/#\/s\/([0-9a-f-]{36})/i) ?? (UUID.test(t) && t.length <= 40 ? [t, t.match(UUID)![0]] : null);
  if (m) return { id: m[1].toLowerCase() };
  const n = t.match(/^\s*s?\s*-?\s*(\d{1,6})\s*$/i);
  return n ? { no: Number(n[1]) } : null;
}
