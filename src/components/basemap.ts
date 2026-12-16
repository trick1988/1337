import type * as Leaflet from 'leaflet';
import type * as Maplibre from 'maplibre-gl';

// Hintergrundkarten von swisstopo (Bundesamt für Landestopografie): kostenlos, ohne Schlüssel und ohne Anmeldung.
//  «Karte»:    Basiskarte von swisstopo (Strassen, Haltestellen, Hausnummern), als Vektorkarte gezeichnet.
//  «Luftbild»: SWISSIMAGE (bis zu einzelnen Häusern) mit Strassennamen.
// Die Vektorkarten zeichnet MapLibre (freie Kartenbibliothek, braucht WebGL) unter den Punkten von Leaflet.
// Ohne WebGL oder wenn der Vektordienst nicht antwortet: Rasterkarten vom gleichen Anbieter (Landeskarte, SWISSIMAGE).
// Leaflet und MapLibre werden erst geladen, wenn eine Karte angezeigt wird.

export type BaseKind = 'karte' | 'luft';
export const BASE_LABEL: Record<BaseKind, string> = { karte: 'Karte', luft: 'Luftbild' };
export const MAX_ZOOM = 20;
export const ATTR = '© <a href="https://www.swisstopo.admin.ch/" target="_blank" rel="noreferrer">swisstopo</a>';
const VT = 'https://vectortiles.geo.admin.ch/styles/';
export const STYLE: Record<BaseKind, string> = {
  karte: VT + 'ch.swisstopo.basemap.vt/style.json',
  luft: VT + 'ch.swisstopo.imagerybasemap.vt/style.json'
};
const wmts = (layer: string) => `https://wmts.geo.admin.ch/1.0.0/${layer}/default/current/3857/{z}/{x}/{y}.jpeg`;
export const RASTER: Record<BaseKind, { url: string; maxNativeZoom: number }> = {
  karte: { url: wmts('ch.swisstopo.pixelkarte-farbe'), maxNativeZoom: 19 },
  luft: { url: wmts('ch.swisstopo.swissimage'), maxNativeZoom: 20 }
};

// Zuletzt gewählte Ansicht gilt für alle Karten (auf diesem Gerät)
const KEY = 'trick2-karte';
export function savedBase(): BaseKind {
  try { return localStorage.getItem(KEY) === 'luft' ? 'luft' : 'karte'; } catch { return 'karte'; }
}
function saveBase(k: BaseKind) {
  try { localStorage.setItem(KEY, k); } catch { /* privater Modus: nur für diese Karte */ }
}

let leafletLoading: Promise<typeof Leaflet> | null = null;
export const loadLeaflet = () => (leafletLoading ??= Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')])
  .then(([m]) => ((m as unknown as { default?: typeof Leaflet }).default ?? m) as typeof Leaflet)
  .catch((e) => { leafletLoading = null; throw e; }));

function hasWebGL(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch { return false; }
}
let glLoading: Promise<typeof Maplibre | null> | null = null;
/** MapLibre laden; null ohne WebGL oder wenn das Laden scheitert (dann Rasterkarten) */
const loadGl = () => (glLoading ??= (hasWebGL()
  ? Promise.all([import('maplibre-gl'), import('maplibre-gl/dist/maplibre-gl.css')])
    .then(([m]) => ((m as unknown as { default?: typeof Maplibre }).default ?? m) as typeof Maplibre)
  : Promise.resolve(null)
).catch(() => { glLoading = null; return null; }));

interface GlOpts { style: string; onFail: () => void }
interface GlLayer extends Leaflet.Layer {
  o: GlOpts; m: Leaflet.Map | null; gl: Maplibre.Map | null; box: HTMLDivElement | null;
  shift: Leaflet.Point; zooming: boolean; styled: boolean; upd: () => void;
}
const PAD = 0.1; // Rand um den sichtbaren Ausschnitt, damit beim Verschieben nichts leer ist

/** Leaflet-Ebene, in der MapLibre eine Vektorkarte zeichnet. Nach @maplibre/maplibre-gl-leaflet
 *  (Copyright (c) 2021 MapLibre contributors, Copyright (c) 2014 Mapbox; ISC-Lizenz: Nutzung, Änderung und
 *  Weitergabe erlaubt, sofern dieser Hinweis erhalten bleibt), gekürzt und gegen Aufrufe nach dem Entfernen abgesichert. */
