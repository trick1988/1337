// Trick2 · Texte der Push-Nachrichten (ohne Abhängigkeiten: läuft in der Edge Function trick2-push und in der App)
// Die Datenbank legt Mitteilungen strukturiert ab (push_outbox in 0031_push.sql): Art, Vorgang, Datensatz und Angaben.
// Hier werden sie zu Text: mehrere Änderungen am selben Einsatz werden zu einer, mehrere Mitteilungen an dieselbe
// Person zu einer Push-Nachricht («5 Änderungen in Ihrer Planung»).

export type PushKind = 'job' | 'shift' | 'zone' | 'test';
export type PushOp = 'new' | 'moved' | 'changed' | 'removed' | 'cancelled' | 'test' | 'done';
export interface PushMsg {
  id?: number;
  kind: PushKind;
  op: PushOp;
  ref: string | null;
  data: Record<string, unknown>;
  created_at?: string;
}
export interface PushText { title: string; body: string; url: string }
export interface PushPayload extends PushText { tag: string }

const DAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const s = (v: unknown) => (v == null ? '' : String(v)).trim();
const hm = (v: unknown) => s(v).slice(0, 5);

/** «Mo 12.12.» aus 2026-12-14 */
export function dayCH(iso: unknown): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s(iso));
  if (!m) return '';
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return `${DAYS[d.getUTCDay()]} ${m[3]}.${m[2]}.`;
}
const when = (d: Record<string, unknown>) =>
  [dayCH(d.date), [hm(d.start), hm(d.end)].filter(Boolean).join('–')].filter(Boolean).join(' ');
const join = (...parts: unknown[]) => parts.map(s).filter(Boolean).join(' · ');

/** Wohin die Nachricht beim Antippen führt */
export function urlOf(m: PushMsg): string {
  if (m.kind === 'job') return m.ref && m.op !== 'removed' ? `/m/einsatzplanung/auftrag/${m.ref}` : '/m/einsatzplanung';
  if (m.kind === 'shift') return '/m/personalplanung';
  if (m.kind === 'zone') return '/m/mitarbeiterbereich';
  return '/';
}

/** Eine Mitteilung als Titel und Text */
export function render(m: PushMsg): PushText {
  const d = m.data ?? {};
  const url = urlOf(m);
  if (m.kind === 'job') {
    const title = { new: 'Neuer Einsatz', moved: 'Einsatz verschoben', changed: 'Einsatz geändert', removed: 'Einsatz entfernt', cancelled: 'Einsatz abgesagt', test: 'Einsatz', done: 'Auftrag erledigt' }[m.op];
    // «Meldung an …» nach dem Einsatz (0040_meldung.sql): wer ihn abgeschlossen hat
    if (m.op === 'done') return { title, body: join(d.title, when(d), d.place, d.by ? `gemeldet von ${s(d.by)}` : ''), url };
    const from = m.op === 'moved' && d.from_date ? `bisher ${[dayCH(d.from_date), hm(d.from_start)].filter(Boolean).join(' ')}` : '';
    return { title, body: join(d.title, when(d), d.place, from), url };
  }
  if (m.kind === 'shift') {
    const title = { new: 'Neue Schicht', moved: 'Schicht verschoben', changed: 'Schicht geändert', removed: 'Schicht gelöscht', cancelled: 'Schicht gelöscht', test: 'Schicht', done: 'Schicht' }[m.op];
    const from = m.op === 'moved' && d.from_date ? `bisher ${when({ date: d.from_date, start: d.from_start, end: d.from_end })}` : '';
    return { title, body: join(when(d), d.label, from), url };
  }
  if (m.kind === 'zone') {
    if (m.op === 'removed') return { title: 'Zonenplan zurückgezogen', body: join(`Plan «${s(d.plan)}»`, 'Sie sind für keine Fläche mehr zuständig.'), url };
    return { title: m.op === 'new' ? 'Neuer Zonenplan' : 'Zonenplan aktualisiert', body: join(`Plan «${s(d.plan)}»`, d.zones ? `Ihre Flächen: ${s(d.zones)}` : '', 'unter «Dokumente»'), url };
  }
  return { title: 'Trick2', body: s(d.text) || 'Push-Nachrichten sind auf diesem Gerät eingeschaltet.', url };
}

