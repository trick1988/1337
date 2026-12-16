// Klicktest: Anlagen beim Kunden (0045_anlagen.sql). Maschinenverwaltung mit Filtern «Eigene Geräte» und «Anlagen bei Kunden», Suche nach
// Kunde und Hersteller; Anlage mit Kunde, Liegenschaft, Hersteller, Modell, Baujahr; Wartungsauftrag planen (Kunde, Liegenschaft, Kontakt,
// Anlage vorausgefüllt); Auftrag zeigt die Anlage; beim Kunden Anlagen ansehen, Anlage im neuen Auftrag wählen (Liegenschaft folgt) und
// neue Anlage erfassen; Techniker schliesst ab: Wartung im Protokoll, nächster Termin gesetzt, einmal pro Auftrag; Anlage löschen, Auftrag
// bleibt; Handy ohne seitliches Scrollen.
// Start: npm run build:demo && node tests/anlagen-klicktest.cjs   (Bildschirmfotos: SHOTS=<ordner>)
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };
const srv = http.createServer((q, s) => {
  let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s);
}).listen(4965);
const URL = 'http://localhost:4965/index.html';
const S = (process.env.SHOTS || os.tmpdir()) + '/';
const KEY = 'trick2-demo-v30';
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const watch = (p) => { p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_|net::|Requested device not found|Permission denied/.test(m.text())) errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const gone = (loc, ms = 6000) => loc.first().waitFor({ state: 'detached', timeout: ms }).then(() => true, () => false);
const toast = (p, want) => seen(p.locator('.toast.on', { hasText: want }));
const db = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)).data, KEY);
async function login(p, label, reset = true) {
  await p.goto(URL); if (reset) { await p.evaluate(() => localStorage.clear()); await p.reload(); }
  await p.getByRole('button', { name: new RegExp('^' + label) }).click(); await p.waitForSelector('.tiles');
}
async function logout(p) {
  await p.getByRole('button', { name: 'Benutzermenü' }).click();
  await p.locator('.menu').getByRole('button', { name: 'Abmelden' }).click(); await p.waitForSelector('text=Demo-Zugänge');
}
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
const ch = (s) => `${s.slice(8, 10)}.${s.slice(5, 7)}.${s.slice(0, 4)}`;
/** wie addMonths in der App (Monatsende: letzter Tag) */
const plusMonths = (s, n) => { const [y, m, d] = s.split('-').map(Number); const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate(); return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10); };
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
const tab = (p, name) => p.getByRole('tab', { name: new RegExp('^' + name) });
const dlg = (p, title) => p.getByRole('dialog').filter({ has: p.getByRole('heading', { name: title }) });
const go = async (p, hash, sel) => { await p.goto(URL + '#' + hash); if (sel) await p.waitForSelector(sel); };

