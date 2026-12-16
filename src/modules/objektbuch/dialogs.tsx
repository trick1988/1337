// Objektbuch: Objektbuch erfassen und bearbeiten, Raum erfassen (auch mehrere nacheinander), Räume aus Excel einfügen, Leistung mit
// Intervall und Zeit erfassen, Standardleistungen pro Raumart übernehmen. Die Regeln setzt die Datenbank: 0042_objektbuch.sql.
import { useMemo, useState } from 'react';
import { ErrorBox, Modal } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { Customer, FloorCover, ObjBook, ObjRoom, ObjTask, RoomKind, Site, TaskFreq } from '../../lib/data';
import { WD_LONG } from '../shared';
import {
  CATALOG, COVER, COVERS, FREQ, FREQS, PRESETS, ROOM_KIND, ROOM_KINDS, catalogFor, catalogRow, execMinutes, fmtArea, fmtHours, fmtMin, fmtNum,
  freqText, normInterval, parseNum, parseRooms, perMonth, roomLabel, samePreset, scopeText, sortRooms, taskWarn, type Interval
} from './objektbuch';

const msg = (e: unknown) => (e as Error).message;
const FLOORS = ['2. UG', '1. UG', 'UG', 'EG', '1. OG', '2. OG', '3. OG', '4. OG', 'DG'];

