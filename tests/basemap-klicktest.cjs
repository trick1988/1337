// Klicktest Hintergrundkarte: swisstopo-Karte mit Umschalter «Karte | Luftbild» auf der Tageskarte (Einsatzplanung)
// und auf der Mängelkarte. Geprüft werden die Vektorkarte (MapLibre), die gemerkte Wahl, das Zoomen bis auf Hausebene
// und der Ersatz durch Rasterkarten, wenn der Vektordienst nicht antwortet oder das Gerät kein WebGL hat.
// Kein Internet nötig: Kartenstile und Kacheln werden im Test ersetzt.
// Start: npm run build:demo && node tests/basemap-klicktest.cjs   (Screenshots: SHOTS=<ordner>)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, s) => {
  let f = path.join(root, decodeURIComponent(q.url.split('?')[0]));
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s);
}).listen(4963);
const URL = 'http://localhost:4963/index.html';
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
const TILE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const until = async (f, ms = 8000) => { for (const t = Date.now(); Date.now() - t < ms; await new Promise((r) => setTimeout(r, 100))) if (await f()) return true; return false; };

// Ersatz-Stile: eine einfarbige Fläche, damit man im Bild sieht, welche Ansicht gezeichnet wird
const COLOR = { 'basemap': [232, 217, 244], 'imagerybasemap': [58, 95, 58] };
const style = (rgb) => JSON.stringify({ version: 8, sources: {}, layers: [{ id: 'grund', type: 'background', paint: { 'background-color': `rgb(${rgb.join(',')})` } }] });

