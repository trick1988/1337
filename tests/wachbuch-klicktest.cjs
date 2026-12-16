// Klicktest: Modul «Wachbuch» (0038_wachbuch.sql). Admin: Kennzahlen, ungelesene Übergabe anzeigen und als gelesen bestätigen, Filter
// (Art, Objekt, Person, Suche ohne Umlaute, Zeitraum), CSV, Bericht als PDF (für den Kunden), Eintrag festhalten (Pflichtfeld, Objekt,
// Kategorie, Priorität, beigezogen, Foto, Nummer und Person aus der Datenbank), früheren Zeitpunkt (höchstens 7 Tage), Dienstbeginn,
// Detail mit Nachtrag, Kundenbericht aus/ein, Stornieren mit Grund, PDF eines Eintrags, Link #/m/wachbuch?id=…, Dienstanweisungen
// (bestätigen, neu, neue Fassung muss neu bestätigt werden, löschen). Techniker: erfasst und storniert nur eigene, frische Einträge,
// kein CSV, keine Anweisungen anlegen, bestätigt die Übergabe. Lernende ohne Modul: keine Kachel, kein Zugriff. Handy ohne seitliches Scrollen.
// Start: npm run build:demo && node tests/wachbuch-klicktest.cjs   (Bildschirmfotos: SHOTS=<ordner>)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };
const srv = http.createServer((q, s) => {
  let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s);
}).listen(4982);
const URL = 'http://localhost:4982/index.html';
const S = (process.env.SHOTS || os.tmpdir()) + '/';
const KEY = 'trick2-demo-v27';
const PHOTO = path.join(__dirname, 'fixtures', 'bestellliste-foto.jpg');
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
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
async function opened(p, click) {
  await p.evaluate(() => { window.__w = { location: { href: '' }, close() {} }; window.open = () => window.__w; });
  await click();
  await p.waitForFunction(() => window.__w.location.href.startsWith('blob:'), null, { timeout: 15000 }).catch(() => {});
  return p.evaluate(async () => { const u = window.__w.location.href; if (!u) return null; const t = await (await fetch(u)).text(); return { head: t.slice(0, 5), size: t.length }; });
}
const kpi = (p, l) => p.locator('.kpi', { hasText: l }).locator('b').innerText();
const items = (p) => p.locator('.wblist > li');
const count = async (p) => Number((await p.locator('.toolbar .muted.small', { hasText: /Eintr/ }).innerText()).split(' ')[0]);
const dlg = (p, title) => p.getByRole('dialog', { name: title });
const detail = (p) => p.getByRole('dialog').filter({ has: p.locator('ol.dflog') });
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
const dayCH = (iso) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' });
const todayCH = () => dayCH(new Date().toISOString());
const entry = (d, title) => d.data.guard_entries.filter((x) => x.title === title).sort((a, b) => b.no - a.no)[0];
const open = async (p, title) => { const btn = p.locator('.wblist').getByRole('button', { name: title, exact: true }); await btn.first().click(); await detail(p).waitFor(); };

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const p = await ctx.newPage(); watch(p);

  // ---------- Admin: Übersicht ----------
  await login(p, 'Firmen-Admin');
  ok(await p.locator('.tiles a', { hasText: 'Wachbuch' }).count() === 1, 'Kachel «Wachbuch»');
  await p.locator('.tiles a', { hasText: 'Wachbuch' }).click();

  // ---------- Objekt zuerst wählen ----------
  const pick = p.locator('.objpick');
  ok(await seen(pick.getByRole('heading', { name: 'Für welches Objekt führen Sie das Wachbuch?' })), 'Zuerst die Frage nach dem Objekt');
  ok(await p.locator('.wbbar').count() === 0 && await p.locator('.wblist').count() === 0, 'Vor der Wahl keine Einträge und keine Knöpfe');
  let d = await db(p);
  ok(await pick.locator('.objsec').last().locator('.objlist > li > .objbtn').count() === d.data.customers.length, `Alle ${d.data.customers.length} Objekte zur Wahl`);
  await pick.locator('#obj-q').fill('seeblick');
  ok(await pick.locator('.objsec').last().locator('.objlist > li > .objbtn').count() === 1, 'Suche im Objekt-Verzeichnis: «seeblick» findet das Hotel');
  await p.screenshot({ path: S + 'wb0-objekt-wahl.png', fullPage: true });
  await pick.locator('.objbtn', { hasText: 'Hotel Seeblick AG' }).click();
  ok(await seen(p.locator('.objbar', { hasText: 'Hotel Seeblick AG' })), 'Leiste zeigt das gewählte Objekt');
  await p.waitForSelector('.wblist');
  const hotel = d.data.customers.find((c) => c.name === 'Hotel Seeblick AG');
  const hotelEntries = d.data.guard_entries.filter((x) => x.customer_id === hotel.id).length;
  ok(hotelEntries > 0 && await count(p) === hotelEntries, `Nur die ${hotelEntries} Einträge des Hotels`);
  ok(await items(p).filter({ hasText: 'Logistikzentrum' }).count() === 0, 'Keine Einträge anderer Objekte');
  ok(await p.locator('#wf-obj').count() === 0, 'Kein Objekt-Filter, solange ein Objekt gewählt ist');
  await p.getByRole('button', { name: 'Neuer Eintrag' }).first().click();
  ok(await dlg(p, 'Eintrag im Wachbuch').locator('#wb-cust').inputValue() === hotel.id, 'Neuer Eintrag: Objekt vorausgefüllt');
  await dlg(p, 'Eintrag im Wachbuch').getByRole('button', { name: 'Abbrechen' }).click();
  await p.getByRole('tab', { name: /Dienstanweisungen/ }).click();
  const hotelOrders = d.data.guard_orders.filter((o) => o.customer_id === hotel.id);
  ok(hotelOrders.length > 0 && await seen(p.getByRole('button', { name: hotelOrders[0].title, exact: true })), 'Dienstanweisungen des Hotels');
  const others = d.data.guard_orders.filter((o) => o.customer_id !== hotel.id).map((o) => o.title);
  let none = true; for (const t of others) if (await p.getByRole('button', { name: t, exact: true }).count()) none = false;
  ok(others.length > 0 && none, 'Keine Dienstanweisungen anderer Objekte');
  await p.getByRole('tab', { name: 'Einträge' }).click();
  await p.reload();
  ok(await seen(p.locator('.objbar', { hasText: 'Hotel Seeblick AG' })), 'Nach neu laden gilt die Wahl weiter');
  await p.locator('.objbar').getByRole('button', { name: 'Objekt wechseln' }).click();
  ok(await seen(pick), '«Objekt wechseln» zeigt wieder die Auswahl');
  await pick.getByRole('button', { name: 'Alle Objekte anzeigen' }).click();
  ok(await seen(p.locator('.objbar', { hasText: 'Alle Objekte' })), 'Einsatzleitung: «Alle Objekte»');
  await p.waitForSelector('.wblist');
  d = await db(p);
  const live = d.data.guard_entries.filter((x) => !x.voided_at);
  const today = live.filter((x) => dayCH(x.occurred_at) === todayCH()).length;
  ok(await kpi(p, 'Heute') === String(today), `Kennzahl Heute: ${today} Einträge`);
  ok(await kpi(p, 'Kritisch (7 Tage)') === '2', 'Kennzahl: 2 kritische in 7 Tagen (ohne stornierte)');
  ok(await kpi(p, 'Übergaben zu lesen') === '1', 'Kennzahl: 1 Übergabe zu lesen');
  ok(await kpi(p, 'Anweisungen zu bestätigen') === '1', 'Kennzahl: 1 Dienstanweisung zu bestätigen');
  ok(await p.getByRole('tab', { name: /Dienstanweisungen/ }).locator('.cnt').innerText() === '1', 'Reiter Dienstanweisungen mit Zahl 1');
  ok(await count(p) === d.data.guard_entries.length, `Liste: alle ${d.data.guard_entries.length} Einträge der letzten 7 Tage`);
  ok(await seen(p.locator('.wbdayh', { hasText: /^Heute, / })), 'Tage mit Überschrift «Heute, …»');
  ok(await items(p).filter({ hasText: 'Doppelt erfasst' }).count() === 0 && await items(p).filter({ has: p.locator('.pill', { hasText: 'Storniert' }) }).count() === 1, 'Stornierter Eintrag bleibt sichtbar, markiert');
  ok(await items(p).filter({ hasText: 'Brandmeldealarm Küche' }).locator('.pill', { hasText: 'Feuerwehr' }).count() === 1, 'Beigezogen: Feuerwehr als Etikett');
  ok(await items(p).filter({ has: p.getByRole('button', { name: 'Getränkelieferung erst um 19 Uhr' }) }).locator('.pill', { hasText: 'Intern' }).count() === 1, 'Information: «Intern» (nicht im Kundenbericht)');
  await p.screenshot({ path: S + 'wb1-liste.png', fullPage: true });

  // ---------- Ungelesene Übergabe ----------
  ok(await seen(p.locator('.dfmine', { hasText: '1 Übergabe' })), 'Hinweis «1 Übergabe noch nicht gelesen»');
  await p.locator('.dfmine').getByRole('button', { name: 'Anzeigen' }).click();
  ok(await count(p) === 1 && await items(p).first().locator('.pill', { hasText: 'Ungelesen' }).count() === 1, 'Nur die ungelesene Übergabe');
  await items(p).first().getByRole('button', { name: 'Übergabe' }).first().click();
  await detail(p).waitFor();
  ok(await detail(p).getByText('noch von niemandem').count() === 1, 'Detail: «Gelesen: noch von niemandem»');
  await detail(p).getByRole('button', { name: 'Gelesen' }).click();
  ok(await toast(p, 'Als gelesen bestätigt.'), 'Übergabe als gelesen bestätigt');
  ok(await seen(detail(p).locator('.wbreads', { hasText: 'Reto Meier' })), 'Detail: «Gelesen: Reto Meier (…)»');
  ok(await detail(p).getByRole('button', { name: 'Gelesen' }).count() === 0, 'Knopf «Gelesen» verschwindet');
  await detail(p).getByRole('button', { name: 'Schliessen' }).click();
  ok(await seen(p.locator('.kpi', { hasText: 'Übergaben zu lesen' }).locator('b', { hasText: '0' })), 'Kennzahl jetzt 0');
  d = await db(p);
  ok(d.data.guard_entry_notes.filter((n) => n.kind === 'gelesen' && n.profile_id === 'a1').length === 3, 'Gelesen im Verlauf gespeichert (Person a1)');
  await p.getByRole('button', { name: 'Alle Einträge' }).click();

  // ---------- Filter ----------
  const all = await count(p);
  await p.selectOption('#wf-kind', 'vorkommnis');
  ok(await count(p) === 2, 'Filter Art: 2 Vorkommnisse');
  await p.selectOption('#wf-kind', '');
  await p.selectOption('#wf-obj', { label: 'Hotel Seeblick AG' });
  ok(await count(p) === 7, 'Filter Objekt: 7 Einträge Hotel Seeblick');
  await p.selectOption('#wf-obj', '');
  await p.selectOption('#wf-who', { label: 'Marco Keller' });
  ok(await count(p) === 6, 'Filter Person: 6 Einträge von Marco Keller');
  await p.selectOption('#wf-who', 'ich');
  ok(await count(p) === 0 && await seen(p.getByText('Keine Einträge für diese Auswahl.')), 'Von mir: noch keine');
  await p.selectOption('#wf-who', '');
  await p.fill('#wf-q', 'kuche');
  ok(await count(p) === 2, 'Suche ohne Umlaute: «kuche» findet «Küche» (Vorkommnis und Übergabe)');
  await p.fill('#wf-q', 'kuche dampf');
  ok(await count(p) === 1 && await items(p).first().innerText().then((t) => t.includes('Brandmeldealarm Küche')), 'Mehrere Wörter: nur der Eintrag mit beiden');
  await p.getByRole('button', { name: 'Filter zurücksetzen' }).click();
  ok(await count(p) === all, 'Filter zurücksetzen');
  await p.selectOption('#wf-period', 'heute');
  ok(await count(p) === today, 'Zeitraum Heute');
  await p.selectOption('#wf-period', '7');

  // ---------- CSV und Bericht ----------
  const [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'CSV' }).click()]);
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  ok(/^Wachbuch_.*\.csv$/.test(dl.suggestedFilename()) && csv.charCodeAt(0) === 0xFEFF && csv.split('\r\n').filter(Boolean).length === all + 1 && csv.includes('Brandmeldealarm Küche'), 'CSV mit BOM, Kopfzeile und allen Einträgen');
  await p.getByRole('button', { name: 'Bericht (PDF)' }).click();
  const rd = dlg(p, 'Bericht aus dem Wachbuch');
  await rd.waitFor();
  ok(await rd.getByRole('checkbox', { name: /Für den Kunden/ }).isDisabled(), 'Für den Kunden erst mit gewähltem Objekt');
  ok(await rd.getByRole('checkbox', { name: 'Kontrollrundgänge aufnehmen' }).isChecked(), 'Kontrollrundgänge aufnehmen (Admin hat das Modul)');
  await rd.locator('#wr-cust').selectOption({ label: 'Logistikzentrum Nord AG' });
  await rd.getByRole('checkbox', { name: /Für den Kunden/ }).check();
  await p.screenshot({ path: S + 'wb2-bericht.png' });
  const rep = await opened(p, () => rd.getByRole('button', { name: 'PDF erstellen' }).click());
  ok(rep && rep.head === '%PDF-' && rep.size > 5000, 'Bericht für den Kunden als PDF (' + (rep && rep.size) + ' Zeichen)');
  ok(await rd.count() === 0, 'Dialog schliesst nach dem Erstellen');
  await p.getByRole('button', { name: 'Bericht (PDF)' }).click();
  await rd.locator('#wr-from').fill('2026-12-20'); await rd.locator('#wr-to').fill('2026-12-01');
  await rd.getByRole('button', { name: 'PDF erstellen' }).click();
  ok(await seen(rd.getByText('Bitte einen gültigen Zeitraum wählen')), 'Bericht: «von» nach «bis» abgelehnt');
  await rd.getByRole('button', { name: 'Abbrechen' }).click();

  // ---------- Eintrag festhalten ----------
  await p.getByRole('button', { name: 'Neuer Eintrag' }).click();
  const nd = dlg(p, 'Eintrag im Wachbuch');
  await nd.waitFor();
  ok(await nd.getByRole('radio', { name: 'Vorkommnis' }).getAttribute('aria-checked') === 'true', 'Art Vorkommnis vorgewählt');
  await nd.getByRole('button', { name: 'Festhalten' }).click();
  ok(await seen(nd.getByText('Bitte einen kurzen Titel angeben')), 'Ohne Titel: Hinweis');
  await nd.locator('#wb-cust').selectOption({ label: 'Logistikzentrum Nord AG' });
  await nd.locator('#wb-site').selectOption({ label: 'Areal Industriestrasse' });
  await nd.locator('#wb-title').fill('Claude-Test Aufbruchspuren Tor 2');
  await nd.locator('#wb-body').fill('Kratzspuren am Schloss von Tor 2. Fotos gemacht, Disposition informiert.');
  await nd.locator('#wb-cat').selectOption('Einbruch / Einbruchversuch');
  await nd.getByRole('radio', { name: 'Kritisch' }).click();
  await nd.getByRole('checkbox', { name: 'Polizei' }).check();
  await nd.locator('input[type=file][multiple]').setInputFiles(PHOTO);
  ok(await seen(nd.getByRole('img', { name: 'Neues Foto 1' })), 'Foto angehängt');
  await nd.getByRole('checkbox', { name: 'Ist früher geschehen' }).check();
  const eight = new Date(Date.now() - 8 * 864e5);
  const loc = (t) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(t).replace(' ', 'T');
  await nd.locator('#wb-when').fill(loc(eight));
  await nd.getByRole('button', { name: 'Festhalten' }).click();
  ok(await seen(nd.getByText('höchstens 7 Tage zurückliegen')), 'Mehr als 7 Tage zurück: abgelehnt');
  await nd.locator('#wb-when').fill(loc(new Date(Date.now() - 45 * 60e3)));
  await p.screenshot({ path: S + 'wb3-eintrag.png' });
  await nd.getByRole('button', { name: 'Festhalten' }).click();
  ok(await toast(p, /Vorkommnis W-14 im Wachbuch festgehalten\./), 'Festgehalten als W-14');
  d = await db(p);
  const ne = entry(d, 'Claude-Test Aufbruchspuren Tor 2');
  ok(ne && ne.no === 14 && ne.person_name === 'Reto Meier' && ne.created_by === 'a1' && ne.object_name === 'Logistikzentrum Nord AG · Areal Industriestrasse', 'Nummer, Person und Objekt aus der Datenbank');
  ok(ne && ne.priority === 'kritisch' && ne.category === 'Einbruch / Einbruchversuch' && JSON.stringify(ne.services) === '["polizei"]' && ne.customer_visible, 'Priorität, Kategorie, Polizei, im Kundenbericht');
  ok(ne && Date.parse(ne.created_at) - Date.parse(ne.occurred_at) > 40 * 60e3, 'Zeitpunkt früher als die Erfassung');
  ok(d.data.guard_entry_photos.filter((x) => x.entry_id === ne?.id).length === 1, 'Foto gespeichert');
  const li = items(p).filter({ hasText: 'Claude-Test Aufbruchspuren Tor 2' });
  ok(await seen(li.getByText(/erfasst \d\d:\d\d/)), 'Liste: «erfasst um …» bei späterem Eintrag');
  ok(await kpi(p, 'Kritisch (7 Tage)') === '3', 'Kennzahl kritisch jetzt 3');

  // Dienstbeginn: Art und Titel vorgewählt, Objekt gemerkt
  await p.locator('.wbbar').getByRole('button', { name: 'Dienstbeginn' }).click();
  await nd.waitFor();
  ok(await nd.getByRole('radio', { name: 'Dienstbeginn' }).getAttribute('aria-checked') === 'true' && await nd.locator('#wb-title').inputValue() === 'Dienstbeginn', 'Dienstbeginn: Art und Titel vorgegeben');
  ok(await nd.locator('#wb-cat').count() === 0 && await nd.getByRole('checkbox', { name: 'Polizei' }).count() === 0, 'Dienstbeginn: ohne Kategorie und Beigezogen');
  ok(await nd.locator('#wb-site option:checked').innerText() === 'Areal Industriestrasse', 'Letztes Objekt wird vorgeschlagen');
  await nd.getByRole('button', { name: 'Festhalten' }).click();
  ok(await toast(p, 'Dienstbeginn W-15 im Wachbuch festgehalten.'), 'Dienstbeginn W-15');

  // ---------- Detail: Nachtrag, Kundenbericht, Stornieren, PDF ----------
  await open(p, 'Claude-Test Aufbruchspuren Tor 2');
  const det = detail(p);
  ok(await seen(det.getByRole('button', { name: /gross ansehen/ })), 'Detail: Foto');
  ok(await det.getByText('Einbruch / Einbruchversuch').count() >= 1 && await det.getByText('Polizei').count() >= 1, 'Detail: Kategorie und Polizei');
  await det.getByRole('button', { name: 'Festhalten' }).isDisabled().then((x) => ok(x, 'Nachtrag: ohne Text kein Festhalten'));
  await det.locator('#wb-note').fill('Polizei hat Spuren gesichert, Rapport-Nr. 12345.');
  await det.getByRole('button', { name: 'Festhalten' }).click();
  ok(await toast(p, 'Nachtrag festgehalten'), 'Nachtrag festgehalten');
  ok(await seen(det.locator('ol.dflog li.kom', { hasText: 'Rapport-Nr. 12345' })), 'Nachtrag im Verlauf');
  await det.getByRole('button', { name: 'Im Kundenbericht ausblenden' }).click();
  ok(await seen(det.getByRole('button', { name: 'Im Kundenbericht zeigen' })), 'Im Kundenbericht ausgeblendet');
  ok(await seen(det.locator('ol.dflog', { hasText: 'Im Kundenbericht ausgeblendet' })), 'Verlauf: «Im Kundenbericht ausgeblendet»');
  const one = await opened(p, () => det.getByRole('button', { name: 'PDF' }).click());
  ok(one && one.head === '%PDF-' && one.size > 3000, 'PDF des Eintrags (' + (one && one.size) + ' Zeichen)');
  await det.getByRole('button', { name: 'Stornieren' }).click();
  await det.locator('.wbvoid').getByRole('button', { name: 'Stornieren' }).click();
  ok(await seen(det.getByText('Bitte den Grund für das Stornieren angeben.')), 'Stornieren ohne Grund: Hinweis');
  await det.locator('#wb-void').fill('Falsches Tor gewählt, siehe neuer Eintrag.');
  await det.locator('.wbvoid').getByRole('button', { name: 'Stornieren' }).click();
  ok(await toast(p, 'storniert'), 'Storniert');
  ok(await seen(det.locator('.pill', { hasText: 'Storniert' })) && await det.getByRole('button', { name: 'Stornieren' }).count() === 0, 'Detail: «Storniert», kein zweites Stornieren');
  await p.screenshot({ path: S + 'wb4-detail.png' });
  d = await db(p);
  const vx = d.data.guard_entries.find((x) => x.id === ne.id);
  ok(vx.voided_at && vx.void_reason === 'Falsches Tor gewählt, siehe neuer Eintrag.' && vx.voided_by === 'a1' && !vx.customer_visible && vx.title === ne.title, 'Storno mit Grund; Eintrag selbst unverändert');
  ok(['nachtrag', 'kunde_aus', 'storno'].every((k) => d.data.guard_entry_notes.some((n) => n.entry_id === ne.id && n.kind === k && n.person_name === 'Reto Meier')), 'Verlauf: Nachtrag, Kundenbericht aus, Storno');
  await det.getByRole('button', { name: 'Schliessen' }).click();
  ok(await kpi(p, 'Kritisch (7 Tage)') === '2', 'Stornierter zählt nicht mehr als kritisch');

  // Link auf einen Eintrag
  const bma = entry(d, 'Brandmeldealarm Küche');
  await p.goto(URL + '#/m/wachbuch?id=' + bma.id);
  ok(await seen(p.getByRole('dialog', { name: /W-2 · Brandmeldealarm Küche/ })), 'Link öffnet den Eintrag direkt');
  ok(await seen(detail(p).locator('ol.dflog li.kom', { hasText: 'Haustechnik prüft' })), 'Nachtrag der Einsatzleitung sichtbar');
  await detail(p).getByRole('button', { name: 'Schliessen' }).click();

  // ---------- Dienstanweisungen ----------
  await p.getByRole('tab', { name: /Dienstanweisungen/ }).click();
  ok(await seen(p.locator('.wborders li', { hasText: 'Nachtdienst Logistikzentrum' }).locator('.pill', { hasText: 'Zu bestätigen' })), 'Nachtdienst: zu bestätigen');
  ok(await p.locator('.wborders li', { hasText: 'Tagdienst Hotel Seeblick' }).locator('.pill', { hasText: 'Bestätigt' }).count() === 1, 'Tagdienst: bestätigt');
  await p.getByRole('button', { name: 'Nachtdienst Logistikzentrum' }).click();
  const od = dlg(p, 'Nachtdienst Logistikzentrum');
  await od.waitFor();
  ok(await od.getByText('Fassung 2', { exact: false }).count() >= 1 && await seen(od.getByRole('button', { name: 'Alarmplan Logistikzentrum.pdf' })), 'Fassung 2 mit Anhang');
  ok(await seen(od.getByText(/Noch nicht bestätigt: .*Reto Meier.*Sandra Meier/)), 'Noch nicht bestätigt: Reto Meier, Sandra Meier');
  await od.getByRole('button', { name: 'Gelesen und verstanden' }).click();
  ok(await toast(p, 'Gelesen und verstanden bestätigt.'), 'Dienstanweisung bestätigt');
  ok(await seen(od.getByText(/Reto Meier \(\d\d\.\d\d\.\d{4}/)), 'Bestätigung mit Datum');
  await od.getByRole('button', { name: 'Schliessen' }).click();
  ok(await seen(p.locator('.wborders li', { hasText: 'Nachtdienst Logistikzentrum' }).locator('.pill', { hasText: 'Bestätigt' })), 'Nachtdienst jetzt bestätigt');
  ok(await p.getByRole('tab', { name: /Dienstanweisungen/ }).locator('.cnt').count() === 0, 'Reiter ohne Zahl');
  // neue Dienstanweisung
  await p.getByRole('button', { name: 'Neue Dienstanweisung' }).click();
  const nod = dlg(p, 'Neue Dienstanweisung');
  await nod.getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(nod.getByText('Bitte das Objekt (Kunde) wählen.')), 'Ohne Objekt: Hinweis');
  await nod.locator('#da-cust').selectOption({ label: 'Hotel Seeblick AG' });
  await nod.locator('#da-title').fill('Claude-Test Schliessrunde');
  await nod.locator('#da-body').fill('Ab 23 Uhr alle Aussentüren prüfen.');
  await nod.getByRole('button', { name: 'Speichern' }).click();
  const co = dlg(p, 'Claude-Test Schliessrunde');
  ok(await seen(co), 'Neue Dienstanweisung gespeichert und geöffnet');
  ok(await seen(co.getByText(/Fassung 1/)), 'Fassung 1');
  await co.getByRole('button', { name: 'Gelesen und verstanden' }).click();
  ok(await toast(p, 'Gelesen und verstanden bestätigt.'), 'Eigene Anweisung bestätigt');
  await co.getByRole('button', { name: 'Bearbeiten' }).click();
  const ed = dlg(p, 'Dienstanweisung bearbeiten');
  await ed.locator('#da-body').fill('Ab 22 Uhr alle Aussentüren und das Personalhaus prüfen.');
  await ed.getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(p.locator('.wborders li', { hasText: 'Claude-Test Schliessrunde' }).getByText(/Fassung 2/)), 'Geänderter Text: Fassung 2');
  ok(await seen(p.locator('.wborders li', { hasText: 'Claude-Test Schliessrunde' }).locator('.pill', { hasText: 'Zu bestätigen' })), 'Neue Fassung muss neu bestätigt werden');
  d = await db(p);
  const go = d.data.guard_orders.find((x) => x.title === 'Claude-Test Schliessrunde');
  ok(go && go.version === 2 && go.created_by === 'a1' && d.data.guard_order_acks.some((a) => a.order_id === go.id && a.version === 1), 'Fassung 2; Bestätigung der 1. Fassung bleibt erhalten');
  await p.getByRole('button', { name: 'Claude-Test Schliessrunde' }).click();
  await co.getByRole('button', { name: 'Löschen' }).click();
  await p.getByRole('dialog', { name: 'Bitte bestätigen' }).getByRole('button', { name: 'Löschen' }).click();
  ok(await toast(p, 'Dienstanweisung gelöscht.'), 'Dienstanweisung gelöscht');
  d = await db(p);
  ok(!d.data.guard_orders.some((x) => x.title === 'Claude-Test Schliessrunde') && !d.data.guard_order_acks.some((a) => a.order_id === go.id), 'Mit den Bestätigungen gelöscht');
  await p.screenshot({ path: S + 'wb5-anweisungen.png' });
  await logout(p);

  // ---------- Techniker ----------
  await login(p, 'Techniker', false);
  ok(await p.locator('.tiles a', { hasText: 'Wachbuch' }).count() === 1, 'Techniker: Kachel «Wachbuch»');
  await p.goto(URL + '#/m/wachbuch');
  // eigener Auftrag von heute: Objekt und Einsatzort in einem Schritt
  const tj = p.locator('.objpick .objsec', { hasText: 'Ihre Aufträge heute' }).locator('.objbtn');
  ok(await seen(tj.filter({ hasText: 'Kontrollgang Aussenbereich' })), 'Techniker: eigene Aufträge von heute zur Wahl');
  await tj.filter({ hasText: 'Kontrollgang Aussenbereich' }).click();
  ok(await seen(p.locator('.objbar', { hasText: 'Logistikzentrum Nord AG · Areal Industriestrasse' })), 'Auftrag gewählt: Objekt und Einsatzort');
  await p.waitForSelector('.wblist');
  d = await db(p);
  const lz = d.data.customers.find((c) => c.name === 'Logistikzentrum Nord AG');
  const area = d.data.sites.find((x) => x.name === 'Areal Industriestrasse');
  const lzEntries = d.data.guard_entries.filter((x) => x.customer_id === lz.id && (!x.site_id || x.site_id === area.id)).length;
  ok(lzEntries > 0 && await count(p) === lzEntries, `Nur die ${lzEntries} Einträge dieses Einsatzorts`);
  await p.locator('.wbbar').getByRole('button', { name: 'Übergabe' }).click();
  ok(await nd.locator('#wb-cust').inputValue() === lz.id && await nd.locator('#wb-site').inputValue() === area.id, 'Übergabe: Objekt und Einsatzort vorausgefüllt');
  await nd.getByRole('button', { name: 'Abbrechen' }).click();
  await p.locator('.objbar').getByRole('button', { name: 'Objekt wechseln' }).click();
  await p.locator('.objpick').getByRole('button', { name: 'Alle Objekte anzeigen' }).click();
  await p.waitForSelector('.wblist');
  ok(await p.getByRole('button', { name: 'CSV' }).count() === 0, 'Techniker: kein CSV');
  ok(await kpi(p, 'Übergaben zu lesen') === '0', 'Techniker: eigene Übergabe muss er nicht lesen');
  ok(await kpi(p, 'Anweisungen zu bestätigen') === '1', 'Techniker: 1 Dienstanweisung zu bestätigen (Hotel)');
  ok(await items(p).filter({ hasText: 'Intern' }).count() === 0, 'Techniker: keine «Intern»-Etiketten');
  await open(p, 'Brandmeldealarm Küche');
  ok(await detail(p).getByRole('button', { name: 'Stornieren' }).count() === 0 && await detail(p).getByRole('button', { name: /Im Kundenbericht/ }).count() === 0, 'Fremder Eintrag: kein Stornieren, kein Kundenbericht');
  ok(await detail(p).getByRole('button', { name: 'Gelesen' }).count() === 1, 'Fremder Eintrag: «Gelesen» möglich');
  await detail(p).getByRole('button', { name: 'Schliessen' }).click();
  await open(p, 'Licht Halle C brennt');
  ok(await detail(p).getByRole('button', { name: 'Stornieren' }).count() === 0, 'Eigener, älterer Eintrag: kein Stornieren mehr (nur 30 Minuten)');
  ok(await detail(p).locator('input[type=file]').count() === 0, 'Eigener, älterer Eintrag: keine Fotos mehr');
  await detail(p).getByRole('button', { name: 'Schliessen' }).click();
  await p.locator('.wbbar').getByRole('button', { name: 'Übergabe' }).click();
  await nd.waitFor();
  ok(await nd.locator('#wb-title').inputValue() === 'Schichtübergabe' && !(await nd.getByRole('checkbox', { name: 'Im Bericht für den Kunden' }).isChecked()), 'Übergabe: Titel vorgegeben, nicht im Kundenbericht');
  await nd.locator('#wb-cust').selectOption({ label: 'Logistikzentrum Nord AG' });
  await nd.locator('#wb-body').fill('Claude-Test: alles ruhig, Funkgerät 2 geladen.');
  await nd.getByRole('button', { name: 'Festhalten' }).click();
  ok(await toast(p, 'Übergabe W-16 im Wachbuch festgehalten.'), 'Techniker: Übergabe W-16');
  await open(p, 'Schichtübergabe');
  ok(await detail(p).getByRole('button', { name: 'Gelesen' }).count() === 0, 'Eigene Übergabe: kein «Gelesen»');
  ok(await detail(p).getByRole('button', { name: 'Stornieren' }).count() === 1, 'Eigener frischer Eintrag: Stornieren möglich');
  await detail(p).getByRole('button', { name: 'Stornieren' }).click();
  await detail(p).locator('#wb-void').fill('Claude-Test: falsches Objekt');
  await detail(p).locator('.wbvoid').getByRole('button', { name: 'Stornieren' }).click();
  ok(await toast(p, 'storniert'), 'Techniker storniert den eigenen frischen Eintrag');
  await detail(p).getByRole('button', { name: 'Schliessen' }).click();
  await p.getByRole('tab', { name: /Dienstanweisungen/ }).click();
  ok(await p.getByRole('button', { name: 'Neue Dienstanweisung' }).count() === 0, 'Techniker: keine neuen Dienstanweisungen');
  await p.getByRole('button', { name: 'Tagdienst Hotel Seeblick' }).click();
  const td = dlg(p, 'Tagdienst Hotel Seeblick');
  ok(await td.getByRole('button', { name: 'Bearbeiten' }).count() === 0 && await td.getByRole('button', { name: 'Löschen' }).count() === 0, 'Techniker: Anweisung nicht bearbeiten oder löschen');
  ok(await td.getByText('Noch nicht bestätigt').count() === 0, 'Techniker: sieht nicht, wer noch nicht bestätigt hat');
  await td.getByRole('button', { name: 'Gelesen und verstanden' }).click();
  ok(await toast(p, 'Gelesen und verstanden bestätigt.'), 'Techniker bestätigt die Anweisung');
  await td.getByRole('button', { name: 'Schliessen' }).click();

  // Handy
  const m = await ctx.newPage(); watch(m); await m.setViewportSize({ width: 390, height: 844 });
  await m.goto(URL + '#/m/wachbuch'); await m.waitForSelector('.wblist');
  ok(!(await overflow(m)), 'Handy: Liste ohne seitliches Scrollen');
  await m.getByRole('button', { name: 'Neuer Eintrag' }).click(); await dlg(m, 'Eintrag im Wachbuch').waitFor();
  ok(!(await overflow(m)), 'Handy: Eintrag ohne seitliches Scrollen');
  await m.screenshot({ path: S + 'wb6-handy.png' });
  await m.close();
  await logout(p);

  // ---------- Lernende ohne Modul ----------
  await login(p, 'Lernende', false);
  ok(await p.locator('.tiles a', { hasText: 'Wachbuch' }).count() === 0, 'Lernende: keine Kachel');
  await p.goto(URL + '#/m/wachbuch');
  ok(await seen(p.getByText('Kein Zugriff')), 'Lernende: kein Zugriff');

  console.log(errors.length ? '\n' + errors.join('\n') : '\nAlles ok');
  await b.close(); srv.close();
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
