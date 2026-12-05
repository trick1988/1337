// Offerte frei gestalten: Seiten hinzufügen und entfernen, darauf Abschnitte mit Titel, Text, Bildern und Preisen.
// Der Block «Positionen und Total» lässt sich wie ein Abschnitt verschieben. Gespeichert wird mit der Offerte («Speichern»).
import { useState } from 'react';
import { FileButton, useConfirm } from '../../components/kit';
import { Icon } from '../../components/Icon';
import { toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import { flatLabel, type FlatRate, type Invoice, type InvoiceLine, type OfferImage, type OfferLayout, type OfferSection } from '../../lib/data';
import { preparePhoto } from '../../lib/files';
import { chf } from '../../lib/format';
import { useFileUrl } from '../../lib/hooks';
import { lineAmount, totals } from './invoice';
import * as O from './offerLayout';

const UP = 'M12 19V5M6 11l6-6 6 6', DOWN = 'M12 5v14M6 13l6 6 6-6', CLOSE = 'M6 6l12 12M18 6L6 18';
const PHOTO = 'M4 8h3l2-3h6l2 3h3v11H4zM12 17a4 4 0 100-8 4 4 0 000 8z';
const MINUS = 'M5 12h14', PLUS = 'M12 5v14M5 12h14';

type Update = (fn: (cur: Invoice) => Partial<Invoice>) => void;
/** Textfeld wächst mit (etwa 90 Zeichen pro Zeile), höchstens 14 Zeilen */
const rowsFor = (t?: string) => Math.min(14, Math.max(3, (t ?? '').split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 90)), 0) + 1));

