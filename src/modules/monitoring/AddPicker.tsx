// Monitoringplan: Auswahlmenü «Hinzufügen» – was beim nächsten Klick in den Plan gesetzt wird:
// eigene Artikel, Fahrzeuge aus der Fahrzeugverwaltung und Maschinen aus der Maschinenverwaltung (0035_plan_objekte.sql)
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../../components/Icon';
import type { ArticleLook } from '../../lib/data';
import { ArtIcon } from './articles';

export interface AddOpt { tool: string; look: ArticleLook; name: string; sub: string; off?: string }
export interface AddGroup { title: string; opts: AddOpt[]; empty: string }

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ');

export function AddPicker({ groups, tool, onPick, onManage }: { groups: AddGroup[]; tool: string; onPick: (tool: string) => void; onManage?: () => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [pos, setPos] = useState<{ left: number; top: number; width: number; maxHeight: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const all = groups.flatMap((g) => g.opts);
  const cur = all.find((o) => o.tool === tool);
  const search = all.length > 7;

  const place = () => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const width = Math.min(340, window.innerWidth - 16);
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    const top = r.bottom + 6;
    setPos({ left, top, width, maxHeight: Math.max(220, window.innerHeight - top - 12) });
  };
  useLayoutEffect(() => { if (open) place(); }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { const t = e.target as Node; if (!menu.current?.contains(t) && !btn.current?.contains(t)) setOpen(false); };
    const re = () => place();
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('resize', re); window.addEventListener('scroll', re, true);
    return () => { document.removeEventListener('pointerdown', outside, true); window.removeEventListener('resize', re); window.removeEventListener('scroll', re, true); };
  }, [open]);
  // Beim Öffnen: Suchfeld bzw. gewählten oder ersten Eintrag fokussieren
  useEffect(() => {
    if (!open || !pos) return;
    const m = menu.current; if (!m) return;
    const first = (search ? m.querySelector('input') : null) ?? m.querySelector<HTMLElement>('[role=option][aria-selected=true]:not([aria-disabled=true])') ?? m.querySelector<HTMLElement>('[role=option]:not([aria-disabled=true])');
    (first as HTMLElement | null)?.focus();
  }, [open, pos, search]);
  useEffect(() => { if (!open) setQ(''); }, [open]);

  function close(focus = true) { setOpen(false); if (focus) btn.current?.focus(); }
  function key(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key === 'Tab') { close(false); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const list = [...(menu.current?.querySelectorAll<HTMLElement>('[role=option]:not([aria-disabled=true])') ?? [])];
    if (!list.length) return;
    const i = list.indexOf(document.activeElement as HTMLElement);
    const n = e.key === 'ArrowDown' ? (i + 1) % list.length : i <= 0 ? list.length - 1 : i - 1;
    list[n].focus();
  }

  const nq = norm(q.trim());
  const match = (o: AddOpt) => !nq || norm(`${o.name} ${o.sub}`).includes(nq);
  const shown = groups.map((g) => ({ ...g, list: g.opts.filter(match) }));
  const none = !!nq && shown.every((g) => !g.list.length);

  return (
    <>
      <button ref={btn} type="button" id="mon-add" className={'tool addbtn' + (cur ? ' on' : '')} aria-haspopup="listbox" aria-expanded={open}
        onClick={() => setOpen((o) => !o)} onKeyDown={(e) => { if (e.key === 'ArrowDown' && !open) { e.preventDefault(); setOpen(true); } }}
        title="Wählen, was Sie im Plan setzen möchten: Artikel, Fahrzeuge oder Maschinen">
        {cur ? <ArtIcon a={cur.look} /> : <Icon name="plus" size={18} />}
        <span className="addlbl">{cur ? cur.name : 'Hinzufügen'}</span>
        <Icon d="M6 9l6 6 6-6" size={16} />
      </button>
      {open && pos && createPortal(
        <div ref={menu} className="addmenu" role="listbox" aria-label="Im Plan setzen" style={pos} onKeyDown={key}>
          {search && <div className="addq"><Icon name="search" size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Suchen …" aria-label="Artikel, Fahrzeuge und Maschinen suchen" /></div>}
          {shown.map((g) => (!g.list.length && nq) ? null : (
            <div key={g.title} className="addgrp" role="group" aria-label={g.title}>
              <div className="addh">{g.title}</div>
              {g.list.map((o) => (
                <button key={o.tool} type="button" role="option" aria-selected={o.tool === tool} aria-disabled={o.off ? true : undefined}
                  className={'addopt' + (o.tool === tool ? ' on' : '') + (o.off ? ' off' : '')}
                  onClick={() => { if (o.off) return; onPick(o.tool); close(false); }}>
                  <ArtIcon a={o.look} size={22} />
                  <span className="addtx"><b>{o.name}</b>{(o.off ?? o.sub) && <small>{o.off ?? o.sub}</small>}</span>
                  {o.tool === tool && <Icon name="check" size={16} />}
                </button>
              ))}
              {!g.list.length && <p className="addempty">{g.empty}</p>}
            </div>
          ))}
          {none && <p className="addempty">Nichts gefunden.</p>}
          {onManage && <button type="button" className="addfoot" onClick={() => { close(false); onManage(); }}><Icon name="plus" size={16} />Artikel anlegen oder ändern</button>}
        </div>,
        document.body
      )}
    </>
  );
}
