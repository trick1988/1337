// SMTP-Client der Edge Function trick2-mail gegen einen nachgebauten Mailserver (lokal, ohne Internet):
// Port 465 (SSL) und 587 (STARTTLS), AUTH PLAIN und LOGIN, Kopie an den Absender, Umlaute in Name, Betreff, Text,
// PDF-Anhang unverändert, Fehler (falsches Passwort, Server ohne Verschlüsselung, Empfänger oder Absender abgelehnt, keine Antwort).
// Start: node tests/smtp.test.mjs   (braucht openssl für ein Test-Zertifikat)
import ts from 'typescript';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';
import tls from 'node:tls';

const src = readFileSync(new URL('../supabase/functions/trick2-mail/smtp.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };

// ---------- Test-Zertifikat ----------
const dir = mkdtempSync(join(tmpdir(), 'smtp-test-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'), '-days', '1', '-subj', '/CN=mail.test.local', '-addext', 'subjectAltName=DNS:mail.test.local'], { stdio: 'ignore' });
const key = readFileSync(join(dir, 'k.pem')), cert = readFileSync(join(dir, 'c.pem'));
rmSync(dir, { recursive: true, force: true });

// ---------- Nachgebauter Mailserver ----------
// opts: { starttls, mechs: 'PLAIN LOGIN', user, pass, rejectRcpt, rejectFrom, silent, plainAuth }
const log = [];
function session(sock, opts, secure) {
  const st = { tls: secure, authed: false, from: null, rcpt: [], data: null, authCmds: [] };
  log.push(st);
  let cur = sock, buf = '', inData = false, authStep = null, loginUser = '';
  const say = (s) => cur.write(s + '\r\n');
  sock.on('error', () => {});
  if (opts.silent) return;
  const ehlo = () => {
    const caps = ['250-mail.test.local hallo', '250-SIZE 10000000', '250-8BITMIME'];
    if (!st.tls && opts.starttls) caps.push('250-STARTTLS');
    if (st.tls || opts.plainAuth) caps.push(`250-AUTH ${opts.mechs ?? 'PLAIN LOGIN'}`);
    caps.push('250 SMTPUTF8');
    cur.write(caps.join('\r\n') + '\r\n');
  };
  const onLine = (line) => {
    if (authStep === 'user') { loginUser = Buffer.from(line, 'base64').toString(); authStep = 'pass'; return say('334 UGFzc3dvcmQ6'); }
    if (authStep === 'pass') { authStep = null; const p = Buffer.from(line, 'base64').toString(); if (loginUser === opts.user && p === opts.pass) { st.authed = true; return say('235 2.7.0 ok'); } return say('535 5.7.8 Authentication failed'); }
    const [verb, ...rest] = line.split(' '); const arg = rest.join(' ');
    switch (verb.toUpperCase()) {
      case 'EHLO': return ehlo();
      case 'STARTTLS': {
        say('220 2.0.0 los');
        cur.removeAllListeners('data');
        cur = new tls.TLSSocket(cur, { isServer: true, key, cert });
        cur.on('error', () => {});
        cur.on('data', onData);
        st.tls = true;
        return 'upgraded';
      }
      case 'AUTH': {
        st.authCmds.push(arg.split(' ')[0]);
        if (!st.tls) return say('538 5.7.11 Encryption required');
        if (/^PLAIN /i.test(arg)) {
          const [, u, p] = Buffer.from(arg.slice(6), 'base64').toString().split('\0');
          if (u === opts.user && p === opts.pass) { st.authed = true; return say('235 2.7.0 ok'); }
          return say('535 5.7.8 Username and Password not accepted');
        }
        if (/^LOGIN$/i.test(arg)) { authStep = 'user'; return say('334 VXNlcm5hbWU6'); }
        return say('504 unbekannt');
      }
      case 'MAIL': {
        if (!st.authed) return say('530 5.7.0 Authentication required');
        st.from = /<(.*)>/.exec(arg)[1];
        if (opts.rejectFrom) return say('553 5.7.1 Sender address rejected: not owned by user');
        return say('250 2.1.0 ok');
      }
      case 'RCPT': {
        const a = /<(.*)>/.exec(arg)[1];
        if (a === opts.rejectRcpt) return say('550 5.1.1 User unknown');
        st.rcpt.push(a); return say('250 2.1.5 ok');
      }
      case 'DATA': inData = true; return say('354 Ende mit <CRLF>.<CRLF>');
      case 'QUIT': say('221 tschuess'); return cur.end();
      default: return say('502 unbekannt');
    }
  };
  function onData(d) {
    buf += d.toString('latin1');
    for (;;) {
      if (inData) {
        const i = buf.indexOf('\r\n.\r\n');
        if (i < 0) return;
        const raw = buf.slice(0, i + 2); buf = buf.slice(i + 5); inData = false;
        st.data = Buffer.from(raw.replace(/^\.\./gm, '.'), 'latin1').toString('utf8');
        say('250 2.0.0 Ok: queued as ABC123');
        continue;
      }
      const i = buf.indexOf('\r\n');
      if (i < 0) return;
      const line = buf.slice(0, i); buf = buf.slice(i + 2);
      if (onLine(line) === 'upgraded') return;
    }
  }
  sock.on('data', onData);
  say('220 mail.test.local ESMTP bereit');
}
function servers(opts) {
  const plain = net.createServer((s) => session(s, opts, false)).listen(0);
  const secure = tls.createServer({ key, cert }, (s) => session(s, opts, true)).listen(0);
  return { plain, secure, close: () => { plain.close(); secure.close(); } };
}

// ---------- Deno-Schnittstelle für Node nachbauen ----------
let ports = {};
function wrap(sock) {
  const q = []; let ended = false, waiting = null, error = null;
  sock.on('data', (d) => { q.push(d); if (waiting) { const w = waiting; waiting = null; w(); } });
  sock.on('end', () => { ended = true; if (waiting) { const w = waiting; waiting = null; w(); } });
  sock.on('error', (e) => { error = e; if (waiting) { const w = waiting; waiting = null; w(); } });
  return {
    _sock: sock,
    async read(buf) {
      while (!q.length && !ended && !error) await new Promise((r) => (waiting = r));
      if (error) throw error;
      if (!q.length) return null;
      const d = q[0], n = Math.min(d.length, buf.length);
      buf.set(d.subarray(0, n));
      if (n < d.length) q[0] = d.subarray(n); else q.shift();
      return n;
    },
    write(data) { return new Promise((res, rej) => sock.write(data, (e) => (e ? rej(e) : res(data.length)))); },
    close() { sock.destroy(); }
  };
}
globalThis.Deno = {
  connect: ({ port }) => new Promise((res, rej) => { const s = net.connect(ports[port], '127.0.0.1', () => res(wrap(s))); s.once('error', rej); }),
  connectTls: ({ port, hostname }) => new Promise((res, rej) => { const s = tls.connect({ port: ports[port], host: '127.0.0.1', servername: hostname, ca: cert }, () => res(wrap(s))); s.once('error', rej); }),
  startTls: (conn, { hostname }) => new Promise((res, rej) => { conn._sock.removeAllListeners('data'); const s = tls.connect({ socket: conn._sock, servername: hostname, ca: cert }, () => res(wrap(s))); s.once('error', rej); })
};
const m = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));

