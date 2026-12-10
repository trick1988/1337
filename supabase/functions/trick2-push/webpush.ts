// Trick2 · Web Push ohne fremde Bibliotheken (nur WebCrypto, läuft in Deno und Node)
// Verschlüsselung nach RFC 8291 (aes128gcm), Absender-Ausweis VAPID nach RFC 8292.
// Der private VAPID-Schlüssel liegt im Vault der Datenbank (0031_push.sql) und verlässt Supabase nie.

const enc = new TextEncoder();

export function b64u(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64u(text: string): Uint8Array {
  const t = text.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(t + '='.repeat((4 - (t.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
const buf = (u: Uint8Array) => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', buf(ikm), 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: buf(salt), info: buf(info) }, key, bytes * 8));
}

/** Öffentlicher Schlüssel (65 Byte, unkomprimiert) aus einem privaten JWK */
const rawFromJwk = (j: JsonWebKey) => concat(new Uint8Array([4]), unb64u(j.x!), unb64u(j.y!));

/**
 * Nachricht für ein Gerät verschlüsseln (RFC 8291). p256dh und auth stammen aus der Anmeldung des Geräts.
 * salt und senderJwk nur für Tests (sonst zufällig bzw. für jede Nachricht neu).
 */
export async function encrypt(plain: Uint8Array, p256dh: string, auth: string, test?: { salt: Uint8Array; senderJwk: JsonWebKey }): Promise<Uint8Array> {
  const uaPublic = unb64u(p256dh);
  const authSecret = unb64u(auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4) throw new Error('Ungültiger Geräteschlüssel.');
  if (authSecret.length !== 16) throw new Error('Ungültiges Geräte-Geheimnis.');
  const salt = test?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  let senderPriv: CryptoKey, asPublic: Uint8Array;
  if (test) {
    senderPriv = await crypto.subtle.importKey('jwk', { ...test.senderJwk, key_ops: undefined, alg: undefined }, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
    asPublic = rawFromJwk(test.senderJwk);
  } else {
    const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
    senderPriv = pair.privateKey;
    asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  }
  const uaKey = await crypto.subtle.importKey('raw', buf(uaPublic), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, senderPriv, 256));
  const ikm = await hkdf(authSecret, ecdh, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', buf(cek), 'AES-GCM', false, ['encrypt']);
  // ein einziger Datensatz: Inhalt, Trennzeichen 2 (letzter Datensatz), keine Auffüllung
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: buf(nonce), tagLength: 128 }, key, buf(concat(plain, new Uint8Array([2])))));
  const rs = 4096;
  const header = concat(salt, new Uint8Array([rs >>> 24, (rs >>> 16) & 255, (rs >>> 8) & 255, rs & 255, asPublic.length]), asPublic);
  return concat(header, sealed);
}

export interface Vapid { publicKey: string; privateJwk: JsonWebKey; subject: string }

/** Neues VAPID-Schlüsselpaar: öffentlicher Schlüssel für die App, privater (JWK) für den Vault */
export async function newVapidKeys(): Promise<{ publicKey: string; privateJwk: JsonWebKey }> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
  const privateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const publicKey = b64u(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)));
  return { publicKey, privateJwk: { kty: privateJwk.kty, crv: privateJwk.crv, x: privateJwk.x, y: privateJwk.y, d: privateJwk.d } };
}

/** Kopfzeile Authorization nach RFC 8292 (gültig 12 Stunden) */
export async function vapidAuth(endpoint: string, v: Vapid, now = Date.now()): Promise<string> {
  const aud = new URL(endpoint).origin;
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(enc.encode(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: v.subject })));
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: v.privateJwk.x, y: v.privateJwk.y, d: v.privateJwk.d }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${head}.${claims}`)));
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${v.publicKey}`;
}

export interface Device { endpoint: string; p256dh: string; auth: string }
export interface SendResult { endpoint: string; status: number; ok: boolean; gone: boolean; error?: string }

/** Eine Nachricht an ein Gerät senden. gone: das Gerät ist abgemeldet (Eintrag löschen). */
export async function sendPush(d: Device, payload: unknown, v: Vapid, f: typeof fetch = fetch, ttl = 24 * 3600): Promise<SendResult> {
  try {
    if (!/^https:\/\//.test(d.endpoint)) return { endpoint: d.endpoint, status: 0, ok: false, gone: true, error: 'Ungültige Adresse' };
    const body = await encrypt(enc.encode(JSON.stringify(payload)), d.p256dh, d.auth);
    const r = await f(d.endpoint, {
      method: 'POST',
      headers: { Authorization: await vapidAuth(d.endpoint, v), TTL: String(ttl), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', Urgency: 'high' },
      body: buf(body)
    });
    const text = r.ok ? '' : (await r.text().catch(() => '')).slice(0, 200);
    return { endpoint: d.endpoint, status: r.status, ok: r.ok, gone: r.status === 404 || r.status === 410, ...(r.ok ? {} : { error: `${r.status} ${text}`.trim() }) };
  } catch (e) {
    const msg = (e as Error).message;
    // kaputte Schlüssel des Geräts: Anmeldung ist unbrauchbar
    return { endpoint: d.endpoint, status: 0, ok: false, gone: /Geräte/.test(msg), error: msg.slice(0, 200) };
  }
}
