// Trick2 · Edge Function "trick2-meldung" (öffentlich, ohne Login: verify_jwt = false)
// Mangel per QR-Code melden: trick2.com/melden/<schluessel> (QR-Code am Objekt).
//   GET  ?p=<schluessel>        → Formular (Firma, Logo, Meldepunkt, Ort, Kategorien)
//   POST { p, title, … }        → neue Meldung «neu» in den Mängelmeldungen der Firma, mit bis zu 3 Fotos
// Schutz: verstecktes Feld und Mindestzeit gegen Programme; Grenzen pro Absender, Meldepunkt und Firma setzt die Datenbank
// (defect_qr_report in 0046_qr_meldung.sql); Fotos nur als JPEG/PNG bis 1.5 MB.
// Geschrieben wird nur hier mit der Service-Rolle; ohne Login gibt es keinen direkten Zugriff auf die Datenbank.
// Deploy: supabase functions deploy trick2-meldung --no-verify-jwt
import { createClient } from 'npm:@supabase/supabase-js@2';
import { fromB64 } from '../trick2-mail/smtp.ts';
import { TOKEN, checkReport, clientIp, imageKind, publicError } from './rules.ts';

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
const MAX_BODY = 6_500_000;
const GONE = 'Dieser QR-Code ist nicht (mehr) aktiv. Bitte melden Sie den Mangel direkt bei der Verwaltung.';

interface Form { company_id: string; company: string; name: string; place: string; category: string; categories: string[] }

async function formOf(token: string): Promise<Form | null> {
  if (!TOKEN.test(token)) return null;
  const { data, error } = await admin.rpc('defect_qr_form', { p_token: token });
  if (error) { console.error('Formular', error.message); return null; }
  return (data as Form | null) ?? null;
}

/** Kennung des Absenders ohne die IP-Adresse selbst zu speichern */
async function ipHash(ip: string, token: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${ip}|${token}|${SERVICE.slice(-24)}`));
  return Array.from(new Uint8Array(d), (x) => x.toString(16).padStart(2, '0')).join('').slice(0, 40);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  // ---------- Formular laden ----------
  if (req.method === 'GET') {
    const token = (new URL(req.url).searchParams.get('p') ?? '').trim().toLowerCase();
    const f = await formOf(token);
    if (!f) return fail(GONE, 404);
    const { data: s } = await admin.from('company_settings').select('phone, logo_path').eq('company_id', f.company_id).maybeSingle();
    let logo: string | null = null;
    if (s?.logo_path) {
      const { data: u } = await admin.storage.from('files').createSignedUrl(s.logo_path, 12 * 3600);
      logo = u?.signedUrl ?? null;
    }
    return json({ company: f.company, logo, phone: s?.phone ?? null, name: f.name, place: f.place, category: f.category, categories: f.categories ?? [] },
      200, { 'Cache-Control': 'public, max-age=120' });
  }
  if (req.method !== 'POST') return fail('Nur GET oder POST.', 405);

  // ---------- Meldung senden ----------
  const len = Number(req.headers.get('content-length') ?? 0);
  if (len > MAX_BODY) return fail('Die Meldung ist zu gross. Bitte weniger oder kleinere Fotos anhängen.', 413);
  let raw: string;
  try { raw = await req.text(); } catch { return fail('Ungültige Anfrage.'); }
  if (raw.length > MAX_BODY) return fail('Die Meldung ist zu gross. Bitte weniger oder kleinere Fotos anhängen.', 413);
  let body: Record<string, unknown>;
  try { body = JSON.parse(raw); } catch { return fail('Ungültige Anfrage.'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail('Ungültige Anfrage.');

  const token = String(body.p ?? '').trim().toLowerCase();
  if (!(await formOf(token))) return fail(GONE, 404);
  const c = checkReport(body);
  if ('spam' in c) return json({ ok: true, no: null });            // still verwerfen
  if ('error' in c) return fail(c.error);
  const r = c.report;

  const { data, error } = await admin.rpc('defect_qr_report', {
    p_token: token, p_ip_hash: await ipHash(clientIp(req.headers), token), p_title: r.title, p_description: r.description,
    p_category: r.category, p_room: r.room, p_name: r.name, p_contact: r.contact
  });
  if (error || !data) {
    const m = publicError(error?.message);
    if (!m) console.error('Meldung', error?.message);
    return fail(m ?? 'Die Meldung konnte nicht gespeichert werden. Bitte später nochmals versuchen.', m?.startsWith('Sie haben') || m?.startsWith('Heute') ? 429 : m ? 400 : 500);
  }
  const d = data as { company_id: string; id: string; no: number };

  // Fotos prüfen und ablegen (Ordner der Firma, sichtbar für alle mit den Mängelmeldungen)
  let saved = 0;
  for (const p of c.photos) {
    let bytes: Uint8Array;
    try { bytes = fromB64(p); } catch { continue; }
    const kind = imageKind(bytes);
    if (!kind || bytes.length > 1_500_000) continue;
    const path = `${d.company_id}/shared/${crypto.randomUUID()}-qr-meldung.${kind}`;
    const up = await admin.storage.from('files').upload(path, bytes, { contentType: kind === 'png' ? 'image/png' : 'image/jpeg' });
    if (up.error) continue;
    const { error: pe } = await admin.rpc('defect_qr_photo', { p_defect: d.id, p_path: path });
    if (pe) { await admin.storage.from('files').remove([path]).catch(() => undefined); continue; }
    saved++;
  }
  return json({ ok: true, no: d.no, photos: saved });
});
