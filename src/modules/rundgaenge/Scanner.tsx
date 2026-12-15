// QR-Code mit der Handykamera scannen (Kontrollpunkt eines Rundgangs, Schlüssel-Etikett). Erkennung über den BarcodeDetector des Browsers (Android, Chrome),
// sonst mit jsQR (kostenlos, läuft im Browser, wird erst hier geladen). Ohne Kamera: den Code vom Etikett eintippen.
import { useEffect, useRef, useState } from 'react';
import { Icon } from '../../components/Icon';
import { Modal } from '../../components/ui';
import { readCode } from './rundgaenge';

type Detect = (src: HTMLVideoElement | HTMLCanvasElement) => Promise<string | null>;

interface BarcodeDetectorLike { detect(src: CanvasImageSource): Promise<{ rawValue: string }[]> }
interface BarcodeDetectorCtor { new(o: { formats: string[] }): BarcodeDetectorLike; getSupportedFormats?: () => Promise<string[]> }

/** Erkennung wählen: eingebaut, sonst jsQR auf einem verkleinerten Standbild */
async function detector(): Promise<Detect> {
  const BD = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  const formats: string[] = BD ? (await BD.getSupportedFormats?.().catch(() => [] as string[])) ?? [] : [];
  if (BD && formats.includes('qr_code')) {
    const d = new BD({ formats: ['qr_code'] });
    return async (src) => (await d.detect(src)).map((r) => r.rawValue).find(Boolean) ?? null;
  }
  const jsQR = (await import('jsqr')).default;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  return async (src) => {
    const w = src instanceof HTMLVideoElement ? src.videoWidth : src.width, h = src instanceof HTMLVideoElement ? src.videoHeight : src.height;
    if (!w || !h) return null;
    const k = Math.min(1, 720 / Math.max(w, h));
    canvas.width = Math.round(w * k); canvas.height = Math.round(h * k);
    ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' })?.data ?? null;
  };
}

/** onCode: gültiger Code (ohne Bindestrich) und wie er erfasst wurde. Liefert eine Fehlermeldung (dann wird weiter gescannt)
 *  oder null, wenn der Code erledigt ist (die aufrufende Seite schliesst den Scanner).
 *  read und die Texte sind ohne Angabe die eines Kontrollpunkts; andere Module (Schlüssel) geben eigene mit. */
export function Scanner({ title = 'QR-Code scannen', hint, onCode, onClose, read = readCode, wrong = 'Dieser QR-Code gehört zu keinem Kontrollpunkt.',
  typedLabel = 'Oder Code vom Etikett eintippen', typedPlaceholder = 'ABCDE-FGH23', typedError = 'Der Code hat 10 Zeichen, z. B. ABCDE-FGH23 (ohne I, O, 0 und 1).' }: {
  title?: string; hint?: string; onCode: (code: string, how: 'qr' | 'code') => Promise<string | null>; onClose: () => void;
  read?: (text: string) => string | null; wrong?: string; typedLabel?: string; typedPlaceholder?: string; typedError?: string;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<'start' | 'live' | 'none'>('start');
  const [msg, setMsg] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [typedErr, setTypedErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const done = useRef(false);
  const cb = useRef(onCode);
  cb.current = onCode;
  const rd = useRef({ read, wrong });
  rd.current = { read, wrong };

  useEffect(() => {
    let stream: MediaStream | null = null, timer = 0, alive = true;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) { setState('none'); setMsg('Dieser Browser kann die Kamera nicht öffnen. Tippen Sie den Code vom Etikett ein.'); return; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      } catch {
        if (alive) { setState('none'); setMsg('Kein Zugriff auf die Kamera. Erlauben Sie die Kamera für Trick2 in den Einstellungen oder tippen Sie den Code vom Etikett ein.'); }
        return;
      }
      if (!alive) { stream.getTracks().forEach((t) => t.stop()); return; }
      const v = video.current!;
      v.srcObject = stream;
      await v.play().catch(() => undefined);
      setState('live');
      const detect = await detector();
      // derselbe falsche Code wird erst nach ein paar Sekunden wieder gemeldet
      let last = '', lastAt = 0;
      const tick = async () => {
        if (!alive) return;
        if (!done.current) {
          try {
            const text = await detect(v);
            if (text && (text !== last || Date.now() - lastAt > 4000)) {
              const code = rd.current.read(text);
              last = text; lastAt = Date.now();
              if (!code) setMsg(rd.current.wrong);
              else {
                done.current = true; setBusy(true); setMsg(null);
                navigator.vibrate?.(60);
                const err = await cb.current(code, 'qr').catch((e: Error) => e.message);
                if (!alive) return;
                setBusy(false);
                if (!err) return;
                setMsg(err);
                done.current = false;
              }
            }
          } catch { /* nächstes Bild */ }
        }
        timer = window.setTimeout(() => void tick(), 180);
      };
      void tick();
    })();
    return () => { alive = false; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const c = read(typed);
    if (!c) { setTypedErr(typedError); return; }
    setTypedErr(null);
    done.current = true; setBusy(true);
    const err = await cb.current(c, 'code').catch((x: Error) => x.message);
    setBusy(false);
    if (err) { setTypedErr(err); done.current = false; }
  }

  return (
    <Modal title={title} onClose={onClose}>
      {hint && <p className="muted small scanhint">{hint}</p>}
      <div className={'scanv' + (state === 'live' ? ' live' : '')} aria-hidden={state !== 'live'}>
        <video ref={video} playsInline muted aria-label="Kamerabild" />
        {state === 'live' && <span className="scanframe" />}
        {state === 'start' && <span className="scanph"><Icon name="camera" size={28} />Kamera wird geöffnet …</span>}
        {state === 'none' && <span className="scanph"><Icon name="camera" size={28} />Keine Kamera</span>}
      </div>
      <p className={'scanmsg' + (msg ? ' on' : '')} role="status">{busy ? 'Wird gespeichert …' : msg ?? (state === 'live' ? 'Halten Sie den QR-Code in den Rahmen.' : '')}</p>
      <form className="scancode" onSubmit={(e) => void submit(e)}>
        <label htmlFor="scan-code">{typedLabel}</label>
        <div className="row">
          <input id="scan-code" value={typed} onChange={(e) => setTyped(e.target.value.toUpperCase())} placeholder={typedPlaceholder} autoComplete="off" autoCapitalize="characters"
            spellCheck={false} inputMode="text" maxLength={14} />
          <button className="btn" type="submit" disabled={busy || !typed.trim()}>Erfassen</button>
        </div>
        {typedErr && <p className="err">{typedErr}</p>}
      </form>
    </Modal>
  );
}
