import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPE, type WheelEvent as RWE } from 'react';
import { flushSync } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { Icon } from '../../components/Icon';
import { useConfirm } from '../../components/kit';
import { Check, ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import { ASSET_LOOKS, isAssetKey, itemLabel, type ArticleLook, type Customer, type Machine, type Plan, type PlanArea, type PlanItem, type PlanPhoto, type Vehicle } from '../../lib/data';
import { dateTimeCH } from '../../lib/format';
import { useFileUrl, usePeople, useRows } from '../../lib/hooks';
import { canUse } from '../../lib/modules';
import type { Employee } from '../../lib/types';
import { AddPicker, type AddGroup } from './AddPicker';
import { AssetInfo, machineName, vehicleName } from './assets';
import { ArtIcon, ArticleManager, ShapeSvg, STATUS, useArticles } from './articles';
import { PdfDialog } from './PdfDialog';
import { PhotoSection } from './photos';
import { TrapQr, trapLabels } from './TrapQr';
import { deliverZonePlan, zoneMessage, type ZonePush } from './zones';

export { STATUS };
type VB = { x: number; y: number; w: number; h: number };
// art: eigener Artikel · veh: Fahrzeug · mach: Maschine (0035_plan_objekte.sql)
type Tool = 'select' | 'area' | `art:${string}` | `veh:${string}` | `mach:${string}`;
const placing = (t: Tool) => t.startsWith('art:') || t.startsWith('veh:') || t.startsWith('mach:');
type Sel = { t: 'item' | 'area'; id: string } | null;
const COLORS = ['#2563EB', '#16a34a', '#c2410c', '#9333ea', '#dc2626', '#0e7490'];

/** Punkt im Plan: fein gezeichnet (am Bildschirm etwa 12 px), mit leichtem Schatten; die Trefferfläche ist grösser als der Punkt */
function Marker({ i, a, k, sel }: { i: PlanItem; a: ArticleLook; k: number; sel: boolean }) {
  const s = 6 * k;
  const st = i.status ? STATUS[i.status][1] : null;
  const asset = isAssetKey(i.article);
  return (
    <g data-k="item" data-id={i.id} className="mk">
      <circle cx={i.x} cy={i.y} r={14 * k} fill="transparent" />
      {sel && <circle cx={i.x} cy={i.y} r={s * 2.3} fill="#2563EB" fillOpacity={0.14} stroke="#2563EB" strokeWidth={1.6 * k} />}
      <ShapeSvg a={a} cx={i.x} cy={i.y + 0.8 * k} s={s + 1.1 * k} fill="rgba(18, 41, 74, .22)" />
      <ShapeSvg a={a} cx={i.x} cy={i.y} s={asset ? s * 1.15 : s} stroke="#fff" sw={1.4 * k} />
      {st && <circle cx={i.x + s * (asset ? 1.25 : 1.05)} cy={i.y - s * (asset ? 1.25 : 1.05)} r={2.7 * k} fill={st} stroke="#fff" strokeWidth={1 * k} />}
    </g>
  );
}

/** Rechteck der Beschriftung in Bildpunkten (Grösse hängt vom Zoom ab, damit sie am Bildschirm gleich gross bleibt) */
function labelBox(i: PlanItem, text: string, k: number) {
  const fs = 11 * k, tw = text.length * fs * 0.56 + 13 * k, th = 19 * k;
  const bx = i.x + i.lx, by = i.y + i.ly;
  return { fs, tw, th, bx, by, rx: i.lx < 0 ? bx - tw : bx };
}

export function PlanEditor({ plan, edit, pdf, setPdf }: { plan: Plan; edit: boolean; pdf: boolean; setPdf: (v: boolean) => void }) {
  const url = useFileUrl(plan.file_path);
  const itemsQ = useRows<PlanItem>('plan_items', { eq: { plan_id: plan.id }, order: ['code', 'asc'] });
  const areasQ = useRows<PlanArea>('plan_areas', { eq: { plan_id: plan.id } });
  const photosQ = useRows<PlanPhoto>('plan_item_photos', { eq: { plan_id: plan.id } });
  const arts = useArticles();
  const [items, setItems] = useState<PlanItem[]>([]);
  const [areas, setAreas] = useState<PlanArea[]>([]);
  const [photos, setPhotos] = useState<PlanPhoto[]>([]);
  const [manage, setManage] = useState(false);
  // Fahrzeuge und Maschinen, die die Person sieht (0035_plan_objekte.sql): zum Setzen und für die Angaben im Plan
  const me = useMe();
  const canVeh = canUse(me, 'fahrzeuge'), canMach = canUse(me, 'maschinen');
  const vehQ = useRows<Vehicle>('vehicles', { order: ['plate', 'asc'] }, canVeh);
  const machQ = useRows<Machine>('machines', { order: ['name', 'asc'] }, canMach);
  useEffect(() => { if (itemsQ.rows) setItems(itemsQ.rows); }, [itemsQ.rows]);
  useEffect(() => { if (areasQ.rows) setAreas(areasQ.rows); }, [areasQ.rows]);
  useEffect(() => { if (photosQ.rows) setPhotos(photosQ.rows); }, [photosQ.rows]);
  const label = useCallback((i: PlanItem) => itemLabel(i, arts.of), [arts]);
  // QR-Etiketten (0047_qr_fallen.sql): Plan als Ort, Kunde und Firma unten; Überschrift = Artikel
  const custQ = useRows<Customer>('customers', { eq: { id: plan.customer_id ?? '' } }, !!plan.customer_id);
  const [qrBusy, setQrBusy] = useState(false);
  const qrHeading = (i: PlanItem) => (isAssetKey(i.article) ? ASSET_LOOKS[i.article].name : arts.of(i.article).name);
  async function printLabels(one: PlanItem | null) {
    setQrBusy(true);
    try {
      await trapLabels({
        company: me.company?.name ?? '', plan: plan.name, customer: custQ.rows?.[0]?.name ?? null,
        file: one ? `QR-Etikett_${one.code}` : `QR-Etiketten_${plan.name}`,
        load: async () => {
          if (one) return [{ code: one.qr_code ?? '', name: label(one), heading: qrHeading(one) }];
          // Alle: fehlende Codes zuerst erstellen (mit «bearbeiten»), dann frisch laden
          if (edit && items.some((i) => !i.qr_code)) await backend.rpc<number>('plan_qr_all', { p_plan: plan.id });
          const fresh = await backend.list<PlanItem>('plan_items', { eq: { plan_id: plan.id }, order: ['code', 'asc'] });
          setItems((l) => l.map((x) => ({ ...x, qr_code: fresh.find((y) => y.id === x.id)?.qr_code ?? x.qr_code ?? null })));
          return fresh.map((i) => ({ code: i.qr_code ?? '', name: label(i), heading: qrHeading(i) }));
        }
      });
    } finally { setQrBusy(false); }
  }

  const W = plan.width, H = plan.height;
  const svg = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [vb, setVb] = useState<VB>({ x: 0, y: 0, w: W, h: H });
  const vbRef = useRef(vb); vbRef.current = vb;
  const [tool, setTool] = useState<Tool>('select');
  const [sel, setSel] = useState<Sel>(null);
  // Beim Antippen einer Falle deren Fotos frisch holen (neue Fotos von Kolleginnen und Kollegen erscheinen sofort)
  const selItemId = sel?.t === 'item' && !sel.id.startsWith('tmp') ? sel.id : null;
  useEffect(() => {
    if (!selItemId) return;
    let live = true;
    backend.list<PlanPhoto>('plan_item_photos', { eq: { item_id: selItemId } })
      .then((rows) => { if (live) setPhotos((l) => [...l.filter((p) => p.item_id !== selItemId), ...rows]); }, () => undefined);
    return () => { live = false; };
  }, [selItemId]);
  const [draft, setDraft] = useState<[number, number][]>([]);
  const [naming, setNaming] = useState<[number, number][] | null>(null);
  const { confirm, dialog } = useConfirm();
  // Zuständige Personen der Flächen (0030_zonen_zuweisen.sql): sie erhalten den Plan als PDF unter «Dokumente»
  const { active: staff, byId } = usePeople();
  const personOf = useCallback((id: string | null | undefined) => (id ? byId.get(id)?.full_name ?? null : null), [byId]);
  const zoneWho = (a: PlanArea) => { const p = personOf(a.assignee_id); return p && p !== a.name ? p : null; };
  const sending = useRef<Promise<void>>(Promise.resolve());
  const [sendingZones, setSendingZones] = useState(false);
  // Push-Nachricht an die Zuständigen (0031_push.sql): vor dem Speichern abschaltbar, bei der Fläche und beim erneuten Senden
  const [areaPush, setAreaPush] = useState(true);
  const [resendPush, setResendPush] = useState(true);
  /** Zonenplan neu erstellen und allen Zuständigen senden (nacheinander, auch wenn man schnell mehrere Flächen zuweist) */
  function sendZones(list: PlanArea[], push: ZonePush) {
    const real = items.filter((i) => !i.id.startsWith('tmp'));
    sending.current = sending.current.then(async () => {
      setSendingZones(true);
      toast('Zonenplan wird erstellt …');
      try {
        const r = await deliverZonePlan({ plan, items: real, areas: list, of: arts.of, company: { name: me.company?.name ?? '', address: me.company?.address ?? null }, person: personOf, push });
        const m = zoneMessage(r, push); toast(m.text, m.warn);
      } catch (e) { toast('Der Zonenplan konnte nicht gesendet werden: ' + (e as Error).message, true); }
      finally { setSendingZones(false); }
    });
  }
  async function setAssignee(a: PlanArea, pid: string | null) {
    const before = a.assignee_id ?? null;
    if (before === pid) return;
    const next = areas.map((x) => (x.id === a.id ? { ...x, assignee_id: pid } : x));
    setAreas(next);
    try { await backend.update('plan_areas', a.id, { assignee_id: pid }); } catch (err) { toast((err as Error).message, true); void areasQ.reload(); return; }
    sendZones(next, areaPush ? 'changed' : 'none');
  }
  const k = Math.max(vb.w / size.w, vb.h / size.h); // Bildpunkte pro Bildschirmpixel: Marker bleiben gleich gross

  useEffect(() => {
    const el = svg.current; if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth || 1, h: el.clientHeight || 1 }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Ganzer Plan samt allen Beschriftungen (auch denen neben dem Plan) und etwas Rand zum Hinausziehen
  const fit = useCallback((list: PlanItem[] = items) => {
    const el = svg.current, r = el?.getBoundingClientRect();
    const has = !!r && r.width > 1 && r.height > 1;
    // Beschriftungen haben eine feste Grösse am Bildschirm: je weiter die Ansicht, desto grösser sind sie in Bildpunkten.
    // Darum den Ausschnitt einige Male nachrechnen, bis auch weit aussen liegende Beschriftungen ganz hineinpassen.
    // Der Plan selbst bleibt dabei gut sichtbar (Handy: mindestens 85 % der Breite, Computer: mindestens 300 px bzw. 60 % der Fläche);
    // was dann nicht mehr passt, erreicht man durch Verschieben.
    let kk = has ? Math.max(W / r.width, H / r.height) : 1;
    const kMax = !has ? Infinity : r.width < 640 ? kk / 0.85 : Math.max(W, H) / Math.min(300, 0.6 * Math.min(r.width, r.height));
    const box = (k: number) => {
      let x0 = 0, y0 = 0, x1 = W, y1 = H;
      for (const i of list) { const b = labelBox(i, label(i), k); x0 = Math.min(x0, b.rx); x1 = Math.max(x1, b.rx + b.tw); y0 = Math.min(y0, b.by - b.th / 2); y1 = Math.max(y1, b.by + b.th / 2); }
      const m = Math.max(x1 - x0, y1 - y0) * 0.05;
      return { x: x0 - m, y: y0 - m, w: x1 - x0 + 2 * m, h: y1 - y0 + 2 * m };
    };
    let v: VB = box(kk);
    for (let n = 0; has && list.length && n < 12; n++) {
      const next = Math.max(v.w / r.width, v.h / r.height);
      if (next <= kk * 1.005) break;
      if (next >= kMax) {
        // Nicht weiter verkleinern: Ausschnitt in Richtung der Beschriftungen schieben, der Plan bleibt ganz im Bild
        const b = box(kMax), w = r.width * kMax, h = r.height * kMax;
        const cx = Math.min(w / 2, Math.max(W - w / 2, b.x + b.w / 2)), cy = Math.min(h / 2, Math.max(H - h / 2, b.y + b.h / 2));
        v = { x: cx - w / 2, y: cy - h / 2, w, h };
        break;
      }
      kk = next; v = box(kk);
    }
    setVb(v);
  }, [W, H, items, label]);
  const fitted = useRef(false);
  useEffect(() => { if (itemsQ.rows && arts.loaded && !fitted.current) { fitted.current = true; fit(itemsQ.rows); } }, [itemsQ.rows, arts.loaded, fit]);
  // QR-Code einer Falle gescannt (#/f/CODE → ?item=ID): Falle auswählen und heranzoomen, die Angaben stehen gleich daneben
  const [sp, setSp] = useSearchParams();
  const want = sp.get('item');
  useEffect(() => {
    if (!want || !itemsQ.rows || !arts.loaded) return;
    const n = new URLSearchParams(sp); n.delete('item'); setSp(n, { replace: true });
    const it = itemsQ.rows.find((i) => i.id === want);
    if (!it) { toast('Diese Falle gibt es in diesem Plan nicht mehr.', true); return; }
    setSel({ t: 'item', id: it.id }); setTool('select');
    setVb((v) => { const w = Math.max(W / 25, v.w * 0.45), h = v.h * (w / v.w); return { x: it.x - w / 2, y: it.y - h / 2, w, h }; });
    // Handy: Angaben stehen unter dem Plan, dorthin blättern
    if (window.matchMedia('(max-width: 900px)').matches) setTimeout(() => document.querySelector('.epanel')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 350);
  }, [want, itemsQ.rows, arts.loaded]); // eslint-disable-line react-hooks/exhaustive-deps
  // Drucken: vorher den ganzen Plan zeigen
  useEffect(() => { const f = () => flushSync(() => fit()); window.addEventListener('beforeprint', f); return () => window.removeEventListener('beforeprint', f); }, [fit]);
  /** Bildschirm → Bildpunkte, gerechnet mit dem angegebenen Ausschnitt (wie preserveAspectRatio «meet») */
  const toImgAt = (cx: number, cy: number, v: VB) => {
    const r = svg.current!.getBoundingClientRect();
    const kk = Math.max(v.w / r.width, v.h / r.height);
    return { x: v.x - (r.width * kk - v.w) / 2 + (cx - r.left) * kk, y: v.y - (r.height * kk - v.h) / 2 + (cy - r.top) * kk };
  };
  const toImg = (cx: number, cy: number) => {
    const m = svg.current?.getScreenCTM();
    if (!m) return { x: 0, y: 0 };
    const p = new DOMPoint(cx, cy).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  };
  const zoomAt = (cx: number, cy: number, f: number) => setVb((v) => {
    const nw = Math.min(W * 4, Math.max(W / 25, v.w * f)), r = nw / v.w;
    const p = toImg(cx, cy);
    return { x: p.x - (p.x - v.x) * r, y: p.y - (p.y - v.y) * r, w: v.w * r, h: v.h * r };
  });
  const zoomBtn = (f: number) => { const r = svg.current!.getBoundingClientRect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, f); };

  // ---------- Zeiger: verschieben, ziehen, setzen, zeichnen ----------
  const g = useRef<{ mode: null | 'pan' | 'item' | 'label' | 'vertex' | 'pinch'; id?: string; i?: number; sx: number; sy: number; moved: boolean; vb0: VB; dx: number; dy: number; tk?: string; tid?: string; dist?: number; mid?: { x: number; y: number }; cx?: number; cy?: number }>({ mode: null, sx: 0, sy: 0, moved: false, vb0: vb, dx: 0, dy: 0 });
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const edgeRaf = useRef<number | null>(null);
  // Beschriftung: frei, auch neben dem Plan (bis eine Planbreite/-höhe daneben). Der Punkt bleibt, wo er ist.
  const clampLX = (x: number) => Math.max(-W, Math.min(2 * W, x));
  const clampLY = (y: number) => Math.max(-H, Math.min(2 * H, y));

  /** Neue Lage des gezogenen Elements für die Stelle unter dem Finger */
  function dragPatch(cx: number, cy: number, v: VB): Partial<PlanItem> | null {
    const s = g.current, p = toImgAt(cx, cy, v), it = items.find((x) => x.id === s.id);
    if (!it) return null;
    if (s.mode === 'item') return { x: Math.round(clampX(p.x - s.dx)), y: Math.round(clampY(p.y - s.dy)) };
    if (s.mode === 'label') return { lx: Math.round(clampLX(p.x - s.dx) - it.x), ly: Math.round(clampLY(p.y - s.dy) - it.y) };
    return null;
  }
  /** Gezogenes Element an die Stelle unter dem Finger setzen */
  function dragTo(cx: number, cy: number, v: VB) {
    const id = g.current.id, patch = dragPatch(cx, cy, v);
    if (patch) setItems((l) => l.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    return patch;
  }
  /** Am Rand der Ansicht: Plan mitschieben, damit sich die Beschriftung weiter hinausziehen lässt */
  function edgeTick() {
    const s = g.current, el = svg.current;
    if (!el || (s.mode !== 'label' && s.mode !== 'item') || !s.moved || s.cx === undefined || s.cy === undefined) { edgeRaf.current = null; return; }
    const r = el.getBoundingClientRect(), E = Math.min(44, r.width / 6);
    const vx = s.cx < r.left + E ? -1 : s.cx > r.right - E ? 1 : 0;
    const vy = s.cy < r.top + E ? -1 : s.cy > r.bottom - E ? 1 : 0;
    if (vx || vy) {
      const v = vbRef.current, kk = Math.max(v.w / r.width, v.h / r.height);
      // Nicht weiter als bis zur äussersten erlaubten Lage der Beschriftung (eine Planbreite/-höhe neben dem Plan)
      const cxm = Math.max(-W, Math.min(2 * W, v.x + v.w / 2 + vx * 6 * kk)), cym = Math.max(-H, Math.min(2 * H, v.y + v.h / 2 + vy * 6 * kk));
      const nv = { ...v, x: cxm - v.w / 2, y: cym - v.h / 2 };
      vbRef.current = nv; setVb(nv); dragTo(s.cx, s.cy, nv);
    }
    edgeRaf.current = requestAnimationFrame(edgeTick);
  }
  useEffect(() => () => { if (edgeRaf.current) cancelAnimationFrame(edgeRaf.current); }, []);

  function down(e: RPE<SVGSVGElement>) {
    svg.current?.setPointerCapture(e.pointerId);
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.current.size === 2) {
      const [a, b] = [...pts.current.values()];
      g.current = { ...g.current, mode: 'pinch', moved: true, dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
      return;
    }
    const t = (e.target as Element).closest('[data-k]') as SVGElement | null;
    const tk = t?.dataset.k, tid = t?.dataset.id;
    const p = toImg(e.clientX, e.clientY);
    const base = { sx: e.clientX, sy: e.clientY, moved: false, vb0: vb, dx: 0, dy: 0, tk, tid };
    const it = items.find((x) => x.id === tid);
    if (edit && tool === 'select' && tk === 'item' && it) g.current = { ...base, mode: 'item', id: it.id, dx: p.x - it.x, dy: p.y - it.y };
    // Beschriftungen lassen sich mit jedem Werkzeug ziehen (auch wenn gerade ein Artikel gewählt ist)
    else if (edit && tk === 'label' && it) g.current = { ...base, mode: 'label', id: it.id, dx: p.x - (it.x + it.lx), dy: p.y - (it.y + it.ly) };
    else if (edit && tool === 'select' && tk === 'vertex') g.current = { ...base, mode: 'vertex', id: tid, i: Number(t!.dataset.i) };
    else g.current = { ...base, mode: 'pan' };
  }
  function move(e: RPE<SVGSVGElement>) {
    if (!pts.current.has(e.pointerId)) return;
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const s = g.current;
    if (s.mode === 'pinch' && pts.current.size >= 2) {
      const [a, b] = [...pts.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y), mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      zoomAt(mid.x, mid.y, (s.dist ?? d) / d);
      const kk = k;
      setVb((v) => ({ ...v, x: v.x - (mid.x - s.mid!.x) * kk, y: v.y - (mid.y - s.mid!.y) * kk }));
      s.dist = d; s.mid = mid;
      return;
    }
    if (!s.mode) return;
    if (!s.moved && Math.hypot(e.clientX - s.sx, e.clientY - s.sy) < 5) return;
    s.moved = true; s.cx = e.clientX; s.cy = e.clientY;
    const p = toImg(e.clientX, e.clientY);
    if (s.mode === 'pan') setVb({ ...s.vb0, x: s.vb0.x - (e.clientX - s.sx) * k, y: s.vb0.y - (e.clientY - s.sy) * k });
    else if (s.mode === 'item' || s.mode === 'label') { dragTo(e.clientX, e.clientY, vbRef.current); if (edgeRaf.current === null) edgeRaf.current = requestAnimationFrame(edgeTick); }
    else if (s.mode === 'vertex') setAreas((l) => l.map((a) => (a.id === s.id ? { ...a, points: a.points.map((q, i) => (i === s.i ? [clampX(p.x), clampY(p.y)] as [number, number] : q)) } : a)));
  }
  function up(e: RPE<SVGSVGElement>) {
    pts.current.delete(e.pointerId);
    const s = g.current;
    if (s.mode === 'pinch') { if (pts.current.size < 2) g.current = { ...s, mode: null }; return; }
    if (!s.mode) return;
    g.current = { ...s, mode: null };
    if (edgeRaf.current !== null) { cancelAnimationFrame(edgeRaf.current); edgeRaf.current = null; }
    if (!s.moved) { click(toImg(e.clientX, e.clientY), s.tk, s.tid); return; }
    if (s.mode === 'item' || s.mode === 'label') {
      // Endlage aus der Stelle des Fingers und dem aktuellen Ausschnitt (der sich am Rand mitbewegt haben kann)
      g.current = { ...s };
      const patch = dragTo(e.clientX, e.clientY, vbRef.current);
      g.current = { ...s, mode: null };
      if (patch && s.id) void save('plan_items', s.id, patch);
    }
    if (s.mode === 'vertex') { const a = areas.find((x) => x.id === s.id); if (a) void save('plan_areas', a.id, { points: a.points.map(([x, y]) => [Math.round(x), Math.round(y)]) }); }
  }
  const clampX = (x: number) => Math.max(0, Math.min(W, x));
  const clampY = (y: number) => Math.max(0, Math.min(H, y));

  async function save(t: 'plan_items' | 'plan_areas', id: string, patch: Record<string, unknown>) {
    try { await backend.update(t, id, patch); } catch (err) { toast((err as Error).message, true); void itemsQ.reload(); void areasQ.reload(); }
  }

  function click(p: { x: number; y: number }, tk?: string, tid?: string) {
    if (tk === 'label' && tid) { setSel({ t: 'item', id: tid }); return; }
    if (p.x < 0 || p.y < 0 || p.x > W || p.y > H) { if (tool === 'select') setSel(null); return; }
    if (tool === 'area' && edit) {
      if (draft.length >= 3 && Math.hypot(p.x - draft[0][0], p.y - draft[0][1]) < 14 * k) { setNaming(draft); setDraft([]); return; }
      setDraft((d) => [...d, [Math.round(p.x), Math.round(p.y)]]);
      return;
    }
    if (placing(tool) && edit && tk !== 'item' && tk !== 'label') { void place(tool, p); return; }
    if (tk === 'item' || tk === 'label') setSel({ t: 'item', id: tid! });
    else if (tk === 'area' || tk === 'vertex') setSel({ t: 'area', id: tid! });
    else setSel(null);
  }

  async function place(t: Tool, p: { x: number; y: number }) {
    const ref = t.slice(t.indexOf(':') + 1);
    const kind = t.startsWith('veh:') ? 'veh' : t.startsWith('mach:') ? 'mach' : 'art';
    const article = kind === 'veh' ? '_fz' : kind === 'mach' ? '_ma' : ref;
    const a = arts.of(article);
    // Fahrzeuge und Maschinen: FZ001, MA001 … (fortlaufend über alle Punkte mit diesem Kürzel), Artikel wie bisher pro Artikel
    const nums = kind === 'art'
      ? items.filter((i) => i.article === article).map((i) => parseInt(i.code.replace(/\D/g, ''), 10) || 0)
      : items.map((i) => new RegExp(`^${a.prefix}(\\d+)$`).exec(i.code)).map((m) => (m ? parseInt(m[1], 10) : 0));
    const code = a.prefix + String(Math.max(0, ...nums) + 1).padStart(3, '0');
    const veh = kind === 'veh' ? vehQ.rows?.find((v) => v.id === ref) : undefined;
    const mach = kind === 'mach' ? machQ.rows?.find((m) => m.id === ref) : undefined;
    if (kind !== 'art') setTool('select'); // jedes Fahrzeug und jede Maschine nur einmal pro Plan
    // Beschriftung nach aussen versetzen
    const lx = p.x > W * 0.7 ? -150 : 40, ly = p.y < H * 0.2 ? 50 : -45;
    const link = kind === 'veh' ? { vehicle_id: ref } : kind === 'mach' ? { machine_id: ref } : {};
    const ref_name = veh ? vehicleName(veh) : mach ? machineName(mach) : null;
    const tmp = { id: 'tmp' + Date.now(), company_id: '', created_at: '', plan_id: plan.id, article, code, x: Math.round(p.x), y: Math.round(p.y), lx, ly, note: null, status: null, checked_at: null, ref_name, ...link } as PlanItem;
    setItems((l) => [...l, tmp]);
    try {
      const row = await backend.insert<PlanItem>('plan_items', { plan_id: plan.id, article, code, x: tmp.x, y: tmp.y, lx, ly, ...link });
      setItems((l) => l.map((x) => (x.id === tmp.id ? row : x)));
      // Nur auswählen, wenn inzwischen nichts anderes angetippt wurde
      setSel((cur) => (cur === null || cur.id === tmp.id ? { t: 'item', id: row.id } : cur));
    } catch (err) {
      setItems((l) => l.filter((x) => x.id !== tmp.id));
      const m = (err as Error).message;
      toast(/plan_items_vehicle_uq/.test(m) ? 'Dieses Fahrzeug ist schon in diesem Plan.' : /plan_items_machine_uq/.test(m) ? 'Diese Maschine ist schon in diesem Plan.' : m, true);
    }
  }

  const onWheel = (e: RWE<SVGSVGElement>) => { zoomAt(e.clientX, e.clientY, Math.exp(e.deltaY * 0.0015)); };
  useEffect(() => { // Seite nicht mitscrollen, wenn im Plan gezoomt wird
    const el = svg.current; if (!el) return;
    const stop = (e: WheelEvent) => e.preventDefault();
    el.addEventListener('wheel', stop, { passive: false });
    return () => el.removeEventListener('wheel', stop);
  }, []);
  useEffect(() => { const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setDraft([]); setTool('select'); } }; document.addEventListener('keydown', esc); return () => document.removeEventListener('keydown', esc); }, []);

  const selItem = sel?.t === 'item' ? items.find((i) => i.id === sel.id) : undefined;
  const selArea = sel?.t === 'area' ? areas.find((a) => a.id === sel.id) : undefined;
  const counts = useMemo(() => {
    const keys = [...new Set(items.map((i) => i.article))];
    return [...arts.all.filter((a) => keys.includes(a.key)), ...keys.filter((k) => !arts.all.some((a) => a.key === k)).map((k) => arts.of(k))]
      .map((a) => ({ a, n: items.filter((i) => i.article === a.key).length }));
  }, [items, arts]);
  const pcount = useMemo(() => { const m = new Map<string, number>(); photos.forEach((p) => m.set(p.item_id, (m.get(p.item_id) ?? 0) + 1)); return m; }, [photos]);
  const flagged = items.filter((i) => i.status === 'befall' || i.status === 'defekt');
  // Hinweisleiste nur beim Einzeichnen einer Fläche (dort mit den Knöpfen zum Schliessen), sonst verdeckt sie den Plan
  const hint = edit && tool === 'area'
    ? (draft.length < 3 ? `Fläche: Punkt für Punkt anklicken (${draft.length} gesetzt).` : 'Weitere Punkte setzen oder auf den ersten Punkt klicken, um die Fläche zu schliessen.')
    : '';

  async function setStatus(i: PlanItem, status: PlanItem['status']) {
    const checked_at = new Date().toISOString();
    setItems((l) => l.map((x) => (x.id === i.id ? { ...x, status, checked_at } : x)));
    await save('plan_items', i.id, { status, checked_at });
  }
  async function allOk() {
    // Nur Fallen und Artikel; Fahrzeuge und Maschinen kontrolliert man einzeln
    const open = items.filter((i) => !isAssetKey(i.article) && (!i.status || i.status === 'ok'));
    if (!(await confirm(`${open.length} Fallen ohne Befund als «OK – kontrolliert» erfassen? Fallen mit Befall oder Defekt bleiben unverändert.`, 'Erfassen'))) return;
    const checked_at = new Date().toISOString();
    setItems((l) => l.map((x) => (open.some((o) => o.id === x.id) ? { ...x, status: 'ok', checked_at } : x)));
    await Promise.all(open.map((i) => save('plan_items', i.id, { status: 'ok', checked_at })));
    toast('Kontrolle erfasst.');
  }
  async function delItem(i: PlanItem) {
    // Frisch laden: auch Fotos, die eine Kollegin inzwischen hochgeladen hat, samt Datei entfernen
    const mine = await backend.list<PlanPhoto>('plan_item_photos', { eq: { item_id: i.id } }).catch(() => photos.filter((p) => p.item_id === i.id));
    const note = mine.length === 1 ? ' Das Foto dieser Falle wird ebenfalls gelöscht.' : mine.length ? ` Die ${mine.length} Fotos dieser Falle werden ebenfalls gelöscht.` : '';
    const keep = i.article === '_fz' ? ' Das Fahrzeug bleibt in der Fahrzeugverwaltung.' : i.article === '_ma' ? ' Die Maschine bleibt in der Maschinenverwaltung.' : '';
    if (!(await confirm(`${label(i)} aus dem Plan entfernen?${note}${keep}`, 'Entfernen'))) return;
    setItems((l) => l.filter((x) => x.id !== i.id)); setSel(null);
    try {
      await backend.remove('plan_items', i.id);
      setPhotos((l) => l.filter((p) => p.item_id !== i.id));
      await Promise.all(mine.map((p) => backend.removeFile(p.file_path).catch(() => undefined)));
    } catch (err) { toast((err as Error).message, true); void itemsQ.reload(); }
  }
  async function delArea(a: PlanArea) {
    const who = personOf(a.assignee_id);
    if (!(await confirm(`Fläche «${a.name}» löschen?${who ? ` Der Zonenplan von ${who} wird angepasst.` : ''}`))) return;
    const rest = areas.filter((x) => x.id !== a.id);
    setAreas(rest); setSel(null);
    try { await backend.remove('plan_areas', a.id); } catch (err) { toast((err as Error).message, true); void areasQ.reload(); return; }
    if (a.assignee_id) sendZones(rest, areaPush ? 'changed' : 'none');
  }
  const centroid = (p: [number, number][]) => [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length];

  // Neue Firma: noch keine eigenen Artikel angelegt
  const noArts = edit && arts.loaded && !arts.err && !arts.active.length;
  // Ein ausgeblendeter Artikel lässt sich nicht mehr setzen
  useEffect(() => { if (tool.startsWith('art:') && arts.loaded && !arts.active.some((a) => 'art:' + a.key === tool)) setTool('select'); }, [arts, tool]);

  // Auswahl «Hinzufügen»: eigene Artikel, Fahrzeuge und Maschinen (schon gesetzte sind ausgegraut)
  const onPlan = useMemo(() => new Set(items.flatMap((i) => [i.vehicle_id, i.machine_id]).filter(Boolean) as string[]), [items]);
  const addGroups = useMemo<AddGroup[]>(() => {
    const g: AddGroup[] = [{
      title: 'Artikel',
      opts: arts.active.map((a) => ({ tool: `art:${a.key}`, look: a, name: a.name, sub: `${a.prefix}001, ${a.prefix}002 …` })),
      empty: arts.rows.length ? 'Alle Artikel sind ausgeblendet.' : 'Noch keine Artikel angelegt.'
    }];
    if (canVeh) g.push({
      title: 'Fahrzeuge',
      opts: (vehQ.rows ?? []).map((v) => ({ tool: `veh:${v.id}`, look: arts.of('_fz'), name: v.plate, sub: [[v.make, v.model].filter(Boolean).join(' '), personOf(v.driver_id)].filter(Boolean).join(' · '), off: onPlan.has(v.id) ? 'Schon in diesem Plan' : undefined })),
      empty: 'Keine Fahrzeuge in der Fahrzeugverwaltung.'
    });
    if (canMach) g.push({
      title: 'Maschinen',
      opts: (machQ.rows ?? []).map((m) => ({ tool: `mach:${m.id}`, look: arts.of('_ma'), name: m.name, sub: [m.kind, m.location, m.serial].filter(Boolean).join(' · '), off: onPlan.has(m.id) ? 'Schon in diesem Plan' : undefined })),
      empty: 'Keine Maschinen in der Maschinenverwaltung.'
    });
    return g;
  }, [arts, canVeh, canMach, vehQ.rows, machQ.rows, onPlan, personOf]);
  // Gewähltes Fahrzeug bzw. gewählte Maschine steht inzwischen im Plan oder ist weg: wieder «Auswählen»
  useEffect(() => {
    if (tool.startsWith('veh:') || tool.startsWith('mach:')) {
      const ref = tool.slice(tool.indexOf(':') + 1);
      const list: { id: string }[] = (tool.startsWith('veh:') ? vehQ.rows : machQ.rows) ?? [];
      if (onPlan.has(ref) || !list.some((x) => x.id === ref)) setTool('select');
    }
  }, [tool, onPlan, vehQ.rows, machQ.rows]);

  if (itemsQ.err || areasQ.err) return <ErrorBox msg={itemsQ.err ?? areasQ.err} />;

  return (
    <div className="editor">
      <div className="etools" role="toolbar" aria-label="Werkzeuge">
        <button className={'tool' + (tool === 'select' ? ' on' : '')} onClick={() => { setTool('select'); setDraft([]); }} aria-pressed={tool === 'select'} title="Auswählen und verschieben">
          <Icon d="M5 3l14 8-6 1.5L10 19z" size={18} /><span>Auswählen</span></button>
        {edit && <AddPicker groups={addGroups} tool={tool} onPick={(t) => { setTool(t as Tool); setDraft([]); setSel(null); }} onManage={() => setManage(true)} />}
        {edit && <button className="tool" onClick={() => setManage(true)} title="Eigene Artikel anlegen, ändern oder ausblenden">
          <Icon name="plus" size={18} /><span>{noArts && !arts.rows.length ? 'Artikel anlegen' : 'Artikel'}</span></button>}
        {edit && <button className={'tool' + (tool === 'area' ? ' on' : '')} onClick={() => { setTool('area'); setSel(null); }} aria-pressed={tool === 'area'} title="Fläche zeichnen">
          <Icon d="M4 7l7-4 9 6-3 11-12-2z" size={18} /><span>Fläche zeichnen</span></button>}
        <span className="sp" />
        <button className="iconbtn" onClick={() => zoomBtn(1 / 1.4)} aria-label="Vergrössern"><Icon name="plus" /></button>
        <button className="iconbtn" onClick={() => zoomBtn(1.4)} aria-label="Verkleinern"><Icon name="minus" /></button>
        <button className="iconbtn" onClick={() => fit()} aria-label="Ganzen Plan zeigen" title="Ganzen Plan zeigen"><Icon d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" /></button>
      </div>

      <div className="ebody">
        <div className={'canvas t-' + (tool === 'select' ? 'select' : 'place')} data-tool={tool}>
          {!url && <div className="cover"><Spinner label="Plan wird geladen …" /></div>}
          <svg ref={svg} viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onWheel={onWheel}
            role="img" aria-label={`${plan.name}: ${items.length} Fallen, ${areas.length} Flächen`}>
            <rect x={-W} y={-H} width={W * 3} height={H * 3} fill="#e8edf3" />
            {url && <image href={url} width={W} height={H} preserveAspectRatio="none" />}
            {areas.map((a) => {
              const [cx, cy] = centroid(a.points), on = selArea?.id === a.id;
              return (
                <g key={a.id}>
                  <polygon data-k="area" data-id={a.id} points={a.points.map((q) => q.join(',')).join(' ')} fill={a.color} fillOpacity={on ? 0.32 : 0.2} stroke={a.color} strokeWidth={(on ? 3.5 : 2.5) * k} strokeLinejoin="round" />
                  <text x={cx} y={cy} fontSize={13 * k} textAnchor="middle" className="alabel" style={{ strokeWidth: 4 * k }}>{a.name}</text>
                  {zoneWho(a) && <text x={cx} y={cy + 15 * k} fontSize={11 * k} textAnchor="middle" className="alabel" style={{ strokeWidth: 4 * k }}>{zoneWho(a)}</text>}
                  {on && edit && a.points.map((q, i) => <circle key={i} data-k="vertex" data-id={a.id} data-i={i} cx={q[0]} cy={q[1]} r={7 * k} fill="#fff" stroke={a.color} strokeWidth={2.5 * k} className="vx" />)}
                </g>
              );
            })}
            {items.map((i) => {
              const t = label(i), { fs, tw, th, by, rx } = labelBox(i, t, k);
              const st = i.status ? STATUS[i.status][1] : null;
              const on = selItem?.id === i.id;
              // Linie vom Punkt zur nächsten Stelle am Rechteck
              const nx = Math.max(rx, Math.min(i.x, rx + tw)), ny = Math.max(by - th / 2, Math.min(i.y, by + th / 2));
              return (
                <g key={i.id}>
                  <line x1={i.x} y1={i.y} x2={nx} y2={ny} stroke="#12294A" strokeOpacity={0.7} strokeWidth={0.9 * k} />
                  <g data-k="label" data-id={i.id} className="lbl">
                    <rect x={rx} y={by - th / 2 + 0.8 * k} width={tw} height={th} rx={3.5 * k} fill="rgba(18, 41, 74, .12)" />
                    <rect x={rx} y={by - th / 2} width={tw} height={th} rx={3.5 * k} fill="#fff" stroke={on ? '#2563EB' : 'rgba(18, 41, 74, .45)'} strokeWidth={(on ? 1.6 : 0.8) * k} />
                    {st && <rect x={rx + 0.8 * k} y={by - th / 2 + 0.8 * k} width={3 * k} height={th - 1.6 * k} rx={1.5 * k} fill={st} />}
                    <text x={rx + 7 * k} y={by + fs * 0.36} fontSize={fs} fill="#12294A">{t}</text>
                  </g>
                  <Marker i={i} a={arts.of(i.article)} k={k} sel={on} />
                </g>
              );
            })}
            {draft.length > 0 && (
              <g pointerEvents="none">
                <polyline points={draft.map((q) => q.join(',')).join(' ')} fill="none" stroke="#2563EB" strokeWidth={2.5 * k} strokeDasharray={`${6 * k} ${4 * k}`} />
                {draft.map((q, i) => <circle key={i} cx={q[0]} cy={q[1]} r={(i === 0 ? 8 : 5) * k} fill={i === 0 ? '#2563EB' : '#fff'} stroke="#2563EB" strokeWidth={2 * k} />)}
              </g>
            )}
          </svg>
          {hint && <div className="ehint">{hint}{tool === 'area' && draft.length >= 3 && <button className="btn sm pri" onClick={() => { setNaming(draft); setDraft([]); }}>Fläche schliessen</button>}{tool === 'area' && draft.length > 0 && <button className="btn sm" onClick={() => setDraft((d) => d.slice(0, -1))}>Letzten Punkt entfernen</button>}</div>}
        </div>

        <aside className="epanel" aria-live="polite">
          {selItem ? (
            <div className="form">
              <div className="row"><ArtIcon a={arts.of(selItem.article)} size={22} /><h2>{label(selItem)}</h2></div>
              {isAssetKey(selItem.article) && <AssetInfo item={selItem} person={personOf}
                vehicle={selItem.vehicle_id ? vehQ.rows?.find((v) => v.id === selItem.vehicle_id) : undefined}
                machine={selItem.machine_id ? machQ.rows?.find((m) => m.id === selItem.machine_id) : undefined} />}
              <div>
                <span className="muted small">Kontrolle erfassen</span>
                <div className={'stbtns' + (isAssetKey(selItem.article) ? ' two' : '')}>
                  {Object.entries(STATUS).filter(([key]) => !isAssetKey(selItem.article) || key !== 'befall').map(([key, [txt, col]]) => (
                    <button key={key} className={'stb' + (selItem.status === key ? ' on' : '')} style={{ ['--c' as string]: col }} disabled={!edit} onClick={() => void setStatus(selItem, key as PlanItem['status'])}>{txt}</button>
                  ))}
                </div>
                <span className="muted small">{selItem.checked_at ? `Zuletzt kontrolliert: ${dateTimeCH(selItem.checked_at)}` : 'Noch nie kontrolliert'}</span>
              </div>
              <NoteField key={selItem.id} value={selItem.note ?? ''} disabled={!edit} onSave={(note) => { setItems((l) => l.map((x) => (x.id === selItem.id ? { ...x, note } : x))); void save('plan_items', selItem.id, { note: note || null }); }} />
              {!selItem.id.startsWith('tmp') && <PhotoSection key={'ph' + selItem.id} item={selItem} photos={photos.filter((p) => p.item_id === selItem.id)} edit={edit}
                onAdd={(p) => setPhotos((l) => [...l, p])} onChange={(p) => setPhotos((l) => l.map((x) => (x.id === p.id ? p : x)))} onRemove={(id) => setPhotos((l) => l.filter((x) => x.id !== id))} />}
              {!selItem.id.startsWith('tmp') && <TrapQr key={'qr' + selItem.id} item={selItem} edit={edit} onLabel={() => void printLabels(selItem)}
                onCode={(qr_code) => setItems((l) => l.map((x) => (x.id === selItem.id ? { ...x, qr_code } : x)))} />}
              {edit && <div className="row wrap"><button className="btn danger sm" onClick={() => void delItem(selItem)}>Entfernen</button><button className="btn sm" onClick={() => setSel(null)}>Fertig</button></div>}
            </div>
          ) : selArea ? (
            <div className="form">
              <h2>{selArea.name}</h2>
              {edit && <>
                <div className="fl"><label htmlFor="ar-n">Name</label><input id="ar-n" key={selArea.id} defaultValue={selArea.name} onBlur={(e) => { const name = e.target.value.trim() || selArea.name; setAreas((l) => l.map((a) => (a.id === selArea.id ? { ...a, name } : a))); void save('plan_areas', selArea.id, { name }); }} /></div>
                <div className="fl"><label htmlFor="ar-p">Zuständig</label><select id="ar-p" value={selArea.assignee_id ?? ''} disabled={sendingZones} onChange={(e) => void setAssignee(selArea, e.target.value || null)}>
                  <option value="">Niemand</option>
                  {[...staff, ...(selArea.assignee_id && !staff.some((p) => p.id === selArea.assignee_id) && byId.get(selArea.assignee_id) ? [byId.get(selArea.assignee_id)!] : [])].map((p) => <option key={p.id} value={p.id}>{p.full_name}{p.active ? '' : ' (deaktiviert)'}</option>)}
                </select>{selArea.assignee_id && <span className="muted small">Erhält den Plan mit allen Markierungen als PDF unter «Dokumente».</span>}</div>
                <label className="ckrow"><Check on={areaPush} onChange={setAreaPush} label="Bei Änderungen Push-Nachricht an die Zuständigen senden" /><span>Bei Änderungen Push-Nachricht an die Zuständigen senden</span></label>
                <div className="swatches">{COLORS.map((c) => <button key={c} style={{ background: c }} className={selArea.color === c ? 'on' : ''} aria-label={`Farbe ${c}`} onClick={() => { setAreas((l) => l.map((a) => (a.id === selArea.id ? { ...a, color: c } : a))); void save('plan_areas', selArea.id, { color: c }); }} />)}</div>
                <p className="muted small">Ecken lassen sich ziehen.</p>
              </>}
              {!edit && selArea.assignee_id && <p>Zuständig: <b>{personOf(selArea.assignee_id) ?? 'Unbekannt'}</b></p>}
              <NoteField key={selArea.id} value={selArea.note ?? ''} disabled={!edit} onSave={(note) => { setAreas((l) => l.map((a) => (a.id === selArea.id ? { ...a, note } : a))); void save('plan_areas', selArea.id, { note: note || null }); }} />
              {edit && <div className="row wrap"><button className="btn danger sm" onClick={() => void delArea(selArea)}>Fläche löschen</button><button className="btn sm" onClick={() => setSel(null)}>Fertig</button></div>}
            </div>
          ) : (
            <div className="form">
              <h2>Übersicht</h2>
              {noArts ? <div id="art-start"><p className="muted">{arts.rows.length ? 'Alle Artikel sind ausgeblendet. Blenden Sie unter «Artikel» wieder einen ein oder legen Sie einen neuen an.' : 'Ihre Firma hat noch keine Artikel. Legen Sie zuerst an, was Sie im Plan markieren möchten (z. B. Köderbox, Kontrollpunkt, Feuerlöscher).'}</p>
                <button className="btn pri" onClick={() => setManage(true)}>{arts.rows.length ? 'Artikel verwalten' : 'Artikel anlegen'}</button></div>
              : !items.length && !areas.length && <p className="muted">{edit ? 'Wählen Sie oben unter «Hinzufügen» einen Artikel, ein Fahrzeug oder eine Maschine und klicken Sie in den Plan.' : 'Noch keine Fallen eingetragen.'}</p>}
              <div className="legend">{counts.map(({ a, n }) => <div key={a.key}><ArtIcon a={a} /><span>{a.key === '_fz' ? 'Fahrzeuge' : a.key === '_ma' ? 'Maschinen' : a.name}</span><b>{n}</b></div>)}</div>
              {flagged.length > 0 && <div><h3>Befunde</h3>{flagged.map((i) => <button key={i.id} className="flag" onClick={() => setSel({ t: 'item', id: i.id })}><span className="sdot" style={{ background: STATUS[i.status!][1] }} /><b>{i.code}</b> {STATUS[i.status!][0]}{i.note ? ` – ${i.note}` : ''}</button>)}</div>}
              {areas.length > 0 && <div><h3>Flächen</h3>{areas.map((a) => <button key={a.id} className="flag" onClick={() => setSel({ t: 'area', id: a.id })}><span className="sdot" style={{ background: a.color }} />{a.name}{zoneWho(a) ? ` · ${zoneWho(a)}` : ''}</button>)}</div>}
              {edit && areas.some((a) => a.assignee_id) && <div>
                <label className="ckrow"><Check on={resendPush} onChange={setResendPush} label="Mit Push-Nachricht an alle Zuständigen" /><span>Mit Push-Nachricht an alle Zuständigen</span></label>
                <button className="btn" disabled={sendingZones} onClick={() => sendZones(areas, resendPush ? 'all' : 'none')}>{sendingZones ? 'Zonenplan wird gesendet …' : 'Zonenplan an Zuständige senden'}</button>
                <p className="muted small">Nach Änderungen am Plan erneut senden, damit alle Zuständigen den neuesten Stand unter «Dokumente» haben.</p></div>}
              {edit && items.some((i) => !isAssetKey(i.article)) && <button className="btn" onClick={() => void allOk()}>Kontrolle: alle ohne Befund OK</button>}
              {(items.length > 0 || areas.length > 0) && <button className="btn pri" onClick={() => setPdf(true)}>Plan als PDF für den Kunden</button>}
              {items.length > 0 && (edit || items.some((i) => i.qr_code)) && <div className="qrall">
                <button className="btn" disabled={qrBusy} onClick={() => void printLabels(null)}><Icon d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2zM18 14h2M14 18h2v2" size={18} />{qrBusy ? 'Etiketten werden erstellt …' : 'QR-Etiketten für alle (PDF)'}</button>
                <p className="muted small">{edit && items.some((i) => !i.qr_code) ? 'Fallen ohne QR-Code erhalten dabei einen. ' : ''}Mit der Handykamera gescannt, öffnet das Etikett die Falle in Trick2.</p></div>}
            </div>
          )}
        </aside>
      </div>

      <details className="card itemtable">
        <summary>{items.some((i) => isAssetKey(i.article)) ? 'Alles im Plan als Liste' : 'Alle Fallen als Liste'} ({items.length})</summary>
        <div className="tw"><table className="t stack">
          <thead><tr><th>Nr.</th><th>Artikel</th><th>Status</th><th>Kontrolliert</th><th>Fotos</th><th>Bemerkung</th></tr></thead>
          <tbody>{items.map((i) => <tr key={i.id} onClick={() => setSel({ t: 'item', id: i.id })}><td data-l="Nr."><b>{i.code}</b></td><td data-l="Artikel">{isAssetKey(i.article) ? i.ref_name || arts.of(i.article).name : arts.of(i.article).name}</td><td data-l="Status">{i.status ? <span className="sdot" style={{ background: STATUS[i.status][1] }} /> : null}{i.status ? STATUS[i.status][0] : '–'}</td><td data-l="Kontrolliert">{i.checked_at ? dateTimeCH(i.checked_at) : '–'}</td><td data-l="Fotos">{pcount.get(i.id) ?? 0}</td><td data-l="Bemerkung">{i.note ?? ''}</td></tr>)}</tbody>
        </table></div>
      </details>

      {naming && <AreaDialog people={staff} onClose={() => setNaming(null)} onSave={async (name, color, assignee, push) => {
        const pts2 = naming; setNaming(null); setTool('select');
        try {
          const a = await backend.insert<PlanArea>('plan_areas', { plan_id: plan.id, name, color, points: pts2, ...(assignee ? { assignee_id: assignee } : {}) });
          const next = [...areas, a];
          setAreas(next); setSel({ t: 'area', id: a.id }); toast(`Fläche «${name}» gespeichert.`);
          if (assignee) sendZones(next, push ? 'changed' : 'none');
        }
        catch (err) { toast((err as Error).message, true); }
      }} />}
      {manage && <ArticleManager edit={edit} onClose={() => setManage(false)} onChanged={() => void arts.reload()} />}
      {pdf && <PdfDialog plan={plan} items={items.filter((i) => !i.id.startsWith('tmp'))} areas={areas} photos={photos} of={arts.of} onClose={() => setPdf(false)} />}
      {dialog}
    </div>
  );
}

