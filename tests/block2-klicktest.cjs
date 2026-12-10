// Klicktest Block 2: Zeiterfassung, Lager, Nachrichten (Demo-Build, Desktop + Handy)
// Start: npm run build:demo && node tests/block2-klicktest.cjs   (Screenshots: SHOTS=<ordner>)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4997);
const URL = 'http://localhost:4997/index.html';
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
const num = (s) => Number(String(s).replace(/[^\d.-]/g, ''));

(async () => {
  const b = await chromium.launch();
  // Die Demo stempelt Marco nur ein, wenn der Beginn (vor gut zwei Stunden) noch heute war.
  // Kurz nach Mitternacht läuft der Browser deshalb in einer Zeitzone, in der es Abend ist.
  const early = new Date().getHours() < 3;
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, ...(early ? { timezoneId: 'America/New_York' } : {}) });
  const p = await ctx.newPage(); watch(p);

  // ---------- Zeiterfassung: Techniker (nur eigene Zeit) ----------
  await login(p, 'Techniker');
  await p.waitForSelector('.nav .badge', { timeout: 3000 }).catch(() => undefined);
  ok(await p.locator('.nav .badge').count() === 1, 'Menü zeigt ungelesene Nachrichten');
  await go(p, '/m/zeiterfassung'); await p.waitForSelector('.clock');
  ok(await p.locator('.clock.on').count() === 1, 'Laufende Zeit: eingestempelt');
  ok((await p.locator('.clock').innerText()).includes('Eingestempelt seit'), 'Anzeige «Eingestempelt seit»');
  ok(await p.getByRole('tab', { name: 'Team' }).count() === 0, 'Techniker sieht keine Teamansicht');
  await p.getByRole('button', { name: 'Ausstempeln' }).click(); await p.waitForTimeout(300);
  ok(await p.locator('.clock.on').count() === 0, 'Ausstempeln beendet die Zeit');
  await p.getByRole('button', { name: 'Einstempeln' }).click(); await p.waitForTimeout(300);
  ok(await p.locator('.clock.on').count() === 1, 'Wieder eingestempelt');
  const z0 = await p.locator('.zent').count();
  await p.locator('.zday').first().locator('.zadd').click();
  await p.fill('#te-s', '18:00'); await p.fill('#te-e', '19:30'); await p.fill('#te-b', '0');
  await p.getByRole('button', { name: 'Speichern' }).click(); await p.waitForTimeout(300);
  ok(await p.locator('.zent').count() === z0 + 1, 'Zeit nachgetragen');
  await p.locator('.zent', { hasText: '18:00–19:30' }).click();
  await p.getByRole('button', { name: 'Löschen' }).click();
  await p.locator('.modal').last().getByRole('button', { name: /Löschen|OK|Ja/ }).last().click(); await p.waitForTimeout(300);
  ok(await p.locator('.zent').count() === z0, 'Eintrag gelöscht');
  await p.locator('.zday').first().locator('.zadd').click();
  await p.fill('#te-s', '10:00'); await p.fill('#te-e', '09:00');
  await p.getByRole('button', { name: 'Speichern' }).click(); await p.waitForTimeout(200);
  ok(await p.getByText('Die Endzeit muss nach der Startzeit liegen.').isVisible(), 'Prüfung: Ende vor Beginn');
  await p.keyboard.press('Escape');
  await p.screenshot({ path: S + 'b2-zeit.png', fullPage: true });

  // ---------- Lager: Techniker bucht Entnahme ----------
  await go(p, '/m/lager'); await p.waitForSelector('.stock .li');
  ok(await p.getByRole('button', { name: /Neuer Artikel/ }).count() === 0, 'Techniker kann keine Artikel anlegen');
  const first = p.locator('.stock .li').first();
  const q0 = num(await first.locator('.qty b').innerText());
  await first.getByRole('button', { name: /entnehmen/ }).click();
  await p.fill('#bk-q', '2'); await p.getByRole('button', { name: 'Buchen', exact: true }).click(); await p.waitForTimeout(300);
  ok(num(await p.locator('.stock .li').first().locator('.qty b').innerText()) === q0 - 2, 'Entnahme reduziert Bestand um 2');
  await p.getByRole('tab', { name: /Nachbestellen/ }).click();
  ok(await p.locator('.stock .li.low').count() >= 1, 'Nachbestellliste zeigt Artikel unter Minimum');
  await p.screenshot({ path: S + 'b2-lager.png', fullPage: true });
  await p.getByRole('tab', { name: /Alle Artikel/ }).click();
  await p.locator('.stock .li .lmain').first().click(); await p.waitForSelector('.bigqty');
  ok(await p.locator('.move').count() >= 1, 'Artikeldetail zeigt Buchungen');

  // ---------- Material im Auftrag ----------
  await go(p, '/m/einsatzplanung'); await p.waitForSelector('.tabs, [role=tablist]');
  await p.getByRole('tab', { name: 'Meine Einsätze' }).click(); await p.waitForTimeout(300);
  await p.locator('a[href*="auftrag/"]').first().click(); await p.waitForSelector('text=Material buchen');
  const m0 = await p.locator('.move').count();
  await p.getByRole('button', { name: 'Material buchen' }).click();
  await p.selectOption('#bk-i', { index: 1 }); await p.fill('#bk-q', '1');
  await p.getByRole('button', { name: 'Buchen', exact: true }).click(); await p.waitForTimeout(400);
  ok(await p.locator('.move').count() === m0 + 1, 'Material dem Auftrag zugeordnet');

  // ---------- Nachrichten ----------
  await go(p, '/m/nachrichten'); await p.waitForSelector('.chitem');
  const badge0 = num(await p.locator('.nav .badge').innerText());
  ok(await p.locator('.chitem').count() === 3, 'Techniker sieht 3 Chats');
  ok(await p.locator('.chitem.unread').count() >= 2, 'Ungelesene Chats hervorgehoben');
  await p.locator('.chitem', { hasText: 'Techniker' }).click(); await p.waitForSelector('.msg');
  ok(await p.locator('.msg').count() >= 3, 'Gruppe zeigt Nachrichten');
  await p.waitForTimeout(500);
  ok(await p.locator('.chitem', { hasText: 'Techniker' }).locator('.badge').count() === 0, 'Nach Öffnen gelesen');
  const badge1 = await p.locator('.nav .badge').count() ? num(await p.locator('.nav .badge').innerText()) : 0;
  ok(badge1 < badge0, `Zähler im Menü sinkt (${badge0} → ${badge1})`);
  await p.fill('#c-t', 'Test aus dem Klicktest'); await p.keyboard.press('Enter'); await p.waitForTimeout(300);
  ok(await p.locator('.msg.me', { hasText: 'Test aus dem Klicktest' }).count() === 1, 'Nachricht mit Enter gesendet');
  ok((await p.inputValue('#c-t')) === '', 'Eingabefeld geleert');
  await p.getByRole('button', { name: 'Neuer Chat' }).click();
  await p.locator('.pickrow', { hasText: 'Nina Roth' }).click(); await p.waitForSelector('text=Noch keine Nachrichten');
  await p.fill('#c-t', 'Hallo Nina'); await p.getByRole('button', { name: 'Senden' }).click(); await p.waitForTimeout(300);
  ok(await p.locator('.chitem').count() === 4, 'Direktchat erstellt (4 Chats)');
  await p.locator('.msg.me .bubble').last().click();
  await p.locator('.msg.me').last().getByRole('button', { name: 'Löschen' }).click();
  await p.locator('.modal').last().getByRole('button', { name: /Löschen|OK|Ja/ }).last().click(); await p.waitForTimeout(300);
  ok(await p.locator('.msg').count() === 0, 'Eigene Nachricht gelöscht');
  await p.screenshot({ path: S + 'b2-chat.png' });

  // ---------- Admin: Gruppe erstellen ----------
  await logout(p);
  await login(p, 'Firmen-Admin', false);
  await go(p, '/m/nachrichten'); await p.waitForSelector('.chitem');
  await p.getByRole('button', { name: 'Neue Gruppe' }).click();
  await p.fill('#g-n', 'Werkhof');
  await p.locator('.ckrow', { hasText: 'Marco Keller' }).click();
  await p.getByRole('button', { name: 'Erstellen' }).click(); await p.waitForTimeout(400);
  ok((await p.locator('.chitem.on').innerText()).includes('Werkhof'), 'Admin erstellt Gruppe');
  await p.fill('#c-t', 'Willkommen in der Gruppe Werkhof'); await p.keyboard.press('Enter'); await p.waitForTimeout(300);
  await p.getByRole('button', { name: 'Mitglieder' }).click();
  await p.waitForSelector('.ckrow');
  ok(await p.locator('.ckrow .chk.on').count() === 2, 'Gruppe hat 2 Mitglieder');
  await p.keyboard.press('Escape');
  await logout(p);
  await login(p, 'Techniker', false);
  await go(p, '/m/nachrichten'); await p.waitForSelector('.chitem');
  ok(await p.locator('.chitem.unread', { hasText: 'Werkhof' }).count() === 1, 'Techniker sieht neue Gruppe als ungelesen');

  // ---------- Disponentin: Teamzeiten ----------
  await logout(p);
  await login(p, 'Disponentin', false);
  await go(p, '/m/zeiterfassung'); await p.waitForSelector('.clock');
  await p.getByRole('tab', { name: 'Team' }).click(); await p.waitForSelector('.zteam');
  ok(await p.locator('.zteam tbody tr').count() >= 7, 'Teamübersicht listet Mitarbeitende');
  ok(await p.locator('.zteam .runbadge').count() >= 1, 'Teamübersicht zeigt, wer eingestempelt ist');
  await p.screenshot({ path: S + 'b2-team.png', fullPage: true });
  await p.locator('.zteam tbody tr', { hasText: 'Lea Brunner' }).click(); await p.waitForSelector('.zday');
  ok((await p.locator('.top h1').innerText()).includes('Lea Brunner'), 'Zeiten einer Person öffnen');
  await p.getByRole('button', { name: 'Vorherige Woche' }).click(); await p.waitForTimeout(300);
  ok(await p.locator('.zent').count() >= 8, 'Vorwoche mit Zeiten');

  // ---------- Handy ----------
  const mctx = await b.newContext({ ...devices['iPhone 13'] });
  const mp = await mctx.newPage(); watch(mp);
  await login(mp, 'Techniker');
  await mp.waitForSelector('.tile .badge', { timeout: 3000 }).catch(() => undefined);
  ok(await mp.locator('.tile .badge').count() === 1, 'Handy: Kachel zeigt ungelesene Nachrichten');
  await go(mp, '/m/nachrichten'); await mp.waitForSelector('.chitem');
  ok(await mp.locator('.conv').count() === 0, 'Handy: zuerst nur die Chatliste');
  await mp.locator('.chitem', { hasText: 'Firmenchat' }).click(); await mp.waitForSelector('.msg');
  ok(await mp.locator('.chlist').count() === 0, 'Handy: Chat im Vollbild');
  const cb = await mp.locator('.compose').boundingBox();
  const vh = await mp.evaluate(() => window.innerHeight);
  ok(cb && Math.abs(cb.y + cb.height - vh) <= 1, 'Handy: Eingabefeld unten sichtbar (' + JSON.stringify(cb) + ')');
  ok((await mp.locator('.top h1').innerText()) === 'Firmenchat', 'Handy: Chatname im Kopf');
  await mp.screenshot({ path: S + 'b2-m-chat.png' });
  await mp.getByRole('button', { name: 'Zurück' }).click(); await mp.waitForSelector('.chlist');
  ok(true, 'Handy: zurück zur Chatliste');
  await go(mp, '/m/zeiterfassung'); await mp.waitForSelector('.clock');
  await mp.screenshot({ path: S + 'b2-m-zeit.png', fullPage: true });
  let ow = await mp.evaluate(() => document.documentElement.scrollWidth > screen.width);
  ok(!ow, 'Handy: Zeiterfassung ohne seitliches Überlaufen');
  await go(mp, '/m/lager'); await mp.waitForSelector('.stock .li');
  await mp.screenshot({ path: S + 'b2-m-lager.png', fullPage: true });
  ow = await mp.evaluate(() => document.documentElement.scrollWidth > screen.width);
  ok(!ow, 'Handy: Lager ohne seitliches Überlaufen');

  console.log('\nERRORS:\n' + (errors.join('\n') || 'keine'));
  await b.close(); srv.close();
  if (errors.length) process.exit(1);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
