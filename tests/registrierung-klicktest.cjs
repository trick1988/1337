// Klicktest: Firmen registrieren sich selbst (0034_registrierung.sql). Auf der Anmeldeseite «Firma registrieren»; die Firma wählt nur
// ihre Branche (Maske), keine Module. Der Superadmin sieht die Anmeldung, legt die Firma mit den Modulen der Maske an (frei anpassbar)
// oder lehnt ab. Bei «Anderes» wählt er die Module von Hand. Keine Schrift ragt aus einer Kachel, auch auf dem Handy.
// Start: npm run build:demo && node tests/registrierung-klicktest.cjs   (Screenshots: SHOTS=<ordner>)
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4974);
const URL = 'http://localhost:4974/index.html';
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
const KEY = 'trick2-demo-v31';
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const db = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k) || '{}'), KEY);
const text = async (loc) => (await loc.innerText()).replace(/\s+/g, ' ');
// Kacheln, bei denen Schrift über den Rand ragt oder unter den Haken läuft
const overflow = (p) => p.$$eval('.mask', (els) => els.filter((el) => {
  const r = el.getBoundingClientRect(); const ck = el.querySelector('.mck').getBoundingClientRect();
  return [...el.querySelectorAll('b, small')].some((t) => { const q = t.getBoundingClientRect(); return t.scrollWidth > t.clientWidth + 1 || q.right > ck.left || q.left < r.left || q.bottom > r.bottom; });
}).map((el) => el.innerText.split('\n')[0]));