(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1280, height: 900 } }); watch(p);

  // ---------- Firmen-Admin: Liste mit eigenen Geräten und Anlagen ----------
  await login(p, 'Firmen-Admin');
  await go(p, '/m/maschinen', '.fleet');
  ok(await seen(tab(p, 'Eigene Geräte')) && await seen(tab(p, 'Anlagen bei Kunden')), 'Filter «Eigene Geräte» und «Anlagen bei Kunden», sobald es Anlagen gibt');
  ok((await tab(p, 'Anlagen bei Kunden').innerText()).includes('4') && (await tab(p, 'Eigene Geräte').innerText()).includes('4'), 'Je 4 Geräte und Anlagen');
  await tab(p, 'Anlagen bei Kunden').click();
  ok(await p.locator('.fleet .li').count() === 4, 'Nur Anlagen bei Kunden');
  const liftRow = await p.locator('.fleet .li', { hasText: 'Personenlift Haus A' }).innerText();
  ok(liftRow.includes('Immobilien Verwaltung Beispiel AG, MFH Schaffhauserstrasse 120') && liftRow.includes('Schindler 3300'), 'Liste: Kunde, Liegenschaft, Hersteller und Modell');
  await tab(p, 'Eigene Geräte').click();
  ok(await p.locator('.fleet .li').count() === 4 && await p.locator('.fleet .li', { hasText: 'Personenlift' }).count() === 0, 'Eigene Geräte ohne Anlagen');
  await tab(p, 'Alle').click();
  await p.fill('#m-q', 'schindler');
  ok(await p.locator('.fleet .li').count() === 1, 'Suche nach Hersteller');
  await p.fill('#m-q', 'Verwaltung Beispiel');
  ok(await p.locator('.fleet .li').count() === 2, 'Suche nach Kunde: Lift und Lüftung');
  await p.fill('#m-q', '');
  ok((await p.locator('.remind').innerText()).includes('Personenlift Haus A'), 'Fälliger Lift unter «Wartung fällig»');
  await p.screenshot({ path: S + 'anlagen-1-liste.png', fullPage: true });

  // ---------- Anlage ansehen ----------
  await p.locator('.fleet .li', { hasText: 'Personenlift' }).click(); await p.waitForSelector('.vhead');
  const head = await p.locator('.vhead').innerText();
  ok(head.includes('Lift · Schindler 3300 · SN SL-3300-40117') && head.includes('Kunde: Immobilien Verwaltung Beispiel AG · MFH Schaffhauserstrasse 120') && head.includes('Baujahr 2019'),
    'Kopf: Art, Hersteller, Modell, Seriennummer, Kunde, Liegenschaft, Baujahr');
  ok(await p.locator('.vhead a', { hasText: 'Immobilien Verwaltung Beispiel AG' }).count() === 1, 'Kunde verlinkt');
  ok(await seen(p.locator('.dues .pill.red', { hasText: 'seit 3 Tagen fällig' })), 'Wartung überfällig (rot)');
  const jobsCard = p.locator('section.card', { has: p.getByRole('heading', { name: 'Wartungsaufträge' }) });
  ok(await jobsCard.locator('.jrow').count() === 1 && (await jobsCard.innerText()).includes('Wartung: Personenlift Haus A'), 'Geplanter Wartungsauftrag bei der Anlage');
  ok(await jobsCard.locator('.pill.green').count() === 0, 'Kein Grün');
  ok(await p.getByRole('button', { name: 'Anlage löschen' }).count() === 1, 'Knopf «Anlage löschen»');

  // ---------- Wartungsauftrag planen ----------
  await p.getByRole('button', { name: 'Wartungsauftrag planen' }).click();
  let d = dlg(p, 'Neuer Auftrag'); await d.waitFor();
  const liftId = (await db(p)).machines.find((m) => m.name === 'Personenlift Haus A').id;
  ok(await d.locator('#j-t').inputValue() === 'Wartung: Personenlift Haus A', 'Titel vorgeschlagen');
  ok((await d.innerText()).includes('Immobilien Verwaltung Beispiel AG') && (await d.locator('#j-s option:checked').innerText()).startsWith('MFH Schaffhauserstrasse 120'), 'Rechnungsnehmer und Liegenschaft übernommen');
  ok(await d.locator('#j-m').inputValue() === liftId, 'Anlage gewählt');
  ok(await d.locator('#j-cn').inputValue() === 'Hauswart Beat Moser', 'Kontaktperson vor Ort von der Liegenschaft');
  ok((await d.locator('#j-n').inputValue()).includes('Standort: Treppenhaus A'), 'Bemerkung mit Standort');
  await d.locator('#j-a').selectOption({ label: 'Marco Keller (Techniker)' });
  await d.locator('#j-d').fill(day(0));
  await d.locator('#j-f').selectOption('16:00');
  await p.screenshot({ path: S + 'anlagen-2-auftrag.png' });
  await d.getByRole('button', { name: 'Auftrag erfassen' }).click();
  ok(await toast(p, `Wartungsauftrag am ${ch(day(0))} geplant.`), 'Wartungsauftrag geplant');
  ok(await seen(jobsCard.locator('.jrow').nth(1)), 'Zwei Wartungsaufträge bei der Anlage');
  let data = await db(p);
  const newJob = data.jobs.find((j) => j.machine_id === liftId && j.date === day(0));
  ok(newJob && newJob.customer_id === data.customers.find((c) => c.name === 'Immobilien Verwaltung Beispiel AG').id && newJob.assignee_id === 'e2', 'Auftrag mit Anlage, Kunde und Techniker gespeichert');

  // Auftrag zeigt die Anlage
  await jobsCard.locator('.jrow', { hasText: ch(day(0)) }).click(); await p.waitForSelector('.jplant');
  ok((await p.locator('.jplant').innerText()).includes('Anlage: Personenlift Haus A · Lift · Treppenhaus A') && (await p.locator('.jplant').innerText()).includes('Erledigt = Wartung im Protokoll'),
    'Auftrag: Anlage mit Hinweis');
  await p.getByRole('button', { name: 'Bearbeiten' }).click(); d = dlg(p, 'Auftrag bearbeiten'); await d.waitFor();
  ok(await d.locator('#j-m').inputValue() === liftId, 'Bearbeiten: Anlage bleibt gewählt');
  await d.getByRole('button', { name: 'Abbrechen' }).click();

  // ---------- Kunde: Anlagen, neue Anlage ----------
  const cv = data.customers.find((c) => c.name === 'Immobilien Verwaltung Beispiel AG');
  await go(p, '/m/kunden/' + cv.id, '.dhead');
  const plantsCard = p.locator('section.card', { has: p.getByRole('heading', { name: 'Anlagen' }) });
  await plantsCard.waitFor();
  ok(await plantsCard.locator('.jrow').count() === 2 && (await plantsCard.innerText()).includes('Lüftung Tiefgarage'), 'Kunde: zwei Anlagen');
  await p.locator('section.card', { has: p.getByRole('heading', { name: 'Aufträge' }) }).getByRole('link', { name: 'Neuer Auftrag' }).click();
  d = dlg(p, 'Neuer Auftrag'); await d.waitFor();
  await seen(d.locator('#j-m option').nth(2));
  ok(await d.locator('#j-m option').count() === 3, 'Neuer Auftrag beim Kunden: Anlage wählbar (keine, Lift, Lüftung)');
  await d.locator('#j-m').selectOption({ label: 'Lüftung Tiefgarage (Lüftung / Klima)' });
  ok((await d.locator('#j-s option:checked').innerText()).startsWith('Überbauung Wiesenpark'), 'Anlage gewählt: Liegenschaft der Anlage übernommen');
  await d.getByRole('button', { name: 'Abbrechen' }).click();
  await go(p, '/m/kunden/' + cv.id, '.dhead');
  await plantsCard.getByRole('link', { name: 'Anlage' }).click();
  d = dlg(p, 'Neue Anlage'); await d.waitFor(); await seen(d.locator('#mc-c option').nth(1));
  ok(await d.getByRole('radio', { name: 'Anlage beim Kunden' }).getAttribute('aria-checked') === 'true' && await d.locator('#mc-c').inputValue() === cv.id, 'Neue Anlage: Kunde vorgewählt');
  await d.locator('#mc-o').selectOption({ label: 'Geschäftshaus Altstadt' });
  await d.locator('#mc-n').fill('Heizung Geschäftshaus');
  await d.locator('#mc-k').fill('Heizung');
  await d.locator('#mc-mk').fill('  Viessmann ');
  await d.locator('#mc-md').fill('Vitodens 200-W');
  await d.locator('#mc-y').fill('15');
  await d.locator('#mc-g').fill(day(400));
  await d.getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(d.locator('.err, .error, [role="alert"]', { hasText: 'Baujahr' })), 'Baujahr zweistellig: Hinweis');
  await d.locator('#mc-y').fill('2015');
  await p.screenshot({ path: S + 'anlagen-3-neu.png' });
  await d.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Heizung Geschäftshaus erfasst.'), 'Neue Anlage gespeichert');
  await p.waitForSelector('.vhead');
  data = await db(p);
  const nh = data.machines.find((m) => m.name === 'Heizung Geschäftshaus');
  ok(nh && nh.customer_id === cv.id && nh.site_id === data.sites.find((s) => s.name === 'Geschäftshaus Altstadt').id && nh.maker === 'Viessmann' && nh.built_year === 2015 && nh.warranty_until === day(400),
    'Gespeichert: Kunde, Liegenschaft, Hersteller ohne Leerzeichen, Baujahr, Garantie');
  ok(await seen(p.locator('.dues .pill.blue', { hasText: `Garantie bis ${ch(day(400))}` })), 'Garantie angezeigt');
  ok(/#\/m\/maschinen\/[^?]+$/.test(p.url()), 'Nach dem Speichern bei der neuen Anlage');
  // Eigenes Gerät bleibt ohne Kunden
  await go(p, '/m/maschinen', '.fleet');
  await p.getByRole('button', { name: /Neue Maschine/ }).click(); d = dlg(p, 'Neue Maschine'); await d.waitFor();
  ok(await d.getByRole('radio', { name: 'Eigenes Gerät' }).getAttribute('aria-checked') === 'true' && await d.locator('#mc-c').count() === 0, 'Neue Maschine: eigenes Gerät, ohne Kundenwahl');
  await d.getByRole('radio', { name: 'Anlage beim Kunden' }).click();
  d = dlg(p, 'Neue Anlage'); await d.waitFor();
  await d.locator('#mc-n').fill('Ohne Kunde');
  await d.getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(d.getByText('Bitte den Kunden wählen')) || await d.locator('#mc-c:invalid').count() === 1, 'Anlage ohne Kunden: nicht gespeichert');
  await d.getByRole('button', { name: 'Abbrechen' }).click();
  // Kunde ohne Anlagen (Firma führt Anlagen): leere Karte mit «+ Anlage»
  const cb = data.customers.find((c) => c.name === 'Bäckerei Frischknecht AG');
  await go(p, '/m/kunden/' + cb.id, '.dhead');
  ok(await seen(plantsCard.getByText('Noch keine Anlagen bei diesem Kunden')), 'Kunde ohne Anlagen: Hinweis und «+ Anlage»');

  // ---------- Techniker schliesst den Wartungsauftrag ab ----------
  await logout(p); await login(p, 'Techniker', false);
  await go(p, '/m/einsatzplanung/auftrag/' + newJob.id, 'text=Erledigt melden');
  ok(await p.locator('.jplant').count() === 0, 'Techniker ohne Sicht auf die Anlage: keine Anlagendaten');
  await p.getByRole('button', { name: 'Erledigt melden' }).click(); await p.waitForSelector('#rp-w');
  await p.fill('#rp-w', 'Halbjährliche Wartung, Seile und Bremse geprüft.');
  { const sw = p.getByRole('radio', { name: 'Stundensatz' }); if (await sw.count()) await sw.click(); }
  await p.getByRole('button', { name: 'Abschliessen und Rapport ablegen' }).click();
  await p.waitForSelector('.modal', { state: 'detached', timeout: 15000 });
  data = await db(p);
  const log = data.service_logs.find((l) => l.job_id === newJob.id);
  ok(log && log.machine_id === liftId && log.kind === 'service' && log.date === day(0) && log.note === 'Auftrag: Wartung: Personenlift Haus A' && log.created_by === 'e2',
    'Erledigt: Wartung im Protokoll der Anlage (Datum, Auftrag, Person)');
  ok(data.machines.find((m) => m.id === liftId).service_date === plusMonths(day(0), 6), 'Nächste Wartung = heute + 6 Monate');

  // ---------- Admin: Protokoll und Termin ----------
  await logout(p); await login(p, 'Firmen-Admin', false);
  await go(p, '/m/maschinen/' + liftId, '.vhead');
  ok(!(await p.locator('.dues').innerText()).includes('fällig') && await seen(p.locator('.dues .pill', { hasText: `Wartung ${ch(plusMonths(day(0), 6))}` })), 'Lift nicht mehr fällig, nächster Termin gesetzt');
  const logRow = p.locator('.move.slog', { hasText: 'Auftrag: Wartung: Personenlift Haus A' });
  ok(await seen(logRow) && (await logRow.innerText()).includes('Marco Keller'), 'Protokoll: Eintrag mit Person');
  await logRow.getByRole('link', { name: 'Auftrag ansehen' }).click();
  ok(await seen(p.locator('.top h1', { hasText: 'Wartung: Personenlift Haus A' })), 'Protokoll verlinkt den Auftrag');
  await p.screenshot({ path: S + 'anlagen-4-auftrag-erledigt.png', fullPage: true });
  await go(p, '/m/maschinen/' + liftId, '.vhead');
  await p.screenshot({ path: S + 'anlagen-5-protokoll.png', fullPage: true });
  // Wieder öffnen und erledigen: kein zweiter Eintrag
  await go(p, '/m/einsatzplanung/auftrag/' + newJob.id, '.dhead');
  await p.getByRole('button', { name: 'Wieder öffnen' }).click(); await p.waitForSelector('text=Erledigt melden');
  await p.getByRole('button', { name: 'Erledigt melden' }).click(); await p.waitForSelector('#rp-w');
  { const sw = p.getByRole('radio', { name: 'Stundensatz' }); if (await sw.count()) await sw.click(); }
  await p.getByRole('button', { name: 'Abschliessen und Rapport ablegen' }).click();
  await p.waitForSelector('.modal', { state: 'detached', timeout: 15000 });
  data = await db(p);
  ok(data.service_logs.filter((l) => l.job_id === newJob.id).length === 1, 'Wieder geöffnet und erledigt: ein Eintrag');

  // Anlage löschen: Auftrag bleibt
  await go(p, '/m/maschinen/' + liftId, '.vhead');
  await p.getByRole('button', { name: 'Anlage löschen' }).click();
  const c = p.getByRole('dialog', { name: 'Bitte bestätigen' }); await c.waitFor();
  ok((await c.innerText()).includes('Aufträge bleiben erhalten'), 'Löschen: Hinweis, dass Aufträge bleiben');
  await c.getByRole('button', { name: 'Löschen' }).click();
  ok(await toast(p, 'Anlage gelöscht.'), 'Anlage gelöscht');
  data = await db(p);
  ok(data.jobs.find((j) => j.id === newJob.id)?.machine_id === null, 'Auftrag bleibt, ohne Anlage');

  // ---------- Handy ----------
  const ph = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true }); watch(ph);
  await ph.goto(URL); await ph.evaluate(() => localStorage.clear()); await ph.reload();
  await ph.getByRole('button', { name: /^Firmen-Admin/ }).click(); await ph.waitForSelector('.tiles');
  await go(ph, '/m/maschinen', '.fleet');
  ok(!(await overflow(ph)), 'Handy: Liste ohne seitliches Scrollen');
  await ph.locator('.fleet .li', { hasText: 'Heizung Lindenstrasse' }).click(); await ph.waitForSelector('.vhead');
  ok(!(await overflow(ph)), 'Handy: Anlage ohne seitliches Scrollen');
  await ph.screenshot({ path: S + 'anlagen-6-handy.png', fullPage: true });

  await b.close(); srv.close();
  if (errors.length) { console.log('\n' + errors.join('\n')); process.exit(1); }
  console.log('\nAlle Klicktests bestanden.');
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
