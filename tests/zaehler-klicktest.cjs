// Klicktest: Modul «Zählerstände» (0041_zaehler.sql). Admin: Kennzahlen (Messstellen, fällig, auffällig, Eichung), Liste pro Objekt,
// Filter (Status, Objekt, Art, Suche ohne Umlaute), Detail mit Monatsgrafik (auch als Tabelle) und Jahresvergleich, ablesen mit Fehler
// «läuft nicht rückwärts», Vorschau und Foto, Lieferung und Füllstand beim Heizöltank, Zählerwechsel mit neuer Zählernummer, neue Messstelle
// mit Anfangsstand (Nummer von der Datenbank), Messart nach der ersten Ablesung gesperrt, mehrere fällige nacheinander ablesen
// (überspringen), stilllegen und wieder aktivieren, Bericht (PDF, CSV), Etiketten (PDF), Etikett scannen (Nummer eintippen), Link #/z/ID
// (QR-Code) öffnet gleich das Ablesen, Ablesung und Messstelle löschen. Techniker: liest ab, korrigiert und löscht nur die eigene
// Ablesung, erfasst keine Messstelle und keinen Zählerwechsel. Lernende ohne Modul: keine Kachel, kein Zugriff. Handy ohne seitliches Scrollen.
// Start: npm run build:demo && node tests/zaehler-klicktest.cjs   (Bildschirmfotos: SHOTS=<ordner>)
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };
const srv = http.createServer((q, s) => {
  let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s);
}).listen(4966);
const URL = 'http://localhost:4966/index.html';
const S = (process.env.SHOTS || os.tmpdir()) + '/';
const KEY = 'trick2-demo-v30';
const FOTO = path.join(__dirname, 'fixtures', 'bestellliste-foto.jpg');
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const watch = (p) => { p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_|net::|Requested device not found|Permission denied/.test(m.text())) errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); };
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
async function opened(p, click) {
  await p.evaluate(() => { window.__w = { location: { href: '' }, close() {} }; window.open = () => window.__w; });
  await click();
  await p.waitForFunction(() => window.__w.location.href.startsWith('blob:'), null, { timeout: 15000 }).catch(() => {});
  return p.evaluate(async () => { const u = window.__w.location.href; if (!u) return null; const t = await (await fetch(u)).text(); return { head: t.slice(0, 5), size: t.length }; });
}
const kpi = (p, l) => p.locator('.kpi', { hasText: l }).locator('b').innerText();
const count = async (p) => Number((await p.locator('.toolbar .muted.small', { hasText: /Messstelle/ }).first().innerText()).split(' ')[0]);
const items = (p) => p.locator('.zmlist > li');
const item = (p, no) => items(p).filter({ has: p.locator('.kyno', { hasText: new RegExp('^Z-' + no + '$') }) });
const nos = async (p) => (await p.locator('.zmlist .kyno').allInnerTexts()).join(',');
const detail = (p) => p.getByRole('dialog').filter({ has: p.locator('dl.zmfacts') });
const reading = (p) => p.getByRole('dialog').filter({ has: p.locator('#zm-value') });
const meterDlg = (p) => p.getByRole('dialog').filter({ has: p.locator('#zm-label') });
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
const meter = (d, no) => d.data.meters.find((m) => m.no === no);
const readsOf = (d, no) => d.data.meter_readings.filter((r) => r.meter_id === meter(d, no).id).sort((a, b) => Date.parse(a.read_at) - Date.parse(b.read_at));
const open = async (p, no) => { await item(p, no).locator('.kymain > .linkbtn').click(); await detail(p).waitFor(); };
const readNow = async (p, no) => { await item(p, no).getByRole('button', { name: `Z-${no} ablesen` }).click(); await reading(p).waitFor(); await p.waitForSelector('.zmlast'); };
/** Zeitpunkt im Ablese-Fenster: vor `min` Minuten (Schweizer Zeit) */
const setAt = async (dlg, min) => dlg.locator('#zm-at').fill(await dlg.evaluate((_, m) => {
  const d = new Date(Date.now() - m * 6e4), z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`;
}, min));
const confirmYes = async (p) => { const c = p.getByRole('dialog', { name: 'Bitte bestätigen' }); await c.waitFor(); await c.getByRole('button', { name: 'Löschen' }).click(); };

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true, locale: 'de-CH', timezoneId: 'Europe/Zurich' });
  const p = await ctx.newPage(); watch(p);

  // ---------- Admin: Übersicht ----------
  await login(p, 'Firmen-Admin');
  ok(await p.locator('.tiles a', { hasText: 'Zählerstände' }).count() === 1, 'Kachel «Zählerstände»');
  await p.locator('.tiles a', { hasText: 'Zählerstände' }).click();
  await p.waitForSelector('.zmlist');
  let d = await db(p);
  ok(d.data.meters.length === 8 && d.data.meter_readings.length > 60, `8 Messstellen mit ${d.data.meter_readings.length} Ablesungen im Demo`);
  await p.waitForFunction(() => /^\d+$/.test(document.querySelectorAll('.zmkpis .kpi b')[2]?.textContent ?? ''));
  ok(await kpi(p, 'Messstellen') === '7' && await kpi(p, 'Ablesung fällig') === '1' && await kpi(p, 'Auffällig') === '2' && await kpi(p, 'Eichung fällig') === '2',
    'Kennzahlen: 7 aktiv, 1 fällig, 2 auffällig (Wasser, Tank), 2 Eichung');
  ok(await count(p) === 7 && await item(p, 6).count() === 0, 'Liste: 7 aktive Messstellen, die stillgelegte (Z-6) erst mit dem Filter');
  ok(await seen(p.locator('section.kyobj', { hasText: 'MFH Schaffhauserstrasse 120' })) && await p.locator('section.kyobj').count() === 4, 'Vier Gruppen pro Objekt');
  ok(await item(p, 2).locator('.pill', { hasText: 'Auffällig' }).count() === 1 && /so hoch wie im Vorjahr/.test(await item(p, 2).innerText()), 'Z-2 Kaltwasser: auffällig, viel mehr als im Vorjahr');
  ok(await item(p, 3).locator('.pill', { hasText: 'Tank 16 %' }).count() === 1, 'Z-3 Heizöltank: Tank 16 %');
  ok(await item(p, 4).locator('.pill', { hasText: 'Eichung abgelaufen' }).count() === 1 && await item(p, 8).locator('.pill', { hasText: /Eichung bis/ }).count() === 1, 'Eichung: abgelaufen (Z-4) und bald (Z-8)');
  ok(await item(p, 5).locator('.pill', { hasText: /^Fällig$/ }).count() === 1 && /Ablesung fällig seit/.test(await item(p, 5).innerText()), 'Z-5: Ablesung fällig');
  await p.screenshot({ path: S + 'zm1-liste.png', fullPage: true });

  // Filter
  await p.locator('.kpi', { hasText: 'Auffällig' }).click();
  ok(await nos(p) === 'Z-2,Z-3', 'Kennzahl «Auffällig» filtert: Z-2, Z-3');
  await p.selectOption('#zf-status', 'faellig');
  ok(await nos(p) === 'Z-5', 'Filter fällig: Z-5');
  await p.selectOption('#zf-status', 'stillgelegt');
  ok(await nos(p) === 'Z-6' && await item(p, 6).getByRole('button', { name: 'Z-6 ablesen' }).count() === 0, 'Filter stillgelegt: Z-6, ohne «Ablesen»');
  await p.selectOption('#zf-status', 'aktiv');
  await p.selectOption('#zf-kind', 'waerme');
  ok(await nos(p) === 'Z-4', 'Filter Art Wärme: Z-4');
  await p.selectOption('#zf-kind', '');
  await p.locator('#zf-q').fill('warme');
  ok(await nos(p) === 'Z-4', 'Suche ohne Umlaut «warme» findet den Wärmezähler');
  await p.locator('#zf-q').fill('Z-7');
  ok(await nos(p) === 'Z-7', 'Suche nach Nummer');
  await p.getByRole('button', { name: 'Filter zurücksetzen' }).click();
  ok(await count(p) === 7, 'Filter zurückgesetzt');

  // ---------- Detail mit Grafik ----------
  await open(p, 1);
  const det = detail(p);
  ok(/Monatlich/.test(await det.locator('dl.zmfacts').innerText()) && /EKZ 41 552 093/.test(await det.innerText()), 'Detail: Intervall und Zählernummer');
  ok(await det.locator('.ckcol').count() === 12 && await det.locator('.ckbar.zmcur').count() === 12 && await det.locator('.ckbar.zmprev').count() === 12, 'Monatsgrafik: 12 Monate, dieses Jahr und Vorjahr');
  ok(await det.locator('.cklegend').getByText(String(new Date().getFullYear() - 1)).count() === 1, 'Legende mit dem Vorjahr');
  await det.locator('.ckcol').nth(2).hover();
  ok(await seen(det.locator('.cktip', { hasText: /März/ })), 'Tooltip zum Monat');
  await det.getByRole('button', { name: 'Als Tabelle' }).click();
  ok(await det.locator('.zmchart table tbody tr').count() === 12, 'Grafik als Tabelle: 12 Zeilen');
  await det.getByRole('button', { name: 'Als Diagramm' }).click();
  ok(await det.locator('table.zmyears tbody tr').count() >= 2, 'Jahresvergleich');
  ok(await det.locator('table.zmtbl tbody tr').count() > 10, 'Alle Ablesungen in der Tabelle');
  await det.getByRole('button', { name: 'Jahr zurück' }).click();
  ok(await det.locator('.zmy').innerText() === String(new Date().getFullYear() - 1), 'Jahr zurück');
  await p.screenshot({ path: S + 'zm2-detail.png' });

  // Zählerwechsel (nur mit Bearbeiten-Recht)
  await det.getByRole('button', { name: 'Zählerwechsel' }).click();
  let r = reading(p); await r.waitFor(); await p.waitForSelector('.zmlast');
  ok(await r.getByRole('heading', { name: 'Zählerwechsel · Z-1' }).count() === 1 && await r.locator('#zm-value').inputValue() === '0', 'Zählerwechsel: Startstand neuer Zähler 0');
  await r.locator('#zm-old').fill('100');
  ok(await seen(r.locator('.zmwarn.bad', { hasText: 'läuft nicht rückwärts' })), 'Endstand kleiner als die letzte Ablesung → Fehler');
  d = await db(p); const lastZ1 = readsOf(d, 1).at(-1).value;
  await r.locator('#zm-old').fill(String(Math.ceil(lastZ1) + 20));
  await r.locator('#zm-newno').fill('EKZ 99 000 001');
  await setAt(r, 60);
  ok(await seen(r.locator('.zmhint', { hasText: /Verbrauch seit/ })), 'Vorschau: Verbrauch bis zum Endstand');
  await r.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Z-1: Zählerwechsel gespeichert.'), 'Zählerwechsel gespeichert');
  d = await db(p);
  ok(meter(d, 1).meter_no === 'EKZ 99 000 001' && meter(d, 1).last_value === 0 && readsOf(d, 1).at(-1).kind === 'wechsel', 'Daten: neue Zählernummer, Stand 0');
  ok(await seen(det.getByText('Nr. EKZ 99 000 001', { exact: false })), 'Detail zeigt die neue Zählernummer');
  await det.getByRole('button', { name: 'Ablesen', exact: true }).click();
  r = reading(p); await r.waitFor(); await p.waitForSelector('.zmlast');
  await setAt(r, 30);
  await r.locator('#zm-value').fill('12,5');
  ok(await seen(r.locator('.zmhint', { hasText: '12.5 kWh' })), 'Nach dem Wechsel: Verbrauch ab dem neuen Zähler');
  await r.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Z-1: Stand 12.5 kWh gespeichert.'), 'Ablesung nach dem Wechsel gespeichert');
  await det.getByRole('button', { name: 'Schliessen' }).click();

  // ---------- Ablesen mit Fehler, Vorschau und Foto ----------
  await readNow(p, 5);
  r = reading(p);
  d = await db(p); const last5 = readsOf(d, 5).at(-1).value;
  await r.locator('#zm-value').fill('100');
  ok(await seen(r.locator('.zmwarn.bad', { hasText: 'Ein Zählwerk läuft nicht rückwärts. Bei einem neuen Zähler «Zählerwechsel» wählen.' })), 'Kleinerer Stand → «läuft nicht rückwärts»');
  await r.getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(r.locator('.err, .errbox, [role=alert]', { hasText: 'läuft nicht rückwärts' })) && (await db(p)).data.meter_readings.length === d.data.meter_readings.length, 'Speichern verweigert');
  await r.locator('#zm-value').fill(String(Math.round(last5 + 140)).replace(/\B(?=(\d{3})+(?!\d))/g, '\''));
  ok(await seen(r.locator('.zmhint', { hasText: /Verbrauch seit .*: 1(39|40|41)(\.\d+)? kWh/ })), 'Vorschau: Verbrauch seit der letzten Ablesung (Eingabe mit Apostroph)');
  await r.locator('input[type=file]').first().setInputFiles(FOTO);
  ok(await seen(r.locator('img')), 'Foto vom Zählwerk angehängt');
  await r.locator('#zm-note').fill('Claude-Test Ablesung');
  await p.screenshot({ path: S + 'zm3-ablesen.png' });
  await r.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, /Z-5: Stand .* kWh gespeichert\./), 'Ablesung gespeichert');
  d = await db(p);
  let z5 = readsOf(d, 5).at(-1);
  ok(z5.profile_id === 'a1' && z5.person_name === 'Reto Meier' && z5.photo_path && z5.note === 'Claude-Test Ablesung' && meter(d, 5).last_value === z5.value, 'Daten: wer, Foto, Notiz, letzter Stand nachgeführt');
  await p.waitForFunction(() => document.querySelectorAll('.zmkpis .kpi b')[1]?.textContent === '0');
  ok(await item(p, 5).locator('.pill', { hasText: /^Fällig$/ }).count() === 0, 'Z-5 nicht mehr fällig, Kennzahl 0');

  // ---------- Heizöltank: Lieferung und Füllstand ----------
  await open(p, 3);
  ok(await detail(p).getByRole('button', { name: 'Zählerwechsel' }).count() === 0, 'Füllstand: kein Zählerwechsel');
  await detail(p).getByRole('button', { name: 'Lieferung' }).click();
  r = reading(p); await r.waitFor();
  ok(await r.getByRole('heading', { name: 'Lieferung erfassen · Z-3' }).count() === 1 && await r.locator('.zmlast').count() === 0, 'Lieferung erfassen');
  await r.locator('#zm-value').fill('5000');
  await r.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Z-3: Lieferung 5’000 l gespeichert.'), 'Lieferung gespeichert');
  await detail(p).getByRole('button', { name: 'Ablesen', exact: true }).click();
  r = reading(p); await r.waitFor(); await p.waitForSelector('.zmlast');
  ok(/Füllstand \(l\)/.test(await r.locator('label[for=zm-value]').innerText()), 'Feld «Füllstand (l)»');
  await r.locator('#zm-value').fill('9000');
  ok(await seen(r.locator('.zmhint.warn', { hasText: 'Mehr als der Tankinhalt' })), 'Mehr als der Tankinhalt → Hinweis');
  await r.locator('#zm-value').fill('6000');
  ok(await seen(r.locator('.zmhint', { hasText: /Verbrauch seit .*: 290 l/ })), 'Verbrauch = 1’290 + 5’000 − 6’000 = 290 l');
  await r.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Z-3: Stand 6’000 l gespeichert.'), 'Füllstand gespeichert');
  ok(await seen(detail(p).locator('.pill.blue', { hasText: 'Tank 75 %' })), 'Tank 75 %');
  ok(await detail(p).locator('table.zmtbl', { hasText: 'Lieferung + 5’000 l' }).count() === 1, 'Lieferung in den Ablesungen');
  await detail(p).getByRole('button', { name: 'Schliessen' }).click();
  ok(await item(p, 3).locator('.pill', { hasText: 'Tank 75 %' }).count() === 1 && await item(p, 3).locator('.pill.red', { hasText: 'Tank' }).count() === 0, 'Liste: Tank 75 %, nicht mehr rot');

  // ---------- Neue Messstelle ----------
  await p.getByRole('button', { name: 'Neue Messstelle' }).first().click();
  let md = meterDlg(p); await md.waitFor();
  await md.getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(md.getByText('Bitte eine Bezeichnung angeben')), 'Pflichtfeld Bezeichnung');
  await md.locator('#zm-label').fill('Claude-Test Kaltwasser Wohnung 3');
  await md.locator('#zm-kind').selectOption('wasser');
  ok(await md.locator('#zm-unit').inputValue() === 'm³', 'Art Wasser → Einheit m³');
  await md.locator('#zm-kind').selectOption('oel');
  ok(await md.locator('#zm-mode').inputValue() === 'bestand' && await md.locator('#zm-cap').count() === 1, 'Art Heizöl → Füllstand mit Tankinhalt');
  await md.locator('#zm-kind').selectOption('wasser');
  ok(await md.locator('#zm-mode').inputValue() === 'zaehler' && await md.locator('#zm-unit').inputValue() === 'm³', 'Zurück zu Wasser → Zählwerk, m³');
  const cust = d.data.customers.find((c) => /Immobilien Verwaltung/.test(c.name));
  await md.locator('#zm-cust').selectOption(cust.id);
  await md.locator('#zm-loc').fill('Wohnung 3, Bad');
  await md.locator('#zm-cycle').selectOption('quartal');
  await md.locator('#zm-start').fill('12,5');
  await md.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Z-9 erfasst. Kleben Sie das Etikett mit dieser Nummer an den Zähler.'), 'Erfasst als Z-9 (Nummer von der Datenbank)');
  ok(await seen(detail(p).getByRole('heading', { name: 'Z-9 · Claude-Test Kaltwasser Wohnung 3' })), 'Detail der neuen Messstelle offen');
  d = await db(p);
  ok(meter(d, 9).last_value === 12.5 && readsOf(d, 9).length === 1 && readsOf(d, 9)[0].note === 'Anfangsstand' && meter(d, 9).object_name === cust.name, 'Daten: Anfangsstand als erste Ablesung, Objekt');
  await detail(p).getByRole('button', { name: 'Bearbeiten' }).click();
  md = meterDlg(p); await md.waitFor();
  ok(await md.locator('#zm-mode').isDisabled() && await md.locator('#zm-start').count() === 0, 'Bearbeiten: Messart nach der ersten Ablesung gesperrt');
  await md.locator('#zm-no').fill('WZ 2026-1');
  await md.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Z-9 gespeichert.'), 'Gespeichert');
  ok(await seen(detail(p).getByText('WZ 2026-1', { exact: false })), 'Detail nachgeführt');

  // Stilllegen, wieder aktivieren, löschen
  await detail(p).getByRole('button', { name: 'Stilllegen' }).click();
  ok(await toast(p, 'Z-9 stillgelegt. Die Ablesungen bleiben erhalten.'), 'Stillgelegt');
  ok(await detail(p).getByRole('button', { name: 'Ablesen', exact: true }).count() === 0 && await detail(p).locator('.pill', { hasText: 'Stillgelegt' }).count() === 1, 'Stillgelegt: kein «Ablesen»');
  ok(await item(p, 9).waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false), 'Nicht mehr in der Liste der aktiven');
  await detail(p).getByRole('button', { name: 'Wieder aktivieren' }).click();
  ok(await toast(p, 'Z-9 ist wieder aktiv.'), 'Wieder aktiv');
  await detail(p).getByRole('button', { name: /^Ablesung vom .* löschen$/ }).first().click();
  await confirmYes(p);
  ok(await toast(p, 'Ablesung gelöscht.'), 'Ablesung gelöscht');
  d = await db(p);
  ok(readsOf(d, 9).length === 0 && meter(d, 9).last_value === null, 'Daten: ohne Ablesung kein letzter Stand');
  await detail(p).getByRole('button', { name: 'Löschen', exact: true }).click();
  await confirmYes(p);
  ok(await toast(p, 'Z-9 gelöscht.'), 'Messstelle gelöscht');
  d = await db(p);
  ok(!meter(d, 9) && await item(p, 9).count() === 0, 'Daten: Z-9 weg');

  // ---------- Mehrere fällige nacheinander ----------
  await p.evaluate((k) => {
    const x = JSON.parse(localStorage.getItem(k));
    for (const m of x.data.meters) if (m.no === 1 || m.no === 2) m.last_at = new Date(Date.now() - 60 * 864e5).toISOString();
    localStorage.setItem(k, JSON.stringify(x));
  }, KEY);
  await p.reload(); await p.waitForSelector('.zmlist');
  const grp = p.locator('section.kyobj', { hasText: 'MFH Schaffhauserstrasse 120' });
  await grp.getByRole('button', { name: '2 fällige ablesen' }).click();
  r = reading(p); await r.waitFor(); await p.waitForSelector('.zmlast');
  ok(await r.getByRole('heading', { name: 'Ablesen · Z-1' }).count() === 1 && await r.getByText('1 von 2').count() === 1 && await r.getByRole('button', { name: 'Speichern und weiter' }).count() === 1,
    'Erste von zwei: Z-1, «Speichern und weiter»');
  await r.getByRole('button', { name: 'Überspringen' }).click();
  r = reading(p);
  ok(await seen(r.getByRole('heading', { name: 'Ablesen · Z-2' })) && await r.getByText('2 von 2').count() === 1, 'Übersprungen: weiter mit Z-2');
  await p.waitForSelector('.zmlast');
  d = await db(p);
  await r.locator('#zm-value').fill(String(Math.ceil(readsOf(d, 2).at(-1).value) + 3));
  await r.getByRole('button', { name: 'Speichern', exact: true }).click();
  ok(await toast(p, /Z-2: Stand .* m³ gespeichert\./), 'Z-2 gespeichert, Fenster zu');
  ok(await reading(p).count() === 0, 'Nach der letzten fertig');
  await p.waitForFunction(() => document.querySelectorAll('.zmkpis .kpi b')[1]?.textContent === '1');
  ok(await seen(item(p, 1).locator('.pill', { hasText: /^Fällig$/ })) && await item(p, 2).locator('.pill', { hasText: /^Fällig$/ }).count() === 0,
    `Z-1 (übersprungen) bleibt fällig: ${(await item(p, 1).innerText()).replace(/\n/g, ' ')} / ${(await item(p, 2).innerText()).replace(/\n/g, ' ')}`);

  // ---------- Bericht, Etiketten ----------
  await p.getByRole('button', { name: 'Bericht (PDF, CSV)' }).click();
  const rep = p.getByRole('dialog', { name: 'Bericht Zählerstände' }); await rep.waitFor();
  await rep.getByRole('button', { name: 'Letzte 12 Monate' }).click();
  ok(await rep.getByRole('button', { name: 'Letzte 12 Monate' }).getAttribute('aria-pressed') === 'true', 'Zeitraum gewählt');
  const pdf = await opened(p, () => rep.getByRole('button', { name: 'PDF', exact: true }).click());
  ok(pdf && pdf.head === '%PDF-' && pdf.size > 5000, 'Bericht als PDF');
  const [dl] = await Promise.all([p.waitForEvent('download'), rep.getByRole('button', { name: 'CSV (Excel)' }).click()]);
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  ok(/^Zaehlerstaende_Alle_Objekte_\d{4}-\d\d-\d\d_\d{4}-\d\d-\d\d\.csv$/.test(dl.suggestedFilename()) && csv.startsWith('﻿Nr.;Messstelle;') && /\nZ-3;Heizöltank;.*;Lieferung;/.test(csv),
    'CSV mit allen Ablesungen und der Lieferung');
  ok(await toast(p, 'CSV erstellt.'), 'CSV erstellt');
  const lab = await opened(p, () => p.getByRole('button', { name: 'Etiketten (PDF)' }).click());
  ok(lab && lab.head === '%PDF-', 'Etiketten mit QR-Code als PDF');

  // ---------- Etikett scannen, QR-Link ----------
  await p.getByRole('button', { name: 'Etikett scannen' }).click();
  const sc = p.getByRole('dialog', { name: 'Zähler-Etikett scannen' }); await sc.waitFor();
  await sc.locator('#scan-code').fill('Z-99');
  await sc.getByRole('button', { name: 'Erfassen' }).click();
  ok(await seen(sc.getByText('Diese Messstelle gibt es nicht')), 'Unbekannte Nummer → Hinweis');
  await sc.locator('#scan-code').fill('z-4');
  await sc.getByRole('button', { name: 'Erfassen' }).click();
  ok(await seen(reading(p).getByRole('heading', { name: 'Ablesen · Z-4' })) && await seen(detail(p)) && /id=/.test(p.url()), 'Nummer eingetippt → gleich ablesen, die Messstelle ist darunter offen');
  await reading(p).getByRole('button', { name: 'Abbrechen' }).click();
  await detail(p).getByRole('button', { name: 'Schliessen' }).click();
  d = await db(p);
  await p.goto(URL + '#/z/' + meter(d, 7).id);
  ok(await seen(reading(p).getByRole('heading', { name: 'Ablesen · Z-7' })), 'Link #/z/ID (QR-Code) öffnet gleich das Ablesen');
  ok(/id=/.test(p.url()) && !/ablesen=1/.test(p.url()), 'Adresse ohne «ablesen» (kein zweites Öffnen beim Neuladen)');
  ok(/PV-Produktion|Produktion/.test(await detail(p).innerText()), 'PV: «Produktion» statt Verbrauch');
  await reading(p).getByRole('button', { name: 'Abbrechen' }).click();
  await p.goto(URL + '#/z/' + meter(d, 6).id);
  ok(await seen(detail(p)) && await reading(p).count() === 0, 'Stillgelegte Messstelle per QR: nur ansehen, nicht ablesen');
  await detail(p).getByRole('button', { name: 'Schliessen' }).click();
  await logout(p);

  // ---------- Techniker ----------
  await login(p, 'Techniker', false);
  await p.locator('.tiles a', { hasText: 'Zählerstände' }).click(); await p.waitForSelector('.zmlist');
  ok(await p.getByRole('button', { name: 'Neue Messstelle' }).count() === 0 && await p.getByRole('button', { name: 'Etiketten (PDF)' }).count() === 0, 'Techniker: keine neue Messstelle, keine Etiketten');
  await readNow(p, 1);
  r = reading(p);
  await r.locator('#zm-value').fill('20');
  await r.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Z-1: Stand 20 kWh gespeichert.'), 'Techniker liest Z-1 ab');
  await open(p, 1);
  const td = detail(p);
  ok(await td.getByRole('button', { name: 'Zählerwechsel' }).count() === 0 && await td.getByRole('button', { name: 'Bearbeiten' }).count() === 0
    && await td.getByRole('button', { name: 'Löschen', exact: true }).count() === 0 && await td.getByRole('button', { name: 'Stilllegen' }).count() === 0, 'Techniker: kein Wechsel, Bearbeiten, Stilllegen, Löschen');
  ok(await td.getByRole('button', { name: /korrigieren$/ }).count() === 1 && await td.getByRole('button', { name: /^Ablesung vom .* löschen$/ }).count() === 1, 'Nur die eigene Ablesung: korrigieren und löschen');
  await td.getByRole('button', { name: /korrigieren$/ }).click();
  r = reading(p); await r.waitFor();
  ok(await r.getByRole('heading', { name: 'Ablesung korrigieren · Z-1' }).count() === 1 && await r.locator('#zm-value').inputValue() === '20', 'Korrigieren: Stand vorausgefüllt');
  await r.locator('#zm-value').fill('21');
  await r.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Z-1: Stand 21 kWh korrigiert.'), 'Eigene Ablesung korrigiert');
  d = await db(p);
  const mine = readsOf(d, 1).at(-1);
  ok(mine.value === 21 && mine.profile_id === 'e2' && mine.updated_at && meter(d, 1).last_value === 21, 'Daten: korrigiert, von Marco, letzter Stand 21');
  ok(await seen(td.getByText('(korrigiert)')), 'In der Tabelle als korrigiert markiert');
  await td.getByRole('button', { name: 'Schliessen' }).click();

  // Handy
  const m = await ctx.newPage(); watch(m); await m.setViewportSize({ width: 390, height: 844 });
  await m.goto(URL + '#/m/zaehler'); await m.waitForSelector('.zmlist');
  ok(!(await overflow(m)), 'Handy: Liste ohne seitliches Scrollen');
  await m.screenshot({ path: S + 'zm4-handy.png', fullPage: true });
  await readNow(m, 3);
  ok(!(await overflow(m)), 'Handy: Ablesen ohne seitliches Scrollen');
  await m.screenshot({ path: S + 'zm5-handy-ablesen.png' });
  await reading(m).getByRole('button', { name: 'Abbrechen' }).click();
  await open(m, 2);
  ok(!(await overflow(m)), 'Handy: Detail ohne seitliches Scrollen');
  await m.close();
  await logout(p);

  // ---------- Lernende ohne Modul ----------
  await login(p, 'Lernende', false);
  ok(await p.locator('.tiles a', { hasText: 'Zählerstände' }).count() === 0, 'Lernende: keine Kachel');
  await p.goto(URL + '#/m/zaehler');
  ok(await seen(p.getByText('Kein Zugriff')), 'Lernende: kein Zugriff');

  console.log(errors.length ? '\n' + errors.join('\n') : '\nAlles ok');
  await b.close(); srv.close();
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
