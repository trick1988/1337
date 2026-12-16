import { useEffect, useMemo, useRef, useState } from 'react';
import { useMe } from '../../auth/AuthContext';
import { ErrorBox, Modal } from '../../components/ui';
import { Icon } from '../../components/Icon';
import { backend } from '../../lib/backend';
import { BILL_MODES, crewOf, onJob, type BillMode, type CompanySettings, type Customer, type Job, type Machine, type Site } from '../../lib/data';
import { useRows } from '../../lib/hooks';
import { canPerson, canUse, seesAll } from '../../lib/modules';
import type { Employee } from '../../lib/types';
import { CustomerFields, DupHint, SiteFields, blankCustomer, blankSite, customerRow, findExisting, siteRow, type CustomerDraft, type SiteDraft } from '../kunden/dialogs';
import { CUSTOMER_KIND, clean, dayLabel, norm, sameAddress, similarCustomers, toMin, today } from '../shared';
import { addr } from '../../components/kit';
import { LAST_QUARTER, QUARTERS, hhmm, isQuarter, snap15 } from './route';
import { useAbsent } from '../personal/Abwesenheiten';
import { absentOn, absentPhrase } from '../personal/absences';

export interface JobDraft {
  customer_id?: string; assignee_id?: string; date?: string; start_time?: string;
  /** z. B. aus einer Anfrage: Einsatzort, Arbeit, Bemerkung, Kontakt vor Ort, Abrechnung */
  site_id?: string; title?: string; notes?: string; contact_name?: string; contact_phone?: string; contact_email?: string; billing?: 'rechnung' | 'ohne';
  /** Wartungsauftrag für eine Anlage beim Kunden (0045_anlagen.sql) */
  machine_id?: string;
}
const OWN = '__own', NEW = '__new';

/**
 * Neuer Auftrag / Auftrag bearbeiten.
 * Rechnungsnehmer suchen oder direkt neu erfassen (wird beim Speichern als Kunde abgelegt, ohne Doppel),
 * Einsatzort wählen oder neu anlegen, Abrechnung mit oder ohne Rechnung.
 */
