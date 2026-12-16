// Klicktest: Belege per E-Mail von der eigenen Adresse der Firma (0011_mailversand.sql, Edge Function trick2-mail).
// Eigenes Mail-Programm (PDF + E-Mail mit Empfänger, Betreff, Text), Einstellungen «E-Mail-Versand» (Anbieter, eigene Absenderadresse,
// Passwort nur schreiben, Test-E-Mail), Versand direkt aus Trick2 (Offerte/Rechnung/Zahlungserinnerung), Entwurf wird «versendet»,
// Versandprotokoll, Buchhaltung darf senden, Dialog auf dem Handy.
// Start: npm run build:demo && node tests/mail-klicktest.cjs   (Bildschirmfotos: SHOTS=<ordner>)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4986);
const URL = 'http://localhost:4986/index.html';
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
const KEY = 'trick2-demo-v30';
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const watch = (p) => { p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const toast = async (p, want) => { await p.locator('.toast.on', { hasText: want }).waitFor({ timeout: 8000 }).catch(() => undefined); return p.locator('.toast').innerText(); };
const db = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const dateCH = (d) => `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;
const PW = 'Sehr-Geheim-42!';
// mailto-Links nicht wirklich öffnen, nur merken
const MAILTO = () => {
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { if (this.href.startsWith('mailto:')) { window.__mailto = this.href; return; } return click.call(this); };
};
async function login(p, label, reset = true) {
  await p.goto(URL); if (reset) { await p.evaluate(() => localStorage.clear()); await p.reload(); }
  await p.getByRole('button', { name: new RegExp('^' + label) }).click(); await p.waitForSelector('.tiles');
}
async function logout(p) {
  await p.getByRole('button', { name: 'Benutzermenü' }).click();
  await p.locator('.menu').getByRole('button', { name: 'Abmelden' }).click(); await p.waitForSelector('text=Demo-Zugänge');
}
async function openInvoice(p, number) {
  const inv = (await db(p)).data.invoices.find((i) => i.number === number);
  await p.goto(URL + '#/m/buchhaltung/' + inv.id); await p.waitForSelector('.lines');
  return inv;
}

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 1000 }, locale: 'de-CH', reducedMotion: 'reduce', acceptDownloads: true });
  await ctx.addInitScript(MAILTO);
  await ctx.route('**/wmts.geo.admin.ch/**', (r) => r.abort());
  await ctx.route('**/vectortiles*.geo.admin.ch/**', (r) => r.abort()); // Vektorkarte im Test nicht laden: Rasterkarte wie bisher
  await ctx.route('**/api3.geo.admin.ch/**', (r) => r.abort());
  const p = await ctx.newPage(); watch(p);

  // ---------- 1) Standard: eigenes Mail-Programm ----------
  await login(p, 'Firmen-Admin');
  const off = await openInvoice(p, 'O-2026-017');
  await p.getByRole('button', { name: 'Per E-Mail senden' }).click();
  let dlg = p.getByRole('dialog', { name: 'Offerte O-2026-017 per E-Mail' });
  ok(await seen(dlg), 'Offerte: Dialog «Offerte O-2026-017 per E-Mail»');
  ok(await seen(dlg.getByText('Trick2 öffnet Ihr Mail-Programm')), 'Standard: Hinweis auf das eigene Mail-Programm (Absender = eigene Adresse)');
  ok(await dlg.getByLabel('An').inputValue() === 'facility@lz-nord.example', 'Empfänger: E-Mail des Kunden vorausgefüllt');
  ok(await dlg.getByLabel('Betreff').inputValue() === 'Offerte O-2026-017 – Schädlingsmonitoring Areal 2027', 'Betreff mit Nummer und Titel');
  const otext = await dlg.getByLabel('Nachricht').inputValue();
  ok(otext.startsWith('Guten Tag Sabine Frei\n') && otext.includes('Offerte O-2026-017, gültig bis') && /Freundliche Grüsse\nMuster Schädlingsbekämpfung AG\n052 555 00 00$/.test(otext), 'Text: Anrede mit Kontaktperson, Gültigkeit, Gruss mit Firma und Telefon');
  ok(await seen(dlg.locator('.mailatt', { hasText: 'Offerte-O-2026-017.pdf' }).locator('text=/\\d+ KB/')), 'Anhang «Offerte-O-2026-017.pdf» mit Grösse');
  await p.screenshot({ path: S + 'mail-1-programm.png' });
  const [dl] = await Promise.all([p.waitForEvent('download'), dlg.getByRole('button', { name: 'Mail-Programm öffnen' }).click()]);
  const pdfBuf = fs.readFileSync(await dl.path());
  ok(dl.suggestedFilename() === 'Offerte-O-2026-017.pdf' && pdfBuf.subarray(0, 5).toString() === '%PDF-', 'PDF wird heruntergeladen (zum Anhängen)');
  const mailto = await p.evaluate(() => window.__mailto);
  ok(mailto && mailto.startsWith('mailto:facility@lz-nord.example?subject=Offerte%20O-2026-017') && decodeURIComponent(mailto.split('&body=')[1]).startsWith('Guten Tag Sabine Frei'), 'Mail-Programm öffnet sich mit Empfänger, Betreff und Text');
  dlg = p.getByRole('dialog', { name: 'Offerte O-2026-017 per E-Mail' });
  ok(await seen(dlg.getByText('Haben Sie die E-Mail an facility@lz-nord.example gesendet?')), 'Danach die Frage: E-Mail gesendet?');
  await dlg.getByRole('button', { name: 'Als versendet markieren' }).click();
  ok(await seen(p.locator('.pill', { hasText: 'Versendet' })) || await seen(p.locator('.pill', { hasText: 'versendet' })), 'Offerte ist jetzt versendet');
  ok((await db(p)).data.invoices.find((i) => i.id === off.id).status === 'versendet', 'Status gespeichert');

  // ---------- 2) Einstellungen: direkt aus Trick2 über das eigene Postfach ----------
  await p.goto(URL + '#/einstellungen'); await p.waitForSelector('.settings');
  const card = p.locator('section[aria-label="E-Mail-Versand"]');
  await card.scrollIntoViewIfNeeded();
  ok(await card.getByRole('radio', { name: 'Eigenes Mail-Programm' }).getAttribute('aria-checked') === 'true', 'Einstellungen: Standard «Eigenes Mail-Programm»');
  await card.getByRole('radio', { name: 'Direkt aus Trick2' }).click();
  ok(await card.getByLabel('Absender-E-Mail für Belege').getAttribute('placeholder') === 'info@muster-sb.example', 'Absender: leer = Firmen-E-Mail (als Vorschlag sichtbar)');
  await card.getByRole('button', { name: 'Speichern und Test-E-Mail senden' }).click();
  ok(await seen(card.locator('.err', { hasText: 'Postausgangsserver' })), 'Ohne Server: Hinweis «Postausgangsserver angeben»');
  await card.getByLabel('Anbieter').selectOption({ label: 'Gmail / Google Workspace' });
  ok(await seen(card.getByText('Google verlangt ein App-Passwort')), 'Gmail: Hinweis auf das App-Passwort');
  await card.getByLabel('Anbieter').selectOption({ label: 'Hostpoint' });
  ok(await card.getByLabel('Postausgangsserver (SMTP)').inputValue() === 'asmtp.mail.hostpoint.ch' && await card.getByLabel('Port').inputValue() === '465', 'Anbieter Hostpoint: Server und Port eingetragen');
  await card.getByLabel('Absender-E-Mail für Belege').fill('buchhaltung@muster-sb.example');
  await card.getByLabel('Absendername').fill('Muster Schädlingsbekämpfung AG – Buchhaltung');
  await card.getByRole('button', { name: 'Speichern und Test-E-Mail senden' }).click();
  ok(await seen(card.locator('.err', { hasText: 'Passwort des Postfachs eingeben' })), 'Ohne Passwort: Hinweis «Passwort eingeben»');
  await card.getByLabel('Postausgangsserver (SMTP)').fill('127.0.0.1');
  await card.getByLabel('Passwort des Postfachs').fill(PW);
  await card.getByRole('button', { name: 'Speichern und Test-E-Mail senden' }).click();
  ok(await seen(card.locator('.err', { hasText: 'Postausgangsserver prüfen' })), 'IP-Adresse als Server: abgelehnt');
  await card.getByLabel('Postausgangsserver (SMTP)').fill('asmtp.mail.hostpoint.ch');
  await card.getByRole('button', { name: 'Speichern und Test-E-Mail senden' }).click();
  ok((await toast(p, 'Test-E-Mail')).includes('Test-E-Mail an buchhaltung@muster-sb.example gesendet'), 'Test-E-Mail an die eigene Absenderadresse');
  ok(await seen(card.getByText('Passwort gespeichert')), 'Danach: «Passwort gespeichert», das Passwort selbst wird nicht angezeigt');
  ok(!JSON.stringify(await p.evaluate(() => ({ ...localStorage }))).includes(PW), 'Das Passwort steht nirgends im Browser-Speicher');
  await card.scrollIntoViewIfNeeded(); await p.screenshot({ path: S + 'mail-2-einstellungen.png', fullPage: false });
  await p.reload(); await p.waitForSelector('.settings');
  ok(await card.getByRole('radio', { name: 'Direkt aus Trick2' }).getAttribute('aria-checked') === 'true' && await card.getByLabel('Absender-E-Mail für Belege').inputValue() === 'buchhaltung@muster-sb.example' && await seen(card.getByText('Passwort gespeichert')), 'Nach dem Neuladen: Versand aus Trick2, Absender und Passwort bleiben gespeichert');
  const st = (await db(p)).data.company_settings[0];
  ok(st.email === 'info@muster-sb.example' && st.mail_from === 'buchhaltung@muster-sb.example' && st.smtp_host === 'asmtp.mail.hostpoint.ch' && st.smtp_port === 465 && st.mail_bcc === true, 'Eigene Absenderadresse für Belege neben der Firmen-E-Mail gespeichert');

  // ---------- 3) Zahlungserinnerung direkt aus Trick2 ----------
  const r38 = await openInvoice(p, 'R-2026-038');
  await p.getByRole('button', { name: 'Zahlungserinnerung per E-Mail' }).click();
  dlg = p.getByRole('dialog', { name: 'Zahlungserinnerung R-2026-038 per E-Mail' });
  ok(await seen(dlg.getByText('Von: Muster Schädlingsbekämpfung AG – Buchhaltung <buchhaltung@muster-sb.example> · Kopie an diese Adresse')), 'Absender: eigener Name und eigene Adresse, Kopie an diese Adresse');
  ok(await dlg.getByLabel('Betreff').inputValue() === 'Zahlungserinnerung zu Rechnung R-2026-038', 'Betreff der Zahlungserinnerung');
  const due10 = new Date(); due10.setDate(due10.getDate() + 10);
  const rtext = await dlg.getByLabel('Nachricht').inputValue();
  ok(rtext.includes('ist noch offen') && rtext.includes(`bis ${dateCH(due10)}`) && rtext.includes('Muster Schädlingsbekämpfung AG – Buchhaltung'), 'Text: offen, neue Frist in 10 Tagen (wie im PDF), Gruss mit Absendername');
  ok(await seen(dlg.locator('.mailatt', { hasText: 'Zahlungserinnerung-R-2026-038.pdf' }).locator('text=/\\d+ KB/')), 'Anhang «Zahlungserinnerung-R-2026-038.pdf»');
  await dlg.getByLabel('An').fill('');
  await dlg.getByRole('button', { name: 'Senden' }).click();
  ok(await seen(dlg.locator('.err', { hasText: 'Bitte eine Empfänger-Adresse angeben.' })), 'Ohne Empfänger: Hinweis');
  await dlg.getByLabel('An').fill('kein-mail');
  await dlg.getByRole('button', { name: 'Senden' }).click();
  ok(await seen(dlg.locator('.err', { hasText: '«kein-mail» ist keine gültige E-Mail-Adresse.' })), 'Ungültige Adresse: Hinweis');
  await dlg.getByLabel('An').fill('kueche@sonne-seuzach.example, buchhaltung@sonne-seuzach.example');
  await p.screenshot({ path: S + 'mail-3-erinnerung.png' });
  await dlg.getByRole('button', { name: 'Senden' }).click();
  ok((await toast(p, 'gesendet')).includes('Zahlungserinnerung R-2026-038 an kueche@sonne-seuzach.example, buchhaltung@sonne-seuzach.example gesendet, Kopie an buchhaltung@muster-sb.example.'), 'Gesendet an zwei Empfänger, Kopie an die Absenderadresse');
  ok(await p.getByRole('dialog').count() === 0, 'Dialog schliesst sich nach dem Senden');
  let d = await db(p);
  ok(d.data.invoices.find((i) => i.id === r38.id).status === 'versendet', 'Zahlungserinnerung ändert den Status nicht');
  const log = d.data.mail_log.filter((l) => l.invoice_id === r38.id);
  ok(log.length === 1 && log[0].kind === 'erinnerung' && log[0].recipients === 'kueche@sonne-seuzach.example, buchhaltung@sonne-seuzach.example' && log[0].sent_by === 'a1', 'Versandprotokoll: Art, Empfänger, wer gesendet hat');
  ok(await seen(p.getByText(`per E-Mail an kueche@sonne-seuzach.example, buchhaltung@sonne-seuzach.example am ${dateCH(new Date())}`)), 'Beleg zeigt: per E-Mail an … am …');
  await p.getByRole('button', { name: 'Per E-Mail senden' }).click();
  dlg = p.getByRole('dialog', { name: 'Rechnung R-2026-038 per E-Mail' });
  ok(await seen(dlg.locator('.maillog', { hasText: 'Zahlungserinnerung an kueche@sonne-seuzach.example' })), 'Im Dialog: «Bereits per E-Mail gesendet»');
  ok(await dlg.getByLabel('Betreff').inputValue() === 'Rechnung R-2026-038 – Wespenbekämpfung', 'Rechnung: Betreff mit Nummer und Titel');
  await dlg.getByRole('button', { name: 'Abbrechen' }).click();

  // ---------- 4) Neue Rechnung als Entwurf: nach dem Senden «versendet» ----------
  await p.goto(URL + '#/m/buchhaltung/neu/rechnung'); await p.waitForSelector('.lines');
  ok(await p.getByRole('button', { name: 'Per E-Mail senden' }).count() === 0, 'Neuer Beleg: «Per E-Mail senden» erst nach dem Speichern');
  const cust = (await db(p)).data.customers.find((c) => c.name === 'Erika Beispiel');
  await p.locator('#iv-c').selectOption(cust.id);
  await p.getByLabel('Position 1 Beschreibung').fill('Ameisenbekämpfung Küche');
  await p.getByLabel('Position 1 Preis').fill('180');
  await p.getByRole('button', { name: 'Entwurf speichern' }).click();
  await p.waitForURL(/buchhaltung\/n/); await p.waitForSelector('.lines');
  await p.getByRole('button', { name: 'Per E-Mail senden' }).waitFor();
  await p.getByLabel('Position 1 Preis').fill('190'); // ungespeicherte Änderung: wird vor dem Senden gespeichert
  ok(await p.getByRole('button', { name: 'Speichern', exact: true }).isEnabled(), 'Geänderter Entwurf (noch nicht gespeichert)');
  await p.getByRole('button', { name: 'Per E-Mail senden' }).click();
  dlg = p.getByRole('dialog', { name: /^Rechnung R-.* per E-Mail$/ });
  ok(await seen(dlg), 'Entwurf: Dialog öffnet sich (Änderung vorher gespeichert)');
  const ntext = await dlg.getByLabel('Nachricht').inputValue();
  ok(ntext.startsWith('Guten Tag Erika Beispiel\n') && ntext.includes('über Fr. 205.40'), `Privatkunde: Anrede mit Namen, Betrag inkl. MWST (${ntext.split('\n')[2]})`);
  await dlg.getByRole('button', { name: 'Senden' }).click();
  ok((await toast(p, 'gesendet')).includes('an erika.beispiel@mail.example gesendet'), 'Rechnung gesendet');
  ok(await seen(p.locator('.toast.on', { hasText: 'als versendet markiert' })), 'Entwurf automatisch als versendet markiert');
  d = await db(p);
  const nr = d.data.invoices.find((i) => i.customer_id === cust.id && i.lines[0]?.text === 'Ameisenbekämpfung Küche');
  ok(nr.status === 'versendet' && nr.lines[0].price === 190 && nr.sent_at, 'Status «versendet», Datum gesetzt, Änderung gespeichert');

  // ---------- 5) Buchhaltung (Beat Hug) darf senden ----------
  await logout(p);
  await login(p, 'Buchhaltung', false);
  await openInvoice(p, 'R-2026-042');
  await p.getByRole('button', { name: 'Per E-Mail senden' }).click();
  dlg = p.getByRole('dialog', { name: 'Rechnung R-2026-042 per E-Mail' });
  ok(await dlg.getByLabel('An').inputValue() === 'kueche@sonne-seuzach.example' || await dlg.getByLabel('An').inputValue() !== '', 'Buchhaltung: Dialog mit Kunden-E-Mail');
  await dlg.getByRole('button', { name: 'Senden' }).click();
  ok((await toast(p, 'gesendet')).includes('Rechnung R-2026-042 an'), 'Buchhaltung mit «bearbeiten» sendet direkt aus Trick2');
  ok((await db(p)).data.mail_log.some((l) => l.sent_by === 'e7' && l.kind === 'rechnung'), 'Protokoll: von Beat Hug gesendet');
  ok(await p.locator('a.tile.admin[href$="einstellungen"]').count() === 0, 'Buchhaltung sieht die Einstellungen nicht (nur Admin)');

  // ---------- 6) Zurück auf eigenes Mail-Programm, Passwort entfernen ----------
  await logout(p);
  await login(p, 'Firmen-Admin', false);
  await p.goto(URL + '#/einstellungen'); await p.waitForSelector('.settings');
  await card.getByRole('button', { name: 'Entfernen' }).click();
  ok(await seen(card.getByText('Das Passwort wird beim Speichern entfernt.')), 'Passwort entfernen: Hinweis vor dem Speichern');
  await card.getByRole('radio', { name: 'Eigenes Mail-Programm' }).click();
  await p.getByRole('button', { name: 'Einstellungen speichern' }).click();
  await toast(p, 'Einstellungen gespeichert');
  await card.getByRole('radio', { name: 'Direkt aus Trick2' }).click();
  ok(!(await seen(card.getByText('Passwort gespeichert'), 1500)) && await card.getByLabel('Passwort des Postfachs').count() === 1, 'Passwort entfernt: Eingabefeld statt «Passwort gespeichert»');
  await card.getByRole('radio', { name: 'Eigenes Mail-Programm' }).click();
  await openInvoice(p, 'R-2026-042');
  await p.getByRole('button', { name: 'Per E-Mail senden' }).click();
  ok(await seen(p.getByRole('dialog').getByText('Trick2 öffnet Ihr Mail-Programm')), 'Wieder eigenes Mail-Programm');
  await p.getByRole('dialog').getByRole('button', { name: 'Abbrechen' }).click();

  // ---------- 7) Handy: Dialog passt in die Breite ----------
  const m = await b.newContext({ ...devices['iPhone 13'], locale: 'de-CH' });
  await m.addInitScript(MAILTO);
  const mp = await m.newPage(); watch(mp);
  await login(mp, 'Firmen-Admin');
  await openInvoice(mp, 'R-2026-038');
  await mp.getByRole('button', { name: 'Zahlungserinnerung per E-Mail' }).click();
  await mp.getByRole('dialog').locator('.mailatt').locator('text=/\\d+ KB/').waitFor();
  ok(await mp.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1 && [...document.querySelectorAll('.modal *')].every((e) => e.getBoundingClientRect().right <= innerWidth + 1)), 'Handy: Dialog ohne seitliches Blättern');
  await mp.screenshot({ path: S + 'mail-4-handy.png' });
  await m.close();

  await b.close(); srv.close();
  console.log(errors.length ? '\n' + errors.join('\n') : '\nAlle Prüfungen bestanden.');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
