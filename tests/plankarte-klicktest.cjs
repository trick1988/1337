// Klicktest «Karte benutzen»: Monitoringplan bzw. Zonenplan aus einem Ausschnitt der swisstopo-Karte statt aus einer Datei.
// Schalter «Plan hochladen | Karte benutzen» im Dialog, Adresssuche, Karte/Luftbild, Ausschnitt als Bild (2400 Pixel),
// Pläne und Karten desselben Orts umschalten («beides»), «Karte dazu» / «Plan dazu». Ohne WebGL: Bild aus Rasterkacheln.
// Kein Internet nötig: Kartenstile, Kacheln und Adresssuche werden im Test ersetzt.
// Start: npm run build:demo && node tests/plankarte-klicktest.cjs   (Screenshots: SHOTS=<ordner>)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), { URL: Url } = require('url');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, s) => {
  let f = path.join(root, decodeURIComponent(q.url.split('?')[0]));
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s);
}).listen(4964);
const URL = 'http://localhost:4964/index.html';
const KEY = 'trick2-demo-v31';
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
// Rasterkachel: 1 × 1 Pixel in einer Farbe (wird auf die ganze Kachel gestreckt)
const TILE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const db = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);

const COLOR = { basemap: [232, 217, 244], imagerybasemap: [58, 95, 58] };
const style = (rgb) => JSON.stringify({ version: 8, sources: {}, layers: [{ id: 'grund', type: 'background', paint: { 'background-color': `rgb(${rgb.join(',')})` } }] });
const HIT = { attrs: { label: 'Tössfeldstrasse 30 <b>8406 Winterthur</b>', lat: 47.4995, lon: 8.7134, origin: 'address' } };

/** net.tiles: 'ok' | 'aus' (Rasterkacheln nicht erreichbar) */
async function prepare(ctx, net) {
  const req = { styles: [], wmts: [], search: [] };
  await ctx.route('**/vectortiles*.geo.admin.ch/**', (r) => {
    const m = r.request().url().match(/styles\/ch\.swisstopo\.(\w+)\.vt\/style\.json/);
    if (m) req.styles.push(m[1]);
    if (m && COLOR[m[1]]) return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: style(COLOR[m[1]]) });
    return r.abort();
  });
  await ctx.route('**/wmts.geo.admin.ch/**', (r) => {
    const m = r.request().url().match(/1\.0\.0\/([\w.-]+)\/default\/current\/3857\/(\d+)\//);
    if (m) req.wmts.push({ layer: m[1], z: +m[2] });
    if (net.tiles === 'aus') return r.abort();
    return r.fulfill({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: TILE });
  });
  await ctx.route('**/api3.geo.admin.ch/**', (r) => {
    const u = new Url(r.request().url()), origins = u.searchParams.get('origins') || '';
    req.search.push(origins);
    // freie Suche im Dialog: ein Treffer; Adresssuche für Kunden (geocode): nichts gefunden
    const results = origins.includes(',') ? [HIT] : [];
    return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ results }) });
  });
  return req;
}
async function login(p, who) {
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await p.goto(URL); await p.evaluate(() => localStorage.clear()); await p.reload();
  await p.getByRole('button', { name: new RegExp('^' + who) }).click(); await p.waitForSelector('.tiles');
}
/** Farbe des Plan-Bildes an mehreren Stellen und die Ecke unten rechts (Quellenangabe auf hellem Grund) */
async function planPixels(p) {
  return p.evaluate(async () => {
    const el = document.querySelector('.canvas svg image');
    const img = new Image(); img.src = el.getAttribute('href') || el.getAttribute('xlink:href'); await img.decode();
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const at = (x, y) => Array.from(g.getImageData(Math.floor(x * c.width), Math.floor(y * c.height), 1, 1).data.slice(0, 3));
    return { w: c.width, h: c.height, pts: [at(.2, .2), at(.5, .5), at(.8, .3), at(.3, .8)], corner: Array.from(g.getImageData(c.width - 4, c.height - 3, 1, 1).data.slice(0, 3)) };
  });
}
const near = (a, b, d = 24) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) < d;
const light = (a) => a[0] > 200 && a[1] > 200 && a[2] > 200;

