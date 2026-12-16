import { useEffect, useRef, useState } from 'react';
import { useMe } from '../../auth/AuthContext';
import { Icon } from '../../components/Icon';
import { addr, FileButton, useConfirm } from '../../components/kit';
import { ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend, isDemo } from '../../lib/backend';
import { articleFallback, assetLook, isAssetKey, crewOf, sortRates, type CompanySettings, type Customer, type FlatRate, type Job, type Plan, type PlanArticle, type PlanItem, type Site, type StockItem, type StockMove, type BiocideUse } from '../../lib/data';
import { imageForPdf, reportPhoto } from '../../lib/files';
import { dateCH } from '../../lib/format';
import { companyLogo, type Logo } from '../../lib/logo';
import { ADDRESS_LINE, ADDRESS_Y, letterhead } from '../../lib/pdfHead';
import { usePeople } from '../../lib/hooks';
import { canUse } from '../../lib/modules';
import { qty as bioQty } from '../biozid/biozid';
import { UseDialog } from '../biozid/dialogs';
import { BookDialog, qtyFmt } from '../lager/dialogs';
import { hours, toMin } from '../shared';
import { billError, billPayload, BillPicker, billSummary, startBill, type BillState } from './BillPicker';
import { emptySel, mailOn, notifyText, NotifyPicker, selError, sendNotify, usePickPeople, type NotifyOpts, type NotifySel } from './Notify';

interface Ctx { customer?: Customer; site?: Site; rates: FlatRate[]; st: CompanySettings | null; moves: { name: string; unit: string; qty: number }[]; biocides?: BiocideUse[]; checks?: { total: number; bad: { code: string; label: string; status: string; note: string | null }[] } }

/** Daten für den Rapport sammeln (was die Person sehen darf) */
async function loadCtx(job: Job, me: ReturnType<typeof useMe>): Promise<Ctx> {
  const safe = <T,>(p: Promise<T[]>) => p.catch(() => [] as T[]);
  const [cs, ss, rates, sts] = await Promise.all([
    job.customer_id ? safe(backend.list<Customer>('customers', { eq: { id: job.customer_id } })) : Promise.resolve([]),
    job.site_id ? safe(backend.list<Site>('sites', { eq: { id: job.site_id } })) : Promise.resolve([]),
    // Pauschalen und Ansätze nur für «Rapport mit Rechnung» beim Kunden
    job.billing === 'rechnung' && job.customer_id ? safe(backend.list<FlatRate>('flat_rates')) : Promise.resolve([]),
    // Firmenangaben: Ansätze für die Abrechnung, Telefon und E-Mail für den Briefkopf
    safe(backend.list<CompanySettings>('company_settings'))
  ]);
  let moves: Ctx['moves'] = [];
  if (canUse(me, 'lager')) {
    const [mv, items] = await Promise.all([safe(backend.list<StockMove>('stock_moves', { eq: { job_id: job.id } })), safe(backend.list<StockItem>('stock_items'))]);
    const sum = new Map<string, number>();
    mv.forEach((m) => sum.set(m.item_id, (sum.get(m.item_id) ?? 0) - Number(m.qty)));
    moves = [...sum].filter(([, q]) => q > 0).map(([id, qty]) => { const it = items.find((i) => i.id === id); return { name: it?.name ?? 'Artikel', unit: it?.unit ?? '', qty }; });
  }
  // Eingesetzte Mittel aus dem Biozid-Nachweis (0027_biozid.sql)
  const biocides = canUse(me, 'biozid') ? await safe(backend.list<BiocideUse>('biocide_uses', { eq: { job_id: job.id }, order: ['created_at', 'asc'] })) : undefined;
  let checks: Ctx['checks'];
  if (job.site_id && canUse(me, 'monitoring')) {
    const plans = await safe(backend.list<Plan>('plans', { eq: { site_id: job.site_id } }));
    if (plans.length) {
      const [lists, arts] = await Promise.all([Promise.all(plans.map((p) => safe(backend.list<PlanItem>('plan_items', { eq: { plan_id: p.id } })))), safe(backend.list<PlanArticle>('plan_articles'))]);
      const items = lists.flat();
      const artName = (k: string) => arts.find((a) => a.key === k)?.name ?? articleFallback(k).name;
      checks = {
        // Fahrzeuge und Maschinen im Plan (0035_plan_objekte.sql) zählen nicht als Fallen, ein Defekt erscheint aber im Rapport
        total: items.filter((i) => !isAssetKey(i.article)).length,
        bad: items.filter((i) => i.status === 'befall' || i.status === 'defekt')
          .map((i) => ({ code: i.code, label: isAssetKey(i.article) ? i.ref_name || assetLook(i.article).name : artName(i.article), status: i.status === 'befall' ? 'Befall' : 'Defekt', note: i.note }))
      };
    }
  }
  return { customer: cs[0], site: ss[0], rates: sortRates(rates), st: sts[0] ?? null, moves, biocides, checks };
}

