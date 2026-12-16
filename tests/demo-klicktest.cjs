const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4999);
const S = require('os').tmpdir() + '/trick2-';
const errors = [];
const ok = (c, m) => { if (!c) { errors.push('FAIL: ' + m); console.log('FAIL', m); } else console.log('ok  ', m); };
async function login(p, label) {
  await p.goto('http://localhost:4999/index.html');
  await p.evaluate(() => { try { localStorage.clear(); } catch {} });
  await p.reload();
  await p.getByRole('button', { name: new RegExp('^' + label) }).click();
  await p.waitForSelector('.top h1');
}
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push('console ' + m.type() + ': ' + m.text()); });
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));

  await p.goto('http://localhost:4999/index.html');
  await p.waitForSelector('.login');
  await p.screenshot({ path: S + 'd1-login.png' });

  // Firmen-Admin
  await login(p, 'Firmen-Admin');
  const tiles = await p.locator('.tiles .tile').count();
  ok(tiles === 25, 'Admin sieht 23 Module + Verwaltung + Einstellungen (' + tiles + ')');
  await p.screenshot({ path: S + 'd2-admin-home.png' });
  await p.locator('a.tile.admin[href$="verwaltung"]').click();
  await p.waitForSelector('.rights');
  ok((await p.locator('.licm').innerText()).includes('8 von 10'), 'Lizenzanzeige 8 von 10');
  await p.locator('.emp', { hasText: 'Marco Keller' }).click();
  await p.screenshot({ path: S + 'd3-team.png' });
  const before = await p.locator('.ptile').count();
  await p.getByRole('switch', { name: 'Kunden: Zugriff' }).click();
  await p.waitForTimeout(300);
  ok(await p.locator('.ptile').count() === before + 1, 'Vorschau zeigt neue Kachel nach Freigabe');
  // Mitarbeiter anlegen
  await p.getByRole('button', { name: 'Mitarbeiter anlegen' }).click();
  await p.fill('#n-n', 'Test Person'); await p.fill('#n-e', 'test.person@muster-sb.ch');
  await p.getByRole('button', { name: 'Anlegen', exact: true }).click();
  await p.waitForSelector('.toast.on');
  await p.waitForTimeout(300);
  ok((await p.locator('.licm').innerText()).includes('9 von 10'), 'Nach Anlegen 9 von 10');
  await p.getByRole('button', { name: 'Mitarbeiter anlegen' }).click();
  await p.fill('#n-n', 'Zweite Person'); await p.fill('#n-e', 'zwei@muster-sb.ch');
  await p.getByRole('button', { name: 'Anlegen', exact: true }).click();
  await p.waitForTimeout(500);
  await p.getByRole('button', { name: 'Mitarbeiter anlegen' }).click();
  ok(await p.getByText('Alle Lizenzen vergeben').isVisible(), 'Bei 10 von 10 kommt Hinweis «Alle Lizenzen vergeben»');
  await p.screenshot({ path: S + 'd4-nolicense.png' });
  await p.keyboard.press('Escape');
  await p.getByRole('button', { name: 'Protokoll' }).click();
  await p.waitForSelector('.audit li');
  ok((await p.locator('.audit').innerText()).includes('Zweite Person'), 'Protokoll enthält Anlage');
  await p.keyboard.press('Escape');

  // Techniker: nur eigene Module, keine Verwaltung (Demo-Daten bleiben vom Admin-Lauf? login() setzt zurück)
  await login(p, 'Techniker');
  const t2 = await p.locator('.tiles .tile').count();
  ok(t2 === 17, 'Techniker sieht 17 Kacheln (mit Spesen, Biozid-Nachweis, Kontrollrundgängen, Mängelmeldungen, Wachbuch, Schlüssel, Zählerständen, Objektbuch und Qualitätskontrolle) (' + t2 + ')');
  ok(await p.locator('.tile.admin').count() === 0, 'Techniker hat keine Verwaltungskachel');
  await p.goto('http://localhost:4999/index.html#/verwaltung'); await p.waitForTimeout(300);
  ok(!(await p.locator('.top h1').innerText()).includes('Rechte'), '/verwaltung für Techniker gesperrt');
  await p.goto('http://localhost:4999/index.html#/m/buchhaltung'); await p.waitForTimeout(300);
  ok(await p.getByText('Kein Zugriff').isVisible(), 'Buchhaltung: Kein Zugriff');
  await p.goto('http://localhost:4999/index.html#/m/monitoring'); await p.waitForSelector('.plans .plan');
  ok(await p.getByRole('button', { name: /Plan hochladen/ }).isVisible(), 'Monitoring: darf bearbeiten (Plan hochladen sichtbar)');
  await p.screenshot({ path: S + 'd5-module.png' });

  // Superadmin
  await login(p, 'Superadmin');
  await p.waitForSelector('.kpi'); ok((await p.locator('.top h1').innerText()) === 'Übersicht' && await p.locator('.kpi').count() === 4, 'Superadmin-Übersicht mit 4 KPI');
  await p.screenshot({ path: S + 'd6-super.png', fullPage: true });
  await p.locator('tr', { hasText: 'Muster Schädlingsbekämpfung' }).getByRole('link', { name: 'Einsehen' }).click();
  await p.waitForSelector('.cogrid');
  await p.getByRole('switch', { name: 'Buchhaltung' }).click();
  await p.waitForTimeout(500);
  await p.screenshot({ path: S + 'd7-company.png', fullPage: true });
  // Firma sperren -> Login blockiert
  await p.goto('http://localhost:4999/index.html#/superadmin'); await p.waitForSelector('.kpi');
  await p.locator('tr', { hasText: 'Muster Schädlingsbekämpfung' }).getByRole('button', { name: 'Sperren' }).click();
  await p.waitForTimeout(400);
  ok(await p.locator('tr', { hasText: 'Muster Schädlingsbekämpfung' }).getByText('Gesperrt').isVisible(), 'Firma gesperrt');
  // Abmelden, als Admin dieser Firma anmelden (ohne Reset)
  await p.locator('.avbtn').click(); await p.getByRole('button', { name: 'Abmelden' }).last().click();
  await p.getByRole('button', { name: /^Firmen-Admin/ }).click(); await p.waitForTimeout(500);
  ok(await p.locator('.blocked').isVisible(), 'Gesperrte Firma sieht Sperrhinweis');
  await p.screenshot({ path: S + 'd8-blocked.png' });
  // Neue Firma
  await login(p, 'Superadmin');
  await p.getByRole('button', { name: /Unternehmen/ }).click();
  await p.fill('#c-n', 'Neue Firma AG'); await p.fill('#c-an', 'Petra Neu'); await p.fill('#c-ae', 'petra@neu.ch');
  await p.getByRole('radio', { name: /Handwerk/ }).check();
  await p.getByRole('button', { name: 'Anlegen', exact: true }).click(); await p.waitForTimeout(600);
  ok(await p.locator('tr', { hasText: 'Neue Firma AG' }).count() === 1, 'Neue Firma angelegt');
  await p.goto('http://localhost:4999/index.html#/superadmin/benutzer'); await p.waitForSelector('.t');
  await p.goto('http://localhost:4999/index.html#/superadmin/protokoll'); await p.waitForSelector('.audit');

  // Handy
  const m = await b.newContext({ ...devices['iPhone 13'] });
  const mp = await m.newPage();
  mp.on('pageerror', (e) => errors.push('mobile pageerror: ' + e.message));
  await mp.goto('http://localhost:4999/index.html'); await mp.waitForSelector('.login');
  await mp.screenshot({ path: S + 'm1-login.png' });
  await mp.getByRole('button', { name: /^Techniker/ }).click(); await mp.waitForSelector('.tiles');
  await mp.screenshot({ path: S + 'm2-home.png' });
  await mp.locator('.avbtn').click(); await mp.getByRole('button', { name: 'Abmelden' }).click();
  await mp.getByRole('button', { name: /^Firmen-Admin/ }).click(); await mp.waitForSelector('.tiles');
  await mp.locator('a.tile.admin[href$="verwaltung"]').click(); await mp.waitForSelector('.rights');
  await mp.screenshot({ path: S + 'm3-team.png', fullPage: true });
  await mp.getByRole('button', { name: 'Mitarbeiter anlegen' }).click();
  await mp.screenshot({ path: S + 'm4-dialog.png' });
  await mp.keyboard.press('Escape');
  await mp.locator('.avbtn').click(); await mp.getByRole('button', { name: 'Abmelden' }).click();
  await mp.getByRole('button', { name: /^Superadmin/ }).click(); await mp.waitForSelector('.kpi');
  await mp.screenshot({ path: S + 'm5-super.png', fullPage: true });
  const ow = await mp.evaluate(() => document.documentElement.scrollWidth > screen.width);
  ok(!ow, 'Kein horizontales Überlaufen auf dem Handy');

  console.log('\nERRORS:\n' + (errors.join('\n') || 'keine'));
  await b.close(); srv.close();
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
