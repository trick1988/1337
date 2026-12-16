import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { Icon } from '../../components/Icon';
import { ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend, isDemo } from '../../lib/backend';
import type { CompanySettings, Customer, Job, JobNotifyInfo, Site } from '../../lib/data';
import { dateCH } from '../../lib/format';
import { usePeople } from '../../lib/hooks';
import type { JobNotifyResult, JobNotifyTarget } from '../../lib/types';
import { EMAIL, MAX_CUSTOMER_TO, MAX_MESSAGE, MAX_PEOPLE, invoiceHasAmount } from '../../../supabase/functions/trick2-mail/notify';

/**
 * «Meldung an …» nach dem Einsatz (0040_meldung.sql): freiwillig, nichts ist vorgewählt.
 * Empfänger per Auswahlliste: Zentrale (Adresse aus den Einstellungen), Mitarbeitende mit Lizenz und der Kunde,
 * jeder mit eigenen Anhängen (Rapport, beim Kunden auch die Rechnung).
 */
export type NotifyRow =
  | { type: 'zentrale'; rapport: boolean }
  | { type: 'person'; id: string; rapport: boolean }
  | { type: 'kunde'; to: string; rapport: boolean; rechnung: boolean };
export interface NotifySel { rows: NotifyRow[]; message: string }
export const emptySel = (): NotifySel => ({ rows: [], message: '' });

export interface NotifyOpts {
  /** E-Mail der Zentrale ('' = nicht hinterlegt) */
  central: string;
  customer: { name: string; email: string } | null;
  /** Kontaktperson vor Ort (Vorschlag für den Kunden) */
  contactEmail: string;
  /** Mitarbeitende mit Lizenz, ohne die eigene Person */
  people: { id: string; name: string }[];
  /** es gibt einen Rapport als PDF (oder er entsteht beim Abschliessen) */
  rapport: boolean;
  /** Rechnung lässt sich mitschicken */
  invoice: boolean;
  /** Hinweis zur Rechnung (z. B. noch ohne Preis) */
  invoiceNote?: string;
  /** E-Mail-Versand der Firma eingerichtet; sonst nur Push an Mitarbeitende */
  mail: boolean;
  isAdmin: boolean;
}

