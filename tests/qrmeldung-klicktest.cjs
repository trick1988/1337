// Klicktest: Mängel per QR-Code melden, ohne Anmeldung (0046_qr_meldung.sql, Edge Function trick2-meldung).
// Büro: Reiter «QR-Codes» mit den Meldepunkten, Neuer QR-Code (Kunde, Einsatzort, Name, Ort, Kategorie), Plakat als PDF (einzeln, alle),
// Link kopieren und Testen, Meldungen eines QR-Codes in der Liste, Ausschalten, Löschen (Meldungen bleiben).
// Öffentliche Seite #/melden/<schlüssel>: Formular mit Name des Objekts, Pflichtfeld, Foto, freiwilligen Angaben, Dank mit Nummer,
// Spam-Schutz (zu schnell, verstecktes Feld), Grenze pro Stunde, ausgeschalteter und unbekannter QR-Code. Meldung im Büro: «Neu»,
// Hinweis «QR-Code», meldende Person und Kontakt. Techniker ohne «bearbeiten»: kein Reiter. Handy ohne seitliches Scrollen.
// Start: npm run build:demo && node tests/qrmeldung-klicktest.cjs   (Bildschirmfotos: SHOTS=<ordner>)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };
const srv = http.createServer((q, s) => {
  let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s);
}).listen(4961);
const URL = 'http://localhost:4961/index.html';
const SHOTS = process.env.SHOTS ? process.env.SHOTS + '/' : null;
const KEY = 'trick2-demo-v31';
const TOK = 'hxpkr4wdgm2tqa7c';
const PHOTO = path.join(__dirname, 'fixtures', 'bestellliste-foto.jpg');
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const watch = (p) => { p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_|net::/.test(m.text())) errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const toast = (p, want) => seen(p.locator('.toast.on', { hasText: want }));
const db = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: SHOTS + name + '.png', fullPage: true }); };
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
async function login(p, label, reset = true) {
  await p.goto(URL); if (reset) { await p.evaluate(() => localStorage.clear()); await p.reload(); }
  await p.getByRole('button', { name: new RegExp('^' + label) }).click(); await p.waitForSelector('.tiles');
}
async function logout(p) {
  await p.getByRole('button', { name: 'Benutzermenü' }).click();
  await p.locator('.menu').getByRole('button', { name: 'Abmelden' }).click(); await p.waitForSelector('text=Demo-Zugänge');
}
// Geöffnete Datei abfangen: window.open liefert ein Fenster, dessen Adresse wir lesen
async function opened(p, click) {
  await p.evaluate(() => { window.__w = { location: { href: '' }, close() {} }; window.open = () => window.__w; });
  await click();
  await p.waitForFunction(() => window.__w.location.href.startsWith('blob:'), null, { timeout: 20000 }).catch(() => {});
  return p.evaluate(async () => { const u = window.__w.location.href; if (!u) return null; const t = await (await fetch(u)).text(); return { head: t.slice(0, 5), pages: (t.match(/\/Type\s*\/Page[^s]/g) || []).length }; });
}
const qrTab = (p) => p.getByRole('tab', { name: 'QR-Codes', exact: true });
const item = (p, name) => p.locator('ul.qrlist > li', { hasText: name });
// Öffentliches Formular ausfüllen; wait: Millisekunden vor dem Absenden (unter 2 s gilt als Programm)
async function fill(q, { title, room = '', desc = '', name = '', contact = '', photo = false, wait = 2300 }) {
  await q.locator('#qr-title').fill(title);
  if (room) await q.locator('#qr-room').fill(room);
  if (desc) await q.locator('#qr-desc').fill(desc);
  if (photo) { await q.locator('label.filebtn', { hasText: 'Bild wählen' }).locator('input[type=file]').setInputFiles(PHOTO); await seen(q.locator('.dfthumb img')); }
  if (name) await q.locator('#qr-name').fill(name);
  if (contact) await q.locator('#qr-contact').fill(contact);
  await q.waitForTimeout(wait);
  await q.getByRole('button', { name: 'Meldung senden' }).click();
}

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.route('**/vectortiles*.geo.admin.ch/**', (r) => r.abort());
  const p = await ctx.newPage(); watch(p);

  // ---------- Büro: Reiter «QR-Codes» ----------
  await login(p, 'Firmen-Admin');
  await p.goto(URL + '#/m/maengel'); await p.waitForSelector('table[aria-label="Meldungen"]');
  ok(await seen(p.locator('tr', { hasText: 'Händetrockner im Herren-WC defekt' }).locator('.pill', { hasText: 'QR-Code' })), 'Liste: Meldung per QR-Code hat den Hinweis «QR-Code»');
  await qrTab(p).click();
  ok(await seen(p.getByRole('heading', { name: 'Mängel per QR-Code melden' })), 'QR-Codes: Erklärung oben');
  ok(await seen(item(p, 'Logistikzentrum – Garderoben und WC')) && await seen(item(p, 'Personalhaus – Waschküche')) && await p.locator('ul.qrlist > li').count() === 2, 'QR-Codes: beide Meldepunkte der Demo');
  ok(await seen(item(p, 'Logistikzentrum').getByRole('button', { name: /^1 Meldung/ })), 'QR-Codes: Anzahl Meldungen pro QR-Code');
  ok(await seen(item(p, 'Personalhaus').locator('text=Noch keine Meldungen')), 'QR-Codes: «Noch keine Meldungen»');
  ok((await item(p, 'Logistikzentrum').getByRole('link', { name: 'Testen' }).getAttribute('href')).endsWith('#/melden/' + TOK), 'Testen: Link auf die Meldeseite');
  await shot(p, 'qr-buero');

  // Meldungen eines QR-Codes in der Liste
  await item(p, 'Logistikzentrum').getByRole('button', { name: /^1 Meldung/ }).click();
  ok(await seen(p.locator('.pill', { hasText: 'QR-Code «Logistikzentrum – Garderoben und WC»' })), 'Meldungen des QR-Codes: Filter wird angezeigt');
  ok(await p.locator('table[aria-label="Meldungen"] tbody tr').count() === 1, 'Meldungen des QR-Codes: nur diese Meldung');

  // Neuer QR-Code
  await qrTab(p).click();
  await p.getByRole('button', { name: 'Neuer QR-Code' }).first().click();
  const dlg = p.getByRole('dialog', { name: 'Neuer QR-Code' });
  await dlg.getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(dlg.locator('.err', { hasText: 'Bitte einen Namen angeben' })), 'Neuer QR-Code: Name ist Pflicht');
  const cust = await p.locator('#qp-cust option').evaluateAll((o) => o.map((x) => [x.value, x.textContent]));
  const withSite = cust.find(([, t]) => t === 'Gemeinde Seuzach') || cust[1];
  await p.locator('#qp-cust').selectOption(withSite[0]);
  ok((await p.locator('#qp-name').inputValue()) === withSite[1], 'Neuer QR-Code: Name aus dem Kunden vorgeschlagen');
  if (await p.locator('#qp-site option').count() > 1) {
    await p.locator('#qp-site').selectOption({ index: 1 });
    ok((await p.locator('#qp-name').inputValue()).startsWith(withSite[1] + ' – '), 'Neuer QR-Code: Name mit Einsatzort');
  }
  await p.locator('#qp-name').fill('Schulhaus Rietacker – Turnhalle');
  await p.locator('#qp-place').fill('Schulweg 1, 8409 Winterthur');
  await p.locator('#qp-cat').selectOption('Sanitär / Wasser');
  await dlg.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'QR-Code angelegt'), 'Neuer QR-Code: gespeichert');
  let d = await db(p);
  const np = d.data.defect_points.find((x) => x.name === 'Schulhaus Rietacker – Turnhalle');
  ok(np && /^[a-z2-9]{16}$/.test(np.token) && !/[ilo01]/.test(np.token) && np.active === true && np.category === 'Sanitär / Wasser', 'Neuer QR-Code: Schlüssel mit 16 Zeichen, eingeschaltet, Kategorie');
  ok(np && Math.abs(np.lat - 47.50569) < 0.01 && Math.abs(np.lng - 8.78084) < 0.01, 'Neuer QR-Code: Standort für die Karte gefunden');
  ok(await item(p, 'Schulhaus Rietacker').count() === 1, 'Neuer QR-Code: in der Liste');

  // Bearbeiten
  await p.getByRole('button', { name: 'Schulhaus Rietacker – Turnhalle bearbeiten' }).click();
  await p.locator('#qp-name').fill('Schulhaus Rietacker – Garderoben');
  await p.getByRole('dialog', { name: 'QR-Code bearbeiten' }).getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'QR-Code gespeichert') && await seen(item(p, 'Schulhaus Rietacker – Garderoben')), 'Bearbeiten: Name geändert');
  d = await db(p);
  ok(d.data.defect_points.find((x) => x.id === np.id).token === np.token, 'Bearbeiten: Schlüssel bleibt (Plakat gilt weiter)');

  // Plakate
  let pdf = await opened(p, () => item(p, 'Schulhaus Rietacker').getByRole('button', { name: 'Plakat' }).click());
  ok(pdf && pdf.head === '%PDF-' && pdf.pages === 1, 'Plakat: PDF mit einer Seite');
  pdf = await opened(p, () => p.getByRole('button', { name: 'Alle Plakate (PDF)' }).click());
  ok(pdf && pdf.head === '%PDF-' && pdf.pages === 3, 'Alle Plakate: eine Seite pro QR-Code');
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'http://localhost:4961' });
  await item(p, 'Personalhaus').getByRole('button', { name: 'Link kopieren' }).click();
  ok(await toast(p, 'Link kopiert'), 'Link kopieren: Bestätigung');
  ok((await p.evaluate(() => navigator.clipboard.readText())).endsWith('#/melden/w9mbt5kfqv3znh8e'), 'Link kopieren: Link in der Zwischenablage');

  // ---------- Öffentliche Seite (ohne Anmeldung) ----------
  await logout(p);
  const q = await ctx.newPage(); watch(q);
  await q.goto(URL + '#/melden/' + TOK);
  ok(await seen(q.getByRole('heading', { name: 'Mangel melden' })), 'Meldeseite: öffnet ohne Anmeldung');
  ok(await seen(q.locator('.qrhead', { hasText: 'Logistikzentrum – Garderoben und WC' })) && await seen(q.locator('.qrhead', { hasText: 'Industriestrasse 40, 8404 Winterthur' })), 'Meldeseite: Name und Ort des QR-Codes');
  ok(await q.locator('.qrhead .qrco, .qrhead .qrlogo').count() === 1, 'Meldeseite: Firma oder Logo oben');
  ok(await q.locator('#qr-cat option').count() > 3, 'Meldeseite: Auswahl der Art des Mangels');
  ok(await q.locator('.tiles, nav').count() === 0, 'Meldeseite: nichts von der App sichtbar');
  ok(await q.locator('#qr-web').evaluate((e) => { const r = e.getBoundingClientRect(); return r.right < 0 || r.width <= 1; }) && (await q.locator('.qrhp').getAttribute('aria-hidden')) === 'true', 'Meldeseite: verstecktes Feld ist nicht sichtbar');
  await q.getByRole('button', { name: 'Meldung senden' }).click();
  ok(await seen(q.locator('.err', { hasText: 'Bitte kurz beschreiben, was defekt ist.' })), 'Meldeseite: «Was ist defekt?» ist Pflicht');
  await q.locator('#qr-title').fill('Lavabo verstopft'); await q.locator('#qr-contact').fill('12345');
  await q.getByRole('button', { name: 'Meldung senden' }).click();
  ok(await seen(q.locator('.err', { hasText: 'Bitte Telefon (mit Vorwahl) oder E-Mail prüfen.' })), 'Meldeseite: Kontakt wird geprüft');
  await q.locator('#qr-contact').fill('');
  await shot(q, 'qr-formular');
  await fill(q, { title: 'Lavabo im Damen-WC verstopft', room: 'Damen-WC, 1. Stock', desc: 'Wasser läuft nicht ab.\nRiecht unangenehm.', name: 'Lea Meier', contact: 'lea.meier@example.ch', photo: true });
  ok(await seen(q.getByRole('heading', { name: 'Vielen Dank für Ihre Meldung!' })), 'Meldeseite: Dank nach dem Senden');
  const noTxt = await q.locator('.qrdone b', { hasText: /^M-\d+$/ }).innerText().catch(() => '');
  ok(/^M-\d+$/.test(noTxt), 'Meldeseite: Nummer der Meldung ' + noTxt);
  ok(await seen(q.locator('.qrdone', { hasText: 'Bei Rückfragen melden wir uns bei Ihnen.' })), 'Meldeseite: Hinweis auf Rückfrage (mit Kontakt)');
  await shot(q, 'qr-danke');
  d = await db(q);
  const m = d.data.defects.find((x) => x.title === 'Lavabo im Damen-WC verstopft');
  const pt = d.data.defect_points.find((x) => x.token === TOK);
  ok(m && m.source === 'qr' && m.status === 'neu' && m.point_id === pt.id && m.created_by === null && m.assignee_id === null, 'Meldung: «neu», per QR-Code, ohne Person und Zuteilung');
  ok(m && m.place === 'Industriestrasse 40, 8404 Winterthur – Damen-WC, 1. Stock' && m.customer_id === pt.customer_id && m.lat === pt.lat, 'Meldung: Ort, Kunde und Standort vom QR-Code');
  ok(m && m.reporter_name === 'Lea Meier' && m.reporter_contact === 'lea.meier@example.ch' && m.description === 'Wasser läuft nicht ab.\nRiecht unangenehm.', 'Meldung: Beschreibung und meldende Person');
  ok(m && 'M-' + m.no === noTxt, 'Meldung: gleiche Nummer wie auf der Dankesseite');
  ok(m && d.data.defect_photos.filter((x) => x.defect_id === m.id && x.phase === 'meldung').length === 1, 'Meldung: Foto gespeichert');
  ok(m && d.data.defect_events.some((x) => x.defect_id === m.id && x.kind === 'erfasst' && x.person_name === 'Lea Meier' && /per QR-Code/.test(x.text)), 'Meldung: Verlauf «per QR-Code»');

  // Weitere Meldung ohne Angaben; dann Spam-Schutz
  await q.getByRole('button', { name: 'Weiteren Mangel melden' }).click();
  ok((await q.locator('#qr-title').inputValue()) === '' && (await q.locator('#qr-name').inputValue()) === 'Lea Meier', 'Weiterer Mangel: Formular leer, Name bleibt');
  await q.locator('#qr-name').fill(''); await q.locator('#qr-contact').fill('');
  await fill(q, { title: 'Spiegel gesprungen' });
  ok(await seen(q.getByRole('heading', { name: 'Vielen Dank für Ihre Meldung!' })), 'Ohne Namen und Kontakt: Meldung möglich');
  d = await db(q);
  ok(d.data.defects.some((x) => x.title === 'Spiegel gesprungen' && x.reporter_name === '' && x.category === ''), 'Ohne Angaben: gespeichert');
  await q.getByRole('button', { name: 'Weiteren Mangel melden' }).click();
  await fill(q, { title: 'Programm meldet sehr schnell', wait: 0 });
  ok(await seen(q.getByRole('heading', { name: 'Vielen Dank für Ihre Meldung!' })) && await q.locator('.qrdone b', { hasText: /^M-/ }).count() === 0, 'Zu schnell gesendet: Dank ohne Nummer');
  await q.getByRole('button', { name: 'Weiteren Mangel melden' }).click();
  await q.locator('#qr-web').evaluate((e) => { const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; s.call(e, 'https://spam.example'); e.dispatchEvent(new Event('input', { bubbles: true })); });
  await fill(q, { title: 'Verstecktes Feld ausgefüllt' });
  d = await db(q);
  ok(!d.data.defects.some((x) => /Programm meldet|Verstecktes Feld/.test(x.title)), 'Spam (zu schnell, verstecktes Feld): nicht gespeichert');

  // Grenze: 5 Meldungen pro Stunde von diesem Gerät
  await q.reload(); await q.waitForSelector('#qr-title');
  for (let i = 3; i <= 5; i++) {
    await fill(q, { title: `Meldung Nummer ${i}`, wait: 2100 });
    await seen(q.getByRole('heading', { name: 'Vielen Dank für Ihre Meldung!' }));
    await q.getByRole('button', { name: 'Weiteren Mangel melden' }).click();
  }
  await fill(q, { title: 'Sechste Meldung', wait: 2100 });
  ok(await seen(q.locator('.err', { hasText: 'Sie haben in der letzten Stunde schon mehrere Meldungen gesendet' })), 'Grenze: höchstens 5 Meldungen pro Stunde');

  // Unbekannter QR-Code
  await q.goto(URL + '#/melden/abcdefghjkmnpqrs'); await q.reload();
  ok(await seen(q.getByRole('heading', { name: 'QR-Code nicht aktiv' })), 'Unbekannter QR-Code: «nicht aktiv»');

  // ---------- Büro: Meldung ansehen, ausschalten, löschen ----------
  await login(p, 'Firmen-Admin', false);
  await p.goto(URL + '#/m/maengel'); await p.waitForSelector('table[aria-label="Meldungen"]');
  const row = p.locator('table[aria-label="Meldungen"] tbody tr', { hasText: 'Lavabo im Damen-WC verstopft' });
  ok(await seen(row.locator('.pill', { hasText: 'QR-Code' })), 'Büro: neue Meldung mit Hinweis «QR-Code»');
  await row.getByRole('button', { name: 'Lavabo im Damen-WC verstopft' }).click();
  const det = p.getByRole('dialog').filter({ has: p.locator('ol.dflog') });
  ok(await seen(det.locator('.pill', { hasText: 'Per QR-Code gemeldet' })), 'Detail: «Per QR-Code gemeldet»');
  ok(await seen(det.locator('dd', { hasText: 'Lea Meier (per QR-Code)' })), 'Detail: meldende Person');
  ok((await det.locator('dd a[href^="mailto:"]').getAttribute('href').catch(() => '')) === 'mailto:lea.meier@example.ch', 'Detail: Kontakt als E-Mail-Link');
  ok(await det.locator('.dfphotos img, .dfimg img').count() >= 1, 'Detail: Foto der meldenden Person');
  await shot(p, 'qr-detail');
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);

  await qrTab(p).click();
  ok(await seen(item(p, 'Logistikzentrum').getByRole('button', { name: /^6 Meldungen, 6 offen/ })), 'QR-Codes: Anzahl nachgeführt (6 Meldungen, 6 offen)');
  await p.getByRole('button', { name: 'Logistikzentrum – Garderoben und WC ausschalten' }).click();
  ok(await toast(p, 'QR-Code ausgeschaltet') && await seen(item(p, 'Logistikzentrum').locator('.pill', { hasText: 'Ausgeschaltet' })), 'Ausschalten: Hinweis «Ausgeschaltet»');
  ok(await item(p, 'Logistikzentrum').getByRole('button', { name: 'Plakat' }).isDisabled(), 'Ausgeschaltet: kein Plakat');
  await q.goto(URL + '#/melden/' + TOK); await q.reload();
  ok(await seen(q.getByRole('heading', { name: 'QR-Code nicht aktiv' })), 'Ausgeschalteter QR-Code: «nicht aktiv»');
  await p.getByRole('button', { name: 'Logistikzentrum – Garderoben und WC einschalten' }).click();
  ok(await toast(p, 'QR-Code wieder eingeschaltet'), 'Einschalten: wieder aktiv');

  await p.getByRole('button', { name: 'Logistikzentrum – Garderoben und WC löschen' }).click();
  const conf = p.getByRole('dialog', { name: 'Bitte bestätigen' });
  ok(await seen(conf.locator('text=Die 6 Meldungen bleiben erhalten.')), 'Löschen: Rückfrage nennt die Meldungen');
  await conf.getByRole('button', { name: 'Löschen' }).click();
  ok(await toast(p, 'QR-Code gelöscht') && await item(p, 'Logistikzentrum').waitFor({ state: 'detached', timeout: 8000 }).then(() => true, () => false), 'Löschen: QR-Code entfernt');
  d = await db(p);
  ok(d.data.defects.filter((x) => x.source === 'qr').length === 6 && d.data.defects.filter((x) => x.source === 'qr').every((x) => x.point_id === null), 'Löschen: Meldungen bleiben ohne QR-Code');
  await q.goto(URL + '#/melden/' + TOK); await q.reload();
  ok(await seen(q.getByRole('heading', { name: 'QR-Code nicht aktiv' })), 'Gelöschter QR-Code: «nicht aktiv»');
  await q.close();

  // Techniker (Mängel ohne «bearbeiten» der Firma): kein Reiter «QR-Codes»
  await logout(p);
  await login(p, 'Techniker', false);
  await p.goto(URL + '#/m/maengel'); await p.waitForSelector('table[aria-label="Meldungen"]');
  ok(await qrTab(p).count() === 0, 'Techniker: kein Reiter «QR-Codes»');
  await ctx.close();

  // ---------- Handy ----------
  const phone = await b.newContext({ ...devices['iPhone 13'] });
  await phone.route('**/vectortiles*.geo.admin.ch/**', (r) => r.abort());
  const h = await phone.newPage(); watch(h);
  await h.goto(URL + '#/melden/w9mbt5kfqv3znh8e');
  ok(await seen(h.getByRole('heading', { name: 'Mangel melden' })), 'Handy: Meldeseite öffnet');
  ok((await h.locator('#qr-cat').inputValue()) === 'Haustechnik', 'Handy: Kategorie des QR-Codes vorgewählt');
  ok(!(await overflow(h)), 'Handy: Meldeseite ohne seitliches Scrollen');
  ok(await h.locator('label.filebtn', { hasText: 'Foto aufnehmen' }).locator('input[capture="environment"]').count() === 1, 'Handy: «Foto aufnehmen» öffnet die Kamera');
  const box = await h.getByRole('button', { name: 'Meldung senden' }).boundingBox();
  ok(box && box.height >= 44, 'Handy: Senden-Knopf gross genug zum Tippen');
  await shot(h, 'qr-handy');
  await fill(h, { title: 'Waschmaschine 2 läuft aus', room: 'Waschküche UG', contact: '079 555 12 34', photo: true });
  ok(await seen(h.getByRole('heading', { name: 'Vielen Dank für Ihre Meldung!' })), 'Handy: Meldung gesendet');
  ok(!(await overflow(h)), 'Handy: Dankesseite ohne seitliches Scrollen');
  await shot(h, 'qr-handy-danke');
  await h.goto(URL); await h.evaluate(() => localStorage.clear()); await h.reload();
  await h.getByRole('button', { name: /^Firmen-Admin/ }).click(); await h.waitForSelector('.tiles');
  await h.goto(URL + '#/m/maengel'); await h.waitForTimeout(400);
  await qrTab(h).click(); await h.waitForSelector('ul.qrlist');
  ok(!(await overflow(h)), 'Handy: Reiter «QR-Codes» ohne seitliches Scrollen');
  await shot(h, 'qr-handy-buero');
  await phone.close();

  await b.close(); srv.close();
  console.log(errors.length ? '\n' + errors.join('\n') : '\nAlles ok');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
