// Klicktest: Ferien und Abwesenheiten (0044_abwesenheiten.sql). Techniker: Kennzahlen, Ferien beantragen (Tage automatisch, Fehler bei
// halben Tagen und Überschneidung), Krankheit melden, Antrag ändern und zurückziehen, kein Team und kein Erfassen für andere.
// Disponentin (leitet Gruppe A): Zähler im Mitarbeiterbereich, eigener Antrag nicht zur eigenen Bewilligung, Hinweis in der
// Personalplanung, bestätigen, bewilligen (Ferien bei den Löhnen gebucht), ablehnen und widerrufen nur mit Begründung (Buchung entfernt),
// für Mitarbeitende erfassen (gleich bewilligt) und löschen, Anträge anderer Gruppen nicht sichtbar, Abwesenheit im Schichtplan und
// Hinweis beim Eintragen einer Schicht und eines Auftrags. Techniker sieht bei anderen nur «abwesend». Handy ohne seitliches Scrollen.
// Start: npm run build:demo && node tests/abwesenheiten-klicktest.cjs   (Bildschirmfotos: SHOTS=<ordner>)
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };
const srv = http.createServer((q, s) => {
  let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s);
}).listen(4964);
const URL = 'http://localhost:4964/index.html';
const S = (process.env.SHOTS || os.tmpdir()) + '/';
const KEY = 'trick2-demo-v29';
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
/** Tage in den Beispieldaten zählen ab dem Montag dieser Woche */
const sd = (n) => day(n - (new Date().getDay() + 6) % 7);
/** nächster Werktag ab morgen (dort ist eine Schicht eingeplant) */
const nextWork = () => { for (let n = 1; ; n++) { const g = new Date(day(n) + 'T12:00:00').getDay(); if (g % 6) return day(n); } };
const ch = (s) => `${s.slice(8, 10)}.${s.slice(5, 7)}.${s.slice(0, 4)}`;
/** Wochen von dieser Woche bis zur Woche von sd(n) */
const weeksTo = (n) => Math.floor(n / 7);
const workdays = (a, b) => { let n = 0; for (let d = new Date(a + 'T12:00:00'), e = new Date(b + 'T12:00:00'); d <= e; d.setDate(d.getDate() + 1)) if (d.getDay() % 6) n++; return n; };
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
const tab = (p, name) => p.getByRole('tab', { name: new RegExp('^' + name) });
const dlg = (p, title) => p.getByRole('dialog').filter({ has: p.getByRole('heading', { name: title }) });
const confirmBtn = async (p, btn) => { const c = p.getByRole('dialog', { name: 'Bitte bestätigen' }); await c.waitFor(); const t = await c.innerText(); await c.getByRole('button', { name: btn }).click(); return t; };
const kpi = (p, l) => p.locator('.abskpis .kpi', { hasText: l }).innerText();
const card = (p, label) => p.getByRole('region', { name: label });
const rowOf = (p, label, text) => card(p, label).locator('.abs-row', { hasText: text });
const toMine = async (p) => { await p.locator('.tiles a', { hasText: 'Meine Dokumente' }).click(); await tab(p, 'Abwesenheiten').click(); await p.waitForSelector('.abs-bar'); };
async function fillAbs(d, o) {
  if (o.person) await d.locator('#ab-p').selectOption({ label: o.person });
  if (o.kind) await d.locator('#ab-k').selectOption({ label: o.kind });
  if (o.from) await d.locator('#ab-f').fill(o.from);
  if (o.to) await d.locator('#ab-t').fill(o.to);
  if (o.days != null) await d.locator('#ab-d').fill(String(o.days));
  if (o.note != null) await d.locator('#ab-n').fill(o.note);
}

