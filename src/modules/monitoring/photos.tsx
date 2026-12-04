// Fotos pro Falle: mehrere pro Kontrolle, nach Aufnahmedatum gruppiert (Verlauf). Tabelle plan_item_photos (0007).
import { useEffect, useMemo, useState } from 'react';
import { FileButton, useConfirm } from '../../components/kit';
import { Icon } from '../../components/Icon';
import { Modal, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { PlanItem, PlanPhoto } from '../../lib/data';
import { preparePhoto } from '../../lib/files';
import { dateCH, localISO } from '../../lib/format';
import { useFileUrl } from '../../lib/hooks';

/** Fotos neueste zuerst, gruppiert nach Datum */
export function byDate(photos: PlanPhoto[]) {
  const sorted = [...photos].sort((a, b) => b.taken_on.localeCompare(a.taken_on) || a.created_at.localeCompare(b.created_at));
  const groups: { date: string; list: PlanPhoto[] }[] = [];
  for (const p of sorted) { const g = groups[groups.length - 1]; if (g?.date === p.taken_on) g.list.push(p); else groups.push({ date: p.taken_on, list: [p] }); }
  return groups;
}

function Thumb({ p, onOpen, label }: { p: PlanPhoto; onOpen: () => void; label: string }) {
  const url = useFileUrl(p.file_path);
  return <button type="button" className="phthumb" onClick={onOpen} aria-label={label}>{url ? <img src={url} alt="" loading="lazy" /> : <span className="spin" />}</button>;
}

/** Bereich «Fotos» im Feld rechts neben dem Plan */
export function PhotoSection({ item, photos, edit, onAdd, onChange, onRemove }: {
  item: PlanItem; photos: PlanPhoto[]; edit: boolean;
  onAdd: (p: PlanPhoto) => void; onChange: (p: PlanPhoto) => void; onRemove: (id: string) => void;
}) {
  const [date, setDate] = useState(() => localISO(new Date()));
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const groups = useMemo(() => byDate(photos), [photos]);
  const flat = useMemo(() => groups.flatMap((g) => g.list), [groups]);
  const max = localISO(new Date());

  async function add(files: File[]) {
    const day = date && date <= max ? date : max;
    let n = 0;
    for (const [i, f] of files.entries()) {
      setBusy(files.length > 1 ? `Foto ${i + 1} von ${files.length} wird hochgeladen …` : 'Foto wird hochgeladen …');
      let path: string | null = null;
      try {
        const img = await preparePhoto(f);
        path = await backend.upload(img.blob, `${item.code}-${day}.jpg`);
        onAdd(await backend.insert<PlanPhoto>('plan_item_photos', { item_id: item.id, file_path: path, taken_on: day }));
        n++;
      } catch (e) {
        if (path) await backend.removeFile(path).catch(() => undefined);
        toast((e as Error).message, true);
      }
    }
    setBusy(null);
    if (n) toast(n === 1 ? `Foto vom ${dateCH(day)} gespeichert.` : `${n} Fotos vom ${dateCH(day)} gespeichert.`);
  }

  return (
    <div className="photos">
      <div className="row between"><span className="muted small">Fotos{photos.length ? ` (${photos.length})` : ''}</span></div>
      {edit && (
        <div className="phadd">
          <div className="fl"><label htmlFor="ph-d">Aufnahmedatum</label><input id="ph-d" type="date" value={date} max={max} onChange={(e) => setDate(e.target.value)} /></div>
          <FileButton accept="image/*" multiple onFiles={(fs) => void add(fs)} disabled={!!busy} className="btn sm">
            <Icon d="M4 8h3l2-3h6l2 3h3v11H4zM12 17a4 4 0 100-8 4 4 0 000 8z" size={16} />{busy ?? 'Fotos hinzufügen'}
          </FileButton>
        </div>
      )}
      {!photos.length && <p className="muted small">{edit ? 'Noch keine Fotos. Mehrere Fotos auf einmal sind möglich; sie werden unter dem gewählten Datum abgelegt.' : 'Noch keine Fotos.'}</p>}
      {groups.map((g) => (
        <div key={g.date} className="phgroup">
          <span className="phdate">{dateCH(g.date)} · {g.list.length} Foto{g.list.length > 1 ? 's' : ''}</span>
          <div className="phgrid">{g.list.map((p) => <Thumb key={p.id} p={p} label={`Foto vom ${dateCH(p.taken_on)} öffnen`} onOpen={() => setOpen(p.id)} />)}</div>
        </div>
      ))}
      {open && <Viewer list={flat} id={open} setId={setOpen} edit={edit} code={item.code} onChange={onChange} onRemove={(id) => { onRemove(id); }} />}
    </div>
  );
}

/** Grossansicht mit Blättern, Datum ändern, Bemerkung und Löschen */
function Viewer({ list, id, setId, edit, code, onChange, onRemove }: { list: PlanPhoto[]; id: string; setId: (id: string | null) => void; edit: boolean; code: string; onChange: (p: PlanPhoto) => void; onRemove: (id: string) => void }) {
  const i = Math.max(0, list.findIndex((p) => p.id === id));
  const p = list[i];
  const url = useFileUrl(p?.file_path);
  const { confirm, dialog } = useConfirm();
  const [note, setNote] = useState(p?.note ?? '');
  useEffect(() => { setNote(p?.note ?? ''); }, [p?.id, p?.note]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'ArrowLeft' && i > 0) setId(list[i - 1].id); if (e.key === 'ArrowRight' && i < list.length - 1) setId(list[i + 1].id); };
    document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k);
  }, [i, list, setId]);
  if (!p) return null;
  async function patch(x: Partial<PlanPhoto>) {
    try { await backend.update('plan_item_photos', p.id, x); onChange({ ...p, ...x }); }
    catch (e) { toast((e as Error).message, true); }
  }
  async function del() {
    if (!(await confirm(`Foto vom ${dateCH(p.taken_on)} löschen?`, 'Löschen'))) return;
    try {
      await backend.remove('plan_item_photos', p.id);
      await backend.removeFile(p.file_path).catch(() => undefined);
      onRemove(p.id);
      const next = list[i + 1] ?? list[i - 1];
      setId(next ? next.id : null);
      toast('Foto gelöscht.');
    } catch (e) { toast((e as Error).message, true); }
  }
  return (
    <Modal title={`${code} · Foto ${i + 1} von ${list.length}`} onClose={() => setId(null)} wide
      footer={<>
        <button className="btn" onClick={() => setId(list[i - 1].id)} disabled={i === 0} aria-label="Vorheriges Foto"><Icon d="M15 5l-7 7 7 7" size={18} /></button>
        <button className="btn" onClick={() => setId(list[i + 1].id)} disabled={i >= list.length - 1} aria-label="Nächstes Foto"><Icon d="M9 5l7 7-7 7" size={18} /></button>
        <span className="sp" />
        {edit && <button className="btn danger" onClick={() => void del()}>Löschen</button>}
        <button className="btn pri" onClick={() => setId(null)}>Schliessen</button>
      </>}>
      <div className="phview">{url ? <img src={url} alt={`${code}, Foto vom ${dateCH(p.taken_on)}`} /> : <span className="spin" />}</div>
      <div className="row2">
        <div className="fl"><label htmlFor="pv-d">Aufnahmedatum</label>
          {edit ? <input id="pv-d" type="date" value={p.taken_on} max={localISO(new Date())} onChange={(e) => e.target.value && void patch({ taken_on: e.target.value })} /> : <b id="pv-d">{dateCH(p.taken_on)}</b>}</div>
        <div className="fl"><label htmlFor="pv-n">Bemerkung zum Foto</label>
          <input id="pv-n" value={note} disabled={!edit} maxLength={500} placeholder="z. B. Frassspuren am Köder" onChange={(e) => setNote(e.target.value)} onBlur={() => note.trim() !== (p.note ?? '') && void patch({ note: note.trim() || null })} /></div>
      </div>
      {dialog}
    </Modal>
  );
}
