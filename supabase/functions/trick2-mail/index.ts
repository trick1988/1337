// Trick2 · Edge Function "trick2-mail"
// Sendet Rechnungen, Offerten und Zahlungserinnerungen als PDF über das eigene Postfach der Firma (SMTP).
// Absender ist die Adresse aus den Einstellungen (z. B. buchhaltung@firma.ch), nicht Trick2.
// Das Passwort des Postfachs liegt verschlüsselt im Supabase Vault und wird nur hier mit der Service-Rolle gelesen.
// Aktionen: send (Beleg senden, Admin oder Buchhaltung mit «bearbeiten») · test (Test-E-Mail an die Absenderadresse, nur Admin)
// «Meldung an …» nach dem Einsatz (0040): job_notify (Zentrale, Mitarbeitende, Kunde mit Rapport und/oder Rechnung; wer den
//   Auftrag abschliessen darf, prüft die Datenbank in job_notify_info; Mitarbeitende bekommen dazu eine Push-Nachricht)
// Rechnungen von Trick2 an die Firmen (0021, nur Superadmin): trick2_invoice (Lizenzrechnung senden) · trick2_test (Test-E-Mail)
//   Absender ist das Postfach aus «Rechnungen» (info@trick2.com), das Passwort liegt im Vault (trick2_mail_secret).
// Deploy: supabase functions deploy trick2-mail
import { createClient } from 'npm:@supabase/supabase-js@2';
import { buildMessage, fromB64, safeFileName, sendSmtp, SmtpError } from './smtp.ts';
import { customerMail, firstName, internalMail, readTargets, MAX_MESSAGE, type NotifyInfo } from './notify.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const fail = (msg: string, status = 400) => json({ error: msg }, status);

const URL_ = Deno.env.get('SUPABASE_URL')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const admin = createClient(URL_, SERVICE, { auth: { persistSession: false } });

