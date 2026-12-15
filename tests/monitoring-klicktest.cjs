// Klicktest Monitoringplan: Beschriftung frei ziehen (auch neben den Plan, Punkt bleibt), eigene Artikel,
// mehrere Fotos pro Falle mit Datum (Verlauf), PDF für den Kunden. Läuft gegen die Demo (ohne Server).
// Start: npm run build:demo && node tests/monitoring-klicktest.cjs
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4993);
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const watch = (p) => { p.on('console', (m) => { if (m.type() === 'error' && !/fonts\.g/.test(m.text())) errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const KEY = 'trick2-demo-v22';
const db = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const item = async (p, code) => (await db(p)).data.plan_items.find((i) => i.code === code && i.plan_id === PLAN);
let PLAN = '';

async function login(p, label, reset = true) {
  await p.goto('http://localhost:4993/index.html');
  if (reset) { await p.evaluate(() => localStorage.clear()); await p.reload(); }
  await p.getByRole('button', { name: new RegExp('^' + label) }).click();
  await p.waitForSelector('.tiles');
}
async function loginMail(p, email) {
  await p.goto('http://localhost:4993/index.html');
  await p.fill('#l-e', email); await p.fill('#l-p', 'demo1234');
  await p.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await p.waitForSelector('.tiles');
}
async function openPlan(p) {
  await p.locator('a.tile[href$="monitoring"]').click();
  await p.locator('a.plan', { hasText: 'Bäckerei Frischknecht' }).click();
  await p.waitForSelector('.canvas svg image');
  await p.waitForTimeout(400);
}
const lbl = (p, text) => p.locator('.canvas g.lbl', { hasText: text });
async function drag(p, loc, toX, toY, hold = 0) {
  const b = await loc.boundingBox();
  await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await p.mouse.down();
  for (let k = 1; k <= 12; k++) await p.mouse.move(b.x + b.width / 2 + (toX - b.x - b.width / 2) * k / 12, b.y + b.height / 2 + (toY - b.y - b.height / 2) * k / 12);
  if (hold) await p.waitForTimeout(hold);
  await p.mouse.up();
  await p.waitForTimeout(400);
}
/** Testbild als JPEG (im Browser gezeichnet) */
async function jpeg(p, text, color) {
  const b64 = await p.evaluate(([t, c]) => { const cv = document.createElement('canvas'); cv.width = 1200; cv.height = 900; const g = cv.getContext('2d'); g.fillStyle = c; g.fillRect(0, 0, 1200, 900); g.fillStyle = '#fff'; g.font = 'bold 90px sans-serif'; g.fillText(t, 80, 480); return cv.toDataURL('image/jpeg', 0.9).split(',')[1]; }, [text, color]);
  return { name: text.replace(/\W+/g, '-') + '.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(b64, 'base64') };
}
async function pdfText(buf) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const fonts = path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'standard_fonts') + '/';
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), standardFontDataUrl: fonts }).promise;
  let out = '';
  for (let i = 1; i <= doc.numPages; i++) out += (await (await doc.getPage(i)).getTextContent()).items.map((x) => x.str).join(' ') + '\n';
  return { pages: doc.numPages, text: out };
}