export function OfferLayoutCard({ inv, layout, ro, update, current, rates, numText, onDropFiles }: {
  inv: Invoice; layout: OfferLayout; ro: boolean;
  /** Änderung am aktuellen Stand der Offerte (auch nach dem Hochladen eines Bildes, wenn inzwischen weiter getippt wurde) */
  update: Update;
  /** aktueller Stand (nach dem Hochladen) */
  current: () => Invoice | null;
  rates: FlatRate[]; numText: (s: string) => number;
  /** Bilder, die nicht mehr gebraucht werden */
  onDropFiles: (paths: string[]) => void;
}) {
  const { confirm, dialog } = useConfirm();
  const [busy, setBusy] = useState<{ id: string; text: string } | null>(null);
  const base = (cur: Invoice) => cur.layout ?? layout;
  const setLayout = (fn: (l: OfferLayout) => OfferLayout) => update((cur) => ({ layout: fn(base(cur)) }));
  const pages = layout.pages;
  const nSec = O.textSections(layout).length;
  const nImg = O.layoutImages(layout).length;
  let no = 0; // laufende Nummer der Abschnitte über alle Seiten

  const content = (secs: OfferSection[]) => secs.filter((s) => s.kind === 'text' && O.hasContent(s, inv.lines));
  async function removePage(i: number) {
    if (pages.length <= 1) return;
    const filled = content(pages[i].sections);
    if (filled.length && !(await confirm(`Seite ${i + 1} entfernen? ${filled.length === 1 ? 'Der Abschnitt' : `Die ${filled.length} Abschnitte`} darauf ${filled.length === 1 ? 'wird' : 'werden'} mit Bildern und Preisen gelöscht.`, 'Seite entfernen'))) return;
    const { layout: next, removed } = O.removePage(layout, i);
    const ids = new Set(removed.map((s) => s.id));
    update((cur) => ({ layout: next, lines: cur.lines.filter((l) => !l.sec || !ids.has(l.sec)) }));
    onDropFiles(removed.flatMap((s) => (s.images ?? []).map((im) => im.path)));
    toast(`Seite ${i + 1} entfernt.`);
  }
  function addPage() {
    if (pages.length >= O.LIMITS.pages) { toast(`Höchstens ${O.LIMITS.pages} Seiten.`, true); return; }
    setLayout((l) => O.addPage(l));
  }
  function addSection(page: number) {
    if (nSec >= O.LIMITS.sections) { toast(`Höchstens ${O.LIMITS.sections} Abschnitte.`, true); return; }
    const { layout: next, id } = O.addSection(layout, page);
    update(() => ({ layout: next }));
    // Fokus auf den Titel des neuen Abschnitts
    setTimeout(() => (document.querySelector(`[data-sec="${id}"] input`) as HTMLInputElement | null)?.focus(), 30);
  }
  async function removeSection(s: OfferSection, label: string) {
    if (O.hasContent(s, inv.lines) && !(await confirm(`${label} mit Text, Bildern und Preisen entfernen?`, 'Entfernen'))) return;
    update((cur) => ({ layout: O.removeSection(base(cur), s.id).layout, lines: cur.lines.filter((l) => l.sec !== s.id) }));
    onDropFiles((s.images ?? []).map((im) => im.path));
  }
  const patch = (id: string, fn: (s: OfferSection) => Partial<OfferSection>) => setLayout((l) => O.patchSection(l, id, fn));

  async function addImages(s: OfferSection, files: File[]) {
    const room = Math.min(O.LIMITS.images - (s.images?.length ?? 0), O.LIMITS.allImages - nImg);
    if (room <= 0) { toast(room === 0 && (s.images?.length ?? 0) >= O.LIMITS.images ? `Höchstens ${O.LIMITS.images} Bilder pro Abschnitt.` : `Höchstens ${O.LIMITS.allImages} Bilder pro Offerte.`, true); return; }
    if (files.length > room) toast(`Nur noch ${room} ${room === 1 ? 'Bild' : 'Bilder'} möglich, die übrigen wurden weggelassen.`, true);
    const list = files.slice(0, room), added: OfferImage[] = [];
    for (const [i, f] of list.entries()) {
      setBusy({ id: s.id, text: list.length > 1 ? `Bild ${i + 1} von ${list.length} …` : 'Bild wird hochgeladen …' });
      try {
        const img = await preparePhoto(f);
        const path = await backend.upload(img.blob, 'offerte-bild.jpg');
        added.push({ path, w: img.width, h: img.height });
      } catch (e) { toast((e as Error).message, true); }
    }
    setBusy(null);
    if (!added.length) return;
    // Abschnitt inzwischen entfernt: Dateien nicht liegen lassen
    const cur = current();
    if (!cur || !O.findSection(base(cur), s.id)) { onDropFiles(added.map((a) => a.path)); return; }
    patch(s.id, (x) => ({ images: [...(x.images ?? []), ...added] }));
  }
  function removeImage(s: OfferSection, path: string) {
    patch(s.id, (x) => ({ images: (x.images ?? []).filter((im) => im.path !== path) }));
    onDropFiles([path]);
  }

  const setLines = (fn: (lines: InvoiceLine[]) => InvoiceLine[]) => update((cur) => ({ lines: fn(cur.lines) }));
  const total = totals(inv).total;

  return (
    <section className="card olay" aria-label="Seiten und Abschnitte">
      <div className="sechead">
        <h2>Seiten und Abschnitte</h2>
        <span className="row pgstep" role="group" aria-label="Anzahl Seiten">
          <span className="muted small">Seiten</span>
          {!ro && <button type="button" className="iconbtn" aria-label="Letzte Seite entfernen" title="Letzte Seite entfernen" onClick={() => void removePage(pages.length - 1)} disabled={pages.length <= 1}><Icon d={MINUS} size={18} /></button>}
          <b className="pgnum" aria-live="polite">{pages.length}</b>
          {!ro && <button type="button" className="iconbtn" aria-label="Seite hinzufügen" title="Seite hinzufügen" onClick={addPage} disabled={pages.length >= O.LIMITS.pages}><Icon d={PLUS} size={18} /></button>}
        </span>
      </div>
      {!ro && <p className="muted small">Gestalten Sie die Offerte nach Belieben: Abschnitte mit Titel, Text, Bildern und Preisen. Jede Seite beginnt im PDF auf einem neuen Blatt; wird sie zu voll, geht es auf dem nächsten weiter. Die Preise der Abschnitte zählen zum Total.</p>}
      {pages.map((pg, pi) => (
        <div key={pg.id} className="opage" role="group" aria-label={`Seite ${pi + 1}`}>
          <div className="opagehead">
            <b>Seite {pi + 1}</b>
            <span className="muted small">{pi === 0 ? 'unter Briefkopf, Adresse und Angaben' : ''}</span>
            <span className="sp" />
            {!ro && pages.length > 1 && <button type="button" className="btn sm" onClick={() => void removePage(pi)}>Seite {pi + 1} entfernen</button>}
          </div>
          {pg.sections.map((s) => {
            if (s.kind === 'total') {
              const n = inv.lines.filter((l) => l.text.trim()).length;
              return (
                <div key={s.id} className="osec ototal" role="group" aria-label="Positionen und Total" data-sec={s.id}>
                  <div className="osechead">
                    <span className="ottl"><b>Positionen und Total</b><span className="muted small">{n} {n === 1 ? 'Position' : 'Positionen'} · Total {chf(total)} · darunter Gültigkeit und Bemerkung</span></span>
                    {!ro && <Mover layout={layout} id={s.id} label="Positionen und Total" onMove={(d) => setLayout((l) => O.moveSection(l, s.id, d))} />}
                  </div>
                </div>
              );
            }
            no += 1;
            const label = `Abschnitt ${no}`;
            const own = inv.lines.map((l, n) => ({ l, n })).filter(({ l }) => l.sec === s.id);
            const sum = own.reduce((a, { l }) => a + lineAmount(l), 0);
            const imgs = s.images ?? [];
            return (
              <div key={s.id} className="osec" role="group" aria-label={label} data-sec={s.id}>
                <div className="osechead">
                  <input aria-label={`${label} Titel`} value={s.title ?? ''} maxLength={O.LIMITS.title} disabled={ro} placeholder="Titel, z. B. Ausgangslage" onChange={(e) => patch(s.id, () => ({ title: e.target.value }))} />
                  {!ro && <Mover layout={layout} id={s.id} label={label} onMove={(d) => setLayout((l) => O.moveSection(l, s.id, d))} />}
                  {!ro && <button type="button" className="iconbtn" aria-label={`${label} entfernen`} title="Abschnitt entfernen" onClick={() => void removeSection(s, label)}><Icon d={CLOSE} size={16} /></button>}
                </div>
                <textarea aria-label={`${label} Text`} rows={rowsFor(s.text)} value={s.text ?? ''} maxLength={O.LIMITS.text} disabled={ro} placeholder="Text (optional)" onChange={(e) => patch(s.id, () => ({ text: e.target.value }))} />
                {imgs.length > 0 && (
                  <div className={`oimgs c${O.colsOf(s)}`}>
                    {imgs.map((im, k) => <Thumb key={im.path} path={im.path} label={`${label} Bild ${k + 1}`} onRemove={ro ? undefined : () => removeImage(s, im.path)} />)}
                  </div>
                )}
                {!ro && (
                  <div className="row wrap">
                    <FileButton accept="image/*" multiple className="btn sm" disabled={!!busy} onFiles={(fs) => void addImages(s, fs)}>
                      <Icon d={PHOTO} size={16} />{busy?.id === s.id ? busy.text : 'Bilder hinzufügen'}
                    </FileButton>
                    {imgs.length > 0 && (
                      <select aria-label={`${label} Anordnung der Bilder`} className="sm" value={O.colsOf(s)} onChange={(e) => patch(s.id, () => ({ cols: Number(e.target.value) as 1 | 2 | 3 }))}>
                        <option value={1}>Gross, 1 pro Zeile</option><option value={2}>2 nebeneinander</option><option value={3}>3 nebeneinander</option>
                      </select>
                    )}
                  </div>
                )}
                {own.length > 0 && (
                  <div className="lines" role="table" aria-label={`${label} Preise`}>
                    <div className="lrow lhead" role="row"><span>Beschreibung</span><span>Menge</span><span>Einheit</span><span>Preis</span><span>Betrag</span><span /></div>
                    {own.map(({ l, n }, k) => {
                      const set = (p: Partial<InvoiceLine>) => setLines((ls) => ls.map((x, j) => (j === n ? { ...x, ...p } : x)));
                      const pl = `${label} Preis ${k + 1}`;
                      return (
                        <div key={n} className="lrow" role="row">
                          <input aria-label={`${pl} Beschreibung`} value={l.text} disabled={ro} placeholder="Beschreibung" onChange={(e) => set({ text: e.target.value })} />
                          <input aria-label={`${pl} Menge`} inputMode="decimal" value={String(l.qty)} disabled={ro} onChange={(e) => set({ qty: numText(e.target.value) })} />
                          <input aria-label={`${pl} Einheit`} list="iv-ul" value={l.unit} disabled={ro} onChange={(e) => set({ unit: e.target.value })} />
                          <input aria-label={`${pl} Preis`} inputMode="decimal" value={String(l.price)} disabled={ro} onChange={(e) => set({ price: numText(e.target.value) })} />
                          <span className="lamt">{chf(lineAmount(l))}</span>
                          {!ro ? <button type="button" className="iconbtn" aria-label={`${pl} entfernen`} onClick={() => setLines((ls) => ls.filter((_, j) => j !== n))}><Icon d={CLOSE} size={16} /></button> : <span />}
                        </div>
                      );
                    })}
                    {own.length > 1 && <div className="osum"><span className="muted small">Summe {s.title?.trim() || label}</span><b>{chf(sum)}</b></div>}
                  </div>
                )}
                {!ro && (
                  <div className="row wrap">
                    <button type="button" className="btn sm" onClick={() => setLines((ls) => [...ls, { text: s.title?.trim() ?? '', qty: 1, unit: 'Pauschal', price: 0, sec: s.id }])}><Icon name="plus" size={16} />Preis</button>
                    {rates.length > 0 && (
                      <select aria-label={`${label} Pauschale einfügen`} value="" className="sm" onChange={(e) => {
                        const r = rates.find((x) => x.id === e.target.value);
                        if (r) setLines((ls) => [...ls, { text: flatLabel(r.name, r.label), qty: 1, unit: 'Pauschal', price: Number(r.price ?? 0), sec: s.id }]);
                      }}><option value="">+ Pauschale</option>{rates.map((r) => <option key={r.id} value={r.id}>{r.name}{r.price != null ? ` (${chf(Number(r.price))})` : ' (Preis eintragen)'}</option>)}</select>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {!pg.sections.length && <p className="muted small">Leere Seite{ro ? '.' : ': Abschnitt hinzufügen oder einen Abschnitt hierher verschieben.'}</p>}
          {!ro && <button type="button" className="btn sm" onClick={() => addSection(pi)} disabled={nSec >= O.LIMITS.sections}><Icon name="plus" size={16} />Abschnitt auf Seite {pi + 1}</button>}
        </div>
      ))}
      {!ro && <div className="row wrap mt"><button type="button" className="btn sm" onClick={addPage} disabled={pages.length >= O.LIMITS.pages}><Icon name="plus" size={16} />Seite hinzufügen</button></div>}
      {dialog}
    </section>
  );
}

/** Nach oben / unten, auch auf die vorherige bzw. nächste Seite */
function Mover({ layout, id, label, onMove }: { layout: OfferLayout; id: string; label: string; onMove: (d: -1 | 1) => void }) {
  return (
    <span className="row nowrap omove">
      <button type="button" className="iconbtn" aria-label={`${label} nach oben`} title="Nach oben" disabled={!O.canMove(layout, id, -1)} onClick={() => onMove(-1)}><Icon d={UP} size={16} /></button>
      <button type="button" className="iconbtn" aria-label={`${label} nach unten`} title="Nach unten" disabled={!O.canMove(layout, id, 1)} onClick={() => onMove(1)}><Icon d={DOWN} size={16} /></button>
    </span>
  );
}

function Thumb({ path, label, onRemove }: { path: string; label: string; onRemove?: () => void }) {
  const url = useFileUrl(path);
  return (
    <div className="oimg">
      {url ? <img src={url} alt={label} /> : <span className="spin" />}
      {onRemove && <button type="button" className="iconbtn" aria-label={`${label} entfernen`} title="Bild entfernen" onClick={onRemove}><Icon d={CLOSE} size={14} /></button>}
    </div>
  );
}
