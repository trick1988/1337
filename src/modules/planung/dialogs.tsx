// Personalplanung: Dialoge für Schicht, Mehrfach-Einteilung, Gruppe und Schichtart
import { useState } from 'react';
import { useMe } from '../../auth/AuthContext';
import { Check, ErrorBox, Modal } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { AbsentPerson, Shift, ShiftBreak, ShiftGroup, ShiftType } from '../../lib/data';
import { dateCH } from '../../lib/format';
import { COLORS, WD, addDays, breakMin, checkShift, clash, fromMin, hm, hoursText, overnight, planDates, sortBreaks, span, timeText, toMin, workMin } from '../../lib/shifts';
import { canDelete } from '../../lib/modules';
import type { Employee } from '../../lib/types';
import { absentOn, absentPhrase } from '../personal/absences';

const COLOR_NAMES = ['Blau', 'Marineblau', 'Petrol', 'Grün', 'Orange', 'Rot', 'Violett', 'Pink'];
export interface Section { key: string; title: string; color: string; group: ShiftGroup | null; people: Employee[] }

/** Farbe wählen (8 Farben, gut unterscheidbar) */
function Swatches({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className="sp-swatches" role="radiogroup" aria-label="Farbe">
      {COLORS.map((c, i) => <button key={c} type="button" role="radio" aria-checked={value.toLowerCase() === c.toLowerCase()} aria-label={'Farbe ' + COLOR_NAMES[i]} className="sp-swatch" style={{ background: c }} onClick={() => onChange(c)} />)}
    </div>
  );
}

/** Pausen einer Schicht: wann und wie lange */
export function BreakEditor({ breaks, onChange, start, end }: { breaks: ShiftBreak[]; onChange: (b: ShiftBreak[]) => void; start: string; end: string }) {
  const opts = (m: number) => [...new Set([10, 15, 20, 30, 45, 60, 90, m])].sort((a, b) => a - b);
  const add = () => {
    const [a, b] = span({ start_time: start || '08:00', end_time: end || '17:00' });
    onChange([...breaks, { start: fromMin(Math.round((a + (b - a) / 2) / 15) * 15), minutes: 30 }]);
  };
  const set = (i: number, p: Partial<ShiftBreak>) => onChange(breaks.map((x, k) => (k === i ? { ...x, ...p } : x)));
  return (
    <div className="fl">
      <span className="flab">Pausen</span>
      {breaks.map((b, i) => (
        <div key={i} className="sp-brow">
          <input type="time" aria-label={`Pause ${i + 1} Beginn`} value={hm(b.start)} onChange={(e) => set(i, { start: e.target.value })} />
          <select aria-label={`Pause ${i + 1} Dauer`} value={b.minutes} onChange={(e) => set(i, { minutes: Number(e.target.value) })}>
            {opts(b.minutes).map((m) => <option key={m} value={m}>{m} Min.</option>)}
          </select>
          <span className="muted small">bis {fromMin(toMin(b.start) + b.minutes)}</span>
          <button type="button" className="iconbtn" aria-label={`Pause ${i + 1} entfernen`} onClick={() => onChange(breaks.filter((_, k) => k !== i))}>×</button>
        </div>
      ))}
      {!breaks.length && <p className="muted small">Keine Pause eingetragen.</p>}
      {breaks.length < 6 && <div><button type="button" className="btn sm" onClick={add}>+ Pause</button></div>}
    </div>
  );
}

/** Zeiten aus einer Schichtart übernehmen */
const fromType = (t: ShiftType | undefined) => (t ? { start_time: hm(t.start_time), end_time: hm(t.end_time), breaks: t.breaks.map((b) => ({ ...b })) } : null);

function Summary({ start, end, breaks }: { start: string; end: string; breaks: ShiftBreak[] }) {
  if (!start || !end || start === end) return null;
  const s = { start_time: start, end_time: end, breaks };
  return <p className="sp-sumline">Arbeitszeit <b>{hoursText(workMin(s))}</b> · Pausen {breakMin(breaks)} Min.{overnight(s) ? ' · endet am Folgetag' : ''}</p>;
}

