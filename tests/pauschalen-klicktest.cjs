// Klicktest: Pauschalbeträge nach dem Einsatz (0010_pauschalen.sql). Admin pflegt Pauschalen und den Standard, vergibt das Recht
// «Preise selbst eintragen», stellt einen Auftrag auf Stundensatz; Techniker übernimmt Pauschalen mit einem Klick (ohne und mit Recht),
// Rechnungsentwurf und Rapport zeigen nur den Text für den Kunden; Buchhaltung fügt eine Pauschale in eine Rechnung ein.
// Start: npm run build:demo && node tests/pauschalen-klicktest.cjs   (Bildschirmfotos: SHOTS=<ordner>)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), zlib = require('zlib');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4984);
const URL = 'http://localhost:4984/index.html';
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
const KEY = 'trick2-demo-v31';
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const watch = (p) => { p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const toast = async (p, want) => { await p.locator('.toast.on', { hasText: want }).waitFor({ timeout: 8000 }).catch(() => undefined); return p.locator('.toast').innerText(); };
const db = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const save = (p, d) => p.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(d)]);
/** Alle Texte eines PDFs (aus «(Text) Tj»), ohne Escape-Zeichen */
const pdfText = (buf) => {
  let out = '';
  for (const m of buf.toString('latin1').matchAll(/stream\r?\n([\s\S]*?)endstream/g)) {
    let t; try { t = zlib.inflateSync(Buffer.from(m[1], 'latin1'), { finishFlush: zlib.constants.Z_SYNC_FLUSH }).toString('latin1'); } catch { continue; }
    for (const x of t.matchAll(/\(((?:[^()\\]|\\.)*)\) Tj/g)) out += x[1].replace(/\\(.)/g, '$1') + '\n';
  }
  return out;
};
async function login(p, label, reset = true) {
  await p.goto(URL); if (reset) { await p.evaluate(() => localStorage.clear()); await p.reload(); }
  await p.getByRole('button', { name: new RegExp('^' + label) }).click(); await p.waitForSelector('.tiles');
}
async function logout(p) {
  await p.getByRole('button', { name: 'Benutzermenü' }).click();
  await p.locator('.menu').getByRole('button', { name: 'Abmelden' }).click(); await p.waitForSelector('text=Demo-Zugänge');
}
/** Wartet, bis der Locator genau n Elemente hat */
const countIs = async (loc, n) => { for (let i = 0; i < 50; i++) { if (await loc.count() === n) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };
const todayOf = (p) => p.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 1000 }, locale: 'de-CH', reducedMotion: 'reduce' });
  await ctx.route('**/wmts.geo.admin.ch/**', (r) => r.abort());
  await ctx.route('**/vectortiles*.geo.admin.ch/**', (r) => r.abort()); // Vektorkarte im Test nicht laden: Rasterkarte wie bisher
  await ctx.route('**/api3.geo.admin.ch/**', (r) => r.abort());
  const p = await ctx.newPage(); watch(p);

  // ---------- Admin: Standard und Pauschalen in den Einstellungen ----------
  await login(p, 'Firmen-Admin');
  await p.locator('a.tile.admin[href$="einstellungen"]').click(); await p.waitForSelector('.settings');
  ok(await p.getByRole('radio', { name: 'Pauschalbetrag' }).getAttribute('aria-checked') === 'true', 'Einstellungen: Standard-Abrechnung «Pauschalbetrag»');
  ok(await seen(p.getByText('Neue Aufträge erzeugen nach «Erledigt» einen Rechnungsentwurf mit der gewählten Pauschale.')), 'Erklärung: Rechnungsentwurf mit der gewählten Pauschale');
  const card = p.locator('section[aria-label="Pauschalen"]');
  ok(await countIs(card.locator('.flatrow'), 5), 'Fünf Beispiel-Pauschalen');
  ok((await card.locator('.flatrow').first().innerText()).includes('Kunde sieht: «Wespennest»'), '«Wespennest (klein)»: Kunde sieht «Wespennest»');
  ok(await seen(card.locator('.flatrow', { hasText: 'Bettwanzen' }).getByText('Preis vor Ort')), 'Pauschale ohne Preis: «Preis vor Ort»');
  // Neue Pauschale: mit der Eingabetaste speichern, ohne das Einstellungsformular abzuschicken
  await card.getByRole('button', { name: 'Pauschale hinzufügen' }).click();
  const dlg = p.getByRole('dialog', { name: 'Neue Pauschale' });
  await dlg.getByLabel('Name (intern) *').fill('Wespennest (Dach, schwer zugänglich)');
  ok((await dlg.innerText()).includes('Der Kunde sieht: «Wespennest»'), 'Vorschau im Dialog: Kunde sieht «Wespennest»');
  await dlg.getByLabel('Preis (Fr., exkl. MWST)').fill('480');
  await p.screenshot({ path: S + 'pauschal-1-neu.png' });
  await dlg.getByLabel('Preis (Fr., exkl. MWST)').press('Enter');
  const t1 = await toast(p, 'Pauschale');
  ok(t1.includes('Pauschale «Wespennest (Dach, schwer zugänglich)» gespeichert'), 'Eingabetaste speichert die Pauschale (nicht die Einstellungen)');
  ok(await countIs(card.locator('.flatrow'), 6) && (await card.locator('.flatrow').last().innerText()).includes('Fr. 480.–'), 'Neue Pauschale steht am Ende mit Fr. 480.–');
  // Gleicher Name: Fehlermeldung
  await card.getByRole('button', { name: 'Pauschale hinzufügen' }).click();
  await dlg.getByLabel('Name (intern) *').fill('wespennest (KLEIN)');
  await dlg.getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(dlg.locator('.err', { hasText: 'gibt es schon' })), 'Gleicher Name: «Die Pauschale … gibt es schon»');
  await dlg.getByRole('button', { name: 'Abbrechen' }).click();
  // Bearbeiten: eigener Text auf der Rechnung
  await card.locator('.flatrow', { hasText: 'Dach, schwer' }).getByRole('button', { name: 'Bearbeiten' }).click();
  const ed = p.getByRole('dialog', { name: 'Pauschale bearbeiten' });
  await ed.getByLabel('Text auf der Rechnung').fill('Wespennest Dach');
  await ed.getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(card.locator('.flatrow', { hasText: 'Kunde sieht: «Wespennest Dach»' })), 'Eigener Text auf der Rechnung gespeichert');
  // Nach oben schieben
  await card.getByRole('button', { name: '«Wespennest (Dach, schwer zugänglich)» nach oben' }).click();
  await p.waitForTimeout(400);
  ok((await card.locator('.flatrow').nth(4).innerText()).includes('Dach, schwer'), 'Nach oben verschoben (jetzt an 5. Stelle)');
  // Löschen mit Nachfrage: die Nachfrage schickt das Einstellungsformular nicht ab
  await card.getByRole('button', { name: '«Wespennest (Dach, schwer zugänglich)» löschen' }).click();
  const ask = p.getByRole('dialog', { name: 'Bitte bestätigen' });
  ok((await ask.innerText()).includes('Bestehende Rechnungen bleiben unverändert'), 'Löschen: Nachfrage');
  await ask.getByRole('button', { name: 'Löschen' }).click();
  ok((await toast(p, 'gelöscht')).includes('gelöscht') && await countIs(card.locator('.flatrow'), 5), 'Pauschale gelöscht (wieder 5)');
  ok(!(await p.locator('.toast').innerText()).includes('Einstellungen gespeichert'), 'Dabei wurden die Einstellungen nicht gespeichert');
  // Standard umstellen und zurück
  await p.getByRole('radio', { name: 'Stundensatz und Anfahrt' }).click();
  await p.getByRole('button', { name: 'Einstellungen speichern' }).click();
  await toast(p, 'Einstellungen gespeichert');
  ok((await db(p)).data.company_settings.find((c) => c.company_id === 'c1').bill_mode === 'stunden', 'Standard «Stundensatz» gespeichert');
  await p.getByRole('radio', { name: 'Pauschalbetrag' }).click();
  await p.getByRole('button', { name: 'Einstellungen speichern' }).click();
  await p.waitForTimeout(500);
  ok((await db(p)).data.company_settings.find((c) => c.company_id === 'c1').bill_mode === 'pauschal', 'Standard wieder «Pauschalbetrag»');
  await card.scrollIntoViewIfNeeded(); await p.screenshot({ path: S + 'pauschal-2-einstellungen.png', fullPage: true });

  // ---------- Admin: Recht «Preise selbst eintragen» ----------
  await p.goto(URL + '#/verwaltung');
  await p.getByRole('option', { name: /Nina Roth/ }).click();
  ok(await p.getByRole('switch', { name: 'Preise selbst eintragen' }).isDisabled(), 'Nina ohne Einsatzplanung: Schalter gesperrt');
  await p.getByRole('option', { name: /Marco Keller/ }).click();
  const sw = p.getByRole('switch', { name: 'Preise selbst eintragen' });
  ok(await sw.getAttribute('aria-checked') === 'true', 'Marco: «Preise selbst eintragen» eingeschaltet (Demo)');
  ok(await seen(p.locator('.rrow', { hasText: 'Einsatzplanung' }).getByText('mit eigenen Preisen')), 'Hinweis beim Modul: «mit eigenen Preisen»');
  await sw.click();
  ok((await toast(p, 'Marco')).includes('Marco übernimmt nur noch die Pauschalen mit festem Preis'), 'Recht entzogen');
  await p.getByRole('button', { name: 'Protokoll' }).click();
  ok(await seen(p.getByText('Preise selbst eintragen Marco Keller: nicht mehr erlaubt')), 'Im Protokoll vermerkt');
  await p.keyboard.press('Escape');

  // Drei Aufträge für Marco heute (mit Rechnung beim Kunden)
  const today = await todayOf(p);
  let d = await db(p);
  const site = d.data.sites.find((s) => s.company_id === 'c1' && s.street);
  const now = new Date().toISOString();
  const J = (id, title, start, end) => ({ id, company_id: 'c1', created_at: now, title, customer_id: site.customer_id, site_id: site.id, contact_name: null, contact_email: null, contact_phone: null, assignee_id: 'e2', team_ids: [], date: today, start_time: start, end_time: end, status: 'geplant', notes: null, report: null, billing: 'rechnung', bill_mode: null, done_at: null, created_by: 'a1' });
  d.data.jobs.push(J('pt1', 'Pauschal-Test Wespen', '05:00', '05:30'), J('pt2', 'Pauschal-Test Bettwanzen', '05:30', '06:00'), J('pt3', 'Pauschal-Test Aufwand', '06:00', '06:45'));
  await save(p, d); await p.reload(); await p.waitForSelector('.top');
  // Auftrag 3 im Auftragsdialog auf Stundensatz stellen
  await p.goto(URL + '#/m/einsatzplanung/auftrag/pt3'); await p.waitForSelector('.dhead');
  await p.getByRole('button', { name: 'Bearbeiten' }).click(); await p.waitForSelector('#j-t');
  const jm = p.locator('[aria-labelledby="j-bm"]');
  ok(await jm.getByRole('radio', { name: 'Pauschalbetrag' }).getAttribute('aria-checked') === 'true' && await seen(p.getByText('Standard aus den Firmeneinstellungen.')), 'Auftrag: Abrechnung «Pauschalbetrag» aus den Firmeneinstellungen');
  await jm.getByRole('radio', { name: 'Stundensatz' }).click();
  await p.getByRole('button', { name: 'Speichern' }).click();
  await p.waitForSelector('.modal', { state: 'detached' });
  ok((await db(p)).data.jobs.find((j) => j.id === 'pt3').bill_mode === 'stunden', 'Auftrag mit Abrechnung «Stundensatz» gespeichert');
  d = await db(p); d.session = null;
  const store = JSON.stringify(d);
  await logout(p);

  // ---------- Techniker ohne Recht auf dem Handy ----------
  const m = await b.newContext({ ...devices['iPhone 13'], reducedMotion: 'reduce', locale: 'de-CH' });
  const mp = await m.newPage(); watch(mp);
  await mp.goto(URL); await mp.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, store]);
  await login(mp, 'Techniker', false);
  await mp.goto(URL + '#/m/einsatzplanung'); await mp.waitForSelector('.myjobs');
  await mp.locator('.mycard', { hasText: 'Pauschal-Test Wespen' }).getByRole('button', { name: 'Erledigt' }).click(); await mp.waitForSelector('#rp-w');
  ok(await mp.getByRole('radio', { name: 'Pauschalbetrag' }).getAttribute('aria-checked') === 'true', 'Rapport: Abrechnung «Pauschalbetrag» vorgewählt');
  const chips = mp.locator('.flatpick button');
  ok(await chips.count() === 5, 'Fünf Pauschalen zum Antippen');
  ok((await chips.nth(0).innerText()).includes('Wespennest (klein) · Fr. 290.–') && (await chips.nth(4).innerText()).includes('Preis vor Ort'), 'Mit internem Namen und Preis (oder «Preis vor Ort»)');
  ok(await mp.getByRole('button', { name: 'Eigene Pauschale' }).count() === 0, 'Ohne Recht: keine eigene Pauschale');
  await mp.fill('#rp-w', 'Zwei Wespennester entfernt.');
  // Ohne Pauschale abschliessen: Hinweis, nichts wird abgelegt
  const docsBefore = (await db(mp)).data.customer_documents.length;
  await mp.getByRole('button', { name: 'Abschliessen und Rapport ablegen' }).click();
  ok(await seen(mp.locator('.modal .err', { hasText: 'Bitte eine Pauschale wählen oder auf «Stundensatz» umschalten.' })), 'Ohne Pauschale: «Bitte eine Pauschale wählen oder auf «Stundensatz» umschalten.»');
  ok((await db(mp)).data.customer_documents.length === docsBefore && (await db(mp)).data.jobs.find((j) => j.id === 'pt1').status === 'geplant', 'Dabei kein Rapport abgelegt, Auftrag bleibt offen');
  // Ein Klick übernimmt, nochmals tippen entfernt
  await chips.nth(1).click();
  ok(await chips.nth(1).getAttribute('aria-pressed') === 'true' && await mp.locator('.flatsel li').count() === 1, 'Ein Klick übernimmt «Wespennest (gross)»');
  await chips.nth(1).click();
  ok(await mp.locator('.flatsel li').count() === 0, 'Nochmals tippen nimmt sie wieder heraus');
  await chips.nth(0).click(); await chips.nth(4).click();
  ok(await mp.locator('.flatsel input.fprice').count() === 0, 'Ohne Recht: Preise nicht änderbar');
  ok((await mp.locator('.flatsel li').nth(1).innerText()).includes('Preis offen'), 'Pauschale ohne Preis: «Preis offen»');
  await mp.getByRole('textbox', { name: 'Anzahl Wespennest (klein)' }).fill('2');
  await mp.locator('.billopt', { hasText: 'Anfahrt' }).getByRole('checkbox').click();
  ok((await mp.locator('.billsum').innerText()).startsWith('Total Fr. 625.–') && (await mp.locator('.billsum').innerText()).includes('Preis noch offen'), 'Total Fr. 625.– (2 × 290 + Anfahrt 45), Preis noch offen');
  ok(await mp.getByRole('textbox', { name: 'Anzahl Wespennest (klein)' }).evaluate((e) => parseFloat(getComputedStyle(e).fontSize)) >= 16, 'Eingabefelder mit 16px Schrift (kein iPhone-Zoom)');
  const over = await mp.evaluate(() => [...document.querySelectorAll('.modal *')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).map((e) => e.className || e.tagName).slice(0, 5));
  ok(over.length === 0, 'Handy: Pauschalen passen in die Bildschirmbreite' + (over.length ? ' (' + over.join(', ') + ')' : ''));
  await mp.locator('.bill').scrollIntoViewIfNeeded(); await mp.screenshot({ path: S + 'pauschal-3-handy-ohne-recht.png' });
  await mp.getByRole('button', { name: 'Abschliessen und Rapport ablegen' }).click();
  const t2 = await toast(mp, 'Erledigt.');
  ok(t2.includes('Rechnungsentwurf') && t2.includes('Preis noch offen, bitte in der Buchhaltung eintragen'), 'Toast: Rechnungsentwurf, Preis noch offen');
  await mp.waitForSelector('.modal', { state: 'detached', timeout: 15000 });
  d = await db(mp);
  let inv = d.data.invoices.find((i) => i.job_id === 'pt1');
  ok(inv && inv.lines.map((l) => `${l.qty}×${l.text}@${l.price}`).join('|') === '2×Wespennest@290|1×Bettwanzen Behandlung@0|1×Anfahrtspauschale@45', 'Rechnungsentwurf: 2 × «Wespennest», «Bettwanzen Behandlung» (Preis offen), Anfahrt');
  await logout(mp);

  // ---------- Techniker mit Recht ----------
  d = await db(mp); d.users.find((u) => u.id === 'e2').price_free = true; await save(mp, d); await mp.reload();
  await login(mp, 'Techniker', false);
  await mp.goto(URL + '#/m/einsatzplanung'); await mp.waitForSelector('.myjobs');
  await mp.locator('.mycard', { hasText: 'Pauschal-Test Bettwanzen' }).getByRole('button', { name: 'Erledigt' }).click(); await mp.waitForSelector('#rp-w');
  await mp.fill('#rp-w', 'Schlafzimmer behandelt, Nest im Dach entfernt.');
  await chips.nth(4).click();
  await mp.getByRole('button', { name: 'Abschliessen und Rapport ablegen' }).click();
  ok(await seen(mp.locator('.modal .err', { hasText: 'Bitte den Preis für «Bettwanzen Behandlung (nach Besichtigung)» eintragen.' })), 'Mit Recht: leere Pauschale braucht einen Preis');
  await mp.getByRole('textbox', { name: 'Preis Bettwanzen Behandlung (nach Besichtigung) (Fr.)' }).fill('480');
  await chips.nth(1).click();
  const gross = mp.getByRole('textbox', { name: 'Preis Wespennest (gross) (Fr.)' });
  ok(await gross.inputValue() === '350', 'Preis der Pauschale vorausgefüllt (350)');
  await gross.fill('330');
  await mp.getByRole('button', { name: 'Eigene Pauschale' }).click();
  await mp.getByRole('textbox', { name: 'Eigene Pauschale: Text auf der Rechnung' }).fill('Zusatzkontrolle Estrich');
  await mp.getByRole('textbox', { name: 'Preis Eigene Pauschale (Fr.)' }).fill('90');
  ok((await mp.locator('.billsum').innerText()).startsWith('Total Fr. 900.–'), 'Total Fr. 900.– (480 + 330 + 90)');
  await mp.locator('.bill').scrollIntoViewIfNeeded(); await mp.screenshot({ path: S + 'pauschal-4-handy-mit-recht.png' });
  await mp.getByRole('button', { name: 'Abschliessen und Rapport ablegen' }).click();
  ok(!(await toast(mp, 'Erledigt.')).includes('Preis noch offen'), 'Toast ohne «Preis noch offen»');
  await mp.waitForSelector('.modal', { state: 'detached', timeout: 15000 });
  d = await db(mp);
  inv = d.data.invoices.find((i) => i.job_id === 'pt2');
  ok(inv && inv.lines.map((l) => `${l.text}@${l.price}`).join('|') === 'Bettwanzen Behandlung@480|Wespennest@330|Zusatzkontrolle Estrich@90', 'Rechnungsentwurf: Preis eingetragen, angepasst, eigene Pauschale; nur Text für den Kunden');
  const rap = d.data.customer_documents.find((x) => x.job_id === 'pt2' && x.kind === 'rapport');
  const pdf = rap && d.files[rap.file_path] ? pdfText(Buffer.from(d.files[rap.file_path].split(',')[1], 'base64')) : '';
  ok(pdf.replace(/\n/g, ' ').includes('Pauschal: Bettwanzen Behandlung, Wespennest, Zusatzkontrolle Estrich. Die Rechnung folgt separat.'), 'Rapport-PDF: «Pauschal: Bettwanzen Behandlung, Wespennest, Zusatzkontrolle Estrich»');
  const leak = pdf.match(/.*(\(gross\)|\(klein\)|nach Besichtigung|\b330\b|\b480\b).*/);
  ok(!leak, 'Rapport-PDF ohne interne Namen und ohne Preise' + (leak ? ' (' + leak[0] + ')' : ''));
  // Auftrag mit Abrechnung «Stundensatz»
  await mp.locator('.mycard', { hasText: 'Pauschal-Test Aufwand' }).getByRole('button', { name: 'Erledigt' }).click(); await mp.waitForSelector('#rp-w');
  ok(await mp.getByRole('radio', { name: 'Stundensatz' }).getAttribute('aria-checked') === 'true', 'Auftrag auf Stundensatz: im Rapport vorgewählt');
  ok((await mp.locator('.bill').innerText()).includes('Rechnungsentwurf mit Arbeitszeit 0.75 Std. à Fr. 125.–, Anfahrt Fr. 45.–'), 'Stundensatz: Arbeitszeit 0.75 Std. à Fr. 125.–, Anfahrt Fr. 45.–');
  await mp.fill('#rp-w', 'Kontrolle nach Aufwand.');
  await mp.getByRole('button', { name: 'Abschliessen und Rapport ablegen' }).click();
  await mp.waitForSelector('.modal', { state: 'detached', timeout: 15000 });
  inv = (await db(mp)).data.invoices.find((i) => i.job_id === 'pt3');
  ok(inv && inv.lines[0].unit === 'Std.' && inv.lines[0].qty === 0.75 && inv.lines[1].text === 'Anfahrtspauschale', 'Rechnungsentwurf nach Stundensatz');
  d = await db(mp); d.session = null;
  const store2 = JSON.stringify(d);
  await m.close();

  // ---------- Buchhaltung: Pauschale in eine Rechnung einfügen ----------
  await p.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, store2]);
  await login(p, 'Firmen-Admin', false);
  const rid = (await db(p)).data.invoices.find((i) => i.job_id === 'pt1').id;
  await p.goto(URL + '#/m/buchhaltung/' + rid); await p.waitForSelector('.totals');
  ok(await p.getByRole('textbox', { name: 'Position 1 Beschreibung' }).inputValue() === 'Wespennest', 'Rechnungsentwurf im Editor mit «Wespennest»');
  await p.getByRole('combobox', { name: 'Pauschale einfügen' }).selectOption({ label: 'Hornissennest umsiedeln (Fr. 420.–)' });
  await p.waitForTimeout(200);
  const texts = await p.locator('input[aria-label$="Beschreibung"]').evaluateAll((l) => l.map((e) => e.value));
  ok(texts.includes('Hornissennest umsiedeln'), '«+ Pauschale» fügt «Hornissennest umsiedeln» ein');
  await p.screenshot({ path: S + 'pauschal-5-rechnung.png', fullPage: true });

  await b.close(); srv.close();
  console.log(errors.length ? '\n' + errors.join('\n') : '\nAlles ok');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