export function JobDialog({ initial, draft, customers, sites, people, jobs, onClose, onSaved, onData }: {
  initial?: Job; draft?: JobDraft; customers: Customer[]; sites: Site[]; people: Employee[]; jobs: Job[];
  onClose: () => void; onSaved: (j: Job, note?: string) => void; onData: () => void;
}) {
  const me = useMe();
  // Einteilen: alle (Admin, «Alle») oder nur die Personen, deren Einsätze man sehen darf; bisher Eingeteilte bleiben wählbar
  const pickable = useMemo(() => {
    const all = seesAll(me, 'einsatzplanung');
    const crew0 = initial ? crewOf(initial) : [];
    return people.filter((p) => p.active && (all || crew0.includes(p.id) || canPerson(me, 'einsatzplanung', p.id)));
  }, [me, people, initial]);
  const settings = useRows<CompanySettings>('company_settings');
  const [f, setF] = useState(() => ({
    title: initial?.title ?? draft?.title ?? '', contact_name: initial?.contact_name ?? draft?.contact_name ?? '', contact_email: initial?.contact_email ?? draft?.contact_email ?? '', contact_phone: initial?.contact_phone ?? draft?.contact_phone ?? '',
    assignee_id: initial?.assignee_id ?? draft?.assignee_id ?? '', date: initial?.date ?? draft?.date ?? today(),
    start_time: initial?.start_time ?? draft?.start_time ?? '08:00', end_time: initial?.end_time ?? '', notes: initial?.notes ?? draft?.notes ?? ''
  }));
  const [custId, setCustId] = useState(initial?.customer_id ?? draft?.customer_id ?? '');
  const [newC, setNewC] = useState<CustomerDraft | null>(null);
  const [q, setQ] = useState('');
  const [siteSel, setSiteSel] = useState(initial?.site_id ?? draft?.site_id ?? '');
  const [newS, setNewS] = useState<SiteDraft>(blankSite());
  const [billing, setBilling] = useState<'' | 'rechnung' | 'ohne'>(initial?.billing ?? draft?.billing ?? '');
  // Abrechnung: leer = Standard der Firma (Pauschalbetrag oder Stundensatz), beim Abschliessen umschaltbar
  const [mode, setMode] = useState<'' | BillMode>(initial?.bill_mode ?? '');
  // Weitere Mitarbeitende (z. B. Arbeiten zu zweit)
  const [team, setTeam] = useState<string[]>(initial?.team_ids ?? []);
  const [force, setForce] = useState(false);
  // Anlage beim Kunden (Wartungsauftrag): wählbar mit der Maschinenverwaltung; bleibt sonst unverändert
  const seeMachines = canUse(me, 'maschinen');
  const machines = useRows<Machine>('machines', { order: ['name', 'asc'] }, seeMachines);
  const [machineId, setMachineId] = useState(initial?.machine_id ?? draft?.machine_id ?? '');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const qRef = useRef<HTMLInputElement>(null);

  const cust = customers.find((c) => c.id === custId);
  const kind = newC?.kind ?? cust?.kind ?? 'firma';
  const custSites = useMemo(() => sites.filter((s) => s.customer_id === custId).sort((a, b) => a.name.localeCompare(b.name)), [sites, custId]);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((o) => ({ ...o, [k]: e.target.value }));
  const defBilling = settings.rows?.[0]?.report_invoice === false ? 'ohne' : 'rechnung';
  const bill = billing || defBilling;
  const billMode: BillMode = mode || settings.rows?.[0]?.bill_mode || 'pauschal';

  // Treffer beim Suchen (Name, Ort, Ansprechperson)
  const matches = useMemo(() => {
    const n = norm(q);
    if (!n) return [];
    return customers.filter((c) => norm(`${c.name} ${c.city ?? ''} ${c.contact ?? ''} ${c.street ?? ''}`).includes(n)).slice(0, 6);
  }, [q, customers]);
  const similar = useMemo(() => (newC && newC.name.trim().length >= 3 && !force ? similarCustomers(customers, newC) : []), [newC, customers, force]);

  // Kontaktperson vor Ort aus dem Einsatzort übernehmen
  function chooseSite(v: string, c = cust, draftC = newC) {
    setSiteSel(v);
    const s = sites.find((x) => x.id === v);
    if (s) setF((o) => ({ ...o, contact_name: s.contact_name ?? '', contact_phone: s.contact_phone ?? '', contact_email: s.contact_email ?? '' }));
    else if (v === OWN) {
      const src = draftC ?? c;
      if (src) setF((o) => ({ ...o, contact_name: src.kind === 'privat' ? src.name : src.contact ?? '', contact_phone: src.phone ?? '', contact_email: src.email ?? '' }));
    } else if (v === NEW) setF((o) => ({ ...o, contact_name: '', contact_phone: '', contact_email: '' }));
  }
  /** Anlage passt nur zu ihrem Kunden; eine nicht sichtbare bleibt nur beim bisherigen Kunden */
  function keepMachine(cid: string | null) {
    setMachineId((mid) => {
      if (!mid) return '';
      const m = machines.rows?.find((x) => x.id === mid);
      if (m) return !m.customer_id || m.customer_id === cid ? mid : '';
      return cid && cid === (initial?.customer_id ?? draft?.customer_id) ? mid : '';
    });
  }
  function pickCustomer(c: Customer) {
    setCustId(c.id); setNewC(null); setQ(''); setForce(false); keepMachine(c.id);
    const list = sites.filter((s) => s.customer_id === c.id);
    chooseSite(list.length === 1 ? list[0].id : list.length ? '' : c.kind === 'liegenschaft' ? NEW : OWN, c, null);
  }
  function startNew(name: string) {
    const d = blankCustomer(name.trim(), 'firma');
    setNewC(d); setCustId(''); setQ(''); setForce(false); keepMachine(null); chooseSite(OWN, undefined, d);
  }
  // Kundenart gewechselt: Liegenschaftskunden haben immer eine eigene Liegenschaft als Einsatzort
  useEffect(() => { if (newC?.kind === 'liegenschaft' && siteSel === OWN) setSiteSel(NEW); }, [newC?.kind]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ende: standardmässig 1 Stunde nach Beginn. Immer im 15-Minuten-Takt (…:00, :15, :30, :45).
  const end = f.end_time || hhmm(Math.min(LAST_QUARTER, toMin(f.start_time) + 60));
  /** Beginn geändert: Dauer bleibt gleich */
  function setStart(v: string) {
    setF((o) => {
      if (!o.end_time) return { ...o, start_time: v };
      const dur = Math.max(15, toMin(o.end_time) - toMin(o.start_time));
      return { ...o, start_time: v, end_time: hhmm(Math.min(LAST_QUARTER, toMin(v) + dur)) };
    });
  }
  // Zeiten aus älteren Aufträgen, die nicht auf der Viertelstunde liegen, bleiben wählbar, bis sie geändert werden
  const opts = (v: string, list: string[]) => (list.includes(v) || !v ? list : [...list, v].sort());
  const startOpts = opts(f.start_time, QUARTERS.filter((t) => toMin(t) < LAST_QUARTER));
  const endOpts = opts(end, QUARTERS.filter((t) => toMin(t) > toMin(f.start_time)));
  const crew = [...(f.assignee_id ? [f.assignee_id] : []), ...team.filter((x) => x !== f.assignee_id)];
  const plants = (machines.rows ?? []).filter((m) => m.customer_id && m.customer_id === custId);
  const curMachine = (machines.rows ?? []).find((m) => m.id === machineId);
  // Abwesenheiten (Ferien, Krankheit …): nur «abwesend», den Grund sieht nur, wer die Person plant
  const absent = useAbsent(f.date, f.date, !!f.date && crew.length > 0);
  const toggle = (id: string) => setTeam((o) => (o.includes(id) ? o.filter((x) => x !== id) : [...o, id]));
  // Überschneidungen für alle eingeteilten Personen
  const clash = crew.flatMap((p) => jobs.filter((j) => j.id !== initial?.id && onJob(j, p) && j.date === f.date && j.status !== 'abgesagt'
    && toMin(j.start_time) < toMin(end) && toMin(f.start_time) < toMin(j.end_time)).slice(0, 1).map((j) => ({ p, j })));

  async function save() {
    setErr(null);
    if (toMin(end) <= toMin(f.start_time)) { setErr('Das Ende muss nach dem Beginn liegen.'); return; }
    if (!isQuarter(f.start_time) || !isQuarter(end)) { setErr(`Bitte Zeiten im 15-Minuten-Takt wählen, z. B. ${hhmm(snap15(toMin(f.start_time)))}.`); return; }
    if (newC && !newC.name.trim()) { setErr('Bitte den Namen des neuen Kunden eingeben.'); return; }
    if (newC && similar.length && !force) { setErr('Bitte oben wählen: bestehenden Kunden verwenden oder trotzdem neu anlegen.'); return; }
    if (siteSel === NEW && !newS.street.trim()) { setErr('Bitte die Strasse des Einsatzorts eingeben.'); return; }
    setBusy(true);
    try {
      // 1. Kunde: bestehend, oder neu in die Kundendatenbank (nie doppelt)
      let c: Customer | undefined = cust;
      let note = '';
      if (newC) {
        const found = await findExisting(newC);
        if (found.exact) { c = found.exact; note = `«${c.name}» gab es schon, der bestehende Kunde wird verwendet.`; }
        else { c = await backend.insert<Customer>('customers', customerRow(newC)); note = `${CUSTOMER_KIND[c.kind]} «${c.name}» in der Kundendatenbank gespeichert.`; }
      }
      // 2. Einsatzort: bestehend, Kundenadresse oder neu (gleiche Adresse wird wiederverwendet)
      let siteId: string | null = siteSel && siteSel !== OWN && siteSel !== NEW ? siteSel : null;
      if (c && (siteSel === OWN || siteSel === NEW)) {
        const src: SiteDraft = siteSel === OWN
          ? { ...blankSite(), name: c.kind === 'privat' ? 'Wohnadresse' : 'Hauptadresse', street: c.street ?? '', zip: c.zip ?? '', city: c.city ?? '', contact_name: f.contact_name, contact_phone: f.contact_phone, contact_email: f.contact_email }
          : { ...newS, contact_name: f.contact_name, contact_phone: f.contact_phone, contact_email: f.contact_email };
        if (src.street.trim()) {
          const exist = (await backend.list<Site>('sites', { eq: { customer_id: c.id } })).find((s) => sameAddress(s, src));
          siteId = exist?.id ?? (await backend.insert<Site>('sites', { ...siteRow(src), customer_id: c.id })).id;
        }
      }
      if (newC || siteSel === OWN || siteSel === NEW) onData();
      // 3. Auftrag
      const row = { ...clean({ ...f, end_time: end, customer_id: c?.id ?? null, site_id: siteId, assignee_id: crew[0] ?? null, billing: bill }), bill_mode: bill === 'rechnung' ? mode || null : null, team_ids: crew.slice(1), machine_id: machineId || null };
      if (initial) { await backend.update('jobs', initial.id, row); onSaved({ ...initial, ...row } as Job, note); }
      else onSaved(await backend.insert<Job>('jobs', row), note);
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }

  return (
    <Modal title={initial ? 'Auftrag bearbeiten' : 'Neuer Auftrag'} onClose={onClose} wide
      footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="job" disabled={busy}>{initial ? 'Speichern' : 'Auftrag erfassen'}</button></>}>
      <form id="job" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }} autoComplete="off">
        <div className="fl"><label htmlFor="j-t">Arbeit / Auftrag *</label><input id="j-t" required value={f.title} onChange={set('title')} placeholder="z. B. Monitoring-Kontrolle, Wespennest entfernen" list="j-tl" />
          <datalist id="j-tl">{['Monitoring-Kontrolle Köderboxen', 'Erstinspektion', 'Nachkontrolle', 'Wespennest entfernen', 'Mäusebekämpfung', 'Rattenbekämpfung', 'Schabenbekämpfung', 'Taubenabwehr Montage', 'Kontrollgang'].map((t) => <option key={t} value={t} />)}</datalist></div>

        {/* ---------- Rechnungsnehmer ---------- */}
        {cust ? (
          <div className="fl"><span className="flab">Rechnungsnehmer</span>
            <div className="ccard">
              <span className="lmain"><b>{cust.name}</b><span className="muted small">{CUSTOMER_KIND[cust.kind] ?? ''}{addr(cust) ? ` · ${addr(cust)}` : ''}</span></span>
              <button type="button" className="btn sm" onClick={() => { setCustId(''); setSiteSel(''); setTimeout(() => qRef.current?.focus(), 0); }}>Ändern</button>
            </div>
          </div>
        ) : newC ? (
          <fieldset className="box newc"><legend>Neuer Kunde (wird in der Kundendatenbank gespeichert)</legend>
            <CustomerFields f={newC} set={(p) => { setNewC((o) => ({ ...o!, ...p })); if ('name' in p || 'phone' in p || 'email' in p) setForce(false); }} idp="jc" notes={false} />
            <DupHint similar={similar} onUse={pickCustomer} onForce={() => setForce(true)} />
            <button type="button" className="linkbtn small" onClick={() => { setNewC(null); setSiteSel(''); }}>Doch bestehenden Kunden suchen</button>
          </fieldset>
        ) : (
          <div className="fl"><label htmlFor="j-cq">Rechnungsnehmer</label>
            <input id="j-cq" ref={qRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Kunde suchen: Name, Ort, Ansprechperson" role="combobox" aria-expanded={!!q} aria-controls="j-cl"
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (matches[0]) pickCustomer(matches[0]); else if (q.trim()) startNew(q); } }} />
            {q.trim() && (
              <div className="cpick" id="j-cl" role="listbox">
                {matches.map((c) => (
                  <button type="button" role="option" aria-selected="false" key={c.id} onClick={() => pickCustomer(c)}>
                    <b>{c.name}</b><span className="muted small">{CUSTOMER_KIND[c.kind] ?? ''}{addr(c) ? ` · ${addr(c)}` : ''}</span>
                  </button>
                ))}
                <button type="button" role="option" aria-selected="false" className="new" onClick={() => startNew(q)}>+ Neuer Kunde «{q.trim()}»</button>
              </div>
            )}
            {!q.trim() && <button type="button" className="linkbtn small" onClick={() => startNew('')}>+ Neuen Kunden erfassen</button>}
          </div>
        )}

        {/* ---------- Einsatzort ---------- */}
        {(cust || newC) && (
          <div className="fl"><label htmlFor="j-s">{kind === 'liegenschaft' ? 'Liegenschaft (Einsatzort)' : 'Einsatzort'}</label>
            <select id="j-s" value={siteSel} onChange={(e) => chooseSite(e.target.value)}>
              {cust && custSites.length > 0 && <option value="">– Einsatzort wählen –</option>}
              {custSites.map((s) => <option key={s.id} value={s.id}>{s.name}{addr(s) && addr(s) !== s.name ? ` – ${addr(s)}` : ''}</option>)}
              {kind !== 'liegenschaft' && !custSites.some((s) => sameAddress(s, newC ?? cust ?? {})) && <option value={OWN}>An der Kundenadresse{addr(newC ?? cust) ? ` (${addr(newC ?? cust)})` : ''}</option>}
              <option value={NEW}>{kind === 'liegenschaft' ? '+ Neue Liegenschaft' : '+ Anderer / neuer Einsatzort'}</option>
            </select>
            {kind === 'liegenschaft' && cust && <span className="muted small">Die Verwaltung bleibt Rechnungsnehmer. Neue Liegenschaften werden ihr zugeordnet.</span>}
          </div>
        )}
        {seeMachines && cust && (plants.length > 0 || !!curMachine) && (
          <div className="fl"><label htmlFor="j-m">Anlage (Wartung)</label>
            <select id="j-m" value={machineId} onChange={(e) => { const v = e.target.value; setMachineId(v); const m = plants.find((x) => x.id === v); if (m?.site_id && m.site_id !== siteSel) chooseSite(m.site_id); }}>
              <option value="">– keine –</option>
              {curMachine && !plants.includes(curMachine) && <option value={curMachine.id}>{curMachine.name}</option>}
              {plants.map((m) => <option key={m.id} value={m.id}>{m.name}{m.kind ? ` (${m.kind})` : ''}</option>)}
            </select>
            {machineId && <span className="muted small">Ist der Auftrag erledigt, steht die Wartung im Protokoll der Anlage und der nächste Termin wird gesetzt.</span>}
          </div>
        )}
        {(cust || newC) && siteSel === NEW && (
          <fieldset className="box"><legend>{kind === 'liegenschaft' ? 'Neue Liegenschaft' : 'Neuer Einsatzort'}</legend>
            <SiteFields f={newS} set={(p) => setNewS((o) => ({ ...o, ...p }))} idp="js" liegenschaft={kind === 'liegenschaft'} contact={false} />
          </fieldset>
        )}

        <fieldset className="box"><legend>Kontaktperson vor Ort</legend>
          <div className="row2">
            <div className="fl"><label htmlFor="j-cn">Name</label><input id="j-cn" value={f.contact_name} onChange={set('contact_name')} /></div>
            <div className="fl"><label htmlFor="j-cp">Telefon</label><input id="j-cp" type="tel" value={f.contact_phone} onChange={set('contact_phone')} /></div>
          </div>
          <div className="fl"><label htmlFor="j-ce">E-Mail</label><input id="j-ce" type="email" value={f.contact_email} onChange={set('contact_email')} /></div>
        </fieldset>

        <div className="row2">
          <div className="fl"><label htmlFor="j-a">Mitarbeiter/in</label>
            <select id="j-a" value={f.assignee_id} onChange={set('assignee_id')}><option value="">– noch nicht zugeteilt –</option>{pickable.map((p) => <option key={p.id} value={p.id}>{p.full_name}{p.job_title ? ` (${p.job_title})` : ''}</option>)}</select></div>
          <div className="fl"><label htmlFor="j-d">Datum *</label><input id="j-d" type="date" required value={f.date} onChange={set('date')} /><span className="muted small">{f.date && dayLabel(f.date, true)}</span></div>
        </div>
        <div className="fl"><span className="flab" id="j-tl2">Weitere Mitarbeitende</span>
          <div className="teampick" role="group" aria-labelledby="j-tl2">
            {pickable.filter((p) => p.id !== f.assignee_id).map((p) => (
              <button key={p.id} type="button" aria-pressed={team.includes(p.id)} className={team.includes(p.id) ? 'on' : ''} onClick={() => toggle(p.id)}>
                {team.includes(p.id) && <Icon name="check" size={14} />}{p.full_name}
              </button>
            ))}
          </div>
          <span className="muted small">Für Arbeiten zu zweit oder im Team: Der Auftrag erscheint bei allen im Plan und unter «Meine Einsätze».</span>
        </div>
        <div className="row2">
          <div className="fl"><label htmlFor="j-f">Von *</label><select id="j-f" required value={f.start_time} onChange={(e) => setStart(e.target.value)}>{startOpts.map((t) => <option key={t} value={t}>{t} Uhr</option>)}</select></div>
          <div className="fl"><label htmlFor="j-u">Bis *</label><select id="j-u" required value={end} onChange={set('end_time')}>{endOpts.map((t) => <option key={t} value={t}>{t} Uhr</option>)}</select></div>
        </div>
        <span className="muted small tickhint">Termine im 15-Minuten-Takt: volle Stunde, Viertel nach, halb, Viertel vor.</span>
        {crew.map((p) => ({ p, a: absentOn(absent.rows, p, f.date) })).filter((x) => x.a).map(({ p, a }) => <p key={'ab' + p} className="warn">Achtung: {people.find((x) => x.id === p)?.full_name} ist an diesem Tag {absentPhrase(a!)}.</p>)}
        {clash.map(({ p, j }) => <p key={p} className="warn">Achtung: {people.find((x) => x.id === p)?.full_name} hat zur selben Zeit schon «{j.title}» ({j.start_time}–{j.end_time}).</p>)}

        <div className="fl"><span className="flab" id="j-bl">Nach dem Einsatz</span>
          <div className="seg" role="radiogroup" aria-labelledby="j-bl">
            <button type="button" role="radio" aria-checked={bill === 'rechnung'} className={bill === 'rechnung' ? 'on' : ''} onClick={() => setBilling('rechnung')}>Rapport mit Rechnung</button>
            <button type="button" role="radio" aria-checked={bill === 'ohne'} className={bill === 'ohne' ? 'on' : ''} onClick={() => setBilling('ohne')}>Rapport ohne Rechnung</button>
          </div>
          <span className="muted small">{bill === 'rechnung' ? 'Nach «Erledigt» entsteht automatisch ein Rechnungsentwurf in der Buchhaltung.' : 'Nur der Rapport wird beim Kunden abgelegt (z. B. Abo, Garantie).'}{!billing && !initial ? ' Standard aus den Firmeneinstellungen.' : ''}</span>
        </div>
        {bill === 'rechnung' && (
          <div className="fl"><span className="flab" id="j-bm">Abrechnung</span>
            <div className="seg" role="radiogroup" aria-labelledby="j-bm">
              {BILL_MODES.map(([k, l]) => <button type="button" key={k} role="radio" aria-checked={billMode === k} className={billMode === k ? 'on' : ''} onClick={() => setMode(k)}>{l}</button>)}
            </div>
            <span className="muted small">{billMode === 'pauschal' ? 'Beim Abschliessen wird die passende Pauschale mit einem Klick übernommen.' : 'Arbeitszeit mal Stundenansatz, dazu Anfahrt und Material.'} Beim Abschliessen umschaltbar.{!mode ? ' Standard aus den Firmeneinstellungen.' : ''}</span>
          </div>
        )}

        <div className="fl"><label htmlFor="j-n">Bemerkung für den Einsatz</label><textarea id="j-n" rows={3} value={f.notes} onChange={set('notes')} placeholder="Zugang, Material, Besonderes" /></div>
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}
