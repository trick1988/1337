// Push-Nachrichten: Texte und Zusammenfassen (compose.ts), Verschlüsselung nach RFC 8291 (Prüfvektor aus dem RFC und
// Entschlüsseln wie ein Handy), VAPID-Ausweis nach RFC 8292 (Signatur prüfen) und Versand an einen nachgebauten Push-Dienst.
// Start: node tests/push.test.mjs
import ts from 'typescript';
import { readFileSync } from 'node:fs';

const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const js = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const C = await import(url(js(src('../supabase/functions/trick2-push/compose.ts'))));
const W = await import(url(js(src('../supabase/functions/trick2-push/webpush.ts'))));

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)})`);
const enc = new TextEncoder(), dec = new TextDecoder();

// ---------- Texte ----------
eq(C.dayCH('2026-12-14'), 'Mo 14.12.', 'Datum mit Wochentag');
eq(C.dayCH('2027-01-03'), 'So 03.01.', 'Sonntag');
const job = (op, data = {}, ref = 'j1', at = '1') => ({ kind: 'job', op, ref, data: { title: 'Rattenbekämpfung', date: '2026-12-14', start: '08:00', end: '09:00', place: 'Bäckerei, Winterthur', ...data }, created_at: at });
const shift = (op, data = {}, ref = 's1', at = '1') => ({ kind: 'shift', op, ref, data: { date: '2026-12-15', start: '07:00', end: '16:00', label: 'Frühdienst', ...data }, created_at: at });
eq(C.render(job('new')), { title: 'Neuer Einsatz', body: 'Rattenbekämpfung · Mo 14.12. 08:00–09:00 · Bäckerei, Winterthur', url: '/m/einsatzplanung/auftrag/j1' }, 'Neuer Einsatz');
eq(C.render(job('moved', { from_date: '2026-12-13', from_start: '10:00' })).body, 'Rattenbekämpfung · Mo 14.12. 08:00–09:00 · Bäckerei, Winterthur · bisher So 13.12. 10:00', 'Verschoben: neu und bisher');
eq(C.render(job('removed')).title + ' ' + C.render(job('removed')).url, 'Einsatz entfernt /m/einsatzplanung', 'Entfernt: führt zur Einsatzplanung (Einsatz nicht mehr sichtbar)');
eq(C.render(job('cancelled')).title, 'Einsatz abgesagt', 'Abgesagt');
eq(C.render(shift('new')), { title: 'Neue Schicht', body: 'Di 15.12. 07:00–16:00 · Frühdienst', url: '/m/personalplanung' }, 'Neue Schicht');
eq(C.render(shift('removed')).title, 'Schicht gelöscht', 'Schicht gelöscht');
eq(C.render(shift('moved', { start: '08:00', end: '17:00', from_date: '2026-12-15', from_start: '07:00', from_end: '16:00' })).body, 'Di 15.12. 08:00–17:00 · Frühdienst · bisher Di 15.12. 07:00–16:00', 'Schicht verschoben: neu und bisher');
eq(C.render({ kind: 'zone', op: 'new', ref: 'p1', data: { plan: 'Lagerhalle', zones: 'Rundgang A, Tor Süd' } }),
  { title: 'Neuer Zonenplan', body: 'Plan «Lagerhalle» · Ihre Flächen: Rundgang A, Tor Süd · unter «Dokumente»', url: '/m/mitarbeiterbereich' }, 'Zonenplan mit allen Flächen der Person');
eq(C.render({ kind: 'zone', op: 'removed', ref: 'p1', data: { plan: 'Lagerhalle' } }).title, 'Zonenplan zurückgezogen', 'Zonenplan zurückgezogen');
ok(C.render({ kind: 'test', op: 'test', ref: null, data: {} }).body.includes('eingeschaltet'), 'Testnachricht');

// ---------- Zusammenfassen ----------
eq(C.merge([job('new', {}, 'j1', '1'), job('moved', { start: '10:00', from_date: '2026-12-14', from_start: '08:00' }, 'j1', '2')]).map((m) => [m.op, m.data.start]), [['new', '10:00']], 'Neu + verschoben = neu mit neuer Zeit');
eq(C.merge([job('new', {}, 'j1', '1'), job('removed', {}, 'j1', '2')]), [], 'Neu + entfernt = nichts');
eq(C.merge([job('new', {}, 'j1', '1'), job('removed', {}, 'j1', '2'), job('new', { title: 'Wieder' }, 'j1', '3')]).map((m) => [m.op, m.data.title]), [['new', 'Wieder']], 'Neu, entfernt, wieder neu = neu');
eq(C.merge([job('removed', {}, 'j1', '1'), job('new', {}, 'j1', '2')]).map((m) => m.op), ['changed'], 'Entfernt + wieder eingetragen = geändert');
eq(C.merge([job('moved', { start: '09:00', from_date: '2026-12-14', from_start: '08:00', from_end: '09:00' }, 'j1', '1'), job('moved', { start: '10:00', from_date: '2026-12-14', from_start: '09:00' }, 'j1', '2')])
  .map((m) => [m.op, m.data.start, m.data.from_start]), [['moved', '10:00', '08:00']], 'Zweimal verschoben: bisher = ursprüngliche Zeit');
eq(C.merge([job('moved', { start: '10:00', end: '11:00', from_date: '2026-12-14', from_start: '08:00', from_end: '09:00' }, 'j1', '1'),
  job('moved', { start: '08:00', end: '09:00', from_date: '2026-12-14', from_start: '10:00', from_end: '11:00' }, 'j1', '2')]).map((m) => m.op), ['changed'], 'Hin und zurück verschoben: nur «geändert»');
eq(C.merge([job('changed', {}, 'j1', '1'), job('cancelled', {}, 'j1', '2')]).map((m) => m.op), ['cancelled'], 'Geändert + abgesagt = abgesagt');
eq(C.merge([job('new', {}, 'j1', '1'), job('new', {}, 'j2', '2')]).length, 2, 'Verschiedene Einsätze bleiben getrennt');
eq(C.compose([]), null, 'Nichts zu melden');
eq(C.compose([job('new', {}, 'j1'), job('removed', {}, 'j1', '2')]), null, 'Hebt sich auf: keine Nachricht');
const one = C.compose([job('new')]);
eq([one.title, one.tag, one.url], ['Neuer Einsatz', 'job-j1', '/m/einsatzplanung/auftrag/j1'], 'Eine Mitteilung: eigener Titel, ersetzt ältere zum selben Einsatz');
const many = C.compose(Array.from({ length: 6 }, (_, i) => shift('new', { date: `2026-12-${14 + i}` }, 's' + i, String(i))));
eq([many.title, many.url, many.body.split('\n').length], ['6 neue Schichten', '/m/personalplanung', 5], 'Sechs neue Schichten: eine Nachricht, vier Zeilen und «und 2 weitere»');
ok(many.body.endsWith('und 2 weitere'), 'Rest wird gezählt');
const mixed = C.compose([job('new'), shift('removed')]);
eq([mixed.title, mixed.url], ['2 Änderungen in Ihrer Planung', '/'], 'Gemischt: «2 Änderungen in Ihrer Planung», öffnet die Übersicht');

// ---------- Verschlüsselung: Prüfvektor aus RFC 8291 (Anhang A) ----------
const asPub = W.unb64u('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8');
const vec = await W.encrypt(enc.encode('When I grow up, I want to be a watermelon'), 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg',
  { salt: W.unb64u('DGv6ra1nlYgDCS1FRnbzlw'), senderJwk: { kty: 'EC', crv: 'P-256', x: W.b64u(asPub.slice(1, 33)), y: W.b64u(asPub.slice(33)), d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' } });
eq(W.b64u(vec), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
  'Verschlüsselung stimmt genau mit dem Beispiel aus RFC 8291 überein');

// ---------- Ein «Handy» entschlüsselt (Empfängerseite nach RFC 8291) ----------
const hkdf = async (salt, ikm, info, n) => new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info },
  await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8));
async function phone() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  return { pair, p256dh: W.b64u(pub), auth: W.b64u(auth), pub, authBytes: auth };
}
async function decrypt(ph, body) {
  const salt = body.slice(0, 16), idlen = body[20], asKey = body.slice(21, 21 + idlen), sealed = body.slice(21 + idlen);
  const as = await crypto.subtle.importKey('raw', asKey, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: as }, ph.pair.privateKey, 256));
  const info = new Uint8Array([...enc.encode('WebPush: info\0'), ...ph.pub, ...asKey]);
  const ikm = await hkdf(ph.authBytes, ecdh, info, 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']), sealed));
  ok(plain[plain.length - 1] === 2, 'Letzter Datensatz korrekt markiert');
  return dec.decode(plain.slice(0, -1));
}
const ph = await phone();
const text = JSON.stringify({ title: 'Neuer Einsatz', body: 'Rattenbekämpfung · Mo 14.12. 08:00–09:00 · Bäckerei Frischknecht, Winterthur', url: '/m/einsatzplanung' });
eq(await decrypt(ph, await W.encrypt(enc.encode(text), ph.p256dh, ph.auth)), text, 'Handy entschlüsselt die Nachricht (Umlaute, Zeichen)');
const twice = [await W.encrypt(enc.encode('x'), ph.p256dh, ph.auth), await W.encrypt(enc.encode('x'), ph.p256dh, ph.auth)];
ok(W.b64u(twice[0]) !== W.b64u(twice[1]), 'Jede Nachricht neu verschlüsselt (zufälliger Schlüssel und Salz)');
let bad = '';
try { await W.encrypt(enc.encode('x'), 'kaputt', ph.auth); } catch (e) { bad = e.message; }
ok(/Geräteschlüssel/.test(bad), 'Kaputter Geräteschlüssel wird erkannt');

// ---------- VAPID (RFC 8292) ----------
const keys = await W.newVapidKeys();
ok(W.unb64u(keys.publicKey).length === 65 && keys.privateJwk.d && !('key_ops' in keys.privateJwk), 'Neues VAPID-Schlüsselpaar (öffentlich 65 Byte, privat als JWK)');
const V = { ...keys, subject: 'https://trick2.com' };
const now = Date.UTC(2026, 11, 10, 9, 0, 0);
const hdr = await W.vapidAuth('https://fcm.googleapis.com/fcm/send/abc', V, now);
const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(hdr);
ok(!!m && m[4] === keys.publicKey, 'Kopfzeile «vapid t=…, k=…»');
const claims = JSON.parse(dec.decode(W.unb64u(m[2])));
eq([JSON.parse(dec.decode(W.unb64u(m[1]))).alg, claims.aud, claims.exp - now / 1000, claims.sub], ['ES256', 'https://fcm.googleapis.com', 43200, 'https://trick2.com'], 'Ausweis: Empfänger, 12 Stunden gültig, Absender trick2.com');
const pubKey = await crypto.subtle.importKey('raw', W.unb64u(keys.publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pubKey, W.unb64u(m[3]), enc.encode(`${m[1]}.${m[2]}`)), 'Signatur mit dem öffentlichen Schlüssel gültig');

// ---------- Versand an einen nachgebauten Push-Dienst ----------
let got = null;
const fakeFetch = (status) => async (u, init) => { got = { u, init }; return new Response(status === 201 ? '' : 'nein', { status }); };
const dev = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', p256dh: ph.p256dh, auth: ph.auth };
const r1 = await W.sendPush(dev, { title: 'Neue Schicht', body: 'Di 15.12.' }, V, fakeFetch(201));
ok(r1.ok && !r1.gone && got.init.headers['Content-Encoding'] === 'aes128gcm' && got.init.headers.TTL === '86400' && got.init.headers.Authorization.startsWith('vapid t='), 'Gesendet mit Verschlüsselung, Gültigkeit und Ausweis');
eq(JSON.parse(await decrypt(ph, new Uint8Array(got.init.body))), { title: 'Neue Schicht', body: 'Di 15.12.' }, 'Der Push-Dienst bekommt nur Verschlüsseltes, das Handy liest den Text');
ok((await W.sendPush(dev, {}, V, fakeFetch(410))).gone, '410: Gerät abgemeldet');
ok((await W.sendPush(dev, {}, V, fakeFetch(404))).gone, '404: Gerät abgemeldet');
const r5 = await W.sendPush(dev, {}, V, fakeFetch(503));
ok(!r5.ok && !r5.gone && /503/.test(r5.error), '503: später erneut versuchen');
ok((await W.sendPush({ ...dev, endpoint: 'http://unsicher.example' }, {}, V, fakeFetch(201))).gone, 'Unsichere Adresse wird nie angesprochen');

console.log(fails ? `\n${fails} Prüfung(en) fehlgeschlagen.` : '\nAlle Push-Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
