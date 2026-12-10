// Klicktest: Vorlagen für Offerten und Rechnungen (0028_vorlagen.sql). Admin: Übersicht der Vorlagen (Rechnungen und Offerten),
// neue Rechnung mit Vorlage (Positionen, Titel, Bemerkung, Frist), andere Vorlage ersetzt nach Rückfrage, «Als Vorlage speichern»
// aus einer Rechnung (Standard-MWST und -Frist bleiben leer), gleicher Name ersetzt, gestaltete Offerte als Vorlage (eigene Bildkopien),
// neue Vorlage im Vorlagen-Editor mit Frist, Name doppelt, «Verwenden» einer gestalteten Vorlage, Vorlage löschen (samt Bildern).
// Disponentin (bearbeiten ohne löschen): nur eigene Vorlagen löschen. Buchhaltung (mit löschen): alle. Techniker: kein Zugriff.
// Handy-Breite ohne seitliches Scrollen.
// Start: npm run build:demo && node tests/vorlagen-klicktest.cjs   (Bildschirmfotos: SHOTS=<ordner>)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };
const srv = http.createServer((q, s) => {
  let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s);
}).listen(4989);
const URL = 'http://localhost:4989/index.html';
const S = (process.env.SHOTS || os.tmpdir()) + '/';
const KEY = 'trick2-demo-v21';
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
const go = async (p, hash, sel) => { await p.goto(URL + '#' + hash); if (sel) await p.waitForSelector(sel); else await p.waitForTimeout(600); };
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const plus = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
const tpls = (d, kind) => d.data.doc_templates.filter((t) => !kind || t.kind === kind);
const tplRow = (p, name) => p.locator('.tpls .move', { has: p.locator('b', { hasText: new RegExp('^' + name.replace(/[()]/g, '\\$&') + '$') }) });
const confirmOk = (p) => p.getByRole('dialog', { name: 'Bitte bestätigen' }).locator('.btn.danger').click();
const imgs = (layout) => (layout?.pages ?? []).flatMap((pg) => pg.sections).flatMap((s) => (s.images ?? []).map((i) => i.path));

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1360, height: 900 }, reducedMotion: 'reduce', locale: 'de-CH' });
  const p = await ctx.newPage(); watch(p);

  // ---------- Admin: Übersicht ----------
  await login(p, 'Firmen-Admin');
  await go(p, '/m/buchhaltung', '.kpis');
  ok(await seen(p.locator('.card', { hasText: 'Vorlagen' }).getByRole('button', { name: 'Vorlagen öffnen' })), 'Buchhaltung: Karte «Vorlagen»');
  await p.getByRole('button', { name: 'Vorlagen öffnen' }).click();
  await p.waitForSelector('.tpls .move');
  ok(await p.locator('.tpls .move').count() === 2 && await seen(tplRow(p, 'Monitoring monatlich')) && await seen(tplRow(p, 'Wespennest Pauschal')), 'Zwei Rechnungs-Vorlagen');
  ok((await tplRow(p, 'Monitoring monatlich').innerText()).includes('Fr. 343.75'), 'Total mit MWST aus den Einstellungen (Fr. 343.75)');
  ok((await tplRow(p, 'Wespennest Pauschal').innerText()).includes('zahlbar in 10 Tagen'), 'Abweichende Frist in der Beschreibung');
  await p.getByRole('tab', { name: /^Offerten/ }).click();
  ok(await seen(tplRow(p, 'Wespen und Hornissen (gestaltet)')) && (await tplRow(p, 'Wespen und Hornissen (gestaltet)').innerText()).includes('2 Seiten gestaltet'), 'Offerten-Vorlagen, gestaltete mit 2 Seiten');
  await p.fill('#tp-q', 'jahres');
  ok(await p.locator('.tpls .move').count() === 1, 'Suche nach Name');
  await p.fill('#tp-q', '');
  if (process.env.SHOTS) await p.screenshot({ path: S + 'vorlagen-liste.png' });

  // ---------- Neue Rechnung mit Vorlage ----------
  await go(p, '/m/buchhaltung/neu/rechnung', '#iv-c');
  ok(await seen(p.locator('.tplpick').getByRole('button', { name: 'Monitoring monatlich' })), 'Neue Rechnung: Vorlagen zur Wahl');
  await p.locator('.tplpick').getByRole('button', { name: 'Monitoring monatlich' }).click();
  ok(await toast(p, 'Vorlage «Monitoring monatlich» übernommen'), 'Vorlage übernommen');
  ok(await p.inputValue('#iv-t') === 'Schädlingsmonitoring' && await p.inputValue('[aria-label="Position 1 Beschreibung"]') === 'Monitoring-Kontrolle gemäss Plan'
    && await p.inputValue('[aria-label="Position 2 Beschreibung"]') === 'Köderblock Nachfüllung', 'Titel und Positionen übernommen');
  ok((await p.inputValue('#iv-n')).startsWith('Leistung gemäss Rapport') && await p.inputValue('#iv-u') === plus(30), 'Bemerkung übernommen, zahlbar in 30 Tagen (Einstellungen)');
  // Andere Vorlage: Rückfrage, dann ersetzt
  await p.locator('.tplpick').getByRole('button', { name: 'Wespennest Pauschal' }).click();
  ok(await seen(p.getByRole('dialog', { name: 'Bitte bestätigen' }).getByText('durch die Vorlage «Wespennest Pauschal» ersetzen')), 'Andere Vorlage: Rückfrage vor dem Ersetzen');
  await confirmOk(p);
  ok(await toast(p, 'Wespennest Pauschal» übernommen'), 'Ersetzt');
  ok(await p.locator('[aria-label="Position 2 Beschreibung"]').count() === 0 && await p.inputValue('[aria-label="Position 1 Beschreibung"]') === 'Wespennest entfernen inkl. Anfahrt', 'Nur noch die Position der neuen Vorlage');
  ok(await p.inputValue('#iv-u') === plus(10) && await p.inputValue('#iv-n') === '', 'Frist der Vorlage (10 Tage), Bemerkung leer');
  await p.selectOption('#iv-c', { label: 'Hotel Seeblick AG, Zürich' }).catch(async () => { const o = await p.locator('#iv-c option').nth(1).getAttribute('value'); await p.selectOption('#iv-c', o); });
  await p.getByRole('button', { name: 'Entwurf speichern' }).click();
  ok(await toast(p, 'gespeichert'), 'Rechnung aus Vorlage gespeichert');
  let d = await db(p);
  const newInv = d.data.invoices.find((i) => i.kind === 'rechnung' && i.title === 'Wespenbekämpfung' && i.status === 'entwurf' && i.due_date === plus(10));
  ok(newInv && newInv.lines.length === 1 && newInv.lines[0].price === 290, 'In der Datenbank: Position und Frist aus der Vorlage');

  // ---------- Bestehender Entwurf: «Vorlage übernehmen» ----------
  ok(await seen(p.getByRole('combobox', { name: 'Vorlage übernehmen' })), 'Entwurf: Auswahl «Vorlage übernehmen»');

  // ---------- «Als Vorlage speichern» aus einer Rechnung ----------
  const r42 = d.data.invoices.find((i) => i.number === 'R-2026-042');
  await go(p, '/m/buchhaltung/' + r42.id, '#iv-c');
  await p.getByRole('button', { name: 'Als Vorlage speichern' }).click();
  const sd = p.getByRole('dialog', { name: 'Als Vorlage speichern' });
  ok(await seen(sd) && await p.inputValue('#ts-n') === 'Monitoring HACCP November', 'Dialog: Name aus dem Titel vorgeschlagen');
  if (process.env.SHOTS) await p.screenshot({ path: S + 'vorlagen-speichern.png' });
  await sd.getByRole('button', { name: 'Vorlage speichern' }).click();
  ok(await toast(p, 'Vorlage «Monitoring HACCP November» gespeichert'), 'Vorlage gespeichert');
  d = await db(p);
  let t = tpls(d).find((x) => x.name === 'Monitoring HACCP November');
  ok(t && t.kind === 'rechnung' && t.lines.length === 2 && t.vat_rate === null && t.due_days === null && t.created_by === 'a1', 'Rechnung als Vorlage: Standard-MWST und -Frist bleiben leer, erstellt vom Admin');
  // gleicher Name: ersetzen
  await p.getByRole('button', { name: 'Als Vorlage speichern' }).click();
  await p.fill('#ts-n', 'monitoring monatlich');
  ok(await seen(sd.getByText('Es gibt schon eine Vorlage «Monitoring monatlich»')) && await sd.getByRole('button', { name: 'Vorlage ersetzen' }).count() === 1, 'Gleicher Name: Hinweis und «Vorlage ersetzen»');
  await sd.getByRole('button', { name: 'Vorlage ersetzen' }).click();
  ok(await toast(p, 'ersetzt'), 'Vorlage ersetzt');
  d = await db(p);
  t = tpls(d).find((x) => x.name === 'monitoring monatlich' || x.name === 'Monitoring monatlich');
  ok(tpls(d, 'rechnung').length === 3 && t.lines[0].text === 'Monitoring-Kontrolle gemäss Plan' && t.lines[1].qty === 1.5, 'Ersetzt statt doppelt (3 Rechnungs-Vorlagen)');

  // ---------- Gestaltete Offerte als Vorlage: eigene Bildkopien ----------
  const o18 = d.data.invoices.find((i) => i.number === 'O-2026-018');
  await go(p, '/m/buchhaltung/' + o18.id, '#iv-c');
  await p.getByRole('button', { name: 'Als Vorlage speichern' }).click();
  await p.fill('#ts-n', 'Nester Lindenstrasse');
  await sd.getByRole('button', { name: 'Vorlage speichern' }).click();
  ok(await toast(p, 'Vorlage «Nester Lindenstrasse» gespeichert'), 'Gestaltete Offerte als Vorlage gespeichert');
  d = await db(p);
  t = tpls(d).find((x) => x.name === 'Nester Lindenstrasse');
  const ti = imgs(t?.layout), oi = imgs(o18.layout);
  ok(t && t.kind === 'offerte' && t.layout.pages.length === 2 && t.lines.filter((l) => l.sec === 'demomassnahmen').length === 2, 'Seiten, Abschnitte und Abschnitts-Preise übernommen');
  ok(ti.length === 2 && ti.every((x) => !oi.includes(x) && x.startsWith('c1/shared/') && d.files[x]), 'Bilder der Vorlage sind eigene Kopien');
  // Offerte löschen: Vorlage behält ihre Bilder
  await p.getByRole('button', { name: 'Entwurf löschen' }).click();
  await confirmOk(p);
  ok(await toast(p, 'Entwurf gelöscht'), 'Offerte gelöscht');
  await p.waitForTimeout(400);
  d = await db(p);
  ok(ti.every((x) => d.files[x]) && oi.every((x) => !d.files[x]), 'Bilder der Offerte weg, die der Vorlage bleiben');

  // ---------- Neue Vorlage im Vorlagen-Editor ----------
  await go(p, '/m/buchhaltung/vorlagen', '.tpls');
  await p.getByRole('button', { name: /Neue Vorlage/ }).click();
  await p.waitForSelector('#tp-n');
  ok(await p.locator('#iv-c').count() === 0 && await p.locator('#iv-d').count() === 0, 'Vorlagen-Editor ohne Kunde und Datum');
  await p.getByRole('button', { name: 'Vorlage speichern' }).click();
  ok(await seen(p.locator('.err', { hasText: 'Bitte einen Namen für die Vorlage eingeben.' })), 'Ohne Namen: Hinweis');
  await p.fill('#tp-n', 'Wespennest pauschal');
  await p.fill('[aria-label="Position 1 Beschreibung"]', 'Ameisen Erstbehandlung');
  await p.fill('[aria-label="Position 1 Preis"]', '180');
  await p.getByRole('button', { name: 'Vorlage speichern' }).click();
  ok(await seen(p.locator('.err', { hasText: 'Eine Vorlage mit diesem Namen gibt es bereits.' })), 'Name doppelt: Hinweis');
  await p.fill('#tp-n', 'Ameisen');
  await p.fill('#tp-d', '15');
  await p.fill('#iv-t', 'Ameisenbekämpfung');
  await p.getByRole('button', { name: 'Vorlage speichern' }).click();
  ok(await toast(p, 'Vorlage «Ameisen» gespeichert'), 'Neue Vorlage gespeichert');
  await p.waitForURL(/vorlagen\/[^/]+$/);
  ok(await seen(p.getByRole('button', { name: 'Neue Rechnung aus Vorlage' })), 'Danach: «Neue Rechnung aus Vorlage»');
  d = await db(p);
  t = tpls(d).find((x) => x.name === 'Ameisen');
  ok(t && t.due_days === 15 && t.vat_rate === null && t.title === 'Ameisenbekämpfung' && t.lines[0].price === 180, 'Frist 15 Tage, MWST Standard');
  // ändern
  await p.fill('#tp-n', 'Ameisen Erstbehandlung');
  await p.getByRole('button', { name: 'Speichern', exact: true }).click();
  ok(await toast(p, 'Gespeichert'), 'Vorlage umbenannt');
  await p.getByRole('button', { name: 'Neue Rechnung aus Vorlage' }).click();
  await p.waitForSelector('#iv-c');
  await p.waitForFunction(() => document.querySelector('[aria-label="Position 1 Beschreibung"]')?.value === 'Ameisen Erstbehandlung', null, { timeout: 8000 }).catch(() => {});
  ok(await p.inputValue('[aria-label="Position 1 Beschreibung"]') === 'Ameisen Erstbehandlung' && await p.inputValue('#iv-u') === plus(15) && await p.inputValue('#iv-t') === 'Ameisenbekämpfung', 'Neue Rechnung aus der Vorlage: Position, Titel, 15 Tage');

  // ---------- «Verwenden» einer gestalteten Vorlage ----------
  await go(p, '/m/buchhaltung/vorlagen?art=offerte', '.tpls');
  await tplRow(p, 'Wespen und Hornissen (gestaltet)').getByRole('button', { name: 'Verwenden' }).click();
  ok(await toast(p, 'Vorlage «Wespen und Hornissen (gestaltet)» übernommen'), '«Verwenden»: Offerte mit Vorlage geöffnet');
  ok(await seen(p.getByText('Seiten und Abschnitte')) && await p.inputValue('#iv-t') === 'Wespen- und Hornissennester', 'Gestaltung und Titel übernommen');
  const o = await p.locator('#iv-c option').nth(1).getAttribute('value');
  await p.selectOption('#iv-c', o);
  await p.getByRole('button', { name: 'Entwurf speichern' }).click();
  ok(await toast(p, 'gespeichert'), 'Offerte aus Vorlage gespeichert');
  d = await db(p);
  const tg = tpls(d).find((x) => x.name === 'Wespen und Hornissen (gestaltet)');
  const no = d.data.invoices.find((i) => i.kind === 'offerte' && i.title === 'Wespen- und Hornissennester');
  const ni = imgs(no?.layout), gi = imgs(tg.layout);
  ok(no && no.layout.pages.length === 2 && no.lines.length === 3 && no.due_date === plus(30), 'Offerte: 2 Seiten, 3 Positionen, 30 Tage gültig');
  ok(ni.length === 2 && ni.every((x) => !gi.includes(x) && d.files[x]), 'Offerte hat eigene Bildkopien');

  // ---------- Vorlage löschen (samt Bildern) ----------
  await go(p, '/m/buchhaltung/vorlagen?art=offerte', '.tpls');
  await tplRow(p, 'Nester Lindenstrasse').getByRole('button', { name: /löschen/ }).click();
  await confirmOk(p);
  ok(await toast(p, 'Vorlage gelöscht'), 'Vorlage gelöscht');
  await p.waitForTimeout(400);
  d = await db(p);
  ok(!tpls(d).some((x) => x.name === 'Nester Lindenstrasse') && ti.every((x) => !d.files[x]), 'Vorlage und ihre Bilder entfernt');
  ok(ni.every((x) => d.files[x]), 'Bilder der Offerte bleiben');

  // ---------- Disponentin: bearbeiten ohne «löschen» ----------
  await login(p, 'Disponentin');
  await go(p, '/m/buchhaltung/vorlagen', '.tpls');
  ok(await tplRow(p, 'Wespennest Pauschal').getByRole('button', { name: /löschen/ }).count() === 1, 'Disponentin: eigene Vorlage löschbar');
  ok(await tplRow(p, 'Monitoring monatlich').getByRole('button', { name: /löschen/ }).count() === 0, 'Disponentin: Vorlage anderer nicht löschbar');
  ok(await tplRow(p, 'Monitoring monatlich').getByRole('button', { name: 'Verwenden' }).count() === 1, 'Disponentin: alle verwenden');

  // ---------- Buchhaltung: mit «löschen» ----------
  await login(p, 'Buchhaltung');
  await go(p, '/m/buchhaltung/vorlagen', '.tpls');
  ok(await tplRow(p, 'Wespennest Pauschal').getByRole('button', { name: /löschen/ }).count() === 1, 'Buchhaltung mit «löschen»: auch Vorlagen anderer');

  // ---------- Techniker: kein Zugriff ----------
  await login(p, 'Techniker');
  await go(p, '/m/buchhaltung/vorlagen');
  ok(await seen(p.getByText('Kein Zugriff')), 'Techniker ohne Buchhaltung: kein Zugriff');

  // ---------- Handy ----------
  const mctx = await b.newContext({ ...devices['iPhone 13'], locale: 'de-CH' });
  const mp = await mctx.newPage(); watch(mp);
  await login(mp, 'Firmen-Admin');
  await go(mp, '/m/buchhaltung/vorlagen', '.tpls');
  ok(await mp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'Handy: Vorlagen ohne seitliches Scrollen');
  await go(mp, '/m/buchhaltung/neu/offerte', '.tplpick');
  ok(await mp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'Handy: neue Offerte mit Vorlagen ohne seitliches Scrollen');
  if (process.env.SHOTS) await mp.screenshot({ path: S + 'vorlagen-handy.png' });

  await b.close(); srv.close();
  const bad = errors.filter((e) => !e.startsWith('console: Failed to load resource'));
  if (bad.length) { console.log('\nERRORS:\n' + bad.join('\n')); process.exit(1); }
  console.log('\nAlle Klicks ok');
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
