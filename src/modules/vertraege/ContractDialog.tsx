import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { addr, useConfirm } from '../../components/kit';
import { ErrorBox, Modal } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { BillEvery, Contract, Customer, Invoice, Job, Site, VisitUnit } from '../../lib/data';
import { chf, dateCH } from '../../lib/format';
import { canDelete, canUse } from '../../lib/modules';
import type { Employee } from '../../lib/types';
import { QUARTERS } from '../einsatz/route';
import { statusOf } from '../buchhaltung/invoice';
import { CUSTOMER_KIND, JOB_STATUS, norm, today } from '../shared';
import { BILL_EVERY, TERM_LABEL, addDays, addMonths, annualValue, billPer, intervalText, isPeriod, months, term, termText, visitsPerYear } from './contract';

interface Draft {
  customer_id: string; site_id: string; title: string;
  start_date: string; fixed: boolean; end_date: string; renew_months: string; notice_months: string;
  visit_every: string; visit_unit: VisitUnit; next_visit: string; visit_time: string; visit_minutes: string; assignee_id: string;
  bill_every: BillEvery; price: string; bill_text: string; next_bill: string; notes: string;
}
const s = (v: string | null | undefined) => v ?? '';
function draftOf(c?: Contract): Draft {
  const start = c?.start_date ?? today();
  return {
    customer_id: s(c?.customer_id), site_id: s(c?.site_id), title: s(c?.title),
    start_date: start, fixed: c ? !!c.end_date : true, end_date: c ? s(c.end_date) : addDays(addMonths(start, 12), -1),
    renew_months: String(c ? (c.end_date ? c.renew_months : 12) : 12), notice_months: String(c?.notice_months ?? 3),
    visit_every: String(c?.visit_every ?? 6), visit_unit: c?.visit_unit ?? 'woche', next_visit: c ? s(c.next_visit) : start,
    visit_time: c?.visit_time ?? '08:00', visit_minutes: String(c?.visit_minutes ?? 60), assignee_id: s(c?.assignee_id),
    bill_every: c?.bill_every ?? 'quartal', price: c ? String(Number(c.price)) : '', bill_text: s(c?.bill_text), next_bill: c ? s(c.next_bill) : start, notes: s(c?.notes)
  };
}
const nil = (v: string) => (v.trim() ? v.trim() : null);
const num = (v: string) => Number(v.replace(/['’\s]/g, '').replace(',', '.'));
const RENEW = [0, 1, 3, 6, 12, 24, 36];
const NOTICE = [0, 1, 2, 3, 6, 12];
const DURATIONS = [15, 30, 45, 60, 90, 120, 150, 180, 240, 300, 360, 480];
const dur = (m: number) => (m < 60 ? `${m} Minuten` : m % 60 ? `${Math.floor(m / 60)} Std. ${m % 60} Min.` : `${m / 60} ${m === 60 ? 'Stunde' : 'Stunden'}`);
const TIMES = QUARTERS.filter((t) => t >= '05:00' && t <= '21:00');

/** Vertrag erfassen, ansehen, ändern, kündigen, pausieren oder löschen. Ohne «contract» ein neuer Vertrag. */
export function ContractDialog({ contract, edit, customers, sites, people, jobs, invoices, onClose, onSaved, onDeleted }: {
  contract?: Contract; edit: boolean; customers: Customer[]; sites: Site[]; people: Employee[]; jobs: Job[]; invoices: Invoice[];
  onClose: () => void; onSaved: (c: Contract, msg: string) => void; onDeleted: (c: Contract) => void;
}) {
  const me = useMe();
  const isNew = !contract;
  const [f, setF] = useState<Draft>(() => draftOf(contract));
  const [q, setQ] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cancel, setCancel] = useState<string | null>(null);
  const qRef = useRef<HTMLInputElement>(null);
  const { confirm, dialog } = useConfirm();
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setF((o) => ({ ...o, [k]: v }));
  const on = (k: keyof Draft) => (e: { target: { value: string } }) => set(k, e.target.value as never);
  const day = today();
  const cust = customers.find((c) => c.id === f.customer_id);
  const custSites = useMemo(() => sites.filter((x) => x.customer_id === f.customer_id).sort((a, b) => a.name.localeCompare(b.name)), [sites, f.customer_id]);
  const matches = useMemo(() => {
    const n = norm(q);
    if (!n) return [];
    return customers.filter((c) => norm(`${c.name} ${c.city ?? ''} ${c.contact ?? ''} ${c.street ?? ''}`).includes(n)).slice(0, 6);
  }, [q, customers]);

  // Vorschau der Laufzeit und des Jahreswerts mit den aktuellen Eingaben
  const preview: Contract = {
    ...(contract ?? { id: 'neu', company_id: '', created_at: '', created_by: null, updated_at: '', status: 'aktiv', cancel_date: null }),
    customer_id: f.customer_id, site_id: nil(f.site_id), title: f.title, start_date: f.start_date || day,
    end_date: f.fixed ? nil(f.end_date) : null, renew_months: f.fixed ? Number(f.renew_months) : 0, notice_months: Number(f.notice_months),
    visit_every: Math.max(1, Math.round(num(f.visit_every)) || 1), visit_unit: f.visit_unit, next_visit: nil(f.next_visit), visit_time: f.visit_time,
    visit_minutes: Number(f.visit_minutes), assignee_id: nil(f.assignee_id), bill_every: f.bill_every, price: num(f.price) || 0,
    bill_text: nil(f.bill_text), next_bill: isPeriod(f.bill_every) ? nil(f.next_bill) ?? f.start_date : null, notes: nil(f.notes)
  } as Contract;
  const t = term(preview, day);
  const [tl, tp] = TERM_LABEL[t.state];
  const yearly = annualValue(preview);
  const perYear = visitsPerYear(preview);

  function pickCustomer(c: Customer) {
    const list = sites.filter((x) => x.customer_id === c.id);
    setF((o) => ({ ...o, customer_id: c.id, site_id: list.length === 1 ? list[0].id : '' }));
    setQ('');
  }

  function row(): Partial<Contract> {
    return {
      customer_id: preview.customer_id, site_id: preview.site_id, title: f.title.trim(), start_date: preview.start_date,
      end_date: preview.end_date, renew_months: preview.renew_months, notice_months: preview.notice_months,
      visit_every: preview.visit_every, visit_unit: preview.visit_unit, next_visit: preview.next_visit, visit_time: preview.visit_time,
      visit_minutes: preview.visit_minutes, assignee_id: preview.assignee_id, bill_every: preview.bill_every,
      price: f.bill_every === 'keine' ? 0 : preview.price, bill_text: preview.bill_text, next_bill: preview.next_bill, notes: preview.notes
    };
  }
  async function save(patch: Partial<Contract> = {}, msg?: string) {
    setErr(null);
    if (!f.customer_id) { setErr('Bitte einen Kunden wählen.'); qRef.current?.focus(); return; }
    if (!f.title.trim()) { setErr('Bitte die Leistung angeben (z. B. Monitoring HACCP).'); return; }
    if (f.bill_every !== 'keine' && (!f.price.trim() || !Number.isFinite(num(f.price)) || num(f.price) < 0)) { setErr('Bitte den Preis prüfen.'); return; }
    if (!Number.isFinite(num(f.visit_every)) || num(f.visit_every) < 1) { setErr('Bitte das Intervall prüfen.'); return; }
    if (f.fixed && !f.end_date) { setErr('Bitte das Ende der ersten Laufzeit angeben oder «Unbefristet» wählen.'); return; }
    setBusy(true);
    try {
      const data = { ...row(), ...patch };
      let c: Contract;
      if (isNew) c = await backend.insert<Contract>('contracts', data);
      else { await backend.update('contracts', contract.id, data); c = (await backend.list<Contract>('contracts', { eq: { id: contract.id } }))[0] ?? { ...contract, ...data } as Contract; }
      onSaved(c, msg ?? (isNew ? `Vertrag «${c.title}» erfasst.` : 'Vertrag gespeichert.'));
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  async function del() {
    if (!contract) return;
    if (!(await confirm(`Vertrag «${contract.title}» löschen? Geplante Einsätze und Rechnungen bleiben bestehen.`))) return;
    setBusy(true);
    try { await backend.remove('contracts', contract.id); onDeleted(contract); }
    catch (e) { setErr((e as Error).message); setBusy(false); }
  }

  const status = contract?.status ?? 'aktiv';
  const seeJobs = canUse(me, 'einsatzplanung') || canUse(me, 'buchhaltung'), seeInv = canUse(me, 'buchhaltung');
  const pastJobs = jobs.filter((j) => j.date < day).sort((a, b) => b.date.localeCompare(a.date));
  const nextJobs = jobs.filter((j) => j.date >= day).sort((a, b) => a.date.localeCompare(b.date));
  const invList = [...invoices].sort((a, b) => b.date.localeCompare(a.date));

  return (
    <>
    <Modal title={isNew ? 'Neuer Servicevertrag' : edit ? 'Servicevertrag' : 'Servicevertrag ansehen'} onClose={onClose} wide
      footer={<>
        {edit && !isNew && canDelete(me, 'vertraege') && <button className="btn danger" style={{ marginRight: 'auto' }} disabled={busy} onClick={() => void del()}>Löschen</button>}
        <button className="btn" onClick={onClose}>{edit ? 'Abbrechen' : 'Schliessen'}</button>
        {edit && <button className="btn pri" form="contract" disabled={busy}>{isNew ? 'Vertrag erfassen' : 'Speichern'}</button>}
      </>}>
      <form id="contract" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }} autoComplete="off">
        <fieldset disabled={!edit || busy} className="form vtform">
          {/* ---------- Kunde ---------- */}
          {cust ? (
            <div className="fl"><span className="flab">Kunde</span>
              <div className="ccard">
                <span className="lmain"><b>{cust.name}</b><span className="muted small">{CUSTOMER_KIND[cust.kind] ?? ''}{addr(cust) ? ` · ${addr(cust)}` : ''}</span></span>
                {edit && <button type="button" className="btn sm" onClick={() => { setF((o) => ({ ...o, customer_id: '', site_id: '' })); setTimeout(() => qRef.current?.focus(), 0); }}>Ändern</button>}
              </div>
            </div>
          ) : (
            <div className="fl"><label htmlFor="v-cq">Kunde *</label>
              <input id="v-cq" ref={qRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Kunde suchen: Name, Ort, Ansprechperson" role="combobox" aria-expanded={!!q} aria-controls="v-cl"
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (matches[0]) pickCustomer(matches[0]); } }} />
              {q.trim() && (
                <div className="cpick" id="v-cl" role="listbox">
                  {matches.map((c) => (
                    <button type="button" role="option" aria-selected="false" key={c.id} onClick={() => pickCustomer(c)}>
                      <b>{c.name}</b><span className="muted small">{CUSTOMER_KIND[c.kind] ?? ''}{addr(c) ? ` · ${addr(c)}` : ''}</span>
                    </button>
                  ))}
                  {!matches.length && <span className="muted small vtnone">Kein Kunde gefunden. Neue Kunden erfassen Sie im Modul «Kunden» oder über eine Anfrage.</span>}
                </div>
              )}
            </div>
          )}
          {cust && (
            <div className="fl"><label htmlFor="v-s">{cust.kind === 'liegenschaft' ? 'Liegenschaft (Einsatzort)' : 'Einsatzort'}</label>
              <select id="v-s" value={f.site_id} onChange={on('site_id')}>
                <option value="">{custSites.length ? '– kein bestimmter Einsatzort –' : 'An der Kundenadresse'}</option>
                {custSites.map((x) => <option key={x.id} value={x.id}>{x.name}{addr(x) && addr(x) !== x.name ? ` – ${addr(x)}` : ''}</option>)}
              </select>
            </div>
          )}
          <div className="fl"><label htmlFor="v-t">Leistung *</label>
            <input id="v-t" required maxLength={120} value={f.title} onChange={on('title')} placeholder="z. B. Monitoring HACCP, Schädlingskontrolle Küche" list="v-tl" />
            <datalist id="v-tl">{['Monitoring HACCP', 'Monitoring Köderboxen', 'Schädlingskontrolle', 'Taubenabwehr Kontrolle', 'Wartung Insektenvernichter', 'Kontrollgang Areal'].map((x) => <option key={x} value={x} />)}</datalist>
            <span className="muted small">Steht als Titel auf jedem Einsatz.</span>
          </div>

          {/* ---------- Einsätze ---------- */}
          <fieldset className="box"><legend>Einsätze</legend>
            <div className="row2">
              <div className="fl"><label htmlFor="v-ve">Intervall</label>
                <div className="row"><span className="muted">alle</span>
                  <input id="v-ve" inputMode="numeric" className="vtnum" value={f.visit_every} onChange={on('visit_every')} aria-label="Anzahl" />
                  <select aria-label="Einheit" value={f.visit_unit} onChange={(e) => set('visit_unit', e.target.value as VisitUnit)}><option value="woche">Wochen</option><option value="monat">Monate</option></select>
                </div>
                <span className="muted small">{intervalText(preview)}, ca. {Math.round(perYear * 10) / 10} Einsätze pro Jahr</span>
              </div>
              <div className="fl"><label htmlFor="v-nv">Nächster Einsatz</label><input id="v-nv" type="date" value={f.next_visit} onChange={on('next_visit')} />
                <span className="muted small">Leer = keine Einsätze vorschlagen.</span></div>
            </div>
            <div className="row2">
              <div className="row2 tight vtrow2">
                <div className="fl"><label htmlFor="v-vt">Uhrzeit</label><select id="v-vt" value={f.visit_time} onChange={on('visit_time')}>{(TIMES.includes(f.visit_time) ? TIMES : [f.visit_time, ...TIMES]).map((x) => <option key={x} value={x}>{x}</option>)}</select></div>
                <div className="fl"><label htmlFor="v-vm">Dauer</label><select id="v-vm" value={f.visit_minutes} onChange={on('visit_minutes')}>{(DURATIONS.includes(Number(f.visit_minutes)) ? DURATIONS : [Number(f.visit_minutes), ...DURATIONS]).map((m) => <option key={m} value={m}>{dur(m)}</option>)}</select></div>
              </div>
              <div className="fl"><label htmlFor="v-a">Mitarbeiter/in</label>
                <select id="v-a" value={f.assignee_id} onChange={on('assignee_id')}><option value="">– beim Einplanen zuteilen –</option>
                  {people.filter((p) => p.active || p.id === f.assignee_id).map((p) => <option key={p.id} value={p.id}>{p.full_name}{p.job_title ? ` (${p.job_title})` : ''}</option>)}</select></div>
            </div>
          </fieldset>

          {/* ---------- Laufzeit ---------- */}
          <fieldset className="box"><legend>Laufzeit</legend>
            <div className="row2">
              <div className="fl"><label htmlFor="v-sd">Beginn *</label><input id="v-sd" type="date" required value={f.start_date} onChange={on('start_date')} /></div>
              <div className="fl"><span className="flab" id="v-fx">Dauer</span>
                <div className="seg" role="radiogroup" aria-labelledby="v-fx">
                  <button type="button" role="radio" aria-checked={f.fixed} className={f.fixed ? 'on' : ''} onClick={() => setF((o) => ({ ...o, fixed: true, end_date: o.end_date || addDays(addMonths(o.start_date || day, 12), -1) }))}>Feste Laufzeit</button>
                  <button type="button" role="radio" aria-checked={!f.fixed} className={!f.fixed ? 'on' : ''} onClick={() => set('fixed', false)}>Unbefristet</button>
                </div>
              </div>
            </div>
            {f.fixed && (
              <div className="row2">
                <div className="fl"><label htmlFor="v-ed">Erste Laufzeit bis</label><input id="v-ed" type="date" value={f.end_date} onChange={on('end_date')} /></div>
                <div className="fl"><label htmlFor="v-rn">Danach</label>
                  <select id="v-rn" value={f.renew_months} onChange={on('renew_months')}>
                    {RENEW.map((m) => <option key={m} value={m}>{m === 0 ? 'endet (keine Verlängerung)' : `verlängert sich um ${months(m)}`}</option>)}
                  </select></div>
              </div>
            )}
            <div className="fl"><label htmlFor="v-nm">Kündigungsfrist</label>
              <select id="v-nm" value={f.notice_months} onChange={on('notice_months')}>{NOTICE.map((m) => <option key={m} value={m}>{m === 0 ? 'keine' : months(m)}</option>)}</select></div>
            <p className="vtterm" aria-live="polite"><span className={'pill ' + tp}>{tl}</span> {termText(preview, t)}.
              {t.deadline && t.state !== 'gekuendigt' && ` Kündigung bis ${dateCH(t.deadline)} auf ${dateCH(t.earliestEnd)}.`}
              {!t.deadline && !t.end && t.earliestEnd && ` Bei Kündigung heute: Ende ${dateCH(t.earliestEnd)}.`}
            </p>
            {!isNew && edit && (
              <div className="row wrap">
                {status !== 'gekuendigt' && <button type="button" className="btn sm" onClick={() => setCancel(t.earliestEnd ?? t.end ?? day)}>Kündigen …</button>}
                {status === 'gekuendigt' && <button type="button" className="btn sm" onClick={() => void save({ status: 'aktiv', cancel_date: null }, 'Kündigung zurückgenommen.')}>Kündigung zurücknehmen</button>}
                {status === 'aktiv' && <button type="button" className="btn sm" onClick={() => void save({ status: 'pausiert' }, 'Vertrag pausiert: keine Einsätze und Rechnungen.')}>Pausieren</button>}
                {status === 'pausiert' && <button type="button" className="btn sm" onClick={() => void save({ status: 'aktiv' }, 'Vertrag läuft wieder.')}>Fortsetzen</button>}
              </div>
            )}
            {cancel != null && (
              <div className="vtcancel">
                <div className="fl"><label htmlFor="v-cd">Vertrag endet am</label><input id="v-cd" type="date" value={cancel} onChange={(e) => setCancel(e.target.value)} />
                  {t.deadline && <span className="muted small">Gemäss Vertrag frühestens auf {dateCH(t.earliestEnd)} (Kündigung bis {dateCH(t.deadline)}).</span>}</div>
                <div className="row wrap">
                  <button type="button" className="btn" onClick={() => setCancel(null)}>Abbrechen</button>
                  <button type="button" className="btn danger" disabled={!cancel} onClick={() => void save({ status: 'gekuendigt', cancel_date: cancel }, `Vertrag gekündigt auf ${dateCH(cancel)}.`)}>Kündigung speichern</button>
                </div>
              </div>
            )}
          </fieldset>

          {/* ---------- Abrechnung ---------- */}
          <fieldset className="box"><legend>Abrechnung</legend>
            <div className="row2">
              <div className="fl"><label htmlFor="v-be">Abrechnung</label>
                <select id="v-be" value={f.bill_every} onChange={(e) => set('bill_every', e.target.value as BillEvery)}>{BILL_EVERY.map((b) => <option key={b.key} value={b.key}>{b.key === 'keine' ? 'Nach Aufwand (normale Rechnung nach jedem Einsatz)' : b.label}</option>)}</select></div>
              {f.bill_every !== 'keine' && (
                <div className="fl"><label htmlFor="v-p">Preis {billPer(f.bill_every)} (Fr., ohne MWST) *</label><input id="v-p" inputMode="decimal" value={f.price} onChange={on('price')} placeholder="z. B. 480" /></div>
              )}
            </div>
            {f.bill_every !== 'keine' && (
              <div className="row2">
                <div className="fl"><label htmlFor="v-bt">Text auf der Rechnung</label><input id="v-bt" maxLength={200} value={f.bill_text} onChange={on('bill_text')} placeholder={f.title || 'wie die Leistung'} /></div>
                {isPeriod(f.bill_every) && <div className="fl"><label htmlFor="v-nb">Nächste Rechnung für die Periode ab</label><input id="v-nb" type="date" value={f.next_bill} onChange={on('next_bill')} /></div>}
              </div>
            )}
            <span className="muted small">
              {f.bill_every === 'keine' ? 'Die Einsätze werden nach dem Abschluss wie gewohnt nach Aufwand verrechnet.'
                : f.bill_every === 'einsatz' ? `Nach jedem erledigten Einsatz eine Rechnung über den Preis. Jahreswert ca. ${chf(yearly)}.`
                : `Rechnung zu Beginn jeder Periode. Jahreswert ${chf(yearly)} (ohne MWST).`}
            </span>
          </fieldset>

          <div className="fl"><label htmlFor="v-no">Interne Notiz</label><textarea id="v-no" rows={2} maxLength={3000} value={f.notes} onChange={on('notes')} placeholder="z. B. Schlüssel beim Hauswart, Bericht an die Qualitätssicherung" /></div>
        </fieldset>
        <ErrorBox msg={err} />

        {!isNew && seeJobs && (
          <div className="vtlinks"><b>Einsätze aus diesem Vertrag</b>
            {!jobs.length && <span className="muted small">Noch keine Einsätze eingeplant.</span>}
            {[...nextJobs.slice(0, 3), ...pastJobs.slice(0, 3)].map((j) => (
              canUse(me, 'einsatzplanung')
                ? <Link key={j.id} to={`/m/einsatzplanung/auftrag/${j.id}`}>{dateCH(j.date)} {j.start_time} · <span className={'pill ' + JOB_STATUS[j.status][1]}>{JOB_STATUS[j.status][0]}</span></Link>
                : <span key={j.id}>{dateCH(j.date)} {j.start_time} · <span className={'pill ' + JOB_STATUS[j.status][1]}>{JOB_STATUS[j.status][0]}</span></span>
            ))}
          </div>
        )}
        {!isNew && seeInv && invList.length > 0 && (
          <div className="vtlinks"><b>Rechnungen</b>
            {invList.slice(0, 6).map((i) => <Link key={i.id} to={`/m/buchhaltung/${i.id}`}>{i.number} · {dateCH(i.date)} · {i.lines[0]?.text ?? ''} · <span className={'pill ' + statusOf(i)[1]}>{statusOf(i)[0]}</span></Link>)}
          </div>
        )}
      </form>
    </Modal>
    {dialog}
    </>
  );
}
