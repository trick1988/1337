// Trick2 · «Meldung an …» nach dem Einsatz (0040_meldung.sql): Empfänger prüfen und E-Mail-Texte bilden.
// Ohne Abhängigkeiten: läuft in der Edge Function trick2-mail (Aktion job_notify) und im Test (tests/meldung.test.mjs).
// Empfänger: Zentrale (Adresse aus den Einstellungen), Mitarbeitende (Login-Adresse) und Kunde; jeder mit eigenen Anhängen.

export type NotifyTarget =
  | { type: 'zentrale'; rapport: boolean }
  | { type: 'person'; id: string; rapport: boolean }
  | { type: 'kunde'; to: string[]; rapport: boolean; rechnung: boolean };

/** Angaben aus job_notify_info (Datenbank) */
export interface NotifyInfo {
  company_id: string;
  job: { id: string; title: string; date: string; start_time: string; end_time: string; report: string; billing: string; contact_name: string; contact_email: string; crew: string[] };
  customer: { id: string; name: string; email: string } | null;
  site: { name: string; street: string; zip: string; city: string } | null;
  central_email: string;
  mail_ready: boolean;
  rapport: { path: string; name: string } | null;
  invoice: { id: string; number: string; status: string; lines?: { qty?: number; price?: number }[] } | null;
}

export const MAX_PEOPLE = 10;
export const MAX_CUSTOMER_TO = 3;
export const MAX_MESSAGE = 2000;
/** E-Mail-Adresse nur mit ASCII-Zeichen (wie trick2-mail) */
export const EMAIL = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;
/** Kennung einer Person (UUID, in der Demo kurz wie «e1»); trick2-mail verlangt zusätzlich eine UUID */
const PID = /^[A-Za-z0-9-]{1,64}$/;

const DAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
/** «Di 15.12.2026» aus 2026-12-15 */
export function dayCH(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ''));
  if (!m) return '';
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return `${DAYS[d.getUTCDay()]} ${m[3]}.${m[2]}.${m[1]}`;
}
const hm = (s: string) => String(s ?? '').slice(0, 5);
const one = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();
export const siteText = (s: NotifyInfo['site']) => (s ? [one(s.name) !== one(s.street) ? one(s.name) : '', one(s.street), [one(s.zip), one(s.city)].filter(Boolean).join(' ')].filter(Boolean).join(', ') : '');
/** Hat die Rechnung einen Betrag? (ohne Preis lässt sie sich nicht senden) */
export const invoiceHasAmount = (inv: NotifyInfo['invoice']) => !!inv && (inv.lines ?? []).some((l) => Number(l.qty ?? 0) * Number(l.price ?? 0) > 0);

/**
 * Empfänger aus der Anfrage prüfen: höchstens eine Zentrale und ein Kunde, höchstens 10 Mitarbeitende (ohne Doppelte).
 * Ergebnis: bereinigte Liste oder Fehlermeldung (Text).
 */
export function readTargets(raw: unknown, info: NotifyInfo): NotifyTarget[] | string {
  if (!Array.isArray(raw) || !raw.length) return 'Bitte mindestens einen Empfänger wählen.';
  if (raw.length > MAX_PEOPLE + 2) return 'Zu viele Empfänger.';
  const out: NotifyTarget[] = [];
  const seen = new Set<string>();
  for (const t of raw as Record<string, unknown>[]) {
    const type = String(t?.type ?? '');
    const rapport = t?.rapport === true;
    if (rapport && !info.rapport) return 'Zu diesem Auftrag gibt es keinen Rapport (PDF).';
    if (type === 'zentrale') {
      if (seen.has('zentrale')) return 'Die Zentrale ist doppelt gewählt.';
      if (!EMAIL.test(info.central_email)) return 'Für die Zentrale ist keine E-Mail-Adresse hinterlegt. Der Admin trägt sie in den Einstellungen ein.';
      seen.add('zentrale'); out.push({ type: 'zentrale', rapport });
    } else if (type === 'person') {
      const id = String(t?.id ?? '');
      if (!PID.test(id)) return 'Unbekannte Person.';
      if (seen.has(id)) continue;
      seen.add(id); out.push({ type: 'person', id, rapport });
    } else if (type === 'kunde') {
      if (seen.has('kunde')) return 'Der Kunde ist doppelt gewählt.';
      if (!info.customer) return 'Dieser Auftrag hat keinen Kunden.';
      const list = Array.isArray(t?.to) ? t.to : [];
      const to = [...new Set(list.map((x) => String(x).trim().toLowerCase()).filter(Boolean))];
      if (!to.length) return 'Bitte die E-Mail-Adresse des Kunden angeben.';
      if (to.length > MAX_CUSTOMER_TO) return `Höchstens ${MAX_CUSTOMER_TO} Adressen für den Kunden.`;
      const bad = to.find((a) => !EMAIL.test(a) || a.length > 200);
      if (bad) return `«${bad}» ist keine gültige E-Mail-Adresse.`;
      const rechnung = t?.rechnung === true;
      if (rechnung && !info.invoice) return 'Zu diesem Auftrag gibt es keine Rechnung.';
      if (rechnung && !invoiceHasAmount(info.invoice)) return 'Die Rechnung hat noch keinen Betrag. Bitte zuerst den Preis in der Buchhaltung eintragen.';
      seen.add('kunde'); out.push({ type: 'kunde', to, rapport, rechnung });
    } else return 'Unbekannter Empfänger.';
  }
  if (out.filter((t) => t.type === 'person').length > MAX_PEOPLE) return `Höchstens ${MAX_PEOPLE} Mitarbeitende pro Meldung.`;
  return out;
}

