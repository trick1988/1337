import { useEffect, useRef, useState } from 'react';
import { useMe } from '../../auth/AuthContext';
import { addr } from '../../components/kit';
import { ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import { articleFallback, crewOf, type Customer, type Job, type Plan, type PlanArticle, type PlanItem, type Site, type StockItem, type StockMove } from '../../lib/data';
import { dateCH } from '../../lib/format';
import { companyLogo, fitLogo, type Logo } from '../../lib/logo';
import { usePeople } from '../../lib/hooks';
import { canUse } from '../../lib/modules';
import { BookDialog, qtyFmt } from '../lager/dialogs';
import { hours, toMin } from '../shared';

interface Ctx { customer?: Customer; site?: Site; moves: { name: string; unit: string; qty: number }[]; checks?: { total: number; bad: { code: string; label: string; status: string; note: string | null }[] } }

/** Daten für den Rapport sammeln (was die Person sehen darf) */
async function loadCtx(job: Job, me: ReturnType<typeof useMe>): Promise<Ctx> {
  const safe = <T,>(p: Promise<T[]>) => p.catch(() => [] as T[]);
  const [cs, ss] = await Promise.all([
    job.customer_id ? safe(backend.list<Customer>('customers', { eq: { id: job.customer_id } })) : Promise.resolve([]),
    job.site_id ? safe(backend.list<Site>('sites', { eq: { id: job.site_id } })) : Promise.resolve([])
  ]);
  let moves: Ctx['moves'] = [];
  if (canUse(me, 'lager')) {
    const [mv, items] = await Promise.all([safe(backend.list<StockMove>('stock_moves', { eq: { job_id: job.id } })), safe(backend.list<StockItem>('stock_items'))]);
    const sum = new Map<string, number>();
    mv.forEach((m) => sum.set(m.item_id, (sum.get(m.item_id) ?? 0) - Number(m.qty)));
    moves = [...sum].filter(([, q]) => q > 0).map(([id, qty]) => { const it = items.find((i) => i.id === id); return { name: it?.name ?? 'Artikel', unit: it?.unit ?? '', qty }; });
  }
  let checks: Ctx['checks'];
  if (job.site_id && canUse(me, 'monitoring')) {
    const plans = await safe(backend.list<Plan>('plans', { eq: { site_id: job.site_id } }));
    if (plans.length) {
      const [lists, arts] = await Promise.all([Promise.all(plans.map((p) => safe(backend.list<PlanItem>('plan_items', { eq: { plan_id: p.id } })))), safe(backend.list<PlanArticle>('plan_articles'))]);
      const items = lists.flat();
      const artName = (k: string) => arts.find((a) => a.key === k)?.name ?? articleFallback(k).name;
      checks = {
        total: items.length,
        bad: items.filter((i) => i.status === 'befall' || i.status === 'defekt')
          .map((i) => ({ code: i.code, label: artName(i.article), status: i.status === 'befall' ? 'Befall' : 'Defekt', note: i.note }))
      };
    }
  }
  return { customer: cs[0], site: ss[0], moves, checks };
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

/** Rapport als PDF (A4) erstellen. jsPDF wird erst hier geladen. */
async function buildPdf(job: Job, ctx: Ctx, r: Rep, company: { name: string; address: string | null }, tech: string, logo: Logo | null) {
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

  // Firmenlogo gross oben links (höchstens 80 × 28 mm, weisser Rand weggeschnitten), der Kopf rückt darunter
  if (logo) { const s = fitLogo(logo, 80, 28); doc.addImage(logo.data, logo.fmt, L, 12, s.w, s.h); y = 12 + s.h + 8; }

  doc.setFont('helvetica', 'bold'); doc.setFontSize(15); doc.setTextColor(navy[0], navy[1], navy[2]); doc.text(company.name, L, y);
  doc.setFontSize(18); doc.text('Arbeitsrapport', L + W, y, { align: 'right' });
  y += 6; doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(90, 105, 125);
  if (company.address) doc.text(company.address, L, y);
  doc.text(`${dateCH(job.date)} · ${r.start}–${r.end}`, L + W, y, { align: 'right' });
  y += 5; doc.setDrawColor(blue[0], blue[1], blue[2]); doc.setLineWidth(0.6); doc.line(L, y, L + W, y); y += 8;

  // Kunde und Einsatzort nebeneinander
  const col = (x: number, title: string, lines: string[]) => {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(90, 105, 125); doc.text(title.toUpperCase(), x, y);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10.5); doc.setTextColor(navy[0], navy[1], navy[2]);
    lines.filter(Boolean).forEach((l, i) => doc.text(doc.splitTextToSize(l, 82)[0] as string, x, y + 5.5 + i * 5));
    return lines.filter(Boolean).length;
  };
  const c = ctx.customer, s = ctx.site;
  const n1 = col(L, 'Rechnungsnehmer', c ? [c.name, c.street ?? '', [c.zip, c.city].filter(Boolean).join(' ')] : ['–']);
  const n2 = col(L + 92, 'Einsatzort', s ? [s.name !== s.street ? s.name : '', s.street ?? '', [s.zip, s.city].filter(Boolean).join(' '), job.contact_name ? `Vor Ort: ${job.contact_name}${job.contact_phone ? ', ' + job.contact_phone : ''}` : ''] : ['–']);
  y += 6 + Math.max(n1, n2) * 5 + 4;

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
  head('Abrechnung');
  text(job.billing === 'rechnung' ? 'Die Rechnung folgt separat.' : 'Ohne Rechnung (z. B. im Abonnement oder Garantie enthalten).');

  // Unterschrift
  y += 6; need(36);
  if (r.sig) doc.addImage(r.sig, 'JPEG', L, y, 70, 22);
  y += 24; doc.setDrawColor(150, 160, 175); doc.setLineWidth(0.3); doc.line(L, y, L + 80, y);
  y += 4.5; doc.setFontSize(8.5); doc.setTextColor(90, 105, 125); doc.text(`Unterschrift Kunde${r.signer ? ': ' + r.signer : ''}`, L, y);
  doc.text(`Erstellt am ${new Date().toLocaleString('de-CH', { dateStyle: 'short', timeStyle: 'short' })}`, L + W, y, { align: 'right' });
  return doc.output('blob');
}

/** Einsatz abschliessen: Rapport erfassen, PDF beim Kunden ablegen, je nach Abrechnung Rechnungsentwurf */
export function CompleteDialog({ job, onClose, onDone }: { job: Job; onClose: () => void; onDone: () => void }) {
  const me = useMe();
  const { name } = usePeople();
  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [r, setR] = useState<Rep>({ work: job.report ?? '', finding: '', start: job.start_time, end: job.end_time, signer: job.contact_name ?? '', sig: null });
  const [book, setBook] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const reload = () => { void loadCtx(job, me).then(setCtx).catch(() => setCtx({ moves: [] })); };
  useEffect(reload, [job.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof Rep) => (e: { target: { value: string } }) => setR((o) => ({ ...o, [k]: e.target.value }));

  async function submit() {
    setErr(null);
    if (!r.work.trim()) { setErr('Bitte kurz beschreiben, was gemacht wurde.'); return; }
    if (toMin(r.end) <= toMin(r.start)) { setErr('Das Ende muss nach dem Beginn liegen.'); return; }
    try {
      let path: string | null = null, fname: string | null = null;
      if (job.customer_id && ctx) {
        setBusy('Rapport wird erstellt …');
        const blob = await buildPdf(job, ctx, r, { name: me.company?.name ?? 'Trick2', address: me.company?.address ?? null }, (crewOf(job).length ? crewOf(job) : [me.profile.id]).map(name).join(', '), await companyLogo());
        const street = (ctx.site?.street ?? ctx.site?.name ?? job.title).replace(/[^\wäöüÄÖÜ -]+/g, '').trim().replace(/\s+/g, '-');
        fname = `Rapport-${job.date}-${street}.pdf`;
        setBusy('Wird beim Kunden abgelegt …');
        path = await backend.upload(blob, fname);
      }
      const rep = [r.work.trim(), r.finding.trim() && `Befund: ${r.finding.trim()}`].filter(Boolean).join('\n\n');
      const res = await backend.rpc<{ document_id: string | null; invoice_number: string | null }>('complete_job', { j: job.id, rep, t_start: r.start, t_end: r.end, path, fname });
      toast(`Erledigt. ${res.document_id ? 'Rapport beim Kunden unter «Dokumente» abgelegt.' : 'Rapport gespeichert.'}${res.invoice_number ? ` Rechnungsentwurf ${res.invoice_number} erstellt.` : ''}`);
      onDone();
    } catch (e) { setErr((e as Error).message); setBusy(null); }
  }

  return (
    <Modal title={`Rapport: ${job.title}`} onClose={onClose} wide
      footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" onClick={() => void submit()} disabled={!!busy || !ctx}>{busy ?? 'Abschliessen und Rapport ablegen'}</button></>}>
      {!ctx ? <Spinner /> : (
        <div className="form">
          <p className="muted small">{[ctx.customer?.name, addr(ctx.site)].filter(Boolean).join(' · ') || 'Ohne Kunde'} · {dateCH(job.date)}</p>
          <div className="row2">
            <div className="fl"><label htmlFor="rp-s">Arbeitsbeginn</label><input id="rp-s" type="time" value={r.start} onChange={set('start')} /></div>
            <div className="fl"><label htmlFor="rp-e">Arbeitsende</label><input id="rp-e" type="time" value={r.end} onChange={set('end')} /></div>
          </div>
          <div className="fl"><label htmlFor="rp-w">Ausgeführte Arbeiten *</label><textarea id="rp-w" rows={4} value={r.work} onChange={set('work')} placeholder="z. B. 12 Köderboxen kontrolliert, 3 Köder ersetzt, Eingänge abgedichtet" /></div>
          <div className="fl"><label htmlFor="rp-f">Befund und Empfehlung</label><textarea id="rp-f" rows={2} value={r.finding} onChange={set('finding')} placeholder="z. B. Frassspuren im Lager, Tür schliesst nicht dicht" /></div>
          {ctx.checks && <p className="note small">Monitoring: {ctx.checks.total} Fallen im Plan, {ctx.checks.bad.length ? `${ctx.checks.bad.length} mit Befund (${ctx.checks.bad.map((b) => b.code).join(', ')})` : 'keine Befunde'}. Kommt automatisch in den Rapport.</p>}
          {canUse(me, 'lager') && (
            <div className="fl"><span className="flab">Material</span>
              {ctx.moves.length ? <ul className="plain">{ctx.moves.map((m) => <li key={m.name}>{qtyFmt(m.qty)} {m.unit} {m.name}</li>)}</ul> : <span className="muted small">Noch kein Material gebucht.</span>}
              <button type="button" className="btn sm" onClick={() => setBook(true)}>Material buchen</button>
            </div>
          )}
          <div className="fl"><span className="flab">Unterschrift Kunde (optional)</span><SignaturePad onChange={(sig) => setR((o) => ({ ...o, sig }))} /></div>
          <div className="fl"><label htmlFor="rp-n">Name der unterschreibenden Person</label><input id="rp-n" value={r.signer} onChange={set('signer')} /></div>
          <p className={'billnote ' + job.billing}>{job.billing === 'rechnung' ? 'Mit Rechnung: Nach dem Abschliessen entsteht ein Rechnungsentwurf mit Arbeitszeit und Material für die Buchhaltung.' : 'Ohne Rechnung: Es wird nur der Rapport abgelegt.'}</p>
          {!job.customer_id && <p className="warn">Dieser Auftrag hat keinen Kunden. Der Rapport wird nur am Auftrag gespeichert.</p>}
          <ErrorBox msg={err} />
        </div>
      )}
      {book && <BookDialog dir={-1} job={job} onClose={() => setBook(false)} onDone={() => { setBook(false); reload(); }} />}
    </Modal>
  );
}