async function register(p, o) {
  await p.goto(URL + '#/'); await p.waitForSelector('#l-e');
  await p.goto(URL + '#/registrieren'); await p.waitForSelector('#r-c');
  if (o.mask) await p.getByRole('radio', { name: new RegExp(o.mask) }).check();
  await p.fill('#r-c', o.company); await p.fill('#r-n', o.name); await p.fill('#r-e', o.email);
  if (o.lic) await p.fill('#r-l', String(o.lic));
  if (o.phone) await p.fill('#r-t', o.phone);
  if (o.bot) await p.evaluate(() => { const i = document.getElementById('r-w'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'http://spam.example'); i.dispatchEvent(new Event('input', { bubbles: true })); });
  await p.getByRole('button', { name: 'Anmeldung senden' }).click();
  await p.waitForTimeout(700); // Antwort abwarten (Bestätigung oder Hinweis)
}

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'de-CH', reducedMotion: 'reduce' });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await p.goto(URL); await p.evaluate(() => localStorage.clear()); await p.reload();

  // ---------- Anmeldeseite → Registrieren ----------
  ok((await text(p.locator('.lreg'))).includes('30 Tage kostenlos testen'), 'Anmeldeseite: «Firma registrieren» mit «30 Tage kostenlos testen»');
  await p.getByRole('link', { name: 'Firma registrieren' }).click();
  ok(await seen(p.getByRole('heading', { name: 'Firma registrieren' }), 3000), 'Link «Firma registrieren» öffnet die Registrierung');
  ok(/30 Tage kostenlos testen.*keine Kosten/.test(await text(p.locator('#r-free'))), 'Hinweis oben: «30 Tage kostenlos testen», keine Kosten bei der Registrierung');
  ok(!/Modul/.test(await text(p.locator('.login'))), 'Die Firma liest nirgends etwas von Modulen, nur die Branche');
  const radios = p.getByRole('radio');
  ok(await radios.count() === 6, '6 Branchen zur Wahl');
  ok(!(await p.locator('.mask').filter({ hasText: 'Anderes' }).locator('small').count()), '«Anderes» ohne weiteren Text');
  ok(await p.getByRole('checkbox').count() === 0 && !(await p.getByText(/Module von Hand|Zeiterfassung/).count()), 'Die Firma sieht keine Modulauswahl');
  ok(!(await p.locator('.mask small').filter({ hasText: /Module$/ }).count()), 'Keine Anzahl Module bei der Firma');
  ok(!/Fr\.|CHF|pro Monat/.test(await text(p.locator('.login'))), 'Keine Preise auf der Registrierung');
  const ov1 = await overflow(p);
  ok(!ov1.length, 'Breit: keine Schrift ragt aus einer Kachel (' + ov1.join(', ') + ')');
  await p.screenshot({ path: S + 'r1-registrieren.png' });

  // ohne Branche: Hinweis
  await p.fill('#r-c', 'Claude-Test Wache GmbH'); await p.fill('#r-n', 'Wanda Wache'); await p.fill('#r-e', 'claude-test-wache@example.ch');
  await p.getByRole('button', { name: 'Anmeldung senden' }).click();
  ok(await seen(p.getByText('Bitte wählen Sie Ihre Branche.'), 3000), 'Ohne Branche: «Bitte wählen Sie Ihre Branche.»');
  ok(!((await db(p)).reg ?? []).length, 'Ohne Branche wird nichts gesendet');
  await p.getByRole('radio', { name: /Sicherheitsdienst/ }).check();
  ok(await p.locator('.mask.on').filter({ hasText: 'Sicherheitsdienst' }).count() === 1, 'Gewählte Kachel ist hervorgehoben');
  await p.fill('#r-l', '7'); await p.fill('#r-t', '044 000 00 00');
  await p.screenshot({ path: S + 'r2-gewaehlt.png' });
  await p.getByRole('button', { name: 'Anmeldung senden' }).click();
  ok(await seen(p.getByRole('heading', { name: 'Vielen Dank!' }), 4000), 'Bestätigung «Vielen Dank!»');
  ok((await text(p.locator('.regdone'))).includes('claude-test-wache@example.ch'), 'Bestätigung nennt die E-Mail für das Passwort');
  ok((await text(p.locator('.regdone'))).includes('30 Tage kostenlos'), 'Bestätigung: ab der Freischaltung 30 Tage kostenlos');
  await p.screenshot({ path: S + 'r3-danke.png' });
  let reg = (await db(p)).reg ?? [];
  ok(reg.length === 1 && reg[0].mask === 'sicherheit' && reg[0].licenses === 7 && reg[0].status === 'offen', 'Anmeldung gespeichert: Sicherheitsdienst, 7 Personen, offen');
  ok(!(await db(p)).companies.some((c) => c.name === 'Claude-Test Wache GmbH') && !(await db(p)).users.some((u) => u.email === 'claude-test-wache@example.ch'), 'Noch keine Firma und kein Login');

  // gleiche E-Mail nochmals: Hinweis
  await register(p, { mask: 'Handwerk', company: 'Claude-Test Wache GmbH', name: 'Wanda Wache', email: 'claude-test-wache@example.ch' });
  ok(await seen(p.getByText(/bereits eine Anmeldung bei Trick2 in Bearbeitung/), 3000), 'Gleiche E-Mail: «bereits eine Anmeldung in Bearbeitung»');
  // Roboter: verstecktes Feld
  await register(p, { mask: 'Handwerk', company: 'Claude-Test Bot AG', name: 'Bot Bot', email: 'claude-test-bot@example.ch', bot: true });
  ok(await seen(p.getByRole('heading', { name: 'Vielen Dank!' }), 3000), 'Roboter sieht auch «Vielen Dank!»');
  ok(!((await db(p)).reg ?? []).some((r) => r.admin_email === 'claude-test-bot@example.ch'), 'Roboter-Anmeldung wird nicht gespeichert');
  await register(p, { mask: 'Anderes', company: 'Claude-Test Gemeinde', name: 'Gina Gemeinde', email: 'claude-test-gemeinde@example.ch', lic: 3 });
  await register(p, { mask: 'Transport', company: 'Claude-Test Doppelt AG', name: 'Doris Doppelt', email: 'claude-test-doppelt@example.ch' });
  ok(((await db(p)).reg ?? []).length === 3, 'Drei Anmeldungen offen');

  // ---------- Superadmin: Anmeldungen ----------
  await p.goto(URL); await p.waitForSelector('#l-e');
  await p.getByRole('button', { name: /^Superadmin/ }).click(); await p.waitForSelector('.kpi');
  const box = p.locator('.regs');
  ok(await seen(box, 4000), 'Übersicht: «Neue Anmeldungen»');
  ok((await text(box)).includes('3 offen') && (await text(box)).includes('Maske: Sicherheitsdienst') && (await text(box)).includes('Maske: Anderes'), 'Anmeldungen mit Maske');
  await p.screenshot({ path: S + 'r4-uebersicht.png' });

  // Sicherheitsdienst anlegen: Maske vorgewählt, Module anpassbar
  await box.locator('.lreq').filter({ hasText: 'Claude-Test Wache GmbH' }).getByRole('button', { name: 'Firma anlegen' }).click();
  const dlg = p.getByRole('dialog', { name: 'Firma aus Anmeldung anlegen' });
  ok(await seen(dlg, 3000), 'Dialog «Firma aus Anmeldung anlegen»');
  ok(await dlg.locator('#c-n').inputValue() === 'Claude-Test Wache GmbH' && await dlg.locator('#c-ae').inputValue() === 'claude-test-wache@example.ch' && await dlg.locator('#c-l').inputValue() === '7', 'Angaben übernommen (Name, E-Mail, 7 Lizenzen)');
  ok(await dlg.getByRole('radio', { name: /Sicherheitsdienst/ }).isChecked(), 'Maske Sicherheitsdienst vorgewählt');
  ok(await dlg.locator('#c-b').inputValue() === 'Sicherheitsdienst', 'Branche Sicherheitsdienst');
  ok((await text(dlg)).includes('Maske Sicherheitsdienst, 18 von 23 Modulen'), 'Module der Maske: 18 von 23');
  ok(await dlg.getByRole('checkbox', { name: /eigenes Passwort festlegen/ }).isChecked(), 'E-Mail «Passwort festlegen» ist angehakt');
  const ov2 = await overflow(p);
  ok(!ov2.length, 'Superadmin-Dialog: keine Schrift ragt aus einer Kachel (' + ov2.join(', ') + ')');
  await dlg.getByRole('checkbox', { name: 'Lagerverwaltung' }).check(); // Superadmin nimmt ein Modul dazu
  await p.screenshot({ path: S + 'r5-anlegen.png' });
  await dlg.getByRole('button', { name: 'Anlegen', exact: true }).click();
  await dlg.waitFor({ state: 'detached' });
  let d = await db(p);
  const co = d.companies.find((c) => c.name === 'Claude-Test Wache GmbH');
  ok(!!co && co.modules.length === 19 && co.modules.includes('lager') && co.modules.includes('qualitaet') && co.modules.includes('schluessel') && !co.modules.includes('biozid') && co.modules.includes('wachbuch'), 'Firma angelegt: 18 Module der Maske + Lager (' + co?.modules.length + ')');
  ok(co && co.branch === 'Sicherheitsdienst' && co.license_count === 7, 'Branche und Lizenzen aus der Anmeldung');
  ok(d.users.some((u) => u.email === 'claude-test-wache@example.ch' && u.role === 'admin' && u.company_id === co?.id), 'Admin-Login für Wanda angelegt');
  ok(d.reg.find((r) => r.admin_email === 'claude-test-wache@example.ch').status === 'angelegt' && d.reg.find((r) => r.admin_email === 'claude-test-wache@example.ch').company_id === co?.id, 'Anmeldung: angelegt, mit Firma');
  ok(await seen(p.getByText(/Passworts ist an claude-test-wache@example.ch unterwegs/), 3000), 'Meldung: E-Mail zum Passwort unterwegs');
  ok((await text(box)).includes('2 offen') && !(await text(box)).includes('Claude-Test Wache GmbH'), 'Anmeldung verschwindet aus der Liste');

  // Anderes: Superadmin wählt von Hand
  await box.locator('.lreq').filter({ hasText: 'Claude-Test Gemeinde' }).getByRole('button', { name: 'Firma anlegen' }).click();
  ok(await dlg.getByRole('radio', { name: /Anderes/ }).isChecked(), 'Maske Anderes vorgewählt');
  ok((await text(dlg)).includes('0 von 23'), 'Anderes: noch keine Module');
  await dlg.getByRole('button', { name: 'Anlegen', exact: true }).click();
  ok(await seen(dlg.getByText('Bitte mindestens ein Modul auswählen'), 3000), 'Anderes ohne Module: Hinweis');
  await dlg.locator('#c-b').selectOption('Gemeindeverwaltung');
  await dlg.getByRole('checkbox', { name: 'Zeiterfassung' }).check(); await dlg.getByRole('checkbox', { name: 'Personalplanung' }).check();
  await dlg.getByRole('button', { name: 'Anlegen', exact: true }).click();
  await dlg.waitFor({ state: 'detached' });
  d = await db(p);
  const g = d.companies.find((c) => c.name === 'Claude-Test Gemeinde');
  ok(g && JSON.stringify(g.modules) === '["zeiterfassung","personalplanung"]' && g.branch === 'Gemeindeverwaltung', 'Anderes: genau die gewählten Module, Branche Gemeindeverwaltung');

  // Ablehnen
  await box.locator('.lreq').filter({ hasText: 'Claude-Test Doppelt AG' }).getByRole('button', { name: 'Ablehnen' }).click();
  const no = p.getByRole('dialog', { name: 'Anmeldung ablehnen?' });
  ok(await seen(no, 3000), 'Rückfrage «Anmeldung ablehnen?»');
  await no.locator('#rg-a').fill('Doppelte Anmeldung');
  await no.getByRole('button', { name: 'Ablehnen' }).click();
  await no.waitFor({ state: 'detached' });
  d = await db(p);
  const dr = d.reg.find((r) => r.admin_email === 'claude-test-doppelt@example.ch');
  ok(dr.status === 'abgelehnt' && dr.answer === 'Doppelte Anmeldung', 'Abgelehnt, mit Notiz');
  ok(!d.companies.some((c) => c.name === 'Claude-Test Doppelt AG'), 'Abgelehnt: keine Firma');
  ok(!(await box.count()), 'Keine offenen Anmeldungen: Bereich verschwindet');

  // ---------- «Neues Unternehmen» des Superadmins: Kacheln sauber ----------
  await p.getByRole('button', { name: 'Unternehmen' }).click();
  await p.getByRole('dialog', { name: 'Neues Unternehmen' }).waitFor();
  const ov3 = await overflow(p);
  ok(!ov3.length, 'Neues Unternehmen: keine Schrift ragt aus einer Kachel (' + ov3.join(', ') + ')');
  ok(!(await p.locator('.mask').filter({ hasText: 'Anderes' }).locator('small').count()), 'Superadmin: «Anderes» ohne weiteren Text');
  await p.getByRole('radio', { name: /Facility/ }).check();
  await p.screenshot({ path: S + 'r6-neues-unternehmen.png' });

  // ---------- Handy ----------
  const h = await b.newContext({ viewport: { width: 375, height: 812 }, locale: 'de-CH', deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const hp = await h.newPage();
  hp.on('pageerror', (e) => errors.push('pageerror handy: ' + e.message));
  await hp.goto(URL + '#/registrieren'); await hp.waitForSelector('#r-c');
  const over = await hp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok(over <= 1, 'Handy: Registrierung ohne seitliches Scrollen (' + over + ' px)');
  const ov4 = await overflow(hp);
  ok(!ov4.length, 'Handy: keine Schrift ragt aus einer Kachel (' + ov4.join(', ') + ')');
  await hp.getByRole('radio', { name: /Schädlingsbekämpfung/ }).check();
  await hp.locator('.maskpick').scrollIntoViewIfNeeded();
  await hp.screenshot({ path: S + 'r7-handy.png' });

  await b.close(); srv.close();
  console.log(errors.length ? '\nERRORS:\n' + errors.join('\n') : '\nERRORS:\nkeine');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
