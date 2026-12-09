// Klicktest Löhne: Monatsübersicht, Abrechnungen erstellen, Provision (bei Zahlung / bei Rechnung, alle 2 Monate),
// Stundenlohn aus der Zeiterfassung, eigene Zeilen, Freigabe, PDF, Mitarbeiterbereich, Lohnangaben, Ferien, Überstunden,
// Recht «Löhne verwalten», MWST in den Einstellungen, «Verrechnet durch» auf der Rechnung, Handy.
// Start: npm run build:demo && node tests/loehne-klicktest.cjs   (Bildschirmfotos und PDF: SHOTS=<ordner>)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4991);
const URL = 'http://localhost:4991/index.html';
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
const KEY = 'trick2-demo-v19';
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const db = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const r05 = (n) => Math.round(n * 20 + Number.EPSILON * 20) / 20;
const r2 = (n) => Math.round(n * 100 + Number.EPSILON * 100) / 100;
const ymOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const now = new Date(), CUR = ymOf(now), PREV = ymOf(new Date(now.getFullYear(), now.getMonth() - 1, 1));
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const label = (m) => `${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`;
const sumOf = (lines, k) => r2(lines.filter((l) => l.kind === k).reduce((x, l) => x + l.amount, 0));
const consistent = (s) => s.gross === sumOf(s.lines, 'lohn') && s.deductions === sumOf(s.lines, 'abzug') && s.net === r2(s.gross - s.deductions + sumOf(s.lines, 'spesen'));