/** Unterschrift klein und als JPEG (weisser Grund), damit der Rapport nur wenige KB gross wird */
function sigImage(c: HTMLCanvasElement) {
  const o = document.createElement('canvas'); o.width = 490; o.height = 154; // 70 × 22 mm
  const g = o.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, o.width, o.height);
  const k = Math.min(o.width / c.width, o.height / c.height);
  g.drawImage(c, 0, 0, c.width * k, c.height * k);
  return o.toDataURL('image/jpeg', 0.85);
}

/** Unterschrift mit Finger oder Maus */
function SignaturePad({ onChange }: { onChange: (dataUrl: string | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const dirty = useRef(false);
  useEffect(() => {
    const c = ref.current!; const r = c.getBoundingClientRect(); const k = window.devicePixelRatio || 1;
    c.width = r.width * k; c.height = r.height * k;
    const g = c.getContext('2d')!; g.scale(k, k); g.lineWidth = 2.2; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#12294A';
  }, []);
  const pos = (e: React.PointerEvent) => { const r = ref.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] as const; };
  const clear = () => { const c = ref.current!; c.getContext('2d')!.clearRect(0, 0, c.width, c.height); dirty.current = false; onChange(null); };
  return (
    <div className="sig">
      <canvas ref={ref} aria-label="Unterschrift Kunde"
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drawing.current = true; const g = ref.current!.getContext('2d')!; const [x, y] = pos(e); g.beginPath(); g.moveTo(x, y); }}
        onPointerMove={(e) => { if (!drawing.current) return; const g = ref.current!.getContext('2d')!; const [x, y] = pos(e); g.lineTo(x, y); g.stroke(); dirty.current = true; }}
        onPointerUp={() => { drawing.current = false; if (dirty.current) onChange(sigImage(ref.current!)); }} />
      <span className="sigline">Unterschrift Kunde</span>
      <button type="button" className="linkbtn small" onClick={clear}>Löschen</button>
    </div>
  );
}

interface Rep { work: string; finding: string; start: string; end: string; signer: string; sig: string | null }
/** Foto im Rapport: JPEG als Data-URL, Grösse in Pixeln, Beschriftung frei */
interface Photo { id: string; data: string; w: number; h: number; caption: string }
const MAX_PHOTOS = 12;
/** Grösster Rapport, den der Speicher annimmt (Server 10 MB, Demo 2.5 MB), mit etwas Reserve */
const MAX_PDF = isDemo ? 2.4e6 : 9.5e6;

