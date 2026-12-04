import { useEffect, useRef, useState } from 'react';
import type * as Leaflet from 'leaflet';

// Karte für die Tagesroute. Landeskarte von swisstopo (kostenlos, ohne Schlüssel), Leaflet als Kartenbibliothek.
// Leaflet wird erst geladen, wenn eine Karte angezeigt wird.

export interface MapStop { id: string; lat: number; lng: number; n: number; color: string; title: string; lines: string[]; approx?: boolean }
export interface MapBreak { id: string; lat: number; lng: number; label: string; color: string }
export interface MapLine { id: string; color: string; pts: [number, number][] }
export interface MapData { stops: MapStop[]; breaks: MapBreak[]; lines: MapLine[]; home?: { lat: number; lng: number; label: string } | null }

const TILES = 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.pixelkarte-farbe/default/current/3857/{z}/{x}/{y}.jpeg';
const HOUSE = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg>';
const CUP = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 9h1.5a2.5 2.5 0 0 1 0 5H17M7 3v2M11 3v2"/></svg>';
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

let loading: Promise<typeof Leaflet> | null = null;
const loadLeaflet = () => (loading ??= Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')])
  .then(([m]) => ((m as unknown as { default?: typeof Leaflet }).default ?? m) as typeof Leaflet)
  .catch((e) => { loading = null; throw e; }));

export function RouteMap({ data, focus, onPick, onOpen, label }: {
  data: MapData; focus?: string | null; onPick?: (id: string) => void; onOpen?: (id: string) => void; label: string;
}) {
  const el = useRef<HTMLDivElement>(null);
  const L = useRef<typeof Leaflet | null>(null);
  const map = useRef<Leaflet.Map | null>(null);
  const layer = useRef<Leaflet.LayerGroup | null>(null);
  const markers = useRef(new Map<string, Leaflet.Marker>());
  const fitted = useRef('');
  const cb = useRef({ onPick, onOpen });
  cb.current = { onPick, onOpen };
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  // Karte einmal anlegen
  useEffect(() => {
    let dead = false;
    loadLeaflet().then((lf) => {
      if (dead || !el.current) return;
      L.current = lf;
      const m = lf.map(el.current, { center: [47.4, 8.4], zoom: 9, minZoom: 7, maxZoom: 19, scrollWheelZoom: false });
      lf.tileLayer(TILES, { maxZoom: 19, attribution: '© <a href="https://www.swisstopo.admin.ch/" target="_blank" rel="noreferrer">swisstopo</a>' }).addTo(m);
      layer.current = lf.layerGroup().addTo(m);
      map.current = m;
      setReady(true);
    }).catch(() => { if (!dead) setFailed(true); });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => map.current?.invalidateSize()) : null;
    if (el.current) ro?.observe(el.current);
    // Laufende Bewegungen anhalten, bevor die Karte verschwindet (sonst meldet Leaflet einen Fehler)
    return () => { dead = true; ro?.disconnect(); map.current?.stop(); map.current?.remove(); map.current = null; fitted.current = ''; };
  }, []);

  // Punkte, Linien und Pausen zeichnen
  useEffect(() => {
    const lf = L.current, m = map.current, g = layer.current;
    if (!ready || !lf || !m || !g) return;
    g.clearLayers(); markers.current.clear();
    for (const l of data.lines) if (l.pts.length > 1) lf.polyline(l.pts, { color: l.color, weight: 4, opacity: .8, lineJoin: 'round', interactive: false }).addTo(g);
    if (data.home) {
      lf.marker([data.home.lat, data.home.lng], { icon: lf.divIcon({ className: 'mk-home', html: HOUSE, iconSize: [30, 30], iconAnchor: [15, 15] }), title: data.home.label, keyboard: false, zIndexOffset: -100 })
        .bindTooltip(esc(data.home.label), { direction: 'top', offset: [0, -14] }).addTo(g);
    }
    for (const b of data.breaks) {
      lf.marker([b.lat, b.lng], { icon: lf.divIcon({ className: 'mk-break', html: `<span style="border-color:${b.color}">${CUP}${esc(b.label)}</span>`, iconSize: [0, 0] }), title: b.label, keyboard: false, zIndexOffset: -50 }).addTo(g);
    }
    for (const s of data.stops) {
      const pop = document.createElement('div');
      pop.className = 'mk-pop';
      pop.innerHTML = `<b>${s.n}. ${esc(s.title)}</b>${s.lines.map((x) => `<span>${esc(x)}</span>`).join('')}${s.approx ? '<span class="mk-approx">Lage ungefähr: Adresse nicht genau gefunden</span>' : ''}`;
      if (cb.current.onOpen) {
        const btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'btn sm'; btn.textContent = 'Auftrag öffnen';
        btn.onclick = () => cb.current.onOpen?.(s.id);
        pop.appendChild(btn);
      }
      const mk = lf.marker([s.lat, s.lng], {
        icon: lf.divIcon({ className: 'mk-stop' + (s.approx ? ' approx' : ''), html: `<span style="background:${s.color}">${s.n}</span>`, iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -12] }),
        title: `${s.n}. ${s.title}`, riseOnHover: true
      }).bindPopup(pop, { maxWidth: 260 }).on('click', () => cb.current.onPick?.(s.id)).addTo(g);
      markers.current.set(s.id, mk);
    }
    // Ausschnitt nur anpassen, wenn sich die Punkte geändert haben (nicht bei jedem Neuzeichnen)
    const pts: [number, number][] = [...data.stops.map((s) => [s.lat, s.lng] as [number, number]), ...(data.home ? [[data.home.lat, data.home.lng] as [number, number]] : [])];
    const key = JSON.stringify(pts);
    if (key !== fitted.current) {
      fitted.current = key;
      if (pts.length > 1) m.fitBounds(lf.latLngBounds(pts), { padding: [32, 32], maxZoom: 15, animate: false });
      else if (pts.length === 1) m.setView(pts[0], 14, { animate: false });
    }
  }, [ready, data]);

  // In der Liste angetippter Termin: Punkt zeigen
  useEffect(() => {
    const mk = focus ? markers.current.get(focus) : null;
    if (!ready || !mk || !map.current) return;
    map.current.panTo(mk.getLatLng());
    mk.openPopup();
  }, [focus, ready, data]);

  return (
    <div className="rmap-box">
      <div ref={el} className="rmap" role="region" aria-label={label} data-ready={ready || undefined} />
      {failed && <p className="rmap-fail">Die Karte konnte nicht geladen werden. Bitte die Internetverbindung prüfen.</p>}
    </div>
  );
}
