// Qualitätskontrolle: neue Kontrolle (Objekt zuerst, dann Vorlage, Räume auf Wunsch aus dem Objektbuch), Vorlage erfassen und ändern,
// Kontrolle abschliessen (Bemerkung, Anwesende, auf Wunsch Unterschrift). Die Regeln setzt die Datenbank: 0043_qualitaet.sql.
import { useEffect, useMemo, useState } from 'react';
import { useMe } from '../../auth/AuthContext';
import { SignaturePad } from '../../components/SignaturePad';
import { useConfirm } from '../../components/kit';
import { ErrorBox, Modal } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { Customer, ObjBook, ObjRoom, QcArea, QcCheck, QcKind, QcTemplate, Site } from '../../lib/data';
import { canUse } from '../../lib/modules';
import { today } from '../shared';
import {
  KIND, KINDS, MAX_AREAS, MAX_CRITERIA, MAX_POINTS, MAX_ROWS, buildItems, counts, fmtScore, listError, parseLines, passed, roomsFromBook, score
} from './qualitaet';

const msg = (e: unknown) => (e as Error).message;

/** Objekt-Auswahl: Kunde und (falls vorhanden) Einsatzort */
function ObjectPicker({ customers, sites, customer, site, onChange }: {
  customers: Customer[]; sites: Site[]; customer: string; site: string; onChange: (c: string, s: string) => void;
}) {
  const own = sites.filter((s) => s.customer_id === customer);
  return (
    <div className="row2">
      <div className="fl"><label htmlFor="qc-cust">Objekt (Kunde)</label>
        <select id="qc-cust" value={customer} onChange={(e) => onChange(e.target.value, '')}>
          <option value="">Ohne Objekt</option>
          {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select></div>
      <div className="fl"><label htmlFor="qc-site">Einsatzort</label>
        <select id="qc-site" value={site} onChange={(e) => onChange(customer, e.target.value)} disabled={!own.length}>
          <option value="">{own.length ? 'Ganzes Objekt' : '–'}</option>
          {own.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select></div>
    </div>
  );
}

// ---------- Neue Kontrolle ----------
export function NewCheckDialog({ templates, customers, sites, onClose, onDone }: {
  templates: QcTemplate[]; customers: Customer[]; sites: Site[]; onClose: () => void; onDone: (c: QcCheck) => void;
}) {
  const me = useMe();
  const act = templates.filter((t) => t.active);
  const first = act[0];
  const [f, setF] = useState({
    customer: '', site: '', tpl: first?.id ?? '', kind: (first?.kind ?? 'reinigung') as QcKind, title: first?.name ?? 'Qualitätskontrolle', date: today(),
    present: '', target: String(first?.target ?? 85), areas: (first?.areas ?? []).join('\n'), criteria: (first?.criteria ?? []).join('\n')
  });
  const [books, setBooks] = useState<ObjBook[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<typeof f>) => setF((o) => ({ ...o, ...p }));
  const pickTpl = (id: string) => {
    const t = templates.find((x) => x.id === id);
    set(t ? { tpl: id, kind: t.kind, title: t.name, target: String(t.target), areas: t.areas.join('\n'), criteria: t.criteria.join('\n') } : { tpl: '' });
  };
  // Objektbuch des gewählten Objekts (nur mit dem Modul Objektbuch): Räume übernehmen
  const seeBooks = canUse(me, 'objektbuch');
  useEffect(() => {
    setBooks([]);
    if (!seeBooks || !f.customer) return;
    let live = true;
    backend.list<ObjBook>('obj_books', { eq: { customer_id: f.customer } })
      .then((l) => { if (live) setBooks(l.filter((b) => b.active && (!f.site || !b.site_id || b.site_id === f.site))); }).catch(() => undefined);
    return () => { live = false; };
  }, [seeBooks, f.customer, f.site]);
  async function fromBook(b: ObjBook) {
    try {
      const rooms = await backend.list<ObjRoom>('obj_rooms', { eq: { book_id: b.id } });
      if (!rooms.length) { setErr(`Das Objektbuch «${b.title}» hat noch keine Räume.`); return; }
      set({ areas: roomsFromBook(rooms).slice(0, MAX_AREAS).join('\n') }); setErr(null);
    } catch (e) { setErr(msg(e)); }
  }

  const areas = parseLines(f.areas), criteria = parseLines(f.criteria);
  const points = Math.max(1, areas.length) * criteria.length;
  async function save() {
    setErr(null);
    const target = Number(f.target);
    const e = f.title.trim().length < 2 ? 'Bitte einen Titel mit mindestens 2 Zeichen angeben.'
      : listError(areas, 'Räume', MAX_AREAS) || listError(criteria, 'Kriterien', MAX_ROWS)
      || (!Number.isInteger(target) || target < 50 || target > 100 ? 'Der Zielwert liegt zwischen 50 und 100 %.' : '')
      || (points > MAX_POINTS ? `Zu viele Punkte (${points}). Höchstens ${MAX_POINTS} pro Kontrolle.` : '')
      || (!f.date ? 'Bitte ein Datum angeben.' : '');
    if (e) { setErr(e); return; }
    setBusy(true);
    try {
      const c = await backend.insert<QcCheck>('qc_checks', {
        template_id: f.tpl || null, kind: f.kind, title: f.title.trim(), customer_id: f.customer || null, site_id: f.site || null,
        checked_on: f.date, present: f.present.trim(), target, items: buildItems(areas, criteria)
      });
      onDone(c);
    } catch (x) { setErr(msg(x)); setBusy(false); }
  }

  return (
    <Modal title="Neue Kontrolle" onClose={onClose} wide footer={<>
      <span className="sp" />
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn pri" onClick={() => void save()} disabled={busy}>{busy ? 'Wird erstellt …' : 'Kontrolle starten'}</button>
    </>}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <ObjectPicker customers={customers} sites={sites} customer={f.customer} site={f.site} onChange={(c, s) => set({ customer: c, site: s })} />
      <div className="row2">
        <div className="fl"><label htmlFor="qc-tpl">Vorlage</label>
          <select id="qc-tpl" value={f.tpl} onChange={(e) => pickTpl(e.target.value)}>
            <option value="">Ohne Vorlage</option>
            {act.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select></div>
        <div className="fl"><label htmlFor="qc-kind">Art</label>
          <select id="qc-kind" value={f.kind} onChange={(e) => set({ kind: e.target.value as QcKind })}>
            {KINDS.map((k) => <option key={k} value={k}>{KIND[k]}</option>)}
          </select></div>
      </div>
      <div className="row2">
        <div className="fl"><label htmlFor="qc-title">Titel</label><input id="qc-title" value={f.title} maxLength={120} onChange={(e) => set({ title: e.target.value })} /></div>
        <div className="fl"><label htmlFor="qc-date">Datum</label><input id="qc-date" type="date" value={f.date} onChange={(e) => set({ date: e.target.value })} /></div>
      </div>
      <div className="row2">
        <div className="fl"><label htmlFor="qc-present">Anwesend (optional)</label><input id="qc-present" value={f.present} maxLength={200} placeholder="z. B. Hauswart, Mieterin" onChange={(e) => set({ present: e.target.value })} /></div>
        <div className="fl"><label htmlFor="qc-target">Zielwert in %</label><input id="qc-target" inputMode="numeric" value={f.target} onChange={(e) => set({ target: e.target.value.replace(/\D/g, '').slice(0, 3) })} /></div>
      </div>
      <div className="row2 qcLists">
        <div className="fl"><label htmlFor="qc-areas">Räume oder Bereiche ({areas.length})</label>
          <textarea id="qc-areas" rows={7} value={f.areas} onChange={(e) => set({ areas: e.target.value })} placeholder={'Ein Raum pro Zeile, z. B.\nEingang\nBüro 1\nWC Damen'} />
          {books.map((b) => <button key={b.id} type="button" className="linkbtn small" onClick={() => void fromBook(b)}>Räume aus dem Objektbuch «{b.title}» übernehmen</button>)}
          {!areas.length && <span className="muted small">Ohne Räume wird das ganze Objekt als ein Bereich geprüft.</span>}
        </div>
        <div className="fl"><label htmlFor="qc-crit">Kriterien pro Raum ({criteria.length})</label>
          <textarea id="qc-crit" rows={7} value={f.criteria} onChange={(e) => set({ criteria: e.target.value })} placeholder={'Ein Kriterium pro Zeile, z. B.\nBoden\nOberflächen\nAbfall'} />
          <span className="muted small">{points} Punkte zu bewerten</span>
        </div>
      </div>
      <ErrorBox msg={err} />
      <button type="submit" hidden />
      </form>
    </Modal>
  );
}

// ---------- Angaben einer offenen Kontrolle ----------
export function CheckInfoDialog({ check, customers, sites, onClose, onDone }: {
  check: QcCheck; customers: Customer[]; sites: Site[]; onClose: () => void; onDone: (t: string) => void;
}) {
  const [f, setF] = useState({ customer: check.customer_id ?? '', site: check.site_id ?? '', title: check.title, date: check.checked_on, present: check.present, target: String(check.target) });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<typeof f>) => setF((o) => ({ ...o, ...p }));
  async function save() {
    setErr(null);
    const target = Number(f.target);
    const e = f.title.trim().length < 2 ? 'Bitte einen Titel mit mindestens 2 Zeichen angeben.'
      : !Number.isInteger(target) || target < 50 || target > 100 ? 'Der Zielwert liegt zwischen 50 und 100 %.' : !f.date ? 'Bitte ein Datum angeben.' : '';
    if (e) { setErr(e); return; }
    setBusy(true);
    try {
      await backend.update('qc_checks', check.id, { title: f.title.trim(), checked_on: f.date, present: f.present.trim(), target, customer_id: f.customer || null, site_id: f.site || null });
      onDone('Angaben gespeichert.');
    } catch (x) { setErr(msg(x)); setBusy(false); }
  }
  return (
    <Modal title="Angaben zur Kontrolle" onClose={onClose} footer={<>
      <span className="sp" />
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn pri" onClick={() => void save()} disabled={busy}>Speichern</button>
    </>}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <ObjectPicker customers={customers} sites={sites} customer={f.customer} site={f.site} onChange={(c, s) => set({ customer: c, site: s })} />
      <div className="row2">
        <div className="fl"><label htmlFor="qi-title">Titel</label><input id="qi-title" value={f.title} maxLength={120} onChange={(e) => set({ title: e.target.value })} /></div>
        <div className="fl"><label htmlFor="qi-date">Datum</label><input id="qi-date" type="date" value={f.date} onChange={(e) => set({ date: e.target.value })} /></div>
      </div>
      <div className="row2">
        <div className="fl"><label htmlFor="qi-present">Anwesend</label><input id="qi-present" value={f.present} maxLength={200} onChange={(e) => set({ present: e.target.value })} /></div>
        <div className="fl"><label htmlFor="qi-target">Zielwert in %</label><input id="qi-target" inputMode="numeric" value={f.target} onChange={(e) => set({ target: e.target.value.replace(/\D/g, '').slice(0, 3) })} /></div>
      </div>
      <ErrorBox msg={err} />
      <button type="submit" hidden />
      </form>
    </Modal>
  );
}

// ---------- Vorlage ----------
export function TemplateDialog({ initial, del, onClose, onDone }: {
  initial?: QcTemplate; del: boolean; onClose: () => void; onDone: (t: string) => void;
}) {
  const [f, setF] = useState({
    name: initial?.name ?? '', kind: (initial?.kind ?? 'reinigung') as QcKind, target: String(initial?.target ?? 85), areas: (initial?.areas ?? []).join('\n'),
    criteria: (initial?.criteria ?? []).join('\n'), notes: initial?.notes ?? '', active: initial?.active ?? true
  });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { confirm, dialog } = useConfirm();
  const set = (p: Partial<typeof f>) => setF((o) => ({ ...o, ...p }));
  const areas = parseLines(f.areas), criteria = parseLines(f.criteria);
  async function save() {
    setErr(null);
    const target = Number(f.target);
    const e = f.name.trim().length < 2 ? 'Bitte einen Namen mit mindestens 2 Zeichen angeben.'
      : listError(criteria, 'Kriterien', MAX_CRITERIA) || listError(areas, 'Räume', MAX_AREAS)
      || (!Number.isInteger(target) || target < 50 || target > 100 ? 'Der Zielwert liegt zwischen 50 und 100 %.' : '');
    if (e) { setErr(e); return; }
    setBusy(true);
    const row = { name: f.name.trim(), kind: f.kind, target, areas, criteria, notes: f.notes.trim(), active: f.active };
    try {
      if (initial) await backend.update('qc_templates', initial.id, row); else await backend.insert('qc_templates', row);
      onDone(initial ? 'Vorlage gespeichert.' : `Vorlage «${row.name}» erfasst.`);
    } catch (x) { setErr(msg(x)); setBusy(false); }
  }
  async function remove() {
    if (!initial || !(await confirm(`Vorlage «${initial.name}» löschen? Bisherige Kontrollen bleiben unverändert.`))) return;
    try { await backend.remove('qc_templates', initial.id); onDone('Vorlage gelöscht.'); } catch (x) { setErr(msg(x)); }
  }
  return (
    <Modal title={initial ? 'Vorlage bearbeiten' : 'Neue Vorlage'} onClose={onClose} wide footer={<>
      {initial && del && <button className="btn danger" onClick={() => void remove()}>Löschen</button>}
      <span className="sp" />
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn pri" onClick={() => void save()} disabled={busy}>Speichern</button>
    </>}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="row2">
        <div className="fl"><label htmlFor="qt-name">Name</label><input id="qt-name" value={f.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} placeholder="z. B. Unterhaltsreinigung Büro" /></div>
        <div className="fl"><label htmlFor="qt-kind">Art</label>
          <select id="qt-kind" value={f.kind} onChange={(e) => set({ kind: e.target.value as QcKind })}>
            {KINDS.map((k) => <option key={k} value={k}>{KIND[k]}</option>)}
          </select></div>
      </div>
      <div className="row2">
        <div className="fl"><label htmlFor="qt-target">Zielwert in %</label><input id="qt-target" inputMode="numeric" value={f.target} onChange={(e) => set({ target: e.target.value.replace(/\D/g, '').slice(0, 3) })} /></div>
        {initial && <label className="check qcactive"><input type="checkbox" checked={f.active} onChange={(e) => set({ active: e.target.checked })} /> Aktiv (bei neuen Kontrollen wählbar)</label>}
      </div>
      <div className="row2 qcLists">
        <div className="fl"><label htmlFor="qt-crit">Kriterien ({criteria.length})</label>
          <textarea id="qt-crit" rows={8} value={f.criteria} onChange={(e) => set({ criteria: e.target.value })} placeholder={'Ein Kriterium pro Zeile, z. B.\nBoden\nOberflächen\nAbfall'} /></div>
        <div className="fl"><label htmlFor="qt-areas">Räume als Vorschlag ({areas.length}, optional)</label>
          <textarea id="qt-areas" rows={8} value={f.areas} onChange={(e) => set({ areas: e.target.value })} placeholder={'Ein Raum pro Zeile; leer lassen, wenn die Räume\naus dem Objektbuch kommen'} /></div>
      </div>
      <div className="fl"><label htmlFor="qt-notes">Hinweis (optional)</label><textarea id="qt-notes" rows={2} maxLength={1000} value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></div>
      <ErrorBox msg={err} />
      <button type="submit" hidden />
      </form>
      {dialog}
    </Modal>
  );
}

// ---------- Abschliessen ----------
export function CloseDialog({ check, items, onClose, onDone }: {
  check: QcCheck; items: QcArea[]; onClose: () => void; onDone: (t: string) => void;
}) {
  const [note, setNote] = useState(check.note);
  const [present, setPresent] = useState(check.present);
  const [signs, setSigns] = useState(false);
  const [signer, setSigner] = useState('');
  const [sig, setSig] = useState<Blob | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const s = score(items), c = useMemo(() => counts(items), [items]);
  const ok = passed(s, check.target);
  async function save() {
    setErr(null);
    if (signs && !sig) { setErr('Bitte unterschreiben lassen oder «Unterschrift» ausschalten.'); return; }
    if (signs && !signer.trim()) { setErr('Bitte den Namen der Person angeben, die unterschreibt.'); return; }
    setBusy(true);
    try {
      const sign_path = signs && sig ? await backend.upload(sig, 'Unterschrift.jpg') : null;
      await backend.update('qc_checks', check.id, {
        status: 'abgeschlossen', items, note: note.trim(), present: present.trim(), sign_path, signer_name: sign_path ? signer.trim() : ''
      });
      onDone(`Kontrolle abgeschlossen: ${fmtScore(s)} – ${ok ? 'Ziel erreicht' : 'Ziel verfehlt'}.`);
    } catch (x) { setErr(msg(x)); setBusy(false); }
  }
  return (
    <Modal title="Kontrolle abschliessen" onClose={onClose} footer={<>
      <span className="sp" />
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn pri" onClick={() => void save()} disabled={busy}>{busy ? 'Wird abgeschlossen …' : 'Abschliessen'}</button>
    </>}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className={'qcsum' + (ok ? '' : ' miss')}>
        <b>{fmtScore(s)}</b>
        <span>{ok ? 'Ziel erreicht' : 'Ziel verfehlt'} (Zielwert {check.target} %)</span>
        <span className="muted small">{c.ok} in Ordnung · {c.leicht} leichte · {c.schwer} schwere Mängel{c.na ? ` · ${c.na} nicht vorhanden` : ''}</span>
      </div>
      <div className="fl"><label htmlFor="qc-note">Bemerkung (optional)</label><textarea id="qc-note" rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Gesamteindruck, Vereinbarungen" /></div>
      <div className="fl"><label htmlFor="qc-pres">Anwesend (optional)</label><input id="qc-pres" value={present} maxLength={200} onChange={(e) => setPresent(e.target.value)} /></div>
      <label className="check"><input type="checkbox" checked={signs} onChange={(e) => setSigns(e.target.checked)} /> Kunde oder Vertretung unterschreibt auf diesem Gerät</label>
      {signs && (
        <>
          <div className="fl"><label htmlFor="qc-signer">Name</label><input id="qc-signer" value={signer} maxLength={120} onChange={(e) => setSigner(e.target.value)} placeholder="Vorname Name" /></div>
          <SignaturePad label="Unterschrift" onChange={setSig} />
        </>
      )}
      <p className="muted small">Danach ist die Kontrolle gesperrt. Wieder öffnen kann nur, wer die Qualitätskontrolle bearbeiten darf.</p>
      <ErrorBox msg={err} />
      <button type="submit" hidden />
      </form>
    </Modal>
  );
}