/** Rapport als PDF (A4) erstellen. jsPDF wird erst hier geladen. */
async function buildPdf(job: Job, ctx: Ctx, r: Rep, company: { name: string; address: string | null }, tech: string, logo: Logo | null, photos: Photo[] = [], billText = 'Die Rechnung folgt separat.') {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  const L = 18, W = 174, navy = [18, 41, 74] as const, blue = [37, 99, 235] as const;
  let y = 20;
  const need = (h: number) => { if (y + h > 280) { doc.addPage(); y = 20; } };
  const text = (t: string, size = 10, bold = false, color: readonly number[] = navy) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(color[0], color[1], color[2]);
    const lines = doc.splitTextToSize(t, W) as string[];
    lines.forEach((l) => { need(size * 0.45); doc.text(l, L, y); y += size * 0.45; });
  };
  const head = (t: string) => { y += 4; need(10); doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(blue[0], blue[1], blue[2]); doc.text(t.toUpperCase(), L, y); y += 6; };

  const col = (x: number, title: string, lines: string[]) => {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(90, 105, 125); doc.text(title.toUpperCase(), x, y);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10.5); doc.setTextColor(navy[0], navy[1], navy[2]);
    lines.filter(Boolean).forEach((l, i) => doc.text(doc.splitTextToSize(l, 82)[0] as string, x, y + 5.5 + i * 5));
    return lines.filter(Boolean).length;
  };
  const c = ctx.customer, s = ctx.site;
  const custLines = c ? [c.name, c.street ?? '', [c.zip, c.city].filter(Boolean).join(' ')] : ['–'];
  const siteLines = s ? [s.name !== s.street ? s.name : '', s.street ?? '', [s.zip, s.city].filter(Boolean).join(' '), job.contact_name ? `Vor Ort: ${job.contact_name}${job.contact_phone ? ', ' + job.contact_phone : ''}` : ''] : ['–'];

  if (logo) {
    // Wie Rechnung und Offerte: Logo oben links mit Abstand, Firmenname und Kontakt auf Höhe der Kundenadresse rechts (Zeile für Zeile)
    const st = ctx.st;
    const contact = [company.address, [st?.phone, st?.email].filter(Boolean).join(' · '), st?.website].filter(Boolean) as string[];
    const lineY = letterhead(doc, L, company, contact, logo);
    const AX = 118, cust = custLines.filter(Boolean);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(90, 105, 125); doc.text('RECHNUNGSNEHMER', AX, ADDRESS_Y - 6);
    doc.setFontSize(10.5); doc.setTextColor(navy[0], navy[1], navy[2]);
    cust.forEach((l, k) => { doc.setFont('helvetica', k === 0 && c ? 'bold' : 'normal'); doc.text(doc.splitTextToSize(l, L + W - AX)[0] as string, AX, ADDRESS_Y + k * ADDRESS_LINE); });
    y = Math.max(lineY, ADDRESS_Y + (cust.length - 1) * ADDRESS_LINE) + 13;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(18); doc.setTextColor(navy[0], navy[1], navy[2]); doc.text('Arbeitsrapport', L, y);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(90, 105, 125);
    doc.text(`${dateCH(job.date)} · ${r.start}–${r.end}`, L + W, y, { align: 'right' });
    y += 4; doc.setDrawColor(blue[0], blue[1], blue[2]); doc.setLineWidth(0.6); doc.line(L, y, L + W, y); y += 8;
    const n = col(L, 'Einsatzort', siteLines);
    y += 6 + n * 5 + 4;
  } else {
    // Ohne Logo: Firmenname und Titel oben, Kunde und Einsatzort nebeneinander
    doc.setFont('helvetica', 'bold'); doc.setFontSize(15); doc.setTextColor(navy[0], navy[1], navy[2]); doc.text(company.name, L, y);
    doc.setFontSize(18); doc.text('Arbeitsrapport', L + W, y, { align: 'right' });
    y += 6; doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(90, 105, 125);
    if (company.address) doc.text(company.address, L, y);
    doc.text(`${dateCH(job.date)} · ${r.start}–${r.end}`, L + W, y, { align: 'right' });
    y += 5; doc.setDrawColor(blue[0], blue[1], blue[2]); doc.setLineWidth(0.6); doc.line(L, y, L + W, y); y += 8;
    const n1 = col(L, 'Rechnungsnehmer', custLines);
    const n2 = col(L + 92, 'Einsatzort', siteLines);
    y += 6 + Math.max(n1, n2) * 5 + 4;
  }

  head('Auftrag');
  text(`${job.title}`, 11, true);
  text(`Ausgeführt von ${tech} · Arbeitszeit ${r.start}–${r.end} (${hours(Math.max(0, toMin(r.end) - toMin(r.start)))})`);
  head('Ausgeführte Arbeiten');
  text(r.work || '–');
  if (r.finding.trim()) { head('Befund und Empfehlung'); text(r.finding); }
  if (ctx.checks) {
    head('Monitoring');
    text(`${ctx.checks.total} Fallen und Köderstationen im Plan · ${ctx.checks.bad.length ? `${ctx.checks.bad.length} mit Befund` : 'keine Befunde'}`);
    ctx.checks.bad.forEach((b) => text(`• ${b.code} ${b.label}: ${b.status}${b.note ? ` – ${b.note}` : ''}`));
  }
  if (ctx.moves.length) {
    head('Material');
    ctx.moves.forEach((m) => { need(6); doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(navy[0], navy[1], navy[2]); doc.text(m.name, L, y); doc.text(`${qtyFmt(m.qty)} ${m.unit}`, L + W, y, { align: 'right' }); y += 5.5; });
  }
  if (ctx.biocides?.length) {
    head('Eingesetzte Mittel (Biozide)');
    ctx.biocides.forEach((u) => {
      need(11); doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(navy[0], navy[1], navy[2]);
      doc.text(doc.splitTextToSize(`${u.product}${u.approval_no ? ` · Zulassung ${u.approval_no}` : ''}`, W - 30)[0] as string, L, y);
      doc.text(`${bioQty(u.qty)} ${u.unit}`, L + W, y, { align: 'right' }); y += 4.6;
      const d = [u.active_substance, u.location, u.pest, u.method, u.applicator].filter(Boolean).join(' · ');
      if (d) text(d, 8.5, false, [90, 105, 125]);
      y += 1.2;
    });
  }
  head('Abrechnung');
  text(job.billing === 'rechnung' ? billText : 'Ohne Rechnung (z. B. im Abonnement oder Garantie enthalten).');

  // Unterschrift
  y += 6; need(36);
  if (r.sig) doc.addImage(r.sig, 'JPEG', L, y, 70, 22);
  y += 24; doc.setDrawColor(150, 160, 175); doc.setLineWidth(0.3); doc.line(L, y, L + 80, y);
  y += 4.5; doc.setFontSize(8.5); doc.setTextColor(90, 105, 125); doc.text(`Unterschrift Kunde${r.signer ? ': ' + r.signer : ''}`, L, y);
  doc.text(`Erstellt am ${new Date().toLocaleString('de-CH', { dateStyle: 'short', timeStyle: 'short' })}`, L + W, y, { align: 'right' });

  // Fotos: zwei pro Zeile, Beschriftung darunter, Seitenumbruch zwischen den Zeilen
  if (photos.length) {
    y += 8; head(`Fotos (${photos.length})`);
    const gap = 6, cw = (W - gap) / 2, maxH = 66;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
    for (let i = 0; i < photos.length; i += 2) {
      const row = photos.slice(i, i + 2);
      const dims = row.map((p) => { const k = Math.min(cw / p.w, maxH / p.h); return { w: p.w * k, h: p.h * k }; });
      const caps = row.map((p, j) => (doc.splitTextToSize(p.caption.trim() ? `${i + j + 1}. ${p.caption.trim()}` : `Foto ${i + j + 1}`, cw) as string[]).slice(0, 2));
      const imgH = Math.max(...dims.map((d) => d.h)), rowH = imgH + 3 + Math.max(...caps.map((c) => c.length)) * 4 + 5;
      need(rowH);
      row.forEach((p, j) => {
        const x = L + j * (cw + gap), d = dims[j], ix = x + (cw - d.w) / 2;
        doc.addImage(p.data, 'JPEG', ix, y, d.w, d.h);
        doc.setDrawColor(214, 222, 232); doc.setLineWidth(0.2); doc.rect(ix, y, d.w, d.h);
        doc.setTextColor(navy[0], navy[1], navy[2]);
        caps[j].forEach((l, k) => doc.text(l, x, y + imgH + 4.5 + k * 4));
      });
      y += rowH;
    }
  }
  return doc.output('blob');
}

