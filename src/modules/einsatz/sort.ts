import { useEffect, useMemo, useRef, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent } from 'react';
import { eatClick } from './drag';

// Reihenfolge der Mitarbeitenden ändern: Namen links gedrückt halten (Maus: drücken und ziehen) und nach oben oder unten ziehen.
// Griffe tragen data-sort-id und liegen in einem Behälter mit data-sort-root (Wochenplan oder Tagesplan).

const HOLD_MS = 380;
const TOUCH_SLOP = 10;
const MOUSE_SLOP = 5;
const EDGE = 64;

interface State {
  id: string; el: HTMLElement; root: HTMLElement; pid: number; touch: boolean;
  x0: number; y0: number; y: number; dy: number; on: boolean; index: number;
  timer?: number; raf?: number; ghost?: HTMLElement; line?: HTMLElement;
}

export function useRowSort(enabled: boolean, onSort: (ids: string[]) => void) {
  const st = useRef<State | null>(null);
  const swallow = useRef(0);
  const cb = useRef(onSort);
  cb.current = onSort;

  const api = useMemo(() => {
    const handles = (s: State) => [...s.root.querySelectorAll<HTMLElement>('[data-sort-id]')];
    function cleanup() {
      const s = st.current;
      st.current = null;
      if (!s) return;
      window.clearTimeout(s.timer);
      if (s.raf) cancelAnimationFrame(s.raf);
      s.ghost?.remove(); s.line?.remove();
      s.el.classList.remove('sorting', 'holding');
      document.body.classList.remove('dragmode');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key);
      window.removeEventListener('blur', cancel);
    }
    /** Einfügestelle: vor dem ersten Namen, dessen Mitte unter dem Finger liegt */
    function locate(s: State) {
      const others = handles(s).filter((h) => h !== s.el);
      let i = others.findIndex((h) => { const r = h.getBoundingClientRect(); return s.y < r.top + r.height / 2; });
      if (i < 0) i = others.length;
      s.index = i;
      const ref = others[Math.min(i, others.length - 1)];
      if (!ref || !s.line) return;
      const r = ref.getBoundingClientRect(), box = s.root.getBoundingClientRect();
      Object.assign(s.line.style, { left: box.left + 'px', width: box.width + 'px', top: (i < others.length ? r.top : r.bottom) - 2 + 'px' });
    }
    function place(s: State) { if (s.ghost) s.ghost.style.transform = `translateY(${s.y - s.dy}px)`; }
    function edgeScroll() {
      const s = st.current;
      if (!s?.on) return;
      const v = (d: number) => Math.ceil(((EDGE - d) / EDGE) * 16);
      if (s.y < EDGE) { window.scrollBy(0, -v(s.y)); locate(s); }
      else if (s.y > innerHeight - EDGE) { window.scrollBy(0, v(innerHeight - s.y)); locate(s); }
      s.raf = requestAnimationFrame(edgeScroll);
    }
    function start(s: State) {
      s.on = true;
      const r = s.el.getBoundingClientRect();
      s.dy = s.y0 - r.top;
      const g = s.el.cloneNode(true) as HTMLElement;
      g.removeAttribute('data-sort-id'); g.setAttribute('aria-hidden', 'true');
      g.classList.add('sortghost');
      Object.assign(g.style, { left: r.left + 'px', top: '0', width: r.width + 'px', height: r.height + 'px' });
      document.body.appendChild(g);
      s.ghost = g;
      s.line = Object.assign(document.createElement('div'), { className: 'sortline' });
      document.body.appendChild(s.line);
      s.el.classList.remove('holding');
      s.el.classList.add('sorting');
      document.body.classList.add('dragmode');
      if (s.touch) navigator.vibrate?.(15);
      place(s); locate(s);
      s.raf = requestAnimationFrame(edgeScroll);
    }
    function move(e: PointerEvent) {
      const s = st.current;
      if (!s || e.pointerId !== s.pid) return;
      s.y = e.clientY;
      const far = Math.hypot(e.clientX - s.x0, e.clientY - s.y0);
      if (!s.on) {
        if (s.touch && far > TOUCH_SLOP) cleanup();
        else if (!s.touch && far > MOUSE_SLOP) start(s);
        return;
      }
      e.preventDefault();
      place(s); locate(s);
    }
    function up(e: PointerEvent) {
      const s = st.current;
      if (!s || e.pointerId !== s.pid) return;
      if (!s.on) { cleanup(); return; }
      locate(s);
      swallow.current = Date.now();
    eatClick();
      const ids = handles(s).map((h) => h.dataset.sortId!);
      const rest = ids.filter((x) => x !== s.id);
      const next = [...rest.slice(0, s.index), s.id, ...rest.slice(s.index)];
      cleanup();
      if (next.join() !== ids.join()) cb.current(next);
    }
    function cancel() { if (st.current?.on) swallow.current = Date.now(); cleanup(); }
    function key(e: KeyboardEvent) { if (e.key === 'Escape') cancel(); }
    function down(id: string, e: RPointerEvent<HTMLElement>) {
      if (st.current || (e.pointerType === 'mouse' && e.button !== 0)) return;
      if ((e.target as HTMLElement).closest('a, button, input, select')) return;   // Knöpfe im Namensfeld bleiben Knöpfe
      const root = e.currentTarget.closest<HTMLElement>('[data-sort-root]');
      if (!root) return;
      const touch = e.pointerType !== 'mouse';
      const s: State = { id, el: e.currentTarget, root, pid: e.pointerId, touch, x0: e.clientX, y0: e.clientY, y: e.clientY, dy: 0, on: false, index: 0 };
      st.current = s;
      if (touch) {
        s.el.classList.add('holding');
        s.timer = window.setTimeout(() => { if (st.current === s) start(s); }, HOLD_MS);
      }
      window.addEventListener('pointermove', move, { passive: false });
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', cancel);
      window.addEventListener('keydown', key);
      window.addEventListener('blur', cancel);
    }
    return { cleanup, down };
  }, []);

  useEffect(() => api.cleanup, [api]);

  /** Eigenschaften für den Namen einer Person */
  const bind = (id: string) => {
    if (!enabled || !id) return {};
    return {
      'data-sort-id': id,
      title: 'Gedrückt halten und nach oben oder unten ziehen, um die Reihenfolge zu ändern',
      onPointerDown: (e: RPointerEvent<HTMLElement>) => api.down(id, e),
      onClickCapture: (e: RMouseEvent) => { if (Date.now() - swallow.current < 400) { e.preventDefault(); e.stopPropagation(); } },
      onContextMenu: (e: RMouseEvent) => { if (st.current?.touch) e.preventDefault(); },
      ref: (node: HTMLElement | null) => {
        if (!node) return;
        const stop = (ev: TouchEvent) => { if (st.current?.on && ev.cancelable) ev.preventDefault(); };
        node.addEventListener('touchmove', stop, { passive: false });
        return () => node.removeEventListener('touchmove', stop);
      }
    };
  };
  return { bind };
}
