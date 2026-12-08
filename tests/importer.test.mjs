// Bestelllisten einlesen: Zeilen aus Foto/PDF/Text, CSV, Excel (.xlsx) und Zuordnung zu den Lagerartikeln.
// Start: node tests/importer.test.mjs
import ts from 'typescript';
import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';

const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const js = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const m = await import('data:text/javascript;base64,' + Buffer.from(js(src('../src/modules/lager/importer.ts'))).toString('base64'));

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)})`);
const pick = (r) => r && { qty: r.qty, unit: r.unit, sku: r.sku, name: r.name, price: r.price };

// ---------- Einzelne Zeilen ----------
eq(pick(m.parseLine('5 Stk Köderbox mittel')), { qty: 5, unit: 'Stk.', sku: null, name: 'Köderbox mittel', price: null }, 'Menge und Einheit vorne');
eq(pick(m.parseLine('10x Rattenköder Paste 300g')), { qty: 10, unit: 'Stk.', sku: null, name: 'Rattenköder Paste 300g', price: null }, '«10x» vorne, Gewicht bleibt in der Bezeichnung');
eq(pick(m.parseLine('3 x Tunnelfalle')), { qty: 3, unit: 'Stk.', sku: null, name: 'Tunnelfalle', price: null }, '«3 x» vorne');
eq(pick(m.parseLine('Klebefalle Schaben 20 Stk')), { qty: 20, unit: 'Stk.', sku: null, name: 'Klebefalle Schaben', price: null }, 'Menge und Einheit hinten');
eq(pick(m.parseLine('2 Karton Wespenschaum 500 ml')), { qty: 2, unit: 'Karton', sku: null, name: 'Wespenschaum 500 ml', price: null }, 'Karton, ml bleibt in der Bezeichnung');
eq(pick(m.parseLine('Art.-Nr. BOX-M Köderbox mittel 12 Stk 11.90 142.80')), { qty: 12, unit: 'Stk.', sku: 'BOX-M', name: 'Köderbox mittel', price: 11.9 }, 'Artikelnummer, Menge, Preis und Betrag');
eq(pick(m.parseLine('1. 10234 Köderblock 20 g 3 Pak. 8.50 25.50')), { qty: 3, unit: 'Pack', sku: '10234', name: 'Köderblock 20 g', price: 8.5 }, 'Positionsnummer, Nummer, Menge hinten');
eq(pick(m.parseLine('4 Schabengel 30 g à CHF 24.00')), { qty: 4, unit: null, sku: null, name: 'Schabengel 30 g', price: 24 }, 'Menge ohne Einheit, Preis mit «à CHF»');
eq(pick(m.parseLine('Nitril-Handschuhe Gr. L | 6 | 12.00 | 72.00')), { qty: 6, unit: null, sku: null, name: 'Nitril-Handschuhe Gr. L', price: 12 }, 'Tabellenzeile aus einem Foto (Striche als Spalten)');
eq(pick(m.parseLine("Köderblock 25 ppm, 10 kg 12 Eimer 89.00 1'068.00")), { qty: 12, unit: 'Eimer', sku: null, name: 'Köderblock 25 ppm, 10 kg', price: 89 }, 'Tausender mit Apostroph');
eq(pick(m.parseLine('Köderbox gross')), { qty: 1, unit: null, sku: null, name: 'Köderbox gross', price: null }, 'Nur Bezeichnung: Menge 1');
eq(pick(m.parseLine('Tunnelfalle Typ 2')), { qty: 1, unit: null, sku: null, name: 'Tunnelfalle Typ 2', price: null }, '«Typ 2» ist keine Menge');
eq(pick(m.parseLine('Wespenschaum 500 ml 12')), { qty: 12, unit: null, sku: null, name: 'Wespenschaum 500 ml', price: null }, 'Füllmenge in der Bezeichnung, Menge hinten');
eq(pick(m.parseLine('5 BOX-K Köderbox klein')), { qty: 5, unit: null, sku: 'BOX-K', name: 'Köderbox klein', price: null }, 'Zahl vor der Artikelnummer ohne weitere Menge: das ist die Menge');
eq(m.parseLine('IS-400 Insektenspray Universal 400 mi 6 8.90 53.40', true)?.name, 'Insektenspray Universal 400 ml', 'Lesefehler «400 mi» wird zu «400 ml»');
eq(m.parseLine('Köderbox gross', true), null, 'Streng (Foto): Zeile ohne Zahl wird übergangen');
eq(pick(m.parseLine('TR-K T-Rex Schlagfalle klein 20')), { qty: 20, unit: null, sku: 'TR-K', name: 'T-Rex Schlagfalle klein', price: null }, 'Artikelnummer vorne, Menge hinten ohne Preis');
for (const line of ['Total CHF 120.00', 'Zwischensumme 508.00', 'MWST 8.1% 41.15', 'Bezeichnung Menge Preis Betrag', 'Tössfeldstrasse 30', '8406 Winterthur', 'info@lieferant.ch', 'Rechnung Nr. 2026-041', 'Datum 04.12.2026', 'Seite 1 von 2', 'Muster Handel AG, Industriestrasse 4, 8400 Winterthur', 'Postfach 120, 8401 Winterthur', '---------', 'CH93 0076 2011 6238 5295 7', 'IBAN CH93 0076 2011 6238 5295 7'])
  eq(m.parseLine(line, true), null, `Keine Position: «${line}»`);

// ---------- Ganzer Text (z. B. aus einem Foto) ----------
const photo = `Muster Handel AG
Industriestrasse 4
8400 Winterthur
Lieferschein 55123
Pos Art.-Nr. Bezeichnung Menge Preis Betrag
1 BOX-K Köderbox klein 30 7.50 225.00
2 SG-30 Schabengel 30 g 10 24.00 240.00
3 KF-200 Klebefalle Schaben 20 Stk 3.20 64.00
Zwischensumme 529.00
MWST 8.1 % 42.85
Total CHF 571.85`;
const rows = m.parseText(photo, true);
eq(rows.map((r) => [r.sku, r.name, r.qty]), [['BOX-K', 'Köderbox klein', 30], ['SG-30', 'Schabengel 30 g', 10], ['KF-200', 'Klebefalle Schaben', 20]], 'Lieferschein: drei Positionen, Kopf, Adresse und Summen übergangen');
eq(rows.map((r) => r.price), [7.5, 24, 3.2], 'Einzelpreise erkannt');

// ---------- CSV ----------
const csv = '﻿Artikelnummer;Bezeichnung;Menge;Einheit;Preis;Total\nBOX-G;Köderbox gross;5;Stk;24.50;122.50\n;"Rattenköder ""Paste"" 300 g";12;Pack;6,90;82.80\n;Summe;;;;205.30\n';
const t = m.parseCsv(csv);
eq(t.length, 4, 'CSV: vier Zeilen');
eq(t[2][1], 'Rattenköder "Paste" 300 g', 'CSV: Anführungszeichen');
eq(m.parseTable(t).map(pick), [
  { qty: 5, unit: 'Stk.', sku: 'BOX-G', name: 'Köderbox gross', price: 24.5 },
  { qty: 12, unit: 'Pack', sku: null, name: 'Rattenköder "Paste" 300 g', price: 6.9 }
], 'CSV mit Kopfzeile: Spalten erkannt, Summe übergangen');
eq(m.parseCsv('Menge,Artikel\n3,Tunnelfalle\n').length, 2, 'CSV mit Komma');
eq(m.parseTable(m.parseCsv('Anzahl\tArtikel\tArt-Nr\n2\tWespenschaum 500 ml\tWS-500\n')).map((r) => [r.qty, r.name, r.sku]), [[2, 'Wespenschaum 500 ml', 'WS-500']], 'Tabulator, Kopf in anderer Reihenfolge');
eq(m.parseTable([['3 Stk Tunnelfalle'], ['Köderbox klein 10 Stk']]).map((r) => [r.qty, r.name]), [[3, 'Tunnelfalle'], [10, 'Köderbox klein']], 'Tabelle ohne Kopfzeile: Zeilen wie Text');

// ---------- Excel ----------
function zip(files) {
  const parts = [], central = [];
  let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const nb = Buffer.from(name), data = deflateRawSync(Buffer.from(text));
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(text.length, 22); h.writeUInt16LE(nb.length, 26);
    parts.push(h, nb, data);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(text.length, 24); c.writeUInt16LE(nb.length, 28); c.writeUInt32LE(off, 42);
    central.push(c, nb);
    off += 30 + nb.length + data.length;
  }
  const cd = Buffer.concat(central), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(Object.keys(files).length, 8); e.writeUInt16LE(Object.keys(files).length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  const b = Buffer.concat([...parts, cd, e]);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
}
const shared = ['Artikel', 'Menge', 'Einheit', 'Köderbox mittel', 'Stk.', 'Tunnelfalle &amp; Zubehör'];
const xlsx = zip({
  '[Content_Types].xml': '<Types/>',
  'xl/sharedStrings.xml': `<sst>${shared.map((s) => `<si><t>${s}</t></si>`).join('')}</sst>`,
  'xl/worksheets/sheet1.xml': '<worksheet><sheetData>'
    + '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>'
    + '<row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2"><v>8</v></c><c r="C2" t="s"><v>4</v></c></row>'
    + '<row r="3"><c r="A3" t="s"><v>5</v></c><c r="C3" t="inlineStr"><is><t>Stk</t></is></c><c r="B3"><v>2.5</v></c></row>'
    + '</sheetData></worksheet>'
});
const xr = await m.readXlsx(xlsx);
eq(xr, [['Artikel', 'Menge', 'Einheit'], ['Köderbox mittel', '8', 'Stk.'], ['Tunnelfalle & Zubehör', '2.5', 'Stk']], 'Excel: Zellen, gemeinsame Texte, Spalten in falscher Reihenfolge');
eq(m.parseTable(xr).map((r) => [r.name, r.qty, r.unit]), [['Köderbox mittel', 8, 'Stk.'], ['Tunnelfalle & Zubehör', 2.5, 'Stk.']], 'Excel als Tabelle eingelesen');
let threw = '';
try { await m.readXlsx(new ArrayBuffer(40)); } catch (e) { threw = e.message; }
ok(threw.includes('lässt sich nicht lesen'), 'Kaputte Excel-Datei: verständliche Meldung');

// ---------- Zuordnung ----------
const items = [
  { id: 'kb', name: 'Köderblock 25 ppm, 10 kg', sku: 'KB-25-10', unit: 'Eimer' },
  { id: 'bk', name: 'Köderbox klein', sku: 'BOX-K', unit: 'Stk.' },
  { id: 'bm', name: 'Köderbox mittel', sku: 'BOX-M', unit: 'Stk.' },
  { id: 'bg', name: 'Köderbox gross', sku: 'BOX-G', unit: 'Stk.' },
  { id: 'tf', name: 'Tunnelfalle', sku: 'TF-01', unit: 'Stk.' },
  { id: 'trk', name: 'T-Rex Schlagfalle klein', sku: 'TR-K', unit: 'Stk.' },
  { id: 'trg', name: 'T-Rex Schlagfalle gross', sku: 'TR-G', unit: 'Stk.' },
  { id: 'sg', name: 'Schabengel 30 g', sku: 'SG-30', unit: 'Tube' },
  { id: 'ws', name: 'Wespenschaum 500 ml', sku: 'WS-500', unit: 'Dose' },
  { id: 'hs', name: 'Nitril-Handschuhe Gr. L', sku: 'HS-L', unit: 'Box' }
];
const row = (name, sku = null, raw = name) => ({ name, sku, raw });
const mt = (r, al) => { const x = m.matchRow(r, items, al); return [x.item?.id ?? null, x.how, x.sure]; };
eq(mt(row('Köderbox', 'box-m')), ['bm', 'nummer', true], 'Artikelnummer (Gross-/Kleinschreibung egal)');
eq(mt(row('irgendwas', null, '12 TF01 irgendwas')), ['tf', 'nummer', true], 'Artikelnummer irgendwo in der Zeile (ohne Bindestrich)');
eq(mt(row('Köderbox  Mittel')), ['bm', 'name', true], 'Gleicher Name (Leerzeichen, Gross/klein)');
eq(mt(row('Koederbox mittel')), ['bm', 'name', true], '«oe» statt «ö»');
eq(mt(row('Köderboxen mittel')), ['bm', 'name', true], 'Mehrzahl');
eq(mt(row('Köderbox mittl')), ['bm', 'name', true], 'Lesefehler im Foto');
eq(mt(row('Schabengel 30g')), ['sg', 'name', true], '«30g» = «30 g»');
eq(mt(row('Wespenschaum Spray 500ml')), ['ws', 'name', true], 'Zusatzwort in der Bestellung');
eq(mt(row('Schlagfalle T-Rex gross')), ['trg', 'name', true], 'Andere Wortreihenfolge, richtige Grösse');
eq(mt(row('Köderbox mittel Deckel Ersatz schwarz')), ['bm', 'name', false], 'Viele zusätzliche Wörter: zugeordnet, aber zum Prüfen markiert');
eq(m.matchRow(row('Köderbox klein', 'BOX-K'), [items[2]]).item, null, 'Nur «Köderbox mittel» im Lager: «Köderbox klein» ist ein anderer Artikel');
eq(m.matchRow(row('Köderbox klein'), [items[2], items[3]]).item, null, 'Andere Grösse (klein ≠ mittel, gross) wird nicht zugeordnet');
eq(mt(row('Wespenschaum 500 mi')), ['ws', 'name', true], 'Lesefehler «mi» statt «ml»');
eq(mt(row('Schabengel 50 g')), [null, null, false], 'Andere Packungsgrösse (50 g statt 30 g): nicht zuordnen');
eq(mt(row('Wespenschaum 750 ml')), [null, null, false], 'Andere Füllmenge: nicht zuordnen');
eq(mt(row('Insektenspray Universal')), [null, null, false], 'Unbekannter Artikel: neu anlegen');
eq(mt(row('Köderbox')), [mt(row('Köderbox'))[0], 'name', false], 'Nur «Köderbox»: unsicher (klein, mittel oder gross)');
eq(mt(row('Ratten-Box Gr. 2'), [{ item_id: 'bm', alias: m.aliasKey('Ratten-Box Gr. 2') }]), ['bm', 'gelernt', true], 'Gelernte Schreibweise des Lieferanten');
eq(mt(row('Ratten-Box Gr. 2'), [{ item_id: 'weg', alias: m.aliasKey('Ratten-Box Gr. 2') }])[1], null, 'Gelernte Schreibweise eines gelöschten Artikels zählt nicht');
eq(m.matchRow(row('Köderbox mittel'), []).item, null, 'Leeres Lager: alles neu');
eq(m.aliasKey('  Köderbox MITTEL 300g '), 'koderbox mittel 300 g', 'Schlüssel der gelernten Schreibweise');
eq(m.unitOf('Stück'), 'Stk.', 'Einheit «Stück»');
eq(m.unitOf('Pak.'), 'Pack', 'Einheit «Pak.»');
eq(m.unitOf('Liter'), 'l', 'Einheit «Liter»');
eq(m.unitOf('Gr.'), null, '«Gr.» ist keine Einheit');


// ---------- Ganzer Lieferschein aus der Texterkennung (schräges Handyfoto, echter Text von Tesseract) ----------
const doc1 = m.parseDoc(src('./fixtures/ocr-lieferschein-schraeg.txt'));
eq(doc1.rows.map((r) => [r.qty, r.unit, r.sku, r.name]), [[30, 'Stk.', '10234', 'Köderbox klein, schwarz'], [10, 'Stk.', 'SG-30', 'Schabengel 30 g'], [2, 'Karton', 'KF-200', 'Klebefalle Schaben'],
  [12, 'Dose', 'WS-500', 'Wespenschaum 500 ml'], [4, 'Box', 'NH-L', 'Nitril-Handschuhe Grösse L'], [6, 'Stk.', '15-400', 'Insektenspray Universal 400 ml']], 'Lieferschein: genau die 6 Positionen der Tabelle');
ok(doc1.table, 'Kopfzeile der Tabelle erkannt');
for (const junk of ['Gewerbestrasse 17', 'Ihre Bestellung', 'Gewicht', 'EAN 7612345000123', 'Zulassung CHZN2345', 'VE a 10 Stück', 'Box ä 100 Stück', 'Rückstand: 6 Stk folgen', 'Bitte prüfen Sie', 'IBAN', 'Herr Reto Meier'])
  ok(doc1.skipped.some((x) => x.includes(junk)) && !doc1.rows.some((r) => r.raw.includes(junk)), `Übergangen: «${junk}»`);
ok(!doc1.skipped.some((x) => /Artikel-Nr/.test(x)), 'Kopfzeile selbst gilt nicht als übergangene Zeile');
const noHead = m.parseDoc(src('./fixtures/ocr-lieferschein-schraeg.txt').replace(/^Pos\..*$/m, ''));
eq([noHead.table, noHead.rows.length], [false, 6], 'Ohne lesbare Kopfzeile: trotzdem nur die 6 Positionen (Zeilen ohne Menge übergangen)');
const doc2 = m.parseDoc(src('./fixtures/ocr-lieferschein-rabatt.txt'));
eq(doc2.rows.map((r) => [r.qty, r.unit, r.sku, r.price]), [[5, 'Pack', 'K-0815', 34.2], [2, 'Karton', 'HS-M', 12.5], [24, 'Stk.', 'FAL-12', 1.8], [1, 'Stk.', 'SPR-5', 89], [3, 'Rolle', 'AB-SC', 7.9]],
  'Lieferschein mit Menge vorne, Preisen und Rabatt: 5 Positionen, Warenwert und Versandkosten übergangen');
eq(doc2.rows[0].name, 'Köderblock 25 ppm 1 kg', 'Rabatt ohne %-Zeichen gehört nicht zur Bezeichnung, Nettopreis 34.20');
eq(pick(m.parseLine('2 Karton Absperrband 7.90 20% 12.64', true)), { qty: 2, unit: 'Karton', sku: null, name: 'Absperrband', price: 6.32 }, 'Rabatt mit %: Nettopreis pro Stück');
for (const line of ['VE à 10 Stück', 'Inhalt: 12 Stk', 'Charge L2611 haltbar bis 12.2028', 'Lieferdatum 05.12.2026', 'Datum: 04.12.2026', 'Rückstand 4 Stk folgen'])
  eq(m.parseLine(line, true), null, `Foto: keine Position «${line}»`);
eq(m.parseLine('X 10234 Köderbox klein 30 Stk', true)?.sku, '10234', 'Lesefehler «X» vor der Artikelnummer wird übergangen');
// Artikelnummer mit Lesefehler: «15-400» = «IS-400», «B0X-K» = «BOX-K» (eindeutig, aber «bitte prüfen»)
const stock2 = [{ id: 'is', name: 'Insektenspray 400 ml', sku: 'IS-400', unit: 'Stk.' }, { id: 'bx', name: 'Köderbox klein', sku: 'BOX-K', unit: 'Stk.' }, { id: 'sg', name: 'Schabengel', sku: 'SG-30', unit: 'Stk.' }];
eq((({ item, how, sure }) => [item?.id, how, sure])(m.matchRow({ name: 'Insektenspray Universal', sku: '15-400', raw: '6 15-400 Insektenspray Universal' }, stock2)), ['is', 'nummer', false], 'Artikelnummer «15-400» als «IS-400» erkannt, bitte prüfen');
eq(m.matchRow({ name: 'Box', sku: 'B0X-K', raw: 'B0X-K Box' }, stock2).item?.id, 'bx', '«B0X-K» als «BOX-K» erkannt');
eq(m.matchRow({ name: 'Gel', sku: 'SG-3O', raw: 'SG-3O Gel' }, stock2).item?.id, 'sg', '«SG-3O» als «SG-30» erkannt');

console.log(fails ? `\n${fails} Fehler` : '\nAlles ok');
process.exit(fails ? 1 : 0);
