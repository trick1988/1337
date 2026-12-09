// Klicktest Rapport mit Fotos und Firmenlogo in Einheitsgrösse (Demo-Build, Techniker auf dem Handy)
// Start: npm run build:demo && node tests/rapport-fotos-klicktest.cjs   (Bildschirmfotos und PDF: SHOTS=<ordner>)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), zlib = require('zlib');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4990);
const URL = 'http://localhost:4990/index.html';
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
const KEY = 'trick2-demo-v19';
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const watch = (p) => { p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const toast = async (p, want, ms = 20000) => { await p.locator('.toast.on', { hasText: want }).waitFor({ timeout: ms }).catch(() => undefined); return p.locator('.toast').innerText(); };
const db = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const copyStore = (p) => p.evaluate((k) => { const d = JSON.parse(localStorage.getItem(k)); d.session = null; return JSON.stringify({ [k]: JSON.stringify(d) }); }, KEY);
async function login(p, label, reset = true) {
  await p.goto(URL); if (reset) { await p.evaluate(() => localStorage.clear()); await p.reload(); }
  await p.getByRole('button', { name: new RegExp('^' + label) }).click(); await p.waitForSelector('.tiles');
}
/** Seiteninhalte des PDFs entpackt (Text und Zeichenbefehle) */
const pdfText = (buf) => {
  const s = buf.toString('latin1'), out = [];
  for (const m of s.matchAll(/stream\r?\n([\s\S]*?)endstream/g)) {
    try { out.push(zlib.inflateSync(Buffer.from(m[1], 'latin1'), { finishFlush: zlib.constants.Z_SYNC_FLUSH }).toString('latin1')); } catch { out.push(m[1]); }
  }
  return out.join('\n');
};
/** Gezeichnete Bilder in mm (aus «w 0 0 h x y cm /I.. Do») */
const drawn = (buf) => [...pdfText(buf).matchAll(/([\d.]+) 0 0 ([\d.]+) ([\d.-]+) ([\d.-]+) cm\s*\/I\d+ Do/g)].map((m) => ({ w: m[1] * 25.4 / 72, h: m[2] * 25.4 / 72 }));
/** Bilder im PDF mit Pixelgrösse und Art */
const images = (buf) => [...buf.toString('latin1').matchAll(/\/Subtype \/Image([\s\S]*?)stream/g)].map((m) => ({ w: Number((m[1].match(/\/Width (\d+)/) || [])[1]), h: Number((m[1].match(/\/Height (\d+)/) || [])[1]), jpeg: m[1].includes('/DCTDecode'), mask: m[1].includes('/DeviceGray') && !m[1].includes('/SMask') }));
/** Einheitsgrösse wie in src/lib/logo.ts: 900 mm², höchstens 62 × 24 mm */
const unit = (a) => { let h = Math.sqrt(900 / a), w = h * a; if (h > 24) { h = 24; w = h * a; } if (w > 62) { w = 62; h = w / a; } return { w, h }; };
/** Testfoto im Browser zeichnen: glatter Verlauf, oder volles Bildrauschen (= sehr grosse Datei, wie ein detailreiches Handyfoto) */
const photo = (p, w, h, n, noisy = false) => p.evaluate(({ w, h, n, noisy }) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
  if (noisy) {
    const d = g.createImageData(w, h);
    for (let i = 0; i < d.data.length; i += 4) { d.data[i] = Math.random() * 256; d.data[i + 1] = Math.random() * 256; d.data[i + 2] = Math.random() * 256; d.data[i + 3] = 255; }
    g.putImageData(d, 0, 0);
  } else {
    const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, `hsl(${n * 47},55%,58%)`); gr.addColorStop(1, `hsl(${n * 47 + 140},45%,28%)`);
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  }
  g.fillStyle = 'rgba(255,255,255,.85)'; g.font = `bold ${Math.round(h / 7)}px sans-serif`; g.fillText('Foto ' + n, w * 0.12, h * 0.55);
  return c.toDataURL('image/jpeg', noisy ? 0.95 : 0.92).split(',')[1];
}, { w, h, n, noisy }).then((b) => ({ name: `baustelle-${n}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(b, 'base64') }));
async function pick(p, button, files) {
  const fc = p.waitForEvent('filechooser');
  await p.locator('[aria-label="Fotos zum Rapport"]').getByRole('button', { name: button }).click();
  await (await fc).setFiles(files);
}

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', locale: 'de-CH' });
  const p = await ctx.newPage(); watch(p);

  // Admin lädt ein Logo hoch (600 × 200, breit)
  await login(p, 'Firmen-Admin');
  await p.goto(URL + '#/einstellungen'); await p.waitForSelector('.settings');
  let fc = p.waitForEvent('filechooser');
  await p.locator('.logoset').getByRole('button', { name: /Logo/ }).click();
  await (await fc).setFiles(path.join(__dirname, 'fixtures', 'logo.png'));
  ok((await toast(p, 'Logo gespeichert')).includes('Logo gespeichert'), 'Logo gespeichert');
  ok(await seen(p.locator('section[aria-label="Firmenlogo"]', { hasText: 'Auf allen PDFs gleich gross' })), 'Einstellungen: Hinweis «Auf allen PDFs gleich gross»');
  ok(await p.locator('.lowres').count() === 0, 'Gutes Logo: kein Hinweis auf geringe Auflösung');
  // Kleines Logo (180 × 60): Hinweis auf geringe Auflösung
  const tiny = await p.evaluate(() => { const c = document.createElement('canvas'); c.width = 180; c.height = 60; const g = c.getContext('2d'); g.fillStyle = '#2563EB'; g.fillRect(4, 4, 172, 52); g.fillStyle = '#fff'; g.font = 'bold 30px sans-serif'; g.fillText('KLEIN', 30, 42); return c.toDataURL('image/png').split(',')[1]; });
  fc = p.waitForEvent('filechooser');
  await p.locator('.logoset').getByRole('button', { name: /Logo/ }).click();
  await (await fc).setFiles({ name: 'klein.png', mimeType: 'image/png', buffer: Buffer.from(tiny, 'base64') });
  await toast(p, 'Logo gespeichert');
  ok(await seen(p.locator('.lowres', { hasText: 'wirkt im PDF eher unscharf' })), 'Kleines Logo: Hinweis «wirkt im PDF eher unscharf» mit Pixelgrösse');
  await p.screenshot({ path: S + 'fotos-0-logo-klein.png' });
  // wieder das gute Logo
  fc = p.waitForEvent('filechooser');
  await p.locator('.logoset').getByRole('button', { name: /Logo/ }).click();
  await (await fc).setFiles(path.join(__dirname, 'fixtures', 'logo.png'));
  await toast(p, 'Logo gespeichert');
  ok(await p.waitForFunction(() => !document.querySelector('.lowres'), null, { timeout: 8000 }).then(() => true, () => false), 'Gutes Logo: Hinweis verschwindet');
  // Grosses Bild (1600 × 1000) mit winzigem Logo in der Mitte: zählt wird das Logo ohne Rand
  const margin = await p.evaluate(() => { const c = document.createElement('canvas'); c.width = 1600; c.height = 1000; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 1600, 1000); g.fillStyle = '#12294A'; g.fillRect(650, 460, 300, 80); return c.toDataURL('image/png').split(',')[1]; });
  fc = p.waitForEvent('filechooser');
  await p.locator('.logoset').getByRole('button', { name: /Logo/ }).click();
  await (await fc).setFiles({ name: 'rand.png', mimeType: 'image/png', buffer: Buffer.from(margin, 'base64') });
  await toast(p, 'Logo gespeichert');
  const lowTxt = await p.locator('.lowres').innerText({ timeout: 10000 }).catch(() => '');
  ok(/ohne Rand nur 3\d\d × (8|9)\d Pixel/.test(lowTxt), 'Grosses Bild mit kleinem Logo: Hinweis nennt die Grösse ohne Rand (' + (lowTxt.match(/\d+ × \d+/) || ['–'])[0] + ')');
  fc = p.waitForEvent('filechooser');
  await p.locator('.logoset').getByRole('button', { name: /Logo/ }).click();
  await (await fc).setFiles(path.join(__dirname, 'fixtures', 'logo.png'));
  await toast(p, 'Logo gespeichert');
  ok(await p.waitForFunction(() => !document.querySelector('.lowres'), null, { timeout: 8000 }).then(() => true, () => false), 'Wieder gutes Logo ohne Hinweis');

  // Techniker auf dem Handy: Rapport mit Fotos
  const store = await copyStore(p);
  const m = await b.newContext({ ...devices['iPhone 13'], reducedMotion: 'reduce', locale: 'de-CH' });
  const mp = await m.newPage(); watch(mp);
  await mp.goto(URL); await mp.evaluate((s) => { const o = JSON.parse(s); for (const k in o) localStorage.setItem(k, o[k]); }, store);
  await login(mp, 'Techniker', false);
  await mp.locator('a.tile[href$="einsatzplanung"]').click(); await mp.waitForSelector('.myjobs');
  const cards = mp.locator('.mycard').filter({ has: mp.getByRole('button', { name: 'Erledigt' }) });
  ok(await cards.count() >= 2, 'Techniker hat heute mindestens 2 offene Einsätze');
  await cards.first().getByRole('button', { name: 'Erledigt' }).click(); await mp.waitForSelector('#rp-w');
  const group = mp.locator('[aria-label="Fotos zum Rapport"]');
  ok(await seen(group), 'Rapport: Bereich «Fotos» sichtbar');
  ok(await group.getByRole('button', { name: 'Foto aufnehmen' }).count() === 1 && await group.getByRole('button', { name: 'Bilder wählen' }).count() === 1, 'Knöpfe «Foto aufnehmen» und «Bilder wählen»');
  ok(await group.locator('input[type=file][capture=environment]').count() === 1 && await group.locator('input[type=file][multiple]').count() === 1, 'Kamera direkt (capture) und Mehrfachauswahl aus der Galerie');

  // Drei Bilder aus der Galerie (zwei grosse Handyfotos, eines hochkant)
  const big = await photo(mp, 4032, 3024, 1), tall = await photo(mp, 1500, 2000, 2), third = await photo(mp, 2400, 1800, 3);
  await pick(mp, 'Bilder wählen', [big, tall, third]);
  ok(await mp.locator('.rpic').nth(2).waitFor({ timeout: 15000 }).then(() => true, () => false), '3 Fotos als Vorschau');
  ok((await group.locator('.flab').innerText()).includes('3 von 12'), 'Zähler «3 von 12»');
  await mp.getByRole('textbox', { name: 'Beschriftung Foto 1' }).fill('Frassspuren beim Eingang');
  await mp.getByRole('textbox', { name: 'Beschriftung Foto 3' }).fill('Köderbox 4 ersetzt');
  // Foto 2 entfernen, dann eines mit der Kamera
  await mp.getByRole('button', { name: 'Foto 2 entfernen' }).click();
  ok(await mp.locator('.rpic').count() === 2, 'Foto entfernt (2 übrig)');
  ok(await mp.getByRole('textbox', { name: 'Beschriftung Foto 2' }).inputValue() === 'Köderbox 4 ersetzt', 'Beschriftung bleibt beim richtigen Foto');
  await pick(mp, 'Foto aufnehmen', [await photo(mp, 3000, 4000, 4)]);
  ok(await mp.locator('.rpic').nth(2).waitFor({ timeout: 15000 }).then(() => true, () => false), 'Kamerafoto angehängt (3)');
  const sizes = await mp.evaluate(() => [...document.querySelectorAll('.rpic img')].map((i) => [i.naturalWidth, i.naturalHeight]));
  ok(sizes.every(([w, h]) => Math.max(w, h) === 1024), 'Fotos auf 1024 Pixel verkleinert (' + sizes.map((s) => s.join('×')).join(', ') + ')');
  const over = await mp.evaluate(() => [...document.querySelectorAll('.modal *')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).map((e) => e.className || e.tagName).slice(0, 5));
  ok(over.length === 0 && await mp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'Handy: Fotos passen in die Bildschirmbreite' + (over.length ? ' (' + over.join(', ') + ')' : ''));
  ok(await mp.getByRole('textbox', { name: 'Beschriftung Foto 1' }).evaluate((e) => parseFloat(getComputedStyle(e).fontSize)) >= 16, 'Beschriftung mit 16px Schrift (das iPhone zoomt beim Antippen nicht hinein)');
  await group.scrollIntoViewIfNeeded();
  await mp.screenshot({ path: S + 'fotos-1-handy.png' });
  // Aus Versehen «Abbrechen» oder Escape: Nachfrage, Fotos bleiben
  await mp.locator('.modal footer').getByRole('button', { name: 'Abbrechen' }).click();
  const ask = mp.getByRole('dialog', { name: 'Bitte bestätigen' });
  ok(await seen(ask) && (await ask.innerText()).includes('Die 3 Fotos und die Eingaben gehen verloren'), '«Abbrechen» mit Fotos: Nachfrage «Die 3 Fotos und die Eingaben gehen verloren»');
  await ask.getByRole('button', { name: 'Abbrechen' }).click();
  ok(await ask.count() === 0 && await mp.locator('.rpic').count() === 3, 'Nachfrage abgebrochen: Rapport bleibt offen, 3 Fotos noch da');
  await mp.keyboard.press('Escape');
  ok(await seen(ask), 'Escape mit Fotos: ebenfalls Nachfrage');
  await mp.keyboard.press('Escape');
  ok(await ask.count() === 0 && await mp.locator('.rpic').count() === 3, 'Escape schliesst nur die Nachfrage, Fotos bleiben');
  await mp.fill('#rp-w', 'Köderboxen kontrolliert, Box 4 ersetzt, Eingang abgedichtet.');
  { const sw = mp.getByRole('radio', { name: 'Stundensatz' }); if (await sw.count()) await sw.click(); } // Abrechnung nach Aufwand (Standard ist Pauschalbetrag)
  await mp.getByRole('button', { name: 'Abschliessen und Rapport ablegen' }).click();
  ok((await toast(mp, 'Fotos')).includes('Rapport mit 3 Fotos beim Kunden unter «Dokumente» abgelegt'), 'Toast: «Rapport mit 3 Fotos … abgelegt»');
  await mp.waitForSelector('.modal', { state: 'detached', timeout: 15000 });

  const d = await db(mp);
  const rap = d.data.customer_documents.filter((x) => x.kind === 'rapport').sort((a, c) => c.created_at.localeCompare(a.created_at))[0];
  const buf = rap && d.files[rap.file_path] ? Buffer.from(d.files[rap.file_path].split(',')[1], 'base64') : null;
  ok(!!buf, 'Rapport-PDF beim Kunden abgelegt');
  if (buf) {
    fs.writeFileSync(S + 'rapport-mit-fotos.pdf', buf);
    const txt = pdfText(buf), imgs = images(buf), pics = imgs.filter((i) => i.jpeg);
    ok(txt.includes('(FOTOS \\(3\\)) Tj'), 'PDF: Abschnitt «FOTOS (3)»');
    ok(txt.includes('(1. Frassspuren beim Eingang)') && txt.includes('(2. K\xf6derbox 4 ersetzt)') && txt.includes('(Foto 3)'), 'PDF: Beschriftungen und Nummern unter den Fotos');
    ok(pics.length === 3 && pics.every((i) => Math.max(i.w, i.h) === 1024), `PDF: 3 Fotos als JPEG (${pics.map((i) => i.w + '×' + i.h).join(', ')})`);
    ok(buf.length < 2.4e6, `PDF klein genug (${Math.round(buf.length / 1024)} KB)`);
    const logo = imgs.find((i) => !i.jpeg && !i.mask);
    ok(!!logo && logo.w >= 1000, 'Logo im PDF in hoher Auflösung (' + (logo ? logo.w + '×' + logo.h : '–') + ' Pixel)');
    const box = drawn(buf)[0], want = logo ? unit(logo.w / logo.h) : { w: 0, h: 0 };
    ok(!!box && Math.abs(box.w - want.w) < 0.6 && Math.abs(box.h - want.h) < 0.6, `Logo in Einheitsgrösse: ${box ? box.w.toFixed(1) + ' × ' + box.h.toFixed(1) : '–'} mm (soll ${want.w.toFixed(1)} × ${want.h.toFixed(1)})`);
    ok(!!box && box.w <= 62.1 && box.h <= 24.1, 'Logo nicht mehr zu gross (höchstens 62 × 24 mm)');
    const shots = drawn(buf).slice(1);
    ok(shots.length === 3 && shots.every((s) => s.w <= 84.1 && s.h <= 66.1), 'Fotos im Raster: höchstens 84 × 66 mm');
  }

  // Zweiter Einsatz: ohne Eingaben schliesst «Abbrechen» sofort
  await mp.locator('.mycard').filter({ has: mp.getByRole('button', { name: 'Erledigt' }) }).first().getByRole('button', { name: 'Erledigt' }).click(); await mp.waitForSelector('#rp-w');
  await mp.locator('.modal footer').getByRole('button', { name: 'Abbrechen' }).click();
  ok(await mp.waitForSelector('.modal', { state: 'detached', timeout: 5000 }).then(() => true, () => false), 'Ohne Eingaben: «Abbrechen» schliesst ohne Nachfrage');
  // 14 grosse Fotos → nur 12 werden übernommen, das PDF wird automatisch verkleinert
  await mp.locator('.mycard').filter({ has: mp.getByRole('button', { name: 'Erledigt' }) }).first().getByRole('button', { name: 'Erledigt' }).click(); await mp.waitForSelector('#rp-w');
  // jedes Foto anders (gleiche Bilder legt das PDF nur einmal ab)
  const many = [];
  for (let i = 0; i < 14; i++) many.push({ ...(await photo(mp, 1024, 768, 10 + i, true)), name: `serie-${i + 1}.jpg` });
  await pick(mp, 'Bilder wählen', many);
  ok(await seen(mp.locator('.modal .err, .modal [role=alert]', { hasText: 'Höchstens 12 Fotos pro Rapport. 2 Fotos wurden nicht übernommen.' }), 20000), 'Mehr als 12: Meldung «Höchstens 12 Fotos … 2 Fotos wurden nicht übernommen»');
  ok(await mp.locator('.rpic').nth(11).waitFor({ timeout: 30000 }).then(() => true, () => false) && await mp.locator('.rpic').count() === 12, 'Genau 12 Fotos übernommen');
  ok(await group.getByRole('button', { name: 'Bilder wählen' }).count() === 0, 'Bei 12 Fotos keine weiteren Knöpfe');
  await mp.fill('#rp-w', 'Grosse Fotoserie.');
  { const sw = mp.getByRole('radio', { name: 'Stundensatz' }); if (await sw.count()) await sw.click(); } // Abrechnung nach Aufwand (Standard ist Pauschalbetrag)
  await mp.getByRole('button', { name: 'Abschliessen und Rapport ablegen' }).click();
  const t12 = await toast(mp, 'Rapport mit 12 Fotos', 60000);
  ok(t12.includes('Rapport mit 12 Fotos beim Kunden'), 'Rapport mit 12 Fotos trotzdem abgelegt (Demo-Grenze 2.5 MB)' + (t12.includes('12 Fotos') ? '' : ' – Meldung: ' + t12));
  await mp.waitForSelector('.modal', { state: 'detached', timeout: 15000 });
  const d2 = await db(mp);
  const rap2 = d2.data.customer_documents.filter((x) => x.kind === 'rapport').sort((a, c) => c.created_at.localeCompare(a.created_at))[0];
  const buf2 = rap2 && d2.files[rap2.file_path] ? Buffer.from(d2.files[rap2.file_path].split(',')[1], 'base64') : null;
  const pics2 = buf2 ? images(buf2).filter((i) => i.jpeg) : [];
  ok(!!buf2 && buf2.length <= 2.4e6 && pics2.length === 12 && pics2.every((i) => Math.max(i.w, i.h) < 1024),
    `Zu grosser Rapport (12 × ~400 KB): Fotos automatisch verkleinert, PDF ${buf2 ? Math.round(buf2.length / 1024) : 0} KB, Fotos ${pics2[0] ? pics2[0].w + '×' + pics2[0].h : '–'}`);
  await m.close();

  // Auftrag ohne Kunde: kein Fotobereich, klarer Hinweis
  const store2 = await copyStore(p);
  const k = await b.newContext({ viewport: { width: 1280, height: 860 }, reducedMotion: 'reduce', locale: 'de-CH' });
  const kp = await k.newPage(); watch(kp);
  await kp.goto(URL); await kp.evaluate((s) => { const o = JSON.parse(s); for (const x in o) localStorage.setItem(x, o[x]); }, store2);
  await login(kp, 'Firmen-Admin', false);
  await kp.goto(URL + '#/m/einsatzplanung'); await kp.waitForSelector('.board');
  await kp.getByRole('button', { name: /Neuer Auftrag/ }).click();
  await kp.fill('#j-t', 'Claude Lagerkontrolle intern');
  await kp.selectOption('#j-a', { index: 1 });
  await kp.getByRole('button', { name: 'Auftrag erfassen' }).click();
  await kp.waitForSelector('.modal', { state: 'detached' }); await kp.waitForTimeout(300);
  const jid = (await db(kp)).data.jobs.find((j) => j.title === 'Claude Lagerkontrolle intern')?.id;
  await kp.goto(URL + '#/m/einsatzplanung/auftrag/' + jid);
  const done = kp.getByRole('button', { name: 'Erledigt melden' });
  if (await seen(done, 5000)) {
    await done.click(); await kp.waitForSelector('#rp-w');
    ok(await kp.locator('[aria-label="Fotos zum Rapport"]').count() === 0, 'Ohne Kunde: kein Fotobereich');
    ok(await seen(kp.locator('.modal .warn', { hasText: 'ohne PDF und Fotos' })), 'Ohne Kunde: Hinweis «ohne PDF und Fotos»');
    // Text eingegeben, dann neben den Dialog geklickt: Nachfrage, «Verwerfen» schliesst, Auftrag bleibt offen
    await kp.fill('#rp-f', 'Nur ein Test');
    await kp.mouse.click(5, 5);
    const ask2 = kp.getByRole('dialog', { name: 'Bitte bestätigen' });
    ok(await seen(ask2) && (await ask2.innerText()).includes('Die Eingaben gehen verloren'), 'Klick neben den Dialog mit Text: Nachfrage «Die Eingaben gehen verloren»');
    await ask2.getByRole('button', { name: 'Verwerfen' }).click();
    ok(await kp.waitForSelector('.modal', { state: 'detached', timeout: 5000 }).then(() => true, () => false), '«Verwerfen» schliesst den Rapport');
    ok((await db(kp)).data.jobs.find((j) => j.id === jid)?.status !== 'erledigt', 'Verworfen: Auftrag bleibt offen');
  } else ok(false, 'Auftrag ohne Kunde: Rapport-Knopf gefunden');
  await k.close();

  await b.close(); srv.close();
  console.log(errors.length ? '\n' + errors.join('\n') : '\nAlles ok');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
