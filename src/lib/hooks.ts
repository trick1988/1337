import { useCallback, useEffect, useMemo, useState } from 'react';
import { backend } from './backend';
import type { Query, Table } from './data';
import type { Employee } from './types';
import { useMe } from '../auth/AuthContext';

/** Lädt Datensätze einer Tabelle. reload() nach Änderungen aufrufen. */
export function useRows<T>(table: Table, q: Query = {}, enabled = true) {
  const [rows, setRows] = useState<T[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const key = JSON.stringify(q);
  const reload = useCallback(async () => {
    if (!enabled) { setRows([]); return; }
    try { setRows(await backend.list<T>(table, JSON.parse(key) as Query)); setErr(null); }
    catch (e) { setErr((e as Error).message); }
  }, [table, key, enabled]);
  useEffect(() => { void reload(); }, [reload]);
  return { rows, err, reload, setRows };
}

let peopleCache: { company: string; list: Employee[]; at: number } | null = null;
/** Mitarbeitende der eigenen Firma (für Zuteilung, Chat, Fahrer …) */
export function usePeople() {
  const me = useMe();
  const cid = me.company?.id ?? '';
  const [list, setList] = useState<Employee[]>(peopleCache?.company === cid ? peopleCache.list : []);
  useEffect(() => {
    if (!cid) return;
    if (peopleCache?.company === cid && Date.now() - peopleCache.at < 60e3) { setList(peopleCache.list); return; }
    backend.listEmployees(cid).then((l) => { peopleCache = { company: cid, list: l, at: Date.now() }; setList(l); }).catch(() => setList([]));
  }, [cid]);
  const byId = useMemo(() => new Map(list.map((p) => [p.id, p])), [list]);
  const name = useCallback((id: string | null | undefined) => (id ? byId.get(id)?.full_name ?? 'Unbekannt' : '–'), [byId]);
  return { people: list, active: list.filter((p) => p.active), byId, name };
}

/** Signierte/gespeicherte Datei-URL laden */
export function useFileUrl(path: string | null | undefined) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setUrl(null);
    if (path) backend.fileUrl(path).then((u) => live && setUrl(u)).catch(() => live && setUrl(null));
    return () => { live = false; };
  }, [path]);
  return url;
}

/** true auf schmalen Bildschirmen (Handy) */
export function useNarrow(px = 900) {
  const q = `(max-width: ${px}px)`;
  const [n, setN] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(q).matches);
  useEffect(() => {
    const m = matchMedia(q), f = () => setN(m.matches);
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, [q]);
  return n;
}
