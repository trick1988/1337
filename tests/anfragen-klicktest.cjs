// Klicktest: Modul «Anfragen» (0013_anfragen.sql). Menü direkt unter «Übersicht» mit Zahl der neuen Anfragen,
// Eingang, Verkaufschancen wie ein Trello-Brett: Karten mit der Maus ziehen, auf dem Handy kurz gedrückt halten und ziehen,
// Reihenfolge, «Verloren» mit Grund, Abbrechen mit Escape. Kunde übernehmen (ohne Doppel), Termin planen, Offerte erstellen
// (angenommen → gewonnen), Anfrage erfassen, Auswertung mit Werbekosten, Formular und Link mit Vorschau, öffentliches Formular
// mit Spam-Schutz, Rechte, anfrage.js für die eigene Website, Handy-Breite.
// Start: npm run build:demo && node tests/anfragen-klicktest.cjs   (Bildschirmfotos: SHOTS=<ordner>)
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const root = path.join(__dirname, '..', 'dist-demo');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };
// Testseite «Firmen-Website» mit der Einbau-Zeile
const SITE = `<!doctype html><html><head><meta charset="utf-8"><title>Muster AG</title></head><body><h1>Kontakt</h1>
<a id="lnk" href="http://localhost:4987/anfrage/muster">Jetzt anfragen</a><a id="fremd" href="https://example.com/anfrage/x">fremd</a>
<script src="/anfrage.js" data-firma="muster"></script><p id="nach">Text nach dem Formular</p></body></html>`;
const srv = http.createServer((q, s) => {
  if (q.url.startsWith('/website.html')) { s.writeHead(200, { 'Content-Type': 'text/html' }); return s.end(SITE); }
  let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s);
}).listen(4987);
const URL = 'http://localhost:4987/index.html';
const S = (process.env.SHOTS || os.tmpdir()) + '/';
const KEY = 'trick2-demo-v20';
const errors = [];
const ok = (c, m) => { if (!c) errors.push('FAIL: ' + m); console.log(c ? 'ok  ' : 'FAIL', m); };
const watch = (p) => { p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); };
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const toast = async (p, want) => { await p.locator('.toast.on', { hasText: want }).waitFor({ timeout: 8000 }).catch(() => undefined); return p.locator('.toast').innerText(); };
const db = (p) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const leadOf = async (p, name) => (await db(p)).data.leads.find((l) => l.name === name || l.org === name);
async function login(p, label) {
  await p.goto(URL); await p.evaluate(() => localStorage.clear()); await p.reload();
  await p.getByRole('button', { name: new RegExp('^' + label) }).click(); await p.waitForSelector('.tiles');
}
const go = async (p, hash) => { await p.goto(URL + '#' + hash); await p.waitForTimeout(500); };
const col = (p, k) => p.locator(`[data-col="${k}"]`);
const card = (p, name) => p.locator('.lcard', { hasText: name });
const colNames = (p, k) => col(p, k).locator('.lcard b').allInnerTexts();
const badge = (p) => p.locator('aside .nav', { hasText: 'Anfragen' }).locator('.badge').innerText().catch(() => '');

/** Karte mit der Maus in eine Spalte ziehen (oben, unten oder vor eine bestimmte Karte) */
async function mouseDrag(p, from, toCol, where = 'end', key) {
  const b = await from.boundingBox();
  await p.mouse.move(b.x + b.width / 2, b.y + 14);
  await p.mouse.down();
  await p.mouse.move(b.x + b.width / 2 + 12, b.y + 22, { steps: 3 });
  const t = await col(p, toCol).boundingBox();
  const first = await col(p, toCol).locator('.lcard').first().boundingBox().catch(() => null);
  const y = where === 'top' && first ? first.y + 4 : t.y + t.height - 8;
  await p.mouse.move(t.x + t.width / 2, y, { steps: 12 });
  await p.waitForTimeout(120);
  const tag = await p.locator('.dragghost .dragtag').innerText().catch(() => '');
  if (key) { await p.keyboard.press(key); await p.mouse.up(); return tag; }
  await p.mouse.up();
  return tag;
}

