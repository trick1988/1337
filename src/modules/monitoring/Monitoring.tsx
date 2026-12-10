import { useMemo, useState } from 'react';
import { Link, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Empty, FileButton, SearchBox, Tabs, useConfirm } from '../../components/kit';
import { ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { Customer, Plan, PlanItem, PlanPhoto, Site } from '../../lib/data';
import { prepareImage, type PreparedImage } from '../../lib/files';
import { useFileUrl, useRows } from '../../lib/hooks';
import { moduleByKey } from '../../lib/modules';
import type { ModProps } from '../../pages/ModulePage';
import { ArticleManager } from './articles';
import { PlanEditor } from './PlanEditor';
import { withdrawZonePlan } from './zones';

export default function Monitoring(p: ModProps) {
  return (
    <Routes>
      <Route index element={<List {...p} />} />
      <Route path=":id" element={<Editor {...p} />} />
    </Routes>
  );
}

function Thumb({ path, alt }: { path: string; alt: string }) {
  const url = useFileUrl(path);
  return <div className="thumb">{url ? <img src={url} alt={alt} loading="lazy" /> : <span className="spin" />}</div>;
}

function List({ edit }: ModProps) {
  const nav = useNavigate();
  const plans = useRows<Plan>('plans', { order: ['name', 'asc'] });
  const items = useRows<PlanItem>('plan_items');
  const customers = useRows<Customer>('customers', { order: ['name', 'asc'] });
  const sites = useRows<Site>('sites');
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<'alle' | 'plan' | 'karte'>('alle');
  const [up, setUp] = useState(false);
  const [arts, setArts] = useState(false);
  const stat = useMemo(() => {
    const m = new Map<string, { n: number; bad: number }>();
    (items.rows ?? []).forEach((i) => { const s = m.get(i.plan_id) ?? { n: 0, bad: 0 }; s.n++; if (i.status === 'befall' || i.status === 'defekt') s.bad++; m.set(i.plan_id, s); });
    return m;
  }, [items.rows]);
  const cName = (id: string | null) => customers.rows?.find((c) => c.id === id)?.name ?? '';
  const shown = (plans.rows ?? []).filter((p) => (kind === 'alle' || p.kind === kind) && (!q || `${p.name} ${cName(p.customer_id)}`.toLowerCase().includes(q.toLowerCase())));

  return (
    <AppShell title="Monitoringpläne & Karten" back="/" actions={edit && <>
      <button className="btn" onClick={() => setArts(true)} title="Eigene Artikel für die Pläne anlegen">Artikel</button>
      <button className="btn pri" onClick={() => setUp(true)}><Icon name="plus" size={18} /><span className="hide-s">Plan hochladen</span></button>
    </>}>
      <div className="toolbar">
        <Tabs label="Art" value={kind} onChange={setKind} items={[['alle', 'Alle'], ['plan', 'Gebäudepläne'], ['karte', 'Karten']]} />
        <SearchBox id="m-q" value={q} onChange={setQ} placeholder="Plan oder Kunde suchen" />
      </div>
      <ErrorBox msg={plans.err} />
      {!plans.rows && !plans.err && <Spinner />}
      {plans.rows && !plans.rows.length && <Empty icon={moduleByKey('monitoring')!.icon}>Noch keine Pläne.{edit && ' Laden Sie einen Gebäudeplan oder eine Karte hoch (Bild oder PDF).'}</Empty>}
      <div className="plans">
        {shown.map((p) => {
          const s = stat.get(p.id);
          return (
            <Link key={p.id} to={p.id} className="plan">
              <Thumb path={p.file_path} alt={p.name} />
              <div className="pinfo">
                <b>{p.name}</b>
                <span className="muted small">{p.kind === 'karte' ? 'Karte' : 'Gebäudeplan'}{cName(p.customer_id) ? ` · ${cName(p.customer_id)}` : ''}</span>
                <span className="row">
                  <span className="pill">{s?.n ?? 0} Fallen</span>
                  {s?.bad ? <span className="pill red">{s.bad} Befund{s.bad > 1 ? 'e' : ''}</span> : null}
                </span>
              </div>
            </Link>
          );
        })}
      </div>
      {arts && <ArticleManager edit={edit} onClose={() => setArts(false)} onChanged={() => undefined} />}
      {up && <UploadDialog customers={customers.rows ?? []} sites={sites.rows ?? []} onClose={() => setUp(false)} onDone={(p) => { setUp(false); toast('Plan hochgeladen. Jetzt Fallen setzen.'); nav(p.id); }} />}
    </AppShell>
  );
}

function UploadDialog({ customers, sites, onClose, onDone, initial }: { customers: Customer[]; sites: Site[]; onClose: () => void; onDone: (p: Plan) => void; initial?: Plan }) {
  const [img, setImg] = useState<PreparedImage | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [f, setF] = useState({ name: initial?.name ?? '', kind: initial?.kind ?? 'plan', customer_id: initial?.customer_id ?? '', site_id: initial?.site_id ?? '' });
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value, ...(k === 'customer_id' ? { site_id: '' } : {}) });

  async function pick(file: File) {
    setErr(null); setBusy(file.type === 'application/pdf' ? 'PDF wird umgewandelt …' : 'Bild wird vorbereitet …');
    try {
      const p = await prepareImage(file);
      setImg(p); setPreview(URL.createObjectURL(p.blob));
      if (!f.name) setF((o) => ({ ...o, name: file.name.replace(/\.\w+$/, '').replace(/[_-]+/g, ' ') }));
    } catch (e) { setErr((e as Error).message); } finally { setBusy(null); }
  }
  async function save() {
    if (!initial && !img) { setErr('Bitte zuerst ein Bild oder PDF wählen.'); return; }
    setBusy('Wird gespeichert …'); setErr(null);
    try {
      const meta = { name: f.name.trim(), kind: f.kind, customer_id: f.customer_id || null, site_id: f.site_id || null };
      if (initial) { await backend.update('plans', initial.id, meta); onDone({ ...initial, ...meta } as Plan); return; }
      const path = await backend.upload(img!.blob, img!.name);
      onDone(await backend.insert<Plan>('plans', { ...meta, file_path: path, width: img!.width, height: img!.height }));
    } catch (e) { setErr((e as Error).message); setBusy(null); }
  }
  return (
    <Modal title={initial ? 'Plan bearbeiten' : 'Plan oder Karte hochladen'} onClose={onClose} wide
      footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="plan" disabled={!!busy}>{busy ?? 'Speichern'}</button></>}>
      <form id="plan" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {!initial && (
          <div className={'drop' + (over ? ' over' : '')} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); const file = e.dataTransfer.files?.[0]; if (file && !busy) void pick(file); }}>
            {preview ? <img src={preview} alt="Vorschau" /> : <p className="muted">Gebäudeplan oder Karte als Bild (JPG, PNG) oder PDF. Bei PDFs wird die erste Seite verwendet. Für Karten z. B. einen Screenshot aus Google Earth oder map.geo.admin.ch. Am Computer können Sie die Datei auch hierher ziehen.</p>}
            <FileButton accept="image/*,application/pdf" onFile={(file) => void pick(file)} disabled={!!busy}>{img ? 'Andere Datei wählen' : 'Datei wählen'}</FileButton>
            {img && <span className="muted small">{img.width} × {img.height} Pixel</span>}
          </div>
        )}
        <div className="row2">
          <div className="fl"><label htmlFor="pl-n">Name *</label><input id="pl-n" required value={f.name} onChange={set('name')} placeholder="z. B. Bäckerei – Erdgeschoss" /></div>
          <div className="fl"><label htmlFor="pl-k">Art</label><select id="pl-k" value={f.kind} onChange={set('kind')}><option value="plan">Gebäudeplan (Fallen setzen)</option><option value="karte">Karte (Kontrollflächen zeichnen)</option></select></div>
        </div>
        <div className="row2">
          <div className="fl"><label htmlFor="pl-c">Kunde</label><select id="pl-c" value={f.customer_id} onChange={set('customer_id')}><option value="">–</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
          <div className="fl"><label htmlFor="pl-s">Einsatzort</label><select id="pl-s" value={f.site_id} onChange={set('site_id')} disabled={!f.customer_id}><option value="">–</option>{sites.filter((s) => s.customer_id === f.customer_id).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
        </div>
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}

