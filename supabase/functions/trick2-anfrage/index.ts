// Trick2 · Edge Function "trick2-anfrage" (öffentlich, ohne Login: verify_jwt = false)
// Anfrageformular für Kundinnen und Kunden einer Firma: trick2.com/anfrage/<firma> oder eine Zeile auf der Firmen-Website.
//   GET  ?firma=<link-name>   → Formular (Firmenname, Logo, Probleme, Texte)
//   POST { firma, problem, … } → neue Anfrage im Modul «Anfragen», E-Mail ans Büro und Bestätigung an den Kunden
// Schutz: verstecktes Feld und Mindestzeit gegen Programme, höchstens 5 Anfragen pro Stunde und Absender,
// 300 pro Tag und Firma, 3 Bestätigungen pro Tag und E-Mail-Adresse, Fotos nur als JPEG/PNG bis 1.5 MB.
// Geschrieben wird nur hier mit der Service-Rolle; ohne Login gibt es keinen direkten Zugriff auf die Datenbank.
// Deploy: supabase functions deploy trick2-anfrage --no-verify-jwt
import { createClient } from 'npm:@supabase/supabase-js@2';
import { buildMessage, fromB64, sendSmtp } from '../trick2-mail/smtp.ts';
import { EMAIL, LIMITS, SLUG, checkPayload, clientIp, confirmMail, imageKind, officeMail, type LeadIn } from './rules.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Max-Age': '86400'
};
const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', ...extra } });
const fail = (msg: string, status = 400) => json({ error: msg }, status);

const URL_ = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const admin = createClient(URL_, SERVICE, { auth: { persistSession: false } });
const APP = 'https://trick2.com';
const MAX_BODY = 6_500_000;
const DAY_LIMIT = 200;   // wie trick2-mail: E-Mails pro Firma und Tag

interface Form { company_id: string; title: string; intro: string | null; problems: string[]; privacy_url: string | null; notify_office: boolean; notify_email: string | null; confirm_customer: boolean }

/** Formular einer Firma, nur wenn eingeschaltet, die Firma nicht gesperrt ist und das Modul gebucht hat */
async function formOf(slug: string): Promise<{ form: Form; company: string } | null> {
  if (!SLUG.test(slug) || slug.includes('--')) return null;
  const { data: f } = await admin.from('lead_forms')
    .select('company_id, title, intro, problems, privacy_url, notify_office, notify_email, confirm_customer, enabled').eq('slug', slug).maybeSingle();
  if (!f || !f.enabled) return null;
  const [{ data: co }, { data: mod }] = await Promise.all([
    admin.from('companies').select('name, status').eq('id', f.company_id).single(),
    admin.from('company_modules').select('module_key').eq('company_id', f.company_id).eq('module_key', 'anfragen').maybeSingle()
  ]);
  if (!co || co.status === 'gesperrt' || !mod) return null;
  return { form: f as Form, company: co.name as string };
}