// ---------- Kleiner MIME-Leser für die Prüfungen ----------
const words = (s) => s.replace(/\r\n /g, ' ').replace(/\?=\s+=\?/g, '?==?').replace(/=\?UTF-8\?B\?([^?]*)\?=/g, (_, b) => Buffer.from(b, 'base64').toString('utf8'));
function parse(raw) {
  const [h, ...rest] = raw.split('\r\n\r\n');
  const head = {};
  for (const l of h.replace(/\r\n[ \t]/g, ' ').split('\r\n')) { const i = l.indexOf(':'); head[l.slice(0, i).toLowerCase()] = l.slice(i + 1).trim(); }
  return { head, body: rest.join('\r\n\r\n') };
}

const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from(Array.from({ length: 70000 }, (_, i) => (i * 37) % 256)), Buffer.from('\n.\n..\n%%EOF')]);
const base = { host: 'mail.test.local', user: 'buchhaltung@firma.ch', pass: 'Gehe1m!ß', from: 'buchhaltung@firma.ch', helo: 'trick2.com' };
const msg = (to = ['kunde@beispiel.ch']) => m.buildMessage({
  fromName: 'Müller Schädlingsbekämpfung AG', from: base.from, to,
  subject: 'Rechnung R-2026-0042 – Müller Schädlingsbekämpfung AG, Wespennest entfernt',
  text: 'Guten Tag\n\nIm Anhang erhalten Sie unsere Rechnung über CHF 1\'234.50.\n.\nFreundliche Grüsse',
  attachment: { name: 'Rechnung-R-2026-0042.pdf', bytes: new Uint8Array(pdf), type: 'application/pdf' }
});

