// Klicktest: Treuhand-Export (Buchhaltung → Treuhand-Export). Zeitraum wählen (Monat, Quartal, Jahr, frei), ZIP mit Übersicht (PDF),
// Buchungsjournal, Listen (CSV) und Belegen herunterladen, Treuhand und Kontenplan speichern (nur Admin, 0022_treuhand.sql),
// eigene Kontonummer im Journal, E-Mail an die Treuhand, Leserecht für die Buchhaltung, kein Zugriff für Techniker, Handy-Breite.
// Start: npm run build:demo && node tests/treuhand-klicktest.cjs   (Screenshots: SHOTS=<ordner>)
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.json': 'application/json' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4971);
const URL = 'http://localhost:4971/index.html';
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
const KEY = 'trick2-demo-v20';
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const db = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const text = async (loc) => (await loc.innerText()).replace(/\s+/g, ' ');
const year = new Date().getFullYear();

/** ZIP lesen (Trick2 speichert ohne Kompression): Name → Bytes */
function unzip(buf) {
  const out = new Map();
  let o = 0;
  while (buf.readUInt32LE(o) === 0x04034b50) {
    const size = buf.readUInt32LE(o + 18), n = buf.readUInt16LE(o + 26), x = buf.readUInt16LE(o + 28);
    const name = buf.subarray(o + 30, o + 30 + n).toString('utf8');
    out.set(name, buf.subarray(o + 30 + n + x, o + 30 + n + x + size));
    o += 30 + n + x + size;
  }
  return out;
}
async function pdfText(buf) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const fonts = path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'standard_fonts') + '/';
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), standardFontDataUrl: fonts }).promise;
  let out = '';
  for (let i = 1; i <= doc.numPages; i++) out += (await (await doc.getPage(i)).getTextContent()).items.map((x) => x.str).join(' ') + '\n';
  return { pages: doc.numPages, text: out.replace(/\s+/g, ' ') };
}
const csvRows = (b) => b.toString('utf8').replace(/^﻿/, '').split('\r\n').filter(Boolean).map((l) => l.split(';'));

