// Klicktest: Modul «Kontrollrundgänge» (0036_rundgaenge.sql). Admin: Rundgänge und «Laufen gerade», Protokolle mit Kennzahlen,
// Filter, Suche, Detail und PDF, Kontrollpunkt anlegen (Code, Etiketten-PDF, neuer Code), Rundgang mit fester Reihenfolge anlegen,
// starten und durchführen (Code eintippen, falsche Reihenfolge, schon erfasst, unbekannter Code, manuell mit Begründung, Mangel),
// abschliessen, QR-Link mit der Handykamera (#/k/CODE) startet den passenden Rundgang und erfasst den Punkt, abbrechen mit Grund,
// Protokoll löschen. Techniker: nur eigene Protokolle, keine Verwaltung, nichts löschen. Disponentin: laufenden Rundgang mit der
// Kamera fertig scannen (Testbild mit QR-Code, jsQR). Lernende ohne Modul: keine Kachel, kein Zugriff. Handy ohne seitliches Scrollen.
// Start: npm run build:demo && node tests/rundgaenge-klicktest.cjs   (Bildschirmfotos: SHOTS=<ordner>)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), { execFileSync } = require('child_process');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };
const srv = http.createServer((q, s) => {
  let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s);
}).listen(4980);
const URL = 'http://localhost:4980/index.html';
const S = (process.env.SHOTS || os.tmpdir()) + '/';
const KEY = 'trick2-demo-v31';
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const watch = (p) => { p.on('console', (m) => { if (m.type() === 'error' && !/Requested device not found|Permission denied/.test(m.text())) errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const toast = (p, want) => seen(p.locator('.toast.on', { hasText: want }));
const db = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
async function login(p, label, reset = true) {
  await p.goto(URL); if (reset) { await p.evaluate(() => localStorage.clear()); await p.reload(); }
  await p.getByRole('button', { name: new RegExp('^' + label) }).click(); await p.waitForSelector('.tiles');
}
async function logout(p) {
  await p.getByRole('button', { name: 'Benutzermenü' }).click();
  await p.locator('.menu').getByRole('button', { name: 'Abmelden' }).click(); await p.waitForSelector('text=Demo-Zugänge');
}
const kpi = (p, l) => p.locator('.kpi', { hasText: l }).locator('b').innerText();
const dlg = (p, name) => p.getByRole('dialog', { name, exact: true });
const rows = (p, name) => p.locator(`table[aria-label="${name}"] tbody tr`);
const tab = (p, name) => p.getByRole('tab', { name, exact: true });
// Geöffnete Datei abfangen: window.open liefert ein Fenster, dessen Adresse wir lesen
async function opened(p, click) {
  await p.evaluate(() => { window.__w = { location: { href: '' }, close() {} }; window.open = () => window.__w; });
  await click();
  await p.waitForFunction(() => window.__w.location.href.startsWith('blob:'), null, { timeout: 10000 }).catch(() => {});
  return p.evaluate(async () => { const u = window.__w.location.href; if (!u) return null; const t = await (await fetch(u)).text(); return { head: t.slice(0, 5), size: t.length }; });
}
/** Code eintippen im offenen Scanner; liefert die Fehlermeldung oder null */
async function typeCode(p, code) {
  const sc = p.getByRole('dialog').filter({ has: p.locator('#scan-code') });
  await sc.locator('#scan-code').fill(code); await sc.getByRole('button', { name: 'Erfassen' }).click();
  const r = await Promise.race([
    sc.locator('.scancode .err').waitFor({ timeout: 6000 }).then(() => 'err'),
    sc.waitFor({ state: 'detached', timeout: 6000 }).then(() => 'done')
  ]).catch(() => 'timeout');
  return r === 'err' ? sc.locator('.scancode .err').innerText() : r === 'done' ? null : 'timeout';
}
const cpByName = (d, n) => d.data.checkpoints.find((c) => c.name === n);
const codeOf = (d, n) => d.data.checkpoint_codes.find((c) => c.checkpoint_id === cpByName(d, n).id).code;

/** Testbild für die Kamera: QR-Code mit der Adresse eines Kontrollpunkts als Y4M-Video (ffmpeg). null ohne ffmpeg. */
function cameraFile(text) {
  try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); } catch { return null; }
  const qrcode = require('qrcode-generator');
  const qr = qrcode(0, 'Q'); qr.addData(text, 'Byte'); qr.make();
  const n = qr.getModuleCount(), cell = 8, W = 640, H = 480, size = (n + 8) * cell, x0 = (W - size) / 2, y0 = (H - size) / 2;
  const px = Buffer.alloc(W * H, 255);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c))
    for (let dy = 0; dy < cell; dy++) px.fill(0, (y0 + (r + 4) * cell + dy) * W + x0 + (c + 4) * cell, (y0 + (r + 4) * cell + dy) * W + x0 + (c + 5) * cell);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rg-cam-'));
  fs.writeFileSync(path.join(dir, 'qr.pgm'), Buffer.concat([Buffer.from(`P5\n${W} ${H}\n255\n`), px]));
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-loop', '1', '-i', path.join(dir, 'qr.pgm'), '-t', '3', '-r', '10', '-pix_fmt', 'yuv420p', path.join(dir, 'qr.y4m')]);
  return path.join(dir, 'qr.y4m');
}

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1360, height: 900 }, reducedMotion: 'reduce', locale: 'de-CH', timezoneId: 'Europe/Zurich' });
  const p = await ctx.newPage(); watch(p);

  // ---------- Admin: Übersicht ----------
  await login(p, 'Firmen-Admin');
  ok(await seen(p.locator('.tile', { hasText: 'Kontrollrundgänge' })), 'Kachel «Kontrollrundgänge»');
  await p.locator('.tile', { hasText: 'Kontrollrundgänge' }).click();

  // ---------- Objekt zuerst wählen ----------
  const pick = p.locator('.objpick');
  ok(await seen(pick.getByRole('heading', { name: 'Wo machen Sie den Rundgang?' })), 'Zuerst die Frage nach dem Objekt');
  ok(await p.locator('.rgcards').count() === 0, 'Vor der Wahl keine Rundgänge');
  const objs = pick.locator('.objsec').last().locator('.objlist > li > .objbtn');
  ok(await objs.count() === 2 && await objs.filter({ hasText: 'Hotel Seeblick AG' }).count() === 1 && await objs.filter({ hasText: 'Logistikzentrum Nord AG' }).count() === 1, 'Zur Wahl: die 2 Objekte mit Rundgängen');
  ok(await seen(pick.getByRole('button', { name: 'Hauptgebäude', exact: true })), 'Einsatzorte des Hotels einzeln wählbar');
  await p.screenshot({ path: S + 'rg-objekt-wahl.png' });
  await objs.filter({ hasText: 'Hotel Seeblick AG' }).click();
  ok(await seen(p.locator('.objbar', { hasText: 'Hotel Seeblick AG' })), 'Leiste zeigt das gewählte Objekt');
  await p.waitForSelector('.rgcards');
  ok(await p.locator('.rgcard').count() === 1 && await p.locator('.rgcard', { hasText: 'Kontrollgang Hotel Seeblick' }).count() === 1, 'Nur der Rundgang dieses Objekts');
  ok(await seen(p.locator('.rglive', { hasText: 'Sandra Meier' })), 'Laufender Rundgang am Hotel sichtbar');
  await tab(p, 'Protokolle').click();
  await p.waitForSelector('table[aria-label="Protokolle"]');
  ok(await rows(p, 'Protokolle').count() === 2 && await rows(p, 'Protokolle').filter({ hasNotText: 'Hotel Seeblick' }).count() === 0, 'Protokolle: nur die 2 des Hotels');
  const saved = await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('trick2-objekt-')).map((k) => JSON.parse(localStorage.getItem(k))));
  ok(saved.length === 1 && !!saved[0].c && saved[0].s === '' && saved[0].job === null, 'Wahl im Browser gespeichert (pro Person)');
  await p.reload();
  ok(await seen(p.locator('.objbar', { hasText: 'Hotel Seeblick AG' })) && await seen(p.locator('table[aria-label="Protokolle"]')), 'Nach neu laden gilt die Wahl weiter');
  await p.locator('.objbar').getByRole('button', { name: 'Objekt wechseln' }).click();
  ok(await seen(pick), '«Objekt wechseln» zeigt wieder die Auswahl (auch unter Protokolle)');
  await pick.getByRole('button', { name: 'Hauptgebäude', exact: true }).click();
  ok(await seen(p.locator('.objbar', { hasText: 'Hotel Seeblick AG · Hauptgebäude' })), 'Einsatzort gewählt: «Hotel Seeblick AG · Hauptgebäude»');
  await p.locator('.objbar').getByRole('button', { name: 'Objekt wechseln' }).click();
  await pick.getByRole('button', { name: 'Alle Objekte anzeigen' }).click();
  ok(await seen(p.locator('.objbar', { hasText: 'Alle Objekte' })), 'Einsatzleitung: «Alle Objekte»');
  await tab(p, 'Rundgang').click();
  await p.waitForSelector('.rgcards');
  ok(await p.locator('.rgcard').count() === 2, 'Zwei Rundgänge zum Starten');
  ok(await seen(p.locator('.rgcard', { hasText: 'Nachtrunde Logistikzentrum' }).getByText('Feste Reihenfolge')), 'Nachtrunde: feste Reihenfolge, Hinweis und Sollzeit');
  ok(await seen(p.locator('.rglive', { hasText: 'Sandra Meier' }).getByText(/2 von 3/)), '«Laufen gerade»: Rundgang von Sandra Meier mit 2 von 3');
  for (const t of ['Rundgang', 'Protokolle', 'Kontrollpunkte', 'Rundgänge']) ok(await tab(p, t).count() === 1, `Reiter «${t}»`);
  await p.screenshot({ path: S + 'rg-start.png' });

  // ---------- Protokolle ----------
  await tab(p, 'Protokolle').click();
  await p.waitForSelector('table[aria-label="Protokolle"]');
  ok(await rows(p, 'Protokolle').count() === 6, '6 Protokolle in den letzten 30 Tagen');
  ok(await kpi(p, 'Rundgänge') === '6' && await kpi(p, 'Vollständig') === '4' && await kpi(p, 'Mängel') === '1' && await kpi(p, 'Manuell bestätigt') === '1', 'Kennzahlen: 6 Rundgänge, 4 vollständig, 1 Mangel, 1 manuell');
  ok(await seen(rows(p, 'Protokolle').filter({ hasText: 'Reto Meier' }).getByText('4 nicht erfasst')), 'Abgebrochener Rundgang: 4 Punkte nicht erfasst');
  ok(await seen(rows(p, 'Protokolle').filter({ hasText: 'Mangel' }).getByText('über Sollzeit')), 'Rundgang über der Sollzeit markiert');
  await p.locator('#rg-route').selectOption({ label: 'Kontrollgang Hotel Seeblick' });
  ok(await rows(p, 'Protokolle').count() === 2, 'Filter Rundgang: 2 Protokolle Hotel');
  await p.locator('#rg-route').selectOption('');
  await p.locator('#rg-q').fill('keller');
  ok(await rows(p, 'Protokolle').count() === 3, 'Suche «keller»: 3 Rundgänge von Marco Keller');
  await p.locator('#rg-q').fill('');
  const all = await opened(p, () => p.getByRole('button', { name: 'PDF (alle angezeigten)' }).click());
  ok(all && all.head === '%PDF-' && all.size > 3000, 'PDF aller angezeigten Protokolle');
  await p.screenshot({ path: S + 'rg-protokolle.png' });
  await rows(p, 'Protokolle').filter({ hasText: '1 Mangel' }).getByRole('button', { name: 'Nachtrunde Logistikzentrum', exact: true }).click();
  const det = dlg(p, 'Nachtrunde Logistikzentrum');
  ok(await seen(det.getByText('Rolltor Halle B war nicht verriegelt')), 'Detail: Mangel mit Beschreibung');
  ok(await seen(det.getByText('Etikett beschädigt, Türe von Hand geprüft')), 'Detail: Begründung der manuellen Bestätigung');
  ok(await det.locator('tbody tr').count() === 6 && await det.getByRole('button', { name: 'Foto ansehen' }).count() === 1, 'Detail: 6 Punkte, ein Foto');
  const one = await opened(p, () => det.getByRole('button', { name: 'PDF' }).click());
  ok(one && one.head === '%PDF-' && one.size > 3000, 'PDF eines Protokolls (mit Foto)');
  await p.screenshot({ path: S + 'rg-detail.png' });
  await det.getByRole('button', { name: 'Schliessen', exact: true }).click();

  // ---------- Kontrollpunkt anlegen ----------
  await tab(p, 'Kontrollpunkte').click();
  await p.waitForSelector('table[aria-label="Kontrollpunkte"]');
  ok(await rows(p, 'Kontrollpunkte').count() === 9, '9 Kontrollpunkte');
  ok(/LZNHB-L4567/.test(await rows(p, 'Kontrollpunkte').filter({ hasText: 'Halle B' }).innerText()), 'Code auf dem Etikett sichtbar (LZNHB-L4567)');
  await p.getByRole('button', { name: 'Neuer Kontrollpunkt' }).first().click();
  let d = dlg(p, 'Neuer Kontrollpunkt');
  await d.getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(d.getByText('Bitte den Namen des Kontrollpunkts angeben')), 'Ohne Namen: Hinweis');
  await d.locator('#cp-name').fill('Claude-Test Eingang Süd');
  await d.locator('#cp-place').fill('Haupteingang, rechts');
  await d.locator('#cp-cust').selectOption({ label: 'Logistikzentrum Nord AG' });
  await d.locator('#cp-task').fill('Türe verschlossen');
  await d.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Kontrollpunkt «Claude-Test Eingang Süd» angelegt'), 'Kontrollpunkt angelegt');
  let data = await db(p);
  const newCode = codeOf(data, 'Claude-Test Eingang Süd');
  ok(/^[A-HJ-NP-Z2-9]{10}$/.test(newCode), 'Datenbank erstellt einen Code mit 10 Zeichen ohne I, O, 0, 1 (' + newCode + ')');
  const row = rows(p, 'Kontrollpunkte').filter({ hasText: 'Claude-Test Eingang Süd' });
  ok(await seen(row.getByText(newCode.slice(0, 5) + '-' + newCode.slice(5))), 'Code in der Liste als ABCDE-FGHIJ');
  const lab = await opened(p, () => row.getByRole('button', { name: 'Etikett für Claude-Test Eingang Süd' }).click());
  ok(lab && lab.head === '%PDF-' && lab.size > 1500, 'Etikett als PDF');
  const labs = await opened(p, () => p.getByRole('button', { name: 'Etiketten (PDF)' }).click());
  ok(labs && labs.head === '%PDF-' && labs.size > lab.size, 'Alle Etiketten als PDF (8 pro Seite)');
  await row.getByRole('button', { name: 'Claude-Test Eingang Süd', exact: true }).click();
  d = dlg(p, 'Kontrollpunkt');
  await d.getByRole('button', { name: 'Neuer Code' }).click();
  await p.getByRole('dialog').filter({ hasText: 'Neuen Code für' }).getByRole('button', { name: 'Neuen Code erstellen' }).click();
  ok(await toast(p, 'Neuer Code erstellt'), 'Neuer Code erstellt');
  const code2 = codeOf(await db(p), 'Claude-Test Eingang Süd');
  ok(code2 !== newCode && (await d.locator('#cp-code').innerText()).replace('-', '') === code2, 'Neuer Code ersetzt den alten');
  await p.screenshot({ path: S + 'rg-kontrollpunkt.png' });
  await d.getByRole('button', { name: 'Abbrechen' }).click();

  // ---------- Rundgang anlegen ----------
  await tab(p, 'Rundgänge').click();
  await p.getByRole('button', { name: 'Neuer Rundgang' }).first().click();
  d = dlg(p, 'Neuer Rundgang');
  await d.locator('#rt-name').fill('Claude-Test Runde');
  await d.getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(d.getByText('Bitte mindestens einen Kontrollpunkt hinzufügen')), 'Ohne Kontrollpunkte: Hinweis');
  await d.locator('#rt-cust').selectOption({ label: 'Logistikzentrum Nord AG' });
  await d.locator('#rt-add').selectOption({ label: 'Tor 1 Einfahrt (Pförtnerhaus, Aussenseite)' });
  await d.locator('#rt-add').selectOption({ label: 'Claude-Test Eingang Süd (Haupteingang, rechts)' });
  ok(await d.locator('.rtlist li').count() === 2, 'Zwei Punkte im Rundgang');
  await d.getByRole('button', { name: 'Claude-Test Eingang Süd nach oben' }).click();
  ok((await d.locator('.rtlist li').first().innerText()).includes('Claude-Test Eingang Süd'), 'Reihenfolge mit Pfeil geändert');
  await d.getByRole('button', { name: 'Tor 1 Einfahrt nach oben' }).click();
  await d.locator('#rt-min').fill('15');
  await d.getByRole('switch', { name: /Reihenfolge einhalten/ }).click();
  await d.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Rundgang «Claude-Test Runde» angelegt'), 'Rundgang angelegt');
  data = await db(p);
  const rt = data.data.patrol_routes.find((r) => r.name === 'Claude-Test Runde');
  ok(rt && rt.in_order && rt.minutes === 15 && rt.points[0] === cpByName(data, 'Tor 1 Einfahrt').id, 'Gespeichert: feste Reihenfolge, 15 Minuten, Tor 1 zuerst');

  // ---------- Rundgang durchführen ----------
  await tab(p, 'Rundgang').click();
  await p.getByRole('button', { name: 'Rundgang Claude-Test Runde starten' }).click();
  ok(await toast(p, 'Rundgang «Claude-Test Runde» gestartet'), 'Rundgang gestartet');
  ok(await seen(tab(p, 'Rundgang läuft')) && await seen(p.locator('.rgrun').getByText('0 von 2')), 'Laufender Rundgang: 0 von 2');
  ok(await seen(p.locator('#rg-scan', { hasText: 'Scannen: Tor 1 Einfahrt' })), 'Knopf nennt den nächsten Punkt');
  await p.locator('#rg-scan').click();
  ok(/Reihenfolge einhalten: Als Nächstes ist «Tor 1 Einfahrt»/.test(await typeCode(p, code2) ?? ''), 'Falsche Reihenfolge wird abgelehnt');
  ok(/Unbekannter Code/.test(await typeCode(p, 'ABCDE-FGH23') ?? ''), 'Unbekannter Code wird abgelehnt');
  ok(/10 Zeichen/.test(await typeCode(p, 'ABC12') ?? ''), 'Zu kurzer Code: Hinweis ohne Anfrage');
  ok(/gehört nicht zu diesem Rundgang/.test(await typeCode(p, 'htlkch-2345') ?? ''), 'Punkt eines anderen Rundgangs wird abgelehnt');
  ok(await typeCode(p, 'lzntr-a2345') === null, 'Code klein und mit Bindestrich eingetippt: erfasst');
  let sd = dlg(p, 'Kontrollpunkt erfasst');
  ok(await seen(sd.getByText('Tor 1 Einfahrt')) && await seen(sd.getByText(/1 von 2/)) && await seen(sd.getByText('Tor geschlossen, Schranke unten')), 'Bestätigung mit Name, Zähler und Aufgabe');
  await p.screenshot({ path: S + 'rg-erfasst.png' });
  await sd.getByRole('button', { name: 'Weiter' }).click();
  await p.locator('#rg-scan').click();
  ok(await typeCode(p, 'LZNTRA2345') === null && await seen(dlg(p, 'Schon erfasst').getByText(/Bereits um/)), 'Zweiter Scan desselben Punkts: «Schon erfasst»');
  await dlg(p, 'Schon erfasst').getByRole('button', { name: 'Weiter' }).click();
  ok(await seen(p.locator('.rgrun').getByText('1 von 2')), 'Fortschritt 1 von 2');
  // manuell bestätigen
  await p.getByRole('button', { name: 'Claude-Test Eingang Süd manuell bestätigen' }).click();
  let rd = dlg(p, '«Claude-Test Eingang Süd» manuell bestätigen');
  await rd.locator('#rs-text').fill('x');
  await rd.getByRole('button', { name: 'Bestätigen' }).click();
  ok(await seen(rd.getByText('Bitte kurz begründen')), 'Manuell ohne Begründung: Hinweis');
  await rd.locator('#rs-text').fill('Etikett fehlt, Türe geprüft');
  await rd.getByRole('button', { name: 'Bestätigen' }).click();
  sd = dlg(p, 'Kontrollpunkt erfasst');
  ok(await seen(sd.getByText(/2 von 2/)), 'Manuell bestätigt: 2 von 2');
  // Mangel nachtragen
  await sd.getByRole('button', { name: 'Mangel oder Bemerkung erfassen' }).click();
  await sd.getByRole('radio', { name: 'Mangel' }).click();
  await sd.getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(sd.getByText('Bitte den Mangel kurz beschreiben')), 'Mangel ohne Beschreibung: Hinweis');
  await sd.locator('#scan-note').fill('Etikett fehlt, neues bestellen');
  await sd.locator('input[type=file]').setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64') });
  ok(await seen(sd.getByRole('button', { name: 'Foto ansehen' })), 'Foto zum Mangel hochgeladen');
  await sd.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Mangel bei «Claude-Test Eingang Süd» festgehalten'), 'Mangel gespeichert');
  ok(await seen(p.locator('.rgpoints li.bad', { hasText: 'Claude-Test Eingang Süd' })), 'Punkt in der Liste als Mangel markiert');
  await p.screenshot({ path: S + 'rg-laeuft.png', fullPage: true });
  data = await db(p);
  const myRun = data.data.patrol_runs.find((r) => r.route_name === 'Claude-Test Runde');
  const mySc = data.data.patrol_scans.filter((s) => s.run_id === myRun.id);
  ok(mySc.length === 2 && mySc.some((s) => s.method === 'code') && mySc.some((s) => s.method === 'manuell' && s.result === 'mangel' && s.photo_path && s.reason === 'Etikett fehlt, Türe geprüft'), 'Daten: eingetippt und manuell mit Grund, Mangel mit Foto');
  // abschliessen
  await p.getByRole('button', { name: 'Rundgang abschliessen' }).click();
  rd = dlg(p, 'Rundgang abschliessen');
  ok(await seen(rd.getByText('Alle Kontrollpunkte sind erfasst')), 'Abschliessen: alle Punkte erfasst');
  await rd.locator('#rs-text').fill('Ruhige Nacht');
  await rd.getByRole('button', { name: 'Abschliessen' }).click();
  ok(await toast(p, 'Rundgang abgeschlossen'), 'Rundgang abgeschlossen');
  const fin = dlg(p, 'Claude-Test Runde');
  ok(await seen(fin.getByText('2 von 2 Punkten · 1 Mangel · 1 manuell')) && await seen(fin.getByText('Ruhige Nacht')), 'Protokoll öffnet sich mit Ergebnis und Bemerkung');
  const fpdf = await opened(p, () => fin.getByRole('button', { name: 'PDF' }).click());
  ok(fpdf && fpdf.head === '%PDF-', 'PDF des eigenen Protokolls');
  await fin.getByRole('button', { name: 'Schliessen', exact: true }).click();
  ok(await seen(tab(p, 'Rundgang')) && await seen(p.locator('.rgcards')), 'Danach wieder die Auswahl der Rundgänge');

  // ---------- QR-Link mit der Handykamera: #/k/CODE ----------
  await p.goto(URL + '#/k/HTLKCH2345');
  const lk = dlg(p, 'Kontrollpunkt');
  ok(await seen(lk.getByText('Küche Kühlraum')) && await seen(lk.getByRole('button', { name: 'Kontrollgang Hotel Seeblick starten' })), 'QR-Link ohne laufenden Rundgang: passender Rundgang zum Starten');
  ok(!p.url().includes('code='), 'Code verschwindet aus der Adresse');
  await lk.getByRole('button', { name: 'Kontrollgang Hotel Seeblick starten' }).click();
  ok(await toast(p, 'Rundgang «Kontrollgang Hotel Seeblick» gestartet'), 'Rundgang über den QR-Link gestartet');
  await p.goto(URL + '#/k/HTLKLR3456');
  ok(await seen(dlg(p, 'Kontrollpunkt erfasst').getByText('Lager Keller')), 'QR-Link während des Rundgangs: Punkt erfasst');
  await dlg(p, 'Kontrollpunkt erfasst').getByRole('button', { name: 'Weiter' }).click();
  data = await db(p);
  const hotelRun = data.data.patrol_runs.find((r) => r.status === 'laeuft' && r.profile_id === 'a1');
  ok(data.data.patrol_scans.some((s) => s.run_id === hotelRun.id && s.method === 'qr' && s.cp_name === 'Lager Keller'), 'Daten: per QR-Code erfasst');
  await p.goto(URL + '#/k/ZZZZZ-ZZZZZ');
  ok(await toast(p, 'Unbekannter Code'), 'Unbekannter QR-Link: Meldung');
  await p.goto(URL + '#/k/kaputt');
  ok(await toast(p, 'keinen gültigen Code'), 'Ungültiger QR-Link: Meldung');
  // abbrechen
  await p.getByRole('button', { name: 'Abbrechen', exact: true }).click();
  rd = dlg(p, 'Rundgang abbrechen');
  await rd.getByRole('button', { name: 'Rundgang abbrechen' }).click();
  ok(await seen(rd.getByText('Bitte kurz begründen')), 'Abbrechen ohne Grund: Hinweis');
  await rd.locator('#rs-text').fill('Alarm bei einem Kunden');
  await rd.getByRole('button', { name: 'Rundgang abbrechen' }).click();
  ok(await toast(p, 'Rundgang abgebrochen'), 'Rundgang abgebrochen');
  ok(await seen(dlg(p, 'Kontrollgang Hotel Seeblick').getByText('Grund für den Abbruch')), 'Protokoll zeigt den Grund');
  await dlg(p, 'Kontrollgang Hotel Seeblick').getByRole('button', { name: 'Schliessen', exact: true }).click();

  // fremden Rundgang (Sandra Meier) ansehen: Admin darf abbrechen, aber nicht scannen
  await p.locator('.rglive').getByRole('button', { name: 'Kontrollgang Hotel Seeblick' }).click();
  const other = dlg(p, 'Kontrollgang Hotel Seeblick');
  ok(await seen(other.getByRole('button', { name: 'Abschliessen' })) && await other.getByRole('button', { name: 'Löschen' }).count() === 0, 'Fremder laufender Rundgang: abschliessen möglich, löschen nicht');
  await other.getByRole('button', { name: 'Schliessen', exact: true }).click();

  // Protokoll löschen
  await tab(p, 'Protokolle').click();
  await p.waitForSelector('table[aria-label="Protokolle"]');
  const before = await rows(p, 'Protokolle').count();
  ok(before === 8, '8 Protokolle (6 + 2 neue)');
  await rows(p, 'Protokolle').filter({ hasText: 'Claude-Test Runde' }).getByRole('button', { name: /löschen$/ }).click();
  await p.getByRole('dialog').filter({ hasText: 'lässt sich nicht rückgängig machen' }).getByRole('button', { name: 'Löschen' }).click();
  ok(await toast(p, 'Protokoll gelöscht') && await p.waitForFunction((n) => document.querySelectorAll('table[aria-label="Protokolle"] tbody tr').length === n, before - 1, { timeout: 5000 }).then(() => true, () => false), 'Protokoll gelöscht');
  ok(!(await db(p)).data.patrol_scans.some((s) => s.run_id === myRun.id), 'Mit dem Protokoll sind seine Scans weg');
  ok(await rows(p, 'Protokolle').filter({ hasText: 'Läuft' }).getByRole('button', { name: /löschen$/ }).count() === 0, 'Laufender Rundgang lässt sich nicht löschen');
  await logout(p);

  // ---------- Techniker: nur eigene Protokolle ----------
  await login(p, 'Techniker', false);
  await p.locator('.tile', { hasText: 'Kontrollrundgänge' }).click();
  const tj = p.locator('.objpick .objsec', { hasText: 'Ihre Aufträge heute' }).locator('.objbtn');
  ok(await seen(tj.filter({ hasText: 'Kontrollgang Aussenbereich' })), 'Techniker: eigene Aufträge von heute zur Wahl');
  ok(await seen(tj.filter({ hasText: 'Kontrollgang Aussenbereich' }).getByText('Logistikzentrum Nord AG · Areal Industriestrasse')), 'Auftrag mit Kunde und Einsatzort');
  await tj.filter({ hasText: 'Kontrollgang Aussenbereich' }).click();
  ok(await seen(p.locator('.objbar', { hasText: 'Logistikzentrum Nord AG · Areal Industriestrasse' })), 'Auftrag gewählt: Objekt und Einsatzort');
  await p.waitForSelector('.rgcards');
  ok(await p.locator('.rgcard', { hasText: 'Nachtrunde Logistikzentrum' }).count() === 1 && await p.locator('.rgcard', { hasText: 'Hotel' }).count() === 0, 'Techniker: nur die Rundgänge seines Objekts (kein Hotel)');
  ok(await tab(p, 'Kontrollpunkte').count() === 0 && await tab(p, 'Rundgänge').count() === 0, 'Techniker: keine Verwaltung der Punkte und Rundgänge');
  ok(await p.locator('.rglive').count() === 0, 'Techniker sieht keine Rundgänge anderer');
  await tab(p, 'Protokolle').click();
  await p.waitForSelector('table[aria-label="Protokolle"]');
  ok(await rows(p, 'Protokolle').count() === 3 && await rows(p, 'Protokolle').filter({ hasNotText: 'Marco Keller' }).count() === 0, 'Techniker: nur die eigenen 3 Protokolle');
  ok(await p.getByRole('button', { name: /löschen$/ }).count() === 0, 'Techniker: nichts löschen');
  await tab(p, 'Rundgang').click();
  await p.getByRole('button', { name: 'Rundgang Nachtrunde Logistikzentrum starten' }).click();
  ok(await toast(p, 'gestartet'), 'Techniker startet einen Rundgang');
  await p.locator('#rg-scan').click();
  ok(await typeCode(p, 'LZNTRA2345') === null, 'Techniker erfasst einen Punkt');
  await dlg(p, 'Kontrollpunkt erfasst').getByRole('button', { name: 'Weiter' }).click();
  await logout(p);

  // ---------- Lernende ohne Modul ----------
  await login(p, 'Lernende', false);
  ok(await p.locator('.tile', { hasText: 'Kontrollrundgänge' }).count() === 0, 'Lernende: keine Kachel');
  await p.goto(URL + '#/k/LZNTRA2345');
  // Ohne Modul: Seite der Firma mit Weiterleitung auf deren Website (0047_qr_fallen.sql), «Zurück zu Trick2» hält sie an
  ok(await seen(p.getByText('Ihr Konto hat keinen Zugriff auf diesen QR-Code.')), 'QR-Link ohne Modul: «kein Zugriff», Seite der Firma');
  await p.getByRole('button', { name: 'Zurück zu Trick2' }).click(); await p.waitForSelector('.tiles');
  await logout(p);
  await ctx.close();

  // ---------- Disponentin: mit der Kamera fertig scannen ----------
  const cam = cameraFile(URL + '#/k/HTLDCH4567');
  if (!cam) console.log('--  Kamera-Test übersprungen (ffmpeg fehlt)');
  else {
    const bc = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-video-capture=' + cam] });
    const cc = await bc.newContext({ viewport: { width: 1200, height: 900 }, locale: 'de-CH', permissions: ['camera'] });
    const c = await cc.newPage(); watch(c);
    await login(c, 'Disponentin');
    await c.locator('.tile', { hasText: 'Kontrollrundgänge' }).click();
    ok(await seen(tab(c, 'Rundgang läuft')) && await seen(c.locator('.rgrun').getByText('2 von 3')), 'Disponentin: eigener Rundgang läuft, 2 von 3');
    await c.locator('#rg-scan').click();
    ok(await seen(c.locator('.scanv.live'), 8000), 'Kamera läuft im Scanner');
    const got = dlg(c, 'Kontrollpunkt erfasst');
    ok(await seen(got.getByText('Dachterrasse'), 15000) && await seen(got.getByText(/3 von 3/)), 'QR-Code im Kamerabild erkannt: Dachterrasse, 3 von 3');
    await c.screenshot({ path: S + 'rg-kamera.png' });
    const cd = await db(c);
    ok(cd.data.patrol_scans.some((s) => s.cp_name === 'Dachterrasse' && s.method === 'qr' && cd.data.patrol_runs.find((r) => r.id === s.run_id)?.profile_id === 'e1'), 'Daten: Dachterrasse per QR-Code');
    await got.getByRole('button', { name: 'Weiter' }).click();
    await c.getByRole('button', { name: 'Rundgang abschliessen' }).click();
    await dlg(c, 'Rundgang abschliessen').getByRole('button', { name: 'Abschliessen' }).click();
    ok(await toast(c, 'Rundgang abgeschlossen'), 'Disponentin schliesst ab');
    await bc.close();
  }

  // ---------- Handy ----------
  const mc = await b.newContext({ ...devices['iPhone 13'], locale: 'de-CH', timezoneId: 'Europe/Zurich' });
  const m = await mc.newPage(); watch(m);
  await login(m, 'Techniker');
  await m.goto(URL + '#/m/rundgaenge'); await m.waitForSelector('.objpick');
  ok(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Handy: Objekt-Auswahl ohne seitliches Scrollen');
  await m.screenshot({ path: S + 'rg-handy-wahl.png', fullPage: true });
  await m.locator('.objpick .objsec').last().locator('.objlist > li > .objbtn', { hasText: 'Hotel Seeblick AG' }).click(); // nur die Objekte (am Mittwoch hat Marco dort auch einen Auftrag)
  await m.waitForSelector('.rgcards');
  ok(await m.locator('.rgcard').count() === 1, 'Handy: Hotel gewählt, ein Rundgang');
  // QR-Code an einem anderen Objekt: Rundgang startet dort, das Objekt wechselt mit (auch fürs Wachbuch)
  await m.goto(URL + '#/k/LZNTRA2345');
  await dlg(m, 'Kontrollpunkt').getByRole('button', { name: 'Nachtrunde Logistikzentrum starten' }).click();
  await m.waitForSelector('#rg-scan');
  const mo = await m.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.startsWith('trick2-objekt-')))));
  ok(mo.c === (await db(m)).data.customers.find((c) => c.name === 'Logistikzentrum Nord AG').id && mo.s === '', 'QR-Code an anderem Objekt: gewähltes Objekt wechselt mit');
  ok(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Handy: laufender Rundgang ohne seitliches Scrollen');
  await m.screenshot({ path: S + 'rg-handy.png', fullPage: true });
  await m.getByRole('tab', { name: 'Protokolle' }).click(); await m.waitForSelector('table[aria-label="Protokolle"]');
  ok(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Handy: Protokolle ohne seitliches Scrollen');
  await m.screenshot({ path: S + 'rg-handy-protokolle.png', fullPage: true });
  await mc.close();

  await b.close(); srv.close();
  console.log(errors.length ? '\nERRORS:\n' + errors.join('\n') : '\nERRORS:\nkeine');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