function glLayer(L: typeof Leaflet, ml: typeof Maplibre, opts: GlOpts): GlLayer {
  const size = (m: Leaflet.Map) => m.getSize().multiplyBy(1 + PAD * 2);
  const place = (t: GlLayer) => {
    const m = t.m!, box = t.box!, s = size(m);
    box.style.width = s.x + 'px'; box.style.height = s.y + 'px';
    L.DomUtil.setPosition(box, m.containerPointToLayerPoint([0, 0]).subtract(m.getSize().multiplyBy(PAD)).round());
  };
  const jump = (t: GlLayer) => {
    const c = t.m!.getCenter();
    t.gl!.jumpTo({ center: [c.lng, c.lat], zoom: t.m!.getZoom() - 1 });
  };
  const proxy = (m: Leaflet.Map) => (m as unknown as { _proxy?: HTMLElement })._proxy;
  const Layer = L.Layer.extend({
    initialize(this: GlLayer, o: GlOpts) {
      this.o = o; this.m = null; this.gl = null; this.box = null; this.zooming = false; this.styled = false;
      this.upd = L.Util.throttle(function (this: GlLayer) { (this as unknown as { _update: () => void })._update(); }, 32, this);
    },
    onAdd(this: GlLayer, m: Leaflet.Map) {
      this.m = m;
      this.box = L.DomUtil.create('div', 'leaflet-gl-layer') as HTMLDivElement;
      place(this);
      m.getPane('tilePane')!.appendChild(this.box);
      const c = m.getCenter();
      const gl = this.gl = new ml.Map({
        container: this.box, style: this.o.style, center: [c.lng, c.lat], zoom: m.getZoom() - 1,
        interactive: false, attributionControl: false,
        // Leaflet bestimmt Ausschnitt und Grenzen, MapLibre zeichnet nur
        transformConstrain: (center, zoom) => ({ center, zoom })
      });
      // Stil, Schriften oder Symbole nicht erreichbar: auf die Rasterkarte wechseln
      gl.on('styledata', () => { this.styled = true; });
      gl.on('error', () => { if (!this.styled) this.o.onFail(); });
      const cv = gl.getCanvas();
      cv.classList.add('leaflet-image-layer', 'leaflet-zoom-animated');
      this.shift = m.containerPointToLayerPoint([0, 0]);
      const p = proxy(m);
      if (p && m.options.zoomAnimation) L.DomEvent.on(p, 'transitionend', (this as unknown as { _transitionEnd: () => void })._transitionEnd, this);
      return this;
    },
    onRemove(this: GlLayer, m: Leaflet.Map) {
      const p = proxy(m);
      if (p) L.DomEvent.off(p, 'transitionend', (this as unknown as { _transitionEnd: () => void })._transitionEnd, this);
      this.box?.remove();
      this.gl?.remove();
      this.gl = null; this.box = null; this.m = null;
      return this;
    },
    getEvents() {
      const t = this as unknown as GlLayer & Record<string, (e?: unknown) => void>;
      return { move: t.upd, zoomanim: t._animateZoom, zoom: t._pinchZoom, zoomstart: t._zoomStart, zoomend: t._zoomEnd, resize: t._transitionEnd };
    },
    getAttribution: () => ATTR,
    _update(this: GlLayer) {
      if (!this.m || !this.gl) return;
      this.shift = this.m.containerPointToLayerPoint([0, 0]);
      if (this.zooming) return;
      place(this); jump(this);
    },
    _pinchZoom(this: GlLayer) {
      if (this.m && this.gl) jump(this);
    },
    _animateZoom(this: GlLayer, e: Leaflet.ZoomAnimEvent) {
      const m = this.m, gl = this.gl;
      if (!m || !gl) return;
      const scale = m.getZoomScale(e.zoom);
      const pad = m.getSize().multiplyBy(PAD * scale);
      const panePos = L.point(0, 0).subtract(m.containerPointToLayerPoint([0, 0]));
      const topLeft = m.project(e.center, e.zoom).subtract(size(m).divideBy(2)).add(panePos.add(pad)).round();
      const offset = m.project(m.getBounds().getNorthWest(), e.zoom).subtract(topLeft);
      L.DomUtil.setTransform(gl.getCanvas(), offset.subtract(this.shift), scale);
    },
    _zoomStart(this: GlLayer) { this.zooming = true; },
    _zoomEnd(this: GlLayer) {
      if (!this.m || !this.gl) return;
      L.DomUtil.setTransform(this.gl.getCanvas(), L.point(0, 0), 1);
      this.zooming = false;
      (this as unknown as { _update: () => void })._update();
    },
    _transitionEnd(this: GlLayer) {
      L.Util.requestAnimFrame(() => {
        const m = this.m, gl = this.gl;
        if (!m || !gl) return;
        place(this);
        L.DomUtil.setTransform(gl.getCanvas(), m.latLngToContainerPoint(m.getBounds().getNorthWest()), 1);
        gl.once('moveend', () => (this as unknown as { _zoomEnd: () => void })._zoomEnd());
        jump(this);
      });
    }
  });
  return new (Layer as unknown as new (o: GlOpts) => GlLayer)(opts);
}

