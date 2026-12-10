// Klicktest Zonen: Beim Schliessen einer Fläche eine Person zuweisen (oder nur einen Namen eintragen), Farbe wählen.
// Die zuständige Person erhält den Plan mit allen Markierungen als PDF unter «Dokumente» (Mitarbeiterbereich),
// ohne Zuweisung bleibt alles wie bisher beim Monitoring. Läuft gegen die Demo (ohne Server).
// Start: npm run build:demo && node tests/zonen-klicktest.cjs
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'dist-demo');
const PORT = 4974;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const srv = http.createServer((q, s) => { let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); }).listen(PORT);
const S = (process.env.SHOTS || require('os').tmpdir()) + '/';
const URL = `http://localhost:${PORT}/index.html`;
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const watch = (p) => { p.on('console', (m) => { if (m.type() === 'error' && !/fonts\.g/.test(m.text())) errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const KEY = 'trick2-demo-v21';
const db = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const patchDb = (p, fn) => p.evaluate(([k, src]) => { const d = JSON.parse(localStorage.getItem(k)); new Function('d', src)(d); localStorage.setItem(k, JSON.stringify(d)); }, [KEY, fn]);
const zoneDocs = async (p, plan) => (await db(p)).data.documents.filter((d) => d.kind === 'zonenplan' && (!plan || d.plan_id === plan));
const toastHas = (p, text, ms = 20000) => seen(p.locator('.toast.on', { hasText: text }), ms);

async function login(p, label, reset = true) {
  await p.goto(URL);
  if (reset) { await p.evaluate(() => localStorage.clear()); await p.reload(); }
  await p.getByRole('button', { name: new RegExp('^' + label) }).click();
  await p.waitForSelector('.tiles');
}
/** Andere Person im selben Browser-Speicher anmelden (die Demo-Daten bleiben) */
async function switchTo(p, email) {
  await p.goto(URL);
  await patchDb(p, 'd.session = null');
  await p.reload();
  await p.fill('#l-e', email); await p.fill('#l-p', 'demo1234');
  await p.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await p.waitForSelector('.tiles');
}
async function openPlan(p, name) {
  await p.goto(URL + '#/m/monitoring');
  await p.locator('a.plan', { hasText: name }).click();
  await p.waitForSelector('.canvas svg image');
  await p.waitForTimeout(400);
}
/** Fläche zeichnen und mit einem Klick auf den ersten Punkt schliessen: danach erscheint «Fläche benennen» */
async function draw(p, pts) {
  await p.getByRole('button', { name: 'Fläche zeichnen' }).click();
  const box = await p.locator('.canvas svg image').boundingBox();
  for (const [x, y] of pts) { await p.mouse.click(box.x + box.width * x, box.y + box.height * y); await p.waitForTimeout(80); }
  await p.mouse.click(box.x + box.width * pts[0][0], box.y + box.height * pts[0][1]);
  await p.waitForSelector('#ar-new');
}
const sq = (x, y, s = 0.12) => [[x, y], [x + s, y], [x + s, y + s], [x, y + s]];
async function pdfText(buf) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const fonts = path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'standard_fonts') + '/';
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), standardFontDataUrl: fonts }).promise;
  let out = '';
  for (let i = 1; i <= doc.numPages; i++) out += (await (await doc.getPage(i)).getTextContent()).items.map((x) => x.str).join(' ') + '\n';
  return { pages: doc.numPages, text: out };
}
/** PDF aus dem Demo-Speicher (Daten-Link) lesen */
async function storedPdf(p, file, save) {
  const url = (await db(p)).files[file];
  if (!url) return null;
  const buf = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
  if (save) fs.writeFileSync(S + save, buf);
  return pdfText(buf);
}