/**
 * Mehrere Mitteilungen zum selben Einsatz, zur selben Schicht oder zum selben Plan (in zeitlicher Reihenfolge)
 * zu einer zusammenfassen: neu + geändert = neu (mit den letzten Angaben), neu + entfernt = nichts,
 * entfernt + neu = geändert, verschoben bleibt verschoben (bisheriges Datum der ersten Mitteilung).
 */
export function merge(msgs: PushMsg[]): PushMsg[] {
  const sorted = [...msgs].sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? '') || (a.id ?? 0) - (b.id ?? 0));
  const out: (PushMsg | null)[] = [];
  const at = new Map<string, number>();
  for (const m of sorted) {
    // «erledigt» bleibt eine eigene Mitteilung (nicht mit Änderungen am Einsatz zusammengefasst)
    const key = m.ref ? `${m.kind}:${m.ref}${m.op === 'done' ? ':done' : ''}` : null;
    const i = key != null ? at.get(key) : undefined;
    const prev = i != null ? out[i] : null;
    if (i == null || key == null) { if (key) at.set(key, out.length); out.push(m); continue; }
    if (!prev) { out[i] = m.op === 'new' ? m : m.op === 'removed' || m.op === 'cancelled' ? null : m; continue; }
    out[i] = combine(prev, m);
  }
  return out.filter((m): m is PushMsg => !!m);
}

function combine(a: PushMsg, b: PushMsg): PushMsg | null {
  const gone = (o: PushOp) => o === 'removed' || o === 'cancelled';
  if (a.op === 'new') return gone(b.op) ? null : { ...b, op: 'new', data: b.data };
  if (gone(a.op)) return gone(b.op) ? b : { ...b, op: 'changed' };
  if (gone(b.op)) return b;
  // geändert oder verschoben: bisheriger Termin aus der ersten Mitteilung
  const moved = a.op === 'moved' || b.op === 'moved';
  const data = moved ? { ...b.data, from_date: a.data.from_date ?? b.data.from_date, from_start: a.data.from_start ?? b.data.from_start, from_end: a.data.from_end ?? b.data.from_end } : b.data;
  if (moved && data.from_date === data.date && data.from_start === data.start && (data.from_end ?? data.end) === data.end) return { ...b, op: 'changed', data };
  return { ...b, op: moved ? 'moved' : b.op, data };
}

/** Eine Push-Nachricht für alle offenen Mitteilungen einer Person (null: nichts mehr zu melden) */
export function compose(msgs: PushMsg[]): PushPayload | null {
  const list = merge(msgs);
  if (!list.length) return null;
  if (list.length === 1) {
    const t = render(list[0]);
    return { ...t, tag: list[0].ref ? `${list[0].kind}-${list[0].ref}` : `trick2-${list[0].kind}` };
  }
  const texts = list.map(render);
  const kinds = new Set(list.map((m) => m.kind));
  const ops = new Set(list.map((m) => m.op));
  const n = list.length;
  let title = `${n} Änderungen in Ihrer Planung`;
  if (kinds.size === 1 && ops.size === 1) {
    const k = list[0].kind, o = list[0].op;
    if (k === 'shift') title = o === 'new' ? `${n} neue Schichten` : o === 'removed' ? `${n} Schichten gelöscht` : `${n} Schichten geändert`;
    if (k === 'job') title = o === 'done' ? `${n} Aufträge erledigt` : o === 'new' ? `${n} neue Einsätze` : o === 'removed' ? `${n} Einsätze entfernt` : o === 'cancelled' ? `${n} Einsätze abgesagt` : `${n} Einsätze geändert`;
    if (k === 'zone') title = `${n} Zonenpläne`;
  }
  const lines = texts.slice(0, 4).map((t) => `${t.title}: ${t.body}`);
  if (n > 4) lines.push(`und ${n - 4} weitere`);
  const url = kinds.size === 1 ? urlOf({ ...list[0], ref: null }) : '/';
  return { title, body: lines.join('\n'), url, tag: `trick2-${[...kinds].sort().join('-')}` };
}
