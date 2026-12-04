import { useEffect, useMemo, useRef, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent } from 'react';
import type { Job } from '../../lib/data';
import { hhmm, mins, moveTimes } from './route';

/** Der Klick, den der Browser nach dem Loslassen auslöst, darf nichts öffnen (z. B. «Neuer Auftrag» in der Zeitleiste) */
export function eatClick() {
  const eat = (ev: MouseEvent) => { ev.preventDefault(); ev.stopPropagation(); };
  window.addEventListener('click', eat, { capture: true, once: true });
  window.setTimeout(() => window.removeEventListener('click', eat, { capture: true }), 400);
}

// Termine verschieben: mit der Maus ziehen oder auf Handy und Tablet den Finger kurz gedrückt halten und ziehen.
// Ablageziele tragen data-drop und sagen, was sich ändert:
//   data-drop-assignee (Person, '' = nicht zugeteilt), data-drop-date (Tag),
//   data-t0 und data-ppm (Zeitleiste: Minute am linken Rand, Pixel pro Minute → neue Uhrzeit im 15-Minuten-Takt),
//   data-axis="x" für die waagrechte Zeitleiste (sonst senkrecht).

//   Die Terminkarte selbst trägt data-from: die Person, aus deren Zeile sie gezogen wird (bei mehreren Mitarbeitenden).

export interface DropTarget { assignee?: string; date?: string; start?: number; from?: string }

const HOLD_MS = 380;     // so lange gedrückt halten, bis der Termin am Finger hängt
const TOUCH_SLOP = 10;   // bewegt sich der Finger vorher weiter, wird geblättert
const MOUSE_SLOP = 5;
const EDGE = 64;         // Abstand zum Rand, ab dem automatisch geblättert wird

interface State {
  job: Job; el: HTMLElement; pid: number; touch: boolean;
  x0: number; y0: number; x: number; y: number; dx: number; dy: number;
  on: boolean; timer?: number; raf?: number;
  ghost?: HTMLElement; tag?: HTMLElement; ind?: HTMLElement; over?: HTMLElement | null; target?: DropTarget | null;
}

