// Klicktest: Nachrichten-Symbol oben in der Kopfzeile (Zahl der ungelesenen Nachrichten, neueste Chats, Desktop + Handy)
// Start: npm run build:demo && node tests/nachrichten-symbol-klicktest.cjs   (Screenshots: SHOTS=<ordner>)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4960);
const URL = 'http://localhost:4960/index.html';
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const watch = (p) => { p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); };
async function login(p, label, reset = true) {
  await p.goto(URL);
  if (reset) { await p.evaluate(() => localStorage.clear()); await p.reload(); }
  await p.getByRole('button', { name: new RegExp('^' + label) }).click();
  await p.waitForSelector('.tiles, .content');
}
async function logout(p) {
  await p.getByRole('button', { name: 'Benutzermenü' }).click();
  await p.locator('.menu').getByRole('button', { name: 'Abmelden' }).click();
  await p.waitForSelector('text=Demo-Zugänge');
}
const go = (p, hash) => p.goto(URL + '#' + hash);
const num = (s) => Number(String(s).replace(/[^\d]/g, ''));
const btn = (p) => p.locator('header.top .msgbtn');
const pop = (p) => p.locator('.msgpop');
const head = async (p) => (await btn(p).locator('.badge').count()) ? num(await btn(p).locator('.badge').innerText()) : 0;
const side = async (p) => (await p.locator('.nav .badge').count()) ? num(await p.locator('aside .nav', { hasText: 'Interne Nachrichten' }).locator('.badge').innerText()) : 0;

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage(); watch(p);

  // ---------- Techniker: Symbol mit Zahl ----------
  await login(p, 'Techniker');
  await p.waitForSelector('header.top .msgbtn .badge', { timeout: 4000 }).catch(() => undefined);
  ok(await btn(p).count() === 1, 'Nachrichten-Symbol oben sichtbar');
  const n0 = await head(p);
  ok(n0 > 0, `Symbol zeigt ungelesene Nachrichten (${n0})`);
  ok(n0 === await side(p), 'Gleiche Zahl wie im Menü links');
  ok((await btn(p).getAttribute('aria-label')) === `Nachrichten, ${n0} ungelesen`, 'Beschriftung nennt die Zahl');
  ok((await btn(p).getAttribute('aria-expanded')) === 'false', 'Zu Beginn zugeklappt');
  ok(await pop(p).count() === 0, 'Liste erst nach Klick');

  // Öffnen: neueste Chats
  await btn(p).click();
  await p.waitForSelector('.msgpop .mpitem');
  ok((await btn(p).getAttribute('aria-expanded')) === 'true', 'Aufgeklappt');
  ok(await p.getByRole('region', { name: 'Neueste Nachrichten' }).count() === 1, 'Bereich «Neueste Nachrichten»');
  const items = pop(p).locator('.mpitem');
  const cnt = await items.count();
  ok(cnt >= 1 && cnt <= 6, `Höchstens 6 Chats (${cnt})`);
  ok(num(await pop(p).locator('.mph .pill').innerText()) === n0, 'Kopf nennt dieselbe Zahl ungelesen');
  const sum = await pop(p).locator('.mpitem .badge').evaluateAll((l) => l.reduce((a, e) => a + Number(e.textContent), 0));
  ok(sum === n0, 'Zahlen pro Chat ergeben die Summe');
  ok(await pop(p).locator('.mpitem.unread').count() >= 1, 'Ungelesene Chats hervorgehoben');
  const times = await items.evaluateAll((l) => l.map((e) => e.getAttribute('href')));
  ok(times.every((h) => /#\/m\/nachrichten\/.+/.test(h)), 'Jeder Eintrag öffnet seinen Chat');
  ok(await pop(p).getByRole('link', { name: /Alle (Nachrichten|\d+ Chats) öffnen/ }).count() === 1, 'Link «Alle Nachrichten öffnen»');
  const prev = await items.first().locator('.lmain .muted').innerText();
  ok(prev.length > 0, `Vorschau der letzten Nachricht («${prev.slice(0, 40)}»)`);
  if (process.env.SHOTS) await p.screenshot({ path: S + 'msg-desktop.png' });

  // Escape schliesst, Fokus zurück auf das Symbol
  await p.keyboard.press('Escape');
  ok(await pop(p).count() === 0, 'Escape schliesst');
  ok(await btn(p).evaluate((e) => e === document.activeElement), 'Fokus zurück auf dem Symbol');
  // Klick daneben schliesst
  await btn(p).click(); await p.waitForSelector('.msgpop');
  await p.locator('main.content').click({ position: { x: 5, y: 5 } });
  ok(await pop(p).count() === 0, 'Klick daneben schliesst');
  // Nochmals Klick auf das Symbol schliesst
  await btn(p).click(); await p.waitForSelector('.msgpop');
  await btn(p).click();
  ok(await pop(p).count() === 0, 'Zweiter Klick schliesst');
  // Benutzermenü und Nachrichten nie gleichzeitig offen
  await p.getByRole('button', { name: 'Benutzermenü' }).click();
  ok(await p.locator('.menu').count() === 1, 'Benutzermenü offen');
  await btn(p).click(); await p.waitForSelector('.msgpop');
  ok(await p.locator('.menu').count() === 0, 'Nachrichten schliessen das Benutzermenü');
  await p.getByRole('button', { name: 'Benutzermenü' }).click();
  ok(await pop(p).count() === 0 && await p.locator('.menu').count() === 1, 'Benutzermenü schliesst die Nachrichten');
  await p.keyboard.press('Escape');
  await p.getByRole('button', { name: 'Benutzermenü' }).click();

  // Ungelesenen Chat öffnen: Zahl sinkt
  await btn(p).click(); await p.waitForSelector('.msgpop .mpitem');
  const first = pop(p).locator('.mpitem.unread').first();
  const title = await first.locator('.lmain b').innerText();
  const n1 = num(await first.locator('.badge').innerText());
  await first.click();
  await p.waitForSelector('.conv, .msgs', { timeout: 4000 }).catch(() => undefined);
  ok(/#\/m\/nachrichten\/.+/.test(p.url()), 'Chat geöffnet');
  ok(await pop(p).count() === 0, 'Liste nach dem Öffnen zu');
  ok(await p.locator('.chitem.on', { hasText: title }).count() === 1, `Richtiger Chat «${title}»`);
  await p.waitForFunction((want) => { const b = document.querySelector('header.top .msgbtn .badge'); return (b ? Number(b.textContent.replace(/\D/g, '')) : 0) === want; }, n0 - n1, { timeout: 5000 }).catch(() => undefined);
  ok(await head(p) === n0 - n1, `Zahl oben sinkt auf ${n0 - n1}`);
  ok(await btn(p).count() === 1, 'Symbol auch im Modul Nachrichten');

  // Alle Nachrichten öffnen
  await go(p, '/'); await p.waitForSelector('.tiles');
  await btn(p).click(); await p.waitForSelector('.msgpop .mpitem');
  await pop(p).locator('.mpall').click();
  await p.waitForSelector('.chlist .chitem');
  ok(/#\/m\/nachrichten$/.test(p.url()), '«Alle Nachrichten öffnen» führt ins Modul');
  await p.waitForSelector('.chitem.unread', { timeout: 5000 }).catch(() => undefined);

  // Alles gelesen: keine Zahl mehr
  for (let i = 0; i < 6; i++) {
    const u = p.locator('.chitem.unread').first();
    if (!(await u.count())) break;
    await u.click();
    await p.waitForSelector('.chitem.on:not(.unread)', { timeout: 5000 }).catch(() => undefined);
  }
  await p.waitForFunction(() => !document.querySelector('header.top .msgbtn .badge'), null, { timeout: 5000 }).catch(() => undefined);
  ok(await btn(p).locator('.badge').count() === 0, 'Alles gelesen: keine Zahl am Symbol');
  ok((await btn(p).getAttribute('aria-label')) === 'Nachrichten', 'Beschriftung ohne Zahl');
  await btn(p).click(); await p.waitForSelector('.msgpop .mpitem');
  ok(await pop(p).locator('.mph .pill').count() === 0, 'Kopf ohne «ungelesen»');
  await p.keyboard.press('Escape');

  // ---------- Firmen-Admin: Nachricht an Marco schicken, Marco sieht sie oben ----------
  await logout(p);
  await login(p, 'Firmen-Admin', false);
  ok(await btn(p).count() === 1, 'Firmen-Admin: Symbol sichtbar');
  await btn(p).click(); await p.waitForSelector('.msgpop');
  await p.waitForSelector('.msgpop .mpitem, .msgpop p.muted');
  ok(await pop(p).locator('.mpitem').count() >= 1, 'Firmen-Admin: Chats in der Liste');
  await p.keyboard.press('Escape');
  await go(p, '/m/nachrichten'); await p.waitForSelector('.chlist');
  await p.locator('.chitem', { hasText: 'Firmenchat' }).first().click();
  await p.waitForSelector('#c-t');
  const box = p.locator('#c-t');
  const text = 'Test vom Symbol ' + Date.now();
  await box.fill(text);
  await p.getByRole('button', { name: 'Senden' }).click();
  await p.waitForSelector(`text=${text}`);
  await logout(p);
  await login(p, 'Techniker', false);
  await p.waitForSelector('header.top .msgbtn .badge', { timeout: 5000 }).catch(() => undefined);
  ok(await head(p) === 1, 'Techniker: neue Nachricht oben gezählt');
  await btn(p).click(); await p.waitForSelector('.msgpop .mpitem');
  const top = pop(p).locator('.mpitem').first();
  ok((await top.innerText()).includes('Reto: ' + text), 'Neueste Nachricht zuoberst mit Vorname');
  ok(await top.evaluate((e) => e.classList.contains('unread')), 'Neueste Nachricht hervorgehoben');
  await p.keyboard.press('Escape');

  // ---------- Superadmin: kein Symbol ----------
  await logout(p);
  await login(p, 'Superadmin', false);
  await p.waitForSelector('header.top');
  ok(await btn(p).count() === 0, 'Superadmin: kein Nachrichten-Symbol');

  // ---------- Handy ----------
  const mctx = await b.newContext({ ...devices['iPhone 13'] });
  const mp = await mctx.newPage(); watch(mp);
  await login(mp, 'Techniker');
  await mp.waitForSelector('header.top .msgbtn .badge', { timeout: 4000 }).catch(() => undefined);
  ok(await btn(mp).isVisible(), 'Handy: Symbol sichtbar');
  ok(await head(mp) > 0, 'Handy: Zahl am Symbol');
  const bb = await btn(mp).boundingBox();
  ok(bb && bb.x >= 0 && bb.x + bb.width <= 390, 'Handy: Symbol im Bild');
  const over = await mp.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  ok(!over, 'Handy: Kopfzeile ohne seitliches Scrollen');
  await btn(mp).tap(); await mp.waitForSelector('.msgpop .mpitem');
  const pb = await pop(mp).boundingBox();
  ok(pb && pb.x >= 0 && pb.x + pb.width <= 390, `Handy: Liste passt in die Breite (${pb && Math.round(pb.x)}–${pb && Math.round(pb.x + pb.width)})`);
  if (process.env.SHOTS) await mp.screenshot({ path: S + 'msg-handy.png' });
  await pop(mp).locator('.mpitem').first().tap();
  await mp.waitForSelector('.msgs, .conv', { timeout: 4000 }).catch(() => undefined);
  ok(/#\/m\/nachrichten\/.+/.test(mp.url()), 'Handy: Chat geöffnet');

  await b.close(); srv.close();
  console.log(errors.length ? `\n${errors.length} Fehler:\n` + errors.join('\n') : '\nAlles grün.');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
