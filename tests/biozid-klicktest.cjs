// Klicktest: Modul «Biozid-Nachweis» (0027_biozid.sql). Admin: Nachweis der letzten 12 Monate mit Kennzahlen und Menge pro Mittel,
// Filter nach Kunde und Suche, PDF für Kontrolle und CSV, Einsatz mit Lager-Mittel erfassen (bucht aus), ändern (bucht um),
// löschen (bucht zurück), Mittel mit Sicherheitsdatenblatt anlegen und öffnen, Fachbewilligung für eine Person erfassen,
// «Fällig» mit ablaufenden Bewilligungen, Kunde verlinkt den Nachweis. Techniker: nur lesen und eigene Einsätze erfassen,
// eigene Bewilligungen, im Auftrag «Mittel erfassen» und am ersten Tag löschen, «Mittel erfassen» im Rapport.
// Firma ohne das Modul: keine Kachel. Handy-Breite ohne seitliches Scrollen.
// Start: npm run build:demo && node tests/biozid-klicktest.cjs   (Bildschirmfotos: SHOTS=<ordner>)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };
const srv = http.createServer((q, s) => {
  let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s);
}).listen(4991);
const URL = 'http://localhost:4991/index.html';
const S = (process.env.SHOTS || os.tmpdir()) + '/';
const KEY = 'trick2-demo-v31';
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const watch = (p) => { p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); };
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
const go = async (p, hash, sel) => { await p.goto(URL + '#' + hash); if (sel) await p.waitForSelector(sel); else await p.waitForTimeout(600); };
const kpi = (p, l) => p.locator('.kpi', { hasText: l }).locator('b').innerText();
const dlg = (p, name) => p.getByRole('dialog', { name });
const rows = (p, name) => p.locator(`table[aria-label="${name}"] tbody tr`);
const wesp = (d) => d.data.stock_items.find((i) => i.name === 'Wespenschaum 500 ml');
// Geöffnete Datei abfangen (Headless-Chromium lädt PDFs sonst herunter): window.open liefert ein Fenster, dessen Adresse wir lesen
async function opened(p, click) {
  await p.evaluate(() => { window.__w = { location: { href: '' }, close() {} }; window.open = () => window.__w; });
  await click();
  await p.waitForFunction(() => window.__w.location.href.startsWith('blob:'), null, { timeout: 8000 }).catch(() => {});
  return p.evaluate(async () => { const u = window.__w.location.href; if (!u) return null; const t = await (await fetch(u)).text(); return { head: t.slice(0, 5), size: t.length }; });
}
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF');

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1360, height: 900 }, reducedMotion: 'reduce', locale: 'de-CH', acceptDownloads: true });
  const p = await ctx.newPage(); watch(p);

  // ---------- Admin: Nachweis ----------
  await login(p, 'Firmen-Admin');
  const fall = p.locator('[aria-label="Erinnerungen"]');
  if (await seen(fall.getByRole('button', { name: /weitere anzeigen/ }), 2000)) await fall.getByRole('button', { name: /weitere anzeigen/ }).click();
  ok(await seen(fall.getByText('Weiterbildung Rodentizide (Marco Keller) läuft ab')), '«Fällig»: Weiterbildung des Technikers läuft ab');
  ok(await seen(fall.getByText('Erste Hilfe (Lea Brunner) abgelaufen')), '«Fällig»: abgelaufener Kurs einer Technikerin');
  ok(await seen(p.locator('.tile', { hasText: 'Biozid-Nachweis' })), 'Kachel «Biozid-Nachweis»');
  await p.locator('.tile', { hasText: 'Biozid-Nachweis' }).click();
  await p.waitForSelector('table[aria-label="Einsätze"]');
  ok(await p.locator('#bz-per').inputValue() === '12m', 'Zeitraum: letzte 12 Monate');
  ok(await kpi(p, 'Einsätze') === '8' && await kpi(p, 'Mittel') === '3', 'Kennzahlen: 8 Einsätze mit 3 Mitteln');
  ok(await kpi(p, 'Ohne Fachbewilligung') === '1', 'Ein Einsatz ohne gültige Fachbewilligung (Daniel Steiner)');
  ok(await rows(p, 'Einsätze').count() === 8, '8 Einsätze in der Liste');
  const sumTxt = await p.locator('table[aria-label="Menge pro Mittel"]').innerText();
  ok(/Köderblock Difenacoum 25 ppm\s+CHZB9001\s+4\s+750 g/.test(sumTxt) && /Schabengel Imidacloprid\s+CHZB9002\s+3\s+26 g/.test(sumTxt) && /Wespenschaum 500 ml\s+CHZN9003\s+1\s+2 Dose/.test(sumTxt), 'Menge pro Mittel mit Zulassung');
  const daniel = rows(p, 'Einsätze').filter({ hasText: 'Daniel Steiner' });
  ok(await seen(daniel.locator('.pill', { hasText: 'Keine Fachbewilligung' })), 'Hinweis «Keine Fachbewilligung» beim Einsatz');
  ok(await seen(rows(p, 'Einsätze').filter({ hasText: 'Marco Keller' }).getByText('Nr. SB-2019-0412')), 'Fachbewilligung des Anwenders in der Liste');
  await p.screenshot({ path: S + 'biozid-nachweis.png' });

  await p.locator('#bz-q').fill('ratte');
  ok(await rows(p, 'Einsätze').count() === 1, 'Suche «ratte»: ein Einsatz');
  await p.locator('#bz-q').fill('');
  await p.locator('#bz-c').selectOption({ label: 'Bäckerei Frischknecht AG' });
  ok(await rows(p, 'Einsätze').count() === 2 && p.url().includes('kunde='), 'Filter nach Kunde: 2 Einsätze, Kunde in der Adresse');
  const pdf = await opened(p, () => p.getByRole('button', { name: 'PDF für Kontrolle' }).click());
  ok(pdf && pdf.head === '%PDF-' && pdf.size > 2000, 'PDF für Kontrolle öffnet sich');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'CSV (Excel)' }).click()]);
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  ok(/^Biozid-Nachweis_Backerei_Frischknecht_AG_\d{4}-\d\d-\d\d_\d{4}-\d\d-\d\d\.csv$/.test(dl.suggestedFilename()), 'CSV mit Kunde und Zeitraum im Namen');
  ok(csv.includes('Datum;Kunde / Einsatzort;Einsatzstelle;Mittel;Zulassungsnummer') && csv.split('\r\n').filter(Boolean).length === 3 && csv.includes('Bäckerei Frischknecht AG, Produktion Marktgasse, Marktgasse 12, 8400 Winterthur'), 'CSV: zwei Einsätze mit Ort');
  await p.locator('#bz-c').selectOption('');

  // ---------- Admin: Einsatz mit Lager-Mittel erfassen, ändern, löschen ----------
  let d = await db(p);
  const stock0 = wesp(d).qty;
  await p.getByRole('button', { name: 'Einsatz erfassen' }).first().click();
  let m = dlg(p, 'Mittel erfassen');
  await m.locator('#bu-b').selectOption({ label: 'Wespenschaum 500 ml (CHZN9003)' });
  ok(await seen(m.getByText('wird im Lager ausgebucht')), 'Hinweis: Lager wird ausgebucht');
  await m.getByRole('button', { name: 'Speichern' }).click();
  ok(await m.locator('#bu-q:invalid').count() === 1 && await seen(m), 'Ohne Menge nicht speichern');
  await m.locator('#bu-q').fill('1');
  await m.locator('#bu-c').selectOption({ label: 'Hotel Seeblick AG' });
  await m.locator('#bu-s').selectOption({ label: 'Hauptgebäude, Seestrasse 88' });
  await m.locator('#bu-l').fill('Innenhof, Fassade');
  await m.locator('#bu-p').fill('Wespen');
  await m.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Erfasst: 1 Dose Wespenschaum 500 ml.'), 'Einsatz erfasst');
  d = await db(p);
  let u = d.data.biocide_uses.find((x) => x.location === 'Innenhof, Fassade');
  ok(u && u.place === 'Hotel Seeblick AG, Hauptgebäude, Seestrasse 88, 8002 Zürich' && u.applicator === 'Reto Meier' && u.approval_no === 'CHZN9003', 'Ort, Anwender und Zulassung festgehalten');
  ok(u && u.stock_move_id && wesp(d).qty === stock0 - 1, 'Lager: 1 Dose ausgebucht');
  ok(await kpi(p, 'Einsätze') === '9', 'Liste aktualisiert (9 Einsätze)');
  const row = rows(p, 'Einsätze').filter({ hasText: 'Innenhof, Fassade' });
  await row.getByRole('button', { name: /ändern$/ }).click();
  m = dlg(p, 'Einsatz ändern');
  await m.locator('#bu-q').fill('2');
  await m.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Einsatz gespeichert.'), 'Menge geändert');
  d = await db(p);
  ok(wesp(d).qty === stock0 - 2 && d.data.stock_moves.some((x) => x.note === 'Korrektur Biozid-Nachweis' && x.qty === 1), 'Lager umgebucht (Korrektur)');
  await rows(p, 'Einsätze').filter({ hasText: 'Innenhof, Fassade' }).getByRole('button', { name: /löschen$/ }).click();
  ok(await seen(p.getByText('Die Menge wird ins Lager zurückgebucht.')), 'Rückfrage nennt die Rückbuchung');
  await dlg(p, 'Bitte bestätigen').getByRole('button', { name: 'Löschen' }).click();
  ok(await toast(p, 'Einsatz gelöscht.'), 'Einsatz gelöscht');
  d = await db(p);
  ok(wesp(d).qty === stock0 && !d.data.biocide_uses.some((x) => x.location === 'Innenhof, Fassade'), 'Lager zurückgebucht (Storno)');

  // ---------- Admin: Mittel ----------
  await p.getByRole('tab', { name: 'Mittel' }).click();
  await p.waitForSelector('[aria-label="Mittel"] .move');
  ok(await p.locator('[aria-label="Mittel"] .move').count() === 4, '4 Mittel');
  const pyr = p.locator('[aria-label="Mittel"] .move', { hasText: 'Pyrethrum-Spray' });
  ok(await seen(pyr.getByText('(nicht mehr im Einsatz)')) && await seen(pyr.getByText('Kein Sicherheitsdatenblatt')), 'Ausgeblendetes Mittel ohne Sicherheitsdatenblatt');
  ok(await seen(p.locator('[aria-label="Mittel"] .move', { hasText: 'Wespenschaum' }).getByText(/Im Lager: Wespenschaum 500 ml, Bestand \d+ Dose/)), 'Verknüpfter Lagerartikel mit Bestand');
  const sdb = await opened(p, () => p.locator('[aria-label="Mittel"] .move', { hasText: 'Köderblock' }).getByRole('button', { name: 'Sicherheitsdatenblatt' }).click());
  ok(sdb && sdb.head === '%PDF-', 'Sicherheitsdatenblatt öffnet sich');
  await p.getByRole('button', { name: 'Neues Mittel' }).click();
  m = dlg(p, 'Neues Mittel');
  await m.locator('#bc-n').fill('Fliegenköder Test');
  await m.locator('#bc-z').fill('chzb9999');
  await m.locator('#bc-w').fill('Imidacloprid 0.5 %');
  await m.locator('#bc-u').fill('Stk.');
  await m.locator('input[type=file]').setInputFiles({ name: 'sdb-fliegen.pdf', mimeType: 'application/pdf', buffer: PDF });
  ok(await seen(m.getByText('sdb-fliegen.pdf')), 'Sicherheitsdatenblatt gewählt');
  await m.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Mittel «Fliegenköder Test» angelegt.'), 'Mittel angelegt');
  d = await db(p);
  const nb = d.data.biocides.find((x) => x.name === 'Fliegenköder Test');
  ok(nb && nb.approval_no === 'CHZB9999' && nb.sds_path && nb.sds_date && d.files[nb.sds_path], 'Zulassung in Grossbuchstaben, Sicherheitsdatenblatt gespeichert');
  await p.getByRole('button', { name: 'Neues Mittel' }).click();
  m = dlg(p, 'Neues Mittel');
  await m.locator('#bc-n').fill('fliegenköder test ');
  await m.getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(m.getByText('Dieses Mittel gibt es bereits.')), 'Gleicher Name nochmals: abgelehnt');
  await m.getByRole('button', { name: 'Abbrechen' }).click();

  // ---------- Admin: Bewilligungen ----------
  const tab = p.getByRole('tab', { name: /Bewilligungen/ });
  ok((await tab.innerText()).includes('2'), 'Reiter «Bewilligungen» zeigt 2 fällige');
  await tab.click();
  await p.waitForSelector('.kpis');
  ok(await kpi(p, 'Läuft bald ab') === '1' && await kpi(p, 'Abgelaufen') === '1' && await kpi(p, 'Personen') === '4', 'Kennzahlen der Bewilligungen');
  ok(await seen(p.locator('section', { hasText: 'Lea Brunner' }).locator('.pill.red', { hasText: 'Abgelaufen am' })), 'Abgelaufener Kurs rot');
  await p.screenshot({ path: S + 'biozid-bewilligungen.png' });
  await p.getByRole('button', { name: 'Bewilligung erfassen' }).first().click();
  m = dlg(p, 'Bewilligung oder Schulung erfassen');
  await m.locator('#qd-p').selectOption({ label: 'Daniel Steiner' });
  await m.locator('#qd-nr').fill('SB-2020-0999');
  await m.locator('#qd-i').fill('2020-02-01');
  await m.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Gespeichert.'), 'Fachbewilligung für Daniel Steiner erfasst');
  ok(await seen(p.locator('section', { hasText: 'Daniel Steiner' }).getByText('Fachbewilligung Schädlingsbekämpfung')), 'Daniel Steiner in der Liste');
  await p.getByRole('tab', { name: 'Nachweis' }).click();
  await p.waitForSelector('table[aria-label="Einsätze"]');
  ok(await kpi(p, 'Ohne Fachbewilligung') === '0', 'Jetzt haben alle Einsätze eine gültige Fachbewilligung');

  // ---------- Kunde verlinkt den Nachweis ----------
  d = await db(p);
  const hotel = d.data.customers.find((c) => c.name === 'Hotel Seeblick AG');
  await go(p, `/m/kunden/${hotel.id}`, 'text=Biozid-Nachweis');
  await p.getByRole('link', { name: /Eingesetzte Mittel bei diesem Kunden/ }).click();
  await p.waitForSelector('table[aria-label="Einsätze"]');
  ok(await rows(p, 'Einsätze').count() === 2 && await p.locator('#bz-c').inputValue() === hotel.id, 'Vom Kunden direkt zum Nachweis dieses Kunden');

  // ---------- Techniker ----------
  await logout(p);
  await login(p, 'Techniker');
  const fall2 = p.locator('[aria-label="Erinnerungen"]');
  if (await seen(fall2.getByRole('button', { name: /weitere anzeigen/ }), 2000)) await fall2.getByRole('button', { name: /weitere anzeigen/ }).click();
  ok(await seen(fall2.getByText('Weiterbildung Rodentizide läuft ab')), '«Fällig»: eigene Weiterbildung läuft ab');
  ok(!(await seen(fall2.getByText(/Lea Brunner/), 1000)), 'Bewilligungen anderer nicht unter «Fällig»');
  await go(p, '/m/biozid', 'table[aria-label="Einsätze"]');
  ok(await rows(p, 'Einsätze').count() === 8, 'Techniker sieht den Nachweis der Firma');
  ok(await p.getByRole('button', { name: /ändern$/ }).count() === 0, 'Ohne «bearbeiten» keine Änderung');
  ok(await seen(p.getByText('Die Fachbewilligungen anderer Personen sehen nur Disposition und Admin.')), 'Hinweis zu den Bewilligungen anderer');
  await p.getByRole('tab', { name: 'Mittel' }).click();
  await p.waitForSelector('[aria-label="Mittel"] .move');
  ok(!(await seen(p.getByRole('button', { name: 'Neues Mittel' }), 800)), 'Kein «Neues Mittel» ohne «bearbeiten»');
  await p.getByRole('tab', { name: /Bewilligungen/ }).click();
  await p.waitForSelector('.kpis');
  ok(await p.locator('section.card h2').count() === 1 && await seen(p.getByText('Marco Keller (Sie)')), 'Nur die eigenen Bewilligungen');

  // Im Auftrag erfassen und am ersten Tag wieder löschen
  d = await db(p);
  const job = d.data.jobs.find((j) => j.title === 'Monitoring-Kontrolle Köderboxen');
  // Der erfasste Einsatz im Auftrag ist älter als ein Tag, an jedem Wochentag (die Demo legt ihn auf den Montag 16 Uhr)
  await p.evaluate(({ k, jid }) => {
    const s = JSON.parse(localStorage.getItem(k));
    s.data.biocide_uses.filter((u) => u.job_id === jid).forEach((u) => { u.created_at = new Date(Date.now() - 3 * 864e5).toISOString(); });
    localStorage.setItem(k, JSON.stringify(s));
  }, { k: KEY, jid: job.id });
  await p.reload(); await p.waitForSelector('.tiles, .content');
  await go(p, `/m/einsatzplanung/auftrag/${job.id}`, 'text=Eingesetzte Mittel (Biozide)');
  const card = p.locator('section.card', { hasText: 'Eingesetzte Mittel (Biozide)' });
  ok(await seen(card.getByText('150 g Köderblock Difenacoum 25 ppm')), 'Auftrag zeigt das eingesetzte Mittel');
  await card.getByRole('button', { name: 'Mittel erfassen' }).click();
  m = dlg(p, 'Mittel erfassen');
  ok(await seen(m.getByText(/Kunde und Einsatzort kommen aus dem Auftrag/)), 'Kunde und Einsatzort aus dem Auftrag');
  ok(!(await seen(m.locator('#bu-a'), 500)), 'Techniker wählt keine andere Person');
  ok(!(await seen(m.locator('#bu-b option', { hasText: 'Pyrethrum' }), 500)), 'Ausgeblendetes Mittel nicht in der Auswahl');
  await m.locator('#bu-b').selectOption({ label: 'Schabengel Imidacloprid (CHZB9002)' });
  await m.locator('#bu-q').fill('5,5');
  await m.locator('#bu-l').fill('Backstube');
  await m.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Erfasst: 5.5 g Schabengel Imidacloprid.'), 'Im Auftrag erfasst');
  d = await db(p);
  u = d.data.biocide_uses.find((x) => x.location === 'Backstube');
  ok(u && u.job_id === job.id && u.customer_id === job.customer_id && u.site_id === job.site_id && u.profile_id === 'e2' && u.created_by === 'e2', 'Auftrag, Kunde, Einsatzort und Person gesetzt');
  await card.locator('.move', { hasText: 'Schabengel' }).getByRole('button', { name: /löschen$/ }).click();
  await dlg(p, 'Bitte bestätigen').getByRole('button', { name: 'Löschen' }).click();
  ok(await toast(p, 'Gelöscht.'), 'Eigener Einsatz am ersten Tag gelöscht');
  ok(await card.locator('.move', { hasText: 'Köderblock' }).getByRole('button', { name: /löschen$/ }).count() === 0, 'Älterer Einsatz lässt sich nicht löschen');

  // Im Rapport (geplanter Auftrag): erfassen, dann steht das Mittel im Rapport
  const open = d.data.jobs.find((j) => j.assignee_id === 'e2' && j.status === 'geplant' && j.customer_id);
  await go(p, `/m/einsatzplanung/auftrag/${open.id}`, 'text=Erledigt melden');
  await p.getByRole('button', { name: 'Erledigt melden' }).click();
  const rap = p.getByRole('dialog').first();
  ok(await seen(rap.getByText('Eingesetzte Mittel (Biozide)')) && await seen(rap.getByText('Noch kein Mittel erfasst.')), 'Rapport: Bereich «Eingesetzte Mittel (Biozide)»');
  await rap.getByRole('button', { name: 'Mittel erfassen' }).click();
  m = dlg(p, 'Mittel erfassen');
  await m.locator('#bu-b').selectOption({ label: 'Köderblock Difenacoum 25 ppm (CHZB9001)' });
  await m.locator('#bu-q').fill('60');
  await m.locator('#bu-p').fill('Hausmaus');
  await m.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Erfasst: 60 g Köderblock Difenacoum 25 ppm.'), 'Rapport: Mittel erfasst');
  ok(await seen(rap.getByText('60 g Köderblock Difenacoum 25 ppm')), 'Rapport zeigt das erfasste Mittel');
  d = await db(p);
  ok(d.data.biocide_uses.some((x) => x.job_id === open.id && x.qty === 60 && x.date <= new Date().toISOString().slice(0, 10)), 'Einsatz am Auftrag gespeichert');

  // ---------- Handy-Breite ----------
  const ph = await b.newContext({ ...devices['iPhone 13'], reducedMotion: 'reduce', locale: 'de-CH' });
  const q = await ph.newPage(); watch(q);
  await login(q, 'Firmen-Admin');
  await go(q, '/m/biozid', 'table[aria-label="Einsätze"]');
  const over = await q.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  ok(over <= 1, `Handy: kein seitliches Scrollen (${over})`);
  await q.screenshot({ path: S + 'biozid-handy.png' });
  await q.getByRole('button', { name: 'Einsatz erfassen' }).first().click();
  ok(await seen(dlg(q, 'Mittel erfassen')), 'Handy: Dialog öffnet sich');
  await ph.close();

  // ---------- Firma ohne das Modul ----------
  await p.goto(URL); await p.evaluate(() => localStorage.clear()); await p.reload(); await p.waitForSelector('text=Demo-Zugänge');
  await p.locator('#l-e').fill('petra.kunz@wachdienst-beispiel.ch');
  await p.locator('#l-p').fill(await p.locator('.demo-acc code').first().innerText());
  await p.getByRole('button', { name: 'Anmelden', exact: true }).click().catch(() => {});
  if (await seen(p.locator('.tiles'), 5000)) ok(!(await seen(p.locator('.tile', { hasText: 'Biozid-Nachweis' }), 800)), 'Wachdienst (nicht alle Module): keine Kachel «Biozid-Nachweis»');
  else ok(false, 'Anmeldung Wachdienst');

  await b.close(); srv.close();
  if (errors.length) { console.log('\n' + errors.join('\n')); process.exit(1); }
  console.log('\nAlle Klicks ok');
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
