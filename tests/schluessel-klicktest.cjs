// Klicktest: Modul «Schlüssel» (0039_schluessel.sql). Admin: Kennzahlen (Tresor, ausgegeben, überfällig, verloren), Liste pro Objekt,
// Filter (Status, Objekt, Suche ohne Umlaute), neuen Schlüssel erfassen (Pflichtfeld, Objekt und Einsatzort, Nummer von der Datenbank)
// mit Übernahme vom Kunden samt Unterschrift, an Mitarbeitende ausgeben mit Rückgabe-Vorschlag und Unterschrift, Quittung (PDF), an eine
// externe Person ausgeben, zurück in den Tresor, verloren melden und gefunden, dem Kunden zurückgeben, Inventur, CSV, Liste und Etiketten
// (PDF), Etikett scannen (Nummer eintippen), Link #/s/ID, löschen (nicht, solange er ausgegeben ist). Techniker: sieht seine Schlüssel
// (überfällig), legt zurück, übergibt an eine Kollegin, erfasst und gibt nichts aus. Lernende ohne Modul: keine Kachel, kein Zugriff.
// Handy ohne seitliches Scrollen.
// Start: npm run build:demo && node tests/schluessel-klicktest.cjs   (Bildschirmfotos: SHOTS=<ordner>)
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };
const srv = http.createServer((q, s) => {
  let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s);
}).listen(4968);
const URL = 'http://localhost:4968/index.html';
const S = (process.env.SHOTS || os.tmpdir()) + '/';
const KEY = 'trick2-demo-v27';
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
const count = async (p) => Number((await p.locator('.toolbar .muted.small', { hasText: /Schlüssel/ }).first().innerText()).split(' ')[0]);
const items = (p) => p.locator('.kylist > li');
const item = (p, no) => items(p).filter({ has: p.locator('.kyno', { hasText: new RegExp('^S-' + no + '$') }) });
const dlg = (p, title) => p.getByRole('dialog', { name: title });
const detail = (p) => p.getByRole('dialog').filter({ has: p.locator('ol.dflog') });
const hand = (p) => p.getByRole('dialog').filter({ has: p.locator('fieldset.kypick') });
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
const key = (d, no) => d.data.key_items.find((k) => k.no === no);
const open = async (p, no) => { await p.getByRole('button', { name: `Schlüssel S-${no} öffnen` }).click(); await detail(p).waitFor(); };
/** Unterschrift mit der Maus auf das Feld zeichnen */
async function sign(p, label) {
  const c = p.getByRole('dialog').locator(`canvas[aria-label="${label}"]`);
  await c.scrollIntoViewIfNeeded();
  const b = await c.boundingBox();
  await p.mouse.move(b.x + 20, b.y + b.height * 0.6); await p.mouse.down();
  for (let i = 1; i <= 12; i++) await p.mouse.move(b.x + 20 + i * 14, b.y + b.height * (i % 2 ? 0.3 : 0.7), { steps: 3 });
  await p.mouse.up();
}

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true, locale: 'de-CH', timezoneId: 'Europe/Zurich' });
  const p = await ctx.newPage(); watch(p);

  // ---------- Admin: Übersicht ----------
  await login(p, 'Firmen-Admin');
  ok(await p.locator('.tiles a', { hasText: 'Schlüssel' }).count() === 1, 'Kachel «Schlüssel»');
  await p.locator('.tiles a', { hasText: 'Schlüssel' }).click();
  await p.waitForSelector('.kylist');
  let d = await db(p);
  ok(d.data.key_items.length === 10, '10 Schlüssel im Demo');
  ok(await kpi(p, 'Im Tresor') === '5' && await kpi(p, 'Ausgegeben') === '3' && await kpi(p, 'Überfällig') === '1' && await kpi(p, 'Verloren') === '1',
    'Kennzahlen: 5 im Tresor, 3 ausgegeben, 1 überfällig, 1 verloren');
  ok(await count(p) === 9 && await items(p).count() === 9 && await item(p, 8).count() === 0, 'Liste: 9 Schlüssel; der dem Kunden zurückgegebene (S-8) erst mit dem Filter');
  ok(await seen(p.locator('section.kyobj', { hasText: 'Hotel Seeblick AG · Hauptgebäude' })) && await seen(p.locator('section.kyobj', { hasText: 'Ohne Objekt' })), 'Gruppen pro Objekt, auch «Ohne Objekt»');
  ok(await item(p, 5).locator('.pill', { hasText: 'Überfällig' }).count() === 1 && /überfällig seit/.test(await item(p, 5).innerText()), 'S-5: überfällig, mit «überfällig seit»');
  ok(/Bei Elektro Meier AG, Herr Kunz/.test(await item(p, 6).innerText()), 'S-6: bei einer externen Firma');
  await p.screenshot({ path: S + 'ky1-liste.png', fullPage: true });

  // Filter
  await p.getByRole('button', { name: '1 überfällige Schlüssel anzeigen' }).click();
  ok(await count(p) === 1 && await item(p, 5).count() === 1, 'Kennzahl «Überfällig» filtert: nur S-5');
  await p.getByRole('button', { name: 'Filter zurücksetzen' }).click();
  await p.locator('#kf-q').fill('tiefgarage');
  ok(await count(p) === 1 && await item(p, 7).count() === 1, 'Suche «tiefgarage»: S-7');
  await p.locator('#kf-q').fill('schlusseltresor buro');
  ok(await count(p) === 7, 'Suche ohne Umlaute im Fach: «schlusseltresor buro» findet 7 (' + await count(p) + ')');
  await p.getByRole('button', { name: 'Filter zurücksetzen' }).click();
  await p.locator('#kf-obj').selectOption({ label: 'Hotel Seeblick AG' });
  ok(await count(p) === 3, 'Objekt Hotel Seeblick: 3 Schlüssel');
  await p.locator('#kf-obj').selectOption('ohne');
  ok(await count(p) === 1 && await item(p, 10).count() === 1, 'Ohne Objekt: S-10');
  await p.getByRole('button', { name: 'Filter zurücksetzen' }).click();
  await p.locator('#kf-status').selectOption('kunde');
  ok(await count(p) === 1 && await item(p, 8).count() === 1, 'Status «Beim Kunden»: S-8');
  ok(await item(p, 8).locator('.pill', { hasText: 'Beim Kunden' }).count() === 1 && /Beim Kunden \(Frau Huber\)/.test(await item(p, 8).innerText()), 'S-8: beim Kunden (Frau Huber)');
  await p.getByRole('button', { name: 'Filter zurücksetzen' }).click();

  // ---------- Neuer Schlüssel mit Übernahme vom Kunden ----------
  await p.locator('.kybar').getByRole('button', { name: 'Neuer Schlüssel' }).click();
  const nd = dlg(p, 'Neuer Schlüssel');
  await nd.waitFor();
  await nd.getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(nd.getByText('Bitte eine Bezeichnung angeben')), 'Ohne Bezeichnung: Hinweis');
  ok(await nd.getByRole('checkbox', { name: /Übernahme vom Kunden quittieren/ }).isDisabled(), 'Quittung vom Kunden erst mit Objekt');
  await nd.locator('#ky-label').fill('Claude-Test Schlüsselbund Lager');
  await nd.locator('#ky-kind').selectOption({ label: 'Schlüsselbund' });
  await nd.locator('#ky-qty').fill('2');
  await nd.locator('#ky-cust').selectOption({ label: 'Logistikzentrum Nord AG' });
  await nd.locator('#ky-site').selectOption({ label: 'Areal Industriestrasse' });
  await nd.locator('#ky-storage').fill('Schlüsseltresor Zentrale, Fach 9');
  ok(await nd.getByRole('checkbox', { name: /Übernahme vom Kunden quittieren/ }).isChecked(), 'Mit Objekt: Quittung vom Kunden vorgewählt');
  await nd.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'S-11 erfasst. Schreiben Sie diese Nummer auf das Etikett.'), 'Erfasst als S-11');
  const vom = hand(p);
  ok(await seen(p.getByRole('dialog', { name: 'Schlüssel vom Kunden übernehmen' })) && await vom.getByRole('checkbox', { name: /S-11/ }).isChecked(), 'Danach: Übernahme vom Kunden mit S-11 angekreuzt');
  await sign(p, 'Unterschrift Kunde');
  await vom.getByRole('button', { name: 'Übernehmen' }).click();
  ok(await seen(vom.getByText('Bitte den Namen der Person angeben, die unterschreibt')), 'Unterschrift ohne Namen: Hinweis');
  await vom.locator('#kh-signer').fill('Claude-Test Hans Lager');
  await vom.getByRole('button', { name: 'Übernehmen' }).click();
  ok(await seen(p.getByText('S-11 vom Kunden übernommen.')), 'S-11 vom Kunden übernommen');
  const q1 = await opened(p, () => p.getByRole('dialog').getByRole('button', { name: 'Quittung (PDF)' }).click());
  ok(q1 && q1.head === '%PDF-' && q1.size > 2000, 'Quittung (PDF) der Übernahme');
  await p.getByRole('dialog').getByRole('button', { name: 'Fertig' }).click();
  d = await db(p);
  const k11 = key(d, 11);
  ok(k11 && k11.status === 'da' && k11.qty === 2 && k11.kind === 'bund' && k11.object_name === 'Logistikzentrum Nord AG · Areal Industriestrasse' && k11.created_by === 'a1',
    'Daten: S-11 im Tresor, Bund, 2 Stück, Objekt als Text, erfasst von a1');
  const vm = d.data.key_moves.filter((m) => m.key_id === k11.id);
  ok(vm.some((m) => m.kind === 'neu') && vm.some((m) => m.kind === 'vom_kunden' && m.signer === 'Claude-Test Hans Lager' && !!m.sign_path && !!m.batch), 'Verlauf: erfasst, vom Kunden übernommen mit Unterschrift');

  // ---------- Ausgeben an Mitarbeitende ----------
  await open(p, 11);
  ok(await seen(detail(p).getByText('Im Tresor · Schlüsseltresor Zentrale, Fach 9')), 'Detail: im Tresor mit Fach');
  ok(await detail(p).getByRole('button', { name: 'Löschen' }).count() === 1, 'Im Tresor: löschen möglich');
  await detail(p).getByRole('button', { name: 'Ausgeben' }).click();
  const out = hand(p);
  await out.waitFor();
  ok(await out.getByRole('checkbox', { name: /S-11/ }).isChecked(), 'Ausgeben: S-11 vorgewählt');
  await out.getByRole('button', { name: 'Ausgeben', exact: true }).click();
  ok(await seen(out.getByText('Bitte wählen, wer den Schlüssel erhält')), 'Ohne Person: Hinweis');
  const opts = await out.locator('#kh-to option').allInnerTexts();
  ok(opts.includes('Marco Keller') && opts.includes('Sandra Meier') && opts.includes('Reto Meier (ich)') && !opts.some((o) => /Lea Brunner|Nina Roth/.test(o)),
    'Nur Personen mit dem Modul (' + opts.join(', ') + ')');
  await out.locator('#kh-to').selectOption({ label: 'Marco Keller' });
  await out.locator('.kydue').getByRole('button').nth(1).click();
  ok((await out.locator('#kh-due').inputValue()).length === 16, 'Rückgabe-Vorschlag setzt Datum und Zeit');
  await out.locator('#kh-note').fill('Claude-Test Nachtdienst');
  await sign(p, 'Unterschrift Empfänger');
  ok(await out.locator('#kh-signer').inputValue() === 'Marco Keller', 'Name zur Unterschrift vorgeschlagen');
  await out.getByRole('button', { name: 'Ausgeben', exact: true }).click();
  ok(await seen(p.getByText('S-11 an Marco Keller ausgegeben.')), 'S-11 an Marco Keller ausgegeben');
  const q2 = await opened(p, () => dlg(p, 'Schlüssel ausgeben').getByRole('button', { name: 'Quittung (PDF)' }).click());
  ok(q2 && q2.head === '%PDF-', 'Quittung (PDF) der Ausgabe');
  await dlg(p, 'Schlüssel ausgeben').getByRole('button', { name: 'Fertig' }).click();
  ok(await kpi(p, 'Ausgegeben') === '4' && await kpi(p, 'Im Tresor') === '5', 'Kennzahlen nachgeführt: 4 ausgegeben');
  ok(await detail(p).isVisible(), 'Nach der Ausgabe: zurück im Schlüssel S-11');
  ok(await seen(detail(p).getByText(/Bei Marco Keller · seit/)) && await seen(detail(p).locator('ol.dflog li', { hasText: 'Ausgegeben an Marco Keller' }).getByText(/unterschrieben von Marco Keller/)),
    'Detail: bei Marco Keller; Verlauf mit Unterschrift');
  ok(await detail(p).getByRole('button', { name: 'Löschen' }).count() === 0, 'Ausgegeben: nicht löschbar');
  ok(await detail(p).locator('ol.dflog').getByRole('button', { name: 'Quittung (PDF)' }).count() === 2, 'Quittung auch später im Verlauf (2 Übergaben)');
  await p.screenshot({ path: S + 'ky2-detail.png' });
  await detail(p).getByRole('button', { name: 'Schliessen' }).click();

  // ---------- An eine externe Person, mehrere auf einmal ----------
  await p.locator('.kybar').getByRole('button', { name: 'Ausgeben' }).click();
  const ext = hand(p);
  await ext.waitFor();
  ok(await ext.locator('label.check').count() === 5, 'Zur Wahl: die 5 Schlüssel im Tresor');
  await ext.locator('#kh-obj').selectOption({ label: 'Hotel Seeblick AG' });
  ok(await ext.locator('label.check').count() === 2, 'Objekt wählen grenzt ein: 2 im Hotel');
  await ext.locator('label.check').nth(0).click(); await ext.locator('label.check').nth(1).click();
  await ext.getByRole('radio', { name: 'Externe Person' }).click();
  await ext.getByRole('button', { name: 'Ausgeben', exact: true }).click();
  ok(await seen(ext.getByText('Bitte Name und Firma der Person angeben')), 'Externe Person ohne Name: Hinweis');
  await ext.locator('#kh-ext').fill('Claude-Test Sanitär AG, Herr Roth');
  await ext.getByRole('button', { name: 'Ausgeben', exact: true }).click();
  ok(await seen(p.getByText('S-1, S-3 an Claude-Test Sanitär AG, Herr Roth ausgegeben.')), 'S-1 und S-3 auf einer Quittung an eine externe Firma');
  await p.getByRole('dialog').getByRole('button', { name: 'Fertig' }).click();
  d = await db(p);
  const ex = d.data.key_moves.filter((m) => m.kind === 'ausgabe' && m.to_name === 'Claude-Test Sanitär AG, Herr Roth');
  ok(ex.length === 2 && ex[0].batch === ex[1].batch && !ex[0].to_id && key(d, 1).status === 'aus' && key(d, 1).holder_id === null, 'Daten: gleiche Quittungsnummer, ohne Person im Team');

  // ---------- Zurück, verloren, gefunden, Kunde ----------
  await open(p, 3);
  await detail(p).getByRole('button', { name: 'Zurück in den Tresor' }).click();
  await detail(p).locator('#ky-note').fill('Claude-Test in Fach 2');
  await detail(p).locator('form.wbvoid').getByRole('button', { name: 'Zurück in den Tresor' }).click();
  ok(await toast(p, 'S-3 ist zurück im Tresor.'), 'S-3 zurück im Tresor');
  await detail(p).getByRole('button', { name: 'Verloren melden' }).click();
  await detail(p).locator('form.wbvoid').getByRole('button', { name: 'Verloren melden' }).click();
  ok(await seen(detail(p).getByText('Bitte kurz beschreiben')), 'Verloren ohne Beschreibung: Hinweis');
  await detail(p).locator('#ky-note').fill('Claude-Test im Hotelgarten verloren');
  await detail(p).locator('form.wbvoid').getByRole('button', { name: 'Verloren melden' }).click();
  ok(await toast(p, 'S-3 als verloren gemeldet'), 'S-3 als verloren gemeldet');
  ok(await seen(detail(p).locator('.pill', { hasText: 'Verloren' })) && await kpi(p, 'Verloren') === '2', 'Status und Kennzahl «Verloren»');
  await detail(p).getByRole('button', { name: 'Gefunden' }).click();
  await detail(p).locator('form.wbvoid').getByRole('button', { name: 'Gefunden' }).click();
  ok(await toast(p, 'S-3 ist wieder im Tresor.'), 'S-3 gefunden, wieder im Tresor');
  await detail(p).getByRole('button', { name: 'Dem Kunden zurückgeben' }).click();
  const an = p.getByRole('dialog', { name: 'Schlüssel dem Kunden zurückgeben' });
  await an.waitFor();
  await an.getByRole('button', { name: 'Zurückgeben' }).click();
  ok(await seen(p.getByText('S-3 dem Kunden zurückgegeben.')), 'S-3 dem Kunden zurückgegeben');
  await an.getByRole('button', { name: 'Fertig' }).click();
  await detail(p).getByRole('button', { name: 'Schliessen' }).click();
  d = await db(p);
  ok(['rueckgabe', 'verloren', 'gefunden', 'an_kunde'].every((k) => d.data.key_moves.some((m) => m.key_id === key(d, 3).id && m.kind === k)) && key(d, 3).status === 'kunde',
    'Verlauf S-3: zurück, verloren, gefunden, an Kunde; jetzt beim Kunden');

  // ---------- Inventur ----------
  await p.locator('.kybar').getByRole('button', { name: 'Inventur' }).click();
  const inv = dlg(p, 'Inventur');
  await inv.waitFor();
  const inSafe = await inv.locator('label.check').count();
  await inv.getByRole('button', { name: 'Alle ankreuzen' }).click();
  await inv.locator('label.check').first().click();
  await inv.getByRole('button', { name: 'Inventur abschliessen' }).click();
  ok(await toast(p, `${inSafe - 1} Schlüssel als vorhanden bestätigt. 1 nicht gefunden`), `Inventur: ${inSafe - 1} vorhanden, 1 nicht gefunden`);
  d = await db(p);
  ok(d.data.key_items.filter((k) => k.status === 'da' && k.checked_at && Date.now() - Date.parse(k.checked_at) < 60000).length === inSafe - 1, 'Daten: Inventur-Zeit gesetzt');

  // ---------- CSV, PDF, Etiketten ----------
  const shownN = await count(p);
  const [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'CSV' }).click()]);
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  ok(/^﻿/.test(csv) && csv.split('\n').filter(Boolean).length === shownN + 1 && /S-11;Claude-Test Schlüsselbund Lager/.test(csv) && !/S-8;/.test(csv),
    `CSV der angezeigten ${shownN} Schlüssel mit Kopfzeile (ohne die beim Kunden)`);
  const lp = await opened(p, () => p.getByRole('button', { name: 'Liste (PDF)' }).click());
  ok(lp && lp.head === '%PDF-', 'Schlüsselliste (PDF)');
  const ep = await opened(p, () => p.getByRole('button', { name: 'Etiketten (PDF)' }).click());
  ok(ep && ep.head === '%PDF-', 'Etiketten mit QR-Code (PDF)');

  // ---------- Etikett scannen, Link ----------
  await p.locator('.kybar').getByRole('button', { name: 'Etikett scannen' }).click();
  const sc = p.getByRole('dialog').filter({ has: p.locator('#scan-code') });
  await sc.locator('#scan-code').fill('ABC');
  await sc.getByRole('button', { name: 'Erfassen' }).click();
  ok(await seen(sc.getByText('Bitte die Nummer vom Etikett eingeben')), 'Falsche Eingabe: Hinweis');
  await sc.locator('#scan-code').fill('s 5');
  await sc.getByRole('button', { name: 'Erfassen' }).click();
  ok(await seen(p.getByRole('dialog', { name: 'S-5 · Fernbedienung Tor 3' })), 'Nummer «s 5» eingetippt: S-5 öffnet sich');
  await detail(p).getByRole('button', { name: 'Schliessen' }).click();
  await p.goto(URL + '#/s/' + key(d, 9).id);
  ok(await seen(p.getByRole('dialog', { name: 'S-9 · Hintereingang Produktion' })), 'Link #/s/ID (QR-Code des Etiketts) öffnet den Schlüssel');

  // ---------- Löschen ----------
  await detail(p).getByRole('button', { name: 'Löschen' }).click();
  await p.getByRole('dialog', { name: 'Bitte bestätigen' }).getByRole('button', { name: 'Löschen' }).click();
  ok(await toast(p, 'S-9 gelöscht.'), 'S-9 gelöscht');
  const k9 = key(d, 9).id;
  d = await db(p);
  ok(!key(d, 9) && !d.data.key_moves.some((m) => m.key_id === k9), 'Daten: S-9 mit dem Verlauf weg');
  await logout(p);

  // ---------- Techniker ----------
  await login(p, 'Techniker', false);
  ok(await p.locator('.tiles a', { hasText: 'Schlüssel' }).count() === 1, 'Techniker: Kachel «Schlüssel»');
  await p.goto(URL + '#/m/schluessel'); await p.waitForSelector('.kylist');
  ok(await p.locator('.kybar').getByRole('button', { name: 'Neuer Schlüssel' }).count() === 0 && await p.locator('.kybar').getByRole('button', { name: 'Ausgeben' }).count() === 0
    && await p.getByRole('button', { name: 'CSV' }).count() === 0, 'Techniker: nichts erfassen, nicht ausgeben, kein CSV');
  ok(await seen(p.locator('.dfmine', { hasText: 'Sie haben 2 Schlüssel' })) && await seen(p.locator('.dfmine .kylate', { hasText: 'Rückgabe überfällig' })), 'Hinweis: 2 Schlüssel bei mir, einer überfällig');
  await p.locator('.dfmine').getByRole('button', { name: 'Anzeigen' }).click();
  ok(await count(p) === 2 && await items(p).locator('.pill', { hasText: 'Bei mir' }).count() === 2, 'Nur meine 2 Schlüssel');
  await open(p, 5);
  ok(await detail(p).getByRole('button', { name: 'Bearbeiten' }).count() === 0 && await detail(p).getByRole('button', { name: 'Löschen' }).count() === 0, 'Techniker: nicht bearbeiten, nicht löschen');
  await detail(p).getByRole('button', { name: 'Zurück in den Tresor' }).click();
  await detail(p).locator('form.wbvoid').getByRole('button', { name: 'Zurück in den Tresor' }).click();
  ok(await toast(p, 'S-5 ist zurück im Tresor.'), 'Techniker legt S-5 zurück');
  await detail(p).getByRole('button', { name: 'Schliessen' }).click();
  await open(p, 11);
  await detail(p).getByRole('button', { name: 'Übergeben' }).click();
  const pass = p.getByRole('dialog', { name: 'Schlüssel übergeben' });
  await pass.waitFor();
  const popts = await pass.locator('#kh-to option').allInnerTexts();
  ok(!popts.some((o) => o.startsWith('Marco Keller')), 'Übergeben: nicht an sich selbst');
  await pass.locator('#kh-to').selectOption({ label: 'Sandra Meier' });
  await pass.locator('#kh-note').fill('Claude-Test Schichtwechsel');
  await pass.getByRole('button', { name: 'Übergeben', exact: true }).click();
  ok(await seen(p.getByText('S-11 an Sandra Meier übergeben.')), 'Techniker übergibt S-11 an Sandra Meier');
  await pass.getByRole('button', { name: 'Fertig' }).click();
  ok(await seen(detail(p).getByText(/Bei Sandra Meier · seit/)) && await detail(p).getByRole('button', { name: 'Zurück in den Tresor' }).count() === 0,
    'Detail gleich nachgeführt: bei Sandra Meier, Marco kann ihn nicht mehr zurücklegen');
  await detail(p).getByRole('button', { name: 'Schliessen' }).click();
  d = await db(p);
  ok(key(d, 11).holder_id === 'e1' && key(d, 5).status === 'da' && d.data.key_moves.some((m) => m.kind === 'uebergabe' && m.from_name === 'Marco Keller' && m.to_name === 'Sandra Meier'),
    'Daten: S-11 bei Sandra Meier, S-5 im Tresor, Übergabe im Verlauf');

  // Handy
  const m = await ctx.newPage(); watch(m); await m.setViewportSize({ width: 390, height: 844 });
  await m.goto(URL + '#/m/schluessel'); await m.waitForSelector('.kylist');
  ok(!(await overflow(m)), 'Handy: Liste ohne seitliches Scrollen');
  await m.screenshot({ path: S + 'ky3-handy.png', fullPage: true });
  ok(await m.getByRole('button', { name: 'Schlüssel S-4 öffnen' }).count() === 0, 'Handy: ohne Extra-Knopf, die Bezeichnung öffnet');
  await item(m, 4).locator('.kymain > .linkbtn').click(); await detail(m).waitFor();
  ok(!(await overflow(m)), 'Handy: Detail ohne seitliches Scrollen');
  await m.close();
  await logout(p);

  // ---------- Lernende ohne Modul ----------
  await login(p, 'Lernende', false);
  ok(await p.locator('.tiles a', { hasText: 'Schlüssel' }).count() === 0, 'Lernende: keine Kachel');
  await p.goto(URL + '#/m/schluessel');
  ok(await seen(p.getByText('Kein Zugriff')), 'Lernende: kein Zugriff');

  console.log(errors.length ? '\n' + errors.join('\n') : '\nAlles ok');
  await b.close(); srv.close();
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
