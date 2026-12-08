// Klicktest: Modul «Cockpit» (0015_cockpit.sql). Kachel und Menü, Kennzahlen mit Vorjahresvergleich (nachgerechnet aus den
// Demo-Daten), Zeitraum wechseln, Monatsverlauf mit Tooltip und Tabelle, Kosten nach Art, Umsatz nach Leistung und Kunde,
// Gewinn pro Auftrag mit Stundenkosten (nur Admin ändert), Auslastung, Ausgaben erfassen/ändern/löschen mit Beleg,
// Kosten im Cockpit steigen um den Betrag ohne MWST, Rechte (Buchhaltung bearbeitet, Techniker nur ansehen, ohne Modul kein Zugriff),
// Handy-Breite.
// Start: npm run build:demo && node tests/cockpit-klicktest.cjs   (Bildschirmfotos: SHOTS=<ordner>)
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };
const srv = http.createServer((q, s) => {
  let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s);
}).listen(4978);
const URL = 'http://localhost:4978/index.html';
const S = (process.env.SHOTS || os.tmpdir()) + '/';
const KEY = 'trick2-demo-v18';
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const watch = (p) => { p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const toast = async (p, want) => { await p.locator('.toast.on', { hasText: want }).waitFor({ timeout: 8000 }).catch(() => undefined); return p.locator('.toast').innerText(); };
const db = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
async function login(p, label) {
  await p.goto(URL); await p.evaluate(() => localStorage.clear()); await p.reload();
  await p.getByRole('button', { name: new RegExp('^' + label) }).click(); await p.waitForSelector('.tiles');
}
const go = async (p, hash) => { await p.goto(URL + '#' + hash); await p.waitForTimeout(600); };
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = iso(new Date());
const chf = (n) => { const [i, f] = Math.abs(n).toFixed(2).split('.'); return `${n < 0 ? '−' : ''}Fr. ${i.replace(/\B(?=(\d{3})+(?!\d))/g, '’')}${f === '00' ? '.–' : '.' + f}`; };
const r2 = (n) => Math.round(n * 100 + Number.EPSILON * 100) / 100;
const net = (i) => r2((i.lines || []).reduce((s, l) => s + r2(Number(l.qty) * Number(l.price)), 0));
const revenue = (d, from, to) => r2(d.data.invoices.filter((i) => i.company_id === 'c1' && i.kind === 'rechnung' && ['versendet', 'bezahlt'].includes(i.status) && i.date >= from && i.date <= to).reduce((s, i) => s + net(i), 0));
const kpi = (p, label) => p.locator('.kpi', { has: p.locator('span', { hasText: new RegExp('^' + label + '$') }) }).locator('b').first().innerText();
const dlg = (p) => p.locator('.sheet[role=dialog]');
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const toNum = (t) => { const v = Number(t.replace(/Fr\./, '').replace(/\.–/, '').replace(/[^\d.−-]/g, '').replace('−', '-')); return t.trim().startsWith('−') ? -Math.abs(v) : v; };

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1360, height: 900 } });
  const p = await ctx.newPage(); watch(p);

  // ---------- Admin: Kachel, Kennzahlen ----------
  await login(p, 'Firmen-Admin');
  ok(await seen(p.locator('.tiles a', { hasText: 'Cockpit' })), 'Kachel «Cockpit» auf der Startseite');
  ok(await seen(p.locator('nav a', { hasText: 'Cockpit' })), 'Cockpit im Menü');
  await p.locator('.tiles a', { hasText: 'Cockpit' }).click();
  await p.waitForSelector('.ckchart');
  const d0 = await db(p);
  const y = today.slice(0, 4);
  ok(await kpi(p, 'Umsatz') === chf(revenue(d0, `${y}-01-01`, today)), `Umsatz dieses Jahr wie aus den Rechnungen nachgerechnet (${await kpi(p, 'Umsatz')})`);
  ok(await seen(p.locator('.tabs[aria-label=Zeitraum] button.on', { hasText: 'Dieses Jahr' })), 'Zeitraum standardmässig «Dieses Jahr»');
  ok(/zu \d{4}/.test(await p.locator('.kpi', { hasText: 'Umsatz' }).first().locator('.ckdelta').innerText()), 'Vergleich mit dem Vorjahr beim Umsatz');
  for (const l of ['Kosten', 'Gewinn', 'Marge', 'Offene Rechnungen', 'Davon überfällig', 'Zahlungseingang', 'Gewinnquote Offerten']) ok(await seen(p.locator('.kpi span', { hasText: l })), `Kennzahl «${l}»`);
  const open = d0.data.invoices.filter((i) => i.company_id === 'c1' && i.kind === 'rechnung' && i.status === 'versendet');
  ok((await p.locator('.kpi', { hasText: 'Offene Rechnungen' }).innerText()).includes(`${open.length} Rechnungen`), `Offene Rechnungen: ${open.length}`);
  await p.screenshot({ path: S + 'cockpit-1-jahr.png', fullPage: true });

  // ---------- Zeitraum ----------
  await p.locator('.tabs[aria-label=Zeitraum] button', { hasText: 'Letzter Monat' }).click();
  await p.waitForFunction(() => location.hash.includes('zeitraum=vormonat'));
  await p.waitForTimeout(500);
  const pm = new Date(); pm.setDate(1); pm.setMonth(pm.getMonth() - 1);
  const pmFrom = iso(pm), pmTo = iso(new Date(pm.getFullYear(), pm.getMonth() + 1, 0));
  ok(await kpi(p, 'Umsatz') === chf(revenue(d0, pmFrom, pmTo)), `Umsatz letzter Monat (${MONTHS[pm.getMonth()]}): ${await kpi(p, 'Umsatz')}`);
  ok((await p.locator('.ckperiod').innerText()).includes(MONTHS[pm.getMonth()]), 'Zeitraum mit Monatsname angeschrieben');

  // ---------- Monatsverlauf ----------
  await go(p, '/m/cockpit?zeitraum=12m');
  await p.waitForSelector('.ckcol');
  ok(await p.locator('.ckcol').count() === 12, '12 Monate im Verlauf');
  ok(await p.locator('.ckbar.rev').count() === 12 && await p.locator('.ckbar.cost').count() === 12, 'Pro Monat eine Säule Umsatz und eine Säule Kosten');
  ok(await seen(p.locator('.cklegend', { hasText: 'Umsatz' })) && await seen(p.locator('.cklegend', { hasText: 'Kosten' })), 'Legende Umsatz und Kosten');
  await p.locator('.ckcol').nth(10).hover();
  const tip = await p.locator('.cktip').innerText().catch(() => '');
  ok(new RegExp(`${MONTHS[pm.getMonth()]} ${pm.getFullYear()}`).test(tip) && /Umsatz Fr\./.test(tip) && /Gewinn/.test(tip), 'Tooltip zum Vormonat: ' + tip.replace(/\s+/g, ' '));
  await p.locator('.ckcol').nth(3).focus();
  ok(await seen(p.locator('.cktip')), 'Tooltip auch mit der Tastatur (Fokus)');
  ok(/Umsatz Fr\./.test(await p.locator('.ckcol').nth(3).getAttribute('aria-label')), 'Säulen mit Beschriftung für Screenreader');
  await p.getByRole('button', { name: 'Als Tabelle' }).click();
  ok(await p.locator('.ckchart table tbody tr').count() === 12, 'Tabellenansicht mit 12 Monaten');
  ok((await p.locator('.ckchart table tbody tr').last().innerText()).includes('(bis heute)'), 'Laufender Monat «bis heute»');
  await p.getByRole('button', { name: 'Als Diagramm' }).click();
  ok(await seen(p.locator('.ckcol')), 'Zurück zum Diagramm');
  ok(await seen(p.locator('.ckchart p', { hasText: 'Löhne geschätzt' })), 'Hinweis «Löhne geschätzt» für Monate ohne Lohnabrechnung');

  // ---------- Kosten, Leistungen, Kunden ----------
  const costs = await p.locator('.card', { hasText: 'Kosten nach Art' }).locator('.ckrank li .cklbl').allInnerTexts();
  ok(/^Löhne/.test(costs[0]) && costs.some((c) => c.startsWith('Miete')) && costs.some((c) => c.startsWith('Fahrzeuge')) && costs.some((c) => c.startsWith('Werbung')), 'Kosten nach Art: Löhne zuerst, Miete, Fahrzeuge, Werbung: ' + costs.slice(0, 5).join(', ').replace(/\s+/g, ' '));
  const serv = await p.locator('.card', { hasText: 'Umsatz nach Leistung' }).locator('.cklbl').allInnerTexts();
  ok(serv.includes('Serviceverträge') && serv.includes('Arbeitszeit') && serv.includes('Anfahrt') && serv.includes('Material'), 'Umsatz nach Leistung: Serviceverträge, Arbeitszeit, Anfahrt, Material');
  const widths = await p.locator('.card', { hasText: 'Kosten nach Art' }).locator('.ckrank .cktrack').evaluateAll((l) => l.map((e) => Math.round(e.getBoundingClientRect().left)));
  ok(new Set(widths).size === 1, 'Balken der Rangliste beginnen alle auf derselben Linie');
  ok(await p.locator('.card', { hasText: 'Umsatz nach Kunde' }).locator('tbody tr').count() >= 5, 'Umsatz nach Kunde: Tabelle');

  // ---------- Gewinn pro Auftrag, Stundenkosten ----------
  const jc = p.locator('.card', { hasText: 'Gewinn pro Auftrag' });
  ok((await jc.innerText()).includes('Stundenkosten Fr. 68.– pro Stunde (eingetragen)'), 'Stundenkosten aus den Einstellungen');
  const taub = jc.locator('tr', { hasText: 'Taubenabwehr Innenhof' });
  ok(await seen(taub), 'Auftrag «Taubenabwehr Innenhof» mit Ergebnis');
  ok((await taub.innerText()).includes('≈ 17') && (await taub.innerText()).includes(chf(17 * 68)), 'Zu zweit 8.5 h = ≈ 17 Stunden × Fr. 68.– Arbeit');
  await jc.getByRole('button', { name: 'Stundenkosten' }).click();
  await dlg(p).locator('#hc-v').fill('');
  await dlg(p).getByRole('button', { name: 'Speichern' }).click();
  ok((await toast(p, 'berechnet')).includes('Stundenkosten werden berechnet.'), 'Stundenkosten leer: werden berechnet');
  await p.waitForTimeout(500);
  ok(/berechnet aus Lohnkosten und erfasster Arbeitszeit/.test(await jc.innerText()), 'Berechnet aus Löhnen und Zeiterfassung');
  ok((await db(p)).data.company_settings.find((c) => c.company_id === 'c1').hour_cost === null, 'In den Einstellungen gespeichert (leer)');
  await jc.getByRole('button', { name: 'Stundenkosten' }).click();
  await dlg(p).locator('#hc-v').fill('2000');
  await dlg(p).getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(dlg(p).locator('.err', { hasText: 'zwischen 0 und 1000' })), 'Unplausible Stundenkosten abgelehnt');
  await dlg(p).locator('#hc-v').fill('75');
  await dlg(p).getByRole('button', { name: 'Speichern' }).click();
  ok((await toast(p, 'gespeichert')).includes('Stundenkosten Fr. 75.– gespeichert.'), 'Stundenkosten Fr. 75.– gespeichert');
  await p.waitForTimeout(500);
  ok((await taub.innerText()).includes(chf(17 * 75)), 'Arbeit jetzt mit Fr. 75.– gerechnet');

  // ---------- Auslastung ----------
  const ld = p.locator('.card', { hasText: 'Auslastung' });
  ok(await seen(ld.locator('li', { hasText: 'Daniel Steiner' })) && await seen(ld.locator('[role=meter]')), 'Auslastung pro Person mit Balken');
  ok(/\d+ %/.test(await ld.locator('li', { hasText: 'Marco Keller' }).locator('.ckval').innerText()), 'Auslastung in Prozent');

  // ---------- Ausgaben ----------
  await go(p, '/m/cockpit?zeitraum=monat');
  await p.waitForSelector('.ckchart');
  const k0 = toNum(await kpi(p, 'Kosten'));
  await p.getByRole('button', { name: 'Ausgabe erfassen' }).click();
  await dlg(p).getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(dlg(p).locator('.err', { hasText: 'Betrag inkl. MWST' })), 'Ohne Betrag: Hinweis');
  await dlg(p).locator('#exp-a').fill('1000');
  await dlg(p).getByRole('button', { name: 'Speichern' }).click();
  ok(await seen(dlg(p).locator('.err', { hasText: 'Lieferanten oder eine Beschreibung' })), 'Ohne Lieferant und Beschreibung: Hinweis');
  await dlg(p).locator('#exp-c').selectOption('miete');
  ok(await dlg(p).locator('#exp-v').inputValue() === '0', 'Kategorie Miete: MWST 0 %');
  await dlg(p).locator('#exp-c').selectOption('telefon');
  ok(await dlg(p).locator('#exp-v').inputValue() === '8.1', 'Kategorie Telefon: MWST 8.1 %');
  await dlg(p).locator('#exp-s').fill('  Claude   Telefon AG ');
  await dlg(p).locator('#exp-t').fill('Abo Dezember');
  ok((await dlg(p).innerText()).includes('Ohne MWST: Fr. 925.07'), 'Betrag ohne MWST angezeigt (1000 ÷ 1.081)');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await dlg(p).locator('input[type=file]:not([capture])').setInputFiles({ name: 'beleg.png', mimeType: 'image/png', buffer: png });
  ok(await seen(dlg(p).locator('.docfile', { hasText: 'beleg.png' })), 'Beleg gewählt');
  await dlg(p).getByRole('button', { name: 'Speichern' }).click();
  ok((await toast(p, 'erfasst')).includes('Ausgabe erfasst.'), 'Ausgabe erfasst');
  let ex = (await db(p)).data.expenses.find((e) => e.supplier === 'Claude Telefon AG');
  ok(ex && ex.amount === 1000 && ex.vat_rate === 8.1 && ex.category === 'telefon' && ex.date === today && ex.created_by === 'a1', 'Gespeichert: Lieferant bereinigt, Betrag, MWST, Kategorie, Datum, erfasst von');
  ok(ex && /^c1\/personal\/a1\//.test(ex.file_path) && ex.file_name === 'beleg.png', 'Beleg im persönlichen Ordner: ' + (ex && ex.file_path));
  await p.waitForTimeout(500);
  const k1 = toNum(await kpi(p, 'Kosten'));
  ok(Math.abs(k1 - k0 - 925.07) < 0.011, `Kosten im Cockpit um Fr. 925.07 höher (${k0} → ${k1})`);

  await p.locator('.tabs[aria-label=Ansicht] button', { hasText: 'Ausgaben' }).click();
  await p.waitForSelector('.cktbl');
  const exRow = p.locator('.cktbl tr', { hasText: 'Claude Telefon AG' });
  ok(await seen(exRow) && (await exRow.innerText()).includes('Fr. 1’000.–'), 'Ausgabe in der Liste');
  ok(await seen(exRow.getByRole('button', { name: 'Ansehen' })), 'Beleg ansehen');
  ok(await seen(p.locator('.card', { hasText: 'Total pro Kategorie' }).locator('tr', { hasText: 'Telefon und Internet' })), 'Total pro Kategorie');
  await p.screenshot({ path: S + 'cockpit-2-ausgaben.png', fullPage: true });

  await exRow.locator('button.linkbtn').first().click();
  ok(await seen(dlg(p).locator('h2', { hasText: 'Ausgabe ändern' })), 'Ausgabe öffnen zum Ändern');
  ok(await seen(dlg(p).getByRole('button', { name: 'beleg.png ansehen' })), 'Vorhandener Beleg angezeigt');
  await dlg(p).locator('#exp-a').fill('1081');
  await dlg(p).getByRole('button', { name: 'Beleg entfernen' }).click();
  await dlg(p).getByRole('button', { name: 'Speichern' }).click();
  ok((await toast(p, 'gespeichert')).includes('Ausgabe gespeichert.'), 'Ausgabe geändert');
  const dAfter = await db(p);
  ex = dAfter.data.expenses.find((e) => e.supplier === 'Claude Telefon AG');
  ok(ex.amount === 1081 && ex.file_path === null && ex.file_name === null, 'Neuer Betrag, Beleg entfernt');
  ok(!Object.keys(dAfter.files).some((f) => f.startsWith('c1/personal/a1/') && f.endsWith('beleg.png')), 'Belegdatei gelöscht');
  await p.locator('.cktbl tr', { hasText: 'Claude Telefon AG' }).locator('button.linkbtn').first().click();
  await dlg(p).getByRole('button', { name: 'Löschen' }).click();
  await p.getByRole('dialog', { name: 'Bitte bestätigen' }).getByRole('button', { name: 'Löschen' }).click();
  ok((await toast(p, 'gelöscht')).includes('Ausgabe gelöscht.'), 'Ausgabe gelöscht');
  ok(!(await db(p)).data.expenses.some((e) => e.supplier === 'Claude Telefon AG'), 'Aus den Daten entfernt');

  // ---------- Buchhaltung (Beat Hug): bearbeiten, aber keine Stundenkosten ----------
  await login(p, 'Buchhaltung');
  ok(await seen(p.locator('.tiles a', { hasText: 'Cockpit' })), 'Buchhaltung sieht das Cockpit');
  await go(p, '/m/cockpit?zeitraum=12m');
  await p.waitForSelector('.ckchart');
  ok(await p.getByRole('button', { name: 'Ausgabe erfassen' }).count() === 1, 'Buchhaltung darf Ausgaben erfassen');
  ok(await p.locator('.card', { hasText: 'Gewinn pro Auftrag' }).getByRole('button', { name: 'Stundenkosten' }).count() === 0, 'Stundenkosten ändert nur der Admin');
  await p.getByRole('button', { name: 'Ausgabe erfassen' }).click();
  await dlg(p).locator('#exp-c').selectOption('beratung');
  await dlg(p).locator('#exp-s').fill('Claude Treuhand GmbH');
  await dlg(p).locator('#exp-a').fill('540.50');
  await dlg(p).getByRole('button', { name: 'Speichern' }).click();
  ok((await toast(p, 'erfasst')).includes('Ausgabe erfasst.'), 'Buchhaltung erfasst eine Ausgabe');
  ok((await db(p)).data.expenses.some((e) => e.supplier === 'Claude Treuhand GmbH' && e.created_by === 'e7' && e.amount === 540.5), 'Erfasst von Beat Hug');

  // ---------- Techniker mit «ansehen» ----------
  await login(p, 'Techniker');
  ok(await p.locator('.tiles a', { hasText: 'Cockpit' }).count() === 0, 'Techniker ohne Recht: keine Kachel');
  await p.evaluate((k) => { const d = JSON.parse(localStorage.getItem(k)); d.users.find((u) => u.id === 'e2').perms.cockpit = { edit: false }; localStorage.setItem(k, JSON.stringify(d)); }, KEY);
  await p.reload(); await p.waitForSelector('.tiles');
  ok(await seen(p.locator('.tiles a', { hasText: 'Cockpit' })), 'Mit Recht «ansehen»: Kachel');
  await go(p, '/m/cockpit?ansicht=ausgaben');
  await p.waitForSelector('.cktbl');
  ok(await p.getByRole('button', { name: 'Ausgabe erfassen' }).count() === 0, 'Nur ansehen: kein «Ausgabe erfassen»');
  ok(await p.locator('.cktbl tbody button.linkbtn', { hasText: /\d{2}\.\d{2}\.\d{4}/ }).count() === 0, 'Nur ansehen: Ausgaben nicht zum Ändern öffnen');

  // ---------- Ohne Modul ----------
  await login(p, 'Disponentin');
  ok(await p.locator('.tiles a', { hasText: 'Cockpit' }).count() === 0, 'Disponentin ohne Cockpit: keine Kachel');
  await go(p, '/m/cockpit');
  ok(await seen(p.locator('.empty', { hasText: 'Kein Zugriff' })), 'Direkter Link: «Kein Zugriff»');

  // ---------- Handy ----------
  const m = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const q = await m.newPage(); watch(q);
  await login(q, 'Firmen-Admin');
  await go(q, '/m/cockpit');
  await q.waitForSelector('.ckchart');
  ok(await q.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'Handy: kein seitliches Scrollen');
  ok(await q.locator('.ckcol').count() === 12, 'Handy: Monatsverlauf');
  await q.screenshot({ path: S + 'cockpit-3-handy.png', fullPage: true });

  await b.close(); srv.close();
  const bad = errors.filter((e) => !/Failed to load resource|ERR_|net::/.test(e));
  if (bad.length) { console.log('\n' + bad.length + ' Fehler:\n' + bad.join('\n')); process.exit(1); }
  console.log('\nAlle Klicks im Cockpit bestanden.');
})().catch((e) => { console.error(e); process.exit(1); });