const split = (s: string) => [...new Set(s.split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];
const rowKey = (r: NotifyRow) => (r.type === 'person' ? r.id : r.type);

/** Auswahl prüfen, bevor etwas abgeschlossen oder gesendet wird; null = in Ordnung */
export function selError(sel: NotifySel, o: NotifyOpts): string | null {
  for (const r of sel.rows) {
    if (r.type === 'zentrale' && !EMAIL.test(o.central)) return 'Für die Zentrale ist keine E-Mail-Adresse hinterlegt. Der Admin trägt sie in den Einstellungen ein.';
    if (r.type === 'kunde') {
      const to = split(r.to);
      if (!to.length) return 'Bitte die E-Mail-Adresse des Kunden angeben.';
      if (to.length > MAX_CUSTOMER_TO) return `Höchstens ${MAX_CUSTOMER_TO} Adressen für den Kunden.`;
      const bad = to.find((a) => !EMAIL.test(a) || a.length > 200);
      if (bad) return `«${bad}» ist keine gültige E-Mail-Adresse.`;
    }
  }
  if (sel.rows.filter((r) => r.type === 'person').length > MAX_PEOPLE) return `Höchstens ${MAX_PEOPLE} Mitarbeitende pro Meldung.`;
  if (sel.message.length > MAX_MESSAGE) return `Die Nachricht ist zu lang (höchstens ${MAX_MESSAGE} Zeichen).`;
  return null;
}

/** Auswahl → Empfänger für trick2-mail (Anhänge nur, wenn es sie gibt und E-Mails möglich sind) */
export function toTargets(sel: NotifySel, o: NotifyOpts): JobNotifyTarget[] {
  return sel.rows.map((r): JobNotifyTarget => {
    const rapport = r.rapport && o.rapport && o.mail;
    if (r.type === 'kunde') return { type: 'kunde', to: split(r.to), rapport, rechnung: r.rechnung && o.invoice };
    if (r.type === 'zentrale') return { type: 'zentrale', rapport };
    return { type: 'person', id: r.id, rapport };
  });
}

/** Ergebnis als kurzer Text für die Meldung unten am Bildschirm */
export function notifyText(res: JobNotifyResult, note = ''): string {
  const parts: string[] = [];
  if (res.sent.length) parts.push(`Meldung per E-Mail an ${res.sent.map((s) => s.label).join(', ')} gesendet.`);
  if (res.pushed) parts.push(`Push an ${res.pushed === 1 ? '1 Person' : `${res.pushed} Personen`}.`);
  if (!res.mail) parts.push('Der E-Mail-Versand ist nicht eingerichtet: nur Push an Mitarbeitende.');
  if (res.failed.length) parts.push(`Nicht gesendet: ${res.failed.map((f) => `${f.label} (${f.error})`).join('; ')}`);
  if (!res.sent.length && !res.pushed && !res.failed.length) parts.push('Es wurde niemand benachrichtigt.');
  if (note) parts.push(note);
  if (res.demo && res.sent.length) parts.push('(Demo: keine echte E-Mail)');
  return parts.join(' ');
}

/**
 * Meldung senden: bei «Rechnung» das PDF der Rechnung hier erstellen (wie in der Buchhaltung) und mitschicken.
 * Hat die Rechnung noch keinen Preis, geht die Meldung ohne Rechnung (Hinweis in note).
 */
export async function sendNotify(jobId: string, sel: NotifySel, o: NotifyOpts, ctx: {
  settings: CompanySettings | null; company: { name: string; address: string | null }; customer?: Customer | null; site?: Site | null; info?: JobNotifyInfo | null;
}): Promise<{ res: JobNotifyResult; note: string }> {
  let targets = toTargets(sel, o), note = '', pdf: Blob | null = null;
  if (targets.some((t) => t.type === 'kunde' && t.rechnung)) {
    const info = ctx.info ?? await backend.rpc<JobNotifyInfo>('job_notify_info', { p_job: jobId });
    if (!info.invoice || !invoiceHasAmount(info.invoice)) {
      targets = targets.map((t) => (t.type === 'kunde' ? { ...t, rechnung: false } : t));
      note = info.invoice ? 'Die Rechnung wurde nicht mitgeschickt: Sie hat noch keinen Preis (bitte in der Buchhaltung eintragen und danach senden).' : 'Zu diesem Auftrag gibt es keine Rechnung zum Mitschicken.';
    } else {
      const [{ pdfInput }, { buildInvoicePdf }] = await Promise.all([import('../buchhaltung/docPdf'), import('../buchhaltung/pdf')]);
      pdf = await buildInvoicePdf(await pdfInput(info.invoice, { customer: ctx.customer, site: ctx.site ?? null, settings: ctx.settings, company: ctx.company }));
      if (pdf.size > 4.5e6) throw new Error('Das PDF der Rechnung ist zu gross für den Versand (höchstens 4.5 MB).');
    }
  }
  const res = await backend.notifyJob({ job_id: jobId, targets, message: sel.message.trim(), invoice_pdf: pdf });
  return { res, note };
}

/** Knopf «Meldung an …» mit Auswahlliste und den gewählten Empfängern (je mit eigenen Anhängen) */
export function NotifyPicker({ value, onChange, opts, startOpen = false, disabled = false }: {
  value: NotifySel; onChange: (s: NotifySel) => void; opts: NotifyOpts; startOpen?: boolean; disabled?: boolean;
}) {
  const [open, setOpen] = useState(startOpen);
  const [q, setQ] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const uid = useId();
  const rows = value.rows;
  const has = (k: string) => rows.some((r) => rowKey(r) === k);
  const set = (next: NotifyRow[]) => onChange({ ...value, rows: next });
  const patch = (k: string, p: Partial<NotifyRow>) => set(rows.map((r) => (rowKey(r) === k ? { ...r, ...p } as NotifyRow : r)));
  // Reihenfolge der Liste: Zentrale, Kunde, dann die Mitarbeitenden in der Reihenfolge der Auswahl
  const order = (list: NotifyRow[]) => [...list].sort((a, b) => (a.type === 'person' ? 2 : a.type === 'kunde' ? 1 : 0) - (b.type === 'person' ? 2 : b.type === 'kunde' ? 1 : 0));
  function toggle(r: NotifyRow) {
    const k = rowKey(r);
    set(has(k) ? rows.filter((x) => rowKey(x) !== k) : order([...rows, r]));
  }

  // Liste schliessen: Klick daneben oder Escape. Erst nach dem Klick (nicht beim Drücken), sonst verschiebt sich der Dialog
  // unter dem Finger und ein Knopf wie «Abbrechen» oder «Meldung senden» bekäme den Klick nicht.
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    document.addEventListener('click', away);
    const el = box.current;
    el?.addEventListener('keydown', esc);
    return () => { document.removeEventListener('click', away); el?.removeEventListener('keydown', esc); };
  }, [open]);

  const people = useMemo(() => {
    const s = q.trim().toLowerCase();
    return opts.people.filter((p) => !s || p.name.toLowerCase().includes(s));
  }, [opts.people, q]);
  const nameOf = (id: string) => opts.people.find((p) => p.id === id)?.name ?? 'Person';
  const centralOk = EMAIL.test(opts.central);
  const count = rows.length;

  return (
    <div className="fl notify" role="group" aria-labelledby={uid + '-l'}>
      <span className="flab" id={uid + '-l'}>Meldung, dass der Auftrag erledigt ist (freiwillig)</span>
      <div className="ntpick" ref={box}>
        <button type="button" className={'btn ntbtn' + (count ? ' on' : '')} aria-expanded={open} aria-controls={uid + '-m'} disabled={disabled} onClick={() => setOpen((o) => !o)}>
          <Icon name="bell" size={18} />
          <span>{count ? `Meldung an ${count === 1 ? '1 Empfänger' : `${count} Empfänger`}` : 'Meldung an …'}</span>
          <svg className={'ntchev' + (open ? ' up' : '')} width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
        </button>
        {open && (
          <div className="ntmenu" id={uid + '-m'} role="group" aria-label="Empfänger wählen">
            <label className={'ckrow' + (!centralOk || !opts.mail ? ' off' : '')}>
              <input type="checkbox" checked={has('zentrale')} disabled={!centralOk || !opts.mail} onChange={() => toggle({ type: 'zentrale', rapport: opts.rapport })} />
              <span><b>Zentrale</b><small>{!centralOk ? (opts.isAdmin ? 'Keine E-Mail hinterlegt (Einstellungen)' : 'Keine E-Mail hinterlegt') : !opts.mail ? 'Nur mit E-Mail-Versand' : opts.central}</small></span>
            </label>
            {opts.customer && (
              <label className={'ckrow' + (!opts.mail ? ' off' : '')}>
                <input type="checkbox" checked={has('kunde')} disabled={!opts.mail}
                  onChange={() => toggle({ type: 'kunde', to: (opts.customer!.email || opts.contactEmail).trim().toLowerCase(), rapport: opts.rapport, rechnung: false })} />
                <span><b>Kunde: {opts.customer.name}</b><small>{!opts.mail ? 'Nur mit E-Mail-Versand' : opts.customer.email || opts.contactEmail || 'Adresse im nächsten Schritt angeben'}</small></span>
              </label>
            )}
            <span className="ntsub">Mitarbeitende</span>
            {opts.people.length > 8 && (
              <input className="ntq" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Person suchen" aria-label="Person suchen" />
            )}
            <div className="ntpeople">
              {people.map((p) => (
                <label key={p.id} className="ckrow">
                  <input type="checkbox" checked={has(p.id)} onChange={() => toggle({ type: 'person', id: p.id, rapport: opts.rapport && opts.mail })} />
                  <span><b>{p.name}</b></span>
                </label>
              ))}
              {!people.length && <span className="muted small">{opts.people.length ? 'Niemand gefunden.' : 'Keine weiteren Mitarbeitenden mit Lizenz.'}</span>}
            </div>
            <div className="ntfoot"><button type="button" className="btn sm pri" onClick={() => setOpen(false)}>Fertig</button></div>
          </div>
        )}
      </div>
      {!count && <span className="muted small">Nichts gewählt: Es wird niemand benachrichtigt. Wählbar sind die Zentrale, Mitarbeitende und der Kunde.</span>}
      {count > 0 && (
        <ul className="ntlist">
          {rows.map((r) => {
            const k = rowKey(r);
            const label = r.type === 'zentrale' ? 'Zentrale' : r.type === 'kunde' ? `Kunde: ${opts.customer?.name ?? ''}` : nameOf(r.id);
            const sub = r.type === 'zentrale' ? opts.central : r.type === 'person' ? (opts.mail ? 'E-Mail und Push aufs Handy' : 'Push aufs Handy') : '';
            const more = r.type === 'kunde' ? [opts.customer?.email ?? '', opts.contactEmail].map((s) => s.trim().toLowerCase()).filter((s, i, a) => EMAIL.test(s) && a.indexOf(s) === i && !split(r.to).includes(s)) : [];
            return (
              <li key={k} className="ntrow">
                <div className="nthead">
                  <span><b>{label}</b>{sub && <small className="muted">{sub}</small>}</span>
                  <button type="button" className="ntx" aria-label={`${label} entfernen`} disabled={disabled} onClick={() => set(rows.filter((x) => rowKey(x) !== k))}>×</button>
                </div>
                {r.type === 'kunde' && (
                  <div className="fl">
                    <label htmlFor={`${uid}-to`}>E-Mail an</label>
                    <input id={`${uid}-to`} type="text" inputMode="email" autoComplete="off" value={r.to} disabled={disabled} placeholder="kunde@beispiel.ch" onChange={(e) => patch(k, { to: e.target.value })} />
                    {more.length > 0 && <span className="row wrap mailsug">{more.map((s) => <button type="button" key={s} className="btn sm" onClick={() => patch(k, { to: [...split(r.to), s].join(', ') })}>+ {s}</button>)}</span>}
                  </div>
                )}
                {opts.mail && (opts.rapport || (r.type === 'kunde' && opts.invoice)) && (
                  <div className="ntatt" role="group" aria-label={`Anhänge für ${label}`}>
                    {opts.rapport && (
                      <label className="ckrow"><input type="checkbox" checked={r.rapport} disabled={disabled} onChange={(e) => patch(k, { rapport: e.target.checked })} />Rapport (PDF)</label>
                    )}
                    {r.type === 'kunde' && opts.invoice && (
                      <label className="ckrow"><input type="checkbox" checked={r.rechnung} disabled={disabled} onChange={(e) => patch(k, { rechnung: e.target.checked })} />Rechnung (PDF)</label>
                    )}
                  </div>
                )}
                {r.type === 'kunde' && opts.mail && opts.invoiceNote && <span className="muted small">{opts.invoiceNote}</span>}
              </li>
            );
          })}
        </ul>
      )}
      {count > 0 && (
        <div className="fl">
          <label htmlFor={`${uid}-msg`}>Nachricht (optional)</label>
          <textarea id={`${uid}-msg`} rows={2} maxLength={MAX_MESSAGE} value={value.message} disabled={disabled} placeholder="z. B. Schlüssel wieder beim Hauswart abgegeben" onChange={(e) => onChange({ ...value, message: e.target.value })} />
        </div>
      )}
      {!opts.mail && (
        <p className="note small">Der E-Mail-Versand ist nicht eingerichtet: Mitarbeitende erhalten die Meldung als Push aufs Handy. Für die Zentrale und den Kunden braucht es den E-Mail-Versand
          {opts.isAdmin ? <> (<Link to="/einstellungen">Einstellungen</Link> unter «E-Mail-Versand»).</> : ' (richtet der Admin in den Einstellungen ein).'}</p>
      )}
    </div>
  );
}

