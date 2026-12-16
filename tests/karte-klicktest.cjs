// Klicktest Tageskarte, Zeitleiste, Verschieben per Ziehen/Gedrückthalten, 15-Minuten-Takt und Reihenfolge der Mitarbeitenden in der Einsatzplanung.
// Kartenkacheln und Adresssuche werden im Test ersetzt (kein Internet nötig); die Demo kennt die Koordinaten ihrer Beispieladressen.
// Start: npm run build:demo && node tests/karte-klicktest.cjs   (Screenshots: SHOTS=<ordner>)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4985);
const URL = 'http://localhost:4985/index.html';
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
const TILE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
/** Warten, bis eine Bedingung erfüllt ist (z. B. Kartenkacheln geladen) */
const until = async (f, ms = 8000) => { for (const t = Date.now(); Date.now() - t < ms; await new Promise((r) => setTimeout(r, 100))) if (await f()) return true; return false; };
const QUARTER = /^([01][0-9]|2[0-3]):(00|15|30|45)$/;
/** Ein Auftrag zu zweit erscheint bei jeder eingeteilten Person (Zeile, Route) */
const seats = (j) => Math.max(1, [j.assignee_id, ...(j.team_ids || [])].filter(Boolean).length);

async function prepare(ctx) {
  await ctx.route('**/wmts.geo.admin.ch/**', (r) => { tiles++; return r.fulfill({ status: 200, contentType: 'image/png', body: TILE }); });
  await ctx.route('**/vectortiles*.geo.admin.ch/**', (r) => r.abort()); // Vektorkarte im Test nicht laden: Rasterkarte wie bisher
  await ctx.route('**/api3.geo.admin.ch/**', (r) => r.abort());
}
let tiles = 0;
const store = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('trick2-demo-v30')).data);
const todayOf = (p) => p.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
const m = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** Pausen eines Tages wie in der App (Nachtschicht: nur vor Mitternacht) */
const breaksOn = (data, date, pid) => data.shifts.filter((s) => s.date === date && (!pid || s.profile_id === pid))
  .flatMap((s) => (s.breaks || []).filter((b) => m(s.end_time) > m(s.start_time) || m(b.start) >= m(s.start_time)));
async function login(p, who) {
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await p.goto(URL); await p.evaluate(() => localStorage.clear()); await p.reload();
  await p.getByRole('button', { name: new RegExp('^' + who) }).click(); await p.waitForSelector('.tiles');
}
/** Maus: Karte greifen, in Schritten ziehen, loslassen. from/to: Punkt oder Funktion, die den Punkt neu misst (die Seite kann beim Ziehen blättern) */
async function mouseDrag(p, from, to, before) {
  const at = async (x) => (typeof x === 'function' ? x() : x);
  const f = await at(from);
  await p.mouse.move(f.x, f.y); await p.mouse.down();
  for (let i = 1; i <= 12; i++) { const t = await at(to); await p.mouse.move(f.x + ((t.x - f.x) * i) / 12, f.y + ((t.y - f.y) * i) / 12); }
  for (let i = 0; i < 3; i++) { await p.waitForTimeout(80); const t = await at(to); await p.mouse.move(t.x, t.y); }
  await p.waitForTimeout(120);
  const r = before ? await before() : null;
  await p.mouse.up(); await p.waitForTimeout(400);
  return r;
}
const mid = async (loc) => { const b = await loc.boundingBox(); return { x: b.x + b.width / 2, y: b.y + Math.min(b.height / 2, 14) }; };
const center = (loc) => loc.evaluate((e) => e.scrollIntoView({ block: 'center', inline: 'center' }));
/** Namen der Personen in der angezeigten Reihenfolge (Wochenplan oder Zeitleiste) */
const names = (p, sel) => p.locator(sel).evaluateAll((els) => els.map((e) => e.querySelector('b')?.textContent.trim() ?? e.textContent.trim()));
const prefsOf = (data) => (data.planner_prefs || []).map((x) => x.people_order);

