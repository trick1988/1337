// Objekt zuerst wählen (Kontrollrundgänge, Wachbuch): gespeicherte Wahl (eine Schicht lang), gehört ein Eintrag zum Objekt,
// Bezeichnung «Kunde · Einsatzort», eigene Aufträge von heute, Suche im Objekt-Verzeichnis (ohne Umlaute, alle Wörter).
// Start: node tests/objekt.test.mjs
import ts from 'typescript';
import { readFileSync } from 'node:fs';

const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const js = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const O = await import('data:text/javascript;base64,' + Buffer.from(js(src('../src/modules/objekt.ts'))).toString('base64'));

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)})`);

const NOW = Date.parse('2026-12-15T10:00:00Z');
const H = 36e5;

// ---------- Speicher ----------
eq(O.objectKey('p1'), 'trick2-objekt-p1', 'Speicher pro Person');
eq(O.OBJECT_HOURS, 14, 'Eine Wahl gilt 14 Stunden (eine lange Schicht)');
const saved = O.writeChoice({ c: 'c1', s: 's1', job: 'j1' }, NOW);
eq(JSON.parse(saved), { c: 'c1', s: 's1', job: 'j1', at: NOW }, 'Objekt speichern mit Zeitpunkt');
eq(O.readChoice(saved, NOW + H), { c: 'c1', s: 's1', job: 'j1', at: NOW }, 'Nach einer Stunde noch gewählt');
eq(O.readChoice(saved, NOW + 13.9 * H), { c: 'c1', s: 's1', job: 'j1', at: NOW }, 'Nach 13.9 Stunden noch gewählt');
eq(O.readChoice(saved, NOW + 14.1 * H), null, 'Nach der Schicht (über 14 Stunden): neu wählen');
eq(O.readChoice(saved, NOW - 5 * 60e3), null, 'Zeitpunkt in der Zukunft (Uhr verstellt): neu wählen');
eq(O.readChoice(O.writeChoice('alle', NOW), NOW + H), 'alle', '«Alle Objekte» speichern und lesen');
eq(O.readChoice(O.writeChoice('alle', NOW), NOW + 15 * H), null, '«Alle Objekte» läuft auch ab');
eq(O.readChoice(O.writeChoice({ c: 'c1', s: '', job: null }, NOW), NOW), { c: 'c1', s: '', job: null, at: NOW }, 'Ganzes Objekt ohne Auftrag');
eq(O.readChoice(null, NOW), null, 'Nichts gespeichert');
eq(O.readChoice('{kaputt', NOW), null, 'Kaputter Inhalt: neu wählen');
eq(O.readChoice('"text"', NOW), null, 'Falscher Inhalt (Text): neu wählen');
eq(O.readChoice(JSON.stringify({ c: '', at: NOW }), NOW), null, 'Ohne Kunde: neu wählen');
eq(O.readChoice(JSON.stringify({ c: 'c1', at: 'gestern' }), NOW), null, 'Ohne gültige Zeit: neu wählen');
eq(O.readChoice(JSON.stringify({ c: 'c1', s: 5, job: '', at: NOW }), NOW), { c: 'c1', s: '', job: null, at: NOW }, 'Falscher Einsatzort/Auftrag wird leer');

// ---------- Gehört zum Objekt ----------
const whole = { c: 'c1', s: '' }, place = { c: 'c1', s: 's1' };
ok(O.inObject(whole, 'c1', null), 'Ganzes Objekt: Eintrag ohne Einsatzort gehört dazu');
ok(O.inObject(whole, 'c1', 's2'), 'Ganzes Objekt: jeder Einsatzort gehört dazu');
ok(!O.inObject(whole, 'c2', null), 'Anderer Kunde gehört nicht dazu');
ok(!O.inObject(whole, null, null), 'Ohne Kunde gehört nicht dazu');
ok(O.inObject(place, 'c1', 's1'), 'Einsatzort: gleicher Ort gehört dazu');
ok(O.inObject(place, 'c1', null), 'Einsatzort: Eintrag fürs ganze Objekt gehört dazu (z. B. Dienstanweisung)');
ok(!O.inObject(place, 'c1', 's2'), 'Einsatzort: anderer Ort gehört nicht dazu');
ok(!O.inObject(place, 'c2', 's1'), 'Einsatzort: anderer Kunde gehört nicht dazu');

// ---------- Bezeichnung ----------
const customers = [{ id: 'c1', name: 'Wohnpark Seeblick', street: 'Seestrasse 4', zip: '8002', city: 'Zürich' }, { id: 'c2', name: 'Müller Logistik AG', street: null, zip: '3000', city: 'Bern' }];
const sites = [{ id: 's1', customer_id: 'c1', name: 'Haus A', street: 'Seestrasse 4', city: 'Zürich' }, { id: 's2', customer_id: 'c1', name: 'Tiefgarage', street: 'Seestrasse 6', city: 'Zürich' },
  { id: 's3', customer_id: 'c2', name: 'Lager Nord', street: 'Industriestrasse 9', city: 'Ostermundigen' }];
eq(O.objectLabel(whole, customers, sites), 'Wohnpark Seeblick', 'Bezeichnung ganzes Objekt');
eq(O.objectLabel(place, customers, sites), 'Wohnpark Seeblick · Haus A', 'Bezeichnung mit Einsatzort');
eq(O.objectLabel({ c: 'weg', s: '' }, customers, sites), 'Objekt', 'Unbekannter Kunde: «Objekt»');
eq(O.objectLabel({ c: 'c1', s: 'weg' }, customers, sites), 'Wohnpark Seeblick', 'Unbekannter Einsatzort fällt weg');

// ---------- Eigene Aufträge heute ----------
const DAY = '2026-12-15';
const j = (id, o) => ({ id, date: DAY, status: 'geplant', customer_id: 'c1', assignee_id: 'me', team_ids: [], start_time: '08:00:00', ...o });
const jobs = [
  j('spät', { start_time: '18:00:00' }), j('früh', { start_time: '06:00:00' }), j('team', { assignee_id: 'x', team_ids: ['me'], start_time: '12:00:00' }),
  j('fremd', { assignee_id: 'x' }), j('morgen', { date: '2026-12-16' }), j('abgesagt', { status: 'abgesagt' }), j('ohne-kunde', { customer_id: null }),
  j('team-null', { assignee_id: 'x', team_ids: null })
];
eq(O.myJobsToday(jobs, 'me', DAY).map((x) => x.id), ['früh', 'team', 'spät'], 'Eigene Aufträge heute (auch im Team), nach Beginn; ohne fremde, morgen, abgesagte, ohne Kunde');
eq(O.myJobsToday([], 'me', DAY), [], 'Keine Aufträge');

// ---------- Suche ----------
const ids = (q) => O.searchObjects(customers, sites, q).map((c) => c.id);
eq(ids(''), ['c1', 'c2'], 'Ohne Suche: alle Objekte');
eq(ids('  '), ['c1', 'c2'], 'Nur Leerzeichen: alle Objekte');
eq(ids('seeblick'), ['c1'], 'Suche nach Name');
eq(ids('muller'), ['c2'], 'Suche ohne Umlaut findet «Müller»');
eq(ids('MÜLLER'), ['c2'], 'Gross geschrieben mit Umlaut');
eq(ids('tiefgarage'), ['c1'], 'Suche nach Einsatzort');
eq(ids('ostermundigen'), ['c2'], 'Suche nach Ort eines Einsatzorts');
eq(ids('8002'), ['c1'], 'Suche nach PLZ');
eq(ids('zürich haus'), ['c1'], 'Alle Wörter müssen vorkommen');
eq(ids('zürich lager'), [], 'Wörter aus zwei Objekten: nichts');
eq(ids('strasse'), ['c1', 'c2'], 'Teilwort findet beide');
eq(O.searchObjects([{ id: 'x', name: 'Grossmatt' }], [], 'großmatt').map((c) => c.id), ['x'], '«ß» wird wie «ss» gesucht');

console.log(fails ? `\n${fails} FEHLER` : '\nAlle Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
