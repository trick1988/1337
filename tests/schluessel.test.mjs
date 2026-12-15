// Schlüssel: Nummer, Arten, Status, wo der Schlüssel ist, Verlauf in Worten, überfällig, Kennzahlen, Filter (Status, Objekt, Suche ohne
// Umlaute, meine), Gruppen pro Objekt, Inventur-Text, Rückgabe-Vorschläge in Schweizer Zeit (Sommer/Winter), CSV (Excel, keine Formeln),
// QR-Adresse und Lesen von QR-Code oder Nummer – wie in 0039_schluessel.sql und im Demo.
// Start: node tests/schluessel.test.mjs
import ts from 'typescript';
import { readFileSync } from 'node:fs';

const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const js = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const wachbuch = url(js(src('../src/modules/wachbuch/wachbuch.ts')));
const K = await import(url(js(src('../src/modules/schluessel/schluessel.ts')).replace(/'\.\.\/wachbuch\/wachbuch(\.ts)?'/g, `'${wachbuch}'`)));

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)})`);

const ME = 'p-me', OTHER = 'p-2';
let n = 0;
const k = (o) => ({
  id: 'k' + ++n, company_id: 'c1', no: n, label: 'Schlüssel ' + n, kind: 'schluessel', qty: 1, customer_id: null, site_id: null, object_name: '', storage: '', notes: '',
  photo_path: null, status: 'da', holder_id: null, holder_name: '', out_at: null, due_at: null, checked_at: null, created_by: ME, created_at: '2026-12-01T08:00:00Z',
  updated_at: '2026-12-01T08:00:00Z', ...o
});
const NOW = Date.parse('2026-12-15T10:00:00Z'); // 11:00 Schweizer Zeit (Winter)

// ---------- Grundlagen ----------
eq(K.fmtKey(12), 'S-12', 'Nummer S-12');
eq(K.KINDS, ['schluessel', 'bund', 'badge', 'karte', 'fernbedienung', 'code', 'andere'], 'Sieben Arten wie in der Datenbank');
ok(K.KINDS.every((x) => typeof K.KIND[x] === 'string' && K.KIND[x].length > 2), 'Jede Art hat eine Bezeichnung');
eq(Object.keys(K.STATUS), ['da', 'aus', 'verloren', 'kunde'], 'Vier Status wie in der Datenbank');
ok(Object.values(K.STATUS).every(([, c]) => !/green/.test(c)), 'Keine grünen Plaketten');
eq(Object.keys(K.MOVE).sort(), ['an_kunde', 'ausgabe', 'geaendert', 'gefunden', 'kontrolle', 'neu', 'rueckgabe', 'uebergabe', 'verloren', 'vom_kunden'], 'Zehn Arten im Verlauf wie in der Datenbank');

// ---------- Überfällig, wo ----------
const out = k({ status: 'aus', holder_id: OTHER, holder_name: 'Mia Hauswart', out_at: '2026-12-14T07:30:00Z', due_at: '2026-12-14T17:00:00Z' });
ok(K.overdue(out, NOW), 'Rückgabe gestern 18:00 → überfällig');
ok(!K.overdue({ ...out, due_at: '2026-12-15T17:00:00Z' }, NOW) && !K.overdue({ ...out, due_at: null }, NOW), 'Heute Abend oder ohne Datum → nicht überfällig');
ok(!K.overdue({ ...out, status: 'da' }, NOW), 'Im Tresor nie überfällig');
eq(K.whereText(out, NOW), 'Bei Mia Hauswart · seit 14.12.2026 08:30 · überfällig seit 14.12.2026 18:00', 'Wo: bei wem, seit wann, überfällig (Schweizer Zeit)');
eq(K.whereText({ ...out, due_at: '2026-12-16T17:00:00Z' }, NOW), 'Bei Mia Hauswart · seit 14.12.2026 08:30 · zurück bis 16.12.2026 18:00', 'Wo: zurück bis');
eq(K.whereText(k({ storage: 'Tresor, Fach 12' }), NOW), 'Im Tresor · Tresor, Fach 12', 'Wo: im Tresor mit Fach');
eq(K.whereText(k({}), NOW), 'Im Tresor', 'Wo: im Tresor ohne Fach');
eq(K.whereText(k({ status: 'verloren' }), NOW), 'Als verloren gemeldet', 'Wo: verloren');
eq(K.whereText(k({ status: 'kunde', holder_name: 'Frau Seeblick', out_at: '2026-12-10T09:00:00Z' }), NOW), 'Beim Kunden (Frau Seeblick) seit 10.12.2026', 'Wo: beim Kunden');

// ---------- Verlauf in Worten ----------
const mv = (o) => ({ id: 'm', company_id: 'c1', key_id: 'k1', batch: null, kind: 'neu', to_id: null, to_name: '', from_name: '', due_at: null, note: '', sign_path: null, signer: '',
  profile_id: ME, person_name: 'Eva', created_at: '2026-12-15T09:00:00Z', ...o });
eq(K.moveText(mv({ kind: 'ausgabe', to_name: 'Mia', due_at: '2026-07-01T16:00:00Z' })), 'Ausgegeben an Mia (zurück bis 01.07.2026 18:00)', 'Ausgabe mit Rückgabe (Sommerzeit)');
eq(K.moveText(mv({ kind: 'uebergabe', from_name: 'Mia', to_name: 'Max' })), 'Übergeben von Mia an Max', 'Übergabe von – an');
eq(K.moveText(mv({ kind: 'rueckgabe', from_name: 'Max' })), 'Zurück im Tresor (war bei Max)', 'Rückgabe');
eq(K.moveText(mv({ kind: 'verloren', from_name: 'Max' })), 'Verloren gemeldet (war bei Max)', 'Verloren');
eq(K.moveText(mv({ kind: 'vom_kunden', from_name: 'Herr Verwalter' })), 'Vom Kunden übernommen (Herr Verwalter)', 'Vom Kunden');
eq(K.moveText(mv({ kind: 'an_kunde', to_name: 'Frau Seeblick' })), 'Dem Kunden zurückgegeben (Frau Seeblick)', 'An den Kunden');
eq(K.moveText(mv({ kind: 'kontrolle' })), 'Inventur: vorhanden', 'Inventur');

// ---------- Kennzahlen und Filter ----------
n = 0;
const list = [
  k({ label: 'Haupteingang Büro', customer_id: 'cA', object_name: 'Verwaltung Seeblick · Seestrasse 12', storage: 'Fach 12' }),
  k({ label: 'Keller', customer_id: 'cA', object_name: 'Verwaltung Seeblick · Seestrasse 12', status: 'aus', holder_id: ME, holder_name: 'Ich', due_at: '2026-12-14T17:00:00Z' }),
  k({ label: 'Turnhalle Badge', kind: 'badge', customer_id: 'cB', object_name: 'Schulhaus Au', status: 'aus', holder_id: OTHER, holder_name: 'Max Reiniger' }),
  k({ label: 'Garage', customer_id: 'cB', object_name: 'Schulhaus Au', status: 'verloren' }),
  k({ label: 'Altes Büro', customer_id: 'cA', object_name: 'Verwaltung Seeblick · Seestrasse 12', status: 'kunde', holder_name: 'Frau Seeblick' }),
  k({ label: 'Ersatzschlüssel Werkstatt', notes: 'Für Notfälle' })
];
eq(K.keyStats(list, ME, NOW), { da: 2, aus: 2, overdue: 1, lost: 1, kunde: 1, mine: 1 }, 'Kennzahlen: Tresor, ausgegeben, überfällig, verloren, beim Kunden, meine');
const f = (o) => K.filterKeys(list, { ...K.NO_FILTER, ...o }, ME, NOW).map((x) => x.no);
eq(f({}), [1, 2, 3, 4, 6], 'Standard «Alle bei uns»: ohne die beim Kunden');
eq(f({ status: '' }), [1, 2, 3, 4, 5, 6], 'Alle, auch zurückgegebene');
eq(f({ status: 'da' }), [1, 6], 'Im Tresor');
eq(f({ status: 'aus' }), [2, 3], 'Ausgegeben');
eq(f({ status: 'ueberfaellig' }), [2], 'Überfällig');
eq(f({ status: 'mine' }), [2], 'Meine Schlüssel');
eq(f({ status: 'verloren' }), [4], 'Verloren');
eq(f({ status: 'kunde' }), [5], 'Beim Kunden');
eq(f({ object: 'cB' }), [3, 4], 'Objekt');
eq(f({ object: 'ohne' }), [6], 'Ohne Objekt');
eq(f({ q: 'buro' }), [1], 'Suche ohne Umlaute: «buro» findet «Büro» (nicht den zurückgegebenen)');
eq(f({ q: 'S-3' }), [3], 'Suche nach Nummer S-3');
eq(f({ q: 'max' }), [3], 'Suche nach Person');
eq(f({ q: 'fach 12' }), [1], 'Suche nach Fach (alle Wörter)');
eq(f({ q: 'notfälle' }), [6], 'Suche in der Notiz');
eq(f({ q: 'badge schulhaus' }), [3], 'Suche nach Art und Objekt');

// ---------- Gruppen ----------
const g = K.byObject(list);
eq(g.map((x) => x.object), ['Schulhaus Au', 'Verwaltung Seeblick · Seestrasse 12', ''], 'Gruppen nach Objekt, «Ohne Objekt» am Schluss');
eq(g[1].keys.map((x) => x.no), [1, 2, 5], 'In der Gruppe nach Nummer');

// ---------- Inventur ----------
eq(K.checkedText({ checked_at: null }, NOW), 'Noch nie in der Inventur', 'Inventur: nie');
eq(K.checkedText({ checked_at: '2026-12-15T07:00:00Z' }, NOW), 'Inventur heute', 'Inventur heute');
eq(K.checkedText({ checked_at: '2026-12-14T07:00:00Z' }, NOW), 'Inventur gestern', 'Inventur gestern');
eq(K.checkedText({ checked_at: '2026-11-15T07:00:00Z' }, NOW), 'Inventur vor 30 Tagen', 'Inventur vor 30 Tagen');

// ---------- Rückgabe-Vorschläge (Schweizer Zeit) ----------
const p = K.duePresets(NOW);
eq(p.map(([l]) => l), ['Heute 18:00', 'Morgen 08:00', 'Morgen 18:00', 'In einer Woche'], 'Vorschläge am Vormittag');
eq(p.map(([, v]) => v), ['2026-12-15T17:00:00.000Z', '2026-12-16T07:00:00.000Z', '2026-12-16T17:00:00.000Z', '2026-12-22T17:00:00.000Z'], 'Zeitpunkte im Winter (UTC+1)');
eq(K.duePresets(Date.parse('2026-12-15T16:45:00Z')).map(([l]) => l)[0], 'Morgen 08:00', 'Nach 17:30 kein «Heute 18:00» mehr');
eq(K.duePresets(Date.parse('2026-07-01T06:00:00Z'))[0][1], '2026-07-01T16:00:00.000Z', 'Sommerzeit: heute 18:00 = 16:00 UTC');
eq(K.duePresets(Date.parse('2026-12-15T23:30:00Z')).slice(0, 2), [['Heute 18:00', '2026-12-16T17:00:00.000Z'], ['Morgen 08:00', '2026-12-17T07:00:00.000Z']], 'Nach Mitternacht (Schweizer Zeit) gilt schon der nächste Tag');

// ---------- CSV ----------
const csv = K.keysCsv([...list, k({ label: '=HYPERLINK("x")', notes: 'Zeile 1\nZeile 2; mit "Zitat"' })], NOW);
ok(csv.startsWith('﻿'), 'CSV mit BOM für Excel');
const lines = csv.replace('﻿', '').trim().split('\r\n');
ok(lines[0].split(';').length === 12 && lines[0].startsWith('Nr.;Bezeichnung;Art'), 'Kopfzeile mit 12 Spalten');
ok(lines[2].includes('Überfällig') && lines[2].includes('Ich') && lines[2].includes('14.12.2026 18:00'), 'Überfällig mit Person und Rückgabe');
ok(lines[1].split(';')[7] === '' && lines[1].split(';')[5] === 'Fach 12', 'Im Tresor: keine Person, mit Fach');
ok(lines.at(-1).includes('"Zeile 1 Zeile 2; mit ""Zitat"""'), 'Notiz auf einer Zeile, Semikolon und Anführungszeichen geschützt');
ok(!/;=/.test(lines.at(-1)) || lines.at(-1).includes(";'="), 'Formel am Anfang einer Zelle wird nicht ausgeführt');

// ---------- QR-Code und Nummer ----------
const ID = '3f2a9c1e-5b7d-4e8f-a012-3456789abcde';
eq(K.keyUrl('https://trick2.com/', ID), `https://trick2.com/#/s/${ID}`, 'QR-Adresse mit #/s/ID');
eq(K.keyUrl('https://trick2.com/#/m/schluessel?id=1', ID), `https://trick2.com/#/s/${ID}`, 'QR-Adresse ohne bisherigen Pfad');
eq(K.keyUrl('https://x.ch/demo/index.html', ID), `https://x.ch/demo/index.html#/s/${ID}`, 'QR-Adresse für eine .html-Seite');
eq(K.readKey(`https://trick2.com/#/s/${ID.toUpperCase()}`), { id: ID }, 'QR-Code lesen (ID klein)');
eq(K.readKey(ID), { id: ID }, 'Reine ID lesen');
eq(K.readKey('S-12'), { no: 12 }, 'Nummer S-12 lesen');
eq(K.readKey(' s 7 '), { no: 7 }, 'Nummer «s 7» lesen');
eq(K.readKey('12'), { no: 12 }, 'Nur Zahl lesen');
eq(K.readKey('https://example.com/irgendwas'), null, 'Fremder QR-Code: nichts');
eq(K.readKey('ABCDE-FGH23'), null, 'Code eines Kontrollpunkts: nichts');

console.log(fails ? `\n${fails} FEHLER` : '\nAlle Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
