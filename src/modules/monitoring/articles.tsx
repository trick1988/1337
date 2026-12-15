// Artikel im Monitoringplan: Formen, Symbol, Liste der Firma und Verwaltung (0007_monitoring_artikel_fotos.sql)
import { useCallback, useMemo, useState } from 'react';
import { useConfirm } from '../../components/kit';
import { ErrorBox, Modal, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import { ASSET_LOOKS, articleFallback, isAssetKey, type ArticleLook, type ArticleShape, type PlanArticle } from '../../lib/data';
import { useRows } from '../../lib/hooks';

/** Kontrollstatus einer Falle: Text und Farbe */
export const STATUS: Record<string, [string, string]> = { ok: ['OK', '#16a34a'], befall: ['Befall', '#dc2626'], defekt: ['Defekt', '#d97706'] };

export const SHAPES: [ArticleShape, string][] = [
  ['square', 'Quadrat'], ['circle', 'Kreis'], ['diamond', 'Raute'], ['triangle', 'Dreieck'], ['hexagon', 'Sechseck'], ['star', 'Stern'], ['cross', 'Kreuz']
];
export const ART_COLORS = ['#2563EB', '#1d4ed8', '#12294A', '#0e7490', '#16a34a', '#9333ea', '#c2410c', '#9a3412', '#d97706', '#dc2626', '#db2777', '#475569'];

/** Ecken einer Form um (0,0) mit halber Grösse s. null = Kreis. Gilt für den Plan, das Symbol und das PDF. */
export function shapePoints(shape: ArticleShape, s: number): [number, number][] | null {
  const ring = (n: number, r: number, start = -90) => Array.from({ length: n }, (_, i) => { const a = (start + (360 / n) * i) * Math.PI / 180; return [r * Math.cos(a), r * Math.sin(a)] as [number, number]; });
  switch (shape) {
    case 'circle': return null;
    case 'diamond': return [[0, -1.3 * s], [1.3 * s, 0], [0, 1.3 * s], [-1.3 * s, 0]];
    case 'triangle': return [[0, -1.4 * s], [1.3 * s, 1 * s], [-1.3 * s, 1 * s]];
    case 'hexagon': return ring(6, 1.2 * s);
    case 'star': return ring(10, 1, -90).map(([x, y], i) => [x * (i % 2 ? 0.62 : 1.5) * s, y * (i % 2 ? 0.62 : 1.5) * s]);
    case 'cross': { const w = 0.45 * s, r = 1.25 * s; return [[-w, -r], [w, -r], [w, -w], [r, -w], [r, w], [w, w], [w, r], [-w, r], [-w, w], [-r, w], [-r, -w], [-w, -w]]; }
    default: return [[-s, -s], [s, -s], [s, s], [-s, s]];
  }
}

/** Symbole für Fahrzeuge und Maschinen im Plan (0035_plan_objekte.sql), im Raster 24 × 24 */
export const GLYPHS: Record<string, string> = {
  // Lieferwagen von der Seite (Ladefläche, Kabine, zwei Räder), gefüllt: bleibt auch klein gut erkennbar
  _fz: 'M1.5 6a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v9.5h-12zM14.5 8.5h4.3l3.7 3.8v3.2h-8zM6 20.3a2.6 2.6 0 1 0 0-5.2 2.6 2.6 0 0 0 0 5.2zM18 20.3a2.6 2.6 0 1 0 0-5.2 2.6 2.6 0 0 0 0 5.2z',
  // Zahnrad mit Loch (evenodd)
  _ma: 'M19.18 9.51 L22.16 9.77 L22.16 14.23 L19.18 14.49 L18.84 15.32 L20.76 17.61 L17.61 20.76 L15.32 18.84 L14.49 19.18 L14.23 22.16 L9.77 22.16 L9.51 19.18 L8.68 18.84 L6.39 20.76 L3.24 17.61 L5.16 15.32 L4.82 14.49 L1.84 14.23 L1.84 9.77 L4.82 9.51 L5.16 8.68 L3.24 6.39 L6.39 3.24 L8.68 5.16 L9.51 4.82 L9.77 1.84 L14.23 1.84 L14.49 4.82 L15.32 5.16 L17.61 3.24 L20.76 6.39 L18.84 8.68Z M15.1 12a3.1 3.1 0 1 0 -6.2 0a3.1 3.1 0 1 0 6.2 0Z'
};

/** Form als SVG an der Stelle (cx, cy). fill: andere Füllung (z. B. für den Schatten) */
export function ShapeSvg({ a, cx, cy, s, stroke, sw, fill }: { a: ArticleLook; cx: number; cy: number; s: number; stroke?: string; sw?: number; fill?: string }) {
  const f = fill ?? a.color;
  const glyph = !fill && GLYPHS[a.key];
  if (glyph) {
    // Fahrzeug oder Maschine: abgerundetes Quadrat mit weissem Symbol
    const r = s * 1.12, k = (r * 1.5) / 24;
    return (
      <g>
        <rect x={cx - r} y={cy - r} width={2 * r} height={2 * r} rx={r * 0.32} fill={f} stroke={stroke} strokeWidth={sw} />
        <path d={glyph} transform={`translate(${cx - 12 * k} ${cy - 12 * k}) scale(${k})`} fill="#fff" fillRule="evenodd" stroke={f} strokeWidth={1.1} strokeLinejoin="round" />
      </g>
    );
  }
  if (GLYPHS[a.key]) { const r = s * 1.12; return <rect x={cx - r} y={cy - r} width={2 * r} height={2 * r} rx={r * 0.32} fill={f} stroke={stroke} strokeWidth={sw} />; }
  if (a.shape === 'square') return <rect x={cx - s} y={cy - s} width={2 * s} height={2 * s} rx={s * 0.28} fill={f} stroke={stroke} strokeWidth={sw} />;
  const p = shapePoints(a.shape, s);
  if (!p) return <circle cx={cx} cy={cy} r={s * 1.1} fill={f} stroke={stroke} strokeWidth={sw} />;
  return <polygon points={p.map(([x, y]) => `${cx + x},${cy + y}`).join(' ')} fill={f} stroke={stroke} strokeWidth={sw} strokeLinejoin="round" />;
}

export function ArtIcon({ a, size = 18 }: { a: ArticleLook; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="-10 -10 20 20" aria-hidden="true" className="ai">
      {GLYPHS[a.key] ? <ShapeSvg a={a} cx={0} cy={0} s={7.6} />
        : a.shape === 'square' ? <rect x="-7" y="-7" width="14" height="14" rx="2" fill={a.color} /> : a.shape === 'circle' ? <circle r="7.5" fill={a.color} /> : <ShapeSvg a={a} cx={0} cy={0} s={6.5} />}
    </svg>
  );
}

/** Artikel der eigenen Firma (jede Firma legt ihre eigenen an; solange sie laden, ist die Liste leer) */
export function useArticles() {
  const q = useRows<PlanArticle>('plan_articles', { order: ['sort', 'asc'] });
  const rows = useMemo(() => (q.rows ? [...q.rows].sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name, 'de')) : []), [q.rows]);
  const all: ArticleLook[] = rows;
  const byKey = useMemo(() => new Map(all.map((a) => [a.key, a])), [all]);
  // Fahrzeuge und Maschinen (0035_plan_objekte.sql) haben ein festes Aussehen
  const of = useCallback((k: string) => byKey.get(k) ?? (isAssetKey(k) ? ASSET_LOOKS[k] : articleFallback(k)), [byKey]);
  const active = useMemo(() => rows.filter((a) => a.active), [rows]);
  return { all, rows, active, of, loaded: !!q.rows || !!q.err, err: q.err, reload: q.reload };
}

