import { useEffect, useMemo, useRef, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent } from 'react';
import type { Lead, LeadStatus } from '../../lib/data';
import { eatClick } from '../einsatz/drag';

// Verkaufschancen verschieben wie bei einem Trello-Brett: Karte mit der Maus ziehen,
// auf Handy und Tablet den Finger kurz gedrückt halten, bis die Karte «anhängt», dann ziehen.
// Spalten tragen data-col="<Stufe>", Karten data-lead="<id>". Die Lücke zeigt, wo die Karte landet.

const HOLD_MS = 380;     // so lange gedrückt halten, bis die Karte am Finger hängt
const TOUCH_SLOP = 10;   // bewegt sich der Finger vorher weiter, wird geblättert
const MOUSE_SLOP = 5;
const EDGE = 64;         // Abstand zum Rand, ab dem automatisch geblättert wird

interface State {
  lead: Lead; el: HTMLElement; pid: number; touch: boolean;
  x0: number; y0: number; x: number; y: number; dx: number; dy: number;
  on: boolean; timer?: number; raf?: number;
  ghost?: HTMLElement; tag?: HTMLElement; line?: HTMLElement; over?: HTMLElement | null;
  target?: { status: LeadStatus; index: number } | null;
}

export function useCardDrag(enabled: boolean, onDrop: (lead: Lead, status: LeadStatus, index: number) => void, label: (s: LeadStatus) => string) {
  const st = useRef<State | null>(null);
  const swallow = useRef(0);
  const fns = useRef({ onDrop, label });
  fns.current = { onDrop, label };

  const api = useMemo(() => {
    function cleanup() {
      const s = st.current;
      st.current = null;
      if (!s) return;
      window.clearTimeout(s.timer);
      if (s.raf) cancelAnimationFrame(s.raf);
      s.ghost?.remove(); s.line?.remove();
      s.over?.classList.remove('over');
      s.el.classList.remove('dragging', 'holding');
      document.body.classList.remove('dragmode');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key);
      window.removeEventListener('blur', cancel);
    }

    /**
     * Spalte unter dem Finger. Spalten sind nur so hoch wie ihr Inhalt: Unter einer kurzen Spalte zählt
     * die ganze Höhe des Bretts noch zu ihr (Karte von weit unten waagrecht hinüberziehen).
     */
    function colAt(x: number, y: number): HTMLElement | null {
      const hit = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('[data-col]');
      if (hit) return hit;
      const board = document.querySelector<HTMLElement>('.lboard');
      const b = board?.getBoundingClientRect();
      if (!board || !b || y < b.top || y > b.bottom || x < b.left || x > b.right) return null;
      return [...board.querySelectorAll<HTMLElement>('[data-col]')].find((c) => { const r = c.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top; }) ?? null;
    }
    /** Spalte und Position unter dem Finger bzw. Mauszeiger */
    function locate(s: State) {
      const col = colAt(s.x, s.y);
      if (col !== s.over) { s.over?.classList.remove('over'); col?.classList.add('over'); s.over = col; }
      if (!col) { s.target = null; s.line?.remove(); }
      else {
        const cards = [...col.querySelectorAll<HTMLElement>('[data-lead]')].filter((c) => c !== s.el);
        let index = cards.findIndex((c) => { const r = c.getBoundingClientRect(); return s.y < r.top + r.height / 2; });
        if (index < 0) index = cards.length;
        s.target = { status: col.dataset.col as LeadStatus, index };
        // Linie, wo die Karte landet
        const body = col.querySelector<HTMLElement>('[data-cards]') ?? col;
        const br = body.getBoundingClientRect();
        let y: number;
        if (!cards.length) y = br.top + 6;
        else if (index < cards.length) y = cards[index].getBoundingClientRect().top - 5;
        else y = cards[cards.length - 1].getBoundingClientRect().bottom + 4;
        s.line ??= Object.assign(document.createElement('div'), { className: 'dropline' });
        if (!s.line.isConnected) document.body.appendChild(s.line);
        Object.assign(s.line.style, { left: br.left + 6 + 'px', width: Math.max(20, br.width - 12) + 'px', top: y + 'px' });
      }
      if (s.tag) s.tag.textContent = s.target ? '→ ' + fns.current.label(s.target.status) : 'Hier nicht ablegen';
      s.ghost?.classList.toggle('nodrop', !s.target);
    }
    function place(s: State) {
      if (s.ghost) s.ghost.style.transform = `translate(${s.x - s.dx}px, ${s.y - s.dy}px) rotate(-1.5deg)`;   // leicht schräg wie eine angehobene Karte
    }
    /** Am Rand automatisch blättern: Seite senkrecht, Brett waagrecht */
    function edgeScroll() {
      const s = st.current;
      if (!s?.on) return;
      let moved = false;
      const v = (d: number) => Math.ceil(((EDGE - d) / EDGE) * 18);
      if (s.y < EDGE) { window.scrollBy(0, -v(s.y)); moved = true; }
      else if (s.y > innerHeight - EDGE) { window.scrollBy(0, v(innerHeight - s.y)); moved = true; }
      const box = document.querySelector<HTMLElement>('.lboard');
      if (box && box.scrollWidth > box.clientWidth) {
        const r = box.getBoundingClientRect();
        if (s.x < r.left + EDGE) { box.scrollLeft -= v(Math.max(0, s.x - r.left)); moved = true; }
        else if (s.x > r.right - EDGE) { box.scrollLeft += v(Math.max(0, r.right - s.x)); moved = true; }
      }
      if (moved) locate(s);
      s.raf = requestAnimationFrame(edgeScroll);
    }
    function start(s: State) {
      s.on = true;
      const r = s.el.getBoundingClientRect();
      s.dx = s.x0 - r.left; s.dy = s.y0 - r.top;
      const g = s.el.cloneNode(true) as HTMLElement;
      g.removeAttribute('id'); g.removeAttribute('data-lead');
      g.classList.remove('holding');
      g.classList.add('dragghost');
      g.setAttribute('aria-hidden', 'true');
      Object.assign(g.style, { width: r.width + 'px', left: '0', top: '0' });
      s.tag = Object.assign(document.createElement('span'), { className: 'dragtag' });
      g.appendChild(s.tag);
      document.body.appendChild(g);
      s.ghost = g;
      s.el.classList.remove('holding');
      s.el.classList.add('dragging');
      document.body.classList.add('dragmode');
      if (s.touch) navigator.vibrate?.(15);
      place(s); locate(s);
      s.raf = requestAnimationFrame(edgeScroll);
    }
    function move(e: PointerEvent) {
      const s = st.current;
      if (!s || e.pointerId !== s.pid) return;
      s.x = e.clientX; s.y = e.clientY;
      const far = Math.hypot(s.x - s.x0, s.y - s.y0);
      if (!s.on) {
        if (s.touch && far > TOUCH_SLOP) cleanup();       // Finger bewegt: blättern, nicht ziehen
        else if (!s.touch && far > MOUSE_SLOP) start(s);
        return;
      }
      e.preventDefault();
      place(s); locate(s);
    }
    function up(e: PointerEvent) {
      const s = st.current;
      if (!s || e.pointerId !== s.pid) return;
      if (s.on) {
        locate(s);
        swallow.current = Date.now();        // der Klick nach dem Ablegen öffnet die Anfrage nicht
        eatClick();
        const t = s.target, l = s.lead;
        cleanup();
        if (t) fns.current.onDrop(l, t.status, t.index);
      } else cleanup();
    }
    function cancel() {
      if (st.current?.on) swallow.current = Date.now();
      cleanup();
    }
    function key(e: KeyboardEvent) { if (e.key === 'Escape') cancel(); }
    function down(lead: Lead, e: RPointerEvent<HTMLElement>) {
      if (st.current || (e.pointerType === 'mouse' && e.button !== 0)) return;
      const touch = e.pointerType !== 'mouse';
      const s: State = { lead, el: e.currentTarget, pid: e.pointerId, touch, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, dx: 0, dy: 0, on: false };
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

  /** Eigenschaften für eine Karte */
  return (lead: Lead) => {
    if (!enabled) return {};
    return {
      'data-drag': '',
      draggable: false,
      onDragStart: (e: { preventDefault: () => void }) => e.preventDefault(),
      onPointerDown: (e: RPointerEvent<HTMLElement>) => api.down(lead, e),
      onClickCapture: (e: RMouseEvent) => { if (Date.now() - swallow.current < 400) { e.preventDefault(); e.stopPropagation(); } },
      onContextMenu: (e: RMouseEvent) => { if (st.current?.touch) e.preventDefault(); },
      // Während des Ziehens darf der Finger die Seite nicht blättern (nur mit einem nicht passiven Listener möglich)
      ref: (node: HTMLElement | null) => {
        if (!node) return;
        const stop = (ev: TouchEvent) => { if (st.current?.on && ev.cancelable) ev.preventDefault(); };
        node.addEventListener('touchmove', stop, { passive: false });
        return () => node.removeEventListener('touchmove', stop);
      }
    };
  };
}
