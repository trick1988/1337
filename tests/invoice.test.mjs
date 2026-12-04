// Rechnungslogik: Beträge, Rundung, IBAN, Referenzen, Inhalt des Swiss QR Code
// Start: node tests/invoice.test.mjs
import ts from 'typescript';
import { readFileSync } from 'node:fs';

// TypeScript-Quellen ohne Build laden (invoice.ts braucht nur daysUntil aus format.ts)
const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const js = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const format = url(js(src('../src/lib/format.ts')));
const m = await import(url(js(src('../src/modules/buchhaltung/invoice.ts')).replace("'../../lib/format'", `'${format}'`)));

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)})`);

// Beträge
const t = m.totals({ lines: [{ text: 'Arbeitszeit', qty: 1.5, unit: 'Std.', price: 125 }, { text: 'Anfahrt', qty: 1, unit: 'Pauschal', price: 45 }], vat_rate: 8.1 });
eq(t, { net: 232.5, vat: 18.83, rounding: 0.02, total: 251.35 }, 'Netto, MWST 8.1 %, Rundung auf 5 Rappen');
eq(m.totals({ lines: [{ text: 'x', qty: '2', unit: '', price: '0.1' }], vat_rate: '0' }).total, 0.2, 'Zahlen als Text (während der Eingabe)');
eq(m.totals({ lines: [], vat_rate: 8.1 }).total, 0, 'Leerer Beleg = 0');
eq(m.r05(10.024), 10, 'r05 abrunden');
eq(m.r05(10.025), 10.05, 'r05 aufrunden');

// IBAN
ok(m.validIban('CH93 0076 2011 6238 5295 7'), 'Gültige IBAN');
ok(!m.validIban('CH93 0076 2011 6238 5295 8'), 'Falsche Prüfziffer erkannt');
ok(!m.validIban('DE89 3704 0044 0532 0130 00'), 'Nur CH/LI');
ok(m.isQrIban('CH44 3199 9123 0008 8901 2'), 'QR-IBAN erkannt (IID 31999)');
ok(!m.isQrIban('CH93 0076 2011 6238 5295 7'), 'Normale IBAN ist keine QR-IBAN');

// Referenzen (Beispiele aus den Swiss Payment Standards / ISO 11649)
eq(m.mod10('21000000000313947143000901'), '7', 'Modulo 10 rekursiv (QR-Referenz-Beispiel)');
eq(m.scorReference('539007547034'), 'RF18539007547034', 'Creditor Reference RF18…');
const qrr = m.qrReference('R-2026-043');
ok(qrr.length === 27 && /^\d+$/.test(qrr) && m.mod10(qrr.slice(0, 26)) === qrr[26], 'QR-Referenz 27 Stellen mit Prüfziffer (' + qrr + ')');
eq(m.formatRef('RF18539007547034'), 'RF18 5390 0754 7034', 'RF-Referenz in Vierergruppen');
eq(m.scorReference('R-2026-043').startsWith('RF'), true, 'RF-Referenz aus Rechnungsnummer');

// Adressen
eq(m.splitAddress('Tössfeldstrasse 30, 8406 Winterthur'), { street: 'Tössfeldstrasse', building: '30', zip: '8406', city: 'Winterthur' }, 'Firmenadresse zerlegen');
eq(m.splitAddress('Bahnhofplatz 2a'), { street: 'Bahnhofplatz', building: '2a', zip: '', city: '' }, 'Strasse mit Hausnummer 2a');
eq(m.splitAddress('Postfach'), { street: 'Postfach', building: '', zip: '', city: '' }, 'Ohne Hausnummer');

// QR-Inhalt
const cred = { name: 'Muster Schädlingsbekämpfung AG', street: 'Tössfeldstrasse', building: '30', zip: '8406', city: 'Winterthur', country: 'CH' };
const debt = { name: 'Immobilien Verwaltung Beispiel AG', street: 'Bahnhofplatz', building: '2', zip: '8400', city: 'Winterthur', country: 'CH' };
const bill = m.qrBill({ iban: 'CH93 0076 2011 6238 5295 7', creditor: cred, amount: 251.35, debtor: debt, number: 'R-2026-043', message: 'Rechnung R-2026-043 – Wespennest' });
const lines = m.qrPayload(bill).split('\r\n');
eq(lines.length, 31, '31 Elemente');
eq(lines.slice(0, 5), ['SPC', '0200', '1', 'CH9300762011623852957', 'S'], 'Kopf, IBAN ohne Leerzeichen, Adresstyp S');
eq(lines.slice(18, 20), ['251.35', 'CHF'], 'Betrag mit 2 Dezimalen, CHF');
eq(lines[27], 'SCOR', 'Normale IBAN: Creditor Reference');
eq(lines[29], 'Rechnung R-2026-043 - Wespennest', 'Mitteilung ohne unerlaubte Zeichen (– wird -)');
eq(lines[30], 'EPD', 'Trailer EPD');
const b2 = m.qrBill({ iban: 'CH44 3199 9123 0008 8901 2', creditor: cred, amount: null, debtor: null, number: 'R-2026-001', message: '' });
const l2 = m.qrPayload(b2).split('\r\n');
eq([l2[18], l2[20], l2[27]], ['', '', 'QRR'], 'Ohne Betrag und Schuldner; QR-IBAN verlangt QR-Referenz');

console.log(fails ? `\n${fails} Fehler` : '\nRechnungslogik ok');
process.exit(fails ? 1 : 0);
