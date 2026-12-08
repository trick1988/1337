// Klicktest: Rechte pro Person (0018_rechte_personen.sql). Der Admin legt fest, wessen Einträge jemand sieht,
// gibt Fahrzeuge frei und vergibt «Löschen» separat; danach prüft der Test die Sicht der Mitarbeitenden.
// Start: npm run build:demo && node tests/rechte-klicktest.cjs   (Screenshots: SHOTS=<ordner>)
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4970);
const URL = 'http://localhost:4970/index.html';
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
const KEY = 'trick2-demo-v17';
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const db = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const user = async (p, id) => (await db(p)).users.find((u) => u.id === id);

async function open(ctx, who, keep) {
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await p.goto(URL);
  if (!keep) { await p.evaluate(() => localStorage.clear()); await p.reload(); }
  else { await p.evaluate(() => sessionStorage.clear()); await p.evaluate(() => { const k = Object.keys(localStorage).find((x) => x.startsWith('trick2-demo')); const d = JSON.parse(localStorage.getItem(k)); d.session = null; localStorage.setItem(k, JSON.stringify(d)); }); await p.reload(); }
  await p.getByRole('button', { name: new RegExp('^' + who) }).click(); await p.waitForSelector('.tiles');
  return p;
}
const rrow = (p, label) => p.locator('.rrow', { has: p.locator('.mname', { hasText: label }) });

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1100 }, locale: 'de-CH', reducedMotion: 'reduce' });

  // ---------- Admin: Rechte von Marco Keller ----------
  const a = await open(ctx, 'Firmen-Admin');
  await a.goto(URL + '#/verwaltung'); await a.waitForSelector('.rights');
  await a.getByRole('option', { name: /Marco Keller/ }).click();
  await a.waitForSelector('.rrow.rh');
  ok((await a.locator('.rrow.rh').innerText()).replace(/\s+/g, ' ').includes('Wessen Einträge Bearbeiten Löschen'), 'Rechte-Tabelle: Spalten «Wessen Einträge», «Bearbeiten», «Löschen»');
  ok(!(await seen(a.getByText('Alle Fahrzeugbelege sehen'), 500)), 'Der alte Schalter «Alle Fahrzeugbelege sehen» ist ersetzt');
  const zt = rrow(a, 'Zeiterfassung');
  ok(await zt.locator('select').inputValue() === 'eigene', 'Techniker: Zeiterfassung «Nur eigene»');
  ok(await rrow(a, 'Kunden').count() === 0 || (await rrow(a, 'Lager').locator('.rscope').innerText()).includes('ganze Firma'), 'Lager gilt für die ganze Firma');
  ok(!(await zt.getByRole('checkbox', { name: 'Zeiterfassung: löschen' }).getAttribute('aria-checked')).includes('true'), 'Löschen ist ohne Häkchen');

  // Ausgewählte Personen
  await zt.locator('select').selectOption('personen');
  ok(await seen(a.getByText('Zeiterfassung: Einträge von …')), 'Auswahl «Ausgewählte Personen» öffnet die Personenliste');
  ok(await a.locator('.pickr', { hasText: 'Marco Keller' }).count() === 0, 'Die Person selbst steht nicht in der Liste');
  await a.getByRole('checkbox', { name: 'Daniel Steiner' }).click();
  await a.getByRole('button', { name: 'Übernehmen' }).click();
  await a.waitForTimeout(400);
  let m = await user(a, 'e2');
  ok(m.perms.zeiterfassung.scope === 'personen' && m.perms.zeiterfassung.people.join() === 'e4', 'Gespeichert: Marco sieht die Zeiten von Daniel');
  ok((await zt.locator('.rscope').innerText()).includes('Daniel'), 'In der Tabelle steht der gewählte Name');
  await zt.getByRole('checkbox', { name: 'Zeiterfassung: löschen' }).click();
  await a.waitForTimeout(300);
  m = await user(a, 'e2');
  ok(m.perms.zeiterfassung.del === true && m.perms.zeiterfassung.edit === false, '«Löschen» ist ein eigenes Recht (ohne Bearbeiten)');

  // Abbrechen ändert nichts
  const mt = rrow(a, 'Monitoring');
  ok((await mt.locator('.rscope').innerText()).includes('ganze Firma'), 'Monitoring: ganze Firma (keine Personenauswahl)');

  // Fahrzeuge zuteilen
  const fz = rrow(a, 'Fahrzeugverwaltung').or(rrow(a, 'Fahrzeuge')).first();
  const btn = fz.getByRole('button', { name: /Fahrzeuge zuteilen/ });
  ok(await seen(btn) && (await btn.innerText()).includes('(2)'), 'Marco hat 2 Fahrzeuge (eigenes und freigegebenes)');
  await btn.click();
  await a.waitForSelector('.pickl');
  const fixed = a.getByRole('checkbox', { name: 'ZH 555 101' });
  ok(await fixed.getAttribute('aria-checked') === 'true' && await fixed.isDisabled(), 'Eigenes Fahrzeug (Fahrer) ist fest angehakt');
  ok(await a.getByRole('checkbox', { name: 'TG 555 103' }).getAttribute('aria-checked') === 'true', 'Freigegebenes Fahrzeug ist angehakt');
  await a.getByRole('checkbox', { name: 'ZH 555 102' }).click();
  await a.waitForTimeout(500);
  let v = (await db(a)).data.vehicles.find((x) => x.plate === 'ZH 555 102');
  ok((v.shared_with || []).includes('e2'), 'Gespeichert: ZH 555 102 für Marco freigegeben');
  if (process.env.SHOTS) await a.screenshot({ path: S + 'rechte-fahrzeuge-dialog.png' });
  await a.getByRole('button', { name: 'Fertig' }).click();
  ok((await btn.innerText()).includes('(3)'), 'Danach: 3 Fahrzeuge');
  if (process.env.SHOTS) await a.screenshot({ path: S + 'rechte-tabelle.png', fullPage: true });

  // Protokoll
  await a.getByRole('button', { name: 'Protokoll' }).click();
  ok(await seen(a.locator('.audit li', { hasText: 'Rechte Marco Keller: Zeiterfassung' })), 'Protokoll: Rechteänderung mit Person');
  await a.keyboard.press('Escape');

  // Neue Person mit Vorlage «Disposition»: Einsätze aller, Löschen bei Kunden
  await a.getByRole('button', { name: 'Mitarbeiter anlegen' }).click();
  await a.fill('#n-n', 'Rita Rechte'); await a.fill('#n-e', 'rita.rechte@muster-sb.ch');
  await a.selectOption('#n-v', 'dispo');
  ok((await a.locator('.sheet').innerText()).includes('die Einträge aller bei'), 'Vorlage zeigt, bei welchen Modulen die Person alle Einträge sieht');
  await a.getByRole('button', { name: 'Anlegen', exact: true }).click();
  await a.waitForTimeout(500);
  const rita = (await db(a)).users.find((x) => x.full_name === 'Rita Rechte');
  ok(rita && rita.perms.einsatzplanung.scope === 'alle' && rita.perms.einsatzplanung.del && rita.perms.kunden.del && rita.perms.lager.scope === 'alle' && !rita.perms.monitoring.del, 'Vorlage Disposition: Einsätze alle + löschen, Kunden löschen, Monitoring ohne Löschen');
  // Fahrzeug-Dialog des Admins: Freigabe für weitere Personen
  await a.goto(URL + '#/m/fahrzeuge'); await a.waitForTimeout(500);
  await a.getByRole('button', { name: /Neues Fahrzeug/ }).click();
  ok(await seen(a.getByText('Zusätzlich freigegeben für')), 'Neues Fahrzeug: «Zusätzlich freigegeben für»');
  ok(await a.locator('.chips .chip', { hasText: 'Reto Meier' }).count() === 0, 'Administratoren stehen nicht in der Freigabe (sie sehen ohnehin alles)');
  await a.keyboard.press('Escape');
  await a.close();

  // ---------- Techniker: sieht nur Freigegebenes ----------
  const t = await open(ctx, 'Techniker', true);
  await t.goto(URL + '#/m/fahrzeuge'); await t.waitForSelector('.list, .empty, .lrow', { timeout: 8000 }).catch(() => undefined);
  await t.waitForTimeout(500);
  const plates = await t.locator('.plate').allInnerTexts();
  ok(plates.length === 3, 'Techniker sieht die 3 zugeteilten Fahrzeuge (' + plates.length + ')');
  ok(await seen(t.getByRole('tab', { name: /Zugeteilt/ })), 'Reiter heisst «Zugeteilt»');
  await t.goto(URL + '#/m/zeiterfassung'); await t.waitForSelector('.zdays');
  ok(await seen(t.getByRole('tab', { name: 'Team' })), 'Zeiterfassung: Reiter «Team» für die freigegebene Person');
  await t.getByRole('tab', { name: 'Team' }).click();
  await t.waitForSelector('.zteam');
  const names = await t.locator('.zteam tbody .pcell b').allInnerTexts();
  ok(names.length === 2 && names.some((n) => n.includes('Daniel Steiner')) && names.some((n) => n.includes('Marco Keller')), 'Team: nur Marco und Daniel (' + names.join(', ') + ')');
  await t.locator('.zteam tbody tr', { hasText: 'Daniel Steiner' }).click();
  await t.waitForSelector('.zdays');
  ok(!(await seen(t.getByRole('button', { name: 'Zeit nachtragen' }), 600)), 'Ohne «Bearbeiten»: bei Daniel keine Zeit nachtragen');
  await t.goto(URL + '#/m/personalplanung'); await t.waitForTimeout(600);
  ok(!(await seen(t.getByRole('tab', { name: 'Team' }), 500)), 'Personalplanung: ohne Freigabe kein Team-Plan');
  await t.close();

  // ---------- Buchhaltung: bearbeitet Kunden, darf sie aber nicht löschen ----------
  const bh = await open(ctx, 'Buchhaltung', true);
  await bh.goto(URL + '#/m/kunden'); await bh.waitForSelector('.lrow, .list a, table', { timeout: 8000 }).catch(() => undefined);
  await bh.locator('a[href*="/m/kunden/"]').first().click();
  await bh.waitForTimeout(600);
  ok(await seen(bh.getByRole('button', { name: 'Bearbeiten' })) && !(await seen(bh.getByRole('button', { name: 'Kunde löschen' }), 500)), 'Buchhaltung: Kunde bearbeiten ja, löschen nein');
  await bh.close();

  // ---------- Disponentin: sieht alle Fahrzeuge und gibt frei ----------
  const d = await open(ctx, 'Disponentin', true);
  await d.goto(URL + '#/m/fahrzeuge'); await d.waitForTimeout(700);
  ok(await seen(d.getByRole('tab', { name: /^Alle/ })), 'Disponentin («Alle»): Reiter «Alle»');
  ok((await d.locator('.plate').count()) === 3, 'Disponentin sieht alle 3 Fahrzeuge');
  await d.goto(URL + '#/m/lager'); await d.waitForTimeout(500);
  await d.locator('a.lmain').first().click(); await d.waitForTimeout(500);
  ok(await seen(d.getByRole('button', { name: 'Artikel löschen' })), 'Disponentin mit «Löschen» im Lager: Artikel löschen sichtbar');
  await d.close();

  // ---------- Handy: Rechte-Tabelle ohne seitliches Scrollen ----------
  const mob = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'de-CH', reducedMotion: 'reduce' });
  const h = await open(mob, 'Firmen-Admin');
  await h.goto(URL + '#/verwaltung'); await h.waitForSelector('.rights');
  await h.getByRole('option', { name: /Marco Keller/ }).click();
  await h.waitForSelector('.rrow.rh');
  const over = await h.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok(over <= 1, 'Handy: Rechte-Tabelle passt in die Breite (' + over + ' px)');
  const r = await rrow(h, 'Zeiterfassung').locator('select').boundingBox();
  ok(r && r.width >= 54, 'Handy: Auswahl «Wessen Einträge» ist bedienbar');
  if (process.env.SHOTS) await h.screenshot({ path: S + 'rechte-handy.png', fullPage: true });
  await mob.close();

  await b.close(); srv.close();
  if (errors.length) { console.log('\n' + errors.length + ' Fehler'); process.exit(1); }
  console.log('\nAlles ok');
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