/** Anfragen an swisstopo zählen; vector: 'stil' (Ersatz-Stil), 'aus' (nicht erreichbar) */
async function prepare(ctx, vector) {
  const seenReq = { styles: [], wmts: [] };
  await ctx.route('**/vectortiles*.geo.admin.ch/**', (r) => {
    const m = r.request().url().match(/styles\/ch\.swisstopo\.(\w+)\.vt\/style\.json/);
    if (m) seenReq.styles.push(m[1]);
    if (vector === 'stil' && m && COLOR[m[1]]) return r.fulfill({ status: 200, contentType: 'application/json', body: style(COLOR[m[1]]) });
    return r.abort();
  });
  await ctx.route('**/wmts.geo.admin.ch/**', (r) => {
    const m = r.request().url().match(/1\.0\.0\/([\w.-]+)\/default\/current\/3857\/(\d+)\//);
    if (m) seenReq.wmts.push({ layer: m[1], z: +m[2] });
    return r.fulfill({ status: 200, contentType: 'image/png', body: TILE });
  });
  await ctx.route('**/api3.geo.admin.ch/**', (r) => r.abort());
  return seenReq;
}
async function login(p, who) {
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await p.goto(URL); await p.evaluate(() => localStorage.clear()); await p.reload();
  await p.getByRole('button', { name: new RegExp('^' + who) }).click(); await p.waitForSelector('.tiles');
}
const pressed = async (box, name) => (await box.getByRole('button', { name, exact: true }).getAttribute('aria-pressed')) === 'true';
/** Farbe an einigen Stellen der Karte (abseits von Punkten und Knöpfen); wahr, wenn die meisten der Farbe entsprechen */
async function looksLike(p, map, rgb) {
  const png = await map.first().screenshot();
  const pts = [[.15, .55], [.15, .85], [.5, .9], [.85, .5], [.6, .2], [.3, .3]];
  const hits = await p.evaluate(async ({ data, pts, rgb }) => {
    const img = new Image(); img.src = 'data:image/png;base64,' + data; await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    return pts.filter(([x, y]) => { const d = g.getImageData(Math.floor(x * img.width), Math.floor(y * img.height), 1, 1).data; return Math.abs(d[0] - rgb[0]) + Math.abs(d[1] - rgb[1]) + Math.abs(d[2] - rgb[2]) < 30; }).length;
  }, { data: png.toString('base64'), pts, rgb });
  return hits >= 4;
}

(async () => {
  const b = await chromium.launch();

  // ---------- Computer mit WebGL: Vektorkarte von swisstopo ----------
  {
    const ctx = await b.newContext({ viewport: { width: 1440, height: 1100 }, locale: 'de-CH', reducedMotion: 'reduce' });
    const req = await prepare(ctx, 'stil');
    const p = await ctx.newPage();
    await login(p, 'Firmen-Admin');
    await p.goto(URL + '#/m/einsatzplanung'); await p.waitForSelector('.board');
    const route = p.locator('#tagesroute');
    const map = route.locator('.rmap');
    const tg = route.getByRole('group', { name: 'Kartenansicht' });
    ok(await seen(tg), 'Tageskarte: Umschalter «Kartenansicht» oben rechts');
    ok(await tg.getByRole('button').allInnerTexts().then((t) => t.join('|') === 'Karte|Luftbild'), 'Zwei Knöpfe: «Karte» und «Luftbild»');
    ok(await pressed(tg, 'Karte') && !(await pressed(tg, 'Luftbild')), 'Am Anfang ist «Karte» gewählt');
    ok(await seen(route.locator('.leaflet-gl-layer canvas')), 'Vektorkarte wird gezeichnet (MapLibre)');
    ok(await until(() => req.styles.includes('basemap')), 'Basiskarte von swisstopo geladen');
    ok(await until(() => looksLike(p, map, COLOR.basemap)), 'Im Bild ist die Basiskarte zu sehen');
    ok(!req.wmts.length, 'Keine Rasterkacheln nötig, solange die Vektorkarte läuft');
    ok(await route.locator('.leaflet-control-attribution', { hasText: 'swisstopo' }).count() === 1, 'Quellenangabe swisstopo');
    ok(await route.locator('.mk-stop').count() > 0 && await route.locator('.leaflet-overlay-pane path').count() > 0, 'Termine und Route liegen weiterhin über der Karte');
    await p.screenshot({ path: S + 'bm1-karte.png' });

    await tg.getByRole('button', { name: 'Luftbild', exact: true }).click();
    ok(await until(() => req.styles.includes('imagerybasemap')), '«Luftbild»: Luftbild von swisstopo mit Strassennamen geladen');
    ok(await pressed(tg, 'Luftbild') && !(await pressed(tg, 'Karte')), '«Luftbild» ist jetzt gewählt');
    ok(await until(() => looksLike(p, map, COLOR.imagerybasemap)), 'Im Bild ist das Luftbild zu sehen');
    ok(await route.locator('.leaflet-gl-layer').count() === 1, 'Nur eine Hintergrundkarte auf einmal');
    ok(await p.evaluate(() => localStorage.getItem('trick2-karte')) === 'luft', 'Wahl wird auf dem Gerät gemerkt');
    ok(await route.locator('.mk-stop').count() > 0, 'Termine bleiben beim Umschalten auf der Karte');

    // Bis auf Hausebene zoomen (Zoomstufe 20)
    const zin = route.locator('.leaflet-control-zoom-in');
    let clicks = 0;
    while (clicks < 25 && !(await zin.getAttribute('class')).includes('leaflet-disabled')) { await zin.click(); clicks++; await p.waitForTimeout(120); }
    ok(clicks > 0 && (await zin.getAttribute('class')).includes('leaflet-disabled'), `Hineinzoomen bis zur höchsten Stufe (${clicks} Klicks)`);
    await p.screenshot({ path: S + 'bm2-luftbild-nah.png' });

    // Nach dem Neuladen gilt die gemerkte Wahl
    await p.reload(); await p.goto(URL + '#/m/einsatzplanung'); await p.waitForSelector('.board');
    ok(await seen(tg) && await pressed(tg, 'Luftbild'), 'Nach dem Neuladen: «Luftbild» bleibt gewählt');

    // Mängelkarte: gleiche Wahl, Umschalter setzt keinen Punkt
    await p.goto(URL); await p.waitForSelector('.tiles');
    await p.locator('.tiles a', { hasText: 'Mängelmeldungen' }).click();
    await p.waitForSelector('table[aria-label="Meldungen"]');
    await p.getByRole('tab', { name: 'Karte', exact: true }).click();
    const dm = p.locator('.rmap[data-ready]');
    ok(await seen(dm, 15000), 'Mängelkarte geladen');
    const dtg = p.getByRole('group', { name: 'Kartenansicht' });
    ok(await seen(dtg) && await pressed(dtg, 'Luftbild'), 'Mängelkarte: Umschalter, «Luftbild» wie zuletzt gewählt');
    ok(await p.locator('.mk-defect').count() > 0, 'Mängel als Punkte auf der Karte');
    await dtg.getByRole('button', { name: 'Karte', exact: true }).click();
    ok(await until(() => pressed(dtg, 'Karte')) && await until(() => looksLike(p, dm, COLOR.basemap)), 'Mängelkarte: auf «Karte» umgeschaltet');

    await p.getByRole('tab', { name: /^Meldungen/ }).click();
    await p.getByRole('button', { name: 'Mangel melden' }).first().click();
    const nd = p.getByRole('dialog', { name: 'Mangel melden' });
    await nd.getByRole('button', { name: 'Auf der Karte wählen' }).click();
    ok(await seen(nd.locator('.rmap.picking[data-ready]'), 15000), 'Karte zum Wählen des Standorts');
    const ptg = nd.getByRole('group', { name: 'Kartenansicht' });
    await ptg.getByRole('button', { name: 'Luftbild', exact: true }).click();
    await p.waitForTimeout(400);
    ok(await nd.locator('#df-pt').count() === 0 && await pressed(ptg, 'Luftbild'), 'Antippen des Umschalters setzt keinen Punkt');
    const box = await nd.locator('.rmap.picking').boundingBox();
    await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    ok(await seen(nd.locator('#df-pt')), 'Antippen auf dem Luftbild setzt den Punkt');
    await p.screenshot({ path: S + 'bm3-mangel-luftbild.png' });
    await ctx.close();
  }

  // ---------- Vektordienst nicht erreichbar: Rasterkarten von swisstopo ----------
  {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 1000 }, locale: 'de-CH', reducedMotion: 'reduce' });
    const req = await prepare(ctx, 'aus');
    const p = await ctx.newPage();
    await login(p, 'Firmen-Admin');
    await p.goto(URL + '#/m/einsatzplanung'); await p.waitForSelector('.board');
    const route = p.locator('#tagesroute');
    const tg = route.getByRole('group', { name: 'Kartenansicht' });
    ok(await seen(tg), 'Ohne Vektordienst: Umschalter trotzdem da');
    ok(await until(() => req.wmts.some((t) => t.layer === 'ch.swisstopo.pixelkarte-farbe')), 'Ohne Vektordienst: Landeskarte als Ersatz');
    ok(await until(() => route.locator('.leaflet-gl-layer').count().then((n) => n === 0)), 'Leere Vektorebene wird entfernt');
    await tg.getByRole('button', { name: 'Luftbild', exact: true }).click();
    ok(await until(() => req.wmts.some((t) => t.layer === 'ch.swisstopo.swissimage')), 'Ohne Vektordienst: Luftbild SWISSIMAGE als Ersatz');
    const zin = route.locator('.leaflet-control-zoom-in');
    for (let i = 0; i < 25 && !(await zin.getAttribute('class')).includes('leaflet-disabled'); i++) { await zin.click(); await p.waitForTimeout(150); }
    ok(await until(() => req.wmts.some((t) => t.layer === 'ch.swisstopo.swissimage' && t.z === 20)), 'Luftbild bis Zoomstufe 20 (einzelne Häuser)');
    ok(await route.locator('.leaflet-control-attribution', { hasText: 'swisstopo' }).count() === 1, 'Quellenangabe swisstopo');
    await ctx.close();
  }
  await b.close();

  // ---------- Gerät ohne WebGL: sofort Rasterkarten, kein Vektorstil ----------
  {
    const nb = await chromium.launch({ args: ['--disable-3d-apis'] });
    const ctx = await nb.newContext({ ...devices['iPhone 13'], locale: 'de-CH' });
    const req = await prepare(ctx, 'stil');
    const p = await ctx.newPage();
    await login(p, 'Firmen-Admin');
    await p.goto(URL + '#/m/einsatzplanung');
    const tg = p.locator('#tagesroute').getByRole('group', { name: 'Kartenansicht' });
    ok(await seen(tg, 15000), 'Handy ohne WebGL: Umschalter auf der Tageskarte');
    ok(await until(() => req.wmts.some((t) => t.layer === 'ch.swisstopo.pixelkarte-farbe')), 'Ohne WebGL: Landeskarte');
    ok(req.styles.length === 0, 'Ohne WebGL wird kein Vektorstil geladen');
    await tg.getByRole('button', { name: 'Luftbild', exact: true }).click();
    ok(await until(() => req.wmts.some((t) => t.layer === 'ch.swisstopo.swissimage')), 'Ohne WebGL: Luftbild');
    const tb = await tg.boundingBox(), zb = await p.locator('#tagesroute .leaflet-control-zoom').boundingBox(), mb = await p.locator('#tagesroute .rmap').boundingBox();
    ok(tb && zb && mb && tb.x > zb.x + zb.width && tb.x + tb.width <= mb.x + mb.width + 1, 'Handy: Umschalter passt neben die Zoomknöpfe in die Karte');
    await tg.scrollIntoViewIfNeeded(); await p.screenshot({ path: S + 'bm4-handy.png' });
    await nb.close();
  }

  srv.close();
  console.log(errors.length ? `\n${errors.length} Fehler:\n` + errors.join('\n') : '\nAlle Prüfungen bestanden.');
  process.exit(errors.length ? 1 : 0);
})();
