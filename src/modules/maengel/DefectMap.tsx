import { useEffect, useRef, useState } from 'react';
import type * as Leaflet from 'leaflet';

// Karte der Mängel (Landeskarte von swisstopo, kostenlos, ohne Schlüssel; Leaflet wird erst beim Anzeigen geladen).
// Ansehen: ein Punkt pro Meldung in der Farbe des Status, Antippen öffnet die Meldung.
// Wählen (pick): Tippen auf die Karte setzt den Punkt, der Punkt lässt sich ziehen.

export interface DefectPin { id: string; lat: number; lng: number; label: string; title: string; lines: string[]; color: string }

const TILES = 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.pixelkarte-farbe/default/current/3857/{z}/{x}/{y}.jpeg';
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
/** Schweiz und Liechtenstein (wie die Prüfung in 0037_maengel.sql) */
export const inSwitzerland = (lat: number, lng: number) => lat >= 45.7 && lat <= 47.9 && lng >= 5.9 && lng <= 10.6;

let loading: Promise<typeof Leaflet> | null = null;
const loadLeaflet = () => (loading ??= Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')])
  .then(([m]) => ((m as unknown as { default?: typeof Leaflet }).default ?? m) as typeof Leaflet)
  .catch((e) => { loading = null; throw e; }));

export function DefectMap({ pins = [], pick, onPick, onOpen, label, center, small }: {
  pins?: DefectPin[]; pick?: { lat: number; lng: number } | null; onPick?: (p: { lat: number; lng: number }) => void;
  onOpen?: (id: string) => void; label: string; center?: { lat: number; lng: number } | null; small?: boolean;
}) {
  const el = useRef<HTMLDivElement>(null);
  const L = useRef<typeof Leaflet | null>(null);
  const map = useRef<Leaflet.Map | null>(null);
  const layer = useRef<Leaflet.LayerGroup | null>(null);
  const pickMk = useRef<Leaflet.Marker | null>(null);
  const fitted = useRef('');
  const cb = useRef({ onPick, onOpen });
  cb.current = { onPick, onOpen };
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let dead = false;
    loadLeaflet().then((lf) => {
      if (dead || !el.current) return;
      L.current = lf;
      const m = lf.map(el.current, { center: [47.05, 8.3], zoom: 8, minZoom: 7, maxZoom: 19, scrollWheelZoom: false });
      lf.tileLayer(TILES, { maxZoom: 19, attribution: '© <a href="https://www.swisstopo.admin.ch/" target="_blank" rel="noreferrer">swisstopo</a>' }).addTo(m);
      layer.current = lf.layerGroup().addTo(m);
      m.on('click', (e: Leaflet.LeafletMouseEvent) => {
        if (!cb.current.onPick) return;
        const p = { lat: +e.latlng.lat.toFixed(6), lng: +e.latlng.lng.toFixed(6) };
        if (inSwitzerland(p.lat, p.lng)) cb.current.onPick(p);
      });
      map.current = m;
      setReady(true);
    }).catch(() => { if (!dead) setFailed(true); });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => map.current?.invalidateSize()) : null;
    if (el.current) ro?.observe(el.current);
    return () => { dead = true; ro?.disconnect(); map.current?.stop(); map.current?.remove(); map.current = null; fitted.current = ''; pickMk.current = null; };
  }, []);

  // Punkte der Meldungen
  useEffect(() => {
    const lf = L.current, m = map.current, g = layer.current;
    if (!ready || !lf || !m || !g) return;
    g.clearLayers();
    for (const p of pins) {
      const pop = document.createElement('div');
      pop.className = 'mk-pop';
      pop.innerHTML = `<b>${esc(p.title)}</b>${p.lines.map((x) => `<span>${esc(x)}</span>`).join('')}`;
      if (cb.current.onOpen) {
        const btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'btn sm'; btn.textContent = 'Meldung öffnen';
        btn.onclick = () => cb.current.onOpen?.(p.id);
        pop.appendChild(btn);
      }
      lf.marker([p.lat, p.lng], {
        icon: lf.divIcon({ className: 'mk-stop mk-defect', html: `<span style="background:${p.color}">${esc(p.label)}</span>`, iconSize: [34, 26], iconAnchor: [17, 13], popupAnchor: [0, -12] }),
        title: p.title, riseOnHover: true
      }).bindPopup(pop, { maxWidth: 260 }).addTo(g);
    }
    if (pick) return;
    const pts = pins.map((p) => [p.lat, p.lng] as [number, number]);
    const key = JSON.stringify(pts);
    if (key !== fitted.current) {
      fitted.current = key;
      if (pts.length > 1) m.fitBounds(lf.latLngBounds(pts), { padding: [32, 32], maxZoom: 16, animate: false });
      else if (pts.length === 1) m.setView(pts[0], 16, { animate: false });
      else if (center) m.setView([center.lat, center.lng], 14, { animate: false });
    }
  }, [ready, pins, pick, center]);

  // Gewählter Punkt (ziehbar)
  useEffect(() => {
    const lf = L.current, m = map.current;
    if (!ready || !lf || !m) return;
    if (!pick) { pickMk.current?.remove(); pickMk.current = null; return; }
    if (!pickMk.current) {
      pickMk.current = lf.marker([pick.lat, pick.lng], {
        draggable: true, title: 'Standort des Mangels', keyboard: false,
        icon: lf.divIcon({ className: 'mk-pick', html: '<span></span>', iconSize: [26, 26], iconAnchor: [13, 26] })
      }).on('dragend', () => {
        const ll = pickMk.current!.getLatLng(), p = { lat: +ll.lat.toFixed(6), lng: +ll.lng.toFixed(6) };
        if (inSwitzerland(p.lat, p.lng)) cb.current.onPick?.(p); else pickMk.current!.setLatLng([pick.lat, pick.lng]);
      }).addTo(m);
      m.setView([pick.lat, pick.lng], Math.max(m.getZoom(), 16), { animate: false });
    } else {
      pickMk.current.setLatLng([pick.lat, pick.lng]);
      if (!m.getBounds().contains([pick.lat, pick.lng])) m.panTo([pick.lat, pick.lng]);
    }
  }, [ready, pick]);

  // Ohne Punkt: auf den Vorschlag (z. B. Adresse des Kunden) zoomen
  useEffect(() => {
    if (ready && map.current && !pick && !pins.length && center) map.current.setView([center.lat, center.lng], 15, { animate: false });
  }, [ready, center, pick, pins.length]);

  return (
    <div className="rmap-box">
      <div ref={el} className={'rmap' + (small ? ' small' : '') + (onPick ? ' picking' : '')} role="region" aria-label={label} data-ready={ready || undefined} />
      {failed && <p className="rmap-fail">Die Karte konnte nicht geladen werden. Bitte die Internetverbindung prüfen.</p>}
    </div>
  );
}
