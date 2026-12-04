// Klicktest: Dateiauswahl öffnet sich auch in Browsern, die einen per Skript ausgelösten Klick auf das Dateifeld blockieren
// (z. B. Firefox oder Samsung Internet auf Android). Der Test sperrt input.click() und tippt wie ein Finger auf den Knopf.
// Start: npm run build:demo && node tests/datei-klicktest.cjs   (Screenshots: SHOTS=<ordner>)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4988);
const URL = 'http://localhost:4988/index.html';
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
const IMG = path.join(__dirname, 'fixtures', 'logo.png');
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);

/** Wie der Browser des Kunden: Ein Klick per Skript öffnet keine Dateiauswahl */
const blockScriptClick = () => {
  const orig = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function () { if (this.type === 'file') { window.__blocked = (window.__blocked || 0) + 1; return; } return orig.call(this); };
  HTMLInputElement.prototype.showPicker = function () { window.__blocked = (window.__blocked || 0) + 1; };
};
/** Wie auf Android: Die Bildauswahl ist eine eigene App, der Tab wird kurz unsichtbar und dann wieder sichtbar */
async function leaveAndReturn(p) {
  const set = (st) => p.evaluate((x) => {
    Object.defineProperty(document, 'visibilityState', { value: x, configurable: true });
    Object.defineProperty(document, 'hidden', { value: x === 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  }, st);
  await set('hidden'); await p.waitForTimeout(400); await set('visible'); await p.waitForTimeout(1200);
}
/** Tippt auf den Knopf und liefert die geöffnete Dateiauswahl (oder null) */
async function tapChooser(p, loc) {
  const fc = p.waitForEvent('filechooser', { timeout: 5000 }).catch(() => null);
  await loc.tap();
  return fc;
}

(async () => {
  const b = await chromium.launch();

  // Firmen-Admin auf Android, Skript-Klick gesperrt
  const ctx = await b.newContext({ ...devices['Galaxy S9+'], reducedMotion: 'reduce', locale: 'de-CH' });
  await ctx.addInitScript(blockScriptClick);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await p.goto(URL); await p.evaluate(() => localStorage.clear()); await p.reload();
  await p.getByRole('button', { name: /^Firmen-Admin/ }).click(); await p.waitForSelector('.tiles');

  // Monitoring: Gebäudeplan
  await p.goto(URL + '#/m/monitoring'); await p.waitForTimeout(500);
  await p.locator('.top .btn.pri').first().tap();
  ok(await seen(p.locator('.modal', { hasText: 'Plan oder Karte hochladen' })), 'Monitoring: Upload-Dialog öffnet sich');
  await p.waitForTimeout(5000);   // länger als 5 s seit dem Laden: beim Zurückkehren wird die Anmeldung still aufgefrischt
  let fc = await tapChooser(p, p.getByRole('button', { name: 'Datei wählen' }));
  ok(!!fc, 'Monitoring: Tippen auf «Datei wählen» öffnet die Dateiauswahl');
  if (fc) {
    await leaveAndReturn(p);
    ok(await p.locator('.boot').count() === 0 && await p.locator('.modal', { hasText: 'Plan oder Karte hochladen' }).count() === 1, 'Monitoring: Nach der Rückkehr aus der Bildauswahl ist der Dialog noch offen (App baut sich nicht neu auf)');
    await fc.setFiles(IMG);
    ok(await seen(p.locator('.drop img')), 'Monitoring: Vorschau des gewählten Bildes');
    ok((await p.locator('#pl-n').inputValue()) === 'logo', 'Monitoring: Name aus dem Dateinamen übernommen');
    await p.locator('.modal').getByRole('button', { name: 'Speichern' }).tap();
    ok(await seen(p.locator('.canvas svg image')), 'Monitoring: Plan gespeichert und geöffnet');
  }
  if (!fc) await p.screenshot({ path: S + 'datei-monitoring.png' });

  // Einstellungen: Firmenlogo
  await p.goto(URL + '#/einstellungen'); await p.waitForSelector('.logoset');
  fc = await tapChooser(p, p.getByRole('button', { name: 'Logo hochladen' }));
  ok(!!fc, 'Einstellungen: Tippen auf «Logo hochladen» öffnet die Dateiauswahl');
  if (fc) { await fc.setFiles(IMG); ok(await seen(p.locator('.toast.on', { hasText: 'Logo gespeichert' })), 'Einstellungen: Logo gespeichert'); }
  ok(await p.evaluate(() => (window.__blocked || 0) === 0), 'Die App braucht keinen Klick per Skript mehr');
  await ctx.close();

  // Techniker: eigenes Dokument per Handy
  const tctx = await b.newContext({ ...devices['iPhone 13'], reducedMotion: 'reduce', locale: 'de-CH' });
  await tctx.addInitScript(blockScriptClick);
  const t = await tctx.newPage();
  t.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await t.goto(URL); await t.evaluate(() => localStorage.clear()); await t.reload();
  await t.getByRole('button', { name: /^Techniker/ }).click(); await t.waitForSelector('.tiles');
  await t.goto(URL + '#/m/mitarbeiterbereich'); await t.waitForTimeout(500);
  await t.getByRole('button', { name: 'Hochladen' }).first().tap();
  fc = await tapChooser(t, t.getByRole('button', { name: 'Foto oder PDF wählen' }));
  ok(!!fc, 'Mitarbeiterbereich: Tippen auf «Foto oder PDF wählen» öffnet die Dateiauswahl');
  if (fc) {
    await leaveAndReturn(t);
    ok(await t.locator('.modal').count() === 1, 'Mitarbeiterbereich: Dialog bleibt nach der Rückkehr aus der Kamera offen');
    await fc.setFiles(IMG);
    ok(await seen(t.locator('.modal .small', { hasText: 'logo.png' })), 'Mitarbeiterbereich: gewählte Datei wird angezeigt');
    await t.locator('.modal').getByRole('button', { name: 'Speichern' }).tap();
    ok(await seen(t.locator('.toast.on', { hasText: 'Dokument gespeichert' })), 'Mitarbeiterbereich: Dokument gespeichert');
  }
  await tctx.close();

  // Computer: Bedienung mit der Tastatur und Ziehen-und-Ablegen
  const d = await b.newPage({ viewport: { width: 1440, height: 900 }, locale: 'de-CH' });
  d.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await d.goto(URL); await d.evaluate(() => localStorage.clear()); await d.reload();
  await d.getByRole('button', { name: /^Firmen-Admin/ }).click(); await d.waitForSelector('.tiles');
  await d.goto(URL + '#/m/monitoring'); await d.waitForTimeout(500);
  await d.locator('.top .btn.pri').first().click();
  const btn = d.getByRole('button', { name: 'Datei wählen' });
  await btn.focus();
  ok(await btn.evaluate((e) => e === document.activeElement), 'Tastatur: «Datei wählen» lässt sich mit Tab erreichen');
  const kfc = d.waitForEvent('filechooser', { timeout: 5000 }).catch(() => null);
  await d.keyboard.press('Enter');
  ok(!!(await kfc), 'Tastatur: Enter öffnet die Dateiauswahl');
  const dt = await d.evaluateHandle(async (b64) => {
    const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const x = new DataTransfer(); x.items.add(new File([bin], 'gezogen.png', { type: 'image/png' })); return x;
  }, fs.readFileSync(IMG).toString('base64'));
  await d.locator('.drop').dispatchEvent('dragover', { dataTransfer: dt });
  ok(await seen(d.locator('.drop.over'), 3000), 'Ziehen: Feld wird beim Darüberziehen hervorgehoben');
  await d.locator('.drop').dispatchEvent('drop', { dataTransfer: dt });
  ok(await seen(d.locator('.drop img')), 'Ziehen und Ablegen: Bild wird übernommen');
  ok((await d.locator('#pl-n').inputValue()) === 'gezogen', 'Ziehen und Ablegen: Name aus dem Dateinamen');
  // Datei ohne Dateityp (liefern manche Handys): Endung zählt
  const fc2 = d.waitForEvent('filechooser'); await d.getByRole('button', { name: 'Andere Datei wählen' }).click();
  await (await fc2).setFiles({ name: 'ohne-typ.png', mimeType: '', buffer: fs.readFileSync(IMG) });
  ok(await seen(d.locator('.drop .small', { hasText: '600 × 200' })) && await d.locator('.modal .err').count() === 0, 'Bild ohne Dateityp wird an der Endung erkannt');
  await b.close(); srv.close();
  console.log(errors.length ? '\n' + errors.join('\n') : '\nAlles ok');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
