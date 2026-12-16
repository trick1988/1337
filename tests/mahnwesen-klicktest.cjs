// Klicktest: Mahnwesen und Zahlungseingang (0016_mahnwesen.sql). Startseite führt zum Mahnlauf, Fristen und Gebühren (nur Admin),
// Mahnlauf als ein PDF, 1. Mahnung auf dem Beleg (Rückfrage, solange die Frist läuft), 2. Mahnung per E-Mail mit Gebühren,
// Teilzahlung und Restzahlung (bezahlt samt Mahngebühren), Zahlung zurücknehmen, Bankdatei camt.054 als ZIP und als XML
// (Zuordnung über die QR-Referenz, Belastung übersprungen, Euro nicht zuordenbar, doppelt eingelesen erkannt), Zahlung löschen,
// «Betreibung prüfen», Rechte (nur ansehen, Buchhaltung ohne Admin), Handy-Breite.
// Start: npm run build:demo && node tests/mahnwesen-klicktest.cjs   (Bildschirmfotos: SHOTS=<ordner>)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), zlib = require('zlib');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };
const srv = http.createServer((q, s) => {
  let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s);
}).listen(4977);
const URL = 'http://localhost:4977/index.html';
const S = (process.env.SHOTS || os.tmpdir()) + '/';
const KEY = 'trick2-demo-v30';
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const watch = (p) => { p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const toast = async (p, want) => { await p.locator('.toast.on', { hasText: want }).waitFor({ timeout: 8000 }).catch(() => undefined); return p.locator('.toast').innerText(); };
const db = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const patch = (p, fn, arg) => p.evaluate(([k, src, a]) => { const d = JSON.parse(localStorage.getItem(k)); new Function('d', 'a', src)(d, a); localStorage.setItem(k, JSON.stringify(d)); }, [KEY, fn, arg]);
const MAILTO = () => {
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { if (this.href.startsWith('mailto:')) { window.__mailto = this.href; return; } return click.call(this); };
};
async function login(p, label, reset = true) {
  await p.goto(URL); if (reset) { await p.evaluate(() => localStorage.clear()); await p.reload(); }
  await p.getByRole('button', { name: new RegExp('^' + label) }).click(); await p.waitForSelector('.tiles');
}
const go = async (p, hash, sel) => { await p.goto(URL + '#' + hash); if (sel) await p.waitForSelector(sel); else await p.waitForTimeout(600); };
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const plus = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
const ch = (s) => s.split('-').reverse().join('.');
const today = iso(new Date());
const chf = (n) => { const [i, f] = Math.abs(n).toFixed(2).split('.'); return `${n < 0 ? '−' : ''}Fr. ${i.replace(/\B(?=(\d{3})+(?!\d))/g, '’')}${f === '00' ? '.–' : '.' + f}`; };
const r2 = (n) => Math.round(n * 100) / 100;
const r05 = (n) => Math.round(n * 20) / 20;
const total = (i) => { const net = r2(i.lines.reduce((s, l) => s + r2(l.qty * l.price), 0)); return r05(r2(net + r2(net * i.vat_rate / 100))); };
async function grabPdf(ctx, click) {
  const got = new Promise((res) => ctx.once('page', (pg) => { pg.once('download', async (d) => res(fs.readFileSync(await d.path()))); }));
  await click();
  return Promise.race([got, new Promise((res) => setTimeout(() => res(null), 12000))]);
}
/** Text eines jsPDF-PDFs (Inhaltsströme entpacken) */
function pdfText(buf) {
  if (!buf) return '';
  const s = buf.toString('latin1'); let out = '', i = 0;
  for (;;) {
    const a = s.indexOf('stream', i); if (a < 0) break;
    const start = s[a + 6] === '\r' ? a + 8 : a + 7, end = s.indexOf('endstream', start); if (end < 0) break;
    try { out += zlib.inflateSync(Buffer.from(s.slice(start, end), 'latin1')).toString('latin1'); } catch { /* Bild o. ä. */ }
    i = end + 9;
  }
  return out;
}
/** Kleine ZIP-Datei (deflate), wie sie das E-Banking liefert */
function zip(files) {
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const locals = [], cents = []; let off = 0;
  for (const [name, text] of files) {
    const data = Buffer.from(text, 'utf8'), comp = zlib.deflateRawSync(data), n = Buffer.from(name);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt32LE(crc(data), 14); h.writeUInt32LE(comp.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc(data), 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(off, 42);
    locals.push(h, n, comp); cents.push(c, n); off += 30 + n.length + comp.length;
  }
  const cd = Buffer.concat(cents), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, e]);
}
/** QR-Referenz aus der Rechnungsnummer (wie qrReference in invoice.ts) */
function qrr(number) {
  const d = number.replace(/\D/g, '').slice(-26).padStart(26, '0'); const t = [0, 9, 4, 6, 8, 2, 7, 1, 3, 5]; let c = 0;
  for (const x of d) c = t[(c + Number(x)) % 10];
  return d + String((10 - c) % 10);
}
const camt = (credits) => `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.054.001.08"><BkToCstmrDbtCdtNtfctn><GrpHdr><MsgId>KT-1</MsgId><CreDtTm>${today}T06:00:00</CreDtTm></GrpHdr>
<Ntfctn><Id>KT-N1</Id><Acct><Id><IBAN>CH4431999123000889012</IBAN></Id></Acct>
${credits.map((c, k) => `<Ntry><NtryRef>KT-E${k}</NtryRef><Amt Ccy="${c.ccy ?? 'CHF'}">${c.amt.toFixed(2)}</Amt><CdtDbtInd>${c.cd ?? 'CRDT'}</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts><BookgDt><Dt>${c.date ?? today}</Dt></BookgDt><AcctSvcrRef>KT-B${k}</AcctSvcrRef>
<NtryDtls><TxDtls><Refs><AcctSvcrRef>KT-T${k}</AcctSvcrRef></Refs><Amt Ccy="${c.ccy ?? 'CHF'}">${c.amt.toFixed(2)}</Amt><CdtDbtInd>${c.cd ?? 'CRDT'}</CdtDbtInd><RltdPties><Dbtr><Pty><Nm>${c.name}</Nm></Pty></Dbtr></RltdPties>
<RmtInf>${c.ref ? `<Strd><CdtrRefInf><Tp><CdOrPrtry><Prtry>QRR</Prtry></CdOrPrtry></Tp><Ref>${c.ref}</Ref></CdtrRefInf></Strd>` : `<Ustrd>${c.msg ?? ''}</Ustrd>`}</RmtInf></TxDtls></NtryDtls></Ntry>`).join('\n')}
</Ntfctn></BkToCstmrDbtCdtNtfctn></Document>`;

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1360, height: 900 } });
  await ctx.addInitScript(MAILTO);
  await ctx.route('**/wmts.geo.admin.ch/**', (r) => r.abort());
  await ctx.route('**/vectortiles*.geo.admin.ch/**', (r) => r.abort()); // Vektorkarte im Test nicht laden: Rasterkarte wie bisher
  await ctx.route('**/api3.geo.admin.ch/**', (r) => r.abort());
  const p = await ctx.newPage(); watch(p);

  // ---------- Startseite und Buchhaltung ----------
  await login(p, 'Firmen-Admin');
  const fae = p.locator('.card', { hasText: 'Fällig' }).locator('li', { hasText: 'R-2026-038' });
  // Die Startseite zeigt 5 Erinnerungen; überfällige Wartungen (Anlagen) können die Rechnung nach hinten schieben
  const more = p.locator('.card', { hasText: 'Fällig' }).getByRole('button', { name: /weitere anzeigen/ });
  if (!(await seen(fae, 2500)) && (await seen(more, 2000))) await more.click();
  ok(await seen(fae) && (await fae.innerText()).includes('jetzt mahnen'), 'Startseite: R-2026-038 überfällig, jetzt mahnen');
  await fae.locator('a').first().click();
  ok(await seen(p.locator('.top h1', { hasText: 'Mahnwesen' })), 'Startseite führt zum Mahnwesen');
  let d = await db(p);
  const r38 = d.data.invoices.find((i) => i.number === 'R-2026-038'), t38 = total(r38);
  await go(p, '/m/buchhaltung', '.kpis');
  ok(await seen(p.getByRole('button', { name: 'Mahnwesen (1)' })), 'Buchhaltung: «Mahnwesen (1)»');
  ok(await seen(p.getByRole('button', { name: 'Zahlungseingang' })), 'Buchhaltung: «Zahlungseingang»');

  // ---------- Mahnlauf ----------
  await p.getByRole('button', { name: 'Mahnwesen (1)' }).click();
  await p.waitForSelector('.top h1:has-text("Mahnwesen")');
  ok(await seen(p.locator('.note', { hasText: 'Zahlungserinnerung 5 Tage nach der Fälligkeit' })) && (await p.locator('.note').innerText()).includes('1. Mahnung Fr. 20.–'), 'Fristen und Gebühren (Standard) sichtbar');
  const row38 = p.locator('table[aria-label="Jetzt mahnen"] tr', { hasText: 'R-2026-038' });
  ok(await seen(row38) && (await row38.innerText()).includes('Zahlungserinnerung') && (await row38.innerText()).includes(chf(t38)), `R-2026-038: Zahlungserinnerung, offen ${chf(t38)}`);
  ok(await row38.getByRole('checkbox').isChecked(), 'Fällige sind ausgewählt');

  // Fristen und Gebühren (Admin)
  await p.getByRole('button', { name: 'Fristen und Gebühren' }).click();
  const sd = p.getByRole('dialog', { name: 'Fristen und Gebühren' });
  await sd.getByLabel('Erinnerung nach (Tagen)').fill('100');
  await sd.getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(sd.locator('.err', { hasText: 'Tage bis zur Erinnerung: 0 bis 90.' })), '100 Tage abgelehnt');
  await sd.getByLabel('Erinnerung nach (Tagen)').fill('5');
  await sd.getByLabel('Gebühr 1. Mahnung (Fr.)').fill('25');
  await sd.getByRole('button', { name: 'Speichern' }).click();
  ok((await toast(p, 'gespeichert')).includes('Fristen und Gebühren gespeichert.'), 'Gebühr 1. Mahnung Fr. 25.– gespeichert');
  ok((await db(p)).data.company_settings.find((s) => s.company_id === 'c1').dun_fee2 === 25, 'dun_fee2 = 25 gespeichert');
  ok(await seen(p.locator('.note', { hasText: '1. Mahnung Fr. 25.–' })), 'Hinweis zeigt die neue Gebühr');
  await p.screenshot({ path: S + 'mw-1-mahnlauf.png', fullPage: true });

  const pdf1 = await grabPdf(ctx, () => p.getByRole('button', { name: '1 Schreiben erstellen (PDF)' }).click());
  const txt1 = pdfText(pdf1);
  ok(!!pdf1 && pdf1.slice(0, 5).toString() === '%PDF-' && txt1.includes('Zahlungserinnerung') && txt1.includes('R-2026-038'), 'Mahnlauf: ein PDF mit der Zahlungserinnerung R-2026-038');
  ok((await toast(p, 'erstellt')).includes('1 Schreiben erstellt.'), 'Meldung: 1 Schreiben erstellt');
  d = await db(p);
  let dn = d.data.dunnings.filter((x) => x.invoice_id === r38.id);
  ok(dn.length === 1 && dn[0].level === 1 && dn[0].fee === 0 && dn[0].due_date === plus(10) && dn[0].sent === 'pdf' && dn[0].created_by === 'a1', 'Erinnerung gespeichert: Stufe 1, ohne Gebühr, Frist in 10 Tagen');
  ok(d.data.invoices.find((i) => i.id === r38.id).dunning_level === 1, 'Beleg auf Stufe 1');
  ok(await seen(p.locator('table[aria-label="Frist läuft"] tr', { hasText: 'R-2026-038' })), 'Danach unter «Frist läuft»');
  ok(await p.locator('table[aria-label="Jetzt mahnen"]').count() === 0, 'Nichts mehr zu mahnen');

  // ---------- 1. Mahnung auf dem Beleg ----------
  await go(p, '/m/buchhaltung/' + r38.id, '.lines');
  ok(await seen(p.locator('.sechead .pill.red', { hasText: 'Zahlungserinnerung' })) && await seen(p.locator('.sechead', { hasText: `Frist bis ${ch(plus(10))}` })), 'Beleg: Stufe und Frist');
  ok(await seen(p.locator('table[aria-label="Mahnungen"] tr', { hasText: 'Zahlungserinnerung' })), 'Mahnverlauf auf dem Beleg');
  ok(await p.getByRole('button', { name: 'Wieder bearbeiten' }).count() === 0, 'Gemahnt: nicht mehr zurück auf Entwurf');
  await p.getByRole('button', { name: '1. Mahnung (PDF)' }).click();
  const cf = p.getByRole('dialog', { name: 'Bitte bestätigen' });
  ok(await seen(cf.getByText(`Die Frist der Zahlungserinnerung läuft noch bis ${ch(plus(10))}`)), 'Frist läuft: Rückfrage');
  const pdf2 = await grabPdf(ctx, () => cf.getByRole('button', { name: '1. Mahnung erstellen' }).click());
  const txt2 = pdfText(pdf2);
  ok(txt2.includes('1. Mahnung') && txt2.includes('25.00') && txt2.includes(r2(t38 + 25).toFixed(2)), `PDF 1. Mahnung: Gebühr 25.00, offen ${r2(t38 + 25).toFixed(2)}`);
  ok((await toast(p, 'erstellt')).includes(`1. Mahnung erstellt, Frist bis ${ch(plus(10))}.`), '1. Mahnung erstellt');
  ok(await seen(p.locator('.dnsum', { hasText: 'Mahngebühren' })) && (await p.locator('.dnsum').innerText()).includes(chf(r2(t38 + 25))), 'Zusammenfassung: Mahngebühr und offener Betrag');

  // ---------- Teilzahlung ----------
  await p.getByRole('button', { name: 'Zahlung erfassen' }).click();
  const pd = p.getByRole('dialog', { name: 'Zahlung R-2026-038' });
  ok(await pd.getByLabel('Erhaltener Betrag (Fr.)').inputValue() === r2(t38 + 25).toFixed(2), 'Vorschlag: ganzer offener Betrag mit Gebühr');
  await pd.getByLabel('Erhaltener Betrag (Fr.)').fill('0');
  await pd.getByRole('button', { name: 'Als bezahlt markieren' }).click();
  ok(await seen(pd.locator('.err', { hasText: 'Bitte den erhaltenen Betrag angeben' })), 'Betrag 0 abgelehnt');
  await pd.getByLabel('Erhaltener Betrag (Fr.)').fill('100');
  ok(await seen(pd.getByText(`Teilzahlung: offen bleiben ${chf(r2(t38 + 25 - 100))}`)), 'Hinweis Teilzahlung');
  await pd.getByRole('button', { name: 'Teilzahlung erfassen' }).click();
  ok((await toast(p, 'Teilzahlung')).includes(`Teilzahlung von Fr. 100.– erfasst. Offen bleiben ${chf(r2(t38 + 25 - 100))}.`), 'Teilzahlung erfasst');
  ok(await seen(p.locator('.sechead .pill.red', { hasText: 'Überfällig' })) && await seen(p.locator('.sechead', { hasText: `bezahlt Fr. 100.–, offen ${chf(r2(t38 + 25 - 100))}` })), 'Rechnung bleibt offen, zeigt bezahlt und offen');
  ok(await seen(p.locator('table[aria-label="Zahlungen"] tr', { hasText: 'von Hand' })), 'Zahlung in der Liste (von Hand)');

  // ---------- 2. Mahnung per E-Mail ----------
  await p.getByRole('button', { name: '2. Mahnung per E-Mail' }).click();
  await cf.getByRole('button', { name: '2. Mahnung erstellen' }).click();
  const md = p.getByRole('dialog', { name: '2. Mahnung R-2026-038 per E-Mail' });
  ok(await seen(md), 'Dialog «2. Mahnung … per E-Mail»');
  ok(await md.getByLabel('Betreff').inputValue() === '2. Mahnung zu Rechnung R-2026-038', 'Betreff der 2. Mahnung');
  const mt = await md.getByLabel('Nachricht').inputValue();
  ok(mt.includes('letztmals') && mt.includes('Betreibung') && mt.includes(chf(r2(t38 + 55 - 100))) && mt.includes('inklusive Fr. 55.– Mahngebühren') && mt.includes(ch(plus(10))), 'Text: letztmals, Betreibung, offen mit Fr. 55.– Gebühren, neue Frist');
  ok(await seen(md.locator('.mailatt', { hasText: 'Mahnung-2-R-2026-038.pdf' }).locator('text=/\\d+ KB/')), 'Anhang «Mahnung-2-R-2026-038.pdf»');
  await md.getByLabel('An').fill('buchhaltung@wohnbau.example');
  await md.getByRole('button', { name: 'Mail-Programm öffnen' }).click();
  await p.waitForTimeout(800);
  ok((await p.evaluate(() => window.__mailto || '')).startsWith('mailto:buchhaltung@wohnbau.example?subject=2.%20Mahnung'), 'Mail-Programm mit Empfänger und Betreff geöffnet');
  d = await db(p);
  dn = d.data.dunnings.filter((x) => x.invoice_id === r38.id).sort((a, b) => a.level - b.level);
  ok(dn.length === 3 && dn[2].level === 3 && dn[2].fee === 30 && dn[2].sent === 'mail', '2. Mahnung gespeichert: Gebühr Fr. 30.–, per E-Mail');
  ok(await seen(p.locator('.sechead .pill.red', { hasText: '2. Mahnung' })), 'Beleg auf «2. Mahnung»');
  ok(await p.getByRole('button', { name: /Mahnung \(PDF\)$/ }).count() === 0, 'Nach der 2. Mahnung keine weitere Stufe');
  // letzte Stufe löschen
  await p.getByRole('button', { name: '2. Mahnung löschen' }).click();
  await cf.getByRole('button', { name: 'Löschen' }).click();
  ok((await toast(p, 'gelöscht')).includes('2. Mahnung gelöscht.'), '2. Mahnung gelöscht');
  ok((await db(p)).data.invoices.find((i) => i.id === r38.id).dunning_level === 2, 'Zurück auf Stufe 2');

  // ---------- Restzahlung, zurücknehmen ----------
  await p.getByRole('button', { name: 'Zahlung erfassen' }).click();
  ok(await pd.getByLabel('Erhaltener Betrag (Fr.)').inputValue() === r2(t38 + 25 - 100).toFixed(2), 'Vorschlag: Rest mit Gebühr');
  await pd.getByRole('button', { name: 'Als bezahlt markieren' }).click();
  ok((await toast(p, 'Zahlung von')).includes(`Zahlung von ${chf(r2(t38 + 25 - 100))} erfasst.`), 'Restzahlung erfasst');
  ok(await seen(p.locator('.sechead .pill.green', { hasText: 'Bezahlt' })) && (await db(p)).data.invoices.find((i) => i.id === r38.id).paid_at === today, 'Samt Gebühr bezahlt: Status «Bezahlt», bezahlt heute');
  await p.getByRole('button', { name: 'Zahlung zurücknehmen' }).click();
  ok(await seen(cf.getByText('Alle 2 Zahlungen dieser Rechnung löschen?')), 'Rückfrage: alle 2 Zahlungen löschen');
  await cf.getByRole('button', { name: 'Löschen' }).click();
  ok((await toast(p, 'zurückgenommen')).includes('Zahlung zurückgenommen.'), 'Zahlung zurückgenommen');
  d = await db(p);
  ok(d.data.invoices.find((i) => i.id === r38.id).status === 'versendet' && !d.data.payments.some((x) => x.invoice_id === r38.id), 'Wieder offen, keine Zahlungen mehr');
  await p.screenshot({ path: S + 'mw-2-beleg.png', fullPage: true });

  // ---------- Zahlungseingang: Bankdatei als ZIP ----------
  const open38 = r2(t38 + 25);
  const xml = camt([
    { amt: open38, name: 'Wohnbaugenossenschaft Lindenhof', ref: qrr('R-2026-038') },
    { amt: 50, name: 'Bank', cd: 'DBIT', msg: 'Gebühr' },
    { amt: 120, name: 'Kunde aus Deutschland', ccy: 'EUR', msg: 'Rechnung R-2026-042' }
  ]);
  await go(p, '/m/buchhaltung/zahlungen', '.top h1');
  await p.locator('input[type=file]').setInputFiles({ name: 'camt054_20261208.zip', mimeType: 'application/zip', buffer: zip([['camt054_1.xml', xml], ['__MACOSX/._camt054_1.xml', 'x']]) });
  const g = p.locator('table[aria-label="Gutschriften"]');
  const grow = (t, who) => t.locator('tbody tr', { has: t.page().locator('td[data-l="Von"]', { hasText: who }) });
  ok(await seen(g) && await seen(p.locator('.sechead', { hasText: '2 Gutschriften' })) && await seen(p.getByText('1 Belastung oder vorgemerkte Buchung übersprungen', { exact: false })), 'ZIP gelesen: 2 Gutschriften, Belastung übersprungen');
  const gr = grow(g, 'Wohnbaugenossenschaft');
  ok((await gr.innerText()).includes('Passt (Referenz)') && await gr.getByRole('checkbox').isChecked() && await gr.getByRole('combobox').inputValue() === r38.id, 'QR-Referenz: R-2026-038 zugeordnet, passt, ausgewählt');
  const eur = grow(g, 'Deutschland');
  ok((await eur.innerText()).includes('In EUR: nicht zuordenbar') && await eur.getByRole('checkbox').isDisabled(), 'Euro: nicht zuordenbar');
  await p.screenshot({ path: S + 'mw-3-zahlungseingang.png', fullPage: true });
  await p.getByRole('button', { name: '1 Zahlung verbuchen' }).click();
  ok((await toast(p, 'verbucht')).includes('1 Zahlung verbucht. 1 Rechnung ist jetzt bezahlt.'), 'Verbucht, R-2026-038 bezahlt');
  d = await db(p);
  const cp = d.data.payments.find((x) => x.invoice_id === r38.id);
  ok(cp && cp.source === 'camt' && cp.amount === open38 && cp.reference === qrr('R-2026-038') && cp.debtor === 'Wohnbaugenossenschaft Lindenhof' && cp.bank_key, 'Zahlung aus der Bankdatei gespeichert (Referenz, Zahler, Schlüssel)');
  ok(d.data.invoices.find((i) => i.id === r38.id).status === 'bezahlt', 'R-2026-038 bezahlt');
  // dieselbe Datei nochmals (als XML)
  await p.locator('input[type=file]').setInputFiles({ name: 'camt054_1.xml', mimeType: 'text/xml', buffer: Buffer.from(xml) });
  ok(await seen(grow(g, 'Wohnbaugenossenschaft').locator('.pill', { hasText: 'Schon eingelesen' })), 'Nochmals eingelesen: «Schon eingelesen»');
  ok(await p.getByRole('button', { name: '0 Zahlungen verbuchen' }).isDisabled(), 'Nichts doppelt zu verbuchen');
  await p.getByRole('button', { name: 'Verwerfen' }).click();
  // ungültige Datei
  await p.locator('input[type=file]').setInputFiles({ name: 'kontoauszug.xml', mimeType: 'text/xml', buffer: Buffer.from('<?xml version="1.0"?><Document><Foo/></Document>') });
  ok(await seen(p.locator('.err', { hasText: 'Das ist keine camt-Datei der Bank' })), 'Andere XML-Datei: verständlicher Hinweis');
  // Demo-Beispiel
  await p.getByRole('button', { name: 'Beispieldatei (Demo)' }).click();
  ok(await seen(grow(g, 'Unbekannte Absenderin').locator('.pill', { hasText: 'Keine Rechnung gefunden' })), 'Beispieldatei: unbekannte Gutschrift ohne Rechnung');
  await p.getByRole('button', { name: 'Verwerfen' }).click();
  // Zahlung löschen
  const vr = p.locator('table[aria-label="Verbuchte Zahlungen"] tr', { hasText: 'R-2026-038' });
  ok(await seen(vr) && (await vr.innerText()).includes('Bankdatei'), 'Verbuchte Zahlung mit Rechnung und Quelle');
  await vr.getByRole('button', { name: /löschen$/ }).click();
  await cf.getByRole('button', { name: 'Löschen' }).click();
  ok((await toast(p, 'gelöscht')).includes('Zahlung gelöscht.'), 'Zahlung gelöscht');
  ok((await db(p)).data.invoices.find((i) => i.id === r38.id).status === 'versendet', 'R-2026-038 wieder offen');

  // ---------- Betreibung prüfen ----------
  await patch(p, `const i = d.data.invoices.find((x) => x.number === 'R-2026-038'); i.dunning_level = 3; i.dunning_due = a; d.data.dunnings.push({ id: 'dn9', company_id: 'c1', invoice_id: i.id, level: 3, date: a, due_date: a, fee: 30, sent: 'pdf', created_by: 'a1', created_at: new Date().toISOString() });`, plus(-2));
  await p.reload(); await p.waitForTimeout(600);
  await go(p, '/m/buchhaltung/mahnwesen', '.top h1');
  const bt = p.locator('table[aria-label="Betreibung prüfen"] tr', { hasText: 'R-2026-038' });
  ok(await seen(bt) && await seen(p.getByRole('link', { name: 'EasyGov.swiss' })), 'Frist der 2. Mahnung vorbei: «Betreibung prüfen» mit Hinweis');
  await go(p, '/m/buchhaltung/' + r38.id, '.lines');
  ok(await seen(p.locator('.warn', { hasText: 'Betreibung prüfen' })), 'Beleg: Hinweis «Betreibung prüfen»');

  // ---------- Rechte ----------
  await login(p, 'Buchhaltung');
  await go(p, '/m/buchhaltung/mahnwesen', '.top h1');
  ok(await seen(p.locator('table[aria-label="Jetzt mahnen"]')) && await p.getByRole('button', { name: 'Fristen und Gebühren' }).count() === 0, 'Buchhaltung (ohne Admin): mahnt, ändert aber keine Gebühren');
  ok(await seen(p.getByRole('button', { name: /Schreiben erstellen/ })), 'Buchhaltung: «Schreiben erstellen»');
  await login(p, 'Techniker');
  await patch(p, `d.users.find((u) => u.id === 'e2').perms.buchhaltung = { edit: false };`);
  await p.reload(); await p.waitForSelector('.tiles');
  await go(p, '/m/buchhaltung/mahnwesen', '.top h1');
  await p.waitForSelector('table[aria-label="Jetzt mahnen"]');
  ok(await p.getByRole('checkbox').count() === 0 && await p.getByRole('button', { name: /Schreiben erstellen|E-Mail|Fristen/ }).count() === 0, 'Nur ansehen: Mahnlauf ohne Auswahl, ohne Erstellen und E-Mail');
  await go(p, '/m/buchhaltung/zahlungen', '.top h1');
  await p.waitForSelector('text=Verbuchte Zahlungen');
  ok(await p.getByText('Bankdatei einlesen').count() === 0, 'Nur ansehen: keine Bankdatei einlesen');
  await go(p, '/m/buchhaltung/' + r38.id, '.lines');
  ok(await p.getByRole('button', { name: /Zahlung erfassen|Mahnung/ }).count() === 0, 'Nur ansehen: Beleg ohne Zahlung und Mahnung');

  // ---------- Handy ----------
  const m = await b.newContext({ ...devices['iPhone 13'] });
  await m.route('**/wmts.geo.admin.ch/**', (r) => r.abort());
  await m.route('**/vectortiles*.geo.admin.ch/**', (r) => r.abort()); // Vektorkarte im Test nicht laden: Rasterkarte wie bisher
  const mp = await m.newPage(); watch(mp);
  await login(mp, 'Firmen-Admin');
  await go(mp, '/m/buchhaltung/mahnwesen', 'table[aria-label="Jetzt mahnen"]');
  ok(await mp.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Handy: Mahnwesen ohne seitliches Scrollen');
  await mp.screenshot({ path: S + 'mw-4-handy.png', fullPage: true });
  await go(mp, '/m/buchhaltung/zahlungen', '.top h1');
  await mp.getByRole('button', { name: 'Beispieldatei (Demo)' }).click();
  await mp.waitForSelector('table[aria-label="Gutschriften"]');
  ok(await mp.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Handy: Zahlungseingang ohne seitliches Scrollen');
  await mp.screenshot({ path: S + 'mw-5-handy-zahlungen.png', fullPage: true });
  await m.close();

  await b.close(); srv.close();
  console.log(errors.length ? '\n' + errors.join('\n') : '\nAlle Prüfungen bestanden.');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
