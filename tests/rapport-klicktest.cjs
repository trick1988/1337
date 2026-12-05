// Klicktest Kundenarten, Kunde im Auftrag, Duplikatschutz, Rapport mit/ohne Rechnung, Kundendokumente, Einstellungen
// Start: npm run build:demo && node tests/rapport-klicktest.cjs   (Screenshots: SHOTS=<ordner>)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4996);
const URL = 'http://localhost:4996/index.html';
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const watch = (p) => { p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); };
async function login(p, label, reset = true) {
  await p.goto(URL);
  if (reset) { await p.evaluate(() => localStorage.clear()); await p.reload(); }
  await p.getByRole('button', { name: new RegExp('^' + label) }).click();
  await p.waitForSelector('.tiles');
}
async function logout(p) {
  await p.getByRole('button', { name: 'Benutzermenü' }).click();
  await p.locator('.menu').getByRole('button', { name: 'Abmelden' }).click();
  await p.waitForSelector('text=Demo-Zugänge');
}
const go = (p, hash) => p.goto(URL + '#' + hash);
const pad = (n) => String(n).padStart(2, '0');
const now = new Date();
const todayCH = `${pad(now.getDate())}.${pad(now.getMonth() + 1)}.${now.getFullYear()}`;
// wartet auf eine neue Meldung (mit dem erwarteten Text, falls angegeben)
const toast = async (p, want) => { if (want) await p.locator('.toast.on', { hasText: want }).waitFor({ timeout: 8000 }).catch(() => undefined); else await p.waitForSelector('.toast.on'); return p.locator('.toast').innerText(); };
const seen = (loc, ms = 5000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const optValue = (p, sel, text) => p.locator(sel + ' option', { hasText: text }).first().getAttribute('value');
async function newJob(p, title) {
  await go(p, '/m/einsatzplanung'); await p.waitForSelector('.board');
  await p.getByRole('button', { name: /Neuer Auftrag/ }).click();
  await p.fill('#j-t', title);
}
async function finishJob(p, assignee, from, to) {
  await p.selectOption('#j-a', { label: assignee });
  await p.selectOption('#j-f', from); await p.selectOption('#j-u', to);
}
async function customer(p, name) {
  await go(p, '/m/kunden'); await p.waitForSelector('.li');
  await p.locator('.li', { hasText: name }).first().click(); await p.waitForSelector('.sites');
}

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const p = await ctx.newPage(); watch(p);

  // --- Disponentin: Verwaltung (Liegenschaftskunde) einmal vorhanden, neue Liegenschaft direkt im Auftrag
  await login(p, 'Disponentin');
  await newJob(p, 'Wespennest Dachstock');
  await p.fill('#j-cq', 'Verwaltung Beispiel');
  ok(await p.locator('.cpick button[role=option]').count() === 2, 'Suche zeigt die Verwaltung und «+ Neuer Kunde»');
  await p.locator('#j-cq').press('Enter');
  ok((await p.locator('.ccard').innerText()).includes('Immobilien Verwaltung Beispiel AG'), 'Enter wählt den bestehenden Kunden');
  const siteOpts = await p.locator('#j-s option').allInnerTexts();
  ok(siteOpts.includes('+ Neue Liegenschaft') && !siteOpts.some((t) => t.startsWith('An der Kundenadresse')), 'Liegenschaftskunde: «+ Neue Liegenschaft», keine Kundenadresse als Einsatzort');
  ok(siteOpts.filter((t) => !t.startsWith('–') && !t.startsWith('+')).length === 3, 'Die 3 Liegenschaften der Verwaltung zur Auswahl');
  await p.selectOption('#j-s', '__new');
  await p.fill('#js-s', 'Talackerstrasse 22'); await p.fill('#js-z', '8404'); await p.fill('#js-c', 'Winterthur'); await p.fill('#js-n', 'MFH Talacker');
  await p.fill('#j-cn', 'Hauswart Roger Frei');
  await finishJob(p, 'Marco Keller (Techniker)', '16:00', '17:30');
  ok(await p.getByRole('radio', { name: 'Rapport mit Rechnung' }).getAttribute('aria-checked') === 'true', 'Standard aus Einstellungen: Rapport mit Rechnung');
  await p.screenshot({ path: S + 'r1-liegenschaft.png' });
  await p.getByRole('button', { name: 'Auftrag erfassen' }).click();
  await p.waitForSelector('.modal', { state: 'detached' }); await p.waitForTimeout(300);
  await customer(p, 'Immobilien Verwaltung Beispiel AG');
  ok(await p.locator('.site').count() === 4, 'Neue Liegenschaft bei der Verwaltung gespeichert (4)');
  await go(p, '/m/kunden'); await p.waitForSelector('.li');
  ok(await p.locator('.li').count() === 8, 'Kein zweiter Kunde angelegt (8)');

  // --- gleiche Adresse nochmals: Einsatzort wird wiederverwendet
  await newJob(p, 'Nachkontrolle Wespen');
  await p.fill('#j-cq', 'Immobilien'); await p.locator('#j-cq').press('Enter');
  await p.selectOption('#j-s', '__new');
  await p.fill('#js-s', 'Talackerstrasse  22'); await p.fill('#js-z', '8404'); await p.fill('#js-c', 'Winterthur');
  await finishJob(p, 'Lea Brunner (Technikerin)', '07:00', '07:30');
  await p.getByRole('radio', { name: 'Rapport ohne Rechnung' }).click();
  await p.getByRole('button', { name: 'Auftrag erfassen' }).click();
  await p.waitForSelector('.modal', { state: 'detached' }); await p.waitForTimeout(300);
  await customer(p, 'Immobilien Verwaltung Beispiel AG');
  ok(await p.locator('.site').count() === 4, 'Gleiche Adresse: kein doppelter Einsatzort');

  // --- Duplikat: bestehenden Kunden nicht nochmals anlegen
  await newJob(p, 'Brotkäfer');
  await p.fill('#j-cq', 'Baeckerei Frischknecht');
  await p.locator('.cpick button.new').click();
  await p.waitForSelector('.dup');
  ok((await p.locator('.dup').innerText()).includes('Bäckerei Frischknecht AG'), 'Hinweis: ähnlicher Kunde existiert (trotz «ae» statt «ä» und ohne «AG»)');
  await p.screenshot({ path: S + 'r2-duplikat.png' });
  await p.getByRole('button', { name: 'Auftrag erfassen' }).click();
  ok((await p.locator('.modal .err, .modal [role=alert]').allInnerTexts()).join(' ').includes('bestehenden Kunden verwenden'), 'Speichern verlangt eine Entscheidung');
  await p.locator('.dup').getByRole('button', { name: 'Diesen verwenden' }).click();
  ok((await p.locator('.ccard').innerText()).includes('Bäckerei Frischknecht AG'), '«Diesen verwenden» übernimmt den bestehenden Kunden');
  ok((await p.locator('#j-s option:checked').innerText()).includes('Produktion Marktgasse'), 'Einziger Einsatzort automatisch gewählt');
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);

  // --- Privatperson neu im Auftrag: wird direkt Kunde
  await newJob(p, 'Mäuse in der Garage');
  await p.fill('#j-cq', 'Hans Muster');
  await p.locator('#j-cq').press('Enter');
  await p.locator('#jc-k-privat').click();
  ok(await p.locator('label[for=jc-n]').innerText() === 'Vorname und Name *', 'Privatperson: Feld «Vorname und Name»');
  ok(await p.locator('#jc-p').count() === 0, 'Privatperson: keine Ansprechperson');
  await p.fill('#jc-s', 'Föhrenweg 4'); await p.fill('#jc-z', '8406'); await p.fill('#jc-c', 'Winterthur'); await p.fill('#jc-t', '079 555 99 99');
  await p.selectOption('#j-s', '__own');
  ok((await p.inputValue('#j-cn')) === 'Hans Muster', 'Kontakt vor Ort = Privatperson');
  await finishJob(p, 'Marco Keller (Techniker)', '18:00', '19:00');
  await p.screenshot({ path: S + 'r3-privat.png' });
  await p.getByRole('button', { name: 'Auftrag erfassen' }).click();
  ok((await toast(p, 'Hans Muster')).includes('Privatperson «Hans Muster» in der Kundendatenbank gespeichert'), 'Toast: neuer Kunde gespeichert');
  await p.waitForSelector('.modal', { state: 'detached' }); await p.waitForTimeout(300);
  await go(p, '/m/kunden'); await p.waitForSelector('.li');
  ok(await p.locator('.li').count() === 9, 'Kunde in der Kundenliste (9)');
  await p.getByRole('tab', { name: /Privat/ }).click(); await p.waitForTimeout(200);
  ok(await p.locator('.li', { hasText: 'Hans Muster' }).count() === 1, 'Unter «Privatpersonen» eingeordnet');
  // derselbe Kunde nochmals über die Kundenverwaltung: wird verhindert
  await p.getByRole('button', { name: /Neuer Kunde/ }).click();
  await p.locator('[id$="-k-privat"]').first().click();
  await p.fill('#cu-n', 'Hans  Muster'); await p.fill('#cu-z', '8406');
  await p.locator('#cust').evaluate((f) => f.requestSubmit()); await p.waitForTimeout(300);
  ok((await p.locator('.modal .dup').innerText()).includes('Hans Muster'), 'Kundenverwaltung: gleicher Kunde wird erkannt');
  ok(await p.locator('.modal .dup').getByRole('button', { name: /trotzdem/ }).count() === 0, 'Exakt gleicher Kunde: «trotzdem anlegen» nicht möglich');
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  await logout(p);

  // --- Techniker auf dem Handy: Einsatz abschliessen, Rapport mit Unterschrift
  const m = await b.newContext({ ...devices['iPhone 13'], reducedMotion: 'reduce' });
  const mp = await m.newPage(); watch(mp);
  // Daten der Disponentin übernehmen (gleiche Demo-Datenbank)
  const store = await p.evaluate(() => JSON.stringify(localStorage));
  await mp.goto(URL); await mp.evaluate((s) => { const o = JSON.parse(s); for (const k in o) localStorage.setItem(k, o[k]); }, store);
  await login(mp, 'Techniker', false);
  await mp.locator('a.tile[href$="einsatzplanung"]').click(); await mp.waitForSelector('.myjobs');
  const card = mp.locator('.mycard', { hasText: 'Wespennest Dachstock' });
  ok(await card.count() === 1, 'Techniker sieht neuen Auftrag');
  await card.getByRole('button', { name: 'Erledigt' }).click();
  await mp.waitForSelector('#rp-w');
  ok((await mp.locator('.billnote').innerText()).startsWith('Mit Rechnung'), 'Hinweis: mit Rechnung');
  await mp.fill('#rp-w', 'Wespennest im Dachstock entfernt, Einflugloch abgedichtet.');
  await mp.fill('#rp-f', 'Weitere Nester im Nachbarhaus möglich.');
  // Abrechnung: Standard Pauschalbetrag, Pauschale mit einem Klick übernehmen
  ok(await mp.getByRole('radio', { name: 'Pauschalbetrag' }).getAttribute('aria-checked') === 'true', 'Standard nach dem Einsatz: Pauschalbetrag');
  await mp.getByRole('button', { name: /^Wespennest \(gross\)/ }).click();
  ok((await mp.locator('.flatsel').innerText()).includes('Kunde sieht: «Wespennest»'), 'Pauschale mit einem Klick übernommen, der Kunde sieht nur «Wespennest»');
  ok((await mp.locator('.billsum').innerText()).startsWith('Total Fr. 350.–'), 'Total Fr. 350.–');
  ok((await mp.locator('.billnote').innerText()).includes('mit den gewählten Pauschalen'), 'Hinweis: Rechnung mit den gewählten Pauschalen');
  const box = await mp.locator('.sig canvas').boundingBox();
  await mp.locator('.sig canvas').scrollIntoViewIfNeeded();
  const bb = await mp.locator('.sig canvas').boundingBox();
  await mp.mouse.move(bb.x + 20, bb.y + bb.height * 0.6); await mp.mouse.down();
  for (let i = 1; i <= 12; i++) await mp.mouse.move(bb.x + 20 + i * 15, bb.y + bb.height * (0.6 - Math.sin(i / 2) * 0.25));
  await mp.mouse.up();
  ok(!!box, 'Unterschriftsfeld vorhanden');
  const over = await mp.evaluate(() => [...document.querySelectorAll('.modal *')].filter((e) => (e.getBoundingClientRect().right > screen.width + 1 || e.getBoundingClientRect().left < -1)).map((e) => e.tagName + '.' + e.className).slice(0, 3));
  ok(over.length === 0, 'Handy: Rapport-Dialog passt in die Bildschirmbreite' + (over.length ? ' (' + over.join(', ') + ')' : ''));
  await mp.screenshot({ path: S + 'r4-rapport-handy.png', fullPage: true });
  await mp.getByRole('button', { name: 'Abschliessen und Rapport ablegen' }).click();
  const t = await toast(mp, 'Erledigt.');
  ok(t.includes('Rapport beim Kunden unter «Dokumente» abgelegt'), 'Toast: Rapport abgelegt');
  const inv = (t.match(/R-\d{4}-\d{3}/) || [])[0];
  ok(!!inv, 'Toast: Rechnungsentwurf erstellt (' + inv + ')');
  await mp.waitForSelector('.modal', { state: 'detached' });
  ok(await mp.locator('.mycard.s-erledigt', { hasText: 'Wespennest Dachstock' }).waitFor({ timeout: 5000 }).then(() => true, () => false), 'Auftrag ist erledigt');
  // Techniker darf Abrechnung nicht ändern
  ok(await mp.getByRole('radio', { name: 'Rapport ohne Rechnung' }).count() === 0, 'Techniker sieht keine Abrechnungswahl');
  // Auftrag ohne Rechnung (Lea) gibt es auch, hier der eigene: Hans Muster
  await mp.locator('.mycard', { hasText: 'Mäuse in der Garage' }).getByRole('button', { name: 'Erledigt' }).click();
  await mp.fill('#rp-w', 'Schlagfallen gestellt, Lücke beim Garagentor abgedichtet.');
  await mp.getByRole('radio', { name: 'Stundensatz' }).click();
  ok((await mp.locator('.bill').innerText()).includes('Rechnungsentwurf mit Arbeitszeit 1 Std.'), 'Umgeschaltet auf Stundensatz: Arbeitszeit statt Pauschale');
  await mp.getByRole('button', { name: 'Abschliessen und Rapport ablegen' }).click();
  ok(await mp.waitForFunction((n) => { const t = document.querySelector('.toast.on')?.textContent ?? ''; return t.includes('Rechnungsentwurf') && !t.includes(n); }, inv, { timeout: 8000 }).then(() => true, () => false), 'Zweiter Rapport mit eigener Rechnungsnummer');
  await mp.waitForSelector('.modal', { state: 'detached' });
  await logout(mp);
  const store2 = await mp.evaluate(() => JSON.stringify(localStorage));
  const d2 = JSON.parse(JSON.parse(store2)['trick2-demo-v13']).data;
  const i1 = d2.invoices.find((x) => x.number === inv);
  ok(i1 && i1.lines.length === 1 && i1.lines[0].text === 'Wespennest' && i1.lines[0].price === 350 && i1.lines[0].unit === 'Pauschal', 'Rechnungsentwurf: eine Zeile «Wespennest» Fr. 350.– (ohne «gross»)');
  const i2 = d2.invoices.find((x) => x.number !== inv && String(x.title).startsWith('Mäuse in der Garage'));
  ok(i2 && i2.lines[0].unit === 'Std.', 'Zweiter Rapport nach Stundensatz: Arbeitszeit auf der Rechnung');
  await m.close();

  // --- Firmen-Admin: Dokumente beim Kunden, Rechnungsentwurf, Einstellungen
  await p.evaluate((s) => { const o = JSON.parse(s); for (const k in o) localStorage.setItem(k, o[k]); }, store2);
  await login(p, 'Firmen-Admin', false);
  await customer(p, 'Immobilien Verwaltung Beispiel AG');
  const title = 'Rapport Talackerstrasse 22 – ' + todayCH;
  const doc = p.locator('.doc', { hasText: title });
  ok(await seen(doc), 'Rapport unter Dokumente: «' + title + '»');
  ok(await seen(p.locator('.doc', { hasText: inv + ' · Wespennest Dachstock' })), 'Rechnungsentwurf ' + inv + ' beim Kunden sichtbar');
  ok((await p.locator('.doc', { hasText: inv }).innerText()).includes('Entwurf'), 'Status Entwurf');
  await doc.scrollIntoViewIfNeeded();
  await p.screenshot({ path: S + 'r5-dokumente.png' });
  // Headless-Chromium hat keinen PDF-Viewer: das PDF kommt dort als Download im neuen Fenster an
  let pop;
  const dl = new Promise((res) => ctx.once('page', (pg) => { pop = pg; pg.once('download', async (d) => res({ url: d.url(), bytes: fs.readFileSync(await d.path()) })); pg.once('framenavigated', (f) => f.url().startsWith('blob:') && res({ url: f.url(), bytes: null })); }));
  await doc.getByRole('button', { name: 'Öffnen' }).click();
  const got = await Promise.race([dl, new Promise((res) => setTimeout(() => res({ url: '', bytes: null }), 8000))]);
  ok(got.url.startsWith('blob:'), 'Rapport-PDF öffnet sich in neuem Fenster');
  if (got.bytes) fs.writeFileSync(S + 'r-rapport.pdf', got.bytes);
  if (got.bytes) ok(got.bytes.slice(0, 5).toString() === '%PDF-' && got.bytes.length > 3000 && got.bytes.length < 150000, 'PDF ist gültig und klein (' + got.bytes.length + ' Bytes)');
  await pop?.close();
  // Hans Muster: Rapport an der Wohnadresse
  await customer(p, 'Hans Muster');
  ok(await seen(p.locator('.doc', { hasText: 'Rapport Föhrenweg 4 – ' + todayCH })), 'Privatperson: Rapport mit Strasse und Datum');
  // Auftragsdetail zeigt den Rapport
  await go(p, '/m/einsatzplanung'); await p.waitForSelector('.board');
  await p.locator('.board .jcard', { hasText: 'Wespennest Dachstock' }).click(); await p.waitForSelector('.dhead');
  ok(await p.getByRole('button', { name: title }).count() === 1, 'Auftrag: Rapport (PDF) verlinkt');
  ok(await p.getByText('Rapport mit Rechnung').count() >= 1, 'Auftrag: Abrechnung sichtbar');
  // Einstellungen: Standard auf ohne Rechnung
  await p.goto(URL); await p.waitForSelector('.tiles');
  await p.locator('a.tile.admin[href$="einstellungen"]').click(); await p.waitForSelector('.settings');
  await p.getByRole('switch', { name: 'Standard: Rapport mit Rechnung' }).click();
  await p.fill('#s-h', '130');
  await p.screenshot({ path: S + 'r6-einstellungen.png', fullPage: true });
  const tops = await p.locator('.row3 input').evaluateAll((l) => l.slice(0, 3).map((e) => Math.round(e.getBoundingClientRect().top) + ':' + Math.round(e.getBoundingClientRect().height)));
  ok(new Set(tops).size === 1, 'Einstellungen: Felder gleich hoch und bündig (' + tops.join(' ') + ')');
  await p.getByRole('button', { name: 'Einstellungen speichern' }).click();
  ok((await toast(p, 'Einstellungen')).includes('Einstellungen gespeichert'), 'Einstellungen gespeichert');
  await newJob(p, 'Kontrolle Abo');
  ok(await seen(p.locator('.seg [aria-checked=true]', { hasText: 'Rapport ohne Rechnung' })), 'Neuer Auftrag übernimmt «ohne Rechnung»');
  await p.keyboard.press('Escape');
  // nicht-Admin hat keine Einstellungen
  await logout(p); await login(p, 'Disponentin', false);
  ok(await p.locator('a.tile[href$="einstellungen"]').count() === 0, 'Disponentin: keine Einstellungen-Kachel');

  await b.close(); srv.close();
  console.log(errors.length ? '\n' + errors.join('\n') : '\nAlles ok');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