async function open(ctx, who, keep) {
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  await p.goto(URL);
  if (!keep) { await p.evaluate(() => localStorage.clear()); await p.reload(); }
  else { await p.evaluate((k) => { const d = JSON.parse(localStorage.getItem(k)); d.session = null; localStorage.setItem(k, JSON.stringify(d)); }, KEY); await p.reload(); }
  await p.getByRole('button', { name: new RegExp('^' + who) }).click(); await p.waitForSelector('.tiles, .kpi');
  return p;
}
async function download(p) {
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 120000 }), p.getByRole('button', { name: 'ZIP herunterladen' }).click()]);
  const f = path.join(require('os').tmpdir(), 'th-' + Date.now() + '.zip');
  await dl.saveAs(f);
  const buf = fs.readFileSync(f); fs.unlinkSync(f);
  return { name: dl.suggestedFilename(), files: unzip(buf), size: buf.length };
}

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'de-CH', reducedMotion: 'reduce', acceptDownloads: true });

  // ---------- Weg: Buchhaltung → Treuhand-Export ----------
  const p = await open(ctx, 'Firmen-Admin');
  await p.goto(URL + '#/m/buchhaltung');
  ok(await seen(p.getByText('Treuhand-Export und bexio')), 'Buchhaltung: Karte «Treuhand-Export und bexio»');
  ok(await seen(p.getByRole('button', { name: 'CSV exportieren' })), 'Bisheriger CSV-Export bleibt');
  await p.getByRole('button', { name: 'Treuhand-Export', exact: true }).click();
  ok(await seen(p.locator('.th-grid')), 'Seite «Treuhand-Export» mit Inhalt');
  ok(p.url().endsWith('#/m/buchhaltung/treuhand'), 'Adresse /m/buchhaltung/treuhand');

  // ---------- Zeitraum ----------
  const now = new Date(), q = Math.floor(now.getMonth() / 3) + 1;
  const lq = q === 1 ? { y: year - 1, q: 4 } : { y: year, q: q - 1 };
  ok(await p.getByRole('tab', { name: 'Quartal' }).getAttribute('aria-selected') === 'true', 'Standard: Quartal');
  ok(await p.inputValue('#th-y') === String(lq.y) && await p.inputValue('#th-q') === String(lq.q), `Standard: letztes abgeschlossenes Quartal (${lq.q}. Quartal ${lq.y})`);
  const periodText = () => text(p.getByRole('region', { name: 'Zeitraum' }).locator('p.muted'));
  await p.selectOption('#th-q', '1');
  ok((await periodText()).startsWith(`1. Quartal ${lq.y}: 01.01.${lq.y} bis 31.03.${lq.y}`), '1. Quartal: 01.01. bis 31.03.');
  await p.getByRole('tab', { name: 'Monat' }).click();
  await p.selectOption('#th-y', String(year)); await p.selectOption('#th-m', '2');
  const feb = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  ok((await periodText()).startsWith(`Februar ${year}: 01.02.${year} bis ${feb}.02.${year}`), 'Monat Februar bis Monatsende');
  await p.getByRole('tab', { name: 'Frei wählen' }).click();
  await p.fill('#th-f', `${year}-05-01`); await p.fill('#th-t', `${year}-04-01`);
  ok((await periodText()) === 'Bitte einen gültigen Zeitraum wählen.', 'Frei: «Von» nach «Bis» wird abgelehnt');
  ok(!(await p.locator('.th-grid').isVisible()), 'Ungültiger Zeitraum: kein Export möglich');
  await p.fill('#th-t', `${year}-06-30`);
  ok((await periodText()).includes(`01.05.${year} bis 30.06.${year}`), 'Frei: eigener Zeitraum');
  await p.getByRole('tab', { name: 'Jahr' }).click();
  await p.selectOption('#th-y', String(year));
  ok((await periodText()).startsWith(`Jahr ${year}: 01.01.${year} bis 31.12.${year}`), 'Jahr: ganzes Jahr');

  // Kennzahlen und Hinweise
  const kpis = await text(p.locator('.kpis'));
  const nInv = Number(/Rechnungen \((\d+)\)/.exec(kpis)?.[1]);
  ok(nInv > 0 && /Zahlungseingänge \(\d+\)/.test(kpis) && /Ausgaben \(\d+\)/.test(kpis) && kpis.includes('MWST abzüglich Vorsteuer'), `Kennzahlen: Rechnungen (${nInv}), Zahlungen, Ausgaben, MWST`);
  const grid = await text(p.locator('.th-grid'));
  ok(['Buchungsjournal', 'Rechnungen', 'Zahlungseingänge', `Offene Posten per 31.12.${year}`, 'Ausgaben', 'Spesen', 'Löhne', 'Fahrzeugbelege', 'MWST'].every((x) => grid.includes(x)), 'Inhalt: alle neun Teile');
  ok(!(await p.locator('.th-part.off').count()), 'Admin: nichts ausgeschlossen');
  ok(!/\b1 (offene Rechnungen|Rechnungen|Zahlungen|Ausgaben|Belege)\b/.test(grid), 'Einzahl richtig («1 Rechnung», nicht «1 Rechnungen»)');
  const notes = await text(p.getByRole('region', { name: 'Hinweise für die Treuhand' }));
  ok(notes.includes('Vorschlag aus Trick2 (Schweizer KMU-Kontenrahmen)'), 'Hinweise für die Treuhand');
  await p.getByText('Buchungsjournal ansehen').click();
  const jt = p.locator('.th-journal table');
  ok(await seen(jt), 'Buchungsjournal in der Vorschau');
  ok((await text(jt.locator('tbody'))).includes('1100'), 'Journal mit Kontonummern (Debitoren 1100)');
  if (process.env.SHOTS) await p.screenshot({ path: S + 'treuhand-jahr.png', fullPage: true });

  // ---------- ZIP mit Belegen ----------
  const z = await download(p);
  const company = 'Muster-Schaedlingsbekaempfung-AG';
  const rootDir = `Treuhand_${company}_${year}-01-01_bis_${year}-12-31/`;
  ok(z.name === rootDir.slice(0, -1) + '.zip', `Dateiname ${z.name}`);
  const names = [...z.files.keys()];
  ok(names.every((n) => n.startsWith(rootDir)), 'Alles in einem Ordner');
  ok(names.every((n) => /^[\x20-\x7e]+$/.test(n)), 'Dateinamen nur ASCII (ä → ae)');
  const need = ['00_Uebersicht.pdf', '01_Buchungsjournal.csv', '02_Rechnungen.csv', '03_Zahlungseingaenge.csv', `04_Offene_Posten_per_31.12.${year}.csv`, '05_Ausgaben.csv', '06_Spesen.csv', '07_Loehne.csv', '08_Fahrzeugbelege.csv', '09_MWST.csv'];
  ok(need.every((n) => z.files.has(rootDir + n)), 'Übersicht, Journal und acht Listen');
  const invPdfs = names.filter((n) => n.startsWith(rootDir + 'Belege/Rechnungen/') && n.endsWith('.pdf'));
  ok(invPdfs.length === nInv, `Jede Rechnung als PDF (${invPdfs.length})`);
  ok(invPdfs.every((n) => z.files.get(n).subarray(0, 5).toString() === '%PDF-'), 'Rechnungs-PDFs sind gültig');
  ok(names.some((n) => n.startsWith(rootDir + 'Belege/Loehne/') && n.endsWith('.pdf')), 'Lohnabrechnungen als PDF');
  ok(names.some((n) => n.startsWith(rootDir + 'Belege/Fahrzeuge/')), 'Fahrzeugbelege als Dateien');
  const journal = csvRows(z.files.get(rootDir + '01_Buchungsjournal.csv'));
  ok(z.files.get(rootDir + '01_Buchungsjournal.csv').subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), 'CSV mit BOM (Excel erkennt Umlaute)');
  ok(journal[0].join(';') === 'Datum;Beleg;Text;Soll;Haben;Betrag CHF;MWST;Quelle', 'Journal: Kopfzeile');
  ok(journal.length > nInv && journal.slice(1).every((r) => /^\d\d\.\d\d\.\d{4}$/.test(r[0]) && /^-?\d+\.\d\d$/.test(r[5])), `Journal: ${journal.length - 1} Buchungen mit Datum und Betrag`);
  ok(csvRows(z.files.get(rootDir + '02_Rechnungen.csv')).length === nInv + 1, 'Rechnungsliste: eine Zeile pro Rechnung');
  const ue = await pdfText(z.files.get(rootDir + '00_Uebersicht.pdf'));
  ok(ue.text.includes('Treuhand-Export') && ue.text.includes(`Jahr ${year}`) && ue.text.includes('Zusammenfassung') && ue.text.includes('Inhalt des ZIP'), `Übersicht-PDF (${ue.pages} Seiten) mit Zusammenfassung und Inhalt`);
  ok(ue.text.includes('Steuer abzüglich Vorsteuer') && ue.text.includes('Konten im Buchungsjournal'), 'Übersicht mit MWST und Konten');
  const status = await text(p.locator('p[role=status]'));
  ok(status.includes(`${z.name} heruntergeladen`) && status.includes(`${z.files.size} Dateien`), `Meldung: ${status}`);

  // Ohne Belege: nur Übersicht und Listen
  await p.getByLabel(/^Belege mitliefern/).uncheck();
  const z2 = await download(p);
  ok(![...z2.files.keys()].some((n) => n.includes('/Belege/')) && z2.files.size === need.length, `Ohne Belege: nur ${z2.files.size} Dateien`);

  // ---------- Treuhand und Kontenplan (Admin) ----------
  const st = p.getByRole('region', { name: 'Treuhand und Konten' });
  ok((await st.locator('summary').innerText()).includes('Standard KMU-Kontenrahmen'), 'Kontenplan: Standard');
  await p.fill('#th-n', 'Muster Treuhand AG'); await p.fill('#th-e', 'buchhaltung@');
  await st.getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(st.getByText('Bitte eine gültige E-Mail-Adresse der Treuhand eingeben.')), 'Ungültige E-Mail wird abgelehnt');
  await p.fill('#th-e', 'buchhaltung@muster-treuhand.example');
  await st.locator('summary').click();
  await p.fill('#th-a-bank', '10 20');
  ok(await p.getAttribute('#th-a-bank', 'aria-invalid') === 'true', 'Ungültige Kontonummer markiert');
  await st.getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(st.getByText('Bitte eine gültige Kontonummer eingeben: Bank.')), 'Ungültige Kontonummer wird abgelehnt');
  await p.fill('#th-a-bank', '1021');
  ok(await seen(st.getByText('Standard 1020')), 'Abweichung zeigt die Standardnummer');
  await st.getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(p.getByText('Treuhand und Konten gespeichert.')), 'Gespeichert');
  const cs = (await db(p)).data.company_settings.find((x) => x.company_id === 'c1');
  ok(JSON.stringify(cs.treuhand) === JSON.stringify({ name: 'Muster Treuhand AG', email: 'buchhaltung@muster-treuhand.example', accounts: { bank: '1021' } }), 'Gespeichert: Name, E-Mail und nur die abweichende Nummer');
  await p.reload(); await seen(p.locator('.th-grid'));
  ok(await p.inputValue('#th-n') === 'Muster Treuhand AG', 'Nach dem Neuladen: Treuhand bleibt');
  ok((await st.locator('summary').innerText()).includes('1 eigene Nummer'), 'Kontenplan: 1 eigene Nummer');
  const mail = p.getByRole('link', { name: 'E-Mail an Muster Treuhand AG' });
  ok(await seen(mail), 'Knopf «E-Mail an Muster Treuhand AG»');
  const href = await mail.getAttribute('href');
  ok(href.startsWith('mailto:buchhaltung%40muster-treuhand.example?subject=') && decodeURIComponent(href).includes('Treuhand-Export'), 'E-Mail an die Treuhand vorbereitet');
  await p.getByRole('tab', { name: 'Jahr' }).click(); await p.selectOption('#th-y', String(year));
  await p.getByText('Buchungsjournal ansehen').click();
  const body = await text(p.locator('.th-journal tbody'));
  ok(body.includes('1021') && !/\b1020\b/.test(body), 'Journal nutzt die eigene Banknummer 1021');
  await st.locator('summary').click();
  await st.getByRole('button', { name: 'Alle auf Standard' }).click();
  ok(await p.inputValue('#th-a-bank') === '1020', '«Alle auf Standard» setzt 1020 zurück');
  await st.getByRole('button', { name: 'Speichern' }).click();
  await seen(p.getByText('Treuhand und Konten gespeichert.'));
  const cs2 = (await db(p)).data.company_settings.find((x) => x.company_id === 'c1');
  ok(JSON.stringify(cs2.treuhand.accounts) === '{}', 'Standard: keine eigenen Nummern gespeichert');

  // ---------- Buchhaltung (kein Admin): exportieren ja, Einstellungen nur lesen ----------
  const p2 = await open(ctx, 'Buchhaltung', true);
  await p2.goto(URL + '#/m/buchhaltung/treuhand');
  ok(await seen(p2.locator('.th-grid')), 'Buchhaltung: Treuhand-Export offen');
  const st2 = p2.getByRole('region', { name: 'Treuhand und Konten' });
  ok(await p2.locator('#th-n').isDisabled() && await p2.locator('#th-e').isDisabled(), 'Buchhaltung: Treuhand nur lesen');
  ok(!(await st2.getByRole('button', { name: 'Speichern' }).count()), 'Buchhaltung: kein «Speichern»');
  ok(await seen(st2.getByText('Ändern kann die Administration.')), 'Hinweis: Ändern kann die Administration');
  const off = await p2.locator('.th-part.off').allInnerTexts();
  console.log('     Buchhaltung ohne:', off.map((x) => x.split('\n')[0]).join(', ') || 'nichts');
  ok(!(await p2.locator('.th-part.off').filter({ hasText: 'Löhne' }).count()), 'Buchhaltung (Löhne erlaubt): Löhne enthalten');
  await p2.getByRole('tab', { name: 'Jahr' }).click(); await p2.selectOption('#th-y', String(year));
  await p2.getByLabel(/^Belege mitliefern/).uncheck();
  const z3 = await download(p2);
  ok(z3.files.size >= 6 && [...z3.files.keys()].some((n) => n.endsWith('01_Buchungsjournal.csv')), `Buchhaltung: ZIP heruntergeladen (${z3.files.size} Dateien)`);

  // ---------- Techniker: kein Zugriff ----------
  const p3 = await open(ctx, 'Techniker', true);
  await p3.goto(URL + '#/m/buchhaltung/treuhand'); await p3.waitForTimeout(800);
  ok(!(await p3.locator('.th-grid').count()) && !(await p3.getByRole('button', { name: 'ZIP herunterladen' }).count()), 'Techniker: kein Treuhand-Export');

  // ---------- Handy-Breite ----------
  const m = await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'de-CH', reducedMotion: 'reduce', isMobile: true, hasTouch: true });
  const pm = await open(m, 'Firmen-Admin');
  await pm.goto(URL + '#/m/buchhaltung/treuhand'); await seen(pm.locator('.th-grid'));
  await pm.getByText('Buchungsjournal ansehen').click();
  await pm.locator('.th-acc summary').click();
  const wide = await pm.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok(wide <= 1, `Handy: nichts ragt seitlich hinaus (${wide}px)`);
  if (process.env.SHOTS) await pm.screenshot({ path: S + 'treuhand-handy.png', fullPage: true });

  await b.close(); srv.close();
  console.log(errors.length ? `\n${errors.length} Fehler:\n` + errors.join('\n') : '\nTreuhand-Klicktest bestanden');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