(async () => {
  const b = await chromium.launch();
  try {
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, locale: 'de-CH' });
    const p = await ctx.newPage(); watch(p);

    // ---------- 1. Ohne Zuweisung: alles wie bisher, kein Dokument ----------
    await login(p, 'Disponentin');
    await openPlan(p, 'Logistikzentrum Nord');
    const PLAN = (await db(p)).data.plans.find((x) => x.name.startsWith('Logistikzentrum Nord')).id;
    const n0 = await p.locator('polygon[data-k="area"]').count();
    await draw(p, sq(0.05, 0.08, 0.1));
    ok(await p.locator('#ar-who').inputValue() === '', 'Dialog «Fläche benennen»: Mitarbeiter/in zuerst, vorgewählt «Niemand»');
    const opts = await p.locator('#ar-who option').allInnerTexts();
    ok(opts[0] === 'Niemand, nur Namen eintragen' && opts.includes('Marco Keller') && opts.includes('Lea Brunner') && !opts.includes('Sven Huber'), 'Auswahl: aktive Mitarbeitende der Firma (ohne deaktivierte)');
    await p.fill('#ar-new', 'Rampe West');
    await p.screenshot({ path: S + 'zo-1-ohne.png' });
    await p.getByRole('button', { name: 'Speichern' }).click(); await p.waitForTimeout(600);
    ok(await p.locator('polygon[data-k="area"]').count() === n0 + 1, 'Fläche ohne Zuweisung gespeichert');
    ok((await zoneDocs(p)).length === 0, 'Ohne Zuweisung: kein Zonenplan unter «Dokumente»');
    ok(await p.getByRole('button', { name: 'Zonenplan an Zuständige senden' }).count() === 0, 'Ohne Zuweisung: kein Knopf «Zonenplan an Zuständige senden»');
    await p.getByRole('button', { name: 'Fertig' }).click().catch(() => undefined);

    // ---------- 2. Person auswählen: Name kommt mit, Farbe frei ----------
    await draw(p, sq(0.25, 0.08, 0.1));
    await p.selectOption('#ar-who', { label: 'Marco Keller' });
    ok(await p.locator('#ar-new').inputValue() === 'Marco Keller', 'Person gewählt: Name übernimmt «Marco Keller»');
    ok(await seen(p.locator('.modal', { hasText: 'Marco Keller erhält den Plan mit allen Markierungen als PDF unter «Dokumente».' })), 'Hinweis: Marco erhält den Plan unter «Dokumente»');
    await p.locator('.modal .swatches button').nth(2).click();
    const color = (await p.locator('.modal .swatches button.on').getAttribute('aria-label')).replace('Farbe ', '');
    await p.waitForTimeout(350);
    await p.screenshot({ path: S + 'zo-2-dialog.png' });
    await p.getByRole('button', { name: 'Speichern' }).click();
    ok(await toastHas(p, 'Zonenplan an Marco Keller gesendet (unter «Dokumente»).'), 'Meldung: Zonenplan an Marco Keller gesendet');
    let st = await db(p);
    const a1 = st.data.plan_areas.find((a) => a.plan_id === PLAN && a.name === 'Marco Keller');
    ok(a1 && a1.assignee_id === 'e2' && a1.color === color, 'Fläche mit Person und gewählter Farbe gespeichert');
    let docs = await zoneDocs(p, PLAN);
    ok(docs.length === 1 && docs[0].profile_id === 'e2' && docs[0].file_name.startsWith('Zonenplan Logistikzentrum Nord') && docs[0].file_name.endsWith('.pdf'), 'Marco hat den Zonenplan als PDF unter «Dokumente»');
    ok(docs[0].note === 'Plan «Logistikzentrum Nord – Areal» · Ihre Flächen: Marco Keller', 'Bemerkung nennt Plan und seine Fläche');
    let pdf = await storedPdf(p, docs[0].file_path, 'zo-marco.pdf');
    ok(pdf && ['Zonenplan', 'Logistikzentrum Nord', 'LEGENDE', 'Rampe West', 'Marco Keller'].every((t) => pdf.text.includes(t)), 'PDF: Titel «Zonenplan», Plan, Legende mit allen Flächen');
    ok(pdf && pdf.text.includes('KBG001'), 'PDF zeigt auch alle Fallen des Plans');
    const file1 = docs[0].file_path;

    // ---------- 3. Eigenen Namen schreiben und trotzdem jemanden zuweisen ----------
    await draw(p, sq(0.45, 0.08, 0.1));
    await p.fill('#ar-new', 'Rundgang Süd');
    await p.selectOption('#ar-who', { label: 'Lea Brunner' });
    ok(await p.locator('#ar-new').inputValue() === 'Rundgang Süd', 'Selbst geschriebener Name bleibt, wenn man danach eine Person wählt');
    await p.getByRole('button', { name: 'Speichern' }).click();
    ok(await toastHas(p, 'Zonenplan an Lea Brunner und Marco Keller gesendet'), 'Meldung: an Lea Brunner und Marco Keller gesendet (nach Namen geordnet)');
    docs = await zoneDocs(p, PLAN);
    ok(docs.length === 2 && new Set(docs.map((d) => d.file_path)).size === 1 && docs.some((d) => d.profile_id === 'e3' && d.note.endsWith('Ihre Flächen: Rundgang Süd')), 'Beide haben denselben neuen Plan, Lea mit «Rundgang Süd»');
    st = await db(p);
    ok(!st.files[file1] && st.files[docs[0].file_path], 'Der alte Zonenplan ist ersetzt (alte Datei gelöscht)');
    ok(await seen(p.locator('.canvas svg text', { hasText: 'Lea Brunner' })), 'Im Plan steht unter der Fläche, wer zuständig ist');
    ok(await p.locator('.canvas svg text', { hasText: 'Marco Keller' }).count() === 1, 'Kein doppelter Name, wenn die Fläche wie die Person heisst');
    await p.screenshot({ path: S + 'zo-3-plan.png' });

    // ---------- 4. In der Seitenleiste zuweisen; Person ohne Mitarbeiterbereich bekommt einen Hinweis ----------
    await patchDb(p, "d.users.find((u) => u.id === 'e4').perms.mitarbeiterbereich = undefined; delete d.users.find((u) => u.id === 'e4').perms.mitarbeiterbereich;");
    await p.reload(); await p.waitForSelector('.canvas svg image'); await p.waitForTimeout(400);
    await p.locator('aside .flag', { hasText: 'Rampe West' }).click();
    await p.waitForSelector('#ar-p');
    ok(await p.locator('#ar-p').inputValue() === '', 'Seitenleiste: «Zuständig» zeigt «Niemand»');
    await p.selectOption('#ar-p', { label: 'Daniel Steiner' });
    ok(await toastHas(p, 'Daniel Steiner sieht ihn erst mit Zugriff auf den Mitarbeiterbereich.'), 'Hinweis: Daniel sieht «Dokumente» erst mit Mitarbeiterbereich');
    ok(await p.locator('.toast.on.bad').count() === 1, 'Hinweis ist als Warnung markiert');
    docs = await zoneDocs(p, PLAN);
    ok(docs.length === 3 && docs.some((d) => d.profile_id === 'e4'), 'Daniel bekommt den Plan trotzdem (für später)');
    await p.screenshot({ path: S + 'zo-4-seite.png' });

    // ---------- 5. Zuweisung entfernen: Plan wird für diese Person zurückgezogen ----------
    await p.selectOption('#ar-p', { label: 'Niemand' });
    ok(await toastHas(p, 'Zonenplan an Lea Brunner und Marco Keller gesendet'), 'Nach «Niemand»: nur noch Lea und Marco');
    docs = await zoneDocs(p, PLAN);
    ok(docs.length === 2 && !docs.some((d) => d.profile_id === 'e4'), 'Daniels Zonenplan ist weg');

    // ---------- 6. Deaktivierte Person: bleibt sichtbar markiert, bekommt aber nichts ----------
    await patchDb(p, "d.users.find((u) => u.id === 'e3').active = false;");
    await p.reload(); await p.waitForSelector('.canvas svg image'); await p.waitForTimeout(400);
    await p.locator('aside .flag', { hasText: 'Rundgang Süd' }).click();
    await p.waitForSelector('#ar-p');
    ok((await p.locator('#ar-p option:checked').innerText()) === 'Lea Brunner (deaktiviert)', 'Deaktivierte Zuständige: «Lea Brunner (deaktiviert)»');
    await p.getByRole('button', { name: 'Fertig' }).click();
    await p.getByRole('button', { name: 'Zonenplan an Zuständige senden' }).click();
    ok(await toastHas(p, 'Zonenplan an Marco Keller gesendet (unter «Dokumente»).'), 'Erneut senden: nur noch an aktive Personen');
    docs = await zoneDocs(p, PLAN);
    ok(docs.length === 1 && docs[0].profile_id === 'e2', 'Deaktivierte Lea hat keinen Zonenplan mehr');
    await patchDb(p, "d.users.find((u) => u.id === 'e3').active = true;");
    await p.reload(); await p.waitForSelector('.canvas svg image'); await p.waitForTimeout(400);
    await p.getByRole('button', { name: 'Zonenplan an Zuständige senden' }).click();
    ok(await toastHas(p, 'Zonenplan an Lea Brunner und Marco Keller gesendet'), 'Wieder aktiv: Lea bekommt ihn wieder');
    await p.screenshot({ path: S + 'zo-5-uebersicht.png' });

    // ---------- 7. Marco auf dem Handy: «Meine Dokumente» ----------
    const m = await b.newContext({ ...devices['iPhone 13'], locale: 'de-CH', storageState: await ctx.storageState() });
    const mp = await m.newPage(); watch(mp);
    await switchTo(mp, 'marco.keller@muster-sb.ch');
    await mp.locator('a.tile[href$="mitarbeiterbereich"]').click();
    ok(await seen(mp.locator('.doc', { hasText: 'Zonenplan' })), 'Marco sieht den Zonenplan unter «Meine Dokumente»');
    ok(await seen(mp.locator('.doc', { hasText: 'Ihre Flächen: Marco Keller' })), 'Mit Plan und seiner Fläche');
    ok(await mp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'Handy: nichts ragt seitlich heraus');
    await mp.locator('.doc', { hasText: 'Zonenplan' }).scrollIntoViewIfNeeded();
    await mp.evaluate(() => window.scrollBy(0, 120));
    await mp.screenshot({ path: S + 'zo-6-handy.png' });
    const pop = mp.waitForEvent('popup', { timeout: 15000 }).catch(() => null);
    await mp.locator('.doc', { hasText: 'Zonenplan' }).getByRole('button', { name: 'Öffnen' }).click();
    const win = await pop;
    ok(!!win, 'Marco öffnet das PDF');
    if (win) await win.close().catch(() => undefined);
    await mp.getByRole('button', { name: /Dokument hochladen/ }).click();
    await mp.waitForSelector('.modal select');
    const kinds = await mp.locator('.modal select').first().locator('option').allInnerTexts();
    ok(!kinds.includes('Zonenplan'), 'Beim Hochladen gibt es keine Art «Zonenplan» (legt nur Trick2 ab)');
    await mp.locator('.modal footer').getByRole('button', { name: /Abbrechen|Schliessen|Verwerfen/ }).first().click();

    // Nina (keine Fläche) sieht keinen Zonenplan
    await switchTo(mp, 'nina.roth@muster-sb.ch');
    await mp.locator('a.tile[href$="mitarbeiterbereich"]').click();
    await mp.waitForSelector('h2:has-text("Alle Dokumente")');
    ok(await mp.locator('.doc', { hasText: 'Zonenplan' }).count() === 0, 'Nina (ohne Fläche) hat keinen Zonenplan');
    await m.close();

    // ---------- 8. Fläche löschen: Zonenplan wird angepasst ----------
    await p.reload(); await p.waitForSelector('.canvas svg image'); await p.waitForTimeout(400);
    const before = (await zoneDocs(p, PLAN))[0].file_path;
    await p.locator('aside .flag', { hasText: 'Rundgang Süd' }).click();
    await p.getByRole('button', { name: 'Fläche löschen' }).click();
    ok(await seen(p.locator('.modal', { hasText: 'Der Zonenplan von Lea Brunner wird angepasst.' })), 'Rückfrage nennt die zuständige Person');
    await p.locator('.modal').last().getByRole('button', { name: /Löschen|Entfernen|Ja/ }).last().click();
    ok(await toastHas(p, 'Zonenplan an Marco Keller gesendet (unter «Dokumente»).'), 'Nach dem Löschen: Plan nur noch an Marco');
    docs = await zoneDocs(p, PLAN);
    st = await db(p);
    ok(docs.length === 1 && docs[0].profile_id === 'e2' && docs[0].file_path !== before && !st.files[before], 'Lea hat keinen Zonenplan mehr, Marco den neuen ohne «Rundgang Süd»');
    pdf = await storedPdf(p, docs[0].file_path);
    ok(pdf && !pdf.text.includes('Rundgang Süd') && pdf.text.includes('Rampe West'), 'Neues PDF ohne die gelöschte Fläche');

    // ---------- 9. Plan nur mit Flächen: PDF für den Kunden, danach Plan löschen ----------
    await p.goto(URL + '#/m/monitoring'); await p.waitForSelector('.plan');
    await p.getByRole('button', { name: /Plan hochladen/ }).click();
    const fc = p.waitForEvent('filechooser'); await p.getByRole('button', { name: 'Datei wählen' }).click();
    (await fc).setFiles(path.join(__dirname, 'fixtures', 'testplan.pdf'));
    await p.waitForSelector('.drop img', { timeout: 15000 });
    await p.locator('#plan').evaluate((f) => f.requestSubmit());
    await p.waitForSelector('.canvas svg image', { timeout: 10000 }); await p.waitForTimeout(400);
    const P2 = (await db(p)).data.plans.find((x) => x.name.toLowerCase().includes('testplan')).id;
    await draw(p, sq(0.2, 0.2, 0.2));
    await p.selectOption('#ar-who', { label: 'Ana Gashi' });
    await p.fill('#ar-new', 'Treppenhaus');
    await p.getByRole('button', { name: 'Speichern' }).click();
    ok(await toastHas(p, 'Zonenplan an Ana Gashi gesendet'), 'Plan ohne Fallen: Ana bekommt den Zonenplan');
    const d2 = await zoneDocs(p, P2);
    ok(d2.length === 1 && d2[0].profile_id === 'e5', 'Ana hat den Zonenplan unter «Dokumente»');
    pdf = await storedPdf(p, d2[0].file_path);
    ok(pdf && pdf.text.includes('Zonenplan') && pdf.text.includes('Treppenhaus · Ana Gashi') && pdf.text.includes('1 Fläche'), 'PDF nur mit Flächen: Titel, Fläche und Person in der Legende');
    await p.getByRole('button', { name: 'Fertig' }).click().catch(() => undefined);
    ok(await p.getByRole('button', { name: 'Plan als PDF für den Kunden' }).count() === 1, 'Auch ohne Fallen: «Plan als PDF für den Kunden»');
    await p.locator('.top').getByRole('button', { name: 'PDF' }).click();
    await p.waitForSelector('.modal', { hasText: 'Plan als PDF' });
    ok(await seen(p.locator('.modal', { hasText: 'Das PDF zeigt den ganzen Plan mit allen 1 Flächen und einer Legende.' })) || await seen(p.locator('.modal', { hasText: 'ganzen Plan' })), 'PDF-Dialog erklärt das Flächen-PDF');
    await p.getByRole('button', { name: 'PDF erstellen' }).click();
    ok(await seen(p.locator('.modal', { hasText: 'Das PDF ist bereit' }), 30000), 'Kunden-PDF erstellt');
    const href = await p.locator('.modal a[download]').getAttribute('href');
    const b64 = await p.evaluate(async (u) => { const buf = await (await fetch(u)).arrayBuffer(); let s = ''; new Uint8Array(buf).forEach((c) => { s += String.fromCharCode(c); }); return btoa(s); }, href);
    const cust = await pdfText(Buffer.from(b64, 'base64'));
    fs.writeFileSync(S + 'zo-kunde.pdf', Buffer.from(b64, 'base64'));
    ok(cust.text.includes('Zonenplan') && cust.text.includes('Treppenhaus') && !cust.text.includes('Ana Gashi'), 'Kunden-PDF zeigt die Flächen, aber keine Mitarbeiternamen');
    await p.screenshot({ path: S + 'zo-7-kunde.png' });
    await p.locator('.modal footer').getByRole('button', { name: 'Schliessen' }).click();
    // Plan löschen: Zonenplan und Datei verschwinden
    const f2 = d2[0].file_path;
    await p.getByRole('button', { name: 'Plan löschen' }).click();
    await p.locator('.modal').last().getByRole('button', { name: /Löschen|Ja/ }).last().click();
    ok(await toastHas(p, 'Plan gelöscht.'), 'Plan gelöscht');
    st = await db(p);
    ok(!st.data.documents.some((d) => d.plan_id === P2) && !st.files[f2], 'Anas Zonenplan samt PDF ist mit dem Plan gelöscht');
    ok((await zoneDocs(p, PLAN)).length === 1, 'Der andere Plan behält seinen Zonenplan');

    // ---------- 10. Nur lesen (Daniel): sieht, wer zuständig ist, ändert nichts ----------
    await switchTo(p, 'daniel.steiner@muster-sb.ch');
    await openPlan(p, 'Logistikzentrum Nord');
    ok(await p.getByRole('button', { name: 'Zonenplan an Zuständige senden' }).count() === 0, 'Daniel (nur lesen): kein Senden');
    await p.locator('aside .flag', { hasText: 'Marco Keller' }).click();
    ok(await seen(p.locator('aside', { hasText: 'Zuständig: Marco Keller' })) && await p.locator('#ar-p').count() === 0, 'Daniel sieht «Zuständig: Marco Keller», ohne Auswahl');
  } catch (e) {
    errors.push('Abbruch: ' + (e && e.stack || e));
    for (const pg of b.contexts().flatMap((c) => c.pages())) await pg.screenshot({ path: S + 'zo-fehler-' + Math.random().toString(36).slice(2, 6) + '.png' }).catch(() => undefined);
  } finally {
    await b.close(); srv.close();
    if (errors.length) { console.log('\n' + errors.join('\n')); process.exit(1); }
    console.log('\nAlle Zonen-Prüfungen bestanden.');
  }
})();
