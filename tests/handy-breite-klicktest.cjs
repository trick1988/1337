// Klicktest: Jede Seite passt auf das Handy (keine Seite ist breiter als der Bildschirm, kein Herauszoomen)
// Start: npm run build:demo && node tests/handy-breite-klicktest.cjs   (Screenshots: SHOTS=<ordner>)
// Gemessen wird gegen screen.width: Ist eine Seite zu breit, zoomt das Handy heraus und window.innerWidth wächst mit.
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4992);
const URL = 'http://localhost:4992/index.html';
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
const MODULES = ['einsatzplanung', 'monitoring', 'kunden', 'zeiterfassung', 'personalplanung', 'lager', 'fahrzeuge', 'maschinen', 'nachrichten', 'mitarbeiterbereich', 'buchhaltung'];
const PAGES = {
  'Firmen-Admin': ['/', '/verwaltung', '/einstellungen', ...MODULES.map((m) => '/m/' + m)],
  Techniker: ['/', ...MODULES.map((m) => '/m/' + m)],
  Superadmin: ['/superadmin', '/superadmin/pakete', '/superadmin/benutzer', '/superadmin/protokoll']
};
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };

/** Breite der Seite und das breiteste Element, das über den Bildschirm hinausragt */
const measure = () => {
  const sw = screen.width;
  let worst = null;
  for (const e of document.querySelectorAll('body *')) {
    const r = e.getBoundingClientRect();
    if (r.width === 0 || r.right <= sw + 1) continue;
    // Inhalt in einem eigenen Scroll-Bereich (z. B. Reiterleiste, Tabelle, Zeitleiste) zählt nicht –
    // auch nicht, wenn er in einem weiteren abgeschnittenen Rahmen liegt (Termin in der Zeitleiste)
    let a = e.parentElement, clipped = false;
    while (a && a !== document.body && !clipped) { const o = getComputedStyle(a).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') clipped = a.getBoundingClientRect().right <= sw + 1; a = a.parentElement; }
    if (!clipped && (!worst || r.right > worst.right)) worst = { el: e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).join('.') : ''), right: Math.round(r.right) };
  }
  return { page: document.documentElement.scrollWidth, view: window.innerWidth, screen: sw, worst };
};

(async () => {
  const b = await chromium.launch();
  for (const [role, pages] of Object.entries(PAGES)) {
    const ctx = await b.newContext({ ...devices['iPhone 13'], reducedMotion: 'reduce', locale: 'de-CH' });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(role + ' pageerror: ' + e.message));
    await p.goto(URL); await p.evaluate(() => localStorage.clear()); await p.reload();
    await p.getByRole('button', { name: new RegExp('^' + role) }).click();
    await p.waitForSelector(role === 'Superadmin' ? '.kpi' : '.tiles');
    for (const pg of pages) {
      await p.goto(URL + '#' + pg); await p.waitForTimeout(500);
      const m = await p.evaluate(measure);
      const fits = m.page <= m.screen + 1 && m.view <= m.screen + 1 && !m.worst;
      ok(fits, `${role} ${pg}: ${m.page}px Seite auf ${m.screen}px Bildschirm` + (m.worst ? ` (ragt hinaus: ${m.worst.el} bis ${m.worst.right}px)` : ''));
      if (!fits) await p.screenshot({ path: S + 'breite-' + role + pg.replace(/\//g, '_') + '.png' });
    }
    await ctx.close();
  }
  await b.close(); srv.close();
  console.log(errors.length ? '\n' + errors.join('\n') : '\nAlles ok');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
