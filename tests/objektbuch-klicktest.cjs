// Klicktest: Modul «Objektbuch» (0042_objektbuch.sql). Admin: Liste mit Suche (ohne Umlaute) und inaktiven Objektbüchern, Detail mit
// Kennzahlen (Räume, Fläche, Stunden, Preis), Raum bearbeiten und entfernen, neues Objektbuch zu einem Kunden, Räume einzeln (mit
// «Speichern + weiterer Raum» und Fehlern) und aus Excel einfügen (Vorschau, Fehler mit Zeile), Standardleistungen übernehmen, eigene
// Leistung mit Schnellwahl und Wochentagen (Zeit je Raum), Leistung ändern und entfernen, Wochenplan pro Tag, Kalkulation (Fehler,
// Preis auf 5 Rappen), Leistungsverzeichnis mit und ohne Preis und Arbeitsplan (PDF), Raumbuch und Leistungen (CSV), Kopie mit Räumen,
// Leistungen und Kalkulation, inaktiv setzen, löschen mit allem. Disponentin: bearbeitet und löscht. Techniker: liest nur, ohne
// Kalkulation und Preis. Lernende ohne Modul: keine Kachel, kein Zugriff. Handy ohne seitliches Scrollen.
// Start: npm run build:demo && node tests/objektbuch-klicktest.cjs   (Bildschirmfotos: SHOTS=<ordner>)
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };
const srv = http.createServer((q, s) => {
  let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s);
}).listen(4967);
const URL = 'http://localhost:4967/index.html';
const S = (process.env.SHOTS || os.tmpdir()) + '/';
const KEY = 'trick2-demo-v29';
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const watch = (p) => { p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_|net::|Requested device not found|Permission denied/.test(m.text())) errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); };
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
const kpi = (p, l) => p.locator('.obkpis .kpi', { hasText: l }).locator('b').innerText();
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
const cards = (p) => p.locator('.oblist > li');
const tab = (p, name) => p.getByRole('tab', { name: new RegExp('^' + name) });
const dlg = (p, title) => p.getByRole('dialog').filter({ has: p.getByRole('heading', { name: title }) });
const confirmBtn = async (p, btn) => { const c = p.getByRole('dialog', { name: 'Bitte bestätigen' }); await c.waitFor(); const t = await c.innerText(); await c.getByRole('button', { name: btn }).click(); return t; };
const bookOf = (d, title) => d.data.obj_books.find((b) => b.title === title);
const roomsOf = (d, id) => d.data.obj_rooms.filter((r) => r.book_id === id);
const tasksOf = (d, id) => d.data.obj_tasks.filter((t) => t.book_id === id);
const openBook = async (p, name) => { await cards(p).filter({ hasText: name }).locator('.linkbtn').click(); await p.waitForSelector('.obhead'); await p.waitForSelector('.obkpis'); };
const toList = async (p) => { await p.getByRole('button', { name: 'Alle Objektbücher' }).click(); await p.waitForSelector('.oblist'); };

