// Klicktest Superadmin und eigenes Konto: Stellvertretung anlegen, deaktivieren, Passwort ändern (Demo-Build)
// Start: npm run build:demo && node tests/konto-klicktest.cjs   (Screenshots: SHOTS=<ordner>)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4993);
const URL = 'http://localhost:4993/index.html';
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const watch = (p) => { p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); };
async function demo(p, label) {
  await p.goto(URL); await p.evaluate(() => localStorage.clear()); await p.reload();
  await p.getByRole('button', { name: new RegExp('^' + label) }).click();
}
async function form(p, email, pw) {
  await p.goto(URL + '#/');
  await p.fill('#l-e', email); await p.fill('#l-p', pw);
  await p.getByRole('button', { name: 'Anmelden', exact: true }).click();
}
async function logout(p) {
  await p.getByRole('button', { name: 'Benutzermenü' }).click();
  await p.locator('.menu').getByRole('button', { name: 'Abmelden' }).click();
  await p.waitForSelector('text=Demo-Zugänge');
}
const seen = (loc, ms = 5000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const toast = async (p, want) => { await p.locator('.toast.on', { hasText: want }).waitFor({ timeout: 8000 }).catch(() => undefined); return p.locator('.toast').innerText(); };
const err = (p, want) => seen(p.locator('.err', { hasText: want }));

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', locale: 'de-CH' });
  const p = await ctx.newPage(); watch(p);

  // ===== Superadmin =====
  await demo(p, 'Superadmin'); await p.waitForSelector('.sabadge');
  await p.getByRole('link', { name: 'Alle Benutzer' }).click(); await p.waitForSelector('.supers');
  ok((await p.locator('.salist li').count()) === 1 && (await p.locator('.salist').innerText()).includes('Trick2 Inhaber (Sie)'), 'Superadmins: Trick2 Inhaber (Sie)');
  ok(await p.locator('.salist li').getByRole('button', { name: 'Deaktivieren' }).count() === 0, 'Sich selbst kann man nicht deaktivieren');
  ok(await seen(p.locator('.supers .warn', { hasText: 'nur einen aktiven Superadmin' })), 'Hinweis: Stellvertretung anlegen');
  await p.screenshot({ path: S + 'k-1-superadmins.png' });

  // Stellvertretung anlegen
  await p.getByRole('button', { name: 'Superadmin' }).click(); await p.waitForSelector('#sa-n');
  ok((await p.inputValue('#sa-p')).length >= 10, 'Erstes Passwort ist vorgeschlagen (mind. 10 Zeichen)');
  await p.fill('#sa-n', 'Zweite Inhaberin'); await p.fill('#sa-e', 'inhaber@trick2.ch'); await p.fill('#sa-p', 'Sicher-2026!');
  await p.locator('.modal').getByRole('button', { name: 'Anlegen' }).click();
  ok(await err(p, 'Diese E-Mail hat bereits einen Zugang.'), 'Vergebene E-Mail abgelehnt');
  await p.fill('#sa-e', 'stellvertretung@trick2.ch'); await p.fill('#sa-p', 'kurz12');
  await p.locator('.modal').getByRole('button', { name: 'Anlegen' }).click();
  ok(await err(p, 'mindestens 10 Zeichen'), 'Zu kurzes Passwort abgelehnt');
  await p.fill('#sa-p', 'Sicher-2026!');
  await p.locator('.modal').getByRole('button', { name: 'Anlegen' }).click();
  ok((await toast(p, 'angelegt')).includes('Superadmin Zweite Inhaberin angelegt.'), 'Superadmin angelegt');
  ok(await seen(p.locator('.salist li', { hasText: 'Zweite Inhaberin' })), 'Stellvertretung in der Liste');
  ok(await p.locator('.supers .warn').count() === 0, 'Kein Hinweis mehr bei zwei Superadmins');
  ok((await p.locator('.t tbody').innerText()).includes('stellvertretung@trick2.ch'), 'Auch in «Alle Benutzer»');
  await p.screenshot({ path: S + 'k-2-stellvertretung.png' });

  // Stellvertretung deaktivieren → kann sich nicht mehr anmelden; wieder aktivieren
  const row = p.locator('.salist li', { hasText: 'Zweite Inhaberin' });
  await row.getByRole('button', { name: 'Deaktivieren' }).click();
  await toast(p, 'deaktiviert');
  ok(await seen(row.locator('.pill', { hasText: 'deaktiviert' })), 'Stellvertretung deaktiviert');
  await logout(p);
  await form(p, 'stellvertretung@trick2.ch', 'Sicher-2026!');
  ok(await seen(p.locator('.blocked h1', { hasText: 'Ihr Zugang ist deaktiviert.' })), 'Deaktivierter Superadmin sieht nur den Sperr-Hinweis');
  await p.getByRole('button', { name: 'Abmelden' }).click(); await p.waitForSelector('#l-e');
  await form(p, 'inhaber@trick2.ch', 'demo1234'); await p.waitForSelector('.sabadge');
  await p.getByRole('link', { name: 'Alle Benutzer' }).click(); await p.waitForSelector('.supers');
  await p.locator('.salist li', { hasText: 'Zweite Inhaberin' }).getByRole('button', { name: 'Aktivieren' }).click();
  await toast(p, 'wieder aktiv');
  // Passwort für die Stellvertretung neu setzen (falls vergessen)
  await p.getByRole('button', { name: 'Neues Passwort für Zweite Inhaberin' }).click(); await p.waitForSelector('#sp-p');
  await p.fill('#sp-p', 'Neu-Gesetzt-77');
  await p.locator('.modal').getByRole('button', { name: 'Passwort setzen' }).click();
  ok((await toast(p, 'Neues Passwort')).includes('Zweite Inhaberin'), 'Neues Passwort für die Stellvertretung gesetzt');

  // Stellvertretung meldet sich an und kann den Inhaber nicht aussperren, wenn er der Letzte wäre
  await logout(p);
  await form(p, 'stellvertretung@trick2.ch', 'Neu-Gesetzt-77'); await p.waitForSelector('.sabadge');
  ok(true, 'Stellvertretung meldet sich mit dem neuen Passwort an');
  await p.getByRole('link', { name: 'Alle Benutzer' }).click(); await p.waitForSelector('.supers');
  await p.locator('.salist li', { hasText: 'Trick2 Inhaber' }).getByRole('button', { name: 'Deaktivieren' }).click();
  await toast(p, 'deaktiviert');
  ok(await seen(p.locator('.salist li', { hasText: 'Trick2 Inhaber' }).locator('.pill', { hasText: 'deaktiviert' })), 'Inhaber deaktiviert (Stellvertretung bleibt aktiv)');
  await p.locator('.salist li', { hasText: 'Trick2 Inhaber' }).getByRole('button', { name: 'Aktivieren' }).click();
  await toast(p, 'wieder aktiv');

  // Eigenes Passwort ändern
  await p.getByRole('button', { name: 'Benutzermenü' }).click();
  await p.locator('.menu').getByRole('button', { name: 'Passwort ändern' }).click(); await p.waitForSelector('#pw-a');
  ok(await p.evaluate(() => document.activeElement?.id === 'pw-a'), 'Cursor steht im Feld «Bisheriges Passwort»');
  await p.fill('#pw-a', 'falsch'); await p.fill('#pw-n', 'Mein-Neues-1'); await p.fill('#pw-r', 'Mein-Neues-1');
  await p.locator('.modal').getByRole('button', { name: 'Speichern' }).click();
  ok(await err(p, 'Das bisherige Passwort stimmt nicht.'), 'Falsches bisheriges Passwort abgelehnt');
  await p.fill('#pw-a', 'Neu-Gesetzt-77'); await p.fill('#pw-r', 'Mein-Neues-2');
  await p.locator('.modal').getByRole('button', { name: 'Speichern' }).click();
  ok(await err(p, 'stimmen nicht überein'), 'Wiederholung muss übereinstimmen');
  await p.fill('#pw-n', 'kurz'); await p.fill('#pw-r', 'kurz');
  await p.locator('.modal').getByRole('button', { name: 'Speichern' }).click();
  ok(await err(p, 'mindestens 8 Zeichen'), 'Zu kurzes Passwort abgelehnt');
  await p.fill('#pw-n', 'Mein-Neues-1'); await p.fill('#pw-r', 'Mein-Neues-1');
  await p.screenshot({ path: S + 'k-3-passwort.png' });
  await p.locator('.modal').getByRole('button', { name: 'Speichern' }).click();
  ok((await toast(p, 'Passwort geändert')).includes('nächsten Anmeldung'), 'Passwort geändert');
  await logout(p);
  await form(p, 'stellvertretung@trick2.ch', 'Neu-Gesetzt-77');
  ok(await err(p, 'E-Mail oder Passwort falsch.'), 'Altes Passwort gilt nicht mehr');
  await form(p, 'stellvertretung@trick2.ch', 'Mein-Neues-1');
  ok(await seen(p.locator('.sabadge')), 'Anmeldung mit dem neuen Passwort');
  await p.goto(URL + '#/superadmin/protokoll'); await p.waitForSelector('.audit li');
  const audit = await p.locator('.audit').innerText();
  ok(audit.includes('Superadmin angelegt: Zweite Inhaberin') && audit.includes('Passwort geändert: Zweite Inhaberin'), 'Protokoll: angelegt und Passwort geändert');

  // ===== Mitarbeiter ändert sein Passwort auf dem Handy =====
  const m = await b.newContext({ ...devices['iPhone 13'], reducedMotion: 'reduce', locale: 'de-CH' });
  const mp = await m.newPage(); watch(mp);
  await demo(mp, 'Techniker'); await mp.waitForSelector('.tiles');
  await mp.getByRole('button', { name: 'Benutzermenü' }).click();
  await mp.locator('.menu').getByRole('button', { name: 'Passwort ändern' }).click(); await mp.waitForSelector('#pw-a');
  await mp.fill('#pw-a', 'demo1234'); await mp.fill('#pw-n', 'Techniker-2027'); await mp.fill('#pw-r', 'Techniker-2027');
  await mp.locator('.modal').getByRole('button', { name: 'Speichern' }).click();
  await toast(mp, 'Passwort geändert');
  await logout(mp);
  await form(mp, 'marco.keller@muster-sb.ch', 'Techniker-2027');
  ok(await seen(mp.locator('.tiles')), 'Mitarbeiter meldet sich mit neuem Passwort an');
  ok(await mp.evaluate(() => document.documentElement.scrollWidth <= screen.width + 1), 'Handy: kein seitliches Scrollen');

  // ===== Link «Neues Passwort festlegen» aus der Mail (/passwort-neu): auch wenn schon jemand angemeldet ist =====
  await mp.goto(URL + '#/passwort-neu?token_hash=demo-token&type=recovery&email=marco.keller%40muster-sb.ch');
  ok(await seen(mp.getByRole('heading', { name: 'Neues Passwort festlegen' })) && (await mp.locator('.recover').innerText()).includes('Für marco.keller@muster-sb.ch'), 'Passwort-Link: Seite «Neues Passwort festlegen» mit E-Mail, obwohl angemeldet');
  ok(await mp.locator('.tiles').count() === 0, 'Passwort-Link: nicht das Menü');
  await mp.reload();
  ok(await seen(mp.getByRole('heading', { name: 'Neues Passwort festlegen' })), 'Passwort-Link: bleibt nach dem Neuladen der Seite');
  await mp.fill('#pw-n', 'Neu-2027-abc'); await mp.fill('#pw-r', 'Neu-2027-abd');
  await mp.getByRole('button', { name: 'Passwort speichern' }).click();
  ok(await err(mp, 'stimmen nicht überein'), 'Passwort-Link: Wiederholung muss stimmen');
  await mp.fill('#pw-r', 'Neu-2027-abc');
  await mp.getByRole('button', { name: 'Passwort speichern' }).click();
  // Die Demo verschickt keine Mails: der Link gilt als abgelaufen
  ok(await seen(mp.getByRole('heading', { name: 'Link abgelaufen' })), 'Abgelaufener Link: Hinweis «Link abgelaufen»');
  ok(await mp.locator('#pw-m').inputValue() === 'marco.keller@muster-sb.ch', 'Abgelaufener Link: E-Mail vorausgefüllt');
  await mp.getByRole('button', { name: 'Neuen Link senden' }).click();
  ok(await seen(mp.getByText('Ein neuer Link ist unterwegs')), 'Abgelaufener Link: neuer Link angefordert');
  await mp.screenshot({ path: S + 'konto-passwort-link.png' });
  await mp.getByRole('button', { name: 'Zur Anmeldung' }).click();
  ok(await seen(mp.locator('.tiles')), 'Zurück: angemeldete Person sieht wieder ihr Menü');

  await b.close(); srv.close();
  console.log(errors.length ? '\n' + errors.join('\n') : '\nAlles ok');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