/** Mitarbeitende mit Lizenz für die Auswahl (aktiv, ohne die eigene Person) */
export function usePickPeople() {
  const me = useMe();
  const { active } = usePeople();
  return useMemo(() => active.filter((p) => p.id !== me.profile.id && p.role !== 'superadmin' && p.full_name.trim())
    .map((p) => ({ id: p.id, name: p.full_name.trim() })).sort((a, b) => a.name.localeCompare(b.name, 'de-CH')), [active, me.profile.id]);
}

const when = (iso: string) => `${dateCH(iso)} ${new Date(iso).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' })}`;

/** «Meldung senden» bei einem erledigten Auftrag (auch nochmals, z. B. wenn die Rechnung erst später einen Preis hat) */
export function NotifyDialog({ job, customer, site, onClose }: { job: Job; customer?: Customer | null; site?: Site | null; onClose: () => void }) {
  const me = useMe();
  const people = usePickPeople();
  const [info, setInfo] = useState<JobNotifyInfo | null>(null);
  const [st, setSt] = useState<CompanySettings | null>(null);
  const [sel, setSel] = useState<NotifySel>(emptySel);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    Promise.all([
      backend.rpc<JobNotifyInfo>('job_notify_info', { p_job: job.id }),
      backend.list<CompanySettings>('company_settings').catch(() => [] as CompanySettings[])
    ]).then(([i, s]) => { setInfo(i); setSt(s[0] ?? null); }).catch((e) => setErr((e as Error).message));
  }, [job.id]);

  const opts: NotifyOpts | null = info && {
    central: info.central_email ?? '',
    customer: info.customer ? { name: info.customer.name, email: info.customer.email ?? '' } : null,
    contactEmail: info.job.contact_email ?? '',
    people,
    rapport: !!info.rapport,
    invoice: !!info.invoice && invoiceHasAmount(info.invoice),
    invoiceNote: info.invoice && !invoiceHasAmount(info.invoice) ? `Rechnung ${info.invoice.number} hat noch keinen Preis. Sie lässt sich mitschicken, sobald der Preis in der Buchhaltung eingetragen ist.`
      : info.invoice?.status === 'versendet' ? `Rechnung ${info.invoice.number} wurde bereits versendet.` : undefined,
    mail: info.mail_ready,
    isAdmin: me.profile.role === 'admin'
  };

  async function send() {
    if (!opts || !info) return;
    if (!sel.rows.length) { setErr('Bitte mindestens einen Empfänger wählen.'); return; }
    const e = selError(sel, opts); if (e) { setErr(e); return; }
    setErr(null); setBusy(true);
    try {
      const { res, note } = await sendNotify(job.id, sel, opts, {
        settings: st, company: { name: me.company?.name ?? 'Trick2', address: me.company?.address ?? null }, customer, site, info
      });
      toast(notifyText(res, note), res.failed.length > 0 && !res.sent.length);
      onClose();
    } catch (x) { setErr((x as Error).message); setBusy(false); }
  }

  return (
    <Modal title={`Meldung: ${job.title}`} onClose={onClose} wide
      footer={<><button className="btn" onClick={onClose} disabled={busy}>Abbrechen</button><button className="btn pri" onClick={() => void send()} disabled={busy || !opts || !sel.rows.length}>{busy ? 'Wird gesendet …' : 'Meldung senden'}</button></>}>
      {!opts ? (err ? <ErrorBox msg={err} /> : <Spinner />) : (
        <div className="form">
          <p className="muted small">{[info!.customer?.name, dateCH(job.date)].filter(Boolean).join(' · ')}{info!.rapport ? ` · Rapport: ${info!.rapport.name}` : ''}</p>
          <NotifyPicker value={sel} onChange={(s) => { setSel(s); setErr(null); }} opts={opts} startOpen disabled={busy} />
          {info!.sent.length > 0 && (
            <div className="maillog"><span className="flab">Bisher gesendet</span>
              <ul>{info!.sent.slice(0, 8).map((l, i) => <li key={i} className="small"><span className="muted">{when(l.at)}</span> an {l.recipients}{l.by ? <span className="muted"> · von {l.by}</span> : ''}</li>)}</ul></div>
          )}
          <ErrorBox msg={err} />
        </div>
      )}
    </Modal>
  );
}

/** Ob die Firma E-Mails aus Trick2 senden kann (beim Abschliessen; der Server prüft es nochmals) */
export const mailOn = (st: CompanySettings | null | undefined) => isDemo || st?.mail_mode === 'smtp';