/** Hintergrundkarte mit Umschalter «Karte | Luftbild» (oben rechts) auf eine Leaflet-Karte setzen.
 *  Gibt zurück, welche Ansicht gerade gewählt ist. */
export function addBaseMap(L: typeof Leaflet, m: Leaflet.Map): { kind: () => BaseKind } {
  let kind = savedBase(), cur: Leaflet.Layer | null = null, turn = 0, gone = false;
  const failed = new Set<BaseKind>();
  const buttons: Partial<Record<BaseKind, HTMLButtonElement>> = {};
  m.on('unload', () => { gone = true; });
  const put = (layer: Leaflet.Layer) => {
    if (gone) return;
    if (cur) m.removeLayer(cur);
    cur = layer.addTo(m);
  };
  const raster = (k: BaseKind) => L.tileLayer(RASTER[k].url, { maxZoom: MAX_ZOOM, maxNativeZoom: RASTER[k].maxNativeZoom, attribution: ATTR });
  const show = (k: BaseKind) => {
    kind = k;
    const t = ++turn;
    for (const [b, el] of Object.entries(buttons) as [BaseKind, HTMLButtonElement][]) {
      el.classList.toggle('on', b === k);
      el.setAttribute('aria-pressed', String(b === k));
    }
    if (failed.has(k)) return put(raster(k));
    void loadGl().then((ml) => {
      if (t !== turn || gone) return;
      if (!ml) return put(raster(k));
      let fell = false;
      put(glLayer(L, ml, {
        style: STYLE[k],
        // erst nach dem laufenden Ereignis von MapLibre wechseln (die Ebene wird dabei entfernt)
        onFail: () => { if (fell) return; fell = true; failed.add(k); setTimeout(() => { if (t === turn) put(raster(k)); }, 0); }
      }));
    });
  };
  const Toggle = L.Control.extend({
    onAdd() {
      const box = L.DomUtil.create('div', 'maptoggle');
      box.setAttribute('role', 'group');
      box.setAttribute('aria-label', 'Kartenansicht');
      for (const k of ['karte', 'luft'] as BaseKind[]) {
        const b = L.DomUtil.create('button', '', box) as HTMLButtonElement;
        b.type = 'button'; b.textContent = BASE_LABEL[k]; b.dataset.base = k;
        b.addEventListener('click', () => { if (k !== kind) { saveBase(k); show(k); } });
        buttons[k] = b;
      }
      // Antippen des Umschalters setzt keinen Punkt auf der Karte und verschiebt sie nicht
      L.DomEvent.disableClickPropagation(box);
      L.DomEvent.disableScrollPropagation(box);
      return box;
    }
  });
  new Toggle({ position: 'topright' }).addTo(m);
  show(kind);
  return { kind: () => kind };
}

// ---------- Kartenausschnitt als Bild (Monitoringpläne und Zonen «Karte benutzen») ----------

export interface MapShot { blob: Blob; width: number; height: number }
/** Sichtbarer Ausschnitt einer Karte: Mitte, Leaflet-Zoomstufe und Grösse in Bildschirmpixeln */
export interface MapView { lat: number; lng: number; zoom: number; w: number; h: number; kind: BaseKind }
const LONG = 2400; // längste Seite des Bildes, wie bei hochgeladenen Plänen

/** Den Ausschnitt als Bild zeichnen: dieselbe Ansicht, schärfer (bis 2400 Pixel), mit Quellenangabe «© swisstopo».
 *  Vektorkarte mit MapLibre; ohne WebGL oder wenn das nicht klappt, aus den Rasterkacheln von swisstopo. */
export async function mapSnapshot(v: MapView): Promise<MapShot> {
  const scale = Math.min(4, LONG / Math.max(v.w, v.h));
  const W = Math.round(v.w * scale), H = Math.round(v.h * scale);
  const out = document.createElement('canvas');
  out.width = W; out.height = H;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('Kartenausschnitt kann auf diesem Gerät nicht erstellt werden.');
  const ml = await loadGl();
  const drawn = ml ? await glShot(ml, v, scale, ctx, W, H) : false;
  if (!drawn) await rasterShot(v, ctx, W, H);
  stamp(ctx, W, H, scale);
  const blob = await new Promise<Blob | null>((r) => out.toBlob(r, 'image/jpeg', 0.9));
  if (!blob) throw new Error('Kartenausschnitt konnte nicht gespeichert werden.');
  return { blob, width: W, height: H };
}

