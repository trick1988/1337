// Klicktest: Lizenzen nur durch Trick2 (0019_lizenzen_anfordern.sql). Der Firmen-Admin kann die Zahl der Lizenzen
// nicht selbst erhöhen, sondern fordert weitere an; der Superadmin schaltet sie frei oder lehnt ab.
// Start: npm run build:demo && node tests/lizenzen-klicktest.cjs   (Screenshots: SHOTS=<ordner>)
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4969);
const URL = 'http://localhost:4969/index.html';
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
const KEY = 'trick2-demo-v21';
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const db = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const firma = async (p, id) => (await db(p)).companies.find((c) => c.id === id);
const text = async (loc) => (await loc.innerText()).replace(/\s+/g, ' ');

async function open(ctx, who, keep) {
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await p.goto(URL);
  if (!keep) { await p.evaluate(() => localStorage.clear()); await p.reload(); }
  else { await p.evaluate(() => sessionStorage.clear()); await p.evaluate(() => { const k = Object.keys(localStorage).find((x) => x.startsWith('trick2-demo')); const d = JSON.parse(localStorage.getItem(k)); d.session = null; localStorage.setItem(k, JSON.stringify(d)); }); await p.reload(); }
  await p.getByRole('button', { name: new RegExp('^' + who) }).click(); await p.waitForSelector('.tiles, .kpi');
  return p;
}
async function anlegen(p, name, email) {
  await p.getByRole('button', { name: 'Mitarbeiter anlegen' }).click();
  await p.fill('#n-n', name); await p.fill('#n-e', email);
  await p.getByRole('button', { name: 'Anlegen', exact: true }).click();
  await p.locator('.modal').waitFor({ state: 'detached' }); await p.waitForTimeout(300);
}

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'de-CH', reducedMotion: 'reduce' });

  // ---------- Firmen-Admin: kann nicht selbst erhöhen, sondern fordert an ----------
  let a = await open(ctx, 'Firmen-Admin');
  await a.goto(URL + '#/verwaltung'); await a.waitForSelector('.rights');
  ok((await text(a.locator('.licm'))).includes('8 von 10'), 'Admin: 8 von 10 Lizenzen genutzt');
  ok(await a.getByRole('button', { name: 'Lizenzen anpassen' }).count() === 0, 'Admin: kein Knopf «Lizenzen anpassen» mehr');
  ok(await a.getByRole('button', { name: 'Lizenzen anfordern' }).isVisible(), 'Admin: Knopf «Lizenzen anfordern»');

  await anlegen(a, 'Test Person', 'test.person@muster-sb.ch');
  await anlegen(a, 'Zweite Person', 'zwei@muster-sb.ch');
  ok((await text(a.locator('.licm'))).includes('10 von 10'), 'Nach zwei neuen Personen: 10 von 10');
  await a.getByRole('button', { name: 'Mitarbeiter anlegen' }).click();
  ok(await seen(a.getByText('Alle Lizenzen vergeben'), 3000), 'Bei 10 von 10: «Alle Lizenzen vergeben»');
  ok(await a.locator('.modal').getByText('Weitere Lizenzen fordern Sie bei Trick2 an').isVisible(), 'Hinweis: weitere Lizenzen bei Trick2 anfordern');
  await a.screenshot({ path: S + 'l1-voll.png' });
  await a.locator('.modal').getByRole('button', { name: 'Lizenzen anfordern' }).click();

  // Anfrage über 5 weitere Lizenzen
  await a.waitForSelector('#rq-n');
  const dlg = a.getByRole('dialog', { name: 'Weitere Lizenzen bei Trick2 anfordern' });
  ok(await dlg.isVisible(), 'Dialog «Weitere Lizenzen bei Trick2 anfordern»');
  ok(await dlg.getByRole('button', { name: /Eine Lizenz (mehr|weniger)/ }).count() === 0 && await dlg.locator('svg').count() <= 1, 'Kein Plus und kein Minus im Dialog der Firma');
  ok((await text(dlg)).includes('Weitere Lizenzen schaltet nur Trick2 frei') && (await text(dlg)).includes('Mit der Anfrage ändert sich noch nichts'), 'Dialog sagt klar: nur Trick2 schaltet frei');
  await a.fill('#rq-n', '');
  ok(await a.getByRole('button', { name: 'Anfrage senden' }).isDisabled(), 'Ohne Zahl lässt sich nichts senden');
  await a.fill('#rq-n', '5');
  ok((await text(a.locator('.modal .lictotal'))).includes('Nach der Freischaltung durch Trick2: 15 Lizenzen'), 'Vorschau: nach der Freischaltung 15 Lizenzen');
  ok((await text(a.locator('.modal .lictotal'))).includes('Fr. 525.–'), 'Vorschau: Fr. 525.– pro Monat (15 × Fr. 35.–)');
  await a.fill('#rq-t', 'Drei Lernende ab Januar, zwei Saisonniers.');
  await a.screenshot({ path: S + 'l2-anfordern.png' });
  await a.getByRole('button', { name: 'Anfrage senden' }).click();
  await a.waitForSelector('.licreq.wait');
  ok((await text(a.locator('.licreq.wait'))).includes('5 weitere Lizenzen'), 'Banner: Anfrage über 5 weitere Lizenzen in Bearbeitung');
  ok((await firma(a, 'c1')).license_count === 10, 'Nach dem Anfordern bleiben es 10 Lizenzen');
  ok((await text(a.locator('.licm'))).includes('10 von 10'), 'Anzeige bleibt 10 von 10');
  await a.getByRole('button', { name: 'Mitarbeiter anlegen' }).click();
  ok(await seen(a.getByText('Alle Lizenzen vergeben'), 3000), 'Elfte Person geht weiterhin nicht');
  ok(await a.locator('.modal').getByText('Ihre Anfrage über 5 weitere Lizenzen ist bei Trick2 in Bearbeitung').isVisible(), 'Hinweis nennt die offene Anfrage');
  await a.keyboard.press('Escape');

  // Ändern auf 7 (nur eine offene Anfrage)
  await a.locator('.licreq.wait').getByRole('button', { name: 'Ändern' }).click();
  await a.waitForSelector('#rq-n');
  ok(await a.inputValue('#rq-n') === '5' && await a.inputValue('#rq-t') === 'Drei Lernende ab Januar, zwei Saisonniers.', 'Ändern: Zahl und Bemerkung vorausgefüllt');
  await a.fill('#rq-n', '7');
  await a.getByRole('button', { name: 'Anfrage ändern' }).click();
  await a.waitForTimeout(400);
  ok((await text(a.locator('.licreq.wait'))).includes('7 weitere Lizenzen'), 'Banner: jetzt 7 weitere Lizenzen');
  ok((await db(a)).licreq.filter((r) => r.company_id === 'c1' && r.status === 'offen').length === 1, 'Nur eine offene Anfrage pro Firma');
  await a.screenshot({ path: S + 'l3-banner.png' });
  await a.getByRole('button', { name: 'Protokoll' }).click(); await a.waitForSelector('.audit li');
  ok((await text(a.locator('.audit'))).includes('Lizenzen angefordert: 7 weitere (bisher 10)'), 'Protokoll: «Lizenzen angefordert: 7 weitere (bisher 10)»');
  await a.keyboard.press('Escape');
  await a.close();

  // ---------- Superadmin: Übersicht zeigt offene Anfragen ----------
  const s = await open(ctx, 'Superadmin', true);
  await s.waitForSelector('.lreqs');
  ok((await text(s.locator('.lreqs h2'))).includes('2 offen'), 'Übersicht: «Lizenz-Anfragen 2 offen» (Beispiel + neue)');
  const row = s.locator('.lreq', { hasText: 'Muster Schädlingsbekämpfung' });
  ok((await text(row)).includes('7 weitere Lizenzen') && (await text(row)).includes('heute 10, neu 17') && (await text(row)).includes('+ Fr. 245.–'), 'Zeile: 7 weitere, heute 10, neu 17, + Fr. 245.–');
  ok((await text(row)).includes('Drei Lernende ab Januar'), 'Zeile zeigt die Bemerkung');
  await s.screenshot({ path: S + 'l4-uebersicht.png' });
  await row.getByRole('button', { name: 'Bearbeiten' }).click();
  await s.waitForSelector('#lr-n');
  ok(await s.inputValue('#lr-n') === '7', 'Freischalten: vorgeschlagen 7');
  ok((await text(s.locator('.modal .lictotal'))).includes('neu 17 Lizenzen') && (await text(s.locator('.modal .lictotal'))).includes('Fr. 595.–'), 'Freischalten: neu 17 Lizenzen, Fr. 595.–');
  await s.fill('#lr-a', 'Rechnung ist bezahlt, danke.');
  await s.screenshot({ path: S + 'l5-freischalten.png' });
  await s.getByRole('button', { name: '7 Lizenzen freischalten' }).click();
  await s.waitForTimeout(500);
  ok((await firma(s, 'c1')).license_count === 17, 'Firma hat jetzt 17 Lizenzen');
  ok((await text(s.locator('.lreqs h2'))).includes('1 offen'), 'Übersicht: noch 1 offen');
  // Die Beispiel-Anfrage ablehnen
  await s.locator('.lreq', { hasText: 'Vogel' }).getByRole('button', { name: 'Bearbeiten' }).click();
  await s.waitForSelector('#lr-a');
  await s.fill('#lr-a', 'Bitte zuerst die offene Rechnung begleichen.');
  await s.getByRole('button', { name: 'Ablehnen' }).click();
  await s.waitForTimeout(500);
  ok(await s.locator('.lreqs').count() === 0, 'Keine offene Anfrage mehr: Karte verschwindet');
  // Firmenprofil: Verlauf
  await s.goto(URL + '#/superadmin/firma/c1'); await s.waitForSelector('.lreqh');
  ok((await text(s.locator('.lreq-done'))).includes('Freigeschaltet') && (await text(s.locator('.lreq-done'))).includes('7 angefragt'), 'Firmenprofil: Anfrage als «Freigeschaltet» im Verlauf');
  // Superadmin ändert im Firmenprofil auch ein Recht von Marco Keller
  await s.getByRole('option', { name: /Marco Keller/ }).click();
  await s.getByRole('switch', { name: 'Kunden: Zugriff' }).click();
  await s.waitForTimeout(500);
  await s.reload(); await s.waitForSelector('.lreqh'); await s.waitForSelector('.audit li');
  const saLog = await text(s.locator('.audit').last());
  ok(saLog.includes('Trick2 Inhaber') && saLog.includes('nur für Trick2'), 'Superadmin sieht die eigenen Einträge, markiert mit «nur für Trick2»');
  await s.screenshot({ path: S + 'l6-firmenprofil.png', fullPage: true });
  await s.close();

  // ---------- Admin sieht den Entscheid und kann bis 17 anlegen ----------
  a = await open(ctx, 'Firmen-Admin', true);
  await a.goto(URL + '#/verwaltung'); await a.waitForSelector('.rights');
  ok((await text(a.locator('.licm'))).includes('10 von 17'), 'Admin: 10 von 17');
  ok((await text(a.locator('.licreq'))).includes('7 weitere Lizenzen freigeschaltet') && (await text(a.locator('.licreq'))).includes('Rechnung ist bezahlt'), 'Banner: Trick2 hat 7 weitere Lizenzen freigeschaltet, mit Mitteilung');
  await a.screenshot({ path: S + 'l7-freigeschaltet.png' });
  // Trick2 ist für die Firma unsichtbar: kein Eintrag des Superadmins im Protokoll
  await a.getByRole('button', { name: 'Protokoll' }).click(); await a.waitForSelector('.audit li');
  const adLog = await text(a.locator('.audit'));
  ok(!adLog.includes('Trick2 Inhaber') && !adLog.includes('nur für Trick2') && !adLog.includes('Lizenzen 10 → 17') && !adLog.includes('Rechte Marco Keller: Kunden'),
    'Protokoll der Firma: kein Eintrag von Trick2 (Freischalten, Rechte-Änderung)');
  ok(adLog.includes('Lizenzen angefordert: 7 weitere (bisher 10)') && adLog.includes('Reto Meier'), 'Protokoll der Firma: eigene Einträge bleiben');
  await a.screenshot({ path: S + 'l7b-protokoll-firma.png' });
  await a.keyboard.press('Escape');
  for (let i = 1; i <= 7; i++) await anlegen(a, 'Neue Person ' + i, `neu${i}@muster-sb.ch`);
  ok((await text(a.locator('.licm'))).includes('17 von 17'), 'Sieben weitere angelegt: 17 von 17');
  await a.getByRole('button', { name: 'Mitarbeiter anlegen' }).click();
  ok(await seen(a.getByText('Alle Lizenzen vergeben'), 3000), 'Bei 17 von 17 ist wieder Schluss');
  await a.keyboard.press('Escape');
  // Zurückziehen
  await a.getByRole('button', { name: 'Lizenzen anfordern' }).click(); await a.waitForSelector('#rq-n');
  await a.getByRole('button', { name: 'Anfrage senden' }).click(); await a.waitForSelector('.licreq.wait');
  await a.locator('.licreq.wait').getByRole('button', { name: 'Zurückziehen' }).click();
  await a.waitForTimeout(400);
  ok(await a.locator('.licreq.wait').count() === 0 && (await db(a)).licreq.some((r) => r.company_id === 'c1' && r.status === 'zurueckgezogen'), 'Anfrage zurückgezogen');
  await a.close();

  // Abgelehnte Firma (Beispiel c4) sieht die Begründung
  const q = await ctx.newPage(); await q.goto(URL);
  const d = await db(q); await q.close();
  const abgelehnt = d.licreq.find((r) => r.company_id === 'c4');
  ok(abgelehnt?.status === 'abgelehnt' && abgelehnt.answer.includes('offene Rechnung'), 'Beispiel-Anfrage ist abgelehnt, mit Begründung');
  ok(d.companies.find((c) => c.id === 'c4').license_count === 25, 'Abgelehnte Firma behält ihre 25 Lizenzen');

  // ---------- Handy ----------
  const m = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'de-CH', reducedMotion: 'reduce' });
  const mp = await open(m, 'Firmen-Admin');
  await mp.goto(URL + '#/verwaltung'); await mp.waitForSelector('.rights');
  await mp.getByRole('button', { name: 'Lizenzen anfordern' }).click(); await mp.waitForSelector('#rq-n');
  ok(await mp.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Handy: Dialog ohne seitliches Scrollen');
  await mp.screenshot({ path: S + 'l8-handy.png' });
  await mp.getByRole('button', { name: 'Anfrage senden' }).click(); await mp.waitForSelector('.licreq.wait');
  ok(await mp.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Handy: Banner ohne seitliches Scrollen');
  await mp.screenshot({ path: S + 'l9-handy-banner.png' });

  await b.close(); srv.close();
  console.log(errors.length ? `\n${errors.length} Fehler:\n` + errors.join('\n') : '\nAlle Klicks zu den Lizenzen bestanden.');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
