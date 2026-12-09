// Klicktest: Modul «Serviceverträge» (0014_vertraege.sql). Kachel und Menü, Kennzahlen, Liste mit Auswahl und Suche,
// Vertrag erfassen (Kunde suchen, Einsatzort, Intervall, Laufzeit, Abrechnung), Einsätze planen (Auswahl nur von vorne,
// Auslassen, Einplanen mit Uhrzeit, Dauer und Person aus dem Vertrag), Abo-Rechnungen (Periode, pro Einsatz, nie doppelt),
// Kündigen und zurücknehmen, Pausieren, Löschen (Einsätze und Rechnungen bleiben), «Fällig» auf der Startseite,
// Rechte (ohne Modul kein Zugriff, nur ansehen), Handy-Breite.
// Start: npm run build:demo && node tests/vertraege-klicktest.cjs   (Bildschirmfotos: SHOTS=<ordner>)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };
const srv = http.createServer((q, s) => {
  let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s);
}).listen(4981);
const URL = 'http://localhost:4981/index.html';
const S = (process.env.SHOTS || os.tmpdir()) + '/';
const KEY = 'trick2-demo-v21';
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const watch = (p) => { p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const toast = async (p, want) => { await p.locator('.toast.on', { hasText: want }).waitFor({ timeout: 8000 }).catch(() => undefined); return p.locator('.toast').innerText(); };
const db = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const con = async (p, title) => (await db(p)).data.contracts.find((c) => c.title === title);
async function login(p, label) {
  await p.goto(URL); await p.evaluate(() => localStorage.clear()); await p.reload();
  await p.getByRole('button', { name: new RegExp('^' + label) }).click(); await p.waitForSelector('.tiles');
}
const go = async (p, hash) => { await p.goto(URL + '#' + hash); await p.waitForTimeout(500); };
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const ch = (s) => s.split('-').reverse().join('.');
const plus = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
const today = iso(new Date());
const kpi = (p, label) => p.locator('.kpi', { hasText: label }).locator('b').innerText();
const row = (p, text) => p.locator('.vtrow', { hasText: text });
const item = (p, text) => p.locator('.vtitem', { hasText: text });
const dlg = (p) => p.locator('.sheet[role=dialog]');
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1360, height: 900 } });
  const p = await ctx.newPage(); watch(p);

  // ---------- Startseite: Kachel, Menü und «Fällig» ----------
  await login(p, 'Firmen-Admin');
  ok(await p.locator('.tiles .tile', { hasText: /Service.?verträge/ }).count() === 1, 'Kachel «Serviceverträge» auf der Startseite');
  ok(await p.locator('aside .nav', { hasText: 'Serviceverträge' }).count() === 1, 'Menüpunkt «Serviceverträge»');
  const fae = p.locator('section.remind');
  ok(await seen(fae.locator('li', { hasText: /Vertragseins(atz|ätze) einplanen/ })), 'Fällig: Vertragseinsätze einplanen (überfällig)');
  ok(await fae.locator('li', { hasText: /Vertragseins(atz|ätze) einplanen/ }).locator('.pill.red').count() === 1, 'Überfälliger Einsatz rot markiert');
  const moreA = fae.locator('button', { hasText: /weitere anzeigen/ });
  if (await moreA.count()) {
    const n = Number((await moreA.innerText()).match(/\d+/)[0]); await moreA.click();
    ok(await fae.locator('li').count() === 5 + n && await moreA.count() === 0, `«und ${n} weitere anzeigen» klappt alle Einträge auf`);
  } else ok(false, 'Admin hat mehr als 5 Einträge unter «Fällig» (Knopf «weitere anzeigen»)');
  await fae.locator('a', { hasText: /Vertragseins(atz|ätze) einplanen/ }).click();
  ok(await seen(p.locator('h2', { hasText: 'Fällige Einsätze' })), 'Link aus «Fällig» öffnet «Einsätze planen»');

  // ---------- Kennzahlen und Liste ----------
  await go(p, '/m/vertraege');
  await p.waitForSelector('.vtrow');
  ok(await kpi(p, 'Laufende Verträge') === '6', 'Kennzahl: 6 laufende Verträge (ohne den beendeten)');
  ok(await kpi(p, 'Wiederkehrender Umsatz pro Jahr') === 'Fr. 17’980.–', 'Kennzahl: wiederkehrender Umsatz Fr. 17’980.– pro Jahr (' + await kpi(p, 'Wiederkehrender Umsatz pro Jahr') + ')');
  ok(Number(await kpi(p, 'Einsätze fällig')) >= 2, 'Kennzahl: fällige Einsätze in 4 Wochen');
  ok(Number(await kpi(p, 'Kündigungsfrist bald')) >= 1, 'Kennzahl: Kündigungsfrist bald');
  ok(await p.locator('.vtrow').count() === 6, 'Liste «Laufend»: 6 Verträge');
  const sonne = row(p, 'Restaurant Sonne GmbH · Schädlingskontrolle Küche');
  ok((await sonne.innerText()).includes('Fr. 95.– pro Monat') && (await sonne.innerText()).includes('Unbefristet') && (await sonne.innerText()).includes('alle 6 Wochen'), 'Zeile: Preis pro Monat, unbefristet, Intervall');
  ok((await row(p, 'Wohnbaugenossenschaft Lindenhof').locator('.pill').innerText()) === 'Gekündigt', 'Gekündigter Vertrag läuft bis zum Ende weiter (Pill «Gekündigt»)');
  ok(await row(p, 'Hotel Seeblick AG').locator('.vtlate').count() === 1, 'Hotel Seeblick: Kündigungsfrist rot');
  await p.getByRole('tab', { name: /Kündigungsfrist bald/ }).click();
  ok(await row(p, 'Hotel Seeblick AG').count() === 1, 'Auswahl «Kündigungsfrist bald» zeigt Hotel Seeblick');
  await p.getByRole('tab', { name: /Beendet/ }).click();
  ok(await p.locator('.vtrow').count() === 1 && (await row(p, 'Immobilien Verwaltung').locator('.pill').innerText()) === 'Beendet', 'Auswahl «Beendet / pausiert»: der beendete Vertrag');
  await p.getByRole('tab', { name: /^Alle/ }).click();
  await p.fill('#v-q', 'seeblick');
  ok(await p.locator('.vtrow').count() === 1, 'Suche «seeblick»: ein Treffer');
  await p.fill('#v-q', '');
  if (process.env.SHOTS) await p.screenshot({ path: S + 'vertraege-liste.png' });

  // Vertrag ansehen: Laufzeit in Worten
  await row(p, 'Restaurant Sonne GmbH').click();
  await dlg(p).waitFor();
  ok((await p.locator('.vtterm').innerText()).includes('Unbefristet, kündbar mit 3 Monate Frist auf Monatsende') && (await p.locator('.vtterm').innerText()).includes('Bei Kündigung heute: Ende'), 'Dialog: unbefristet, Ende bei Kündigung heute');
  await p.selectOption('#v-nm', '1');
  ok((await p.locator('.vtterm').innerText()).includes('1 Monat Frist'), 'Vorschau ändert sich mit der Kündigungsfrist');
  await p.keyboard.press('Escape');
  ok(await dlg(p).count() === 0, 'Escape schliesst ohne Speichern');
  ok((await con(p, 'Schädlingskontrolle Küche')).notice_months === 3, 'Nicht gespeichert: Frist bleibt 3 Monate');
  await row(p, 'Hotel Seeblick AG').click();
  const hotel = await con(p, 'Taubenabwehr Kontrolle');
  ok((await p.locator('.vtterm').innerText()).includes(`Läuft bis ${ch(hotel.end_date)}, verlängert sich um 1 Jahr`), 'Dialog: Laufzeit mit Verlängerung');
  ok((await p.locator('.vtterm').innerText()).includes('Kündigung bis'), 'Dialog: Kündigung bis …');
  await p.keyboard.press('Escape');

  // ---------- Vertrag erfassen ----------
  await p.getByRole('button', { name: /Vertrag erfassen/ }).click();
  await dlg(p).waitFor();
  await p.fill('#v-t', 'Wespenschutz Kontrolle');
  await p.getByRole('button', { name: 'Vertrag erfassen' }).last().click();
  ok((await dlg(p).locator('.err').innerText()).includes('Bitte einen Kunden wählen'), 'Ohne Kunde: Hinweis');
  await p.fill('#v-cq', 'rosenweg');
  ok(await seen(p.locator('.cpick button', { hasText: 'Erika Beispiel' })), 'Kunde suchen nach Strasse');
  await p.fill('#v-cq', 'gibtsnicht');
  ok(await seen(p.locator('.cpick', { hasText: 'Kein Kunde gefunden' })), 'Unbekannter Kunde: Hinweis auf Modul «Kunden»');
  await p.fill('#v-cq', 'Erika');
  await p.locator('.cpick button', { hasText: 'Erika Beispiel' }).click();
  ok((await p.locator('#v-s').inputValue()) !== '', 'Einziger Einsatzort wird gewählt');
  await p.fill('#v-t', 'Wespenschutz Kontrolle');
  await p.fill('#v-ve', '2');
  await p.selectOption('select[aria-label=Einheit]', 'monat');
  await p.fill('#v-nv', plus(2));
  await p.selectOption('#v-vt', '10:00');
  await p.selectOption('#v-vm', '45');
  await p.selectOption('#v-a', { label: 'Lea Brunner (Technikerin)' });
  ok((await dlg(p).innerText()).includes('alle 2 Monate, ca. 6 Einsätze pro Jahr'), 'Intervall in Worten mit Einsätzen pro Jahr');
  await p.selectOption('#v-be', 'jahr');
  await p.fill('#v-p', '360');
  ok((await dlg(p).innerText()).includes('Jahreswert Fr. 360.–'), 'Jahreswert');
  await p.selectOption('#v-be', 'einsatz');
  ok((await dlg(p).innerText()).includes('Jahreswert ca. Fr. 2’160.–'), 'Pro Einsatz: Jahreswert = Preis × Einsätze');
  await p.selectOption('#v-be', 'jahr');
  await p.getByRole('button', { name: 'Vertrag erfassen' }).last().click();
  ok((await toast(p, 'erfasst')).includes('Vertrag «Wespenschutz Kontrolle» erfasst.'), 'Gespeichert mit Meldung');
  let w = await con(p, 'Wespenschutz Kontrolle');
  ok(w && w.customer_id && w.site_id && w.visit_every === 2 && w.visit_unit === 'monat' && w.visit_time === '10:00' && w.visit_minutes === 45 && w.assignee_id === 'e3'
    && w.bill_every === 'jahr' && w.price === 360 && w.next_bill === today && w.renew_months === 12 && w.notice_months === 3 && w.created_by === 'a1', 'Vertrag mit allen Angaben gespeichert');
  ok(await row(p, 'Erika Beispiel · Wespenschutz Kontrolle').count() === 1, 'Neuer Vertrag in der Liste');

  // ---------- Einsätze planen ----------
  await p.getByRole('tab', { name: /Einsätze planen/ }).click();
  await p.waitForSelector('.vtitem');
  const sonneItems = item(p, 'Restaurant Sonne GmbH');
  await p.getByRole('tab', { name: '8 Wochen' }).click();
  const nSonne = await sonneItems.count();
  ok(nSonne >= 2, `Restaurant Sonne: ${nSonne} fällige Einsätze in 8 Wochen`);
  ok(await sonneItems.first().locator('.pill.red', { hasText: 'überfällig' }).count() === 1, 'Erster Einsatz überfällig');
  const all0 = await p.locator('.vtitem [role=checkbox][aria-checked=true]').count();
  ok(all0 === await p.locator('.vtitem').count(), 'Alle fälligen Einsätze vorgewählt');
  await sonneItems.first().locator('[role=checkbox]').click();
  ok(await sonneItems.locator('[role=checkbox][aria-checked=true]').count() === 0, 'Ersten abwählen: spätere desselben Vertrags auch (nichts geht vergessen)');
  await sonneItems.nth(1).locator('[role=checkbox]').click();
  ok(await sonneItems.nth(0).locator('[role=checkbox]').getAttribute('aria-checked') === 'true', 'Späteren wählen: frühere desselben Vertrags auch');
  ok(await sonneItems.nth(1).getByRole('button', { name: 'Auslassen' }).count() === 0 && await sonneItems.nth(0).getByRole('button', { name: 'Auslassen' }).count() === 1, '«Auslassen» nur beim nächsten Einsatz');
  const before = (await con(p, 'Schädlingskontrolle Küche')).next_visit;
  await sonneItems.first().getByRole('button', { name: 'Auslassen' }).click();
  ok((await toast(p, 'ausgelassen')).includes(`Einsatz vom ${ch(before)} ausgelassen.`), 'Auslassen mit Meldung');
  const after = (await con(p, 'Schädlingskontrolle Küche')).next_visit;
  ok(Math.round((Date.parse(after) - Date.parse(before)) / 864e5) === 42, 'Nächster Einsatz 6 Wochen später');
  if (process.env.SHOTS) await p.screenshot({ path: S + 'vertraege-planen.png' });
  const dueNow = await p.locator('.vtitem').count();
  const jobs0 = (await db(p)).data.jobs.length;
  await p.getByRole('button', { name: /Eins(atz|ätze) einplanen/ }).click();
  ok(/\d+ Eins(atz|ätze) eingeplant/.test(await toast(p, 'eingeplant')), 'Einplanen mit Meldung');
  const d1 = await db(p);
  const made = d1.data.jobs.slice(jobs0);
  ok(made.length === dueNow, `${dueNow} neue Einsätze in der Einsatzplanung`);
  const wj = made.find((j) => j.title === 'Wespenschutz Kontrolle');
  ok(wj && wj.date === plus(2) && wj.start_time === '10:00' && wj.end_time === '10:45' && wj.assignee_id === 'e3' && wj.billing === 'ohne' && wj.contract_id === w.id && wj.customer_id === w.customer_id,
    'Einsatz: Datum, Uhrzeit, Dauer, Person und Kunde aus dem Vertrag, Abo ohne eigene Rechnung');
  const sj = made.find((j) => j.title === 'Schädlingskontrolle Küche');
  ok(sj && sj.contact_name === 'Marco Rossi' && sj.contact_phone === '079 555 44 40', 'Kontakt vom Einsatzort übernommen');
  w = d1.data.contracts.find((c) => c.title === 'Wespenschutz Kontrolle');
  ok(w.next_visit > plus(56), 'Nächster Einsatz des Vertrags nach dem Zeitraum');
  ok(await seen(p.getByText('In diesem Zeitraum sind keine Einsätze fällig.')), 'Danach nichts mehr fällig');
  await go(p, '/m/einsatzplanung/auftrag/' + wj.id);
  ok(await seen(p.getByText('Wespenschutz Kontrolle')), 'Einsatz in der Einsatzplanung sichtbar');

  // ---------- Abo-Rechnungen ----------
  await go(p, '/m/vertraege?ansicht=rechnungen');
  await p.waitForSelector('.vtitem');
  const sonneBill = item(p, 'Restaurant Sonne GmbH');
  const m = new Date();
  ok((await sonneBill.first().innerText()).includes(`${MONTHS[m.getMonth()]} ${m.getFullYear()}`) && (await sonneBill.first().innerText()).includes('Fr. 95.–'), 'Restaurant: laufender Monat fällig, Fr. 95.–');
  const lz = item(p, 'Logistikzentrum Nord AG');
  ok(await lz.count() === 1 && (await lz.innerText()).includes('Einsatz vom') && (await lz.innerText()).includes('Fr. 380.–'), 'Pro Einsatz: erledigter Einsatz wartet auf die Rechnung');
  ok((await item(p, 'Erika Beispiel').innerText()).includes(`${ch(today)} – `), 'Neuer Vertrag: Jahresperiode ab heute mit Daten');
  const chosen = await p.locator('.vtitem [role=checkbox][aria-checked=true]').count();
  const fae2 = await p.locator('.vtitem .pill.amber', { hasText: 'fällig' }).count();
  ok(chosen === fae2, 'Vorgewählt: nur fällige (nicht die, die erst beginnen)');
  const inv0 = (await db(p)).data.invoices.length;
  await p.getByRole('button', { name: /Rechnungsentw(urf|ürfe) erstellen/ }).click();
  ok(/\d+ Rechnungsentw(urf|ürfe) erstellt/.test(await toast(p, 'erstellt')), 'Rechnungsentwürfe erstellt');
  const d2 = await db(p);
  const invs = d2.data.invoices.slice(inv0);
  ok(invs.length === chosen, `${chosen} neue Entwürfe`);
  const sInv = invs.find((i) => i.title === 'Schädlingskontrolle Küche');
  ok(sInv && sInv.kind === 'rechnung' && sInv.status === 'entwurf' && sInv.vat_rate === 8.1 && sInv.lines[0].text === `Schädlingskontrolle Küche, ${MONTHS[m.getMonth()]} ${m.getFullYear()}` && sInv.lines[0].price === 95 && sInv.contract_period === `${today.slice(0, 7)}-01` && /^R-\d{4}-\d{3}$/.test(sInv.number),
    'Rechnung: Nummer, MWST, Zeile mit Periode, Vertrag und Periode verknüpft');
  ok(sInv.due_date === plus(30), 'Zahlungsfrist aus den Firmeneinstellungen');
  ok(new Set(invs.map((i) => i.number)).size === invs.length, 'Jede Rechnung mit eigener Nummer');
  const lInv = invs.find((i) => i.title === 'Monitoring Areal');
  ok(lInv && lInv.job_id && lInv.lines[0].text.startsWith('Monitoring-Kontrolle Areal, Einsatz vom') && lInv.lines[0].unit === 'Einsatz', 'Pro Einsatz: Rechnung mit Einsatz verknüpft, eigener Text');
  ok(d2.data.contracts.find((c) => c.title === 'Schädlingskontrolle Küche').next_bill > today, 'Nächste Rechnung des Vertrags weitergeschoben');
  ok(await item(p, 'Logistikzentrum Nord AG').count() === 0 && await item(p, 'Restaurant Sonne GmbH').locator('.pill.amber', { hasText: 'fällig' }).count() === 0, 'Verrechnetes erscheint nicht mehr');
  // Doppelt verrechnen geht nicht
  const twice = await p.evaluate(async ([k, i]) => {
    const raw = JSON.parse(localStorage.getItem(k)); const x = raw.data.invoices.find((y) => y.id === i);
    return raw.data.invoices.filter((y) => y.contract_id === x.contract_id && y.contract_period === x.contract_period).length;
  }, [KEY, sInv.id]);
  ok(twice === 1, 'Pro Vertrag und Periode genau eine Rechnung');
  await go(p, '/m/buchhaltung');
  ok(await seen(p.getByText(sInv.number)), 'Entwurf in der Buchhaltung');

  // ---------- Kündigen, zurücknehmen, pausieren ----------
  await go(p, '/m/vertraege');
  await row(p, 'Bäckerei Frischknecht AG').click();
  await dlg(p).waitFor();
  ok(await dlg(p).locator('.vtlinks', { hasText: 'Einsätze aus diesem Vertrag' }).locator('a').count() >= 1, 'Dialog: Einsätze aus dem Vertrag');
  await p.getByRole('button', { name: 'Kündigen …' }).click();
  const proposed = await p.inputValue('#v-cd');
  const bk = await con(p, 'Monitoring HACCP');
  ok(proposed >= bk.end_date && proposed.endsWith('-12-31'), 'Vorschlag: frühestes Vertragsende (' + proposed + ')');
  await p.getByRole('button', { name: 'Kündigung speichern' }).click();
  ok((await toast(p, 'gekündigt')).includes(`Vertrag gekündigt auf ${ch(proposed)}.`), 'Kündigung gespeichert');
  ok((await con(p, 'Monitoring HACCP')).status === 'gekuendigt' && (await con(p, 'Monitoring HACCP')).cancel_date === proposed, 'Status gekündigt mit Enddatum');
  ok((await row(p, 'Bäckerei Frischknecht AG').locator('.pill').innerText()) === 'Gekündigt', 'Liste: «Gekündigt»');
  await row(p, 'Bäckerei Frischknecht AG').click();
  await p.getByRole('button', { name: 'Kündigung zurücknehmen' }).click();
  await toast(p, 'zurückgenommen');
  ok((await con(p, 'Monitoring HACCP')).status === 'aktiv' && (await con(p, 'Monitoring HACCP')).cancel_date === null, 'Kündigung zurückgenommen');
  await row(p, 'Schulgemeinde Hegi').click();
  await p.getByRole('button', { name: 'Pausieren' }).click();
  await toast(p, 'pausiert');
  ok((await con(p, 'Monitoring Schulhaus')).status === 'pausiert', 'Vertrag pausiert');
  ok(await row(p, 'Schulgemeinde Hegi').count() === 0, 'Pausiert: nicht mehr unter «Laufend»');
  await p.getByRole('tab', { name: /Einsätze planen/ }).click();
  await p.getByRole('tab', { name: '3 Monate' }).click();
  ok(await item(p, 'Schulgemeinde Hegi').count() === 0, 'Pausiert: keine Einsätze vorgeschlagen');
  await p.getByRole('tab', { name: 'Verträge' }).click();
  await p.getByRole('tab', { name: /Beendet/ }).click();
  await row(p, 'Schulgemeinde Hegi').click();
  await p.getByRole('button', { name: 'Fortsetzen' }).click();
  await toast(p, 'wieder');
  ok((await con(p, 'Monitoring Schulhaus')).status === 'aktiv', 'Fortsetzen');

  // Ungültig: Ende vor Beginn (Prüfung wie in der Datenbank)
  await p.getByRole('tab', { name: /^Alle/ }).click();
  await row(p, 'Erika Beispiel').click();
  await p.fill('#v-ed', plus(-400));
  await p.getByRole('button', { name: 'Speichern' }).click();
  ok((await dlg(p).locator('.err').innerText()).includes('Das Ende liegt vor dem Beginn.'), 'Ende vor Beginn wird abgelehnt');

  // ---------- Löschen: Einsätze und Rechnungen bleiben ----------
  await p.getByRole('button', { name: 'Löschen' }).click();
  await p.locator('.modal .btn.danger', { hasText: 'Löschen' }).last().click();
  await toast(p, 'gelöscht');
  const d3 = await db(p);
  ok(!d3.data.contracts.some((c) => c.title === 'Wespenschutz Kontrolle'), 'Vertrag gelöscht');
  const keep = d3.data.jobs.find((j) => j.id === wj.id), keepInv = d3.data.invoices.find((i) => i.title === 'Wespenschutz Kontrolle');
  ok(keep && keep.contract_id === null && keepInv && keepInv.contract_id === null && keepInv.contract_period === null, 'Einsatz und Rechnung bleiben, ohne Vertrag');

  // ---------- Disponentin: darf alles im Modul ----------
  await login(p, 'Disponentin');
  ok(await p.locator('.tiles .tile', { hasText: /Service.?verträge/ }).count() === 1, 'Disponentin sieht die Kachel');
  // Die Disponentin sieht auch fällige Bewilligungen (Biozid-Nachweis): Einträge können unter «weitere anzeigen» stehen
  await p.locator('section.remind li').first().waitFor({ timeout: 5000 }).catch(() => undefined);
  const more = p.locator('section.remind button', { hasText: /weitere anzeigen/ });
  if (await more.count()) await more.click();
  ok(await seen(p.locator('section.remind li', { hasText: 'Kündigungsfrist Hotel Seeblick AG: Taubenabwehr Kontrolle' })), 'Fällig: Kündigungsfrist Hotel Seeblick (auch unter «weitere anzeigen»)');
  ok(await seen(p.locator('section.remind li', { hasText: /Abo-Rechnung(en)? erstellen/ })), 'Fällig: Abo-Rechnung erstellen (auch unter «weitere anzeigen»)');
  ok(await more.count() === 0, '«weitere anzeigen» zeigt alle Einträge');
  await go(p, '/m/vertraege?ansicht=einsaetze');
  ok(await seen(p.locator('.vtitem [role=checkbox]')) && await p.getByRole('button', { name: /Vertrag erfassen/ }).count() === 1, 'Disponentin plant und erfasst Verträge');

  // ---------- Rechte ----------
  await login(p, 'Techniker');
  ok(await p.locator('.tiles .tile', { hasText: /Service.?verträge/ }).count() === 0, 'Techniker ohne Modul: keine Kachel');
  await go(p, '/m/vertraege');
  ok(await seen(p.getByText('Kein Zugriff')), 'Techniker: Kein Zugriff');
  await login(p, 'Buchhaltung');
  ok(await p.locator('.tiles .tile', { hasText: /Service.?verträge/ }).count() === 0, 'Buchhaltung ohne Modul: keine Kachel');
  // Lernende mit «ansehen»: Liste und Dialog ohne Bearbeiten
  await login(p, 'Lernende');
  await p.evaluate((k) => { const d = JSON.parse(localStorage.getItem(k)); d.users.find((u) => u.id === 'e6').perms.vertraege = { edit: false }; localStorage.setItem(k, JSON.stringify(d)); }, KEY);
  await p.reload(); await p.waitForSelector('.tiles');
  ok(await p.locator('.tiles .tile', { hasText: /Service.?verträge/ }).count() === 1, 'Nur ansehen: Kachel sichtbar');
  await go(p, '/m/vertraege');
  await p.waitForSelector('.vtrow');
  ok(await p.getByRole('button', { name: /Vertrag erfassen/ }).count() === 0, 'Nur ansehen: kein «Vertrag erfassen»');
  ok((await row(p, 'Restaurant Sonne GmbH').innerText()).includes('Restaurant Sonne GmbH'), 'Nur ansehen: sieht Kundennamen (ohne Modul «Kunden»)');
  await row(p, 'Restaurant Sonne GmbH').click();
  ok(await dlg(p).getByRole('heading', { name: 'Servicevertrag ansehen' }).count() === 1 && await p.locator('#v-t').isDisabled() && await dlg(p).getByRole('button', { name: 'Speichern' }).count() === 0
    && await dlg(p).getByRole('button', { name: 'Kündigen …' }).count() === 0, 'Nur ansehen: Felder gesperrt, kein Speichern, kein Kündigen');
  await p.keyboard.press('Escape');
  await p.getByRole('tab', { name: /Einsätze planen/ }).click();
  ok(await seen(p.getByText('Einplanen dürfen Personen')) && await p.locator('.vtitem [role=checkbox]').count() === 0, 'Nur ansehen: keine Auswahl, Hinweis');
  ok((await db(p)).data.contracts.length === 7, 'Daten unverändert');

  // ---------- Handy ----------
  const mctx = await b.newContext({ ...devices['iPhone 13'] });
  const mp = await mctx.newPage(); watch(mp);
  await login(mp, 'Firmen-Admin');
  await go(mp, '/m/vertraege');
  await mp.waitForSelector('.vtrow');
  const over = async () => mp.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth);
  ok(await over() <= 0, 'Handy: Liste ohne seitliches Scrollen');
  await mp.getByRole('tab', { name: /Einsätze planen/ }).click();
  await mp.waitForSelector('.vtitem');
  ok(await over() <= 0, 'Handy: Einsätze planen ohne seitliches Scrollen');
  if (process.env.SHOTS) await mp.screenshot({ path: S + 'vertraege-handy.png' });
  await mp.getByRole('tab', { name: /Abo-Rechnungen/ }).click();
  await mp.waitForSelector('.vtitem');
  ok(await over() <= 0, 'Handy: Abo-Rechnungen ohne seitliches Scrollen');
  await mp.getByRole('tab', { name: 'Verträge' }).click();
  await row(mp, 'Hotel Seeblick AG').click();
  await dlg(mp).waitFor();
  ok(await over() <= 0, 'Handy: Vertragsdialog ohne seitliches Scrollen');

  await b.close(); srv.close();
  const real = errors.filter((e) => !e.startsWith('console: Failed to load resource'));
  if (real.length) { console.log('\n' + real.join('\n')); process.exit(1); }
  console.log('\nAlle Prüfungen bestanden.');
})().catch((e) => { console.error(e); process.exit(1); });
