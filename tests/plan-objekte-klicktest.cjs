// Klicktest: Fahrzeuge und Maschinen im Monitoringplan (0035_plan_objekte.sql). Menü «Hinzufügen» mit den Gruppen Artikel,
// Fahrzeuge und Maschinen; Fahrzeug setzen (FZ001, Name aus der Fahrzeugverwaltung, Angaben im Seitenfeld, OK/Defekt ohne Befall),
// jedes Fahrzeug nur einmal pro Plan; Maschine setzen (MA001); Umbenennen in der Fahrzeugverwaltung führt die Beschriftung nach;
// gelöschtes Fahrzeug: der Punkt bleibt mit seinem Namen; Legende, Liste und PDF nennen Fahrzeug und Maschine; feinere Pins;
// Handy: das Menü passt auf den Bildschirm.
// Start: npm run build:demo && node tests/plan-objekte-klicktest.cjs   (Screenshots: SHOTS=<ordner>)
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4979);
const URL = 'http://localhost:4979/index.html';
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
const KEY = 'trick2-demo-v31';
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const watch = (p) => { p.on('console', (m) => { if (m.type() === 'error' && !/fonts\.g/.test(m.text())) errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const db = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const text = async (loc) => (await loc.innerText()).replace(/\s+/g, ' ').trim();
const lbl = (p, t) => p.locator('.canvas g.lbl', { hasText: t });
const toast = (p, want) => seen(p.locator('.toast.on', { hasText: want }));
let PLAN = '';
const itemsOf = async (p) => (await db(p)).data.plan_items.filter((i) => i.plan_id === PLAN);

async function login(p, label) {
  await p.goto(URL); await p.evaluate(() => localStorage.clear()); await p.reload();
  await p.getByRole('button', { name: new RegExp('^' + label) }).click();
  await p.waitForSelector('.tiles');
}
async function openPlan(p) {
  await p.goto(URL + '#/m/monitoring');
  await p.locator('a.plan', { hasText: 'Bäckerei Frischknecht' }).click();
  await p.waitForSelector('.canvas svg image');
  await p.waitForTimeout(400);
}
/** Im Menü «Hinzufügen» wählen */
/** Eintrag im Menü «Hinzufügen» mit genau diesem Namen */
const opt = (p, name) => p.locator('.addmenu [role=option]').filter({ has: p.locator('.addtx b', { hasText: new RegExp('^' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$') }) });
const pick = async (p, name) => { await p.locator('#mon-add').click(); await opt(p, name).click(); };
async function clickPlan(p, fx, fy) {
  const b = await p.locator('.canvas svg image').boundingBox();
  await p.mouse.click(b.x + b.width * fx, b.y + b.height * fy);
  await p.waitForTimeout(400);
}
async function pdfText(buf) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const fonts = path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'standard_fonts') + '/';
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), standardFontDataUrl: fonts }).promise;
  let out = '';
  for (let i = 1; i <= doc.numPages; i++) out += (await (await doc.getPage(i)).getTextContent()).items.map((x) => x.str).join(' ') + '\n';
  return out;
}

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, locale: 'de-CH', reducedMotion: 'reduce' });
  const p = await ctx.newPage(); watch(p);
  await login(p, 'Firmen-Admin');
  await openPlan(p);
  PLAN = p.url().split('/').pop();
  const d0 = await db(p);
  const veh = d0.data.vehicles.find((v) => v.plate === 'ZH 555 101');
  const mach = d0.data.machines.find((m) => m.name === 'Kaltvernebler');
  ok(!!veh && !!mach, 'Demo: Fahrzeug ZH 555 101 und Maschine Kaltvernebler vorhanden');

  // ---------- 1. Menü «Hinzufügen» ----------
  ok(await p.locator('.etools .tool', { hasText: 'Köderbox klein' }).count() === 0, 'Werkzeugleiste: keine lange Reihe von Artikel-Knöpfen mehr');
  await p.locator('#mon-add').click();
  const menu = p.locator('.addmenu');
  ok(await seen(menu), 'Menü «Hinzufügen» öffnet sich');
  const heads = (await menu.locator('.addh').allTextContents()).map((t) => t.trim());
  ok(JSON.stringify(heads) === '["Artikel","Fahrzeuge","Maschinen"]', 'Gruppen: Artikel, Fahrzeuge, Maschinen (' + heads.join(', ') + ')');
  const vOpt = opt(p, 'ZH 555 101');
  ok((await text(vOpt)).includes('VW Crafter Kastenwagen'), 'Fahrzeug mit Marke und Modell im Menü');
  ok(await opt(p, 'Kaltvernebler').count() === 1, 'Maschine «Kaltvernebler» im Menü');
  ok(await opt(p, 'Köderbox klein').count() === 1, 'Eigene Artikel weiterhin im Menü');
  ok(await seen(menu.locator('.addq input')), 'Suchfeld bei vielen Einträgen');
  await menu.locator('.addq input').fill('kangoo');
  ok(await menu.locator('[role=option]').count() === 1 && (await text(menu.locator('[role=option]'))).includes('ZH 555 102'), 'Suche «kangoo» findet nur den Renault Kangoo');
  await menu.locator('.addq input').fill('');
  const mb = await menu.boundingBox();
  ok(mb.x >= 0 && mb.x + mb.width <= 1440 && mb.y + mb.height <= 900, 'Menü liegt ganz im Bildschirm');
  await p.screenshot({ path: S + 'po-1-menue.png' });
  await p.keyboard.press('Escape');
  ok(!(await seen(menu, 600)), 'Escape schliesst das Menü');

  // ---------- 2. Fahrzeug setzen ----------
  const n0 = (await itemsOf(p)).length;
  await pick(p, 'ZH 555 101');
  ok((await text(p.locator('#mon-add'))).includes('ZH 555 101'), 'Knopf zeigt das gewählte Fahrzeug');
  await clickPlan(p, 0.62, 0.3);
  ok(await seen(lbl(p, 'ZH 555 101 · VW Crafter Kastenwagen (FZ001)')), 'Fahrzeug im Plan: «ZH 555 101 · VW Crafter Kastenwagen (FZ001)»');
  let it = (await itemsOf(p)).find((i) => i.code === 'FZ001');
  ok(!!it && it.article === '_fz' && it.vehicle_id === veh.id && it.ref_name === 'ZH 555 101 · VW Crafter Kastenwagen', 'Gespeichert mit Fahrzeug und Namen');
  ok(await seen(p.locator('#asset-info')) && /Fahrer\/in.*Kilometerstand/.test(await text(p.locator('#asset-info'))), 'Seitenfeld: Fahrer/in und Kilometerstand aus der Fahrzeugverwaltung');
  ok((await p.locator('#asset-info a', { hasText: 'In der Fahrzeugverwaltung öffnen' }).getAttribute('href')).endsWith('/m/fahrzeuge/' + veh.id), 'Link «In der Fahrzeugverwaltung öffnen»');
  const stb = (await p.locator('.epanel .stbtns .stb').allInnerTexts()).map((t) => t.trim());
  ok(JSON.stringify(stb) === '["OK","Defekt"]', 'Kontrolle beim Fahrzeug: OK oder Defekt, kein Befall (' + stb.join(', ') + ')');
  ok(await p.locator('.canvas').getAttribute('data-tool') === 'select', 'Danach wieder «Auswählen»');
  await clickPlan(p, 0.2, 0.8);
  ok((await itemsOf(p)).length === n0 + 1, 'Ein weiterer Klick setzt kein zweites Fahrzeug');
  await p.screenshot({ path: S + 'po-2-fahrzeug.png' });
  // nur einmal pro Plan
  await p.locator('#mon-add').click();
  const vOff = opt(p, 'ZH 555 101');
  ok(await vOff.getAttribute('aria-disabled') === 'true' && (await text(vOff)).includes('Schon in diesem Plan'), 'Im Menü: «Schon in diesem Plan», nicht wählbar');
  await vOff.click({ force: true });
  ok(await seen(menu, 500), 'Klick darauf wählt nichts aus');
  await p.keyboard.press('Escape');

  // ---------- 3. Maschine setzen ----------
  await pick(p, 'Kaltvernebler');
  await clickPlan(p, 0.7, 0.62);
  ok(await seen(lbl(p, 'Kaltvernebler (MA001)')), 'Maschine im Plan: «Kaltvernebler (MA001)»');
  it = (await itemsOf(p)).find((i) => i.code === 'MA001');
  ok(!!it && it.article === '_ma' && it.machine_id === mach.id && it.ref_name === 'Kaltvernebler', 'Gespeichert mit Maschine und Namen');
  ok(/Seriennummer.*KV-2291-A/.test(await text(p.locator('#asset-info'))), 'Seitenfeld: Seriennummer der Maschine');
  await p.locator('.epanel .stb', { hasText: 'Defekt' }).click();
  await p.waitForTimeout(400);
  it = (await itemsOf(p)).find((i) => i.code === 'MA001');
  ok(it.status === 'defekt' && !!it.checked_at, 'Maschine als defekt kontrolliert');

  // ---------- 4. Feinere Pins, Legende, Liste ----------
  await p.getByRole('button', { name: 'Ganzen Plan zeigen' }).click(); await p.waitForTimeout(300);
  // sichtbares Symbol jedes Punkts (nach dem Schatten): Grösse am Bildschirm
  const size = await p.evaluate(() => [...document.querySelectorAll('.canvas g.mk')].map((g) => {
    const shadow = [...g.children].find((c) => (c.getAttribute('fill') || '').startsWith('rgba(18, 41, 74'));
    const r = shadow?.nextElementSibling?.getBoundingClientRect();
    return r ? Math.max(r.width, r.height) : 0;
  }));
  const maxPin = Math.max(...size);
  ok(size.length >= 10 && Math.min(...size) > 6 && maxPin <= 20, `Pins fein: höchstens ${Math.round(maxPin)} px gross im ganzen Plan`);
  await p.locator('.epanel').getByRole('button', { name: 'Fertig' }).click(); await p.waitForTimeout(200);
  const leg = await text(p.locator('.legend'));
  ok(leg.includes('Fahrzeuge') && leg.includes('Maschinen'), 'Legende: Fahrzeuge und Maschinen');
  const tbl = p.locator('.itemtable');
  ok((await text(tbl.locator('summary'))).includes('Alles im Plan als Liste'), 'Liste heisst «Alles im Plan als Liste»');
  await tbl.locator('summary').click();
  ok((await text(tbl.locator('tr', { hasText: 'FZ001' }))).includes('ZH 555 101 · VW Crafter Kastenwagen'), 'Liste: Fahrzeug mit Namen');
  await p.screenshot({ path: S + 'po-3-ganzer-plan.png' });

  // ---------- 5. PDF ----------
  await p.locator('.top').getByRole('button', { name: 'PDF' }).click();
  await p.waitForSelector('.modal', { hasText: 'Plan als PDF' });
  await p.getByRole('button', { name: 'PDF erstellen' }).click();
  ok(await seen(p.locator('.modal', { hasText: 'Das PDF ist bereit' }), 30000), 'PDF erstellt');
  const href = await p.locator('.modal a[download]').getAttribute('href');
  const b64 = await p.evaluate(async (u) => { const buf = await (await fetch(u)).arrayBuffer(); let s = ''; new Uint8Array(buf).forEach((c) => { s += String.fromCharCode(c); }); return btoa(s); }, href);
  const buf = Buffer.from(b64, 'base64');
  fs.writeFileSync(S + 'po-plan.pdf', buf);
  const pdf = await pdfText(buf);
  for (const t of ['ZH 555 101 · VW Crafter Kastenwagen (FZ001)', 'Kaltvernebler (MA001)', 'Fahrzeuge (1)', 'Maschinen (1)', 'Objekt']) ok(pdf.includes(t), `PDF enthält «${t}»`);
  await p.locator('.modal footer').getByRole('button', { name: 'Schliessen' }).click();

  // ---------- 6. Umbenennen in der Fahrzeugverwaltung ----------
  await p.goto(URL + '#/m/fahrzeuge/' + veh.id); await p.waitForSelector('.content');
  await p.getByRole('button', { name: 'Bearbeiten' }).click();
  await p.fill('#v-t', 'Crafter 4x4');
  await p.getByRole('button', { name: 'Speichern' }).click();
  await p.waitForTimeout(500);
  it = (await itemsOf(p)).find((i) => i.code === 'FZ001');
  ok(it.ref_name === 'ZH 555 101 · VW Crafter 4x4', 'Umbenannt: Name im Plan nachgeführt (' + it.ref_name + ')');
  await openPlan(p);
  ok(await seen(lbl(p, 'ZH 555 101 · VW Crafter 4x4 (FZ001)')), 'Plan zeigt den neuen Namen');

  // ---------- 7. Fahrzeug gelöscht: Punkt bleibt ----------
  await p.goto(URL + '#/m/fahrzeuge/' + veh.id); await p.waitForSelector('.content');
  await p.getByRole('button', { name: 'Fahrzeug löschen' }).click();
  await p.getByRole('dialog', { name: 'Bitte bestätigen' }).locator('.btn.danger').click();
  ok(await toast(p, 'Fahrzeug gelöscht'), 'Fahrzeug gelöscht');
  it = (await itemsOf(p)).find((i) => i.code === 'FZ001');
  ok(!!it && it.vehicle_id === null && it.ref_name === 'ZH 555 101 · VW Crafter 4x4', 'Punkt bleibt mit Namen, ohne Verknüpfung');
  await openPlan(p);
  ok(await seen(lbl(p, 'ZH 555 101 · VW Crafter 4x4 (FZ001)')), 'Plan zeigt das gelöschte Fahrzeug weiter mit Namen');
  if (!(await p.locator('.itemtable').getAttribute('open') !== null)) await p.locator('.itemtable summary').click();
  await p.locator('.itemtable tr', { hasText: 'FZ001' }).click();
  ok(await seen(p.locator('#asset-gone', { hasText: 'nicht mehr in der Fahrzeugverwaltung' })), 'Seitenfeld: «nicht mehr in der Fahrzeugverwaltung»');
  await p.screenshot({ path: S + 'po-4-geloescht.png' });

  // ---------- 8. Handy ----------
  const m = await (await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'de-CH', reducedMotion: 'reduce' })).newPage(); watch(m);
  await login(m, 'Firmen-Admin');
  await openPlan(m);
  ok(await m.locator('#mon-add').isVisible() && (await text(m.locator('#mon-add'))).includes('Hinzufügen'), 'Handy: Knopf «Hinzufügen» mit Text sichtbar');
  await m.locator('#mon-add').tap();
  const mm = await m.locator('.addmenu').boundingBox();
  ok(mm && mm.x >= 0 && mm.x + mm.width <= 390 && mm.y + mm.height <= 844, 'Handy: Menü passt auf den Bildschirm');
  const over = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok(over <= 1, `Handy: kein seitliches Scrollen (${over})`);
  await m.screenshot({ path: S + 'po-5-handy-menue.png' });
  await opt(m, 'Kaltvernebler').tap();
  ok((await text(m.locator('#mon-add'))).includes('Kaltvernebler'), 'Handy: gewählte Maschine im Knopf');

  console.log(errors.length ? '\nFEHLER:\n' + errors.join('\n') : '\nAlle Klicks ok');
  await b.close(); srv.close();
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
