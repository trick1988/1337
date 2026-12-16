import { useRef, useState, type ReactNode } from 'react';
import { Modal } from './ui';
import { Icon } from './Icon';

/** Umschalter für Ansichten */
export function Tabs<K extends string>({ value, onChange, items, label }: { value: K; onChange: (k: K) => void; items: [K, string, number?][]; label: string }) {
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {items.map(([k, t, n]) => (
        <button key={k} type="button" role="tab" aria-selected={value === k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>
          {t}{n ? <span className="cnt">{n}</span> : null}
        </button>
      ))}
    </div>
  );
}

/** Rückfrage vor dem Löschen (eigener Dialog, funktioniert überall) */
export function useConfirm() {
  const [ask, setAsk] = useState<{ text: string; ok: string; resolve: (v: boolean) => void } | null>(null);
  const confirm = (text: string, ok = 'Löschen') => new Promise<boolean>((resolve) => setAsk({ text, ok, resolve }));
  const close = (v: boolean) => { ask?.resolve(v); setAsk(null); };
  const dialog = ask && (
    <Modal title="Bitte bestätigen" onClose={() => close(false)} footer={<><button className="btn" onClick={() => close(false)}>Abbrechen</button><button className="btn danger" onClick={() => close(true)}>{ask.ok}</button></>}>
      <p>{ask.text}</p>
    </Modal>
  );
  return { confirm, dialog };
}

export function SearchBox({ value, onChange, placeholder, id }: { value: string; onChange: (v: string) => void; placeholder: string; id: string }) {
  return (
    <div className="search"><Icon name="search" size={18} /><label htmlFor={id} className="sr">Suche</label>
      <input id={id} type="search" placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} /></div>
  );
}

/** Datei wählen (Knopf) */
export function FileButton({ accept, onFile, onFiles, multiple, children, className = 'btn', disabled, capture }: { accept: string; onFile?: (f: File) => void; onFiles?: (f: File[]) => void; multiple?: boolean; children: ReactNode; className?: string; disabled?: boolean; capture?: 'environment' | 'user' }) {
  const ref = useRef<HTMLInputElement>(null);
  // Das unsichtbare Dateifeld liegt über dem ganzen Knopf: Der Finger trifft direkt das Dateifeld, ohne Umweg über ein Skript.
  // So öffnet sich die Auswahl auch in Firefox, Samsung Internet und App-Browsern (dort blockiert ein per Skript ausgelöster Klick oft).
  return (
    <label className={className + ' filebtn'} role="button" tabIndex={disabled ? -1 : 0} aria-disabled={disabled || undefined}
      onKeyDown={(e) => { if (!disabled && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); ref.current?.click(); } }}>
      {children}
      <input ref={ref} type="file" accept={accept} capture={capture} className="filein" tabIndex={-1} aria-hidden="true" disabled={disabled}
        multiple={multiple} onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; if (fs.length) { onFile?.(fs[0]); onFiles?.(fs); } }} />
    </label>
  );
}

export function Empty({ icon, children }: { icon?: string; children: ReactNode }) {
  return <div className="empty">{icon && <Icon d={icon} size={28} />}<div>{children}</div></div>;
}

export const tel = (p: string | null | undefined) => (p ? 'tel:' + p.replace(/[^\d+]/g, '') : undefined);
export const mapsUrl = (addr: string) => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(addr);
export const routeUrl = (stops: string[], origin?: string) => {
  const s = stops.filter(Boolean);
  if (!s.length) return null;
  const p = new URLSearchParams({ api: '1', destination: s[s.length - 1], travelmode: 'driving' });
  if (origin) p.set('origin', origin);
  if (s.length > 1) p.set('waypoints', s.slice(0, -1).join('|'));
  return 'https://www.google.com/maps/dir/?' + p.toString();
};
export const addr = (x: { street?: unknown; zip?: unknown; city?: unknown } | null | undefined) =>
  x ? [x.street, [x.zip, x.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') : '';
