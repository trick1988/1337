import { useEffect, useRef } from 'react';

/** Unterschrift mit Finger oder Maus; liefert ein kleines JPEG (weisser Grund). Gebraucht in «Schlüssel» und «Qualitätskontrolle». */
export function SignaturePad({ label, onChange }: { label: string; onChange: (b: Blob | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const dirty = useRef(false);
  useEffect(() => {
    const c = ref.current!; const r = c.getBoundingClientRect(); const k = window.devicePixelRatio || 1;
    c.width = r.width * k; c.height = r.height * k;
    const g = c.getContext('2d')!; g.scale(k, k); g.lineWidth = 2.2; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#12294A';
  }, []);
  const pos = (e: React.PointerEvent) => { const r = ref.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] as const; };
  const done = () => {
    drawing.current = false;
    if (!dirty.current) return;
    const c = ref.current!, o = document.createElement('canvas'); o.width = 560; o.height = 176;
    const g = o.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, o.width, o.height);
    const k = Math.min(o.width / c.width, o.height / c.height);
    g.drawImage(c, 0, 0, c.width * k, c.height * k);
    o.toBlob((b) => onChange(b), 'image/jpeg', 0.85);
  };
  const clear = () => { const c = ref.current!; c.getContext('2d')!.clearRect(0, 0, c.width, c.height); dirty.current = false; onChange(null); };
  return (
    <div className="sig">
      <canvas ref={ref} aria-label={label}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drawing.current = true; const g = ref.current!.getContext('2d')!; const [x, y] = pos(e); g.beginPath(); g.moveTo(x, y); }}
        onPointerMove={(e) => { if (!drawing.current) return; const g = ref.current!.getContext('2d')!; const [x, y] = pos(e); g.lineTo(x, y); g.stroke(); dirty.current = true; }}
        onPointerUp={done} onPointerCancel={done} />
      <span className="sigline">{label}</span>
      <button type="button" className="linkbtn small" onClick={clear}>Löschen</button>
    </div>
  );
}
