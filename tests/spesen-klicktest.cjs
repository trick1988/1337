// Klicktest: Modul «Spesen» (0017_spesen.sql). Techniker: Beleg fotografieren (ohne Beleg abgelehnt, Hinweis Höchstbetrag),
// Kilometer mit Betrag, Pauschale aus dem Reglement, doppelt erfasst (Rückfrage), ändern und löschen, Reglement nur lesen,
// ohne «bearbeiten» keine Freigabe. Disponentin (Spesen bearbeiten): Startseite führt zur Freigabe, Hinweise, eigene Spesen
// nicht selbst freigeben, ablehnen mit Grund, alle ohne Hinweis genehmigen, MWST korrigieren, separat auszahlen und
// rückgängig, Auswertung mit CSV. Techniker korrigiert die abgelehnte Spese. Admin: eigene Spesen und die der Disponentin
// freigeben, Reglement ändern (Ansatz, Belegpflicht ab Betrag, Pauschale), Lohnabrechnung mit Spesen, Hinweis auf neue
// genehmigte Spesen, «Neu berechnen», Freigabe des Lohns = ausbezahlt, Beleg bleibt geschützt, Cockpit «Spesen».
// Handy-Breite ohne seitliches Scrollen.
// Start: npm run build:demo && node tests/spesen-klicktest.cjs   (Bildschirmfotos: SHOTS=<ordner>)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };
const srv = http.createServer((q, s) => {
  let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s);
}).listen(4983);
const URL = 'http://localhost:4983/index.html';
const S = (process.env.SHOTS || os.tmpdir()) + '/';
const KEY = 'trick2-demo-v21';
const FOTO = path.join(__dirname, 'fixtures', 'bestellliste-foto.jpg');
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const watch = (p) => { p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); };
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
const go = async (p, hash, sel) => { await p.goto(URL + '#' + hash); if (sel) await p.waitForSelector(sel); else await p.waitForTimeout(600); };
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = iso(new Date());
// Freigabe des Lohns zählt nach Schweizer Zeit (zwischen 23 und 24 Uhr UTC schon der nächste Tag)
const todayCh = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Zurich' }).format(new Date());
const ch = (s) => s.split('-').reverse().join('.');
const chf = (n) => { const [i, f] = Math.abs(n).toFixed(2).split('.'); return `${n < 0 ? '−' : ''}Fr. ${i.replace(/\B(?=(\d{3})+(?!\d))/g, '’')}${f === '00' ? '.–' : '.' + f}`; };
const r2 = (n) => Math.round(n * 100) / 100;
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const CUR = today.slice(0, 7), label = (m) => `${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`;
const claimsOf = (d, who) => d.data.expense_claims.filter((c) => c.profile_id === who);
const kpi = (p, l) => p.locator('.kpi', { hasText: l }).locator('b').innerText();
const dlg = (p, name) => p.getByRole('dialog', { name });

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1360, height: 900 }, reducedMotion: 'reduce', locale: 'de-CH', acceptDownloads: true });
  const p = await ctx.newPage(); watch(p);

  // ---------- Techniker: eigene Spesen ----------
  await login(p, 'Techniker');
  ok(await seen(p.locator('.tile', { hasText: 'Spesen' })), 'Kachel «Spesen» auf der Startseite');
  await p.locator('.tile', { hasText: 'Spesen' }).click();
  await p.waitForSelector('[aria-label="Meine Spesen"]');
  let d = await db(p);
  const sum = (l) => r2(l.reduce((s, c) => s + Number(c.amount), 0));
  const mine0 = claimsOf(d, 'e2');
  ok(await kpi(p, 'Offen') === chf(sum(mine0.filter((c) => c.status === 'offen'))), 'Kennzahl offen: ' + await kpi(p, 'Offen'));
  ok(await kpi(p, 'Ausbezahlt') === chf(sum(mine0.filter((c) => c.status === 'ausbezahlt'))), 'Kennzahl ausbezahlt (Vormonat mit dem Lohn): ' + await kpi(p, 'Ausbezahlt'));
  ok(await seen(p.getByText('mit dem Lohn ausbezahlt')), 'Ausbezahlte Spesen: «mit dem Lohn ausbezahlt»');
  ok(!(await p.getByRole('tab', { name: /Freigeben/ }).count()) && !(await p.locator('.tabs button', { hasText: 'Freigeben' }).count()), 'Ohne «bearbeiten» keine Freigabe');
  ok(await p.locator('.sprow').count() === mine0.length, `Nur die eigenen Spesen (${mine0.length})`);

  // Beleg erfassen: ohne Beleg abgelehnt, Hinweis über dem Höchstbetrag
  await p.getByRole('button', { name: 'Beleg erfassen' }).first().click();
  let m = dlg(p, 'Beleg erfassen');
  await m.getByLabel('Betrag (Fr.) *').fill('35');
  await m.getByLabel('Wofür').fill('Mittagessen Kunde Seuzach');
  ok(await seen(m.getByText('Über dem Höchstbetrag von Fr. 30.– laut Spesenreglement')), 'Hinweis Höchstbetrag Verpflegung Fr. 30.–');
  await m.getByLabel('Betrag (Fr.) *').fill('24,50');
  ok(!(await m.getByText('Höchstbetrag von').count()), 'Unter dem Höchstbetrag: kein Hinweis');
  await m.getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(m.locator('.err', { hasText: 'Bitte den Beleg fotografieren' }).or(m.getByText('Bitte den Beleg fotografieren'))), 'Ohne Beleg: «Bitte den Beleg fotografieren …»');
  ok(await m.getByLabel('MWST im Betrag').inputValue() === '8.1', 'MWST Verpflegung vorgeschlagen: 8.1 %');
  await m.locator('label', { hasText: 'Foto aufnehmen' }).locator('input').setInputFiles(FOTO);
  ok(await seen(m.getByAltText('Vorschau des Belegs')), 'Vorschau des Fotos');
  await m.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Spesen erfasst: Fr. 24.50'), 'Beleg erfasst: Fr. 24.50');
  d = await db(p);
  const meal = claimsOf(d, 'e2').find((c) => c.text === 'Mittagessen Kunde Seuzach');
  ok(meal && meal.status === 'offen' && meal.amount === 24.5 && meal.vat_rate === 8.1 && meal.date === today && String(meal.file_path).startsWith('c1/personal/e2/') && !!d.files[meal.file_path], 'Gespeichert: offen, mit Beleg im eigenen Ordner');

  // Kilometer
  await p.getByRole('button', { name: 'Kilometer', exact: true }).click();
  m = dlg(p, 'Kilometer erfassen');
  await m.getByLabel('Kilometer *').fill('42');
  ok(await seen(m.getByText('Fr. 0.70 pro km · Fr. 29.40')), 'Kilometer: Betrag sofort sichtbar (42 × 0.70)');
  await m.getByRole('button', { name: 'Speichern' }).click();
  ok(await m.getByLabel('Strecke *').evaluate((e) => e.validity.valueMissing) && await m.isVisible(), 'Kilometer ohne Strecke: Pflichtfeld, nicht gespeichert');
  await m.getByLabel('Strecke *').fill('Winterthur – Zürich und zurück');
  await m.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Spesen erfasst: Fr. 29.40'), 'Kilometer erfasst: Fr. 29.40');

  // Pauschale
  await p.getByRole('button', { name: 'Pauschale', exact: true }).click();
  m = dlg(p, 'Pauschale erfassen');
  await m.getByLabel('Pauschale *').selectOption('Pikett-Nachtessen');
  await m.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Spesen erfasst: Fr. 25.–'), 'Pauschale erfasst: Fr. 25.–');
  d = await db(p);
  const km = claimsOf(d, 'e2').find((c) => c.category === 'km' && c.date === today), flat = claimsOf(d, 'e2').find((c) => c.text === 'Pikett-Nachtessen');
  ok(km && km.km === 42 && km.km_rate === 0.7 && km.amount === 29.4 && km.vat_rate === 0 && !km.file_path, 'Kilometer: 42 km à 0.70, ohne MWST und Beleg');
  ok(flat && flat.amount === 25 && flat.category === 'pauschale' && flat.vat_rate === 0, 'Pauschale mit dem Betrag aus dem Reglement');

  // Doppelt erfasst: Rückfrage
  await p.getByRole('button', { name: 'Beleg erfassen' }).first().click();
  m = dlg(p, 'Beleg erfassen');
  await m.locator('label', { hasText: 'Datei wählen' }).locator('input').setInputFiles(FOTO);
  await m.getByLabel('Betrag (Fr.) *').fill('24.50');
  ok(await seen(m.getByText('Gleicher Betrag am gleichen Tag ist schon erfasst')), 'Hinweis: vielleicht doppelt');
  await m.getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(dlg(p, 'Bitte bestätigen').getByText('Trotzdem speichern?')), 'Doppelt: Rückfrage vor dem Speichern');
  await dlg(p, 'Bitte bestätigen').getByRole('button', { name: 'Abbrechen' }).click();
  await m.getByRole('button', { name: 'Abbrechen' }).click();
  d = await db(p);
  ok(claimsOf(d, 'e2').filter((c) => c.amount === 24.5).length === 1, 'Abgebrochen: nichts doppelt gespeichert');

  // Ändern und löschen
  await p.locator('.sprow', { hasText: 'Winterthur – Zürich' }).getByRole('button', { name: 'Ändern' }).click();
  m = dlg(p, 'Spesen ändern');
  await m.getByLabel('Kilometer *').fill('50');
  await m.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Spesen gespeichert'), 'Kilometer geändert');
  await p.locator('.sprow', { hasText: 'Pauschale Pikett-Nachtessen' }).getByRole('button', { name: 'Ändern' }).click();
  await dlg(p, 'Spesen ändern').getByRole('button', { name: 'Löschen' }).click();
  await dlg(p, 'Bitte bestätigen').getByRole('button', { name: 'Löschen' }).click();
  ok(await toast(p, 'Spesen gelöscht'), 'Pauschale gelöscht');
  d = await db(p);
  ok(claimsOf(d, 'e2').find((c) => c.id === km.id).amount === 35 && !claimsOf(d, 'e2').some((c) => c.id === flat.id), 'Kilometer jetzt Fr. 35.– (50 km), Pauschale weg');
  ok(!(await p.locator('.sprow', { hasText: 'Mittagessen auswärts' }).getByRole('button').count()), 'Genehmigte Spesen lassen sich nicht ändern');

  // Reglement nur lesen; Freigabe-Link ohne Recht führt zu «Meine Spesen»
  await p.locator('.tabs button', { hasText: 'Reglement' }).click();
  const rg = p.locator('[aria-label="Spesenreglement"]');
  ok(await seen(rg.getByText('Privatauto: Fr. 0.70 pro Kilometer')) && await seen(rg.getByText('Verpflegung: höchstens Fr. 30.–')) && await seen(rg.getByText('Pauschale «Mittagessen auswärts»: Fr. 20.–')), 'Reglement für alle lesbar');
  ok(!(await rg.getByRole('button', { name: 'Reglement speichern' }).count()), 'Reglement ändert nur der Admin');
  await go(p, '/m/spesen?ansicht=freigeben', '[aria-label="Meine Spesen"]');
  ok(!(await p.locator('[aria-label="Zur Freigabe"]').count()), 'Freigabe-Link ohne Recht: nur «Meine Spesen»');
  await p.screenshot({ path: S + 'spesen-meine.png', fullPage: true });
  await logout(p);

  // ---------- Disponentin: freigeben ----------
  await login(p, 'Disponentin', false);
  d = await db(p);
  const openOthers = d.data.expense_claims.filter((c) => c.status === 'offen' && c.profile_id !== 'e1');
  const rem = p.locator('a, button', { hasText: `${openOthers.length} Spesen-Einträge freigeben` });
  ok(await seen(rem), `Startseite: ${openOthers.length} Spesen-Einträge freigeben (ohne die eigenen)`);
  await rem.first().click();
  await p.waitForSelector('[aria-label="Zur Freigabe"]');
  ok(await seen(p.locator('.tabs button', { hasText: 'Freigeben' }).getByText(String(openOthers.length))), 'Reiter «Freigeben» mit Anzahl');
  const gm = p.getByRole('group', { name: 'Spesen Marco Keller' });
  const seeblick = gm.locator('.sprow', { hasText: 'Mittagessen Baustelle Hotel Seeblick' });
  ok(await seen(seeblick.locator('.pill.amber', { hasText: 'Über dem Höchstbetrag von Fr. 30.–' })), 'Hinweis bei Fr. 38.50 Verpflegung');
  ok(await seen(p.getByRole('group', { name: 'Spesen Sandra Meier' }).getByText('Eigene Spesen gibt eine andere Person frei')), 'Eigene Spesen: nicht selbst freigeben');
  ok(!(await p.getByRole('group', { name: 'Spesen Sandra Meier' }).getByRole('button', { name: /genehmigen/ }).count()), 'Kein «Genehmigen» bei eigenen Spesen');
  // Ablehnen mit Grund
  await seeblick.getByRole('button', { name: /ablehnen$/ }).click();
  m = dlg(p, 'Spesen ablehnen');
  await m.getByRole('button', { name: 'Ablehnen' }).click();
  ok(await seen(m.getByText('Bitte einen Grund angeben')), 'Ablehnen ohne Grund nicht möglich');
  await m.getByLabel('Grund *').fill('Über dem Höchstbetrag: bitte nur das eigene Essen (Fr. 30.–)');
  await m.getByRole('button', { name: 'Ablehnen' }).click();
  ok(await toast(p, 'Abgelehnt. Marco sieht den Grund.'), 'Abgelehnt mit Grund');
  // Alle ohne Hinweis genehmigen (Marco: Beleg Fr. 24.50, Parkgebühr Fr. 8.–, Kilometer Fr. 35.–, Kilometer Frauenfeld)
  d = await db(p);
  const clean = d.data.expense_claims.filter((c) => c.profile_id === 'e2' && c.status === 'offen');
  await gm.getByRole('button', { name: `Alle ohne Hinweis genehmigen (${clean.length})` }).click();
  ok(await toast(p, `${clean.length} Spesen genehmigt (${chf(sum(clean))})`), `${clean.length} Spesen von Marco auf einmal genehmigt (${chf(sum(clean))})`);
  d = await db(p);
  ok(clean.every((c) => { const x = d.data.expense_claims.find((y) => y.id === c.id); return x.status === 'genehmigt' && x.decided_by === 'e1' && !!x.decided_at; }), 'Genehmigt mit Person und Zeitpunkt');
  // Details: MWST korrigieren, genehmigen
  const gl = p.getByRole('group', { name: 'Spesen Lea Brunner' });
  await gl.getByRole('button', { name: /^Details/ }).click();
  m = dlg(p, 'Spesen Lea Brunner');
  ok(await seen(m.locator('.rthumb img')), 'Details: Beleg als Bild');
  await m.getByLabel('MWST im Betrag').selectOption('0');
  ok(await seen(m.getByText('Vorsteuer Fr. 0.–')), 'Vorsteuer sofort neu');
  await m.getByRole('button', { name: 'MWST speichern' }).click();
  ok(await toast(p, 'MWST-Satz gespeichert'), 'MWST-Satz korrigiert');
  await gl.getByRole('button', { name: /^Details/ }).click();
  await dlg(p, 'Spesen Lea Brunner').getByRole('button', { name: 'Genehmigen' }).click();
  ok(await toast(p, 'Genehmigt.'), 'In den Details genehmigt');
  // Separat ausbezahlt und rückgängig
  const appr = p.locator('[aria-label="Genehmigt, noch nicht ausbezahlt"]');
  await appr.locator('.sprow', { hasText: 'Winterthur – Schaffhausen' }).getByRole('button', { name: /^Details/ }).click();
  m = dlg(p, 'Spesen Lea Brunner');
  ok(await m.getByLabel('Separat ausbezahlt am').inputValue() === today, 'Auszahlungsdatum: heute');
  await m.getByRole('button', { name: 'Separat ausbezahlt' }).click();
  ok(await toast(p, 'Als separat ausbezahlt markiert'), 'Separat ausbezahlt');
  d = await db(p);
  const lkm = d.data.expense_claims.find((c) => c.profile_id === 'e3' && c.category === 'km');
  ok(lkm.status === 'ausbezahlt' && lkm.payout === 'separat' && lkm.paid_at === today && lkm.decided_by === 'a1', 'Separat: ausbezahlt heute, Freigabe bleibt beim Admin');
  ok(!(await appr.locator('.sprow', { hasText: 'Winterthur – Schaffhausen' }).count()), 'Nicht mehr bei «noch nicht ausbezahlt»');
  // Auswertung mit CSV
  await p.locator('.tabs button', { hasText: 'Auswertung' }).click();
  ok(await seen(p.getByRole('table', { name: /Spesen pro Person/ }).getByText('Marco Keller')), 'Auswertung pro Person');
  ok(await seen(p.getByRole('table', { name: /Spesen pro Kategorie/ }).getByText('Kilometer Privatauto')), 'Auswertung pro Kategorie');
  ok(await seen(p.getByRole('table', { name: /Lohnausweis Ziffer 13/ })), 'Hilfe für den Lohnausweis');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'CSV für Treuhand' }).click()]);
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  ok(dl.suggestedFilename() === `Spesen-${today.slice(0, 4)}.csv` && csv.charCodeAt(0) === 0xfeff && csv.includes(';') && csv.includes('Marco Keller') && csv.includes('Lea Brunner'), 'CSV für das Treuhand: ' + dl.suggestedFilename());
  await p.screenshot({ path: S + 'spesen-auswertung.png', fullPage: true });
  await logout(p);

  // ---------- Techniker: abgelehnte Spese korrigieren ----------
  await login(p, 'Techniker', false);
  const back = p.locator('a, button', { hasText: 'Spesen abgelehnt' });
  ok(await seen(back), 'Startseite: «Spesen abgelehnt – bitte korrigieren»');
  await back.first().click();
  await p.waitForSelector('[aria-label="Meine Spesen"]');
  ok(await seen(p.locator('.sp-reason', { hasText: 'bitte nur das eigene Essen' })), 'Grund der Ablehnung sichtbar');
  await p.locator('.sprow', { hasText: 'Hotel Seeblick' }).getByRole('button', { name: 'Korrigieren' }).click();
  m = dlg(p, 'Spesen korrigieren');
  ok(await seen(m.getByText('bitte nur das eigene Essen')), 'Im Dialog: Grund der Ablehnung');
  await m.getByLabel('Betrag (Fr.) *').fill('19.50');
  await m.getByRole('button', { name: 'Wieder einreichen' }).click();
  ok(await toast(p, 'Korrigiert und wieder zur Freigabe eingereicht'), 'Wieder eingereicht');
  d = await db(p);
  const sb = claimsOf(d, 'e2').find((c) => c.text === 'Mittagessen Baustelle Hotel Seeblick');
  ok(sb.status === 'offen' && sb.amount === 19.5 && !sb.reason && !sb.decided_by, 'Wieder offen, Grund und Entscheid entfernt');
  await logout(p);

  // ---------- Admin: freigeben, Reglement, Lohn, Cockpit ----------
  await login(p, 'Firmen-Admin', false);
  await go(p, '/m/spesen?ansicht=freigeben', '[aria-label="Zur Freigabe"]');
  const gs = p.getByRole('group', { name: 'Spesen Sandra Meier' });
  await gs.getByRole('button', { name: /genehmigen$/ }).click();
  ok(await toast(p, 'Genehmigt: Fr. 20.– für Sandra'), 'Admin gibt die Spesen der Disponentin frei');
  // Reglement ändern
  await p.locator('.tabs button', { hasText: 'Reglement' }).click();
  const rf = p.locator('[aria-label="Spesenreglement"]');
  await rf.getByLabel('Privatauto: Fr. pro Kilometer').fill('0.75');
  await rf.getByLabel('Beleg', { exact: true }).selectOption('ab');
  await rf.getByLabel('Beleg Pflicht über (Fr.)').fill('20');
  await rf.getByRole('button', { name: 'Pauschale', exact: true }).click();
  await rf.getByLabel('Pauschale 3: Name').fill('mittagessen auswärts');
  await rf.getByLabel('Pauschale 3: Betrag').fill('8');
  await rf.getByRole('button', { name: 'Reglement speichern' }).click();
  ok(await seen(rf.getByText('gibt es zweimal')), 'Doppelte Pauschale abgelehnt');
  await rf.getByLabel('Pauschale 3: Name').fill('Znüni');
  await rf.getByRole('button', { name: 'Reglement speichern' }).click();
  ok(await toast(p, 'Spesenreglement gespeichert'), 'Reglement gespeichert');
  d = await db(p);
  const cs = d.data.company_settings.find((x) => x.company_id === 'c1');
  ok(cs.km_rate === 0.75 && cs.exp_receipt_min === 20 && cs.exp_flats.length === 3 && cs.exp_flats[2].label === 'Znüni' && cs.exp_limits.verpflegung === 30, 'Reglement: 0.75/km, Beleg ab Fr. 20, Pauschale Znüni');
  // Eigene Spesen als Admin: Belegpflicht ab Fr. 20, neuer Ansatz
  await p.getByRole('button', { name: 'Beleg erfassen' }).first().click();
  m = dlg(p, 'Beleg erfassen');
  await m.getByLabel('Kategorie').selectOption('parkieren');
  await m.getByLabel('Betrag (Fr.) *').fill('25');
  await m.getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(m.getByText('Über Fr. 20.– braucht es einen Beleg')), 'Über Fr. 20.– ohne Beleg abgelehnt');
  await m.getByLabel('Betrag (Fr.) *').fill('12');
  await m.getByLabel('Wofür').fill('Parkuhr Kunde Frauenfeld');
  await m.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Spesen erfasst: Fr. 12.–'), 'Unter Fr. 20.– ohne Beleg erfasst');
  await p.getByRole('button', { name: 'Kilometer', exact: true }).click();
  m = dlg(p, 'Kilometer erfassen');
  await m.getByLabel('Kilometer *').fill('10');
  await m.getByLabel('Strecke *').fill('Winterthur – Seuzach und zurück');
  await m.getByRole('button', { name: 'Speichern' }).click();
  ok(await toast(p, 'Spesen erfasst: Fr. 7.50'), 'Neuer Ansatz: 10 km × 0.75 = Fr. 7.50');
  await p.locator('.tabs button', { hasText: 'Freigeben' }).click();
  const ga = p.getByRole('group', { name: 'Spesen Reto Meier' });
  await ga.getByRole('button', { name: 'Alle ohne Hinweis genehmigen (2)' }).click();
  ok(await toast(p, '2 Spesen genehmigt'), 'Admin genehmigt die eigenen Spesen');

  // Lohnabrechnung mit Spesen
  d = await db(p);
  const appr2 = claimsOf(d, 'e2').filter((c) => c.status === 'genehmigt' && c.date <= today);
  await go(p, '/m/buchhaltung', '.tabs');
  await p.getByRole('button', { name: 'Löhne', exact: true }).click();
  const list = p.getByLabel('Löhne ' + label(CUR));
  await list.locator('.li', { hasText: 'Marco Keller' }).click();
  await p.locator('.top h1', { hasText: 'Marco Keller · ' + label(CUR) }).waitFor();
  await p.getByRole('button', { name: 'Als Entwurf speichern' }).click();
  ok(await toast(p, 'Abrechnung'), 'Abrechnung für Marco als Entwurf gespeichert');
  d = await db(p);
  let slip = d.data.payslips.find((s) => s.profile_id === 'e2' && s.month === CUR + '-01');
  let lines = (slip?.lines ?? []).filter((l) => Array.isArray(l.claims));
  const inSlip = lines.flatMap((l) => l.claims);
  ok(inSlip.length === appr2.length && appr2.every((c) => inSlip.includes(c.id)) && r2(lines.reduce((s, l) => s + l.amount, 0)) === sum(appr2), `Lohn: ${appr2.length} genehmigte Spesen (${chf(sum(appr2))}) ohne Abzüge`);
  ok(lines.some((l) => l.text.includes('Kilometer') && l.unit === 'km'), 'Eigene Zeile für Kilometer');
  ok(appr2.every((c) => { const x = d.data.expense_claims.find((y) => y.id === c.id); return x.payslip_id === slip.id && x.payout === 'lohn' && x.status === 'genehmigt'; }), 'Spesen mit der Abrechnung verknüpft (noch genehmigt)');
  ok(r2(slip.net) === r2(slip.gross - slip.deductions + slip.lines.filter((l) => l.kind === 'spesen').reduce((s, l) => s + l.amount, 0)), 'Auszahlung = Netto + Spesen');
  // Neue genehmigte Spese nach dem Erstellen: Hinweis, «Neu berechnen»
  await go(p, '/m/spesen?ansicht=freigeben', '[aria-label="Zur Freigabe"]');
  await p.getByRole('group', { name: 'Spesen Marco Keller' }).locator('.sprow', { hasText: 'Hotel Seeblick' }).getByRole('button', { name: /genehmigen$/ }).click();
  ok(await toast(p, 'Genehmigt: Fr. 19.50 für Marco'), 'Korrigierte Spese genehmigt');
  ok(await seen(p.locator('[aria-label="Genehmigt, noch nicht ausbezahlt"]').getByText('in der Lohnabrechnung (Entwurf)')), 'Bei der Freigabe sichtbar: in der Lohnabrechnung');
  await go(p, '/m/buchhaltung', '.tabs');
  await p.getByRole('button', { name: 'Löhne', exact: true }).click();
  await p.getByLabel('Löhne ' + label(CUR)).locator('.li', { hasText: 'Marco Keller' }).click();
  await p.locator('.top h1', { hasText: 'Marco Keller · ' + label(CUR) }).waitFor();
  ok(await seen(p.getByText('1 genehmigter Spesen-Eintrag ist noch nicht in dieser Abrechnung')), 'Hinweis: neue genehmigte Spesen');
  await p.getByRole('button', { name: 'Neu berechnen' }).click();
  ok(await seen(p.locator('.prow', { hasText: 'Verpflegung' })), 'Nach «Neu berechnen»: Zeile Verpflegung');
  await p.getByRole('button', { name: 'Speichern', exact: true }).click();
  ok(await toast(p, 'Abrechnung gespeichert'), 'Gespeichert');
  await p.getByRole('button', { name: 'Freigeben', exact: true }).click();
  await p.locator('.sheet').getByRole('button', { name: 'Freigeben' }).click();
  ok(await toast(p, 'Abrechnung freigegeben'), 'Lohn freigegeben');
  d = await db(p);
  slip = d.data.payslips.find((s) => s.profile_id === 'e2' && s.month === CUR + '-01');
  const all2 = claimsOf(d, 'e2').filter((c) => c.payslip_id === slip.id);
  ok(all2.length === appr2.length + 1 && all2.every((c) => c.status === 'ausbezahlt' && c.paid_at === todayCh && c.payout === 'lohn'), `Mit der Freigabe: ${all2.length} Spesen ausbezahlt`);
  // Beleg ausbezahlter Spesen bleibt
  const kept = all2.find((c) => c.file_path);
  ok(kept && !!d.files[kept.file_path], 'Beleg der ausbezahlten Spesen bleibt gespeichert');

  // Cockpit: Spesen als eigene Kostenart
  await go(p, '/m/cockpit', '.kpis');
  const costs = await p.locator('.card', { hasText: 'Kosten nach Art' }).locator('.ckrank li .cklbl').allInnerTexts();
  ok(costs.some((c) => c.startsWith('Spesen')), 'Cockpit: Kostenart «Spesen»');
  await p.screenshot({ path: S + 'spesen-cockpit.png', fullPage: true });
  await logout(p);

  // ---------- Buchhaltung ohne «Spesen bearbeiten»: nur eigene ----------
  await login(p, 'Buchhaltung', false);
  await go(p, '/m/spesen', '.tabs');
  ok(!(await p.locator('.tabs button', { hasText: 'Freigeben' }).count()) && !(await p.locator('.sprow').count()), 'Buchhaltung: keine Freigabe, nur eigene (keine)');
  await logout(p);

  // ---------- Handy ----------
  const phone = await b.newContext({ ...devices['iPhone 13'], locale: 'de-CH' });
  const q = await phone.newPage(); watch(q);
  await q.goto(URL); await q.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(await db(p))]);
  await login(q, 'Techniker', false);
  await go(q, '/m/spesen', '[aria-label="Meine Spesen"]');
  const wide = await q.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok(wide <= 1, 'Handy: kein seitliches Scrollen (' + wide + ')');
  await q.getByRole('button', { name: 'Beleg erfassen' }).first().click();
  const mb = await dlg(q, 'Beleg erfassen').boundingBox();
  ok(mb && mb.width <= 390 + 1, 'Handy: Dialog passt in die Breite');
  await q.screenshot({ path: S + 'spesen-handy.png' });
  await phone.close();

  await b.close(); srv.close();
  const real = errors.filter((e) => !/Failed to load resource|ERR_|net::/.test(e));
  console.log(real.length ? '\n' + real.join('\n') : '\nAlle Prüfungen bestanden.');
  process.exit(real.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