/** Eine Schicht eintragen oder ändern */
export function ShiftDialog({ initial, preset, people, types, shifts, absent = [], onClose, onDone }: {
  initial?: Shift; preset?: { profile_id: string; date: string }; people: Employee[]; types: ShiftType[]; shifts: Shift[]; absent?: AbsentPerson[];
  onClose: () => void; onDone: (msg: string) => void;
}) {
  const mayDel = canDelete(useMe(), 'personalplanung');
  const t0 = types[0];
  const [f, setF] = useState(() => initial
    ? { profile_id: initial.profile_id, date: initial.date, type_id: initial.type_id ?? '', start_time: hm(initial.start_time), end_time: hm(initial.end_time), label: initial.label ?? '', note: initial.note ?? '', breaks: initial.breaks.map((b) => ({ ...b })) }
    : { profile_id: preset?.profile_id ?? people[0]?.id ?? '', date: preset?.date ?? '', type_id: t0?.id ?? '', label: '', note: '', ...(fromType(t0) ?? { start_time: '08:00', end_time: '17:00', breaks: [{ start: '12:00', minutes: 60 }] }) });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((o) => ({ ...o, [k]: v }));
  const who = people.find((p) => p.id === f.profile_id);
  const ab = f.date ? absentOn(absent, f.profile_id, f.date) : null;

  function pickType(id: string) {
    const t = types.find((x) => x.id === id);
    setF((o) => ({ ...o, type_id: id, ...(fromType(t) ?? {}) }));
  }
  async function save() {
    setErr(null);
    if (!f.profile_id || !f.date) { setErr('Bitte Person und Datum wählen.'); return; }
    const row = { profile_id: f.profile_id, date: f.date, type_id: f.type_id || null, start_time: f.start_time, end_time: f.end_time, label: f.label.trim() || null, note: f.note.trim() || null, breaks: sortBreaks(f.breaks, f.start_time) };
    const e = checkShift(row); if (e) { setErr(e); return; }
    const c = clash({ ...row, id: initial?.id }, shifts);
    if (c) { setErr(`${who?.full_name ?? 'Diese Person'} ist am ${dateCH(c.date)} schon von ${timeText(c)} eingeplant.`); return; }
    setBusy(true);
    try {
      if (initial) await backend.update('shifts', initial.id, row); else await backend.insert('shifts', row);
      onDone(`${initial ? 'Schicht geändert' : 'Schicht eingetragen'}: ${who?.full_name ?? ''}, ${dateCH(f.date)} ${timeText(row)}.`);
    } catch (x) { setErr((x as Error).message); setBusy(false); }
  }
  async function del() {
    if (!initial) return;
    if (!sure) { setSure(true); return; }
    setBusy(true);
    try { await backend.remove('shifts', initial.id); onDone('Schicht gelöscht.'); }
    catch (x) { setErr((x as Error).message); setBusy(false); }
  }
  return (
    <Modal title={initial ? 'Schicht bearbeiten' : 'Schicht eintragen'} onClose={onClose}
      footer={<>{initial && mayDel && <button className="btn danger" disabled={busy} onClick={() => void del()}>{sure ? 'Wirklich löschen?' : 'Löschen'}</button>}<button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="shf" disabled={busy}>Speichern</button></>}>
      <form id="shf" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="row2">
          <div className="fl"><label htmlFor="sh-p">Mitarbeiter/in</label>
            <select id="sh-p" value={f.profile_id} onChange={(e) => set('profile_id', e.target.value)}>{people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></div>
          <div className="fl"><label htmlFor="sh-d">Datum</label><input id="sh-d" type="date" required value={f.date} onChange={(e) => set('date', e.target.value)} /></div>
        </div>
        {ab && <p className="warn" role="status">{who?.full_name ?? 'Diese Person'} ist am {dateCH(f.date)} {absentPhrase(ab)}.</p>}
        <div className="fl"><label htmlFor="sh-t">Schichtart</label>
          <select id="sh-t" value={f.type_id} onChange={(e) => pickType(e.target.value)}>
            {types.map((t) => <option key={t.id} value={t.id}>{t.code} · {t.name} ({timeText(t)})</option>)}
            <option value="">Eigene Zeiten</option>
          </select></div>
        <div className="row3">
          <div className="fl"><label htmlFor="sh-s">Beginn</label><input id="sh-s" type="time" required value={f.start_time} onChange={(e) => set('start_time', e.target.value)} /></div>
          <div className="fl"><label htmlFor="sh-e">Ende</label><input id="sh-e" type="time" required value={f.end_time} onChange={(e) => set('end_time', e.target.value)} /></div>
          <div className="fl"><label htmlFor="sh-l">Bezeichnung</label><input id="sh-l" value={f.label} maxLength={40} onChange={(e) => set('label', e.target.value)} placeholder={f.type_id ? 'optional' : 'z. B. Pikett'} /></div>
        </div>
        <BreakEditor breaks={f.breaks} onChange={(b) => set('breaks', b)} start={f.start_time} end={f.end_time} />
        <Summary start={f.start_time} end={f.end_time} breaks={f.breaks} />
        <div className="fl"><label htmlFor="sh-n">Notiz für die Person</label><textarea id="sh-n" rows={2} maxLength={500} value={f.note} onChange={(e) => set('note', e.target.value)} placeholder="z. B. Treffpunkt Werkhof" /></div>
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}

/** Mehrere Personen über einen Zeitraum einteilen (Tag, Woche, Monat) */
export function BulkDialog({ sections, types, from, to, onClose, onDone }: {
  sections: Section[]; types: ShiftType[]; from: string; to: string; onClose: () => void; onDone: (msg: string) => void;
}) {
  const mayDel = canDelete(useMe(), 'personalplanung');
  const t0 = types[0];
  const [sel, setSel] = useState<Set<string>>(() => new Set(sections.length === 1 ? sections[0].people.map((p) => p.id) : []));
  const [f, setF] = useState({ from, to, days: [0, 1, 2, 3, 4], type_id: t0?.id ?? '', label: '', replace: false, ...(fromType(t0) ?? { start_time: '08:00', end_time: '17:00', breaks: [{ start: '12:00', minutes: 60 }] }) });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((o) => ({ ...o, [k]: v }));
  const dates = f.from && f.to && f.from <= f.to ? planDates(f.from, f.to, f.days) : [];
  const count = dates.length * sel.size;
  const toggle = (id: string, on: boolean) => setSel((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });

  async function save() {
    setErr(null);
    if (!sel.size) { setErr('Bitte mindestens eine Person wählen.'); return; }
    if (!dates.length) { setErr('Im gewählten Zeitraum liegt kein passender Wochentag.'); return; }
    if (count > 600) { setErr('Bitte höchstens 600 Schichten auf einmal eintragen (z. B. einen Monat).'); return; }
    const base = { type_id: f.type_id || null, start_time: f.start_time, end_time: f.end_time, label: f.label.trim() || null, note: null, breaks: sortBreaks(f.breaks, f.start_time) };
    const e = checkShift(base); if (e) { setErr(e); return; }
    setBusy('Wird eingetragen …');
    try {
      let placed = (await backend.list<Shift>('shifts', { gte: ['date', addDays(f.from, -1)], lte: ['date', addDays(f.to, 1)] })).filter((s) => sel.has(s.profile_id));
      let made = 0, skipped = 0, replaced = 0, i = 0;
      for (const pid of sel) {
        for (const d of dates) {
          setBusy(`Wird eingetragen … ${++i} von ${count}`);
          if (f.replace && mayDel) {
            for (const old of placed.filter((s) => s.profile_id === pid && s.date === d)) {
              await backend.remove('shifts', old.id); placed = placed.filter((x) => x.id !== old.id); replaced++;
            }
          }
          const row = { ...base, profile_id: pid, date: d };
          if (clash(row, placed)) { skipped++; continue; }
          try { placed.push(await backend.insert<Shift>('shifts', row)); made++; } catch { skipped++; }
        }
      }
      onDone(`${made} ${made === 1 ? 'Schicht' : 'Schichten'} eingetragen${replaced ? `, ${replaced} ersetzt` : ''}${skipped ? `, ${skipped} übersprungen (schon eingeplant)` : ''}.`);
    } catch (x) { setErr((x as Error).message); setBusy(null); }
  }
  return (
    <Modal title="Mitarbeitende einteilen" wide onClose={onClose}
      footer={<><span className="muted small sp-count">{busy ?? `${count} ${count === 1 ? 'Schicht' : 'Schichten'}`}</span><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="bulk" disabled={!!busy || !count}>Einteilen</button></>}>
      <form id="bulk" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="fl"><span className="flab">Wer?</span>
          <div className="sp-pick">
            {sections.map((s) => {
              const all = s.people.length > 0 && s.people.every((p) => sel.has(p.id));
              return (
                <div key={s.key}>
                  <h4><span><span className="sp-dot" style={{ background: s.color }} />{s.title}</span>
                    {s.people.length > 0 && <button type="button" className="linkbtn" onClick={() => s.people.forEach((p) => toggle(p.id, !all))}>{all ? 'keine' : `ganze ${s.title}`}</button>}</h4>
                  {s.people.map((p) => <label key={p.id} className="sp-pp"><Check on={sel.has(p.id)} onChange={(v) => toggle(p.id, v)} label={p.full_name} /> {p.full_name}</label>)}
                  {!s.people.length && <p className="muted small">Noch niemand in dieser Gruppe.</p>}
                </div>
              );
            })}
          </div>
        </div>
        <div className="row2">
          <div className="fl"><label htmlFor="bk-f">Von</label><input id="bk-f" type="date" required value={f.from} onChange={(e) => set('from', e.target.value)} /></div>
          <div className="fl"><label htmlFor="bk-t">Bis</label><input id="bk-t" type="date" required value={f.to} min={f.from} onChange={(e) => set('to', e.target.value)} /></div>
        </div>
        <div className="fl"><span className="flab">An diesen Wochentagen</span>
          <div className="sp-wd">{WD.map((w, i) => <button key={w} type="button" aria-pressed={f.days.includes(i)} onClick={() => set('days', f.days.includes(i) ? f.days.filter((x) => x !== i) : [...f.days, i])}>{w}</button>)}</div>
        </div>
        <div className="row3">
          <div className="fl"><label htmlFor="bk-y">Schichtart</label>
            <select id="bk-y" value={f.type_id} onChange={(e) => { const t = types.find((x) => x.id === e.target.value); setF((o) => ({ ...o, type_id: e.target.value, ...(fromType(t) ?? {}) })); }}>
              {types.map((t) => <option key={t.id} value={t.id}>{t.code} · {t.name}</option>)}
              <option value="">Eigene Zeiten</option>
            </select></div>
          <div className="fl"><label htmlFor="bk-s">Beginn</label><input id="bk-s" type="time" required value={f.start_time} onChange={(e) => set('start_time', e.target.value)} /></div>
          <div className="fl"><label htmlFor="bk-e">Ende</label><input id="bk-e" type="time" required value={f.end_time} onChange={(e) => set('end_time', e.target.value)} /></div>
        </div>
        {!f.type_id && <div className="fl"><label htmlFor="bk-l">Bezeichnung</label><input id="bk-l" value={f.label} maxLength={40} onChange={(e) => set('label', e.target.value)} placeholder="z. B. Pikett" /></div>}
        <BreakEditor breaks={f.breaks} onChange={(b) => set('breaks', b)} start={f.start_time} end={f.end_time} />
        <Summary start={f.start_time} end={f.end_time} breaks={f.breaks} />
        {mayDel && <label className="sp-pp"><Check on={f.replace} onChange={(v) => set('replace', v)} label="Bestehende Schichten an diesen Tagen ersetzen" /> Bestehende Schichten an diesen Tagen ersetzen</label>}
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}

/** Gruppe anlegen oder ändern. Teamleiter leiten ihre Gruppen selbst, der Admin bestimmt die Leitung. */
export function GroupDialog({ initial, isAdmin, uid, leaders, onClose, onDone }: {
  initial?: ShiftGroup; isAdmin: boolean; uid: string; leaders: Employee[]; onClose: () => void; onDone: (msg: string) => void;
}) {
  const [f, setF] = useState({ name: initial?.name ?? '', color: initial?.color ?? COLORS[0], leader_id: initial?.leader_id ?? (isAdmin ? '' : uid) });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  async function save() {
    setErr(null);
    const name = f.name.trim().replace(/\s+/g, ' ');
    if (!name) { setErr('Bitte einen Namen angeben, z. B. «Gruppe A».'); return; }
    const row = { name, color: f.color, leader_id: isAdmin ? f.leader_id || null : uid };
    setBusy(true);
    try {
      if (initial) await backend.update('shift_groups', initial.id, row); else await backend.insert('shift_groups', row);
      onDone(initial ? `${name} gespeichert.` : `${name} angelegt. Fügen Sie jetzt Mitarbeitende hinzu.`);
    } catch (x) { setErr((x as Error).message); setBusy(false); }
  }
  async function del() {
    if (!initial) return;
    if (!sure) { setSure(true); return; }
    setBusy(true);
    try { await backend.remove('shift_groups', initial.id); onDone(`${initial.name} gelöscht. Die eingetragenen Schichten bleiben erhalten.`); }
    catch (x) { setErr((x as Error).message); setBusy(false); }
  }
  return (
    <Modal title={initial ? 'Gruppe bearbeiten' : 'Neue Gruppe'} onClose={onClose}
      footer={<>{initial && <button className="btn danger" disabled={busy} onClick={() => void del()}>{sure ? 'Wirklich löschen?' : 'Löschen'}</button>}<button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="grp" disabled={busy}>Speichern</button></>}>
      <form id="grp" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="fl"><label htmlFor="gr-n">Name</label><input id="gr-n" required maxLength={60} value={f.name} onChange={(e) => setF((o) => ({ ...o, name: e.target.value }))} placeholder="z. B. Gruppe A, Frühdienst, Team Nord" /></div>
        <div className="fl"><span className="flab">Farbe im Plan</span><Swatches value={f.color} onChange={(c) => setF((o) => ({ ...o, color: c }))} /></div>
        {isAdmin
          ? <div className="fl"><label htmlFor="gr-l">Teamleitung</label>
              <select id="gr-l" value={f.leader_id} onChange={(e) => setF((o) => ({ ...o, leader_id: e.target.value }))}>
                <option value="">– nur Administration –</option>
                {leaders.map((p) => <option key={p.id} value={p.id}>{p.full_name}{p.role === 'admin' ? ' (Admin)' : ''}</option>)}
              </select>
              <span className="muted small">Zur Auswahl stehen Personen mit dem Recht «Personalplanung: Darf bearbeiten» (Mitarbeiter &amp; Rechte).</span></div>
          : <p className="muted small">Sie leiten diese Gruppe und planen ihre Mitglieder.</p>}
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}

/** Schichtart (Vorlage) mit Standardpausen */
export function TypeDialog({ initial, onClose, onDone }: { initial?: ShiftType; onClose: () => void; onDone: (msg: string) => void }) {
  const [f, setF] = useState({ name: initial?.name ?? '', code: initial?.code ?? '', color: initial?.color ?? COLORS[0], start_time: hm(initial?.start_time ?? '08:00'), end_time: hm(initial?.end_time ?? '17:00'), breaks: initial?.breaks.map((b) => ({ ...b })) ?? [{ start: '12:00', minutes: 60 }] });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((o) => ({ ...o, [k]: v }));
  async function save() {
    setErr(null);
    const row = { ...f, name: f.name.trim(), code: f.code.trim().toUpperCase(), breaks: sortBreaks(f.breaks, f.start_time) };
    if (!row.name) { setErr('Bitte einen Namen angeben.'); return; }
    if (!/^[A-Z0-9ÄÖÜ]{1,3}$/.test(row.code)) { setErr('Das Kürzel hat 1 bis 3 Buchstaben oder Ziffern, z. B. F, S, N.'); return; }
    const e = checkShift(row); if (e) { setErr(e); return; }
    setBusy(true);
    try {
      if (initial) await backend.update('shift_types', initial.id, row); else await backend.insert('shift_types', row);
      onDone(`Schichtart ${row.code} · ${row.name} gespeichert.`);
    } catch (x) { setErr((x as Error).message); setBusy(false); }
  }
  async function del() {
    if (!initial) return;
    if (!sure) { setSure(true); return; }
    setBusy(true);
    try { await backend.remove('shift_types', initial.id); onDone('Schichtart gelöscht. Bereits geplante Schichten behalten ihre Zeiten.'); }
    catch (x) { setErr((x as Error).message); setBusy(false); }
  }
  return (
    <Modal title={initial ? 'Schichtart bearbeiten' : 'Neue Schichtart'} onClose={onClose}
      footer={<>{initial && <button className="btn danger" disabled={busy} onClick={() => void del()}>{sure ? 'Wirklich löschen?' : 'Löschen'}</button>}<button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="typ" disabled={busy}>Speichern</button></>}>
      <form id="typ" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="row2">
          <div className="fl"><label htmlFor="ty-n">Name</label><input id="ty-n" required maxLength={40} value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="z. B. Frühschicht" /></div>
          <div className="fl"><label htmlFor="ty-c">Kürzel</label><input id="ty-c" required maxLength={3} value={f.code} onChange={(e) => set('code', e.target.value.toUpperCase())} placeholder="F" autoCapitalize="characters" /></div>
        </div>
        <div className="row2">
          <div className="fl"><label htmlFor="ty-s">Beginn</label><input id="ty-s" type="time" required value={f.start_time} onChange={(e) => set('start_time', e.target.value)} /></div>
          <div className="fl"><label htmlFor="ty-e">Ende</label><input id="ty-e" type="time" required value={f.end_time} onChange={(e) => set('end_time', e.target.value)} /></div>
        </div>
        <div className="fl"><span className="flab">Farbe</span><Swatches value={f.color} onChange={(c) => set('color', c)} /></div>
        <BreakEditor breaks={f.breaks} onChange={(b) => set('breaks', b)} start={f.start_time} end={f.end_time} />
        <Summary start={f.start_time} end={f.end_time} breaks={f.breaks} />
        <p className="muted small">Die Pausen werden beim Einplanen vorgeschlagen und lassen sich pro Schicht anpassen.</p>
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}
