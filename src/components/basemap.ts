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

/** Hintergrundkarte mit Umschalter «Karte | Luftbild» (oben rechts) auf eine Leaflet-Karte setzen */
export function addBaseMap(L: typeof Leaflet, m: Leaflet.Map) {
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
}