(async () => {
  const b = await chromium.launch();
  try {
    // ---------- 1. Mit WebGL: Vektorkarte ----------
    const ctx = await b.newContext({ viewport: { width: 1280, height: 1000 }, locale: 'de-CH', reducedMotion: 'reduce' });
    const req = await prepare(ctx, { tiles: 'ok' });
    const p = await ctx.newPage();
    await login(p, 'Firmen-Admin');
    await p.goto(URL + '#/m/monitoring');
    const plans0 = (await db(p)).data.plans.length;
    await p.getByRole('button', { name: /Plan hochladen/ }).click();
    const modal = p.locator('.modal', { hasText: 'Plan oder Karte hochladen' });
    ok(await seen(modal), 'Dialog «Plan oder Karte hochladen» öffnet sich');
    const tab = (n) => modal.getByRole('tab', { name: n, exact: true });
    ok(await tab('Plan hochladen').getAttribute('aria-selected') === 'true' && await tab('Karte benutzen').count() === 1, 'Schalter «Plan hochladen | Karte benutzen», vorgewählt: Plan hochladen');
    ok(await modal.locator('.drop').count() === 1 && await modal.locator('#pl-k').count() === 1, 'Plan hochladen: Datei-Feld und «Art» wie bisher');

    // Umschalten schickt das Formular nicht ab (auch mit ausgefülltem Namen)
    await p.fill('#pl-n', 'Test');
    await tab('Karte benutzen').click();
    await p.waitForTimeout(400);
    ok(await modal.isVisible() && (await db(p)).data.plans.length === plans0, 'Umschalten speichert nichts (Dialog bleibt offen)');
    ok(await tab('Karte benutzen').getAttribute('aria-selected') === 'true', 'Karte benutzen gewählt');
    ok(await seen(modal.locator('.mp-map[data-ready]')), 'Karte erscheint im Dialog');
    ok(await modal.locator('.drop').count() === 0 && await modal.locator('#pl-k').count() === 0, 'Karte benutzen: kein Datei-Feld, keine Auswahl «Art» (immer Karte)');
    ok(await seen(modal.locator('.maptoggle button', { hasText: 'Luftbild' })), 'Umschalter Karte | Luftbild auf der Karte');

    // Ganze Schweiz sichtbar: noch kein brauchbarer Ausschnitt
    await modal.getByRole('button', { name: 'Speichern' }).click();
    ok(await seen(modal.locator('.err', { hasText: 'Bitte zuerst eine Adresse suchen oder näher heranzoomen' })) || await seen(modal.getByText('Bitte zuerst eine Adresse suchen oder näher heranzoomen')), 'Zu weit weg: Hinweis, nichts gespeichert');
    ok((await db(p)).data.plans.length === plans0, 'Kein Plan angelegt');

    // Adresse suchen
    await p.fill('#pl-n', '');
    await p.fill('#mp-q', 'Tössfeld');
    const hit = modal.locator('.mp-hits button', { hasText: 'Tössfeldstrasse 30, 8406 Winterthur' });
    ok(await seen(hit), 'Adresssuche: Treffer «Tössfeldstrasse 30, 8406 Winterthur»');
    ok(req.search.some((o) => o === 'address,zipcode,gg25'), 'Suche nach Adressen, PLZ und Gemeinden');
    await p.screenshot({ path: S + 'pk-1-suche.png' });
    await hit.click();
    ok(await modal.locator('.mp-hits').count() === 0 && await p.inputValue('#mp-q') === 'Tössfeldstrasse 30, 8406 Winterthur', 'Treffer gewählt: Liste zu, Adresse im Suchfeld');
    ok(await p.inputValue('#pl-n') === 'Tössfeldstrasse 30, 8406 Winterthur', 'Name übernimmt die Adresse (wenn leer)');
    ok(await seen(modal.locator('.leaflet-gl-layer canvas')), 'Vektorkarte im Dialog');

    // Kunde und Einsatzort, Luftbild, speichern
    await p.locator('#pl-c').selectOption({ label: 'Logistikzentrum Nord AG' });
    await p.locator('#pl-s').selectOption({ label: 'Areal Industriestrasse' });
    await p.fill('#pl-n', 'Areal Luftbild');
    await modal.locator('.maptoggle button', { hasText: 'Luftbild' }).click();
    await p.waitForTimeout(600);
    await modal.getByRole('button', { name: 'Speichern' }).click();
    ok(await seen(p.locator('.toast.on', { hasText: 'Karte angelegt. Jetzt Flächen und Punkte einzeichnen.' }), 30000), 'Gespeichert: «Karte angelegt …»');
    ok(await seen(p.locator('.canvas svg image'), 15000), 'Plan öffnet sich mit dem Kartenbild');
    const d1 = (await db(p)).data;
    const np = d1.plans.find((x) => x.name === 'Areal Luftbild');
    const lz = d1.plans.find((x) => x.name === 'Logistikzentrum Nord – Areal');
    ok(np && np.kind === 'karte' && np.customer_id === lz.customer_id && np.site_id === lz.site_id && np.file_path, 'Neuer Plan: Art Karte, Kunde und Einsatzort gespeichert');
    ok(np && Math.max(np.width, np.height) === 2400, `Bild 2400 Pixel auf der langen Seite (${np && np.width} × ${np && np.height})`);
    ok(req.styles.includes('imagerybasemap'), 'Luftbild-Stil geladen');
    const px = await planPixels(p);
    ok(px.w === np.width && px.h === np.height, 'Bildgrösse stimmt mit den Angaben überein');
    ok(px.pts.every((c) => near(c, COLOR.imagerybasemap)), 'Bild zeigt das Luftbild (Ersatzfarbe)');
    ok(light(px.corner), 'Quellenangabe «© swisstopo» unten rechts im Bild');
    await p.screenshot({ path: S + 'pk-2-plan.png' });

    // «Beides»: Pläne und Karten desselben Einsatzorts umschalten
    const sw = p.locator('.plansw');
    ok(await seen(sw.getByRole('navigation', { name: 'Pläne und Karten dieses Orts' })), 'Umschalter für Pläne dieses Orts');
    ok(await sw.locator('a').count() === 2 && await sw.locator('a[aria-current="page"]', { hasText: 'Areal Luftbild' }).count() === 1, 'Beide Karten des Areals, die offene ist markiert');
    ok(await sw.getByRole('button', { name: 'Plan dazu' }).count() === 1, 'Bei einer Karte: «Plan dazu»');
    await sw.locator('a', { hasText: 'Logistikzentrum Nord – Areal' }).click();
    ok(await seen(p.locator('.plansw a[aria-current="page"]', { hasText: 'Logistikzentrum Nord – Areal' })) && p.url().endsWith('/m/monitoring/' + lz.id), 'Umschalten öffnet die andere Karte');
    ok(await seen(p.locator('.canvas svg polygon[data-k="area"]')), 'Mit ihren Flächen');
    await sw.getByRole('button', { name: 'Plan dazu' }).click();
    const m2 = p.locator('.modal', { hasText: 'Plan oder Karte hochladen' });
    ok(await seen(m2) && await m2.getByRole('tab', { name: 'Plan hochladen', exact: true }).getAttribute('aria-selected') === 'true', '«Plan dazu»: Dialog mit «Plan hochladen»');
    ok(await p.inputValue('#pl-c') === lz.customer_id && await p.inputValue('#pl-s') === lz.site_id, 'Kunde und Einsatzort vorgewählt');
    await m2.getByRole('button', { name: 'Abbrechen' }).click();

    // Gebäudeplan der Bäckerei: «Karte dazu»
    await p.goto(URL + '#/m/monitoring');
    await p.locator('a.plan', { hasText: 'Bäckerei Frischknecht' }).click();
    await p.waitForSelector('.canvas svg image');
    ok(await p.locator('.plansw a').count() === 0, 'Nur ein Plan an diesem Ort: kein Umschalter');
    await p.locator('.plansw').getByRole('button', { name: 'Karte dazu' }).click();
    ok(await seen(m2.locator('.mp-map[data-ready]')) && await m2.getByRole('tab', { name: 'Karte benutzen', exact: true }).getAttribute('aria-selected') === 'true', '«Karte dazu»: Dialog direkt mit der Karte');
    const bk = (await db(p)).data.plans.find((x) => x.name.startsWith('Bäckerei'));
    ok(await p.inputValue('#pl-c') === bk.customer_id && await p.inputValue('#pl-s') === bk.site_id, 'Kunde und Einsatzort der Bäckerei vorgewählt');
    await p.screenshot({ path: S + 'pk-3-karte-dazu.png' });
    await m2.getByRole('button', { name: 'Abbrechen' }).click();
    await ctx.close();

    // ---------- 2. Ohne WebGL: Bild aus Rasterkacheln ----------
    const b2 = await chromium.launch({ args: ['--disable-3d-apis'] });
    try {
      const c2 = await b2.newContext({ viewport: { width: 1100, height: 900 }, locale: 'de-CH', reducedMotion: 'reduce' });
      const net = { tiles: 'aus' };
      const r2 = await prepare(c2, net);
      const q = await c2.newPage();
      await login(q, 'Firmen-Admin');
      await q.goto(URL + '#/m/monitoring');
      await q.getByRole('button', { name: /Plan hochladen/ }).click();
      const mq = q.locator('.modal', { hasText: 'Plan oder Karte hochladen' });
      await mq.getByRole('tab', { name: 'Karte benutzen', exact: true }).click();
      await seen(mq.locator('.mp-map[data-ready]'));
      await q.fill('#mp-q', 'Tössfeld');
      await mq.locator('.mp-hits button').first().click();
      await q.fill('#pl-n', 'Ohne WebGL');
      const n0 = (await db(q)).data.plans.length;
      await mq.getByRole('button', { name: 'Speichern' }).click();
      ok(await seen(mq.getByText('Die Karte von swisstopo ist gerade nicht erreichbar'), 15000), 'Kacheln nicht erreichbar: verständliche Meldung');
      ok((await db(q)).data.plans.length === n0, 'Nichts gespeichert');
      ok(r2.styles.length === 0, 'Ohne WebGL wird kein Vektorstil geladen');
      net.tiles = 'ok';
      r2.wmts.length = 0;
      await mq.getByRole('button', { name: 'Speichern' }).click();
      ok(await seen(q.locator('.canvas svg image'), 30000), 'Mit erreichbaren Kacheln: gespeichert und geöffnet');
      const pq = (await db(q)).data.plans.find((x) => x.name === 'Ohne WebGL');
      ok(pq && pq.kind === 'karte' && Math.max(pq.width, pq.height) === 2400, 'Plan aus Rasterkacheln, 2400 Pixel');
      ok(r2.wmts.length > 0 && r2.wmts.every((x) => x.layer === 'ch.swisstopo.pixelkarte-farbe' && x.z >= 17 && x.z <= 19), 'Kacheln der Landeskarte in feiner Stufe geholt');
      // Testkachel ist halb durchsichtig: Farbe wie auf dem hellen Grund der Karte
      const tileColor = await q.evaluate(async (b64) => { const i = new Image(); i.src = 'data:image/png;base64,' + b64; await i.decode(); const c = document.createElement('canvas'); c.width = c.height = 1; const g = c.getContext('2d'); g.fillStyle = '#eef2f6'; g.fillRect(0, 0, 1, 1); g.drawImage(i, 0, 0); return Array.from(g.getImageData(0, 0, 1, 1).data.slice(0, 3)); }, TILE.toString('base64'));
      const pp = await planPixels(q);
      ok(pp.pts.every((c) => near(c, tileColor, 30)), 'Bild besteht aus den Kacheln (keine leeren Stellen)');
      ok(light(pp.corner), 'Quellenangabe auch hier');
      await c2.close();
    } finally { await b2.close(); }

    // ---------- 3. Handy ----------
    const c3 = await b.newContext({ ...devices['iPhone 13'], locale: 'de-CH' });
    await prepare(c3, { tiles: 'ok' });
    const h = await c3.newPage();
    await login(h, 'Firmen-Admin');
    await h.goto(URL + '#/m/monitoring');
    await h.getByRole('button', { name: 'Plan hochladen' }).click();
    const mh = h.locator('.modal', { hasText: 'Plan oder Karte hochladen' });
    await mh.getByRole('tab', { name: 'Karte benutzen', exact: true }).click();
    ok(await seen(mh.locator('.mp-map[data-ready]')), 'Handy: Karte im Dialog');
    const box = await h.evaluate(() => { const r = document.querySelector('.mp-map').getBoundingClientRect(); return { l: r.left, r: r.right, w: r.width, h: r.height, vw: window.innerWidth }; });
    const fits = box.l >= 0 && box.r <= box.vw && box.h >= 250;
    ok(fits, 'Handy: Karte passt in die Breite und ist hoch genug');
    await h.fill('#mp-q', 'Tössfeld');
    await mh.locator('.mp-hits button').first().click();
    await mh.getByRole('button', { name: 'Speichern' }).click();
    ok(await seen(h.locator('.canvas svg image'), 30000), 'Handy: Karte gespeichert und geöffnet');
    const ph = (await db(h)).data.plans.find((x) => x.name === 'Tössfeldstrasse 30, 8406 Winterthur');
    ok(ph && Math.max(ph.width, ph.height) >= 1200 && Math.abs(ph.width / ph.height - box.w / box.h) < 0.02, 'Handy: Bild im Seitenverhältnis der Karte, gross genug');
    await h.screenshot({ path: S + 'pk-4-handy.png' });
    await c3.close();
  } catch (e) {
    errors.push('Abbruch: ' + e.message); console.log(e);
  } finally {
    await b.close(); srv.close();
    if (errors.length) { console.log('\n' + errors.join('\n')); process.exit(1); }
    console.log('\nAlle Prüfungen bestanden.');
  }
})();