/** Kennung des Absenders ohne die IP-Adresse selbst zu speichern */
async function ipHash(ip: string, company: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${ip}|${company}|${SERVICE.slice(-24)}`));
  return Array.from(new Uint8Array(d), (x) => x.toString(16).padStart(2, '0')).join('').slice(0, 40);
}

/** Private oder interne Adressen sind als Mailserver nicht erlaubt */
function internalIp(ip: string): boolean {
  if (ip.includes(':')) return /^(::1?|fc|fd|fe80)/i.test(ip) || ip.toLowerCase().startsWith('::ffff:');
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

/** E-Mails über das Postfach der Firma (nur wenn in den Einstellungen eingeschaltet). Fehler stoppen die Anfrage nicht. */
async function sendMails(company_id: string, company: string, form: Form, l: LeadIn, photos: number, confirmOk: boolean) {
  try {
    const wantOffice = form.notify_office, wantConfirm = form.confirm_customer && !!l.email && confirmOk;
    if (!wantOffice && !wantConfirm) return;
    const { data: s } = await admin.from('company_settings')
      .select('email, phone, mail_mode, mail_from, mail_name, smtp_host, smtp_port, smtp_user').eq('company_id', company_id).maybeSingle();
    if (!s || s.mail_mode !== 'smtp') return;
    const from = String(s.mail_from || s.email || '').trim();
    const host = String(s.smtp_host ?? '').trim().toLowerCase();
    if (!EMAIL.test(from) || !host) return;
    try {
      const ips = [...await Deno.resolveDns(host, 'A').catch(() => [] as string[]), ...await Deno.resolveDns(host, 'AAAA').catch(() => [] as string[])];
      if (ips.some(internalIp)) return;
    } catch { /* Namensauflösung hier nicht möglich: die Verbindung prüft es */ }
    const { data: pass } = await admin.rpc('mail_secret', { c: company_id });
    if (!pass) return;
    const { count } = await admin.from('mail_log').select('id', { count: 'exact', head: true })
      .eq('company_id', company_id).gte('created_at', new Date(Date.now() - 864e5).toISOString());
    let left = DAY_LIMIT - (count ?? 0);
    const port = s.smtp_port === 587 ? 587 : 465;
    const user = String(s.smtp_user || from).trim();
    const fromName = String(s.mail_name || company).trim();
    const send = async (kind: 'anfrage' | 'bestaetigung', to: string, m: { subject: string; text: string }, replyTo?: string) => {
      if (left <= 0) return;
      left--;
      try {
        await sendSmtp({ host, port, user, pass: String(pass), from, rcpt: [to], data: buildMessage({ fromName, from, to: [to], subject: m.subject, text: m.text, replyTo }) });
        await admin.from('mail_log').insert({ company_id, kind, recipients: to, subject: m.subject });
      } catch (e) { console.error('Mail', kind, (e as Error).message); }
    };
    if (wantOffice) {
      const to = String(form.notify_email || s.email || from).trim().toLowerCase();
      if (EMAIL.test(to)) await send('anfrage', to, officeMail(l, company, photos, `${APP}/m/anfragen`), l.email ?? undefined);
    }
    if (wantConfirm) await send('bestaetigung', l.email!, confirmMail(l, company, s.phone ?? null));
  } catch (e) { console.error('Mails', (e as Error).message); }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  // ---------- Formular laden ----------
  if (req.method === 'GET') {
    const slug = (new URL(req.url).searchParams.get('firma') ?? '').trim().toLowerCase();
    const hit = await formOf(slug);
    if (!hit) return fail('Dieses Anfrageformular gibt es nicht oder es ist ausgeschaltet.', 404);
    const { data: s } = await admin.from('company_settings').select('phone, website, logo_path, mail_mode').eq('company_id', hit.form.company_id).maybeSingle();
    let logo: string | null = null;
    if (s?.logo_path) {
      const { data: u } = await admin.storage.from('files').createSignedUrl(s.logo_path, 12 * 3600);
      logo = u?.signedUrl ?? null;
    }
    return json({
      company: hit.company, logo, title: hit.form.title, intro: hit.form.intro, problems: hit.form.problems ?? [],
      privacy_url: hit.form.privacy_url, phone: s?.phone ?? null, website: s?.website ?? null,
      // «Bestätigung ist unterwegs» nur, wenn die Firma E-Mails wirklich direkt aus Trick2 sendet
      confirm: !!hit.form.confirm_customer && s?.mail_mode === 'smtp'
    }, 200, { 'Cache-Control': 'public, max-age=120' });
  }
  if (req.method !== 'POST') return fail('Nur GET oder POST.', 405);

  // ---------- Anfrage senden ----------
  const len = Number(req.headers.get('content-length') ?? 0);
  if (len > MAX_BODY) return fail('Die Anfrage ist zu gross. Bitte weniger oder kleinere Fotos anhängen.', 413);
  let raw: string;
  try { raw = await req.text(); } catch { return fail('Ungültige Anfrage.'); }
  if (raw.length > MAX_BODY) return fail('Die Anfrage ist zu gross. Bitte weniger oder kleinere Fotos anhängen.', 413);
  let body: Record<string, unknown>;
  try { body = JSON.parse(raw); } catch { return fail('Ungültige Anfrage.'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail('Ungültige Anfrage.');

  const hit = await formOf(String(body.firma ?? '').trim().toLowerCase());
  if (!hit) return fail('Dieses Anfrageformular gibt es nicht oder es ist ausgeschaltet.', 404);
  const co = hit.form.company_id;

  const c = checkPayload(body);
  if ('spam' in c) return json({ ok: true });            // still verwerfen
  if ('error' in c) return fail(c.error);
  const l = c.lead;

  // Grenzen: pro Absender und Stunde, pro Firma und Tag
  const hash = await ipHash(clientIp(req.headers), co);
  const hourAgo = new Date(Date.now() - 3600e3).toISOString(), dayAgo = new Date(Date.now() - 864e5).toISOString();
  const [{ count: perIp }, { count: perCo }, mailCount] = await Promise.all([
    admin.from('lead_rate').select('id', { count: 'exact', head: true }).eq('company_id', co).eq('ip_hash', hash).gte('created_at', hourAgo),
    admin.from('lead_rate').select('id', { count: 'exact', head: true }).eq('company_id', co).gte('created_at', dayAgo),
    l.email ? admin.from('lead_rate').select('id', { count: 'exact', head: true }).eq('email', l.email).gte('created_at', dayAgo) : Promise.resolve({ count: 0 })
  ]);
  if ((perIp ?? 0) >= LIMITS.perIpHour) return fail('Sie haben in kurzer Zeit schon mehrere Anfragen gesendet. Bitte später nochmals versuchen oder anrufen.', 429);
  if ((perCo ?? 0) >= LIMITS.perCompanyDay) return fail('Heute sind sehr viele Anfragen eingegangen. Bitte rufen Sie uns an.', 429);
  await admin.from('lead_rate').insert({ company_id: co, ip_hash: hash, email: l.email });
  // Alte Einträge aufräumen (nach 2 Tagen nicht mehr nötig)
  void admin.from('lead_rate').delete().lt('created_at', new Date(Date.now() - 2 * 864e5).toISOString()).then(() => undefined, () => undefined);

  // Fotos prüfen und ablegen (Ordner der Firma, für alle mit Zugriff aufs Modul sichtbar)
  const paths: string[] = [];
  for (const p of c.photos) {
    let bytes: Uint8Array;
    try { bytes = fromB64(p); } catch { continue; }
    const kind = imageKind(bytes);
    if (!kind || bytes.length > 1_500_000) continue;
    const path = `${co}/shared/anfrage-${crypto.randomUUID()}.${kind}`;
    const { error } = await admin.storage.from('files').upload(path, bytes, { contentType: kind === 'png' ? 'image/png' : 'image/jpeg' });
    if (!error) paths.push(path);
  }

  const { error } = await admin.from('leads').insert({ ...l, company_id: co, status: 'neu', sort: -Math.round(Date.now() / 1000), photos: paths });
  if (error) {
    for (const p of paths) await admin.storage.from('files').remove([p]).catch(() => undefined);
    console.error('Anfrage', error.message);
    return fail('Die Anfrage konnte nicht gespeichert werden. Bitte später nochmals versuchen oder anrufen.', 500);
  }

  // E-Mails im Hintergrund (die Kundin wartet nicht auf den Mailserver)
  const task = sendMails(co, hit.company, hit.form, l, paths.length, (mailCount.count ?? 0) < LIMITS.confirmPerEmailDay);
  const rt = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime;
  if (rt?.waitUntil) rt.waitUntil(task); else await task;
  return json({ ok: true });
});
