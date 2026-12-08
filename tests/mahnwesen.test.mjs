// Mahnwesen: Stufen (Erinnerung, 1. und 2. Mahnung, Betreibung prüfen), Fristen, Gebühren, Texte.
// Start: node tests/mahnwesen.test.mjs
import ts from 'typescript';
import { readFileSync } from 'node:fs';

const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const js = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const M = await import(url(js(src('../src/modules/buchhaltung/dunning.ts'))));

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)})`);

const S = M.DUN_DEFAULT;
eq(M.dunSettings(null), S, 'Standard: 5 Tage, Frist 10 Tage, Gebühren 0 / 20 / 30');
eq(M.dunSettings({ dun_days: '0', dun_fee2: 15, dun_fee3: null }), { ...S, dun_days: 0, dun_fee2: 15 }, 'Eigene Einstellungen, leere Felder mit Standard');
eq([1, 2, 3, 0].map((l) => M.feeFor(l, S)), [0, 20, 30, 0], 'Gebühr pro Stufe');
eq(M.addDays('2026-12-28', 10), '2027-01-07', 'Frist über den Jahreswechsel');
eq([M.daysOver('2026-12-01', '2026-12-08'), M.daysOver('2026-12-10', '2026-12-08'), M.daysOver(null, '2026-12-08')], [7, -2, 0], 'Tage über der Fälligkeit');

const inv = (o = {}) => ({ kind: 'rechnung', status: 'versendet', due_date: '2026-11-20', dunning_level: 0, dunning_due: null, ...o });
eq(M.nextStep(inv(), '2026-11-25', S), null, 'Fälligkeit + 5 Tage: noch keine Erinnerung');
eq(M.nextStep(inv(), '2026-11-26', S), { level: 1, since: '2026-11-25' }, 'Danach: Zahlungserinnerung');
eq(M.nextStep(inv({ dunning_level: 1, dunning_due: '2026-12-05' }), '2026-12-05', S), null, 'Frist der Erinnerung läuft noch');
eq(M.nextStep(inv({ dunning_level: 1, dunning_due: '2026-12-05' }), '2026-12-06', S), { level: 2, since: '2026-12-05' }, 'Frist vorbei: 1. Mahnung');
eq(M.nextStep(inv({ dunning_level: 2, dunning_due: '2026-12-16' }), '2026-12-20', S), { level: 3, since: '2026-12-16' }, 'Dann 2. Mahnung');
eq(M.nextStep(inv({ dunning_level: 3, dunning_due: '2026-12-30' }), '2027-01-02', S), { level: 'betreibung', since: '2026-12-30' }, 'Nach der 2. Mahnung: Betreibung prüfen');
eq([M.nextStep(inv({ status: 'bezahlt' }), '2027-01-01', S), M.nextStep(inv({ status: 'entwurf' }), '2027-01-01', S), M.nextStep(inv({ kind: 'offerte' }), '2027-01-01', S), M.nextStep(inv({ due_date: null }), '2027-01-01', S)], [null, null, null, null], 'Bezahlt, Entwurf, Offerte, ohne Fälligkeit: nichts');
eq(M.nextStep(inv({ dunning_level: 2, dunning_due: null }), '2026-12-01', S), { level: 3, since: '2026-11-20' }, 'Stufe ohne Frist: ab Fälligkeit');
eq(M.nextStep(inv(), '2026-11-21', { ...S, dun_days: 0 }), { level: 1, since: '2026-11-20' }, 'Erinnerung gleich nach der Fälligkeit (0 Tage)');
eq(M.newDue('2026-12-08', S), '2026-12-18', 'Neue Frist: heute + 10 Tage');
eq(M.newDue('2026-12-08', { ...S, dun_terms: 0 }), '2026-12-09', 'Frist mindestens 1 Tag');

const chf = (n) => `Fr. ${n.toFixed(2)}`, ch = (s) => s.split('-').reverse().join('.');
const o = { number: 'R-2026-038', date: '2026-10-24', due: '2026-11-23', newDue: '2026-12-18', open: 257.8, fees: 20, chf, ch };
const t1 = M.dunText(1, { ...o, fees: 0 }), t2 = M.dunText(2, o), t3 = M.dunText(3, { ...o, fees: 50 });
ok(t1.includes('Vielleicht ist sie untergegangen') && !t1.includes('Mahngebühr') && t1.includes('18.12.2026'), 'Erinnerung: freundlich, ohne Gebühr, neue Frist');
ok(t2.includes('Trotz unserer Zahlungserinnerung') && t2.includes('Fr. 20.00 Mahngebühren') && t2.includes('Fr. 257.80'), '1. Mahnung: offener Betrag und Gebühr');
ok(t3.includes('letztmals') && t3.includes('Betreibung') && t3.includes('Fr. 50.00'), '2. Mahnung: letzte Frist, Hinweis auf Betreibung');

console.log(fails ? `\n${fails} Prüfungen fehlgeschlagen` : '\nAlle Prüfungen zum Mahnwesen bestanden.');
process.exit(fails ? 1 : 0);
