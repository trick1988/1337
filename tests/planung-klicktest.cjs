// Klicktest Personalplanung: Teamleiterin, Admin und Mitarbeiter (Demo-Build, Desktop + Handy)
// Start: npm run build:demo && node tests/planung-klicktest.cjs   (Screenshots: SHOTS=<ordner>)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4994);
const URL = 'http://localhost:4994/index.html';
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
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
const until = (p, fn, arg) => p.waitForFunction(fn, arg, { timeout: 5000 }).then(() => true, () => false);
const seen = (loc, ms = 5000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const toast = async (p, want) => { await p.locator('.toast.on', { hasText: want }).waitFor({ timeout: 8000 }).catch(() => undefined); return p.locator('.toast').innerText(); };
const count = async (loc, n) => { await loc.nth(n - 1).waitFor({ timeout: 4000 }).catch(() => undefined); await loc.nth(n).waitFor({ state: 'detached', timeout: 1500 }).catch(() => undefined); return loc.count(); };
const texts = (loc) => loc.allInnerTexts().then((a) => a.map((x) => x.trim()));

// Datum wie in der App (lokale Zeit): Montag dieser Woche + n Tage
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const now = new Date();
const wdToday = (now.getDay() + 6) % 7;
const day = (n) => { const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - wdToday + n); return iso(d); };
const ch = (isoDate) => `${isoDate.slice(8, 10)}.${isoDate.slice(5, 7)}.${isoDate.slice(0, 4)}`;
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const MON = day(0), SAT = day(5), SUN = day(6);

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', locale: 'de-CH' });
  const p = await ctx.newPage(); watch(p);

  // ===== Teamleiterin Sandra Meier: sieht und plant nur Gruppe A =====
  await login(p, 'Disponentin');
  ok(await p.locator('a.tile[href$="personalplanung"]').count() === 1, 'Kachel «Personalplanung» auf der Startseite');
  await p.locator('a.tile[href$="personalplanung"]').click(); await p.waitForSelector('.sp-grid.week');
  ok(await p.getByRole('tab', { name: 'Schichtplan' }).count() === 1 && await p.getByRole('tab', { name: 'Gruppen' }).count() === 1 && await p.getByRole('tab', { name: 'Schichtarten' }).count() === 1, 'Teamleiterin: Reiter Schichtplan, Gruppen, Schichtarten');
  ok(await p.getByRole('tab', { name: 'Mein Plan' }).count() === 0, 'Kein «Mein Plan», weil sie selbst in keiner Gruppe ist');
  ok(await count(p.locator('.sp-sec'), 1) === 1, 'Nur eine Gruppe im Plan');
  ok((await p.locator('.sp-sec').innerText()).includes('Gruppe A · 3 Personen'), 'Gruppe A mit 3 Personen');
  const names = await texts(p.locator('.sp-grid .sp-person b'));
  ok(names.join(',') === 'Ana Gashi,Daniel Steiner,Marco Keller', 'Zeilen: Ana Gashi, Daniel Steiner, Marco Keller (' + names.join(', ') + ')');
  ok(!(await p.locator('.sp-grid').innerText()).includes('Lea Brunner'), 'Gruppe B (Lea Brunner) ist für Sandra unsichtbar');
  ok((await texts(p.locator('#sp-g option'))).join('|') === 'Alle meine Gruppen|Gruppe A', 'Gruppenauswahl: «Alle meine Gruppen» und «Gruppe A»');
  ok(await seen(p.getByRole('button', { name: `Marco Keller, ${ch(MON)}: Frühschicht 06:00–14:30 · Pausen: 10:00–10:30 (30 Min.) · 8 Std.` })), 'Schicht von Marco am Montag mit Pause und Arbeitszeit');
  const sums = await texts(p.locator('.sp-grid tbody td.sp-sum'));
  ok(sums.join('|') === '40|47.5|40', 'Stunden pro Woche: 40 / 47.5 / 40 (' + sums.join(' / ') + ')');
  ok((await p.locator('.sp-legend').innerText()).includes('Nachtschicht 22:00–06:00'), 'Legende mit den Schichtarten');
  await p.screenshot({ path: S + 'pp-1-woche.png' });

  // Schicht eintragen: Ana, Samstag, Spätschicht mit zweiter Pause
  await p.getByRole('button', { name: `Schicht für Ana Gashi am ${ch(SAT)} eintragen` }).click(); await p.waitForSelector('.modal');
  ok(await p.inputValue('#sh-d') === SAT, 'Datum ist vorausgefüllt');
  ok((await p.locator('#sh-p option:checked').innerText()) === 'Ana Gashi', 'Person ist vorausgefüllt');
  await p.selectOption('#sh-t', { label: 'S · Spätschicht (13:30–22:00)' });
  ok(await p.inputValue('#sh-s') === '13:30' && await p.inputValue('#sh-e') === '22:00', 'Zeiten aus der Schichtart übernommen');
  ok(await p.inputValue('[aria-label="Pause 1 Beginn"]') === '18:00', 'Standardpause der Schichtart übernommen');
  await p.getByRole('button', { name: '+ Pause' }).click();
  await p.fill('[aria-label="Pause 2 Beginn"]', '23:00');
  await p.locator('.modal').getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(p.locator('.modal .err', { hasText: 'Die Pause um 23:00 liegt ausserhalb der Schicht.' })), 'Fehler: Pause ausserhalb der Schicht');
  await p.fill('[aria-label="Pause 2 Beginn"]', '16:00');
  await p.selectOption('[aria-label="Pause 2 Dauer"]', '15');
  ok((await p.locator('.sp-sumline').innerText()).includes('Arbeitszeit 7.8 Std. · Pausen 45 Min.'), 'Zusammenfassung: 7.8 Std., 45 Min. Pause');
  await p.locator('.modal').getByRole('button', { name: 'Speichern' }).click();
  ok((await toast(p, 'Schicht eingetragen')).includes(`Ana Gashi, ${ch(SAT)} 13:30–22:00`), 'Schicht eingetragen');
  const anaSat = p.getByRole('button', { name: new RegExp(`^Ana Gashi, ${ch(SAT).replace(/\./g, '\\.')}: Spätschicht 13:30–22:00 · Pausen: 16:00–16:15 \\(15 Min\\.\\), 18:00–18:30 \\(30 Min\\.\\)`) });
  ok(await seen(anaSat), 'Neue Schicht im Plan, Pausen der Zeit nach sortiert');

  // Überschneidung mit Nachtschicht vom Vortag
  await p.getByRole('button', { name: `Schicht für Daniel Steiner am ${ch(SUN)} eintragen` }).click(); await p.waitForSelector('.modal');
  await p.fill('#sh-s', '05:00');
  await p.locator('.modal').getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(p.locator('.modal .err', { hasText: `Daniel Steiner ist am ${ch(SAT)} schon von 22:00–06:00 eingeplant.` })), 'Überschneidung mit der Nachtschicht vom Samstag erkannt');
  await p.locator('.modal').getByRole('button', { name: 'Abbrechen' }).click();

  // Schicht ändern und löschen
  await anaSat.click(); await p.waitForSelector('.modal');
  ok(await p.locator('.modal h2', { hasText: 'Schicht bearbeiten' }).count() === 1, 'Dialog «Schicht bearbeiten»');
  ok(await p.inputValue('#sh-d') === SAT, 'Bearbeiten öffnet die angeklickte Schicht (richtiges Datum)');
  await p.fill('#sh-e', '21:00');
  await p.locator('.modal').getByRole('button', { name: 'Speichern' }).click();
  ok((await toast(p, 'Schicht geändert')).includes('13:30–21:00'), 'Schicht geändert');
  const anaSat2 = p.getByRole('button', { name: new RegExp(`^Ana Gashi, ${ch(SAT).replace(/\./g, '\\.')}: Spätschicht 13:30–21:00`) });
  ok(await seen(anaSat2), 'Geänderte Zeit im Plan');
  await anaSat2.click(); await p.waitForSelector('.modal');
  await p.getByRole('button', { name: 'Löschen' }).click();
  await p.getByRole('button', { name: 'Wirklich löschen?' }).click();
  await toast(p, 'Schicht gelöscht');
  ok(await until(p, () => !document.querySelector('.sp-chip[aria-label^="Ana Gashi"][aria-label*="21:00"]')), 'Schicht gelöscht');

  // Tagesansicht
  await p.getByRole('tab', { name: 'Tag' }).click(); await p.waitForSelector('.sp-day');
  for (let i = 0; i < wdToday; i++) await p.getByRole('button', { name: 'Vorheriger Tag' }).click();
  const mon = new Date(MON + 'T00:00:00');
  ok((await p.locator('.sp-range').innerText()) === `Montag, ${mon.getDate()}. ${MONTHS[mon.getMonth()]} ${mon.getFullYear()}`, 'Tagesansicht: Montag');
  ok(await count(p.locator('.sp-bar'), 3) === 3, 'Montag: 3 Schichten als Balken');
  ok(await p.locator('.sp-brk').count() === 3, 'Pausen als Streifen im Balken');
  await p.screenshot({ path: S + 'pp-2-tag.png' });
  for (let i = 0; i < 6; i++) await p.getByRole('button', { name: 'Nächster Tag' }).click();
  ok(await seen(p.locator('.sp-bar.prev[aria-label^="Daniel Steiner: seit Vortag, Nachtschicht"]')), 'Sonntag: Nachtschicht vom Samstag wird bis 06:00 angezeigt');
  ok(await p.locator('.sp-free', { hasText: 'frei' }).count() >= 2, 'Freie Personen mit «frei · + eintragen»');

  // Monatsansicht
  await p.getByRole('tab', { name: 'Monat' }).click(); await p.waitForSelector('.sp-grid.month');
  const sun = new Date(SUN + 'T00:00:00');
  ok((await p.locator('.sp-range').innerText()) === `${MONTHS[sun.getMonth()]} ${sun.getFullYear()}`, 'Monatsansicht mit Monatsname');
  ok(await p.locator('.sp-grid.month thead th').count() >= 30, 'Alle Tage des Monats als Spalten');
  ok(await p.locator('.sp-grid.month .sp-code').count() > 0, 'Schichten als Kürzel');
  await p.screenshot({ path: S + 'pp-3-monat.png', fullPage: true });

  // Mehrere Personen einteilen: leere Woche (übernächste)
  await p.getByRole('tab', { name: 'Woche' }).click(); await p.waitForSelector('.sp-grid.week');
  await p.getByRole('button', { name: 'Nächste Woche' }).click(); await p.getByRole('button', { name: 'Nächste Woche' }).click();
  ok(await until(p, () => document.querySelectorAll('.sp-chip').length === 0), 'Übernächste Woche ist leer');
  await p.getByRole('button', { name: 'Einteilen' }).click(); await p.waitForSelector('.modal');
  const cnt = () => p.locator('.sp-count').innerText();
  ok((await cnt()) === '15 Schichten', 'Ganze Gruppe A, Mo–Fr vorgewählt: 15 Schichten');
  await p.locator('.modal').getByRole('button', { name: 'keine' }).click();
  ok((await cnt()) === '0 Schichten' && await p.locator('.modal').getByRole('button', { name: 'Einteilen', exact: true }).isDisabled(), 'Niemand gewählt: Einteilen gesperrt');
  await p.locator('.modal').getByRole('checkbox', { name: 'Marco Keller' }).click();
  ok((await cnt()) === '5 Schichten', 'Nur Marco: 5 Schichten');
  await p.locator('.modal').getByRole('button', { name: 'Sa', exact: true }).click();
  ok((await cnt()) === '6 Schichten', 'Samstag dazu: 6 Schichten');
  await p.locator('.modal').getByRole('button', { name: 'Sa', exact: true }).click();
  await p.locator('.modal').getByRole('button', { name: 'ganze Gruppe A' }).click();
  ok((await cnt()) === '15 Schichten', 'Ganze Gruppe A: 15 Schichten');
  await p.screenshot({ path: S + 'pp-4-einteilen.png' });
  await p.locator('.modal').getByRole('button', { name: 'Einteilen', exact: true }).click();
  ok((await toast(p, 'eingetragen')).includes('15 Schichten eingetragen.'), '15 Schichten eingetragen');
  ok(await count(p.locator('.sp-chip'), 15) === 15, '15 Schichten im Plan');

  // Vorwoche übernehmen, zweimal (beim zweiten Mal alles schon eingeplant)
  await p.getByRole('button', { name: 'Nächste Woche' }).click();
  ok(await until(p, () => document.querySelectorAll('.sp-chip').length === 0), 'Folgewoche leer');
  await p.getByRole('button', { name: 'Vorwoche übernehmen' }).click();
  ok((await toast(p, 'aus der Vorwoche')).includes('15 Schichten aus der Vorwoche übernommen.'), 'Vorwoche übernommen: 15 Schichten');
  ok(await count(p.locator('.sp-chip'), 15) === 15, '15 Schichten in der Folgewoche');
  await p.getByRole('button', { name: 'Vorwoche übernehmen' }).click();
  ok((await toast(p, 'übersprungen')).includes('0 Schichten aus der Vorwoche übernommen, 15 übersprungen (schon eingeplant).'), 'Zweites Übernehmen: nichts doppelt');
  // Ersetzen: ganze Woche auf Spätschicht
  await p.getByRole('button', { name: 'Einteilen' }).click(); await p.waitForSelector('.modal');
  await p.selectOption('#bk-y', { label: 'S · Spätschicht' });
  await p.locator('.modal').getByRole('checkbox', { name: 'Bestehende Schichten an diesen Tagen ersetzen' }).click();
  await p.locator('.modal').getByRole('button', { name: 'Einteilen', exact: true }).click();
  ok((await toast(p, 'ersetzt')).includes('15 Schichten eingetragen, 15 ersetzt.'), 'Bestehende Schichten ersetzt');
  ok(await until(p, () => [...document.querySelectorAll('.sp-chip')].length === 15 && [...document.querySelectorAll('.sp-chip')].every((c) => c.textContent.startsWith('S 13:30'))), 'Ganze Woche jetzt Spätschicht');

  // Gruppen: Mitglied entfernen und wieder hinzufügen, neue Gruppe
  await p.getByRole('tab', { name: 'Gruppen' }).click(); await p.waitForSelector('.sp-groups');
  ok(await p.locator('.sp-group').count() === 1, 'Teamleiterin sieht nur ihre Gruppe');
  ok((await p.locator('.sp-ghead').innerText()).includes('Leitung: Sandra Meier · 3 Mitglieder'), 'Leitung und Mitgliederzahl');
  await p.getByRole('button', { name: 'Daniel Steiner aus Gruppe A entfernen' }).click();
  await toast(p, 'entfernt');
  ok(await count(p.locator('.sp-members li'), 2) === 2, 'Daniel aus Gruppe A entfernt');
  await p.getByRole('combobox', { name: 'Mitarbeiter/in zu Gruppe A hinzufügen' }).selectOption({ label: 'Daniel Steiner · Techniker' });
  await p.locator('.sp-addm').getByRole('button', { name: 'Hinzufügen' }).click();
  ok((await toast(p, 'ist jetzt in')).includes('Daniel Steiner ist jetzt in Gruppe A.'), 'Daniel wieder in Gruppe A');
  ok(await count(p.locator('.sp-members li'), 3) === 3, 'Wieder 3 Mitglieder');
  await p.getByRole('button', { name: 'Neue Gruppe' }).click(); await p.waitForSelector('.modal');
  ok(await p.locator('#gr-l').count() === 0, 'Teamleiterin wählt keine Leitung: sie leitet neue Gruppen selbst');
  await p.fill('#gr-n', 'Gruppe A');
  await p.locator('.modal').getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(p.locator('.modal .err', { hasText: 'Die Gruppe «Gruppe A» gibt es schon.' })), 'Doppelter Gruppenname abgelehnt');
  await p.fill('#gr-n', 'Gruppe C');
  await p.getByRole('radio', { name: 'Farbe Grün' }).click();
  await p.locator('.modal').getByRole('button', { name: 'Speichern' }).click();
  ok((await toast(p, 'angelegt')).includes('Gruppe C angelegt.'), 'Gruppe C angelegt');
  ok(await count(p.locator('.sp-group'), 2) === 2, 'Zwei Gruppen');
  await p.screenshot({ path: S + 'pp-5-gruppen.png' });

  // Schichtart anlegen
  await p.getByRole('tab', { name: 'Schichtarten' }).click(); await p.waitForSelector('.sp-type');
  ok(await p.locator('.sp-type').count() === 4, '4 Schichtarten');
  await p.getByRole('button', { name: 'Neue Schichtart' }).click(); await p.waitForSelector('.modal');
  await p.fill('#ty-n', 'Wochenende'); await p.fill('#ty-c', 'f');
  await p.locator('.modal').getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(p.locator('.modal .err', { hasText: 'Das Kürzel «F» ist schon vergeben.' })), 'Doppeltes Kürzel abgelehnt');
  await p.fill('#ty-c', 'w'); await p.fill('#ty-s', '08:00'); await p.fill('#ty-e', '16:00');
  ok(await p.inputValue('#ty-c') === 'W', 'Kürzel in Grossbuchstaben');
  await p.locator('.modal').getByRole('button', { name: 'Speichern' }).click();
  ok((await toast(p, 'Schichtart')).includes('Schichtart W · Wochenende gespeichert.'), 'Schichtart gespeichert');
  ok(await count(p.locator('.sp-type'), 5) === 5, '5 Schichtarten');
  await p.getByRole('tab', { name: 'Schichtplan' }).click(); await p.waitForSelector('.sp-grid');
  ok((await texts(p.locator('#sp-g option'))).join('|') === 'Alle meine Gruppen|Gruppe A|Gruppe C', 'Neue Gruppe in der Auswahl');
  await p.selectOption('#sp-g', { label: 'Gruppe C' });
  ok(await seen(p.locator('.sp-grid td', { hasText: 'Noch niemand in dieser Gruppe' })), 'Leere Gruppe mit Hinweis');

  // ===== Teamleiterin Lea Brunner (Anmeldung mit E-Mail und Passwort) =====
  await logout(p);
  await go(p, '/'); // sonst landet die Anmeldung wieder auf der zuletzt offenen Seite
  await p.fill('#l-e', 'lea.brunner@muster-sb.ch'); await p.fill('#l-p', 'demo1234');
  await p.getByRole('button', { name: 'Anmelden', exact: true }).click(); await p.waitForSelector('.tiles');
  await go(p, '/m/personalplanung'); await p.waitForSelector('.sp-grid');
  ok(await p.getByRole('tab', { name: 'Mein Plan' }).count() === 1, 'Lea ist selbst in Gruppe B: Reiter «Mein Plan»');
  ok((await p.locator('.sp-sec').allInnerTexts()).join('|').includes('Gruppe B · 3 Personen') && await p.locator('.sp-sec').count() === 1, 'Lea sieht nur Gruppe B');
  ok((await texts(p.locator('.sp-grid .sp-person b'))).join(',') === 'Beat Hug,Lea Brunner,Nina Roth', 'Gruppe B: Beat Hug, Lea Brunner, Nina Roth');
  await p.getByRole('button', { name: `Schicht für Nina Roth am ${ch(SAT)} eintragen` }).click(); await p.waitForSelector('.modal');
  ok((await texts(p.locator('#sh-p option'))).join(',') === 'Beat Hug,Lea Brunner,Nina Roth', 'Einplanen nur für die eigene Gruppe');
  await p.locator('.modal').getByRole('button', { name: 'Abbrechen' }).click();
  await p.getByRole('tab', { name: 'Mein Plan' }).click(); await p.waitForSelector('.sp-mylist');
  ok(await p.locator('.sp-myday').count() === 7, 'Mein Plan: 7 Tage');
  ok((await p.locator('.sp-mylist').innerText()).includes('Tagdienst · 07:30–17:00'), 'Eigene Schichten mit Zeit');
  ok((await p.locator('.sp-mylist').innerText()).includes('Pausen: 09:30–09:45 (15 Min.), 12:00–12:45 (45 Min.)'), 'Eigene Pausen sichtbar');

  // ===== Firmen-Admin: alle Gruppen, «Ohne Gruppe», Teamleitung bestimmen =====
  await login(p, 'Firmen-Admin');
  await go(p, '/m/personalplanung'); await p.waitForSelector('.sp-grid');
  ok((await texts(p.locator('#sp-g option'))).join('|') === 'Alle Gruppen|Gruppe A|Gruppe B|Ohne Gruppe', 'Admin: alle Gruppen und «Ohne Gruppe»');
  ok(await p.getByRole('tab', { name: 'Mein Plan' }).count() === 0, 'Admin ohne eigenen Plan (in keiner Gruppe)');
  const ohne = await p.locator('.sp-grid').innerText();
  ok(ohne.includes('Ohne Gruppe · 2 Personen') && ohne.includes('Reto Meier') && ohne.includes('Sandra Meier'), 'Ohne Gruppe: Reto Meier und Sandra Meier');
  ok(!ohne.includes('Sven Huber'), 'Deaktivierter Zugang (Sven Huber) wird nicht eingeplant');
  await p.screenshot({ path: S + 'pp-6-admin.png', fullPage: true });
  await p.getByRole('tab', { name: 'Gruppen' }).click(); await p.waitForSelector('.sp-groups');
  ok(await p.locator('.sp-group').count() === 2, 'Admin sieht alle Gruppen');
  await p.getByRole('button', { name: 'Neue Gruppe' }).click(); await p.waitForSelector('.modal');
  const leads = await texts(p.locator('#gr-l option'));
  ok(leads[0] === '– nur Administration –' && leads.includes('Reto Meier (Admin)') && leads.includes('Sandra Meier') && leads.includes('Lea Brunner') && !leads.includes('Marco Keller'), 'Teamleitung: nur Admin und Personen mit «Darf bearbeiten» (' + leads.join(', ') + ')');
  await p.fill('#gr-n', 'Nachtdienst'); await p.selectOption('#gr-l', { label: 'Lea Brunner' });
  await p.locator('.modal').getByRole('button', { name: 'Speichern' }).click();
  await toast(p, 'angelegt');
  ok(await seen(p.locator('.sp-ghead', { hasText: 'Leitung: Lea Brunner' }).filter({ hasText: 'Nachtdienst' })), 'Gruppe «Nachtdienst» mit Leitung Lea Brunner');
  // Rechte: Hinweis und Vorlage für Teamleiter
  await go(p, '/verwaltung'); await p.waitForSelector('.rights');
  await p.locator('.emp', { hasText: 'Marco Keller' }).click();
  ok(await seen(p.locator('.rhint', { hasText: 'bearbeiten = Teamleiter/in' })), 'Rechte: Hinweis «bearbeiten = Teamleiter/in»');
  await p.getByRole('button', { name: 'Mitarbeiter anlegen' }).click(); await p.waitForSelector('#n-v');
  ok((await texts(p.locator('#n-v option'))).includes('Teamleiter/in (plant Gruppen und Schichten)'), 'Rechte-Vorlage «Teamleiter/in»');
  await p.keyboard.press('Escape');

  // ===== Mitarbeiter Marco Keller auf dem Handy: nur der eigene Plan =====
  const m = await b.newContext({ ...devices['iPhone 13'], reducedMotion: 'reduce', locale: 'de-CH' });
  const mp = await m.newPage(); watch(mp);
  await login(mp, 'Techniker');
  ok(await seen(mp.locator('.nextshift')), 'Startseite: Karte «Nächste Schicht»');
  ok((await mp.locator('.nextshift').innerText()).includes('Pausen:'), 'Nächste Schicht mit Pausen');
  await mp.screenshot({ path: S + 'pp-7-home-handy.png' });
  await mp.locator('.nextshift').click(); await mp.waitForSelector('.sp-next');
  ok(await mp.getByRole('tab', { name: 'Schichtplan' }).count() === 0 && await mp.getByRole('tab', { name: 'Gruppen' }).count() === 0, 'Mitarbeiter: kein Schichtplan der anderen, keine Gruppenverwaltung');
  ok(await mp.locator('.sp-add, .sp-free').count() === 0 && await mp.getByRole('button', { name: 'Einteilen' }).count() === 0, 'Mitarbeiter kann nichts eintragen');
  ok(await mp.locator('.sp-myday').count() === 7, 'Eigener Wochenplan mit 7 Tagen');
  ok((await mp.locator('.sp-mylist').innerText()).includes('Frühschicht · 06:00–14:30'), 'Eigene Frühschichten');
  ok(!(await mp.locator('main').innerText()).includes('Daniel Steiner'), 'Keine Namen anderer Mitarbeitender');
  ok(await mp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'Handy: Wochenplan ohne seitliches Scrollen');
  await mp.screenshot({ path: S + 'pp-8-mein-handy.png', fullPage: true });
  await mp.getByRole('tab', { name: 'Monat' }).click(); await mp.waitForSelector('.sp-cal');
  ok(await mp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'Handy: Monatskalender ohne seitliches Scrollen');
  await mp.getByRole('gridcell', { name: new RegExp('^' + ch(iso(now)).replace(/\./g, '\\.')) }).click();
  ok(await seen(mp.locator('.card h2', { hasText: 'Heute' })), 'Klick auf einen Tag öffnet die Tagesansicht');
  await mp.screenshot({ path: S + 'pp-9-tag-handy.png', fullPage: true });

  await b.close(); srv.close();
  console.log(errors.length ? '\n' + errors.join('\n') : '\nAlles ok');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
