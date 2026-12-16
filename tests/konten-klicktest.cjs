// Klicktest: Konto schliessen (0033_konten_schliessen.sql). In der Muster-Firma sind alle 10 Lizenzen vergeben. Daniel Steiner arbeitet
// nicht mehr dort: Der Firmen-Admin schliesst sein Konto (mit Rückfrage), die Lizenz wird frei, eine neue Person erhält sie.
// Daniels Konto und Daten bleiben, er kann sich nicht mehr anmelden. Wieder öffnen geht nur mit freier Lizenz.
// Start: npm run build:demo && node tests/konten-klicktest.cjs   (Screenshots: SHOTS=<ordner>)
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4975);
const URL = 'http://localhost:4975/index.html';
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
const KEY = 'trick2-demo-v30';
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const db = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const user = async (p, email) => (await db(p)).users.find((x) => x.email === email);
const text = async (loc) => (await loc.innerText()).replace(/\s+/g, ' ');
const DANIEL = 'daniel.steiner@muster-sb.ch';

async function anlegen(p, name, email) {
  await p.getByRole('button', { name: 'Mitarbeiter anlegen' }).click();
  await p.fill('#n-n', name); await p.fill('#n-e', email);
  await p.getByRole('button', { name: 'Anlegen', exact: true }).click();
  await p.locator('.modal').waitFor({ state: 'detached' }); await p.waitForTimeout(300);
}

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'de-CH', reducedMotion: 'reduce' });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await p.goto(URL); await p.evaluate(() => localStorage.clear()); await p.reload();
  await p.getByRole('button', { name: /^Firmen-Admin/ }).click(); await p.waitForSelector('.tiles');
  await p.goto(URL + '#/verwaltung'); await p.waitForSelector('.rights');

  // ---------- Alle Lizenzen vergeben ----------
  await anlegen(p, 'Claude-Test Eins', 'claude-test-eins@example.ch');
  await anlegen(p, 'Claude-Test Zwei', 'claude-test-zwei@example.ch');
  ok((await text(p.locator('.licm'))).includes('10 von 10'), '10 von 10 Lizenzen vergeben');
  await p.getByRole('button', { name: 'Mitarbeiter anlegen' }).click();
  const full = p.getByRole('dialog', { name: 'Alle Lizenzen vergeben' });
  ok(await seen(full, 3000), 'Bei 10 von 10: «Alle Lizenzen vergeben»');
  ok((await text(full)).includes('Schliessen Sie das Konto dieser Person') && (await text(full)).includes('alle Daten bleiben gespeichert'), 'Hinweis: Konto schliessen macht die Lizenz frei, Daten bleiben');
  await p.screenshot({ path: S + 'k1-voll.png' });
  await full.getByRole('button', { name: 'Abbrechen' }).click();

  // ---------- Daniel: Konto schliessen, zuerst abbrechen ----------
  const daniel0 = await user(p, DANIEL);
  const dataBefore = JSON.stringify(Object.fromEntries(Object.entries((await db(p)).data).map(([k, v]) => [k, (v || []).filter((r) => JSON.stringify(r).includes(daniel0.id)).length])));
  await p.getByRole('option', { name: /Daniel Steiner/ }).click(); await p.waitForTimeout(300);
  const sw = p.locator('.rights').getByRole('switch', { name: 'Zugang aktiv' });
  await sw.click();
  const ask = p.getByRole('dialog', { name: 'Konto schliessen?' });
  ok(await seen(ask, 3000), 'Rückfrage «Konto schliessen?»');
  const at = await text(ask);
  ok(/Kein Zugriff mehr/.test(at) && /Lizenz frei/.test(at) && /Alles bleibt gespeichert/.test(at) && /nicht gelöscht/.test(at), 'Rückfrage erklärt: kein Zugriff, Lizenz frei, alles bleibt gespeichert');
  await p.screenshot({ path: S + 'k2-rueckfrage.png' });
  await ask.getByRole('button', { name: 'Abbrechen' }).click();
  ok((await user(p, DANIEL)).active === true, 'Abbrechen: Daniel bleibt aktiv');
  ok(await sw.getAttribute('aria-checked') === 'true', 'Schalter bleibt an');

  await sw.click();
  await ask.getByRole('button', { name: 'Konto schliessen' }).click();
  ok(await seen(p.getByText('Die Lizenz ist frei für eine neue Person'), 4000), 'Meldung: «Die Lizenz ist frei für eine neue Person»');
  const d = await user(p, DANIEL);
  ok(d.active === false && !!d.closed_at, 'Daniel: Konto geschlossen, mit Datum');
  ok((await text(p.locator('.licm'))).includes('9 von 10'), 'Lizenzen: 9 von 10');
  ok(await seen(p.getByRole('option', { name: /Daniel Steiner.*Konto geschlossen/ }), 3000), 'Liste: «Daniel Steiner · Konto geschlossen»');
  const note = await text(p.locator('.note.closed'));
  ok(/Konto geschlossen seit \d{2}\.\d{2}\.\d{4}/.test(note) && /Zeiten, Rapporte, Spesen und Dokumente bleiben gespeichert/.test(note), 'Hinweis im Profil: geschlossen seit …, Daten bleiben');
  await p.screenshot({ path: S + 'k3-geschlossen.png' });
  const dataAfter = JSON.stringify(Object.fromEntries(Object.entries((await db(p)).data).map(([k, v]) => [k, (v || []).filter((r) => JSON.stringify(r).includes(daniel0.id)).length])));
  ok(dataBefore === dataAfter, 'Alle Einträge von Daniel sind noch da');
  ok((await db(p)).audit.some((x) => x.action === 'Benutzer deaktiviert: Daniel Steiner'), 'Protokoll: «Benutzer deaktiviert: Daniel Steiner»');

  // ---------- Lizenz für eine neue Person ----------
  await anlegen(p, 'Claude-Test Neu', 'claude-test-neu@example.ch');
  ok(!!(await user(p, 'claude-test-neu@example.ch')), 'Neue Person mit der frei gewordenen Lizenz angelegt');
  ok((await text(p.locator('.licm'))).includes('10 von 10'), 'Wieder 10 von 10');

  // ---------- Wieder öffnen ohne freie Lizenz: abgelehnt ----------
  await p.getByRole('option', { name: /Daniel Steiner/ }).click(); await p.waitForTimeout(300);
  await p.locator('.rights').getByRole('switch', { name: 'Zugang aktiv' }).click();
  ok(await seen(p.getByText(/Keine freie Lizenz/), 4000), 'Wieder öffnen ohne freie Lizenz: «Keine freie Lizenz»');
  ok((await user(p, DANIEL)).active === false, 'Daniel bleibt geschlossen');

  // ---------- Daniel meldet sich an: kein Zugriff ----------
  await p.getByRole('button', { name: 'Abmelden' }).first().click();
  await p.waitForSelector('#l-e');
  await p.fill('#l-e', DANIEL); await p.fill('#l-p', 'demo1234');
  await p.getByRole('button', { name: 'Anmelden', exact: true }).click();
  ok(await seen(p.locator('.blocked'), 4000), 'Daniel sieht nach der Anmeldung nur den Hinweis');
  ok((await text(p.locator('.blocked'))).includes('Ihr Zugang ist deaktiviert'), 'Hinweis: «Ihr Zugang ist deaktiviert»');
  ok(await p.locator('.tiles').count() === 0, 'Keine Kacheln, keine Daten');
  await p.screenshot({ path: S + 'k4-daniel.png' });

  // ---------- Handy: Rückfrage passt auf den Bildschirm ----------
  const h = await ctx.newPage(); await h.setViewportSize({ width: 390, height: 844 });
  h.on('pageerror', (e) => errors.push('pageerror handy: ' + e.message));
  await h.goto(URL); await h.evaluate(() => { const k = Object.keys(localStorage).find((x) => x.startsWith('trick2-demo')); const dd = JSON.parse(localStorage.getItem(k)); dd.session = null; localStorage.setItem(k, JSON.stringify(dd)); }); await h.reload();
  await h.getByRole('button', { name: /^Firmen-Admin/ }).click(); await h.waitForSelector('.tiles');
  await h.goto(URL + '#/verwaltung'); await h.waitForSelector('.rights');
  await h.getByRole('option', { name: /Lea Brunner/ }).click(); await h.waitForTimeout(300);
  await h.locator('.rights').getByRole('switch', { name: 'Zugang aktiv' }).click();
  ok(await seen(h.getByRole('dialog', { name: 'Konto schliessen?' }), 3000), 'Handy: Rückfrage erscheint');
  const over = await h.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok(over <= 1, 'Handy: ohne seitliches Scrollen (' + over + ' px)');
  await h.screenshot({ path: S + 'k5-handy.png' });

  await b.close(); srv.close();
  console.log(errors.length ? '\nERRORS:\n' + errors.join('\n') : '\nERRORS:\nkeine');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