/** E-Mail-Adresse nur mit ASCII-Zeichen (ohne SMTPUTF8), Domain mit Endung aus Buchstaben */
const EMAIL = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;
const KINDS = ['rechnung', 'offerte', 'erinnerung'] as const;
const KIND_LABEL: Record<string, string> = { rechnung: 'Rechnung', offerte: 'Offerte', erinnerung: 'Zahlungserinnerung' };
const MAX_PDF = 4_500_000;
const DAY_LIMIT = 200;
const MAX_TO = 5;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Text vom Mailserver für die Meldung: nur druckbare Zeichen, kurz */
const srv = (s: string) => s.replace(/[^\x20-\x7e\u00a0-\u024f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180);

/** Private oder interne Adressen sind als Mailserver nicht erlaubt */
function internalIp(ip: string): boolean {
  if (ip.includes(':')) return /^(::1?|fc|fd|fe80)/i.test(ip) || ip.toLowerCase().startsWith('::ffff:');
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

/** Fehler des Mailservers auf Deutsch erklären */
function explain(e: SmtpError, host: string, port: number, from: string, user: string): string {
  const said = e.server && e.server !== 'timeout' ? ` (Antwort des Servers: ${srv(e.server)})` : '';
  if (e.server === 'timeout') {
    // Keine Antwort beim Verbinden: meist bietet der Server den gewählten Port nicht an
    return ['connect', 'greeting', 'starttls'].includes(e.step)
      ? `Der Mailserver «${host}» antwortet über Port ${port} nicht. Bitte den anderen Port versuchen (${port === 465 ? '587 = STARTTLS' : '465 = SSL'}) oder den Server prüfen.`
      : `Der Mailserver «${host}» antwortet nicht mehr (Zeitüberschreitung). Bitte später nochmals versuchen.`;
  }
  switch (e.step) {
    case 'connect':
      return /lookup|dns|not known|no address|NotFound|resolve/i.test(e.server)
        ? `Den Mailserver «${host}» gibt es nicht. Bitte den Postausgangsserver prüfen.`
        : `Der Mailserver «${host}» ist über Port ${port} nicht erreichbar. Bitte Server und Port prüfen (465 = SSL, 587 = STARTTLS).`;
    case 'greeting':
    case 'starttls':
      return `Keine sichere Verbindung zu «${host}» über Port ${port}. Bitte den anderen Port versuchen (465 = SSL, 587 = STARTTLS)${said}.`;
    case 'ehlo':
      return `Der Mailserver «${host}» hat die Verbindung abgelehnt${said}.`;
    case 'auth':
      return `Anmeldung beim Mailserver abgelehnt. Bitte Benutzername «${user}» und Passwort prüfen. Gmail, iCloud und Microsoft verlangen ein App-Passwort${said}.`;
    case 'mail':
      return `Der Mailserver nimmt die Absenderadresse «${from}» nicht an. Meist muss sie zum Postfach «${user}» gehören${said}.`;
    case 'rcpt':
      return `Der Mailserver hat einen Empfänger abgelehnt${said}.`;
    default:
      return `Der Mailserver hat die E-Mail nicht angenommen${said}.`;
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return fail('Nur POST.', 405);

  // Wer ruft auf?
  const authHeader = req.headers.get('Authorization') ?? '';
  const caller = createClient(URL_, ANON, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false } });
  const { data: u } = await caller.auth.getUser();
  if (!u?.user) return fail('Nicht angemeldet.', 401);
  const { data: me } = await admin.from('profiles').select('id, role, company_id, active').eq('id', u.user.id).single();
  if (!me || !me.active) return fail('Kein aktives Profil.', 403);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return fail('Ungültige Anfrage.'); }
  const action = String(body.action ?? '');
  if (action === 'trick2_invoice' || action === 'trick2_test') return trick2(me, body, action);
  if (action === 'job_notify') return jobNotify(me, caller, body);
  if (action !== 'send' && action !== 'test') return fail('Unbekannte Aktion.');

  // Admin oder Buchhaltung mit «bearbeiten», Firma nicht gesperrt (mail_company prüft das in der Datenbank)
  const { data: company } = await caller.rpc('mail_company');
  if (!company) return fail('Belege senden dürfen nur Admins und Personen mit «Buchhaltung bearbeiten».', 403);
  if (action === 'test' && me.role !== 'admin') return fail('Die Test-E-Mail kann nur der Admin senden.', 403);

  const { data: s } = await admin.from('company_settings')
    .select('email, mail_mode, mail_from, mail_name, smtp_host, smtp_port, smtp_user, mail_bcc').eq('company_id', company).maybeSingle();
  if (!s || s.mail_mode !== 'smtp') return fail('Der Versand über das eigene Postfach ist in den Einstellungen nicht eingeschaltet.', 409);
  const from = String(s.mail_from || s.email || '').trim();
  if (!EMAIL.test(from)) return fail('Bitte in den Einstellungen unter «E-Mail-Versand» die Absender-E-Mail angeben.', 409);
  const host = String(s.smtp_host ?? '').trim().toLowerCase();
  if (!host) return fail('Bitte in den Einstellungen den Postausgangsserver (SMTP) angeben.', 409);
  const port = s.smtp_port === 587 ? 587 : 465;
  const user = String(s.smtp_user || from).trim();
  const { data: pass, error: pe } = await admin.rpc('mail_secret', { c: company });
  if (pe) return fail('Das Passwort des Postfachs konnte nicht gelesen werden.', 500);
  if (!pass) return fail('Bitte in den Einstellungen das Passwort des Postfachs speichern.', 409);
  const { data: co } = await admin.from('companies').select('name').eq('id', company).single();
  const fromName = String(s.mail_name || co?.name || '').trim();

  // Höchstens 200 E-Mails in 24 Stunden pro Firma (Schutz vor Missbrauch des Postfachs)
  const { count } = await admin.from('mail_log').select('id', { count: 'exact', head: true })
    .eq('company_id', company).gte('created_at', new Date(Date.now() - 864e5).toISOString());
  if ((count ?? 0) >= DAY_LIMIT) return fail(`Heute wurden schon ${DAY_LIMIT} E-Mails gesendet. Bitte morgen wieder versuchen.`, 429);

  // Mailserver darf keine interne Adresse sein
  try {
    const ips = [...await Deno.resolveDns(host, 'A').catch(() => [] as string[]), ...await Deno.resolveDns(host, 'AAAA').catch(() => [] as string[])];
    if (ips.some(internalIp)) return fail(`Der Mailserver «${host}» ist nicht erlaubt.`);
  } catch { /* Namensauflösung hier nicht möglich: die Verbindung prüft es */ }

  let kind: string, to: string[], subject: string, text: string, invoiceId: string | null = null;
  let attachment: { name: string; bytes: Uint8Array; type: string } | undefined;
  if (action === 'test') {
    kind = 'test';
    to = [from];
    subject = `Test-E-Mail von ${fromName || from}`;
    text = `Guten Tag\n\nDiese Test-E-Mail wurde direkt über Ihr Postfach ${from} (Server ${host}, Port ${port}) gesendet.\n\nDer Versand funktioniert: Rechnungen, Offerten und Zahlungserinnerungen gehen ab jetzt mit dieser Absenderadresse an Ihre Kunden.\n\nFreundliche Grüsse\n${fromName}`;
  } else {
    kind = String(body.kind ?? '');
    if (!(KINDS as readonly string[]).includes(kind)) return fail('Unbekannte Belegart.');
    invoiceId = String(body.invoice_id ?? '');
    if (!UUID.test(invoiceId)) return fail('Beleg fehlt.');
    const { data: inv } = await caller.from('invoices').select('id, kind, number').eq('id', invoiceId).maybeSingle();
    if (!inv) return fail('Beleg nicht gefunden.', 404);
    if ((kind === 'erinnerung' ? 'rechnung' : kind) !== inv.kind) return fail('Die Belegart passt nicht zum Beleg.');

    const m = readMail(body, `${KIND_LABEL[kind]}-${inv.number}.pdf`);
    if (typeof m === 'string') return fail(m);
    ({ to, subject, text, attachment } = m);
  }

  const rcpt = [...to];
  if (s.mail_bcc && action === 'send' && !rcpt.includes(from.toLowerCase())) rcpt.push(from);
  try {
    await sendSmtp({ host, port, user, pass: String(pass), from, rcpt, data: buildMessage({ fromName, from, to, subject, text, attachment }) });
  } catch (e) {
    if (e instanceof SmtpError) return fail(explain(e, host, port, from, user), 502);
    return fail('Die E-Mail konnte nicht gesendet werden.', 502);
  }

  await admin.from('mail_log').insert({ company_id: company, invoice_id: invoiceId, kind, recipients: to.join(', '), subject, sent_by: me.id });
  return json({ ok: true, from, to, bcc: rcpt.length > to.length });
});

