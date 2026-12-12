// npm run build:demo && node tests/pakete-klicktest.cjs
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const root = path.resolve(__dirname, '../dist-demo');
const desktop = { width: 1440, height: 960 };

async function test(browser) {
  const p = await browser.newPage({ viewport: desktop, locale: 'de-CH', reducedMotion: 'reduce' });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  // Nur lokale Dateien aus dem Demo-Build, kein Server und keine externen Aufrufe.
  await p.route('**/*', (route) => {
    const url = new URL(route.request().url());
    const file = path.resolve(root, '.' + decodeURIComponent(url.pathname));
    return url.origin === 'https://trick2.test' && file.startsWith(root + path.sep) && fs.existsSync(file)
      ? route.fulfill({ path: file }) : route.abort();
  });
  const db = () => p.evaluate(() => JSON.parse(localStorage.getItem('trick2-demo-v21')));
  const company = async (name) => (await db()).companies.find((c) => c.name === name);
  const nav = (name) => p.locator('nav').getByRole('link', { name, exact: true }).click();
  const button = (name, scope = p) => scope.getByRole('button', { name, exact: true });
  const dialog = (name) => p.getByRole('dialog', { name, exact: true });
  const check = (scope, name) => scope.getByRole('checkbox', { name, exact: true });
  const closeWith = async (scope, name) => {
    await button(name, scope).click();
    await scope.waitFor({ state: 'detached' });
  };
  const mobile = async (name) => {
    await p.setViewportSize({ width: 390, height: 844 });
    assert.ok(await p.evaluate(() => [document.documentElement, ...document.querySelectorAll('.sbody')]
      .every((e) => e.scrollWidth <= e.clientWidth + 1)), name + ' passt aufs Handy');
    if (process.env.SHOTS) await p.screenshot({ path: path.join(process.env.SHOTS, name + '.png') });
    await p.setViewportSize(desktop);
  };

  await p.goto('https://trick2.test/index.html');
  await p.getByRole('button', { name: /^Superadmin/ }).click();
  await p.setViewportSize({ width: 360, height: 800 });
  await p.getByRole('link', { name: 'Pakete', exact: true }).click();
  await p.setViewportSize(desktop);
  const card = (name) => p.getByRole('article').filter({ has: p.getByRole('heading', { name, exact: true }) });
  const industries = ['Schädlingsbekämpfung', 'Facility Management', 'Transport & Logistik', 'Handwerksbetriebe', 'Sicherheitsdienst'];
  const compose = 'Paket modular zusammensetzen';
  await card('Sicherheitsdienst').waitFor();
  assert.deepEqual(await p.locator('.pkg-grid h2, .pkg-grid .pkg-compose').allTextContents(), [...industries, compose]);
  const packageUrl = p.url();
  if (process.env.SHOTS) await p.screenshot({ path: path.join(process.env.SHOTS, 'pakete-desktop.png'), fullPage: true });
  await mobile('pakete');
  await nav('Übersicht');
  await button('Unternehmen').click();
  const firstPicker = dialog('Neues Unternehmen').getByRole('group', { name: 'Branchenpakete' });
  await button(compose, firstPicker).waitFor();
  assert.deepEqual(await firstPicker.getByRole('button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.innerText)), [...industries, compose]);
  if (process.env.SHOTS) await firstPicker.screenshot({ path: path.join(process.env.SHOTS, 'auswahl.png') });
  await closeWith(dialog('Neues Unternehmen'), 'Abbrechen');
  await nav('Pakete');
  await button(compose).click();
  const create = dialog('Neues Paket');
  await create.getByLabel(/Paketname/).fill('Schädlingsbekämpfung Basis');
  for (const m of ['Kunden', 'Biozid-Nachweis', 'Einsatzplanung', 'Monitoringpläne & Karten', 'Serviceverträge', 'Zeiterfassung']) {
    await check(create, m).check();
  }
  if (process.env.SHOTS) await create.screenshot({ path: path.join(process.env.SHOTS, 'neues-paket.png') });
  await closeWith(create, 'Abbrechen');
  await button('Neues Paket').click();
  assert.equal(await create.getByRole('checkbox', { checked: true }).count(), 0);
  await create.getByLabel(/Paketname/).fill('Zeit und Kunden');
  assert.equal(await button('Speichern', create).isDisabled(), true);
  await check(create, 'Zeiterfassung').check();
  await closeWith(create, 'Speichern');
  const custom = card('Zeit und Kunden');
  await button('Bearbeiten', custom).click();
  const edit = dialog('Paket bearbeiten');
  await check(edit, 'Kunden').check();
  await mobile('pakete-bearbeiten');
  await closeWith(edit, 'Speichern');
  await p.reload();
  await custom.waitFor();
  console.log('ok  Fünf Branchen und eigenes Paket nach Neuladen');

  // Vorlage kopieren, eine Auswahl tauschen und nur die Kopie umbenennen.
  const originals = (await db()).packages;
  await button('Als Vorlage nutzen', custom).click();
  assert.equal(await create.getByLabel(/Paketname/).inputValue(), '');
  assert.equal(await create.getByRole('checkbox', { checked: true }).count(), 2);
  assert.ok(await check(create, 'Zeiterfassung').isChecked());
  assert.ok(await check(create, 'Kunden').isChecked());
  await check(create, 'Kunden').uncheck();
  const search = create.getByRole('searchbox', { name: 'Module suchen' });
  await search.fill('spes');
  assert.equal(await create.getByRole('checkbox').count(), 1);
  await check(create, 'Spesen').check();
  await button('Alle anzeigen', create).click();
  assert.ok(await check(create, 'Zeiterfassung').isChecked());
  assert.ok(await check(create, 'Spesen').isChecked());
  await create.getByLabel(/Paketname/).fill('Zeit und Kunden');
  await button('Speichern', create).click();
  await create.getByRole('alert').filter({ hasText: 'bereits' }).waitFor();
  await create.getByLabel(/Paketname/).fill('Kopie');
  await closeWith(create, 'Speichern');
  await button('Bearbeiten', card('Kopie')).click();
  await edit.getByLabel(/Paketname/).fill('Zeit und Spesen');
  await closeWith(edit, 'Speichern');
  await card('Zeit und Spesen').waitFor();
  assert.equal(await card('Kopie').count(), 0);
  const packages = (await db()).packages;
  assert.deepEqual(packages.filter((pkg) => pkg.name !== 'Zeit und Spesen'), originals);
  assert.deepEqual(packages.find((pkg) => pkg.name === 'Zeit und Spesen').modules.sort(), ['spesen', 'zeiterfassung']);
  console.log('ok  Kopieren und Umbenennen lässt alle bisherigen Pakete unverändert');

  await nav('Übersicht');
  await button('Unternehmen').click();
  const form = dialog('Neues Unternehmen');
  await button('Sicherheitsdienst', form).click();
  assert.equal(await form.locator('#c-b').inputValue(), 'Sicherheitsdienst');
  const modules = form.getByRole('group', { name: 'Module auswählen' });
  assert.equal(await modules.getByRole('checkbox', { checked: true }).count(), 14);
  assert.equal(await check(form, 'Maschinenverwaltung').isChecked(), false);
  assert.equal(await check(form, 'Biozid-Nachweis').isChecked(), false);
  await button('Handwerksbetriebe', form).click();
  assert.equal(await form.locator('#c-b').inputValue(), 'Handwerksbetriebe');
  assert.equal(await check(form, 'Maschinenverwaltung').isChecked(), true);
  const initialCompanies = (await db()).companies;
  await form.locator('#c-n').fill('Noch nicht angelegt');
  await form.locator('#c-an').fill('Test');
  await form.locator('#c-ae').fill('test-neu@example.org');
  await button(compose, form).click();
  await create.waitFor();
  assert.equal(await create.getByRole('checkbox', { checked: true }).count(), 0);
  await create.getByLabel(/Paketname/).fill('Werkstatt');
  await check(create, 'Maschinenverwaltung').check();
  await closeWith(create, 'Speichern');
  await button('Werkstatt', form).waitFor();
  assert.equal(await button('Werkstatt', form).getAttribute('aria-pressed'), 'true');
  assert.equal(await modules.getByRole('checkbox', { checked: true }).count(), 1);
  assert.equal(await form.locator('#c-n').inputValue(), 'Noch nicht angelegt');
  assert.deepEqual((await db()).companies, initialCompanies);
  console.log('ok  Sechs Optionen und freie Paketwahl ohne vorzeitige Firmenanlage');
  await button('Transport & Logistik', form).click();
  assert.equal(await form.locator('#c-b').inputValue(), 'Transport & Logistik');
  assert.equal(await check(form, 'Fahrzeugverwaltung').isChecked(), true);
  assert.equal(await check(form, 'Biozid-Nachweis').isChecked(), false);
  await button('Schädlingsbekämpfung', form).click();
  assert.equal(await check(form, 'Biozid-Nachweis').isChecked(), true);
  assert.equal(await check(form, 'Monitoringpläne & Karten').isChecked(), true);
  await check(form, 'Kunden').uncheck();
  const name = 'Pakettest AG';
  await form.locator('#c-n').fill(name);
  await form.locator('#c-an').fill('Petra Test');
  await form.locator('#c-ae').fill('paket@example.org');
  await form.locator('#c-p').fill('29');
  await closeWith(form, 'Anlegen');
  const before = await company(name);
  assert.equal(before.branch, 'Schädlingsbekämpfung');
  assert.ok(!before.modules.includes('kunden') && before.modules.includes('biozid'));
  await p.getByRole('row', { name: /Pakettest AG/ }).getByRole('link', { name: 'Einsehen' }).click();
  await button(compose).click();
  await create.getByLabel(/Paketname/).fill('Nur Fahrzeuge');
  await check(create, 'Fahrzeugverwaltung').check();
  await closeWith(create, 'Speichern');
  await closeWith(dialog('Paket anwenden'), 'Abbrechen');
  assert.deepEqual(await company(name), before);
  await button('Als Paket speichern').click();
  await create.waitFor();
  assert.equal(await create.getByRole('checkbox', { checked: true }).count(), before.modules.length);
  assert.equal(await check(create, 'Kunden').isChecked(), false);
  await create.getByLabel(/Paketname/).fill('Firmenauswahl');
  await closeWith(create, 'Speichern');
  await button('Firmenauswahl').waitFor();
  assert.deepEqual(await company(name), before);
  console.log('ok  Aktuelle Firmenmodule als eigenes Paket gespeichert');

  const apply = dialog('Paket anwenden');
  const replace = apply.getByRole('checkbox', { name: /Weitere Module abschalten/ });
  await p.locator('#d-p').fill('51');
  await button('Zeit und Kunden').click();
  assert.equal(await replace.isChecked(), false);
  await closeWith(apply, 'Paket anwenden');
  const after = await company(name);
  assert.deepEqual(after.modules.sort(), [...before.modules, 'kunden'].sort());
  assert.deepEqual((await db()).packages.find((pkg) => pkg.name === 'Firmenauswahl').modules.sort(), [...before.modules].sort());
  await p.locator('.modbar').getByText(/15 von 16/).waitFor();
  assert.equal(await p.locator('#d-p').inputValue(), '51');
  assert.equal(after.price_per_license, 29);
  console.log('ok  Neuanlage, individuelle Auswahl und Ergänzen ohne Preisänderung');

  // Nur explizites Ersetzen entfernt Rechte. Abbrechen verändert nichts.
  const employee = async () => (await db()).users.find((u) => u.id === 'e2').perms;
  const rights = await employee();
  assert.ok(rights.monitoring && rights.zeiterfassung);
  await nav('Übersicht');
  await p.getByRole('row', { name: /Muster Schädlingsbekämpfung AG/ }).getByRole('link', { name: 'Einsehen' }).click();
  await button('Zeit und Kunden').click();
  await replace.check();
  assert.match(await apply.innerText(), /Rechte/i);
  await mobile('pakete-anwenden');
  await closeWith(apply, 'Abbrechen');
  assert.deepEqual(await employee(), rights);
  await button('Zeit und Kunden').click();
  await replace.check();
  await closeWith(apply, 'Paket anwenden');
  assert.deepEqual(await employee(), { zeiterfassung: rights.zeiterfassung });
  await nav('Pakete');
  await button('Löschen', custom).click();
  await closeWith(p.getByRole('dialog'), 'Paket löschen');
  await custom.waitFor({ state: 'detached' });
  assert.deepEqual((await company('Muster Schädlingsbekämpfung AG')).modules.sort(), ['kunden', 'zeiterfassung']);
  assert.deepEqual((await company(name)).modules.sort(), after.modules);
  console.log('ok  Abbrechen, Rechte bei Ersetzen und Löschung ohne Rückwirkung');

  await button('Abmelden').click();
  await p.getByRole('button', { name: /^Firmen-Admin/ }).click();
  await p.waitForSelector('.tiles');
  assert.equal(await p.getByRole('link', { name: 'Pakete', exact: true }).count(), 0);
  await p.goto(packageUrl);
  await p.waitForURL((url) => !url.hash.includes('superadmin'));
  assert.equal(await button('Neues Paket').count(), 0);
  assert.deepEqual(errors, []);
  console.log('ok  Firmen-Admin bleibt von der Paketverwaltung ausgeschlossen');
}

(async () => {
  const browser = await chromium.launch();
  try { await test(browser); } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exitCode = 1; });
