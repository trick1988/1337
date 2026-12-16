// Klicktest Artikel im Monitoringplan (0032_artikel_eigene.sql): Neue Firmen starten ohne vorgegebene Artikel
// (keine Köderboxen, Tunnelfallen oder T-Rex), jede Firma legt ihre eigenen an. Die Demo-Schädlingsbekämpfung behält ihre Artikel.
// Läuft gegen die Demo (ohne Server).
// Start: npm run build:demo && node tests/artikel-klicktest.cjs   (Screenshots: SHOTS=<ordner>; anderer Build: DEMO_DIR=<ordner>)
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = process.env.DEMO_DIR || path.join(__dirname, '..', 'dist-demo');
const PORT = 4979;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(PORT);
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
const URL = `http://localhost:${PORT}/index.html`;
const KEY = 'trick2-demo-v30';
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const db = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const patchDb = (p, fn) => p.evaluate(([k, src]) => { const d = JSON.parse(localStorage.getItem(k)); new Function('d', src)(d); localStorage.setItem(k, JSON.stringify(d)); }, [KEY, fn]);
const DEFAULTS = /Köderbox|Tunnelfalle|T-Rex/;
/** Werkzeugleiste und Einträge im Menü «Hinzufügen» (Artikel, Fahrzeuge, Maschinen) */
const tools = async (p) => {
  const bar = (await p.locator('.etools .tool').allInnerTexts()).map((t) => t.trim());
  if (!(await p.locator('#mon-add').count())) return bar;
  await p.locator('#mon-add').click(); await p.waitForSelector('.addmenu');
  const opts = (await p.locator('.addmenu [role=option] .addtx b').allInnerTexts()).map((t) => t.trim());
  await p.keyboard.press('Escape'); await p.waitForTimeout(100);
  return [...bar, ...opts];
};
/** Im Menü «Hinzufügen» wählen, was beim nächsten Klick in den Plan kommt */
const pick = async (p, name) => { await p.locator('#mon-add').click(); await p.locator('.addmenu [role=option]', { hasText: name }).first().click(); };