(async () => {
  const browser = await chromium.launch();

  // ================= Firmen-Admin am Computer =================
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const p = await ctx.newPage(); watch(p);
  await login(p, 'Firmen-Admin');
  const nav = await p.locator('aside nav .nav').allInnerTexts();
  ok(/^Übersicht/.test(nav[0]) && /^Anfragen/.test(nav[1]), 'Menü: «Anfragen» direkt unter «Übersicht» (' + nav.slice(0, 3).map((x) => x.replace(/\s+/g, ' ')).join(' | ') + ')');
  ok(await badge(p) === '3', 'Menü: Zahl der neuen Anfragen (3)');
  ok(await p.locator('.tile', { hasText: 'Anfragen' }).locator('.badge').innerText() === '3', 'Kachel «Anfragen» mit Zahl 3');

  // ---------- Eingang ----------
  await p.locator('aside .nav', { hasText: 'Anfragen' }).click();
  await p.waitForSelector('.leadrow');
  ok(/Neue Anfragen\s*3/.test(await p.locator('.kpis').innerText()), 'Kennzahl «Neue Anfragen 3»');
  const total = await p.locator('.leadrow').count();
  ok(total === 30, `Eingang: alle 30 Anfragen (${total})`);
  const first = await p.locator('.leadrow').first().innerText();
  ok(/Wespen \/ Hornissen · Erika Muster, Winterthur/.test(first) && /Google Ads/.test(first) && /ca\. Fr\. 290/.test(first) && /vor 4 Min\./.test(first), 'Neueste zuoberst: Problem, Name, Ort, Quelle, Betrag, «vor 4 Min.»');
  ok(await p.locator('.leadrow').first().locator('.lthumb img').count() === 1, 'Foto der Anfrage als Vorschaubild');
  await p.getByRole('tab', { name: /^Neu/ }).click();
  ok(await p.locator('.leadrow').count() === 3, 'Filter «Neu»: 3');
  await p.locator('#a-q').fill('frauenfeld');
  ok(await p.locator('.leadrow').count() === 1 && /Bäckerei Korn/.test(await p.locator('.leadrow').innerText()), 'Suche «frauenfeld» im Filter «Neu»: Bäckerei Korn');
  await p.locator('#a-q').fill('');
  await p.screenshot({ path: S + 'anfragen-eingang.png' });

  // ---------- Brett: Ziehen mit der Maus ----------
  await p.getByRole('tab', { name: 'Verkaufschancen' }).click();
  await p.waitForSelector('.lboard');
  const heads = await p.locator('.lcol h3').allInnerTexts();
  ok(heads.map((h) => h.split('\n')[0]).join('|') === 'Neu|Kontaktiert|Besichtigung|Offerte gesendet|Gewonnen|Verloren', 'Sechs Spalten wie im Entwurf: ' + heads.map((h) => h.replace('\n', ' ')).join(', '));
  ok(await p.evaluate(() => { const b = document.querySelector('.lboard'); return b.scrollWidth <= b.clientWidth + 1; }), 'Am Computer passen alle sechs Spalten ohne Blättern');
  await p.screenshot({ path: S + 'anfragen-brett.png' });
  const tag1 = await mouseDrag(p, card(p, 'Erika Muster'), 'kontaktiert');
  ok(tag1 === '→ Kontaktiert', `Beim Ziehen zeigt die Karte das Ziel («${tag1}»)`);
  ok(/Erika Muster: Kontaktiert/.test(await toast(p, 'Kontaktiert')), 'Abgelegt: Meldung «Erika Muster: Kontaktiert»');
  ok((await colNames(p, 'kontaktiert')).includes('Erika Muster') && !(await colNames(p, 'neu')).includes('Erika Muster'), 'Karte steht jetzt in «Kontaktiert»');
  ok((await leadOf(p, 'Erika Muster')).status === 'kontaktiert', 'Gespeichert: Status «kontaktiert»');
  await p.waitForTimeout(300);
  ok(await badge(p) === '2', 'Zahl im Menü sinkt auf 2');
  ok(!(await seen(p.getByRole('dialog'), 600)), 'Nach dem Ablegen öffnet sich die Anfrage nicht');

  // Reihenfolge in der Spalte
  await mouseDrag(p, card(p, 'Schule Rietberg'), 'kontaktiert', 'top');
  await p.waitForTimeout(300);
  ok((await colNames(p, 'kontaktiert'))[0] === 'Schule Rietberg', 'Innerhalb der Spalte nach oben gezogen: ' + (await colNames(p, 'kontaktiert')).join(', '));
  await p.reload(); await p.waitForSelector('.lboard');
  ok((await colNames(p, 'kontaktiert'))[0] === 'Schule Rietberg', 'Reihenfolge bleibt nach dem Neuladen');

  // Verloren: Grund wählen
  await mouseDrag(p, card(p, 'Bäckerei Korn'), 'verloren', 'top');
  const lostDlg = p.getByRole('dialog', { name: 'Bäckerei Korn: verloren' });
  ok(await seen(lostDlg), 'Auf «Verloren» gezogen: Frage nach dem Grund');
  await lostDlg.getByRole('button', { name: 'Anderer Anbieter' }).click();
  await lostDlg.getByRole('button', { name: 'Als verloren markieren' }).click();
  await p.waitForTimeout(400);
  const korn = await leadOf(p, 'Bäckerei Korn');
  ok(korn.status === 'verloren' && korn.lost_reason === 'Anderer Anbieter', 'Verloren mit Grund «Anderer Anbieter» gespeichert');
  ok((await colNames(p, 'verloren'))[0] === 'Bäckerei Korn', 'Karte zuoberst in «Verloren»');
  // Abbrechen: Escape während des Ziehens, Abbrechen im Grund-Dialog
  await mouseDrag(p, card(p, 'Restaurant Sonne'), 'gewonnen', 'end', 'Escape');
  await p.waitForTimeout(300);
  ok((await leadOf(p, 'Restaurant Sonne GmbH')).status === 'neu' && (await colNames(p, 'neu')).includes('Restaurant Sonne GmbH'), 'Escape beim Ziehen: Karte bleibt, wo sie war');
  await mouseDrag(p, card(p, 'Restaurant Sonne'), 'verloren');
  await p.getByRole('dialog', { name: /verloren/ }).getByRole('button', { name: 'Abbrechen' }).click();
  ok((await leadOf(p, 'Restaurant Sonne GmbH')).status === 'neu', 'Grund-Dialog abgebrochen: Status bleibt «neu»');
  // Antippen öffnet (ein Mensch klickt nicht schneller als 0.4 s nach dem Ablegen)
  await p.waitForTimeout(450);
  await card(p, 'Restaurant Sonne').click();
  const dlgS = p.getByRole('dialog', { name: /Restaurant Sonne/ });
  ok(await seen(dlgS), 'Klick auf eine Karte öffnet die Anfrage');
  ok(await dlgS.getByRole('link', { name: 'Restaurant Sonne GmbH' }).count() === 1 && await dlgS.getByRole('button', { name: 'Kunde übernehmen' }).count() === 0, 'Bekannter Kunde: verknüpft, kein «Kunde übernehmen»');
  await dlgS.getByRole('button', { name: 'Schliessen', exact: true }).last().click();

  // ---------- Kunde übernehmen, Termin planen ----------
  await card(p, 'Erika Muster').click();
  let d = p.getByRole('dialog', { name: /Erika Muster/ });
  await d.waitFor();
  ok(/Herkunft: Klick auf eine Google-Anzeige/.test(await d.innerText()), 'Dialog zeigt die Herkunft (Google-Anzeige, Kampagne)');
  await p.screenshot({ path: S + 'anfragen-dialog.png' });
  const nCust = (await db(p)).data.customers.length;
  await d.getByRole('button', { name: 'Kunde übernehmen' }).click();
  ok(/Privatperson «Erika Muster» ist in der Kundendatenbank/.test(await toast(p, 'Kundendatenbank')), 'Kunde übernommen: Privatperson «Erika Muster»');
  let data = (await db(p)).data;
  const cErika = data.customers.find((c) => c.name === 'Erika Muster');
  ok(data.customers.length === nCust + 1 && cErika?.kind === 'privat' && cErika.phone === '079 555 12 34' && cErika.street === 'Rosenweg 12', 'Neuer Kunde mit Telefon und Adresse aus der Anfrage');
  ok((await leadOf(p, 'Erika Muster')).customer_id === cErika.id, 'Anfrage ist mit dem Kunden verknüpft');
  await d.getByRole('button', { name: 'Termin planen' }).click();
  const jd = p.getByRole('dialog', { name: 'Neuer Auftrag' });
  ok(await seen(jd), '«Termin planen» öffnet den Auftrag');
  ok(await jd.locator('#j-t').inputValue() === 'Wespen / Hornissen' && /Erika Muster/.test(await jd.locator('.ccard').innerText()), 'Auftrag mit Problem als Titel und dem Kunden');
  ok(/Rosenweg 12/.test(await jd.locator('#j-s option:checked').innerText()), 'Einsatzort = Adresse der Anfrage');
  ok(await jd.locator('#j-cp').inputValue() === '079 555 12 34' && /Wunschtermin: so bald wie möglich/.test(await jd.locator('#j-n').inputValue()), 'Kontakt vor Ort und Wunschtermin übernommen');
  await jd.locator('#j-a').selectOption({ label: 'Marco Keller (Techniker)' }).catch(async () => jd.locator('#j-a').selectOption({ index: 1 }));
  await jd.getByRole('button', { name: 'Auftrag erfassen' }).click();
  ok(/Termin am .* geplant/.test(await toast(p, 'Termin am')), 'Termin gespeichert');
  data = (await db(p)).data;
  let erika = data.leads.find((l) => l.name === 'Erika Muster');
  const job = data.jobs.find((j) => j.id === erika.job_id);
  ok(erika.status === 'besichtigung' && job && job.customer_id === cErika.id && job.title === 'Wespen / Hornissen', 'Anfrage: Stufe «Besichtigung», Auftrag verknüpft');
  ok(data.sites.find((s) => s.id === job.site_id)?.street === 'Rosenweg 12', 'Einsatzort Rosenweg 12 beim Kunden angelegt');
  ok(await d.getByRole('link', { name: /Wespen \/ Hornissen/ }).count() === 1, 'Dialog zeigt den Termin als Link');
  await d.getByRole('button', { name: 'Schliessen', exact: true }).last().click();
  ok((await colNames(p, 'besichtigung')).includes('Erika Muster'), 'Brett: Karte in «Besichtigung»');

  // ---------- Neue Anfrage erfassen, ähnlicher Kunde ----------
  await p.getByRole('button', { name: /Anfrage erfassen/ }).click();
  d = p.getByRole('dialog', { name: 'Anfrage erfassen' });
  await d.getByRole('button', { name: 'Tauben' }).click();
  await d.locator('#ld-n').fill('Peter Graf');
  await d.locator('#ld-o').fill('Wohnbaugenossenschaft Lindenhof');
  await d.locator('#ld-t').fill('052 555 03 30');
  await d.locator('#ld-s').fill('Lindenstrasse 7'); await d.locator('#ld-z').fill('8500'); await d.locator('#ld-c').fill('Frauenfeld');
  ok(await d.locator('#ld-q').inputValue() === 'telefon', 'Neue Anfrage: Quelle «Telefon» vorgewählt');
  await d.locator('#ld-v2').fill('450');
  await d.getByRole('button', { name: 'Anfrage erfassen' }).click();
  ok(/Anfrage von Wohnbaugenossenschaft Lindenhof erfasst/.test(await toast(p, 'erfasst')), 'Anfrage erfasst');
  await p.waitForTimeout(300);
  ok(await badge(p) === '2', 'Zahl im Menü: 2 (Restaurant Sonne und die neue Anfrage)');
  ok((await colNames(p, 'neu'))[0] === 'Wohnbaugenossenschaft Lindenhof', 'Neue Anfrage zuoberst in «Neu»');
  await card(p, 'Wohnbaugenossenschaft Lindenhof').first().click();
  d = p.getByRole('dialog', { name: /Tauben · Wohnbaugenossenschaft/ });
  const before = (await db(p)).data.customers.length;
  await d.getByRole('button', { name: 'Kunde übernehmen' }).click();
  const pick = p.getByRole('dialog', { name: 'Ist es ein bestehender Kunde?' });
  ok(await seen(pick) && /Wohnbaugenossenschaft Lindenhof/.test(await pick.innerText()), 'Ähnlicher Kunde gefunden: Rückfrage statt Doppel');
  await pick.getByRole('button', { name: 'Diesen verwenden' }).first().click();
  await toast(p, 'Kundendatenbank');
  data = (await db(p)).data;
  const lh = data.customers.find((c) => c.name === 'Wohnbaugenossenschaft Lindenhof');
  ok(data.customers.length === before && data.leads.find((l) => l.name === 'Peter Graf' && l.problem === 'Tauben').customer_id === lh.id, 'Bestehender Kunde verwendet, kein Doppel');
  await d.getByRole('button', { name: 'Schliessen', exact: true }).last().click();

  // ---------- Offerte aus der Anfrage ----------
  await card(p, 'Garage Huber').click();
  d = p.getByRole('dialog', { name: /Garage Huber/ });
  await d.getByRole('button', { name: 'Offerte erstellen' }).click();
  await p.waitForURL(/buchhaltung\/neu\/offerte\?anfrage=/);
  await p.waitForSelector('input[aria-label="Position 1 Beschreibung"]');
  await p.waitForTimeout(500);
  const gh = (await db(p)).data.customers.find((c) => c.name === 'Garage Huber');
  ok(gh?.kind === 'firma' && gh.contact === 'Ruedi Huber', 'Kunde «Garage Huber» (Unternehmen, Ansprechperson) angelegt');
  ok(await p.locator('#iv-t, input[id$="-t"]').first().inputValue().then((v) => v === 'Mäuse / Ratten').catch(() => false) || /Mäuse \/ Ratten/.test(await p.locator('main').innerText()), 'Offerte: Titel aus dem Problem');
  await p.locator('input[aria-label="Position 1 Beschreibung"]').fill('Rattenbekämpfung Altreifenlager');
  await p.locator('input[aria-label="Position 1 Preis"]').fill('600');
  await p.getByRole('button', { name: 'Entwurf speichern' }).click();
  ok(/verknüpft/.test(await toast(p, 'verknüpft')), 'Offerte gespeichert und mit der Anfrage verknüpft');
  let hub = await leadOf(p, 'Garage Huber');
  const off = (await db(p)).data.invoices.find((i) => i.id === hub.invoice_id);
  ok(hub.status === 'offerte' && off?.customer_id === gh.id && off.kind === 'offerte', 'Anfrage: Stufe «Offerte gesendet», Offerte des Kunden verknüpft');
  ok(Number(hub.value) === 648.6, `Betrag der Anfrage = Total der Offerte inkl. MWST (${hub.value})`);
  await p.getByRole('button', { name: 'Als versendet markieren' }).click(); await toast(p, 'versendet');
  await p.getByRole('button', { name: 'Angenommen', exact: true }).click(); await toast(p, 'angenommen');
  hub = await leadOf(p, 'Garage Huber');
  ok(hub.status === 'gewonnen' && hub.won_at, 'Offerte angenommen → Anfrage gewonnen');
  await go(p, '/m/anfragen?ansicht=brett');
  await p.waitForSelector('.lboard');
  ok((await colNames(p, 'gewonnen')).includes('Garage Huber'), 'Brett: «Garage Huber» in «Gewonnen»');

  // Karte von weit unten waagrecht in eine kürzere Spalte ziehen: auch unter einer kurzen Spalte darf man ablegen
  const geo = await p.evaluate(() => [...document.querySelectorAll('[data-col]')].map((c) => {
    const r = c.getBoundingClientRect(), cs = c.querySelectorAll('.lcard'), l = cs[cs.length - 1];
    return { k: c.dataset.col, bottom: r.bottom, x: r.left + r.width / 2, last: l ? { name: l.querySelector('b').textContent, x: l.getBoundingClientRect().left + 30, y: l.getBoundingClientRect().top + 14 } : null };
  }));
  const open4 = geo.filter((g) => ['neu', 'kontaktiert', 'besichtigung', 'offerte'].includes(g.k));
  const src = open4.filter((g) => g.last).sort((a, b) => b.last.y - a.last.y)[0];
  const dst = open4.filter((g) => g.k !== src.k && g.bottom < src.last.y - 10).sort((a, b) => Math.abs(a.x - src.x) - Math.abs(b.x - src.x))[0];
  ok(!!dst, `Testlage: «${src.last.name}» liegt tiefer als das Ende der Spalte «${dst?.k}»`);
  if (dst) {
    await p.mouse.move(src.last.x, src.last.y); await p.mouse.down();
    await p.mouse.move(src.last.x + 12, src.last.y, { steps: 3 });
    await p.mouse.move(dst.x, src.last.y, { steps: 12 });
    await p.waitForTimeout(120);
    const t2 = await p.locator('.dragghost .dragtag').innerText().catch(() => '');
    await p.mouse.up();
    await p.waitForTimeout(400);
    ok(!/nicht ablegen/.test(t2) && (await leadOf(p, src.last.name)).status === dst.k, `Unter der kurzen Spalte abgelegt: «${src.last.name}» → ${dst.k} (${t2})`);
  }

  // ---------- Auswertung ----------
  await p.getByRole('tab', { name: 'Auswertung' }).click();
  await p.waitForSelector('.ltbl');
  await p.waitForFunction(() => /Fr\. 620/.test(document.querySelector('.kpis')?.textContent ?? ''), null, { timeout: 5000 }).catch(() => undefined);
  const kp = await p.locator('.kpis').innerText();
  ok(/Werbekosten \S+\s*Fr\. 620/.test(kp), 'Werbekosten des Monats: Fr. 620.– (Google Ads 500 + Facebook 120): ' + kp.replace(/\s+/g, ' ') + ' ' + JSON.stringify((await db(p)).data.ad_costs.map((c) => c.month + c.source + c.amount)));
  const gRow = await p.locator('.ltbl tbody tr', { hasText: 'Google Ads' }).innerText();
  ok(/Fr\. 500/.test(gRow) && /×/.test(gRow), 'Zeile Google Ads mit Werbekosten und ROI: ' + gRow.replace(/\s+/g, ' '));
  await p.getByRole('button', { name: 'Werbekosten erfassen' }).click();
  const cd = p.getByRole('dialog', { name: 'Werbekosten erfassen' });
  ok(await cd.locator('#cost-google_ads').inputValue() === '500', 'Werbekosten-Dialog zeigt den erfassten Betrag');
  await cd.locator('#cost-google_ads').fill('700');
  await cd.locator('#cost-instagram').fill('50');
  await cd.getByRole('button', { name: 'Speichern' }).click();
  await toast(p, 'Werbekosten gespeichert');
  await p.waitForTimeout(300);
  ok(/Fr\. 870/.test(await p.locator('.kpis').innerText()), 'Werbekosten jetzt Fr. 870.– (700 + 120 + 50)');
  const costs = (await db(p)).data.ad_costs.filter((c) => c.amount && c.month.slice(0, 7) === new Date().toISOString().slice(0, 7));
  ok(costs.length === 3 && costs.some((c) => c.source === 'instagram' && Number(c.amount) === 50), 'Gespeichert: drei Kanäle im Monat');
  await p.getByRole('tab', { name: 'Quartal' }).click();
  ok(/Werbekosten \d\. Quartal/.test(await p.locator('.kpis').innerText()), 'Zeitraum Quartal');
  await p.screenshot({ path: S + 'anfragen-auswertung.png' });

  // ---------- Formular und Link ----------
  await p.getByRole('tab', { name: 'Formular und Link' }).click();
  await p.waitForSelector('.leadform');
  ok(/\/anfrage\/muster$/.test(await p.locator('.copyrow .code').first().innerText()), 'Anfrage-Link …/anfrage/muster');
  ok(/<script src=".*\/anfrage\.js" data-firma="muster"><\/script>/.test(await p.locator('.copyrow .code').nth(1).innerText()), 'Einbau-Zeile für die Website');
  ok(await p.evaluate(() => { const m = document.querySelector('.leadform-main').getBoundingClientRect(), v = document.querySelector('.leadform-prev').getBoundingClientRect(); return m.right <= v.left; }), 'Einstellungen und Vorschau überlappen nicht');
  await p.getByLabel('Problem hinzufügen').fill('Marder');
  await p.getByLabel('Problem hinzufügen').press('Enter');
  await p.getByRole('button', { name: 'Speichern', exact: true }).click();
  await toast(p, 'Gespeichert');
  await p.waitForTimeout(800); // Vorschau wird nach dem Speichern neu aufgebaut (jetzt echt statt Vorschau)
  ok((await db(p)).data.lead_forms[0].problems.includes('Marder'), 'Problem «Marder» gespeichert');
  const prev = p.locator('.leadphone-in');
  await prev.getByRole('button', { name: 'Marder' }).waitFor();
  ok(true, 'Vorschau zeigt das neue Problem «Marder»');
  await p.screenshot({ path: S + 'anfragen-formular.png' });
  // In der Demo wird die Anfrage aus der Vorschau wirklich erfasst
  await prev.getByRole('button', { name: 'Marder' }).click();
  await prev.locator('textarea[name=description]').fill('Marder im Dachstock, nachts laut.');
  await prev.locator('input[name=name]').fill('Claude Vorschau');
  await prev.locator('input[name=phone]').fill('079 111 22 33');
  await prev.locator('input[name=city]').fill('Seuzach');
  await p.waitForTimeout(2700);
  await prev.getByRole('button', { name: 'Anfrage senden' }).click();
  ok(await seen(prev.getByText('Vielen Dank, Claude!')), 'Vorschau: «Vielen Dank»');
  const pv = await leadOf(p, 'Claude Vorschau');
  ok(pv?.problem === 'Marder' && pv.status === 'neu' && pv.source === 'andere' && /Direkter Link/.test(pv.source_detail), 'Anfrage aus der Vorschau im Eingang (Quelle: direkter Link)');
  await p.waitForTimeout(300);
  ok(await badge(p) === '3', 'Zahl im Menü steigt auf 3');

  // Formular ausschalten → öffentlich nicht erreichbar
  await p.getByRole('switch', { name: 'Formular ist online' }).click();
  await p.getByRole('button', { name: 'Speichern', exact: true }).click(); await toast(p, 'Gespeichert');
  const pub = await ctx.newPage(); watch(pub);
  await pub.goto(URL + '#/anfrage/muster'); await pub.waitForTimeout(800);
  ok(/gibt es nicht oder es ist ausgeschaltet/.test(await pub.locator('.pubin').evaluate((e) => e.shadowRoot.textContent)), 'Ausgeschaltet: öffentliches Formular zeigt einen Hinweis');
  await p.getByRole('switch', { name: 'Formular ist online' }).click();
  await p.getByRole('button', { name: 'Speichern', exact: true }).click(); await toast(p, 'Gespeichert');
  await pub.close();

  // ---------- Öffentliches Formular (ohne Login), Spam-Schutz ----------
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const q = await ctx2.newPage(); watch(q);
  await q.goto(URL); await q.evaluate((data) => localStorage.setItem('trick2-demo-v20', data), JSON.stringify(await db(p)));
  await q.goto(URL + '#/anfrage/muster?gclid=test123&utm_campaign=Marder'); await q.reload();
  const f = q.locator('.pubin');
  await f.getByRole('button', { name: 'Marder' }).waitFor();
  ok(await q.getByRole('button', { name: /Firmen-Admin/ }).count() === 0, 'Öffentliches Formular ohne Anmeldung');
  ok(/Muster Schädlingsbekämpfung AG/.test(await f.evaluate((e) => e.shadowRoot.textContent)) && /Datenschutz/.test(await f.evaluate((e) => e.shadowRoot.textContent)), 'Firmenname und Hinweis zum Datenschutz');
  await f.getByRole('button', { name: 'Anfrage senden' }).click();
  ok(/Bitte ein Problem wählen/.test(await f.evaluate((e) => e.shadowRoot.textContent)), 'Leer abgesendet: Hinweis');
  await f.getByRole('button', { name: 'Wespen / Hornissen' }).click();
  await f.locator('input[name=name]').fill('Spam Programm');
  await f.locator('input[name=email]').fill('spam@programm.example');
  // Programm sendet sofort: still verworfen
  const nLeads = (await db(q)).data.leads.length;
  await f.locator('input[name=website]').evaluate((e) => { e.value = 'http://spam.example'; });
  await q.waitForTimeout(2700);
  await f.getByRole('button', { name: 'Anfrage senden' }).click();
  await seen(f.getByText('Vielen Dank'));
  ok((await db(q)).data.leads.length === nLeads, 'Verstecktes Feld ausgefüllt: «Danke» angezeigt, aber nichts gespeichert');
  await f.getByRole('button', { name: 'Weitere Anfrage senden' }).click();
  await f.getByRole('button', { name: 'Wespen / Hornissen' }).click();
  await f.locator('input[name=name]').fill('Schnell Programm');
  await f.locator('input[name=email]').fill('schnell@programm.example');
  await f.getByRole('button', { name: 'Anfrage senden' }).click();
  await seen(f.getByText('Vielen Dank'));
  ok((await db(q)).data.leads.length === nLeads, 'Sofort abgesendet (unter 2.5 s): nichts gespeichert');
  // Mensch
  await f.getByRole('button', { name: 'Weitere Anfrage senden' }).click();
  await f.getByRole('button', { name: 'Marder' }).click();
  await f.locator('textarea[name=description]').fill('Marder hat Kabel im Auto angeknabbert.');
  await f.locator('input[type=file]').setInputFiles(path.join(__dirname, 'fixtures', 'bestellliste-foto.jpg'));
  await f.locator('figure img').waitFor();
  await f.locator('input[name=street]').fill('Bachweg 3'); await f.locator('input[name=zip]').fill('8500'); await f.locator('input[name=city]').fill('Frauenfeld');
  await f.locator('input[name=name]').fill('Claude Kundin');
  await f.locator('input[name=phone]').fill('12');
  await q.waitForTimeout(2700);
  await f.getByRole('button', { name: 'Anfrage senden' }).click();
  ok(/Telefonnummer prüfen/.test(await f.evaluate((e) => e.shadowRoot.textContent)), 'Zu kurze Telefonnummer: Hinweis');
  await f.locator('input[name=phone]').fill('052 555 12 12');
  await f.locator('input[name=email]').fill('claude.kundin@mail.example');
  await f.getByRole('button', { name: 'Anfrage senden' }).click();
  ok(await seen(f.getByText('Vielen Dank, Claude!')) && /Bestätigung ist unterwegs/.test(await f.evaluate((e) => e.shadowRoot.textContent)), 'Gesendet: Dank und Hinweis auf die Bestätigung');
  await q.screenshot({ path: S + 'anfragen-oeffentlich.png' });
  const ck = (await db(q)).data.leads.find((l) => l.name === 'Claude Kundin');
  ok(ck && ck.source === 'google_ads' && /Kampagne «Marder»/.test(ck.source_detail), 'Herkunft erkannt: Google Ads mit Kampagne (gclid im Link)');
  ok(ck.photos.length === 1 && ck.photos[0].startsWith(ck.company_id + '/shared/') && (await db(q)).files[ck.photos[0]], 'Foto im Ordner der Firma gespeichert');
  ok(ck.street === 'Bachweg 3' && ck.email === 'claude.kundin@mail.example' && ck.status === 'neu', 'Adresse und E-Mail gespeichert, Status «neu»');
  await ctx2.close();

  // ---------- anfrage.js auf der eigenen Website ----------
  const ctx3 = await browser.newContext();
  const w = await ctx3.newPage();
  const wErr = []; w.on('pageerror', (e) => wErr.push(e.message));
  await w.goto('http://localhost:4987/website.html?gclid=abc&utm_campaign=Herbst');
  await w.waitForTimeout(600);
  ok(!wErr.length, 'anfrage.js läuft ohne Fehler' + (wErr.length ? ': ' + wErr[0] : ''));
  ok(await w.evaluate(() => { const b = document.querySelector('.trick2-anfrage'); return !!b && !!b.shadowRoot && b.nextElementSibling?.id === 'nach'; }), 'Formular erscheint genau dort, wo die Zeile steht (im Shadow DOM)');
  ok(await w.evaluate(() => getComputedStyle(document.querySelector('h1')).fontFamily) === await w.evaluate(() => { const h = document.createElement('h1'); document.body.appendChild(h); const f = getComputedStyle(h).fontFamily; h.remove(); return f; }), 'Gestaltung der Website bleibt unverändert');
  const stored = await w.evaluate(() => JSON.parse(localStorage.getItem('t2-herkunft') || 'null'));
  ok(stored?.params?.gclid === 'abc', 'Herkunft (Anzeige) für 30 Tage gemerkt, ohne Cookie');
  ok(await w.evaluate(() => document.cookie) === '', 'Keine Cookies gesetzt');
  const href = await w.locator('#lnk').getAttribute('href');
  ok(/gclid=abc/.test(href) && /utm_campaign=Herbst/.test(href), 'Link «Jetzt anfragen» trägt die Herkunft weiter: ' + href);
  ok(!/gclid/.test(await w.locator('#fremd').getAttribute('href')), 'Fremde Links bleiben unverändert');
  const js = fs.readFileSync(path.join(root, 'anfrage.js'), 'utf8');
  ok(!/^\s*(import|export)\s/m.test(js) && /mountLeadForm/.test(js) && /detectSource/.test(js) && js.split('\n').length > 200, 'anfrage.js ist lesbarer Quelltext (nicht verkleinert, ohne import/export)');
  await ctx3.close();

  // ---------- Rechte ----------
  const r = await browser.newPage(); watch(r);
  await login(r, 'Techniker');
  ok(await r.locator('aside .nav', { hasText: 'Anfragen' }).count() === 0, 'Techniker ohne Modul: kein Menüpunkt «Anfragen»');
  await go(r, '/m/anfragen');
  ok(await seen(r.getByText('Kein Zugriff.')), 'Techniker: direkte Adresse zeigt «Kein Zugriff»');
  await r.getByRole('button', { name: 'Abmelden' }).first().click().catch(() => undefined);
  await login(r, 'Disponentin');
  ok(await r.locator('aside .nav', { hasText: 'Anfragen' }).count() === 1, 'Disponentin sieht «Anfragen»');
  await go(r, '/m/anfragen');
  ok(await seen(r.getByRole('button', { name: /Anfrage erfassen/ })), 'Disponentin darf Anfragen bearbeiten');
  await r.close();

  // ================= Handy: gedrückt halten und ziehen =================
  const mctx = await browser.newContext({ ...devices['iPhone 13'] });
  const m = await mctx.newPage(); watch(m);
  await login(m, 'Firmen-Admin');
  await go(m, '/m/anfragen');
  await m.waitForSelector('.leadrow');
  const ov = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok(ov <= 0, `Eingang auf dem Handy ohne seitliches Verschieben (${ov})`);
  await m.screenshot({ path: S + 'anfragen-handy-eingang.png' });
  await m.getByRole('tab', { name: 'Verkaufschancen' }).click();
  await m.waitForSelector('.lboard');
  ok(await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'Brett: nur das Brett blättert seitlich, nicht die Seite');
  await m.evaluate(() => { document.querySelector('.lboard').scrollLeft = 100; });
  await m.waitForTimeout(200);
  const cdp = await mctx.newCDPSession(m);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
  const box = await card(m, 'Restaurant Sonne').boundingBox();
  const sx = box.x + box.width / 2, sy = box.y + 20;
  // Kurz wischen (ohne Halten): kein Ziehen
  await touch('touchStart', sx, sy);
  for (let i = 1; i <= 5; i++) await touch('touchMove', sx + i * 25, sy);
  await touch('touchEnd');
  await m.waitForTimeout(300);
  ok((await leadOf(m, 'Restaurant Sonne GmbH')).status === 'neu' && !(await m.locator('.dragghost').count()), 'Wischen ohne Halten: kein Ziehen (Brett blättert)');
  await m.evaluate(() => { document.querySelector('.lboard').scrollLeft = 100; });
  await m.waitForTimeout(200);
  const box2 = await card(m, 'Restaurant Sonne').boundingBox();
  const kx = await col(m, 'kontaktiert').boundingBox();
  const tx = Math.min(kx.x + 60, 300), ty = Math.min(kx.y + 90, 560);   // oben in der Spalte, nicht am Bildschirmrand
  await touch('touchStart', box2.x + box2.width / 2, box2.y + 20);
  await m.waitForTimeout(150);
  ok(await m.locator('.lcard.holding').count() === 1, 'Finger auf der Karte: Karte zeigt «halten»');
  await m.waitForTimeout(400);
  ok(await m.locator('.dragghost').count() === 1, 'Nach kurzem Halten hängt die Karte am Finger');
  for (let i = 1; i <= 8; i++) await touch('touchMove', box2.x + box2.width / 2 + ((tx - box2.x - box2.width / 2) * i) / 8, box2.y + 20 + ((ty - box2.y - 20) * i) / 8);
  await m.waitForTimeout(100);
  const mtag = await m.locator('.dragghost .dragtag').innerText().catch(() => '');
  await m.screenshot({ path: S + 'anfragen-handy-ziehen.png' });
  await touch('touchEnd');
  await m.waitForTimeout(400);
  ok(mtag === '→ Kontaktiert' && (await leadOf(m, 'Restaurant Sonne GmbH')).status === 'kontaktiert', `Handy: gedrückt halten und in «Kontaktiert» gezogen (${mtag})`);
  ok(!(await seen(m.getByRole('dialog'), 500)), 'Nach dem Ablegen öffnet sich die Anfrage nicht');
  await card(m, 'Bäckerei Korn').tap().catch(() => card(m, 'Bäckerei Korn').click());
  ok(await seen(m.getByRole('dialog', { name: /Bäckerei Korn/ })), 'Antippen öffnet die Anfrage');
  await m.keyboard.press('Escape');
  await m.getByRole('tab', { name: 'Formular und Link' }).click();
  await m.waitForSelector('.leadform');
  await m.waitForTimeout(500);
  ok(await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'Formular und Link auf dem Handy ohne seitliches Verschieben');
  await mctx.close();

  // Öffentliches Formular auf dem Handy
  const pctx = await browser.newContext({ ...devices['iPhone 13'] });
  const pm = await pctx.newPage(); watch(pm);
  await pm.goto(URL + '#/anfrage/muster');
  await pm.locator('.pubin').getByRole('button', { name: 'Anfrage senden' }).waitFor();
  ok(await pm.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'Öffentliches Formular auf dem Handy ohne seitliches Verschieben');
  await pm.screenshot({ path: S + 'anfragen-handy-formular.png', fullPage: true });
  await pctx.close();

  await browser.close(); srv.close();
  const real = errors.filter((e) => !/Failed to load resource|ERR_|net::/.test(e));
  if (real.length) { console.log('\n' + real.join('\n')); process.exit(1); }
  console.log('\nKlicktest «Anfragen» bestanden.');
})().catch((e) => { console.error(e); process.exit(1); });
