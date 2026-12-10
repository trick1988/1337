// Klicktest Push-Nachrichten: Wer einen neuen, verschobenen, geänderten oder gelöschten Einsatz oder eine Schicht erhält,
// bekommt eine Mitteilung; beim Zonenplan lässt sich die Push-Nachricht direkt vor dem Speichern abschalten. Dieselbe Person
// darf mehrere Flächen haben. Die Demo versendet nichts, zeigt die Mitteilungen aber im Benutzermenü unter «Push-Nachrichten».
// Läuft gegen die Demo (ohne Server). Start: npm run build:demo && node tests/push-klicktest.cjs
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const PORT = 4975;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webmanifest': 'application/manifest+json' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(PORT);
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
const URL = `http://localhost:${PORT}/index.html`;
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const watch = (p) => { p.on('console', (m) => { if (m.type() === 'error' && !/fonts\.g/.test(m.text())) errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const KEY = 'trick2-demo-v21';
const db = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const patchDb = (p, fn) => p.evaluate(([k, src]) => { const d = JSON.parse(localStorage.getItem(k)); new Function('d', src)(d); localStorage.setItem(k, JSON.stringify(d)); }, [KEY, fn]);
const box = async (p) => (await db(p)).data.push_outbox ?? [];
const toastHas = (p, text, ms = 20000) => seen(p.locator('.toast.on', { hasText: text }), ms);

// Daten relativ zum Montag dieser Woche (wie in den Demo-Daten), alles in der Zukunft
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const day = (n) => { const t = new Date(); const d = new Date(t.getFullYear(), t.getMonth(), t.getDate() - ((t.getDay() + 6) % 7) + n); return iso(d); };
const ch = (isoDate) => `${isoDate.slice(8, 10)}.${isoDate.slice(5, 7)}.${isoDate.slice(0, 4)}`;
const NMON = day(7), NSAT = day(12), JOBDAY = day(9);

async function login(p, label, reset = true) {
  await p.goto(URL);
  if (reset) { await p.evaluate(() => localStorage.clear()); await p.reload(); }
  await p.getByRole('button', { name: new RegExp('^' + label) }).click();
  await p.waitForSelector('.tiles');
}
async function switchTo(p, email) {
  await p.goto(URL);
  await patchDb(p, 'd.session = null');
  await p.reload();
  await p.fill('#l-e', email); await p.fill('#l-p', 'demo1234');
  await p.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await p.waitForSelector('.tiles');
}
async function draw(p, pts) {
  await p.getByRole('button', { name: 'Fläche zeichnen' }).click();
  const b = await p.locator('.canvas svg image').boundingBox();
  for (const [x, y] of pts) { await p.mouse.click(b.x + b.width * x, b.y + b.height * y); await p.waitForTimeout(80); }
  await p.mouse.click(b.x + b.width * pts[0][0], b.y + b.height * pts[0][1]);
  await p.waitForSelector('#ar-new');
}
const sq = (x, y, s = 0.1) => [[x, y], [x + s, y], [x + s, y + s], [x, y + s]];
async function openPush(p) {
  await p.getByRole('button', { name: 'Benutzermenü' }).click();
  await p.getByRole('button', { name: 'Push-Nachrichten' }).click();
  await p.waitForSelector('.pushdlg');
  await p.waitForTimeout(300);
}

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', locale: 'de-CH' });
  const p = await ctx.newPage(); watch(p);

  // ===== Disponentin: Einsatz für Marco planen, ändern, Lea dazu und wieder weg, absagen, löschen =====
  await login(p, 'Disponentin');
  await p.goto(URL + '#/m/einsatzplanung'); await p.waitForSelector('.board');
  await p.getByRole('button', { name: /Neuer Auftrag/ }).click();
  await p.fill('#j-t', 'Push-Test Rattenkontrolle');
  await p.fill('#j-cq', 'Lindenhof');
  await p.locator('.cpick button', { hasText: 'Wohnbaugenossenschaft Lindenhof' }).click();
  await p.selectOption('#j-s', await p.locator('#j-s option', { hasText: 'Lindenstrasse 5–9' }).getAttribute('value'));
  await p.selectOption('#j-a', { label: 'Marco Keller (Techniker)' });
  await p.fill('#j-d', JOBDAY);
  await p.selectOption('#j-f', '13:00'); await p.selectOption('#j-u', '14:30');
  await p.getByRole('button', { name: 'Auftrag erfassen' }).click();
  await p.waitForSelector('.toast.on'); await p.waitForTimeout(300);
  const job = (await db(p)).data.jobs.find((j) => j.title === 'Push-Test Rattenkontrolle');
  let rows = await box(p);
  const jobRows = (pid, op) => rows.filter((r) => r.profile_id === pid && r.kind === 'job' && r.ref === job.id && (!op || r.op === op));
  ok(jobRows('e2', 'new').length === 1, 'Neuer Einsatz: Mitteilung an Marco');
  const n0 = jobRows('e2', 'new')[0] ?? { data: {} };
  ok(n0.data.date === JOBDAY && n0.data.start === '13:00' && n0.data.end === '14:30' && String(n0.data.place).includes('Lindenstrasse'), 'Mit Datum, Zeit und Ort (' + JSON.stringify(n0.data) + ')');
  ok(!rows.some((r) => r.profile_id === 'e1'), 'Keine Mitteilung an die Disponentin selbst');

  // verschieben und Lea dazunehmen
  await p.goto(URL + '#/m/einsatzplanung/auftrag/' + job.id); await p.waitForSelector('.dhead');
  await p.getByRole('button', { name: 'Bearbeiten' }).click(); await p.waitForSelector('#j-f');
  await p.locator('.teampick button', { hasText: 'Lea Brunner' }).click();
  await p.selectOption('#j-f', '15:00'); await p.selectOption('#j-u', '16:00');
  await p.locator('.modal').getByRole('button', { name: 'Speichern' }).click();
  await p.waitForTimeout(600);
  rows = await box(p);
  const mv = jobRows('e2', 'moved')[0];
  ok(!!mv && mv.data.start === '15:00' && mv.data.from_start === '13:00' && mv.data.from_date === JOBDAY, 'Verschoben: Marco erhält «Einsatz verschoben» mit der bisherigen Zeit');
  ok(jobRows('e3', 'new').length === 1, 'Lea neu dabei: «Neuer Einsatz» an Lea');
  ok(jobRows('e3', 'moved').length === 0, 'Lea erhält keine Verschiebung (sie war vorher nicht dabei)');

  // Lea wieder austragen
  await p.getByRole('button', { name: 'Bearbeiten' }).click(); await p.waitForSelector('#j-f');
  await p.locator('.teampick button', { hasText: 'Lea Brunner' }).click();
  await p.locator('.modal').getByRole('button', { name: 'Speichern' }).click();
  await p.waitForTimeout(600);
  rows = await box(p);
  ok(jobRows('e3', 'removed').length === 1, 'Lea ausgetragen: «Einsatz entfernt» an Lea');
  ok(jobRows('e2').length === 2, 'Marco erhält beim Austragen von Lea nichts (keine Änderung für ihn)');

  // absagen, wieder öffnen, löschen
  await p.getByRole('button', { name: 'Absagen' }).click(); await p.waitForTimeout(600);
  rows = await box(p);
  ok(jobRows('e2', 'cancelled').length === 1, 'Abgesagt: «Einsatz abgesagt» an Marco');
  await p.getByRole('button', { name: 'Wieder öffnen' }).click(); await p.waitForTimeout(600);
  rows = await box(p);
  ok(jobRows('e2', 'new').length === 2, 'Wieder geöffnet: Marco erhält den Einsatz wieder als neu');
  await p.getByRole('button', { name: 'Auftrag löschen' }).click();
  await p.locator('.modal').getByRole('button', { name: 'Löschen' }).click();
  await p.waitForSelector('.board'); await p.waitForTimeout(300);
  rows = await box(p);
  ok(jobRows('e2', 'removed').length === 1, 'Gelöscht: «Einsatz entfernt» an Marco');

  // vergangene Einsätze lösen nichts aus
  const before = (await box(p)).length;
  await patchDb(p, `d.data.jobs.push({ id: 'jalt', company_id: 'c1', created_at: new Date().toISOString(), title: 'Alter Einsatz', customer_id: null, site_id: null, assignee_id: 'e2', team_ids: [], date: '2020-01-06', start_time: '08:00', end_time: '09:00', status: 'erledigt', notes: null, report: null, billing: 'ohne', done_at: null })`);
  await p.goto(URL + '#/m/einsatzplanung/auftrag/jalt'); await p.reload(); await p.waitForSelector('.dhead');
  await p.getByRole('button', { name: 'Auftrag löschen' }).click();
  await p.locator('.modal').getByRole('button', { name: 'Löschen' }).click();
  await p.waitForSelector('.board'); await p.waitForTimeout(300);
  ok((await box(p)).length === before, 'Einsatz in der Vergangenheit gelöscht: keine Mitteilung');

  // ===== Schichten: neue Schicht, verschoben, gelöscht =====
  await p.goto(URL + '#/m/personalplanung'); await p.waitForSelector('.sp-grid.week');
  await p.getByRole('button', { name: 'Nächste Woche' }).click(); await p.waitForTimeout(300);
  await p.getByRole('button', { name: `Schicht für Marco Keller am ${ch(NSAT)} eintragen` }).click(); await p.waitForSelector('.modal');
  await p.selectOption('#sh-t', { label: 'S · Spätschicht (13:30–22:00)' });
  await p.locator('.modal').getByRole('button', { name: 'Speichern' }).click();
  ok(await toastHas(p, 'Schicht eingetragen'), 'Schicht für Marco am Samstag nächster Woche eingetragen');
  rows = await box(p);
  const sNew = rows.filter((r) => r.profile_id === 'e2' && r.kind === 'shift' && r.op === 'new');
  ok(sNew.length === 1 && sNew[0].data.date === NSAT && sNew[0].data.start === '13:30' && sNew[0].data.label === 'Spätschicht', 'Neue Schicht: Mitteilung an Marco mit Datum, Zeit und Schichtart');
  // Montag nächster Woche: Spätschicht von Marco früher beginnen lassen
  await p.getByRole('button', { name: new RegExp(`^Marco Keller, ${ch(NMON).replace(/\./g, '\\.')}: Spätschicht`) }).click(); await p.waitForSelector('.modal');
  await p.fill('#sh-s', '12:00');
  await p.locator('.modal').getByRole('button', { name: 'Speichern' }).click();
  ok(await toastHas(p, 'Schicht geändert'), 'Schicht von Marco am Montag geändert');
  rows = await box(p);
  const sMv = rows.filter((r) => r.profile_id === 'e2' && r.kind === 'shift' && r.op === 'moved');
  ok(sMv.length === 1 && sMv[0].data.start === '12:00' && sMv[0].data.from_start === '13:30', 'Schicht verschoben: Mitteilung mit bisheriger Zeit');
  await p.getByRole('button', { name: new RegExp(`^Marco Keller, ${ch(NSAT).replace(/\./g, '\\.')}: Spätschicht`) }).click(); await p.waitForSelector('.modal');
  await p.getByRole('button', { name: 'Löschen' }).click();
  await p.getByRole('button', { name: 'Wirklich löschen?' }).click();
  await p.waitForTimeout(500);
  rows = await box(p);
  ok(rows.filter((r) => r.profile_id === 'e2' && r.kind === 'shift' && r.op === 'removed').length === 1, 'Schicht gelöscht: «Schicht gelöscht» an Marco');

  // ===== Admin: Zonen auf dem Plan, Push-Nachricht vor dem Speichern abschaltbar =====
  await switchTo(p, 'reto.meier@muster-sb.ch');
  await p.goto(URL + '#/m/monitoring');
  await p.locator('a.plan', { hasText: 'Bäckerei Frischknecht' }).click();
  await p.waitForSelector('.canvas svg image'); await p.waitForTimeout(400);
  const plan = (await db(p)).data.plans.find((x) => String(x.name).startsWith('Bäckerei Frischknecht'));
  const zoneRows = async (pid) => (await box(p)).filter((r) => r.kind === 'zone' && r.ref === plan.id && (!pid || r.profile_id === pid));

  // erste Fläche: Marco, Push abgeschaltet
  await draw(p, sq(0.08, 0.1));
  await p.selectOption('#ar-who', { label: 'Marco Keller' });
  ok(await seen(p.locator('#ar-push', { hasText: 'Push-Nachricht an Marco Keller senden' })), 'Dialog: Häkchen «Push-Nachricht an Marco Keller senden» direkt vor dem Speichern');
  ok(await p.locator('#ar-push [role=checkbox]').getAttribute('aria-checked') === 'true', 'Push-Nachricht ist standardmässig eingeschaltet');
  await p.fill('#ar-new', 'Teigraum');
  await p.locator('#ar-push').click();
  ok(await p.locator('#ar-push [role=checkbox]').getAttribute('aria-checked') === 'false', 'Push-Nachricht abgeschaltet');
  await p.screenshot({ path: S + 'push-1-flaeche.png' });
  await p.getByRole('button', { name: 'Speichern' }).click();
  ok(await toastHas(p, 'Zonenplan an Marco Keller gesendet (unter «Dokumente», ohne Push-Nachricht).'), 'Zonenplan gesendet, ohne Push-Nachricht');
  ok((await zoneRows()).length === 0, 'Keine Push-Mitteilung, weil abgeschaltet');
  ok((await db(p)).data.documents.some((d) => d.kind === 'zonenplan' && d.plan_id === plan.id && d.profile_id === 'e2'), 'Der Zonenplan liegt trotzdem bei Marco unter «Dokumente»');

  // zweite Fläche: wieder Marco (dieselbe Person darf mehrere Flächen bewachen), Push an
  await draw(p, sq(0.6, 0.1));
  await p.selectOption('#ar-who', { label: 'Marco Keller' });
  await p.fill('#ar-new', 'Lager hinten');
  ok(await p.locator('#ar-push [role=checkbox]').getAttribute('aria-checked') === 'true', 'Beim nächsten Mal wieder eingeschaltet');
  await p.getByRole('button', { name: 'Speichern' }).click();
  ok(await toastHas(p, 'Zonenplan an Marco Keller gesendet (unter «Dokumente»).'), 'Zonenplan mit Push-Nachricht gesendet');
  let z = await zoneRows('e2');
  ok(z.length === 1 && z[0].op === 'changed' && z[0].data.zones === 'Lager hinten, Teigraum', 'Marco erhält «Zonenplan aktualisiert» mit beiden Flächen (' + JSON.stringify(z[0]?.data) + ')');

  // dritte Fläche für Lea: nur Lea erhält eine Mitteilung (Marcos Flächen bleiben gleich)
  await draw(p, sq(0.3, 0.55));
  await p.selectOption('#ar-who', { label: 'Lea Brunner' });
  await p.getByRole('button', { name: 'Speichern' }).click();
  ok(await toastHas(p, 'Zonenplan an Lea Brunner und Marco Keller gesendet'), 'Zonenplan an Lea und Marco');
  ok((await zoneRows('e3')).length === 1 && (await zoneRows('e3'))[0].op === 'new', 'Lea erhält «Neuer Zonenplan»');
  ok((await zoneRows('e2')).length === 1, 'Marco erhält nichts Neues (seine Flächen sind unverändert)');

  // erneut senden: ohne Push, dann mit Push an alle
  await p.getByRole('button', { name: 'Fertig' }).click();
  const resend = p.locator('label.ckrow', { hasText: 'Mit Push-Nachricht an alle Zuständigen' });
  ok(await seen(resend), 'Übersicht: Häkchen «Mit Push-Nachricht an alle Zuständigen» beim erneuten Senden');
  await resend.click();
  await p.getByRole('button', { name: 'Zonenplan an Zuständige senden' }).click();
  ok(await toastHas(p, 'ohne Push-Nachricht'), 'Erneut gesendet, ohne Push-Nachricht');
  ok((await zoneRows()).length === 2, 'Keine weiteren Mitteilungen');
  await resend.click();
  await p.screenshot({ path: S + 'push-2-uebersicht.png' });
  await p.getByRole('button', { name: 'Zonenplan an Zuständige senden' }).click();
  ok(await toastHas(p, 'Zonenplan an Lea Brunner und Marco Keller gesendet (unter «Dokumente»).'), 'Erneut gesendet, mit Push-Nachricht');
  ok((await zoneRows('e2')).length === 2 && (await zoneRows('e3')).length === 2, 'Mit Push an alle: Marco und Lea erhalten je eine weitere Mitteilung');

  // Fläche von Lea löschen, Push vorher abgeschaltet: Lea erhält keine Mitteilung
  await p.locator('.flag', { hasText: 'Lea Brunner' }).first().click();
  const areaPush = p.locator('label.ckrow', { hasText: 'Bei Änderungen Push-Nachricht an die Zuständigen senden' });
  ok(await seen(areaPush), 'Fläche: Häkchen «Bei Änderungen Push-Nachricht an die Zuständigen senden»');
  await areaPush.click();
  await p.getByRole('button', { name: 'Fläche löschen' }).click();
  await p.locator('.modal').getByRole('button', { name: 'Löschen' }).click();
  ok(await toastHas(p, 'Zonenplan an Marco Keller gesendet (unter «Dokumente», ohne Push-Nachricht).'), 'Fläche gelöscht, Zonenplan ohne Push-Nachricht angepasst');
  ok((await zoneRows('e3')).length === 2, 'Lea erhält keine Mitteilung «zurückgezogen»');
  // Teigraum von Marco: Zuständig ändern auf Lea mit Push: beide erhalten eine Mitteilung
  await p.locator('.flag', { hasText: 'Teigraum' }).first().click();
  await areaPush.click();
  ok(await p.locator('label.ckrow', { hasText: 'Bei Änderungen' }).locator('[role=checkbox]').getAttribute('aria-checked') === 'true', 'Push wieder eingeschaltet');
  await p.selectOption('#ar-p', { label: 'Lea Brunner' });
  ok(await toastHas(p, 'Zonenplan an Lea Brunner und Marco Keller gesendet (unter «Dokumente»).'), 'Zuständige Person geändert, Zonenplan mit Push-Nachricht');
  z = await zoneRows('e2');
  ok(z.length === 3 && z[2].op === 'changed' && z[2].data.zones === 'Lager hinten', 'Marco: «Zonenplan aktualisiert», nur noch «Lager hinten»');
  ok((await zoneRows('e3')).length === 3 && (await zoneRows('e3'))[2].op === 'new', 'Lea: «Neuer Zonenplan» (Teigraum)');

  // ===== Marco: Mitteilungen im Benutzermenü =====
  await switchTo(p, 'marco.keller@muster-sb.ch');
  ok(await p.locator('.pushhint').count() === 0, 'Demo: kein Hinweis «Push-Nachrichten einschalten» auf der Übersicht');
  await openPush(p);
  ok(await seen(p.locator('.pushstate .pill', { hasText: 'Demo' })), 'Dialog zeigt: Demo (es wird nichts versendet)');
  const items = await p.locator('.pushlist li').allInnerTexts();
  const mine = (await box(p)).filter((r) => r.profile_id === 'e2').length;
  ok(items.length === mine && mine >= 9, `Marco sieht seine ${mine} Mitteilungen (${items.length} in der Liste)`);
  const all = items.join('\n');
  ok(all.includes('Neuer Einsatz') && all.includes('Einsatz verschoben') && all.includes('Einsatz abgesagt') && all.includes('Einsatz entfernt'), 'Einsätze: neu, verschoben, abgesagt, entfernt');
  ok(all.includes('Neue Schicht') && all.includes('Schicht verschoben') && all.includes('Schicht gelöscht'), 'Schichten: neu, verschoben, gelöscht');
  ok(all.includes('Zonenplan aktualisiert') && all.includes('Ihre Flächen: Lager hinten, Teigraum'), 'Zonenplan mit seinen beiden Flächen');
  ok(all.includes('bisher ' + ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][new Date(JOBDAY + 'T12:00').getDay()] + ' ' + JOBDAY.slice(8, 10) + '.' + JOBDAY.slice(5, 7) + '. 13:00'), 'Verschoben: «bisher …» mit altem Termin');
  ok(!all.includes('Neuer Zonenplan'), 'Keine Mitteilungen anderer Personen (Lea)');
  await p.screenshot({ path: S + 'push-3-dialog.png' });
  await p.locator('.pushlist li', { hasText: 'Schicht gelöscht' }).first().getByRole('link').click();
  await p.waitForTimeout(400);
  ok(p.url().includes('#/m/personalplanung') && await p.locator('.pushdlg').count() === 0, 'Antippen einer Mitteilung öffnet die Personalplanung');

  // Handy: Dialog auf dem iPhone
  const ph = await b.newContext({ ...devices['iPhone 13'], locale: 'de-CH' });
  const m = await ph.newPage(); watch(m);
  await m.goto(URL);
  const store = await p.evaluate((k) => localStorage.getItem(k), KEY);
  await m.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, store]);
  await m.reload(); await m.waitForSelector('.tiles');
  await openPush(m);
  ok(await m.locator('.pushlist li').count() === mine, 'Handy: dieselben Mitteilungen');
  await m.screenshot({ path: S + 'push-4-handy.png' });
  await ph.close();

  // Superadmin: kein Menüpunkt
  await p.goto(URL); await p.evaluate(() => localStorage.clear()); await p.reload();
  await p.getByRole('button', { name: /^Superadmin/ }).click();
  await p.getByRole('button', { name: 'Benutzermenü' }).click();
  ok(await p.getByRole('button', { name: 'Passwort ändern' }).count() === 1 && await p.getByRole('button', { name: 'Push-Nachrichten' }).count() === 0, 'Superadmin: kein Menüpunkt «Push-Nachrichten»');

  await b.close(); srv.close();
  if (errors.length) { console.log('\n' + errors.join('\n')); process.exit(1); }
  console.log('\nAlle Push-Prüfungen bestanden.');
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
