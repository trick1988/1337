// Trick2 · Edge Function "trick2-push"
// Verschickt die Push-Nachrichten an die Handys der Mitarbeitenden (0031_push.sql). Die Datenbank ruft sie auf, sobald
// Mitteilungen fällig sind (pg_cron alle 15 Sekunden über push_kick, mit dem Schlüssel aus dem Vault in der Kopfzeile x-push).
// Mehrere Mitteilungen an dieselbe Person werden zu einer Nachricht zusammengefasst (compose.ts), verschlüsselt (webpush.ts)
// und an alle angemeldeten Geräte der Person geschickt. Abgemeldete Geräte werden gelöscht.
// Aktionen: run (fällige Mitteilungen senden) · init (VAPID-Schlüssel einmalig erzeugen)
// Deploy: supabase functions deploy trick2-push --no-verify-jwt   (die Function prüft den Schlüssel selbst)
import { createClient } from 'npm:@supabase/supabase-js@2';
import { compose, type PushMsg } from './compose.ts';
import { newVapidKeys, sendPush, type Device, type SendResult, type Vapid } from './webpush.ts';

const URL_ = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const admin = createClient(URL_, SERVICE, { auth: { persistSession: false } });
const SUBJECT = 'https://trick2.com';
const TIME_BUDGET_MS = 25_000;
/** nur die bekannten Push-Dienste der Browser (wie push_subscribe) */
const PUSH_HOST = /^https:\/\/(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)\//;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await admin.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

/** VAPID-Schlüssel aus dem Vault; fehlt er, einmalig erzeugen (der private Schlüssel geht direkt in den Vault) */
async function vapid(): Promise<Vapid> {
  const cur = await rpc<{ public: string | null; jwk: string | null } | null>('push_vapid_get');
  if (cur?.public && cur.jwk) return { publicKey: cur.public, privateJwk: JSON.parse(cur.jwk), subject: SUBJECT };
  const k = await newVapidKeys();
  const pub = await rpc<string>('push_vapid_set', { p_public: k.publicKey, p_jwk: JSON.stringify(k.privateJwk) });
  if (pub !== k.publicKey) {
    // gleichzeitig hat ein anderer Aufruf schon einen Schlüssel abgelegt: diesen verwenden
    const again = await rpc<{ public: string; jwk: string }>('push_vapid_get');
    return { publicKey: again.public, privateJwk: JSON.parse(again.jwk), subject: SUBJECT };
  }
  return { publicKey: k.publicKey, privateJwk: k.privateJwk, subject: SUBJECT };
}

interface Group { profile_id: string; msgs: PushMsg[]; devices: Device[] }

async function run(v: Vapid) {
  const t0 = Date.now();
  let people = 0, sent = 0, failed = 0, gone = 0;
  while (Date.now() - t0 < TIME_BUDGET_MS) {
    const groups = await rpc<Group[]>('push_claim', { p_max: 300 });
    if (!groups?.length) break;
    const report = { done: [] as { ids: number[]; result: string }[], retry: [] as number[], ok: [] as string[], failed: [] as string[], gone: [] as string[] };
    await Promise.all(groups.map(async (g) => {
      people++;
      const ids = g.msgs.map((m) => Number(m.id));
      const payload = compose(g.msgs);
      if (!payload) { report.done.push({ ids, result: 'zusammengefasst' }); return; }
      const devices = g.devices.filter((d) => PUSH_HOST.test(d.endpoint));
      report.gone.push(...g.devices.filter((d) => !PUSH_HOST.test(d.endpoint)).map((d) => d.endpoint));
      const res: SendResult[] = await Promise.all(devices.map((d) => sendPush(d, payload, v)));
      for (const r of res) {
        if (r.ok) report.ok.push(r.endpoint);
        else if (r.gone) report.gone.push(r.endpoint);
        else report.failed.push(r.endpoint);
      }
      const nOk = res.filter((r) => r.ok).length;
      gone += res.filter((r) => r.gone).length;
      if (nOk) { sent++; report.done.push({ ids, result: nOk === 1 ? 'gesendet' : `gesendet (${nOk} Geräte)` }); }
      else if (res.length && res.every((r) => r.gone)) report.done.push({ ids, result: 'Gerät abgemeldet' });
      else if (!res.length) report.done.push({ ids, result: 'kein Gerät' });
      else { failed++; report.retry.push(...ids); console.error('Push fehlgeschlagen', res.map((r) => r.error).join(' | ')); }
    }));
    await rpc('push_done', { p: report });
  }
  return { people, sent, failed, gone, ms: Date.now() - t0 };
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Nur POST.' }, 405);
  const token = req.headers.get('x-push') ?? '';
  let okTok = false;
  try { okTok = token.length >= 32 && (await rpc<boolean>('push_check_token', { t: token })) === true; } catch { okTok = false; }
  if (!okTok) return json({ error: 'Nicht erlaubt.' }, 403);
  const body = await req.json().catch(() => ({})) as { action?: string };
  try {
    const v = await vapid();
    if (body.action === 'init') return json({ ok: true, publicKey: v.publicKey });
    if (body.action === 'run') return json({ ok: true, ...(await run(v)) });
    return json({ error: 'Unbekannte Aktion.' }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: (e as Error).message.slice(0, 300) }, 500);
  }
});