function NoteField({ value, onSave, disabled }: { value: string; onSave: (v: string) => void; disabled: boolean }) {
  const [v, setV] = useState(value);
  return <div className="fl"><label htmlFor="nf">Bemerkung</label><textarea id="nf" rows={3} value={v} disabled={disabled} onChange={(e) => setV(e.target.value)} onBlur={() => v !== value && onSave(v.trim())} placeholder="z. B. Frassspuren, Köder ersetzt" /></div>;
}

function AreaDialog({ people, onClose, onSave }: { people: Employee[]; onClose: () => void; onSave: (name: string, color: string, assignee: string | null, push: boolean) => void }) {
  const [name, setName] = useState('');
  const [color, setColor] = useState(COLORS[0]);
  const [who, setWho] = useState('');
  const [push, setPush] = useState(true);
  const person = people.find((p) => p.id === who);
  // Der Name folgt der gewählten Person, solange man ihn nicht selbst geändert hat
  function pick(id: string) {
    const prev = person?.full_name ?? '';
    setWho(id);
    if (!name.trim() || name === prev) setName(people.find((p) => p.id === id)?.full_name ?? '');
  }
  return (
    <Modal title="Fläche benennen" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Verwerfen</button><button className="btn pri" form="area" disabled={!name.trim()}>Speichern</button></>}>
      <form id="area" className="form" onSubmit={(e) => { e.preventDefault(); if (name.trim()) onSave(name.trim(), color, person ? person.id : null, push); }}>
        <div className="fl"><label htmlFor="ar-who">Mitarbeiter/in zuweisen (freiwillig)</label>
          <select id="ar-who" value={who} onChange={(e) => pick(e.target.value)}>
            <option value="">Niemand, nur Namen eintragen</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </select>
          {person && <span className="muted small">{person.full_name} erhält den Plan mit allen Markierungen als PDF unter «Dokumente».</span>}</div>
        <div className="fl"><label htmlFor="ar-new">Name *</label><input id="ar-new" value={name} onChange={(e) => setName(e.target.value)} placeholder="z. B. Kontrollfläche Nord, Rundgang A" /></div>
        <div className="swatches">{COLORS.map((c) => <button type="button" key={c} style={{ background: c }} className={color === c ? 'on' : ''} aria-label={`Farbe ${c}`} onClick={() => setColor(c)} />)}</div>
        {person && <label className="ckrow" id="ar-push"><Check on={push} onChange={setPush} label={`Push-Nachricht an ${person.full_name} senden`} /><span>Push-Nachricht an {person.full_name} senden</span></label>}
      </form>
    </Modal>
  );
}
