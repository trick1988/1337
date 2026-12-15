// Objekt zuerst wählen: Auswahl (eigene Aufträge von heute, Objekte mit Einsatzorten, «Alle Objekte») und Leiste mit dem gewählten Objekt.
// Genutzt von Kontrollrundgängen und Wachbuch; die Wahl gilt für beide (siehe objekt.ts).
import { useCallback, useState } from 'react';
import { useMe } from '../auth/AuthContext';
import { Icon } from '../components/Icon';
import { SearchBox } from '../components/kit';
import type { Customer, Job, Site } from '../lib/data';
import { objectKey, readChoice, searchObjects, writeChoice, type ObjectChoice, type WorkObject } from './objekt';

export const BUILDING = 'M4 21V6l8-3 8 3v15M2.5 21h19M9.5 21v-4.5h5V21M8 8.5h2M14 8.5h2M8 12.5h2M14 12.5h2';

/** Gewähltes Objekt dieser Person (im Browser gespeichert) */
export function useWorkObject(): [ObjectChoice, (v: Omit<WorkObject, 'at'> | 'alle' | null) => void] {
  const me = useMe();
  const key = objectKey(me.profile.id);
  const read = () => { try { return readChoice(localStorage.getItem(key), Date.now()); } catch { return null; } };
  const [v, setV] = useState<ObjectChoice>(read);
  const set = useCallback((n: Omit<WorkObject, 'at'> | 'alle' | null) => {
    try { if (n === null) localStorage.removeItem(key); else localStorage.setItem(key, writeChoice(n, Date.now())); } catch { /* ohne Speicher: nur für diese Seite */ }
    setV(n === null ? null : n === 'alle' ? 'alle' : { ...n, at: Date.now() });
  }, [key]);
  return [v, set];
}

const place = (x: { street?: string | null; zip?: string | null; city?: string | null }) => [x.street, [x.zip, x.city].filter(Boolean).join(' ')].filter(Boolean).join(', ');

/** Auswahl: zuerst die eigenen Aufträge von heute, dann alle Objekte (mit Einsatzorten), am Schluss «Alle Objekte anzeigen» */
export function ObjectChooser({ title, hint, customers, names = customers, sites, jobs, empty, onPick, onAll }: {
  /** customers: zur Wahl angeboten; names: alle Kunden für die Bezeichnung der Aufträge */
  title: string; hint: string; customers: Customer[]; names?: Customer[]; sites: Site[]; jobs: Job[]; empty: string;
  onPick: (o: Omit<WorkObject, 'at'>) => void; onAll: () => void;
}) {
  const [q, setQ] = useState('');
  const shown = searchObjects(customers, sites, q);
  const cname = (id: string | null) => names.find((c) => c.id === id)?.name ?? '';
  const sname = (id: string | null) => sites.find((s) => s.id === id)?.name ?? '';
  return (
    <section className="card objpick" aria-labelledby="objpick-h">
      <h2 id="objpick-h"><Icon d={BUILDING} size={20} />{title}</h2>
      <p className="muted small">{hint}</p>
      {jobs.length > 0 && (
        <div className="objsec">
          <h3>Ihre Aufträge heute</h3>
          <ul className="objlist">
            {jobs.map((j) => (
              <li key={j.id}>
                <button className="objbtn" onClick={() => onPick({ c: j.customer_id!, s: j.site_id ?? '', job: j.id })}>
                  <b>{j.start_time.slice(0, 5)}–{j.end_time.slice(0, 5)} · {j.title}</b>
                  <span className="muted small">{[cname(j.customer_id), sname(j.site_id)].filter(Boolean).join(' · ')}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="objsec">
        <h3>{jobs.length ? 'Oder Objekt / Liegenschaft wählen' : 'Objekt / Liegenschaft wählen'}</h3>
        {customers.length > 6 && <SearchBox id="obj-q" value={q} onChange={setQ} placeholder="Name, Adresse, Einsatzort" />}
        {!customers.length && <p className="muted">{empty}</p>}
        {customers.length > 0 && !shown.length && <p className="muted">Kein Objekt gefunden.</p>}
        <ul className="objlist">
          {shown.map((c) => {
            const own = sites.filter((s) => s.customer_id === c.id);
            return (
              <li key={c.id}>
                <button className="objbtn" onClick={() => onPick({ c: c.id, s: '', job: null })}>
                  <b>{c.name}</b>
                  <span className="muted small">{own.length > 1 ? `Ganzes Objekt · ${own.length} Einsatzorte` : place(own[0] ?? c) || 'Ganzes Objekt'}</span>
                </button>
                {own.length > 1 && (
                  <div className="objsites" aria-label={`Einsatzorte ${c.name}`}>
                    {own.map((s) => <button key={s.id} className="btn sm" onClick={() => onPick({ c: c.id, s: s.id, job: null })}>{s.name}</button>)}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      <p className="objall"><button className="linkbtn" onClick={onAll}>Alle Objekte anzeigen</button></p>
    </section>
  );
}

/** Leiste über dem Modul: gewähltes Objekt (oder «Alle Objekte») mit «Objekt wechseln» */
export function ObjectBar({ label, onChange }: { label: string; onChange: () => void }) {
  return (
    <div className="objbar">
      <Icon d={BUILDING} size={20} />
      <span className="objbar-t"><span className="muted small">Objekt</span><b>{label}</b></span>
      <button className="btn sm" onClick={onChange}>Objekt wechseln</button>
    </div>
  );
}
