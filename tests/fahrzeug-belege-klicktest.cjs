// Klicktest Tankbelege und Quittungen bei den Fahrzeugen: Techniker lädt Foto mit Datum, Kilometerstand und Betrag hoch,
// Kilometerstand am Fahrzeug, Nachfrage bei unplausiblem Stand, Beleg ändern, Recht «Fahrzeuge: Alle» (0018_rechte_personen.sql)
// (Disponentin sieht alle, Filter nach Person und Monat), Admin vergibt und entzieht das Recht, löscht Belege, Fahrzeug gelöscht,
// Lager-Knopf «Lieferschein oder Bestellliste einlesen», Handy.
// Start: npm run build:demo && node tests/fahrzeug-belege-klicktest.cjs   (Bildschirmfotos: SHOTS=<ordner>)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4993);
const URL = 'http://localhost:4993/index.html';
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
const KEY = 'trick2-demo-v19';
const FOTO = path.join(__dirname, 'fixtures', 'bestellliste-foto.jpg');
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const db = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const toast = (p, t) => seen(p.locator('.toast.on', { hasText: t }));
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

async function login(p, who, reset = true) {
  await p.goto(URL); if (reset) { await p.evaluate(() => localStorage.clear()); await p.reload(); }
  await p.getByRole('button', { name: new RegExp('^' + who) }).click(); await p.waitForSelector('.tiles');
}
async function logout(p) {
  await p.getByRole('button', { name: 'Benutzermenü' }).click();
  await p.locator('.menu').getByRole('button', { name: 'Abmelden' }).click(); await p.waitForSelector('text=Demo-Zugänge');
}
const imgLoaded = (loc) => loc.evaluate((i) => new Promise((res) => { if (i.complete && i.naturalWidth) return res(true); i.onload = () => res(i.naturalWidth > 0); i.onerror = () => res(false); setTimeout(() => res(false), 4000); }));

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', locale: 'de-CH' });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));

  // ---------- Techniker: eigene Belege ----------
  await login(p, 'Techniker');
  await p.locator('.tile', { hasText: 'Fahrzeug' }).click();
  ok(await seen(p.getByRole('button', { name: /Beleg.*hochladen/ })), 'Fahrzeuge: Knopf «Beleg hochladen» auch ohne «bearbeiten»');
  await p.getByRole('tab', { name: 'Meine Belege' }).click();
  const mine = p.locator('section[aria-label="Meine Belege"]');
  ok(await seen(mine.locator('.rrec')), 'Reiter «Meine Belege»');
  ok(await mine.locator('.rrec').count() === 3, 'Marco sieht seine 3 Belege (nicht die von Lea und Sven)');
  ok(await mine.locator('#rf-p').count() === 0, 'Ohne Recht kein Filter «Person»');
  ok(await seen(mine.locator('.rsum', { hasText: '3 Belege · Total Fr. 217.15' })), 'Summe der eigenen Belege: Fr. 217.15');
  ok(await imgLoaded(mine.locator('.rthumb img').first()), 'Vorschaubild des Belegs wird angezeigt');

  // Neuer Beleg
  await p.getByRole('button', { name: /Beleg.*hochladen/ }).first().click();
  const dlg = p.locator('.modal', { hasText: 'Beleg hochladen' });
  ok(await seen(dlg), 'Dialog «Beleg hochladen»');
  ok(await dlg.locator('#rc-v').inputValue() === (await db(p)).data.vehicles.find((v) => v.plate === 'ZH 555 101').id, 'Eigenes Fahrzeug ZH 555 101 ist vorgewählt');
  ok(await dlg.locator('label', { hasText: 'Foto aufnehmen' }).locator('input[capture="environment"]').count() === 1, '«Foto aufnehmen» öffnet direkt die Kamera');
  ok(await dlg.locator('#rc-d').inputValue() === iso(new Date()), 'Datum: heute vorgeschlagen');
  ok((await dlg.locator('#rc-m').getAttribute('placeholder')).includes('84’250'), 'Kilometerstand: zuletzt erfasster Stand als Hinweis');
  await dlg.locator('#rc-m').fill('85100');
  await dlg.getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(dlg.getByText('Bitte den Beleg fotografieren oder eine Datei wählen')), 'Ohne Foto: Hinweis');
  await dlg.locator('label', { hasText: 'Foto aufnehmen' }).locator('input').setInputFiles(FOTO);
  ok(await seen(dlg.locator('img.rprev')), 'Vorschau des fotografierten Belegs');
  await dlg.locator('#rc-m').fill('84100');
  await dlg.locator('#rc-a').fill('95,50');
  await dlg.locator('#rc-n').fill('Shell Seuzach');
  await dlg.getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(dlg.getByText('tiefer als der zuletzt erfasste (84’250 km)')), 'Tieferer Kilometerstand: Nachfrage');
  await dlg.locator('#rc-m').fill("84'900");
  await dlg.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Kilometerstand ZH 555 101: 84’900 km'), 'Gespeichert, Kilometerstand nachgeführt');
  let d = await db(p);
  const nr = d.data.vehicle_receipts.find((r) => r.note === 'Shell Seuzach');
  ok(nr && nr.profile_id === 'e2' && nr.km === 84900 && nr.amount === 95.5 && nr.kind === 'tankkarte' && nr.plate === 'ZH 555 101', 'Beleg gespeichert: Person, Kilometer, Betrag 95.50, Art, Kennzeichen');
  ok(nr && nr.file_path.startsWith('c1/personal/e2/') && !!d.files[nr.file_path], 'Bild im persönlichen Ordner von Marco');
  ok(d.data.vehicles.find((v) => v.plate === 'ZH 555 101').km === 84900, 'Fahrzeug: Kilometerstand 84’900');
  ok(await seen(mine.locator('.rrec', { hasText: 'Shell Seuzach' })), 'Neuer Beleg erscheint in «Meine Belege»');
  ok(await mine.locator('.rrec').count() === 4, 'Jetzt 4 Belege');

  // Ändern
  await mine.locator('.rrec', { hasText: 'Shell Seuzach' }).getByRole('button', { name: /ändern/ }).click();
  const ed = p.locator('.modal', { hasText: 'Beleg ändern' });
  ok(await seen(ed.locator('.rthumb')), 'Beleg ändern: Bild bleibt');
  await ed.locator('#rc-a').fill('96.20');
  await ed.locator('#rc-k').selectOption('tanken');
  await ed.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Beleg gespeichert'), 'Beleg geändert');
  d = await db(p);
  ok(d.data.vehicle_receipts.find((r) => r.note === 'Shell Seuzach').amount === 96.2, 'Betrag 96.20 gespeichert');
  ok(await seen(mine.locator('.rsum', { hasText: 'davon selbst bezahlt Fr. 96.20' })), 'Selbst bezahlt getankt: eigene Summe');
  await p.screenshot({ path: S + 'belege-techniker.png', fullPage: true });

  // Fahrzeugseite (der Techniker sieht nur die zugeteilten Fahrzeuge: Reiter «Zugeteilt»)
  await p.getByRole('tab', { name: /^Zugeteilt/ }).click();
  await p.locator('.li.veh', { hasText: '555 101' }).click();
  const box = p.locator('section[aria-label="Tankbelege & Quittungen"]');
  ok(await seen(box.locator('.rrec')), 'Fahrzeugseite: Abschnitt «Tankbelege & Quittungen»');
  ok(await box.locator('.rrec').count() === 4, 'Fahrzeugseite: 4 Belege von ZH 555 101');
  ok(await seen(p.locator('.vhead', { hasText: '84’900 km' })), 'Fahrzeugseite: Kilometerstand 84’900 km');
  await box.getByRole('button', { name: 'Beleg hochladen' }).click();
  const dlg2 = p.locator('.modal', { hasText: 'Beleg hochladen' });
  ok(await dlg2.locator('#rc-v option').count() === 2 && (await dlg2.locator('#rc-v').inputValue()) !== '', 'Von der Fahrzeugseite: Fahrzeug fest vorgewählt');
  await dlg2.locator('label', { hasText: 'Datei wählen' }).locator('input').setInputFiles(FOTO);
  await dlg2.locator('#rc-k').selectOption('quittung');
  await dlg2.locator('#rc-m').fill('84950');
  await dlg2.locator('#rc-a').fill('4');
  await dlg2.locator('#rc-n').fill('Parkuhr');
  await dlg2.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Beleg gespeichert'), 'Quittung von der Fahrzeugseite hochgeladen');
  ok(await seen(box.locator('.rrec', { hasText: 'Parkuhr' })), 'Erscheint auf der Fahrzeugseite');
  await logout(p);

  // ---------- Disponentin mit Recht «Fahrzeuge: Alle» ----------
  await login(p, 'Disponentin', false);
  await p.locator('.tile', { hasText: 'Fahrzeug' }).click();
  await p.getByRole('tab', { name: 'Belege' }).click();
  const all = p.locator('section[aria-label="Belege aller Mitarbeitenden"]');
  ok(await seen(all.locator('.rrec')), 'Sandra: «Belege aller Mitarbeitenden»');
  ok(await all.locator('.rrec').count() === 7, 'Sandra sieht alle 7 Belege (Marco, Lea, Sven)');
  ok(await all.getByRole('button', { name: /ändern/ }).count() === 0, 'Sandra kann fremde Belege nur ansehen, nicht ändern');
  ok(await seen(all.locator('.rrec', { hasText: 'Lea Brunner' })), 'Name der Person steht beim Beleg');
  await all.locator('#rf-p').selectOption({ label: 'Lea Brunner' });
  ok(await all.locator('.rrec').count() === 1, 'Filter Person: Lea Brunner → 1 Beleg');
  ok(await seen(all.locator('.rsum', { hasText: '1 Beleg · Total Fr. 18.40' })), 'Summe für Lea: Fr. 18.40');
  await all.locator('#rf-p').selectOption({ label: 'Alle Personen' });
  await all.locator('#rf-v').selectOption('TG 555 103');
  ok(await all.locator('.rrec').count() === 1, 'Filter Fahrzeug: TG 555 103 → 1 Beleg');
  await all.locator('#rf-v').selectOption('');
  const months = await all.locator('#rf-m option').count();
  ok(months >= 2, 'Filter Monat vorhanden');
  ok(await imgLoaded(all.locator('.rrec', { hasText: 'Shell Seuzach' }).locator('.rthumb img')), 'Sandra sieht das Belegbild von Marco');
  const pop = new Promise((res) => ctx.once('page', res));
  await all.locator('.rrec', { hasText: 'Lea Brunner' }).locator('.rthumb').click();
  const tab = await Promise.race([pop, new Promise((res) => setTimeout(() => res(null), 5000))]);
  ok(!!tab, 'Klick aufs Vorschaubild öffnet den Beleg in voller Grösse');
  if (tab) { await tab.waitForLoadState().catch(() => undefined); ok(tab.url().startsWith('blob:'), 'Beleg öffnet sich als Bild'); await tab.close(); }
  await p.waitForTimeout(300);
  ok(await p.locator('.toast.on.bad').count() === 0, 'Kein Fehler beim Öffnen des Belegs');
  await p.screenshot({ path: S + 'belege-alle.png', fullPage: true });
  await p.goto(URL + '#/m/lager');
  ok(await seen(p.getByRole('link', { name: 'Lieferschein oder Bestellliste einlesen' })), 'Lager: Knopf «Lieferschein oder Bestellliste einlesen»');
  await p.getByRole('link', { name: 'Lieferschein oder Bestellliste einlesen' }).click();
  ok(await seen(p.locator('h1', { hasText: 'Lieferschein oder Bestellliste einlesen' })), 'Seite «Lieferschein oder Bestellliste einlesen»');
  await logout(p);

  // ---------- Admin: Recht vergeben und entziehen, Belege löschen ----------
  await login(p, 'Firmen-Admin', false);
  await p.goto(URL + '#/verwaltung');
  const fzRow = () => p.locator('.rrow', { has: p.locator('.mname', { hasText: 'Fahrzeug' }) });
  await p.getByRole('option', { name: /Nina Roth/ }).click();
  ok(await fzRow().locator('select').isDisabled(), 'Nina ohne Zugriff auf Fahrzeuge: Auswahl «Wessen Einträge» gesperrt');
  await p.getByRole('option', { name: /Sandra Meier/ }).click();
  ok(await fzRow().locator('select').inputValue() === 'alle', 'Sandra: Fahrzeuge «Alle»');
  ok(await seen(fzRow().getByText('alle Fahrzeuge und Belege')), 'Hinweis beim Modul: «alle Fahrzeuge und Belege»');
  await fzRow().locator('select').selectOption('eigene');
  ok(await seen(fzRow().getByRole('button', { name: /Fahrzeuge zuteilen \(0\)/ })), 'Sandra nur noch eigene: «Fahrzeuge zuteilen (0)»');
  await p.getByRole('option', { name: /Marco Keller/ }).click();
  await fzRow().locator('select').selectOption('alle');
  await p.waitForTimeout(300);
  d = await db(p);
  ok(d.users.find((u) => u.id === 'e1').perms.fahrzeuge.scope === 'eigene' && d.users.find((u) => u.id === 'e2').perms.fahrzeuge.scope === 'alle', 'Gespeichert: Sandra «Nur eigene», Marco «Alle»');
  await p.getByRole('button', { name: 'Protokoll' }).click();
  ok(await seen(p.getByText('Rechte Marco Keller: Fahrzeugverwaltung sehen (alle)')), 'Protokoll: «Rechte Marco Keller: Fahrzeugverwaltung sehen (alle)»');
  await p.keyboard.press('Escape');

  await p.goto(URL + '#/m/fahrzeuge');
  await p.getByRole('tab', { name: 'Belege' }).click();
  const adm = p.locator('section[aria-label="Belege aller Mitarbeitenden"]');
  ok(await seen(adm.locator('.rrec')) && await adm.locator('.rrec').count() === 7, 'Admin sieht alle 7 Belege');
  ok(await adm.getByRole('button', { name: /ändern/ }).count() === 7, 'Admin darf alle ändern');
  const leaPath = d.data.vehicle_receipts.find((r) => r.profile_id === 'e3').file_path;
  await adm.locator('.rrec', { hasText: 'Lea Brunner' }).getByRole('button', { name: /ändern/ }).click();
  const ed2 = p.locator('.modal', { hasText: 'Beleg ändern' });
  await ed2.getByRole('button', { name: 'Löschen' }).click();
  await p.getByRole('dialog', { name: 'Bitte bestätigen' }).getByRole('button', { name: 'Löschen' }).click();
  ok(await toast(p, 'Beleg gelöscht'), 'Admin löscht Leas Beleg');
  d = await db(p);
  ok(!d.data.vehicle_receipts.some((r) => r.profile_id === 'e3') && !d.files[leaPath], 'Beleg und Bild entfernt');

  // Fahrzeug löschen: Belege bleiben
  await p.getByRole('tab', { name: /^Alle/ }).click();
  await p.locator('.li.veh', { hasText: '555 103' }).click();
  await p.getByRole('button', { name: 'Fahrzeug löschen' }).click();
  ok(await seen(p.getByText('Die Tankbelege bleiben mit dem Kennzeichen erhalten')), 'Löschen: Hinweis, dass die Belege bleiben');
  await p.getByRole('dialog', { name: 'Bitte bestätigen' }).getByRole('button', { name: 'Löschen' }).click();
  ok(await toast(p, 'Fahrzeug gelöscht'), 'Fahrzeug TG 555 103 gelöscht');
  await p.getByRole('tab', { name: 'Belege' }).click();
  ok(await seen(p.locator('.rrec', { hasText: 'TG 555 103 (Fahrzeug gelöscht)' })), 'Beleg bleibt mit Kennzeichen «(Fahrzeug gelöscht)»');
  await logout(p);

  // ---------- Sandra mit «Nur eigene» ----------
  await login(p, 'Disponentin', false);
  await p.goto(URL + '#/m/fahrzeuge');
  await p.getByRole('tab', { name: 'Meine Belege' }).click();
  ok(await seen(p.getByText('Sie sehen hier nur Ihre eigenen Belege')), 'Sandra mit «Nur eigene»: nur eigene Belege (keine)');
  await logout(p);

  // ---------- Handy ----------
  const m = await b.newContext({ ...devices['iPhone 13'], reducedMotion: 'reduce', locale: 'de-CH' });
  const mp = await m.newPage();
  mp.on('pageerror', (e) => errors.push('pageerror (Handy): ' + e.message));
  await login(mp, 'Techniker');
  await mp.locator('.tile', { hasText: 'Fahrzeug' }).click();
  const mb = mp.getByRole('button', { name: /^Beleg/ });
  ok(await seen(mb) && await mb.isVisible(), 'Handy: Knopf «Beleg» sichtbar');
  await mb.click();
  const md = mp.locator('.modal', { hasText: 'Beleg hochladen' });
  ok(await seen(md.getByText('Foto aufnehmen')), 'Handy: «Foto aufnehmen» im Dialog');
  await md.locator('label', { hasText: 'Foto aufnehmen' }).locator('input').setInputFiles(FOTO);
  await md.locator('#rc-m').fill('85300');
  await md.locator('#rc-a').fill('88.10');
  await mp.screenshot({ path: S + 'belege-handy-dialog.png' });
  await md.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(mp, 'Beleg gespeichert'), 'Handy: Beleg gespeichert');
  const wide = await mp.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  ok(!wide, 'Handy: nichts ragt seitlich heraus');
  await mp.screenshot({ path: S + 'belege-handy.png', fullPage: true });
  await m.close();

  await b.close(); srv.close();
  console.log(errors.length ? '\n' + errors.join('\n') : '\nAlles ok');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
