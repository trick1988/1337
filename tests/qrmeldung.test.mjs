// Mängel per QR-Code melden (ohne Anmeldung): Prüfungen der Edge Function trick2-meldung (rules.ts) und
// Hilfen im Browser (src/modules/maengel/qr.ts): Link, Schlüssel, Eingaben, Ort, Plakattexte, Spam-Schutz.
// Start: node tests/qrmeldung.test.mjs
import ts from 'typescript';
import { readFileSync } from 'node:fs';

const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const js = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const R = await import(url(js(src('../supabase/functions/trick2-meldung/rules.ts'))));
const Q = await import(url(js(src('../src/modules/maengel/qr.ts'))));
const SQL = src('../supabase/migrations/0046_qr_meldung.sql');

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)})`);

// ---------- Schlüssel und Link ----------
const TOK = 'hxpkr4wdgm2tqa7c';
ok(Q.TOKEN_RE.test(TOK) && R.TOKEN.test(TOK), 'Schlüssel mit 16 Zeichen wird erkannt (Browser und Server)');
ok(!R.TOKEN.test('hxpkr4wdgm2tqa7') && !R.TOKEN.test('hxpkr4wdgm2tqa7cc') && !R.TOKEN.test('HXPKR4WDGM2TQA7C') && !R.TOKEN.test('hxpkr4wdgm2tqa0c') && !R.TOKEN.test('hxpkr4wdgm2tqa1c'),
  'Falsche Länge, Grossbuchstaben, 0 und 1 werden vom Server abgelehnt');
ok(String(Q.TOKEN_RE) === String(R.TOKEN), 'Browser und Server prüfen den Schlüssel gleich');
ok(SQL.includes("'^[a-z2-9]{16}$'"), 'Datenbank prüft den Schlüssel gleich');
ok(SQL.includes("'abcdefghjkmnpqrstuvwxyz23456789'"), 'Datenbank: Schlüssel ohne verwechselbare Zeichen (i, l, o, 0, 1)');
eq(Q.meldenUrl('https://trick2.com', TOK), 'https://trick2.com/melden/' + TOK, 'Link im QR-Code: trick2.com/melden/<schlüssel>');
eq(Q.meldenUrl('https://trick2.com/', TOK), 'https://trick2.com/melden/' + TOK, 'Schrägstrich am Ende der Adresse wird nicht verdoppelt');
eq(Q.meldenUrl('https://demo.example/app/#/m/maengel', TOK, true), 'https://demo.example/app/#/melden/' + TOK, 'Demo: Link mit #');
eq(Q.tokenOf('/melden/' + TOK), TOK, 'Pfad /melden/<schlüssel> wird erkannt');
eq(Q.tokenOf('/melden/' + TOK + '/'), TOK, 'Pfad mit Schrägstrich am Ende wird erkannt');
eq(Q.tokenOf('/melden/' + TOK.toUpperCase()), TOK, 'Grossgeschriebener Link (manche Scanner) wird klein gemacht');
eq(Q.tokenOf('/melden/abc'), null, 'Zu kurzer Schlüssel: keine Meldeseite');
eq(Q.tokenOf('/m/maengel'), null, 'Andere Seiten: keine Meldeseite');
eq(Q.tokenOf('/melden/' + TOK + '/x'), null, 'Pfad mit Zusatz: keine Meldeseite');

// ---------- Texte säubern ----------
eq(R.clean('  Lift \u0000 steht\u200b still  ', 120), 'Lift steht still', 'Steuerzeichen und unsichtbare Zeichen werden entfernt');
eq(R.clean('Zeile 1\r\n\r\n\r\n\r\nZeile 2', 2000, true), 'Zeile 1\n\nZeile 2', 'Beschreibung: höchstens eine Leerzeile');
eq(R.clean('A\nB', 100), 'A B', 'Titel: einzeilig');
eq(R.clean('x'.repeat(200), 120).length, 120, 'Zu lange Texte werden gekürzt');
eq(R.clean('😀'.repeat(5), 3), '😀😀😀', 'Kürzen trennt keine Zeichen (Emoji)');
eq(R.clean({ a: 1 }, 10), '', 'Kein Text: leer');
eq(R.clean(1234, 10), '1234', 'Zahl wird zu Text');

// ---------- Kontakt ----------
eq(R.contactError(''), null, 'Kontakt ist freiwillig');
eq(R.contactError('079 555 12 34'), null, 'Handynummer ist gültig');
eq(R.contactError('+41 79 555 12 34'), null, 'Nummer mit +41 ist gültig');
eq(R.contactError('sandra.huber@example.ch'), null, 'E-Mail ist gültig');
ok(!!R.contactError('sandra@'), 'Unvollständige E-Mail wird gemeldet');
ok(!!R.contactError('12345'), 'Zu kurze Nummer wird gemeldet');
ok(!!R.contactError('ruft mich an'), 'Text statt Nummer wird gemeldet');
for (const c of ['', '079 555 12 34', '+41 79 555 12 34', 'sandra.huber@example.ch', 'sandra@', '12345', 'ruft mich an'])
  ok(Q.contactError(c) === R.contactError(c), `Browser und Server prüfen den Kontakt gleich: «${c}»`);

// ---------- Meldung prüfen (Server) ----------
const base = { title: 'Lift steht still', description: 'Seit heute Morgen', category: 'Haustechnik', room: '2. OG', name: 'Sandra Huber', contact: '079 555 12 34', photos: [], website: '', t: 5000 };
const c = (x) => R.checkReport({ ...base, ...x });
eq(c({}).report, { title: 'Lift steht still', description: 'Seit heute Morgen', category: 'Haustechnik', room: '2. OG', name: 'Sandra Huber', contact: '079 555 12 34' }, 'Gültige Meldung wird übernommen');
ok(c({ website: 'https://spam.example' }).spam === true, 'Verstecktes Feld ausgefüllt: still verworfen');
ok(c({ t: 800 }).spam === true, 'In unter 2 Sekunden abgesendet: still verworfen');
ok(c({ t: 'x' }).spam === true && c({ t: undefined }).spam === true, 'Ohne Zeitangabe: still verworfen');
ok(c({ title: 'Gratis Kredit www.spam.example' }).spam === true, 'Link im Titel: still verworfen');
ok(c({ contact: 'https://spam.example' }).spam === true, 'Link im Kontakt: still verworfen');
ok(c({ description: 'Siehe Foto, wie auf https://hersteller.ch beschrieben' }).report, 'Link in der Beschreibung ist erlaubt');
eq(c({ title: ' a ' }).error, 'Bitte kurz beschreiben, was defekt ist.', 'Titel zu kurz: Hinweis');
eq(c({ contact: 'sandra@' }).error, 'Bitte die E-Mail-Adresse prüfen.', 'Falsche E-Mail: Hinweis');
eq(c({ photos: ['a', 'b', 'c', 'd'] }).error, 'Höchstens 3 Fotos.', 'Mehr als 3 Fotos: Hinweis');
eq(c({ photos: ['x'.repeat(2_100_000)] }).error, 'Ein Foto ist zu gross. Bitte ein kleineres wählen.', 'Zu grosses Foto: Hinweis');
eq(c({ photos: ['abc', '', 7, null] }).photos, ['abc'], 'Leere und falsche Fotoeinträge werden übergangen');
eq(c({ photos: 'abc' }).photos, [], 'Fotos kein Array: keine Fotos');
eq(c({ name: '', contact: '' }).report.name, '', 'Ohne Namen und Kontakt erlaubt');
eq(c({ title: 'x'.repeat(300) }).report.title.length, 120, 'Zu langer Titel wird gekürzt');

// ---------- Fotos und Adresse ----------
eq(R.imageKind(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0])), 'jpg', 'JPEG wird erkannt');
eq(R.imageKind(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])), 'png', 'PNG wird erkannt');
eq(R.imageKind(new Uint8Array([0x3c, 0x73, 0x76, 0x67, 0x20])), null, 'Anderes Format (z. B. SVG) wird abgelehnt');
eq(R.imageKind(new Uint8Array([])), null, 'Leere Datei wird abgelehnt');
const H = (o) => ({ get: (n) => o[n] ?? null });
eq(R.clientIp(H({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1' })), '203.0.113.7', 'Adresse: erste aus x-forwarded-for');
eq(R.clientIp(H({ 'cf-connecting-ip': '198.51.100.2', 'x-forwarded-for': '203.0.113.7' })), '198.51.100.2', 'Adresse: cf-connecting-ip geht vor');
eq(R.clientIp(H({})), 'unbekannt', 'Ohne Adresse: «unbekannt»');

// ---------- Fehlermeldungen nach aussen ----------
const raised = [...SQL.matchAll(/raise exception '([^']*)'/g)].map((m) => m[1]);
const shown = ['Bitte kurz beschreiben, was defekt ist.', 'Der Titel ist zu lang (höchstens 120 Zeichen).', 'Die Beschreibung ist zu lang (höchstens 2000 Zeichen).',
  'Die Angabe zum Ort ist zu lang (höchstens 80 Zeichen).', 'Der Name ist zu lang (höchstens 80 Zeichen).', 'Telefon oder E-Mail ist zu lang (höchstens 120 Zeichen).',
  'Dieser QR-Code ist nicht (mehr) aktiv.', 'Sie haben in der letzten Stunde schon mehrere Meldungen gesendet. Bitte später erneut versuchen.',
  'Heute sind hier schon sehr viele Meldungen eingegangen. Bitte morgen erneut versuchen oder die Verwaltung direkt kontaktieren.'];
for (const m of shown) ok(raised.includes(m) && R.publicError(m) === m, `Wird der meldenden Person gezeigt: «${m.slice(0, 40)}…»`);
for (const m of ['Kunde nicht gefunden.', 'Einsatzort nicht gefunden.', 'Diese Person gibt es in Ihrer Firma nicht (mehr).', 'Ungültige Anfrage.', 'Meldung nicht gefunden.'])
  eq(R.publicError(m), null, `Interne Meldung bleibt verborgen: «${m}»`);
eq(R.publicError('duplicate key value violates unique constraint "defects_no_key"'), null, 'Datenbankfehler bleibt verborgen');
eq(R.publicError(null), null, 'Ohne Meldung: allgemeiner Fehler');

// ---------- Prüfung im Browser ----------
const f = (x) => Q.formError({ title: 'Lift steht still', description: '', room: '', name: '', contact: '', photos: [], ...x });
eq(f({}), null, 'Browser: gültige Meldung');
eq(f({ title: '  ab ' }), 'Bitte kurz beschreiben, was defekt ist.', 'Browser: Titel zu kurz');
eq(f({ title: 'x'.repeat(121) }), 'Der Titel ist zu lang (höchstens 120 Zeichen).', 'Browser: Titel zu lang');
eq(f({ description: 'x'.repeat(2001) }), 'Die Beschreibung ist zu lang (höchstens 2000 Zeichen).', 'Browser: Beschreibung zu lang');
eq(f({ room: 'x'.repeat(81) }), 'Die Angabe zum Ort ist zu lang (höchstens 80 Zeichen).', 'Browser: Ort zu lang');
eq(f({ name: 'x'.repeat(81) }), 'Der Name ist zu lang (höchstens 80 Zeichen).', 'Browser: Name zu lang');
eq(f({ photos: ['a', 'b', 'c', 'd'] }), 'Höchstens 3 Fotos.', 'Browser: mehr als 3 Fotos');
eq(f({ contact: '123' }), 'Bitte Telefon (mit Vorwahl) oder E-Mail prüfen.', 'Browser: Kontakt prüfen');
for (const m of [f({ title: 'x'.repeat(121) }), f({ description: 'x'.repeat(2001) }), f({ room: 'x'.repeat(81) }), f({ name: 'x'.repeat(81) })])
  ok(raised.includes(m), `Browser und Datenbank melden gleich: «${m.slice(0, 30)}…»`);
eq(Q.MAX_PHOTOS, R.MAX_PHOTOS, 'Browser und Server: gleich viele Fotos');

// ---------- Ort der Meldung ----------
eq(Q.reportPlace('Industriestrasse 40, 8404 Winterthur', 'Garderoben', '  Herren-WC   1. OG '), 'Industriestrasse 40, 8404 Winterthur – Herren-WC 1. OG', 'Ort: Adresse des Meldepunkts und Angabe der Person');
eq(Q.reportPlace('Industriestrasse 40', 'Garderoben', ''), 'Industriestrasse 40', 'Ort: ohne Angabe nur die Adresse');
eq(Q.reportPlace('', 'Garderoben', 'Herren-WC'), 'Herren-WC', 'Ort: ohne Adresse nur die Angabe');
eq(Q.reportPlace('', ' Garderoben ', ''), 'Garderoben', 'Ort: ohne beides der Name des Meldepunkts');
eq(Q.reportPlace('x'.repeat(190), 'G', 'y'.repeat(30)).length, 200, 'Ort: höchstens 200 Zeichen');
ok(SQL.includes("concat_ws(' – '"), 'Datenbank setzt den Ort gleich zusammen');

// ---------- Plakat ----------
const P = Q.posterText('Facility Muster AG', 'Logistikzentrum – Garderoben und WC');
eq(P.title, 'Schaden oder Mangel entdeckt?', 'Plakat: Titel');
eq(P.steps.length, 3, 'Plakat: drei Schritte');
ok(P.footer.startsWith('Facility Muster AG') && /Notruf/.test(P.footer), 'Plakat: Firma und Hinweis auf den Notruf');
eq(P.point, 'Logistikzentrum – Garderoben und WC', 'Plakat: Name des Meldepunkts');
const all = JSON.stringify(P) + src('../src/pages/PublicDefect.tsx') + src('../src/modules/maengel/QrPoints.tsx') + src('../src/modules/maengel/posterPdf.ts');
ok(!all.includes('ß'), 'Schweizer Schreibweise: kein ß');
ok(!/Aussendienst/i.test(all), 'Kein «Aussendienst»');

console.log(fails ? `\n${fails} FEHLER` : '\nAlle Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
