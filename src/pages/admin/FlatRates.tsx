// Pauschalen der Firma (nur Admin, 0010_pauschalen.sql): Name intern, Text auf der Rechnung, Preis (leer = vor Ort eintragen)
import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../../components/Icon';
import { useConfirm } from '../../components/kit';
import { ErrorBox, Modal, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import { flatLabel, sortRates, type FlatRate } from '../../lib/data';
import { chf } from '../../lib/format';
import { useRows } from '../../lib/hooks';

const num = (s: string) => Number(String(s).replace(/['’\s]/g, '').replace(',', '.'));

/**
 * Karte in den Einstellungen. Steht innerhalb des Einstellungsformulars: Dialoge kommen deshalb über ein Portal an den Rand
 * der Seite (sonst würden ihre Knöpfe und die Eingabetaste das ganze Formular speichern).
 */
export function FlatRatesCard() {
  const { rows, err, reload } = useRows<FlatRate>('flat_rates');
  const list = useMemo(() => sortRates(rows ?? []), [rows]);
  const [edit, setEdit] = useState<FlatRate | 'new' | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const { confirm, dialog } = useConfirm();

  /** Eine Zeile nach oben: alle bekommen eine fortlaufende Nummer, geändert werden nur die verschobenen */
  async function up(i: number) {
    const next = [...list]; [next[i - 1], next[i]] = [next[i], next[i - 1]];
    setMsg(null);
    try {
      for (const [k, r] of next.entries()) if (r.sort !== k + 1) await backend.update('flat_rates', r.id, { sort: k + 1 });
    } catch (e) { setMsg((e as Error).message); }
    void reload();
  }
  async function del(r: FlatRate) {
    if (!(await confirm(`Pauschale «${r.name}» löschen? Bestehende Rechnungen bleiben unverändert.`, 'Löschen'))) return;
    setMsg(null);
    try { await backend.remove('flat_rates', r.id); toast(`Pauschale «${r.name}» gelöscht.`); } catch (e) { setMsg((e as Error).message); }
    void reload();
  }

  return (
    <section className="card" aria-label="Pauschalen">
      <h2>Pauschalen</h2>
      <p className="muted small">Feste Beträge für häufige Arbeiten, z. B. «Wespennest (klein)» Fr. 290.– und «Wespennest (gross)» Fr. 350.–. Beim Abschliessen eines Einsatzes übernehmen die Mitarbeitenden die passende Pauschale mit einem Klick. Auf der Rechnung sieht der Kunde nur den Text ohne Klammern, also «Wespennest». Ohne Preis trägt ihn vor Ort eine Person mit dem Recht «Preise selbst eintragen» ein (Benutzer und Rechte), sonst das Büro in der Rechnung.</p>
      <ErrorBox msg={err ?? msg} />
      {rows && (list.length ? (
        <ul className="flatlist" aria-label="Pauschalen der Firma">
          {list.map((r, i) => (
            <li key={r.id} className="flatrow">
              <span className="flatname"><b>{r.name}</b><span className="muted small">Kunde sieht: «{flatLabel(r.name, r.label)}»</span></span>
              <span className="flatprice">{r.price == null ? <span className="pill">Preis vor Ort</span> : chf(Number(r.price))}</span>
              <span className="flatact">
                <button type="button" className="iconbtn" aria-label={`«${r.name}» nach oben`} disabled={i === 0} onClick={() => void up(i)}><Icon name="up" size={18} /></button>
                <button type="button" className="btn sm" onClick={() => setEdit(r)}>Bearbeiten</button>
                <button type="button" className="iconbtn" aria-label={`«${r.name}» löschen`} onClick={() => void del(r)}><Icon name="trash" size={18} /></button>
              </span>
            </li>
          ))}
        </ul>
      ) : <p className="muted small">Noch keine Pauschalen erfasst.</p>)}
      <div><button type="button" className="btn sm" onClick={() => setEdit('new')}><Icon name="plus" size={16} />Pauschale hinzufügen</button></div>
      {edit && createPortal(
        <FlatRateDialog cur={edit === 'new' ? null : edit} nextSort={Math.max(0, ...list.map((r) => r.sort)) + 1}
          onClose={() => setEdit(null)} onSaved={(name) => { setEdit(null); toast(`Pauschale «${name}» gespeichert.`); void reload(); }} />, document.body)}
      {dialog && createPortal(dialog, document.body)}
    </section>
  );
}

function FlatRateDialog({ cur, nextSort, onClose, onSaved }: { cur: FlatRate | null; nextSort: number; onClose: () => void; onSaved: (name: string) => void }) {
  const [name, setName] = useState(cur?.name ?? '');
  const [label, setLabel] = useState(cur?.label ?? '');
  const [price, setPrice] = useState(cur?.price == null ? '' : String(cur.price));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const shown = name.trim() ? flatLabel(name, label) : '';

  async function save() {
    setErr(null);
    if (!name.trim()) { setErr('Bitte einen Namen angeben, z. B. «Wespennest (klein)».'); return; }
    const p = price.trim() === '' ? null : Math.round(num(price) * 100) / 100;
    if (p !== null && (!Number.isFinite(p) || p < 0 || p > 1e6)) { setErr('Bitte den Preis prüfen (Franken, z. B. 290 oder 290.50).'); return; }
    setBusy(true);
    try {
      const row = { name: name.trim(), label: label.trim() || null, price: p };
      if (cur) await backend.update('flat_rates', cur.id, row); else await backend.insert('flat_rates', { ...row, sort: nextSort });
      onSaved(row.name);
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }

  return (
    <Modal title={cur ? 'Pauschale bearbeiten' : 'Neue Pauschale'} onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>Abbrechen</button><button type="submit" form="fr-form" className="btn pri" disabled={busy}>{busy ? 'Wird gespeichert …' : 'Speichern'}</button></>}>
      <form id="fr-form" className="form" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); void save(); }}>
        <div className="fl"><label htmlFor="fr-n">Name (intern) *</label>
          <input id="fr-n" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="z. B. Wespennest (klein)" />
          <span className="muted small">In Klammern, was nur Ihr Team sehen soll, z. B. (klein) oder (gross).</span></div>
        <div className="fl"><label htmlFor="fr-l">Text auf der Rechnung</label>
          <input id="fr-l" value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} placeholder={shown || 'leer = Name ohne Klammern'} />
          <span className="muted small">{shown ? <>Der Kunde sieht: <b>«{shown}»</b></> : 'Leer lassen: der Name ohne Klammern.'}</span></div>
        <div className="fl"><label htmlFor="fr-p">Preis (Fr., exkl. MWST)</label>
          <input id="fr-p" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="leer = Preis vor Ort eintragen" />
          <span className="muted small">Leer lassen, wenn der Preis erst beim Kunden feststeht.</span></div>
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}
