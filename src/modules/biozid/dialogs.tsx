// Dialoge des Biozid-Nachweises: Einsatz erfassen (auch aus dem Rapport und dem Auftrag), Mittel mit Sicherheitsdatenblatt,
// Fachbewilligung oder Schulung. Die Regeln (Rechte, festgehaltene Angaben, Lagerbuchung) prüft die Datenbank (0027_biozid.sql).
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { Icon } from '../../components/Icon';
import { FileButton, useConfirm } from '../../components/kit';
import { ErrorBox, Modal, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import { QUAL_KINDS, type Biocide, type BiocideUse, type Customer, type Job, type QualKind, type Qualification, type Site, type StockItem } from '../../lib/data';
import { prepareDocument } from '../../lib/files';
import { usePeople, useRows } from '../../lib/hooks';
import { canDelete, canUse } from '../../lib/modules';
import { clean, today } from '../shared';
import { METHODS, PESTS, PRODUCT_TYPES, dmy, permitOn, qty } from './biozid';

const num = (s: string) => Number(s.replace(',', '.').replace(/[’'\s]/g, ''));

/** Einsatz eines Mittels erfassen oder ändern. Mit job: Kunde und Einsatzort kommen aus dem Auftrag. */
export function UseDialog({ initial, job, customerId, onClose, onDone }: { initial?: BiocideUse; job?: Job; customerId?: string; onClose: () => void; onDone: (u: BiocideUse) => void }) {
  const me = useMe();
  const edit = canUse(me, 'biozid', true);
  const { active, name } = usePeople();
  const biocides = useRows<Biocide>('biocides', { order: ['name', 'asc'] });
  // Aus dem Auftrag: Kunde und Einsatzort setzt die Datenbank (ein Auftrag ohne Kunden lässt die Wahl)
  const fixedPlace = !!job?.customer_id || !!initial?.job_id;
  const customers = useRows<Customer>('customers', { order: ['name', 'asc'] }, !fixedPlace);
  const sites = useRows<Site>('sites', {}, !fixedPlace);
  const quals = useRows<Qualification>('qualifications');
  const past = useRows<BiocideUse>('biocide_uses', { order: ['date', 'desc'], limit: 300 });
  const [f, setF] = useState({
    biocide_id: initial?.biocide_id ?? '', qty: initial ? String(Number(initial.qty)).replace('.', ',') : '', date: initial?.date ?? (job && job.date <= today() ? job.date : today()),
    customer_id: initial?.customer_id ?? job?.customer_id ?? customerId ?? '', site_id: initial?.site_id ?? job?.site_id ?? '',
    location: initial?.location ?? '', pest: initial?.pest ?? '', method: initial?.method ?? '', profile_id: initial?.profile_id ?? me.profile.id, note: initial?.note ?? ''
  });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((o) => ({ ...o, [k]: e.target.value, ...(k === 'customer_id' ? { site_id: '' } : {}) }));
  const list = (biocides.rows ?? []).filter((b) => b.active || b.id === f.biocide_id);
  const b = list.find((x) => x.id === f.biocide_id);
  const custSites = (sites.rows ?? []).filter((s) => s.customer_id === f.customer_id).sort((a, c) => a.name.localeCompare(c.name));
  // Einsatzstellen, die bei diesem Kunden schon vorkamen
  const spots = useMemo(() => [...new Set((past.rows ?? []).filter((u) => u.customer_id === f.customer_id && u.location).map((u) => u.location!))].slice(0, 30), [past.rows, f.customer_id]);
  // Hinweis, wenn für die Person keine gültige Fachbewilligung erfasst ist (nur wenn man ihre Bewilligungen sieht)
  const seesQuals = f.profile_id === me.profile.id || edit;
  const permit = quals.rows && seesQuals ? permitOn(quals.rows, f.profile_id, f.date) : null;
  const n = num(f.qty);

  async function save() {
    setErr(null);
    if (!b) { setErr('Bitte ein Mittel wählen.'); return; }
    if (!Number.isFinite(n) || n <= 0) { setErr('Bitte die Menge eingeben.'); return; }
    if (!fixedPlace && !f.customer_id && !f.location.trim()) { setErr('Bitte einen Kunden oder die Einsatzstelle angeben.'); return; }
    setBusy(true);
    try {
      const row = clean({
        biocide_id: b.id, qty: n, date: f.date, location: f.location, pest: f.pest, method: f.method, note: f.note,
        ...(fixedPlace ? {} : { customer_id: f.customer_id, site_id: f.site_id }),
        ...(job && !initial ? { job_id: job.id } : {}),
        ...(edit ? { profile_id: f.profile_id || me.profile.id } : initial ? {} : { profile_id: me.profile.id })
      });
      if (initial) { await backend.update('biocide_uses', initial.id, row); onDone({ ...initial, ...row } as BiocideUse); }
      else onDone(await backend.insert<BiocideUse>('biocide_uses', row));
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  return (
    <Modal title={initial ? 'Einsatz ändern' : 'Mittel erfassen'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="bu" disabled={busy || !list.length}>Speichern</button></>}>
      <form id="bu" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {biocides.rows && !list.length && <p className="warn">Noch keine Mittel erfasst. {edit ? 'Legen Sie sie im Biozid-Nachweis unter «Mittel» an.' : 'Bitte die Disposition oder den Admin, die Mittel im Biozid-Nachweis anzulegen.'}</p>}
        <div className="fl"><label htmlFor="bu-b">Mittel *</label>
          <select id="bu-b" required value={f.biocide_id} onChange={set('biocide_id')}>
            <option value="">– Mittel wählen –</option>
            {list.map((x) => <option key={x.id} value={x.id}>{x.name}{x.approval_no ? ` (${x.approval_no})` : ''}</option>)}
          </select>
          {b && <span className="muted small">{[b.active_substance, b.product_type, b.stock_item_id && canUse(me, 'lager') ? 'wird im Lager ausgebucht' : null].filter(Boolean).join(' · ')}</span>}
        </div>
        <div className="row2">
          <div className="fl"><label htmlFor="bu-q">Menge{b ? ` (${b.unit})` : ''} *</label><input id="bu-q" required inputMode="decimal" value={f.qty} onChange={set('qty')} placeholder={b?.unit === 'Stk.' ? 'z. B. 4' : 'z. B. 150'} /></div>
          <div className="fl"><label htmlFor="bu-d">Datum</label><input id="bu-d" type="date" required value={f.date} max={today()} onChange={set('date')} /></div>
        </div>
        {fixedPlace ? (
          <p className="muted small">Kunde und Einsatzort kommen aus dem Auftrag{job ? ` «${job.title}»` : ''}.</p>
        ) : (
          <div className="row2">
            <div className="fl"><label htmlFor="bu-c">Kunde</label>
              <select id="bu-c" value={f.customer_id} onChange={set('customer_id')}><option value="">– ohne Kunde (eigener Betrieb) –</option>{(customers.rows ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
            <div className="fl"><label htmlFor="bu-s">Einsatzort</label>
              <select id="bu-s" value={f.site_id} onChange={set('site_id')} disabled={!custSites.length}><option value="">{custSites.length ? '– Einsatzort wählen –' : '–'}</option>{custSites.map((s) => <option key={s.id} value={s.id}>{s.name}{s.street && s.street !== s.name ? `, ${s.street}` : ''}</option>)}</select></div>
          </div>
        )}
        <div className="fl"><label htmlFor="bu-l">Einsatzstelle</label><input id="bu-l" list="bu-ll" maxLength={200} value={f.location} onChange={set('location')} placeholder="z. B. Lager hinten, Köderstation 3" />
          <datalist id="bu-ll">{spots.map((x) => <option key={x} value={x} />)}</datalist></div>
        <div className="row2">
          <div className="fl"><label htmlFor="bu-p">Zielorganismus</label><input id="bu-p" list="bu-pl" maxLength={100} value={f.pest} onChange={set('pest')} placeholder="z. B. Hausmaus" />
            <datalist id="bu-pl">{PESTS.map((x) => <option key={x} value={x} />)}</datalist></div>
          <div className="fl"><label htmlFor="bu-m">Ausbringung</label><input id="bu-m" list="bu-ml" maxLength={100} value={f.method} onChange={set('method')} placeholder="z. B. Köderstation" />
            <datalist id="bu-ml">{METHODS.map((x) => <option key={x} value={x} />)}</datalist></div>
        </div>
        {edit && (
          <div className="fl"><label htmlFor="bu-a">Anwender/in</label>
            <select id="bu-a" value={f.profile_id} onChange={set('profile_id')}>{active.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}{initial?.profile_id && !active.some((p) => p.id === initial.profile_id) && <option value={initial.profile_id}>{initial.applicator ?? name(initial.profile_id)}</option>}</select></div>
        )}
        {quals.rows && seesQuals && f.profile_id && !permit && <p className="warn">Für {f.profile_id === me.profile.id ? 'Sie' : name(f.profile_id)} ist am {dmy(f.date)} keine gültige Fachbewilligung erfasst.</p>}
        <div className="fl"><label htmlFor="bu-n">Bemerkung</label><input id="bu-n" maxLength={300} value={f.note} onChange={set('note')} placeholder="z. B. Köder ersetzt, Befall gering" /></div>
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}

/** Mittel anlegen oder ändern, Sicherheitsdatenblatt hochladen, optional mit einem Lagerartikel verknüpfen */
export function BiocideDialog({ initial, onClose, onDone }: { initial?: Biocide; onClose: () => void; onDone: (b: Biocide) => void }) {
  const me = useMe();
  const items = useRows<StockItem>('stock_items', { order: ['name', 'asc'] }, canUse(me, 'lager'));
  const [f, setF] = useState({
    name: initial?.name ?? '', approval_no: initial?.approval_no ?? '', active_substance: initial?.active_substance ?? '', product_type: initial?.product_type ?? '',
    unit: initial?.unit ?? 'g', stock_item_id: initial?.stock_item_id ?? '', sds_date: initial?.sds_date ?? '', notes: initial?.notes ?? '', active: initial?.active ?? true
  });
  const [sds, setSds] = useState<{ blob: Blob; name: string } | null>(null);
  const [dropSds, setDropSds] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((o) => ({ ...o, [k]: e.target.value }));
  const item = (items.rows ?? []).find((i) => i.id === f.stock_item_id);

  async function pick(file: File) {
    setErr(null);
    try { setSds(await prepareDocument(file)); setDropSds(false); } catch (e) { setErr((e as Error).message); }
  }
  async function save() {
    setErr(null);
    if (!f.name.trim()) { setErr('Bitte den Namen des Mittels eingeben.'); return; }
    setBusy(true);
    let path: string | null = null;
    try {
      if (sds) path = await backend.upload(sds.blob, sds.name);
      const file = path ? { sds_path: path, sds_name: sds!.name, sds_date: f.sds_date || today() } : dropSds ? { sds_path: null, sds_name: null, sds_date: null } : { sds_date: f.sds_date || null };
      const row = { ...clean({ name: f.name, approval_no: f.approval_no, active_substance: f.active_substance, product_type: f.product_type, unit: item?.unit ?? (f.unit.trim() || 'g'), notes: f.notes }),
        stock_item_id: f.stock_item_id || null, active: f.active, ...file };
      let out: Biocide;
      if (initial) { await backend.update('biocides', initial.id, row); out = { ...initial, ...row } as Biocide; }
      else out = await backend.insert<Biocide>('biocides', row);
      // Altes Sicherheitsdatenblatt aufräumen (gehört jetzt zu keinem Mittel mehr)
      if (initial?.sds_path && (path || dropSds)) await backend.removeFile(initial.sds_path).catch(() => undefined);
      onDone(out);
    } catch (e) {
      if (path) await backend.removeFile(path).catch(() => undefined);
      setErr((e as Error).message); setBusy(false);
    }
  }
  return (
    <Modal title={initial ? 'Mittel bearbeiten' : 'Neues Mittel'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="bc" disabled={busy}>Speichern</button></>}>
      <form id="bc" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="fl"><label htmlFor="bc-n">Name des Produkts *</label><input id="bc-n" required maxLength={120} value={f.name} onChange={set('name')} placeholder="z. B. Rodentizid Paste Difenacoum" /></div>
        <div className="row2">
          <div className="fl"><label htmlFor="bc-z">Zulassungsnummer</label><input id="bc-z" maxLength={40} value={f.approval_no} onChange={set('approval_no')} placeholder="z. B. CHZB1234" /></div>
          <div className="fl"><label htmlFor="bc-t">Produktart</label><input id="bc-t" list="bc-tl" maxLength={80} value={f.product_type} onChange={set('product_type')} placeholder="z. B. PT14 Rodentizide" />
            <datalist id="bc-tl">{PRODUCT_TYPES.map((x) => <option key={x} value={x} />)}</datalist></div>
        </div>
        <div className="fl"><label htmlFor="bc-w">Wirkstoff und Gehalt</label><input id="bc-w" maxLength={200} value={f.active_substance} onChange={set('active_substance')} placeholder="z. B. Difenacoum 0.005 %" /></div>
        {canUse(me, 'lager') && (
          <div className="fl"><label htmlFor="bc-i">Artikel im Lager (optional)</label>
            <select id="bc-i" value={f.stock_item_id} onChange={set('stock_item_id')}><option value="">– nicht verknüpft –</option>{(items.rows ?? []).map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}</select>
            <span className="muted small">Verknüpft: Jeder erfasste Einsatz bucht die Menge automatisch aus dem Lager aus. Die Einheit ist dann die des Lagerartikels.</span></div>
        )}
        {!item && <div className="fl"><label htmlFor="bc-u">Einheit</label><input id="bc-u" list="bc-ul" maxLength={20} value={f.unit} onChange={set('unit')} />
          <datalist id="bc-ul">{['g', 'kg', 'ml', 'l', 'Stk.', 'Köder', 'Kartusche', 'Dose'].map((u) => <option key={u} value={u} />)}</datalist></div>}
        <div className="fl"><span className="flab">Sicherheitsdatenblatt</span>
          <div className="row wrap">
            {initial?.sds_path && !dropSds && !sds && <span className="small">{initial.sds_name ?? 'Sicherheitsdatenblatt'}{initial.sds_date ? `, Stand ${dmy(initial.sds_date)}` : ''}</span>}
            {sds && <span className="small">{sds.name}</span>}
            <FileButton className="btn sm" accept="application/pdf,image/*" onFile={(file) => void pick(file)}>{initial?.sds_path || sds ? 'Ersetzen' : 'PDF hochladen'}</FileButton>
            {initial?.sds_path && !dropSds && !sds && <button type="button" className="linkbtn small" onClick={() => setDropSds(true)}>Entfernen</button>}
            {dropSds && <span className="muted small">Wird beim Speichern entfernt.</span>}
          </div>
        </div>
        {(initial?.sds_path || sds) && !dropSds && <div className="fl"><label htmlFor="bc-sd">Stand des Sicherheitsdatenblatts</label><input id="bc-sd" type="date" value={f.sds_date} max={today()} onChange={set('sds_date')} /></div>}
        <div className="fl"><label htmlFor="bc-x">Notizen</label><textarea id="bc-x" rows={2} maxLength={500} value={f.notes} onChange={set('notes')} placeholder="Lieferant, Lagerung, Gegenmittel" /></div>
        {initial && <label className="row"><input type="checkbox" checked={!f.active} onChange={(e) => setF((o) => ({ ...o, active: !e.target.checked }))} />Nicht mehr im Einsatz (in der Auswahl ausblenden, der Nachweis bleibt)</label>}
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}

/** Fachbewilligung, Schulung oder Ausweis einer Person erfassen oder ändern (mit Scan oder PDF) */
export function QualDialog({ initial, profileId, onClose, onDone }: { initial?: Qualification; profileId?: string; onClose: () => void; onDone: () => void }) {
  const me = useMe();
  const edit = canUse(me, 'biozid', true);
  const { active } = usePeople();
  const [f, setF] = useState({
    profile_id: initial?.profile_id ?? profileId ?? me.profile.id, kind: (initial?.kind ?? 'fachbewilligung') as QualKind,
    title: initial?.title ?? 'Fachbewilligung Schädlingsbekämpfung', number: initial?.number ?? '', issued_on: initial?.issued_on ?? '', valid_until: initial?.valid_until ?? '', note: initial?.note ?? ''
  });
  const [file, setFile] = useState<{ blob: Blob; name: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((o) => ({ ...o, [k]: e.target.value }));
  const TITLES: Record<QualKind, string[]> = {
    fachbewilligung: ['Fachbewilligung Schädlingsbekämpfung', 'Fachbewilligung Holzschutz', 'Fachbewilligung Desinfektion', 'Fachbewilligung Begasung'],
    schulung: ['Weiterbildung Rodentizide', 'Weiterbildung Schädlingsbekämpfung', 'Erste Hilfe', 'Arbeitssicherheit'],
    ausweis: ['Staplerausweis', 'Hebebühnenausweis', 'Führerausweis Kat. B'], andere: []
  };
  async function pick(x: File) { setErr(null); try { setFile(await prepareDocument(x)); } catch (e) { setErr((e as Error).message); } }
  async function save() {
    setErr(null);
    if (!f.title.trim()) { setErr('Bitte die Bezeichnung eingeben.'); return; }
    if (f.issued_on && f.valid_until && f.valid_until < f.issued_on) { setErr('Das Ablaufdatum liegt vor dem Ausstellungsdatum.'); return; }
    setBusy(true);
    let path: string | null = null;
    try {
      if (file) path = await backend.upload(file.blob, file.name);
      const row = { ...clean({ kind: f.kind, title: f.title, number: f.number, note: f.note }), issued_on: f.issued_on || null, valid_until: f.valid_until || null,
        ...(path ? { file_path: path, file_name: file!.name } : {}) };
      if (initial) await backend.update('qualifications', initial.id, row);
      else await backend.insert('qualifications', { ...row, profile_id: f.profile_id });
      if (path && initial?.file_path) await backend.removeFile(initial.file_path).catch(() => undefined);
      toast('Gespeichert.');
      onDone();
    } catch (e) {
      if (path) await backend.removeFile(path).catch(() => undefined);
      setErr((e as Error).message); setBusy(false);
    }
  }
  return (
    <Modal title={initial ? 'Bewilligung bearbeiten' : 'Bewilligung oder Schulung erfassen'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="qd" disabled={busy}>Speichern</button></>}>
      <form id="qd" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {edit && !initial && (
          <div className="fl"><label htmlFor="qd-p">Person</label>
            <select id="qd-p" value={f.profile_id} onChange={set('profile_id')}>{active.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></div>
        )}
        <div className="row2">
          <div className="fl"><label htmlFor="qd-k">Art</label>
            <select id="qd-k" value={f.kind} onChange={(e) => { const k = e.target.value as QualKind; setF((o) => ({ ...o, kind: k, title: initial ? o.title : TITLES[k][0] ?? '' })); }}>
              {QUAL_KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}</select></div>
          <div className="fl"><label htmlFor="qd-nr">Nummer</label><input id="qd-nr" maxLength={60} value={f.number} onChange={set('number')} placeholder="Ausweis- oder Bewilligungsnummer" /></div>
        </div>
        <div className="fl"><label htmlFor="qd-t">Bezeichnung *</label><input id="qd-t" list="qd-tl" required maxLength={150} value={f.title} onChange={set('title')} />
          <datalist id="qd-tl">{TITLES[f.kind].map((x) => <option key={x} value={x} />)}</datalist></div>
        <div className="row2">
          <div className="fl"><label htmlFor="qd-i">Ausgestellt am</label><input id="qd-i" type="date" value={f.issued_on} max={today()} onChange={set('issued_on')} /></div>
          <div className="fl"><label htmlFor="qd-v">Gültig bis</label><input id="qd-v" type="date" value={f.valid_until} onChange={set('valid_until')} /><span className="muted small">Leer = unbefristet. Vor dem Ablauf erscheint eine Meldung unter «Fällig».</span></div>
        </div>
        <div className="fl"><span className="flab">Ausweis oder Bestätigung (optional)</span>
          <div className="row wrap">
            {initial?.file_name && !file && <span className="small">{initial.file_name}</span>}
            {file && <span className="small">{file.name}</span>}
            <FileButton className="btn sm" accept="application/pdf,image/*" onFile={(x) => void pick(x)}>{initial?.file_path || file ? 'Ersetzen' : 'Foto oder PDF'}</FileButton>
          </div>
        </div>
        <div className="fl"><label htmlFor="qd-n">Bemerkung</label><input id="qd-n" maxLength={300} value={f.note} onChange={set('note')} /></div>
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}

/** Karte im Auftrag: eingesetzte Mittel dieses Auftrags, erfassen, ändern und (eigene am ersten Tag) löschen */
export function JobBiocides({ job }: { job: Job }) {
  const me = useMe();
  const edit = canUse(me, 'biozid', true), del = canDelete(me, 'biozid');
  const uses = useRows<BiocideUse>('biocide_uses', { eq: { job_id: job.id }, order: ['created_at', 'asc'] });
  const [dlg, setDlg] = useState<{ initial?: BiocideUse } | null>(null);
  const { confirm, dialog } = useConfirm();
  async function remove(u: BiocideUse) {
    if (!(await confirm(`${qty(u.qty)} ${u.unit} ${u.product} aus dem Nachweis löschen?${u.stock_move_id ? ' Die Menge wird ins Lager zurückgebucht.' : ''}`))) return;
    try { await backend.remove('biocide_uses', u.id); toast('Gelöscht.'); void uses.reload(); } catch (e) { toast((e as Error).message, true); }
  }
  return (
    <section className="card">
      <div className="sechead"><h2>Eingesetzte Mittel (Biozide)</h2><button className="btn sm" onClick={() => setDlg({})}>Mittel erfassen</button></div>
      {uses.rows && !uses.rows.length && <p className="muted">Noch kein Mittel erfasst.</p>}
      <div className="moves">
        {(uses.rows ?? []).map((u) => (
          <div key={u.id} className="move">
            <span className="lmain"><b>{qty(u.qty)} {u.unit} {u.product}</b><span className="muted small">{[u.approval_no, u.location, u.pest, u.method, u.applicator].filter(Boolean).join(' · ')}</span></span>
            {edit && <button className="btn sm" aria-label={`${u.product} ändern`} onClick={() => setDlg({ initial: u })}>Ändern</button>}
            {(del || (u.created_by === me.profile.id && Date.now() - Date.parse(u.created_at) < 864e5)) && <button className="iconbtn" aria-label={`${u.product} löschen`} onClick={() => void remove(u)}><Icon name="trash" size={16} /></button>}
          </div>
        ))}
      </div>
      {job.customer_id && <p className="muted small"><Link to={`/m/biozid?kunde=${job.customer_id}`}>Biozid-Nachweis dieses Kunden</Link></p>}
      {dlg && <UseDialog job={job} initial={dlg.initial} onClose={() => setDlg(null)} onDone={(u) => { setDlg(null); toast(dlg.initial ? 'Gespeichert.' : `Erfasst: ${qty(u.qty)} ${u.unit} ${u.product}.`); void uses.reload(); }} />}
      {dialog}
    </section>
  );
}
