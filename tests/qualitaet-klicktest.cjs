// Klicktest: Modul «Qualitätskontrolle» (0043_qualitaet.sql). Admin: Liste mit Kennzahlen (90 Tage), Suche (ohne Umlaute) und Status,
// Verlauf pro Objekt mit Balken und Ziellinie (Balken öffnet die Kontrolle), Link ?id=…, Vorlagen mit «Standardvorlagen einfügen» und
// eigener Vorlage (Fehler), CSV, neue Kontrolle mit Objekt zuerst und Räumen aus dem Objektbuch (Fehler), Bewerten (nochmals tippen hebt
// auf), Bemerkung und Foto zum Mangel, «Rest in Ordnung», Raum dazu und entfernen, Speichern im Hintergrund, Angaben, Abschliessen erst
// wenn alles bewertet ist, mit Unterschrift auf dem Gerät (Fehler), danach gesperrt und kompakt (nur Mängel), PDF, Nacharbeit als
// Auftrag, wieder öffnen, löschen; abgeschlossene Wohnungsabnahme mit Unterschrift. Disponentin: bearbeitet und löscht. Techniker:
// eigene offene Kontrolle bewerten, fremde nur lesen, Vorlagen nur lesen. Lernende ohne Modul: keine Kachel, kein Zugriff. Handy ohne
// seitliches Scrollen.
// Start: npm run build:demo && node tests/qualitaet-klicktest.cjs   (Bildschirmfotos: SHOTS=<ordner>)
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };
const srv = http.createServer((q, s) => {
  let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s);
}).listen(4962);
const URL = 'http://localhost:4962/index.html';
const S = (process.env.SHOTS || os.tmpdir()) + '/';
const KEY = 'trick2-demo-v31';
const PHOTO = path.join(__dirname, 'fixtures', 'bestellliste-foto.jpg');
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const watch = (p) => { p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_|net::|Requested device not found|Permission denied/.test(m.text())) errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const toast = (p, want) => seen(p.locator('.toast.on', { hasText: want }));
/** wartet, bis die Liste n Einträge hat (die Liste lädt nach dem Speichern nach) */
const counted = async (loc, n, ms = 6000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await loc.count() === n) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };
const db = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
async function login(p, label, reset = true) {
  await p.goto(URL); if (reset) { await p.evaluate(() => localStorage.clear()); await p.reload(); }
  await p.getByRole('button', { name: new RegExp('^' + label) }).click(); await p.waitForSelector('.tiles');
}
async function logout(p) {
  await p.getByRole('button', { name: 'Benutzermenü' }).click();
  await p.locator('.menu').getByRole('button', { name: 'Abmelden' }).click(); await p.waitForSelector('text=Demo-Zugänge');
}
async function opened(p, click) {
  await p.evaluate(() => { window.__w = { location: { href: '' }, close() {} }; window.open = () => window.__w; });
  await click();
  await p.waitForFunction(() => window.__w.location.href.startsWith('blob:'), null, { timeout: 15000 }).catch(() => {});
  return p.evaluate(async () => { const u = window.__w.location.href; if (!u) return null; const t = await (await fetch(u)).text(); return { head: t.slice(0, 5), size: t.length }; });
}
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const kpi = (p, l) => p.locator('.qckpis .kpi', { hasText: l }).locator('b').innerText();
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
const cards = (p) => p.locator('.qclist > li');
const tab = (p, name) => p.getByRole('tab', { name: new RegExp('^' + name) });
const dlg = (p, title) => p.getByRole('dialog').filter({ has: p.getByRole('heading', { name: title }) });
const confirmBtn = async (p, btn) => { const c = p.getByRole('dialog', { name: 'Bitte bestätigen' }); await c.waitFor(); const t = await c.innerText(); await c.getByRole('button', { name: btn }).click(); return t; };
const group = (p, area, crit) => p.getByRole('group', { name: `${area}: ${crit}` });
const rateBtn = (p, area, crit, short) => group(p, area, crit).getByRole('button', { name: short, exact: true });
const section = (p, area) => p.locator('section.qcarea', { has: p.getByRole('heading', { name: area, exact: true }) });
const saved = (p) => seen(p.locator('.qcsave', { hasText: 'Alles gespeichert' }));
const openCard = async (p, text) => { await cards(p).filter({ hasText: text }).first().locator('.linkbtn').click(); await p.waitForSelector('.qchead'); };
const toList = async (p) => { await p.getByRole('button', { name: 'Alle Kontrollen' }).click(); await p.waitForSelector('.qclist'); };
const go = async (p) => { await p.locator('.tiles a', { hasText: 'Qualitätskontrolle' }).click(); await p.waitForSelector('.qclist'); };
/** Unterschrift mit der Maus auf das Feld zeichnen */
async function sign(p, label) {
  const c = p.getByRole('dialog').locator(`canvas[aria-label="${label}"]`);
  await c.scrollIntoViewIfNeeded();
  const b = await c.boundingBox();
  await p.mouse.move(b.x + 20, b.y + b.height * 0.6); await p.mouse.down();
  for (let i = 1; i <= 12; i++) await p.mouse.move(b.x + 20 + i * 14, b.y + b.height * (i % 2 ? 0.3 : 0.7), { steps: 3 });
  await p.mouse.up();
}

