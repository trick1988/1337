import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { ErrorBox, Modal, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { Job, StockItem, StockMove } from '../../lib/data';
import { dateCH } from '../../lib/format';
import { useRows } from '../../lib/hooks';
import { canUse } from '../../lib/modules';
import { addDays, clean, today } from '../shared';

export const qtyFmt = (n: number | string) => { const v = Number(n); return Number.isInteger(v) ? String(v) : v.toLocaleString('de-CH', { maximumFractionDigits: 2 }); };
const num = (s: string) => Number(s.replace(',', '.'));
const UNITS = ['Stk.', 'Pack', 'kg', 'g', 'l', 'ml', 'm', 'Rolle', 'Dose', 'Karton'];

/**
 * Lagerbuchung: dir −1 Entnahme, +1 Zugang, 0 Inventur (gezählter Bestand).
 * Ohne item wird der Artikel im Dialog gewählt (z. B. «Material buchen» im Auftrag).
 */
export function BookDialog({ item, dir, job, onClose, onDone }: { item?: StockItem; dir: -1 | 0 | 1; job?: Job; onClose: () => void; onDone: () => void }) {
  const me = useMe();
  const items = useRows<StockItem>('stock_items', { order: ['name', 'asc'] }, !item);
  const seeJobs = canUse(me, 'einsatzplanung') && dir === -1 && !job;
  const jobs = useRows<Job>('jobs', { gte: ['date', addDays(today(), -7)], lte: ['date', addDays(today(), 1)], order: ['date', 'desc'] }, seeJobs);
  const [itemId, setItemId] = useState(item?.id ?? '');
  const [qty, setQty] = useState(dir === 0 ? '' : '1');
  const [jobId, setJobId] = useState(job?.id ?? '');
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const it = item ?? items.rows?.find((x) => x.id === itemId);
  const n = num(qty);
  const title = dir === 0 ? 'Inventur' : dir < 0 ? 'Material entnehmen' : 'Zugang buchen';

  async function save() {
    setErr(null);
    if (!it) { setErr('Bitte einen Artikel wählen.'); return; }
    if (!Number.isFinite(n) || (dir !== 0 && n <= 0) || n < 0) { setErr('Bitte eine gültige Menge eingeben.'); return; }
    const delta = dir === 0 ? n - Number(it.qty) : dir * n;
    if (delta === 0) { toast('Bestand stimmt, keine Buchung nötig.'); onDone(); return; }
    setBusy(true);
    try {
      const j = job ?? jobs.rows?.find((x) => x.id === jobId);
      await backend.insert('stock_moves', clean({ item_id: it.id, qty: delta, job_id: j?.id ?? null, note: note || (dir === 0 ? 'Inventur' : j ? j.title : null) }));
      toast(dir === 0 ? `Bestand auf ${qtyFmt(n)} ${it.unit} korrigiert.` : `${qtyFmt(n)} ${it.unit} ${it.name} ${dir < 0 ? 'entnommen' : 'zugebucht'}.`);
      onDone();
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  return (
    <Modal title={item ? `${title}: ${item.name}` : title} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="bk" disabled={busy}>Buchen</button></>}>
      <form id="bk" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {!item && (
          <div className="fl"><label htmlFor="bk-i">Artikel</label>
            <select id="bk-i" required value={itemId} onChange={(e) => setItemId(e.target.value)}><option value="">– Artikel wählen –</option>{(items.rows ?? []).map((x) => <option key={x.id} value={x.id}>{x.name} ({qtyFmt(x.qty)} {x.unit} an Lager)</option>)}</select></div>
        )}
        {it && <p className="muted small">An Lager: <b>{qtyFmt(it.qty)} {it.unit}</b>{it.location ? ` · ${it.location}` : ''}</p>}
        <div className="fl"><label htmlFor="bk-q">{dir === 0 ? 'Gezählter Bestand' : 'Menge'}{it ? ` (${it.unit})` : ''}</label>
          <input id="bk-q" required inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} autoFocus={dir === 0} /></div>
        {dir < 0 && it && n > Number(it.qty) && <p className="warn">Es sind nur {qtyFmt(it.qty)} {it.unit} erfasst. Der Bestand wird negativ.</p>}
        {dir === 0 && it && qty !== '' && Number.isFinite(n) && <p className="muted small">Differenz: {n - Number(it.qty) > 0 ? '+' : ''}{qtyFmt(n - Number(it.qty))} {it.unit}</p>}
        {seeJobs && jobs.rows && jobs.rows.length > 0 && (
          <div className="fl"><label htmlFor="bk-j">Für Auftrag (optional)</label>
            <select id="bk-j" value={jobId} onChange={(e) => setJobId(e.target.value)}><option value="">– kein Auftrag –</option>{jobs.rows.map((j) => <option key={j.id} value={j.id}>{dateCH(j.date).slice(0, 6)} {j.title}</option>)}</select></div>
        )}
        {job && <p className="muted small">Wird dem Auftrag «{job.title}» zugeordnet.</p>}
        <div className="fl"><label htmlFor="bk-n">Bemerkung</label><input id="bk-n" value={note} onChange={(e) => setNote(e.target.value)} placeholder={dir > 0 ? 'z. B. Lieferung Lieferant' : dir === 0 ? 'Inventur' : 'z. B. Fahrzeug ZH 123 456'} /></div>
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}

export function ItemDialog({ initial, onClose, onSaved }: { initial?: StockItem; onClose: () => void; onSaved: (i: StockItem) => void }) {
  const [f, setF] = useState({
    name: initial?.name ?? '', sku: initial?.sku ?? '', unit: initial?.unit ?? 'Stk.', min_qty: String(initial?.min_qty ?? 0),
    location: initial?.location ?? '', price: initial?.price != null ? String(initial.price) : '', sale_price: initial?.sale_price != null ? String(initial.sale_price) : '', notes: initial?.notes ?? '', start: '0'
  });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((o) => ({ ...o, [k]: e.target.value }));
  async function save() {
    setErr(null);
    const min = num(f.min_qty || '0'), price = f.price ? num(f.price) : null, sale = f.sale_price ? num(f.sale_price) : null, start = num(f.start || '0');
    if (![min, start].every(Number.isFinite) || [price, sale].some((v) => v != null && !Number.isFinite(v))) { setErr('Bitte Zahlen prüfen.'); return; }
    setBusy(true);
    try {
      const row = clean({ name: f.name, sku: f.sku, unit: f.unit || 'Stk.', min_qty: min, location: f.location, price, sale_price: sale, notes: f.notes });
      if (initial) { await backend.update('stock_items', initial.id, row); onSaved({ ...initial, ...row } as StockItem); return; }
      const it = await backend.insert<StockItem>('stock_items', { ...row, qty: 0 });
      if (start) await backend.insert('stock_moves', { item_id: it.id, qty: start, note: 'Anfangsbestand' });
      onSaved({ ...it, qty: start });
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  return (
    <Modal title={initial ? 'Artikel bearbeiten' : 'Neuer Artikel'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="it" disabled={busy}>Speichern</button></>}>
      <form id="it" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="fl"><label htmlFor="it-n">Bezeichnung *</label><input id="it-n" required value={f.name} onChange={set('name')} placeholder="z. B. Köderblock Brodifacoum 300 g" /></div>
        <div className="row2">
          <div className="fl"><label htmlFor="it-s">Artikelnummer</label><input id="it-s" value={f.sku} onChange={set('sku')} /></div>
          <div className="fl"><label htmlFor="it-u">Einheit</label><input id="it-u" list="it-ul" value={f.unit} onChange={set('unit')} /><datalist id="it-ul">{UNITS.map((u) => <option key={u} value={u} />)}</datalist></div>
        </div>
        <div className="row2">
          {!initial && <div className="fl"><label htmlFor="it-q">Anfangsbestand</label><input id="it-q" inputMode="decimal" value={f.start} onChange={set('start')} /></div>}
          <div className="fl"><label htmlFor="it-m">Mindestbestand</label><input id="it-m" inputMode="decimal" value={f.min_qty} onChange={set('min_qty')} /><span className="muted small">Darunter erscheint der Artikel unter «Nachbestellen».</span></div>
        </div>
        <div className="row2">
          <div className="fl"><label htmlFor="it-l">Lagerort</label><input id="it-l" value={f.location} onChange={set('location')} placeholder="z. B. Regal A2" /></div>
          <div className="fl"><label htmlFor="it-p">Einstandspreis (Fr.)</label><input id="it-p" inputMode="decimal" value={f.price} onChange={set('price')} /></div>
        </div>
        <div className="fl"><label htmlFor="it-v">Verkaufspreis (Fr.)</label><input id="it-v" inputMode="decimal" value={f.sale_price} onChange={set('sale_price')} /><span className="muted small">Wird auf die Rechnung übernommen, wenn das Material im Auftrag gebucht ist.</span></div>
        <div className="fl"><label htmlFor="it-x">Notizen</label><textarea id="it-x" rows={2} value={f.notes} onChange={set('notes')} placeholder="Lieferant, Sicherheitsdatenblatt, Zulassungsnummer" /></div>
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}

/** Material eines Auftrags (im Auftragsdetail) */
export function JobMaterial({ job }: { job: Job }) {
  const moves = useRows<StockMove>('stock_moves', { eq: { job_id: job.id }, order: ['created_at', 'asc'] });
  const items = useRows<StockItem>('stock_items');
  const [book, setBook] = useState(false);
  const iname = (id: string) => items.rows?.find((i) => i.id === id);
  return (
    <section className="card">
      <div className="sechead"><h2>Material</h2><button className="btn sm" onClick={() => setBook(true)}>Material buchen</button></div>
      {moves.rows && !moves.rows.length && <p className="muted">Noch kein Material gebucht.</p>}
      <div className="moves">
        {(moves.rows ?? []).map((m) => {
          const it = iname(m.item_id);
          return (
            <div key={m.id} className="move">
              <span className={'mq ' + (Number(m.qty) < 0 ? 'neg' : 'pos')}>{qtyFmt(Math.abs(Number(m.qty)))}</span>
              <span className="lmain"><Link to={`/m/lager/${m.item_id}`}>{it?.name ?? 'Artikel'}</Link><span className="muted small">{it?.unit} · {Number(m.qty) < 0 ? 'entnommen' : 'zurückgebucht'}</span></span>
            </div>
          );
        })}
      </div>
      {book && <BookDialog dir={-1} job={job} onClose={() => setBook(false)} onDone={() => { setBook(false); void moves.reload(); void items.reload(); }} />}
    </section>
  );
}
