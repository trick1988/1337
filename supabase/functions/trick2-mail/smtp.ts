// Trick2 · Kleiner SMTP-Client ohne fremde Pakete (für die Edge Function trick2-mail)
// Verbindet sich mit dem Postausgangsserver der Firma: Port 465 (SSL) oder 587 (STARTTLS).
// Ohne Verschlüsselung wird nie ein Passwort gesendet. Anmeldung mit AUTH PLAIN oder AUTH LOGIN.
// Baut die E-Mail (Text und PDF-Anhang, UTF-8) selbst zusammen.

export class SmtpError extends Error {
  constructor(public step: string, public code: number, public server: string) {
    super(`${step}: ${code || ''} ${server}`.trim());
  }
}

export interface SmtpOptions {
  host: string;
  port: 465 | 587;
  user: string;
  pass: string;
  from: string;
  rcpt: string[];
  /** fertige E-Mail mit Kopfzeilen, Zeilenenden \r\n */
  data: string;
  helo?: string;
  timeoutMs?: number;
}

const enc = new TextEncoder();

/** Base64 für beliebig grosse Daten (stückweise, sonst sprengt String.fromCharCode den Stack) */
export function b64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export const b64Text = (s: string) => b64(enc.encode(s));
export function fromB64(s: string): Uint8Array {
  const bin = atob(s.replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const wrap76 = (s: string) => (s.match(/.{1,76}/g) ?? []).join('\r\n');

/** Kopfzeile mit Umlauten: =?UTF-8?B?…?= in Stücken von höchstens 10 Zeichen (jedes Stück unter 75 Zeichen) */
export function headerText(s: string): string {
  if (/^[\x20-\x7e]*$/.test(s) && s.length <= 70) return s;
  const cps = Array.from(s);
  const parts: string[] = [];
  for (let i = 0; i < cps.length; i += 10) parts.push(`=?UTF-8?B?${b64Text(cps.slice(i, i + 10).join(''))}?=`);
  return parts.join('\r\n ');
}

/** Dateiname nur mit ASCII-Zeichen (ä → ae …), sonst zeigen manche Mail-Programme ihn falsch an */
export function safeFileName(name: string): string {
  const map: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ß: 'ss', é: 'e', è: 'e', à: 'a', ç: 'c' };
  const base = name.replace(/\.pdf$/i, '').replace(/[äöüÄÖÜßéèàç]/g, (c) => map[c])
    .replace(/[^A-Za-z0-9_-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 76);
  return (base || 'Beleg') + '.pdf';
}

export interface MailParts {
  fromName: string;
  from: string;
  to: string[];
  subject: string;
  text: string;
  attachment?: { name: string; bytes: Uint8Array; type: string };
  /** mehrere Anhänge (z. B. Rapport und Rechnung); zusammen mit attachment möglich */
  attachments?: { name: string; bytes: Uint8Array; type: string }[];
  date?: Date;
  /** «Antworten» geht an diese Adresse (z. B. die Kundin, die das Anfrageformular ausgefüllt hat) */
  replyTo?: string;
}

/** E-Mail im MIME-Format: Text (UTF-8) und optional Anhänge */
export function buildMessage(m: MailParts): string {
  const date = (m.date ?? new Date()).toUTCString().replace(/GMT$/, '+0000');
  const domain = m.from.split('@')[1] ?? 'localhost';
  const name = m.fromName.trim();
  const phrase = !name ? '' : /^[\x20-\x7e]*$/.test(name) ? `"${name}" ` : `${headerText(name)} `;
  const head = [
    `From: ${phrase}<${m.from}>`,
    `To: ${m.to.join(', ')}`,
    `Subject: ${headerText(m.subject)}`,
    ...(m.replyTo && /^[^\s<>@,;"]+@[^\s<>@,;"]+\.[A-Za-z]{2,63}$/.test(m.replyTo) ? [`Reply-To: <${m.replyTo}>`] : []),
    `Date: ${date}`,
    `Message-ID: <${crypto.randomUUID()}@${domain}>`,
    'MIME-Version: 1.0'
  ];
  const body = wrap76(b64Text(m.text.replace(/\r?\n/g, '\r\n')));
  const files = [...(m.attachment ? [m.attachment] : []), ...(m.attachments ?? [])];
  if (!files.length) {
    return [...head, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', body, ''].join('\r\n');
  }
  const boundary = `=_t2_${crypto.randomUUID().replace(/-/g, '')}`;
  const parts = files.flatMap((f) => {
    const fn = safeFileName(f.name);
    return [
      `--${boundary}`,
      `Content-Type: ${f.type}; name="${fn}"`,
      `Content-Disposition: attachment; filename="${fn}"`,
      'Content-Transfer-Encoding: base64',
      '',
      wrap76(b64(f.bytes))
    ];
  });
  return [
    ...head,
    'Content-Type: multipart/mixed;',
    ` boundary="${boundary}"`,
    '',
    'This is a multi-part message in MIME format.',
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    body,
    ...parts,
    `--${boundary}--`,
    ''
  ].join('\r\n');
}

type Conn = Deno.Conn;

/** Sendet die E-Mail. Liefert die Antwort des Servers (enthält meist die Queue-ID). Fehler als SmtpError. */
export async function sendSmtp(o: SmtpOptions): Promise<string> {
  const limit = o.timeoutMs ?? 20000;
  const dec = new TextDecoder();
  let conn: Conn | null = null;
  let buf = '';
  let closed = false;
  const close = () => { if (!closed) { closed = true; try { conn?.close(); } catch { /* schon zu */ } } };

  function timed<T>(p: Promise<T>, step: string, ms = limit): Promise<T> {
    let t: ReturnType<typeof setTimeout> | undefined;
    const to = new Promise<T>((_, rej) => { t = setTimeout(() => { close(); rej(new SmtpError(step, 0, 'timeout')); }, ms); });
    return Promise.race([p, to]).finally(() => clearTimeout(t));
  }
  async function writeAll(data: Uint8Array) {
    let off = 0;
    while (off < data.length) off += await conn!.write(data.subarray(off));
  }
  async function send(line: string, step: string) {
    try { await timed(writeAll(enc.encode(line + '\r\n')), step); }
    catch (e) { throw e instanceof SmtpError ? e : new SmtpError(step, 0, String((e as Error).message ?? e)); }
  }
  /** Eine Antwort lesen (auch mehrzeilig: «250-…» bis «250 …») */
  async function reply(step: string, ms = limit): Promise<{ code: number; text: string; lines: string[] }> {
    const lines: string[] = [];
    const chunk = new Uint8Array(8192);
    const read = async () => {
      for (;;) {
        let i: number;
        while ((i = buf.indexOf('\r\n')) >= 0) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const m = /^(\d{3})([ -]?)(.*)$/.exec(line);
          if (!m) throw new SmtpError(step, 0, 'Ungültige Antwort: ' + line.slice(0, 120));
          lines.push(m[3]);
          if (m[2] !== '-') return { code: Number(m[1]), text: lines.join(' ').trim(), lines };
        }
        const n = await conn!.read(chunk);
        if (n === null) throw new SmtpError(step, 0, 'Verbindung vom Server beendet');
        buf += dec.decode(chunk.subarray(0, n), { stream: true });
        if (buf.length > 100000) throw new SmtpError(step, 0, 'Antwort zu lang');
      }
    };
    try { return await timed(read(), step, ms); }
    catch (e) { throw e instanceof SmtpError ? e : new SmtpError(step, 0, String((e as Error).message ?? e)); }
  }
  async function expect(step: string, codes: number[], ms?: number) {
    const r = await reply(step, ms);
    if (!codes.includes(r.code)) throw new SmtpError(step, r.code, r.text);
    return r;
  }
  async function cmd(line: string, step: string, codes: number[], ms?: number) {
    await send(line, step);
    return expect(step, codes, ms);
  }

  try {
    const pending: Promise<Conn> = o.port === 465
      ? Deno.connectTls({ hostname: o.host, port: 465 })
      : Deno.connect({ hostname: o.host, port: 587 });
    try { conn = await timed(pending, 'connect'); }
    catch (e) {
      // Kommt die Verbindung nach der Wartezeit doch noch zustande: gleich wieder schliessen
      pending.then((c) => { try { c.close(); } catch { /* schon zu */ } }, () => undefined);
      throw e instanceof SmtpError ? e : new SmtpError('connect', 0, String((e as Error).message ?? e));
    }

    await expect('greeting', [220]);
    const helo = o.helo ?? 'trick2.com';
    let ehlo = await cmd(`EHLO ${helo}`, 'ehlo', [250]);
    if (o.port === 587) {
      if (!ehlo.lines.some((l) => /^STARTTLS\b/i.test(l))) throw new SmtpError('starttls', 0, 'Der Server bietet keine Verschlüsselung (STARTTLS) an');
      await cmd('STARTTLS', 'starttls', [220]);
      if (buf) throw new SmtpError('starttls', 0, 'Unerwartete Daten vor der Verschlüsselung');
      try { conn = await timed(Deno.startTls(conn as Deno.TcpConn, { hostname: o.host }), 'starttls'); }
      catch (e) { throw e instanceof SmtpError ? e : new SmtpError('starttls', 0, String((e as Error).message ?? e)); }
      ehlo = await cmd(`EHLO ${helo}`, 'ehlo', [250]);
    }

    // Anmelden: PLAIN, wenn angeboten, sonst LOGIN
    const authLine = ehlo.lines.find((l) => /^AUTH[ =]/i.test(l)) ?? '';
    const mechs = authLine.toUpperCase().split(/[ =]+/).slice(1);
    if (mechs.includes('PLAIN') || !mechs.includes('LOGIN')) {
      const r = await cmd(`AUTH PLAIN ${b64Text(`\0${o.user}\0${o.pass}`)}`, 'auth', [235, 334]);
      if (r.code === 334) await cmd('', 'auth', [235]);
    } else {
      await cmd('AUTH LOGIN', 'auth', [334]);
      await cmd(b64Text(o.user), 'auth', [334]);
      await cmd(b64Text(o.pass), 'auth', [235]);
    }

    await cmd(`MAIL FROM:<${o.from}>`, 'mail', [250]);
    for (const r of o.rcpt) {
      try { await cmd(`RCPT TO:<${r}>`, 'rcpt', [250, 251]); }
      catch (e) { if (e instanceof SmtpError) e.server = `${r}: ${e.server}`; throw e; }
    }
    await cmd('DATA', 'data', [354]);
    // Zeilen, die mit einem Punkt beginnen, verdoppeln (sonst endet die E-Mail dort)
    let data = o.data.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..');
    if (!data.endsWith('\r\n')) data += '\r\n';
    try { await timed(writeAll(enc.encode(data + '.\r\n')), 'data', 120000); }
    catch (e) { throw e instanceof SmtpError ? e : new SmtpError('data', 0, String((e as Error).message ?? e)); }
    const done = await expect('end', [250], 120000);
    try { await send('QUIT', 'quit'); await reply('quit', 5000); } catch { /* egal: die E-Mail ist angenommen */ }
    return done.text;
  } finally {
    close();
  }
}
