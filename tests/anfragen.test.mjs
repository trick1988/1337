// Modul «Anfragen»: Herkunft erkennen (Google Ads, Google, Facebook, Website …), Spam-Schutz und Prüfungen des Formulars
// (Edge Function trick2-anfrage/rules.ts), Reihenfolge auf dem Brett, Kennzahlen, Auswertung (Kosten pro Anfrage, ROI), Link-Name.
// Start: node tests/anfragen.test.mjs
import ts from 'typescript';
import { readFileSync } from 'node:fs';

const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const js = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const sourceUrl = url(js(src('../src/anfrage/source.ts')));
const S = await import(sourceUrl);
const L = await import(url(js(src('../src/modules/anfragen/lead.ts')).replace("'../../anfrage/source'", `'${sourceUrl}'`)));
const R = await import(url(js(src('../supabase/functions/trick2-anfrage/rules.ts'))));

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)})`);

// ---------- Herkunft ----------
const T = (params = {}, referrer = '') => ({ params, referrer });
const det = (d) => S.detectSource({ now: T(), pageHost: 'muster.ch', embedded: true, ...d });
eq(det({ now: T({ gclid: 'abc' }) }).source, 'google_ads', 'Klick auf Google-Anzeige (gclid) → Google Ads');
ok(/Kampagne «Wespen»/.test(det({ now: T({ gclid: 'x', utm_campaign: 'Wespen' }) }).detail), 'Kampagne steht in der Herkunft');
eq(det({ now: T({ gbraid: 'x' }) }).source, 'google_ads', 'gbraid (iPhone) → Google Ads');
eq(det({ now: T({ utm_source: 'google', utm_medium: 'cpc' }) }).source, 'google_ads', 'utm_medium=cpc + google → Google Ads');
eq(det({ now: T({ utm_source: 'facebook', utm_medium: 'paid_social' }) }).source, 'facebook', 'Bezahlte Facebook-Anzeige → Facebook');
eq(det({ now: T({ utm_source: 'ig', utm_medium: 'paid' }) }).source, 'instagram', 'Bezahlte Instagram-Anzeige → Instagram');
eq(det({ now: T({ msclkid: 'x' }) }).source, 'andere', 'Bing-Anzeige → Andere');
eq(det({ now: T({}, 'https://www.google.ch/') }).source, 'google', 'Von der Google-Suche → Google');
eq(det({ now: T({}, 'https://www.google.com/maps/place/x') }).source, 'google', 'Von Google Maps → Google');
eq(det({ now: T({ fbclid: 'x' }) }).source, 'facebook', 'Link auf Facebook (fbclid) → Facebook');
eq(det({ now: T({ fbclid: 'x' }, 'https://l.instagram.com/') }).source, 'instagram', 'fbclid von Instagram → Instagram');
eq(det({ now: T({}, 'https://www.local.ch/de/d/winterthur/x') }).source, 'verzeichnis', 'Von local.ch → Verzeichnis');
eq(det({ now: T({}, 'https://duckduckgo.com/') }).source, 'andere', 'Andere Suchmaschine → Andere');
eq(det({ now: T({}, 'https://muster.ch/kontakt') }).source, 'website', 'Eigene Website als vorherige Seite → Website (eingebaut)');
eq(det({}).source, 'website', 'Eingebaut, ohne Hinweis → Website');
eq(det({ embedded: false }).source, 'andere', 'Eigener Link ohne Hinweis → Direkter Link (Andere)');
ok(/Direkter Link/.test(det({ embedded: false }).detail), 'Direkter Link steht in der Herkunft');
eq(S.detectSource({ now: T({}, 'https://www.verminex.ch/'), pageHost: 'trick2.com', embedded: false, siteHost: 'https://www.verminex.ch' }).source, 'website', 'Link auf trick2.com von der Firmen-Website (Einstellungen) → Website');
// Reihenfolge
eq(det({ now: T({ quelle: 'facebook', gclid: 'x' }) }).source, 'facebook', '?quelle= hat Vorrang (eigener Link der Firma)');
eq(det({ now: T({ quelle: 'telefon' }) }).source, 'website', '?quelle=telefon ist nicht erlaubt (Telefon erfasst nur das Büro)');
eq(det({ now: T({}, 'https://www.google.ch/'), heard: 'empfehlung' }).source, 'empfehlung', 'Antwort im Formular schlägt die vorherige Seite');
eq(det({ now: T({ gclid: 'x' }), heard: 'empfehlung' }).source, 'google_ads', 'Bezahlte Anzeige schlägt die Antwort im Formular (Klick ist sicher)');
eq(det({ now: T({}, 'https://muster.ch/'), stored: T({ gclid: 'x' }) }).source, 'google_ads', 'Früherer Klick auf eine Anzeige (gemerkt) zählt, auch wenn jetzt die Kontaktseite offen ist');
eq(det({ now: T({}, 'https://www.facebook.com/'), stored: T({}, 'https://www.google.ch/') }).source, 'facebook', 'Jetziger Besuch vor früherem (ohne Werbung)');
eq(det({ now: T({}, 'https://muster.ch/') , pageHost: 'muster.ch', stored: T({}, 'https://www.google.ch/') }).source, 'google', 'Gemerkter Besuch von Google, jetzt interne Seite → Google');
eq(S.trackParams('?gclid=abc&x=1&utm_source=fb'), { gclid: 'abc', utm_source: 'fb' }, 'trackParams: nur Parameter der Herkunft');
eq(S.trackParams('?gclid=' + 'a'.repeat(300)).gclid.length, 200, 'trackParams: Werte gekürzt');
ok(S.telling(T({ gclid: 'x' }), 'muster.ch') && !S.telling(T({}, 'https://muster.ch/x'), 'muster.ch'), 'telling: Anzeige ja, interne Seite nein');
eq(S.siteHostOf('https://www.Muster.ch/kontakt'), 'muster.ch', 'siteHostOf mit https und www');
eq(S.siteHostOf('muster.ch'), 'muster.ch', 'siteHostOf ohne https');

// ---------- Formular: Prüfungen und Spam (Edge Function) ----------
const good = { firma: 'muster', problem: 'Wespen / Hornissen', description: 'Nest\r\n\r\n\r\n\r\nam Dach', name: '  Erika   Muster ', org: '', phone: '079 555 12 34', email: 'Erika@Mail.CH', street: 'Rosenweg 12', zip: '8405', city: 'Winterthur', wish: 'bald', source: 'google_ads', source_detail: 'Klick', photos: [], website: '', t: 9000 };
const c = R.checkPayload(good);
ok('lead' in c, 'Gültige Anfrage wird angenommen');
eq(c.lead.name, 'Erika Muster', 'Name: Leerraum bereinigt');
eq(c.lead.email, 'erika@mail.ch', 'E-Mail klein geschrieben');
eq(c.lead.description, 'Nest\n\nam Dach', 'Beschreibung: Zeilen bleiben, höchstens eine Leerzeile');
eq(c.lead.org, null, 'Leere Firma → null');
ok('spam' in R.checkPayload({ ...good, website: 'http://spam.example' }), 'Verstecktes Feld ausgefüllt → still verworfen');
ok('spam' in R.checkPayload({ ...good, t: 800 }), 'Zu schnell abgesendet (unter 2.5 s) → still verworfen');
ok('spam' in R.checkPayload({ ...good, t: undefined }), 'Ohne Zeit → still verworfen');
ok('spam' in R.checkPayload({ ...good, name: 'Buy now https://x.example' }), 'Link im Namen → still verworfen');
eq(R.checkPayload({ ...good, problem: '', description: '' }).error, 'Bitte ein Problem wählen oder kurz beschreiben, worum es geht.', 'Ohne Problem und Beschreibung → Hinweis');
ok('error' in R.checkPayload({ ...good, name: '   ' }), 'Ohne Name → Hinweis');
ok('error' in R.checkPayload({ ...good, phone: '', email: '' }), 'Ohne Telefon und E-Mail → Hinweis');
ok('lead' in R.checkPayload({ ...good, phone: '', email: 'a@b.ch' }), 'Nur E-Mail genügt');
ok('lead' in R.checkPayload({ ...good, email: '', phone: '+41 79 555 12 34' }), 'Nur Telefon genügt (mit +41)');
ok('error' in R.checkPayload({ ...good, email: 'erika@mail' }), 'E-Mail ohne Endung → Hinweis');
ok('error' in R.checkPayload({ ...good, phone: '123' }), 'Zu kurze Telefonnummer → Hinweis');
ok('error' in R.checkPayload({ ...good, phone: '079 555 12 34 <script>' }), 'Telefon mit fremden Zeichen → Hinweis');
eq(R.checkPayload({ ...good, source: 'telefon' }).lead.source, 'andere', 'Quelle «Telefon» kommt nicht vom Formular → Andere');
eq(R.checkPayload({ ...good, source: 'hacker' }).lead.source, 'andere', 'Unbekannte Quelle → Andere');
eq(R.checkPayload({ ...good, name: 'x'.repeat(500) }).lead.name.length, 120, 'Name auf 120 Zeichen gekürzt');
eq(R.checkPayload({ ...good, street: 's'.repeat(300), city: 'c'.repeat(300) }).lead.street.length, 120, 'Strasse auf 120 Zeichen (wie die Datenbank)');
eq(R.checkPayload({ ...good, name: 'Erika\u0000‮Muster' }).lead.name, 'ErikaMuster', 'Steuerzeichen und Richtungszeichen entfernt');
ok('error' in R.checkPayload({ ...good, photos: ['a', 'b', 'c', 'd'] }), 'Mehr als 3 Fotos → Hinweis');
ok('error' in R.checkPayload({ ...good, photos: ['x'.repeat(2_200_000)] }), 'Zu grosses Foto → Hinweis');
eq(R.checkPayload({ ...good, photos: ['abc', 5, null] }).photos, ['abc'], 'Nur Text als Foto');
eq(R.imageKind(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'jpg', 'JPEG erkannt');
eq(R.imageKind(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0])), 'png', 'PNG erkannt');
eq(R.imageKind(new TextEncoder().encode('<svg onload=alert(1)>')), null, 'SVG/HTML als Foto abgelehnt');
eq(R.clientIp(new Map([['x-forwarded-for', '203.0.113.5, 10.0.0.1']])), '203.0.113.5', 'IP: erste Adresse aus X-Forwarded-For');
const om = R.officeMail(c.lead, 'Muster AG', 2, 'https://trick2.com/m/anfragen');
ok(om.subject === 'Neue Anfrage: Wespen / Hornissen · Erika Muster, Winterthur', 'Mail ans Büro: Betreff mit Problem, Name und Ort');
ok(/Telefon: 079 555 12 34/.test(om.text) && /Fotos: 2/.test(om.text) && /Herkunft: Google Ads \(Klick\)/.test(om.text) && /trick2\.com\/m\/anfragen/.test(om.text), 'Mail ans Büro: Telefon, Fotos, Herkunft, Link');
const cm = R.confirmMail(c.lead, 'Muster AG', '052 000 00 00');
ok(cm.subject === 'Ihre Anfrage bei Muster AG' && /Guten Tag Erika Muster/.test(cm.text) && /052 000 00 00/.test(cm.text) && !/Herkunft/.test(cm.text), 'Bestätigung: Anrede, Telefon der Firma, ohne interne Herkunft');
eq(R.LIMITS, { perIpHour: 5, perCompanyDay: 300, confirmPerEmailDay: 3 }, 'Grenzen gegen Missbrauch');

// ---------- Brett: Reihenfolge ----------
const lead = (id, sort, created = '2026-12-01T10:00:00Z', extra = {}) => ({ id, sort, created_at: created, status: 'neu', source: 'website', value: null, ...extra });
const col = [lead('a', -3000), lead('b', -2000), lead('c', -1000)];
ok(L.sortAt(col, 0) < -3000, 'Ganz oben ablegen: kleiner als die erste Karte');
ok(L.sortAt(col, 3) > -1000, 'Ganz unten ablegen: grösser als die letzte Karte');
eq(L.sortAt(col, 1), -2500, 'Dazwischen: Mitte zwischen den Nachbarn');
eq(L.sortAt([], 0, 1_700_000_000_000), -1_700_000_000, 'Leere Spalte: wie eine neue Anfrage (zuoberst)');
ok(L.needsRenumber([lead('a', 5), lead('b', 5)], 1) && !L.needsRenumber(col, 1) && !L.needsRenumber(col, 0), 'Gleiche Werte → Spalte neu nummerieren');
eq([lead('x', 0, '2026-12-01T10:00:00Z'), lead('y', 0, '2026-12-02T10:00:00Z'), lead('z', -5)].sort(L.byBoard).map((x) => x.id), ['z', 'y', 'x'], 'Brett: eigene Reihenfolge, sonst neueste zuerst');
ok(L.topSort(2_000_000_000_000) < L.topSort(1_000_000_000_000), 'Neuere Anfragen erscheinen weiter oben');

// ---------- Texte ----------
eq(L.slugFrom('Verminex Pest Control GmbH'), 'verminex-pest-control', 'Link-Name aus Firmenname (ohne GmbH)');
eq(L.slugFrom('Müller & Söhne AG'), 'mueller-soehne', 'Link-Name: Umlaute, & und AG');
eq(L.slugFrom('AG'), 'anfrage', 'Link-Name aus zu kurzem Namen');
ok(L.validSlug('muster') && !L.validSlug('-muster') && !L.validSlug('mu--ster') && !L.validSlug('ab') && !L.validSlug('Muster'), 'validSlug: Regeln wie in der Datenbank');
eq(L.valueText({ value: 290, invoice_id: null, status: 'neu' }, (n) => `Fr. ${n}`), 'ca. Fr. 290', 'Betrag ohne Offerte: «ca.»');
eq(L.valueText({ value: 290, invoice_id: 'x', status: 'offerte' }, (n) => `Fr. ${n}`), 'Fr. 290', 'Betrag aus der Offerte: ohne «ca.»');
eq(L.who({ name: 'Erika Muster', org: 'Hotel Krone' }), 'Hotel Krone', 'Karte zeigt die Firma, sonst den Namen');
const now = Date.parse('2026-12-05T12:00:00');
eq(L.ago('2026-12-05T11:56:00', now), 'vor 4 Min.', 'ago: Minuten');
eq(L.ago('2026-12-04T12:00:00', now), 'gestern', 'ago: gestern');
ok(/Supabase/.test(L.privacyText('Muster AG')) && /Zürich/.test(L.privacyText('Muster AG')) && /30 Tage/.test(L.privacyText('Muster AG')) && /keine Cookies/.test(L.privacyText('Muster AG')), 'Datenschutz-Text: Speicherort Zürich, 30 Tage, keine Cookies');
eq(L.defaultProblems('Schädlingsbekämpfung').slice(0, 2), ['Wespen / Hornissen', 'Mäuse / Ratten'], 'Probleme passend zur Branche');

// ---------- Kennzahlen und Auswertung ----------
const day = '2026-12-05';
const leads = [
  lead('1', 0, '2026-12-01T09:00:00', { source: 'google_ads', status: 'gewonnen', value: 500 }),
  lead('2', 0, '2026-12-02T09:00:00', { source: 'google_ads', status: 'verloren', value: 300 }),
  lead('3', 0, '2026-12-03T09:00:00', { source: 'google_ads', status: 'neu', value: 200 }),
  lead('4', 0, '2026-12-03T09:00:00', { source: 'google_ads', status: 'offerte', value: 1000 }),
  lead('5', 0, '2026-12-04T09:00:00', { source: 'empfehlung', status: 'gewonnen', value: 1500 }),
  lead('6', 0, '2026-11-20T09:00:00', { source: 'facebook', status: 'gewonnen', value: 280 }),
  lead('7', 0, '2026-11-21T09:00:00', { source: 'website', status: 'kontaktiert', value: null })
];
const costs = [{ month: '2026-12-01', source: 'google_ads', amount: 400 }, { month: '2026-11-01', source: 'facebook', amount: 120 }, { month: '2026-12-01', source: 'facebook', amount: 0 }];
const k = L.kpis(leads, day);
eq([k.neu, k.open, k.monthLabel, k.wonOf, k.offers], [1, 2, 'Dezember', [2, 5], 1000], 'Kennzahlen: neu, in Bearbeitung, gewonnen im Monat, offene Offerten');
const p = L.period('monat', day);
eq([p.label, p.months], ['Dezember 2026', ['2026-12']], 'Zeitraum Monat');
eq(L.period('vormonat', '2026-01-10').months, ['2025-12'], 'Vormonat über den Jahreswechsel');
eq(L.period('quartal', day).months, ['2026-10', '2026-11', '2026-12'], 'Quartal');
eq(L.period('jahr', day).months.length, 12, 'Jahr: 12 Monate');
const st = L.sourceStats(leads, costs, p);
const g = st.rows.find((r) => r.source === 'google_ads');
eq([g.cost, g.count, g.won, g.revenue, g.perLead, g.roi], [400, 4, 1, 500, 100, 1.3], 'Google Ads im Dezember: Kosten, Anfragen, Aufträge, Umsatz, Kosten pro Anfrage, ROI');
const e = st.rows.find((r) => r.source === 'empfehlung');
eq([e.cost, e.perLead, e.roi, e.revenue], [0, null, null, 1500], 'Empfehlung: ohne Werbekosten kein ROI');
eq([st.total.cost, st.total.count, st.total.won, st.total.revenue, st.total.perLead, st.total.roi], [400, 5, 2, 2000, 100, 5], 'Total: Kosten pro Anfrage nur aus Kanälen mit Werbung, ROI = Umsatz ÷ Werbekosten');
eq(st.rows[0].source, 'google_ads', 'Teuerster Kanal zuoberst');
const q = L.sourceStats(leads, costs, L.period('quartal', day));
eq([q.total.cost, q.total.count, q.rows.find((r) => r.source === 'facebook').roi], [520, 7, 2.3], 'Quartal: Facebook 280 ÷ 120 = 2.3 ×');
eq(L.winRate(leads, p.months), 67, 'Gewinnquote: gewonnen ÷ entschieden (2 von 3)');
eq(L.winRate([], p.months), null, 'Gewinnquote ohne Entscheide: leer');
eq(L.perMonth(leads, day, 3).map((x) => [x.label, x.count]), [['Okt', 0], ['Nov', 2], ['Dez', 5]], 'Anfragen pro Monat');

console.log(fails ? `\n${fails} Fehler` : '\nAlle Prüfungen zu «Anfragen» bestanden.');
process.exit(fails ? 1 : 0);
