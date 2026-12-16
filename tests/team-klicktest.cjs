// Klicktest: mehrere Mitarbeitende pro Auftrag (Einteilen, Wochenplan, Zeitleiste, Karte, Ziehen, Techniker mit Rapport und Rechnung).
// Start: npm run build:demo && node tests/team-klicktest.cjs   (Screenshots: SHOTS=<ordner>)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4986);
const URL = 'http://localhost:4986/index.html';
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
const TILE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const KEY = 'trick2-demo-v30';
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const store = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)).data, KEY);
const todayOf = (p) => p.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
const crew = (j) => [j.assignee_id, ...(j.team_ids || [])].filter(Boolean);
// Die Beispieldaten hängen vom Wochentag ab (am Mittwoch hat Daniel um 13:30 einen eigenen Auftrag, dann fehlt der Auftrag zu zweit
// mit Lea). Der Test läuft deshalb immer an einem Dienstag um 10:00 (der Dienstag dieser Woche), die Uhr läuft normal weiter.
const TUESDAY = (() => { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 5) % 7)); d.setHours(10, 0, 0, 0); return d; })();
async function prepare(ctx) {
  await ctx.clock.install({ time: TUESDAY }); await ctx.clock.resume();
  await ctx.route('**/wmts.geo.admin.ch/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: TILE }));
  await ctx.route('**/vectortiles*.geo.admin.ch/**', (r) => r.abort()); // Vektorkarte im Test nicht laden: Rasterkarte wie bisher
  await ctx.route('**/api3.geo.admin.ch/**', (r) => r.abort());
}
async function login(p, who) {
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await p.goto(URL); await p.evaluate(() => localStorage.clear()); await p.reload();
  await p.getByRole('button', { name: new RegExp('^' + who) }).click(); await p.waitForSelector('.tiles');
}
async function mouseDrag(p, from, to) {
  const at = async (x) => (typeof x === 'function' ? x() : x);
  const f = await at(from);
  await p.mouse.move(f.x, f.y); await p.mouse.down();
  for (let i = 1; i <= 12; i++) { const t = await at(to); await p.mouse.move(f.x + ((t.x - f.x) * i) / 12, f.y + ((t.y - f.y) * i) / 12); }
  for (let i = 0; i < 3; i++) { await p.waitForTimeout(80); const t = await at(to); await p.mouse.move(t.x, t.y); }
  await p.waitForTimeout(120); await p.mouse.up(); await p.waitForTimeout(500);
}
const mid = async (loc) => { const b = await loc.boundingBox(); return { x: b.x + b.width / 2, y: b.y + Math.min(b.height / 2, 14) }; };
const center = (loc) => loc.evaluate((e) => e.scrollIntoView({ block: 'center', inline: 'center' }));

(async () => {
  const b = await chromium.launch();

  // ---------- Disposition am Computer ----------
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1200 }, locale: 'de-CH', reducedMotion: 'reduce' });
  await prepare(ctx);
  const p = await ctx.newPage();
  await login(p, 'Firmen-Admin');
  const today = await todayOf(p);
  let data = await store(p);
  const seedTeam = data.jobs.find((j) => j.date === today && j.assignee_id === 'e3' && (j.team_ids || []).length);
  ok(!!seedTeam && seedTeam.assignee_id === 'e3' && seedTeam.team_ids.join() === 'e4', 'Beispiel: heute ein Auftrag zu zweit (Lea Brunner mit Daniel Steiner)');
  await p.goto(URL + '#/m/einsatzplanung'); await p.waitForSelector('.board');
  const row = (n) => p.locator('.brow', { has: p.locator('.bname', { hasText: n }) });
  const cell = (n) => row(n).locator('.bcell.today');
  ok(await cell('Lea Brunner').locator('.jcard', { hasText: seedTeam.title }).count() === 1 && await cell('Daniel Steiner').locator('.jcard', { hasText: seedTeam.title }).count() === 1,
    'Wochenplan: der Auftrag steht bei Lea und bei Daniel');
  ok((await cell('Daniel Steiner').locator('.jcard', { hasText: seedTeam.title }).locator('.tm').innerText()).includes('mit Lea'), 'Bei Daniel steht «mit Lea»');
  ok((await cell('Lea Brunner').locator('.jcard', { hasText: seedTeam.title }).locator('.tm').innerText()).includes('mit Daniel'), 'Bei Lea steht «mit Daniel»');

  // Neuer Auftrag zu zweit, mit Warnung bei Überschneidung
  await p.getByRole('button', { name: 'Neuer Auftrag' }).first().click();
  await p.waitForSelector('#j-t');
  await p.fill('#j-t', 'Team-Test Dachboden');
  await p.selectOption('#j-a', 'e2');
  const pick = p.locator('.teampick');
  ok(await pick.getByRole('button', { name: 'Marco Keller' }).count() === 0, 'Die verantwortliche Person steht nicht nochmals bei «Weitere Mitarbeitende»');
  await pick.getByRole('button', { name: 'Daniel Steiner' }).click();
  ok(await pick.getByRole('button', { name: 'Daniel Steiner' }).getAttribute('aria-pressed') === 'true', 'Daniel Steiner als weitere Person gewählt');
  await p.selectOption('#j-f', '13:30');
  ok(await seen(p.locator('.modal .warn', { hasText: `Daniel Steiner hat zur selben Zeit schon «${seedTeam.title}»` }), 3000), 'Warnung: Daniel hat zur selben Zeit schon einen Auftrag');
  await pick.getByRole('button', { name: 'Daniel Steiner' }).click();
  await pick.getByRole('button', { name: 'Ana Gashi' }).click();
  await pick.getByRole('button', { name: 'Nina Roth' }).click();
  await p.selectOption('#j-f', '15:00'); await p.selectOption('#j-u', '16:30');
  await p.screenshot({ path: S + 'team-dialog.png' });
  await p.locator('.modal').getByRole('button', { name: 'Auftrag erfassen' }).click();
  ok(await seen(p.locator('.toast.on', { hasText: 'im Kalender von Marco, Ana, Nina eingetragen' })), 'Bestätigung: im Kalender von Marco, Ana und Nina eingetragen');
  data = await store(p);
  let tj = data.jobs.find((j) => j.title === 'Team-Test Dachboden');
  ok(tj && tj.assignee_id === 'e2' && tj.team_ids.join() === 'e5,e6', 'Gespeichert: Marco verantwortlich, Ana und Nina dabei');
  for (const n of ['Marco Keller', 'Ana Gashi', 'Nina Roth']) ok(await seen(cell(n).locator('.jcard', { hasText: 'Team-Test Dachboden' })), `Im Wochenplan bei ${n}`);
  await p.screenshot({ path: S + 'team-woche.png', fullPage: true });
  // Das ganzseitige Foto macht das Fenster kurz schmal, die Einsatzplanung springt dann auf «Tag»: zurück auf «Woche»
  await p.getByRole('tablist', { name: 'Zeitraum' }).getByRole('tab', { name: 'Woche' }).click();

  // Aus Ninas Zeile zu Beat ziehen: nur Nina wird ersetzt
  let src = cell('Nina Roth').locator('.jcard', { hasText: 'Team-Test Dachboden' });
  await center(src);
  await mouseDrag(p, await mid(src), () => mid(cell('Beat Hug')));
  data = await store(p); tj = data.jobs.find((j) => j.id === tj.id);
  ok(crew(tj).join() === 'e2,e5,e7', 'Aus Ninas Zeile zu Beat gezogen: Beat ersetzt Nina, Marco und Ana bleiben');
  ok(await seen(p.locator('.toast.on', { hasText: '→ Marco, Ana, Beat' })), 'Bestätigung nennt alle drei');
  // Aus Marcos Zeile zu Ana ziehen (Ana ist schon dabei): Marco fällt weg, Ana wird verantwortlich
  src = cell('Marco Keller').locator('.jcard', { hasText: 'Team-Test Dachboden' });
  await center(src);
  await mouseDrag(p, await mid(src), () => mid(cell('Ana Gashi')));
  data = await store(p); tj = data.jobs.find((j) => j.id === tj.id);
  ok(tj.assignee_id === 'e5' && tj.team_ids.join() === 'e7', 'Aus Marcos Zeile zu Ana gezogen (schon dabei): Marco fällt weg, Ana verantwortlich, Beat bleibt');
  ok(await cell('Marco Keller').locator('.jcard', { hasText: 'Team-Test Dachboden' }).count() === 0, 'Nicht mehr bei Marco');

  // Auftrag öffnen: alle Namen; bearbeiten: Beat abwählen
  await cell('Ana Gashi').locator('.jcard', { hasText: 'Team-Test Dachboden' }).click();
  ok(await seen(p.locator('.dhead', { hasText: 'Mitarbeiter/in: Ana Gashi · mit Beat Hug' })), 'Auftrag: «Mitarbeiter/in: Ana Gashi · mit Beat Hug»');
  await p.getByRole('button', { name: 'Bearbeiten' }).click();
  ok(await p.locator('.teampick').getByRole('button', { name: 'Beat Hug' }).getAttribute('aria-pressed') === 'true', 'Bearbeiten: Beat ist gewählt');
  await p.locator('.teampick').getByRole('button', { name: 'Beat Hug' }).click();
  await p.locator('.modal').getByRole('button', { name: 'Speichern' }).click();
  const gone = await p.locator('.dhead', { hasText: 'mit Beat' }).waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false);
  ok(gone && await p.locator('.dhead', { hasText: 'Mitarbeiter/in: Ana Gashi' }).count() === 1, 'Beat abgewählt: nur noch Ana');
  data = await store(p);
  ok(data.jobs.find((j) => j.id === tj.id).team_ids.length === 0, 'Gespeichert: keine weiteren Mitarbeitenden');
  await p.goBack(); await p.waitForSelector('.board');

  // Zeitleiste und Karte
  await p.getByRole('tab', { name: 'Tag' }).click();
  await p.locator('.daychips button').nth((new Date(today + 'T00:00:00').getDay() + 6) % 7).click();
  const lane = (n) => p.locator(`.tl-lane[aria-label="Zeitleiste ${n}"]`);
  await p.waitForSelector('.tl-lane');
  const lc = lane('Lea Brunner').locator('.tl-card', { hasText: seedTeam.start_time }), dc = lane('Daniel Steiner').locator('.tl-card', { hasText: seedTeam.start_time });
  ok(await lc.count() === 1 && await dc.count() === 1, 'Zeitleiste: der Auftrag zu zweit steht bei Lea und bei Daniel');
  const mark = dc.locator('.tmark, .tmi');
  ok(await mark.count() === 1 && (await dc.getAttribute('aria-label')).includes('mit Lea'), 'Team-Zeichen und «mit Lea» am Termin');
  ok(await dc.evaluate((c) => { const m = c.querySelector('.tmark, .tmi').getBoundingClientRect(), r = c.getBoundingClientRect(); return m.width > 8 && m.right <= r.right - 2; }), 'Team-Zeichen ganz sichtbar, auch auf schmaler Karte');
  ok(await p.$$eval('.tl-card', (cs) => cs.every((c) => { const r = c.getBoundingClientRect(); return [...c.querySelectorAll('.jt, b')].every((e) => e.getBoundingClientRect().right <= r.right + 0.5); })), 'Zeitleiste: Zeit und Titel bleiben in der Karte (sonst «…»)');
  const route = p.locator('#tagesroute');
  await route.locator('.dr-chips button', { hasText: 'Daniel Steiner' }).click();
  ok(await seen(route.locator('.r-job', { hasText: seedTeam.title }).locator('.tm', { hasText: 'mit Lea Brunner' })), 'Tageskarte: Daniels Route enthält den Auftrag «mit Lea Brunner»');
  ok(await route.locator('.mk-stop').count() >= 1, 'Daniels Termin als Punkt auf der Karte');
  await p.screenshot({ path: S + 'team-tag.png', fullPage: true });
  await ctx.close();

  // ---------- Techniker als weitere Person: sieht den Auftrag, schliesst ab, Rechnung pro Person ----------
  const tctx = await b.newContext({ ...devices['iPhone 13'], locale: 'de-CH', reducedMotion: 'reduce' });
  await prepare(tctx);
  const t = await tctx.newPage();
  await login(t, 'Techniker');
  // Marco (Techniker) zusätzlich beim Auftrag von Lea und Daniel einteilen
  await t.evaluate(({ k, id }) => { const s = JSON.parse(localStorage.getItem(k)); s.data.jobs.find((j) => j.id === id).team_ids = ['e4', 'e2']; localStorage.setItem(k, JSON.stringify(s)); }, { k: KEY, id: seedTeam.id });
  await t.reload(); await t.waitForSelector('.tiles');
  await t.goto(URL + '#/m/einsatzplanung'); await t.waitForSelector('.myjobs');
  const my = t.locator('.mycard', { hasText: seedTeam.title });
  ok(await seen(my), '«Meine Einsätze»: Marco sieht den Auftrag, bei dem er als weitere Person eingeteilt ist');
  ok((await my.locator('.tm').innerText()).includes('mit Lea, Daniel'), 'Mit wem: «mit Lea, Daniel»');
  data = await store(t);
  const mine = data.jobs.filter((j) => j.date === today && j.status !== 'abgesagt' && crew(j).includes('e2'));
  ok(await t.locator('#meine-route .mk-stop').count() === mine.filter((j) => j.site_id).length, `Eigene Route mit diesem Auftrag (${mine.length} Termine)`);
  await my.getByRole('button', { name: 'Erledigt' }).click();
  await t.waitForSelector('#rp-w');
  await t.fill('#rp-w', 'Fallen gestellt, zu dritt.');
  { const sw = t.getByRole('radio', { name: 'Stundensatz' }); if (await sw.count()) await sw.click(); } // Abrechnung nach Aufwand (Standard ist Pauschalbetrag)
  await t.getByRole('button', { name: 'Abschliessen und Rapport ablegen' }).click();
  await t.waitForSelector('.modal', { state: 'detached', timeout: 15000 }); await t.waitForTimeout(300);
  data = await store(t);
  const done = data.jobs.find((j) => j.id === seedTeam.id);
  const inv = data.invoices.find((i) => i.job_id === seedTeam.id);
  const hrs = (Number(seedTeam.end_time.slice(0, 2)) * 60 + Number(seedTeam.end_time.slice(3)) - Number(seedTeam.start_time.slice(0, 2)) * 60 - Number(seedTeam.start_time.slice(3))) / 60;
  ok(done.status === 'erledigt', 'Marco (weitere Person) meldet den Auftrag erledigt');
  ok(inv && inv.lines[0].qty === hrs * 3 && inv.lines[0].text.includes('3 Mitarbeitende'), `Rechnungsentwurf: Arbeitszeit pro Person (${inv ? inv.lines[0].qty : '?'} Std. für 3 Personen)`);
  await t.locator('.mycard', { hasText: seedTeam.title }).locator('.mymain').click();
  ok(await seen(t.locator('.dhead', { hasText: 'Mitarbeiter/in: Lea Brunner · mit Daniel Steiner, Marco Keller' })), 'Im Auftrag: alle drei Namen');
  ok(await t.getByRole('button', { name: 'Bearbeiten' }).count() === 0, 'Ohne «bearbeiten» keine Änderung der Einteilung');
  await t.screenshot({ path: S + 'team-techniker.png', fullPage: true });
  await tctx.close();

  await b.close(); srv.close();
  console.log(errors.length ? '\n' + errors.join('\n') : '\nAlles ok');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