/** Empfänger, Betreff, Text und PDF aus der Anfrage prüfen; Text = Fehlermeldung */
function readMail(body: Record<string, unknown>, defaultName: string):
  string | { to: string[]; subject: string; text: string; attachment: { name: string; bytes: Uint8Array; type: string } } {
  const raw = Array.isArray(body.to) ? body.to : [];
  const to = [...new Set(raw.map((x) => String(x).trim().toLowerCase()).filter(Boolean))];
  if (!to.length) return 'Bitte eine Empfänger-Adresse angeben.';
  if (to.length > MAX_TO) return `Höchstens ${MAX_TO} Empfänger.`;
  const bad = to.find((a) => !EMAIL.test(a) || a.length > 200);
  if (bad) return `«${bad}» ist keine gültige E-Mail-Adresse.`;

  const subject = String(body.subject ?? '').trim();
  if (!subject || subject.length > 200 || /[\r\n]/.test(subject)) return 'Bitte einen Betreff angeben (höchstens 200 Zeichen, eine Zeile).';
  const text = String(body.text ?? '');
  if (!text.trim() || text.length > 20000) return 'Bitte eine Nachricht schreiben (höchstens 20 000 Zeichen).';

  const pdf = String(body.pdf ?? '');
  if (!pdf || pdf.length > MAX_PDF * 1.4) return 'Das PDF fehlt oder ist zu gross (höchstens 4.5 MB).';
  let bytes: Uint8Array;
  try { bytes = fromB64(pdf); } catch { return 'Das PDF ist beschädigt.'; }
  if (bytes.length > MAX_PDF || new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') return 'Der Anhang ist kein gültiges PDF.';
  return { to, subject, text, attachment: { name: safeFileName(String(body.filename ?? defaultName)), bytes, type: 'application/pdf' } };
}

/** Rechnungen von Trick2 an die Firmen (0021): nur der Superadmin, Absender = Postfach aus «Rechnungen» (info@trick2.com) */
async function trick2(me: { id: string; role: string }, body: Record<string, unknown>, action: string): Promise<Response> {
  if (me.role !== 'superadmin') return fail('Rechnungen von Trick2 sendet nur der Superadmin.', 403);
  const { data: s } = await admin.from('trick2_billing').select('name, email, smtp_host, smtp_port, smtp_user, mail_bcc').eq('id', 1).maybeSingle();
  if (!s) return fail('Die Angaben von Trick2 fehlen (Migration 0021).', 409);
  const from = String(s.email ?? '').trim();
  if (!EMAIL.test(from)) return fail('Bitte unter «Rechnungen» die Absender-E-Mail von Trick2 angeben.', 409);
  const host = String(s.smtp_host ?? '').trim().toLowerCase();
  const port = s.smtp_port === 587 ? 587 : 465;
  const user = String(s.smtp_user || from).trim();
  const { data: pass, error: pe } = await admin.rpc('trick2_mail_secret');
  if (pe) return fail('Das Passwort des Postfachs konnte nicht gelesen werden.', 500);
  if (!pass) return fail(`Bitte unter «Rechnungen» das Passwort des Postfachs ${from} speichern.`, 409);
  const fromName = String(s.name || 'Trick2').trim();

  try {
    const ips = [...await Deno.resolveDns(host, 'A').catch(() => [] as string[]), ...await Deno.resolveDns(host, 'AAAA').catch(() => [] as string[])];
    if (ips.some(internalIp)) return fail(`Der Mailserver «${host}» ist nicht erlaubt.`);
  } catch { /* Namensauflösung hier nicht möglich: die Verbindung prüft es */ }

  let to: string[], subject: string, text: string, invoiceId: string | null = null;
  let attachment: { name: string; bytes: Uint8Array; type: string } | undefined;
  if (action === 'trick2_test') {
    to = [from];
    subject = 'Test-E-Mail für die Rechnungen von Trick2';
    text = `Guten Tag\n\nDiese Test-E-Mail wurde direkt über das Postfach ${from} (Server ${host}, Port ${port}) gesendet.\n\nDer Versand funktioniert: Lizenzrechnungen gehen ab jetzt mit dieser Absenderadresse an die Firmen.\n\nFreundliche Grüsse\n${fromName}`;
  } else {
    invoiceId = String(body.invoice_id ?? '');
    if (!UUID.test(invoiceId)) return fail('Rechnung fehlt.');
    const { data: inv } = await admin.from('trick2_invoices').select('id, number, status').eq('id', invoiceId).maybeSingle();
    if (!inv) return fail('Rechnung nicht gefunden.', 404);
    if (inv.status === 'storniert') return fail('Diese Rechnung ist storniert.', 409);
    // Höchstens 200 Rechnungen in 24 Stunden (Schutz vor Missbrauch des Postfachs)
    const { count } = await admin.from('trick2_invoices').select('id', { count: 'exact', head: true }).gte('sent_at', new Date(Date.now() - 864e5).toISOString());
    if ((count ?? 0) >= DAY_LIMIT) return fail(`Heute wurden schon ${DAY_LIMIT} Rechnungen gesendet. Bitte morgen wieder versuchen.`, 429);
    const m = readMail(body, `Rechnung-${inv.number}.pdf`);
    if (typeof m === 'string') return fail(m);
    ({ to, subject, text, attachment } = m);
  }

  const rcpt = [...to];
  if (s.mail_bcc && action === 'trick2_invoice' && !rcpt.includes(from.toLowerCase())) rcpt.push(from);
  try {
    await sendSmtp({ host, port, user, pass: String(pass), from, rcpt, data: buildMessage({ fromName, from, to, subject, text, attachment }) });
  } catch (e) {
    if (e instanceof SmtpError) return fail(explain(e, host, port, from, user), 502);
    return fail('Die E-Mail konnte nicht gesendet werden.', 502);
  }
  if (invoiceId) {
    const { data: cur } = await admin.from('trick2_invoices').select('status').eq('id', invoiceId).single();
    await admin.from('trick2_invoices').update({ sent_at: new Date().toISOString(), sent_to: to.join(', '), status: cur?.status === 'offen' ? 'versendet' : cur?.status })
      .eq('id', invoiceId);
  }
  return json({ ok: true, from, to, bcc: rcpt.length > to.length });
}

/** Postfach der Firma für den Versand; Text = Fehlermeldung */
async function companySmtp(company: string): Promise<string | { from: string; fromName: string; host: string; port: 465 | 587; user: string; pass: string; bcc: boolean }> {
  const { data: s } = await admin.from('company_settings')
    .select('email, mail_mode, mail_from, mail_name, smtp_host, smtp_port, smtp_user, mail_bcc').eq('company_id', company).maybeSingle();
  const setup = 'Der E-Mail-Versand ist noch nicht eingerichtet. Der Admin richtet ihn in den Einstellungen unter «E-Mail-Versand» ein (Direkt aus Trick2).';
  if (!s || s.mail_mode !== 'smtp') return setup;
  const from = String(s.mail_from || s.email || '').trim();
  const host = String(s.smtp_host ?? '').trim().toLowerCase();
  if (!EMAIL.test(from) || !host) return setup;
  const { data: pass, error: pe } = await admin.rpc('mail_secret', { c: company });
  if (pe || !pass) return setup;
  const { data: co } = await admin.from('companies').select('name').eq('id', company).single();
  try {
    const ips = [...await Deno.resolveDns(host, 'A').catch(() => [] as string[]), ...await Deno.resolveDns(host, 'AAAA').catch(() => [] as string[])];
    if (ips.some(internalIp)) return `Der Mailserver «${host}» ist nicht erlaubt.`;
  } catch { /* Namensauflösung hier nicht möglich: die Verbindung prüft es */ }
  return { from, fromName: String(s.mail_name || co?.name || '').trim(), host, port: s.smtp_port === 587 ? 587 : 465, user: String(s.smtp_user || from).trim(), pass: String(pass), bcc: s.mail_bcc !== false };
}

/**
 * «Meldung an …» nach dem Einsatz (0040_meldung.sql): Zentrale, Mitarbeitende (E-Mail an die Login-Adresse und Push) und Kunde
 * (Rapport und/oder Rechnung), jede E-Mail mit eigenen Anhängen. Den Rapport liest die Function selbst aus dem Speicher,
 * die Rechnung kommt als PDF aus der App (wie beim Rechnungsversand). Ohne eingerichtetes Postfach: nur Push an Mitarbeitende.
 */
// deno-lint-ignore no-explicit-any
async function jobNotify(me: { id: string; role: string; company_id: string | null }, caller: any, body: Record<string, unknown>): Promise<Response> {
  const jobId = String(body.job_id ?? '');
  if (!UUID.test(jobId)) return fail('Auftrag fehlt.');
  const { data: info, error: ie } = await caller.rpc('job_notify_info', { p_job: jobId });
  if (ie || !info) return fail(ie?.message?.slice(0, 200) || 'Auftrag nicht gefunden.', 403);
  const inf = info as NotifyInfo;
  const targets = readTargets(body.targets, inf);
  if (typeof targets === 'string') return fail(targets);
  const message = String(body.message ?? '');
  if (message.length > MAX_MESSAGE) return fail(`Die Nachricht ist zu lang (höchstens ${MAX_MESSAGE} Zeichen).`);
  const company = inf.company_id;

  // Mitarbeitende: nur aktive Personen der eigenen Firma, Adresse aus dem Profil
  const ids = targets.flatMap((t) => (t.type === 'person' ? [t.id] : []));
  if (ids.some((x) => !UUID.test(x))) return fail('Unbekannte Person.');
  const { data: ppl } = ids.length
    ? await admin.from('profiles').select('id, full_name, email, active, company_id, role').in('id', ids)
    : { data: [] as { id: string; full_name: string; email: string; active: boolean; company_id: string; role: string }[] };
  const people = new Map((ppl ?? []).filter((p) => p.active && p.company_id === company && p.role !== 'superadmin').map((p) => [p.id, p]));
  if (ids.some((x) => !people.has(x))) return fail('Eine gewählte Person gehört nicht (mehr) zur Firma.');

  const outside = targets.some((t) => t.type !== 'person');
  if (!inf.mail_ready && outside) {
    return fail('Der E-Mail-Versand ist noch nicht eingerichtet. Der Admin richtet ihn in den Einstellungen unter «E-Mail-Versand» ein (Direkt aus Trick2). Bis dahin erhalten nur Mitarbeitende eine Push-Nachricht.', 409);
  }

  // Push an die Mitarbeitenden (die Datenbank prüft nochmals und lässt die eigene Person weg)
  let pushed = 0;
  if (ids.length) {
    const { data: n, error: pe } = await caller.rpc('job_notify_push', { p_job: jobId, p_people: ids });
    if (pe) return fail(pe.message.slice(0, 200));
    pushed = Number(n ?? 0);
  }
  const { data: sender } = await admin.from('profiles').select('full_name').eq('id', me.id).single();
  const senderName = String(sender?.full_name ?? '').trim();
  if (!inf.mail_ready) return json({ ok: true, mail: false, pushed, sent: [], failed: [] });

  const smtp = await companySmtp(company);
  if (typeof smtp === 'string') return fail(smtp, 409);
  const mails = targets.filter((t) => t.type !== 'person' || EMAIL.test(String(people.get(t.id)?.email ?? '')));
  // Höchstens 200 E-Mails in 24 Stunden pro Firma und 30 pro Auftrag (Schutz vor Missbrauch des Postfachs)
  const since = new Date(Date.now() - 864e5).toISOString();
  const { count: nCo } = await admin.from('mail_log').select('id', { count: 'exact', head: true }).eq('company_id', company).gte('created_at', since);
  if ((nCo ?? 0) + mails.length > DAY_LIMIT) return fail(`Heute wurden schon ${nCo} E-Mails gesendet (höchstens ${DAY_LIMIT} in 24 Stunden). Bitte morgen wieder versuchen.`, 429);
  const { count: nJob } = await admin.from('mail_log').select('id', { count: 'exact', head: true }).eq('job_id', jobId).gte('created_at', since);
  if ((nJob ?? 0) + mails.length > 30) return fail('Zu diesem Auftrag wurden heute schon viele Meldungen gesendet. Bitte morgen wieder versuchen.', 429);

  // Anhänge: Rapport aus dem Speicher, Rechnung aus der App
  type Att = { name: string; bytes: Uint8Array; type: string };
  let rapport: Att | undefined, rechnung: Att | undefined;
  if (mails.some((t) => t.rapport) && inf.rapport) {
    const { data: file, error: fe } = await admin.storage.from('files').download(inf.rapport.path);
    if (fe || !file) return fail('Der Rapport (PDF) konnte nicht gelesen werden.', 500);
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length > 10_000_000 || new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') return fail('Der Rapport ist kein gültiges PDF oder zu gross.');
    rapport = { name: safeFileName(inf.rapport.name || 'Rapport.pdf'), bytes, type: 'application/pdf' };
  }
  if (mails.some((t) => t.type === 'kunde' && t.rechnung)) {
    const pdf = String(body.invoice_pdf ?? '');
    if (!pdf || pdf.length > MAX_PDF * 1.4) return fail('Das PDF der Rechnung fehlt oder ist zu gross (höchstens 4.5 MB).');
    let bytes: Uint8Array;
    try { bytes = fromB64(pdf); } catch { return fail('Das PDF der Rechnung ist beschädigt.'); }
    if (bytes.length > MAX_PDF || new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') return fail('Die Rechnung ist kein gültiges PDF.');
    rechnung = { name: safeFileName(`Rechnung-${inf.invoice!.number}.pdf`), bytes, type: 'application/pdf' };
  }

  const companyName = smtp.fromName;
  const sent: { label: string; to: string[] }[] = [], failed: { label: string; error: string }[] = [];
  for (const t of mails) {
    let to: string[], label: string, m: { subject: string; text: string };
    const files: Att[] = [];
    if (t.rapport && rapport) files.push(rapport);
    if (t.type === 'kunde') {
      if (t.rechnung && rechnung) files.push(rechnung);
      to = t.to; label = `Kunde (${inf.customer?.name ?? ''})`;
      m = customerMail(inf, { sender: senderName, company: companyName, message, rapport: !!(t.rapport && rapport), rechnung: !!(t.rechnung && rechnung) });
    } else if (t.type === 'zentrale') {
      to = [inf.central_email.trim().toLowerCase()]; label = 'Zentrale';
      m = internalMail(inf, { greet: '', sender: senderName, company: companyName, message, rapport: !!(t.rapport && rapport) });
    } else {
      const p = people.get(t.id)!;
      to = [String(p.email).trim().toLowerCase()]; label = p.full_name;
      m = internalMail(inf, { greet: firstName(p.full_name), sender: senderName, company: companyName, message, rapport: !!(t.rapport && rapport) });
    }
    const rcpt = [...to];
    if (smtp.bcc && t.type === 'kunde' && !rcpt.includes(smtp.from.toLowerCase())) rcpt.push(smtp.from);
    try {
      await sendSmtp({ host: smtp.host, port: smtp.port, user: smtp.user, pass: smtp.pass, from: smtp.from, rcpt,
        data: buildMessage({ fromName: smtp.fromName, from: smtp.from, to, subject: m.subject, text: m.text, attachments: files }) });
    } catch (e) {
      failed.push({ label, error: e instanceof SmtpError ? explain(e, smtp.host, smtp.port, smtp.from, smtp.user) : 'Die E-Mail konnte nicht gesendet werden.' });
      // Anmeldung oder Verbindung scheitert für alle gleich: nicht weiter versuchen
      if (e instanceof SmtpError && ['connect', 'greeting', 'starttls', 'ehlo', 'auth', 'mail'].includes(e.step)) break;
      continue;
    }
    const withInv = t.type === 'kunde' && !!(t.rechnung && rechnung);
    await admin.from('mail_log').insert({ company_id: company, job_id: jobId, invoice_id: withInv ? inf.invoice!.id : null, kind: withInv ? 'rechnung' : 'meldung',
      recipients: to.join(', '), subject: m.subject, sent_by: me.id });
    if (withInv && inf.invoice!.status === 'entwurf') {
      // versendet am: Datum in der Schweiz (sent_at ist ein Datum)
      await admin.from('invoices').update({ status: 'versendet', sent_at: new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' }) })
        .eq('id', inf.invoice!.id).eq('status', 'entwurf');
    }
    sent.push({ label, to });
  }
  if (!sent.length && failed.length) return fail(failed[0].error, 502);
  return json({ ok: true, mail: true, pushed, sent, failed, from: smtp.from });
}
