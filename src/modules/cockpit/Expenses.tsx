// Ausgaben (Belege ohne Lohn): Miete, Versicherungen, Telefon, Treuhand … Sie fliessen ohne MWST in die Kosten des Cockpits.
// Regeln in supabase/migrations/0015_cockpit.sql: sehen mit dem Modul, erfassen und ändern mit «bearbeiten».
// Der Beleg liegt im persönlichen Ordner der Person, die ihn hochlädt; wer das Cockpit sieht, darf ihn öffnen.
import { useEffect, useState } from 'react';
import { useMe } from '../../auth/AuthContext';
import { Icon } from '../../components/Icon';
import { FileButton, useConfirm } from '../../components/kit';
import { ErrorBox, Modal, Spinner } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { Expense, ExpenseCategory } from '../../lib/data';
import { openFile, prepareDocument } from '../../lib/files';
import { chf, dateCH } from '../../lib/format';
import { useRows } from '../../lib/hooks';
import { canDelete } from '../../lib/modules';
import { today } from '../shared';
import { EXPENSE_CATS, catLabel, expenseNet, type Period } from './cockpit';

const VAT_RATES: [number, string][] = [[8.1, '8.1 % (Normalsatz)'], [3.8, '3.8 % (Beherbergung)'], [2.6, '2.6 % (reduzierter Satz)'], [0, '0 % (ohne MWST)']];
const parseAmount = (t: string) => Number(t.replace(/fr\.?|chf|['’\s]/gi, '').replace(',', '.'));

/** Liste der Ausgaben im Zeitraum mit Total pro Kategorie */
export function Expenses({ p, edit, version, onOpen }: { p: Period; edit: boolean; version: number; onOpen: (x: Expense) => void }) {
  const q = useRows<Expense>('expenses', { gte: ['date', p.from], lte: ['date', p.to], order: ['date', 'desc'] });
  const { reload } = q;
  useEffect(() => { if (version) void reload(); }, [version, reload]);
  const rows = q.rows ?? [];
  const total = rows.reduce((s, x) => s + Number(x.amount), 0);
  const net = rows.reduce((s, x) => s + expenseNet(x), 0);
  const per = EXPENSE_CATS.map((c) => {
    const l = rows.filter((x) => x.category === c.key);
    return { ...c, n: l.length, amount: l.reduce((s, x) => s + Number(x.amount), 0), net: l.reduce((s, x) => s + expenseNet(x), 0) };
  }).filter((c) => c.n > 0).sort((a, b) => b.net - a.net);

  return (
    <>
      <ErrorBox msg={q.err} />
      {!q.rows && !q.err && <Spinner />}
      {q.rows && (
        <section className="card">
          <div className="sechead"><h2>Ausgaben {p.label}</h2><span className="muted small">{rows.length} {rows.length === 1 ? 'Beleg' : 'Belege'} · {chf(total)} inkl. MWST</span></div>
          {rows.length ? (
            <div className="tblwrap">
              <table className="ltbl cktbl">
                <thead><tr><th>Datum</th><th className="l">Kategorie</th><th className="l">Lieferant und Beschreibung</th><th className="l">Beleg</th><th>Betrag inkl. MWST</th></tr></thead>
                <tbody>
                  {rows.map((x) => (
                    <tr key={x.id}>
                      <td>{edit ? <button type="button" className="linkbtn" onClick={() => onOpen(x)} aria-label={`Ausgabe vom ${dateCH(x.date)} ${x.supplier ?? ''} ändern`}>{dateCH(x.date)}</button> : dateCH(x.date)}</td>
                      <td className="l">{catLabel(x.category)}</td>
                      <td className="ckwrap"><b>{x.supplier ?? '–'}</b>{x.text && <span className="muted small"> · {x.text}</span>}</td>
                      <td className="l">{x.file_path ? <button type="button" className="linkbtn" onClick={() => void openFile(x.file_path!, x.file_name ?? undefined)}>Ansehen</button> : <span className="muted">–</span>}</td>
                      <td>{chf(Number(x.amount))}{Number(x.vat_rate) > 0 && <span className="muted small"> ({Number(x.vat_rate)} %)</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="muted">Keine Ausgaben in diesem Zeitraum.{edit ? ' Mit «Ausgabe erfassen» tragen Sie Miete, Versicherungen, Telefon oder Treuhand ein.' : ''}</p>}
        </section>
      )}
      {per.length > 0 && (
        <section className="card">
          <h2>Total pro Kategorie</h2>
          <div className="tblwrap">
            <table className="ltbl cktbl">
              <thead><tr><th>Kategorie</th><th>Belege</th><th>Inkl. MWST</th><th>Ohne MWST</th></tr></thead>
              <tbody>{per.map((c) => <tr key={c.key}><td>{c.label}</td><td>{c.n}</td><td>{chf(c.amount)}</td><td>{chf(c.net)}</td></tr>)}</tbody>
              <tfoot><tr><td>Total</td><td>{rows.length}</td><td>{chf(total)}</td><td>{chf(net)}</td></tr></tfoot>
            </table>
          </div>
          <p className="muted small">Ins Cockpit fliessen die Beträge ohne MWST: Die Vorsteuer erhält die Firma von der Steuerverwaltung zurück.</p>
        </section>
      )}
    </>
  );
}

/** Ausgabe erfassen oder ändern, mit Foto oder PDF des Belegs */
export function ExpenseDialog({ initial, onClose, onDone }: { initial: Expense | null; onClose: () => void; onDone: (msg: string) => void }) {
  const mayDel = canDelete(useMe(), 'cockpit');
  const [f, setF] = useState({
    date: initial?.date ?? today(), category: (initial?.category ?? 'andere') as ExpenseCategory, supplier: initial?.supplier ?? '', text: initial?.text ?? '',
    amount: initial ? String(initial.amount) : '', vat: String(initial?.vat_rate ?? 8.1)
  });
  const [vatTouched, setVatTouched] = useState(!!initial);
  const [file, setFile] = useState<File | null>(null);
  const [drop, setDrop] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { confirm, dialog } = useConfirm();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((o) => ({ ...o, [k]: e.target.value }));
  const amount = parseAmount(f.amount), vat = Number(f.vat);
  const hasOld = !!initial?.file_path && !drop;

  function pickCat(c: ExpenseCategory) {
    setF((o) => ({ ...o, category: c, vat: vatTouched ? o.vat : String(EXPENSE_CATS.find((x) => x.key === c)?.vat ?? 8.1) }));
  }
  function pick(x: File) {
    setErr(null);
    if (!x.type.startsWith('image/') && x.type !== 'application/pdf' && !/\.(pdf|jpe?g|png|webp|heic|heif)$/i.test(x.name)) { setErr('Bitte ein Foto (JPG, PNG) oder ein PDF wählen.'); return; }
    if (x.size > 10e6) { setErr('Die Datei ist grösser als 10 MB.'); return; }
    setFile(x); setDrop(false);
  }

  async function save() {
    setErr(null);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date) || f.date < '2000-01-01' || f.date > '2100-12-31') { setErr('Bitte das Datum prüfen.'); return; }
    if (!f.amount.trim() || !Number.isFinite(amount) || amount < 0 || amount > 1e7) { setErr('Bitte den Betrag inkl. MWST angeben (z. B. 3200 oder 289.50).'); return; }
    if (!f.supplier.trim() && !f.text.trim()) { setErr('Bitte den Lieferanten oder eine Beschreibung angeben.'); return; }
    setBusy(true);
    let path: string | null = null;
    try {
      const row = { date: f.date, category: f.category, supplier: f.supplier.trim().slice(0, 120) || null, text: f.text.trim().slice(0, 200) || null, amount: Math.round(amount * 100) / 100, vat_rate: vat };
      if (file) { const pd = await prepareDocument(file); path = await backend.upload(pd.blob, pd.name, true); }
      const fileRow = path ? { file_path: path, file_name: file!.name.slice(-200) } : drop ? { file_path: null, file_name: null } : {};
      if (initial) {
        // Der alte Beleg zuerst (die Regel dafür prüft die Ausgabe), dann die Ausgabe
        if ((path || drop) && initial.file_path) await backend.removeFile(initial.file_path).catch(() => undefined);
        await backend.update('expenses', initial.id, { ...row, ...fileRow });
        onDone('Ausgabe gespeichert.');
      } else {
        await backend.insert('expenses', { ...row, ...fileRow });
        onDone('Ausgabe erfasst.');
      }
    } catch (e) {
      if (path) await backend.removeFile(path).catch(() => undefined);
      setErr((e as Error).message); setBusy(false);
    }
  }

  async function del() {
    if (!initial || !(await confirm(`Ausgabe vom ${dateCH(initial.date)} (${chf(Number(initial.amount))}) löschen?`))) return;
    setBusy(true);
    try {
      if (initial.file_path) await backend.removeFile(initial.file_path).catch(() => undefined);
      await backend.remove('expenses', initial.id);
      onDone('Ausgabe gelöscht.');
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }

  return (
    <Modal title={initial ? 'Ausgabe ändern' : 'Ausgabe erfassen'} onClose={onClose}
      footer={<>
        {initial && mayDel && <button className="btn danger" style={{ marginRight: 'auto' }} onClick={() => void del()} disabled={busy}>Löschen</button>}
        <button className="btn" onClick={onClose}>Abbrechen</button>
        <button className="btn pri" form="exp-f" disabled={busy}>{busy ? 'Wird gespeichert …' : 'Speichern'}</button>
      </>}>
      <form id="exp-f" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="row2">
          <div className="fl"><label htmlFor="exp-d">Datum *</label><input id="exp-d" type="date" required value={f.date} onChange={set('date')} /></div>
          <div className="fl"><label htmlFor="exp-c">Kategorie *</label>
            <select id="exp-c" value={f.category} onChange={(e) => pickCat(e.target.value as ExpenseCategory)}>
              {EXPENSE_CATS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select></div>
        </div>
        <div className="fl"><label htmlFor="exp-s">Lieferant</label><input id="exp-s" value={f.supplier} maxLength={120} onChange={set('supplier')} placeholder="z. B. Vermieter, Versicherung, Telefonanbieter" /></div>
        <div className="fl"><label htmlFor="exp-t">Beschreibung</label><input id="exp-t" value={f.text} maxLength={200} onChange={set('text')} placeholder="z. B. Miete Büro und Lager Januar" /></div>
        <div className="row2">
          <div className="fl"><label htmlFor="exp-a">Betrag inkl. MWST (Fr.) *</label><input id="exp-a" inputMode="decimal" value={f.amount} onChange={set('amount')} placeholder="z. B. 289.50" /></div>
          <div className="fl"><label htmlFor="exp-v">MWST-Satz</label>
            <select id="exp-v" value={f.vat} onChange={(e) => { setVatTouched(true); set('vat')(e); }}>
              {VAT_RATES.map(([v, l]) => <option key={v} value={String(v)}>{l}</option>)}
            </select></div>
        </div>
        {Number.isFinite(amount) && amount > 0 && <p className="muted small">Ohne MWST: {chf(expenseNet({ amount, vat_rate: vat }))}{vat > 0 ? ` · Vorsteuer ${chf(Math.round((amount - expenseNet({ amount, vat_rate: vat })) * 100) / 100)}` : ''}. Ins Cockpit zählt der Betrag ohne MWST.</p>}
        <div className="fl"><span className="lbltxt">Beleg (Foto oder PDF)</span>
          <div className="rcap">
            {file && <span className="docfile">{file.name}</span>}
            {!file && hasOld && <button type="button" className="linkbtn" onClick={() => void openFile(initial!.file_path!, initial!.file_name ?? undefined)}>{initial!.file_name ?? 'Beleg'} ansehen</button>}
            {!file && !hasOld && <span className="muted small">{drop ? 'Der Beleg wird beim Speichern entfernt.' : 'Kein Beleg. Für die Buchhaltung den Beleg am besten gleich fotografieren.'}</span>}
            <span className="row wrap">
              <FileButton className="btn" accept="image/*" capture="environment" onFile={pick} disabled={busy}><Icon name="camera" size={18} />Foto aufnehmen</FileButton>
              <FileButton className="btn" accept="image/*,application/pdf" onFile={pick} disabled={busy}>Datei wählen</FileButton>
              {(file || hasOld) && <button type="button" className="btn" onClick={() => { setFile(null); if (initial?.file_path) setDrop(true); }} disabled={busy}>Beleg entfernen</button>}
            </span>
          </div>
        </div>
        <ErrorBox msg={err} />
      </form>
      {dialog}
    </Modal>
  );
}