/** Im Menü «Hinzufügen» wählen, was beim nächsten Klick in den Plan kommt */
const pick = async (p, name) => { await p.locator('#mon-add').click(); await p.locator('.addmenu [role=option]', { hasText: name }).first().click(); };
/** Einträge im Menü «Hinzufügen» (Menü danach wieder zu) */
const menuOpts = async (p) => {
  await p.locator('#mon-add').click(); await p.waitForSelector('.addmenu');
  const o = (await p.locator('.addmenu [role=option] .addtx b').allInnerTexts()).map((t) => t.trim());
  await p.keyboard.press('Escape'); await p.waitForTimeout(100);
  return o;
};
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, locale: 'de-CH' });
  const p = await ctx.newPage(); watch(p);
  await login(p, 'Firmen-Admin');
  await openPlan(p);
  PLAN = p.url().split('/').pop();
  await p.screenshot({ path: S + 'mon-1-start.png' });

  // ---------- 1. Beschriftung frei ziehen, Punkt bleibt ----------
  ok((await menuOpts(p)).includes('Insektenmonitor'), 'Eigener Artikel «Insektenmonitor» steht im Menü «Hinzufügen»');
  ok(await seen(lbl(p, 'Insektenmonitor (IM001)')), 'Falle IM001 mit eigenem Artikel ist im Plan');
  await pick(p, 'Köderbox mittel');
  const n0 = (await db(p)).data.plan_items.length;
  const before = await item(p, 'KBM001');
  const cv = await p.locator('.canvas').boundingBox();
  const img = await p.locator('.canvas svg image').boundingBox();
  ok(img.y > cv.y + 4, `Ansicht zeigt Rand um den Plan (Plan beginnt ${Math.round(img.y - cv.y)} px unter dem Rand)`);
  // Mit gewähltem Artikel die Beschriftung nach oben über den Plan hinaus ziehen und am Rand halten (Ansicht wandert mit)
  await drag(p, lbl(p, 'Köderbox mittel (KBM001)'), img.x + img.width * 0.55, cv.y + 12, 500);
  const after = await item(p, 'KBM001');
  ok(after.x === before.x && after.y === before.y, `Punkt bleibt an Ort und Stelle (${after.x}/${after.y})`);
  ok(after.y + after.ly < 0, `Beschriftung liegt oberhalb des Plans (Bildpunkt y ${after.y + after.ly}) und ist gespeichert`);
  ok((await db(p)).data.plan_items.length === n0, 'Beim Ziehen wird keine neue Falle gesetzt, obwohl ein Artikel gewählt ist');
  await p.screenshot({ path: S + 'mon-2-beschriftung-oben.png' });
  // Nach links neben den Plan
  await p.getByRole('button', { name: 'Ganzen Plan zeigen' }).click(); await p.waitForTimeout(300);
  const img2 = await p.locator('.canvas svg image').boundingBox(), cv2 = await p.locator('.canvas').boundingBox();
  await drag(p, lbl(p, 'Köderbox klein (KBK003)'), Math.max(cv2.x + 60, img2.x - 40), img2.y + img2.height * 0.6);
  const k3 = await item(p, 'KBK003');
  ok(k3.x === 80 && k3.y === 450 && k3.x + k3.lx < 0, `Beschriftung KBK003 links neben dem Plan (x ${k3.x + k3.lx}), Punkt fix`);
  // Linie endet am Rechteck
  const line = await p.evaluate(() => { const g = [...document.querySelectorAll('.canvas g.lbl')].find((x) => x.textContent.includes('KBK003')); const l = g.previousElementSibling, r = g.querySelector('rect'); return { x2: +l.getAttribute('x2'), rx: +r.getAttribute('x'), rw: +r.getAttribute('width') }; });
  ok(line.x2 >= line.rx - 0.5 && line.x2 <= line.rx + line.rw + 0.5, 'Verbindungslinie endet am Rechteck der Beschriftung');
  await p.reload(); await p.waitForSelector('.canvas svg image'); await p.waitForTimeout(500);
  const imgR = await p.locator('.canvas svg image').boundingBox(), lb = await lbl(p, 'Köderbox mittel (KBM001)').boundingBox(), cvR = await p.locator('.canvas').boundingBox();
  ok(lb.y + lb.height < imgR.y + 2 && lb.y > cvR.y, 'Nach dem Neuladen: ganze Ansicht zeigt auch die Beschriftung über dem Plan');
  const cut = await p.evaluate(() => { const c = document.querySelector('.canvas').getBoundingClientRect(); return [...document.querySelectorAll('.canvas g.lbl')].filter((g) => { const b = g.getBoundingClientRect(); return b.left < c.left - 1 || b.right > c.right + 1 || b.top < c.top - 1 || b.bottom > c.bottom + 1; }).map((g) => g.textContent); });
  ok(cut.length === 0, `Nach dem Neuladen: keine Beschriftung abgeschnitten, auch seitlich ${cut.length ? '(' + cut.join(', ') + ')' : ''}`);
  await p.screenshot({ path: S + 'mon-3-neu-geladen.png' });

  // ---------- 2. Eigene Artikel ----------
  await p.locator('.etools .tool', { hasText: /^Artikel$/ }).click();
  await p.waitForSelector('.modal .artlist');
  ok(await p.locator('.modal .artrow').count() === 7, 'Artikelverwaltung zeigt 7 Artikel (6 Grundbestand + Insektenmonitor)');
  await p.getByRole('button', { name: 'Neuer Artikel' }).click();
  await p.waitForTimeout(200);
  ok(await p.locator('.modal .err, .modal [role="alert"]').count() === 0, 'Neues Formular startet ohne Fehlermeldung');
  await p.fill('#art-n', 'Fliegenlampe');
  ok((await p.inputValue('#art-p')) === 'FLI', 'Kürzel wird aus dem Namen vorgeschlagen (FLI)');
  await p.fill('#art-p', 'fl');
  ok((await p.inputValue('#art-p')) === 'FL', 'Kürzel in Grossbuchstaben');
  await p.getByRole('radio', { name: 'Stern' }).click();
  await p.locator('.modal .swatches button[aria-label="Farbe #d97706"]').click();
  await p.screenshot({ path: S + 'mon-4-neuer-artikel.png' });
  await p.getByRole('button', { name: 'Artikel anlegen' }).click();
  ok(await seen(p.locator('.toast.on', { hasText: 'Fliegenlampe' })), 'Artikel «Fliegenlampe» angelegt');
  await p.getByRole('button', { name: 'Neuer Artikel' }).click();
  await p.fill('#art-n', 'Testbox'); await p.fill('#art-p', 'KBM');
  await p.getByRole('button', { name: 'Artikel anlegen' }).click();
  ok(await seen(p.locator('.modal .err, .modal [role="alert"]', { hasText: 'KBM ist schon vergeben' })), 'Doppeltes Kürzel: verständliche Meldung');
  await p.locator('.modal footer').getByRole('button', { name: 'Abbrechen' }).click();
  await p.locator('.artrow', { hasText: 'Insektenmonitor' }).getByRole('button', { name: /löschen/i }).click();
  await p.locator('.modal').last().getByRole('button', { name: 'Löschen' }).click();
  ok(await seen(p.locator('.toast.on', { hasText: 'Blenden Sie ihn stattdessen aus' })), 'Benutzter Artikel lässt sich nicht löschen, Hinweis auf Ausblenden');
  await p.locator('.artrow', { hasText: 'Insektenmonitor' }).getByRole('button', { name: 'Ausblenden' }).click();
  ok(await seen(p.locator('.artrow.off', { hasText: 'Insektenmonitor' })), 'Insektenmonitor ausgeblendet');
  await p.locator('.modal footer').getByRole('button', { name: 'Schliessen' }).click();
  await p.waitForTimeout(300);
  ok(!(await menuOpts(p)).includes('Insektenmonitor') && await lbl(p, 'Insektenmonitor (IM001)').count() === 1, 'Ausgeblendet: nicht mehr im Menü «Hinzufügen», bestehende Falle bleibt');
  await pick(p, 'Fliegenlampe');
  const img3 = await p.locator('.canvas svg image').boundingBox();
  await p.mouse.click(img3.x + img3.width * 0.3, img3.y + img3.height * 0.45);
  ok(await seen(lbl(p, 'Fliegenlampe (FL001)')), 'Fliegenlampe gesetzt: Nummer FL001');
  await p.mouse.click(img3.x + img3.width * 0.38, img3.y + img3.height * 0.45);
  ok(await seen(lbl(p, 'Fliegenlampe (FL002)')), 'Zweite Fliegenlampe: FL002');
  ok(await p.locator('.canvas polygon[fill="#d97706"]').count() >= 2, 'Fliegenlampe als Stern in der gewählten Farbe');

  // ---------- 3. Fotos pro Falle mit Datum ----------
  await p.locator('.etools .tool', { hasText: 'Auswählen' }).click();
  await lbl(p, 'Köderbox mittel (KBM001)').click();
  ok(await seen(p.locator('.epanel .photos', { hasText: 'Fotos (3)' })), 'KBM001: 3 Fotos vorhanden');
  ok(await p.locator('.epanel .phgroup').count() === 2, 'Fotos nach Datum gruppiert (2 Kontrollen)');
  // 10 Tage zurück: nie der Montag dieser Woche und nie der Tag der Beispielfotos (sonst landen die Fotos in deren Gruppe)
  const yesterday = await p.evaluate(() => { const d = new Date(); d.setDate(d.getDate() - 10); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  await p.fill('#ph-d', yesterday);
  await p.locator('.epanel .phadd input[type=file]').setInputFiles([await jpeg(p, 'Foto A', '#2f5d8a'), await jpeg(p, 'Foto B', '#7a4a2a')]);
  ok(await seen(p.locator('.toast.on', { hasText: '2 Fotos vom' }), 15000), 'Zwei Fotos auf einmal hochgeladen');
  ok(await seen(p.locator('.epanel .photos', { hasText: 'Fotos (5)' })), 'Jetzt 5 Fotos');
  ok(await p.locator('.epanel .phgroup').count() === 3, 'Neue Gruppe für das gewählte Datum (3 Kontrollen im Verlauf)');
  const dstr = yesterday.split('-').reverse().join('.');
  const firstDate = await p.locator('.epanel .phdate').first().innerText();
  ok(firstDate.startsWith(dstr) || (await p.locator('.epanel .phdate').allInnerTexts()).some((t) => t.startsWith(dstr + ' · 2 Fotos')), `Gruppe «${dstr} · 2 Fotos» im Verlauf`);
  const ph = (await db(p)).data.plan_item_photos.filter((x) => x.item_id === after.id);
  ok(ph.length === 5 && ph.filter((x) => x.taken_on === yesterday).length === 2 && ph.every((x) => x.plan_id === PLAN), 'Gespeichert mit Datum und Plan');
  await p.screenshot({ path: S + 'mon-5-fotos.png' });
  await p.locator('.epanel .phthumb').first().click();
  ok(await seen(p.locator('.modal h2', { hasText: 'KBM001 · Foto 1 von 5' })), 'Foto öffnet gross (Foto 1 von 5)');
  ok(await seen(p.locator('.modal .phview img')), 'Bild wird angezeigt');
  await p.getByRole('button', { name: 'Nächstes Foto' }).click();
  ok(await seen(p.locator('.modal h2', { hasText: 'Foto 2 von 5' })), 'Blättern zum nächsten Foto');
  await p.fill('#pv-n', 'Köder neu'); await p.locator('#pv-d').focus(); await p.waitForTimeout(300);
  ok((await db(p)).data.plan_item_photos.some((x) => x.note === 'Köder neu'), 'Bemerkung zum Foto gespeichert');
  await p.screenshot({ path: S + 'mon-6-foto-gross.png' });
  await p.locator('.modal footer').getByRole('button', { name: 'Schliessen' }).click();
  await p.locator('.itemtable summary').click();
  ok((await p.locator('.itemtable tr', { hasText: 'KBM001' }).locator('td[data-l="Fotos"]').innerText()) === '5', 'Liste aller Fallen: Spalte «Fotos» zeigt 5');

  // ---------- 4. PDF für den Kunden ----------
  await p.locator('.top').getByRole('button', { name: 'PDF' }).click();
  await p.waitForSelector('.modal', { hasText: 'Plan als PDF' });
  ok(await p.getByLabel('Im Kundendossier ablegen (unter «Dokumente»)').isChecked(), 'Ablage im Kundendossier ist vorgewählt');
  await p.getByRole('button', { name: 'PDF erstellen' }).click();
  ok(await seen(p.locator('.modal', { hasText: 'Das PDF ist bereit' }), 30000), 'PDF erstellt');
  const href = await p.locator('.modal a[download]').getAttribute('href');
  const b64 = await p.evaluate(async (u) => { const buf = await (await fetch(u)).arrayBuffer(); let s = ''; new Uint8Array(buf).forEach((c) => { s += String.fromCharCode(c); }); return btoa(s); }, href);
  const buf = Buffer.from(b64, 'base64');
  fs.writeFileSync(S + 'mon-plan.pdf', buf);
  const pdf = await pdfText(buf);
  ok(pdf.pages >= 3, `PDF hat ${pdf.pages} Seiten (Plan, Liste, Fotos)`);
  for (const t of ['Monitoringplan', 'Köderbox mittel (KBM001)', 'Fliegenlampe (FL001)', 'Insektenmonitor (IM001)', 'LEGENDE', 'Fallen im Plan', 'Fotos der letzten Kontrolle', 'Bäckerei Frischknecht']) ok(pdf.text.includes(t), `PDF enthält «${t}»`);
  const docs = (await db(p)).data.customer_documents.filter((d) => String(d.title).startsWith('Monitoringplan Bäckerei'));
  ok(docs.length === 1 && docs[0].file_name.endsWith('.pdf'), 'PDF liegt im Kundendossier');
  await p.screenshot({ path: S + 'mon-7-pdf.png' });
  await p.locator('.modal footer').getByRole('button', { name: 'Schliessen' }).click();

  // ---------- 5. Falle entfernen: Fotos verschwinden mit ----------
  await p.locator('.itemtable tr', { hasText: 'KBK001' }).click();
  await p.fill('#ph-d', yesterday);
  await p.locator('.epanel .phadd input[type=file]').setInputFiles([await jpeg(p, 'Foto C', '#335533')]);
  ok(await seen(p.locator('.toast.on', { hasText: 'Foto vom' }), 15000), 'Foto bei KBK001 hochgeladen');
  const fpath = (await db(p)).data.plan_item_photos.find((x) => x.taken_on === yesterday && (x.file_path || '').includes('KBK001')).file_path;
  await p.locator('.epanel').getByRole('button', { name: 'Entfernen' }).click();
  ok(await seen(p.locator('.modal', { hasText: 'Das Foto dieser Falle wird ebenfalls gelöscht' })), 'Rückfrage nennt das Foto (Einzahl)');
  await p.locator('.modal').last().getByRole('button', { name: 'Entfernen' }).click();
  await p.waitForTimeout(500);
  const st = await db(p);
  ok(!st.data.plan_items.some((i) => i.code === 'KBK001' && i.plan_id === PLAN) && !st.data.plan_item_photos.some((x) => x.file_path === fpath) && !st.files[fpath], 'Falle, Fotoeintrag und Fotodatei sind weg');

  // ---------- 6. Nur lesen (Daniel): Fotos sehen, nichts ändern ----------
  const ctx2 = await b.newContext({ viewport: { width: 1280, height: 860 }, locale: 'de-CH', storageState: await ctx.storageState() });
  const r = await ctx2.newPage(); watch(r);
  await r.goto('http://localhost:4993/index.html');
  await r.evaluate(() => { const d = JSON.parse(localStorage.getItem('trick2-demo-v22')); d.session = null; localStorage.setItem('trick2-demo-v22', JSON.stringify(d)); });
  await loginMail(r, 'daniel.steiner@muster-sb.ch');
  await openPlan(r);
  ok(await r.locator('#mon-add').count() === 0 && await r.locator('.etools .tool', { hasText: /^Artikel$/ }).count() === 0, 'Daniel (nur lesen): kein Menü «Hinzufügen», keine Artikel-Werkzeuge');
  const kb = await (async () => { const d = await db(r); return d.data.plan_items.find((i) => i.code === 'KBM001' && i.plan_id === PLAN); })();
  await drag(r, lbl(r, 'Köderbox mittel (KBM001)'), 300, 300);
  const kb2 = (await db(r)).data.plan_items.find((i) => i.id === kb.id);
  ok(kb2.lx === kb.lx && kb2.ly === kb.ly, 'Daniel verschiebt keine Beschriftung');
  await lbl(r, 'Köderbox mittel (KBM001)').click();
  ok(await seen(r.locator('.epanel .photos', { hasText: 'Fotos (5)' })) && await r.locator('.epanel .phadd').count() === 0, 'Daniel sieht alle 5 Fotos, kann aber keine hinzufügen');
  await r.locator('.epanel .phthumb').first().click();
  ok(await seen(r.locator('.modal .phview img')) && await r.locator('.modal footer').getByRole('button', { name: 'Löschen' }).count() === 0, 'Daniel öffnet Fotos gross, ohne «Löschen»');
  await ctx2.close();

  // ---------- 7. Handy: Beschriftung mit dem Finger ziehen ----------
  const m = await b.newContext({ ...devices['iPhone 13'], locale: 'de-CH' });
  const q = await m.newPage(); watch(q);
  await login(q, 'Firmen-Admin');
  await openPlan(q);
  await q.screenshot({ path: S + 'mon-8-handy.png' });
  const qi = await q.locator('.canvas svg image').boundingBox(), qc = await q.locator('.canvas').boundingBox();
  ok(qi.width >= qc.width * 0.84 && qi.x >= qc.x - 1 && qi.x + qi.width <= qc.x + qc.width + 1, `Handy: Plan bleibt trotz Beschriftungen neben dem Plan gross und ganz im Bild (${Math.round(qi.width)} von ${Math.round(qc.width)} px)`);
  const c = await q.locator('.canvas').boundingBox(), lt = await lbl(q, 'Tunnelfalle (TF001)').boundingBox();
  const k0 = (await db(q)).data.plan_items.find((i) => i.code === 'TF001' && i.plan_id === PLAN);
  let x = lt.x + Math.min(40, lt.width / 4), y = lt.y + lt.height / 2;
  ok(await q.evaluate(([px, py]) => (document.elementFromPoint(px, py)?.closest('g.lbl')?.textContent ?? '').includes('TF001'), [x, y]), 'Handy: Finger trifft die Beschriftung TF001');
  const cdp = await m.newCDPSession(q);
  const tp = (type, px, py) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: px, y: py, id: 1 }] });
  await tp('touchStart', x, y);
  for (let k = 0; k < 14; k++) { y += (c.y + c.height - 8 - y) / 4; await tp('touchMove', x, y); await q.waitForTimeout(16); }
  await q.waitForTimeout(600); await tp('touchEnd', x, y); await q.waitForTimeout(500);
  const k1 = (await db(q)).data.plan_items.find((i) => i.id === k0.id);
  ok(k1.x === k0.x && k1.y === k0.y && k1.y + k1.ly > 800, `Handy: Beschriftung mit dem Finger unter den Plan gezogen (y ${k1.y + k1.ly}), Punkt fix`);
  await q.screenshot({ path: S + 'mon-9-handy-gezogen.png' });
  await m.close();

  await b.close(); srv.close();
  console.log(errors.length ? '\n' + errors.join('\n') : '\nAlles ok');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
