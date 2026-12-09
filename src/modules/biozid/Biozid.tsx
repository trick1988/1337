// Modul «Biozid-Nachweis»: welches Mittel, wie viel, wo und von wem eingesetzt wurde (als Liste, PDF für Kontrollen und CSV),
// die Mittel mit Zulassung, Wirkstoff und Sicherheitsdatenblatt (optional mit dem Lagerartikel verknüpft, dann bucht jeder Einsatz
// automatisch aus) und die Fachbewilligungen und Schulungen der Mitarbeitenden mit Ablaufdatum (Meldung unter «Fällig»).
// Regeln in der Datenbank: supabase/migrations/0027_biozid.sql.
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Empty, SearchBox, Tabs, useConfirm } from '../../components/kit';
import { ErrorBox, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import { QUAL_KINDS, type Biocide, type BiocideUse, type CompanySettings, type Customer, type Qualification, type StockItem } from '../../lib/data';
import { openBlob, openFile } from '../../lib/files';
import { usePeople, useRows } from '../../lib/hooks';
import { canUse } from '../../lib/modules';
import type { ModProps } from '../../pages/ModulePage';
import { today } from '../shared';
import { PERIODS, current, dmy, fileSafe, period, permitOn, qty, qualState, select, sums, usesCsv, type PeriodKey } from './biozid';
import { BiocideDialog, QualDialog, UseDialog } from './dialogs';

type View = 'nachweis' | 'mittel' | 'bewilligungen';
const PENCIL = 'M4 20h4L18.5 9.5a2.8 2.8 0 0 0-4-4L4 16v4zM13.5 6.5l4 4';
const kindLabel = (k: string) => QUAL_KINDS.find((x) => x.key === k)?.label ?? k;
/** Fachbewilligung für die Liste, das PDF und die CSV: Nummer (oder Bezeichnung) und Ablauf */
const permitText = (q: Qualification | null) => (q ? `${q.number ? `Nr. ${q.number}` : q.title}${q.valid_until ? `, bis ${dmy(q.valid_until)}` : ''}` : '');
/** Eigene Einsätze darf man am ersten Tag noch löschen (sonst nur mit Löschrecht) */
const fresh = (u: BiocideUse) => Date.now() - Date.parse(u.created_at) < 864e5;

export default function Biozid({ edit, del }: ModProps) {
  const [sp, setSp] = useSearchParams();
  const view: View = (['mittel', 'bewilligungen'] as View[]).includes(sp.get('ansicht') as View) ? (sp.get('ansicht') as View) : 'nachweis';
  const setView = (v: View) => setSp(v === 'nachweis' ? {} : { ansicht: v }, { replace: true });
  const quals = useRows<Qualification>('qualifications', { order: ['valid_until', 'asc'] });
  const [dlg, setDlg] = useState<null | { t: 'use'; initial?: BiocideUse } | { t: 'bio'; initial?: Biocide } | { t: 'qual'; initial?: Qualification }>(null);
  const [tick, setTick] = useState(0);
  const done = (msg: string) => { setDlg(null); toast(msg); setTick((n) => n + 1); void quals.reload(); };
  const due = (quals.rows ? current(quals.rows) : []).filter((q) => qualState(q, today()).level >= 2).length;

  return (
    <AppShell title="Biozid-Nachweis" back="/">
      <div className="toolbar row wrap">
        <button className="btn pri" onClick={() => setDlg({ t: 'use' })}><Icon name="plus" size={18} />Einsatz erfassen</button>
        {edit && view === 'mittel' && <button className="btn" onClick={() => setDlg({ t: 'bio' })}><Icon name="plus" size={18} />Neues Mittel</button>}
        {view === 'bewilligungen' && <button className="btn" onClick={() => setDlg({ t: 'qual' })}><Icon name="plus" size={18} />Bewilligung erfassen</button>}
      </div>
      <Tabs label="Ansicht" value={view} onChange={setView} items={[['nachweis', 'Nachweis'], ['mittel', 'Mittel'], ['bewilligungen', 'Bewilligungen', due || undefined]]} />
      <ErrorBox msg={quals.err} />
      {view === 'nachweis' && <Nachweis key={tick} edit={edit} del={del} quals={quals.rows ?? []} onNew={() => setDlg({ t: 'use' })} onEdit={(u) => setDlg({ t: 'use', initial: u })} />}
      {view === 'mittel' && <Mittel key={tick} edit={edit} del={del} onNew={() => setDlg({ t: 'bio' })} onEdit={(b) => setDlg({ t: 'bio', initial: b })} />}
      {view === 'bewilligungen' && (quals.rows ? <Bewilligungen list={quals.rows} edit={edit} del={del} onNew={() => setDlg({ t: 'qual' })} onEdit={(q) => setDlg({ t: 'qual', initial: q })} onChanged={() => void quals.reload()} /> : !quals.err && <Spinner />)}
      {dlg?.t === 'use' && <UseDialog initial={dlg.initial} customerId={sp.get('kunde') ?? undefined} onClose={() => setDlg(null)} onDone={(u) => done(dlg.initial ? 'Einsatz gespeichert.' : `Erfasst: ${qty(u.qty)} ${u.unit} ${u.product}.`)} />}
      {dlg?.t === 'bio' && <BiocideDialog initial={dlg.initial} onClose={() => setDlg(null)} onDone={(b) => done(dlg.initial ? 'Mittel gespeichert.' : `Mittel «${b.name}» angelegt.`)} />}
      {dlg?.t === 'qual' && <QualDialog initial={dlg.initial} onClose={() => setDlg(null)} onDone={() => { setDlg(null); void quals.reload(); }} />}
    </AppShell>
  );
}

// ---------- Nachweis ----------
function Nachweis({ edit, del, quals, onNew, onEdit }: { edit: boolean; del: boolean; quals: Qualification[]; onNew: () => void; onEdit: (u: BiocideUse) => void }) {
  const me = useMe();
  const [sp, setSp] = useSearchParams();
  const [per, setPer] = useState<PeriodKey>('12m');
  const [free, setFree] = useState(() => period('monat', today()));
  const range = per === 'frei' ? free : period(per, today());
  const customer = sp.get('kunde') ?? '';
  const setCustomer = (id: string) => { const n = new URLSearchParams(sp); if (id) n.set('kunde', id); else n.delete('kunde'); setSp(n, { replace: true }); };
  const [q, setQ] = useState('');
  const uses = useRows<BiocideUse>('biocide_uses', { gte: ['date', range.from], lte: ['date', range.to], order: ['date', 'desc'] }, range.from <= range.to);
  const customers = useRows<Customer>('customers', { order: ['name', 'asc'] });
  const settings = useRows<CompanySettings>('company_settings');
  const { confirm, dialog } = useConfirm();
  const [busy, setBusy] = useState(false);
  const shown = useMemo(() => select(uses.rows ?? [], { ...range, customer, q }), [uses.rows, range.from, range.to, customer, q]);
  const total = sums(shown);
  const cname = customers.rows?.find((c) => c.id === customer)?.name ?? null;
  const label = per === 'frei' ? 'Zeitraum' : PERIODS.find((p) => p[0] === per)![1];
  // Fachbewilligungen anderer sieht nur, wer den Nachweis bearbeiten darf
  const permit = (u: BiocideUse) => (edit || u.profile_id === me.profile.id ? permitText(permitOn(quals, u.profile_id, u.date)) : '');
  const missing = shown.filter((u) => (edit || u.profile_id === me.profile.id) && u.profile_id && !permitOn(quals, u.profile_id, u.date)).length;
  const name = `Biozid-Nachweis_${fileSafe(cname ?? me.company?.name ?? '')}_${range.from}_${range.to}`;

  async function pdf() {
    setBusy(true);
    try {
      await openBlob(async () => {
        const [{ buildNachweisPdf }, { loadLogo }] = await Promise.all([import('./nachweisPdf'), import('../../lib/logo')]);
        const cs = settings.rows?.[0] ?? null;
        return buildNachweisPdf({
          company: { name: me.company?.name ?? 'Firma', address: me.company?.address ?? null }, cs, logo: await loadLogo(cs?.logo_path),
          from: range.from, to: range.to, label, customer: cname, by: me.profile.full_name, created: dmy(today()), uses: [...shown].reverse(), permit
        });
      }, name + '.pdf');
    } catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
  }
  function csv() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([usesCsv([...shown].reverse(), permit)], { type: 'text/csv;charset=utf-8' }));
    a.download = name + '.csv'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
  }
  async function remove(u: BiocideUse) {
    if (!(await confirm(`Einsatz vom ${dmy(u.date)} (${qty(u.qty)} ${u.unit} ${u.product}) löschen?${u.stock_move_id ? ' Die Menge wird ins Lager zurückgebucht.' : ''}`))) return;
    try { await backend.remove('biocide_uses', u.id); toast('Einsatz gelöscht.'); void uses.reload(); } catch (e) { toast((e as Error).message, true); }
  }

  return (
    <>
      <div className="rfilter">
        <label className="sr" htmlFor="bz-per">Zeitraum</label>
        <select id="bz-per" value={per} onChange={(e) => setPer(e.target.value as PeriodKey)}>{PERIODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        {per === 'frei' && <>
          <label className="sr" htmlFor="bz-from">Von</label><input id="bz-from" type="date" value={free.from} onChange={(e) => setFree((f) => ({ ...f, from: e.target.value }))} />
          <label className="sr" htmlFor="bz-to">Bis</label><input id="bz-to" type="date" value={free.to} onChange={(e) => setFree((f) => ({ ...f, to: e.target.value }))} />
        </>}
        <label className="sr" htmlFor="bz-c">Kunde</label>
        <select id="bz-c" value={customer} onChange={(e) => setCustomer(e.target.value)}><option value="">Alle Kunden</option>{(customers.rows ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <SearchBox id="bz-q" value={q} onChange={setQ} placeholder="Mittel, Ort, Schädling, Person" />
      </div>
      <ErrorBox msg={uses.err} />
      {!uses.rows && !uses.err && <Spinner />}
      {uses.rows && (
        <>
          <div className="kpis">
            <div className="kpi"><span className="muted small">Einsätze</span><b>{shown.length}</b></div>
            <div className="kpi"><span className="muted small">Mittel</span><b>{total.length}</b></div>
            <div className="kpi"><span className="muted small">Einsatzorte</span><b>{new Set(shown.map((u) => u.place ?? u.location)).size}</b></div>
            <div className={'kpi' + (missing ? ' warnk' : '')}><span className="muted small">Ohne Fachbewilligung</span><b>{missing}</b></div>
          </div>
          <div className="toolbar row wrap">
            <span className="muted small">{cname ? `${cname} · ` : ''}{label}: {dmy(range.from)} bis {dmy(range.to)}</span>
            <span className="sp" />
            <button className="btn" onClick={() => void pdf()} disabled={busy || !shown.length}>PDF für Kontrolle</button>
            <button className="btn" onClick={csv} disabled={!shown.length}>CSV (Excel)</button>
          </div>
          {!shown.length && (
            <Empty>
              <p><b>Keine Einsätze in diesem Zeitraum.</b> Erfassen Sie jedes eingesetzte Mittel mit Menge, Ort und Zielorganismus, direkt beim Auftrag oder hier.</p>
              <button className="btn pri" onClick={onNew}><Icon name="plus" size={18} />Einsatz erfassen</button>
            </Empty>
          )}
          {total.length > 0 && (
            <section className="card" aria-label="Menge pro Mittel">
              <h2>Menge pro Mittel</h2>
              <div className="tw"><table className="t stack" aria-label="Menge pro Mittel">
                <thead><tr><th>Mittel</th><th>Zulassung</th><th className="num">Einsätze</th><th className="num">Menge</th></tr></thead>
                <tbody>{total.map((s) => (
                  <tr key={`${s.product}|${s.approval_no}|${s.unit}`}><td><b>{s.product}</b></td><td data-l="Zulassung">{s.approval_no ?? '–'}</td>
                    <td className="num" data-l="Einsätze">{s.count}</td><td className="num" data-l="Menge"><b>{qty(s.qty)} {s.unit}</b></td></tr>
                ))}</tbody>
              </table></div>
            </section>
          )}
          {shown.length > 0 && (
            <section className="card" aria-label="Einsätze">
              <h2>Einsätze</h2>
              <div className="tw"><table className="t stack" aria-label="Einsätze">
                <thead><tr><th>Datum</th><th>Ort und Einsatzstelle</th><th>Mittel</th><th className="num">Menge</th><th>Zielorganismus</th><th>Anwender/in</th><th /></tr></thead>
                <tbody>{shown.map((u) => {
                  const p = permit(u);
                  const mayDel = del || (u.created_by === me.profile.id && fresh(u));
                  return (
                    <tr key={u.id}>
                      <td>{dmy(u.date)}</td>
                      <td data-l="Ort">{u.place ?? u.location ?? '–'}{u.place && u.location && <div className="muted small">{u.location}</div>}</td>
                      <td data-l="Mittel"><b>{u.product}</b>{u.approval_no && <span className="muted small"> · {u.approval_no}</span>}</td>
                      <td className="num" data-l="Menge">{qty(u.qty)} {u.unit}</td>
                      <td data-l="Zielorganismus">{[u.pest, u.method].filter(Boolean).join(' · ') || '–'}{u.note && <div className="muted small">{u.note}</div>}</td>
                      <td data-l="Anwender/in">{u.applicator ?? '–'}{(edit || u.profile_id === me.profile.id) && u.profile_id && (p ? <div className="muted small">{p}</div> : <div><span className="pill amber">Keine Fachbewilligung</span></div>)}</td>
                      <td className="acts">
                        {edit && <button className="iconbtn" aria-label={`Einsatz vom ${dmy(u.date)} ändern`} title="Ändern" onClick={() => onEdit(u)}><Icon d={PENCIL} size={16} /></button>}
                        {mayDel && <button className="iconbtn" aria-label={`Einsatz vom ${dmy(u.date)} löschen`} title="Löschen" onClick={() => void remove(u)}><Icon name="trash" size={16} /></button>}
                      </td>
                    </tr>
                  );
                })}</tbody>
              </table></div>
              {!edit && <p className="muted small">Die Fachbewilligungen anderer Personen sehen nur Disposition und Admin. Eigene Einsätze lassen sich am ersten Tag noch löschen und neu erfassen.</p>}
            </section>
          )}
        </>
      )}
      {dialog}
    </>
  );
}

// ---------- Mittel ----------
function Mittel({ edit, del, onNew, onEdit }: { edit: boolean; del: boolean; onNew: () => void; onEdit: (b: Biocide) => void }) {
  const me = useMe();
  const list = useRows<Biocide>('biocides', { order: ['name', 'asc'] });
  const items = useRows<StockItem>('stock_items', {}, canUse(me, 'lager'));
  const { confirm, dialog } = useConfirm();
  const item = (id: string | null) => (id ? items.rows?.find((i) => i.id === id) : undefined);
  const rows = [...(list.rows ?? [])].sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, 'de'));

  async function remove(b: Biocide) {
    if (!(await confirm(`Mittel «${b.name}» löschen? Die bisherigen Einsätze bleiben im Nachweis erhalten. Tipp: «Nicht mehr im Einsatz» blendet es nur aus.`))) return;
    try {
      await backend.remove('biocides', b.id);
      if (b.sds_path) await backend.removeFile(b.sds_path).catch(() => undefined);
      toast('Mittel gelöscht.'); void list.reload();
    } catch (e) { toast((e as Error).message, true); }
  }
  async function sds(b: Biocide) { try { await openFile(b.sds_path!, b.sds_name ?? undefined); } catch (e) { toast((e as Error).message, true); } }

  if (!list.rows) return list.err ? <ErrorBox msg={list.err} /> : <Spinner />;
  if (!rows.length) {
    return (
      <Empty>
        <p><b>Noch keine Mittel.</b> Legen Sie die Mittel mit Zulassungsnummer, Wirkstoff und Sicherheitsdatenblatt an. Mit einem Lagerartikel verknüpft, bucht jeder Einsatz automatisch aus.</p>
        {edit ? <button className="btn pri" onClick={onNew}><Icon name="plus" size={18} />Neues Mittel</button> : <p className="muted small">Mittel anlegen dürfen Disposition und Admin.</p>}
      </Empty>
    );
  }
  return (
    <section className="card" aria-label="Mittel">
      <div className="moves">
        {rows.map((b) => {
          const it = item(b.stock_item_id);
          return (
            <div key={b.id} className="move">
              <div className="lmain">
                <b>{b.name}{!b.active && <span className="muted"> (nicht mehr im Einsatz)</span>}</b>
                <span className="muted small">{[b.approval_no, b.active_substance, b.product_type, `Einheit ${b.unit}`].filter(Boolean).join(' · ')}</span>
                {it && <span className="muted small">Im Lager: {it.name}, Bestand {qty(it.qty)} {it.unit}</span>}
              </div>
              {b.sds_path
                ? <button className="btn sm" onClick={() => void sds(b)} title={b.sds_date ? `Stand ${dmy(b.sds_date)}` : undefined}>Sicherheitsdatenblatt</button>
                : <span className="pill amber">Kein Sicherheitsdatenblatt</span>}
              {edit && <button className="btn sm" aria-label={`${b.name} bearbeiten`} onClick={() => onEdit(b)}>Bearbeiten</button>}
              {del && <button className="iconbtn" aria-label={`${b.name} löschen`} onClick={() => void remove(b)}><Icon name="trash" size={16} /></button>}
            </div>
          );
        })}
      </div>
      {dialog}
    </section>
  );
}

