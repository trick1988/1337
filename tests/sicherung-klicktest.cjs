// Klicktest: Sicherung von Datenbank und Dateien (0029_sicherung.sql, Edge Function trick2-sicherung) in der Demo.
// Superadmin: Seite «Sicherung» mit Stand, Verlauf (jede Nacht), «Jetzt sichern» (läuft im Hintergrund), Datenbank-Stand
// herunterladen (gepackt, alle Tabellen, ohne Passwörter, im Protokoll), «Alles herunterladen» (ZIP mit LIESMICH.txt, Datenbank-Stand
// und allen Dateien mit ihren Ordnern, im Protokoll), gelöschte Datei zurücklegen. Firma löscht eine
// gestaltete Vorlage: ihre Bilder liegen danach in der Sicherung. Firmen sehen die Seite nicht. Hinweis bei Fehler, Handy-Breite.
// Start: npm run build:demo && node tests/sicherung-klicktest.cjs   (Screenshots: SHOTS=<ordner>)
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), zlib = require('zlib');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4976);
const URL = 'http://localhost:4976/index.html';
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
const KEY = 'trick2-demo-v31';
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const watch = (p) => { p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const toast = (p, want) => seen(p.locator('.toast.on', { hasText: want }));
const db = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const text = async (loc) => (await loc.innerText()).replace(/\s+/g, ' ').trim();
const go = async (p, hash, sel) => { await p.goto(URL + '#' + hash); if (sel) await p.waitForSelector(sel); else await p.waitForTimeout(600); };
const confirmOk = (p) => p.getByRole('dialog', { name: 'Bitte bestätigen' }).locator('.btn.danger').click();
/** ZIP lesen (Trick2 speichert ohne Kompression): Name → Bytes, in der Reihenfolge der Datei */
function unzipLocal(buf) {
  const out = new Map();
  let o = 0;
  while (o + 30 <= buf.length && buf.readUInt32LE(o) === 0x04034b50) {
    const size = buf.readUInt32LE(o + 18), n = buf.readUInt16LE(o + 26), x = buf.readUInt16LE(o + 28);
    out.set(buf.subarray(o + 30, o + 30 + n).toString('utf8'), buf.subarray(o + 30 + n + x, o + 30 + n + x + size));
    o += 30 + n + x + size;
  }
  return out;
}
/** Inhalt einer data:-Adresse der Demo als Bytes */
const dataBytes = (u) => { const i = u.indexOf(','), head = u.slice(0, i), body = u.slice(i + 1); return head.includes(';base64') ? Buffer.from(body, 'base64') : Buffer.from(decodeURIComponent(body), 'utf8'); };
const tplRow = (p, name) => p.locator('.tpls .move', { has: p.locator('b', { hasText: new RegExp('^' + name.replace(/[()]/g, '\\$&') + '$') }) });
async function login(p, who) {
  await p.goto(URL); await p.evaluate(() => localStorage.clear()); await p.reload();
  await p.getByRole('button', { name: new RegExp('^' + who) }).click(); await p.waitForSelector('.tiles, .kpi');
}
/** Abmelden und als andere Person anmelden, die Demodaten bleiben */
async function switchTo(p, who) {
  await p.evaluate((k) => { const d = JSON.parse(localStorage.getItem(k)); d.session = null; localStorage.setItem(k, JSON.stringify(d)); }, KEY);
  await p.goto(URL); await p.reload();
  await p.getByRole('button', { name: new RegExp('^' + who) }).click(); await p.waitForSelector('.tiles, .kpi');
}

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1360, height: 900 }, reducedMotion: 'reduce', locale: 'de-CH', acceptDownloads: true });
  const p = await ctx.newPage(); watch(p);

  // ---------- Superadmin: Seite «Sicherung» ----------
  await login(p, 'Superadmin');
  const nav = p.getByRole('link', { name: 'Sicherung' }).first();
  ok(await nav.isVisible(), 'Navigation: «Sicherung» beim Superadmin');
  ok(!(await seen(p.locator('.bkalert'), 1500)), 'Übersicht: kein Hinweis, die Sicherung ist in Ordnung');
  await nav.click(); await p.waitForSelector('.bkstat');
  ok(p.url().endsWith('#/superadmin/sicherung'), 'Seite «Sicherung» geöffnet');
  ok(await text(p.locator('.bkstat h2')) === 'Letzte Sicherung erfolgreich', 'Stand: letzte Sicherung erfolgreich');
  ok(/Tabellen · .*Einträge · .*Dateien/.test(await text(p.locator('.bkstat'))), 'Stand nennt Tabellen, Einträge und Dateien');
  const runsT = p.locator('.bktbl').first(), goneT = p.locator('.bktbl').nth(1);
  const rows0 = await runsT.locator('tbody tr').count();
  ok(rows0 >= 14 && rows0 <= 15, `Verlauf: jede Nacht eine Sicherung (${rows0})`);
  ok(await runsT.locator('.pill', { hasText: 'Erfolgreich' }).count() === rows0 && (await text(runsT.locator('tbody tr').first())).includes('automatisch'), 'Alle Läufe automatisch und erfolgreich');
  ok(await runsT.getByRole('button', { name: 'Herunterladen' }).count() === rows0, 'Jeder Lauf mit Datenbank-Stand zum Herunterladen');
  ok(await seen(goneT.locator('tr', { hasText: 'foto-koederstation-7.svg' })), 'Gelöschte Dateien: Beispielfoto liegt in der Sicherung');
  ok((await text(goneT)).includes('Muster Schädlingsbekämpfung AG') && (await text(goneT)).includes('in der Sicherung bis'), 'Firma und Aufbewahrung der gelöschten Datei');
  ok((await text(p.locator('.kpi', { hasText: 'Gelöschte Dateien' }))).endsWith('1'), 'Kennzahl: 1 gelöschte Datei');
  await p.screenshot({ path: S + 'sicherung.png', fullPage: true });

  // ---------- Jetzt sichern ----------
  await p.getByRole('button', { name: /Jetzt sichern/ }).click();
  ok(await toast(p, 'Sicherung gestartet'), 'Sicherung gestartet');
  const first = runsT.locator('tbody tr').first();
  ok(await seen(first.filter({ hasText: 'manuell von Trick2 Inhaber' }), 3000), 'Neuer Lauf oben: manuell von Trick2 Inhaber');
  ok(await seen(first.locator('.pill', { hasText: 'Läuft' }), 1200) || await seen(first.locator('.pill', { hasText: 'Erfolgreich' }), 100), 'Lauf erscheint sofort im Verlauf');
  ok(await seen(first.locator('.pill', { hasText: 'Erfolgreich' }), 8000), 'Lauf endet erfolgreich (die Seite aktualisiert sich selbst)');
  ok(await runsT.locator('tbody tr').count() === rows0 + 1, 'Verlauf um einen Lauf länger');
  ok(await p.getByRole('button', { name: /Jetzt sichern/ }).isEnabled(), 'Danach lässt sich wieder sichern');

  // ---------- Datenbank-Stand herunterladen ----------
  const [dl] = await Promise.all([p.waitForEvent('download'), first.getByRole('button', { name: 'Herunterladen' }).click()]);
  const raw = fs.readFileSync(await dl.path());
  ok(/^trick2-sicherung-\d{4}-\d{2}-\d{2}_\d{4}\.json\.gz$/.test(dl.suggestedFilename()), `Dateiname des Datenbank-Stands (${dl.suggestedFilename()})`);
  const doc = JSON.parse(zlib.gunzipSync(raw).toString('utf8'));
  ok(doc.format === 'trick2-sicherung-1' && doc.tables.customers.n === doc.tables.customers.rows.length && doc.tables.customers.n >= 8, 'Gepackter Datenbank-Stand: Tabellen mit Anzahl und allen Zeilen (z. B. Kunden)');
  ok(['invoices', 'doc_templates', 'plans', 'profiles', 'companies'].every((t) => doc.tables[t]), 'Rechnungen, Vorlagen, Pläne, Personen und Firmen dabei');
  ok(!JSON.stringify(doc).includes('"password"'), 'Ohne Passwörter');
  await go(p, '/superadmin/protokoll');
  ok(await seen(p.getByText(/Datenbank-Stand heruntergeladen/)), 'Herunterladen steht im Protokoll');

  // ---------- Alles herunterladen: eine ZIP mit Datenbank-Stand und allen Dateien ----------
  await go(p, '/superadmin/sicherung', '.bkstat');
  const allCard = p.locator('#bk-alles');
  const allText = await text(allCard);
  ok(allText.includes('Kopie auf Ihrem Computer') && allText.includes('Stand der letzten Sicherung') && allText.includes('nicht per E-Mail versenden'), 'Karte «Kopie auf Ihrem Computer» mit Stand und Hinweis');
  await allCard.scrollIntoViewIfNeeded();
  await p.screenshot({ path: S + 'sicherung-alles.png' });
  const [dz] = await Promise.all([p.waitForEvent('download', { timeout: 60000 }), allCard.getByRole('button', { name: 'Alles herunterladen' }).click()]);
  ok(/^trick2-alles-\d{4}-\d{2}-\d{2}_\d{4}\.zip$/.test(dz.suggestedFilename()), `Dateiname der ZIP (${dz.suggestedFilename()})`);
  const zf = unzipLocal(fs.readFileSync(await dz.path()));
  const names = [...zf.keys()];
  ok(names[0] === 'LIESMICH.txt' && /^datenbank\/trick2-sicherung-\d{4}-\d{2}-\d{2}_\d{4}\.json\.gz$/.test(names[1] ?? ''), 'ZIP: zuerst LIESMICH.txt, dann der Datenbank-Stand');
  const zdoc = JSON.parse(zlib.gunzipSync(zf.get(names[1])).toString('utf8'));
  ok(zdoc.format === 'trick2-sicherung-1' && zdoc.tables.customers.n >= 8 && zdoc.tables.plans && !JSON.stringify(zdoc).includes('"password"'), 'Datenbank-Stand in der ZIP: alle Tabellen, ohne Passwörter');
  const dd = await db(p);
  const stored = Object.keys(dd.files).sort();
  const zipped = names.filter((n) => n.startsWith('dateien/')).map((n) => n.slice('dateien/'.length)).sort();
  ok(stored.length >= 3 && JSON.stringify(zipped) === JSON.stringify(stored), `Alle ${stored.length} Dateien in der ZIP, mit ihren Ordnern (${zipped.length})`);
  ok(stored.every((k) => Buffer.compare(dataBytes(dd.files[k]), zf.get('dateien/' + k)) === 0), 'Jede Datei in der ZIP ist unverändert');
  const lies = zf.get('LIESMICH.txt').toString('utf8');
  ok(lies.includes('Stand der Sicherung:') && lies.includes(`${stored.length} Dateien`) && lies.includes('c1: Muster Schädlingsbekämpfung AG'), 'LIESMICH: Stand, Anzahl Dateien, Ordner der Firmen mit Namen');
  ok(await toast(p, 'ZIP-Datei mit Datenbank-Stand und'), 'Meldung nach dem Herunterladen');
  ok(await seen(allCard.getByRole('button', { name: 'Alles herunterladen' })), 'Knopf danach wieder bereit');
  const rdy = p.locator('#bk-ready');
  ok(await seen(rdy) && /ZIP-Datei bereit.*trick2-alles-.*\.zip.*Downloads/.test(await text(rdy)), 'Feld «ZIP-Datei bereit» mit Dateiname und Ort («Downloads»)');
  const [dz2] = await Promise.all([p.waitForEvent('download'), rdy.getByRole('link', { name: 'Nochmals speichern' }).click()]);
  ok(dz2.suggestedFilename() === dz.suggestedFilename() && fs.readFileSync(await dz2.path()).length === fs.readFileSync(await dz.path()).length, '«Nochmals speichern» speichert dieselbe ZIP-Datei');
  const wo = await text(p.locator('#bk-wo'));
  ok(['Supabase (Pro-Abo)', 'Trick2-Sicherung', 'Ihr Computer', 'nicht auf Ihrem Computer', 'Downloads'].every((w) => wo.includes(w)), 'Erklärung «Wo Ihre Daten gesichert sind»: Supabase, Trick2-Sicherung, Computer');
  await rdy.scrollIntoViewIfNeeded();
  await p.screenshot({ path: S + 'sicherung-bereit.png' });

  // iPhone: kein Download-Link, sondern «Speichern» über Teilen («In Dateien sichern»)
  {
    const mctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce', locale: 'de-CH', acceptDownloads: true });
    await mctx.addInitScript(() => {
      window.__shared = [];
      navigator.canShare = (d) => !!(d && d.files && d.files.length);
      navigator.share = async (d) => { window.__shared.push(...d.files.map((f) => ({ name: f.name, type: f.type, size: f.size }))); };
    });
    const m = await mctx.newPage(); watch(m);
    let auto = 0; m.on('download', () => auto++);
    await m.goto(URL); await m.evaluate((x) => localStorage.setItem(x.k, x.v), { k: KEY, v: JSON.stringify(await db(p)) }); await m.goto(URL + '#/superadmin/sicherung'); await m.reload(); await m.waitForSelector('.bkstat');
    await m.locator('#bk-alles').getByRole('button', { name: 'Alles herunterladen' }).click();
    const mr = m.locator('#bk-ready');
    ok(await seen(mr, 30000) && (await text(mr)).includes('In Dateien sichern'), 'iPhone: Feld nennt «In Dateien sichern»');
    await m.waitForTimeout(400);
    ok(auto === 0, 'iPhone: kein automatischer Download');
    await mr.getByRole('button', { name: 'Speichern' }).click();
    await m.waitForTimeout(300);
    const sh = await m.evaluate(() => window.__shared);
    ok(sh.length === 1 && /^trick2-alles-.*\.zip$/.test(sh[0].name) && sh[0].type === 'application/zip' && sh[0].size > 1000, '«Speichern» übergibt die ZIP-Datei an «Teilen» (' + JSON.stringify(sh) + ')');
    ok(await mr.getByRole('link', { name: 'Herunterladen' }).count() === 1, 'iPhone: zusätzlich «Herunterladen»');
    const mover = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    ok(mover <= 1, `iPhone: kein seitliches Scrollen (${mover})`);
    await mr.scrollIntoViewIfNeeded();
    await m.screenshot({ path: S + 'sicherung-iphone.png' });
    await mctx.close();
  }
  await go(p, '/superadmin/protokoll');
  ok(await seen(p.getByText(/Alles heruntergeladen: trick2-sicherung-.* und \d+ Dateien/)), '«Alles heruntergeladen» steht im Protokoll');

  // ---------- Gelöschte Datei zurücklegen ----------
  await go(p, '/superadmin/sicherung', '.bkstat');
  await goneT.locator('tr', { hasText: 'foto-koederstation-7.svg' }).getByRole('button', { name: 'Zurücklegen' }).click();
  ok((await text(p.getByRole('dialog', { name: 'Bitte bestätigen' }))).includes('überschrieben') || (await text(p.getByRole('dialog', { name: 'Bitte bestätigen' }))).includes('unverändert'), 'Rückfrage vor dem Zurücklegen');
  await confirmOk(p);
  ok(await toast(p, 'wieder an ihrem Ort'), 'Datei zurückgelegt');
  let d = await db(p);
  ok(Object.keys(d.files).some((k) => k.endsWith('foto-koederstation-7.svg')), 'Datei liegt wieder im Speicher');
  ok(await seen(p.getByText(/Keine gelöschten oder ersetzten Dateien/)), 'Liste der gelöschten Dateien ist leer');

  // ---------- Firma löscht eine gestaltete Vorlage: Bilder landen in der Sicherung ----------
  await switchTo(p, 'Firmen-Admin');
  ok(await p.getByRole('link', { name: 'Sicherung' }).count() === 0, 'Firmen-Admin: keine Seite «Sicherung» im Menü');
  await go(p, '/m/buchhaltung/vorlagen?art=offerte', '.tpls');
  await tplRow(p, 'Wespen und Hornissen (gestaltet)').getByRole('button', { name: /löschen/ }).click();
  await confirmOk(p);
  ok(await toast(p, 'Vorlage gelöscht'), 'Firma löscht die gestaltete Vorlage');
  await p.waitForTimeout(300);
  d = await db(p);
  ok(!d.files[Object.keys(d.files).find((k) => k.endsWith('demo-vorlage-dach.svg')) ?? 'x'], 'Bilder der Vorlage sind im Speicher der Firma weg');
  await go(p, '/superadmin/sicherung');
  ok(!p.url().includes('sicherung'), 'Firmen-Admin: Seite «Sicherung» nicht erreichbar');
  ok(!(await db(p)).audit.some((a) => a.by_owner === false && /Sicherung|zurückgelegt|heruntergeladen/.test(a.action)), 'Einträge der Sicherung nur für Trick2 im Protokoll');
  await switchTo(p, 'Superadmin');
  await go(p, '/superadmin/sicherung', '.bkstat');
  ok(await seen(goneT.locator('tr', { hasText: 'demo-vorlage-dach.svg' })) && await goneT.locator('tr', { hasText: 'demo-vorlage-storen.svg' }).count() === 1, 'Beide Bilder der gelöschten Vorlage liegen in der Sicherung');
  await goneT.locator('tr', { hasText: 'demo-vorlage-dach.svg' }).getByRole('button', { name: 'Zurücklegen' }).click();
  await confirmOk(p);
  ok(await toast(p, 'wieder an ihrem Ort'), 'Bild der Vorlage zurückgelegt');
  ok(Object.keys((await db(p)).files).some((k) => k.endsWith('demo-vorlage-dach.svg')), 'Bild liegt wieder im Speicher');

  // ---------- Hinweis, wenn die Sicherung fehlschlägt ----------
  await p.evaluate((k) => { const x = JSON.parse(localStorage.getItem(k)); x.bk.runs[0].ok = false; x.bk.runs[0].error = 'Datenbank-Stand speichern: Speicher voll'; localStorage.setItem(k, JSON.stringify(x)); }, KEY);
  await go(p, '/superadmin', '.kpi'); await p.reload(); await p.waitForSelector('.kpi');
  ok(await seen(p.locator('.bkalert', { hasText: 'fehlgeschlagen' })), 'Übersicht: Hinweis «Die letzte Sicherung ist fehlgeschlagen»');
  await p.locator('.bkalert a').click(); await p.waitForSelector('.bkstat');
  ok(await text(p.locator('.bkstat h2')) === 'Letzte Sicherung fehlgeschlagen' && (await text(p.locator('.bkstat'))).includes('Speicher voll'), 'Stand: Fehler mit Grund und letzter erfolgreicher Sicherung');
  ok((await text(p.locator('.bkstat'))).includes('Letzte erfolgreiche Sicherung'), 'Letzte erfolgreiche Sicherung bleibt sichtbar');
  ok(await runsT.locator('tbody tr').first().locator('.pill', { hasText: 'Fehler' }).count() === 1, 'Verlauf: Lauf mit Fehler markiert');

  // ---------- Handy-Breite ----------
  await p.setViewportSize({ width: 390, height: 844 });
  await go(p, '/superadmin/sicherung', '.bkstat');
  const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok(over <= 1, `Handy: kein seitliches Scrollen (${over})`);
  await p.screenshot({ path: S + 'sicherung-handy.png', fullPage: true });

  console.log(errors.length ? '\nFEHLER:\n' + errors.join('\n') : '\nAlle Klicks ok');
  await b.close(); srv.close();
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
