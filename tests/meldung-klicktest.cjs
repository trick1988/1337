// Klicktest «Meldung an …» nach dem Einsatz (0040_meldung.sql): freiwillig (nichts vorgewählt), Auswahlliste mit Zentrale, Kunde
// und Mitarbeitenden (mit Lizenz, ohne sich selbst), je mit eigenen Anhängen (Rapport, beim Kunden auch Rechnung), Nachricht,
// Prüfung vor dem Abschliessen, Versand mit Protokoll und Push, später nochmals senden im Auftrag, Zentrale in den Einstellungen.
// Start: npm run build:demo && node tests/meldung-klicktest.cjs   (Screenshots: SHOTS=<ordner>)
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4967);
const URL = 'http://localhost:4967/index.html';
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
const KEY = 'trick2-demo-v31';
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
const toast = async (p, want) => { await p.locator('.toast.on', { hasText: want }).waitFor({ timeout: 10000 }).catch(() => undefined); return p.locator('.toast').innerText(); };
const seen = (loc, ms = 5000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const data = async (p) => JSON.parse(await p.evaluate((k) => localStorage.getItem(k), KEY)).data;
const menu = (p) => p.locator('.ntmenu');
const rowsText = async (p) => (await p.locator('.ntrow .nthead b').allInnerTexts()).join(' | ');

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
  const p = await ctx.newPage(); watch(p);

  // ---------- Techniker schliesst ab und meldet: Zentrale, Kunde mit Rapport und Rechnung, Disponentin ----------
  await login(p, 'Techniker');
  await go(p, '/m/einsatzplanung'); await p.waitForSelector('.mycard');
  // Offener Einsatz bei der Bäckerei (der vom Montag ist ab Dienstag schon erledigt)
  await p.locator('.mycard', { hasText: 'Monitoring-Kontrolle Köderboxen' }).filter({ hasText: 'Frischknecht' }).filter({ has: p.getByRole('button', { name: 'Erledigt' }) }).first().getByRole('button', { name: 'Erledigt' }).click();
  await p.waitForSelector('#rp-w');
  const btn = p.getByRole('button', { name: /^Meldung an/ });
  ok(await btn.count() === 1, 'Im Rapport: Knopf «Meldung an …»');
  ok(await btn.getAttribute('aria-expanded') === 'false' && await p.locator('.ntrow').count() === 0, 'Freiwillig: nichts vorgewählt, Liste geschlossen');
  ok(await seen(p.getByText('Nichts gewählt: Es wird niemand benachrichtigt.')), 'Hinweis: ohne Auswahl wird niemand benachrichtigt');
  ok(await p.getByRole('button', { name: 'Abschliessen und Rapport ablegen' }).count() === 1, 'Ohne Auswahl: Knopf wie bisher «Abschliessen und Rapport ablegen»');
  await btn.click();
  ok(await btn.getAttribute('aria-expanded') === 'true' && await seen(menu(p)), 'Auswahlliste geöffnet');
  const mt = await menu(p).innerText();
  ok(mt.includes('Zentrale') && mt.includes('zentrale@muster-sb.example'), 'Auswahl: Zentrale mit hinterlegter Adresse');
  ok(mt.includes('Kunde: Bäckerei Frischknecht AG') && mt.includes('info@baeckerei-frischknecht.example'), 'Auswahl: Kunde mit E-Mail');
  ok(mt.includes('Sandra Meier') && mt.includes('Reto Meier') && mt.includes('Nina Roth'), 'Auswahl: Mitarbeitende mit Vor- und Nachname');
  ok(!mt.includes('Marco Keller') && !mt.includes('Trick2 Inhaber'), 'Nicht sich selbst und nicht den Superadmin');
  ok(await menu(p).locator('input[type=checkbox]:checked').count() === 0, 'Keine Person vorgewählt');
  await menu(p).getByRole('checkbox', { name: /Zentrale/ }).check();
  await menu(p).getByRole('checkbox', { name: /Kunde: Bäckerei/ }).check();
  await menu(p).getByRole('checkbox', { name: /Sandra Meier/ }).check();
  await p.screenshot({ path: S + 'meldung-1-auswahl.png' });
  await menu(p).getByRole('button', { name: 'Fertig' }).click();
  ok(await menu(p).count() === 0, '«Fertig» schliesst die Liste');
  ok(await rowsText(p) === 'Zentrale | Kunde: Bäckerei Frischknecht AG | Sandra Meier', 'Gewählt: Zentrale, Kunde, Sandra Meier (in dieser Reihenfolge)');
  ok((await btn.innerText()).includes('Meldung an 3 Empfänger'), 'Knopf zeigt die Anzahl');
  const kunde = p.locator('.ntrow', { hasText: 'Kunde: Bäckerei' });
  ok(await kunde.getByLabel('E-Mail an').inputValue() === 'info@baeckerei-frischknecht.example', 'Kunde: Adresse vorgeschlagen');
  ok(await kunde.getByRole('checkbox', { name: 'Rapport (PDF)' }).isChecked() && !(await kunde.getByRole('checkbox', { name: 'Rechnung (PDF)' }).isChecked()), 'Kunde: Rapport angehakt, Rechnung separat wählbar (nicht angehakt)');
  ok(await p.locator('.ntrow', { hasText: 'Zentrale' }).getByRole('checkbox', { name: 'Rechnung (PDF)' }).count() === 0, 'Zentrale: nur Rapport als Anhang');
  ok(await p.locator('.ntrow', { hasText: 'Sandra Meier' }).innerText().then((t) => t.includes('E-Mail und Push aufs Handy')), 'Person: E-Mail und Push');
  await kunde.getByRole('checkbox', { name: 'Rechnung (PDF)' }).check();
  await p.locator('.ntrow', { hasText: 'Sandra Meier' }).getByRole('checkbox', { name: 'Rapport (PDF)' }).uncheck();
  await p.getByLabel('Nachricht (optional)').fill('Zwei Köderboxen beim Hintereingang ersetzt.');
  ok(await p.getByRole('button', { name: 'Abschliessen und melden' }).count() === 1, 'Mit Auswahl: Knopf «Abschliessen und melden»');
  // Ungültige Kundenadresse: Fehler vor dem Abschliessen, Auftrag bleibt offen
  await p.fill('#rp-w', 'Alle 12 Köderboxen kontrolliert, 2 Köder ersetzt.');
  await p.getByRole('radio', { name: 'Stundensatz' }).click();
  await kunde.getByLabel('E-Mail an').fill('info@baeckerei');
  await p.getByRole('button', { name: 'Abschliessen und melden' }).click();
  ok(await seen(p.locator('.modal .err', { hasText: '«info@baeckerei» ist keine gültige E-Mail-Adresse.' })), 'Ungültige Adresse: Hinweis vor dem Abschliessen');
  ok((await data(p)).jobs.find((j) => j.title === 'Monitoring-Kontrolle Köderboxen' && j.assignee_id === 'e2' && j.date === new Date().toISOString().slice(0, 10))?.status !== 'erledigt', 'Auftrag bleibt offen, solange die Meldung nicht stimmt');
  await kunde.getByLabel('E-Mail an').fill('info@baeckerei-frischknecht.example, filiale@baeckerei-frischknecht.example');
  await p.locator('.ntpick').scrollIntoViewIfNeeded();
  await p.screenshot({ path: S + 'meldung-2-empfaenger.png' });
  await p.getByRole('button', { name: 'Abschliessen und melden' }).click();
  const t1 = await toast(p, 'Meldung per E-Mail');
  ok(t1.startsWith('Erledigt.') && t1.includes('Rechnungsentwurf'), 'Toast: erledigt, Rapport und Rechnungsentwurf');
  ok(t1.includes('Meldung per E-Mail an Zentrale, Kunde (Bäckerei Frischknecht AG), Sandra Meier gesendet.'), 'Toast: Meldung an Zentrale, Kunde und Sandra Meier gesendet');
  ok(t1.includes('Push an 1 Person.') && t1.includes('(Demo: keine echte E-Mail)'), 'Toast: Push an 1 Person, Demo-Hinweis');
  await p.waitForSelector('.modal', { state: 'detached' });
  let d = await data(p);
  const job = d.jobs.find((j) => j.title === 'Monitoring-Kontrolle Köderboxen' && j.status === 'erledigt' && j.assignee_id === 'e2' && String(j.report).includes('12 Köderboxen'));
  ok(!!job, 'Auftrag ist erledigt');
  const logs = d.mail_log.filter((l) => l.job_id === job.id);
  ok(logs.length === 3, `Versandprotokoll: 3 E-Mails zum Auftrag (${logs.length})`);
  const lk = logs.find((l) => l.kind === 'rechnung');
  ok(lk && lk.recipients === 'info@baeckerei-frischknecht.example, filiale@baeckerei-frischknecht.example' && /^Rapport und Rechnung R-/.test(lk.subject), 'Kunde: an beide Adressen, Betreff «Rapport und Rechnung …», als Rechnung protokolliert');
  ok(logs.some((l) => l.kind === 'meldung' && l.recipients === 'zentrale@muster-sb.example' && l.subject.startsWith('Auftrag erledigt: Monitoring-Kontrolle Köderboxen')), 'Zentrale: «Auftrag erledigt: …»');
  ok(logs.some((l) => l.kind === 'meldung' && l.recipients === 'sandra.meier@muster-sb.ch'), 'Sandra Meier an ihre Login-Adresse');
  const inv = d.invoices.find((i) => i.job_id === job.id);
  ok(inv && inv.status === 'versendet' && !!inv.sent_at, 'Rechnung mitgeschickt: Status «versendet»');
  const pu = d.push_outbox.filter((x) => x.op === 'done' && x.ref === job.id);
  ok(pu.length === 1 && pu[0].profile_id === 'e1' && pu[0].data.by === 'Marco Keller', 'Push «Auftrag erledigt» an Sandra Meier, gemeldet von Marco Keller');

  // ---------- Zweiter Auftrag: ohne Meldung abschliessen (freiwillig) ----------
  await go(p, '/m/einsatzplanung'); await p.waitForSelector('.mycard');
  await p.locator('.mycard', { hasText: 'Kontrolle Köderboxen Küche' }).first().getByRole('button', { name: 'Erledigt' }).click();
  await p.waitForSelector('#rp-w');
  await p.fill('#rp-w', 'Köderboxen in der Küche kontrolliert, kein Befall.');
  await p.getByRole('radio', { name: 'Stundensatz' }).click();
  await btn.click(); await menu(p).getByRole('checkbox', { name: /Reto Meier/ }).check();
  await p.keyboard.press('Escape');
  ok(await menu(p).count() === 0 && await p.locator('.modal').count() === 1, 'Escape schliesst nur die Liste, nicht den Rapport');
  await p.locator('.ntrow', { hasText: 'Reto Meier' }).getByRole('button', { name: 'Reto Meier entfernen' }).click();
  ok(await p.locator('.ntrow').count() === 0, '× entfernt den Empfänger wieder');
  await p.getByRole('button', { name: 'Abschliessen und Rapport ablegen' }).click();
  await p.waitForFunction(() => { const t = document.querySelector('.toast.on')?.textContent ?? ''; return t.startsWith('Erledigt.') && !t.includes('Meldung per E-Mail'); }, null, { timeout: 10000 }).catch(() => undefined);
  const t2 = await p.locator('.toast').innerText();
  ok(t2.startsWith('Erledigt.') && !t2.includes('Meldung'), 'Ohne Auswahl: nur erledigt, keine Meldung');
  await p.waitForSelector('.modal', { state: 'detached' });
  d = await data(p);
  const job2 = d.jobs.find((j) => j.title === 'Kontrolle Köderboxen Küche' && j.status === 'erledigt' && j.assignee_id === 'e2');
  ok(job2 && !d.mail_log.some((l) => l.job_id === job2.id) && !d.push_outbox.some((x) => x.op === 'done' && x.ref === job2.id), 'Ohne Auswahl: keine E-Mail, keine Push-Nachricht');

  // ---------- Später im Auftrag: «Meldung senden» ----------
  await go(p, '/m/einsatzplanung/auftrag/' + job2.id); await p.waitForSelector('.dhead');
  await p.getByRole('button', { name: 'Meldung senden' }).click();
  await p.waitForSelector('.ntmenu');
  ok(await p.locator('.modal h2', { hasText: 'Meldung: Kontrolle Köderboxen Küche' }).count() === 1, 'Dialog «Meldung» mit geöffneter Auswahl');
  ok(await p.locator('.modal').getByRole('button', { name: 'Meldung senden' }).isDisabled(), 'Senden erst mit Empfänger');
  await menu(p).getByRole('checkbox', { name: /Reto Meier/ }).check();
  await menu(p).getByRole('checkbox', { name: /Kunde: Restaurant Sonne/ }).check();
  await menu(p).getByRole('button', { name: 'Fertig' }).click();
  const k2 = p.locator('.ntrow', { hasText: 'Kunde: Restaurant Sonne' });
  ok(await k2.getByRole('checkbox', { name: 'Rechnung (PDF)' }).count() === 1, 'Rechnung mit Preis: im Auftrag mitschickbar');
  await k2.getByRole('checkbox', { name: 'Rapport (PDF)' }).uncheck();
  await k2.getByRole('checkbox', { name: 'Rechnung (PDF)' }).check();
  await p.screenshot({ path: S + 'meldung-3-spaeter.png' });
  await p.locator('.modal').getByRole('button', { name: 'Meldung senden' }).click();
  const t3 = await toast(p, 'Meldung per E-Mail');
  ok(t3.includes('Meldung per E-Mail an Kunde (Restaurant Sonne GmbH), Reto Meier gesendet.') && t3.includes('Push an 1 Person.'), 'Später gesendet: Kunde und Reto Meier, Push an 1 Person');
  d = await data(p);
  const l2 = d.mail_log.filter((l) => l.job_id === job2.id);
  ok(l2.length === 2 && l2.some((l) => l.kind === 'rechnung' && /^Rechnung R-/.test(l.subject)), 'Kunde: nur die Rechnung (Betreff «Rechnung R-…»)');
  // Nochmals öffnen: bisher gesendet
  await p.getByRole('button', { name: 'Meldung senden' }).click();
  ok(await seen(p.locator('.maillog', { hasText: 'Bisher gesendet' })), 'Im Dialog: «Bisher gesendet»');
  ok((await p.locator('.maillog li').allInnerTexts()).length === 2 && (await p.locator('.maillog').innerText()).includes('von Marco Keller'), 'Zwei Einträge mit Absender');
  // Liste offen: «Abbrechen» schliesst den Dialog mit einem Klick
  await p.locator('.modal').getByRole('button', { name: 'Abbrechen' }).click();
  ok(await p.locator('.modal').waitFor({ state: 'detached', timeout: 3000 }).then(() => true, () => false), 'Bei offener Liste schliesst «Abbrechen» den Dialog mit einem Klick');

  // ---------- Handy: Rapport mit Meldung passt in die Breite ----------
  const m = await b.newContext({ viewport: { width: 375, height: 740 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const mp = await m.newPage(); watch(mp);
  await mp.goto(URL); await mp.evaluate((s) => { const o = JSON.parse(s); for (const k in o) localStorage.setItem(k, o[k]); }, await p.evaluate(() => JSON.stringify(localStorage)));
  await mp.goto(URL + '#/m/einsatzplanung/auftrag/' + job.id); await mp.reload();
  if (await mp.getByRole('button', { name: /^Techniker/ }).count()) { await login(mp, 'Techniker', false); await mp.goto(URL + '#/m/einsatzplanung/auftrag/' + job.id); }
  await mp.waitForSelector('.dhead');
  await mp.getByRole('button', { name: 'Meldung senden' }).click();
  await mp.waitForSelector('.ntmenu');
  await mp.locator('.ntmenu').getByRole('checkbox', { name: /Zentrale/ }).check();
  await mp.locator('.ntmenu').getByRole('checkbox', { name: /Kunde: Bäckerei/ }).check();
  await mp.screenshot({ path: S + 'meldung-4-handy-auswahl.png' });
  await mp.locator('.ntmenu').getByRole('button', { name: 'Fertig' }).click();
  const over = await mp.evaluate(() => [...document.querySelectorAll('.modal *')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).map((e) => e.tagName + '.' + e.className).slice(0, 3));
  ok(over.length === 0, 'Handy: Meldung passt in die Bildschirmbreite' + (over.length ? ' (' + over.join(', ') + ')' : ''));
  ok(await mp.locator('.ntrow', { hasText: 'Kunde' }).getByRole('checkbox', { name: 'Rechnung (PDF)' }).count() === 1 && (await mp.locator('.ntrow', { hasText: 'Kunde' }).innerText()).includes('bereits versendet'), 'Bereits versendete Rechnung: Hinweis, nochmals mitschickbar');
  await mp.screenshot({ path: S + 'meldung-5-handy.png', fullPage: true });
  await m.close();
  await logout(p);

  // ---------- Admin: E-Mail der Zentrale in den Einstellungen ----------
  await login(p, 'Firmen-Admin', false);
  await go(p, '/einstellungen'); await p.waitForSelector('.settings');
  const ze = p.getByLabel('E-Mail der Zentrale');
  ok(await ze.inputValue() === 'zentrale@muster-sb.example', 'Einstellungen: E-Mail der Zentrale hinterlegt');
  await ze.fill('zentrale@muster');
  await p.getByRole('button', { name: 'Einstellungen speichern' }).click();
  ok(await seen(p.getByText('Bitte die E-Mail der Zentrale prüfen.')), 'Ungültige Adresse der Zentrale: Hinweis');
  await ze.scrollIntoViewIfNeeded();
  await p.screenshot({ path: S + 'meldung-6-einstellungen.png' });
  await ze.fill('');
  await p.getByRole('button', { name: 'Einstellungen speichern' }).click();
  await toast(p, 'gespeichert');
  ok((await data(p)).company_settings[0].central_email === null, 'Leer gespeichert: keine Zentrale');
  // Admin meldet im Auftrag: Zentrale nicht wählbar, Hinweis auf die Einstellungen
  await go(p, '/m/einsatzplanung/auftrag/' + job.id); await p.waitForSelector('.dhead');
  await p.getByRole('button', { name: 'Meldung senden' }).click();
  await p.waitForSelector('.ntmenu');
  ok(await menu(p).getByRole('checkbox', { name: /Zentrale/ }).isDisabled() && (await menu(p).innerText()).includes('Keine E-Mail hinterlegt (Einstellungen)'), 'Ohne Adresse: Zentrale nicht wählbar, Hinweis auf die Einstellungen');
  ok((await menu(p).innerText()).includes('Marco Keller') && !(await menu(p).innerText()).includes('Reto Meier'), 'Admin sieht die anderen, nicht sich selbst');
  await p.locator('.modal').getByRole('button', { name: 'Abbrechen' }).click();

  await b.close(); srv.close();
  console.log(errors.length ? '\n' + errors.join('\n') : '\nKlicktest «Meldung an …» bestanden.');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
