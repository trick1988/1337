// Klicktest: Modul «Mängelmeldungen» (0037_maengel.sql). Admin: Kennzahlen, Filter (Status, Kategorie, Person, Suche ohne Umlaute),
// CSV, Bericht als PDF, Karte mit Punkten und Legende, Mangel melden (Pflichtfelder, Priorität, Zuteilung, Frist, Foto), Detail mit
// Verlauf, Kommentar, In Arbeit, Erledigt mit Foto «nachher», Wieder öffnen, Ablehnen mit Grund, Bearbeiten, PDF einer Meldung,
// Auftrag planen (Einsatzplanung), Kategorien ändern, Link #/m/maengel?id=…, Löschen. Kontrollrundgang: aus einem Mangel im Protokoll
// eine Mängelmeldung erstellen oder die bestehende öffnen. Techniker: meldet ohne Zuteilung, erledigt nur die eigenen Meldungen,
// keine Kategorien, kein Löschen. Lernende ohne Modul: keine Kachel, kein Zugriff. Handy ohne seitliches Scrollen.
// Start: npm run build:demo && node tests/maengel-klicktest.cjs   (Bildschirmfotos: SHOTS=<ordner>)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };
const srv = http.createServer((q, s) => {
  let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s);
}).listen(4990);
const URL = 'http://localhost:4990/index.html';
const S = (process.env.SHOTS || os.tmpdir()) + '/';
const KEY = 'trick2-demo-v31';
const PHOTO = path.join(__dirname, 'fixtures', 'bestellliste-foto.jpg');
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
// Kartenkacheln von swisstopo sind im Test nicht immer erreichbar: diese Fehler zählen nicht
const watch = (p) => { p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_|net::/.test(m.text())) errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const toast = (p, want) => seen(p.locator('.toast.on', { hasText: want }));
const db = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
async function login(p, label, reset = true) {
  await p.goto(URL); if (reset) { await p.evaluate(() => localStorage.clear()); await p.reload(); }
  await p.getByRole('button', { name: new RegExp('^' + label) }).click(); await p.waitForSelector('.tiles');
}
async function logout(p) {
  await p.getByRole('button', { name: 'Benutzermenü' }).click();
  await p.locator('.menu').getByRole('button', { name: 'Abmelden' }).click(); await p.waitForSelector('text=Demo-Zugänge');
}
const kpi = (p, l) => p.locator('.kpi', { hasText: l }).locator('b').innerText();
const rows = (p) => p.locator('table[aria-label="Meldungen"] tbody tr');
const nos = async (p) => (await rows(p).locator('.dfno').allInnerTexts()).join(',');
const tab = (p, name) => p.getByRole('tab', { name, exact: true });
const detail = (p) => p.getByRole('dialog').filter({ has: p.locator('ol.dflog') });
async function openRow(p, title) {
  await rows(p).filter({ hasText: title }).getByRole('button', { name: title }).click();
  await detail(p).waitFor();
  return detail(p);
}
async function closeDialog(p) { await p.keyboard.press('Escape'); await p.waitForTimeout(200); }
// Geöffnete Datei abfangen: window.open liefert ein Fenster, dessen Adresse wir lesen
async function opened(p, click) {
  await p.evaluate(() => { window.__w = { location: { href: '' }, close() {} }; window.open = () => window.__w; });
  await click();
  await p.waitForFunction(() => window.__w.location.href.startsWith('blob:'), null, { timeout: 15000 }).catch(() => {});
  return p.evaluate(async () => { const u = window.__w.location.href; if (!u) return null; const t = await (await fetch(u)).text(); return { head: t.slice(0, 5), size: t.length }; });
}
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
const byTitle = (d, t) => d.data.defects.find((x) => x.title === t);

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  await ctx.route('**/vectortiles*.geo.admin.ch/**', (r) => r.abort()); // Vektorkarte im Test nicht laden: Rasterkarte wie bisher
  const p = await ctx.newPage(); watch(p);

  // ---------- Admin: Übersicht ----------
  await login(p, 'Firmen-Admin');
  // Die Meldung per QR-Code der Demo prüft tests/qrmeldung-klicktest.cjs: hier entfernen, damit Zahlen und Nummern gleich bleiben
  await p.evaluate((k) => {
    const d = JSON.parse(localStorage.getItem(k)), qr = new Set(d.data.defects.filter((x) => x.source === 'qr').map((x) => x.id));
    d.data.defects = d.data.defects.filter((x) => !qr.has(x.id));
    for (const t of ['defect_events', 'defect_photos']) d.data[t] = d.data[t].filter((x) => !qr.has(x.defect_id));
    delete d.defectNo;
    localStorage.setItem(k, JSON.stringify(d));
  }, KEY);
  await p.reload(); await p.waitForSelector('.tiles');
  ok(await p.locator('.tiles a', { hasText: 'Mängelmeldungen' }).count() === 1, 'Kachel «Mängelmeldungen»');
  await p.locator('.tiles a', { hasText: 'Mängelmeldungen' }).click();
  await p.waitForSelector('table[aria-label="Meldungen"]');
  for (const t of ['Karte', 'Kategorien']) ok(await tab(p, t).count() === 1, `Reiter «${t}»`);
  ok(await kpi(p, 'Offen') === '5' && await seen(p.locator('.kpi', { hasText: 'davon 3 neu' })), 'Kennzahl: 5 offen, davon 3 neu');
  ok(await kpi(p, 'Dringend oder hoch') === '3', 'Kennzahl: 3 dringend oder hoch');
  ok(await kpi(p, 'Frist überschritten') === '1', 'Kennzahl: 1 Frist überschritten');
  ok(await kpi(p, 'Erledigt (30 Tage)') === '1', 'Kennzahl: 1 erledigt in 30 Tagen');
  ok(await nos(p) === 'M-4,M-1,M-7,M-2,M-3', 'Offene Meldungen: dringend zuerst, dann hoch nach Frist, dann normal und tief (' + await nos(p) + ')');
  ok(await seen(rows(p).filter({ hasText: 'M-4' }).getByText('überschritten')), 'Überschrittene Frist markiert');
  ok(await seen(rows(p).filter({ hasText: 'M-1' }).getByText('Kontrollrundgang')), 'Meldung aus dem Kontrollrundgang gekennzeichnet');
  await p.screenshot({ path: S + 'mg1-liste.png', fullPage: true });

  // Filter
  await p.locator('#mf-status').selectOption('alle');
  ok(await rows(p).count() === 7, 'Alle Meldungen: 7');
  await p.locator('#mf-status').selectOption('erledigt');
  ok(await nos(p) === 'M-5', 'Erledigt: M-5');
  await p.locator('#mf-status').selectOption('abgelehnt');
  ok(await nos(p) === 'M-6', 'Abgelehnt: M-6');
  await p.locator('#mf-status').selectOption('offen');
  await p.locator('#mf-cat').selectOption('Strasse / Weg');
  ok(await nos(p) === 'M-7', 'Kategorie «Strasse / Weg»: M-7');
  await p.locator('#mf-cat').selectOption('');
  await p.locator('#mf-who').selectOption('niemand');
  ok(await nos(p) === 'M-7,M-2,M-3', 'Noch niemand zugeteilt: M-7, M-2, M-3');
  await p.locator('#mf-who').selectOption({ label: 'Marco Keller' });
  ok(await nos(p) === 'M-4,M-1', 'Zugeteilt an Marco Keller: M-4, M-1');
  await p.getByRole('button', { name: 'Filter zurücksetzen' }).click();
  await p.locator('#mf-q').fill('kuhlraum');
  ok(await nos(p) === 'M-4', 'Suche ohne Umlaut «kuhlraum» findet M-4');
  await p.locator('#mf-q').fill('seeblick graffiti');
  ok(await nos(p) === 'M-3', 'Suche nach Kunde und Wort: M-3');
  await p.locator('#mf-q').fill('gibtsnicht');
  ok(await seen(p.getByText('Keine Meldungen für diese Auswahl')), 'Leere Auswahl: Hinweis');
  await p.getByRole('button', { name: 'Filter zurücksetzen' }).click();
  ok(await rows(p).count() === 5, 'Zurückgesetzt: 5 offene');

  // CSV und Bericht
  const [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'CSV' }).click()]);
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  ok(/^Maengel_.*\.csv$/.test(dl.suggestedFilename()) && csv.charCodeAt(0) === 0xFEFF && csv.split('\r\n').filter(Boolean).length === 6 && csv.includes('Kühlraumtüre'), 'CSV mit BOM, Kopfzeile und 5 Meldungen');
  const rep = await opened(p, () => p.getByRole('button', { name: 'Bericht (PDF)' }).click());
  ok(rep && rep.head === '%PDF-' && rep.size > 5000, 'Bericht als PDF (' + (rep && rep.size) + ' Zeichen)');

  // Karte
  await tab(p, 'Karte').click();
  ok(await seen(p.locator('.rmap[data-ready]'), 15000), 'Karte geladen');
  ok(await p.locator('.mk-defect').count() === 4, 'Vier offene Meldungen mit Standort auf der Karte');
  ok(await seen(p.locator('.dflegend').getByText('4 auf der Karte · 1 ohne Standort')), 'Legende: 4 auf der Karte, 1 ohne Standort');
  ok(await seen(p.locator('.dfnopt').getByText('M-4 · Kühlraumtüre')), 'Meldung ohne Standort darunter aufgeführt');
  await p.screenshot({ path: S + 'mg2-karte.png', fullPage: true });
  // Punkte liegen nah beieinander: per Tastatur öffnen (Tab auf den Punkt, Enter)
  await p.locator('.mk-defect', { hasText: '7' }).focus(); await p.keyboard.press('Enter');
  await p.locator('.leaflet-popup').getByRole('button', { name: 'Meldung öffnen' }).click();
  ok(await seen(detail(p).getByText('M-7 · Schlagloch in der Zufahrt')), 'Punkt antippen öffnet die Meldung');
  await closeDialog(p);
  await p.getByRole('tab', { name: /^Meldungen/ }).click();

  // ---------- Mangel melden ----------
  await p.getByRole('button', { name: 'Mangel melden' }).first().click();
  const nd = p.getByRole('dialog', { name: 'Mangel melden' });
  await nd.locator('#df-title').fill('Claude-Test Strassenlampe flackert');
  await nd.getByRole('button', { name: 'Melden', exact: true }).click();
  ok(await seen(nd.getByText('Bitte den Ort angeben')), 'Ohne Ort und Punkt: Hinweis');
  await nd.locator('#df-place').fill('Bahnhofstrasse 12, beim Brunnen');
  await nd.locator('#df-desc').fill('Lampe flackert seit gestern Abend.');
  await nd.locator('#df-cat').selectOption('Elektro / Beleuchtung');
  await nd.getByRole('radio', { name: 'Hoch' }).click();
  ok(await nd.getByRole('radio', { name: 'Hoch' }).getAttribute('aria-checked') === 'true', 'Priorität «Hoch» gewählt');
  await nd.locator('#df-who').selectOption({ label: 'Marco Keller' });
  const due = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
  await nd.locator('#df-due').fill(due);
  await nd.locator('input[type=file][multiple]').setInputFiles(PHOTO);
  ok(await seen(nd.locator('.dfthumb img')), 'Foto in der Vorschau');
  ok(await seen(nd.getByText('Fotos (1 von 6)')), 'Zähler «1 von 6»');
  await nd.getByRole('button', { name: 'Auf der Karte wählen' }).click();
  ok(await seen(nd.locator('.rmap.picking[data-ready]'), 15000), 'Karte zum Wählen');
  const box = await nd.locator('.rmap.picking').boundingBox();
  await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  ok(await seen(nd.locator('#df-pt')), 'Punkt gesetzt');
  await p.screenshot({ path: S + 'mg3-melden.png', fullPage: true });
  await nd.getByRole('button', { name: 'Melden', exact: true }).click();
  ok(await toast(p, 'Mangel M-8 gemeldet.'), 'Meldung «M-8» gespeichert');
  let d = await db(p);
  const m8 = byTitle(d, 'Claude-Test Strassenlampe flackert');
  ok(m8 && m8.no === 8 && m8.priority === 'hoch' && m8.assignee_id === 'e2' && m8.due_on === due && m8.category === 'Elektro / Beleuchtung' && m8.status === 'neu', 'Daten: Nummer 8, hoch, Marco Keller, Frist, Kategorie, neu');
  ok(m8 && m8.lat > 45.7 && m8.lat < 47.9 && m8.lng > 5.9 && m8.lng < 10.6, 'Daten: Punkt in der Schweiz');
  ok(d.data.defect_photos.filter((x) => x.defect_id === m8.id && x.phase === 'meldung').length === 1, 'Daten: ein Foto zur Meldung');
  const det = detail(p);
  ok(await seen(det.getByText('M-8 · Claude-Test Strassenlampe flackert')), 'Nach dem Melden öffnet sich die Meldung');
  const log = async () => det.locator('ol.dflog').innerText();
  const inLog = (re) => seen(det.locator('ol.dflog').filter({ hasText: re }));
  ok(await inLog(/Gemeldet/) && await inLog(/Zugeteilt · Marco Keller/) && await inLog(/Frist · \d\d\.\d\d\.\d{4}/), 'Verlauf: gemeldet, zugeteilt, Frist');
  ok(await det.locator('.dfthumb').count() === 1, 'Detail: ein Foto');
  ok(await seen(det.locator('.rmap[data-ready]'), 15000), 'Detail: Karte mit dem Punkt');

  // Kommentar, In Arbeit, Erledigt, Wieder öffnen, Ablehnen
  await det.locator('#df-com').fill('Claude-Test: EW ist informiert.');
  await det.getByRole('button', { name: 'Senden' }).click();
  ok(await seen(det.locator('ol.dflog li.kom', { hasText: 'Claude-Test: EW ist informiert.' })), 'Kommentar im Verlauf');
  await det.getByRole('button', { name: 'In Arbeit', exact: true }).click();
  ok(await toast(p, 'M-8 ist in Arbeit.'), 'Status «In Arbeit»');
  ok(await seen(det.locator('.dfhead .pill', { hasText: 'In Arbeit' })), 'Plakette «In Arbeit»');
  await det.getByRole('button', { name: 'Erledigt' }).click();
  const sd = p.getByRole('dialog', { name: 'M-8 erledigt' });
  await sd.locator('#ds-note').fill('Leuchtmittel ersetzt.');
  await sd.locator('input[type=file][multiple]').setInputFiles(PHOTO);
  ok(await seen(sd.locator('.dfthumb img')), 'Foto «nachher» in der Vorschau');
  await sd.getByRole('button', { name: 'Als erledigt melden' }).click();
  ok(await toast(p, 'M-8 ist erledigt.'), 'Erledigt gemeldet');
  ok(await seen(det.locator('.dfhead .pill', { hasText: 'Erledigt' })) && await seen(det.getByText('Leuchtmittel ersetzt.')), 'Detail: erledigt mit Bemerkung');
  ok(await seen(det.getByRole('heading', { name: 'Fotos nachher' })), 'Detail: Fotos nachher');
  d = await db(p);
  let x8 = d.data.defects.find((x) => x.id === m8.id);
  ok(x8.status === 'erledigt' && x8.done_note === 'Leuchtmittel ersetzt.' && x8.done_by === 'a1' && !!x8.done_at, 'Daten: erledigt mit Bemerkung, Person und Zeit');
  ok(d.data.defect_photos.filter((x) => x.defect_id === m8.id && x.phase === 'erledigt').length === 1, 'Daten: ein Foto «nachher»');
  ok(await det.getByRole('button', { name: 'Erledigt' }).count() === 0, 'Erledigt: keine Arbeitsknöpfe mehr');
  await det.getByRole('button', { name: 'Wieder öffnen' }).click();
  ok(await toast(p, 'M-8 ist wieder offen.'), 'Wieder geöffnet');
  ok(await inLog(/Wieder geöffnet/), 'Verlauf: «Wieder geöffnet»');
  await det.getByRole('button', { name: 'Ablehnen' }).click();
  const ad = p.getByRole('dialog', { name: 'M-8 ablehnen' });
  await ad.getByRole('button', { name: 'Ablehnen' }).click();
  ok(await seen(ad.getByText('Bitte den Grund für die Ablehnung angeben.')), 'Ablehnen ohne Grund: Hinweis');
  await ad.locator('#ds-note').fill('Zuständig ist das EW.');
  await ad.getByRole('button', { name: 'Ablehnen' }).click();
  ok(await toast(p, 'M-8 wurde abgelehnt.'), 'Abgelehnt mit Grund');
  ok(await inLog(/Abgelehnt: Zuständig ist das EW\./), 'Verlauf: «Abgelehnt» mit Grund');
  await det.getByRole('button', { name: 'Wieder öffnen' }).click();
  ok(await toast(p, 'M-8 ist wieder offen.'), 'Nochmals geöffnet');

  // Bearbeiten, PDF der Meldung
  await det.getByRole('button', { name: 'Bearbeiten' }).click();
  const ed = p.getByRole('dialog', { name: 'Meldung M-8 bearbeiten' });
  await ed.locator('#df-title').fill('Claude-Test Strassenlampe defekt');
  await ed.getByRole('radio', { name: 'Dringend' }).click();
  await ed.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Meldung gespeichert.'), 'Bearbeitet und gespeichert');
  ok(await seen(det.getByText('M-8 · Claude-Test Strassenlampe defekt')) && await inLog(/Priorität · Dringend/), 'Neuer Titel, Verlauf «Priorität · Dringend»');
  const one = await opened(p, () => det.getByRole('button', { name: 'PDF' }).click());
  ok(one && one.head === '%PDF-' && one.size > 3000, 'PDF der Meldung (' + (one && one.size) + ' Zeichen)');
  await p.screenshot({ path: S + 'mg4-detail.png', fullPage: true });

  // Auftrag planen
  await det.getByRole('button', { name: 'Auftrag planen' }).click();
  const jd = p.getByRole('dialog', { name: 'Neuer Auftrag' });
  ok(await seen(jd), 'Auftrag planen öffnet «Neuer Auftrag»');
  ok(/Mangel M-8/.test(await jd.locator('textarea').first().inputValue()), 'Auftrag: Bemerkung mit Mangel M-8');
  await jd.getByRole('button', { name: 'Auftrag erfassen' }).click();
  ok(await toast(p, 'Auftrag am'), 'Auftrag geplant');
  d = await db(p);
  x8 = d.data.defects.find((x) => x.id === m8.id);
  ok(!!x8.job_id && d.data.jobs.some((j) => j.id === x8.job_id && j.title === 'Claude-Test Strassenlampe defekt'), 'Daten: Meldung mit Auftrag verknüpft');
  ok(await inLog(/Auftrag geplant/) && await seen(det.locator('.dffacts a', { hasText: 'Claude-Test Strassenlampe defekt' })), 'Verlauf und Link zum Auftrag');
  ok(await det.getByRole('button', { name: 'Auftrag planen' }).count() === 0, 'Nur ein Auftrag pro Meldung');
  await closeDialog(p);

  // Link auf eine Meldung
  await p.goto(URL + '#/m/maengel?id=' + m8.id);
  ok(await seen(detail(p).getByText('M-8 · Claude-Test Strassenlampe defekt')), 'Link #/m/maengel?id=… öffnet die Meldung');
  await closeDialog(p);
  ok(!(await p.evaluate(() => location.hash)).includes('id='), 'Schliessen entfernt die Meldung aus der Adresse');

  // ---------- Kategorien ----------
  await tab(p, 'Kategorien').click();
  const kc = p.locator('.dfcats');
  await kc.locator('.dfcatlist li').first().waitFor();
  ok(await kc.locator('.dfcatlist li').count() === 12, '12 Kategorien (' + await kc.locator('.dfcatlist li').count() + ')');
  await kc.locator('#mk-add').fill('Claude-Test Brunnen');
  await kc.getByRole('button', { name: 'Hinzufügen' }).click();
  await kc.locator('#mk-add').fill('claude-test brunnen');
  await kc.getByRole('button', { name: 'Hinzufügen' }).click();
  ok(await seen(kc.getByText('«claude-test brunnen» gibt es schon.')), 'Doppelte Kategorie: Hinweis');
  await kc.getByRole('button', { name: 'Claude-Test Brunnen nach oben' }).click();
  await kc.getByRole('button', { name: 'Spielplatz entfernen' }).click();
  await kc.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Kategorien gespeichert.'), 'Kategorien gespeichert');
  d = await db(p);
  const cats = d.data.defect_settings.find((x) => x.company_id === 'c1').categories;
  ok(cats.length === 12 && !cats.includes('Spielplatz') && cats.indexOf('Claude-Test Brunnen') === 10, 'Daten: neue Kategorie an Stelle 11, Spielplatz entfernt');
  await p.getByRole('button', { name: 'Mangel melden' }).first().click();
  ok(await p.locator('#df-cat option', { hasText: 'Claude-Test Brunnen' }).count() === 1 && await p.locator('#df-cat option', { hasText: 'Spielplatz' }).count() === 0, 'Melden: neue Kategorien zur Auswahl');
  await closeDialog(p);
  await p.getByRole('tab', { name: /^Meldungen/ }).click();

  // ---------- Löschen ----------
  await p.locator('#mf-q').fill('claude-test');
  await openRow(p, 'Claude-Test Strassenlampe defekt');
  await detail(p).getByRole('button', { name: 'Löschen' }).click();
  await p.getByRole('dialog', { name: 'Bitte bestätigen' }).getByRole('button', { name: 'Löschen' }).click();
  ok(await toast(p, 'Meldung M-8 gelöscht.'), 'Gelöscht');
  d = await db(p);
  ok(!byTitle(d, 'Claude-Test Strassenlampe defekt') && !d.data.defect_photos.some((x) => x.defect_id === m8.id) && !d.data.defect_events.some((x) => x.defect_id === m8.id), 'Daten: Meldung samt Fotos und Verlauf gelöscht');
  ok(d.data.jobs.some((j) => j.id === x8.job_id), 'Der geplante Auftrag bleibt bestehen');

  // ---------- Kontrollrundgang → Mängelmeldung ----------
  await p.goto(URL + '#/m/rundgaenge?ansicht=protokolle');
  await p.locator('.objpick .objlist > li > .objbtn', { hasText: 'Logistikzentrum Nord AG' }).click(); // zuerst das Objekt wählen
  await p.waitForSelector('table[aria-label="Protokolle"]');
  await p.locator('table[aria-label="Protokolle"] tbody tr').filter({ hasText: '1 Mangel' }).getByRole('button', { name: 'Nachtrunde Logistikzentrum', exact: true }).click();
  const rd = p.getByRole('dialog', { name: 'Nachtrunde Logistikzentrum', exact: true });
  ok(await seen(rd.getByRole('button', { name: 'Mängelmeldung M-1 öffnen' })), 'Protokoll: Mangel hat schon die Meldung M-1');
  await rd.getByRole('button', { name: 'Mängelmeldung M-1 öffnen' }).click();
  ok(await seen(detail(p).getByText('M-1 · Mangel bei «Halle B»')) && await seen(detail(p).getByText('Aus Kontrollrundgang')), 'Öffnet M-1 aus dem Kontrollrundgang');
  // M-1 löschen, danach im Protokoll neu erstellen
  await detail(p).getByRole('button', { name: 'Löschen' }).click();
  await p.getByRole('dialog', { name: 'Bitte bestätigen' }).getByRole('button', { name: 'Löschen' }).click();
  ok(await toast(p, 'Meldung M-1 gelöscht.'), 'M-1 gelöscht');
  await p.goto(URL + '#/m/rundgaenge?ansicht=protokolle');
  await p.waitForSelector('table[aria-label="Protokolle"]');
  await p.locator('table[aria-label="Protokolle"] tbody tr').filter({ hasText: '1 Mangel' }).getByRole('button', { name: 'Nachtrunde Logistikzentrum', exact: true }).click();
  await rd.getByRole('button', { name: 'Mängelmeldung erstellen' }).click();
  ok(await seen(detail(p).getByText(/M-\d+ · Mangel bei «Halle B»/)), 'Mängelmeldung aus dem Protokoll erstellt und geöffnet');
  d = await db(p);
  const fromScan = d.data.defects.find((x) => x.source === 'rundgang');
  ok(fromScan && fromScan.no === 9 && !!fromScan.patrol_scan_id && fromScan.place && d.data.defect_photos.some((x) => x.defect_id === fromScan.id), 'Daten: neue Nummer, mit Scan, Ort und Foto');
  ok(/aus einem Kontrollrundgang/.test(await detail(p).locator('ol.dflog').innerText()), 'Verlauf: aus einem Kontrollrundgang gemeldet');
  await closeDialog(p);
  await logout(p);

  // ---------- Techniker ----------
  await login(p, 'Techniker', false);
  await p.locator('.tiles a', { hasText: 'Mängelmeldungen' }).click();
  await p.waitForSelector('table[aria-label="Meldungen"]');
  ok(await tab(p, 'Kategorien').count() === 0, 'Techniker: keine Kategorien');
  ok(await p.getByRole('button', { name: 'CSV' }).count() === 0, 'Techniker: kein CSV');
  ok(await seen(p.locator('.dfmine', { hasText: 'Ihnen ist 1 offene Meldung' })), 'Hinweis: 1 offene Meldung zugeteilt');
  await p.locator('.dfmine').getByRole('button', { name: 'Anzeigen' }).click();
  ok(await nos(p) === 'M-4', 'Mir zugeteilt: M-4');
  let td = await openRow(p, 'Kühlraumtüre: Dichtung beschädigt');
  ok(await td.getByRole('button', { name: 'Erledigt' }).count() === 1 && await td.getByRole('button', { name: 'Ablehnen' }).count() === 0, 'Eigene Meldung: Erledigt, aber nicht ablehnen');
  ok(await td.getByRole('button', { name: 'Bearbeiten' }).count() === 0 && await td.getByRole('button', { name: 'Löschen' }).count() === 0 && await td.getByRole('button', { name: 'Auftrag planen' }).count() === 0, 'Techniker: nicht bearbeiten, löschen oder Auftrag planen');
  await td.getByRole('button', { name: 'Erledigt' }).click();
  await p.getByRole('dialog', { name: 'M-4 erledigt' }).locator('#ds-note').fill('Dichtung ersetzt.');
  await p.getByRole('dialog', { name: 'M-4 erledigt' }).getByRole('button', { name: 'Als erledigt melden' }).click();
  ok(await toast(p, 'M-4 ist erledigt.'), 'Techniker erledigt die eigene Meldung');
  ok(await td.getByRole('button', { name: 'Wieder öffnen' }).count() === 0, 'Techniker öffnet nicht wieder');
  await closeDialog(p);
  await p.getByRole('button', { name: 'Filter zurücksetzen' }).click();
  td = await openRow(p, 'Beleuchtung Parkplatz defekt');
  ok(await td.getByRole('button', { name: 'Erledigt' }).count() === 0 && await td.getByRole('button', { name: 'In Arbeit' }).count() === 0, 'Fremde Meldung: keine Statusknöpfe');
  ok(await td.locator('.dfadd').count() === 1, 'Eigene neue Meldung: Foto anhängen möglich');
  await td.locator('#df-com').fill('Claude-Test: Lampe flackert jetzt auch.');
  await td.getByRole('button', { name: 'Senden' }).click();
  ok(await seen(td.locator('ol.dflog li.kom', { hasText: 'Claude-Test: Lampe flackert jetzt auch.' })), 'Techniker kommentiert');
  await closeDialog(p);
  await p.getByRole('button', { name: 'Mangel melden' }).first().click();
  const tn = p.getByRole('dialog', { name: 'Mangel melden' });
  ok(await tn.locator('#df-who').count() === 0 && await tn.locator('#df-due').count() === 0, 'Techniker meldet ohne Zuteilung und Frist');
  await tn.locator('#df-title').fill('Claude-Test Sitzbank kaputt');
  await tn.locator('#df-place').fill('Park West');
  await tn.getByRole('button', { name: 'Melden', exact: true }).click();
  ok(await toast(p, 'Das Büro kümmert sich darum.'), 'Gemeldet: «Das Büro kümmert sich darum.»');
  d = await db(p);
  const tb = byTitle(d, 'Claude-Test Sitzbank kaputt');
  ok(tb && tb.status === 'neu' && tb.created_by === 'e2' && !tb.assignee_id && !tb.due_on, 'Daten: neu, von Marco Keller, ohne Zuteilung');
  await closeDialog(p);

  // Handy
  const m = await b.newPage({ ...devices['iPhone 13'] }); watch(m);
  await m.route('**/vectortiles*.geo.admin.ch/**', (r) => r.abort());
  await m.goto(URL); await m.getByRole('button', { name: /^Techniker/ }).click(); await m.waitForSelector('.tiles');
  await m.goto(URL + '#/m/maengel'); await m.waitForSelector('table[aria-label="Meldungen"]');
  ok(!(await overflow(m)), 'Handy: Liste ohne seitliches Scrollen');
  await m.screenshot({ path: S + 'mg5-handy.png' });
  await m.locator('table[aria-label="Meldungen"] .linkbtn').first().click();
  await m.locator('ol.dflog').waitFor();
  ok(!(await overflow(m)), 'Handy: Meldung ohne seitliches Scrollen');
  await m.close();
  await logout(p);

  // ---------- Lernende ohne Modul ----------
  await login(p, 'Lernende', false);
  ok(await p.locator('.tiles a', { hasText: 'Mängelmeldungen' }).count() === 0, 'Lernende: keine Kachel');
  await p.goto(URL + '#/m/maengel');
  ok(await seen(p.getByText('Kein Zugriff')), 'Lernende: kein Zugriff');

  console.log(errors.length ? '\n' + errors.join('\n') : '\nAlles ok');
  await b.close(); srv.close();
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