function Editor({ edit, del: mayDel }: ModProps) {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const plan = useRows<Plan>('plans', { eq: { id } });
  const customers = useRows<Customer>('customers', { order: ['name', 'asc'] }, edit);
  const sites = useRows<Site>('sites', {}, edit);
  const [meta, setMeta] = useState(false);
  const [pdf, setPdf] = useState(false);
  const { confirm, dialog } = useConfirm();
  const p = plan.rows?.[0];
  if (plan.rows && !p) return <AppShell title="Plan" back="/m/monitoring"><Empty>Plan nicht gefunden.</Empty></AppShell>;
  if (!p) return <AppShell title="Plan" back="/m/monitoring"><ErrorBox msg={plan.err} />{!plan.err && <Spinner />}</AppShell>;
  async function del() {
    if (!(await confirm(`Plan «${p!.name}» mit allen Fallen, Flächen und Fotos löschen?`))) return;
    try {
      const photos = await backend.list<PlanPhoto>('plan_item_photos', { eq: { plan_id: p!.id } }).catch(() => [] as PlanPhoto[]);
      // Zonenpläne der zuständigen Personen samt PDF entfernen (sonst verschwänden nur die Einträge unter «Dokumente»)
      await withdrawZonePlan(p!.id).catch(() => undefined);
      await backend.remove('plans', p!.id);
      await Promise.all([p!.file_path, ...photos.map((x) => x.file_path)].map((f) => backend.removeFile(f).catch(() => undefined)));
      toast('Plan gelöscht.'); nav('/m/monitoring');
    }
    catch (e) { toast((e as Error).message, true); }
  }
  return (
    <AppShell title={p.name} back="/m/monitoring" full actions={<>
      <button className="btn hide-s" onClick={() => window.print()}><Icon d="M6 9V3h12v6M6 18H4v-7h16v7h-2M7 14h10v7H7z" size={18} />Drucken</button>
      <button className="btn" onClick={() => setPdf(true)} title="Plan mit allen Fallen als PDF für den Kunden"><Icon d="M14 3H6v18h12V7zM14 3v4h4M9 13h6M9 17h4" size={18} />PDF</button>
      {edit && <button className="btn" onClick={() => setMeta(true)}>Angaben</button>}
    </>}>
      <PlanEditor plan={p} edit={edit} pdf={pdf} setPdf={setPdf} />
      {edit && mayDel && <div className="noprint"><button className="btn danger sm" onClick={() => void del()}>Plan löschen</button></div>}
      {meta && customers.rows && sites.rows && <UploadDialog initial={p} customers={customers.rows} sites={sites.rows} onClose={() => setMeta(false)} onDone={() => { setMeta(false); toast('Gespeichert.'); void plan.reload(); }} />}
      {dialog}
    </AppShell>
  );
}
