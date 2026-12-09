// Erinnerungen für die Startseite: MFK, Service, Wartung, Ablauf eigener Dokumente, Fachbewilligungen, überfällige Rechnungen.
// Fehlende Dokumente erscheinen nicht: Hochladen ist freiwillig.
// Jede Person sieht nur, was zu ihren freigegebenen Modulen gehört.
import { useEffect, useState } from 'react';
import { backend } from './backend';
import { DOC_KINDS, type CompanySettings, type Contract, type Customer, type Doc, type ExpenseClaim, type Invoice, type Machine, type Qualification, type Vehicle } from './data';
import { dateCH, daysUntil, localISO } from './format';
import { addDays, deadlineSoon, dueBills, dueVisits, term } from '../modules/vertraege/contract';
import { dunSettings, nextStep } from '../modules/buchhaltung/dunning';
import { current, qualState } from '../modules/biozid/biozid';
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
  const [veh, mach, docs, invs, cs] = await Promise.all([
    canUse(me, 'fahrzeuge') ? safe(backend.list<Vehicle>('vehicles')) : [],
    canUse(me, 'maschinen') ? safe(backend.list<Machine>('machines')) : [],
    canUse(me, 'mitarbeiterbereich') ? safe(backend.list<Doc>('documents', { eq: { profile_id: me.profile.id } })) : [],
    canUse(me, 'buchhaltung') ? safe(backend.list<Invoice>('invoices', { eq: { status: 'versendet' } })) : [],
    canUse(me, 'buchhaltung') ? safe(backend.list<CompanySettings>('company_settings')) : []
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
    for (const k of DOC_KINDS.filter((x) => x.card)) {
      const d = docs.filter((x) => x.kind === k.key).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
      if (d?.valid_until) add('doc' + k.key, `${k.label} läuft ab`, d.valid_until, '/m/mitarbeiterbereich');
    }
  }
  // Fachbewilligungen und Schulungen (0027_biozid.sql): 60 Tage vor dem Ablauf; die eigenen, mit Bearbeitungsrecht die aller (aktiven)
  if (canUse(me, 'biozid')) {
    const day = localISO(new Date());
    const due = current(await safe(backend.list<Qualification>('qualifications'))).filter((q) => qualState(q, day).level >= 2);
    const others = due.some((q) => q.profile_id !== me.profile.id) && me.company ? await backend.listEmployees(me.company.id).catch(() => []) : [];
    for (const q of due) {
      const p = others.find((x) => x.id === q.profile_id);
      if (q.profile_id !== me.profile.id && (!p || !p.active)) continue;
      const lv = qualState(q, day).level === 3 ? 3 : 2;
      out.push({ key: 'q' + q.id, text: `${q.title}${p ? ` (${p.full_name})` : ''} ${lv === 3 ? 'abgelaufen' : 'läuft ab'}`, when: when(q.valid_until!), to: '/m/biozid?ansicht=bewilligungen', level: lv });
    }
  }
  // Spesen (0017_spesen.sql): offene zur Freigabe (wer freigibt), abgelehnte eigene zum Korrigieren
  if (canUse(me, 'spesen')) {
    const cl = await safe(backend.list<ExpenseClaim>('expense_claims', { in: ['status', ['offen', 'abgelehnt']] }));
    const admin = me.profile.role === 'admin';
    const open = canUse(me, 'spesen', true) ? cl.filter((c) => c.status === 'offen' && (c.profile_id !== me.profile.id || admin)) : [];
    if (open.length) out.push({ key: 'spf', text: open.length === 1 ? '1 Spesen-Eintrag freigeben' : `${open.length} Spesen-Einträge freigeben`, when: 'offen', to: '/m/spesen?ansicht=freigeben', level: 2 });
    const back = cl.filter((c) => c.status === 'abgelehnt' && c.profile_id === me.profile.id);
    if (back.length) out.push({ key: 'spa', text: back.length === 1 ? 'Spesen abgelehnt' : `${back.length} Spesen abgelehnt`, when: 'bitte korrigieren', to: '/m/spesen', level: 3 });
  }
  const overdue = invs.filter((i) => i.kind === 'rechnung' && i.due_date && daysUntil(i.due_date) < 0);
  // Serviceverträge: Kündigungsfrist läuft ab, Einsätze einplanen, Abo-Rechnungen erstellen
  if (canUse(me, 'vertraege')) {
    const [cons, custs] = await Promise.all([safe(backend.list<Contract>('contracts')), safe(backend.list<Customer>('customers'))]);
    const day = localISO(new Date()), cname = (id: string) => custs.find((c) => c.id === id)?.name ?? 'Kunde';
    for (const c of cons) {
      const t = term(c, day);
      if (t.deadline && deadlineSoon(t, day, SOON)) add('kf' + c.id, `Kündigungsfrist ${cname(c.customer_id)}: ${c.title}`, t.deadline, '/m/vertraege');
    }
    if (canUse(me, 'vertraege', true) && canUse(me, 'einsatzplanung', true)) {
      const v = cons.flatMap((c) => dueVisits(c, day, addDays(day, 7)));
      if (v.length) out.push({ key: 'vtv', text: v.length === 1 ? '1 Vertragseinsatz einplanen' : `${v.length} Vertragseinsätze einplanen`, when: v.some((x) => x.overdue) ? 'überfällig' : 'in den nächsten 7 Tagen', to: '/m/vertraege?ansicht=einsaetze', level: v.some((x) => x.overdue) ? 3 : 2 });
    }
    if (canUse(me, 'vertraege', true) && canUse(me, 'buchhaltung', true)) {
      const b = cons.flatMap((c) => dueBills(c, day, day));
      if (b.length) out.push({ key: 'vtb', text: b.length === 1 ? '1 Abo-Rechnung erstellen' : `${b.length} Abo-Rechnungen erstellen`, when: 'fällig', to: '/m/vertraege?ansicht=rechnungen', level: 2 });
    }
  }
  // Mahnwesen (0016_mahnwesen.sql): sind Erinnerungen oder Mahnungen fällig, führt der Eintrag direkt zum Mahnlauf
  const dset = dunSettings(cs[0]), today = localISO(new Date());
  const toDun = overdue.filter((i) => nextStep(i, today, dset)).length;
  if (overdue.length) out.push({ key: 'inv', text: overdue.length === 1 ? `Rechnung ${overdue[0].number} überfällig` : `${overdue.length} Rechnungen überfällig`,
    when: (overdue.length === 1 ? `fällig seit ${dateCH(overdue[0].due_date)}` : 'Zahlungseingang prüfen') + (toDun ? ` · ${toDun === 1 && overdue.length === 1 ? 'jetzt mahnen' : `${toDun} jetzt mahnen`}` : ''),
    to: toDun ? '/m/buchhaltung/mahnwesen' : '/m/buchhaltung', level: 3 });
  return out.sort((a, b) => b.level - a.level);
}

export function useReminders(me: Me) {
  const [list, setList] = useState<Reminder[]>([]);
  const id = me.profile.id;
  useEffect(() => { let live = true; void loadReminders(me).then((l) => live && setList(l)); return () => { live = false; }; }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  return list;
}