(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1280, height: 900 } }); watch(p);

  // ---------- Techniker (Marco, Gruppe A) ----------
  await login(p, 'Techniker');
  await toMine(p);
  ok((await kpi(p, 'Beantragte Ferien')).includes('5 Tage'), 'Kennzahl: 5 Tage Ferien beantragt (Skiferien)');
  ok((await kpi(p, 'Nächste Abwesenheit')).includes(ch(sd(21))) && (await kpi(p, 'Nächste Abwesenheit')).includes('beantragt'), 'Kennzahl: nächste Abwesenheit (noch beantragt)');
  await p.waitForFunction(() => !document.querySelector('.abskpis .kpi b')?.textContent?.includes('…'));
  ok(/Restferien \d{4}\s+\d+(\.\d)? Tage/.test(await kpi(p, 'Restferien')), 'Kennzahl: Restferien wie bei den Lohnabrechnungen');
  ok(!await p.getByRole('button', { name: 'Für Mitarbeitende erfassen' }).count(), 'Techniker: kein Erfassen für andere');
  ok(!await card(p, 'Team').count() && !await card(p, 'Zur Bewilligung').count(), 'Techniker: keine Team-Liste, nichts zu bewilligen');
  ok(await rowOf(p, 'Meine Abwesenheiten', 'Herbstferien').locator('.pill', { hasText: 'Bewilligt' }).count() === 1, 'Eigene bewilligte Herbstferien sichtbar');
  ok(!await rowOf(p, 'Meine Abwesenheiten', 'Herbstferien').getByRole('button').count(), 'Bewilligte Abwesenheit: weder ändern noch zurückziehen');

  // Ferien beantragen: Tage automatisch (Mo–Fr), Fehler, Überschneidung
  const f1 = day(50), t1 = day(54), f2 = day(70), t2 = day(71);
  await p.getByRole('button', { name: 'Abwesenheit beantragen' }).click();
  let d = dlg(p, 'Abwesenheit beantragen');
  ok(await d.locator('#ab-k').inputValue() === 'ferien', 'Neuer Antrag: Ferien vorgewählt');
  await fillAbs(d, { from: f1, to: t1 });
  ok(await d.locator('#ab-d').inputValue() === String(workdays(f1, t1)), `Tage automatisch: ${workdays(f1, t1)} Arbeitstage`);
  await fillAbs(d, { days: '0.3' });
  await d.getByRole('button', { name: 'Beantragen' }).click();
  ok(await seen(d.locator('.err', { hasText: 'ganze oder halbe Tage' })), 'Fehler: nur ganze oder halbe Tage');
  await fillAbs(d, { from: sd(22), to: sd(23), days: 2 });
  await d.getByRole('button', { name: 'Beantragen' }).click();
  ok(await seen(d.locator('.err', { hasText: `Für diese Zeit gibt es schon eine Abwesenheit (${ch(sd(21)).slice(0, 6)}` })), 'Fehler: Überschneidung mit den Skiferien');
  await fillAbs(d, { from: f1, to: t1, days: 3, note: 'Frühlingsferien' });
  await d.getByRole('button', { name: 'Beantragen' }).click();
  ok(await toast(p, 'Antrag gestellt'), 'Ferien beantragt');
  ok(await seen(rowOf(p, 'Meine Abwesenheiten', 'Frühlingsferien').locator('.pill', { hasText: 'Beantragt' })), 'Neuer Antrag: Beantragt');
  ok((await kpi(p, 'Beantragte Ferien')).includes('8 Tage'), 'Kennzahl: 8 Tage beantragt');
  // zweiter Antrag (wird abgelehnt)
  await p.getByRole('button', { name: 'Abwesenheit beantragen' }).click();
  d = dlg(p, 'Abwesenheit beantragen');
  await fillAbs(d, { from: f2, to: t2, note: 'Hochzeit Bruder' });
  await d.getByRole('button', { name: 'Beantragen' }).click();
  ok(await toast(p, 'Antrag gestellt'), 'Zweiter Antrag gestellt');
  // Krankheit melden
  await p.getByRole('button', { name: 'Abwesenheit beantragen' }).click();
  d = dlg(p, 'Abwesenheit beantragen');
  const kd = nextWork();
  await fillAbs(d, { kind: 'Krankheit', from: kd, to: kd, days: 1 });
  ok(await d.getByRole('button', { name: 'Melden' }).count() === 1 && await seen(d.locator('p', { hasText: 'Arztzeugnis' })), 'Krankheit: «Melden» und Hinweis zum Arztzeugnis');
  await d.getByRole('button', { name: 'Melden' }).click();
  ok(await toast(p, 'Abwesenheit gemeldet'), 'Krankheit gemeldet');
  ok(await seen(rowOf(p, 'Meine Abwesenheiten', 'Krankheit').locator('.pill', { hasText: 'Gemeldet' })), 'Krankheit: Gemeldet');
  // Antrag ändern
  await rowOf(p, 'Meine Abwesenheiten', 'Skiferien').getByRole('button', { name: 'Ändern' }).click();
  d = dlg(p, 'Antrag ändern');
  await fillAbs(d, { note: 'Skiferien Engadin' });
  await d.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Antrag geändert'), 'Antrag geändert');
  ok(await seen(rowOf(p, 'Meine Abwesenheiten', 'Skiferien Engadin')), 'Geänderte Bemerkung sichtbar');
  // zurückziehen (mit Rückfrage)
  await rowOf(p, 'Meine Abwesenheiten', 'Skiferien Engadin').getByRole('button', { name: 'Zurückziehen' }).click();
  ok((await confirmBtn(p, 'Zurückziehen')).includes('zurückziehen?'), 'Rückfrage vor dem Zurückziehen');
  ok(await toast(p, 'Antrag zurückgezogen'), 'Antrag zurückgezogen');
  ok(await seen(rowOf(p, 'Meine Abwesenheiten', 'Skiferien Engadin').locator('.pill', { hasText: 'Zurückgezogen' })), 'Status: Zurückgezogen');
  ok((await kpi(p, 'Beantragte Ferien')).includes(`${3 + workdays(f2, t2)} Tage`), 'Kennzahl: zurückgezogene Ferien zählen nicht mehr');
  if (process.env.SHOTS) await p.screenshot({ path: S + 'abw-techniker.png', fullPage: true });
  let data = await db(p);
  const marco = data.absences.filter((a) => a.profile_id === 'e2');
  ok(marco.filter((a) => a.status === 'offen').length === 3 && marco.every((a) => a.created_by === 'e2'), 'Gespeichert: drei offene Anträge von Marco');
  // Techniker plant niemanden: in der Personalplanung nur «Mein Plan», ohne Gründe anderer
  await p.goto(URL + '#/m/personalplanung'); await p.waitForSelector('.abs-bar, .sp-mine, main', { timeout: 8000 });
  await p.waitForTimeout(500);
  ok(!await tab(p, 'Abwesenheiten').count() && !(await p.locator('main').innerText()).includes('Familienbesuch'), 'Techniker: kein Reiter «Abwesenheiten», Grund anderer nicht sichtbar');
  await logout(p);

  // ---------- Disponentin (Sandra, leitet Gruppe A) ----------
  await login(p, 'Disponentin', false);
  await p.locator('.tiles a', { hasText: 'Meine Dokumente' }).click();
  ok(await seen(tab(p, 'Abwesenheiten').locator('.cnt', { hasText: /^3$/ })), 'Mitarbeiterbereich: Zähler 3 offene Anträge');
  await tab(p, 'Abwesenheiten').click(); await p.waitForSelector('.abs-bar');
  ok(await rowOf(p, 'Meine Abwesenheiten', 'Ferien').locator('.pill', { hasText: 'Beantragt' }).count() >= 1, 'Eigener offener Antrag unter «Meine Abwesenheiten»');
  ok(!await card(p, 'Zur Bewilligung').locator('.abs-row', { hasText: 'Sandra Meier' }).count(), 'Eigener Antrag nicht zur eigenen Bewilligung');
  ok(!await card(p, 'Zur Bewilligung').locator('.abs-row', { hasText: 'Nina' }).count(), 'Antrag aus Gruppe B nicht sichtbar (Nina)');
  ok(await card(p, 'Zur Bewilligung').locator('.abs-row').count() === 3, 'Drei Anträge von Marco zur Bewilligung');
  ok(await seen(card(p, 'Zur Bewilligung').locator('.abs-row', { hasText: 'Krankheit' }).locator('.abs-warn', { hasText: 'eingeplant' })), 'Hinweis: Schicht in dieser Zeit eingeplant');

  // Personalplanung: Hinweis und Reiter
  await p.goto(URL + '#/m/personalplanung'); await p.waitForTimeout(600);
  ok(await seen(p.locator('.abs-banner', { hasText: '3 Abwesenheitsanträge warten' })), 'Personalplanung: Hinweis «3 Abwesenheitsanträge warten»');
  await p.locator('.abs-banner').getByRole('button', { name: 'Ansehen' }).click();
  ok(await seen(card(p, 'Zur Bewilligung')), '«Ansehen» öffnet die Abwesenheiten');
  // bestätigen (Krankheit)
  await card(p, 'Zur Bewilligung').getByRole('button', { name: /^Bestätigen: Marco Keller, Krank/ }).click();
  ok(await toast(p, 'Bestätigt: Marco Keller, Krank.'), 'Krankheit bestätigt');
  // bewilligen (Ferien → Löhne)
  await card(p, 'Zur Bewilligung').getByRole('button', { name: new RegExp(`^Bewilligen: Marco Keller, Ferien ${ch(f1).slice(0, 6).replace(/\./g, '\\.')}`) }).click();
  ok(await toast(p, 'Bewilligt. Die Ferien von Marco Keller sind bei den Löhnen gebucht.'), 'Ferien bewilligt');
  data = await db(p);
  let fr = data.absences.find((a) => a.profile_id === 'e2' && a.date_from === f1);
  let le = data.leave_entries.find((x) => x.id === fr.leave_id);
  ok(fr.status === 'bewilligt' && fr.decided_by === 'e1' && le && le.kind === 'ferien' && Number(le.amount) === 3 && le.date === f1 && le.date_to === t1 && le.note === 'Ferien bewilligt: Frühlingsferien',
    'Bei den Löhnen gebucht: 3 Ferientage mit Zeitraum und Bemerkung');
  // ablehnen nur mit Begründung
  await card(p, 'Zur Bewilligung').getByRole('button', { name: /^Ablehnen: Marco Keller, Ferien/ }).click();
  d = dlg(p, 'Antrag ablehnen');
  await d.getByRole('button', { name: 'Ablehnen' }).click();
  ok(await seen(d.locator('.err', { hasText: 'Bitte den Grund angeben' })), 'Ablehnen ohne Begründung: Fehler');
  await d.locator('#ab-r').fill('Betriebsferien sind im Juli.');
  await d.getByRole('button', { name: 'Ablehnen' }).click();
  ok(await toast(p, 'Abgelehnt. Marco sieht den Grund.'), 'Antrag abgelehnt');
  ok(await seen(card(p, 'Zur Bewilligung').locator('p', { hasText: 'Keine offenen Anträge' })), 'Nichts mehr zu bewilligen');
  ok(await gone(tab(p, 'Abwesenheiten').locator('.cnt')), 'Reiter ohne Zähler, sobald alles erledigt ist');
  // Team: widerrufen mit Begründung → Buchung entfernt
  const team = card(p, 'Team');
  await team.getByRole('button', { name: new RegExp(`^Widerrufen: Marco Keller, Ferien ${ch(f1).slice(0, 6).replace(/\./g, '\\.')}`) }).click();
  d = dlg(p, 'Bewilligung widerrufen');
  await d.locator('#ab-r').fill('Grossauftrag Lindenhof in dieser Woche.');
  await d.getByRole('button', { name: 'Widerrufen' }).click();
  ok(await toast(p, 'Bewilligung widerrufen. Die gebuchten Ferientage sind entfernt.'), 'Bewilligung widerrufen');
  data = await db(p);
  fr = data.absences.find((a) => a.profile_id === 'e2' && a.date_from === f1);
  ok(fr.status === 'abgelehnt' && fr.reply === 'Grossauftrag Lindenhof in dieser Woche.' && !fr.leave_id && !data.leave_entries.some((x) => x.id === le.id), 'Widerrufen: abgelehnt mit Grund, Ferientage entfernt');
  // für Mitarbeitende erfassen (gleich bewilligt): Unfall Daniel, Ferien Ana
  await p.getByRole('button', { name: 'Abwesenheit erfassen' }).click();
  d = dlg(p, 'Abwesenheit erfassen');
  const opts = await d.locator('#ab-p option').allInnerTexts();
  ok(opts.includes('Ana Gashi') && opts.includes('Daniel Steiner') && opts.includes('Marco Keller') && !opts.includes('Sandra Meier') && !opts.includes('Nina Roth'), 'Erfassen: nur Personen der eigenen Gruppe, nicht sich selbst');
  ok(await d.locator('#ab-k').inputValue() === 'krank', 'Erfassen: Krankheit vorgewählt (z. B. Anruf am Morgen)');
  await fillAbs(d, { person: 'Daniel Steiner', kind: 'Unfall', from: day(3), to: day(4) });
  await d.getByRole('button', { name: 'Erfassen' }).click();
  ok(await toast(p, 'Erfasst: Daniel Steiner, Unfall.'), 'Unfall für Daniel erfasst');
  ok(await seen(team.locator('.abs-row', { hasText: 'Daniel Steiner · Unfall' }).locator('.pill', { hasText: 'Bestätigt' })), 'Erfasst: gleich bestätigt');
  await p.getByRole('button', { name: 'Abwesenheit erfassen' }).click();
  d = dlg(p, 'Abwesenheit erfassen');
  await fillAbs(d, { person: 'Ana Gashi', kind: 'Ferien', from: day(60), to: day(61), note: 'Umzug' });
  await d.getByRole('button', { name: 'Erfassen' }).click();
  ok(await toast(p, 'Erfasst: Ana Gashi, Ferien (bei den Löhnen gebucht).'), 'Ferien für Ana erfasst und gebucht');
  data = await db(p);
  const ana = data.absences.find((a) => a.profile_id === 'e5' && a.date_from === day(60));
  ok(ana && ana.status === 'bewilligt' && ana.created_by === 'e1' && data.leave_entries.some((x) => x.id === ana.leave_id && x.note === 'Ferien bewilligt: Umzug'), 'Ana: bewilligt und bei den Löhnen gebucht');
  // löschen (Disponentin darf löschen) → Buchung entfernt
  await team.getByRole('button', { name: 'Ferien von Ana Gashi löschen' }).click();
  ok((await confirmBtn(p, 'Löschen')).includes('Die gebuchten Ferientage werden ebenfalls entfernt.'), 'Rückfrage nennt die gebuchten Ferientage');
  ok(await toast(p, 'Abwesenheit gelöscht.'), 'Abwesenheit gelöscht');
  data = await db(p);
  ok(!data.absences.some((a) => a.id === ana.id) && !data.leave_entries.some((x) => x.id === ana.leave_id), 'Gelöscht samt Ferientagen');
  // Vergangene anzeigen (abgelehnter Antrag mit Begründung)
  await team.getByLabel('Auch vergangene').check();
  ok(await seen(team.locator('.abs-row', { hasText: 'Inventur in dieser Woche' })), '«Auch vergangene»: abgelehnter Antrag mit Begründung');
  if (process.env.SHOTS) await p.screenshot({ path: S + 'abw-disponentin.png', fullPage: true });

  // Schichtplan: Abwesenheit im Plan und Hinweis beim Eintragen
  await tab(p, 'Schichtplan').click(); await p.waitForTimeout(400);
  ok(!await p.locator('.abs-banner').count(), 'Schichtplan: kein Hinweis mehr (alles erledigt)');
  for (let i = 0; i < weeksTo(14); i++) { await p.getByRole('button', { name: 'Nächste Woche' }).click(); await p.waitForTimeout(150); }
  await p.waitForTimeout(400);
  ok(await seen(p.locator(`.sp-abs[aria-label="Daniel Steiner, ${ch(sd(14))}: Ferien (bewilligt)"]`)), 'Schichtplan: Daniel «Ferien (bewilligt)»');
  await p.getByRole('button', { name: `Schicht für Daniel Steiner am ${ch(sd(14))} eintragen` }).click();
  d = dlg(p, 'Schicht eintragen');
  ok(await seen(d.locator('.warn', { hasText: `Daniel Steiner ist am ${ch(sd(14))} abwesend (Ferien).` })), 'Schicht eintragen: Hinweis auf die Ferien');
  await d.getByRole('button', { name: 'Abbrechen' }).click();
  await tab(p, 'Monat').click(); await p.waitForTimeout(400);
  ok(await p.locator('.sp-abs.sm').count() > 0, 'Monatsansicht: Kürzel für Abwesenheiten');
  await tab(p, 'Woche').click();

  // Einsatzplanung: Hinweis im Auftrag
  await p.goto(URL + '#/m/einsatzplanung'); await p.waitForSelector('.board');
  await p.getByRole('button', { name: /Neuer Auftrag/ }).click();
  await p.locator('#j-d').fill(sd(15));
  await p.locator('#j-a').selectOption('e4');
  ok(await seen(p.locator('.modal .warn', { hasText: 'Achtung: Daniel Steiner ist an diesem Tag abwesend (Ferien).' })), 'Auftrag: Hinweis, dass Daniel in den Ferien ist');
  await p.locator('.modal').getByRole('button', { name: 'Abbrechen' }).click();
  await logout(p);

  // ---------- Techniker sieht die Antwort ----------
  await login(p, 'Techniker', false);
  await toMine(p);
  ok(await seen(rowOf(p, 'Meine Abwesenheiten', 'Hochzeit Bruder').locator('.abs-reply', { hasText: 'Begründung: Betriebsferien sind im Juli.' })), 'Techniker sieht die Begründung der Ablehnung');
  ok(await seen(rowOf(p, 'Meine Abwesenheiten', 'Krankheit').locator('.pill', { hasText: 'Bestätigt' })), 'Techniker: Krankheit bestätigt');
  ok(!await rowOf(p, 'Meine Abwesenheiten', 'Frühlingsferien').getByRole('button', { name: 'Ändern' }).count(), 'Erledigter Antrag lässt sich nicht mehr ändern');
  await p.goto(URL + '#/m/personalplanung'); await p.waitForTimeout(500);
  for (let i = 0; i < Math.floor((Date.parse(kd) - Date.parse(sd(0))) / 6048e5); i++) { await p.getByRole('button', { name: 'Nächste Woche' }).click(); await p.waitForTimeout(150); }
  ok(await seen(p.locator(`.sp-abs[aria-label="Sie, ${ch(kd)}: Krank (bewilligt)"]`)), 'Mein Plan: eigene Krankheit sichtbar');

  // ---------- Handy ----------
  const ph = await b.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }); watch(ph);
  await login(ph, 'Disponentin');
  await toMine(ph);
  ok(!await overflow(ph), 'Handy: Abwesenheiten ohne seitliches Scrollen');
  await ph.getByRole('button', { name: 'Abwesenheit beantragen' }).click();
  ok(!await overflow(ph), 'Handy: Antrag ohne seitliches Scrollen');
  const fBox = await ph.locator('#ab-f').boundingBox(), tBox = await ph.locator('#ab-t').boundingBox();
  ok(fBox.x + fBox.width <= tBox.x + 1 || fBox.y + fBox.height <= tBox.y + 1, 'Handy: Datumsfelder überlappen nicht');
  if (process.env.SHOTS) await ph.screenshot({ path: S + 'abw-handy.png' });

  await b.close(); srv.close();
  console.log(errors.length ? '\nERRORS:\n' + errors.join('\n') : '\nERRORS: keine');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