/** Kürzel aus dem Namen vorschlagen: Anfangsbuchstaben, höchstens 5 Zeichen */
export function suggestPrefix(name: string, taken: Set<string>) {
  const clean = (t: string) => t.toUpperCase().replace(/Ä/g, 'A').replace(/Ö/g, 'O').replace(/Ü/g, 'U').replace(/[^A-Z0-9]/g, '');
  const words = name.split(/[\s\-–/]+/).map(clean).filter(Boolean);
  let base = words.length > 1 ? words.map((w) => w[0]).join('').slice(0, 4) : (words[0] ?? '').slice(0, 3);
  if (!base) base = 'A';
  if (!taken.has(base)) return base;
  for (let i = 2; i < 100; i++) { const c = (base.slice(0, 5 - String(i).length) + i); if (!taken.has(c)) return c; }
  return base;
}

const dbMsg = (m: string) =>
  /plan_articles_prefix\b|prefix.*(duplicate|unique)/i.test(m) && !/prefix_ok/.test(m) ? 'Dieses Kürzel ist schon vergeben.'
  : /plan_articles_name_uq/i.test(m) ? 'Diesen Artikel gibt es schon.'
  : /prefix_ok/.test(m) ? 'Das Kürzel hat 1 bis 5 Buchstaben oder Ziffern.'
  : m;

