// Vorlagen für Offerten und Rechnungen: Vorlage aus einem Beleg (MWST und Frist nur, wenn sie vom Standard abweichen),
// Vorlage in einen Beleg übernehmen (Frist ab Belegdatum), eindeutige Namen und Namensvorschlag, Kurzbeschreibung.
// Start: node tests/vorlagen.test.mjs
import ts from 'typescript';
import { readFileSync } from 'node:fs';

const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const js = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const V = await import(url(js(src('../src/modules/buchhaltung/vorlagen.ts'))));

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)})`);

const st = { payment_days: 20, vat_rate: 8.1 };
// ---------- Standard ----------
eq([V.defaultDays('rechnung', st), V.defaultDays('offerte', st), V.defaultDays('rechnung', null)], [20, 30, 30], 'Frist: Rechnung aus den Einstellungen, Offerte 30 Tage, ohne Einstellungen 30');
eq([V.defaultVat(st), V.defaultVat(null), V.defaultVat({ vat_rate: 0 })], [8.1, 8.1, 0], 'MWST aus den Einstellungen (auch 0 %)');
eq([V.daysBetween('2026-12-10', '2027-01-09'), V.daysBetween('2024-02-28', '2024-03-01'), V.daysBetween('2026-03-28', '2026-03-30')], [30, 2, 2], 'Tage zwischen zwei Daten (Jahreswechsel, Schaltjahr, Sommerzeit)');
eq([V.plusDays('2026-12-10', 30), V.plusDays('2024-02-28', 1), V.plusDays('2026-10-24', 2)], ['2027-01-09', '2024-02-29', '2026-10-26'], 'Tage dazuzählen');

// ---------- Positionen ----------
const secs = new Set(['s1']);
eq(V.cleanLines([{ text: ' Kontrolle ', qty: '2', unit: 'Std.', price: '120.50' }, { text: '   ', qty: 1, unit: 'Stk.', price: 5 }, { text: 'Netz', qty: 1, unit: 'Stk.', price: 9, sec: 's1' }, { text: 'Alt', qty: 1, unit: 'Stk.', price: 1, sec: 'weg' }], secs),
  [{ text: ' Kontrolle ', qty: 2, unit: 'Std.', price: 120.5 }, { text: 'Netz', qty: 1, unit: 'Stk.', price: 9, sec: 's1' }, { text: 'Alt', qty: 1, unit: 'Stk.', price: 1 }],
  'Leere Positionen weg, Zahlen als Zahl, Abschnitt nur, wenn es ihn gibt');

// ---------- Aus einem Beleg ----------
const inv = { kind: 'rechnung', title: '  Kontrolle Januar ', lines: [{ text: 'Kontrolle', qty: 1, unit: 'Pauschal', price: 290 }], vat_rate: 8.1, date: '2026-12-10', due_date: '2026-12-30', notes: '  ' };
eq(V.fromDoc(inv, st, secs, null), { kind: 'rechnung', title: 'Kontrolle Januar', lines: [{ text: 'Kontrolle', qty: 1, unit: 'Pauschal', price: 290 }], vat_rate: null, due_days: null, notes: null, layout: null },
  'Standard-MWST und Standard-Frist bleiben leer (später gilt der dann aktuelle Standard)');
const t2 = V.fromDoc({ ...inv, vat_rate: '2,6'.replace(',', '.'), due_date: '2026-12-20', notes: 'Danke' }, st, secs, null);
eq([t2.vat_rate, t2.due_days, t2.notes], [2.6, 10, 'Danke'], 'Abweichende MWST und Frist werden festgehalten');
eq(V.fromDoc({ ...inv, due_date: null }, st, secs, null).due_days, null, 'Ohne Fälligkeit keine Frist');
eq(V.fromDoc({ ...inv, due_date: '2026-12-01' }, st, secs, null).due_days, null, 'Fälligkeit vor dem Datum: keine Frist');
const lay = { pages: [{ id: 'p', sections: [{ id: 't', kind: 'total' }] }] };
eq(V.fromDoc(inv, st, secs, lay).layout, null, 'Rechnungen haben keine Gestaltung');
eq(V.fromDoc({ ...inv, kind: 'offerte', due_date: '2027-01-09' }, st, secs, lay), { kind: 'offerte', title: 'Kontrolle Januar', lines: inv.lines, vat_rate: null, due_days: null, notes: null, layout: lay }, 'Offerte: Gestaltung mit, 30 Tage gültig = Standard');

// ---------- In einen Beleg übernehmen ----------
const tpl = { kind: 'rechnung', title: 'Wespenbekämpfung', lines: [{ text: 'Wespennest', qty: 1, unit: 'Pauschal', price: 290 }], vat_rate: null, due_days: null, notes: 'Danke' };
const doc = { kind: 'rechnung', title: '', date: '2026-12-10' };
eq(V.applyTemplate(doc, tpl, st), { title: 'Wespenbekämpfung', lines: tpl.lines, notes: 'Danke', vat_rate: 8.1, due_date: '2026-12-30' }, 'Titel, Positionen, Bemerkung; MWST und Frist aus den Einstellungen');
const a2 = V.applyTemplate({ ...doc, title: 'Eigener Titel', date: '2027-01-31' }, { ...tpl, title: null, vat_rate: 0, due_days: 10, notes: null }, st);
eq([a2.title, a2.vat_rate, a2.due_date, a2.notes], ['Eigener Titel', 0, '2027-02-10', null], 'Ohne Titel in der Vorlage bleibt der eigene; MWST 0 % und 10 Tage ab Belegdatum');
const a3 = V.applyTemplate(doc, tpl, st); a3.lines[0].price = 1;
eq(tpl.lines[0].price, 290, 'Positionen sind Kopien (die Vorlage ändert sich nicht)');
eq(V.applyTemplate({ kind: 'offerte', title: '', date: '2026-12-10' }, { ...tpl, kind: 'offerte' }, st, lay).layout, lay, 'Offerte: Gestaltung übernommen');
ok(!('layout' in V.applyTemplate(doc, tpl, st, lay)), 'Rechnung: keine Gestaltung');
eq(V.applyTemplate(doc, { ...tpl, lines: null }, st).lines, [], 'Vorlage ohne Positionen: leere Liste');

// ---------- Namen ----------
const list = [{ id: '1', kind: 'rechnung', name: 'Wespennest' }, { id: '2', kind: 'offerte', name: 'Monitoring' }, { id: '3', kind: 'rechnung', name: 'Monitoring' }, { id: '4', kind: 'rechnung', name: 'Monitoring (2)' }];
eq(V.findByName(list, 'rechnung', '  wespenNEST ')?.id, '1', 'Name gefunden ohne Rücksicht auf Gross- und Kleinschreibung und Leerzeichen');
eq(V.findByName(list, 'offerte', 'Wespennest'), undefined, 'Andere Art zählt nicht');
eq(V.findByName(list, 'rechnung', 'Wespennest', '1'), undefined, 'Die Vorlage selbst zählt beim Umbenennen nicht');
eq([V.suggestName(list, 'rechnung', 'Wespennest'), V.suggestName(list, 'rechnung', 'Monitoring'), V.suggestName(list, 'offerte', ''), V.suggestName([], 'rechnung', null)],
  ['Wespennest (2)', 'Monitoring (3)', 'Offerte', 'Rechnung'], 'Namensvorschlag: Titel, sonst Art; vergeben → (2), (3)');
eq(V.suggestName([], 'offerte', 'x'.repeat(100)).length, 72, 'Vorschlag gekürzt (Platz für « (2)»)');

// ---------- Kurzbeschreibung ----------
eq(V.summary({ kind: 'rechnung', lines: [1, 2].map(() => ({})), layout: null, due_days: 10 }), '2 Positionen · zahlbar in 10 Tagen', 'Rechnung mit Frist');
eq(V.summary({ kind: 'offerte', lines: [{}], layout: { pages: [{}, {}] }, due_days: 60 }), '1 Position · 2 Seiten gestaltet · 60 Tage gültig', 'Offerte mit zwei Seiten');
eq(V.summary({ kind: 'offerte', lines: [], layout: { pages: [{}] }, due_days: null }), '0 Positionen · gestaltet', 'Offerte mit einer gestalteten Seite');

console.log(fails ? `\n${fails} Prüfung(en) fehlgeschlagen` : '\nAlles ok');
process.exit(fails ? 1 : 0);
