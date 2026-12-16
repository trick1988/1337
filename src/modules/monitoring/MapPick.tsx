import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type * as Leaflet from 'leaflet';
import { Icon } from '../../components/Icon';
import { MAX_ZOOM, addBaseMap, loadLeaflet, mapSnapshot, type BaseKind } from '../../components/basemap';
import { backend } from '../../lib/backend';
import { findPlaces, placeKey, type Place, type PlaceHit } from '../../lib/geo';
import type { PreparedImage } from '../../lib/files';

// «Karte benutzen» statt einen Plan hochzuladen: Ausschnitt auf der Karte von swisstopo wählen (Karte oder Luftbild).
// Beim Speichern wird genau dieser Ausschnitt scharf als Bild abgelegt; darauf zeichnet man wie gewohnt Flächen und Punkte.

export interface MapPickHandle {
  /** Sichtbaren Ausschnitt als Bild; Fehlertext, wenn noch die ganze Schweiz zu sehen ist */
  capture: () => Promise<PreparedImage>;
}
const MIN_ZOOM_SAVE = 11;   // etwa eine Stadt: weiter weg ergibt keinen brauchbaren Plan

export const MapPick = forwardRef<MapPickHandle, { focus: Place | null; onPlace?: (label: string) => void }>(function MapPick({ focus, onPlace }, ref) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<Leaflet.Map | null>(null);
  const base = useRef<{ kind: () => BaseKind } | null>(null);
  const [ready, setReady] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<PlaceHit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let gone = false;
    loadLeaflet().then((lf) => {
      if (gone || !el.current) return;
      const m = lf.map(el.current, { center: [46.8, 8.23], zoom: 8, minZoom: 7, maxZoom: MAX_ZOOM });
      base.current = addBaseMap(lf, m);
      map.current = m;
      setReady(true);
    }).catch(() => { if (!gone) setFail('Die Karte konnte nicht geladen werden. Bitte die Verbindung prüfen.'); });
    return () => { gone = true; map.current?.remove(); map.current = null; };
  }, []);

  // Kunde oder Einsatzort gewählt: Karte auf diese Adresse
  const fk = focus ? placeKey(focus) : '';
  useEffect(() => {
    if (!ready || !focus || !fk.replace(/\|/g, '')) return;
    let gone = false;
    backend.geocode(focus).then((g) => {
      if (gone || !g || !map.current) return;
      map.current.setView([g.lat, g.lng], g.approx ? 15 : 17, { animate: false });
      setNote(g.approx ? 'Adresse nicht genau gefunden: Karte zeigt die Umgebung.' : null);
    }).catch(() => undefined);
    return () => { gone = true; };
    // nur bei einer anderen Adresse neu ausrichten (focus selbst ist jedes Mal ein neues Objekt)
  }, [ready, fk]);

  // Adresse oder Ort suchen (amtliche Adresssuche des Bundes)
  useEffect(() => {
    const t = q.trim();
    if (t.length < 2) { setHits(null); return; }
    let gone = false;
    const timer = setTimeout(() => {
      setSearching(true);
      findPlaces(t).then((h) => { if (!gone) setHits(h); }).catch(() => { if (!gone) setHits([]); }).finally(() => { if (!gone) setSearching(false); });
    }, 300);
    return () => { gone = true; clearTimeout(timer); };
  }, [q]);

  const go = (h: PlaceHit) => {
    map.current?.setView([h.lat, h.lng], h.exact ? 17 : 14, { animate: false });
    setHits(null); setQ(h.label); setNote(null);
    onPlace?.(h.label);
  };

  useImperativeHandle(ref, () => ({
    async capture() {
      const m = map.current;
      if (!m || !base.current) throw new Error('Die Karte ist noch nicht bereit.');
      if (m.getZoom() < MIN_ZOOM_SAVE) throw new Error('Bitte zuerst eine Adresse suchen oder näher heranzoomen. Der sichtbare Ausschnitt wird zum Plan.');
      const c = m.getCenter(), s = m.getSize(), kind = base.current.kind();
      const shot = await mapSnapshot({ lat: c.lat, lng: c.lng, zoom: m.getZoom(), w: s.x, h: s.y, kind });
      return { blob: shot.blob, name: `${kind === 'luft' ? 'luftbild' : 'karte'}.jpg`, width: shot.width, height: shot.height };
    }
  }), []);

  return (
    <div className="mappick">
      <div className="mp-search">
        <div className="search"><Icon name="search" size={18} /><label htmlFor="mp-q" className="sr">Adresse oder Ort suchen</label>
          <input id="mp-q" type="search" placeholder="Adresse oder Ort suchen" value={q} autoComplete="off"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (hits?.[0]) go(hits[0]); } }} /></div>
        {hits && (
          <ul className="mp-hits" role="listbox" aria-label="Gefundene Orte">
            {hits.map((h) => <li key={`${h.label}${h.lat}`}><button type="button" role="option" aria-selected={false} onClick={() => go(h)}>{h.label}</button></li>)}
            {!hits.length && <li className="muted small">{searching ? 'Suche …' : 'Nichts gefunden.'}</li>}
          </ul>
        )}
      </div>
      <div className="rmap-box">
        <div ref={el} className="rmap mp-map" role="region" aria-label="Kartenausschnitt wählen" data-ready={ready || undefined} />
        {fail && <p className="rmap-fail">{fail}</p>}
      </div>
      <p className="muted small">{note ? note + ' ' : ''}Verschieben und zoomen Sie die Karte, bis der gewünschte Ausschnitt zu sehen ist. Genau dieser Ausschnitt wird zum Plan; Flächen und Punkte zeichnen Sie danach ein.</p>
    </div>
  );
});
