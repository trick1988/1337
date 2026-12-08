// Spesen erfassen oder korrigieren: Beleg (Foto oder PDF), Kilometer mit dem Privatauto oder eine Pauschale aus dem Reglement.
// Hinweise (Höchstbetrag, Beleg, doppelt) blockieren nicht; die Datenbank prüft Datum, Beleg, Kilometer und Pauschale (0017_spesen.sql).
import { useEffect, useMemo, useState } from 'react';
import { useMe } from '../../auth/AuthContext';
import { Icon } from '../../components/Icon';
import { FileButton, useConfirm } from '../../components/kit';
import { ErrorBox, Modal, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { ClaimCategory, Customer, ExpenseClaim, Job } from '../../lib/data';
import { prepareDocument } from '../../lib/files';
import { chf, dateCH } from '../../lib/format';
import { useRows } from '../../lib/hooks';
import { canUse } from '../../lib/modules';
import { addDays, today } from '../shared';
import { CATS, RECEIPT_CATS, VAT_RATES, catLabel, defaultVat, kmAmount, needsReceipt, receiptRule, warnings, type Rules } from './spesen';
import { ClaimThumb } from './ClaimThumb';

export type ClaimKind = 'beleg' | 'km' | 'pauschale';
export const kindOf = (c: Pick<ExpenseClaim, 'category'>): ClaimKind => (c.category === 'km' ? 'km' : c.category === 'pauschale' ? 'pauschale' : 'beleg');
const TITLE: Record<ClaimKind, string> = { beleg: 'Beleg erfassen', km: 'Kilometer erfassen', pauschale: 'Pauschale erfassen' };
/** Betrag aus einem Eingabefeld («Fr. 1’250.50», «24,50») */
const money = (s: string) => Number(s.replace(/fr\.?|chf|['’\s]/gi, '').replace(',', '.'));

export function ClaimDialog({ kind, initial, rules, mine, onClose, onDone }: {
  kind: ClaimKind; initial?: ExpenseClaim; rules: Rules; mine: ExpenseClaim[]; onClose: () => void; onDone: (msg: string) => void;
}) {
  const me = useMe();
  const seeJobs = canUse(me, 'einsatzplanung');
  const seeCust = seeJobs || canUse(me, 'kunden');
  const day = today();
  // Eigene Einsätze der letzten 60 Tage (verantwortlich oder im Team)
  const jobs = useRows<Job>('jobs', { gte: ['date', addDays(day, -60)], lte: ['date', addDays(day, 1)], order: ['date', 'desc'] }, seeJobs);
  const customers = useRows<Customer>('customers', { order: ['name', 'asc'] }, seeCust);
  const myJobs = useMemo(() => (jobs.rows ?? []).filter((j) => j.assignee_id === me.profile.id || (j.team_ids ?? []).includes(me.profile.id) || j.id === initial?.job_id), [jobs.rows, me.profile.id, initial?.job_id]);
  const [f, setF] = useState({
    category: (initial?.category ?? (kind === 'km' ? 'km' : kind === 'pauschale' ? 'pauschale' : 'verpflegung')) as ClaimCategory,
    date: initial?.date ?? day,
    amount: initial && kind === 'beleg' ? String(initial.amount) : '',
    vat: String(initial?.vat_rate ?? defaultVat(initial?.category ?? 'verpflegung')),
    text: initial?.text ?? '',
    km: initial?.km != null ? String(initial.km) : '',
    flat: initial?.category === 'pauschale' ? initial.text ?? '' : rules.flats[0]?.label ?? '',
    job_id: initial?.job_id ?? '', customer_id: initial?.customer_id ?? ''
  });
  const [vatTouched, setVatTouched] = useState(!!initial);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { confirm, dialog } = useConfirm();
  useEffect(() => {
    if (!file || !file.type.startsWith('image/')) { setPreview(null); return; }
    const u = URL.createObjectURL(file); setPreview(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((o) => ({ ...o, [k]: e.target.value }));
  const setCat = (c: ClaimCategory) => setF((o) => ({ ...o, category: c, vat: vatTouched ? o.vat : String(defaultVat(c)) }));

  // Betrag, wie ihn die Datenbank speichern wird
  const flat = rules.flats.find((x) => x.label === f.flat);
  const km = Number(f.km.replace(',', '.'));
  const rate = initial?.km_rate ?? rules.kmRate;
  const amount = kind === 'km' ? (km > 0 ? kmAmount(km, rate) : 0) : kind === 'pauschale' ? flat?.amount ?? 0 : money(f.amount);
  const hasFile = !!file || !!initial?.file_path;
  const probe = { id: initial?.id ?? '', profile_id: me.profile.id, date: f.date, category: f.category, amount: Number.isFinite(amount) ? amount : 0, status: 'offen' as const, file_path: hasFile ? 'x' : null };
  const warn = warnings(probe, rules, mine).filter((w) => w.key !== 'beleg');
  const mustFile = kind === 'beleg' && needsReceipt(f.category, probe.amount, rules) && !hasFile;

  function pick(x: File) {
    setErr(null);
    if (!x.type.startsWith('image/') && x.type !== 'application/pdf' && !/\.(pdf|jpe?g|png|webp|heic|heif)$/i.test(x.name)) { setErr('Bitte ein Foto (JPG, PNG) oder ein PDF wählen.'); return; }
    if (x.size > 10e6) { setErr('Die Datei ist grösser als 10 MB.'); return; }
    setFile(x);
  }

  async function save() {
    setErr(null);
    if (!f.date || f.date > day || f.date < '2000-01-01') { setErr('Bitte das Datum prüfen (nicht in der Zukunft).'); return; }
    if (kind === 'beleg') {
      if (!f.amount.trim() || !Number.isFinite(amount) || amount <= 0 || amount > 1e5) { setErr('Bitte den Betrag angeben (z. B. 24.50).'); return; }
      if (mustFile) { setErr(rules.receiptMin ? `Über ${chf(rules.receiptMin)} braucht es einen Beleg. Bitte fotografieren oder eine Datei wählen.` : 'Bitte den Beleg fotografieren oder eine Datei wählen.'); return; }
    }
    if (kind === 'km') {
      if (!(km > 0) || km > 10000) { setErr('Bitte die gefahrenen Kilometer angeben (z. B. 42).'); return; }
      if (!f.text.trim()) { setErr('Bitte die Strecke angeben (z. B. Winterthur – Zürich und zurück).'); return; }
    }
    if (kind === 'pauschale' && !flat) { setErr('Bitte eine Pauschale wählen.'); return; }
    if (warn.some((w) => w.key === 'doppelt') && !(await confirm(`Am ${dateCH(f.date)} ist schon ${catLabel(f.category)} über ${chf(probe.amount)} erfasst. Trotzdem speichern?`, 'Trotzdem speichern'))) return;
    setBusy(true);
    let path: string | null = null;
    try {
      const row: Record<string, unknown> = {
        // mit Auftrag setzt die Datenbank dessen Kunden (beim Ändern bleibt der bisherige)
        date: f.date, category: f.category, job_id: f.job_id || null,
        customer_id: f.job_id ? (initial && f.job_id === initial.job_id ? initial.customer_id ?? null : null) : f.customer_id || null,
        text: kind === 'pauschale' ? flat!.label : f.text.trim() || null,
        amount: kind === 'beleg' ? Math.round(amount * 100) / 100 : amount, vat_rate: kind === 'beleg' ? Number(f.vat) : 0,
        km: kind === 'km' ? Math.round(km * 10) / 10 : null
      };
      if (file) {
        const p = await prepareDocument(file);
        path = await backend.upload(p.blob, p.name, true);
        row.file_path = path; row.file_name = file.name.slice(-200);
      }
      if (initial) {
        await backend.update('expense_claims', initial.id, row);
        // Altes Bild erst nach dem Speichern entfernen
        if (path && initial.file_path) await backend.removeFile(initial.file_path).catch(() => undefined);
        onDone(initial.status === 'abgelehnt' ? 'Korrigiert und wieder zur Freigabe eingereicht.' : 'Spesen gespeichert.');
      } else {
        await backend.insert('expense_claims', row);
        onDone(`Spesen erfasst: ${chf(amount)}. Sie warten auf die Freigabe.`);
      }
    } catch (e) {
      if (path) await backend.removeFile(path).catch(() => undefined);
      setErr((e as Error).message); setBusy(false);
    }
  }

  async function del() {
    if (!initial || !(await confirm(`Spesen vom ${dateCH(initial.date)} über ${chf(Number(initial.amount))} löschen?`))) return;
    setBusy(true);
    try {
      // Zuerst die Spesen, dann der Beleg (der Beleg genehmigter Spesen bleibt geschützt)
      await backend.remove('expense_claims', initial.id);
      if (initial.file_path) await backend.removeFile(initial.file_path).catch(() => undefined);
      onDone('Spesen gelöscht.');
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }

  const jobLabel = (j: Job) => `${dateCH(j.date)} · ${j.title}${j.customer_id && customers.rows ? ` · ${customers.rows.find((c) => c.id === j.customer_id)?.name ?? ''}` : ''}`;
  return (
    <Modal title={initial ? (initial.status === 'abgelehnt' ? 'Spesen korrigieren' : 'Spesen ändern') : TITLE[kind]} onClose={onClose}
      footer={<>
        {initial && <button className="btn danger" style={{ marginRight: 'auto' }} onClick={() => void del()} disabled={busy}>Löschen</button>}
        <button className="btn" onClick={onClose}>Abbrechen</button>
        <button className="btn pri" form="claim" disabled={busy}>{busy ? 'Wird gespeichert …' : initial?.status === 'abgelehnt' ? 'Wieder einreichen' : 'Speichern'}</button>
      </>}>
      <form id="claim" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {initial?.status === 'abgelehnt' && <p className="note small">Abgelehnt{initial.reason ? `: «${initial.reason}»` : ''}. Nach dem Speichern sind die Spesen wieder offen zur Freigabe.</p>}
        {kind === 'beleg' && (
          <div className="fl"><span className="lbltxt">Beleg (Foto oder PDF){needsReceipt(f.category, probe.amount || 1, rules) ? ' *' : ''}</span>
            <div className="rcap">
              {preview && <img className="rprev" src={preview} alt="Vorschau des Belegs" />}
              {file && !preview && <span className="docfile">{file.name}</span>}
              {!file && initial?.file_path && <ClaimThumb c={initial} />}
              <span className="row wrap">
                <FileButton className={hasFile ? 'btn' : 'btn pri'} accept="image/*" capture="environment" onFile={pick} disabled={busy}><Icon name="camera" size={18} />{hasFile ? 'Neues Foto' : 'Foto aufnehmen'}</FileButton>
                <FileButton className="btn" accept="image/*,application/pdf" onFile={pick} disabled={busy}>{hasFile ? 'Andere Datei' : 'Datei wählen'}</FileButton>
              </span>
              <span className="muted small">{receiptRule(rules)}.</span>
            </div>
          </div>
        )}
        {kind === 'beleg' && (
          <div className="row2">
            <div className="fl"><label htmlFor="cl-c">Kategorie</label>
              <select id="cl-c" value={f.category} onChange={(e) => setCat(e.target.value as ClaimCategory)}>
                {RECEIPT_CATS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
              </select>
              <span className="muted small">{CATS.find((c) => c.key === f.category)?.hint}{rules.limits[f.category] != null ? ` · höchstens ${chf(rules.limits[f.category]!)}` : ''}</span></div>
            <div className="fl"><label htmlFor="cl-d">Datum *</label><input id="cl-d" type="date" required value={f.date} max={day} onChange={set('date')} /></div>
          </div>
        )}
        {kind === 'beleg' && (
          <div className="row2">
            <div className="fl"><label htmlFor="cl-a">Betrag (Fr.) *</label><input id="cl-a" inputMode="decimal" required value={f.amount} onChange={set('amount')} placeholder="z. B. 24.50" /></div>
            <div className="fl"><label htmlFor="cl-v">MWST im Betrag</label>
              <select id="cl-v" value={f.vat} onChange={(e) => { setVatTouched(true); set('vat')(e); }}>
                {VAT_RATES.map((v) => <option key={v} value={String(v)}>{v ? `${v.toLocaleString('de-CH')} %` : 'keine'}</option>)}
              </select></div>
          </div>
        )}
        {kind === 'km' && (
          <div className="row2">
            <div className="fl"><label htmlFor="cl-d">Datum *</label><input id="cl-d" type="date" required value={f.date} max={day} onChange={set('date')} /></div>
            <div className="fl"><label htmlFor="cl-k">Kilometer *</label><input id="cl-k" inputMode="decimal" required value={f.km} onChange={set('km')} placeholder="z. B. 42" />
              <span className="muted small">{chf(rate)} pro km{km > 0 ? ` · ${chf(amount)}` : ''}</span></div>
          </div>
        )}
        {kind === 'pauschale' && (
          rules.flats.length ? (
            <div className="row2">
              <div className="fl"><label htmlFor="cl-p">Pauschale *</label>
                <select id="cl-p" value={f.flat} onChange={set('flat')}>
                  {!flat && <option value="">– wählen –</option>}
                  {rules.flats.map((x) => <option key={x.label} value={x.label}>{x.label} · {chf(x.amount)}</option>)}
                </select></div>
              <div className="fl"><label htmlFor="cl-d">Datum *</label><input id="cl-d" type="date" required value={f.date} max={day} onChange={set('date')} /></div>
            </div>
          ) : <p className="note">Im Spesenreglement sind noch keine Pauschalen festgelegt. Das macht der Admin unter «Reglement».</p>
        )}
        {kind !== 'pauschale' && (
          <div className="fl"><label htmlFor="cl-t">{kind === 'km' ? 'Strecke *' : 'Wofür'}</label>
            <input id="cl-t" value={f.text} maxLength={200} onChange={set('text')} required={kind === 'km'}
              placeholder={kind === 'km' ? 'z. B. Winterthur – Zürich und zurück' : 'z. B. Mittagessen mit Kunde, Parkhaus Bahnhof'} /></div>
        )}
        {(seeJobs || seeCust) && (
          <div className="row2">
            {seeJobs && <div className="fl"><label htmlFor="cl-j">Auftrag (freiwillig)</label>
              <select id="cl-j" value={f.job_id} onChange={set('job_id')}>
                <option value="">– kein Auftrag –</option>
                {myJobs.map((j) => <option key={j.id} value={j.id}>{jobLabel(j)}</option>)}
              </select></div>}
            {seeCust && !f.job_id && <div className="fl"><label htmlFor="cl-u">Kunde (freiwillig)</label>
              <select id="cl-u" value={f.customer_id} onChange={set('customer_id')}>
                <option value="">– kein Kunde –</option>
                {(customers.rows ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select></div>}
          </div>
        )}
        {warn.map((w) => <p key={w.key} className="note small" role="status">{w.key === 'limit' ? `${w.text} laut Spesenreglement. Der Mehrbetrag wird vielleicht nicht vergütet.` : 'Gleicher Betrag am gleichen Tag ist schon erfasst. Bitte prüfen, ob es nicht doppelt ist.'}</p>)}
        <ErrorBox msg={err} />
      </form>
      {dialog}
    </Modal>
  );
}

/** Kurzmeldung für Fehler bei Sammelaktionen */
export const fail = (e: unknown) => toast((e as Error).message, true);
