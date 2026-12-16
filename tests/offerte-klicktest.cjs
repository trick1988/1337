// Klicktest: Offerte frei gestalten (0012_offerte_gestalten.sql). Seiten mit + und − hinzufügen und entfernen,
// Abschnitte mit Titel, Text, Bildern (Anordnung 1–3 nebeneinander) und eigenen Preisen, Block «Positionen und Total» verschieben
// (auch auf die nächste Seite), Speichern und wieder öffnen, PDF (Seiten, Bilder, Seitenzahlen, Summe), Bilder aufräumen,
// Kopie als neue Offerte, versendet = gesperrt, Rechnung aus der Offerte, Beispiel-Offerte der Demo, Handy-Breite.
// Start: npm run build:demo && node tests/offerte-klicktest.cjs   (Bildschirmfotos: SHOTS=<ordner>)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const { execFileSync } = require('child_process');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4988);
const URL = 'http://localhost:4988/index.html';
const S = (process.env.SHOTS || os.tmpdir()) + '/';
const KEY = 'trick2-demo-v30';
const FIX = path.join(__dirname, 'fixtures');
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const watch = (p) => { p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const toast = async (p, want) => { await p.locator('.toast.on', { hasText: want }).waitFor({ timeout: 8000 }).catch(() => undefined); return p.locator('.toast').innerText(); };
const db = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const byNumber = async (p, n) => (await db(p)).data.invoices.find((i) => i.number === n);
const files = async (p) => Object.keys((await db(p)).files);
/** Datei weg? (Die Demo löscht wie der Server mit kurzer Verzögerung) */
const gone = (p, f) => p.waitForFunction(([k, x]) => !(x in JSON.parse(localStorage.getItem(k)).files), [KEY, f], { timeout: 4000 }).then(() => true, () => false);
async function grabPdf(ctx, click) {
  const got = new Promise((res) => ctx.once('page', (pg) => { pg.once('download', async (d) => res(fs.readFileSync(await d.path()))); }));
  await click();
  return Promise.race([got, new Promise((res) => setTimeout(() => res(null), 15000))]);
}
/** Text und Seitenzahl des PDFs (poppler) */
function pdfInfo(buf, name) {
  const f = S + name; fs.writeFileSync(f, buf);
  const text = execFileSync('pdftotext', ['-layout', f, '-'], { encoding: 'utf8' });
  const pages = Number(/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [f], { encoding: 'utf8' }))[1]);
  const images = (buf.toString('latin1').match(/\/Subtype \/Image/g) ?? []).length;
  return { text, pages, images, perPage: text.split('\f') };
}
async function login(p, label) {
  await p.goto(URL); await p.evaluate(() => localStorage.clear()); await p.reload();
  await p.getByRole('button', { name: new RegExp('^' + label) }).click(); await p.waitForSelector('.tiles');
}
const sec = (p, n) => p.getByRole('group', { name: `Abschnitt ${n}`, exact: true });
const page = (p, n) => p.getByRole('group', { name: `Seite ${n}`, exact: true });
const confirmDlg = async (p, btn) => { const d = p.getByRole('dialog', { name: 'Bitte bestätigen' }); await d.waitFor(); const t = await d.innerText(); await d.getByRole('button', { name: btn }).click(); return t; };

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 1000 }, locale: 'de-CH', reducedMotion: 'reduce', acceptDownloads: true });
  await ctx.route('**/wmts.geo.admin.ch/**', (r) => r.abort());
  await ctx.route('**/vectortiles*.geo.admin.ch/**', (r) => r.abort()); // Vektorkarte im Test nicht laden: Rasterkarte wie bisher
  await ctx.route('**/api3.geo.admin.ch/**', (r) => r.abort());
  const p = await ctx.newPage(); watch(p);
  await login(p, 'Firmen-Admin');

  // ---------- 1) Beispiel-Offerte der Demo ----------
  const demo = await byNumber(p, 'O-2026-018');
  await p.goto(URL + '#/m/buchhaltung/' + demo.id); await p.waitForSelector('.olay');
  ok(await p.locator('.pgnum').innerText() === '2', 'Beispiel-Offerte: «Seiten 2»');
  ok(await seen(page(p, 2).getByLabel('Abschnitt 3 Titel')) && await page(p, 2).getByLabel('Abschnitt 3 Titel').inputValue() === 'Hinweise und Garantie', 'Seite 2 mit Abschnitt «Hinweise und Garantie»');
  await p.locator('.oimg img').first().waitFor({ timeout: 8000 }).catch(() => undefined);
  ok(await sec(p, 1).locator('.oimg img').count() === 2, 'Abschnitt «Ausgangslage» mit 2 Bildern');
  ok(await sec(p, 2).getByLabel('Abschnitt 2 Preis 2 Preis').inputValue() === '350', 'Abschnitt «Massnahmen und Preise» mit 2 Preisen');
  ok((await p.locator('.osum').innerText()).includes('640'), 'Summe des Abschnitts: Fr. 640.–');
  ok(await p.getByLabel('Position 1 Beschreibung').inputValue() === 'Anfahrtspauschale' && !(await seen(p.getByLabel('Position 2 Beschreibung'), 500)), 'Unter «Positionen» nur die übrigen Positionen (Anfahrt)');
  ok((await p.locator('.card', { hasText: 'Dazu kommen 2 Preise aus den Abschnitten' }).count()) === 1, 'Hinweis: 2 Preise aus den Abschnitten zählen zum Total');
  ok((await p.locator('.totals').innerText()).includes('740.50'), 'Total mit allen Preisen: Fr. 740.50');
  await p.screenshot({ path: S + 'offerte-1-beispiel.png', fullPage: true });
  let pdf = await grabPdf(ctx, () => p.getByRole('button', { name: 'PDF', exact: true }).click());
  ok(!!pdf && pdf.slice(0, 5).toString() === '%PDF-', 'Beispiel-Offerte als PDF');
  if (pdf) {
    const i = pdfInfo(pdf, 'offerte-beispiel.pdf');
    ok(i.pages === 3, `PDF: Seite 1 läuft auf ein zweites Blatt über, Seite 2 beginnt auf einem neuen Blatt (${i.pages} Blätter)`);
    ok(i.images >= 2, `PDF enthält die Bilder (${i.images})`);
    ok(/Ausgangslage/.test(i.perPage[0]) && /Massnahmen und Preise/.test(i.perPage[0]) && /Hinweise und Garantie/.test(i.perPage[2]) && !/Hinweise/.test(i.perPage[1]), 'Abschnitte auf den richtigen Seiten');
    ok(/Summe\s+640\.00/.test(i.text), 'Preise des Abschnitts mit Summe');
    ok(/Total CHF\s+740\.50/.test(i.text) && /gültig bis/.test(i.text), 'Total und Gültigkeit');
    ok(/Seite 1 von 3/.test(i.perPage[0]) && /Seite 3 von 3/.test(i.perPage[2]) && /Offerte O-2026-018/.test(i.perPage[1]), 'Seitenzahlen «Seite x von 3» und Offertnummer unten');
    ok(i.perPage[0].trim().split('\n').slice(-2).join(' ').includes('Seite 1 von 3') && !/Beschreibung\s+Menge[\s\S]*Seite 1 von 3/.test(i.perPage[0].split('Massnahmen und Preise')[1].split('Summe')[1] ?? ''), 'Keine allein stehende Tabellenkopfzeile unten auf Seite 1');
  }

  // ---------- 2) Neue Offerte gestalten ----------
  await p.goto(URL + '#/m/buchhaltung/neu/offerte'); await p.waitForSelector('.olay');
  ok(await p.locator('.pgnum').innerText() === '1' && await p.getByRole('group', { name: 'Positionen und Total' }).count() === 1, 'Neue Offerte: 1 Seite mit «Positionen und Total»');
  ok(await p.getByRole('button', { name: 'Letzte Seite entfernen' }).isDisabled(), '− ist bei einer Seite gesperrt');
  await p.getByLabel('Kunde *').selectOption({ label: 'Restaurant Sonne, Winterthur' }).catch(async () => { await p.getByLabel('Kunde *').selectOption({ index: 1 }); });
  await p.getByLabel('Titel').fill('Wespen Restaurant Sonne');
  await p.getByRole('button', { name: 'Seite hinzufügen', exact: true }).first().click();
  ok(await p.locator('.pgnum').innerText() === '2' && await seen(page(p, 2)), '+ Seite: 2 Seiten');
  await page(p, 1).getByRole('button', { name: 'Abschnitt auf Seite 1' }).click();
  ok(await p.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Abschnitt 1 Titel', null, { timeout: 3000 }).then(() => true, () => false), 'Neuer Abschnitt: Cursor im Titel');
  const order1 = await page(p, 1).locator('.osec').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  ok(JSON.stringify(order1) === '["Abschnitt 1","Positionen und Total"]', 'Neuer Abschnitt steht vor «Positionen und Total»');
  await p.getByLabel('Abschnitt 1 Titel').fill('Ausgangslage');
  await p.getByLabel('Abschnitt 1 Text').fill('Beim Eingang hängt ein grosses Wespennest.\n\nEin zweites Nest ist im Storenkasten.');
  // Bilder: zwei gültige, eine Textdatei wird abgelehnt
  const fx = (n, type) => ({ name: n, mimeType: type, buffer: fs.readFileSync(path.join(FIX, n)) });
  await sec(p, 1).locator('input[type=file]').setInputFiles([fx('bestellliste-foto.jpg', 'image/jpeg'), fx('logo.png', 'image/png'), { name: 'notiz.txt', mimeType: 'text/plain', buffer: Buffer.from('kein Bild') }]);
  ok((await toast(p, 'kein Bild')).includes('«notiz.txt» ist kein Bild'), 'Kein Bild: klare Meldung');
  await p.waitForFunction(() => document.querySelectorAll('[aria-label="Abschnitt 1"] .oimg img').length === 2, null, { timeout: 15000 }).catch(() => undefined);
  ok(await sec(p, 1).locator('.oimg img').count() === 2, '2 Bilder hochgeladen und als Vorschau sichtbar');
  ok(await sec(p, 1).getByLabel('Abschnitt 1 Anordnung der Bilder').inputValue() === '2', 'Mehrere Bilder: «2 nebeneinander»');
  await sec(p, 1).getByLabel('Abschnitt 1 Anordnung der Bilder').selectOption('3');
  ok(await sec(p, 1).locator('.oimgs.c3').count() === 1, 'Anordnung «3 nebeneinander» gewählt');
  const filesAfterUpload = (await files(p)).filter((f) => f.includes('offerte-bild'));
  ok(filesAfterUpload.length === 2, 'Bilder liegen im Firmenordner (Demo: Browser-Speicher)');
  // Preise im Abschnitt
  await sec(p, 1).getByRole('button', { name: 'Preis', exact: true }).click();
  ok(await p.getByLabel('Abschnitt 1 Preis 1 Beschreibung').inputValue() === 'Ausgangslage', 'Neuer Preis übernimmt den Titel als Beschreibung');
  await p.getByLabel('Abschnitt 1 Preis 1 Beschreibung').fill('Wespennest Eingang entfernen');
  await p.getByLabel('Abschnitt 1 Preis 1 Preis').fill('310');
  await sec(p, 1).getByLabel('Abschnitt 1 Pauschale einfügen').selectOption({ label: 'Wespennest (gross) (Fr. 350.–)' }).catch(async () => sec(p, 1).getByLabel('Abschnitt 1 Pauschale einfügen').selectOption({ index: 2 }));
  ok(await p.getByLabel('Abschnitt 1 Preis 2 Beschreibung').inputValue() === 'Wespennest' && await p.getByLabel('Abschnitt 1 Preis 2 Preis').inputValue() === '350', 'Pauschale im Abschnitt: Kunde sieht «Wespennest» (ohne Klammer), Fr. 350');
  ok((await sec(p, 1).locator('.osum').innerText()).includes('660'), 'Summe im Abschnitt: Fr. 660.–');
  // Übrige Position
  await p.getByLabel('Position 1 Beschreibung').fill('Anfahrt');
  await p.getByLabel('Position 1 Preis').fill('45');
  ok((await p.locator('.totals').innerText()).includes('Fr. 705.–'), 'Zwischentotal mit Abschnitts-Preisen: Fr. 705.–');
  // Seite 2: Abschnitt «Garantie»
  await page(p, 2).getByRole('button', { name: 'Abschnitt auf Seite 2' }).click();
  await p.getByLabel('Abschnitt 2 Titel').fill('Garantie');
  await p.getByLabel('Abschnitt 2 Text').fill('Kommen innert 14 Tagen wieder Wespen, kommen wir kostenlos nochmals.');
  // Total verschieben: nach unten = auf Seite 2 zuoberst, wieder zurück
  await p.getByRole('button', { name: 'Positionen und Total nach unten' }).click();
  ok(await page(p, 2).getByRole('group', { name: 'Positionen und Total' }).count() === 1 && (await page(p, 2).locator('.osec').first().getAttribute('aria-label')) === 'Positionen und Total', '«Positionen und Total» nach unten: auf Seite 2 zuoberst');
  await p.getByRole('button', { name: 'Positionen und Total nach unten' }).click();
  ok((await page(p, 2).locator('.osec').last().getAttribute('aria-label')) === 'Positionen und Total', '… und unter «Garantie»');
  ok(await p.getByRole('button', { name: 'Positionen und Total nach unten' }).isDisabled(), 'Ganz unten: «nach unten» gesperrt');
  await p.getByRole('button', { name: 'Abschnitt 1 nach unten' }).click();
  ok((await page(p, 1).locator('.osec').count()) === 0 && (await page(p, 2).locator('.osec').first().getAttribute('aria-label')) === 'Abschnitt 1', 'Abschnitt über den Seitenrand auf Seite 2 verschoben');
  ok(await seen(page(p, 1).getByText('Leere Seite')), 'Seite 1 ist jetzt leer (Hinweis)');
  await p.getByRole('button', { name: 'Abschnitt 1 nach oben' }).click();
  ok((await page(p, 1).locator('.osec').first().getAttribute('aria-label')) === 'Abschnitt 1', 'Und wieder zurück auf Seite 1');
  // Prüfung: Preis ohne Beschreibung
  await p.getByLabel('Abschnitt 1 Preis 1 Beschreibung').fill('');
  await p.getByRole('button', { name: 'Entwurf speichern' }).click();
  ok(await seen(p.locator('.err', { hasText: 'Abschnitt «Ausgangslage»: Bitte jedem Preis eine Beschreibung geben.' })), 'Preis ohne Beschreibung: Meldung nennt den Abschnitt');
  await p.getByLabel('Abschnitt 1 Preis 1 Beschreibung').fill('Wespennest Eingang entfernen');
  await p.screenshot({ path: S + 'offerte-2-gestalten.png', fullPage: true });
  await p.getByRole('button', { name: 'Entwurf speichern' }).click();
  ok((await toast(p, 'gespeichert')).includes('O-2026-019'), 'Gespeichert als Offerte O-2026-019');
  await p.waitForSelector('.top h1:has-text("O-2026-019")');

  // ---------- 3) Gespeichert und wieder geöffnet ----------
  let o = await byNumber(p, 'O-2026-019');
  ok(o.layout?.pages?.length === 2 && o.layout.pages[0].sections.map((s) => s.kind).join() === 'text' && o.layout.pages[1].sections.map((s) => s.kind).join() === 'text,total', 'Gespeichert: Seite 1 Ausgangslage, Seite 2 Garantie und Total');
  ok(o.layout.pages[0].sections[0].images.length === 2 && o.layout.pages[0].sections[0].cols === 3 && o.layout.pages[0].sections[0].images.every((im) => im.w > 0 && im.h > 0), 'Bilder mit Grösse und Anordnung gespeichert');
  ok(o.lines.filter((l) => l.sec === o.layout.pages[0].sections[0].id).length === 2 && o.lines.filter((l) => !l.sec).length === 1, 'Preise des Abschnitts als Positionen mit Bezug zum Abschnitt');
  await p.reload(); await p.waitForSelector('.olay');
  await p.locator('.oimg img').first().waitFor({ timeout: 8000 }).catch(() => undefined);
  ok(await p.locator('.pgnum').innerText() === '2' && await p.getByLabel('Abschnitt 1 Titel').inputValue() === 'Ausgangslage' && await sec(p, 1).locator('.oimg img').count() === 2 && await p.getByLabel('Abschnitt 1 Preis 2 Preis').inputValue() === '350', 'Nach dem Neuladen: alles wieder da');
  ok(await p.getByLabel('Abschnitt 1 Text').inputValue() === 'Beim Eingang hängt ein grosses Wespennest.\n\nEin zweites Nest ist im Storenkasten.', 'Text mit Absätzen unverändert');
  pdf = await grabPdf(ctx, () => p.getByRole('button', { name: 'PDF', exact: true }).click());
  if (pdf) {
    const i = pdfInfo(pdf, 'offerte-neu.pdf');
    ok(i.pages === 2 && /Ausgangslage/.test(i.perPage[0]) && /Garantie/.test(i.perPage[1]) && /Total CHF\s+762\.10/.test(i.perPage[1]), `PDF: 2 Seiten, Total auf Seite 2 (Fr. 762.10) (${i.pages} Seiten)`);
    ok(i.images >= 2, 'PDF mit den hochgeladenen Bildern');
    ok(/Wespennest Eingang entfernen[\s\S]*Wespennest[\s\S]*Anfahrt/.test(i.perPage[1]), 'Zusammenstellung: Preise der Abschnitte, dann die übrigen Positionen');
  } else ok(false, 'PDF der neuen Offerte');

  // ---------- 4) Bild entfernen, Seite mit Inhalt entfernen, Bilder aufräumen ----------
  const img2 = o.layout.pages[0].sections[0].images[1].path;
  await p.getByRole('button', { name: 'Abschnitt 1 Bild 2 entfernen' }).click();
  ok(await sec(p, 1).locator('.oimg').count() === 1, 'Bild entfernt (Vorschau)');
  ok((await files(p)).includes(img2), 'Datei bleibt bis zum Speichern (die gespeicherte Offerte braucht sie noch)');
  await p.getByRole('button', { name: 'Letzte Seite entfernen' }).click();
  const ask = await confirmDlg(p, 'Seite entfernen');
  ok(ask.includes('Seite 2 entfernen? Der Abschnitt darauf wird mit Bildern und Preisen gelöscht.'), 'Seite mit Inhalt: Nachfrage');
  ok(await p.locator('.pgnum').innerText() === '1' && (await page(p, 1).locator('.osec').last().getAttribute('aria-label')) === 'Positionen und Total', 'Seite 2 entfernt, «Positionen und Total» rückt auf Seite 1');
  ok(!(await p.getByLabel('Abschnitt 2 Titel').count()), 'Abschnitt «Garantie» ist weg');
  await p.getByRole('button', { name: 'Speichern', exact: true }).click(); await toast(p, 'Gespeichert');
  o = await byNumber(p, 'O-2026-019');
  ok(o.layout.pages.length === 1 && o.layout.pages[0].sections[0].images.length === 1, 'Gespeichert: 1 Seite, 1 Bild');
  ok(await gone(p, img2), 'Entferntes Bild nach dem Speichern auch als Datei gelöscht');
  // Abschnitt mit Bild und Preisen entfernen
  const img1 = o.layout.pages[0].sections[0].images[0].path;
  await p.getByRole('button', { name: 'Abschnitt 1 entfernen' }).click();
  ok((await confirmDlg(p, 'Entfernen')).includes('Abschnitt 1 mit Text, Bildern und Preisen entfernen?'), 'Abschnitt mit Inhalt: Nachfrage');
  ok((await p.locator('.totals').innerText()).includes('Fr. 45.–'), 'Preise des Abschnitts fallen aus dem Total');
  await p.getByRole('button', { name: 'Speichern', exact: true }).click(); await toast(p, 'Gespeichert');
  o = await byNumber(p, 'O-2026-019');
  ok(o.layout === null && o.lines.length === 1, 'Ohne Abschnitte und mit 1 Seite: gespeichert «wie bisher» (layout leer)');
  ok(await gone(p, img1), 'Bild des entfernten Abschnitts gelöscht');
  // Frisch hochgeladenes Bild gleich wieder entfernen: Datei sofort weg
  await page(p, 1).getByRole('button', { name: 'Abschnitt auf Seite 1' }).click();
  await sec(p, 1).locator('input[type=file]').setInputFiles(path.join(FIX, 'logo.png'));
  await p.waitForFunction(() => document.querySelectorAll('.oimg img').length === 1, null, { timeout: 15000 }).catch(() => undefined);
  const fresh = (await files(p)).filter((f) => f.includes('offerte-bild'));
  ok(fresh.length === 1, 'Neues Bild hochgeladen');
  await p.getByRole('button', { name: 'Abschnitt 1 entfernen' }).click(); await confirmDlg(p, 'Entfernen');
  await p.waitForTimeout(200);
  ok((await files(p)).filter((f) => f.includes('offerte-bild')).length === 0, 'Nie gespeichertes Bild wird beim Entfernen sofort gelöscht');

  // ---------- 5) Kopie als neue Offerte ----------
  await p.goto(URL + '#/m/buchhaltung/' + demo.id); await p.waitForSelector('.olay');
  await p.getByRole('button', { name: 'Als neue Offerte kopieren' }).click();
  ok((await toast(p, 'Kopie')).includes('Offerte O-2026-020 als Kopie von O-2026-018 erstellt.'), 'Kopie O-2026-020 erstellt');
  await p.waitForSelector('.top h1:has-text("O-2026-020")'); await p.waitForSelector('.olay');
  const cp = await byNumber(p, 'O-2026-020');
  const srcImgs = demo.layout.pages[0].sections[0].images.map((i) => i.path), cpImgs = cp.layout.pages[0].sections[0].images.map((i) => i.path);
  ok(cp.layout.pages.length === 2 && cp.lines.length === 3 && cp.status === 'entwurf' && cp.job_id === null, 'Kopie mit Seiten, Abschnitten und Preisen, als Entwurf');
  ok(cpImgs.length === 2 && cpImgs.every((x, k) => x !== srcImgs[k]) && (await files(p)).filter((f) => cpImgs.includes(f)).length === 2, 'Kopie hat eigene Bilddateien (Löschen der einen Offerte stört die andere nicht)');
  await p.getByRole('button', { name: 'Entwurf löschen' }).click(); await confirmDlg(p, 'Löschen');
  await toast(p, 'gelöscht');
  const after = await files(p);
  ok(cpImgs.every((x) => !after.includes(x)) && srcImgs.every((x) => after.includes(x)), 'Kopie gelöscht: ihre Bilder weg, die der Vorlage bleiben');

  // ---------- 6) Versendet = gesperrt, Rechnung aus der Offerte ----------
  await p.goto(URL + '#/m/buchhaltung/' + demo.id); await p.waitForSelector('.olay');
  await p.getByRole('button', { name: 'Als versendet markieren' }).click(); await toast(p, 'versendet');
  ok(await p.getByLabel('Abschnitt 1 Titel').isDisabled() && !(await p.getByRole('button', { name: 'Seite hinzufügen' }).count()) && !(await p.getByRole('button', { name: 'Abschnitt 1 entfernen' }).count()), 'Versendet: Gestaltung nur lesbar');
  ok(await sec(p, 1).locator('.oimg img').count() === 2, 'Bilder bleiben sichtbar');
  await p.getByRole('button', { name: 'In Rechnung umwandeln' }).click();
  const tx = await toast(p, 'aus Offerte');
  ok(/Rechnung R-2026-\d+ aus Offerte O-2026-018 erstellt/.test(tx), 'Rechnung aus der gestalteten Offerte');
  await p.waitForSelector('.lines');
  ok(!(await p.locator('.olay').count()), 'Rechnung: ohne «Seiten und Abschnitte»');
  ok(await p.getByLabel('Position 1 Beschreibung').inputValue() === 'Wespennest unter dem Dachvorsprung entfernen' && await p.getByLabel('Position 3 Beschreibung').inputValue() === 'Anfahrtspauschale', 'Alle Preise als Positionen (Reihenfolge wie im PDF)');
  ok((await p.locator('.totals').innerText()).includes('740.50'), 'Rechnung: gleiches Total Fr. 740.50');
  const rnr = /R-2026-\d+/.exec(tx)[0];
  const rinv = await byNumber(p, rnr);
  ok(rinv.layout == null && rinv.lines.every((l) => !('sec' in l)), 'Rechnung ohne Gestaltung und ohne Bezug zu Abschnitten');

  // ---------- 7) Alte Offerte ohne Gestaltung: unverändert ----------
  const old = await byNumber(p, 'O-2026-017');
  await p.goto(URL + '#/m/buchhaltung/' + old.id); await p.waitForSelector('.olay');
  ok(await p.locator('.pgnum').innerText() === '1' && await p.getByLabel('Position 3 Beschreibung').inputValue() === 'Dokumentation und Plan', 'Bisherige Offerte: 1 Seite, Positionen wie gewohnt');
  pdf = await grabPdf(ctx, () => p.getByRole('button', { name: 'PDF', exact: true }).click());
  if (pdf) { const i = pdfInfo(pdf, 'offerte-alt.pdf'); ok(i.pages === 1 && !/Seite 1 von/.test(i.text) && /Total CHF/.test(i.text), 'PDF der bisherigen Offerte wie bisher (1 Seite, ohne Seitenzahl)'); }
  else ok(false, 'PDF der bisherigen Offerte');
  ok((await db(p)).data.invoices.find((i) => i.number === 'O-2026-017').layout == null, 'Nur ansehen speichert nichts (layout bleibt leer)');

  // ---------- 8) Handy ----------
  const mctx = await b.newContext({ ...devices['iPhone 13'], locale: 'de-CH' });
  const m = await mctx.newPage(); watch(m);
  await m.goto(URL); await m.evaluate(() => localStorage.clear()); await m.reload();
  await m.getByRole('button', { name: /^Firmen-Admin/ }).click(); await m.waitForSelector('.tiles');
  const md = (await m.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY)).data.invoices.find((i) => i.number === 'O-2026-018');
  await m.goto(URL + '#/m/buchhaltung/' + md.id); await m.waitForSelector('.olay');
  await m.locator('.oimg img').first().waitFor({ timeout: 8000 }).catch(() => undefined);
  // gegen screen.width messen: ist die Seite zu breit, zoomt das Handy heraus und innerWidth wächst mit
  const wide = await m.evaluate(() => ({ page: document.documentElement.scrollWidth, screen: screen.width, worst: Math.max(...[...document.querySelectorAll('.olay *')].map((e) => e.getBoundingClientRect().right)) }));
  ok(wide.page <= wide.screen + 1 && wide.worst <= wide.screen + 1, `Handy: nichts ragt seitlich hinaus (Seite ${wide.page}, rechts ${Math.round(wide.worst)}, Bildschirm ${wide.screen})`);
  const box = await m.getByLabel('Abschnitt 1 Titel').boundingBox();
  ok(box && box.width > 150, 'Handy: Titelfeld gut bedienbar');
  await m.screenshot({ path: S + 'offerte-3-handy.png', fullPage: true });
  await mctx.close();

  await b.close(); srv.close();
  if (errors.length) { console.log('\n' + errors.join('\n')); process.exit(1); }
  console.log('\nAlle Prüfungen bestanden.');
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