(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1280, height: 900 }, acceptDownloads: true }); watch(p);

  // ---------- Admin: Liste und Kennzahlen ----------
  await login(p, 'Firmen-Admin');
  ok(await p.locator('.tiles a', { hasText: 'Qualitätskontrolle' }).count() === 1, 'Kachel «Qualitätskontrolle»');
  await go(p);
  let d = await db(p);
  const all0 = d.data.qc_checks;
  ok(await cards(p).count() === all0.length && all0.length === 8, 'Liste: alle 8 Kontrollen (' + await cards(p).count() + ')');
  const from = day(-90), now = day(0);
  const done90 = all0.filter((c) => c.status === 'abgeschlossen' && c.checked_on > from && c.checked_on <= now);
  const avg = Math.round(done90.reduce((s, c) => s + Number(c.score), 0) / done90.length * 10) / 10;
  ok(await kpi(p, 'Kontrollen (90 Tage)') === String(done90.length) && done90.length === 6, 'Kennzahl: 6 Kontrollen in 90 Tagen (ohne die ältere)');
  ok((await kpi(p, 'Durchschnitt')).replace(/\s/g, ' ') === `${avg} %`, `Kennzahl: Durchschnitt ${avg} % (${await kpi(p, 'Durchschnitt')})`);
  ok(await kpi(p, 'Ziel verfehlt') === '1' && await kpi(p, 'Offen') === '1', 'Kennzahl: 1 verfehlt, 1 offen');
  const first = await cards(p).first().innerText();
  ok(first.includes('Areal Industriestrasse') && first.includes('Offen') && /6 von 18 bewertet/.test(first), 'Neueste zuerst: Marcos offene Kontrolle (6 von 18 bewertet)');
  const san = cards(p).filter({ hasText: 'Sanitärreinigung' }).filter({ hasText: '79.2' });
  ok(await san.count() === 1 && /Ziel verfehlt/.test(await san.innerText()) && /\(Ziel 90 %\)/.test((await san.innerText()).replace(/ /g, ' ')), 'Karte: 79.2 %, Ziel 90 %, «Ziel verfehlt»');
  ok(await san.locator('.pill.red').count() === 1 && await cards(p).locator('.pill.blue').count() === 5, 'Ergebnis rot (verfehlt) und blau (erreicht), kein Grün');
  await p.locator('#qc-status').selectOption('verfehlt');
  ok(await cards(p).count() === 2, 'Status «Ziel verfehlt»: 2 (auch die ältere)');
  await p.locator('#qc-status').selectOption('offen');
  ok(await cards(p).count() === 1, 'Status «Offen»: 1');
  await p.locator('#qc-status').selectOption('alle');
  await p.locator('#qc-q').fill('geschaftshaus');
  ok(await cards(p).count() === 4, 'Suche ohne Umlaute: «geschaftshaus» (4)');
  await p.locator('#qc-q').fill('gibt es nicht');
  ok(await seen(p.getByText('Keine Kontrolle für diese Auswahl.')), 'Suche ohne Treffer');
  await p.locator('#qc-q').fill('');
  if (process.env.SHOTS) await p.screenshot({ path: S + 'qk-liste.png', fullPage: true });

  // CSV
  const [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'CSV' }).click()]);
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  ok(/^Qualitaetskontrollen_\d{4}-\d\d-\d\d\.csv$/.test(dl.suggestedFilename()) && csv.startsWith('﻿Datum;Kontrolle;Art;Objekt') && csv.trim().split('\r\n').length === 9,
    'CSV: Name, Kopfzeile, 8 Kontrollen');

  // ---------- Verlauf ----------
  await tab(p, 'Verlauf').click();
  await p.waitForSelector('.qctrend');
  ok(await p.locator('.qctrend > li').count() === 3, 'Verlauf: 3 Objekte');
  const alt = p.locator('.qctrend > li', { hasText: 'Geschäftshaus Altstadt' });
  ok(await alt.locator('.qcbar').count() === 4 && await alt.locator('.qcbar.miss').count() === 1, 'Geschäftshaus Altstadt: 4 Balken, 1 verfehlt');
  ok(await seen(alt.getByText('1× Ziel verfehlt')) && /Punkte zur vorherigen/.test(await alt.innerText()), 'Verfehlt und Veränderung zur vorherigen');
  ok(await alt.locator('.qcgoal').innerText().then((t) => t.replace(/ /g, ' ').includes('Ziel 85 %')), 'Ziellinie 85 %');
  const lab = await alt.locator('.qcbar').first().getAttribute('aria-label');
  ok(/^\d\d\.\d\d\.\d{4}: 80\.6\s%, Ziel verfehlt$/.test(lab), 'Balken mit Beschriftung für Screenreader (' + lab + ')');
  const geo = await alt.locator('.qcbar').last().evaluate((e) => { const f = e.querySelector('.qcbf').getBoundingClientRect(), v = e.querySelector('.qcbv').getBoundingClientRect(); return { above: v.bottom <= f.top + 1, h: f.height }; });
  ok(geo.above && geo.h > 50, 'Wert steht über dem Balken');
  if (process.env.SHOTS) await p.screenshot({ path: S + 'qk-verlauf.png', fullPage: true });
  await alt.locator('.qcbar').last().click();
  await p.waitForSelector('.qchead');
  ok(/[?&]id=/.test(p.url()) && /95\.8/.test(await kpi(p, 'Bewertung')), 'Balken öffnet die Kontrolle (95.8 %)');
  ok(await seen(p.locator('.qcthumb, .dfthumb img[alt^="Foto"]')), 'Mangel mit Foto');
  await p.getByRole('button', { name: 'Alle Kontrollen' }).click();
  ok(await seen(p.locator('.qctrend')), 'Zurück in den Verlauf');

  // Link ?id=… und gelöschte Kontrolle
  const abn = all0.find((c) => c.kind === 'abnahme');
  await p.goto(URL + '#/m/qualitaet?id=' + abn.id);
  await p.waitForSelector('.qchead');
  ok((await p.locator('.qchead h2').innerText()).includes('Lindenstrasse 5–9'), 'Link öffnet die Wohnungsabnahme');
  ok(await seen(p.locator('.qcsig img[alt="Unterschrift Peter Graf"]')) && await p.locator('.qcnote').innerText() === abn.note, 'Abnahme: Unterschrift Peter Graf und Bemerkung');
  ok(await p.locator('.qcb').count() === 0 && await p.locator('.qcsave').count() === 0, 'Abgeschlossen: keine Bewertungsknöpfe');
  const shortRows = await p.locator('.qcitems > li').count();
  ok(shortRows === 6 && await p.locator('.qcallok').count() === 4, 'Kompakt: nur Mängel und «nicht vorhanden» (6), sonst «Alles in Ordnung.»');
  await p.getByRole('button', { name: 'Alle Punkte zeigen' }).click();
  ok(await p.locator('.qcitems > li').count() === 56 && await p.getByRole('button', { name: 'Nur Mängel zeigen' }).getAttribute('aria-pressed') === 'true', 'Alle Punkte zeigen (56)');
  ok(await p.getByRole('button', { name: 'Nacharbeit planen' }).count() === 1, 'Abnahme mit Mängeln: Nacharbeit planen möglich');
  if (process.env.SHOTS) await p.screenshot({ path: S + 'qk-abnahme.png', fullPage: true });
  let pdf = await opened(p, () => p.getByRole('button', { name: 'PDF' }).click());
  ok(pdf && pdf.head === '%PDF-' && pdf.size > 5000, 'PDF der Abnahme (' + (pdf && pdf.size) + ')');
  await p.goto(URL + '#/m/qualitaet?id=gibt-es-nicht');
  ok(await seen(p.getByText('Diese Kontrolle gibt es nicht mehr.')), 'Unbekannter Link: «gibt es nicht mehr»');
  await p.getByRole('button', { name: 'Alle Kontrollen' }).click(); await p.waitForSelector('.qctrend');

  // ---------- Vorlagen ----------
  await tab(p, 'Vorlagen').click();
  ok(await cards(p).count() === 3, 'Vorlagen: 3');
  await p.getByRole('button', { name: 'Standardvorlagen einfügen (1)' }).click();
  ok(await toast(p, 'Standardvorlage eingefügt.'), 'Standardvorlage eingefügt (Treppenhaus)');
  ok(await counted(cards(p), 4) && await p.getByRole('button', { name: /^Standardvorlagen einfügen/ }).count() === 0, '4 Vorlagen, Knopf weg');
  await p.getByRole('button', { name: 'Neue Vorlage' }).click();
  let td = dlg(p, 'Neue Vorlage'); await td.waitFor();
  await td.locator('#qt-name').fill('Claude-Test Vorlage');
  await td.getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(td.getByText('Bitte mindestens ein Kriterium angeben.')), 'Vorlage ohne Kriterien: Hinweis');
  await td.locator('#qt-crit').fill('Boden\nGlas\nBoden\n');
  await td.locator('#qt-target').fill('40');
  await td.getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(td.getByText('Der Zielwert liegt zwischen 50 und 100 %.')), 'Zielwert 40: Hinweis');
  ok((await td.locator('label[for="qt-crit"]').innerText()).includes('(2)'), 'Doppelte Kriterien zählen einmal');
  await td.locator('#qt-target').fill('80');
  await td.locator('#qt-name').press('Enter');
  ok(await toast(p, 'Vorlage «Claude-Test Vorlage» erfasst.'), 'Vorlage erfasst (Enter im Formular)');
  d = await db(p);
  const myTpl = d.data.qc_templates.find((t) => t.name === 'Claude-Test Vorlage');
  ok(myTpl && JSON.stringify(myTpl.criteria) === '["Boden","Glas"]' && myTpl.target === 80, 'Daten: Kriterien ohne doppelte, Ziel 80');
  await cards(p).filter({ hasText: 'Claude-Test Vorlage' }).locator('.linkbtn').click();
  td = dlg(p, 'Vorlage bearbeiten'); await td.waitFor();
  await td.getByLabel(/Aktiv \(bei neuen Kontrollen/).uncheck();
  await td.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Vorlage gespeichert.') && await seen(cards(p).filter({ hasText: 'Claude-Test Vorlage' }).locator('.pill', { hasText: 'Inaktiv' })), 'Vorlage inaktiv');
  await cards(p).filter({ hasText: 'Claude-Test Vorlage' }).locator('.linkbtn').click();
  td = dlg(p, 'Vorlage bearbeiten'); await td.waitFor();
  await td.getByRole('button', { name: 'Löschen' }).click();
  ok((await confirmBtn(p, 'Löschen')).includes('Bisherige Kontrollen bleiben unverändert'), 'Vorlage löschen: Nachfrage');
  ok(await toast(p, 'Vorlage gelöscht.') && await counted(cards(p), 4), 'Vorlage gelöscht');
  if (process.env.SHOTS) await p.screenshot({ path: S + 'qk-vorlagen.png', fullPage: true });

  // ---------- Neue Kontrolle ----------
  await tab(p, 'Kontrollen').click();
  await p.locator('.kybar').getByRole('button', { name: 'Neue Kontrolle' }).click();
  const nd = dlg(p, 'Neue Kontrolle'); await nd.waitFor();
  ok(await nd.locator('#qc-tpl option').count() === 5, 'Vorlagen zur Auswahl (4 aktive + ohne)');
  const altSite = d.data.sites.find((s) => s.name === 'Geschäftshaus Altstadt');
  await nd.locator('#qc-cust').selectOption(altSite.customer_id);
  await nd.locator('#qc-site').selectOption(altSite.id);
  const fromBook = nd.getByRole('button', { name: /^Räume aus dem Objektbuch «Unterhaltsreinigung Büros» übernehmen$/ });
  ok(await seen(fromBook), 'Knopf «Räume aus dem Objektbuch … übernehmen»');
  await fromBook.click();
  const bookRooms = d.data.obj_rooms.filter((r) => r.book_id === d.data.obj_books.find((x) => x.title === 'Unterhaltsreinigung Büros').id).length;
  await nd.locator('label[for="qc-areas"]', { hasText: `(${bookRooms})` }).waitFor();
  const areasText = await nd.locator('#qc-areas').inputValue();
  ok(areasText.split('\n').length === bookRooms && bookRooms === 12 && /^\S[^\n]* · /.test(areasText), `Räume übernommen (${bookRooms}, mit Geschoss)`);
  await nd.locator('#qc-areas').fill('Claude-Test Empfang\nClaude-Test Büro\n');
  await nd.locator('#qc-crit').fill('Boden\nGlas\nAbfall');
  ok(await seen(nd.getByText('6 Punkte zu bewerten')), 'Anzahl Punkte: 2 Räume × 3 Kriterien');
  await nd.locator('#qc-title').fill('X');
  await nd.getByRole('button', { name: 'Kontrolle starten' }).click();
  ok(await seen(nd.getByText('Bitte einen Titel mit mindestens 2 Zeichen angeben.')), 'Titel zu kurz: Hinweis');
  await nd.locator('#qc-title').fill('Claude-Test Kontrolle');
  await nd.locator('#qc-target').fill('101');
  await nd.getByRole('button', { name: 'Kontrolle starten' }).click();
  ok(await seen(nd.getByText('Der Zielwert liegt zwischen 50 und 100 %.')), 'Zielwert 101: Hinweis');
  await nd.locator('#qc-target').fill('90');
  await nd.locator('#qc-crit').fill('');
  await nd.getByRole('button', { name: 'Kontrolle starten' }).click();
  ok(await seen(nd.getByText('Bitte mindestens ein Kriterium angeben.')), 'Ohne Kriterien: Hinweis');
  await nd.locator('#qc-crit').fill('Boden\nGlas\nAbfall');
  if (process.env.SHOTS) await p.screenshot({ path: S + 'qk-neu.png' });
  await nd.getByRole('button', { name: 'Kontrolle starten' }).click();
  ok(await toast(p, 'Kontrolle gestartet.'), 'Kontrolle gestartet');
  await p.waitForSelector('.qchead');
  ok((await p.locator('.qchead h2').innerText()).endsWith('· Geschäftshaus Altstadt'), 'Kontrolle offen: Objekt Kunde · Einsatzort');
  ok(await kpi(p, 'Bewertet') === '0 / 6' && await kpi(p, 'Bewertung') === '–', 'Noch nichts bewertet');
  d = await db(p);
  let mine = d.data.qc_checks.find((c) => c.title === 'Claude-Test Kontrolle');
  ok(mine && mine.status === 'offen' && mine.inspector_id === 'a1' && mine.target === 90 && mine.items.length === 2 && mine.items[0].rows.length === 3 && mine.customer_id === altSite.customer_id,
    'Daten: offen, Prüfer Reto, Ziel 90, 2 Räume × 3 Kriterien');

  // ---------- Bewerten ----------
  await p.getByRole('button', { name: 'Abschliessen' }).click();
  ok(await seen(p.getByText('Bitte zuerst alle Punkte bewerten (6 offen).')), 'Abschliessen zu früh: 6 offen');
  await rateBtn(p, 'Claude-Test Empfang', 'Boden', 'Leicht').click();
  ok(await rateBtn(p, 'Claude-Test Empfang', 'Boden', 'Leicht').getAttribute('aria-pressed') === 'true', 'Leichter Mangel gewählt');
  const note = p.getByLabel('Bemerkung Claude-Test Empfang: Boden');
  ok(await seen(note), 'Feld für die Bemerkung erscheint beim Mangel');
  await note.fill('Claude-Test Streifen');
  await section(p, 'Claude-Test Empfang').locator('.qcdef input[type=file]').setInputFiles(PHOTO);
  ok(await seen(p.locator('img[alt="Foto Claude-Test Empfang: Boden"]'), 15000), 'Foto zum Mangel');
  await rateBtn(p, 'Claude-Test Empfang', 'Glas', 'OK').click();
  await rateBtn(p, 'Claude-Test Empfang', 'Glas', 'OK').click();
  ok(await rateBtn(p, 'Claude-Test Empfang', 'Glas', 'OK').getAttribute('aria-pressed') === 'false', 'Nochmals tippen hebt die Bewertung auf');
  await section(p, 'Claude-Test Empfang').getByRole('button', { name: 'Rest in Ordnung (2)' }).click();
  ok(await rateBtn(p, 'Claude-Test Empfang', 'Abfall', 'OK').getAttribute('aria-pressed') === 'true' && await rateBtn(p, 'Claude-Test Empfang', 'Boden', 'Leicht').getAttribute('aria-pressed') === 'true',
    'Rest in Ordnung: offene Punkte OK, Mangel bleibt');
  ok(await kpi(p, 'Bewertet') === '3 / 6' && await kpi(p, 'Leichte Mängel') === '1', 'Kennzahlen: 3 / 6, 1 leichter Mangel');
  ok(await saved(p), 'Im Hintergrund gespeichert');
  d = await db(p);
  mine = d.data.qc_checks.find((c) => c.id === mine.id);
  const r0 = mine.items[0].rows[0];
  ok(r0.r === 'leicht' && r0.n === 'Claude-Test Streifen' && !!r0.p && mine.items[0].rows.every((r) => r.r), 'Daten: Mangel mit Bemerkung und Foto, Raum fertig');

  // Raum dazu und entfernen
  await p.locator('#qc-newarea').fill('Claude-Test Lift');
  await p.getByRole('button', { name: 'Raum dazu' }).click();
  ok(await seen(section(p, 'Claude-Test Lift')) && await section(p, 'Claude-Test Lift').locator('.qcbtns').count() === 3, 'Raum dazu mit denselben Kriterien');
  await p.locator('#qc-newarea').fill('Claude-Test Lift');
  await p.locator('#qc-newarea').press('Enter');
  ok(await seen(p.getByText('Den Raum «Claude-Test Lift» gibt es schon.')), 'Gleicher Raum: Hinweis');
  await p.locator('#qc-newarea').fill('');
  await rateBtn(p, 'Claude-Test Lift', 'Boden', 'n. v.').click();
  await section(p, 'Claude-Test Lift').getByRole('button', { name: 'Raum entfernen' }).click();
  ok((await confirmBtn(p, 'Entfernen')).includes('Raum «Claude-Test Lift» mit den Bewertungen entfernen?'), 'Raum mit Bewertung entfernen: Nachfrage');
  ok(await section(p, 'Claude-Test Lift').count() === 0 && await kpi(p, 'Bewertet') === '3 / 6', 'Raum entfernt');

  // Büro bewerten
  await rateBtn(p, 'Claude-Test Büro', 'Boden', 'Schwer').click();
  await section(p, 'Claude-Test Büro').getByRole('button', { name: 'Rest in Ordnung (2)' }).click();
  ok(await kpi(p, 'Bewertet') === '6 / 6' && (await kpi(p, 'Bewertung')).replace(/\s/g, ' ') === '75 %' && await kpi(p, 'Schwere Mängel') === '1', 'Alles bewertet: 75 %, 1 schwerer Mangel');
  ok(await p.locator('.qckpis .kpi', { hasText: 'Bewertung' }).locator('b.qcbad').count() === 1, 'Unter dem Ziel: Wert rot');
  if (process.env.SHOTS) await p.screenshot({ path: S + 'qk-bewerten.png', fullPage: true });

  // Angaben
  await p.getByRole('button', { name: 'Angaben' }).click();
  const ad = dlg(p, 'Angaben zur Kontrolle'); await ad.waitFor();
  await ad.locator('#qi-present').fill('Claude-Test Hauswart');
  await ad.locator('#qi-present').press('Enter');
  ok(await toast(p, 'Angaben gespeichert.') && await seen(p.locator('.qchead', { hasText: 'Anwesend: Claude-Test Hauswart' })), 'Angaben: anwesend gespeichert');
  ok(await kpi(p, 'Bewertet') === '6 / 6', 'Bewertungen bleiben nach den Angaben');

  // ---------- Abschliessen mit Unterschrift ----------
  await p.getByRole('button', { name: 'Abschliessen' }).click();
  const cd = dlg(p, 'Kontrolle abschliessen'); await cd.waitFor();
  const sum = (await cd.locator('.qcsum').innerText()).replace(/ /g, ' ');
  ok(sum.includes('75 %') && sum.includes('Ziel verfehlt'), 'Zusammenfassung: 75 %, Ziel verfehlt');
  ok(await cd.locator('#qc-pres').inputValue() === 'Claude-Test Hauswart', 'Anwesend übernommen');
  await cd.getByLabel('Kunde oder Vertretung unterschreibt auf diesem Gerät').check();
  await cd.getByRole('button', { name: 'Abschliessen' }).click();
  ok(await seen(cd.getByText('Bitte unterschreiben lassen oder «Unterschrift» ausschalten.')), 'Ohne Unterschrift: Hinweis');
  await sign(p, 'Unterschrift');
  await cd.getByRole('button', { name: 'Abschliessen' }).click();
  ok(await seen(cd.getByText('Bitte den Namen der Person angeben, die unterschreibt.')), 'Unterschrift ohne Namen: Hinweis');
  await cd.locator('#qc-signer').fill('Claude-Test Hans Muster');
  await cd.locator('#qc-note').fill('Claude-Test Bemerkung');
  await cd.getByRole('button', { name: 'Abschliessen' }).click();
  ok(await toast(p, /Kontrolle abgeschlossen: 75\s%\s–\sZiel verfehlt\./), 'Abgeschlossen: 75 % – Ziel verfehlt');
  ok(await seen(p.locator('.qcsig img[alt="Unterschrift Claude-Test Hans Muster"]')) && await p.locator('.qcnote').innerText() === 'Claude-Test Bemerkung', 'Unterschrift und Bemerkung');
  ok(await p.locator('.qcb').count() === 0 && await p.getByRole('button', { name: 'Angaben' }).count() === 0 && await p.locator('#qc-newarea').count() === 0, 'Gesperrt: nicht mehr bewerten');
  ok(await p.locator('.qcitems > li').count() === 2, 'Kompakt: nur die 2 Mängel');
  d = await db(p);
  mine = d.data.qc_checks.find((c) => c.id === mine.id);
  ok(mine.status === 'abgeschlossen' && Number(mine.score) === 75 && !!mine.sign_path && mine.signer_name === 'Claude-Test Hans Muster' && mine.closed_by === 'a1', 'Daten: abgeschlossen, 75, Unterschrift');
  pdf = await opened(p, () => p.getByRole('button', { name: 'PDF' }).click());
  ok(pdf && pdf.head === '%PDF-' && pdf.size > 5000, 'PDF mit Foto und Unterschrift (' + (pdf && pdf.size) + ')');

  // ---------- Nacharbeit ----------
  await p.getByRole('button', { name: 'Nacharbeit planen' }).click();
  const jd = p.getByRole('dialog', { name: 'Neuer Auftrag' });
  ok(await seen(jd), 'Nacharbeit planen öffnet «Neuer Auftrag»');
  const jt = await jd.locator('textarea').first().inputValue();
  ok(jt.startsWith('Nacharbeit aus «Claude-Test Kontrolle»') && jt.includes('- Claude-Test Büro · Boden: schwerer mangel') && jt.includes('Claude-Test Streifen'), 'Auftrag: Bemerkung mit den Mängeln');
  ok(await jd.locator('input').evaluateAll((els) => els.some((e) => e.value === 'Nacharbeit: Claude-Test Kontrolle')), 'Auftrag: Titel «Nacharbeit: …»');
  await jd.getByRole('button', { name: 'Auftrag erfassen' }).click();
  ok(await toast(p, 'Nacharbeit am'), 'Nacharbeit geplant');
  ok(await seen(p.locator('.qcjob a', { hasText: 'Nacharbeit: Claude-Test Kontrolle' })) && await p.getByRole('button', { name: 'Nacharbeit planen' }).count() === 0, 'Link zum Auftrag, nur einmal planen');
  d = await db(p);
  mine = d.data.qc_checks.find((c) => c.id === mine.id);
  ok(!!mine.job_id && d.data.jobs.some((j) => j.id === mine.job_id && j.customer_id === altSite.customer_id && j.site_id === altSite.id), 'Daten: Auftrag beim selben Objekt verknüpft');

  // ---------- Wieder öffnen und löschen ----------
  await p.getByRole('button', { name: 'Wieder öffnen' }).click();
  ok((await confirmBtn(p, 'Wieder öffnen')).includes('Bewertung und Unterschrift gelten dann nicht mehr'), 'Wieder öffnen: Nachfrage');
  ok(await toast(p, 'Kontrolle wieder geöffnet.') && await seen(rateBtn(p, 'Claude-Test Büro', 'Boden', 'Schwer')), 'Wieder offen: bewerten möglich');
  d = await db(p);
  mine = d.data.qc_checks.find((c) => c.id === mine.id);
  ok(mine.status === 'offen' && mine.score === null && mine.sign_path === null && mine.signer_name === '' && !!mine.job_id, 'Daten: offen, ohne Bewertung und Unterschrift, Auftrag bleibt');
  await p.getByRole('button', { name: 'Löschen' }).click();
  ok((await confirmBtn(p, 'Löschen')).includes('Kontrolle «Claude-Test Kontrolle»'), 'Löschen: Nachfrage');
  ok(await toast(p, 'Kontrolle gelöscht.'), 'Kontrolle gelöscht');
  await p.waitForSelector('.qclist');
  d = await db(p);
  ok(!d.data.qc_checks.some((c) => c.title === 'Claude-Test Kontrolle') && d.data.jobs.some((j) => j.title === 'Nacharbeit: Claude-Test Kontrolle'), 'Daten: Kontrolle weg, Auftrag bleibt');
  await logout(p);

  // ---------- Disponentin: bearbeitet und löscht ----------
  await login(p, 'Disponentin', false);
  await go(p);
  await openCard(p, '6 von 18 bewertet');
  ok(await p.locator('.qcb').count() === 72 && await p.getByRole('button', { name: 'Löschen' }).count() === 1, 'Disponentin: Marcos Kontrolle bewerten und löschen');
  await toList(p);
  await tab(p, 'Vorlagen').click();
  ok(await p.getByRole('button', { name: 'Neue Vorlage' }).count() === 1, 'Disponentin: Vorlagen bearbeiten');
  await logout(p);

  // ---------- Techniker ----------
  await login(p, 'Techniker', false);
  ok(await p.locator('.tiles a', { hasText: 'Qualitätskontrolle' }).count() === 1, 'Techniker: Kachel «Qualitätskontrolle»');
  await go(p);
  await openCard(p, '6 von 18 bewertet');
  ok(await p.locator('.qcb').count() === 72 && await p.getByRole('button', { name: 'Abschliessen' }).count() === 1, 'Techniker: eigene offene Kontrolle bewerten');
  await rateBtn(p, 'EG · Büro Disposition', 'Fenster und Glas (innen)', 'OK').click();
  ok(await saved(p), 'Techniker: gespeichert');
  d = await db(p);
  ok(d.data.qc_checks.find((c) => c.inspector_id === 'e2' && c.status === 'offen').items[0].rows[5].r === 'ok', 'Daten: Bewertung von Marco');
  ok(await p.getByRole('button', { name: 'Löschen' }).count() === 1 && await p.getByRole('button', { name: 'Wieder öffnen' }).count() === 0, 'Techniker: eigene offene Kontrolle löschen');
  await toList(p);
  await openCard(p, 'Wohnungsabnahme');
  ok(await p.getByRole('button', { name: /^(Löschen|Wieder öffnen|Nacharbeit planen|Angaben)$/ }).count() === 0 && await p.getByRole('button', { name: 'PDF' }).count() === 1,
    'Techniker: fremde Kontrolle nur lesen (PDF)');
  await toList(p);
  await tab(p, 'Vorlagen').click();
  ok(await p.getByRole('button', { name: 'Neue Vorlage' }).count() === 0 && await cards(p).locator('.linkbtn').count() === 0 && await seen(cards(p).first()), 'Techniker: Vorlagen nur lesen');
  await logout(p);

  // ---------- Lernende ohne Modul ----------
  await login(p, 'Lernende', false);
  ok(await p.locator('.tiles a', { hasText: 'Qualitätskontrolle' }).count() === 0, 'Lernende: keine Kachel');
  await p.goto(URL + '#/m/qualitaet');
  ok(await seen(p.getByText('Kein Zugriff')), 'Lernende: kein Zugriff');
  await logout(p);

  // ---------- Handy ----------
  const ph = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); watch(ph);
  await ph.goto(URL); await ph.evaluate(() => localStorage.clear()); await ph.reload();
  await ph.getByRole('button', { name: /^Firmen-Admin/ }).click(); await ph.waitForSelector('.tiles');
  await ph.goto(URL + '#/m/qualitaet'); await ph.waitForSelector('.qclist');
  ok(!await overflow(ph), 'Handy: Liste ohne seitliches Scrollen');
  if (process.env.SHOTS) await ph.screenshot({ path: S + 'qk-handy.png', fullPage: true });
  await tab(ph, 'Verlauf').click(); await ph.waitForSelector('.qctrend');
  ok(!await overflow(ph), 'Handy: Verlauf ohne seitliches Scrollen');
  await tab(ph, 'Kontrollen').click();
  await openCard(ph, '6 von 18 bewertet');
  ok(!await overflow(ph), 'Handy: Bewerten ohne seitliches Scrollen');
  const btn = await ph.locator('.qcb').first().boundingBox();
  ok(btn.height >= 36, 'Handy: Bewertungsknöpfe gross genug (' + Math.round(btn.height) + ' px)');
  if (process.env.SHOTS) await ph.screenshot({ path: S + 'qk-handy-bewerten.png' });
  await ph.getByRole('button', { name: 'Angaben' }).click();
  ok(!await overflow(ph), 'Handy: Angaben ohne seitliches Scrollen');

  await b.close(); srv.close();
  console.log(errors.length ? '\nERRORS:\n' + errors.join('\n') : '\nERRORS: keine');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
