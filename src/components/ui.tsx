import { useEffect, useRef, useState, type ReactNode } from 'react';
import { initials } from '../lib/format';
import { Icon } from './Icon';

export function Avatar({ name, small }: { name: string; small?: boolean }) {
  return <span className={'av' + (small ? ' sm' : '')} aria-hidden="true">{initials(name)}</span>;
}

export function Toggle({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled}
      className={'tgl' + (on ? ' on' : '')} onClick={() => onChange(!on)}><span /></button>
  );
}

export function Check({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} aria-label={label} disabled={disabled}
      className={'chk' + (on ? ' on' : '')} onClick={() => onChange(!on)}>{on && <Icon name="check" size={16} />}</button>
  );
}

const modalStack: symbol[] = [];
export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const me = Symbol('modal');
    modalStack.push(me);
    // Nur der oberste Dialog reagiert auf Escape
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && modalStack[modalStack.length - 1] === me) close.current(); };
    document.addEventListener('keydown', k);
    if (!matchMedia('(pointer: coarse)').matches) ref.current?.querySelector<HTMLElement>('input:not([type=checkbox]):not([hidden]),select,textarea')?.focus();
    return () => { document.removeEventListener('keydown', k); modalStack.splice(modalStack.indexOf(me), 1); };
  }, []);
  return (
    <div className="modal" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={'sheet' + (wide ? ' wide' : '')} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <header><h2>{title}</h2><button className="iconbtn" onClick={onClose} aria-label="Schliessen"><Icon name="x" /></button></header>
        <div className="sbody">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  );
}

let pushToast: (m: string, bad?: boolean) => void = () => {};
export const toast = (m: string, bad = false) => pushToast(m, bad);
export function ToastHost() {
  const [t, setT] = useState<{ m: string; bad: boolean; k: number } | null>(null);
  useEffect(() => {
    let timer: number | undefined;
    pushToast = (m, bad = false) => { setT({ m, bad, k: Date.now() }); clearTimeout(timer); timer = window.setTimeout(() => setT(null), 3800); };
    return () => clearTimeout(timer);
  }, []);
  return <div className={'toast' + (t ? ' on' : '') + (t?.bad ? ' bad' : '')} role="status" aria-live="polite">{t?.m}</div>;
}

export function Spinner({ label = 'Wird geladen …' }: { label?: string }) {
  return <div className="loading" role="status"><span className="spin" aria-hidden="true" />{label}</div>;
}

export function ErrorBox({ msg }: { msg: string | null }) {
  return msg ? <p className="err" role="alert">{msg}</p> : null;
}

export function LicenseMeter({ used, total }: { used: number; total: number }) {
  const pct = total ? Math.min(100, (used / total) * 100) : 0;
  return (
    <div className="licm">
      <span><strong>{used} von {total}</strong> Lizenzen genutzt</span>
      <span className="track"><span style={{ width: pct + '%' }} className={pct >= 100 ? 'full' : ''} /></span>
    </div>
  );
}