// ---------- Fachbewilligungen und Schulungen ----------
function Bewilligungen({ list, edit, del, onNew, onEdit, onChanged }: { list: Qualification[]; edit: boolean; del: boolean; onNew: () => void; onEdit: (q: Qualification) => void; onChanged: () => void }) {
  const me = useMe();
  const { name } = usePeople();
  const { confirm, dialog } = useConfirm();
  const day = today();
  const cur = current(list);
  const st = (n: number) => cur.filter((q) => qualState(q, day).level === n).length;
  const people = [...new Set(list.map((q) => q.profile_id))].sort((a, b) => (a === me.profile.id ? -1 : b === me.profile.id ? 1 : name(a).localeCompare(name(b), 'de')));
  const order = (q: Qualification) => QUAL_KINDS.findIndex((k) => k.key === q.kind);

  async function remove(q: Qualification) {
    if (!(await confirm(`«${q.title}» von ${name(q.profile_id)} löschen?`))) return;
    try {
      await backend.remove('qualifications', q.id);
      if (q.file_path) await backend.removeFile(q.file_path).catch(() => undefined);
      toast('Gelöscht.'); onChanged();
    } catch (e) { toast((e as Error).message, true); }
  }
  async function open(q: Qualification) { try { await openFile(q.file_path!, q.file_name ?? undefined); } catch (e) { toast((e as Error).message, true); } }

  if (!list.length) {
    return (
      <Empty>
        <p><b>Noch keine Bewilligungen erfasst.</b> Erfassen Sie Fachbewilligungen, Weiterbildungen und Ausweise mit Ablaufdatum. {SOON_TEXT}</p>
        <button className="btn pri" onClick={onNew}><Icon name="plus" size={18} />Bewilligung erfassen</button>
      </Empty>
    );
  }
  return (
    <>
      <div className="kpis">
        <div className="kpi"><span className="muted small">Gültig</span><b>{st(1) + st(0)}</b></div>
        <div className={'kpi' + (st(2) ? ' warnk' : '')}><span className="muted small">Läuft bald ab</span><b>{st(2)}</b></div>
        <div className={'kpi' + (st(3) ? ' warnk' : '')}><span className="muted small">Abgelaufen</span><b>{st(3)}</b></div>
        <div className="kpi"><span className="muted small">Personen</span><b>{people.length}</b></div>
      </div>
      {people.map((pid) => (
        <section key={pid} className="card" aria-label={name(pid)}>
          <h2>{pid === me.profile.id ? `${name(pid)} (Sie)` : name(pid)}</h2>
          <div className="moves">
            {list.filter((q) => q.profile_id === pid).sort((a, b) => order(a) - order(b) || a.title.localeCompare(b.title, 'de')).map((q) => {
              const s = qualState(q, day);
              const old = !cur.includes(q);
              return (
                <div key={q.id} className="move">
                  <div className="lmain">
                    <b>{q.title}</b>
                    <span className="muted small">{[kindLabel(q.kind), q.number && `Nr. ${q.number}`, q.issued_on && `ausgestellt am ${dmy(q.issued_on)}`, q.note].filter(Boolean).join(' · ')}</span>
                  </div>
                  <span className={`pill ${old ? '' : s.cls}`}>{old ? 'Ersetzt' : s.text}</span>
                  {q.file_path && <button className="btn sm" onClick={() => void open(q)}>Ausweis</button>}
                  {(edit || q.profile_id === me.profile.id) && <button className="btn sm" aria-label={`${q.title} bearbeiten`} onClick={() => onEdit(q)}>Bearbeiten</button>}
                  {(del || q.profile_id === me.profile.id) && <button className="iconbtn" aria-label={`${q.title} löschen`} onClick={() => void remove(q)}><Icon name="trash" size={16} /></button>}
                </div>
              );
            })}
          </div>
        </section>
      ))}
      <p className="muted small">{SOON_TEXT}{!edit && ' Sie sehen Ihre eigenen Bewilligungen. Die aller Mitarbeitenden sehen Disposition und Admin.'}</p>
      {dialog}
    </>
  );
}
const SOON_TEXT = '60 Tage vor dem Ablauf erscheint eine Meldung unter «Fällig».';
