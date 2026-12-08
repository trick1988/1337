// Lieferschein oder Bestellliste einlesen: fotografieren, hochladen oder einfügen, Artikel erkennen, prüfen und einbuchen.
// Bekannte Artikel werden zugebucht, neue automatisch angelegt. Abweichende Schreibweisen merkt sich Trick2 (stock_aliases).
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Empty, FileButton } from '../../components/kit';
import { ErrorBox, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { StockAlias, StockItem } from '../../lib/data';
import { chf } from '../../lib/format';
import { useRows } from '../../lib/hooks';
import type { ModProps } from '../../pages/ModulePage';
import { clean } from '../shared';
import { qtyFmt } from './dialogs';
import { aliasKey, key, matchRow, parseLine, unitOf, type ImportRow } from './importer';
import { readOrderFile, rowsFromText } from './readList';

const NEW = '__neu';
const num = (s: string) => Number(s.replace(/['’]/g, '').replace(',', '.'));
interface Line { id: number; on: boolean; raw: string; name: string; sku: string | null; qty: string; unit: string; price: number | null; target: string; how: 'nummer' | 'gelernt' | 'name' | null; sure: boolean; guess: string }
interface Done { lines: { name: string; qty: number; unit: string; created: boolean; id: string }[]; created: number }

let seq = 0;
const toLine = (r: ImportRow, items: StockItem[], aliases: StockAlias[]): Line => {
  const m = matchRow(r, items, aliases);
  const unit = m.item?.unit ?? r.unit ?? 'Stk.';
  return { id: ++seq, on: true, raw: r.raw, name: r.name, sku: r.sku, qty: qtyFmt(r.qty), unit: r.unit ?? unit, price: r.price, target: m.item?.id ?? NEW, how: m.how, sure: m.sure, guess: m.item?.id ?? '' };
};

export function Import({ edit }: ModProps) {
  const items = useRows<StockItem>('stock_items', { order: ['name', 'asc'] });
  const aliases = useRows<StockAlias>('stock_aliases', {}, edit);
  const [lines, setLines] = useState<Line[] | null>(null);
  const [source, setSource] = useState('');
  const [paste, setPaste] = useState<string | null>(null);
  const [prog, setProg] = useState<{ label: string; pct: number | null } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState('Lieferung');
  const [prices, setPrices] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const [skipped, setSkipped] = useState<string[]>([]);
  const byId = useMemo(() => new Map((items.rows ?? []).map((i) => [i.id, i])), [items.rows]);

  if (!edit) return <AppShell title="Lieferschein oder Bestellliste einlesen" back="/m/lager"><Empty>Bestelllisten einlesen dürfen nur Personen mit «bearbeiten» im Lager.</Empty></AppShell>;
  if (!items.rows) return <AppShell title="Lieferschein oder Bestellliste einlesen" back="/m/lager"><ErrorBox msg={items.err} />{!items.err && <Spinner />}</AppShell>;

  const take = (rows: ImportRow[], from: string, skip: string[] = []) => {
    if (!rows.length) { setErr(`In ${from} wurden keine Artikel erkannt. Tipp: Die Liste gerade und hell fotografieren, oder den Text einfügen.`); return; }
    setLines(rows.map((r) => toLine(r, items.rows!, aliases.rows ?? [])));
    setSkipped(skip); setSource(from); setErr(null); setDone(null);
  };
  /** Übergangene Zeile doch als Position übernehmen */
  const addSkipped = (raw: string) => {
    const r = parseLine(raw) ?? { raw, qty: 1, unit: null, sku: null, name: raw, price: null };
    setLines((ls) => [...(ls ?? []), { ...toLine(r, items.rows!, aliases.rows ?? []), sure: false }]);
    setSkipped((xs) => xs.filter((x) => x !== raw));
  };
  async function onFile(f: File, foto: boolean) {
    setErr(null); setDone(null); setProg({ label: 'Datei wird gelesen', pct: null });
    try {
      const r = await readOrderFile(f, (label, pct) => setProg({ label, pct }));
      take(r.rows, foto ? 'dem Foto' : `«${f.name}»`, r.skipped);
      setNote(`Lieferung · ${foto ? 'Foto' : f.name.replace(/\.\w+$/, '')}`.slice(0, 120));
    } catch (e) { setErr((e as Error).message); }
    setProg(null);
  }
  const upd = (id: number, patch: Partial<Line>) => setLines((ls) => ls!.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  const chosen = (lines ?? []).filter((l) => l.on);
  const news = chosen.filter((l) => l.target === NEW);
  const bad = chosen.find((l) => !(num(l.qty) > 0) || (l.target === NEW && l.name.trim().length < 2));

  async function book() {
    if (!lines || !chosen.length) return;
    if (bad) { setErr(`Bitte bei «${bad.name || bad.raw}» Menge und Bezeichnung prüfen.`); return; }
    setBusy(true); setErr(null);
    const out: Done = { lines: [], created: 0 };
    const createdByKey = new Map<string, StockItem>();
    const known = new Map((aliases.rows ?? []).map((a) => [a.alias, a]));
    let left = [...lines];
    try {
      for (const l of chosen) {
        let it: StockItem | undefined = l.target === NEW ? createdByKey.get(key(l.name)) : byId.get(l.target);
        let created = false;
        if (!it) {
          const unit = l.unit.trim() || 'Stk.';
          it = await backend.insert<StockItem>('stock_items', clean({ name: l.name.trim(), sku: l.sku ?? '', unit, qty: 0, min_qty: 0, price: l.price, notes: '' }));
          createdByKey.set(key(l.name), it); created = true; out.created++;
        } else if (prices && l.price != null && Number(it.price ?? 0) !== l.price && l.target !== NEW) {
          await backend.update('stock_items', it.id, { price: l.price });
        }
        const q = num(l.qty);
        await backend.insert('stock_moves', clean({ item_id: it.id, qty: q, note: note.trim() || 'Lieferung' }));
        // Schreibweise des Lieferanten merken, wenn sie vom Artikelnamen abweicht (nur sichere oder von Hand gewählte Zuordnungen)
        const a = aliasKey(l.name);
        if (l.sure && a.length >= 2 && a !== key(it.name) && !(it.sku && l.sku && key(it.sku) === key(l.sku))) {
          const old = known.get(a);
          if (!old) { const n = await backend.insert<StockAlias>('stock_aliases', { item_id: it.id, alias: a }).catch(() => null); if (n) known.set(a, n); }
          else if (old.item_id !== it.id) await backend.update('stock_aliases', old.id, { item_id: it.id }).catch(() => undefined);
        }
        out.lines.push({ name: it.name, qty: q, unit: it.unit, created, id: it.id });
        left = left.filter((x) => x.id !== l.id);
      }
      setDone(out); setLines(null);
      toast(`${out.lines.length} ${out.lines.length === 1 ? 'Position' : 'Positionen'} eingebucht${out.created ? `, ${out.created} ${out.created === 1 ? 'neuer Artikel' : 'neue Artikel'} angelegt` : ''}.`);
      void items.reload(); void aliases.reload();
    } catch (e) {
      // Bereits gebuchte Zeilen verschwinden aus der Liste, damit nichts doppelt gebucht wird
      setLines(left); setErr(`${(e as Error).message}${out.lines.length ? ` · ${out.lines.length} Positionen wurden bereits eingebucht.` : ''}`);
      void items.reload();
    }
    setBusy(false);
  }

  const pill = (l: Line) => l.target === NEW ? <span className="pill blue">Neuer Artikel</span>
    : l.target === l.guess && !l.sure ? <span className="pill amber">Bitte prüfen</span>
      : <span className="pill green">{l.target !== l.guess ? 'Gewählt' : l.how === 'nummer' ? 'Artikelnummer' : l.how === 'gelernt' ? 'Bekannt' : 'Gefunden'}</span>;

  return (
    <AppShell title="Lieferschein oder Bestellliste einlesen" back="/m/lager">
      {!lines && (
        <section className="card" aria-label="Liste wählen">
          <p>Fotografieren Sie die Bestellliste oder den Lieferschein, laden Sie eine Datei hoch oder fügen Sie den Text ein. Trick2 erkennt die Artikel aus Ihrer Artikelliste und bucht sie ins Lager. Was noch nicht im Lager ist, wird als neuer Artikel angelegt.</p>
          <div className="row wrap imp-src">
            <FileButton className="btn pri" accept="image/*" capture="environment" disabled={!!prog} onFile={(f) => void onFile(f, true)}><Icon name="plus" size={18} />Foto aufnehmen</FileButton>
            <FileButton accept="image/*,.pdf,.csv,.tsv,.txt,.xlsx,application/pdf,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={!!prog} onFile={(f) => void onFile(f, false)}>Datei hochladen</FileButton>
            <button className="btn" disabled={!!prog} onClick={() => { setPaste((x) => x ?? ''); setTimeout(() => document.getElementById('imp-t')?.focus(), 0); }} aria-expanded={paste != null}>Text einfügen</button>
          </div>
          <p className="muted small">Foto oder Bild, PDF, Excel (.xlsx) oder CSV. Die Texterkennung läuft direkt auf diesem Gerät, die Liste wird nicht an fremde Dienste geschickt.</p>
          {paste != null && (
            <div className="fl">
              <label htmlFor="imp-t">Lieferschein oder Bestellliste (eine Position pro Zeile)</label>
              <textarea id="imp-t" rows={7} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={'z. B.\n10 Stk Köderbox mittel\n2 Karton Wespenschaum 500 ml\nBOX-K Köderbox klein 30'} />
              <div><button className="btn pri" disabled={!paste.trim()} onClick={() => { take(rowsFromText(paste), 'dem Text'); setNote('Lieferung'); }}>Artikel erkennen</button></div>
            </div>
          )}
          {prog && (
            <div className="imp-prog" role="status" aria-live="polite">
              <span>{prog.label}{prog.pct != null ? ` … ${prog.pct} %` : ' …'}</span>
              <div className="bar"><i style={{ width: `${prog.pct ?? 15}%` }} className={prog.pct == null ? 'busy' : ''} /></div>
            </div>
          )}
          <ErrorBox msg={err} />
        </section>
      )}

      {done && (
        <section className="card" aria-label="Eingebucht">
          <h2><Icon name="check" size={20} /> Eingebucht</h2>
          <p>{done.lines.length} {done.lines.length === 1 ? 'Position' : 'Positionen'} zugebucht{done.created ? `, davon ${done.created} ${done.created === 1 ? 'neuer Artikel' : 'neue Artikel'}` : ''}.</p>
          <div className="moves">
            {done.lines.map((l, i) => (
              <div key={i} className="move"><span className="mq pos">+{qtyFmt(l.qty)}</span><span className="lmain"><Link to={`/m/lager/${l.id}`}>{l.name}</Link><span className="muted small">{l.unit}{l.created ? ' · neu angelegt' : ''}</span></span></div>
            ))}
          </div>
          <div className="row wrap"><Link className="btn pri" to="/m/lager">Zum Lager</Link><button className="btn" onClick={() => { setDone(null); setPaste(null); }}>Weitere Liste einlesen</button></div>
        </section>
      )}

      {lines && (
        <>
          <section className="card" aria-label="Erkannte Positionen">
            <div className="sechead"><h2>Erkannt in {source}: {lines.length} {lines.length === 1 ? 'Position' : 'Positionen'}</h2><button className="btn sm" onClick={() => { setLines(null); setSkipped([]); setErr(null); }}>Andere Liste</button></div>
            <p className="muted small">Bitte kurz prüfen: Menge, Lagerartikel oder «Neuer Artikel». Gelb markierte Zeilen sind unsicher.</p>
            <div className="implist">
              {lines.map((l, i) => {
                const it = byId.get(l.target);
                const ru = unitOf(l.unit);
                return (
                  <div key={l.id} className={'imp' + (l.on ? '' : ' off')} aria-label={`Position ${i + 1}: ${l.name}`}>
                    <input type="checkbox" checked={l.on} onChange={(e) => upd(l.id, { on: e.target.checked })} aria-label={`${l.name} übernehmen`} />
                    <div className="imp-q">
                      <input inputMode="decimal" value={l.qty} onChange={(e) => upd(l.id, { qty: e.target.value })} aria-label={`Menge ${l.name}`} disabled={!l.on} />
                      <span className="muted small">{it ? it.unit : l.unit}</span>
                    </div>
                    <div className="imp-m">
                      <select value={l.target} onChange={(e) => upd(l.id, { target: e.target.value, sure: true })} aria-label={`Lagerartikel für ${l.name}`} disabled={!l.on}>
                        <option value={NEW}>+ Neuer Artikel anlegen</option>
                        {items.rows!.map((x) => <option key={x.id} value={x.id}>{x.name}{x.sku ? ` (${x.sku})` : ''}</option>)}
                      </select>
                      {l.target === NEW && (
                        <div className="imp-new">
                          <input value={l.name} onChange={(e) => upd(l.id, { name: e.target.value })} aria-label="Bezeichnung neuer Artikel" disabled={!l.on} />
                          <input value={l.unit} onChange={(e) => upd(l.id, { unit: e.target.value })} aria-label="Einheit neuer Artikel" list="imp-ul" disabled={!l.on} />
                        </div>
                      )}
                      <span className="muted small imp-raw">{pill(l)} Erkannt: «{l.raw}»{l.price != null ? ` · ${chf(l.price)}` : ''}</span>
                      {it && ru && ru !== 'Stk.' && ru !== it.unit && <span className="warn">Auf der Liste in {ru}, im Lager in {it.unit} geführt: Menge bitte umrechnen.</span>}
                    </div>
                  </div>
                );
              })}
            </div>
            <datalist id="imp-ul">{['Stk.', 'Pack', 'Karton', 'Rolle', 'Dose', 'Tube', 'Box', 'Eimer', 'Sack', 'kg', 'l', 'm'].map((u) => <option key={u} value={u} />)}</datalist>
            <button className="btn sm" onClick={() => setLines((ls) => [...ls!, { id: ++seq, on: true, raw: 'von Hand ergänzt', name: '', sku: null, qty: '1', unit: 'Stk.', price: null, target: NEW, how: null, sure: true, guess: '' }])}>+ Position ergänzen</button>
            {skipped.length > 0 && (
              <details className="imp-skip">
                <summary>{skipped.length === 1 ? '1 Zeile übergangen' : `${skipped.length} Zeilen übergangen`} (Kopf, Adressen, Zusatzangaben wie EAN oder Charge, Hinweise)</summary>
                <p className="muted small">Fehlt ein Artikel? Die Zeile hier übernehmen und danach Menge und Artikel prüfen.</p>
                <ul aria-label="Übergangene Zeilen">
                  {skipped.map((x, i) => <li key={i}><span>{x}</span><button className="linkbtn" onClick={() => addSkipped(x)} aria-label={`«${x}» als Position übernehmen`}>Übernehmen</button></li>)}
                </ul>
              </details>
            )}
          </section>
          <section className="card" aria-label="Einbuchen">
            <div className="row2">
              <div className="fl"><label htmlFor="imp-n">Bemerkung zur Buchung</label><input id="imp-n" value={note} onChange={(e) => setNote(e.target.value)} maxLength={120} /></div>
              <label className="row imp-pr"><input type="checkbox" checked={prices} onChange={(e) => setPrices(e.target.checked)} /> Einstandspreise vorhandener Artikel aus der Liste übernehmen</label>
            </div>
            <ErrorBox msg={err} />
            <div className="row wrap imp-go">
              <span className="muted">{chosen.length} {chosen.length === 1 ? 'Position' : 'Positionen'}{news.length ? ` · ${news.length} ${news.length === 1 ? 'neuer Artikel' : 'neue Artikel'}` : ''}</span>
              <button className="btn pri" disabled={busy || !chosen.length} onClick={() => void book()}>{busy ? 'Wird eingebucht …' : `Einbuchen (${chosen.length})`}</button>
            </div>
          </section>
        </>
      )}
    </AppShell>
  );
}