export interface MailText { subject: string; text: string }

/** E-Mail an die Zentrale oder eine Person der Firma: was erledigt ist, mit den Arbeiten aus dem Rapport */
export function internalMail(info: NotifyInfo, o: { greet: string; sender: string; company: string; message: string; rapport: boolean }): MailText {
  const j = info.job;
  const lines = [
    `Guten Tag${o.greet ? ' ' + o.greet : ''}`,
    '',
    `Der Auftrag «${one(j.title)}» ist erledigt.`,
    '',
    `Datum: ${dayCH(j.date)}, ${hm(j.start_time)}–${hm(j.end_time)} Uhr`,
    ...(info.customer ? [`Kunde: ${one(info.customer.name)}`] : []),
    ...(info.site ? [`Einsatzort: ${siteText(info.site)}`] : []),
    ...(j.crew.length ? [`Ausgeführt von: ${j.crew.map(one).join(', ')}`] : [])
  ];
  if (j.report.trim()) lines.push('', 'Ausgeführte Arbeiten:', j.report.trim());
  if (o.message.trim()) lines.push('', `Nachricht von ${o.sender}:`, o.message.trim());
  if (o.rapport) lines.push('', 'Der Rapport liegt als PDF bei.');
  lines.push('', 'Freundliche Grüsse', o.sender, o.company);
  return { subject: `Auftrag erledigt: ${one(j.title)} (${dayCH(j.date)})`.slice(0, 200), text: lines.join('\n') };
}

/** E-Mail an den Kunden: Rapport und/oder Rechnung im Anhang, oder nur die Nachricht */
export function customerMail(info: NotifyInfo, o: { sender: string; company: string; message: string; rapport: boolean; rechnung: boolean }): MailText {
  const j = info.job, nr = info.invoice?.number ?? '';
  const title = one(j.title);
  const subject = o.rapport && o.rechnung ? `Rapport und Rechnung ${nr} – ${title}`
    : o.rechnung ? `Rechnung ${nr} – ${title}`
    : o.rapport ? `Arbeitsrapport vom ${dayCH(j.date)} – ${title}`
    : `Auftrag erledigt – ${title}`;
  const where = info.site ? ` (${siteText(info.site)})` : '';
  const att = o.rapport && o.rechnung ? `Im Anhang finden Sie den Arbeitsrapport und die Rechnung ${nr}.`
    : o.rechnung ? `Im Anhang finden Sie die Rechnung ${nr}.`
    : o.rapport ? 'Im Anhang finden Sie den Arbeitsrapport.' : '';
  const lines = ['Guten Tag', '', `Der Auftrag «${title}» vom ${dayCH(j.date)}${where} ist erledigt.${att ? ' ' + att : ''}`];
  if (o.message.trim()) lines.push('', o.message.trim());
  lines.push('', 'Vielen Dank für Ihren Auftrag. Bei Fragen sind wir gerne für Sie da.', '', 'Freundliche Grüsse', o.sender, o.company);
  return { subject: subject.slice(0, 200), text: lines.join('\n') };
}

/** Anrede für eine Person: Vorname */
export const firstName = (full: string) => one(full).split(' ')[0] ?? '';
