const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4998);
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const watch = (p) => { p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); };
async function login(p, label, reset = true) {
  await p.goto('http://localhost:4998/index.html');
  if (reset) { await p.evaluate(() => localStorage.clear()); await p.reload(); }
  await p.getByRole('button', { name: new RegExp('^' + label) }).click();
  await p.waitForSelector('.tiles');
}
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage(); watch(p);
  // --- Disponentin: Einsatzplanung
  await login(p, 'Disponentin');
  await p.locator('a.tile[href$="einsatzplanung"]').click();
  await p.waitForSelector('.board');
  const before = await p.locator('.board .jcard').count();
  ok(before >= 8, 'Wochenboard zeigt Aufträge (' + before + ')');
  await p.screenshot({ path: S + '1-board.png' });
  await p.getByRole('button', { name: /Neuer Auftrag/ }).click();
  await p.fill('#j-t', 'Rattenbekämpfung Keller');
  await p.fill('#j-cq', 'Lindenhof');
  await p.locator('.cpick button', { hasText: 'Wohnbaugenossenschaft Lindenhof' }).click();
  ok(await p.locator('.ccard').innerText().then((t) => t.includes('Liegenschaftskunde')), 'Bestehender Kunde per Suche gewählt (Liegenschaftskunde)');
  await p.selectOption('#j-s', await p.locator('#j-s option', { hasText: 'Lindenstrasse 5–9' }).getAttribute('value'));
  await p.waitForTimeout(200);
  ok((await p.inputValue('#j-cn')) === 'Peter Graf', 'Einsatzort gewählt, Kontakt vor Ort übernommen');
  await p.selectOption('#j-a', { label: 'Ana Gashi (Technikerin)' });
  // Freitag dieser Woche: dort hat Ana in den Demo-Daten 08:00–10:00 einen Einsatz (auch am Wochenende gleich prüfbar)
  const fri = await p.evaluate(() => { const n = new Date(), d = new Date(n); d.setDate(n.getDate() - ((n.getDay() + 6) % 7) + 4); return d.toLocaleDateString('sv-SE'); });
  await p.fill('#j-d', fri);
  await p.selectOption('#j-f', '08:30'); await p.selectOption('#j-u', '09:00');
  await p.screenshot({ path: S + '2-jobdialog.png' });
  ok(await p.locator('.warn').isVisible(), 'Warnung bei Überschneidung mit bestehendem Einsatz');
  await p.selectOption('#j-a', { label: 'Marco Keller (Techniker)' });
  await p.selectOption('#j-f', '13:00'); await p.selectOption('#j-u', '14:30');
  await p.getByRole('button', { name: 'Auftrag erfassen' }).click();
  await p.waitForSelector('.toast.on');
  ok((await p.locator('.toast').innerText()).includes('Kalender von Marco'), 'Toast: im Kalender von Marco eingetragen');
  await p.waitForTimeout(400);
  ok(await p.locator('.board .jcard').count() === before + 1, 'Neuer Auftrag erscheint im Board');
  // neuer Kunde direkt im Auftrag
  await p.getByRole('button', { name: /Neuer Auftrag/ }).click();
  await p.fill('#j-t', 'Erstinspektion');
  await p.fill('#j-cq', 'Pizzeria Bella');
  await p.locator('.cpick button.new').click();
  ok(await p.locator('.newc').isVisible(), 'Felder für neuen Kunden im Auftrag');
  ok((await p.inputValue('#jc-n')) === 'Pizzeria Bella', 'Name aus der Suche übernommen');
  await p.fill('#jc-s', 'Bahnhofstrasse 7'); await p.fill('#jc-z', '8400'); await p.fill('#jc-c', 'Winterthur');
  ok((await p.locator('#j-s option:checked').innerText()).includes('An der Kundenadresse'), 'Einsatzort: an der Kundenadresse');
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  ok(await p.locator('.modal').count() === 0, 'Escape schliesst Dialog');
  // Drag & Drop: erste Karte von Marco auf Lea
  const card = p.locator('.board .jcard').first();
  const t = await card.innerText();
  const target = p.locator('.brow', { hasText: 'Lea Brunner' }).locator('.bcell').nth(4);
  await card.dragTo(target); await p.waitForTimeout(400);
  ok((await p.locator('.toast').innerText()).includes('Lea'), 'Drag & Drop: Auftrag zu Lea verschoben');
  // Auftrag öffnen
  await p.locator('.board .jcard').first().click();
  await p.waitForSelector('.dhead');
  ok(await p.getByRole('link', { name: 'Route planen' }).count() >= 0, 'Auftragsdetail offen');
  await p.screenshot({ path: S + '3-job.png', fullPage: true });
  // Tagesansicht
  await p.goto('http://localhost:4998/index.html#/m/einsatzplanung'); await p.waitForSelector('.board');
  await p.getByRole('tab', { name: 'Tag' }).click();
  await p.waitForSelector('.tl-lane');   // Zeitleiste: Mitarbeitende untereinander, Termine rechts
  await p.screenshot({ path: S + '4-day.png', fullPage: true });
  // --- Kunden
  await p.goto('http://localhost:4998/index.html#/m/kunden'); await p.waitForSelector('.li');
  ok(await p.locator('.li').count() === 8, 'Kundenliste mit 8 Kunden');
  await p.locator('.li', { hasText: 'Hotel Seeblick' }).click(); await p.waitForSelector('.sites');
  ok(await p.locator('.site').count() === 2, 'Hotel hat 2 Einsatzorte');
  await p.screenshot({ path: S + '5-kunde.png', fullPage: true });
  // --- Monitoring
  await p.goto('http://localhost:4998/index.html#/m/monitoring'); await p.waitForSelector('.plan');
  ok(await p.locator('.plan').count() === 2, '2 Pläne in der Übersicht');
  await p.locator('.plan', { hasText: 'Bäckerei' }).click(); await p.waitForSelector('.canvas svg image');
  await p.waitForTimeout(500);
  ok(await p.locator('.lbl').count() === 10, '10 Fallen mit Beschriftung im Bäckereiplan');
  await p.screenshot({ path: S + '6-plan.png' });
  // Artikel setzen
  await p.locator('#mon-add').click(); await p.locator('.addmenu [role=option]', { hasText: 'Köderbox klein' }).click();
  const box = await p.locator('.canvas svg').boundingBox();
  await p.mouse.click(box.x + box.width * 0.35, box.y + box.height * 0.5);
  await p.waitForTimeout(400);
  ok((await p.locator('.epanel h2').innerText()).includes('KBK004'), 'Neue Köderbox klein bekommt KBK004');
  // Beschriftung ziehen
  await p.getByRole('button', { name: 'Auswählen' }).click();
  const lb = await p.locator('.lbl', { hasText: 'KBK004' }).boundingBox();
  await p.mouse.move(lb.x + 20, lb.y + lb.height / 2); await p.mouse.down(); await p.mouse.move(lb.x + 80, lb.y + 90, { steps: 6 }); await p.mouse.up();
  await p.waitForTimeout(300);
  const lb2 = await p.locator('.lbl', { hasText: 'KBK004' }).boundingBox();
  ok(lb2.y > lb.y + 50, 'Beschriftung lässt sich ziehen (Linie bleibt verbunden)');
  // Befund setzen
  await p.getByRole('button', { name: 'Befall' }).click(); await p.waitForTimeout(200);
  // Fläche zeichnen
  await p.getByRole('button', { name: 'Fläche zeichnen' }).click();
  const P = [[0.15, 0.2], [0.3, 0.2], [0.3, 0.35], [0.15, 0.35]];
  for (const [x, y] of P) { await p.mouse.click(box.x + box.width * x, box.y + box.height * y); await p.waitForTimeout(80); }
  await p.mouse.click(box.x + box.width * P[0][0], box.y + box.height * P[0][1]);
  await p.waitForSelector('#ar-new');
  await p.fill('#ar-new', 'Teigzone'); await p.getByRole('button', { name: 'Speichern' }).click(); await p.waitForTimeout(400);
  ok(await p.locator('polygon[data-k="area"]').count() === 1, 'Fläche gezeichnet und gespeichert');
  await p.screenshot({ path: S + '7-plan-edit.png' });
  // Zoom
  await p.mouse.move(box.x + 300, box.y + 300); await p.mouse.wheel(0, -600); await p.waitForTimeout(200);
  await p.screenshot({ path: S + '8-zoom.png' });
  // nach Neuladen noch da
  await p.reload(); await p.waitForSelector('.canvas svg image'); await p.waitForTimeout(400);
  ok(await p.locator('.lbl', { hasText: 'KBK004' }).count() === 1 && await p.locator('polygon[data-k="area"]').count() === 1, 'Nach Neuladen: Falle und Fläche gespeichert');
  // PDF hochladen
  await p.goto('http://localhost:4998/index.html#/m/monitoring'); await p.waitForSelector('.plan');
  await p.getByRole('button', { name: /Plan hochladen/ }).click();
  const fc = p.waitForEvent('filechooser'); await p.getByRole('button', { name: 'Datei wählen' }).click();
  (await fc).setFiles(path.join(__dirname, 'fixtures', 'testplan.pdf'));
  await p.waitForSelector('.drop img', { timeout: 15000 });
  ok(true, 'PDF in Bild umgewandelt');
  await p.locator('#plan').evaluate((f) => f.requestSubmit());
  await p.waitForSelector('.canvas svg image', { timeout: 10000 });
  ok((await p.locator('.top h1').innerText()).toLowerCase().includes('testplan'), 'PDF-Plan gespeichert und im Editor geöffnet');
  await p.screenshot({ path: S + '9-pdf.png' });

  // --- Techniker auf dem Handy
  const m = await b.newContext({ ...devices['iPhone 13'] });
  const mp = await m.newPage(); watch(mp);
  await login(mp, 'Techniker');
  await mp.locator('a.tile[href$="einsatzplanung"]').click();
  await mp.waitForSelector('.myjobs');
  ok(await mp.getByRole('button', { name: /Neuer Auftrag/ }).count() === 0, 'Techniker: kein «Neuer Auftrag»');
  await mp.screenshot({ path: S + 'm1-meine.png', fullPage: true });
  const first = mp.locator('.mycard').first();
  await first.getByRole('button', { name: 'Erledigt' }).click();
  await mp.waitForSelector('#rp-w');
  await mp.fill('#rp-w', 'Alle Boxen kontrolliert, KBM001 Befall, Köder ersetzt.');
  { const sw = mp.getByRole('radio', { name: 'Stundensatz' }); if (await sw.count()) await sw.click(); } // Abrechnung nach Aufwand (Standard ist Pauschalbetrag)
  await mp.getByRole('button', { name: 'Abschliessen und Rapport ablegen' }).click();
  await mp.waitForSelector('.modal', { state: 'detached', timeout: 15000 }); await mp.waitForTimeout(300);
  ok(await mp.locator('.mycard.s-erledigt').count() >= 1, 'Techniker meldet Einsatz erledigt mit Rapport');
  await mp.getByRole('tab', { name: 'Alle Einsätze' }).click(); await mp.waitForSelector('.tl-lane');
  await mp.screenshot({ path: S + 'm2-tag.png', fullPage: true });
  await mp.goto('http://localhost:4998/index.html#/m/monitoring'); await mp.waitForSelector('.plan');
  await mp.locator('.plan').first().click(); await mp.waitForSelector('.canvas svg image'); await mp.waitForTimeout(400);
  await mp.locator('.canvas').scrollIntoViewIfNeeded(); await mp.evaluate(() => window.scrollTo(0, 0)); { const bb = await mp.locator('.lbl rect').first().boundingBox(); await mp.touchscreen.tap(bb.x + bb.width / 2, bb.y + bb.height / 2); } await mp.waitForTimeout(400);
  ok(await mp.locator('.stbtns').isVisible(), 'Handy: Falle antippen zeigt Kontrolle');
  await mp.screenshot({ path: S + 'm3-plan.png', fullPage: true });
  await mp.goto('http://localhost:4998/index.html#/m/kunden'); await mp.waitForTimeout(400);
  ok(await mp.getByText('Kein Zugriff').count() === 1, 'Techniker ohne Kundenmodul: kein Zugriff');
  const ow = await mp.evaluate(() => document.documentElement.scrollWidth > screen.width);
  ok(!ow, 'Kein seitliches Überlaufen auf dem Handy');
  console.log('\nERRORS:\n' + (errors.join('\n') || 'keine'));
  await b.close(); srv.close();
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
