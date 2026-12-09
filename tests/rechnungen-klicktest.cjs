// Klicktest: Lizenzrechnungen von Trick2 an die Firmen (0021_trick2_rechnungen.sql). Der Superadmin sendet im Firmenprofil
// mit einem Klick eine Rechnung mit QR-Zahlteil (Lizenzen × Preis × Monate), sieht alle Rechnungen unter «Rechnungen»
// und trägt Zahlungen ein. Die Firma selbst sieht davon nichts.
// Start: npm run build:demo && node tests/rechnungen-klicktest.cjs   (Screenshots: SHOTS=<ordner>)
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4972);
const URL = 'http://localhost:4972/index.html';
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
const KEY = 'trick2-demo-v21';
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const db = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const text = async (loc) => (await loc.innerText()).replace(/\s+/g, ' ');
const year = String(new Date().getFullYear());

async function pdfText(buf) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const fonts = path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'standard_fonts') + '/';
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), standardFontDataUrl: fonts }).promise;
  let out = '';
  for (let i = 1; i <= doc.numPages; i++) out += (await (await doc.getPage(i)).getTextContent()).items.map((x) => x.str).join(' ') + '\n';
  return out.replace(/\s+/g, ' ');
}

async function open(ctx, who, keep) {
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await p.goto(URL);
  if (!keep) { await p.evaluate(() => localStorage.clear()); await p.reload(); }
  else { await p.evaluate(() => { const k = Object.keys(localStorage).find((x) => x.startsWith('trick2-demo')); const d = JSON.parse(localStorage.getItem(k)); d.session = null; localStorage.setItem(k, JSON.stringify(d)); }); await p.reload(); }
  await p.getByRole('button', { name: new RegExp('^' + who) }).click(); await p.waitForSelector('.tiles, .kpi');
  return p;
}

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'de-CH', reducedMotion: 'reduce', acceptDownloads: true });

  // ---------- Firmenprofil: Karte «Rechnungen von Trick2» ----------
  const p = await open(ctx, 'Superadmin');
  ok(await p.getByRole('link', { name: 'Rechnungen' }).first().isVisible(), 'Navigation: «Rechnungen» beim Superadmin');
  await p.goto(URL + '#/superadmin/firma/c1');
  const card = p.getByRole('region', { name: 'Rechnungen von Trick2' });
  ok(await seen(card), 'Firmenprofil: Karte «Rechnungen von Trick2»');
  ok((await text(card)).includes('10 Lizenzen × Fr. 35.– = Fr. 350.– pro Monat'), 'Karte nennt Lizenzen × Preis');
  ok(await seen(card.getByText('Noch keine Rechnungen')), 'Muster AG hat noch keine Rechnung');
  // Nummern fortlaufend pro Jahr (die Demo hat schon zwei Beispielrechnungen)
  const pre = (await db(p)).t2.invoices.filter((i) => i.number.startsWith(`T2-${year}-`)).length;
  const N3 = `T2-${year}-${String(pre + 1).padStart(3, '0')}`, N4 = `T2-${year}-${String(pre + 2).padStart(3, '0')}`;

  // ---------- Dialog: alles vorausgefüllt ----------
  await card.getByRole('button', { name: 'Lizenzrechnung senden' }).click();
  const dlg = p.getByRole('dialog', { name: 'Lizenzrechnung an Muster Schädlingsbekämpfung AG' });
  ok(await seen(dlg), 'Dialog «Lizenzrechnung an …»');
  await p.waitForFunction(() => document.querySelector('#t2-s')?.value);
  ok(await p.inputValue('#t2-l') === '10' && await p.inputValue('#t2-p') === '35', 'Lizenzen 10 und Preis 35 aus dem Abo der Firma');
  ok(await p.inputValue('#t2-n') === 'Muster Schädlingsbekämpfung AG', 'Firmenname vorausgefüllt');
  ok(await p.inputValue('#t2-s') === 'Tössfeldstrasse 30' && await p.inputValue('#t2-z') === '8406' && await p.inputValue('#t2-o') === 'Winterthur', 'Adresse aus dem Firmenprofil (Strasse, PLZ, Ort)');
  ok(await p.inputValue('#t2-c') === 'Reto Meier', 'z. H. der Firmen-Admin');
  ok(await p.inputValue('#t2-e') === 'info@muster-sb.example', 'E-Mail aus den Einstellungen der Firma vorausgefüllt');
  ok(await dlg.getByRole('button', { name: '+ reto.meier@muster-sb.ch' }).isVisible(), 'E-Mail des Firmen-Admins als Vorschlag');
  ok(await dlg.getByRole('radio', { name: '1 Jahr' }).getAttribute('aria-checked') === 'true', 'Zeitraum: 1 Jahr vorgewählt');
  let sum = await text(p.locator('.t2sum'));
  ok(sum.includes('10 Lizenzen × 12 Monate × Fr. 35.– = Fr. 4’200.–') && sum.includes('MWST 8.1 %: Fr. 340.20') && sum.includes('Total Fr. 4’540.20'), 'Vorschau: 4200 + 8.1 % MWST = 4540.20');
  await dlg.getByRole('radio', { name: '3 Monate' }).click();
  sum = await text(p.locator('.t2sum'));
  ok(sum.includes('= Fr. 1’050.–') && sum.includes('Total Fr. 1’135.05'), 'Vorschau 3 Monate: 1050 + 85.05 = 1135.05');
  ok(await dlg.getByText('Von: Trick2 <info@trick2.com>').isVisible(), 'Absender info@trick2.com');
  await p.fill('#t2-x', 'Danke für Ihr Vertrauen.');
  await p.screenshot({ path: S + 'r1-dialog.png' });

  // ---------- Ein Klick: erstellen und senden ----------
  await dlg.getByRole('button', { name: 'Rechnung senden' }).click();
  ok(await seen(p.getByText(`Rechnung ${N3} über Fr. 1’135.05 an info@muster-sb.example gesendet`)), 'Meldung: Rechnung gesendet (Nummer fortlaufend)');
  await dlg.waitFor({ state: 'detached' });
  let inv = (await db(p)).t2.invoices.find((i) => i.company_id === 'c1');
  ok(inv && inv.status === 'versendet' && inv.total === 1135.05 && inv.licenses === 10 && inv.months === 3 && inv.sent_to === 'info@muster-sb.example', 'Gespeichert: versendet, 10 Lizenzen, 3 Monate, 1135.05');
  ok(inv && /^\d{4}-\d{2}-01$/.test(inv.period_from), 'Zeitraum beginnt am Ersten des Monats');
  const row = card.locator('tbody tr').first();
  ok((await text(row)).includes(N3) && await row.locator('select.t2sel').inputValue() === 'versendet', 'Liste: neue Rechnung mit Status «Versendet»');
  await p.screenshot({ path: S + 'r2-firma.png' });

  // ---------- PDF: Absender, Empfänger, Position, QR-Zahlteil ----------
  const [dl] = await Promise.all([p.waitForEvent('download'), row.getByRole('button', { name: 'PDF' }).click()]);
  ok(dl.suggestedFilename() === `Rechnung-${N3}.pdf`, 'Dateiname Rechnung-T2-…-003.pdf');
  const buf = fs.readFileSync(await dl.path());
  ok(buf.subarray(0, 5).toString() === '%PDF-', 'PDF ist gültig');
  const t = await pdfText(buf);
  ok(t.includes('Trick2') && t.includes('Beispielweg 1, 8000 Zürich') && t.includes('info@trick2.com'), 'PDF: Absender Trick2 mit Adresse und info@trick2.com');
  ok(t.includes('Muster Schädlingsbekämpfung AG') && t.includes('z. H. Reto Meier') && t.includes('8406 Winterthur'), 'PDF: Empfänger mit z. H. und Adresse');
  ok(t.includes(N3) && t.includes('Trick2 Software-Abo: 10 Lizenzen × 3 Monate') && t.includes('Lizenzmonate'), 'PDF: Nummer und Position Lizenzen × Monate');
  ok(t.includes('1’050.00') && t.includes('85.05') && t.includes('1’135.05'), 'PDF: Zwischentotal, MWST, Total');
  ok(t.includes('Zahlteil') && t.includes('Empfangsschein') && t.includes('CH93 0076 2011 6238 5295 7'), 'PDF: QR-Zahlteil mit IBAN von Trick2');
  ok(t.includes('CHE-123.456.789 MWST'), 'PDF: MWST-Nummer');
  if (process.env.SHOTS) fs.copyFileSync(await dl.path(), S + 'r3-rechnung.pdf');

  // ---------- Zweite Rechnung: Zeitraum geht weiter, Adresse von der letzten Rechnung ----------
  await card.getByRole('button', { name: 'Lizenzrechnung senden' }).click();
  await dlg.waitFor();
  ok(await dlg.getByRole('radio', { name: '3 Monate' }).getAttribute('aria-checked') === 'true', 'Zweite Rechnung: Zeitraum wie zuletzt (3 Monate)');
  const from2 = await p.inputValue('#t2-f');
  const d0 = new Date(inv.period_from + 'T12:00:00'), exp = new Date(d0.getFullYear(), d0.getMonth() + 3, 1);
  ok(from2 === `${exp.getFullYear()}-${String(exp.getMonth() + 1).padStart(2, '0')}-01`, 'Zweite Rechnung: Beginn direkt nach der letzten');
  await p.fill('#t2-e', 'keine-mail');
  await dlg.getByRole('button', { name: 'Rechnung senden' }).click();
  ok(await seen(dlg.getByText('«keine-mail» ist keine gültige E-Mail-Adresse')), 'Ungültige E-Mail wird gemeldet');
  ok((await db(p)).t2.invoices.length === 3, 'Bei Fehler entsteht keine Rechnung');
  await p.fill('#t2-e', '');
  const [dl2] = await Promise.all([p.waitForEvent('download'), dlg.getByRole('button', { name: 'Nur PDF erstellen' }).click()]);
  ok(dl2.suggestedFilename() === `Rechnung-${N4}.pdf`, '«Nur PDF erstellen»: Rechnung …-004 als PDF');
  inv = (await db(p)).t2.invoices.find((i) => i.number === N4);
  ok(inv && inv.status === 'offen' && !inv.sent_at, 'Nur PDF: Status «Nicht versendet»');

  // ---------- Seite «Rechnungen»: Übersicht, bezahlt, storniert ----------
  await p.getByRole('link', { name: 'Rechnungen' }).first().click();
  await p.waitForSelector('.kpis');
  ok(await p.locator('.t2tbl tbody tr').count() === 4, 'Rechnungen: alle 4 Rechnungen (2 Beispiele, 2 neue)');
  const kp = await text(p.locator('.kpis'));
  ok(kp.includes('Unbezahlt (3)'), 'Kennzahl: 3 unbezahlt');
  const r3 = p.locator('.t2tbl tbody tr', { hasText: N3 });
  await r3.locator('select').selectOption('bezahlt');
  ok(await seen(p.getByText(`Rechnung ${N3} ist bezahlt`)), 'Status «Bezahlt» gesetzt');
  ok((await db(p)).t2.invoices.find((i) => i.number === N3).paid_at === new Date().toLocaleDateString('sv-SE'), 'Bezahlt mit Datum von heute');
  const r4 = p.locator('.t2tbl tbody tr', { hasText: N4 });
  await r4.locator('select').selectOption('storniert');
  await p.getByRole('dialog', { name: 'Bitte bestätigen' }).getByRole('button', { name: 'Stornieren' }).click();
  ok(await seen(p.getByText(`Rechnung ${N4}: Storniert`)), 'Storniert nach Bestätigung');
  await r4.getByRole('button', { name: /Senden/ }).waitFor({ state: 'detached' }).catch(() => undefined);
  ok(await r4.getByRole('button', { name: /Senden/ }).count() === 0, 'Stornierte Rechnung lässt sich nicht mehr senden');
  await p.getByRole('radio', { name: 'Unbezahlt' }).click();
  ok(await p.locator('.t2tbl tbody tr').count() === 1, 'Filter «Unbezahlt»: nur noch die Facility-Rechnung');
  await p.getByRole('radio', { name: 'Alle' }).click();

  // Erneut senden
  await r3.getByRole('button', { name: 'Erneut senden' }).click();
  const sd = p.getByRole('dialog', { name: `Rechnung ${N3} senden` });
  await sd.waitFor();
  ok(await p.inputValue('#t2-to') === 'info@muster-sb.example', 'Erneut senden: an die bisherige Adresse');
  ok((await p.inputValue('#t2-su')).startsWith(`Rechnung ${N3}: Trick2 Software-Abo`), 'Betreff mit Nummer');
  await p.waitForSelector('.mailatt a');
  await sd.getByRole('button', { name: 'Senden' }).click();
  ok(await seen(p.getByText(`Rechnung ${N3} an info@muster-sb.example gesendet`)), 'Erneut gesendet');
  ok((await db(p)).t2.invoices.find((i) => i.number === N3).status === 'bezahlt', 'Erneut senden ändert «Bezahlt» nicht');

  // Angaben von Trick2: ungültige IBAN wird abgelehnt
  await p.fill('#tb-i', 'CH93 0076 2011 6238 5295 8');
  await p.getByRole('button', { name: 'Angaben speichern' }).click();
  ok(await seen(p.getByText('Die IBAN ist ungültig')), 'Ungültige IBAN (Prüfziffer) wird gemeldet');
  await p.fill('#tb-i', 'CH93 0076 2011 6238 5295 7');
  await p.fill('#tb-p', '+41 44 000 00 00');
  await p.getByRole('button', { name: 'Angaben speichern' }).click();
  ok(await seen(p.getByText('Gespeichert.')), 'Angaben gespeichert');
  ok((await db(p)).t2.billing.phone === '+41 44 000 00 00', 'Telefon gespeichert');
  await p.getByRole('button', { name: 'Speichern und Test-E-Mail senden' }).click();
  ok(await seen(p.getByText('Test-E-Mail an info@trick2.com gesendet')), 'Test-E-Mail an info@trick2.com');
  await p.evaluate(() => window.scrollTo(0, 0));
  await p.screenshot({ path: S + 'r4-rechnungen.png', fullPage: true });

  // Ohne Passwort: PDF statt Versand
  await p.getByRole('button', { name: 'Entfernen' }).click();
  ok(await seen(p.getByText('Passwort entfernt')), 'Passwort entfernt');
  await p.goto(URL + '#/superadmin/firma/c3');
  await card.getByRole('button', { name: 'Lizenzrechnung senden' }).click();
  const d3 = p.getByRole('dialog', { name: 'Lizenzrechnung an Gemeinde Musterdorf' });
  await d3.waitFor();
  ok(await d3.getByRole('button', { name: 'Rechnung senden' }).count() === 0 && await d3.getByRole('button', { name: 'Nur PDF erstellen' }).isVisible(), 'Ohne Passwort: nur «Nur PDF erstellen»');
  ok((await text(d3)).includes('das Passwort des Postfachs speichern'), 'Hinweis: Passwort speichern für den Versand');
  await d3.getByRole('button', { name: 'Nur PDF erstellen' }).click();
  ok(await seen(d3.getByText('Bitte die Rechnungsadresse vollständig angeben')), 'Gemeinde ohne Adresse: Rechnungsadresse verlangt');
  await p.keyboard.press('Escape');

  // ---------- Die Firma sieht nichts davon ----------
  const a = await open(ctx, 'Firmen-Admin', true);
  ok(await a.getByRole('link', { name: 'Rechnungen', exact: true }).count() === 0, 'Firmen-Admin: kein Menüpunkt «Rechnungen» von Trick2');
  await a.goto(URL + '#/superadmin/rechnungen'); await a.waitForTimeout(400);
  ok(!(await a.locator('body').innerText()).includes('Lizenzrechnungen'), 'Firmen-Admin: Seite «Rechnungen» nicht erreichbar');

  await b.close(); srv.close();
  if (errors.length) { console.log('\n' + errors.join('\n')); process.exit(1); }
  console.log('\nAlle Prüfungen bestanden.');
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
