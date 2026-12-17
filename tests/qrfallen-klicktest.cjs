// Klicktest: QR-Code pro Falle im Monitoringplan und Weiterleitung für alle ohne Zugriff (0047_qr_fallen.sql).
// Falle anklicken: QR-Code erstellen, Etikett (PDF), neuer Code (altes Etikett ungültig), löschen; Etiketten für alle (fehlende Codes werden erstellt).
// Scan #/f/CODE angemeldet mit Monitoring: Plan öffnet, Falle ausgewählt. Ohne Zugriff (Lernende): Seite der Firma, Weiterleitung auf deren Website.
// Nicht angemeldet: Gerät ohne frühere Anmeldung wird nach 4 s weitergeleitet, mit früherer Anmeldung zuerst «Mitarbeitende: anmelden»
// (danach öffnet sich die Falle). Ungültiger Code. Einstellungen: Feld «Weiterleitung für QR-Codes». Nur lesen: Etikett ja, ändern nein.
// Kontrollpunkt, Schlüssel, Messstelle: gleiche Weiterleitung. Mängel: «Neuen QR-Code erzeugen» (altes Plakat ungültig). Handy ohne seitliches Scrollen.
// Start: npm run build:demo && node tests/qrfallen-klicktest.cjs   (Bildschirmfotos: SHOTS=<ordner>)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };
const srv = http.createServer((q, s) => {
  let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s);
}).listen(4958);
const URL = 'http://localhost:4958/index.html';
const SHOTS = process.env.SHOTS ? process.env.SHOTS + '/' : null;
const KEY = 'trick2-demo-v31', KNOWN = 'trick2-known';
const CO = 'Muster Schädlingsbekämpfung AG';
const CODE_RE = /^[A-HJ-NP-Z2-9]{10}$/;
const fmt = (c) => c.slice(0, 5) + '-' + c.slice(5);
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
async function loginMail(p, email) {
  await p.goto(URL); await p.waitForSelector('#l-e');
  await p.fill('#l-e', email); await p.fill('#l-p', 'demo1234');
  await p.getByRole('button', { name: 'Anmelden', exact: true }).click(); await p.waitForSelector('.tiles');
}
async function logout(p) {
  await p.goto(URL + '#/'); await p.waitForSelector('.tiles');
  await p.getByRole('button', { name: 'Benutzermenü' }).click();
  await p.locator('.menu').getByRole('button', { name: 'Abmelden' }).click(); await p.waitForSelector('text=Demo-Zugänge');
}
/** Seite über den Link im QR-Code öffnen (wie die Handykamera: neu laden) */
async function scan(p, hash) { await p.goto(URL + '#' + hash); await p.reload(); }
// Geöffnete Datei abfangen: window.open liefert ein Fenster, dessen Adresse wir lesen
async function opened(p, click) {
  await p.evaluate(() => { window.__w = { location: { href: '' }, close() {} }; window.open = () => window.__w; });
  await click();
  await p.waitForFunction(() => window.__w.location.href.startsWith('blob:'), null, { timeout: 20000 }).catch(() => {});
  const b64 = await p.evaluate(async () => {
    const u = window.__w.location.href; if (!u) return null;
    const a = new Uint8Array(await (await fetch(u)).arrayBuffer()); let s = '';
    for (let i = 0; i < a.length; i += 8192) s += String.fromCharCode(...a.subarray(i, i + 8192));
    return btoa(s);
  });
  return b64 ? Buffer.from(b64, 'base64') : null;
}
async function pdfText(buf) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const fonts = path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'standard_fonts') + '/';
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), standardFontDataUrl: fonts }).promise;
  let out = '';
  for (let i = 1; i <= doc.numPages; i++) out += (await (await doc.getPage(i)).getTextContent()).items.map((x) => x.str).join(' ') + '\n';
  return { pages: doc.numPages, text: out };
}
async function openPlan(p) {
  await p.goto(URL + '#/m/monitoring'); await p.locator('a.plan', { hasText: 'Bäckerei Frischknecht' }).click();
  await p.waitForSelector('.canvas svg image'); await p.waitForTimeout(400);
}
const lbl = (p, text) => p.locator('.canvas g.lbl', { hasText: text });
const panel = (p) => p.locator('.epanel');
const qr = (p) => p.locator('.epanel .trapqr');
const confirmWith = async (p, name) => { const d = p.getByRole('dialog', { name: 'Bitte bestätigen' }); await d.getByRole('button', { name, exact: true }).click(); };
const trap = async (p, code, plan) => (await db(p)).data.plan_items.find((i) => i.code === code && (!plan || i.plan_id === plan));
const landing = (p) => p.locator('.qrland');

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.route('**/vectortiles*.geo.admin.ch/**', (r) => r.abort());
  // Website der Firma (Weiterleitung) als einfache Seite
  const site = (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Website</title><h1>Website der Firma</h1>' });
  await ctx.route('https://muster-sb.example/**', site); await ctx.route('https://www.muster-sb.example/**', site);
  const p = await ctx.newPage(); watch(p);

  // ---------- Falle anklicken: QR-Code erstellen ----------
  await login(p, 'Firmen-Admin');
  await openPlan(p);
  const PLAN = p.url().split('/').pop();
  await lbl(p, 'Köderbox mittel (KBM001)').click();
  ok(await seen(qr(p).locator('text=Noch kein QR-Code')), 'Falle ohne Code: Hinweis «Noch kein QR-Code»');
  ok(await panel(p).locator('.photos').count() === 1 && await qr(p).count() === 1, 'QR-Code steht bei den Fotos der Falle');
  await qr(p).getByRole('button', { name: 'QR-Code erstellen' }).click();
  ok(await toast(p, 'QR-Code erstellt.'), 'QR-Code erstellt (Meldung)');
  let k = await trap(p, 'KBM001', PLAN);
  const C1 = k.qr_code;
  ok(CODE_RE.test(C1 ?? ''), `Code mit 10 Zeichen ohne verwechselbare Zeichen (${C1})`);
  ok((await p.locator('#trap-qr').innerText()) === fmt(C1), 'Code wird lesbar angezeigt (ABCDE-FGH23)');
  ok(await seen(qr(p).getByRole('button', { name: 'Etikett (PDF)' })) && await seen(qr(p).getByRole('button', { name: 'Neuer Code' })) && await seen(qr(p).getByRole('button', { name: 'QR-Code löschen' })),
    'Knöpfe: Etikett, Neuer Code, Löschen');
  await shot(p, 'qr-falle');

  // Etikett einer Falle
  let pdf = await pdfText(await opened(p, () => qr(p).getByRole('button', { name: 'Etikett (PDF)' }).click()));
  ok(pdf.pages === 1, 'Etikett: eine Seite');
  for (const t of [fmt(C1), 'KÖDERBOX MITTEL', 'KBM001', 'Bäckerei Frischknecht - Erdgeschoss', CO, 'Mit der Kamera oder in Trick2 scannen']) ok(pdf.text.includes(t), `Etikett enthält «${t}»`);
  ok((pdf.text.match(/[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}/g) || []).length === 1, 'Etikett: nur diese Falle');
  if (SHOTS) fs.writeFileSync(SHOTS + 'qr-etikett.pdf', await opened(p, () => qr(p).getByRole('button', { name: 'Etikett (PDF)' }).click()));

  // Neuer Code: Nachfrage, altes Etikett gilt nicht mehr
  await qr(p).getByRole('button', { name: 'Neuer Code' }).click();
  ok(await seen(p.getByRole('dialog', { name: 'Bitte bestätigen' }).locator('text=Das bisherige Etikett an der Falle funktioniert danach nicht mehr.')), 'Neuer Code: Nachfrage');
  await confirmWith(p, 'Abbrechen');
  ok((await trap(p, 'KBM001', PLAN)).qr_code === C1, 'Abbrechen: Code bleibt');
  await qr(p).getByRole('button', { name: 'Neuer Code' }).click(); await confirmWith(p, 'Neuen Code erstellen');
  ok(await toast(p, 'Neuer QR-Code erstellt. Bitte das neue Etikett anbringen.'), 'Neuer Code erstellt (Meldung)');
  const C2 = (await trap(p, 'KBM001', PLAN)).qr_code;
  ok(CODE_RE.test(C2 ?? '') && C2 !== C1, 'Neuer Code ist anders');
  ok((await p.locator('#trap-qr').innerText()) === fmt(C2), 'Neuer Code wird angezeigt');

  // Löschen und wieder erstellen
  await qr(p).getByRole('button', { name: 'QR-Code löschen' }).click(); await confirmWith(p, 'QR-Code löschen');
  ok(await toast(p, 'QR-Code gelöscht.'), 'QR-Code gelöscht (Meldung)');
  ok((await trap(p, 'KBM001', PLAN)).qr_code === null && await seen(qr(p).getByRole('button', { name: 'QR-Code erstellen' })), 'Gelöscht: kein Code, «QR-Code erstellen» wieder da');
  await qr(p).getByRole('button', { name: 'QR-Code erstellen' }).click(); await toast(p, 'QR-Code erstellt.');
  const C3 = (await trap(p, 'KBM001', PLAN)).qr_code;
  ok(CODE_RE.test(C3 ?? '') && C3 !== C2 && C3 !== C1, 'Wieder erstellt: neuer Code');

  // Andere Falle: eigener Code; Fahrzeug/Maschine im Plan gleich
  await lbl(p, 'Köderbox gross (KBG001)').click();
  await qr(p).getByRole('button', { name: 'QR-Code erstellen' }).click(); await toast(p, 'QR-Code erstellt.');
  const G = (await trap(p, 'KBG001', PLAN)).qr_code;
  ok(CODE_RE.test(G ?? '') && G !== C3, 'Zweite Falle: eigener Code');
  const d0 = await db(p), codes = d0.data.plan_items.map((i) => i.qr_code).filter(Boolean);
  ok(new Set(codes).size === codes.length, 'Codes sind eindeutig');

  // Etiketten für alle: fehlende Codes werden erstellt
  await panel(p).getByRole('button', { name: 'Fertig' }).click();
  ok(await seen(panel(p).locator('text=Fallen ohne QR-Code erhalten dabei einen.')), 'Übersicht: Hinweis zu fehlenden Codes');
  pdf = await pdfText(await opened(p, () => panel(p).getByRole('button', { name: 'QR-Etiketten für alle (PDF)' }).click()));
  const d1 = await db(p), mine = d1.data.plan_items.filter((i) => i.plan_id === PLAN);
  ok(mine.every((i) => CODE_RE.test(i.qr_code ?? '')), `Etiketten für alle: alle ${mine.length} Fallen haben einen Code`);
  ok(mine.find((i) => i.code === 'KBM001').qr_code === C3 && mine.find((i) => i.code === 'KBG001').qr_code === G, 'Bestehende Codes bleiben');
  ok(d1.data.plan_items.filter((i) => i.plan_id !== PLAN).every((i) => !i.qr_code), 'Andere Pläne: keine Codes erstellt');
  ok(pdf.pages === Math.ceil(mine.length / 8), `Etiketten für alle: ${pdf.pages} Seiten (8 pro Seite)`);
  ok(mine.every((i) => pdf.text.includes(fmt(i.qr_code))), 'Etiketten für alle: jeder Code im PDF');
  ok(pdf.text.includes('INSEKTENMONITOR') && pdf.text.includes('IM001'), 'Etiketten: eigener Artikel als Überschrift');
  ok(!(await seen(panel(p).locator('text=Fallen ohne QR-Code erhalten dabei einen.'), 1500)), 'Danach kein Hinweis mehr');
  await shot(p, 'qr-uebersicht');

  // ---------- Scan angemeldet (mit Monitoring) ----------
  await scan(p, '/f/' + C3);
  ok(await seen(p.locator('.canvas svg image')) && p.url().includes('#/m/monitoring/' + PLAN), 'Scan: Plan der Falle öffnet');
  ok(await seen(panel(p).getByRole('heading', { name: 'Köderbox mittel (KBM001)' })), 'Scan: Falle ist ausgewählt, Angaben daneben');
  ok((await p.locator('#trap-qr').innerText()) === fmt(C3), 'Scan: Code der Falle');
  ok(!p.url().includes('item='), 'Scan: Adresse wieder ohne ?item');
  const vb = (await p.locator('.canvas svg').getAttribute('viewBox')).split(' ').map(Number);
  ok(vb[2] < 1200 * 0.6 && vb[0] < k.x && k.x < vb[0] + vb[2], 'Scan: an die Falle herangezoomt');
  await scan(p, '/f/' + fmt(C3).toLowerCase());
  ok(await seen(panel(p).getByRole('heading', { name: 'Köderbox mittel (KBM001)' })), 'Scan: Code mit Strich und klein geschrieben');
  await scan(p, '/f/' + C1);
  ok(await seen(landing(p).getByRole('heading', { name: 'QR-Code nicht gültig' })), 'Alter Code (ersetzt): «QR-Code nicht gültig»');
  await landing(p).getByRole('button', { name: 'Zurück zu Trick2' }).click();
  ok(await seen(p.locator('.tiles')), 'Zurück zu Trick2: Startseite');

  // Kontrollpunkt, Schlüssel, Messstelle öffnen weiterhin
  const CP = d1.data.checkpoint_codes[0].code, KEYID = d1.data.key_items[0].id, METER = d1.data.meters[0].id;
  await scan(p, '/k/' + CP); await p.waitForURL(/#\/m\/rundgaenge/, { timeout: 8000 }).catch(() => {});
  ok(p.url().includes('#/m/rundgaenge'), 'Kontrollpunkt (#/k/): öffnet Rundgänge');
  // Rundgänge verarbeitet den Code (Adresse danach ohne ?code)
  await p.waitForURL((u) => !String(u).includes('code='), { timeout: 8000 }).catch(() => {}); await p.waitForTimeout(800);
  await scan(p, '/k/ABCDEFGHJK');
  ok(await toast(p, 'Unbekannter Code') && p.url().includes('#/m/rundgaenge'), 'Unbekannter Kontrollpunkt mit Zugriff: Meldung in den Rundgängen (wie bisher)');
  await p.waitForURL((u) => !String(u).includes('code='), { timeout: 8000 }).catch(() => {}); await p.waitForTimeout(800);
  await scan(p, '/s/' + KEYID); await p.waitForURL(/#\/m\/schluessel/, { timeout: 8000 }).catch(() => {});
  ok(p.url().includes('#/m/schluessel'), 'Schlüssel (#/s/): öffnet Schlüssel ' + p.url().split('#')[1]);
  await scan(p, '/z/' + METER); await p.waitForURL(/#\/m\/zaehler/, { timeout: 8000 }).catch(() => {});
  ok(p.url().includes('#/m/zaehler'), 'Messstelle (#/z/): öffnet Zählerstände');

  // ---------- Einstellungen: Weiterleitung ----------
  await p.goto(URL + '#/einstellungen'); await p.waitForSelector('#s-qr');
  const card = p.getByRole('region', { name: 'QR-Codes' });
  ok(await seen(card.getByRole('heading', { name: 'QR-Codes' })), 'Einstellungen: Abschnitt «QR-Codes»');
  ok((await p.locator('#s-qr').getAttribute('placeholder')) === 'https://muster-sb.example', 'Leeres Feld zeigt die Website');
  ok(await seen(card.locator('text=Leer = Ihre Website (https://muster-sb.example).')), 'Hinweis: leer = Website');
  await p.locator('#s-qr').fill('javascript:alert(1)');
  ok(await seen(card.locator('text=Bitte eine gültige Adresse angeben')), 'Ungültige Adresse: Hinweis sofort');
  await p.getByRole('button', { name: 'Einstellungen speichern' }).click();
  ok(await seen(p.locator('.err', { hasText: 'Weiterleitung für QR-Codes: Bitte eine gültige Adresse angeben' })), 'Ungültige Adresse: nicht gespeichert');
  ok(!(await db(p)).data.company_settings[0].qr_url, 'Ungültige Adresse: nichts gespeichert');
  await p.locator('#s-qr').fill('www.muster-sb.example/qr');
  ok(await seen(card.locator('text=Wer keinen Zugriff hat, landet auf https://www.muster-sb.example/qr.')), 'Adresse ohne https://: Hinweis mit https://');
  await shot(p, 'qr-einstellungen');
  await p.getByRole('button', { name: 'Einstellungen speichern' }).click();
  ok(await toast(p, 'Einstellungen gespeichert.'), 'Weiterleitung gespeichert');
  ok((await db(p)).data.company_settings[0].qr_url === 'https://www.muster-sb.example/qr', 'Gespeichert mit https://');
  const TARGET = 'https://www.muster-sb.example/qr';

  // ---------- Mängel: neuer QR-Code für das Plakat ----------
  const TOK = (await db(p)).data.defect_points.find((x) => x.name === 'Logistikzentrum – Garderoben und WC').token;
  await p.goto(URL + '#/m/maengel'); await p.waitForSelector('table[aria-label="Meldungen"]');
  await p.getByRole('tab', { name: 'QR-Codes', exact: true }).click();
  await p.getByRole('button', { name: 'Logistikzentrum – Garderoben und WC bearbeiten' }).click();
  const pd = p.getByRole('dialog', { name: 'QR-Code bearbeiten' });
  ok(await seen(pd.locator('text=QR-Code auf dem Plakat')), 'Mängel: Abschnitt «QR-Code auf dem Plakat»');
  await shot(p, 'qr-maengel-neu');
  await pd.getByRole('button', { name: 'Neuen QR-Code erzeugen' }).click(); await confirmWith(p, 'Neuen QR-Code erzeugen');
  ok(await toast(p, 'Neuer QR-Code erzeugt. Bitte das neue Plakat drucken und das alte ersetzen.'), 'Mängel: neuer QR-Code erzeugt');
  const TOK2 = (await db(p)).data.defect_points.find((x) => x.name === 'Logistikzentrum – Garderoben und WC').token;
  ok(/^[a-z2-9]{16}$/.test(TOK2) && TOK2 !== TOK, 'Mängel: neuer Schlüssel mit 16 Zeichen');
  ok((await p.locator('ul.qrlist > li', { hasText: 'Logistikzentrum' }).getByRole('link', { name: 'Testen' }).getAttribute('href')).endsWith('#/melden/' + TOK2), 'Mängel: «Testen» mit neuem Link');

  // ---------- Nur lesen (Daniel): Etikett ja, ändern nein ----------
  await logout(p); await loginMail(p, 'daniel.steiner@muster-sb.ch');
  await openPlan(p);
  await lbl(p, 'Köderbox mittel (KBM001)').click();
  ok((await p.locator('#trap-qr').innerText()) === fmt(C3), 'Nur lesen: Code sichtbar');
  ok(await qr(p).getByRole('button', { name: 'Etikett (PDF)' }).count() === 1 && await qr(p).getByRole('button', { name: 'Neuer Code' }).count() === 0 && await qr(p).getByRole('button', { name: 'QR-Code löschen' }).count() === 0,
    'Nur lesen: Etikett ja, kein «Neuer Code», kein «Löschen»');
  await scan(p, '/f/' + G);
  ok(await seen(panel(p).getByRole('heading', { name: 'Köderbox gross (KBG001)' })), 'Nur lesen: Scan öffnet die Falle');

  // ---------- Angemeldet ohne Monitoring (Lernende): Seite der Firma, dann Website ----------
  await logout(p); await login(p, 'Lernende', false);
  await scan(p, '/f/' + C3);
  ok(await seen(landing(p).getByRole('heading', { name: CO })), 'Ohne Monitoring: Seite der Firma');
  ok(await seen(landing(p).locator('text=Ihr Konto hat keinen Zugriff auf diesen QR-Code.')), 'Ohne Monitoring: «kein Zugriff»');
  ok(await landing(p).locator('.canvas, .epanel').count() === 0 && !(await p.content()).includes('KBM001'), 'Ohne Monitoring: keine Angaben zur Falle');
  ok(await seen(landing(p).locator('text=Sekunden zur Website von ' + CO)), 'Ohne Monitoring: Weiterleitung läuft');
  await landing(p).getByRole('button', { name: 'Zurück zu Trick2' }).click();
  ok(await seen(p.locator('.tiles')), 'Zurück zu Trick2 hält die Weiterleitung an');
  await p.waitForTimeout(4500);
  ok(p.url().startsWith(URL), 'Angehalten: bleibt in Trick2');
  await scan(p, '/k/' + CP);
  ok(await seen(landing(p).locator('text=Ihr Konto hat keinen Zugriff auf diesen QR-Code.')), 'Kontrollpunkt ohne Rundgänge: «kein Zugriff»');
  await p.waitForURL(TARGET, { timeout: 9000 }).catch(() => {});
  ok(p.url() === TARGET, 'Ohne Zugriff: nach 4 s auf der Website der Firma');

  // ---------- Nicht angemeldet ----------
  await p.goto(URL); await p.waitForSelector('.tiles'); await logout(p);
  // Gerät mit früherer Anmeldung: keine automatische Weiterleitung, zuerst «Anmelden»
  ok(await p.evaluate((k) => localStorage.getItem(k), KNOWN) === '1', 'Gerät merkt sich die frühere Anmeldung');
  await scan(p, '/f/' + C3);
  ok(await seen(landing(p).getByRole('heading', { name: CO })), 'Nicht angemeldet: Seite der Firma');
  ok(await seen(landing(p).locator(`text=Die Angaben zu diesem QR-Code sehen nur Mitarbeitende von ${CO} mit Berechtigung.`)), 'Nicht angemeldet: Hinweis');
  ok((await landing(p).getByRole('link', { name: 'Zur Website von ' + CO }).getAttribute('href')) === TARGET, 'Knopf «Zur Website» mit der Adresse aus den Einstellungen');
  ok(await landing(p).getByRole('button', { name: 'Mitarbeitende: anmelden' }).evaluate((e) => e.classList.contains('pri')), 'Bekanntes Gerät: «Anmelden» hervorgehoben');
  await p.waitForTimeout(5000);
  ok(p.url().startsWith(URL) && await landing(p).count() === 1, 'Bekanntes Gerät: keine automatische Weiterleitung');
  ok(!(await p.content()).includes('KBM001'), 'Nicht angemeldet: keine Angaben zur Falle');
  await shot(p, 'qr-landing-bekannt');
  await landing(p).getByRole('button', { name: 'Mitarbeitende: anmelden' }).click();
  ok(await seen(p.locator('text=Demo-Zugänge')), 'Anmelden: Anmeldeseite');
  await p.getByRole('button', { name: /^Techniker/ }).click();
  ok(await seen(panel(p).getByRole('heading', { name: 'Köderbox mittel (KBM001)' }), 12000), 'Nach der Anmeldung: Falle öffnet sich');
  await logout(p);

  // Gerät ohne frühere Anmeldung: Weiterleitung nach 4 Sekunden
  await p.evaluate((k) => localStorage.removeItem(k), KNOWN);
  await scan(p, '/f/' + C3);
  ok(await seen(landing(p).locator('p[aria-live]', { hasText: `Sekunden zur Website von ${CO} weitergeleitet.` })), 'Neues Gerät: «Sie werden in 4 Sekunden … weitergeleitet»');
  ok(!(await landing(p).getByRole('button', { name: 'Mitarbeitende: anmelden' }).evaluate((e) => e.classList.contains('pri'))), 'Neues Gerät: «Zur Website» hervorgehoben');
  await p.waitForURL(TARGET, { timeout: 9000 }).catch(() => {});
  ok(p.url() === TARGET, 'Neues Gerät: weitergeleitet auf die Website der Firma');
  await p.goto(URL); await p.evaluate((k) => localStorage.removeItem(k), KNOWN);
  for (const [kind, id, what] of [['s', KEYID, 'Schlüssel'], ['z', METER, 'Messstelle'], ['k', CP, 'Kontrollpunkt']]) {
    await scan(p, `/${kind}/${id}`);
    ok(await seen(landing(p).getByRole('heading', { name: CO })) && await landing(p).getByRole('button', { name: 'Mitarbeitende: anmelden' }).count() === 1, `${what}: Seite der Firma`);
    await landing(p).getByRole('button', { name: 'Mitarbeitende: anmelden' }).click(); await seen(p.locator('text=Demo-Zugänge'));
  }
  ok(p.url().startsWith(URL), '«Anmelden» hält die Weiterleitung an');

  // Ungültige Codes
  for (const [h, what] of [['/f/ABCDEFGHJK', 'Unbekannter Code'], ['/f/xyz', 'Falsches Format'], ['/s/keine-id', 'Falsche Kennung'], ['/f/' + C1, 'Ersetzter Code']]) {
    await scan(p, h);
    ok(await seen(landing(p).getByRole('heading', { name: 'QR-Code nicht gültig' })), `${what}: «QR-Code nicht gültig»`);
  }
  await shot(p, 'qr-ungueltig');

  // Mängel: altes Plakat gilt nicht mehr, neues schon
  await scan(p, '/melden/' + TOK);
  ok(await seen(p.getByRole('heading', { name: 'QR-Code nicht aktiv' })), 'Mängel: altes Plakat «nicht aktiv»');
  await scan(p, '/melden/' + TOK2);
  ok(await seen(p.getByRole('heading', { name: 'Mangel melden' })), 'Mängel: neues Plakat öffnet das Formular');

  // Ohne eigene Adresse und ohne Website: keine Weiterleitung
  await p.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); s.data.company_settings[0].qr_url = null; s.data.company_settings[0].website = null; localStorage.setItem(k, JSON.stringify(s)); }, KEY);
  await scan(p, '/f/' + C3);
  ok(await seen(landing(p).locator(`text=Die Angaben zu diesem QR-Code sehen nur Mitarbeitende von ${CO} mit Berechtigung.`)), 'Ohne Website: nur Name der Firma');
  ok(await landing(p).getByRole('link', { name: /Zur Website/ }).count() === 0, 'Ohne Website: kein Knopf «Zur Website»');
  await p.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); s.data.company_settings[0].qr_url = 'https://www.muster-sb.example/qr'; localStorage.setItem(k, JSON.stringify(s)); }, KEY);

  // ---------- Handy ----------
  const phone = await b.newContext({ ...devices['iPhone 13'] });
  await phone.route('**/vectortiles*.geo.admin.ch/**', (r) => r.abort()); await phone.route('https://www.muster-sb.example/**', site);
  const h = await phone.newPage(); watch(h);
  await h.goto(URL); await h.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(await db(p))]);
  await scan(h, '/f/' + C3);
  ok(await seen(landing(h).getByRole('heading', { name: CO })), 'Handy: Seite der Firma');
  await h.waitForTimeout(600); await shot(h, 'qr-landing-handy');
  ok(!(await overflow(h)), 'Handy: Seite ohne seitliches Scrollen');
  const bw = await landing(h).getByRole('link', { name: 'Zur Website von ' + CO }).boundingBox();
  ok(bw && bw.height >= 40 && bw.width > 300, 'Handy: Knöpfe gross und über die ganze Breite');
  await landing(h).getByRole('button', { name: 'Mitarbeitende: anmelden' }).click();
  await h.getByRole('button', { name: /^Firmen-Admin/ }).click();
  ok(await seen(h.locator('.epanel h2', { hasText: 'Köderbox mittel (KBM001)' }), 12000), 'Handy: nach der Anmeldung öffnet die Falle');
  await h.waitForTimeout(900);
  const top = await h.locator('.epanel').evaluate((e) => e.getBoundingClientRect().top);
  ok(top < 300, 'Handy: zu den Angaben der Falle geblättert');
  ok(!(await overflow(h)), 'Handy: Plan ohne seitliches Scrollen');
  await shot(h, 'qr-falle-handy');

  await b.close(); srv.close();
  console.log(errors.length ? '\n' + errors.join('\n') : '\nAlles ok');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
