// Wachbuch: Nummer, Arten und Vorschläge, Datum und Tag in Schweizer Zeit (Sommer/Winter), Feld «Datum und Uhrzeit» hin und zurück,
// Zeitpunkt prüfen (höchstens 7 Tage zurück, nicht in der Zukunft), Filter (Zeitraum, Objekt, Art, Person, Suche ohne Umlaute, ungelesen),
// Sortierung und Tage, ungelesene Übergaben, zu bestätigende Dienstanweisungen, Kennzahlen, CSV (Excel, keine Formeln)
// wie in 0038_wachbuch.sql und im Demo.
// Start: node tests/wachbuch.test.mjs
import ts from 'typescript';
import { readFileSync } from 'node:fs';

const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const js = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const W = await import(url(js(src('../src/modules/wachbuch/wachbuch.ts'))));

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)})`);

const ME = 'p-me', OTHER = 'p-2';
let n = 0;
const e = (o) => ({
  id: 'w' + ++n, company_id: 'c1', no: n, kind: 'vorkommnis', category: '', priority: 'normal', title: 'Eintrag ' + n, body: '', customer_id: null, site_id: null,
  object_name: '', occurred_at: '2026-12-15T09:00:00Z', services: [], lat: null, lng: null, customer_visible: true, created_by: ME, person_name: 'Ich',
  created_at: '2026-12-15T09:00:00Z', voided_at: null, voided_by: null, void_reason: '', ...o
});
const TODAY = '2026-12-15';

// ---------- Grundlagen ----------
eq(W.fmtNo(12), 'W-12', 'Nummer W-12');
eq(W.KINDS, ['vorkommnis', 'feststellung', 'info', 'uebergabe', 'dienstbeginn', 'dienstende'], 'Sechs Arten wie in der Datenbank');
eq(W.KINDS.map((k) => W.KIND[k][0]), ['Vorkommnis', 'Feststellung', 'Information', 'Übergabe', 'Dienstbeginn', 'Dienstende'], 'Bezeichnungen der Arten');
eq(W.PRIORITIES, ['normal', 'wichtig', 'kritisch'], 'Prioritäten normal, wichtig, kritisch');
ok(W.PRIORITY.kritisch[1] === 'red' && W.PRIORITY.wichtig[1] === 'amber', 'Kritisch rot, wichtig gelb');
ok(![...Object.values(W.KIND), ...Object.values(W.PRIORITY)].some(([, c]) => c === 'green'), 'Nirgends grün');
eq(Object.keys(W.SERVICES), ['polizei', 'feuerwehr', 'sanitaet'], 'Beigezogen: Polizei, Feuerwehr, Sanität (wie in der Datenbank)');
ok(W.hasCategory('vorkommnis') && W.hasCategory('feststellung') && !W.hasCategory('info') && !W.hasCategory('uebergabe'), 'Kategorie nur bei Vorkommnis und Feststellung');
ok(W.CATEGORIES.length >= 10 && W.CATEGORIES.every((c) => c.length <= 60) && new Set(W.CATEGORIES).size === W.CATEGORIES.length, 'Kategorien: höchstens 60 Zeichen, keine doppelt');
ok(W.CATEGORIES.at(-1) === 'Sonstiges', 'Letzte Kategorie «Sonstiges»');
ok(!W.CATEGORIES.join(' ').includes('ß'), 'Schweizer Schreibweise (kein ß)');
ok(W.defaultVisible('vorkommnis') && W.defaultVisible('dienstbeginn') && !W.defaultVisible('info') && !W.defaultVisible('uebergabe'), 'Kundenbericht: Information und Übergabe zuerst intern');
eq(['dienstbeginn', 'dienstende', 'uebergabe', 'vorkommnis'].map(W.defaultTitle), ['Dienstbeginn', 'Dienstende', 'Schichtübergabe', ''], 'Titel-Vorschläge');
eq(Object.keys(W.NOTE_LABEL), ['nachtrag', 'storno', 'kunde_an', 'kunde_aus', 'gelesen'], 'Verlauf: dieselben Arten wie in der Datenbank');

// ---------- Datum und Zeit (Schweiz) ----------
eq(W.dayCH('2026-12-14T23:30:00Z'), '2026-12-15', 'Tag nach Schweizer Zeit (Winter, kurz nach Mitternacht)');
eq(W.dayCH('2026-07-14T22:30:00Z'), '2026-07-15', 'Tag nach Schweizer Zeit (Sommer, kurz nach Mitternacht)');
eq(W.timeCH('2026-12-15T06:05:00Z'), '07:05', 'Uhrzeit Winterzeit');
eq(W.timeCH('2026-07-15T06:05:00Z'), '08:05', 'Uhrzeit Sommerzeit');
eq(W.dtCH('2026-12-15T21:40:00Z'), '15.12.2026 22:40', 'Datum und Uhrzeit');
eq(W.dtCH(null), '', 'Ohne Zeitpunkt leer');
eq(W.dateCH('2026-03-01'), '01.03.2026', 'Datum TT.MM.JJJJ');
eq(W.shiftDay('2026-03-01', -1), '2026-02-28', 'Tag davor über den Monatswechsel');
eq(W.shiftDay('2026-03-28', 2), '2026-03-30', 'Zwei Tage weiter über die Zeitumstellung');
eq(W.dayTitle(TODAY, TODAY), 'Heute, Dienstag, 15.12.2026', 'Überschrift «Heute»');
eq(W.dayTitle('2026-12-14', TODAY), 'Gestern, Montag, 14.12.2026', 'Überschrift «Gestern»');
eq(W.dayTitle('2026-12-12', TODAY), 'Samstag, 12.12.2026', 'Überschrift mit Wochentag');
ok(!W.lateEntry({ occurred_at: '2026-12-15T09:00:00Z', created_at: '2026-12-15T09:10:00Z' }), '10 Minuten später: noch kein Nachtrag-Hinweis');
ok(W.lateEntry({ occurred_at: '2026-12-15T09:00:00Z', created_at: '2026-12-15T09:11:00Z' }), 'Mehr als 10 Minuten später: «erfasst um» zeigen');

// Feld «Datum und Uhrzeit» (datetime-local) in Schweizer Zeit, hin und zurück
eq(W.localInput(Date.parse('2026-12-15T21:40:00Z')), '2026-12-15T22:40', 'Feldwert im Winter');
eq(W.localInput(Date.parse('2026-07-15T21:40:00Z')), '2026-07-15T23:40', 'Feldwert im Sommer');
eq(W.fromLocalInput('2026-12-15T22:40'), '2026-12-15T21:40:00.000Z', 'Feldwert zurück (Winter)');
eq(W.fromLocalInput('2026-07-15T23:40'), '2026-07-15T21:40:00.000Z', 'Feldwert zurück (Sommer)');
eq(W.fromLocalInput('2026-03-29T01:30'), '2026-03-29T00:30:00.000Z', 'Nacht der Umstellung auf Sommerzeit, vorher');
eq(W.fromLocalInput('2026-03-29T03:30'), '2026-03-29T01:30:00.000Z', 'Nacht der Umstellung auf Sommerzeit, nachher');
eq(W.fromLocalInput('15.12.2026 22:40'), '', 'Falsches Format: leer');
eq(W.localInput(Date.parse('2026-06-21T12:00:00Z')), '2026-06-21T14:00', 'Volle Stunde: Minuten zweistellig');
eq(W.localInput(Date.parse('2026-01-01T23:05:00Z')), '2026-01-02T00:05', 'Kurz nach Mitternacht: Stunde zweistellig');
ok(['2026-10-25T00:30:00.000Z', '2026-10-25T01:30:00.000Z'].includes(W.fromLocalInput('2026-10-25T02:30')), 'Doppelte Stunde bei der Umstellung auf Winterzeit: einer der beiden Zeitpunkte');
for (const t of ['2026-01-05T06:15:00Z', '2026-06-21T12:00:00Z', '2026-10-25T03:30:00Z', '2026-12-31T23:59:00Z']) {
  eq(W.fromLocalInput(W.localInput(Date.parse(t))), new Date(t).toISOString(), `Hin und zurück ${t}`);
}
const NOW = Date.parse('2026-12-15T10:00:00Z');
eq(W.checkOccurred('2026-12-15T09:00:00Z', NOW), null, 'Vor einer Stunde: in Ordnung');
eq(W.checkOccurred('2026-12-15T10:04:00Z', NOW), null, '4 Minuten voraus (Uhr ungenau): in Ordnung');
ok(/Zukunft/.test(W.checkOccurred('2026-12-15T10:06:00Z', NOW) ?? ''), 'Mehr als 5 Minuten in der Zukunft: abgelehnt (wie in der Datenbank)');
eq(W.checkOccurred('2026-12-08T10:01:00Z', NOW), null, 'Knapp 7 Tage zurück: in Ordnung');
ok(/7 Tage/.test(W.checkOccurred('2026-12-08T09:59:00Z', NOW) ?? ''), 'Mehr als 7 Tage zurück: abgelehnt');
ok(/Datum und Uhrzeit/.test(W.checkOccurred('', NOW) ?? ''), 'Ohne Zeitpunkt: Hinweis');

// ---------- Zeiträume und Filter ----------
eq(W.PERIODS.map(([k]) => k), ['heute', '7', '30', 'alle'], 'Zeiträume');
eq(['heute', '7', '30', 'alle'].map((p) => W.periodFrom(p, TODAY)), [TODAY, '2026-12-09', '2026-11-16', null], 'Erster Tag der Zeiträume');
const cA = 'c-a', cB = 'c-b';
const L = [
  e({ title: 'Brandmeldealarm Küche', body: 'Melder ausgelöst', category: 'Alarm ausgelöst', priority: 'kritisch', customer_id: cA, object_name: 'Hotel Seeblick AG · Hauptgebäude', occurred_at: '2026-12-15T08:20:00Z', services: ['feuerwehr'] }),
  e({ kind: 'uebergabe', title: 'Schichtübergabe', body: 'Ruhige Nacht', customer_id: cB, object_name: 'Logistikzentrum Nord AG', occurred_at: '2026-12-15T05:00:00Z', created_by: OTHER, person_name: 'Marco Keller', created_at: '2026-12-15T05:00:00Z' }),
  e({ kind: 'feststellung', title: 'Tür offen', body: 'Türe Süd nicht verschlossen', customer_id: cB, object_name: 'Logistikzentrum Nord AG', occurred_at: '2026-12-11T22:00:00Z', created_by: OTHER, person_name: 'Marco Keller' }),
  e({ kind: 'info', title: 'Lieferung später', occurred_at: '2026-12-01T10:00:00Z' }),
  e({ title: 'Doppelt', priority: 'kritisch', occurred_at: '2026-12-14T10:00:00Z', voided_at: '2026-12-14T10:05:00Z', void_reason: 'Doppelt erfasst' })
];
const ids = (list) => list.map((x) => x.no).join(',');
eq(ids(W.filterEntries(L, W.NO_FILTER, ME, TODAY)), '1,2,3,5', 'Letzte 7 Tage (Standard): ohne den Eintrag vom 1.12.');
eq(ids(W.filterEntries(L, { ...W.NO_FILTER, period: 'heute' }, ME, TODAY)), '1,2', 'Heute');
eq(ids(W.filterEntries(L, { ...W.NO_FILTER, period: 'alle' }, ME, TODAY)), '1,2,3,4,5', 'Alle');
eq(ids(W.filterEntries(L, { ...W.NO_FILTER, period: 'alle', object: cB }, ME, TODAY)), '2,3', 'Nach Objekt (Kunde)');
eq(ids(W.filterEntries(L, { ...W.NO_FILTER, period: 'alle', object: 'ohne' }, ME, TODAY)), '4,5', 'Ohne Objekt');
eq(ids(W.filterEntries(L, { ...W.NO_FILTER, period: 'alle', kind: 'uebergabe' }, ME, TODAY)), '2', 'Nach Art');
eq(ids(W.filterEntries(L, { ...W.NO_FILTER, period: 'alle', person: 'ich' }, ME, TODAY)), '1,4,5', 'Von mir');
eq(ids(W.filterEntries(L, { ...W.NO_FILTER, period: 'alle', person: OTHER }, ME, TODAY)), '2,3', 'Von einer Person');
eq(ids(W.filterEntries(L, { ...W.NO_FILTER, period: 'alle', q: 'kuche' }, ME, TODAY)), '1', 'Suche ohne Umlaute («kuche» findet «Küche»)');
eq(ids(W.filterEntries(L, { ...W.NO_FILTER, period: 'alle', q: 'W-3' }, ME, TODAY)), '3', 'Suche nach Nummer');
eq(ids(W.filterEntries(L, { ...W.NO_FILTER, period: 'alle', q: 'logistik ruhig' }, ME, TODAY)), '2', 'Mehrere Wörter: alle müssen vorkommen');
eq(ids(W.filterEntries(L, { ...W.NO_FILTER, period: 'alle', q: 'doppelt erfasst' }, ME, TODAY)), '5', 'Suche im Storno-Grund');
eq(ids(W.filterEntries(L, { ...W.NO_FILTER, period: 'alle', q: 'information' }, ME, TODAY)), '4', 'Suche nach Art');
eq(ids(W.filterEntries(L, { ...W.NO_FILTER, unread: true, kind: 'vorkommnis' }, ME, TODAY, new Set([L[1].id]))), '2', 'Nur ungelesene Übergaben (andere Filter zählen dann nicht)');

// ---------- Sortierung und Tage ----------
eq(ids(W.sortEntries(L)), '1,2,5,3,4', 'Neueste zuerst');
const tie = [e({ no: 40, occurred_at: '2026-12-15T09:00:00Z' }), e({ no: 41, occurred_at: '2026-12-15T09:00:00Z' })];
eq(ids(W.sortEntries(tie)), '41,40', 'Gleiche Zeit: höhere Nummer zuerst');
eq(W.byDay(L).map((g) => `${g.day}:${ids(g.entries)}`), ['2026-12-15:1,2', '2026-12-14:5', '2026-12-11:3', '2026-12-01:4'], 'Nach Tag gruppiert, neueste zuerst');
eq(W.byDay([e({ occurred_at: '2026-12-14T23:30:00Z' })]).map((g) => g.day), ['2026-12-15'], 'Tag nach Schweizer Zeit');

// ---------- Übergaben lesen ----------
const now = Date.parse('2026-12-15T10:00:00Z');
const H = [
  e({ kind: 'uebergabe', created_by: OTHER, created_at: '2026-12-15T05:00:00Z' }),
  e({ kind: 'uebergabe', created_by: OTHER, created_at: '2026-12-14T05:00:00Z' }),
  e({ kind: 'uebergabe', created_by: ME, created_at: '2026-12-15T06:00:00Z' }),
  e({ kind: 'uebergabe', created_by: OTHER, created_at: '2026-12-15T07:00:00Z', voided_at: '2026-12-15T07:10:00Z' }),
  e({ kind: 'uebergabe', created_by: OTHER, created_at: '2026-12-12T09:00:00Z' }),
  e({ kind: 'info', created_by: OTHER, created_at: '2026-12-15T08:00:00Z' })
];
eq(W.unreadHandovers(H, new Set([H[1].id]), ME, now).map((x) => x.id), [H[0].id], 'Zu lesen: fremde, nicht stornierte Übergaben der letzten 3 Tage, die ich noch nicht gelesen habe');
eq(W.unreadHandovers(H, new Set(), OTHER, now).length, 1, 'Wer selbst übergibt, muss nur die anderen lesen');

// ---------- Dienstanweisungen ----------
const O = [{ id: 'o1', version: 2 }, { id: 'o2', version: 1 }, { id: 'o3', version: 1 }];
const A = [{ order_id: 'o1', profile_id: ME, version: 1 }, { order_id: 'o2', profile_id: ME, version: 1 }, { order_id: 'o3', profile_id: OTHER, version: 1 }];
eq(W.ordersToConfirm(O, A, ME).map((o) => o.id), ['o1', 'o3'], 'Neue Fassung muss neu bestätigt werden; Bestätigung anderer zählt nicht');
eq(W.ordersToConfirm(O, [...A, { order_id: 'o1', profile_id: ME, version: 2 }, { order_id: 'o3', profile_id: ME, version: 1 }], ME).length, 0, 'Alles bestätigt');

// ---------- Kennzahlen ----------
eq(W.guardStats(L, TODAY, 2, 1), { today: 2, critical7: 1, unread: 2, orders: 1 }, 'Heute 2, kritisch (7 Tage, ohne stornierte) 1, ungelesen und Anweisungen übernommen');
eq(W.guardStats([], TODAY, 0, 0), { today: 0, critical7: 0, unread: 0, orders: 0 }, 'Leeres Wachbuch');
eq(W.guardStats([e({ priority: 'kritisch', occurred_at: '2026-12-08T10:00:00Z' })], TODAY, 0, 0).critical7, 0, 'Kritisch vor 7 Tagen zählt nicht mehr');

// ---------- CSV ----------
const csv = W.entriesCsv([
  e({ no: 7, title: '=HYPERLINK("x")', body: 'Zeile 1\nZeile 2; mit "Zitat"', category: 'Diebstahl', priority: 'wichtig', object_name: 'Hotel Seeblick AG', services: ['polizei', 'sanitaet'],
    occurred_at: '2026-12-15T21:40:00Z', created_at: '2026-12-15T22:05:00Z', lat: 47.5, lng: 8.75 }),
  e({ no: 6, kind: 'dienstbeginn', title: 'Dienstbeginn', customer_visible: false, occurred_at: '2026-12-15T20:00:00Z', created_at: '2026-12-15T20:00:00Z',
    voided_at: '2026-12-15T20:10:00Z', void_reason: '-falsch' })
]);
const lines = csv.split('\r\n');
ok(csv.charCodeAt(0) === 0xFEFF, 'CSV beginnt mit BOM (Umlaute in Excel)');
eq(lines[0].slice(1).split(';').slice(0, 5), ['Nr.', 'Datum', 'Uhrzeit', 'Erfasst am', 'Art'], 'Kopfzeile');
eq(lines.length, 4, 'Kopf, 2 Einträge, Zeilenende');
ok(lines[1].startsWith('W-6;15.12.2026;21:00;15.12.2026 21:00;Dienstbeginn;'), 'Älteste zuerst, Zeit in Schweizer Zeit');
ok(lines[1].includes(';nein;15.12.2026 21:10;\'-falsch;'), 'Intern, storniert mit Grund; «-» am Anfang wird entschärft');
ok(lines[2].includes(";'=HYPERLINK(\"\"x\"\")") || lines[2].includes(";\"'=HYPERLINK(\"\"x\"\")\""), 'Formel wird entschärft');
ok(lines[2].includes('"Zeile 1 Zeile 2; mit ""Zitat"""'), 'Zeilenumbruch, Semikolon und Anführungszeichen sauber');
ok(lines[2].includes(';Polizei, Sanität;') && lines[2].includes(';Wichtig;') && lines[2].includes(';47.5;8.75'), 'Beigezogen, Priorität, Standort');
ok(lines[2].includes(';15.12.2026 23:05;'), 'Erfasst am (später als der Zeitpunkt)');

console.log(fails ? `\n${fails} Prüfung(en) fehlgeschlagen.` : '\nAlle Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