function ObjectPicker({ customers, sites, customer, site, onChange }: {
  customers: Customer[]; sites: Site[]; customer: string; site: string; onChange: (c: string, s: string) => void;
}) {
  const own = sites.filter((s) => s.customer_id === customer);
  return (
    <div className="row2">
      <div className="fl"><label htmlFor="ob-cust">Objekt (Kunde)</label>
        <select id="ob-cust" value={customer} onChange={(e) => onChange(e.target.value, '')}>
          <option value="">Ohne Objekt</option>
          {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select></div>
      <div className="fl"><label htmlFor="ob-site">Einsatzort</label>
        <select id="ob-site" value={site} onChange={(e) => onChange(customer, e.target.value)} disabled={!own.length}>
          <option value="">{own.length ? 'Ganzes Objekt' : '–'}</option>
          {own.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select></div>
    </div>
  );
}

// ---------- Objektbuch ----------
export function BookDialog({ initial, customers, sites, onClose, onDone }: {
  initial?: ObjBook; customers: Customer[]; sites: Site[]; onClose: () => void; onDone: (b: ObjBook, text: string) => void;
}) {
  const [f, setF] = useState({
    title: initial?.title ?? 'Unterhaltsreinigung', customer_id: initial?.customer_id ?? '', site_id: initial?.site_id ?? '', contact: initial?.contact ?? '',
    access: initial?.access ?? '', work_hours: initial?.work_hours ?? '', waste: initial?.waste ?? '', storage: initial?.storage ?? '', notes: initial?.notes ?? '',
    active: initial?.active ?? true
  });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (o: Partial<typeof f>) => setF((x) => ({ ...x, ...o }));
  async function save() {
    setErr(null);
    if (f.title.trim().length < 2) { setErr('Bitte einen Titel angeben, z. B. «Unterhaltsreinigung».'); return; }
    setBusy(true);
    try {
      const row = { ...f, title: f.title.trim(), customer_id: f.customer_id || null, site_id: f.site_id || null };
      let b: ObjBook;
      if (initial) { await backend.update('obj_books', initial.id, row); b = { ...initial, ...row } as ObjBook; }
      else b = await backend.insert<ObjBook>('obj_books', row);
      onDone(b, initial ? 'Objektbuch gespeichert.' : 'Objektbuch erfasst. Erfassen Sie jetzt die Räume.');
    } catch (e) { setErr(msg(e)); setBusy(false); }
  }
  const area = (id: string, label: string, k: 'contact' | 'access' | 'waste' | 'storage' | 'notes', max: number, ph: string, hint?: string) => (
    <div className="fl"><label htmlFor={id}>{label}</label>
      <textarea id={id} rows={2} value={f[k]} onChange={(e) => set({ [k]: e.target.value })} maxLength={max} placeholder={ph} />
      {hint && <span className="muted small">{hint}</span>}</div>
  );
  return (
    <Modal title={initial ? 'Objektbuch bearbeiten' : 'Neues Objektbuch'} onClose={onClose} wide footer={<>
      <span className="sp" />
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn pri" onClick={() => void save()} disabled={busy}>{busy ? 'Wird gespeichert …' : 'Speichern'}</button>
    </>}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="fl"><label htmlFor="ob-title">Titel *</label>
          <input id="ob-title" value={f.title} onChange={(e) => set({ title: e.target.value })} maxLength={120} placeholder="z. B. Unterhaltsreinigung Büros" /></div>
        <ObjectPicker customers={customers} sites={sites} customer={f.customer_id} site={f.site_id} onChange={(c, s) => set({ customer_id: c, site_id: s })} />
        <div className="row2">
          <div className="fl"><label htmlFor="ob-hours">Reinigungszeiten</label>
            <input id="ob-hours" value={f.work_hours} onChange={(e) => set({ work_hours: e.target.value })} maxLength={300} placeholder="z. B. Mo–Fr ab 18 Uhr" /></div>
          {area('ob-contact', 'Kontakt vor Ort', 'contact', 500, 'Name, Telefon')}
        </div>
        {area('ob-access', 'Zutritt, Schlüssel, Alarm', 'access', 1000, 'z. B. Badge beim Empfang, Alarm beim Eingang ausschalten', 'Keine Alarm- oder Türcodes eintragen.')}
        <div className="row2">
          {area('ob-waste', 'Entsorgung', 'waste', 1000, 'z. B. Container im Hof, Altpapier dienstags')}
          {area('ob-storage', 'Putzraum, Material, Wasser', 'storage', 500, 'z. B. Putzraum UG, Material im Schrank links')}
        </div>
        {area('ob-notes', 'Notizen', 'notes', 4000, 'Besonderheiten des Objekts')}
        {initial && <label className="check"><input type="checkbox" checked={f.active} onChange={(e) => set({ active: e.target.checked })} /> Aktiv (inaktive Objektbücher sind in der Liste ausgeblendet)</label>}
        <ErrorBox msg={err} />
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

// ---------- Raum ----------
export function RoomDialog({ book, initial, rooms, onClose, onDone }: {
  book: ObjBook; initial?: ObjRoom; rooms: ObjRoom[]; onClose: () => void; onDone: (text: string, again: boolean) => void;
}) {
  const [f, setF] = useState({
    floor: initial?.floor ?? rooms[rooms.length - 1]?.floor ?? 'EG', name: initial?.name ?? '', kind: initial?.kind ?? rooms[rooms.length - 1]?.kind ?? 'buero' as RoomKind,
    area: initial?.area != null ? String(initial.area) : '', cover: initial?.cover ?? '' as FloorCover, notes: initial?.notes ?? ''
  });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [count, setCount] = useState(0);
  const set = (o: Partial<typeof f>) => setF((x) => ({ ...x, ...o }));
  const floors = [...new Set([...rooms.map((r) => r.floor).filter(Boolean), ...FLOORS])];
  async function save(again: boolean) {
    setErr(null);
    const area = f.area.trim() ? parseNum(f.area.replace(/m(²|2)/gi, '')) : null;
    if (!f.name.trim()) { setErr('Bitte den Raum angeben, z. B. «Büro 1.04».'); return; }
    if (f.area.trim() && (area == null || area <= 0)) { setErr('Bitte die Fläche als Zahl in m² angeben, z. B. 24.5.'); return; }
    setBusy(true);
    try {
      const row = { floor: f.floor.trim(), name: f.name.trim(), kind: f.kind, area, cover: f.cover, notes: f.notes.trim() };
      if (initial) await backend.update('obj_rooms', initial.id, row);
      else await backend.insert('obj_rooms', { ...row, book_id: book.id, sort: rooms.length + count + 1 });
      const text = initial ? `${row.name} gespeichert.` : `${row.name} erfasst.`;
      if (again) { setCount((n) => n + 1); setF((x) => ({ ...x, name: '', area: '', notes: '' })); setBusy(false); onDone(text, true); return; }
      onDone(text, false);
    } catch (e) { setErr(msg(e)); setBusy(false); }
  }
  return (
    <Modal title={initial ? `${initial.name} bearbeiten` : 'Raum erfassen'} onClose={onClose} footer={<>
      <span className="sp" />
      <button className="btn" onClick={onClose}>{count ? 'Fertig' : 'Abbrechen'}</button>
      {!initial && <button className="btn" onClick={() => void save(true)} disabled={busy}>Speichern + weiterer Raum</button>}
      <button className="btn pri" onClick={() => void save(false)} disabled={busy}>{busy ? 'Wird gespeichert …' : 'Speichern'}</button>
    </>}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); void save(!initial); }}>
        {count > 0 && <p className="muted small">{count === 1 ? '1 Raum' : `${count} Räume`} erfasst. Geschoss und Raumart bleiben für den nächsten Raum.</p>}
        <div className="row2">
          <div className="fl"><label htmlFor="ob-floor">Geschoss</label>
            <input id="ob-floor" value={f.floor} onChange={(e) => set({ floor: e.target.value })} maxLength={40} list="ob-floors" placeholder="EG" />
            <datalist id="ob-floors">{floors.map((x) => <option key={x} value={x} />)}</datalist></div>
          <div className="fl"><label htmlFor="ob-room">Raum *</label>
            <input id="ob-room" value={f.name} onChange={(e) => set({ name: e.target.value })} maxLength={120} placeholder="z. B. Büro 1.04" /></div>
        </div>
        <div className="row2">
          <div className="fl"><label htmlFor="ob-kind">Raumart</label>
            <select id="ob-kind" value={f.kind} onChange={(e) => set({ kind: e.target.value as RoomKind })}>
              {ROOM_KINDS.map((k) => <option key={k} value={k}>{ROOM_KIND[k]}</option>)}
            </select></div>
          <div className="fl"><label htmlFor="ob-area">Fläche (m²)</label>
            <input id="ob-area" inputMode="decimal" value={f.area} onChange={(e) => set({ area: e.target.value })} placeholder="z. B. 24.5" /></div>
        </div>
        <div className="row2">
          <div className="fl"><label htmlFor="ob-cover">Bodenbelag</label>
            <select id="ob-cover" value={f.cover} onChange={(e) => set({ cover: e.target.value as FloorCover })}>
              <option value="">–</option>
              {COVERS.map((k) => <option key={k} value={k}>{COVER[k]}</option>)}
            </select></div>
          <div className="fl"><label htmlFor="ob-rnotes">Bemerkung</label>
            <input id="ob-rnotes" value={f.notes} onChange={(e) => set({ notes: e.target.value })} maxLength={500} placeholder="z. B. nur Montag zugänglich" /></div>
        </div>
        <ErrorBox msg={err} />
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

// ---------- Räume einfügen ----------
export function RoomsImport({ book, rooms, onClose, onDone }: { book: ObjBook; rooms: ObjRoom[]; onClose: () => void; onDone: (text: string) => void }) {
  const [text, setText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const p = useMemo(() => parseRooms(text), [text]);
  async function save() {
    setErr(null); setBusy(true);
    let done = 0;
    try {
      for (const r of p.rooms) { await backend.insert('obj_rooms', { ...r, book_id: book.id, sort: rooms.length + ++done }); }
      onDone(done === 1 ? '1 Raum eingefügt.' : `${done} Räume eingefügt.`);
    } catch (e) { setErr(`${done ? `${done} Räume eingefügt, dann: ` : ''}${msg(e)}`); setBusy(false); }
  }
  return (
    <Modal title="Räume einfügen" onClose={onClose} wide footer={<>
      <span className="sp" />
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn pri" onClick={() => void save()} disabled={busy || !p.rooms.length}>
        {busy ? 'Wird eingefügt …' : p.rooms.length === 1 ? '1 Raum einfügen' : `${p.rooms.length} Räume einfügen`}</button>
    </>}>
      <div className="form">
        <p className="muted small">Kopieren Sie die Raumliste aus Excel (Spalten: Geschoss, Raum, Raumart, Fläche m², Bodenbelag, Bemerkung) oder schreiben Sie
          pro Zeile einen Raum, getrennt mit Strichpunkt. Fehlt die Raumart, erkennt Trick2 sie am Namen (z. B. «WC Damen» = Sanitär).</p>
        <div className="fl"><label htmlFor="ob-import">Räume</label>
          <textarea id="ob-import" rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder={'EG; Empfang; Eingang; 32; Platten\nEG; Büro 1; Büro; 24.5; Teppich\n1. OG; WC Herren; ; 8'} /></div>
        {p.errors.length > 0 && <ul className="small kylate">{p.errors.slice(0, 8).map((x) => <li key={x}>{x}</li>)}{p.errors.length > 8 && <li>… und {p.errors.length - 8} weitere</li>}</ul>}
        {p.rooms.length > 0 && (
          <div className="tblwrap"><table className="ltbl obtbl">
            <thead><tr><th>Geschoss</th><th>Raum</th><th>Raumart</th><th className="r">Fläche</th><th>Belag</th></tr></thead>
            <tbody>{p.rooms.slice(0, 50).map((r, i) => <tr key={i}><td>{r.floor || '–'}</td><td>{r.name}</td><td>{ROOM_KIND[r.kind]}</td><td className="r">{fmtArea(r.area)}</td><td>{COVER[r.cover]}</td></tr>)}</tbody>
          </table>{p.rooms.length > 50 && <p className="muted small">… und {p.rooms.length - 50} weitere Räume</p>}</div>
        )}
        <ErrorBox msg={err} />
      </div>
    </Modal>
  );
}

// ---------- Leistung ----------
type Scope = string; // 'o' | 'k:<Raumart>' | 'r:<Raum-ID>'
export function TaskDialog({ book, rooms, tasks, initial, scope, onClose, onDone }: {
  book: ObjBook; rooms: ObjRoom[]; tasks: ObjTask[]; initial?: ObjTask; scope?: Scope; onClose: () => void; onDone: (text: string) => void;
}) {
  const [sc, setSc] = useState<Scope>(initial ? (initial.room_id ? 'r:' + initial.room_id : initial.room_kind ? 'k:' + initial.room_kind : 'o') : scope ?? 'o');
  const [title, setTitle] = useState(initial?.title ?? '');
  const [iv, setIv] = useState<Interval>(initial ? normInterval(initial) : PRESETS[3].v);
  const [minutes, setMinutes] = useState(initial ? String(initial.minutes ?? 0) : '');
  const [perf, setPerf] = useState(initial?.perf != null ? String(initial.perf) : '');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const kinds = ROOM_KINDS.filter((k) => rooms.some((r) => r.kind === k));
  const room_id = sc.startsWith('r:') ? sc.slice(2) : null, room_kind = sc.startsWith('k:') ? sc.slice(2) as RoomKind : null;
  const m = minutes.trim() ? parseNum(minutes) : 0, pf = perf.trim() ? parseNum(perf) : null;
  const draft = { room_id, room_kind, minutes: m ?? 0, perf: pf, ...normInterval(iv) };
  const exec = execMinutes(draft, rooms), warn = taskWarn(draft, rooms);
  const titles = useMemo(() => [...new Set(Object.values(CATALOG).flat().map((c) => c.title))].sort((a, b) => a.localeCompare(b, 'de')), []);
  const toggleDay = (d: number) => setIv((x) => {
    const days = x.days.includes(d) ? x.days.filter((y) => y !== d) : [...x.days, d].sort((a, b) => a - b);
    return { ...x, days, times: days.length || x.times };
  });
  async function save() {
    setErr(null);
    if (title.trim().length < 2) { setErr('Bitte die Leistung beschreiben, z. B. «Boden feucht wischen».'); return; }
    if (minutes.trim() && (m == null || m < 0)) { setErr('Bitte die Minuten als Zahl angeben, z. B. 5.'); return; }
    if (perf.trim() && (pf == null || pf <= 0)) { setErr('Bitte den Leistungswert in m² pro Stunde angeben, z. B. 250.'); return; }
    setBusy(true);
    try {
      const row = { room_id, room_kind, title: title.trim(), ...normInterval(iv), minutes: m ?? 0, perf: pf, notes: notes.trim() };
      if (initial) await backend.update('obj_tasks', initial.id, row);
      else await backend.insert('obj_tasks', { ...row, book_id: book.id, sort: tasks.length + 1 });
      onDone(initial ? `«${row.title}» gespeichert.` : `«${row.title}» erfasst.`);
    } catch (e) { setErr(msg(e)); setBusy(false); }
  }
  const perScope = room_kind ? 'je Raum' : 'pro Ausführung';
  return (
    <Modal title={initial ? 'Leistung bearbeiten' : 'Leistung erfassen'} onClose={onClose} wide footer={<>
      <span className="sp" />
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn pri" onClick={() => void save()} disabled={busy}>{busy ? 'Wird gespeichert …' : 'Speichern'}</button>
    </>}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="fl"><label htmlFor="ob-scope">Gilt für</label>
          <select id="ob-scope" value={sc} onChange={(e) => setSc(e.target.value)}>
            <option value="o">Ganzes Objekt</option>
            {kinds.length > 0 && <optgroup label="Alle Räume einer Raumart">{kinds.map((k) => <option key={k} value={'k:' + k}>{scopeText({ room_id: null, room_kind: k }, rooms)}</option>)}</optgroup>}
            {rooms.length > 0 && <optgroup label="Ein Raum">{sortRooms(rooms).map((r) => <option key={r.id} value={'r:' + r.id}>{roomLabel(r)}</option>)}</optgroup>}
          </select></div>
        <div className="fl"><label htmlFor="ob-ttitle">Leistung *</label>
          <input id="ob-ttitle" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} list="ob-titles" placeholder="z. B. Boden feucht wischen" />
          <datalist id="ob-titles">{titles.map((x) => <option key={x} value={x} />)}</datalist></div>
        <fieldset className="obiv">
          <legend>Intervall: <b>{freqText(iv)}</b></legend>
          <div className="obpresets" role="group" aria-label="Schnellwahl">
            {PRESETS.map((p) => <button key={p.label} type="button" className={'btn sm' + (samePreset(p.v, iv) ? ' on' : '')} aria-pressed={samePreset(p.v, iv)} onClick={() => setIv(p.v)}>{p.label}</button>)}
          </div>
          <div className="row2">
            <div className="fl"><label htmlFor="ob-freq">Häufigkeit</label>
              <select id="ob-freq" value={iv.freq} onChange={(e) => { const freq = e.target.value as TaskFreq; setIv((x) => normInterval({ ...x, freq, days: freq === 'woche' ? (x.days.length ? x.days : [1]) : [] })); }}>
                {FREQS.map((k) => <option key={k} value={k}>{k === 'bedarf' ? 'Nach Bedarf' : `Mal ${FREQ[k]}`}</option>)}
              </select></div>
            {iv.freq !== 'bedarf' && (
              <div className="row2">
                <div className="fl"><label htmlFor="ob-times">Anzahl</label>
                  <input id="ob-times" type="number" min={1} max={iv.freq === 'woche' ? 7 : 31} value={iv.times} disabled={iv.freq === 'woche' && iv.days.length > 0}
                    onChange={(e) => setIv((x) => ({ ...x, times: Math.max(1, Number(e.target.value) || 1) }))} /></div>
                <div className="fl"><label htmlFor="ob-every">Alle … {iv.freq === 'woche' ? 'Wochen' : iv.freq === 'monat' ? 'Monate' : iv.freq === 'quartal' ? 'Quartale' : 'Jahre'}</label>
                  <input id="ob-every" type="number" min={1} max={12} value={iv.every} onChange={(e) => setIv((x) => ({ ...x, every: Math.min(12, Math.max(1, Number(e.target.value) || 1)) }))} /></div>
              </div>
            )}
          </div>
          {iv.freq === 'woche' && (
            <div className="obdays" role="group" aria-label="Wochentage">
              {WD_LONG.map((d, i) => <button key={d} type="button" className={'btn sm' + (iv.days.includes(i + 1) ? ' on' : '')} aria-pressed={iv.days.includes(i + 1)}
                aria-label={d} onClick={() => toggleDay(i + 1)}>{d.slice(0, 2)}</button>)}
              <span className="muted small">{iv.days.length ? 'An diesen Tagen (für den Wochenplan).' : 'Ohne Tage: Tag frei wählbar.'}</span>
            </div>
          )}
        </fieldset>
        <div className="row2">
          <div className="fl"><label htmlFor="ob-min">Minuten {perScope}</label>
            <input id="ob-min" inputMode="decimal" value={minutes} onChange={(e) => setMinutes(e.target.value)} placeholder="z. B. 5" />
            <span className="muted small">Feste Zeit{room_kind ? ', für jeden Raum dieser Art' : ''}.</span></div>
          <div className="fl"><label htmlFor="ob-perf">Leistungswert (m² pro Stunde)</label>
            <input id="ob-perf" inputMode="decimal" value={perf} onChange={(e) => setPerf(e.target.value)} placeholder="z. B. 250" />
            <span className="muted small">Zeit nach Fläche: m² ÷ Leistungswert.</span></div>
        </div>
        <div className="fl"><label htmlFor="ob-tnotes">Bemerkung</label>
          <input id="ob-tnotes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} placeholder="z. B. Mikrofasertuch blau" /></div>
        <p className={'obhint' + (warn ? ' warn' : '')}>
          {iv.freq === 'bedarf' ? <>Nach Bedarf: zählt nicht in die Stunden pro Monat.{exec > 0 && <> Zeit pro Ausführung {fmtMin(exec)}.</>}</>
            : <>Zeit pro Ausführung <b>{fmtMin(exec)}</b> · {fmtNum(perMonth(iv), 1)}× pro Monat · <b>{fmtHours(perMonth(iv) * exec)} pro Monat</b></>}
          {warn && <><br />{warn}</>}
        </p>
        <ErrorBox msg={err} />
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

// ---------- Standardleistungen ----------
export function CatalogDialog({ book, rooms, tasks, onClose, onDone }: { book: ObjBook; rooms: ObjRoom[]; tasks: ObjTask[]; onClose: () => void; onDone: (text: string) => void }) {
  const groups = useMemo(() => catalogFor(rooms, tasks), [rooms, tasks]);
  const [pick, setPick] = useState<Set<string>>(() => new Set(groups.flatMap((g) => g.items.filter((i) => !i.have).map((i) => `${g.key}|${i.title}`))));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const flip = (k: string) => setPick((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  async function save() {
    setErr(null); setBusy(true);
    let done = 0;
    try {
      for (const g of groups) for (const i of g.items) {
        if (!pick.has(`${g.key}|${i.title}`)) continue;
        await backend.insert('obj_tasks', { ...catalogRow(g.key, i, tasks.length + done + 1), book_id: book.id });
        done++;
      }
      onDone(done === 1 ? '1 Leistung übernommen. Passen Sie Intervall und Zeit ans Objekt an.' : `${done} Leistungen übernommen. Passen Sie Intervall und Zeit ans Objekt an.`);
    } catch (e) { setErr(`${done ? `${done} Leistungen übernommen, dann: ` : ''}${msg(e)}`); setBusy(false); }
  }
  return (
    <Modal title="Standardleistungen" onClose={onClose} wide footer={<>
      <span className="sp" />
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn pri" onClick={() => void save()} disabled={busy || !pick.size}>{busy ? 'Wird übernommen …' : pick.size === 1 ? '1 Leistung übernehmen' : `${pick.size} Leistungen übernehmen`}</button>
    </>}>
      <div className="form">
        <p className="muted small">Übliche Leistungen der Unterhaltsreinigung für die Raumarten in diesem Objekt, mit Richtwerten. Was es schon gibt, ist nicht angekreuzt.</p>
        {rooms.length === 0 && <p className="obhint warn">Noch keine Räume erfasst: Es stehen nur die Leistungen für das ganze Objekt zur Wahl.</p>}
        {groups.map((g) => (
          <fieldset key={g.key} className="obcat">
            <legend>{g.label}</legend>
            {g.items.map((i) => {
              const k = `${g.key}|${i.title}`;
              const iv = normInterval({ freq: i.freq, times: i.times ?? 1, every: i.every ?? 1, days: i.days ?? [] });
              const time = [i.minutes ? `${fmtNum(i.minutes, 1)} min${g.key === 'objekt' ? '' : ' je Raum'}` : '', i.perf ? `${fmtNum(i.perf, 0)} m²/h` : ''].filter(Boolean).join(' + ');
              return (
                <label key={k} className="check">
                  <input type="checkbox" checked={pick.has(k)} onChange={() => flip(k)} />
                  <span>{i.title} <span className="muted small">· {freqText(iv)} · {time}{i.have ? ' · gibt es schon' : ''}</span></span>
                </label>
              );
            })}
          </fieldset>
        ))}
        <ErrorBox msg={err} />
      </div>
    </Modal>
  );
}