(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1280, height: 900 } }); watch(p);

  // ---------- Admin: Liste ----------
  await login(p, 'Firmen-Admin');
  ok(await p.locator('.tiles a', { hasText: 'Objektbuch' }).count() === 1, 'Kachel «Objektbuch»');
  await p.locator('.tiles a', { hasText: 'Objektbuch' }).click(); await p.waitForSelector('.oblist');
  ok(await cards(p).count() === 2, 'Liste: 2 aktive Objektbücher (' + await cards(p).count() + ')');
  await p.getByLabel('Inaktive zeigen').check();
  ok(await cards(p).count() === 3 && await seen(cards(p).filter({ hasText: 'Bauendreinigung Neubau' }).locator('.pill', { hasText: 'Inaktiv' })), 'Inaktive zeigen: 3, mit «Inaktiv»');
  await p.getByLabel('Inaktive zeigen').uncheck();
  await p.locator('#ob-q').fill('geschaftshaus');
  ok(await cards(p).count() === 1 && (await cards(p).first().innerText()).includes('Geschäftshaus Altstadt'), 'Suche ohne Umlaute: «geschaftshaus»');
  await p.locator('#ob-q').fill('gibt es nicht');
  ok(await seen(p.getByText('Kein Objektbuch für diese Suche.')), 'Suche ohne Treffer');
  await p.locator('#ob-q').fill('');
  if (process.env.SHOTS) await p.screenshot({ path: S + 'ob-liste.png' });

  // ---------- Admin: Detail ----------
  await openBook(p, 'Geschäftshaus Altstadt');
  ok(await tab(p, 'Leistungen').getAttribute('aria-selected') === 'true', 'Detail öffnet bei den Leistungen');
  let d = await db(p);
  const A = d.data.obj_books.find((x) => x.object_name.includes('Geschäftshaus Altstadt'));
  ok(await kpi(p, 'Räume') === '12' && await kpi(p, 'Fläche') === '274.5 m²', 'Kennzahlen: 12 Räume, 274.5 m²');
  ok(/^Fr\. 2’\d{3}\.\d{2}|^Fr\. 2’\d{3}\.–/.test(await kpi(p, 'Preis pro Monat')), 'Kennzahl Preis pro Monat (' + await kpi(p, 'Preis pro Monat') + ')');
  const hours0 = Number(await kpi(p, 'Stunden pro Monat'));
  ok(hours0 > 20 && hours0 < 80, 'Stunden pro Monat (' + hours0 + ')');
  ok(await p.locator('section.card', { has: p.locator('h3', { hasText: /^Ganzes Objekt/ }) }).count() === 1 && await p.locator('section.card', { has: p.locator('h3', { hasText: /^Alle Büros \(4 Räume\)/ }) }).count() === 1,
    'Leistungen nach Geltung: «Ganzes Objekt», «Alle Büros (4 Räume)»');
  ok(await seen(p.locator('.obtasks tr', { hasText: 'Kühlschrank leeren und reinigen' }).getByText('alle 2 Wochen (Fr)')), 'Intervall «alle 2 Wochen (Fr)»');
  ok(await seen(p.locator('.obtasks tr', { hasText: 'Gläser abräumen' }).getByText('nach Bedarf')), 'Intervall «nach Bedarf»');
  if (process.env.SHOTS) await p.screenshot({ path: S + 'ob-leistungen.png', fullPage: true });

  // Raum bearbeiten und entfernen
  await tab(p, 'Räume').click();
  ok(await p.locator('section.card h3', { hasText: /^EG/ }).count() === 1 && await p.locator('section.card h3', { hasText: /^1\. OG/ }).count() === 1 && await p.locator('section.card h3', { hasText: /^Ohne Geschoss/ }).count() === 1,
    'Räume pro Geschoss: EG, 1. OG, ohne Geschoss');
  await p.getByRole('button', { name: 'Büro 1 bearbeiten' }).click();
  let m = dlg(p, 'Büro 1 bearbeiten'); await m.waitFor();
  ok(await m.locator('#ob-area').inputValue() === '24.5', 'Raum bearbeiten: Fläche 24.5');
  await m.locator('#ob-area').fill('abc'); await m.getByRole('button', { name: 'Speichern', exact: true }).click();
  ok(await seen(m.getByText('Bitte die Fläche als Zahl in m² angeben')), 'Fehler: Fläche keine Zahl');
  await m.locator('#ob-area').fill('30'); await m.getByRole('button', { name: 'Speichern', exact: true }).click();
  ok(await toast(p, 'Büro 1 gespeichert.'), 'Toast «Büro 1 gespeichert.»');
  ok(await seen(p.locator('.obkpis .kpi', { hasText: 'Fläche' }).getByText('280 m²')), 'Fläche jetzt 280 m²');
  ok(Number(await kpi(p, 'Stunden pro Monat')) > hours0, 'Mehr Fläche: mehr Stunden (Leistungswert)');
  const nTasks = tasksOf(await db(p), A.id).length;
  await p.getByRole('button', { name: 'Sitzungszimmer entfernen' }).click();
  const ct = await confirmBtn(p, 'Entfernen');
  ok(/Raum «Sitzungszimmer» entfernen\? Die Leistung nur für diesen Raum geht mit\./.test(ct), 'Nachfrage nennt die Leistung des Raums');
  ok(await toast(p, 'Sitzungszimmer entfernt.'), 'Toast «Sitzungszimmer entfernt.»');
  d = await db(p);
  ok(roomsOf(d, A.id).length === 11 && tasksOf(d, A.id).length === nTasks - 1 && await kpi(p, 'Räume') === '11', 'Raum und seine Leistung entfernt (11 Räume)');
  await toList(p);

  // ---------- Admin: neues Objektbuch ----------
  await p.getByRole('button', { name: 'Neues Objektbuch' }).click();
  m = dlg(p, 'Neues Objektbuch'); await m.waitFor();
  await m.locator('#ob-title').fill('x'); await m.getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(m.getByText('Bitte einen Titel angeben')), 'Fehler: Titel zu kurz');
  await m.locator('#ob-title').fill('Unterhaltsreinigung Praxis');
  const cust = await m.locator('#ob-cust option').nth(1).getAttribute('value');
  const custName = (await m.locator('#ob-cust option').nth(1).innerText()).trim();
  await m.locator('#ob-cust').selectOption(cust);
  await m.locator('#ob-hours').fill('Mo–Fr ab 18.30 Uhr');
  await m.locator('#ob-access').fill('Badge beim Empfang abholen');
  ok(await seen(m.getByText('Keine Alarm- oder Türcodes eintragen.')), 'Hinweis: keine Codes im Objektbuch');
  await m.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Objektbuch erfasst. Erfassen Sie jetzt die Räume.'), 'Toast «Objektbuch erfasst …»');
  await p.waitForSelector('.obhead');
  ok((await p.locator('.obhead h2').innerText()).startsWith(custName), 'Neues Objektbuch zeigt den Kunden (' + custName + ')');
  ok(await tab(p, 'Räume').getAttribute('aria-selected') === 'true', 'Leeres Objektbuch öffnet bei den Räumen');
  d = await db(p);
  const N = bookOf(d, 'Unterhaltsreinigung Praxis');
  ok(N && N.customer_id === cust && N.object_name.startsWith(custName) && N.created_by === 'a1', 'Gespeichert mit Kunde und Objekt (von der Datenbank)');

  // Räume einzeln
  await p.getByRole('button', { name: 'Raum erfassen' }).first().click();
  m = dlg(p, 'Raum erfassen'); await m.waitFor();
  await m.getByRole('button', { name: 'Speichern', exact: true }).click();
  ok(await seen(m.getByText('Bitte den Raum angeben')), 'Fehler: Raum fehlt');
  await m.locator('#ob-room').fill('Empfang'); await m.locator('#ob-kind').selectOption('empfang'); await m.locator('#ob-area').fill('20'); await m.locator('#ob-cover').selectOption('stein');
  await m.getByRole('button', { name: 'Speichern + weiterer Raum' }).click();
  ok(await toast(p, 'Empfang erfasst.'), 'Toast «Empfang erfasst.»');
  ok(await m.locator('#ob-room').inputValue() === '' && await m.locator('#ob-floor').inputValue() === 'EG' && await m.getByRole('button', { name: 'Fertig' }).count() === 1, 'Weiterer Raum: Name leer, Geschoss bleibt, «Fertig»');
  await m.locator('#ob-room').fill('Behandlung 1'); await m.locator('#ob-kind').selectOption('praxis'); await m.locator('#ob-area').fill('18,5');
  await m.getByRole('button', { name: 'Speichern', exact: true }).click();
  ok(await toast(p, 'Behandlung 1 erfasst.'), 'Toast «Behandlung 1 erfasst.»');
  await m.waitFor({ state: 'detached' });
  d = await db(p);
  ok(JSON.stringify(roomsOf(d, N.id).map((r) => [r.floor, r.name, r.kind, r.area, r.cover])) === JSON.stringify([['EG', 'Empfang', 'empfang', 20, 'stein'], ['EG', 'Behandlung 1', 'praxis', 18.5, 'stein']]),
    'Zwei Räume gespeichert (18,5 → 18.5, Belag bleibt für den nächsten Raum) ' + JSON.stringify(roomsOf(d, N.id).map((r) => [r.name, r.cover])));

  // Räume einfügen (aus Excel)
  await p.getByRole('button', { name: 'Räume einfügen' }).click();
  m = dlg(p, 'Räume einfügen'); await m.waitFor();
  await m.locator('#ob-import').fill('EG\tWC Patienten\t\t6\tPlatten\n1. OG\tBehandlung 2\tPraxis\t16\tLinoleum\n1. OG\tLabor\t\t12\t\n1. OG\t\tBüro\t10');
  ok(await seen(m.getByText('Zeile 4: Raumname fehlt.')), 'Fehler mit Zeilennummer');
  ok(await m.locator('tbody tr').count() === 3 && await seen(m.locator('tbody tr', { hasText: 'WC Patienten' }).getByText('Sanitär / WC')), 'Vorschau: 3 Räume, Raumart aus dem Namen');
  await m.getByRole('button', { name: '3 Räume einfügen' }).click();
  ok(await toast(p, '3 Räume eingefügt.'), 'Toast «3 Räume eingefügt.»');
  ok(await kpi(p, 'Räume') === '5' && await kpi(p, 'Fläche') === '72.5 m²', 'Jetzt 5 Räume, 72.5 m²');
  d = await db(p);
  ok(roomsOf(d, N.id).find((r) => r.name === 'Labor')?.kind === 'praxis', 'Labor als Praxisraum erkannt');

  // Standardleistungen
  await tab(p, 'Leistungen').click();
  ok(await seen(p.getByText('Noch keine Leistungen.')), 'Noch keine Leistungen');
  await p.getByRole('button', { name: 'Standardleistungen' }).first().click();
  m = dlg(p, 'Standardleistungen'); await m.waitFor();
  const legends = await m.locator('fieldset.obcat legend').allInnerTexts();
  ok(JSON.stringify(legends) === JSON.stringify(['Ganzes Objekt', 'Alle Eingänge / Empfang (1 Raum)', 'Alle Sanitärräume (1 Raum)', 'Alle Praxisräume (3 Räume)']), 'Vorschläge für die Raumarten im Objekt (' + legends.join(', ') + ')');
  const all = await m.locator('fieldset.obcat input[type=checkbox]').count();
  ok(all > 8 && await m.locator('fieldset.obcat input[type=checkbox]:checked').count() === all, 'Alle vorgeschlagen (' + all + ')');
  await m.locator('label.check', { hasText: 'Kontrollgang, Mängel melden' }).locator('input').uncheck();
  await m.getByRole('button', { name: `${all - 1} Leistungen übernehmen` }).click();
  ok(await toast(p, `${all - 1} Leistungen übernommen.`), `Toast «${all - 1} Leistungen übernommen.»`);
  d = await db(p);
  ok(tasksOf(d, N.id).length === all - 1 && !tasksOf(d, N.id).some((t) => t.title === 'Kontrollgang, Mängel melden'), 'Übernommen ohne den abgewählten Kontrollgang');
  await p.getByRole('button', { name: 'Standardleistungen' }).first().click();
  m = dlg(p, 'Standardleistungen'); await m.waitFor();
  ok(await m.locator('fieldset.obcat input[type=checkbox]:checked').count() === 1 && await seen(m.locator('label.check', { hasText: 'Kontrollgang' }).locator('input:checked')), 'Zweites Mal: nur noch, was fehlt');
  await m.getByRole('button', { name: 'Abbrechen' }).click();

  // Eigene Leistung mit Schnellwahl und Wochentagen
  await p.getByRole('button', { name: 'Leistung erfassen' }).first().click();
  m = dlg(p, 'Leistung erfassen'); await m.waitFor();
  ok(await m.getByRole('button', { name: '1× pro Woche' }).getAttribute('aria-pressed') === 'true', 'Neu: «1× pro Woche» vorgewählt');
  await m.getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(m.getByText('Bitte die Leistung beschreiben')), 'Fehler: Leistung fehlt');
  await m.locator('#ob-scope').selectOption({ label: 'Alle Praxisräume (3 Räume)' });
  await m.locator('#ob-ttitle').fill('Liegen desinfizieren');
  await m.getByRole('button', { name: '2× pro Woche' }).click();
  ok(await m.getByRole('button', { name: '2× pro Woche' }).getAttribute('aria-pressed') === 'true', 'Schnellwahl «2× pro Woche» markiert');
  await m.getByRole('button', { name: 'Freitag' }).click();
  ok((await m.locator('.obiv legend').innerText()).includes('3× pro Woche (Mo, Do, Fr)') && await m.getByRole('button', { name: '2× pro Woche' }).getAttribute('aria-pressed') === 'false',
    'Tag dazu: «3× pro Woche (Mo, Do, Fr)»');
  ok(await m.locator('label[for=ob-min]').innerText() === 'Minuten je Raum', 'Raumart: «Minuten je Raum»');
  await m.locator('#ob-min').fill('4');
  ok((await m.locator('.obhint').innerText()).includes('Zeit pro Ausführung 12 min'), 'Vorschau: 4 min × 3 Räume = 12 min');
  await m.locator('#ob-tnotes').fill('Flächendesinfektion, Einwirkzeit beachten');
  await m.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, '«Liegen desinfizieren» erfasst.'), 'Toast «Liegen desinfizieren» erfasst.');
  d = await db(p);
  let L = tasksOf(d, N.id).find((t) => t.title === 'Liegen desinfizieren');
  ok(L && L.room_kind === 'praxis' && L.room_id === null && L.freq === 'woche' && L.times === 3 && JSON.stringify(L.days) === '[1,4,5]' && L.minutes === 4, 'Gespeichert: Praxisräume, 3× pro Woche Mo, Do, Fr, 4 min');
  ok(await seen(p.locator('.obtasks tr', { hasText: 'Liegen desinfizieren' }).getByText('12 min')), 'In der Liste: 12 min pro Ausführung');

  // ändern auf «alle 2 Wochen» und eine Leistung entfernen
  await p.getByRole('button', { name: 'Liegen desinfizieren bearbeiten' }).click();
  m = dlg(p, 'Leistung bearbeiten'); await m.waitFor();
  ok(await m.locator('#ob-scope').inputValue() === 'k:praxis' && await m.locator('#ob-ttitle').inputValue() === 'Liegen desinfizieren', 'Bearbeiten: Werte geladen');
  await m.getByRole('button', { name: 'alle 2 Wochen' }).click();
  await m.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, '«Liegen desinfizieren» gespeichert.'), 'Toast «… gespeichert.»');
  d = await db(p); L = tasksOf(d, N.id).find((t) => t.title === 'Liegen desinfizieren');
  ok(L.every === 2 && L.times === 1 && JSON.stringify(L.days) === '[1]', 'Jetzt alle 2 Wochen am Montag');
  const nN = tasksOf(d, N.id).length;
  await p.getByRole('button', { name: 'Sauberlaufzone saugen entfernen' }).click();
  ok((await confirmBtn(p, 'Entfernen')).includes('Leistung «Sauberlaufzone saugen» entfernen?'), 'Nachfrage vor dem Entfernen');
  ok(await toast(p, 'Leistung entfernt.'), 'Toast «Leistung entfernt.»');
  ok(tasksOf(await db(p), N.id).length === nN - 1, 'Leistung entfernt');

  // Wochenplan
  await tab(p, 'Wochenplan').click();
  const days = await p.locator('.obdaybtn b').allInnerTexts();
  ok(JSON.stringify(days) === JSON.stringify(['Mo', 'Di', 'Mi', 'Do', 'Fr']), 'Wochenplan: Mo bis Fr (' + days.join(',') + ')');
  await p.getByRole('button', { name: 'Montag' }).click();
  ok(await p.getByRole('button', { name: 'Montag' }).getAttribute('aria-pressed') === 'true' && await seen(p.locator('h3.wbdayh', { hasText: /^Montag/ })), 'Montag gewählt');
  ok(await seen(p.locator('.obplan li', { hasText: 'Liegen desinfizieren' }).getByText('Alle Praxisräume (3 Räume) · alle 2 Wochen (Mo)')), 'Montag: Liegen desinfizieren alle 2 Wochen');
  await p.getByRole('button', { name: 'Dienstag' }).click();
  ok(await p.locator('.obplan li', { hasText: 'Liegen desinfizieren' }).count() === 0 && await p.locator('section[aria-label=Wochenplan] .obplan li').count() > 3, 'Dienstag: ohne Liegen, mit den täglichen Arbeiten');
  ok(await seen(p.locator('section[aria-label="Periodische Arbeiten"]')), 'Periodische Arbeiten');
  if (process.env.SHOTS) await p.screenshot({ path: S + 'ob-wochenplan.png', fullPage: true });

  // Kalkulation
  await tab(p, 'Kalkulation').click();
  await p.locator('#ob-rate').fill('abc'); await p.getByRole('button', { name: 'Kalkulation speichern' }).click();
  ok(await seen(p.getByText('Bitte den Stundensatz in Franken angeben')), 'Fehler: Stundensatz keine Zahl');
  await p.locator('#ob-rate').fill('48.50'); await p.locator('#ob-extra').fill('400'); await p.getByRole('button', { name: 'Kalkulation speichern' }).click();
  ok(await seen(p.getByText('Bitte den Zuschlag in Prozent angeben (−50 bis 300)')), 'Fehler: Zuschlag zu hoch');
  await p.locator('#ob-extra').fill('12'); await p.locator('#ob-mat').fill('60'); await p.locator('#ob-cnotes').fill('Offerte Januar');
  await p.getByRole('button', { name: 'Kalkulation speichern' }).click();
  ok(await toast(p, 'Kalkulation gespeichert.'), 'Toast «Kalkulation gespeichert.»');
  d = await db(p);
  const K = d.data.obj_calc.find((c) => c.book_id === N.id);
  ok(K && K.rate === 48.5 && K.extra_pct === 12 && K.material === 60 && K.notes === 'Offerte Januar' && K.updated_by === 'a1', 'Kalkulation gespeichert (48.50, 12 %, 60)');
  const month = (await p.locator('.obsum tfoot tr').first().locator('td').last().innerText()).trim();
  ok(/^Fr\. [\d’]+\.(\d[05]|–)$/.test(month) && await kpi(p, 'Preis pro Monat') === month, 'Preis pro Monat auf 5 Rappen, gleich wie die Kennzahl (' + month + ')');
  ok(await p.getByRole('button', { name: 'Kalkulation speichern' }).isDisabled(), 'Ohne Änderung: Speichern gesperrt');
  if (process.env.SHOTS) await p.screenshot({ path: S + 'ob-kalkulation.png', fullPage: true });

  // PDF und CSV
  await p.getByRole('button', { name: 'Leistungsverzeichnis (PDF)' }).click();
  m = dlg(p, 'Leistungsverzeichnis (PDF)'); await m.waitFor();
  ok(await seen(m.getByText(`Mit Preis: zusätzlich der Pauschalpreis von ${month} pro Monat`)), 'Auswahl: mit oder ohne Preis');
  let pdf = await opened(p, () => m.getByRole('button', { name: 'Mit Preis' }).click());
  ok(pdf && pdf.head === '%PDF-' && pdf.size > 3000, 'Leistungsverzeichnis mit Preis (PDF)');
  await p.getByRole('button', { name: 'Leistungsverzeichnis (PDF)' }).click();
  pdf = await opened(p, () => dlg(p, 'Leistungsverzeichnis (PDF)').getByRole('button', { name: 'Ohne Preis' }).click());
  ok(pdf && pdf.head === '%PDF-', 'Leistungsverzeichnis ohne Preis (PDF)');
  pdf = await opened(p, () => p.getByRole('button', { name: 'Arbeitsplan (PDF)' }).click());
  ok(pdf && pdf.head === '%PDF-' && pdf.size > 3000, 'Arbeitsplan (PDF)');
  await tab(p, 'Räume').click();
  let [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Raumbuch (CSV)' }).click()]);
  let csv = fs.readFileSync(await dl.path(), 'utf8');
  ok(/^Raumbuch_.+\.csv$/.test(dl.suggestedFilename()) && csv.startsWith('﻿Geschoss;Raum;Raumart;Fläche m²;Bodenbelag;Bemerkung') && csv.includes('EG;WC Patienten;Sanitär / WC;6.00;Platten / Stein;'), 'Raumbuch (CSV)');
  await tab(p, 'Leistungen').click();
  [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Leistungen (CSV)' }).click()]);
  csv = fs.readFileSync(await dl.path(), 'utf8');
  ok(csv.includes('Alle Praxisräume (3 Räume);Liegen desinfizieren;alle 2 Wochen (Mo);12.0;'), 'Leistungen (CSV)');

  // Objekt
  await tab(p, 'Objekt').click();
  ok(await seen(p.locator('dl.obinfo div', { hasText: 'Zutritt, Schlüssel, Alarm' }).getByText('Badge beim Empfang abholen')), 'Objekt: Zutritt');

  // Kopie
  const nRooms = roomsOf(await db(p), N.id).length, nTasks2 = tasksOf(await db(p), N.id).length;
  await p.getByRole('button', { name: 'Kopie erstellen' }).click();
  ok(await toast(p, 'Kopie erstellt: «Unterhaltsreinigung Praxis (Kopie)».'), 'Toast «Kopie erstellt …»');
  await p.waitForFunction(() => document.querySelector('.obhead .muted')?.textContent?.startsWith('Unterhaltsreinigung Praxis (Kopie)'));
  d = await db(p);
  const Kp = bookOf(d, 'Unterhaltsreinigung Praxis (Kopie)');
  ok(Kp && roomsOf(d, Kp.id).length === nRooms && tasksOf(d, Kp.id).length === nTasks2 && d.data.obj_calc.some((c) => c.book_id === Kp.id && c.rate === 48.5), 'Kopie mit Räumen, Leistungen und Kalkulation');
  const kRooms = new Set(roomsOf(d, Kp.id).map((r) => r.id));
  ok(tasksOf(d, Kp.id).every((t) => !t.room_id || kRooms.has(t.room_id)), 'Leistungen der Kopie zeigen auf die neuen Räume');
  ok(await kpi(p, 'Preis pro Monat') === month, 'Kopie: gleicher Preis');

  // inaktiv setzen und löschen
  await p.getByRole('button', { name: 'Bearbeiten', exact: true }).click();
  m = dlg(p, 'Objektbuch bearbeiten'); await m.waitFor();
  await m.getByLabel('Aktiv').uncheck(); await m.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Objektbuch gespeichert.'), 'Toast «Objektbuch gespeichert.»');
  ok(await seen(p.locator('.obhead .pill', { hasText: 'Inaktiv' })), 'Kopie ist inaktiv');
  await toList(p);
  ok(await cards(p).filter({ hasText: '(Kopie)' }).count() === 0, 'Inaktive Kopie nicht in der Liste');
  await p.getByLabel('Inaktive zeigen').check();
  await openBook(p, '(Kopie)');
  await p.getByRole('button', { name: 'Löschen' }).click();
  ok((await confirmBtn(p, 'Löschen')).includes('Objektbuch «Unterhaltsreinigung Praxis (Kopie)»'), 'Nachfrage vor dem Löschen');
  ok(await toast(p, 'Objektbuch gelöscht.'), 'Toast «Objektbuch gelöscht.»');
  await p.waitForSelector('.oblist');
  d = await db(p);
  ok(!d.data.obj_books.some((x) => x.id === Kp.id) && !roomsOf(d, Kp.id).length && !tasksOf(d, Kp.id).length && !d.data.obj_calc.some((c) => c.book_id === Kp.id), 'Gelöscht mit Räumen, Leistungen und Kalkulation');
  ok(bookOf(d, 'Unterhaltsreinigung Praxis') && roomsOf(d, N.id).length === nRooms, 'Original bleibt');
  await logout(p);

  // ---------- Disponentin: bearbeitet und löscht ----------
  await login(p, 'Disponentin', false);
  await p.locator('.tiles a', { hasText: 'Objektbuch' }).click(); await p.waitForSelector('.oblist');
  await openBook(p, 'Areal Industriestrasse');
  ok(await p.getByRole('button', { name: 'Bearbeiten', exact: true }).count() === 1 && await p.getByRole('button', { name: 'Löschen' }).count() === 1 && await tab(p, 'Kalkulation').count() === 1,
    'Disponentin: bearbeiten, löschen, Kalkulation');
  await logout(p);

  // ---------- Techniker: liest nur ----------
  await login(p, 'Techniker', false);
  ok(await p.locator('.tiles a', { hasText: 'Objektbuch' }).count() === 1, 'Techniker: Kachel «Objektbuch»');
  await p.locator('.tiles a', { hasText: 'Objektbuch' }).click(); await p.waitForSelector('.oblist');
  ok(await p.getByRole('button', { name: 'Neues Objektbuch' }).count() === 0, 'Techniker: kein neues Objektbuch');
  await openBook(p, 'Geschäftshaus Altstadt');
  ok(await p.getByRole('button', { name: /^(Bearbeiten|Löschen|Kopie erstellen)$/ }).count() === 0, 'Techniker: nicht bearbeiten, kopieren oder löschen');
  ok(await tab(p, 'Kalkulation').count() === 0 && await p.locator('.obkpis .kpi', { hasText: 'Preis' }).count() === 0, 'Techniker: ohne Kalkulation und Preis');
  ok(await p.getByRole('button', { name: 'Leistung erfassen' }).count() === 0 && await p.locator('.obrowact').count() === 0, 'Techniker: keine Leistung erfassen, ändern oder entfernen');
  await tab(p, 'Räume').click();
  ok(await p.getByRole('button', { name: 'Raum erfassen' }).count() === 0 && await p.getByRole('button', { name: 'Raumbuch (CSV)' }).count() === 1, 'Techniker: Räume lesen, Raumbuch (CSV)');
  await tab(p, 'Wochenplan').click();
  ok(await p.locator('.obdaybtn').count() >= 5, 'Techniker: Wochenplan');
  pdf = await opened(p, () => p.getByRole('button', { name: 'Leistungsverzeichnis (PDF)' }).click());
  ok(pdf && pdf.head === '%PDF-' && await dlg(p, 'Leistungsverzeichnis (PDF)').count() === 0, 'Techniker: Leistungsverzeichnis gleich ohne Preis');
  d = await db(p);
  ok(d.data.obj_calc.length > 0, '(Kalkulation bleibt in den Daten)');
  await logout(p);

  // ---------- Lernende ohne Modul ----------
  await login(p, 'Lernende', false);
  ok(await p.locator('.tiles a', { hasText: 'Objektbuch' }).count() === 0, 'Lernende: keine Kachel');
  await p.goto(URL + '#/m/objektbuch');
  ok(await seen(p.getByText('Kein Zugriff')), 'Lernende: kein Zugriff');
  await logout(p);

  // ---------- Handy ----------
  const ph = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); watch(ph);
  await ph.goto(URL); await ph.evaluate(() => localStorage.clear()); await ph.reload();
  await ph.getByRole('button', { name: /^Firmen-Admin/ }).click(); await ph.waitForSelector('.tiles');
  await ph.goto(URL + '#/m/objektbuch'); await ph.waitForSelector('.oblist');
  ok(!await overflow(ph), 'Handy: Liste ohne seitliches Scrollen');
  await openBook(ph, 'Geschäftshaus Altstadt');
  ok(!await overflow(ph), 'Handy: Leistungen ohne seitliches Scrollen');
  const thead = await ph.locator('.obtasks thead').first().evaluate((e) => getComputedStyle(e).position);
  ok(thead === 'absolute', 'Handy: Leistungen als Liste');
  if (process.env.SHOTS) await ph.screenshot({ path: S + 'ob-handy.png' });
  await tab(ph, 'Räume').click();
  ok(!await overflow(ph), 'Handy: Räume ohne seitliches Scrollen');
  await tab(ph, 'Wochenplan').click();
  ok(!await overflow(ph) && await ph.locator('.obdaybtn').count() >= 5, 'Handy: Wochenplan');
  await tab(ph, 'Kalkulation').click();
  ok(!await overflow(ph), 'Handy: Kalkulation');
  await ph.getByRole('button', { name: 'Leistungsverzeichnis (PDF)' }).click();
  await ph.keyboard.press('Escape');
  await tab(ph, 'Leistungen').click();
  await ph.getByRole('button', { name: 'Leistung erfassen' }).click();
  ok(!await overflow(ph), 'Handy: Leistung erfassen');
  if (process.env.SHOTS) await ph.screenshot({ path: S + 'ob-handy-leistung.png' });

  await b.close(); srv.close();
  console.log(errors.length ? '\nERRORS:\n' + errors.join('\n') : '\nERRORS: keine');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
