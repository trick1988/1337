// Trick2 · Edge Function "trick2-mail"
// Sendet Rechnungen, Offerten und Zahlungserinnerungen als PDF über das eigene Postfach der Firma (SMTP).
// Absender ist die Adresse aus den Einstellungen (z. B. buchhaltung@firma.ch), nicht Trick2.
// Das Passwort des Postfachs liegt verschlüsselt im Supabase Vault und wird nur hier mit der Service-Rolle gelesen.
// Aktionen: send (Beleg senden, Admin oder Buchhaltung mit «bearbeiten») · test (Test-E-Mail an die Absenderadresse, nur Admin)
// Deploy: supabase functions deploy trick2-mail
import { createClient } from 'npm:@supabase/supabase-js@2';
import { buildMessage, fromB64, safeFileName, sendSmtp, SmtpError } from './smtp.ts';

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

    const raw = Array.isArray(body.to) ? body.to : [];
    to = [...new Set(raw.map((x) => String(x).trim().toLowerCase()).filter(Boolean))];
    if (!to.length) return fail('Bitte eine Empfänger-Adresse angeben.');
    if (to.length > MAX_TO) return fail(`Höchstens ${MAX_TO} Empfänger.`);
    const bad = to.find((a) => !EMAIL.test(a) || a.length > 200);
    if (bad) return fail(`«${bad}» ist keine gültige E-Mail-Adresse.`);

    subject = String(body.subject ?? '').trim();
    if (!subject || subject.length > 200 || /[\r\n]/.test(subject)) return fail('Bitte einen Betreff angeben (höchstens 200 Zeichen, eine Zeile).');
    text = String(body.text ?? '');
    if (!text.trim() || text.length > 20000) return fail('Bitte eine Nachricht schreiben (höchstens 20 000 Zeichen).');

    const pdf = String(body.pdf ?? '');
    if (!pdf || pdf.length > MAX_PDF * 1.4) return fail('Das PDF fehlt oder ist zu gross (höchstens 4.5 MB).');
    let bytes: Uint8Array;
    try { bytes = fromB64(pdf); } catch { return fail('Das PDF ist beschädigt.'); }
    if (bytes.length > MAX_PDF || new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') return fail('Der Anhang ist kein gültiges PDF.');
    attachment = { name: safeFileName(String(body.filename ?? `${KIND_LABEL[kind]}-${inv.number}.pdf`)), bytes, type: 'application/pdf' };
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