/** Einsatz abschliessen: Rapport erfassen, PDF beim Kunden ablegen, je nach Abrechnung Rechnungsentwurf */
export function CompleteDialog({ job, onClose, onDone }: { job: Job; onClose: () => void; onDone: () => void }) {
  const me = useMe();
  const { name } = usePeople();
  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [r, setR] = useState<Rep>({ work: job.report ?? '', finding: '', start: job.start_time, end: job.end_time, signer: job.contact_name ?? '', sig: null });
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [adding, setAdding] = useState<string | null>(null);
  const [book, setBook] = useState(false);
  const [bio, setBio] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const { confirm, dialog: confirmDialog } = useConfirm();
  const [err, setErr] = useState<string | null>(null);
  // Abrechnung: Pauschalbetrag oder Stundensatz. Preise selbst eintragen dürfen Admins und Personen mit dem Recht dazu.
  const [bill, setBill] = useState<BillState | null>(null);
  const free = me.profile.role === 'admin' || !!me.profile.price_free;
  const showBill = job.billing === 'rechnung' && !!job.customer_id;
  // «Meldung an …»: freiwillig, nichts vorgewählt (Notify.tsx)
  const pick = usePickPeople();
  const [sel, setSel] = useState<NotifySel>(emptySel);
  const nOpts: NotifyOpts | null = ctx && {
    central: ctx.st?.central_email ?? '',
    customer: job.customer_id ? { name: ctx.customer?.name ?? 'Kunde', email: ctx.customer?.email ?? '' } : null,
    contactEmail: job.contact_email ?? '',
    people: pick,
    rapport: !!job.customer_id,
    invoice: showBill,
    mail: mailOn(ctx.st),
    isAdmin: me.profile.role === 'admin'
  };
  const reload = () => {
    void loadCtx(job, me).catch(() => ({ moves: [], rates: [], st: null }) as Ctx)
      .then((c) => { setCtx(c); setBill((b) => b ?? startBill(c.rates, free, job.bill_mode, c.st?.bill_mode)); });
  };
  useEffect(reload, [job.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof Rep) => (e: { target: { value: string } }) => setR((o) => ({ ...o, [k]: e.target.value }));

  /** Fotos verkleinern (höchstens 1024 Pixel) und anhängen, höchstens 12 pro Rapport */
  async function addPhotos(files: File[]) {
    const room = MAX_PHOTOS - photos.length, list = files.slice(0, Math.max(0, room));
    setErr(files.length > list.length ? `Höchstens ${MAX_PHOTOS} Fotos pro Rapport. ${files.length - list.length} ${files.length - list.length === 1 ? 'Foto wurde' : 'Fotos wurden'} nicht übernommen.` : null);
    for (let i = 0; i < list.length; i++) {
      setAdding(list.length > 1 ? `Foto ${i + 1} von ${list.length} wird vorbereitet …` : 'Foto wird vorbereitet …');
      try {
        const p = await reportPhoto(list[i]);
        setPhotos((o) => (o.length >= MAX_PHOTOS ? o : [...o, { id: Math.random().toString(36).slice(2), ...p, caption: '' }]));
      } catch (e) { setErr((e as Error).message); }
    }
    setAdding(null);
  }
  const setCaption = (id: string, caption: string) => setPhotos((o) => o.map((p) => (p.id === id ? { ...p, caption } : p)));

  /** Schliessen ohne Abschluss: mit Fotos, Unterschrift oder neuem Text erst nachfragen (ein Tipp neben den Dialog genügt sonst) */
  async function leave() {
    const dirty = photos.length > 0 || !!r.sig || r.finding.trim() !== '' || r.work.trim() !== (job.report ?? '').trim() || !!bill?.items.length || sel.rows.length > 0;
    if (dirty && !busy) {
      const what = photos.length ? `${photos.length === 1 ? 'Das Foto' : `Die ${photos.length} Fotos`} und die Eingaben gehen` : 'Die Eingaben gehen';
      if (!(await confirm(`Rapport schliessen, ohne abzuschliessen? ${what} verloren.`, 'Verwerfen'))) return;
    }
    onClose();
  }

  async function submit() {
    setErr(null);
    if (!r.work.trim()) { setErr('Bitte kurz beschreiben, was gemacht wurde.'); return; }
    if (toMin(r.end) <= toMin(r.start)) { setErr('Das Ende muss nach dem Beginn liegen.'); return; }
    // Abrechnung vor dem Hochladen prüfen, sonst bliebe bei einem Fehler ein Rapport ohne Abschluss liegen
    const billErr = showBill && bill ? billError(bill, free) : null;
    if (billErr) { setErr(billErr); return; }
    // Meldung vorher prüfen: nach dem Abschliessen lässt sie sich nur noch im Auftrag korrigieren
    const selErr = nOpts && sel.rows.length ? selError(sel, nOpts) : null;
    if (selErr) { setErr(selErr); return; }
    const billText = showBill && bill ? billSummary(bill) : undefined;
    const company = { name: me.company?.name ?? 'Trick2', address: me.company?.address ?? null };
    try {
      let path: string | null = null, fname: string | null = null;
      if (job.customer_id && ctx) {
        setBusy('Rapport wird erstellt …');
        const tech = (crewOf(job).length ? crewOf(job) : [me.profile.id]).map(name).join(', ');
        const logo = await companyLogo();
        let blob = await buildPdf(job, ctx, r, company, tech, logo, photos, billText);
        // Zu gross für den Speicher: Fotos schrittweise kleiner rechnen
        for (const [max, q] of [[860, 0.62], [700, 0.55], [540, 0.5]] as const) {
          if (blob.size <= MAX_PDF || !photos.length) break;
          setBusy('Fotos werden verkleinert …');
          const small = await Promise.all(photos.map(async (p) => ({ ...p, ...(await imageForPdf(p.data, max, q)) })));
          blob = await buildPdf(job, ctx, r, company, tech, logo, small, billText);
        }
        if (blob.size > MAX_PDF) throw new Error('Der Rapport mit allen Fotos ist zu gross. Bitte ein paar Fotos entfernen.');
        const street = (ctx.site?.street ?? ctx.site?.name ?? job.title).replace(/[^\wäöüÄÖÜ -]+/g, '').trim().replace(/\s+/g, '-');
        fname = `Rapport-${job.date}-${street}.pdf`;
        setBusy('Wird beim Kunden abgelegt …');
        path = await backend.upload(blob, fname);
      }
      const rep = [r.work.trim(), r.finding.trim() && `Befund: ${r.finding.trim()}`].filter(Boolean).join('\n\n');
      const res = await backend.rpc<{ document_id: string | null; invoice_number: string | null; price_open?: boolean }>('complete_job',
        { j: job.id, rep, t_start: r.start, t_end: r.end, path, fname, bill: showBill && bill ? billPayload(bill, free) : null });
      const withPics = res.document_id && photos.length ? ` mit ${photos.length === 1 ? '1 Foto' : `${photos.length} Fotos`}` : '';
      const done = `Erledigt. ${res.document_id ? `Rapport${withPics} beim Kunden unter «Dokumente» abgelegt.` : 'Rapport gespeichert.'}${res.invoice_number ? ` Rechnungsentwurf ${res.invoice_number} erstellt${res.price_open ? ' (Preis noch offen, bitte in der Buchhaltung eintragen)' : ''}.` : ''}`;
      if (!sel.rows.length || !nOpts) { toast(done); onDone(); return; }
      // Der Auftrag ist erledigt; klappt die Meldung nicht, lässt sie sich im Auftrag nochmals senden
      setBusy('Meldung wird gesendet …');
      try {
        const { res: n, note } = await sendNotify(job.id, sel, nOpts, { settings: ctx?.st ?? null, company, customer: ctx?.customer ?? null, site: ctx?.site ?? null });
        toast(`${done} ${notifyText(n, note)}`, n.failed.length > 0 && !n.sent.length);
      } catch (e) {
        toast(`${done} Die Meldung konnte nicht gesendet werden: ${(e as Error).message} Im Auftrag unter «Meldung senden» nochmals versuchen.`, true);
      }
      onDone();
    } catch (e) { setErr((e as Error).message); setBusy(null); }
  }

  return (
    <Modal title={`Rapport: ${job.title}`} onClose={() => void leave()} wide
      footer={<><button className="btn" onClick={() => void leave()}>Abbrechen</button><button className="btn pri" onClick={() => void submit()} disabled={!!busy || !ctx || !!adding}>{busy ?? (sel.rows.length ? 'Abschliessen und melden' : 'Abschliessen und Rapport ablegen')}</button></>}>
      {!ctx ? <Spinner /> : (
        <div className="form">
          <p className="muted small">{[ctx.customer?.name, addr(ctx.site)].filter(Boolean).join(' · ') || 'Ohne Kunde'} · {dateCH(job.date)}</p>
          <div className="row2">
            <div className="fl"><label htmlFor="rp-s">Arbeitsbeginn</label><input id="rp-s" type="time" value={r.start} onChange={set('start')} /></div>
            <div className="fl"><label htmlFor="rp-e">Arbeitsende</label><input id="rp-e" type="time" value={r.end} onChange={set('end')} /></div>
          </div>
          <div className="fl"><label htmlFor="rp-w">Ausgeführte Arbeiten *</label><textarea id="rp-w" rows={4} value={r.work} onChange={set('work')} placeholder="z. B. 12 Köderboxen kontrolliert, 3 Köder ersetzt, Eingänge abgedichtet" /></div>
          <div className="fl"><label htmlFor="rp-f">Befund und Empfehlung</label><textarea id="rp-f" rows={2} value={r.finding} onChange={set('finding')} placeholder="z. B. Frassspuren im Lager, Tür schliesst nicht dicht" /></div>
          {job.customer_id && (
            <div className="fl rpics" role="group" aria-label="Fotos zum Rapport">
              <span className="flab">Fotos (optional){photos.length ? ` · ${photos.length} von ${MAX_PHOTOS}` : ''}</span>
              {!!photos.length && (
                <ul className="rpgrid">
                  {photos.map((p, i) => (
                    <li key={p.id} className="rpic">
                      <img src={p.data} alt={`Foto ${i + 1}`} />
                      <button type="button" className="rpdel" aria-label={`Foto ${i + 1} entfernen`} onClick={() => setPhotos((o) => o.filter((x) => x.id !== p.id))}>×</button>
                      <input aria-label={`Beschriftung Foto ${i + 1}`} value={p.caption} maxLength={120} placeholder="Beschriftung (optional)" onChange={(e) => setCaption(p.id, e.target.value)} />
                    </li>
                  ))}
                </ul>
              )}
              {photos.length < MAX_PHOTOS && (
                <div className="row wrap">
                  <FileButton className="btn sm" accept="image/*" capture="environment" onFiles={(f) => void addPhotos(f)} disabled={!!adding || !!busy}><Icon name="camera" size={16} />Foto aufnehmen</FileButton>
                  <FileButton className="btn sm" accept="image/*" multiple onFiles={(f) => void addPhotos(f)} disabled={!!adding || !!busy}>Bilder wählen</FileButton>
                </div>
              )}
              <span className="muted small">{adding ?? `Die Fotos kommen mit Beschriftung in den Rapport (PDF), höchstens ${MAX_PHOTOS}.`}</span>
            </div>
          )}
          {ctx.checks && <p className="note small">Monitoring: {ctx.checks.total} Fallen im Plan, {ctx.checks.bad.length ? `${ctx.checks.bad.length} mit Befund (${ctx.checks.bad.map((b) => b.code).join(', ')})` : 'keine Befunde'}. Kommt automatisch in den Rapport.</p>}
          {canUse(me, 'lager') && (
            <div className="fl"><span className="flab">Material</span>
              {ctx.moves.length ? <ul className="plain">{ctx.moves.map((m) => <li key={m.name}>{qtyFmt(m.qty)} {m.unit} {m.name}</li>)}</ul> : <span className="muted small">Noch kein Material gebucht.</span>}
              <button type="button" className="btn sm" onClick={() => setBook(true)}>Material buchen</button>
            </div>
          )}
          {canUse(me, 'biozid') && (
            <div className="fl"><span className="flab">Eingesetzte Mittel (Biozide)</span>
              {ctx.biocides?.length ? <ul className="plain">{ctx.biocides.map((u) => <li key={u.id}>{bioQty(u.qty)} {u.unit} {u.product}{u.location ? `, ${u.location}` : ''}</li>)}</ul> : <span className="muted small">Noch kein Mittel erfasst.</span>}
              <button type="button" className="btn sm" onClick={() => setBio(true)}>Mittel erfassen</button>
            </div>
          )}
          <div className="fl"><span className="flab">Unterschrift Kunde (optional)</span><SignaturePad onChange={(sig) => setR((o) => ({ ...o, sig }))} /></div>
          <div className="fl"><label htmlFor="rp-n">Name der unterschreibenden Person</label><input id="rp-n" value={r.signer} onChange={set('signer')} /></div>
          {showBill && bill && (
            <BillPicker value={bill} onChange={setBill} rates={ctx.rates} free={free} hourly={Number(ctx.st?.hourly_rate ?? 120)} travel={Number(ctx.st?.travel_fee ?? 0)}
              mins={toMin(r.end) - toMin(r.start)} crew={Math.max(1, crewOf(job).length)} hasMaterial={ctx.moves.length > 0} />
          )}
          <p className={'billnote ' + job.billing}>{job.billing === 'rechnung' ? `Mit Rechnung: Nach dem Abschliessen entsteht ein Rechnungsentwurf ${bill?.mode === 'pauschal' ? 'mit den gewählten Pauschalen' : 'mit Arbeitszeit und Material'} für die Buchhaltung.` : 'Ohne Rechnung: Es wird nur der Rapport abgelegt.'}</p>
          {!job.customer_id && <p className="warn">Dieser Auftrag hat keinen Kunden. Der Rapport wird nur am Auftrag gespeichert (ohne PDF und Fotos).</p>}
          {nOpts && <NotifyPicker value={sel} onChange={(s) => { setSel(s); setErr(null); }} opts={nOpts} disabled={!!busy} />}
          <ErrorBox msg={err} />
        </div>
      )}
      {book && <BookDialog dir={-1} job={job} onClose={() => setBook(false)} onDone={() => { setBook(false); reload(); }} />}
      {bio && <UseDialog job={job} onClose={() => setBio(false)} onDone={(u) => { setBio(false); toast(`Erfasst: ${bioQty(u.qty)} ${u.unit} ${u.product}.`); reload(); }} />}
      {confirmDialog}
    </Modal>
  );
}