// 1) Port 465, AUTH PLAIN, Kopie an den Absender
{
  const sv = servers({ user: base.user, pass: base.pass, mechs: 'PLAIN LOGIN' }); log.length = 0;
  await new Promise((r) => setTimeout(r, 50)); ports = { 465: sv.secure.address().port, 587: sv.plain.address().port };
  const answer = await m.sendSmtp({ ...base, port: 465, rcpt: ['kunde@beispiel.ch', base.from], data: msg() });
  const st = log[0];
  ok(/queued as ABC123/.test(answer), 'Port 465: E-Mail angenommen (Antwort mit Queue-ID)');
  ok(st.tls && st.authCmds.join() === 'PLAIN' && st.from === base.from, 'SSL von Anfang an, Anmeldung mit AUTH PLAIN, Absender = Postfach');
  ok(st.rcpt.join() === 'kunde@beispiel.ch,buchhaltung@firma.ch', 'Empfänger und Kopie an den Absender');
  const p = parse(st.data);
  ok(words(p.head.from) === '"Müller Schädlingsbekämpfung AG" <buchhaltung@firma.ch>' || words(p.head.from) === 'Müller Schädlingsbekämpfung AG <buchhaltung@firma.ch>', `Absender mit Umlauten: ${words(p.head.from)}`);
  ok(p.head.to === 'kunde@beispiel.ch', 'Kopie an den Absender steht nicht im «An»');
  ok(words(p.head.subject) === 'Rechnung R-2026-0042 – Müller Schädlingsbekämpfung AG, Wespennest entfernt', `Betreff mit Umlauten und Gedankenstrich: ${words(p.head.subject)}`);
  { const longL = st.data.split('\r\n').filter((l) => l.length > 78); ok(!longL.length, 'Keine Zeile länger als 78 Zeichen' + (longL.length ? ': ' + longL[0] : '')); }
  ok(/^<[0-9a-f-]+@firma\.ch>$/.test(p.head['message-id']) && /\+0000$/.test(p.head.date), 'Message-ID mit Domain der Firma, Datum mit Zeitzone');
  const boundary = /boundary="([^"]+)"/.exec(p.head['content-type'])[1];
  const parts = p.body.split('--' + boundary).slice(1, -1).map((x) => parse(x.replace(/^\r\n/, '')));
  ok(parts.length === 2, 'Zwei Teile: Text und Anhang');
  const text = Buffer.from(parts[0].body.replace(/\s+/g, ''), 'base64').toString('utf8');
  ok(text === 'Guten Tag\r\n\r\nIm Anhang erhalten Sie unsere Rechnung über CHF 1\'234.50.\r\n.\r\nFreundliche Grüsse', 'Text unverändert (UTF-8, auch eine Zeile nur mit Punkt)');
  ok(/filename="Rechnung-R-2026-0042.pdf"/.test(parts[1].head['content-disposition']) && /application\/pdf/.test(parts[1].head['content-type']), 'Anhang als PDF mit Dateiname');
  ok(Buffer.from(parts[1].body.replace(/\s+/g, ''), 'base64').equals(pdf), `PDF kommt Byte für Byte an (${pdf.length} Bytes)`);
  sv.close();
}

// 2) Port 587 mit STARTTLS, Server kennt nur AUTH LOGIN
{
  const sv = servers({ user: base.user, pass: base.pass, mechs: 'LOGIN', starttls: true }); log.length = 0;
  await new Promise((r) => setTimeout(r, 50)); ports = { 465: sv.secure.address().port, 587: sv.plain.address().port };
  const answer = await m.sendSmtp({ ...base, port: 587, rcpt: ['kunde@beispiel.ch'], data: msg() }).catch((e) => e);
  ok(typeof answer === 'string' && log[0].tls && log[0].authCmds.join() === 'LOGIN' && log[0].data, 'Port 587: zuerst STARTTLS, dann AUTH LOGIN, E-Mail angenommen');
  sv.close();
}

// 3) Falsches Passwort
{
  const sv = servers({ user: base.user, pass: 'anders' }); log.length = 0;
  await new Promise((r) => setTimeout(r, 50)); ports = { 465: sv.secure.address().port, 587: sv.plain.address().port };
  const e = await m.sendSmtp({ ...base, port: 465, rcpt: ['kunde@beispiel.ch'], data: msg() }).catch((x) => x);
  ok(e instanceof m.SmtpError && e.step === 'auth' && e.code === 535 && /not accepted/.test(e.server), `Falsches Passwort: Schritt «auth», Code 535 (${e.message})`);
  ok(!log[0].data, 'Ohne Anmeldung wird nichts gesendet');
  sv.close();
}

// 4) Port 587 ohne STARTTLS: Passwort wird nie unverschlüsselt gesendet
{
  const sv = servers({ user: base.user, pass: base.pass, plainAuth: true }); log.length = 0;
  await new Promise((r) => setTimeout(r, 50)); ports = { 465: sv.secure.address().port, 587: sv.plain.address().port };
  const e = await m.sendSmtp({ ...base, port: 587, rcpt: ['kunde@beispiel.ch'], data: msg() }).catch((x) => x);
  ok(e instanceof m.SmtpError && e.step === 'starttls' && log[0].authCmds.length === 0, 'Server ohne Verschlüsselung: Abbruch vor der Anmeldung, kein Passwort gesendet');
  sv.close();
}