(async () => {
  const b = await chromium.launch();

  // ---------- Computer: Firmen-Admin, Wochenplan mit Tageskarte ----------
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1200 }, locale: 'de-CH', reducedMotion: 'reduce' });
  await prepare(ctx);
  const p = await ctx.newPage();
  await login(p, 'Firmen-Admin');
  const today = await todayOf(p);
  let data = await store(p);
  const todayJobs = data.jobs.filter((j) => j.date === today && j.status !== 'abgesagt');
  await p.goto(URL + '#/m/einsatzplanung'); await p.waitForSelector('.board');
  const route = p.locator('#tagesroute');
  ok(await seen(route.locator('.mk-stop')), 'Unter dem Wochenplan erscheint die Tageskarte mit Terminpunkten');
  ok(await route.locator('.mk-stop').count() === todayJobs.filter((j) => j.site_id).reduce((n, j) => n + seats(j), 0), `Alle ${todayJobs.length} Termine von heute als Punkte auf der Karte (Aufträge zu zweit in beiden Routen)`);
  ok(await route.locator('.mk-home').count() === 1, 'Startpunkt Firmenadresse auf der Karte');
  ok(await until(() => tiles > 0) && await route.locator('.leaflet-control-attribution', { hasText: 'swisstopo' }).count() === 1, 'Karte von swisstopo mit Quellenangabe (ohne Vektordienst: Rasterkarte)');
  ok(await route.locator('.leaflet-overlay-pane path').count() > 0, 'Route als Linie zwischen den Terminen');
  ok(await route.locator('.mk-break').count() === 0, 'Bei «Alle» keine Pausen-Beschriftungen auf der Karte (sie stehen in der Liste)');
  ok(!breaksOn(data, today).length || await route.locator('.r-break').count() > 0, 'Pausen des Tages in der Liste');
  ok((await p.locator('.bh.sel').innerText()).includes(`, ${Number(today.slice(8))}.${Number(today.slice(5, 7))}.`), 'Gewählter Tag (heute) im Wochenplan markiert');

  // Nur Marco Keller: seine Route mit Pausen
  const marco = todayJobs.filter((j) => j.assignee_id === 'e2');
  const marcoBreaks = breaksOn(data, today, 'e2');
  await route.locator('.dr-chips button', { hasText: 'Marco Keller' }).click(); await p.waitForTimeout(400);
  ok(await route.locator('.mk-stop').count() === marco.length, `Chip «Marco Keller»: nur seine ${marco.length} Termine`);
  ok(await route.locator('.mk-break').count() === marcoBreaks.length, `Seine Pausen auf der Karte (${marcoBreaks.length})`);
  if (marcoBreaks.length) ok(await route.locator('.r-break', { hasText: `Pause ${marcoBreaks[0].start}` }).count() === 1, `Pause ${marcoBreaks[0].start} in der Liste`);
  const order = await route.locator('.r-job .jt').allInnerTexts();
  ok(order.join() === marco.map((j) => `${j.start_time}–${j.end_time}`).sort().join(), 'Liste vom ersten bis zum letzten Termin');
  await route.locator('.r-job .r-main').first().click();
  ok(await seen(route.locator('.leaflet-popup', { hasText: marco.sort((a, b) => a.start_time.localeCompare(b.start_time))[0].title }), 3000), 'Termin in der Liste antippen: Punkt auf der Karte zeigt den Termin');
  await route.locator('.leaflet-popup button', { hasText: 'Auftrag öffnen' }).click();
  ok(await seen(p.locator('.dhead h2')) && p.url().includes('/auftrag/'), 'Aus der Karte den Auftrag öffnen');
  await p.goBack(); await p.waitForSelector('.board');
  await p.screenshot({ path: S + 'karte-woche.png', fullPage: true });

  // Anderen Tag in der Kopfzeile wählen
  const days = await p.locator('.bhday').allInnerTexts();
  const other = days.findIndex((t) => !t.includes(`, ${Number(today.slice(8))}.`));
  await p.locator('.bhday').nth(other).click();
  ok(await seen(route.locator('h2', { hasText: days[other].split(',')[0] })), `Kopfzeile «${days[other]}» angetippt: Karte zeigt diesen Tag`);

  // Mit der Maus auf einen anderen Tag ziehen (gleiche Person, gleiche Zeit)
  const mRow = p.locator('.brow', { hasText: 'Marco Keller' });
  const ti = days.findIndex((t) => t.includes(`, ${Number(today.slice(8))}.`));
  const target = ti === 0 ? 1 : 0;
  const card = mRow.locator('.bcell').nth(ti).locator('.jcard').first();
  const cardTitle = (await card.locator('b').innerText()).trim();
  const job = data.jobs.find((j) => j.title === cardTitle && j.date === today && j.assignee_id === 'e2');
  ok(await card.getAttribute('data-drag') === '', 'Terminkarte lässt sich ziehen');
  await center(card);
  const tag = await mouseDrag(p, await mid(card), () => mid(mRow.locator('.bcell').nth(target)), () => p.locator('.dragtag').innerText().catch(() => ''));
  ok(/Marco/.test(tag) && tag.includes(days[target].split(',')[0]), `Beim Ziehen zeigt die Karte das Ziel: «${tag}»`);
  data = await store(p);
  const moved = data.jobs.find((j) => j.id === job.id);
  ok(moved.date !== today && moved.start_time === job.start_time && moved.end_time === job.end_time, `Losgelassen: «${cardTitle}» auf ${days[target]} verschoben und gespeichert, Zeit bleibt ${job.start_time}–${job.end_time}`);
  ok(await seen(p.locator('.toast.on', { hasText: '→ Marco' })), 'Bestätigung nach dem Verschieben');
  ok(!p.url().includes('/auftrag/'), 'Nach dem Ziehen öffnet sich der Auftrag nicht');
  // Kurzer Klick öffnet weiterhin
  await mRow.locator('.bcell').nth(target).locator('.jcard', { hasText: cardTitle }).click();
  ok(await seen(p.locator('.dhead h2', { hasText: cardTitle })), 'Kurzer Klick auf eine Karte öffnet den Auftrag wie bisher');
  await p.goBack(); await p.waitForSelector('.board');
  // Zurück auf heute, damit die Zeitachse unten volle Tage hat
  const back = mRow.locator('.bcell').nth(target).locator('.jcard', { hasText: cardTitle });
  await center(back);
  await mouseDrag(p, await mid(back), () => mid(mRow.locator('.bcell').nth(ti)));
  ok((await store(p)).jobs.find((j) => j.id === job.id).date === today, 'Zurückgezogen auf heute');

  // ---------- Reihenfolge der Mitarbeitenden: Namen halten und nach oben ziehen ----------
  const before = await names(p, '.bname[data-sort-id]');
  ok(before.length >= 6 && before[0] === 'Ana Gashi', `Wochenplan: Namen lassen sich greifen (${before.length} Personen)`);
  const sandra = p.locator('.bname[data-sort-id]', { hasText: 'Sandra Meier' });
  await center(sandra);
  const gotLine = await mouseDrag(p, await mid(sandra), async () => { const fb = await p.locator('.bname[data-sort-id]').first().boundingBox(); return { x: fb.x + 40, y: fb.y + 4 }; },
    () => p.locator('.sortline').count());
  ok(gotLine === 1, 'Beim Ziehen zeigt eine Linie, wo die Person eingefügt wird');
  const after = await names(p, '.bname[data-sort-id]');
  ok(after[0] === 'Sandra Meier' && after.slice(1).join() === before.filter((n) => n !== 'Sandra Meier').join(), `Sandra Meier nach oben gezogen: ${after.slice(0, 3).join(', ')} …`);
  ok(await seen(p.locator('.toast.on', { hasText: 'Reihenfolge gespeichert' })), 'Bestätigung «Reihenfolge gespeichert»');
  data = await store(p);
  ok(prefsOf(data).length === 1 && prefsOf(data)[0][0] === 'e1', 'Reihenfolge für diese Person gespeichert');
  ok(!p.url().includes('/auftrag/') && await p.locator('.modal').count() === 0, 'Nach dem Ziehen öffnet sich nichts');
  // Kurzer Klick auf den Namen ändert nichts
  await p.locator('.bname[data-sort-id]', { hasText: 'Beat Hug' }).click(); await p.waitForTimeout(300);
  ok((await names(p, '.bname[data-sort-id]')).join() === after.join(), 'Kurzer Klick auf einen Namen ändert die Reihenfolge nicht');
  // Bleibt nach dem Neuladen
  await p.reload(); await p.waitForSelector('.board');
  ok((await names(p, '.bname[data-sort-id]')).join() === after.join(), 'Reihenfolge bleibt nach dem Neuladen');

  // ---------- Tagesansicht: Zeitachse ----------
  await p.getByRole('tab', { name: 'Tag' }).click();
  await p.locator('.daychips button').nth((new Date(today + 'T00:00:00').getDay() + 6) % 7).click();
  ok(await seen(p.locator('.tl-lane')), 'Tagesansicht als Zeitleiste: Mitarbeitende untereinander, Termine rechts davon');
  ok((await names(p, '.tlx-name')).filter((n) => n !== 'Nicht zugeteilt').join() === after.join(), 'Gleiche Reihenfolge wie im Wochenplan');
  const lb0 = await p.locator('.tl-lane').first().boundingBox(), nb0 = await p.locator('.tlx-name').first().boundingBox();
  ok(nb0.x < lb0.x && Math.abs(nb0.y - lb0.y) < 2, 'Name links, Termine in derselben Zeile rechts');
  data = await store(p);
  ok(await p.locator('.tl-break').count() === breaksOn(data, today).length, `Pausen aus der Personalplanung in der Zeitachse (${breaksOn(data, today).length})`);
  ok(await p.locator('.tl-card').count() === data.jobs.filter((j) => j.date === today).reduce((n, j) => n + seats(j), 0), 'Alle Termine des Tages in der Zeitachse (Aufträge zu zweit bei beiden Personen)');
  const col = (n) => p.locator(`.tl-lane[aria-label="Zeitleiste ${n}"]`);
  ok(await p.evaluate(() => { const w = document.querySelector('.tl-wrap'); return w.scrollWidth <= w.clientWidth + 1; }), 'Am Computer passt der ganze Tag in die Breite (auch mit Nachtschicht)');
  // Zeitachse neu messen: sie passt sich nach jedem Verschieben an den frühesten und spätesten Termin an
  const axis = async () => ({ t0: Number(await col('Ana Gashi').getAttribute('data-t0')), ppm: Number(await col('Ana Gashi').getAttribute('data-ppm')) });
  let { t0, ppm } = await axis();
  // Auf eine andere Person und 17:00 ziehen
  const tcard = col('Marco Keller').locator('.tl-card').first();
  const tTitle = (await tcard.locator('b').innerText()).trim();
  const tJob = data.jobs.find((j) => j.title === tTitle && j.date === today && j.assignee_id === 'e2');
  await p.locator('.tl-wrap').evaluate((e) => window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - 70));
  const cb = await tcard.boundingBox();
  const grab = { x: cb.x + 20, y: cb.y + cb.height / 2 };
  const at17 = async () => { const ab = await col('Ana Gashi').boundingBox(); return { x: ab.x + (17 * 60 - t0) * ppm + 20, y: ab.y + ab.height / 2 }; };
  const ind = await mouseDrag(p, grab, at17, () => p.locator('.dropind').innerText().catch(() => ''));
  const dur = m(tJob.end_time) - m(tJob.start_time);
  const want = `17:00–${String(Math.floor((1020 + dur) / 60)).padStart(2, '0')}:${String((1020 + dur) % 60).padStart(2, '0')}`;
  ok(ind === want, `Beim Ziehen zeigt die Zeitachse die neue Zeit im 15-Minuten-Takt: ${ind}`);
  data = await store(p);
  const tMoved = data.jobs.find((j) => j.id === tJob.id);
  ok(tMoved.assignee_id === 'e5' && `${tMoved.start_time}–${tMoved.end_time}` === want, `«${tTitle}» an Ana Gashi, ${want} gespeichert`);
  // Leicht daneben: wird auf die nächste Viertelstunde gesetzt
  ({ t0, ppm } = await axis());
  const c2 = col('Ana Gashi').locator('.tl-card', { hasText: tTitle }); const b2 = await c2.boundingBox();
  await mouseDrag(p, { x: b2.x + 20, y: b2.y + b2.height / 2 }, async () => { const ab2 = await col('Ana Gashi').boundingBox(); return { x: ab2.x + (17 * 60 + 37 - t0) * ppm + 20, y: ab2.y + ab2.height / 2 }; });
  data = await store(p);
  ok(data.jobs.find((j) => j.id === tJob.id).start_time === '17:30', 'Um 37 Minuten nach rechts gezogen: 17:30 (Viertelstunde)');
  ok(await p.locator('.modal').count() === 0, 'Nach dem Loslassen in der Zeile öffnet sich kein «Neuer Auftrag»');
  ok(data.jobs.every((j) => QUARTER.test(j.start_time) && QUARTER.test(j.end_time)), 'Alle Termine liegen auf der Viertelstunde');
  // Auf einen anderen Tag (Tageswahl oben)
  const chip = p.locator('.daychips button').nth(ti === 0 ? 1 : 0);
  const c3 = col('Ana Gashi').locator('.tl-card', { hasText: tTitle });
  await chip.evaluate((e) => window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - 80));
  await mouseDrag(p, await mid(c3), () => mid(chip));
  data = await store(p);
  const t3 = data.jobs.find((j) => j.id === tJob.id);
  ok(t3.date !== today && t3.start_time === '17:30' && t3.assignee_id === 'e5', 'Auf einen anderen Tag oben gezogen: Tag geändert, Zeit und Person bleiben');
  await p.screenshot({ path: S + 'karte-tag.png', fullPage: true });

  // Reihenfolge in der Zeitleiste: Sandra wieder ganz nach unten
  const sName = p.locator('.tlx-name[data-sort-id]', { hasText: 'Sandra Meier' });
  await p.locator('.tl-wrap').evaluate((e) => window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - 70));
  const sb = await sName.locator('.tl-who').boundingBox();
  await mouseDrag(p, { x: sb.x + 30, y: sb.y + sb.height / 2 }, async () => { const lastB = await p.locator('.tlx-name[data-sort-id]').last().boundingBox(); return { x: lastB.x + 40, y: lastB.y + lastB.height - 4 }; });
  const tlOrder = (await names(p, '.tlx-name[data-sort-id]'));
  ok(tlOrder[tlOrder.length - 1] === 'Sandra Meier' && tlOrder.join() === [...after.slice(1), 'Sandra Meier'].join(), 'Zeitleiste: Name gehalten und nach unten gezogen');
  data = await store(p);
  ok(prefsOf(data).length === 1 && prefsOf(data)[0].at(-1) === 'e1', 'Neue Reihenfolge gespeichert (ein Eintrag pro Person)');
  // Knöpfe neben dem Namen bleiben Knöpfe
  await p.getByRole('button', { name: 'Auftrag für Daniel Steiner' }).click();
  ok(await seen(p.locator('.modal', { hasText: 'Neuer Auftrag' })) && await p.inputValue('#j-a') === 'e4', '«+» neben dem Namen öffnet einen Auftrag für diese Person');
  await p.locator('.modal').getByRole('button', { name: 'Abbrechen' }).click();
  ok((await names(p, '.tlx-name[data-sort-id]')).join() === tlOrder.join(), 'Klick auf «+» verschiebt keine Person');

  // Klick in eine freie Stelle: neuer Auftrag zu dieser Zeit
  ({ t0, ppm } = await axis());
  const lb = await col('Lea Brunner').boundingBox();
  await p.mouse.click(lb.x + (17 * 60 + 15 - t0) * ppm + 4, lb.y + lb.height - 5);
  ok(await seen(p.locator('.modal', { hasText: 'Neuer Auftrag' })), 'Klick in eine freie Stelle öffnet «Neuer Auftrag»');
  ok(await p.inputValue('#j-f') === '17:15' && await p.inputValue('#j-a') === 'e3', 'Uhrzeit (17:15) und Person aus der Zeitleiste übernommen');
  const fOpts = await p.locator('#j-f option').evaluateAll((o) => o.map((x) => x.value));
  ok(fOpts.length === 95 && fOpts.every((v) => QUARTER.test(v)) && ['15:00', '15:15', '15:30', '15:45', '16:00'].every((v) => fOpts.includes(v)), 'Von: nur Viertelstunden (15:00 / 15:15 / 15:30 / 15:45 / 16:00 …)');
  await p.selectOption('#j-f', '15:15');
  ok(await p.inputValue('#j-u') === '16:15', 'Ende standardmässig eine Stunde später: 16:15');
  const uOpts = await p.locator('#j-u option').evaluateAll((o) => o.map((x) => x.value));
  ok(uOpts[0] === '15:30' && uOpts.every((v) => QUARTER.test(v)), 'Bis: nur Viertelstunden nach dem Beginn');
  await p.selectOption('#j-u', '17:45'); await p.selectOption('#j-f', '15:45');
  ok(await p.inputValue('#j-u') === '18:15', 'Beginn verschoben: Dauer bleibt (15:45–18:15)');
  await p.locator('.modal').getByRole('button', { name: 'Abbrechen' }).click();
  await ctx.close();

  // ---------- Handy: Disponentin hält einen Auftrag gedrückt und zieht ihn ----------
  const hctx = await b.newContext({ ...devices['Pixel 7'], locale: 'de-CH', reducedMotion: 'reduce' });
  await prepare(hctx);
  const h = await hctx.newPage();
  await login(h, 'Disponentin');
  await h.goto(URL + '#/m/einsatzplanung'); await h.waitForSelector('.tl-lane');
  ok(await h.locator('.tlx-name').count() >= 8, 'Handy: Zeitleiste mit allen Mitarbeitenden untereinander');
  const cdp = await hctx.newCDPSession(h);
  const touch = async (type, pt) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: pt.x, y: pt.y }] });
  data = await store(h);
  const hLane = (n) => h.locator(`.tl-lane[aria-label="Zeitleiste ${n}"]`);
  const hCard = hLane('Marco Keller').locator('.tl-card').first();
  await hCard.scrollIntoViewIfNeeded();
  const hTitle = (await hCard.locator('b').innerText()).trim();
  const hJob = data.jobs.find((j) => j.title === hTitle && j.date === today && j.assignee_id === 'e2');
  // Kurz wischen = blättern, nichts verschieben
  let pt = await mid(hCard);
  await touch('touchStart', pt);
  for (let i = 1; i <= 6; i++) { await touch('touchMove', { x: pt.x, y: pt.y - i * 12 }); await h.waitForTimeout(16); }
  await touch('touchEnd'); await h.waitForTimeout(500);
  data = await store(h);
  ok(await h.locator('.dragghost').count() === 0 && data.jobs.find((j) => j.id === hJob.id).date === today && !h.url().includes('/auftrag/'), 'Kurz wischen blättert nur, der Auftrag bleibt');
  // Gedrückt halten und auf Lea Brunner ziehen (gleiche Uhrzeit)
  await hCard.scrollIntoViewIfNeeded(); pt = await mid(hCard);
  const lea = async () => { const lb2 = await hLane('Lea Brunner').boundingBox(); return { x: pt.x, y: lb2.y + lb2.height - 12 }; };
  await touch('touchStart', pt); await h.waitForTimeout(600);
  ok(await h.locator('.dragghost').count() === 1, 'Gedrückt halten: der Auftrag hängt am Finger');
  for (let i = 1; i <= 10; i++) { const lp = await lea(); await touch('touchMove', { x: pt.x + ((lp.x - pt.x) * i) / 10, y: pt.y + ((lp.y - pt.y) * i) / 10 }); await h.waitForTimeout(30); }
  await touch('touchMove', await lea()); await h.waitForTimeout(100);
  const htag = await h.locator('.dragtag').innerText().catch(() => '');
  await touch('touchEnd'); await h.waitForTimeout(600);
  data = await store(h);
  ok(/Lea/.test(htag), `Beim Ziehen steht das Ziel am Finger: «${htag}»`);
  const hl = data.jobs.find((j) => j.id === hJob.id);
  ok(hl.assignee_id === 'e3' && hl.start_time === hJob.start_time, `Losgelassen: «${hTitle}» ist bei Lea Brunner gespeichert, Zeit bleibt ${hJob.start_time}`);
  ok(!h.url().includes('/auftrag/'), 'Nach dem Loslassen öffnet sich der Auftrag nicht');
  // Gedrückt halten und oben auf einen anderen Tag ziehen
  const lCard = hLane('Lea Brunner').locator('.tl-card', { hasText: hJob.start_time });
  await h.locator('.daychips').evaluate((e) => window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - 70));
  pt = await mid(lCard);
  const dchip = h.locator('.daychips button').nth(ti === 0 ? 1 : 0);
  await touch('touchStart', pt); await h.waitForTimeout(600);
  for (let i = 1; i <= 25; i++) { const c = await mid(dchip); await touch('touchMove', { x: pt.x + ((c.x - pt.x) * i) / 25, y: pt.y + ((c.y - pt.y) * i) / 25 }); await h.waitForTimeout(40); }
  await h.waitForTimeout(150);
  const c = await mid(dchip); await touch('touchMove', c); await h.waitForTimeout(100);
  await touch('touchEnd'); await h.waitForTimeout(600);
  data = await store(h);
  const hd = data.jobs.find((j) => j.id === hJob.id);
  ok(hd.date !== today && hd.start_time === hJob.start_time, `Auf einen anderen Tag gezogen (${hd.date}), Uhrzeit bleibt ${hJob.start_time}`);
  // Kurz tippen öffnet
  const tapCard = h.locator('.tl-card').first(); await tapCard.scrollIntoViewIfNeeded();
  await tapCard.tap();
  ok(await seen(h.locator('.dhead h2')), 'Kurz tippen öffnet den Auftrag');
  await h.goBack(); await h.waitForSelector('.tl-lane');

  // Handy: Reihenfolge per Gedrückthalten
  const hNames = () => names(h, '.tlx-name[data-sort-id]');
  const hBefore = await hNames();
  const hRow = (n) => h.locator('.tlx-name[data-sort-id]', { hasText: n }).locator('.tl-who');
  await h.locator('.tl-wrap').evaluate((e) => window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - 60));
  let np = await mid(hRow('Reto Meier'));
  await touch('touchStart', np);
  for (let i = 1; i <= 6; i++) { await touch('touchMove', { x: np.x, y: np.y - i * 14 }); await h.waitForTimeout(16); }
  await touch('touchEnd'); await h.waitForTimeout(500);
  ok((await hNames()).join() === hBefore.join() && await h.locator('.sortghost').count() === 0, 'Kurz über einen Namen wischen blättert nur');
  await h.locator('.tl-wrap').evaluate((e) => window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - 60));
  np = await mid(hRow('Reto Meier'));
  await touch('touchStart', np); await h.waitForTimeout(600);
  ok(await h.locator('.sortghost').count() === 1, 'Namen gedrückt halten: die Zeile hängt am Finger');
  const topRow = async () => { const fb = await h.locator('.tlx-name[data-sort-id]').first().boundingBox(); return { x: np.x, y: fb.y + 6 }; };
  for (let i = 1; i <= 12; i++) { const tp = await topRow(); await touch('touchMove', { x: np.x, y: np.y + ((tp.y - np.y) * i) / 12 }); await h.waitForTimeout(30); }
  await touch('touchMove', await topRow()); await h.waitForTimeout(100);
  await touch('touchEnd'); await h.waitForTimeout(600);
  const hAfter = await hNames();
  ok(hAfter[0] === 'Reto Meier' && hAfter.slice(1).join() === hBefore.filter((n) => n !== 'Reto Meier').join(), `Losgelassen: Reto Meier steht zuoberst (${hAfter.slice(0, 3).join(', ')} …)`);
  data = await store(h);
  ok(prefsOf(data).length === 1 && prefsOf(data)[0][0] === 'a1', 'Reihenfolge der Disponentin gespeichert');
  ok(await seen(h.locator('#tagesroute .mk-stop')), 'Tageskarte auch auf dem Handy unter dem Plan');
  ok(await h.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'Keine waagrechte Verschiebung der Seite auf dem Handy');
  await h.screenshot({ path: S + 'karte-handy.png', fullPage: true });
  await hctx.close();

  // ---------- Techniker: eigene Route auf der Karte ----------
  const tctx = await b.newContext({ ...devices['iPhone 13'], locale: 'de-CH', reducedMotion: 'reduce' });
  await prepare(tctx);
  const t = await tctx.newPage();
  await login(t, 'Techniker');
  await t.goto(URL + '#/m/einsatzplanung'); await t.waitForSelector('.myjobs');
  data = await store(t);
  const mine = data.jobs.filter((j) => j.assignee_id === 'e2' && j.date === today && j.status !== 'abgesagt');
  const mr = t.locator('#meine-route');
  ok(await seen(mr.locator('.mk-stop')) && await mr.locator('.mk-stop').count() === mine.length, `«Meine Einsätze»: eigene Route von heute auf der Karte (${mine.length} Termine)`);
  ok(await mr.locator('.mk-break').count() === breaksOn(data, today, 'e2').length, 'Eigene Pausen auf der Karte');
  ok(await t.locator('.mybreak').count() >= breaksOn(data, today, 'e2').length, 'Pausen zwischen den Einsätzen in der Liste');
  ok(await mr.locator('.dr-chips').count() === 0, 'Keine Personenwahl beim Techniker');
  const second = t.locator('.dayhead').nth(1);
  const secondTitle = (await second.locator('h2').innerText()).trim();
  await second.getByRole('button', { name: 'Karte' }).click();
  ok(await seen(mr.locator('h2', { hasText: secondTitle })), `«Karte» bei «${secondTitle}»: Route dieses Tages`);
  await t.screenshot({ path: S + 'karte-techniker.png', fullPage: true });
  await t.getByRole('tab', { name: 'Alle Einsätze' }).click(); await t.waitForSelector('.tl-lane, .board');
  ok(await t.locator('.jcard[data-drag]').count() === 0, 'Ohne «bearbeiten» lassen sich Termine nicht verschieben');
  ok(await t.locator('[data-sort-id]').count() === 0, 'Ohne «bearbeiten» lässt sich die Reihenfolge nicht ändern');
  await tctx.close();

  await b.close(); srv.close();
  console.log(errors.length ? '\n' + errors.join('\n') : '\nAlles ok');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