type Draft = { id: string | null; name: string; prefix: string; color: string; shape: ArticleShape; auto: boolean };

/** Artikel verwalten: anlegen, ändern, ausblenden, löschen */
export function ArticleManager({ onClose, onChanged, edit }: { onClose: () => void; onChanged: () => void; edit: boolean }) {
  const q = useRows<PlanArticle>('plan_articles', { order: ['sort', 'asc'] });
  const rows = useMemo(() => [...(q.rows ?? [])].sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name, 'de')), [q.rows]);
  const [d, setD] = useState<Draft | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { confirm, dialog } = useConfirm();
  const taken = (except: string | null) => new Set(rows.filter((r) => r.id !== except).map((r) => r.prefix));

  const startNew = () => { setErr(null); setD({ id: null, name: '', prefix: '', color: ART_COLORS[5], shape: 'triangle', auto: true }); };
  const startEdit = (a: PlanArticle) => { setErr(null); setD({ id: a.id, name: a.name, prefix: a.prefix, color: a.color, shape: a.shape, auto: false }); };
  const done = () => { void q.reload(); onChanged(); };

  async function save() {
    if (!d) return;
    const name = d.name.trim(), prefix = d.prefix.trim().toUpperCase();
    if (!name) { setErr('Bitte einen Namen angeben.'); return; }
    if (!/^[A-Z0-9]{1,5}$/.test(prefix)) { setErr('Das Kürzel hat 1 bis 5 Buchstaben oder Ziffern (z. B. IM für Insektenmonitor).'); return; }
    if (rows.some((r) => r.id !== d.id && r.name.trim().toLowerCase() === name.toLowerCase())) { setErr(`«${name}» gibt es schon.`); return; }
    if (taken(d.id).has(prefix)) { setErr(`Das Kürzel ${prefix} ist schon vergeben.`); return; }
    setBusy(true); setErr(null);
    try {
      if (d.id) await backend.update('plan_articles', d.id, { name, prefix, color: d.color, shape: d.shape });
      else await backend.insert('plan_articles', { name, prefix, color: d.color, shape: d.shape, sort: Math.max(0, ...rows.map((r) => r.sort)) + 10 });
      toast(d.id ? `«${name}» gespeichert.` : `«${name}» angelegt. Sie finden den Artikel oben in der Werkzeugleiste.`);
      setD(null); done();
    } catch (e) { setErr(dbMsg((e as Error).message)); } finally { setBusy(false); }
  }
  async function toggle(a: PlanArticle) {
    try { await backend.update('plan_articles', a.id, { active: !a.active }); done(); }
    catch (e) { toast((e as Error).message, true); }
  }
  async function del(a: PlanArticle) {
    if (!(await confirm(`Artikel «${a.name}» löschen? Das geht nur, solange er in keinem Plan steht.`, 'Löschen'))) return;
    try { await backend.remove('plan_articles', a.id); toast(`«${a.name}» gelöscht.`); if (d?.id === a.id) setD(null); done(); }
    catch (e) { toast((e as Error).message, true); }
  }

  const look: ArticleLook | null = d ? { key: 'neu', name: d.name || 'Neuer Artikel', prefix: d.prefix, color: d.color, shape: d.shape } : null;
  return (
    <Modal title="Artikel im Plan" onClose={onClose} wide
      footer={d ? <><button key="cancel" type="button" className="btn" onClick={() => setD(null)} disabled={busy}>Abbrechen</button><button key="save" type="submit" className="btn pri" form="art" disabled={busy}>{busy ? 'Wird gespeichert …' : d.id ? 'Speichern' : 'Artikel anlegen'}</button></>
        : <><button key="close" type="button" className="btn" onClick={onClose}>Schliessen</button>{edit && <button key="new" type="button" className="btn pri" onClick={startNew}>Neuer Artikel</button>}</>}>
      {!d && <>
        <p className="muted small">Alles, was Sie im Plan markieren möchten, legen Sie hier selbst an: z. B. Köderboxen und Fallen, Kontrollpunkte, Feuerlöscher, Melder, Zugänge oder Hydranten. Jeder Artikel hat ein Kürzel; damit werden die Punkte im Plan nummeriert (z. B. KP001, KP002).</p>
        <ErrorBox msg={q.err} />
        {q.rows && !rows.length && <p className="empty" id="art-leer">Noch keine Artikel angelegt.{edit ? ' Mit «Neuer Artikel» legen Sie den ersten an.' : ''}</p>}
        <div className="artlist">
          {rows.map((a) => (
            <div key={a.id} className={'artrow' + (a.active ? '' : ' off')}>
              <ArtIcon a={a} size={22} />
              <span className="artname"><b>{a.name}</b><span className="muted small">{a.prefix}001, {a.prefix}002 …{a.active ? '' : ' · ausgeblendet'}</span></span>
              {edit && <span className="row">
                <button className="btn sm" onClick={() => startEdit(a)}>Ändern</button>
                <button className="btn sm" onClick={() => void toggle(a)} title={a.active ? 'Nicht mehr in der Werkzeugleiste zeigen. Bestehende Fallen bleiben.' : 'Wieder in der Werkzeugleiste zeigen'}>{a.active ? 'Ausblenden' : 'Einblenden'}</button>
                <button className="btn sm danger" onClick={() => void del(a)} aria-label={`${a.name} löschen`}>Löschen</button>
              </span>}
            </div>
          ))}
        </div>
      </>}
      {d && look && (
        <form id="art" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <div className="artprev"><ArtIcon a={look} size={34} /><span><b>{look.name}</b><span className="muted small">{(d.prefix || '…').toUpperCase()}001</span></span></div>
          <div className="row2">
            <div className="fl"><label htmlFor="art-n">Name *</label>
              <input id="art-n" value={d.name} maxLength={60} placeholder="z. B. Kontrollpunkt, Köderbox, Feuerlöscher" onChange={(e) => { const name = e.target.value; setD({ ...d, name, prefix: d.auto ? suggestPrefix(name, taken(d.id)) : d.prefix }); }} /></div>
            <div className="fl"><label htmlFor="art-p">Kürzel * (für die Nummer)</label>
              <input id="art-p" value={d.prefix} maxLength={5} placeholder="z. B. KP" autoCapitalize="characters" onChange={(e) => setD({ ...d, prefix: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''), auto: false })} /></div>
          </div>
          <div className="fl"><span className="lbltxt">Form</span>
            <div className="shapes" role="radiogroup" aria-label="Form">
              {SHAPES.map(([k, t]) => <button type="button" key={k} role="radio" aria-checked={d.shape === k} className={'shapebtn' + (d.shape === k ? ' on' : '')} onClick={() => setD({ ...d, shape: k })}><ArtIcon a={{ ...look, shape: k }} size={22} /><span>{t}</span></button>)}
            </div></div>
          <div className="fl"><span className="lbltxt">Farbe</span>
            <div className="swatches wrap">
              {ART_COLORS.map((c) => <button type="button" key={c} style={{ background: c }} className={d.color.toLowerCase() === c.toLowerCase() ? 'on' : ''} aria-label={`Farbe ${c}`} onClick={() => setD({ ...d, color: c })} />)}
              <label className="colorpick" title="Eigene Farbe"><input type="color" value={d.color} onChange={(e) => setD({ ...d, color: e.target.value })} aria-label="Eigene Farbe" /></label>
            </div></div>
          <ErrorBox msg={err} />
        </form>
      )}
      {dialog}
    </Modal>
  );
}
