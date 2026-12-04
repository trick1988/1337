// Klicktest: Die alte Adresse trick2-app.onrender.com leitet auf trick2.com weiter (mit Pfad, Suche und #-Angaben).
// Alles wird im Browser abgefangen, es geht keine Anfrage ins Internet.
// Start: npm run build:demo && node tests/umleitung-klicktest.cjs
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
// Wie Render: Dateien ausliefern, alle anderen Pfade bekommen index.html
const serve = (route) => {
  const u = new URL(route.request().url());
  let f = path.join(root, decodeURIComponent(u.pathname));
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(root, 'index.html');
  return route.fulfill({ status: 200, contentType: types[path.extname(f)] || 'application/octet-stream', body: fs.readFileSync(f) });
};

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ serviceWorkers: 'block' });
  // Merkt sich pro Adresse, ob die App gezeichnet wurde (React ersetzt den Text «Trick2 wird geladen …»)
  await ctx.addInitScript(() => {
    new MutationObserver((_, o) => { const r = document.getElementById('root'); if (r && r.querySelector('*:not(p)')) { localStorage.setItem('test-app-gestartet', '1'); o.disconnect(); } })
      .observe(document, { childList: true, subtree: true });
  });
  const seen = [];
  await ctx.route('https://trick2-app.onrender.com/**', (r) => { seen.push(r.request().url()); return serve(r); });
  await ctx.route('https://trick2.com/**', serve);
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  const p = await ctx.newPage();

  await p.goto('https://trick2-app.onrender.com/m/einsatzplanung?tag=2026-12-07#access_token=abc&type=recovery');
  await p.waitForURL(/^https:\/\/trick2\.com\//, { timeout: 10000 }).catch(() => undefined);
  ok(p.url() === 'https://trick2.com/m/einsatzplanung?tag=2026-12-07#access_token=abc&type=recovery', 'Alte Adresse mit Pfad, Suche und #-Angaben → ' + p.url());
  ok(seen.filter((u) => !/\/assets\//.test(u)).length === 1, 'Auf der alten Adresse wird nur die Startseite abgerufen');

  await p.goto('https://trick2-app.onrender.com/');
  await p.waitForURL('https://trick2.com/', { timeout: 10000 }).catch(() => undefined);
  ok(p.url() === 'https://trick2.com/', 'Startseite → https://trick2.com/');
  ok(await p.locator('text=Anmelden').first().waitFor({ timeout: 15000 }).then(() => true, () => false), 'Unter trick2.com erscheint die Anmeldung (keine Schleife)');
  // Die App speichert beim Start im Browser; auf der alten Adresse darf sie gar nicht starten
  const st = await ctx.storageState();
  const has = (o) => st.origins.some((x) => x.origin === o && x.localStorage.some((k) => k.name === 'test-app-gestartet'));
  ok(has('https://trick2.com') && !has('https://trick2-app.onrender.com'), 'Die App startet nur unter trick2.com, nie auf der alten Adresse');

  await b.close();
  console.log(errors.length ? '\n' + errors.join('\n') : '\nAlles ok');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
