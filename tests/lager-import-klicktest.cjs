// Klicktest Bestellliste einlesen: Text einfügen, CSV und PDF hochladen, Lieferschein fotografieren (Texterkennung),
// Artikel erkennen, neue Artikel anlegen, einbuchen, Schreibweise lernen, Rechte, Handy (Demo-Build)
// Start: npm run build:demo && node tests/lager-import-klicktest.cjs   (Bildschirmfotos: SHOTS=<ordner>)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4991);
const URL = 'http://localhost:4991/index.html';
const S = (process.env.SHOTS || os.tmpdir()) + '/';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'imp-'));
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const watch = (p) => { p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const booked = (p) => p.locator('section[aria-label="Eingebucht"]').waitFor({ timeout: 15000 }).then(() => true, () => false);
const toast = async (p, want) => { await p.locator('.toast.on', { hasText: want }).waitFor({ timeout: 8000 }).catch(() => undefined); return p.locator('.toast').innerText(); };
const db = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('trick2-demo-v17')));
const item = (d, name) => d.data.stock_items.find((i) => i.name === name);
async function login(p, label, reset = true) {
  await p.goto(URL); if (reset) { await p.evaluate(() => localStorage.clear()); await p.reload(); }
  await p.getByRole('button', { name: new RegExp('^' + label) }).click(); await p.waitForSelector('.tiles');
}
async function logout(p) {
  await p.getByRole('button', { name: 'Benutzermenü' }).click();
  await p.locator('.menu').getByRole('button', { name: 'Abmelden' }).click(); await p.waitForSelector('text=Demo-Zugänge');
}
const rowsUi = (p) => p.locator('.imp');
const rowOf = (p, i) => rowsUi(p).nth(i);
/** Zeile i: gewählter Lagerartikel (Text der Auswahl) und Status */
const stateOf = async (p, i) => ({
  target: await rowOf(p, i).locator('select').evaluate((s) => s.options[s.selectedIndex].text),
  pill: (await rowOf(p, i).locator('.pill').innerText()).trim(),
  qty: await rowOf(p, i).locator('.imp-q input').inputValue()
});
async function upload(p, button, file) {
  const fc = p.waitForEvent('filechooser');
  await p.locator('section[aria-label="Liste wählen"]').getByRole('button', { name: button }).click();
  await (await fc).setFiles(file);
}

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce', locale: 'de-CH' });
  const p = await ctx.newPage(); watch(p);
  await login(p, 'Firmen-Admin');
  const d0 = await db(p);

  // Lager: Knopf «Bestellliste einlesen»
  await p.goto(URL + '#/m/lager'); await p.waitForSelector('.list.stock');
  ok(await p.getByRole('link', { name: 'Bestellliste einlesen' }).count() === 1, 'Lager: Knopf «Bestellliste einlesen»');
  await p.getByRole('link', { name: 'Bestellliste einlesen' }).click();
  ok(await seen(p.locator('section[aria-label="Liste wählen"]')), 'Seite «Bestellliste einlesen» mit Foto, Datei und Text');
  ok(await p.locator('section[aria-label="Liste wählen"] input[type=file][capture=environment]').count() === 1, '«Foto aufnehmen» öffnet auf dem Handy direkt die Kamera');

  // 1) Text einfügen
  await p.getByRole('button', { name: 'Text einfügen' }).click();
  await p.fill('#imp-t', 'Hallo Peter, bitte folgendes liefern:\n10 Stk Köderbox mittel\n2 Karton Wespenschaum 500 ml\nBOX-K Köderbox klein 30\nInsektenspray Universal 400 ml 6 Dose 8.90 53.40\nKoederbox gros 4\nGruss Reto');
  await p.getByRole('button', { name: 'Artikel erkennen' }).click();
  await p.waitForSelector('section[aria-label="Erkannte Positionen"]');
  ok(await rowsUi(p).count() === 5, `Fünf Positionen erkannt, Gruss- und Textzeilen übergangen (${await rowsUi(p).count()})`);
  const s = [];
  for (let i = 0; i < 5; i++) s.push(await stateOf(p, i));
  ok(s[0].target.startsWith('Köderbox mittel') && s[0].pill === 'Gefunden' && s[0].qty === '10', 'Köderbox mittel gefunden, Menge 10');
  ok(s[1].target.startsWith('Wespenschaum 500 ml') && s[1].qty === '2', 'Wespenschaum gefunden');
  ok(await seen(rowOf(p, 1).locator('.warn', { hasText: 'Karton' })), 'Hinweis: auf der Liste in Karton, im Lager in Dose');
  ok(s[2].target.startsWith('Köderbox klein') && s[2].pill === 'Artikelnummer' && s[2].qty === '30', 'Köderbox klein über die Artikelnummer, Menge 30');
  ok(s[3].target === '+ Neuer Artikel anlegen' && s[3].pill === 'Neuer Artikel', 'Insektenspray ist neu');
  ok(await rowOf(p, 3).getByLabel('Bezeichnung neuer Artikel').inputValue() === 'Insektenspray Universal 400 ml' && await rowOf(p, 3).getByLabel('Einheit neuer Artikel').inputValue() === 'Dose', 'Neuer Artikel: Bezeichnung und Einheit vorgeschlagen');
  ok(s[4].target.startsWith('Köderbox gross') && s[4].qty === '4', `Tippfehler «Koederbox gros» = Köderbox gross (${s[4].pill})`);
  await p.screenshot({ path: S + 'import-1-pruefen.png', fullPage: true });
  // Karton in Dosen umrechnen, Köderbox gross bestätigen
  await rowOf(p, 1).locator('.imp-q input').fill('24');
  if (s[4].pill === 'Bitte prüfen') await rowOf(p, 4).locator('select').selectOption({ label: 'Köderbox gross (BOX-G)' });
  ok((await p.locator('.imp-go').innerText()).includes('5 Positionen · 1 neuer Artikel'), 'Zusammenfassung: 5 Positionen, 1 neuer Artikel');
  await p.getByRole('button', { name: 'Einbuchen (5)' }).click();
  const t1 = await toast(p, 'eingebucht');
  ok(t1.includes('5 Positionen eingebucht, 1 neuer Artikel angelegt'), 'Toast: 5 Positionen eingebucht, 1 neuer Artikel angelegt');
  ok(await seen(p.locator('section[aria-label="Eingebucht"]')), 'Übersicht «Eingebucht»');
  const d1 = await db(p);
  const diff = (n) => Number(item(d1, n).qty) - Number(item(d0, n).qty);
  ok(diff('Köderbox mittel') === 10 && diff('Wespenschaum 500 ml') === 24 && diff('Köderbox klein') === 30 && diff('Köderbox gross') === 4, 'Bestände zugebucht (10, 24 Dosen, 30, 4)');
  const neu = item(d1, 'Insektenspray Universal 400 ml');
  ok(neu && Number(neu.qty) === 6 && neu.unit === 'Dose' && Number(neu.price) === 8.9, 'Neuer Artikel angelegt: 6 Dosen, Einstandspreis 8.90');
  const mv = d1.data.stock_moves.filter((m) => !d0.data.stock_moves.some((o) => o.id === m.id));
  ok(mv.length === 5 && mv.every((m) => m.note === 'Lieferung' && m.profile_id), 'Fünf Buchungen «Lieferung» mit Person');
  const al = (d1.data.stock_aliases || []).find((a) => a.alias === 'koderbox gros');
  ok(al && al.item_id === item(d1, 'Köderbox gross').id, 'Schreibweise «Koederbox gros» gelernt');
  ok(Number(item(d1, 'Köderbox mittel').price) === Number(item(d0, 'Köderbox mittel').price), 'Einstandspreise vorhandener Artikel nicht verändert');

  // 2) Gelernte Schreibweise beim nächsten Mal
  await p.getByRole('button', { name: 'Weitere Liste einlesen' }).click();
  await p.getByRole('button', { name: 'Text einfügen' }).click();
  await p.fill('#imp-t', '3 Koederbox gros\n2 Stk Insektenspray Universal 400 ml');
  await p.getByRole('button', { name: 'Artikel erkennen' }).click();
  await p.waitForSelector('section[aria-label="Erkannte Positionen"]');
  const g0 = await stateOf(p, 0), g1 = await stateOf(p, 1);
  ok(g0.target.startsWith('Köderbox gross') && g0.pill === 'Bekannt', 'Beim nächsten Mal: «Koederbox gros» bekannt');
  ok(g1.target.startsWith('Insektenspray Universal 400 ml') && g1.pill === 'Gefunden', 'Eben angelegter Artikel wird wiedererkannt');
  // Zeile abwählen und eine von Hand ergänzen
  await rowOf(p, 1).getByRole('checkbox').uncheck();
  await p.getByRole('button', { name: '+ Position ergänzen' }).click();
  await rowOf(p, 2).getByLabel('Bezeichnung neuer Artikel').fill('Fliegenleim 250 ml');
  await rowOf(p, 2).locator('.imp-q input').fill('0');
  await p.getByRole('button', { name: 'Einbuchen (2)' }).click();
  ok(await seen(p.locator('section[aria-label="Einbuchen"] .err', { hasText: 'Fliegenleim' })), 'Menge 0: Meldung «Bitte bei Fliegenleim Menge und Bezeichnung prüfen»');
  await rowOf(p, 2).locator('.imp-q input').fill('5');
  await p.getByRole('button', { name: 'Einbuchen (2)' }).click();
  await booked(p);
  ok((await toast(p, '2 Positionen')).includes('2 Positionen eingebucht, 1 neuer Artikel angelegt'), 'Abgewählte Zeile nicht gebucht, ergänzte Zeile angelegt');
  const d2 = await db(p);
  ok(Number(item(d2, 'Insektenspray Universal 400 ml').qty) === 6 && Number(item(d2, 'Köderbox gross').qty) === Number(item(d1, 'Köderbox gross').qty) + 3 && item(d2, 'Fliegenleim 250 ml'), 'Bestände nach der zweiten Liste stimmen');

  // 3) CSV hochladen, Preise übernehmen
  await p.getByRole('button', { name: 'Weitere Liste einlesen' }).click();
  const csv = path.join(TMP, 'bestellung.csv');
  fs.writeFileSync(csv, 'Artikelnummer;Bezeichnung;Menge;Einheit;Preis\nTF-01;Tunnelfalle;8;Stk;19.50\n;T-Rex Schlagfalle gross;12;Stk;9.80\n;Mäusefalle Holz;25;Stk;1.20\n;Summe;;;\n');
  await upload(p, 'Datei hochladen', csv);
  await p.waitForSelector('section[aria-label="Erkannte Positionen"]');
  ok((await p.locator('section[aria-label="Erkannte Positionen"] h2').innerText()).includes('«bestellung.csv»: 3 Positionen'), 'CSV: 3 Positionen, Summenzeile übergangen');
  const c0 = await stateOf(p, 0), c1 = await stateOf(p, 1), c2 = await stateOf(p, 2);
  ok(c0.target.startsWith('Tunnelfalle') && c0.pill === 'Artikelnummer' && c1.target.startsWith('T-Rex Schlagfalle gross') && c2.pill === 'Neuer Artikel', 'CSV: Tunnelfalle, T-Rex gross erkannt, Mäusefalle neu');
  ok(await p.inputValue('#imp-n') === 'Lieferung · bestellung', 'Bemerkung mit Dateiname');
  await p.locator('.imp-pr input').check();
  await p.getByRole('button', { name: 'Einbuchen (3)' }).click();
  ok(await booked(p) && (await toast(p, '3 Positionen')).includes('3 Positionen eingebucht, 1 neuer Artikel angelegt'), 'CSV eingebucht');
  const d3 = await db(p);
  ok(Number(item(d3, 'Tunnelfalle').price) === 19.5 && Number(item(d3, 'T-Rex Schlagfalle gross').price) === 9.8, 'Einstandspreis aus der Liste übernommen (Tunnelfalle 19.50)');
  ok(Number(item(d3, 'Mäusefalle Holz').qty) === 25, 'Mäusefalle Holz mit 25 Stk. angelegt');

  // 4) PDF mit Text hochladen
  await p.getByRole('button', { name: 'Weitere Liste einlesen' }).click();
  const { jsPDF } = require('jspdf');
  const doc = new jsPDF({ unit: 'mm' });
  doc.setFontSize(16); doc.text('Auftragsbestätigung 7781', 20, 25); doc.setFontSize(10);
  doc.text('Muster Handel AG, Industriestrasse 4, 8400 Winterthur', 20, 33);
  [['Pos', 'Bezeichnung', 'Menge', 'Preis', 'Betrag'], ['1', 'Schabengel 30 g', '6', '24.00', '144.00'], ['2', 'Nitril-Handschuhe Gr. L', '4', '12.00', '48.00'], ['3', 'Köderblock 25 ppm, 10 kg', '1', '89.00', '89.00']]
    .forEach((r, i) => { const y = 50 + i * 8; doc.text(r[0], 20, y); doc.text(r[1], 32, y); doc.text(r[2], 130, y, { align: 'right' }); doc.text(r[3], 155, y, { align: 'right' }); doc.text(r[4], 185, y, { align: 'right' }); });
  doc.text('Total CHF 281.00', 185, 90, { align: 'right' });
  const pdf = path.join(TMP, 'auftragsbestaetigung.pdf');
  fs.writeFileSync(pdf, Buffer.from(doc.output('arraybuffer')));
  await upload(p, 'Datei hochladen', pdf);
  await p.waitForSelector('section[aria-label="Erkannte Positionen"]', { timeout: 20000 });
  const pr = [];
  for (let i = 0; i < await rowsUi(p).count(); i++) pr.push(await stateOf(p, i));
  ok(pr.length === 3 && pr[0].target.startsWith('Schabengel 30 g') && pr[0].qty === '6' && pr[1].target.startsWith('Nitril-Handschuhe') && pr[1].qty === '4' && pr[2].target.startsWith('Köderblock 25 ppm') && pr[2].qty === '1', 'PDF: Schabengel 6, Handschuhe 4, Köderblock 1 (Positionsnummern übergangen) ' + JSON.stringify(pr.map((x) => [x.target.slice(0, 14), x.qty])));
  await p.getByRole('button', { name: 'Andere Liste' }).click();

  // 5) Lieferschein fotografieren: Texterkennung im Browser
  const t0 = Date.now();
  await upload(p, 'Foto aufnehmen', path.join(__dirname, 'fixtures', 'bestellliste-foto.jpg'));
  ok(await seen(p.locator('.imp-prog[role=status]'), 5000), 'Fortschritt der Texterkennung sichtbar');
  await p.waitForSelector('section[aria-label="Erkannte Positionen"]', { timeout: 180000 }).catch(() => undefined);
  const n = await rowsUi(p).count();
  const fr = [];
  for (let i = 0; i < n; i++) fr.push({ ...(await stateOf(p, i)), raw: await rowOf(p, i).locator('.imp-raw').innerText() });
  console.log('     Foto gelesen in', Math.round((Date.now() - t0) / 1000), 's:', fr.map((x) => `${x.qty} × ${x.target.slice(0, 22)} (${x.pill})`).join(' | '));
  const has = (name, qty, pills) => fr.some((x) => x.target.startsWith(name) && x.qty === qty && pills.includes(x.pill));
  ok(n === 5, `Foto: 5 Positionen erkannt, Kopf, Adresse und Summen übergangen (${n})`);
  ok(has('Köderbox klein', '30', ['Artikelnummer']) && has('Schabengel 30 g', '10', ['Artikelnummer']) && has('Wespenschaum 500 ml', '12', ['Artikelnummer']), 'Foto: Köderbox klein 30, Schabengel 10, Wespenschaum 12 über die Artikelnummer');
  ok(has('Insektenspray Universal 400 ml', '6', ['Gefunden', 'Artikelnummer']), 'Foto: Insektenspray (vorhin neu angelegt) wiedererkannt, Menge 6');
  ok(fr.some((x) => x.target === '+ Neuer Artikel anlegen' && x.qty === '20' && /Klebefalle/i.test(x.raw)), 'Foto: Klebefalle Schaben 20 als neuer Artikel');
  await p.screenshot({ path: S + 'import-2-foto.png', fullPage: true });
  const before = await db(p);
  await p.getByRole('button', { name: /^Einbuchen/ }).click();
  ok(await booked(p), 'Foto eingebucht');
  const d5 = await db(p);
  ok(Number(item(d5, 'Köderbox klein').qty) === Number(item(before, 'Köderbox klein').qty) + 30, 'Foto eingebucht: Köderbox klein +30');
  ok(d5.data.stock_items.some((i) => /^Klebefalle Schaben/.test(i.name) && Number(i.qty) === 20 && Number(i.price) === 3.2), 'Klebefalle Schaben neu angelegt (20 Stk., 3.20)');

  // 5b) Echter Lieferschein, schräg fotografiert: Kopf, Adressen, EAN, Charge, Verpackung und Hinweise werden nicht zu Artikeln
  await p.getByRole('button', { name: 'Weitere Liste einlesen' }).click();
  await upload(p, 'Foto aufnehmen', path.join(__dirname, 'fixtures', 'lieferschein-schraeg.jpg'));
  await p.waitForSelector('section[aria-label="Erkannte Positionen"]', { timeout: 180000 }).catch(() => undefined);
  const lr = [];
  for (let i = 0; i < await rowsUi(p).count(); i++) lr.push({ ...(await stateOf(p, i)), raw: await rowOf(p, i).locator('.imp-raw').innerText() });
  console.log('     Lieferschein:', lr.map((x) => `${x.qty} × ${x.target.slice(0, 24)} (${x.pill}) [${x.raw.replace(/^[\s\S]*?Erkannt:/, '')}]`).join(' | '));
  ok(lr.length === 6, `Lieferschein: genau 6 Positionen, keine Kopf- oder Zusatzzeilen (${lr.length})`);
  ok(!lr.some((x) => /Bestellung|EAN|Zulassung|Charge|Stück»|Rückstand|Bitte|Gewerbestrasse|Cham|Gewicht|Unterschrift|IBAN/.test(x.raw.replace(/^[\s\S]*?Erkannt:/, ''))), 'Keine Adresse, EAN, Charge, Verpackungsangabe oder Hinweis als Artikel');
  const lrHas = (name, qty) => lr.some((x) => x.target.startsWith(name) && x.qty === qty);
  ok(lrHas('Köderbox klein', '30') && lrHas('Schabengel 30 g', '10') && lrHas('Wespenschaum 500 ml', '12') && lrHas('Insektenspray Universal 400 ml', '6'), 'Lieferschein: Köderbox 30, Schabengel 10, Wespenschaum 12, Insektenspray 6 zugeordnet');
  const sk = p.locator('details.imp-skip');
  ok(await seen(sk) && /\d+ Zeilen übergangen/.test(await sk.locator('summary').innerText()), 'Übergangene Zeilen zusammengefasst');
  await sk.locator('summary').click();
  ok(await seen(sk.locator('li', { hasText: 'EAN 7612345000123' })) && await seen(sk.locator('li', { hasText: 'Rückstand' })), 'Übergangene Zeilen einsehbar (EAN, Rückstand)');
  const nSkip = await sk.locator('li').count();
  await sk.locator('li', { hasText: 'Rückstand' }).getByRole('button', { name: /als Position übernehmen$/ }).click();
  ok(await rowsUi(p).count() === 7 && await sk.locator('li').count() === nSkip - 1, 'Übergangene Zeile mit einem Klick als Position übernommen');
  ok((await stateOf(p, 6)).pill !== 'Gefunden', 'Von Hand übernommene Zeile ist zum Prüfen markiert');
  await p.screenshot({ path: S + 'import-2b-lieferschein.png', fullPage: true });
  await p.getByRole('button', { name: 'Andere Liste' }).click();

  // 6) Nichts erkannt: verständliche Meldung
  await p.getByRole('button', { name: 'Text einfügen' }).click();
  await p.fill('#imp-t', 'Total CHF 120.00');
  await p.getByRole('button', { name: 'Artikel erkennen' }).click();
  ok(await seen(p.locator('section[aria-label="Liste wählen"] .err', { hasText: 'keine Artikel erkannt' })), 'Nichts erkannt: Meldung mit Tipp');
  const xls = path.join(TMP, 'alt.xls'); fs.writeFileSync(xls, 'x');
  await upload(p, 'Datei hochladen', xls);
  ok(await seen(p.locator('section[aria-label="Liste wählen"] .err', { hasText: '.xlsx, CSV, PDF oder Foto' })), 'Altes Excel (.xls): Meldung «als .xlsx, CSV, PDF oder Foto speichern»');

  // 7) Ohne «bearbeiten» kein Einlesen
  await logout(p);
  await login(p, 'Techniker', false);
  const tech = (await db(p)).data;
  void tech;
  await p.goto(URL + '#/m/lager'); await p.waitForSelector('.top h1');
  ok(await p.getByRole('link', { name: 'Bestellliste einlesen' }).count() === 0, 'Techniker ohne «bearbeiten»: kein Knopf «Bestellliste einlesen»');
  await p.goto(URL + '#/m/lager/einlesen');
  ok(await seen(p.locator('.empty', { hasText: 'nur Personen mit «bearbeiten»' })), 'Direkter Link: Hinweis statt Einlesen');
  await logout(p);

  // 8) Handy: Prüfliste passt in die Breite
  const store = await p.evaluate(() => { const d = JSON.parse(localStorage.getItem('trick2-demo-v17')); d.session = null; return JSON.stringify(d); });
  const m = await b.newContext({ ...devices['iPhone 13'], reducedMotion: 'reduce', locale: 'de-CH' });
  const mp = await m.newPage(); watch(mp);
  await mp.goto(URL); await mp.evaluate((s) => localStorage.setItem('trick2-demo-v17', s), store);
  await login(mp, 'Firmen-Admin', false);
  await mp.goto(URL + '#/m/lager'); await mp.waitForSelector('.list.stock');
  ok(await mp.getByRole('link', { name: 'Bestellliste einlesen' }).isVisible(), 'Handy: Knopf «Bestellliste einlesen» sichtbar');
  await mp.getByRole('link', { name: 'Bestellliste einlesen' }).click();
  await mp.getByRole('button', { name: 'Text einfügen' }).click();
  await mp.fill('#imp-t', '10 Stk Köderbox mittel\n2 Karton Wespenschaum 500 ml\nInsektenspray Universal Extra stark mit langem Namen 400 ml 6 Dose 8.90 53.40');
  await mp.getByRole('button', { name: 'Artikel erkennen' }).click();
  await mp.waitForSelector('section[aria-label="Erkannte Positionen"]');
  ok(await mp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'Handy: Prüfliste ohne seitliches Scrollen');
  ok((await mp.locator('.imp').nth(2).locator('.pill').innerText()).trim() === 'Bitte prüfen', 'Langer Name mit vielen Zusatzwörtern: «Bitte prüfen»');
  await mp.screenshot({ path: S + 'import-3-handy.png', fullPage: true });
  await m.close();

  await b.close(); srv.close();
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(errors.length ? '\n' + errors.join('\n') : '\nAlles ok');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
