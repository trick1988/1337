// Klicktest Block 3: Fahrzeuge, Maschinen, Mitarbeiterbereich, Buchhaltung (Demo-Build, Desktop + Handy)
// Start: npm run build:demo && node tests/block3-klicktest.cjs   (Screenshots: SHOTS=<ordner>)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4995);
const URL = 'http://localhost:4995/index.html';
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
const PDF = path.join(__dirname, 'fixtures', 'testplan.pdf');
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const watch = (p) => { p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); };
async function login(p, label, reset = true) {
  await p.goto(URL);
  if (reset) { await p.evaluate(() => localStorage.clear()); await p.reload(); }
  await p.getByRole('button', { name: new RegExp('^' + label) }).click();
  await p.waitForSelector('.tiles');
}
async function logout(p) {
  await p.getByRole('button', { name: 'Benutzermenü' }).click();
  await p.locator('.menu').getByRole('button', { name: 'Abmelden' }).click();
  await p.waitForSelector('text=Demo-Zugänge');
}
const go = (p, hash) => p.goto(URL + '#' + hash);
/** wartet, bis die Bedingung im Browser erfüllt ist */
const until = (p, fn, arg) => p.waitForFunction(fn, arg, { timeout: 5000 }).then(() => true, () => false);
const seen = (loc, ms = 5000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const toast = async (p, want) => { await p.locator('.toast.on', { hasText: want }).waitFor({ timeout: 8000 }).catch(() => undefined); return p.locator('.toast').innerText(); };
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const inMonths = (n) => { const d = new Date(); d.setMonth(d.getMonth() + n); return iso(d); };
/** PDF aus dem neuen Fenster holen (Headless-Chromium lädt es herunter) */
async function grabPdf(ctx, click) {
  const got = new Promise((res) => ctx.once('page', (pg) => { pg.once('download', async (d) => res(fs.readFileSync(await d.path()))); }));
  await click();
  return Promise.race([got, new Promise((res) => setTimeout(() => res(null), 10000))]);
}

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const p = await ctx.newPage(); watch(p);

  // --- Startseite: Erinnerungen
  await login(p, 'Firmen-Admin');
  ok(await seen(p.locator('.remind.home li')), 'Startseite zeigt fällige Termine');
  const remText = await p.locator('.remind.home').innerText();
  ok(remText.includes('MFK TG 555 103') && remText.includes('überfällig'), 'Erinnerung: MFK überfällig und Rechnung überfällig');
  await p.screenshot({ path: S + 'b3-0-home.png' });

  // --- Fahrzeuge
  await p.locator('a.tile[href$="fahrzeuge"]').click(); await p.waitForSelector('.fleet');
  ok(await p.locator('.fleet .li').count() === 3, '3 Fahrzeuge');
  ok((await p.locator('.remind').innerText()).includes('MFK TG 555 103'), 'Fahrzeuge: «Bald fällig» mit MFK TG 555 103');
  ok(await p.locator('.li.over').count() === 1, 'Überfälliges Fahrzeug markiert');
  await p.screenshot({ path: S + 'b3-1-fahrzeuge.png' });
  await p.getByRole('tab', { name: /Fällig/ }).click();
  ok(await p.locator('.fleet .li').count() === 2, 'Filter «Fällig»: 2 Fahrzeuge');
  await p.locator('.fleet .li', { hasText: 'TG' }).click(); await p.waitForSelector('.vhead');
  await p.getByRole('button', { name: 'Service / MFK erfassen' }).click();
  ok(await p.inputValue('#sv-k') === 'mfk', 'MFK ist vorgewählt, weil sie fällig ist');
  await p.fill('#sv-m', '112950'); await p.fill('#sv-c', '75'); await p.fill('#sv-n', 'Ohne Beanstandung');
  await p.fill('#sv-x', inMonths(24));
  await p.getByRole('button', { name: 'Speichern' }).click();
  ok((await toast(p, 'MFK erfasst')).includes('nächster Termin'), 'MFK erfasst, nächster Termin gesetzt');
  await p.waitForSelector('.modal', { state: 'detached' });
  ok(await seen(p.locator('.slog', { hasText: 'Ohne Beanstandung' })), 'Eintrag im Protokoll');
  ok(await until(p, () => !document.querySelector('.vhead + .dues .pill.red')), 'MFK nicht mehr überfällig');
  ok(await until(p, () => document.querySelector('.vhead')?.textContent.includes('112’950 km')), 'Kilometerstand übernommen');
  // Fahrzeugausweis hochladen
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.locator('.docbox').getByRole('button', { name: 'Hochladen' }).click()]);
  await fc.setFiles(PDF);
  ok((await toast(p, 'Fahrzeugausweis')).includes('gespeichert'), 'Fahrzeugausweis hochgeladen');
  ok(await seen(p.locator('.docprev')), 'Fahrzeugausweis zum Öffnen bereit');
  await p.screenshot({ path: S + 'b3-2-fahrzeug.png', fullPage: true });
  // Neues Fahrzeug, Kennzeichen wird formatiert
  await go(p, '/m/fahrzeuge'); await p.waitForSelector('.fleet');
  await p.getByRole('button', { name: /Neues Fahrzeug/ }).click();
  await p.fill('#v-p', 'zh555104'); await p.fill('#v-m', 'Ford'); await p.fill('#v-t', 'Transit Custom');
  await p.selectOption('#v-d', { label: 'Daniel Steiner' }); await p.fill('#v-f', inMonths(1).slice(0, 8) + '01');
  await p.getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(p.locator('.top h1', { hasText: 'ZH 555 104' })), 'Kennzeichen «zh555104» → «ZH 555 104»');

  // --- Maschinen
  await go(p, '/m/maschinen'); await p.waitForSelector('.fleet');
  ok(await p.locator('.fleet .li').count() === 8, '8 Einträge: eigene Geräte und Anlagen bei Kunden');
  await p.getByRole('tab', { name: /^Eigene Geräte/ }).click();
  ok(await p.locator('.fleet .li').count() === 4, '4 eigene Maschinen');
  ok((await p.locator('.remind').innerText()).includes('Hebebühne Teleskop'), 'Wartung fällig: Hebebühne');
  await p.locator('.fleet .li', { hasText: 'Hebebühne' }).click(); await p.waitForSelector('.vhead');
  await p.getByRole('button', { name: 'Wartung erfassen' }).click();
  ok(await p.inputValue('#sv-k') === 'pruefung', 'Prüfung vorgewählt');
  ok(await p.inputValue('#sv-x') === inMonths(12), 'Nächste Prüfung: in 12 Monaten vorgeschlagen');
  await p.fill('#sv-c', '420'); await p.fill('#sv-n', 'Prüfprotokoll Hersteller');
  await p.getByRole('button', { name: 'Speichern' }).click();
  await p.waitForSelector('.modal', { state: 'detached' });
  ok(await until(p, () => !document.querySelector('.vhead + .dues .pill.red')), 'Wartung nicht mehr überfällig');
  ok(await until(p, () => [...document.querySelectorAll('.sechead')].some((e) => e.textContent.includes('Kosten total Fr. 840.–'))), 'Kosten total aus dem Protokoll');
  await p.screenshot({ path: S + 'b3-3-maschine.png', fullPage: true });

  // --- Mitarbeiterbereich: Team-Übersicht
  await go(p, '/m/mitarbeiterbereich'); await p.waitForSelector('.matrix');
  ok(await p.locator('.matrix tbody tr').count() >= 8, 'Team-Übersicht mit allen Mitarbeitenden');
  const lea = await p.locator('.matrix tr', { hasText: 'Lea Brunner' }).innerText();
  ok(lea.includes('Abgelaufen'), 'Lea: Strafregisterauszug abgelaufen');
  const marco = await p.locator('.matrix tr', { hasText: 'Marco Keller' }).innerText();
  ok(marco.includes('Nicht hochgeladen') && marco.includes('Vorhanden') && !marco.includes('Fehlt'), 'Marco: Betreibung nicht hochgeladen (freiwillig, kein «Fehlt»), Führerausweis vorhanden');
  ok(!(await p.locator('.kpis').innerText()).includes('fehlen'), 'Team-Übersicht zählt fehlende Dokumente nicht als Mangel');
  await p.screenshot({ path: S + 'b3-4-team.png' });
  await p.locator('.matrix a', { hasText: 'Marco Keller' }).click(); await p.waitForSelector('.reqdocs');
  await p.locator('.reqdoc', { hasText: 'Betreibungsregisterauszug' }).getByRole('button', { name: 'Hochladen' }).click();
  ok(await p.inputValue('#pd-u') === inMonths(12), 'Gültig bis: 12 Monate vorgeschlagen');
  const [fc2] = await Promise.all([p.waitForEvent('filechooser'), p.getByRole('button', { name: 'Foto oder PDF wählen' }).click()]);
  await fc2.setFiles(PDF);
  await p.getByRole('button', { name: 'Speichern' }).click();
  await p.waitForSelector('.modal', { state: 'detached' });
  ok(await until(p, () => [...document.querySelectorAll('.reqdoc')].some((e) => e.textContent.includes('Betreibungsregisterauszug') && e.textContent.includes('Gültig bis'))), 'Für Marco hochgeladen: gültig');
  await logout(p);

  // --- Techniker auf dem Handy: eigene Dokumente, kein Team
  const store = await p.evaluate(() => JSON.stringify(localStorage));
  const m = await b.newContext({ ...devices['iPhone 13'], reducedMotion: 'reduce' });
  const mp = await m.newPage(); watch(mp);
  await mp.goto(URL); await mp.evaluate((s) => { const o = JSON.parse(s); for (const k in o) localStorage.setItem(k, o[k]); }, store);
  await login(mp, 'Techniker', false);
  ok(await mp.locator('a.tile[href$="buchhaltung"]').count() === 0, 'Techniker: keine Buchhaltung');
  const homeRem = (await mp.locator('.remind').count()) ? await mp.locator('.remind').innerText() : '';
  ok(!/fehlt|bitte hochladen/i.test(homeRem), 'Startseite: keine Meldung «Dokument fehlt» (Hochladen ist freiwillig)');
  await mp.locator('a.tile[href$="mitarbeiterbereich"]').click(); await mp.waitForSelector('.reqdocs');
  ok(await mp.getByRole('tab', { name: 'Team-Übersicht' }).count() === 0, 'Techniker sieht keine Team-Übersicht');
  ok((await mp.locator('.reqdoc', { hasText: 'Betreibungsregisterauszug' }).innerText()).includes('Gültig bis'), 'Techniker sieht den Auszug, den die Personalverantwortliche hochgeladen hat');
  await mp.screenshot({ path: S + 'b3-5-meine-dokumente.png', fullPage: true });
  await mp.locator('a.tile[href$="fahrzeuge"]').count();
  await mp.goto(URL + '#/m/fahrzeuge'); await mp.waitForSelector('.fleet');
  ok(await mp.getByRole('button', { name: /Neues Fahrzeug/ }).count() === 0, 'Techniker (nur sehen) legt keine Fahrzeuge an');
  ok(await mp.getByRole('tab', { name: /Mein Fahrzeug/ }).count() === 1, 'Techniker: Filter «Mein Fahrzeug»');
  ok(!(await mp.locator('.remind').innerText().catch(() => '')).includes('ZH 555 102'), 'Techniker (nur sehen): «Bald fällig» ohne fremde Fahrzeuge');
  const over = await mp.evaluate(() => [...document.querySelectorAll('.fleet *')].filter((e) => e.getBoundingClientRect().right > screen.width + 1).length);
  ok(over === 0, 'Handy: Fahrzeugliste passt in die Breite');
  await mp.screenshot({ path: S + 'b3-6-fahrzeuge-handy.png', fullPage: true });
  await m.close();

  // --- Buchhaltung
  await login(p, 'Firmen-Admin', false);
  await go(p, '/m/buchhaltung'); await p.waitForSelector('.kpis');
  const kp = await p.locator('.kpis').innerText();
  const open = await p.evaluate(() => Object.values(JSON.parse(localStorage.getItem('trick2-demo-v30')).data.invoices).filter((i) => i.kind === 'rechnung' && i.status === 'versendet').length);
  ok(kp.includes(`Offen (${open})`) && kp.includes('Überfällig (1)'), `Kennzahlen: ${open} offen, 1 überfällig`);
  ok(await p.locator('.inv.over').count() === 1 && (await p.locator('.inv.over').innerText()).includes('Überfällig'), 'Überfällige Rechnung markiert');
  await p.screenshot({ path: S + 'b3-7-buchhaltung.png' });
  // Neue Rechnung
  await p.getByRole('button', { name: /Neue Rechnung/ }).click(); await p.waitForSelector('#iv-c');
  await p.selectOption('#iv-c', { label: 'Restaurant Sonne GmbH, Seuzach' });
  await p.fill('#iv-t', 'Schabenbekämpfung Küche');
  await p.getByLabel('Position 1 Beschreibung').fill('Schabenbekämpfung Gel-Köder');
  await p.getByLabel('Position 1 Menge').fill('1');
  await p.getByLabel('Position 1 Einheit').fill('Pauschal');
  await p.getByLabel('Position 1 Preis').fill('380');
  await p.getByRole('button', { name: '+ Arbeitszeit' }).click();
  await p.getByLabel('Position 2 Menge').fill('1.5');
  const tot = await p.locator('.totals').innerText();
  ok(tot.includes('Fr. 567.50') && tot.includes('Fr. 45.97') && tot.includes('Fr. 613.45'), 'Total: 380 + 1.5 × 125 = 567.50, MWST 45.97, Total 613.45 (gerundet)');
  await p.getByRole('button', { name: 'Entwurf speichern' }).click();
  ok((await toast(p, 'gespeichert')).includes('R-2026-043'), 'Rechnung R-2026-043 gespeichert');
  await p.waitForSelector('.top h1:has-text("R-2026-043")');
  await p.screenshot({ path: S + 'b3-8-rechnung.png', fullPage: true });
  const pdf = await grabPdf(ctx, () => p.getByRole('button', { name: 'PDF', exact: true }).click());
  ok(!!pdf && pdf.slice(0, 5).toString() === '%PDF-' && pdf.length < 150000, 'Rechnungs-PDF erstellt (' + (pdf ? pdf.length : 0) + ' Bytes)');
  if (pdf) fs.writeFileSync(S + 'b3-rechnung.pdf', pdf);
  await p.getByRole('button', { name: 'Als versendet markieren' }).click();
  ok((await toast(p, 'versendet')).includes('versendet'), 'Als versendet markiert');
  ok(await p.getByLabel('Position 1 Preis').isDisabled(), 'Versendete Rechnung ist gesperrt');
  await p.getByRole('button', { name: 'Zahlung erfassen' }).click();
  await p.getByRole('button', { name: 'Als bezahlt markieren' }).click();
  ok((await toast(p, 'Zahlung')).includes('Fr. 613.45'), 'Zahlung erfasst');
  ok(await seen(p.locator('.sechead .pill.green', { hasText: 'Bezahlt' })), 'Status «Bezahlt»');
  // Überfällige Rechnung: Zahlungserinnerung
  await go(p, '/m/buchhaltung'); await p.waitForSelector('.kpis');
  await p.locator('.inv.over').click(); await p.waitForSelector('.sechead');
  const rem = await grabPdf(ctx, () => p.getByRole('button', { name: 'Zahlungserinnerung (PDF)' }).click());
  ok(!!rem && rem.slice(0, 5).toString() === '%PDF-', 'Zahlungserinnerung als PDF');
  if (rem) fs.writeFileSync(S + 'b3-erinnerung.pdf', rem);
  // Offerte → Rechnung
  await go(p, '/m/buchhaltung'); await p.waitForSelector('.kpis');
  await p.getByRole('tab', { name: /Offerten/ }).click();
  await p.locator('.inv', { hasText: 'O-2026-017' }).click(); await p.waitForSelector('.sechead');
  await p.getByRole('button', { name: 'Als versendet markieren' }).click(); await toast(p, 'versendet');
  await p.getByRole('button', { name: 'Angenommen' }).click(); await toast(p, 'angenommen');
  await p.getByRole('button', { name: 'In Rechnung umwandeln' }).click();
  ok((await toast(p, 'aus Offerte')).includes('R-2026-044'), 'Offerte in Rechnung R-2026-044 umgewandelt');
  ok(await seen(p.getByLabel('Position 3 Beschreibung')), 'Positionen der Offerte übernommen');
  // CSV
  await go(p, '/m/buchhaltung'); await p.waitForSelector('.kpis');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'CSV exportieren' }).click()]);
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  ok(csv.split('\r\n')[0].includes('Nummer;Art;Datum') && csv.includes('R-2026-043') && csv.includes('613.45'), 'CSV-Export mit allen Belegen');
  // Rechnung beim Kunden verlinkt
  await go(p, '/m/kunden'); await p.waitForSelector('.li');
  await p.locator('.li', { hasText: 'Restaurant Sonne' }).click();
  ok(await seen(p.locator('.doc a', { hasText: 'R-2026-043' })), 'Rechnung unter Kunde > Dokumente verlinkt');

  await b.close(); srv.close();
  console.log(errors.length ? '\n' + errors.join('\n') : '\nAlles ok');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