async function login(p, who, reset = true) {
  await p.goto(URL); if (reset) { await p.evaluate(() => localStorage.clear()); await p.reload(); }
  await p.getByRole('button', { name: new RegExp('^' + who) }).click(); await p.waitForSelector('.tiles');
}
async function logout(p) {
  await p.getByRole('button', { name: 'Benutzermenü' }).click();
  await p.locator('.menu').getByRole('button', { name: 'Abmelden' }).click(); await p.waitForSelector('text=Demo-Zugänge');
}
async function grabPdf(ctx, click) {
  const got = new Promise((res) => ctx.once('page', (pg) => { pg.once('download', async (d) => { res(fs.readFileSync(await d.path())); await pg.close().catch(() => undefined); }); }));
  await click();
  return Promise.race([got, new Promise((res) => setTimeout(() => res(null), 10000))]);
}
const toast = (p, t) => seen(p.locator('.toast.on', { hasText: t }));

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', locale: 'de-CH', acceptDownloads: true });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));

  // ---------- Admin: Monatsübersicht ----------
  await login(p, 'Firmen-Admin');
  await p.locator('.tile', { hasText: 'Buchhaltung' }).click();
  await p.getByRole('button', { name: 'Löhne', exact: true }).click();
  ok(await seen(p.locator('.monthnav b', { hasText: label(CUR) })), 'Löhne: aktueller Monat ' + label(CUR));
  const list = p.getByLabel('Löhne ' + label(CUR));
  ok(await seen(list.locator('.li', { hasText: 'Sandra Meier' }).locator('.pill', { hasText: 'Nicht erstellt' })), 'Sandra: Abrechnung noch nicht erstellt');
  ok(await seen(list.locator('.li', { hasText: 'Reto Meier' }).locator('.pill', { hasText: 'Keine Lohnangaben' })), 'Reto ohne Lohnangaben');
  ok(await seen(list.locator('.li', { hasText: 'Marco Keller' }).getByText('Provision 5 %')), 'Lohnart mit Provision angezeigt');
  await p.getByRole('button', { name: 'Abrechnungen erstellen (7)' }).click();
  ok(await toast(p, '7 Abrechnungen für ' + label(CUR)), 'Alle 7 Abrechnungen erstellt');
  ok(await seen(p.locator('.kpi', { hasText: 'Freigegeben' }).getByText('0 von 7')), 'Kennzahl: 0 von 7 freigegeben');
  let d = await db(p);
  const cur = d.data.payslips.filter((s) => s.month === CUR + '-01');
  ok(cur.length === 7 && cur.every((s) => s.status === 'entwurf'), '7 Entwürfe gespeichert');
  ok(cur.every(consistent), 'Summen jeder Abrechnung stimmen mit den Zeilen');
  const by = (pid, m = CUR) => d.data.payslips.find((s) => s.profile_id === pid && s.month === m + '-01');
  // Stundenlohn Daniel: Stunden aus der Zeiterfassung
  const mins = (e) => { const t = (x) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3)); return e.end_time ? t(e.end_time) - t(e.start_time) - (e.break_min || 0) : 0; };
  const hrs = r2(d.data.time_entries.filter((e) => e.profile_id === 'e4' && e.date.startsWith(CUR)).reduce((x, e) => x + mins(e), 0) / 60);
  const dan = by('e4');
  const wage = dan.lines.find((l) => l.text === 'Stundenlohn');
  ok(wage && wage.base === hrs && wage.amount === r05(hrs * 32.5), `Daniel: Stundenlohn ${hrs} Std. × 32.50 = ${wage && wage.amount}`);
  ok(dan.lines.some((l) => l.text.startsWith('Ferienentschädigung 8.33')) && dan.lines.some((l) => l.text.startsWith('Anteil 13. Monatslohn')), 'Daniel: Ferienentschädigung und 13. Monatslohn');
  const ahv = dan.lines.find((l) => l.text === 'AHV/IV/EO');
  ok(ahv && ahv.amount === r05(dan.gross * 0.053), 'AHV 5.3 % vom Bruttolohn');
  ok(dan.lines.some((l) => l.text.startsWith('NBU')) && dan.lines.some((l) => l.text === 'Krankentaggeld'), 'NBU und Krankentaggeld der Firma');
  // Provision bei Rechnung, alle 2 Monate: Marco bekommt im aktuellen Monat den Vormonat ausbezahlt
  const mar = by('e2'), mc = mar.info.commission;
  const mPrev = mc && mc.months.find((m) => m.month === PREV);
  ok(mPrev && mPrev.revenue >= 7120 && mPrev.commission === r05((mPrev.revenue - 5000) * 0.05), `Marco: Vormonat ${mPrev && mPrev.revenue} Umsatz → ${mPrev && mPrev.commission} Provision`);
  ok(mar.lines.some((l) => l.text.startsWith('Provision 5 %') && l.amount === mc.total), 'Marco: Provisionszeile = fällige Provision');
  const marPrev = by('e2', PREV);
  ok(marPrev.status === 'freigegeben' && marPrev.info.commission.accrued > 0 && marPrev.info.commission.next_payout === CUR, 'Marco Vormonat: Provision aufgelaufen, Auszahlung im ' + label(CUR));
  // Provision erst bei Zahlung: Sandra – im Vormonat bezahlt, im aktuellen Monat nur versendet
  const san = by('e1'), sanPrev = by('e1', PREV);
  const sp = sanPrev.info.commission.months.find((m) => m.month === PREV);
  ok(sp && sp.revenue >= 23870 && sp.commission === r05((sp.revenue - 20000) * 0.15) && sanPrev.lines.some((l) => l.text.startsWith('Provision 15 %') && l.amount === sp.amount), `Sandra Vormonat: 15 % über 20’000 → ${sp && sp.commission}`);
  ok(!san.lines.some((l) => l.text.startsWith('Provision')), 'Sandra aktuell: offene Rechnung zählt noch nicht (erst bei Zahlung)');

  // ---------- Abrechnung bearbeiten und freigeben ----------
  await list.locator('.li', { hasText: 'Sandra Meier' }).click();
  await p.locator('.top h1', { hasText: 'Sandra Meier · ' + label(CUR) }).waitFor();
  const ahvBefore = san.lines.find((l) => l.text === 'AHV/IV/EO').amount;
  await p.getByRole('button', { name: 'Zulage / Bonus' }).click();
  await p.getByLabel('Lohn: Bezeichnung').fill('Bonus Jahresabschluss');
  await p.getByLabel('Lohn: Betrag').fill('1000');
  const want = r05((san.gross + 1000) * 0.053).toFixed(2).replace(/\.00$/, '').replace(/\B(?=(\d{3})+(?!\d))/g, '’');
  ok(await seen(p.locator('.prow', { hasText: 'AHV/IV/EO' }).locator('.a', { hasText: want })), 'AHV rechnet den Bonus sofort mit (' + want + ')');
  await p.getByRole('button', { name: 'Speichern', exact: true }).click();
  ok(await toast(p, 'Abrechnung gespeichert'), 'Gespeichert');
  d = await db(p);
  let s2 = by('e1');
  const ahv2 = s2.lines.find((l) => l.text === 'AHV/IV/EO').amount;
  ok(s2.gross === r2(san.gross + 1000) && ahv2 === r05(s2.gross * 0.053) && ahv2 > ahvBefore, `Bonus im Bruttolohn (${san.gross} → ${s2.gross}), AHV ${ahvBefore} → ${ahv2}`);
  ok(consistent(s2) && s2.lines.some((l) => !l.auto && l.text === 'Bonus Jahresabschluss'), 'Eigene Zeile gespeichert, Summen stimmen');
  await p.getByRole('button', { name: 'Abzug', exact: true }).click();
  await p.getByLabel('Abzüge: Bezeichnung').fill('Parkplatz');
  await p.getByLabel('Abzüge: Betrag').fill('80,50');
  await p.getByRole('button', { name: 'Spesen', exact: true }).click();
  await p.getByLabel('Spesen (ohne Abzüge): Bezeichnung').fill('Verpflegung');
  await p.getByLabel('Spesen (ohne Abzüge): Betrag').fill('120');
  await p.getByRole('button', { name: 'Freigeben', exact: true }).click();
  await p.locator('.sheet').getByRole('button', { name: 'Freigeben' }).click();
  ok(await toast(p, 'Abrechnung freigegeben'), 'Freigegeben');
  ok(await seen(p.locator('.pill', { hasText: 'Freigegeben' })), 'Status: Freigegeben');
  d = await db(p); s2 = by('e1');
  ok(s2.status === 'freigegeben' && !!s2.released_at && s2.deductions === r2(sumOf(s2.lines, 'abzug')) && s2.net === r2(s2.gross - s2.deductions + 120), 'Abzug 80.50 und Spesen 120 in der Auszahlung'); if (!(s2.net === r2(s2.gross - s2.deductions + 120))) console.log(JSON.stringify(s2.lines), s2.gross, s2.deductions, s2.net);
  ok(!(await p.getByLabel('Lohn: Betrag').count()), 'Freigegeben: nicht mehr bearbeitbar');
  const pdf = await grabPdf(ctx, () => p.getByRole('button', { name: 'PDF', exact: true }).click());
  ok(pdf && pdf.slice(0, 5).toString() === '%PDF-' && pdf.length > 3000, 'PDF der Lohnabrechnung (' + (pdf ? pdf.length : 0) + ' Bytes)');
  if (pdf) fs.writeFileSync(S + 'lohnabrechnung.pdf', pdf);
  await p.screenshot({ path: S + 'lohn-abrechnung.png', fullPage: true });

  // Vormonat in der Übersicht
  await p.goto(URL + '#/m/buchhaltung/loehne');
  await p.getByRole('button', { name: 'Vormonat' }).click();
  ok(await seen(p.locator('.kpi', { hasText: 'Freigegeben' }).getByText('7 von 7')), 'Vormonat: 7 von 7 freigegeben');
  await p.screenshot({ path: S + 'lohn-uebersicht.png', fullPage: true });

  // ---------- Recht «Löhne verwalten» und Rechnung «Verrechnet durch» ----------
  await p.goto(URL + '#/verwaltung');
  await p.getByRole('option', { name: /Lea Brunner/ }).click();
  ok(await p.getByRole('switch', { name: 'Löhne verwalten' }).isDisabled(), 'Lea ohne Buchhaltung: «Löhne verwalten» gesperrt');
  await p.getByRole('option', { name: /Marco Keller/ }).click();
  ok(await p.getByRole('switch', { name: 'Löhne verwalten' }).isDisabled(), 'Marco ohne Buchhaltung: gesperrt');
  await p.getByRole('option', { name: /Sandra Meier/ }).click();
  await p.getByRole('switch', { name: 'Löhne verwalten' }).click();
  ok(await toast(p, 'Sandra darf jetzt Löhne verwalten'), 'Sandra darf Löhne verwalten');
  d = await db(p);
  ok(d.users.find((u) => u.id === 'e1').payroll === true, 'Gespeichert (payroll)');
  await p.getByRole('switch', { name: 'Löhne verwalten' }).click();
  ok(await toast(p, 'Sandra verwaltet keine Löhne mehr'), 'Wieder entzogen');
  const inv = d.data.invoices.find((i) => i.number === 'R-2026-042');
  await p.goto(URL + '#/m/buchhaltung/' + inv.id); await p.locator('.top h1', { hasText: 'R-2026-042' }).waitFor();
  ok(await p.getByLabel('Verrechnet durch').inputValue() === 'e2', 'Rechnung: verrechnet durch Marco');
  await p.getByLabel('Verrechnet durch').selectOption('e1');
  ok(await toast(p, 'Verrechnet durch Sandra Meier'), 'Versendete Rechnung: Person geändert');
  d = await db(p);
  ok(d.data.invoices.find((i) => i.id === inv.id).seller_id === 'e1', 'seller_id gespeichert');
  await p.goto(URL + '#/m/buchhaltung/neu/rechnung');
  ok(await p.getByLabel('Verrechnet durch').inputValue() === '', 'Neue Rechnung: noch niemand');

  // ---------- Einstellungen: MWST ----------
  await p.goto(URL + '#/einstellungen');
  const vat = p.getByRole('group', { name: 'MWST-Satz wählen' });
  ok(await seen(vat.getByRole('button', { name: /8.1 % Normalsatz/, pressed: true })), 'MWST: 8.1 % Normalsatz gewählt');
  await vat.getByRole('button', { name: /2.6 % reduziert/ }).click();
  ok(await p.getByLabel('MWST-Satz (%)').inputValue() === '2.6', 'Reduzierter Satz übernommen');
  await p.getByRole('button', { name: 'Einstellungen speichern' }).click();
  ok(await toast(p, 'Einstellungen gespeichert'), 'Gespeichert');
  d = await db(p);
  ok(d.data.company_settings[0].vat_rate === 2.6, 'vat_rate 2.6 gespeichert');
  await p.goto(URL + '#/m/buchhaltung/neu/rechnung');
  ok(await p.getByLabel('MWST (%)').inputValue() === '2.6', 'Neue Rechnung mit 2.6 % MWST');
  await p.getByLabel('MWST-Satz (%)').count();
  await logout(p);

  // ---------- Berechtigte Person: Beat Hug ----------
  await login(p, 'Buchhaltung', false);
  await p.locator('.tile', { hasText: 'Buchhaltung' }).click();
  await p.getByRole('button', { name: 'Löhne', exact: true }).click();
  await p.locator('.list.invs .li', { hasText: 'Marco Keller' }).waitFor();
  await p.goto(URL + '#/m/buchhaltung/loehne/e2');
  await p.getByRole('tab', { name: 'Lohnangaben' }).click();
  ok(await p.getByLabel('Provision zählt').inputValue() === 'rechnung' && await p.getByLabel('Auszahlung').inputValue() === '2', 'Marco: bei Rechnung, alle 2 Monate');
  ok(await seen(p.getByLabel('Umsatz und Provision').locator('tr', { hasText: label(PREV) })), 'Umsatz und Provision der letzten Monate');
  await p.getByLabel('Provision (%)').fill('6');
  await p.getByLabel('Provision zählt').selectOption('zahlung');
  ok(await seen(p.locator('.note', { hasText: '6 % von' })), 'Beispielrechnung passt sich an');
  await p.getByRole('button', { name: 'Lohnangaben speichern' }).click();
  ok(await toast(p, 'Lohnangaben gespeichert'), 'Lohnangaben gespeichert');
  d = await db(p);
  const ms = d.data.pay_settings.find((s) => s.profile_id === 'e2');
  ok(ms.comm_rate === 6 && ms.comm_basis === 'zahlung', 'Provision 6 %, erst bei Zahlung gespeichert');
  await p.getByLabel('AHV-Nummer').fill('756.123');
  await p.getByRole('button', { name: 'Lohnangaben speichern' }).click();
  ok(await seen(p.locator('.err', { hasText: 'AHV-Nummer hat die Form' })), 'Falsche AHV-Nummer wird abgelehnt');

  // Stundenlohn neu anlegen? Nina (Lernende) auf Stundenlohn umstellen und zurück
  await p.goto(URL + '#/m/buchhaltung/loehne/e3');
  await p.getByRole('tab', { name: 'Ferien & Überstunden' }).click();
  const rest0 = Number((await p.locator('.kpi', { hasText: 'Restferien' }).locator('b').innerText()).replace(/[^\d.,-]/g, '').replace(',', '.'));
  // Ferien Mo–Fr einer Woche im nächsten Monat
  const nm = new Date(now.getFullYear(), now.getMonth() + 1, 1); while (nm.getDay() !== 1) nm.setDate(nm.getDate() + 1);
  const iso = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  const fri = new Date(nm); fri.setDate(nm.getDate() + 4);
  await p.getByLabel('Von').fill(iso(nm)); await p.getByLabel('Bis').fill(iso(fri));
  ok(await p.getByLabel('Tage').inputValue() === '5', 'Ferien Mo–Fr: 5 Tage vorgeschlagen');
  await p.getByLabel('Notiz').fill('Skiferien');
  await p.getByRole('button', { name: 'Ferien eintragen' }).click();
  ok(await toast(p, 'Ferien eingetragen'), 'Ferien eingetragen');
  if (String(nm.getFullYear()) === String(now.getFullYear())) {
    ok(await seen(p.locator('.kpi', { hasText: 'Restferien' }).getByText(String(rest0 - 5).replace('.', '.') + ' Tage')), `Restferien ${rest0} → ${rest0 - 5}`);
  } else ok(true, 'Ferien im nächsten Jahr (Restferien dieses Jahres unverändert)');
  await p.getByRole('button', { name: 'Überstunden', exact: true }).click();
  await p.getByLabel('Datum', { exact: true }).fill(iso(now)); await p.getByLabel('Stunden', { exact: true }).fill('-2.5');
  await p.getByRole('button', { name: 'Überstunden eintragen' }).click();
  ok(await toast(p, 'Überstunden eingetragen'), 'Überstunden −2.5 eingetragen');
  d = await db(p);
  ok(d.data.leave_entries.some((e) => e.profile_id === 'e3' && e.kind === 'ferien' && e.amount === 5 && e.date_to === iso(fri) && e.created_by === 'e7'), 'Ferien gespeichert (von Beat)');
  ok(d.data.leave_entries.some((e) => e.profile_id === 'e3' && e.kind === 'ueberstunden' && e.amount === -2.5), 'Überstunden gespeichert');
  // Überstunden aus der Zeiterfassung (Daniel, Vormonat)
  await p.goto(URL + '#/m/buchhaltung/loehne/e4');
  await p.getByRole('tab', { name: 'Ferien & Überstunden' }).click();
  const hint = p.getByLabel('Überstunden aus der Zeiterfassung');
  ok(await seen(hint.getByText(/Gearbeitet .* Std\. · Soll/)), 'Vorschlag aus der Zeiterfassung (gearbeitet gegen Soll)');
  const addBtn = hint.getByRole('button', { name: /Std\. eintragen/ });
  if (await addBtn.count()) {
    await addBtn.click();
    ok(await toast(p, 'Überstunden eingetragen'), 'Differenz als Überstunden eingetragen');
    ok(await seen(hint.getByRole('button', { name: 'Schon eingetragen' })), 'Danach: schon eingetragen');
  } else ok(true, 'Keine Differenz im Vormonat');
  await p.screenshot({ path: S + 'lohn-ferien.png', fullPage: true });
  await logout(p);

  // ---------- Mitarbeitende: nur freigegebene, nur eigene ----------
  await login(p, 'Disponentin', false);
  await p.locator('.tile', { hasText: 'Buchhaltung' }).click();
  ok(!(await p.getByRole('button', { name: 'Löhne', exact: true }).count()), 'Sandra (ohne Recht) sieht keine Löhne in der Buchhaltung');
  await p.goto(URL + '#/m/buchhaltung/loehne');
  ok(await seen(p.getByText('Löhne verwaltet die Administration')), 'Direkter Link: kein Zugriff');
  await p.goto(URL + '#/m/mitarbeiterbereich');
  await p.getByRole('tab', { name: 'Meine Lohnabrechnungen' }).click();
  ok(await seen(p.getByRole('button', { name: new RegExp('Lohnabrechnung ' + label(CUR)) })) && await seen(p.getByRole('button', { name: new RegExp('Lohnabrechnung ' + label(PREV)) })), 'Sandra sieht beide freigegebenen Abrechnungen');
  const myPdf = await grabPdf(ctx, () => p.locator('.doc', { hasText: label(CUR) }).getByRole('button', { name: 'PDF' }).click());
  ok(myPdf && myPdf.slice(0, 5).toString() === '%PDF-', 'Sandra öffnet ihr PDF');
  ok(await seen(p.locator('.kpi', { hasText: 'Restferien' })), 'Ferien- und Überstundenstand sichtbar');
  await logout(p);

  const m = await b.newContext({ ...devices['iPhone 13'], reducedMotion: 'reduce', locale: 'de-CH' });
  const q = await m.newPage();
  q.on('pageerror', (e) => errors.push('pageerror (Handy): ' + e.message));
  const store = await p.evaluate((k) => localStorage.getItem(k), KEY);
  await q.goto(URL); await q.evaluate(([k, v]) => { const x = JSON.parse(v); x.session = null; localStorage.setItem(k, JSON.stringify(x)); }, [KEY, store]); await q.reload();
  await q.getByRole('button', { name: /^Techniker/ }).click(); await q.waitForSelector('.tiles');
  await q.goto(URL + '#/m/mitarbeiterbereich');
  await q.getByRole('tab', { name: 'Meine Lohnabrechnungen' }).click();
  ok(await seen(q.getByRole('button', { name: new RegExp('Lohnabrechnung ' + label(PREV)) })), 'Marco (Handy) sieht die freigegebene Abrechnung des Vormonats');
  ok(!(await q.getByRole('button', { name: new RegExp('Lohnabrechnung ' + label(CUR)) }).count()), 'Entwurf des aktuellen Monats ist für Marco unsichtbar');
  ok(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Handy: keine waagrechte Verschiebung (Mitarbeiterbereich)');
  await q.screenshot({ path: S + 'lohn-handy-mitarbeiter.png', fullPage: true });
  await logout(q); await q.goto(URL + '#/');
  await q.getByRole('button', { name: /^Firmen-Admin/ }).click(); await q.waitForSelector('.tiles');
  await q.goto(URL + '#/m/buchhaltung/loehne/e1/' + CUR);
  await q.locator('.prow', { hasText: 'Bonus Jahresabschluss' }).waitFor();
  ok(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Handy: Abrechnung ohne waagrechte Verschiebung');
  await q.goto(URL + '#/m/buchhaltung/loehne/e2');
  await q.getByRole('tab', { name: 'Lohnangaben' }).click();
  await q.getByLabel('Pensum (%)').waitFor();
  ok(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Handy: Lohnangaben ohne waagrechte Verschiebung');
  await q.screenshot({ path: S + 'lohn-handy-angaben.png', fullPage: true });

  await b.close(); srv.close();
  if (errors.length) { console.log('\n' + errors.length + ' Fehler:\n' + errors.join('\n')); process.exit(1); }
  console.log('\nAlles ok');
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