export function useJobDrag(enabled: boolean, onDrop: (job: Job, t: DropTarget) => void, describe: (job: Job, t: DropTarget) => string) {
  const st = useRef<State | null>(null);
  const swallow = useRef(0);
  const fns = useRef({ onDrop, describe });
  fns.current = { onDrop, describe };

  // Alle Abläufe einmal anlegen: Sie lesen nur Refs, so lassen sich die Listener sicher wieder entfernen
  const api = useMemo(() => {
  function cleanup() {
    const s = st.current;
    st.current = null;
    if (!s) return;
    window.clearTimeout(s.timer);
    if (s.raf) cancelAnimationFrame(s.raf);
    s.ghost?.remove(); s.ind?.remove();
    s.over?.classList.remove('over');
    s.el.classList.remove('dragging', 'holding');
    document.body.classList.remove('dragmode');
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', key);
    window.removeEventListener('blur', cancel);
  }

  /** Ablageziel unter dem Finger bzw. Mauszeiger */
  function locate(s: State) {
    const hit = (document.elementFromPoint(s.x, s.y) as HTMLElement | null)?.closest<HTMLElement>('[data-drop]') ?? null;
    if (hit !== s.over) { s.over?.classList.remove('over'); hit?.classList.add('over'); s.over = hit; }
    let t: DropTarget | null = null;
    if (hit) {
      t = s.el.dataset.from !== undefined ? { from: s.el.dataset.from } : {};
      if (hit.dataset.dropAssignee !== undefined) t.assignee = hit.dataset.dropAssignee;
      if (hit.dataset.dropDate) t.date = hit.dataset.dropDate;
      if (hit.dataset.t0 && hit.dataset.ppm) {
        const r = hit.getBoundingClientRect(), ppm = Number(hit.dataset.ppm), t0 = Number(hit.dataset.t0), across = hit.dataset.axis === 'x';
        // Linke Kante (Zeitleiste) bzw. Oberkante (senkrechte Zeitachse) des Termins = neuer Beginn
        t.start = t0 + (across ? s.x - s.dx - r.left : s.y - s.dy - r.top) / ppm;
        const nt = moveTimes(s.job, t.start);
        t.start = mins(nt.start_time);
        const dur = mins(nt.end_time) - t.start;
        s.ind ??= Object.assign(document.createElement('div'), { className: 'dropind' });
        if (!s.ind.isConnected) document.body.appendChild(s.ind);
        Object.assign(s.ind.style, across
          ? { left: r.left + (t.start - t0) * ppm + 'px', width: Math.max(14, dur * ppm) + 'px', top: r.top + 3 + 'px', height: r.height - 6 + 'px' }
          : { left: r.left + 2 + 'px', width: r.width - 4 + 'px', top: r.top + (t.start - t0) * ppm + 'px', height: Math.max(14, dur * ppm) + 'px' });
        s.ind.textContent = `${hhmm(t.start)}–${hhmm(t.start + dur)}`;
      }
    }
    if (!t || t.start === undefined) s.ind?.remove();
    s.target = t;
    if (s.tag) s.tag.textContent = t ? fns.current.describe(s.job, t) : 'Hier nicht ablegen';
    s.ghost?.classList.toggle('nodrop', !t);
  }

  function place(s: State) {
    if (s.ghost) s.ghost.style.transform = `translate(${s.x - s.dx}px, ${s.y - s.dy}px)`;
  }

  /** Am Rand automatisch blättern (Seite und waagrecht scrollbare Pläne) */
  function edgeScroll() {
    const s = st.current;
    if (!s?.on) return;
    let moved = false;
    const v = (d: number) => Math.ceil(((EDGE - d) / EDGE) * 18);
    if (s.y < EDGE) { window.scrollBy(0, -v(s.y)); moved = true; }
    else if (s.y > innerHeight - EDGE) { window.scrollBy(0, v(innerHeight - s.y)); moved = true; }
    const box = (document.elementFromPoint(s.x, s.y) as HTMLElement | null)?.closest<HTMLElement>('.board, .tl-wrap');
    if (box && box.scrollWidth > box.clientWidth) {
      const r = box.getBoundingClientRect();
      if (s.x < r.left + EDGE) { box.scrollLeft -= v(s.x - r.left); moved = true; }
      else if (s.x > r.right - EDGE) { box.scrollLeft += v(r.right - s.x); moved = true; }
    }
    if (moved) locate(s);
    s.raf = requestAnimationFrame(edgeScroll);
  }

  function start(s: State) {
    s.on = true;
    const r = s.el.getBoundingClientRect();
    s.dx = s.x0 - r.left; s.dy = s.y0 - r.top;   // Griffstelle beim Drücken, nicht nach der ersten Bewegung
    const g = s.el.cloneNode(true) as HTMLElement;
    g.removeAttribute('href'); g.removeAttribute('id');
    g.classList.add('dragghost');
    g.setAttribute('aria-hidden', 'true');
    Object.assign(g.style, { width: r.width + 'px', height: Math.min(r.height, 120) + 'px', left: '0', top: '0' });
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
      if (s.touch && far > TOUCH_SLOP) cleanup();         // Finger bewegt: Seite blättern, nicht verschieben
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
      swallow.current = Date.now();       // der Klick nach dem Ablegen öffnet den Auftrag nicht
      eatClick();
      const t = s.target, j = s.job;
      cleanup();
      if (t) fns.current.onDrop(j, t);
    } else cleanup();
  }
  function cancel() {
    if (st.current?.on) swallow.current = Date.now();
    cleanup();
  }
  function key(e: KeyboardEvent) { if (e.key === 'Escape') cancel(); }
  function down(job: Job, e: RPointerEvent<HTMLElement>) {
    if (st.current || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const touch = e.pointerType !== 'mouse';
    const s: State = { job, el: e.currentTarget, pid: e.pointerId, touch, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, dx: 0, dy: 0, on: false };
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

  /** Eigenschaften für eine Terminkarte */
  const bind = (job: Job) => {
    if (!enabled) return {};
    return {
      'data-drag': '',
      draggable: false,
      onDragStart: (e: { preventDefault: () => void }) => e.preventDefault(),
      onPointerDown: (e: RPointerEvent<HTMLElement>) => api.down(job, e),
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
  return { bind };
}
