// Erinnerungen für die Startseite: MFK, Service, Wartung, eigene Dokumente, überfällige Rechnungen.
// Jede Person sieht nur, was zu ihren freigegebenen Modulen gehört.
import { useEffect, useState } from 'react';
import { backend } from './backend';
import { DOC_KINDS, type Doc, type Invoice, type Machine, type Vehicle } from './data';
import { dateCH, daysUntil } from './format';
import { canUse } from './modules';
import type { Me } from './types';

export interface Reminder { key: string; text: string; when: string; to: string; level: 2 | 3 }
const SOON = 30;
const when = (iso: string) => { const d = daysUntil(iso); return d < 0 ? `seit ${-d} ${-d === 1 ? 'Tag' : 'Tagen'}` : d === 0 ? 'heute' : `in ${d} ${d === 1 ? 'Tag' : 'Tagen'}`; };
const lvl = (iso: string | null): 0 | 2 | 3 => { if (!iso) return 0; const d = daysUntil(iso); return d <= 0 ? 3 : d <= SOON ? 2 : 0; };
const safe = <T,>(p: Promise<T[]>) => p.catch(() => [] as T[]);

export async function loadReminders(me: Me): Promise<Reminder[]> {
  const out: Reminder[] = [];
  const add = (key: string, text: string, iso: string, to: string) => { const l = lvl(iso); if (l) out.push({ key, text, when: when(iso), to, level: l }); };
  const [veh, mach, docs, invs] = await Promise.all([
    canUse(me, 'fahrzeuge') ? safe(backend.list<Vehicle>('vehicles')) : [],
    canUse(me, 'maschinen') ? safe(backend.list<Machine>('machines')) : [],
    canUse(me, 'mitarbeiterbereich') ? safe(backend.list<Doc>('documents', { eq: { profile_id: me.profile.id } })) : [],
    canUse(me, 'buchhaltung') ? safe(backend.list<Invoice>('invoices', { eq: { status: 'versendet' } })) : []
  ]);
  // Fahrzeuge: alle, die man bearbeiten darf; sonst nur das eigene
  const vEdit = canUse(me, 'fahrzeuge', true);
  for (const v of veh.filter((x) => vEdit || x.driver_id === me.profile.id)) {
    if (v.mfk_date) add('mfk' + v.id, `MFK ${v.plate}`, v.mfk_date, `/m/fahrzeuge/${v.id}`);
    if (v.service_date) add('svc' + v.id, `Service ${v.plate}`, v.service_date, `/m/fahrzeuge/${v.id}`);
  }
  const mEdit = canUse(me, 'maschinen', true);
  for (const m of mach.filter((x) => mEdit || x.assignee_id === me.profile.id)) if (m.service_date) add('m' + m.id, `Wartung ${m.name}`, m.service_date, `/m/maschinen/${m.id}`);
  if (canUse(me, 'mitarbeiterbereich')) {
    for (const k of DOC_KINDS.filter((x) => x.required)) {
      const d = docs.filter((x) => x.kind === k.key).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
      if (!d) out.push({ key: 'doc' + k.key, text: `${k.label} fehlt`, when: 'bitte hochladen', to: '/m/mitarbeiterbereich', level: 2 });
      else if (d.valid_until) add('doc' + k.key, `${k.label} läuft ab`, d.valid_until, '/m/mitarbeiterbereich');
    }
  }
  const overdue = invs.filter((i) => i.kind === 'rechnung' && i.due_date && daysUntil(i.due_date) < 0);
  if (overdue.length) out.push({ key: 'inv', text: overdue.length === 1 ? `Rechnung ${overdue[0].number} überfällig` : `${overdue.length} Rechnungen überfällig`, when: overdue.length === 1 ? `fällig seit ${dateCH(overdue[0].due_date)}` : 'Zahlungseingang prüfen', to: '/m/buchhaltung', level: 3 });
  return out.sort((a, b) => b.level - a.level);
}

export function useReminders(me: Me) {
  const [list, setList] = useState<Reminder[]>([]);
  const id = me.profile.id;
  useEffect(() => { let live = true; void loadReminders(me).then((l) => live && setList(l)); return () => { live = false; }; }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  return list;
}
