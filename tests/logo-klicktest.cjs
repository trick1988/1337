// Klicktest Firmenlogo: in den Einstellungen hochladen, auf Rechnung, Offerte und Rapport, ersetzen, entfernen (Demo-Build)
// Start: npm run build:demo && node tests/logo-klicktest.cjs   (Bildschirmfotos und PDFs: SHOTS=<ordner>)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(4991);
const URL = 'http://localhost:4991/index.html';
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
const PNG = path.join(__dirname, 'fixtures', 'logo.png'), SVG = path.join(__dirname, 'fixtures', 'logo.svg');
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const watch = (p) => { p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const toast = async (p, want) => { await p.locator('.toast.on', { hasText: want }).waitFor({ timeout: 8000 }).catch(() => undefined); return p.locator('.toast').innerText(); };
const zlib = require('zlib');
/** Textzeilen des PDFs mit Position in mm von oben (aus «x y Td (Text) Tj») */
const texts = (buf) => {
  const out = [];
  for (const m of buf.toString('latin1').matchAll(/stream\r?\n([\s\S]*?)endstream/g)) {
    let t; try { t = zlib.inflateSync(Buffer.from(m[1], 'latin1'), { finishFlush: zlib.constants.Z_SYNC_FLUSH }).toString('latin1'); } catch { continue; }
    for (const x of t.matchAll(/([\d.]+) ([\d.]+) Td\s*\(((?:[^()\\]|\\.)*)\) Tj/g)) out.push({ x: x[1] * 25.4 / 72, y: (841.89 - x[2]) * 25.4 / 72, s: x[3] });
  }
  return out;
};
/** Unterkante des Logos in mm von oben (aus «w 0 0 h x y cm /I.. Do») */
const logoBottom = (buf) => { for (const m of buf.toString('latin1').matchAll(/stream\r?\n([\s\S]*?)endstream/g)) { let t; try { t = zlib.inflateSync(Buffer.from(m[1], 'latin1'), { finishFlush: zlib.constants.Z_SYNC_FLUSH }).toString('latin1'); } catch { continue; } const c = t.match(/[\d.]+ 0 0 [\d.]+ [\d.-]+ ([\d.-]+) cm\s*\/I\d+ Do/); if (c) return (841.89 - c[1]) * 25.4 / 72; } return null; };
const hasImage = (buf) => !!buf && buf.toString('latin1').includes('/Subtype /Image');
const db = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('trick2-demo-v20')));
/** Demo-Daten in ein anderes Gerät übernehmen, ohne die Anmeldung */
const copyStore = (p) => p.evaluate(() => { const d = JSON.parse(localStorage.getItem('trick2-demo-v20')); d.session = null; return JSON.stringify({ 'trick2-demo-v20': JSON.stringify(d) }); });
async function login(p, label, reset = true) {
  await p.goto(URL); if (reset) { await p.evaluate(() => localStorage.clear()); await p.reload(); }
  await p.getByRole('button', { name: new RegExp('^' + label) }).click(); await p.waitForSelector('.tiles');
}
async function logout(p) {
  await p.getByRole('button', { name: 'Benutzermenü' }).click();
  await p.locator('.menu').getByRole('button', { name: 'Abmelden' }).click(); await p.waitForSelector('text=Demo-Zugänge');
}
/** PDF aus dem neuen Fenster (Headless-Chromium lädt es dort herunter) */
async function grabPdf(ctx, click) {
  const got = new Promise((res) => ctx.once('page', (pg) => { pg.once('download', async (d) => { res(fs.readFileSync(await d.path())); await pg.close().catch(() => undefined); }); }));
  await click();
  return Promise.race([got, new Promise((res) => setTimeout(() => res(null), 10000))]);
}
async function invoicePdf(p, ctx, kind) {
  const inv = (await db(p)).data.invoices.find((i) => i.kind === kind);
  await p.goto(URL + '#/m/buchhaltung/' + inv.id); await p.locator('.top h1', { hasText: inv.number }).waitFor();
  const pdf = await grabPdf(ctx, () => p.getByRole('button', { name: 'PDF', exact: true }).click());
  if (pdf) fs.writeFileSync(S + `logo-${kind}-${hasImage(pdf) ? 'mit' : 'ohne'}.pdf`, pdf);
  return pdf;
}
async function uploadLogo(p, file) {
  const fc = p.waitForEvent('filechooser');
  await p.locator('.logoset').getByRole('button', { name: /Logo/ }).click();
  await (await fc).setFiles(file);
  return toast(p, 'Logo gespeichert');
}

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', locale: 'de-CH' });
  const p = await ctx.newPage(); watch(p);

  // Ohne Logo: Rechnung ohne Bild
  await login(p, 'Firmen-Admin');
  ok(!hasImage(await invoicePdf(p, ctx, 'rechnung')), 'Ohne Logo: Rechnungs-PDF ohne Bild');

  // Einstellungen: Logo hochladen, andere Eingaben bleiben stehen
  await p.goto(URL + '#/einstellungen'); await p.waitForSelector('.settings');
  ok(await seen(p.locator('.logobox', { hasText: 'Noch kein Logo' })), 'Einstellungen: «Noch kein Logo»');
  await p.fill('#s-h', '777');
  const t1 = await uploadLogo(p, PNG);
  ok(t1.includes('Logo gespeichert') && t1.includes('Rechnungen, Offerten und Rapporten'), 'PNG-Logo gespeichert (Toast)');
  ok(await p.waitForFunction(() => { const i = document.querySelector('.logobox img'); return !!i && i.complete && i.naturalWidth > 0; }, null, { timeout: 8000 }).then(() => true, () => false), 'Vorschau zeigt das Logo');
  ok(await p.inputValue('#s-h') === '777', 'Noch nicht gespeicherte Eingaben bleiben beim Logo-Hochladen stehen');
  const transparent = await p.evaluate(async () => { const i = document.querySelector('.logobox img'); const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; const g = c.getContext('2d'); g.drawImage(i, 0, 0); return g.getImageData(2, 2, 1, 1).data[3] === 0; });
  ok(transparent, 'Transparenter Hintergrund des PNG bleibt erhalten');
  await p.screenshot({ path: S + 'logo-1-einstellungen.png' });
  await p.reload(); await p.waitForSelector('.settings');
  ok(await seen(p.locator('.logobox img')), 'Logo nach Neuladen noch da');
  ok(await p.locator('.logoset').getByRole('button', { name: 'Anderes Logo wählen' }).count() === 1 && await p.locator('.logoset').getByRole('button', { name: 'Entfernen' }).count() === 1, 'Knöpfe «Anderes Logo wählen» und «Entfernen»');

  // Rechnung und Offerte mit Logo
  const rPdf = await invoicePdf(p, ctx, 'rechnung');
  ok(hasImage(rPdf) && rPdf.length < 200000, 'Rechnungs-PDF mit Logo (' + (rPdf ? rPdf.length : 0) + ' Bytes)');
  // Absender auf Höhe der Kundenadresse: Firmenname auf der Linie des Kundennamens, Kontaktzeilen auf denselben Linien
  const rInv = (await db(p)).data.invoices.find((i) => i.kind === 'rechnung');
  const rCust = (await db(p)).data.customers.find((c) => c.id === rInv.customer_id);
  const tx = texts(rPdf), coName = tx.find((t) => t.s.startsWith('Muster Sch')), cuName = tx.find((t) => t.s === rCust.name);
  const left = tx.filter((t) => t.x < 100 && coName && t.y > coName.y + 1 && t.y < coName.y + 20), right = tx.filter((t) => t.x > 100 && cuName && t.y > cuName.y + 1 && t.y < cuName.y + 20);
  ok(!!coName && !!cuName && Math.abs(coName.y - cuName.y) < 0.2 && Math.abs(coName.y - 46) < 0.2, `Rechnung: Firmenname auf gleicher Höhe wie der Kundenname (${coName ? coName.y.toFixed(1) : '–'} / ${cuName ? cuName.y.toFixed(1) : '–'} mm)`);
  ok(left.length >= 2 && left.every((t, k) => right[k] && Math.abs(t.y - right[k].y) < 0.2), 'Rechnung: Adresszeilen links und rechts auf denselben Linien');
  const lb = logoBottom(rPdf);
  ok(lb != null && coName && coName.y - 4.6 - lb >= 5, `Rechnung: genug Abstand zwischen Logo und Firmenname (${lb != null && coName ? (coName.y - 4.6 - lb).toFixed(1) : '–'} mm)`);
  const oPdf = await invoicePdf(p, ctx, 'offerte');
  ok(hasImage(oPdf), 'Offerten-PDF mit Logo');

  // Rapport: Techniker schliesst einen Einsatz ab (gleiche Demo-Daten)
  const store = await copyStore(p);
  const m = await b.newContext({ ...devices['iPhone 13'], reducedMotion: 'reduce', locale: 'de-CH' });
  const mp = await m.newPage(); watch(mp);
  await mp.goto(URL); await mp.evaluate((s) => { const o = JSON.parse(s); for (const k in o) localStorage.setItem(k, o[k]); }, store);
  await login(mp, 'Techniker', false);
  ok(await mp.locator('a.tile[href$="einstellungen"]').count() === 0, 'Techniker: keine Einstellungen (Logo ändert nur der Admin)');
  await mp.locator('a.tile[href$="einsatzplanung"]').click(); await mp.waitForSelector('.myjobs');
  await mp.locator('.mycard').first().getByRole('button', { name: 'Erledigt' }).click(); await mp.waitForSelector('#rp-w');
  await mp.fill('#rp-w', 'Kontrolle gemacht, alles in Ordnung.');
  { const sw = mp.getByRole('radio', { name: 'Stundensatz' }); if (await sw.count()) await sw.click(); } // Abrechnung nach Aufwand (Standard ist Pauschalbetrag)
  await mp.getByRole('button', { name: 'Abschliessen und Rapport ablegen' }).click();
  await mp.waitForSelector('.modal', { state: 'detached', timeout: 15000 });
  const d = await db(mp);
  const rap = d.data.customer_documents.filter((x) => x.kind === 'rapport').sort((a, c) => c.created_at.localeCompare(a.created_at))[0];
  const rapBuf = rap && d.files[rap.file_path] ? Buffer.from(d.files[rap.file_path].split(',')[1], 'base64') : null;
  if (rapBuf) fs.writeFileSync(S + 'logo-rapport.pdf', rapBuf);
  ok(hasImage(rapBuf) && rapBuf.length < 200000, 'Rapport-PDF des Technikers mit Logo (' + (rapBuf ? rapBuf.length : 0) + ' Bytes)');
  // Rapport wie Rechnung: Firmenname und Kontakt auf Höhe der Kundenadresse, Logo mit Abstand darüber
  if (rapBuf) {
    const rj = d.data.jobs.find((j) => j.id === rap.job_id), rc = d.data.customers.find((c) => c.id === rj.customer_id);
    const rt = texts(rapBuf), rCo = rt.find((t) => t.s.startsWith('Muster Sch') && t.x < 100), rCu = rt.find((t) => t.s === rc.name && t.x > 100);
    const rl = rt.filter((t) => t.x < 100 && rCo && t.y > rCo.y + 1 && t.y < rCo.y + 12), rr = rt.filter((t) => t.x > 100 && rCu && t.y > rCu.y + 1 && t.y < rCu.y + 12);
    ok(!!rCo && !!rCu && Math.abs(rCo.y - rCu.y) < 0.2 && Math.abs(rCo.y - 46) < 0.2, `Rapport: Firmenname auf gleicher Höhe wie der Kundenname (${rCo ? rCo.y.toFixed(1) : '–'} / ${rCu ? rCu.y.toFixed(1) : '–'} mm)`);
    const k = Math.min(rl.length, rr.length);
    ok(k >= 2 && rl.slice(0, k).every((x, i) => Math.abs(x.y - rr[i].y) < 0.2), 'Rapport: Adresszeilen links und rechts auf denselben Linien');
    const rlb = logoBottom(rapBuf);
    ok(rlb != null && rCo && rCo.y - 4.6 - rlb >= 5, `Rapport: genug Abstand zwischen Logo und Firmenname (${rlb != null && rCo ? (rCo.y - 4.6 - rlb).toFixed(1) : '–'} mm)`);
    ok(rt.some((x) => x.s === 'Arbeitsrapport' && rCo && x.y > rCo.y + 10), 'Rapport: Titel «Arbeitsrapport» unter dem Briefkopf');
  }
  await m.close();

  // Logo ersetzen (SVG): altes Bild wird gelöscht
  await p.goto(URL + '#/einstellungen'); await p.waitForSelector('.logobox img');
  const before = Object.keys((await db(p)).files).filter((k) => k.includes('firmenlogo')).length;
  const t2 = await uploadLogo(p, SVG);
  ok(t2.includes('Logo gespeichert'), 'SVG-Logo ersetzt das bisherige');
  const after = (await db(p));
  const paths = Object.keys(after.files).filter((k) => k.includes('firmenlogo'));
  ok(before === 1 && paths.length === 1 && paths[0] === after.data.company_settings[0].logo_path, 'Nur das neue Logo ist gespeichert, das alte ist gelöscht');
  ok(await p.waitForFunction(() => { const i = document.querySelector('.logobox img'); return !!i && i.complete && i.naturalWidth >= 800; }, null, { timeout: 8000 }).then(() => true, () => false), 'SVG wird scharf gross gerechnet (mind. 800 Pixel breit)');

  // Kein Bild: verständliche Meldung
  const fc = p.waitForEvent('filechooser');
  await p.locator('.logoset').getByRole('button', { name: /Logo/ }).click();
  await (await fc).setFiles(path.join(__dirname, 'fixtures', 'testplan.pdf'));
  ok(await seen(p.locator('section[aria-label="Firmenlogo"] .err', { hasText: 'als Bild wählen' })), 'PDF als Logo abgelehnt: «Bitte das Logo als Bild wählen»');

  // Entfernen
  await p.locator('.logoset').getByRole('button', { name: 'Entfernen' }).click();
  ok((await toast(p, 'Logo entfernt')).includes('ohne Logo'), 'Logo entfernt');
  ok(await seen(p.locator('.logobox', { hasText: 'Noch kein Logo' })), 'Wieder «Noch kein Logo»');
  const gone = await db(p);
  ok(!Object.keys(gone.files).some((k) => k.includes('firmenlogo')) && !gone.data.company_settings[0].logo_path, 'Logo-Datei gelöscht');
  ok(!hasImage(await invoicePdf(p, ctx, 'rechnung')), 'Nach dem Entfernen: Rechnungs-PDF wieder ohne Bild');

  // Handy: Einstellungen mit Logo passen auf den Bildschirm
  await p.goto(URL + '#/einstellungen'); await p.waitForSelector('.settings');
  await uploadLogo(p, PNG);
  const store2 = await copyStore(p);
  const m2 = await b.newContext({ ...devices['iPhone 13'], reducedMotion: 'reduce', locale: 'de-CH' });
  const mp2 = await m2.newPage(); watch(mp2);
  await mp2.goto(URL); await mp2.evaluate((s) => { const o = JSON.parse(s); for (const k in o) localStorage.setItem(k, o[k]); }, store2);
  await login(mp2, 'Firmen-Admin', false);
  await mp2.goto(URL + '#/einstellungen'); await mp2.waitForSelector('.logobox img');
  ok(await mp2.evaluate(() => document.documentElement.scrollWidth <= screen.width + 1 && window.innerWidth <= screen.width + 1), 'Handy: Einstellungen mit Logo ohne seitliches Scrollen');
  await mp2.screenshot({ path: S + 'logo-2-handy.png' });
  await m2.close();

  // Logo mit viel weissem Rand: der Rand wird weggeschnitten, das Logo steht gross oben links
  await p.goto(URL + '#/einstellungen'); await p.waitForSelector('.logobox img');
  await uploadLogo(p, path.join(__dirname, 'fixtures', 'logo-rand.png'));
  const ratio = (buf) => { const m = buf && buf.toString('latin1').match(/\/Subtype \/Image[\s\S]*?\/Width (\d+)[\s\S]*?\/Height (\d+)/); return m ? Number(m[1]) / Number(m[2]) : 0; };
  const wPdf = await invoicePdf(p, ctx, 'rechnung');
  if (wPdf) fs.writeFileSync(S + 'logo-rand-rechnung.pdf', wPdf);
  ok(ratio(wPdf) > 3 && wPdf.length < 200000, `Weisser Rand um das Logo weggeschnitten (Bild ${ratio(wPdf).toFixed(1)}:1 statt 1.6:1)`);
  const prev = (() => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; })();
  await p.goto(URL + `#/m/buchhaltung/loehne/e1/${prev}`); await p.getByRole('button', { name: 'PDF', exact: true }).waitFor();
  const lPdf = await grabPdf(ctx, () => p.getByRole('button', { name: 'PDF', exact: true }).click());
  if (lPdf) fs.writeFileSync(S + 'logo-rand-lohn.pdf', lPdf);
  ok(ratio(lPdf) > 3, 'Lohnabrechnung mit zugeschnittenem Logo');
  const ltx = lPdf ? texts(lPdf) : [], lCo = ltx.find((t) => t.s.startsWith('Muster Sch')), lPe = ltx.find((t) => t.s === 'Sandra Meier' && t.x > 100);
  ok(!!lCo && !!lPe && Math.abs(lCo.y - lPe.y) < 0.2, 'Lohnabrechnung: Firmenname auf gleicher Höhe wie der Name der Mitarbeiterin');
  const store3 = await copyStore(p);
  const m3 = await b.newContext({ ...devices['iPhone 13'], reducedMotion: 'reduce', locale: 'de-CH' });
  const mp3 = await m3.newPage(); watch(mp3);
  await mp3.goto(URL); await mp3.evaluate((s) => { const o = JSON.parse(s); for (const k in o) localStorage.setItem(k, o[k]); }, store3);
  await login(mp3, 'Techniker', false);
  await mp3.locator('a.tile[href$="einsatzplanung"]').click(); await mp3.waitForSelector('.myjobs');
  await mp3.locator('.mycard').first().getByRole('button', { name: 'Erledigt' }).click(); await mp3.waitForSelector('#rp-w');
  await mp3.fill('#rp-w', 'Kontrolle gemacht, alles in Ordnung.');
  { const sw = mp3.getByRole('radio', { name: 'Stundensatz' }); if (await sw.count()) await sw.click(); } // Abrechnung nach Aufwand (Standard ist Pauschalbetrag)
  await mp3.getByRole('button', { name: 'Abschliessen und Rapport ablegen' }).click();
  await mp3.waitForSelector('.modal', { state: 'detached', timeout: 15000 });
  const d3 = await db(mp3);
  const rap3 = d3.data.customer_documents.filter((x) => x.kind === 'rapport').sort((a, c) => c.created_at.localeCompare(a.created_at))[0];
  const rap3Buf = rap3 && d3.files[rap3.file_path] ? Buffer.from(d3.files[rap3.file_path].split(',')[1], 'base64') : null;
  if (rap3Buf) fs.writeFileSync(S + 'logo-rand-rapport.pdf', rap3Buf);
  ok(ratio(rap3Buf) > 3, 'Rapport mit zugeschnittenem Logo');
  await m3.close();

  await b.close(); srv.close();
  console.log(errors.length ? '\n' + errors.join('\n') : '\nAlles ok');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); srv.close(); process.exit(1); });