/** Vektorkarte unsichtbar neben dem Bildschirm zeichnen und abwarten, bis alles geladen ist */
function glShot(ml: typeof Maplibre, v: MapView, scale: number, ctx: CanvasRenderingContext2D, W: number, H: number): Promise<boolean> {
  // Luftbild: eine halbe Stufe näher zeichnen, damit die Fotokacheln in voller Auflösung kommen (sonst nur vergrössert);
  // die Schrift wird dafür etwas kleiner. Die Vektorkarte wird einfach feiner gezeichnet.
  const d = v.kind === 'luft' ? Math.max(0, Math.min(Math.log2(scale), 0.6)) : 0;
  const cw = Math.round(v.w * 2 ** d), ch = Math.round(v.h * 2 ** d);
  return new Promise((resolve) => {
    const box = document.createElement('div');
    box.style.cssText = `position:fixed;top:0;left:${-cw - 200}px;width:${cw}px;height:${ch}px;pointer-events:none`;
    document.body.appendChild(box);
    let gl: Maplibre.Map | null = null, styled = false, done = false;
    const end = (ok: boolean) => {
      if (done) return;
      done = true; clearTimeout(timer);
      if (ok && gl) { try { ctx.drawImage(gl.getCanvas(), 0, 0, W, H); } catch { ok = false; } }
      try { gl?.remove(); } catch { /* schon entfernt */ }
      box.remove();
      resolve(ok);
    };
    const timer = setTimeout(() => end(false), 30000);
    try {
      gl = new ml.Map({
        container: box, style: STYLE[v.kind], center: [v.lng, v.lat], zoom: v.zoom - 1 + d, pixelRatio: scale / 2 ** d,
        interactive: false, attributionControl: false, fadeDuration: 0,
        canvasContextAttributes: { preserveDrawingBuffer: true },
        transformConstrain: (center, zoom) => ({ center, zoom })
      });
    } catch { end(false); return; }
    gl.on('styledata', () => { styled = true; });
    gl.on('error', () => { if (!styled) end(false); });
    gl.once('idle', () => end(true));
  });
}

const tileImg = (url: string) => new Promise<HTMLImageElement>((ok, fail) => {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => ok(img);
  img.onerror = () => fail(new Error('Kachel fehlt'));
  img.src = url;
});

/** Rasterkacheln (Landeskarte bzw. SWISSIMAGE) zusammensetzen */
async function rasterShot(v: MapView, ctx: CanvasRenderingContext2D, W: number, H: number) {
  const r = RASTER[v.kind];
  const z = Math.max(0, Math.min(r.maxNativeZoom, Math.round(v.zoom + Math.log2(W / v.w))));
  const f = 2 ** (z - v.zoom);   // Kachelpixel pro Bildschirmpixel
  const world = 256 * 2 ** z;
  const sin = Math.sin((v.lat * Math.PI) / 180);
  const cx = ((v.lng + 180) / 360) * world;
  const cy = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * world;
  const x0 = cx - (v.w * f) / 2, y0 = cy - (v.h * f) / 2;
  const k = W / (v.w * f);       // Kachelpixel → Bildpunkte
  ctx.fillStyle = '#eef2f6';
  ctx.fillRect(0, 0, W, H);
  const jobs: (() => Promise<boolean>)[] = [];
  for (let tx = Math.floor(x0 / 256); tx <= Math.floor((x0 + v.w * f) / 256); tx++) {
    for (let ty = Math.floor(y0 / 256); ty <= Math.floor((y0 + v.h * f) / 256); ty++) {
      const url = r.url.replace('{z}', String(z)).replace('{x}', String(tx)).replace('{y}', String(ty));
      // ganze Bildpunkte: keine feinen Linien zwischen den Kacheln
      const px = Math.round((tx * 256 - x0) * k), py = Math.round((ty * 256 - y0) * k);
      const pw = Math.round(((tx + 1) * 256 - x0) * k) - px, ph = Math.round(((ty + 1) * 256 - y0) * k) - py;
      jobs.push(() => tileImg(url).then((img) => { ctx.drawImage(img, px, py, pw, ph); return true; }, () => false));
    }
  }
  let next = 0, okCount = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < jobs.length) { if (await jobs[next++]()) okCount++; }
  }));
  if (!okCount) throw new Error('Die Karte von swisstopo ist gerade nicht erreichbar. Bitte später erneut versuchen.');
}

/** Quellenangabe unten rechts ins Bild schreiben (Bedingung von swisstopo) */
function stamp(ctx: CanvasRenderingContext2D, W: number, H: number, scale: number) {
  const fs = Math.round(11 * scale), pad = Math.round(4 * scale), t = '© swisstopo';
  ctx.font = `600 ${fs}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  const tw = ctx.measureText(t).width;
  ctx.fillStyle = 'rgba(255, 255, 255, .85)';
  ctx.fillRect(W - tw - pad * 3, H - fs - pad * 2, tw + pad * 3, fs + pad * 2);
  ctx.fillStyle = '#12294A';
  ctx.textBaseline = 'middle';
  ctx.fillText(t, W - tw - pad * 1.5, H - pad - fs / 2);
}