async function png(p, text) {
  const b64 = await p.evaluate((t) => { const cv = document.createElement('canvas'); cv.width = 1200; cv.height = 800; const g = cv.getContext('2d'); g.fillStyle = '#dfe7f1'; g.fillRect(0, 0, 1200, 800); g.strokeStyle = '#12294A'; g.lineWidth = 8; g.strokeRect(60, 60, 1080, 680); g.fillStyle = '#12294A'; g.font = 'bold 60px sans-serif'; g.fillText(t, 120, 420); return cv.toDataURL('image/png').split(',')[1]; }, text);
  return { name: text.replace(/\W+/g, '-') + '.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') };
}

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 950 }, locale: 'de-CH', reducedMotion: 'reduce' });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/fonts\.g/.test(m.text())) errors.push('console: ' + m.text()); });
  try {
    // ---------- 1. Demo-Daten: nur die Schädlingsbekämpfung hat Artikel ----------
    await p.goto(URL); await p.evaluate(() => localStorage.clear()); await p.reload();
    await p.getByRole('button', { name: /^Superadmin/ }).click(); await p.waitForSelector('.kpi, .t');
    let d = await db(p);
    const artsOf = (dd, c) => (dd.data.plan_articles ?? []).filter((a) => a.company_id === c);
    ok(artsOf(d, 'c1').some((a) => a.name === 'Köderbox klein') && artsOf(d, 'c1').some((a) => a.name === 'Insektenmonitor'), 'Demo-Schädlingsbekämpfung behält ihre eigenen Artikel (Köderbox klein, Insektenmonitor)');
    ok(['c2', 'c3', 'c4', 'c5', 'c6'].every((c) => artsOf(d, c).length === 0), 'Wachdienst, Gemeinde, Werkhof, Facility und Kammerjäger haben keine vorgegebenen Artikel');

    // ---------- 2. Superadmin legt eine neue Firma an: keine Artikel ----------
    await p.getByRole('button', { name: 'Unternehmen' }).click();
    const dlg = p.getByRole('dialog', { name: 'Neues Unternehmen' });
    await dlg.waitFor();
    await dlg.locator('#c-n').fill('Claude-Test Wachdienst AG');
    await dlg.locator('#c-l').fill('3');
    await dlg.locator('#c-an').fill('Wanda Wache');
    await dlg.locator('#c-ae').fill('claude-test-wache@example.ch');
    await dlg.locator('#c-ap').fill('WacheTest2026!');
    await dlg.getByRole('radio', { name: /Schädlingsbekämpfung/ }).check(); // mit Monitoring, trotzdem ohne Artikel
    await p.getByRole('button', { name: 'Anlegen', exact: true }).click();
    await dlg.waitFor({ state: 'detached' });
    d = await db(p);
    const co = d.companies.find((c) => c.name === 'Claude-Test Wachdienst AG');
    ok(!!co, 'Neue Firma ist angelegt');
    ok(co && artsOf(d, co.id).length === 0, 'Neue Firma startet ohne Artikel (keine Köderboxen)');

    // ---------- 3. Admin der neuen Firma: Plan hochladen, keine vorgegebenen Artikel ----------
    await patchDb(p, 'd.session = null'); await p.reload();
    await p.fill('#l-e', 'claude-test-wache@example.ch'); await p.fill('#l-p', 'WacheTest2026!');
    await p.getByRole('button', { name: 'Anmelden', exact: true }).click();
    await p.waitForSelector('.tiles');
    await p.goto(URL + '#/m/monitoring');
    await p.getByRole('button', { name: /Plan hochladen/ }).click();
    const fc = p.waitForEvent('filechooser'); await p.getByRole('button', { name: 'Datei wählen' }).click();
    (await fc).setFiles(await png(p, 'Areal Nord'));
    await p.waitForSelector('.drop img', { timeout: 15000 });
    await p.fill('#pl-n', 'Areal Nord');
    await p.locator('#plan').evaluate((f) => f.requestSubmit());
    await p.waitForSelector('.canvas svg image', { timeout: 10000 });
    await p.waitForTimeout(400);
    let t = await tools(p);
    ok(!t.some((x) => DEFAULTS.test(x)), 'Werkzeugleiste ohne Köderbox, Tunnelfalle oder T-Rex (' + t.join(', ') + ')');
    ok(t.includes('Artikel anlegen') && t.includes('Auswählen') && t.includes('Fläche zeichnen'), 'Werkzeugleiste: Auswählen, «Artikel anlegen», Fläche zeichnen');
    ok(await seen(p.locator('#art-start', { hasText: 'Ihre Firma hat noch keine Artikel' })), 'Übersicht: «Ihre Firma hat noch keine Artikel» mit Knopf');
    await p.screenshot({ path: S + 'a1-neue-firma-ohne-artikel.png' });

    // ---------- 4. Ersten eigenen Artikel anlegen ----------
    await p.locator('#art-start').getByRole('button', { name: 'Artikel anlegen' }).click();
    ok(await seen(p.locator('.modal #art-leer', { hasText: 'Noch keine Artikel angelegt.' })), 'Artikel-Dialog: «Noch keine Artikel angelegt.»');
    ok(!DEFAULTS.test(await p.locator('.modal .artlist').innerText()), 'Artikel-Dialog: keine vorgegebenen Artikel in der Liste');
    await p.screenshot({ path: S + 'a2-artikel-leer.png' });
    await p.locator('.modal footer').getByRole('button', { name: 'Neuer Artikel' }).click();
    await p.fill('#art-n', 'Kontrollpunkt');
    ok(await p.locator('#art-p').inputValue() === 'KON', 'Kürzel-Vorschlag KON');
    await p.fill('#art-p', 'KP');
    await p.locator('.modal footer').getByRole('button', { name: 'Artikel anlegen' }).click();
    ok(await seen(p.locator('.toast.on', { hasText: '«Kontrollpunkt» angelegt' })), 'Meldung «Kontrollpunkt» angelegt');
    ok(await seen(p.locator('.artrow', { hasText: 'Kontrollpunkt' })), 'Kontrollpunkt steht in der Liste');
    ok(await p.locator('.modal #art-leer').count() === 0, 'Hinweis «Noch keine Artikel» ist weg');
    await p.locator('.modal footer').getByRole('button', { name: 'Schliessen' }).click();
    await p.waitForTimeout(300);
    t = await tools(p);
    ok(t.includes('Kontrollpunkt') && t.includes('Artikel') && !t.includes('Artikel anlegen'), 'Menü «Hinzufügen»: Kontrollpunkt, Werkzeugleiste: «Artikel»');
    ok(await p.locator('#art-start').count() === 0, 'Hinweis in der Übersicht ist weg');

    // ---------- 5. Artikel im Plan setzen: Nummer KP001 ----------
    await pick(p, 'Kontrollpunkt');
    const box = await p.locator('.canvas svg image').boundingBox();
    await p.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.5);
    ok(await seen(p.locator('.epanel h2', { hasText: 'KP001' })), 'Kontrollpunkt im Plan gesetzt: KP001');
    await p.waitForTimeout(600);
    d = await db(p);
    const art = artsOf(d, co.id).find((a) => a.name === 'Kontrollpunkt');
    ok(!!art && d.data.plan_items.some((i) => i.company_id === co.id && i.article === art.key && i.code === 'KP001'), 'Falle mit dem eigenen Artikel gespeichert');
    await p.screenshot({ path: S + 'a3-eigener-artikel.png' });

    // ---------- 6. Einziger Artikel ausgeblendet: Hinweis «ausgeblendet» ----------
    await p.locator('.etools .tool', { hasText: /^Auswählen$/ }).click();
    await p.keyboard.press('Escape');
    await p.locator('.etools .tool', { hasText: /^Artikel$/ }).click();
    await p.locator('.artrow', { hasText: 'Kontrollpunkt' }).getByRole('button', { name: 'Ausblenden' }).click();
    await p.waitForTimeout(300);
    await p.locator('.modal footer').getByRole('button', { name: 'Schliessen' }).click();
    await p.waitForTimeout(300);
    if (await p.locator('.epanel h2', { hasText: 'Übersicht' }).count() === 0) { await p.mouse.click(box.x + box.width * 0.9, box.y + box.height * 0.1); await p.waitForTimeout(200); }
    ok(await seen(p.locator('#art-start', { hasText: 'Alle Artikel sind ausgeblendet' })), 'Nur ausgeblendete Artikel: Hinweis «Alle Artikel sind ausgeblendet» mit «Artikel verwalten»');
    ok(!(await tools(p)).includes('Kontrollpunkt'), 'Ausgeblendeter Artikel nicht mehr im Menü «Hinzufügen»');

    // ---------- 7. Demo-Firma (Schädlingsbekämpfung) unverändert ----------
    await p.goto(URL); await p.evaluate(() => localStorage.clear()); await p.reload();
    await p.getByRole('button', { name: /^Firmen-Admin/ }).click(); await p.waitForSelector('.tiles');
    await p.goto(URL + '#/m/monitoring');
    await p.locator('a.plan', { hasText: 'Bäckerei Frischknecht' }).click();
    await p.waitForSelector('.canvas svg image'); await p.waitForTimeout(400);
    t = await tools(p);
    ok(t.includes('Köderbox klein') && t.includes('Insektenmonitor') && t.includes('Artikel'), 'Demo-Schädlingsbekämpfung: eigene Artikel wie bisher im Menü «Hinzufügen»');
    ok(await p.locator('#art-start').count() === 0, 'Demo-Schädlingsbekämpfung: kein Hinweis auf fehlende Artikel');
  } catch (e) {
    errors.push('Abbruch: ' + e.message);
    await p.screenshot({ path: S + 'a-fehler.png' }).catch(() => undefined);
  }
  await b.close(); srv.close();
  if (errors.length) { console.log('\n' + errors.join('\n')); process.exit(1); }
  console.log('\nAlle Artikel-Prüfungen bestanden.');
})();
