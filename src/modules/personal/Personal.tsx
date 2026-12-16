import { useMemo, useState } from 'react';
import { Link, Route, Routes, useParams, useSearchParams } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Empty, FileButton, Tabs, useConfirm } from '../../components/kit';
import { Avatar, ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import { DOC_KINDS, type Absence, type Doc, type DocKind, type LeaveEntry, type PaySettings, type Payslip } from '../../lib/data';
import { openFile, prepareDocument } from '../../lib/files';
import { dateCH } from '../../lib/format';
import { useRows, usePeople } from '../../lib/hooks';
import { canPerson, seesOthers } from '../../lib/modules';
import type { ModProps } from '../../pages/ModulePage';
import { balances, fr, monthLabel, todayYm, ym } from '../buchhaltung/payroll';
import { openPayslipPdf } from '../buchhaltung/payslipOpen';
import { addMonths, due } from '../flotte/common';
import { today } from '../shared';
import { Abwesenheiten, usePlans } from './Abwesenheiten';

export default function Personal(p: ModProps) {
  return (
    <Routes>
      <Route index element={<Start {...p} />} />
      <Route path="p/:id" element={<Person {...p} />} />
    </Routes>
  );
}

const CARDS = DOC_KINDS.filter((k) => k.card);
const kindLabel = (k: DocKind) => DOC_KINDS.find((x) => x.key === k)?.label ?? 'Dokument';

/** Stand eines Dokuments mit eigener Karte: neuestes Dokument dieser Art. Fehlt es, ist das kein Mangel (freiwillig). */
export function docState(kind: DocKind, docs: Doc[]) {
  const doc = docs.filter((d) => d.kind === kind).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  if (!doc) return { level: 0, cls: '', short: 'Nicht hochgeladen', text: 'Freiwillig, bei Bedarf selbst hochladen', doc };
  if (!doc.valid_until) return { level: 1, cls: 'green', short: 'Vorhanden', text: `Vorhanden seit ${dateCH(doc.created_at)}`, doc };
  const d = due(doc.valid_until);
  if (d.level === 3) return { level: 3, cls: 'red', short: 'Abgelaufen', text: `Abgelaufen am ${dateCH(doc.valid_until)}`, doc };
  if (d.level === 2) return { level: 2, cls: 'amber', short: `Läuft ab ${dateCH(doc.valid_until).slice(0, 6)}`, text: `Läuft am ${dateCH(doc.valid_until)} ab (${d.text})`, doc };
  return { level: 1, cls: 'green', short: `bis ${dateCH(doc.valid_until).slice(3)}`, text: `Gültig bis ${dateCH(doc.valid_until)}`, doc };
}

type Tab = 'mein' | 'team' | 'abw' | 'lohn';
function Start(_: ModProps) {
  const me = useMe();
  // Team-Übersicht: wer die Dokumente anderer sehen darf (Admin, «Alle» oder ausgewählte Personen)
  const team = seesOthers(me, 'mitarbeiterbereich');
  const [sp] = useSearchParams();
  const [tab, setTab] = useState<Tab>(sp.get('tab') === 'abw' ? 'abw' : team ? 'team' : 'mein');
  // Offene Anträge, die ich bewillige (Zahl am Reiter «Abwesenheiten»)
  const plans = usePlans();
  const open = useRows<Absence>('absences', { eq: { status: 'offen' } });
  const pending = (open.rows ?? []).filter((a) => plans(a.profile_id)).length;
  const items: [Tab, string, number?][] = [...(team ? [['team', 'Team-Übersicht'] as [Tab, string]] : []), ['mein', 'Meine Dokumente'], ['abw', 'Abwesenheiten', pending], ['lohn', 'Meine Lohnabrechnungen']];
  return (
    <AppShell title="Mitarbeiterbereich" back="/">
      <div className="toolbar"><Tabs label="Ansicht" value={tab} onChange={setTab} items={items} /></div>
      {tab === 'team' && team ? <Team /> : tab === 'lohn' ? <MyPay /> : tab === 'abw' ? <Abwesenheiten own onChange={() => void open.reload()} />
        : <PersonDocs profileId={me.profile.id} self canEdit canDel />}
    </AppShell>
  );
}

function Person(_: ModProps) {
  const { id = '' } = useParams();
  const me = useMe();
  const { byId } = usePeople();
  const p = byId.get(id);
  return (
    <AppShell title={p?.full_name ?? 'Dokumente'} back="/m/mitarbeiterbereich">
      {id !== me.profile.id && !canPerson(me, 'mitarbeiterbereich', id) ? <Empty>Die Dokumente dieser Person sind für Sie nicht freigegeben.</Empty>
        : <PersonDocs profileId={id} self={id === me.profile.id} canEdit={id === me.profile.id || canPerson(me, 'mitarbeiterbereich', id, 'bearbeiten')}
          canDel={id === me.profile.id || canPerson(me, 'mitarbeiterbereich', id, 'loeschen')} />}
    </AppShell>
  );
}

const LEAVE_LABEL: Record<LeaveEntry['kind'], string> = { ferien: 'Ferien', ferien_korrektur: 'Ferien-Korrektur', ueberstunden: 'Überstunden' };
const dec = (v: number) => (Math.round(v * 100) / 100).toLocaleString('de-CH', { maximumFractionDigits: 2 });
/** Eigene Lohnabrechnungen (erst nach der Freigabe sichtbar), Ferien und Überstunden */
function MyPay() {
  const me = useMe();
  const slips = useRows<Payslip>('payslips', { eq: { profile_id: me.profile.id, status: 'freigegeben' }, order: ['month', 'desc'] });
  const settings = useRows<PaySettings>('pay_settings', { eq: { profile_id: me.profile.id } });
  const leave = useRows<LeaveEntry>('leave_entries', { eq: { profile_id: me.profile.id }, order: ['date', 'desc'] });
  const s = settings.rows?.[0] ?? null;
  const year = new Date().getFullYear();
  const b = balances(s ?? { vacation_days: 25, workload: 100 }, leave.rows ?? [], todayYm().slice(0, 4) + '-12');
  const mine = (leave.rows ?? []).filter((e) => e.date.startsWith(String(year)));
  const pdf = (x: Payslip) => void openPayslipPdf(x, { full_name: me.profile.full_name, job_title: me.profile.job_title }, s, me).catch((e) => toast((e as Error).message, true));
  if (!slips.rows || !leave.rows) return <><ErrorBox msg={slips.err ?? leave.err} />{!slips.err && !leave.err && <Spinner />}</>;
  return (
    <>
      <p className="muted small privacy"><Icon d="M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6z" size={16} />Ihre Lohnabrechnungen sehen nur Sie und die Lohnverwaltung Ihrer Firma.</p>
      {(s || leave.rows.length > 0) && (
        <div className="kpis">
          <div className="kpi"><span className="muted small">Ferienanspruch {year}</span><b>{dec(b.vacation.entitlement + b.vacation.correction)} Tage</b></div>
          <div className="kpi"><span className="muted small">Bezogen</span><b>{dec(b.vacation.taken)} Tage</b></div>
          <div className="kpi"><span className="muted small">Restferien</span><b>{dec(b.vacation.rest)} Tage</b></div>
          <div className="kpi"><span className="muted small">Überstunden</span><b>{dec(b.overtime)} Std.</b></div>
        </div>
      )}
      <section className="card">
        <h2>Lohnabrechnungen</h2>
        {!slips.rows.length && <p className="muted">Noch keine Lohnabrechnungen. Sie erscheinen hier, sobald die Lohnverwaltung sie freigibt.</p>}
        <div className="docs">
          {slips.rows.map((x) => (
            <div key={x.id} className="doc">
              <button className="lmain linkish" onClick={() => pdf(x)}><b>Lohnabrechnung {monthLabel(ym(x.month))}</b>
                <span className="muted small">Auszahlung {fr(Number(x.net))} · Brutto {fr(Number(x.gross))}{x.released_at ? ` · freigegeben ${dateCH(x.released_at)}` : ''}</span></button>
              <button className="btn sm" onClick={() => pdf(x)}>PDF</button>
            </div>
          ))}
        </div>
      </section>
      {mine.length > 0 && (
        <section className="card">
          <h2>Ferien und Überstunden {year}</h2>
          <div className="docs">
            {mine.map((e) => (
              <div key={e.id} className="doc"><span className="lmain"><b>{LEAVE_LABEL[e.kind]}: {e.amount > 0 && e.kind !== 'ferien' ? '+' : ''}{dec(Number(e.amount))} {e.kind === 'ueberstunden' ? 'Std.' : Math.abs(Number(e.amount)) === 1 ? 'Tag' : 'Tage'}</b>
                <span className="muted small">{dateCH(e.date)}{e.date_to && e.date_to !== e.date ? ` – ${dateCH(e.date_to)}` : ''}{e.note ? ` · ${e.note}` : ''}</span></span></div>
            ))}
          </div>
        </section>
      )}
    </>
  );
}

/** Dokumente einer Person: Karten für häufige Dokumente mit Status, alle Dateien, Hochladen */
function PersonDocs({ profileId, self, canEdit, canDel }: { profileId: string; self: boolean; canEdit: boolean; canDel: boolean }) {
  const docs = useRows<Doc>('documents', { eq: { profile_id: profileId }, order: ['created_at', 'desc'] });
  const [up, setUp] = useState<DocKind | 'neu' | null>(null);
  const { confirm, dialog } = useConfirm();
  const open = (d: Doc) => void openFile(d.file_path, d.file_name).catch((e) => toast((e as Error).message, true));
  async function del(d: Doc) {
    if (!(await confirm(`«${kindLabel(d.kind)}» (${d.file_name}) löschen?`))) return;
    try { await backend.remove('documents', d.id); await backend.removeFile(d.file_path).catch(() => undefined); toast('Dokument gelöscht.'); void docs.reload(); }
    catch (e) { toast((e as Error).message, true); }
  }
  if (!docs.rows) return <><ErrorBox msg={docs.err} />{!docs.err && <Spinner />}</>;
  const list = docs.rows;
  return (
    <>
      <p className="muted small privacy"><Icon d="M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6z" size={16} />{self ? 'Ihre Dokumente sehen nur Sie und die Personalverantwortlichen Ihrer Firma.' : 'Vertraulich: nur die Person selbst und Personalverantwortliche sehen diese Dokumente.'}</p>
      <div className="reqdocs">
        {CARDS.map((k) => {
          const st = docState(k.key, list);
          return (
            <section key={k.key} className={'card reqdoc l' + st.level}>
              <span className={'pill ' + st.cls}>{st.short}</span>
              <h3>{k.label}</h3>
              <span className="muted small">{st.text}</span>
              <div className="row wrap">
                {st.doc && <button className="btn sm" onClick={() => open(st.doc!)}>Ansehen</button>}
                {canEdit && <button className={'btn sm' + (st.level >= 2 ? ' pri' : '')} onClick={() => setUp(k.key)}>{st.doc ? 'Neue Version' : 'Hochladen'}</button>}
              </div>
            </section>
          );
        })}
      </div>
      <section className="card">
        <div className="sechead"><h2>Alle Dokumente</h2>{canEdit && <button className="btn sm" onClick={() => setUp('neu')}><Icon name="plus" size={16} />Dokument hochladen</button>}</div>
        {!list.length && <p className="muted">Noch keine Dokumente.</p>}
        <div className="docs">
          {list.map((d) => {
            const old = list.some((x) => x.kind === d.kind && x.created_at > d.created_at && DOC_KINDS.find((k) => k.key === d.kind)?.card);
            return (
              <div key={d.id} className={'doc' + (old ? ' old' : '')}>
                <button className="lmain linkish" onClick={() => open(d)}><b>{kindLabel(d.kind)}</b>
                  <span className="muted small">{d.file_name} · hochgeladen {dateCH(d.created_at)}{d.valid_until ? ` · gültig bis ${dateCH(d.valid_until)}` : ''}{d.note ? ` · ${d.note}` : ''}{old ? ' · ersetzt' : ''}</span></button>
                <button className="btn sm" onClick={() => open(d)}>Öffnen</button>
                {canDel && <button className="iconbtn" aria-label={`${kindLabel(d.kind)} löschen`} onClick={() => void del(d)}><Icon d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" size={18} /></button>}
              </div>
            );
          })}
        </div>
      </section>
      {up && <UploadDoc profileId={profileId} self={self} kind={up === 'neu' ? undefined : up} onClose={() => setUp(null)} onDone={() => { setUp(null); toast('Dokument gespeichert.'); void docs.reload(); }} />}
      {dialog}
    </>
  );
}

function UploadDoc({ profileId, self, kind, onClose, onDone }: { profileId: string; self: boolean; kind?: DocKind; onClose: () => void; onDone: () => void }) {
  const validFor = (k: DocKind) => DOC_KINDS.find((x) => x.key === k)?.validMonths;
  const [k, setK] = useState<DocKind>(kind ?? 'vertrag');
  const [file, setFile] = useState<File | null>(null);
  const [until, setUntil] = useState(() => { const m = validFor(kind ?? 'vertrag'); return m ? addMonths(today(), m) : ''; });
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  function changeKind(n: DocKind) { setK(n); const m = validFor(n); setUntil(m ? addMonths(today(), m) : ''); }
  async function save() {
    if (!file) { setErr('Bitte ein Foto oder PDF wählen.'); return; }
    setBusy(true); setErr(null);
    try {
      const p = await prepareDocument(file);
      const path = await backend.upload(p.blob, p.name, self ? true : profileId);
      await backend.insert('documents', { profile_id: profileId, kind: k, file_path: path, file_name: p.name, valid_until: until || null, note: note.trim() || null });
      onDone();
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  return (
    <Modal title={kind ? kindLabel(kind) : 'Dokument hochladen'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="pdoc" disabled={busy}>{busy ? 'Wird hochgeladen …' : 'Speichern'}</button></>}>
      <form id="pdoc" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {!kind && <div className="fl"><label htmlFor="pd-k">Art</label><select id="pd-k" value={k} onChange={(e) => changeKind(e.target.value as DocKind)}>{DOC_KINDS.filter((x) => !x.auto).map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</select></div>}
        <div className="row wrap"><FileButton accept="application/pdf,image/*" onFile={setFile}>{file ? 'Andere Datei' : 'Foto oder PDF wählen'}</FileButton>{file && <span className="muted small">{file.name}</span>}</div>
        <p className="muted small">Auf dem Handy direkt fotografieren. Fotos werden verkleinert, damit sie wenig Platz brauchen.</p>
        <div className="row2">
          <div className="fl"><label htmlFor="pd-u">Gültig bis</label><input id="pd-u" type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
            <span className="muted small">{validFor(k) ? `Vorschlag: ${validFor(k)} Monate ab heute. Trick2 erinnert 30 Tage vorher.` : 'Leer lassen, wenn unbefristet.'}</span></div>
          <div className="fl"><label htmlFor="pd-n">Bemerkung</label><input id="pd-n" value={note} onChange={(e) => setNote(e.target.value)} placeholder={k === 'fuehrerausweis' ? 'z. B. Kat. B und BE' : ''} /></div>
        </div>
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}

/** Übersicht für Personalverantwortliche: wer hat welche Dokumente hochgeladen (freiwillig) */
function Team() {
  const me = useMe();
  const active = usePeople().active.filter((p) => canPerson(me, 'mitarbeiterbereich', p.id));
  const docs = useRows<Doc>('documents', { order: ['created_at', 'desc'] });
  const [only, setOnly] = useState(false);
  const rows = useMemo(() => active.map((p) => {
    const mine = (docs.rows ?? []).filter((d) => d.profile_id === p.id);
    const st = CARDS.map((k) => docState(k.key, mine));
    return { p, st, worst: Math.max(...st.map((s) => s.level)), others: mine.filter((d) => !CARDS.some((k) => k.key === d.kind)).length };
  }).sort((a, b) => b.worst - a.worst || a.p.full_name.localeCompare(b.p.full_name)), [active, docs.rows]);
  if (!docs.rows) return <><ErrorBox msg={docs.err} />{!docs.err && <Spinner />}</>;
  const uploaded = rows.reduce((s, r) => s + r.st.filter((x) => x.doc).length, 0);
  const expired = rows.reduce((s, r) => s + r.st.filter((x) => x.short === 'Abgelaufen').length, 0);
  const soon = rows.reduce((s, r) => s + r.st.filter((x) => x.level === 2).length, 0);
  const shown = only ? rows.filter((r) => r.worst >= 2) : rows;
  return (
    <>
      <div className="kpis">
        <div className="kpi"><span className="muted small">Mitarbeitende</span><b>{rows.length}</b></div>
        <div className="kpi"><span className="muted small">Hochgeladen</span><b>{uploaded}</b></div>
        <div className={'kpi' + (expired ? ' bad' : '')}><span className="muted small">Abgelaufen</span><b>{expired}</b></div>
        <div className={'kpi' + (soon ? ' warnk' : '')}><span className="muted small">Laufen in 30 Tagen ab</span><b>{soon}</b></div>
      </div>
      <label className="row small onlychk"><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} /> Nur mit Handlungsbedarf</label>
      <div className="tw">
        <table className="t stack matrix">
          <thead><tr><th>Mitarbeiter/in</th>{CARDS.map((k) => <th key={k.key}>{k.label.replace('registerauszug', 'register')}</th>)}<th>Weitere</th></tr></thead>
          <tbody>
            {shown.map(({ p, st, others }) => (
              <tr key={p.id}>
                <td><Link to={`p/${p.id}`} className="row who"><Avatar name={p.full_name} small /><span><b>{p.full_name}</b><span className="muted small">{p.job_title ?? ''}</span></span></Link></td>
                {st.map((s, i) => <td key={i} data-l={CARDS[i].label}><span className={'pill ' + s.cls} title={s.text}>{s.short}</span></td>)}
                <td className="muted" data-l="Weitere">{others || '–'}</td>
              </tr>
            ))}
            {!shown.length && <tr><td colSpan={CARDS.length + 2} className="muted">Kein hochgeladenes Dokument ist abgelaufen oder läuft bald ab.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="muted small">Das Hochladen ist freiwillig. Mitarbeitende laden ihre Dokumente unter «Meine Dokumente» selbst hoch (auch per Handy-Foto); Sie können es hier für sie tun. Bei hochgeladenen Dokumenten mit Ablaufdatum erinnert Trick2 30 Tage vorher.</p>
    </>
  );
}
