// Klicktest: Module pro Firma, alle oder einzeln (0024_module_auswahl.sql). Der Superadmin legt eine Firma mit
// Maske «Anderes» (nur Zeiterfassung) und eigenem Preis an, schaltet im Firmenprofil alle frei, alle ab (mit Rückfrage)
// und einzeln wieder ein. Die Firma mit nur Zeiterfassung sieht nur dieses Modul, vergibt nur dafür Rechte und sieht in den
// Einstellungen nur die passenden Bereiche.
// Start: npm run build:demo && node tests/module-auswahl-klicktest.cjs   (Screenshots: SHOTS=<ordner>)
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4973);
const URL = 'http://localhost:4973/index.html';
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
const KEY = 'trick2-demo-v26';
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const db = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const text = async (loc) => (await loc.innerText()).replace(/\s+/g, ' ');
const ALL = 21;

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'de-CH', reducedMotion: 'reduce' });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await p.goto(URL); await p.evaluate(() => localStorage.clear()); await p.reload();
  await p.getByRole('button', { name: /^Superadmin/ }).click(); await p.waitForSelector('.kpi, .t');
  const vorher = JSON.stringify((await db(p)).companies.map((c) => [c.id, c.modules]));

  // ---------- Neue Firma: Auswahl «Einzeln», nur Zeiterfassung, eigener Preis ----------
  await p.getByRole('button', { name: 'Unternehmen' }).click();
  const dlg = p.getByRole('dialog', { name: 'Neues Unternehmen' });
  await dlg.waitFor();
  ok(await dlg.getByRole('radio').count() === 6, 'Neue Firma: 6 Masken zur Wahl');
  ok(!(await dlg.getByRole('radio').first().isChecked()), 'Keine Maske vorgewählt');
  ok(await dlg.getByRole('checkbox', { name: 'Zeiterfassung' }).count() === 0, 'Ohne Maske keine Modulauswahl sichtbar');
  ok((await text(dlg)).includes('noch keine Maske gewählt'), 'Zusammenfassung: «noch keine Maske gewählt»');
  ok(await dlg.locator('#c-p').inputValue() === '35', 'Preis pro Lizenz vorgefüllt mit 35');
  await dlg.locator('#c-n').fill('Claude-Test Zeit AG');
  await dlg.locator('#c-l').fill('4');
  await dlg.locator('#c-an').fill('Zora Zeit');
  await dlg.locator('#c-ae').fill('claude-test-zeit@example.ch');
  await dlg.locator('#c-ap').fill('ZeitTest2026!');
  // ohne Maske: Hinweis, nichts angelegt
  await p.getByRole('button', { name: 'Anlegen', exact: true }).click();
  ok(await seen(dlg.getByText('Bitte eine Maske wählen'), 3000), 'Ohne Maske: Hinweis «Bitte eine Maske wählen»');
  ok(!(await db(p)).companies.some((c) => c.name === 'Claude-Test Zeit AG'), 'Ohne Maske wird nichts angelegt');
  // Maske Sicherheitsdienst: passende Module vorgewählt, Branche gesetzt
  await dlg.getByRole('radio', { name: /Sicherheitsdienst/ }).check();
  ok(await dlg.locator('#c-b').inputValue() === 'Sicherheitsdienst', 'Maske setzt die Branche «Sicherheitsdienst»');
  ok(await dlg.getByRole('checkbox', { name: 'Personalplanung' }).isChecked() && await dlg.getByRole('checkbox', { name: 'Monitoringpläne & Karten' }).isChecked(), 'Sicherheitsdienst: Personalplanung und Karten vorgewählt');
  ok(!(await dlg.getByRole('checkbox', { name: 'Biozid-Nachweis' }).isChecked()) && !(await dlg.getByRole('checkbox', { name: 'Lagerverwaltung' }).isChecked()), 'Sicherheitsdienst: ohne Biozid-Nachweis und Lager');
  ok((await text(dlg)).includes('Maske Sicherheitsdienst, 17 von 21 Modulen'), 'Zusammenfassung: Maske Sicherheitsdienst, 17 von 21 Modulen');
  // ein Modul dazunehmen: «1 Änderung zur Maske», «Wie Maske» setzt zurück
  await dlg.getByRole('checkbox', { name: 'Lagerverwaltung' }).check();
  ok((await text(dlg.locator('.modbar'))).includes('1 Änderung zur Maske'), 'Lager dazugenommen: «1 Änderung zur Maske»');
  await dlg.getByRole('button', { name: 'Wie Maske' }).click();
  ok(!(await dlg.getByRole('checkbox', { name: 'Lagerverwaltung' }).isChecked()), '«Wie Maske» nimmt das Lager wieder weg');
  // Maske Schädlingsbekämpfung = alle Module
  await dlg.getByRole('radio', { name: /Schädlingsbekämpfung/ }).check();
  ok((await text(dlg)).includes('alle 21 Module'), 'Schädlingsbekämpfung: alle 21 Module');
  await p.screenshot({ path: S + 'm0-masken.png' });
  // Anderes: von Hand, startet leer, Branche bleibt wählbar
  await dlg.getByRole('radio', { name: /Anderes/ }).check();
  ok(await dlg.getByRole('checkbox', { name: 'Zeiterfassung' }).isVisible(), 'Anderes: Einzelauswahl erscheint');
  ok(await dlg.getByRole('checkbox').count() >= ALL + 1, 'Alle 21 Module stehen zur Auswahl');
  ok(await dlg.locator('#c-b').inputValue() === 'Andere', 'Anderes: Branche «Andere»');
  await dlg.locator('#c-b').selectOption('Gemeindeverwaltung');
  // ohne Auswahl: Hinweis, nichts angelegt
  await p.getByRole('button', { name: 'Anlegen', exact: true }).click();
  ok(await seen(dlg.getByText('Bitte mindestens ein Modul auswählen'), 3000), 'Ohne Modul: Hinweis «Bitte mindestens ein Modul auswählen»');
  ok(!(await db(p)).companies.some((c) => c.name === 'Claude-Test Zeit AG'), 'Ohne Modul wird nichts angelegt');
  await dlg.getByRole('checkbox', { name: 'Zeiterfassung' }).check();
  await dlg.locator('#c-p').fill('15');
  ok((await text(dlg)).includes('1 von 21 Modulen') && (await text(dlg)).includes('Fr. 60.– pro Monat'), 'Zusammenfassung: 1 von 21 Modulen, 4 × Fr. 15 = Fr. 60.– pro Monat');
  await p.screenshot({ path: S + 'm1-neue-firma.png' });
  await p.getByRole('button', { name: 'Anlegen', exact: true }).click();
  await dlg.waitFor({ state: 'detached' });
  let co = (await db(p)).companies.find((c) => c.name === 'Claude-Test Zeit AG');
  ok(!!co, 'Firma ist angelegt');
  ok(co && JSON.stringify(co.modules) === '["zeiterfassung"]', 'Neue Firma hat nur die Zeiterfassung (' + JSON.stringify(co?.modules) + ')');
  ok(co && co.price_per_license === 15, 'Neue Firma hat den Preis Fr. 15 pro Lizenz');
  ok(co && co.license_count === 4, 'Neue Firma hat 4 Lizenzen');
  ok(co && co.branch === 'Gemeindeverwaltung', 'Bei «Anderes» bleibt die gewählte Branche (' + co?.branch + ')');

  // ---------- Firmenprofil: Zähler, alle frei, alle ab, einzeln ----------
  await p.getByRole('row', { name: /Claude-Test Zeit AG/ }).getByRole('link', { name: 'Einsehen' }).click();
  await p.waitForSelector('.modbar');
  const bar = p.locator('.modbar');
  ok((await text(bar)).includes('1 von 21 Modulen freigeschaltet'), 'Profil: «1 von 21 Modulen freigeschaltet»');
  ok(await p.locator('#d-p').inputValue() === '15', 'Profil: Preis 15');
  ok(await p.getByRole('switch', { name: 'Zeiterfassung' }).getAttribute('aria-checked') === 'true', 'Schalter Zeiterfassung ist an');
  ok(await p.getByRole('switch', { name: 'Kunden' }).getAttribute('aria-checked') === 'false', 'Schalter Kunden ist aus');
  ok(await seen(p.locator('.card').filter({ hasText: 'Protokoll' }).getByText(/1 von 21 Modulen · abgeschaltet: Anfragen/), 3000), 'Protokoll zeigt die Auswahl');
  await p.screenshot({ path: S + 'm2-profil-eine.png', fullPage: false });

  await bar.getByRole('button', { name: 'Alle freischalten' }).click();
  ok(await seen(bar.getByText('Alle 21 Module freigeschaltet'), 4000), 'Nach «Alle freischalten»: «Alle 21 Module freigeschaltet»');
  ok(await bar.getByRole('button', { name: 'Alle freischalten' }).isDisabled(), '«Alle freischalten» ist dann ausgegraut');
  co = (await db(p)).companies.find((c) => c.name === 'Claude-Test Zeit AG');
  ok(co.modules.length === ALL, 'Alle 21 Module in den Daten');
  ok(await p.getByRole('switch', { name: 'Cockpit' }).getAttribute('aria-checked') === 'true', 'Schalter Cockpit ist jetzt an');

  await bar.getByRole('button', { name: 'Alle abschalten' }).click();
  const ask = p.getByRole('dialog', { name: 'Alle Module abschalten?' });
  ok(await seen(ask, 3000), 'Rückfrage «Alle Module abschalten?»');
  ok((await text(ask)).includes('die Daten der Firma bleiben erhalten'), 'Rückfrage erklärt: Daten bleiben erhalten');
  await ask.getByRole('button', { name: 'Abbrechen' }).click();
  ok((await db(p)).companies.find((c) => c.name === 'Claude-Test Zeit AG').modules.length === ALL, 'Abbrechen ändert nichts');
  await bar.getByRole('button', { name: 'Alle abschalten' }).click();
  await ask.getByRole('button', { name: 'Alle abschalten' }).click();
  ok(await seen(bar.getByText('0 von 21 Modulen freigeschaltet'), 4000), 'Nach «Alle abschalten»: «0 von 21 Modulen freigeschaltet»');
  ok(await bar.getByRole('button', { name: 'Alle abschalten' }).isDisabled(), '«Alle abschalten» ist dann ausgegraut');

  await p.getByRole('switch', { name: 'Zeiterfassung' }).click();
  ok(await seen(bar.getByText('1 von 21 Modulen freigeschaltet'), 4000), 'Einzeln Zeiterfassung eingeschaltet: «1 von 21»');
  ok(JSON.stringify((await db(p)).companies.find((c) => c.name === 'Claude-Test Zeit AG').modules) === '["zeiterfassung"]', 'Nur Zeiterfassung in den Daten');
  const log = await text(p.locator('.card').filter({ hasText: 'Protokoll' }));
  ok(/1 von 21 Modulen · freigeschaltet: Zeiterfassung/.test(log) && /0 von 21 Modulen · abgeschaltet/.test(log) && /alle 21 Module · freigeschaltet/.test(log), 'Protokoll: jede Änderung mit einem Eintrag');
  await p.screenshot({ path: S + 'm3-profil.png' });

  // Muster-Firma bleibt unberührt
  ok(JSON.stringify((await db(p)).companies.filter((c) => c.name !== 'Claude-Test Zeit AG').map((c) => [c.id, c.modules])) === vorher, 'Andere Firmen behalten ihre Module unverändert');

  // ---------- Firma mit nur Zeiterfassung: Admin ----------
  await p.getByRole('button', { name: 'Abmelden' }).first().click();
  await p.waitForSelector('#l-e');
  await p.fill('#l-e', 'claude-test-zeit@example.ch'); await p.fill('#l-p', 'ZeitTest2026!');
  await p.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await p.waitForSelector('.tiles');
  const tiles = (await p.locator('.tiles a, .tiles button').allInnerTexts()).map((t) => t.replace(/\u00ad/g, ''));
  ok(tiles.some((t) => /Zeiterfassung/.test(t)), 'Admin der Zeit AG sieht die Kachel Zeiterfassung');
  ok(!tiles.some((t) => /Einsatzplanung|Kunden|Buchhaltung|Cockpit|Anfragen/.test(t)), 'Keine Kacheln anderer Module (' + tiles.map((t) => t.split('\n')[0]).join(', ') + ')');
  const nav = await text(p.locator('nav').first());
  ok(!/Einsatzplanung|Buchhaltung/.test(nav), 'Navigation ohne andere Module');
  await p.screenshot({ path: S + 'm4-zeit-ag.png' });
  await p.goto(URL + '#/m/zeiterfassung'); await p.waitForTimeout(800);
  ok(await seen(p.getByRole('heading', { name: 'Zeiterfassung' }), 4000), 'Zeiterfassung öffnet');
  await p.goto(URL + '#/m/buchhaltung'); await p.waitForTimeout(800);
  ok(!(await seen(p.getByRole('button', { name: 'Neue Rechnung' }), 1500)), 'Buchhaltung ist für die Zeit AG gesperrt');

  // Mitarbeiter anlegen: nur Zeiterfassung als Recht
  await p.goto(URL + '#/verwaltung'); await p.waitForSelector('.rights, .t, .licm');
  await p.getByRole('button', { name: 'Mitarbeiter anlegen' }).click();
  await p.fill('#n-n', 'Claude-Test Mitarbeiter'); await p.fill('#n-e', 'claude-test-ma@example.ch');
  await p.getByRole('button', { name: 'Anlegen', exact: true }).click();
  await p.locator('.modal').waitFor({ state: 'detached' }); await p.waitForTimeout(400);
  const ma = (await db(p)).users.find((x) => x.email === 'claude-test-ma@example.ch');
  ok(!!ma, 'Mitarbeiter in der Zeit AG angelegt');
  ok(ma && Object.keys(ma.perms).every((k) => k === 'zeiterfassung'), 'Rechte nur in der Zeiterfassung (' + Object.keys(ma?.perms ?? {}).join(', ') + ')');
  await p.getByRole('option', { name: /Claude-Test Mitarbeiter/ }).click(); await p.waitForTimeout(500);
  const rights = await text(p.locator('.rights').first());
  ok(/Zeiterfassung/.test(rights) && !/Einsatzplanung|Buchhaltung|Lagerverwaltung/.test(rights), 'Rechte-Tabelle zeigt nur die Zeiterfassung');
  ok(/von 1 Modulen|1 von 1/.test(rights), 'Rechte: «1 von 1 Modulen»');
  await p.screenshot({ path: S + 'm5-rechte.png' });

  // Einstellungen: nur Bereiche, die zu den Modulen der Firma gehören (hier Arbeitszeit für die Zeiterfassung, dazu das Logo)
  await p.goto(URL + '#/einstellungen'); await p.waitForSelector('.settings');
  const heads = await p.locator('.settings h2').allInnerTexts();
  ok(heads.includes('Firmenlogo') && heads.includes('Arbeitszeit'), 'Einstellungen der Zeit AG: Firmenlogo und Arbeitszeit (' + heads.join(', ') + ')');
  ok(!heads.some((t) => /Rapport|Pauschal|Mehrwertsteuer|Rechnungen|E-Mail/.test(t)), 'Keine Einstellungen zu Einsatzplanung, Buchhaltung oder E-Mail-Versand');
  await p.fill('#s-a', '40'); await p.getByRole('button', { name: 'Einstellungen speichern' }).click();
  ok(await seen(p.getByText('Einstellungen gespeichert.'), 4000), 'Arbeitszeit lässt sich speichern');
  await p.screenshot({ path: S + 'm7-einstellungen.png' });

  // ---------- Handy: Profil der Firma als Superadmin ----------
  const h = await ctx.newPage(); await h.setViewportSize({ width: 390, height: 844 });
  h.on('pageerror', (e) => errors.push('pageerror handy: ' + e.message));
  await h.goto(URL); await h.evaluate(() => { const k = Object.keys(localStorage).find((x) => x.startsWith('trick2-demo')); const d = JSON.parse(localStorage.getItem(k)); d.session = null; localStorage.setItem(k, JSON.stringify(d)); }); await h.reload();
  await h.getByRole('button', { name: /^Superadmin/ }).click(); await h.waitForSelector('.kpi, .t');
  const cid = (await db(h)).companies.find((c) => c.name === 'Claude-Test Zeit AG').id;
  await h.goto(URL + '#/superadmin/firma/' + cid); await h.waitForSelector('.modbar');
  const over = await h.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok(over <= 1, 'Handy: Firmenprofil ohne seitliches Scrollen (' + over + ' px)');
  await h.locator('.modbar').scrollIntoViewIfNeeded();
  await h.screenshot({ path: S + 'm6-handy.png' });

  // ---------- Firmenprofil: Maske übernehmen (Handwerk) ----------
  await h.locator('.modbar').getByRole('button', { name: 'Maske übernehmen' }).click();
  const md = h.getByRole('dialog', { name: 'Maske übernehmen' });
  ok(await seen(md, 3000), 'Dialog «Maske übernehmen» öffnet');
  ok(await md.getByRole('radio', { name: /Anderes/ }).count() === 0, 'Im Profil nur echte Masken (ohne «Anderes»)');
  ok(await md.getByRole('button', { name: 'Übernehmen' }).isDisabled(), 'Ohne gewählte Maske: «Übernehmen» ausgegraut');
  await md.getByRole('radio', { name: /Handwerk/ }).check();
  const diff = await text(md);
  ok(/Kommt dazu: Anfragen, Einsatzplanung, Mängelmeldungen, Kunden/.test(diff) && !/Wird abgeschaltet/.test(diff), 'Vorschau zeigt, was dazukommt (Zeiterfassung bleibt)');
  await h.screenshot({ path: S + 'm8-maske-uebernehmen.png' });
  await md.getByRole('button', { name: 'Übernehmen' }).click();
  await md.waitFor({ state: 'detached' });
  const hw = (await db(h)).companies.find((c) => c.name === 'Claude-Test Zeit AG').modules;
  ok(hw.length === 15 && !hw.includes('monitoring') && !hw.includes('biozid') && hw.includes('lager') && hw.includes('maengel'), 'Firma hat jetzt die 15 Module der Maske Handwerk (' + hw.length + ')');
  ok(await seen(h.locator('.modbar').getByText('15 von 21 Modulen freigeschaltet'), 4000), 'Profil zeigt «15 von 21 Modulen»');
  await h.getByRole('switch', { name: 'Biozid-Nachweis' }).click();
  ok(await seen(h.locator('.modbar').getByText('16 von 21 Modulen freigeschaltet'), 4000), 'Danach einzeln weiter schaltbar: Biozid-Nachweis dazu');

  await b.close(); srv.close();
  console.log(errors.length ? '\nERRORS:\n' + errors.join('\n') : '\nERRORS:\nkeine');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