// 5) Empfänger abgelehnt, 6) Absender abgelehnt
{
  const sv = servers({ user: base.user, pass: base.pass, rejectRcpt: 'falsch@beispiel.ch' }); log.length = 0;
  await new Promise((r) => setTimeout(r, 50)); ports = { 465: sv.secure.address().port, 587: sv.plain.address().port };
  const e = await m.sendSmtp({ ...base, port: 465, rcpt: ['falsch@beispiel.ch'], data: msg(['falsch@beispiel.ch']) }).catch((x) => x);
  ok(e instanceof m.SmtpError && e.step === 'rcpt' && e.code === 550 && e.server.startsWith('falsch@beispiel.ch:'), `Empfänger abgelehnt: Adresse in der Meldung (${e.server})`);
  sv.close();
}
{
  const sv = servers({ user: base.user, pass: base.pass, rejectFrom: true }); log.length = 0;
  await new Promise((r) => setTimeout(r, 50)); ports = { 465: sv.secure.address().port, 587: sv.plain.address().port };
  const e = await m.sendSmtp({ ...base, port: 465, rcpt: ['kunde@beispiel.ch'], data: msg() }).catch((x) => x);
  ok(e instanceof m.SmtpError && e.step === 'mail' && e.code === 553, 'Absender gehört nicht zum Postfach: Schritt «mail», Code 553');
  sv.close();
}

// 7) Server antwortet nicht
{
  const sv = servers({ silent: true }); log.length = 0;
  await new Promise((r) => setTimeout(r, 50)); ports = { 465: sv.secure.address().port, 587: sv.plain.address().port };
  const t0 = Date.now();
  const e = await m.sendSmtp({ ...base, port: 465, rcpt: ['kunde@beispiel.ch'], data: msg(), timeoutMs: 400 }).catch((x) => x);
  ok(e instanceof m.SmtpError && e.server === 'timeout' && Date.now() - t0 < 3000, 'Keine Antwort: Abbruch nach der Wartezeit');
  sv.close();
}

// 8) Antwort an (Anfrageformular: Mail ans Büro, «Antworten» geht an die Kundin)
{
  const raw = m.buildMessage({ fromName: 'Muster AG', from: 'info@muster.ch', to: ['info@muster.ch'], subject: 'Neue Anfrage: Wespen', text: 'Hallo', replyTo: 'erika.muster@mail.ch' });
  ok(parse(raw).head['reply-to'] === '<erika.muster@mail.ch>', 'Reply-To mit der Adresse der Kundin');
  const bad = m.buildMessage({ fromName: 'Muster AG', from: 'info@muster.ch', to: ['info@muster.ch'], subject: 'x', text: 'y', replyTo: 'a@b.ch\r\nBcc: boese@x.ch' });
  ok(!/reply-to|bcc/i.test(bad.split('\r\n\r\n')[0]), 'Ungültige Antwortadresse (mit Zeilenumbruch) wird weggelassen');
  ok(!/reply-to/i.test(msg().split('\r\n\r\n')[0]), 'Ohne Antwortadresse kein Reply-To');
}

// 9) Kopfzeilen und Dateinamen
ok(m.headerText('Rechnung R-1') === 'Rechnung R-1', 'Kurzer Betreff ohne Umlaute bleibt lesbar');
const long = m.headerText('Zahlungserinnerung zu Rechnung R-2026-0042 vom 1. November 2026 – bitte bis 15. Dezember');
ok(long.split('\r\n ').every((w) => w.length <= 75 && /^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/.test(w)) && words(long) === 'Zahlungserinnerung zu Rechnung R-2026-0042 vom 1. November 2026 – bitte bis 15. Dezember', 'Langer Betreff: Stücke unter 75 Zeichen, ergibt wieder denselben Text');
ok(words(m.headerText('👍 Offerte für Familie Gümüş')) === '👍 Offerte für Familie Gümüş', 'Emoji und Sonderzeichen im Betreff');
ok(m.safeFileName('Zahlungserinnerung-R-2026-0001.pdf') === 'Zahlungserinnerung-R-2026-0001.pdf', 'Normaler Dateiname bleibt');
ok(m.safeFileName('Offerte Müller/..\\x"y.pdf') === 'Offerte-Mueller-x-y.pdf', `Dateiname ohne Umlaute, Schrägstriche, Anführungszeichen (${m.safeFileName('Offerte Müller/..\\x"y.pdf')})`);
ok(m.safeFileName('..\r\nBcc: x@y.ch') .indexOf('\n') < 0 && m.safeFileName('a').endsWith('.pdf'), 'Kein Zeilenumbruch im Dateinamen, immer .pdf');

console.log(fails ? `\n${fails} Fehler` : '\nAlle SMTP-Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
