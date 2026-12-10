// Sicherung: Regeln der Edge Function (welche Datenbank-Stände bleiben, was kopiert wird, Orte der Kopien, Anzahl aus dem JSON)
// und die Anzeige im Superadmin-Bereich (Gesamtstand, abgebrochene Läufe, Grössen, Dateinamen).
// Start: node tests/sicherung.test.mjs
import ts from 'typescript';
import { readFileSync } from 'node:fs';

const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const js = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const P = await import(url(js(src('../supabase/functions/trick2-sicherung/plan.ts'))));
const B = await import(url(js(src('../src/lib/backup.ts'))));

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)})`);
const DAY = 864e5;

// ---------- Orte ----------
eq(P.zurich(new Date('2026-12-10T01:20:00Z')), { date: '2026-12-10', time: '02:20' }, 'Zürcher Zeit im Winter (+1 h)');
eq(P.zurich(new Date('2026-07-01T01:20:00Z')), { date: '2026-07-01', time: '03:20' }, 'Zürcher Zeit im Sommer (+2 h)');
eq(P.zurich(new Date('2026-12-31T23:30:00Z')).date, '2027-01-01', 'Datum nach Mitternacht in Zürich');
eq(P.snapshotPath(new Date('2026-12-10T01:20:00Z')), 'datenbank/2026/2026-12-10_0220.json.gz', 'Ort eines Datenbank-Stands');
eq(P.backupPath('c1/shared/abc-plan.jpg', 'd41d8cd98f00b204e9800998ecf8427e'), 'dateien/d41d8cd98f00b204/c1/shared/abc-plan.jpg', 'Kopie: eigener Ordner pro Stand, Pfad bleibt');
eq(P.backupPath('a.jpg', '"x/../y"'), 'dateien/xy/a.jpg', 'Prüfsumme ohne Sonderzeichen im Ort');
eq(P.backupPath('a.jpg', ''), 'dateien/x/a.jpg', 'Leere Prüfsumme');

// ---------- Was kopiert wird ----------
const src1 = [{ p: 'a', e: '1', s: 100, m: null }, { p: 'b', e: '2', s: 200, m: null }, { p: 'c', e: '3', s: 300, m: null }, { p: 'a', e: '9', s: 50, m: null }];
const have = new Set([P.fileKey('a', '1')]);
let r = P.pickTodo(src1, have, 10, 1e9);
eq([r.todo.map((f) => f.p + f.e), r.pending], [['b2', 'c3', 'a9'], 0], 'Nur neue oder geänderte Dateien (gleicher Pfad, neuer Inhalt zählt als neu)');
r = P.pickTodo(src1, have, 2, 1e9);
eq([r.todo.length, r.pending], [2, 1], 'Höchstens so viele Dateien pro Lauf, der Rest folgt');
r = P.pickTodo(src1, have, 10, 450);
eq([r.todo.map((f) => f.p), r.pending], [['b'], 2], 'Höchstens so viele Bytes pro Lauf');
r = P.pickTodo([{ p: 'gross', e: '1', s: 5e9, m: null }], new Set(), 10, 1e6);
eq([r.todo.length, r.pending], [1, 0], 'Eine einzelne grosse Datei geht trotzdem');
eq(P.pickTodo([], new Set(), 10, 10).todo, [], 'Keine Dateien');

// ---------- Anzahl aus dem JSON ----------
eq([P.countOf('{"n" : 1234, "rows" : []}'), P.countOf('{"n":0,"rows":[]}'), P.countOf('[]'), P.countOf('')], [1234, 0, 0, 0], 'Anzahl Zeilen vorne aus dem JSON gelesen');

// ---------- Welche Datenbank-Stände bleiben ----------
const now = new Date('2026-12-10T02:00:00Z');
const run = (id, iso, ok = true, path = 'x' + id) => ({ id, started_at: iso, ok, db_path: path });
const runs = [
  run(1, '2026-12-09T01:20:00Z'), run(2, '2026-11-15T01:20:00Z'), run(3, '2026-11-01T01:20:00Z'), run(4, '2026-11-02T01:20:00Z'),
  run(5, '2026-10-31T23:30:00Z'), run(6, '2026-10-20T01:20:00Z'), run(7, '2025-11-01T01:20:00Z'), run(8, '2025-12-15T01:20:00Z'),
  run(9, '2026-09-03T01:20:00Z', false), run(10, '2026-09-04T01:20:00Z'), run(11, '2026-08-01T01:20:00Z', true, null), run(12, '2026-10-03T01:20:00Z')
];
const gone = P.expiredSnapshots(runs, now).map((x) => x.id).sort((a, b) => a - b);
ok(!gone.includes(1) && !gone.includes(2), 'Die letzten 30 Tage bleiben alle');
ok(!gone.includes(5), 'Erster Stand im November (Zürcher Zeit: 1. November 00:30) bleibt als Monatsstand');
ok(gone.includes(3) && gone.includes(4), 'Weitere Stände desselben Monats ausserhalb der 30 Tage fallen weg');
ok(gone.includes(6) && !gone.includes(12), 'Oktober: nur der erste Stand bleibt');
ok(gone.includes(7), 'Älter als 12 Monate: auch der Monatsstand fällt weg');
ok(!gone.includes(8), 'Dezember 2025 (innerhalb 12 Monate) bleibt als Monatsstand');
ok(gone.includes(9) && !gone.includes(10), 'Misslungener Lauf zählt nicht als Monatsstand, der nächste erfolgreiche bleibt');
ok(!gone.includes(11), 'Ohne Datenbank-Stand nichts zu löschen');

// ---------- Firma aus dem Pfad ----------
eq([P.companyOfPath('11111111-2222-3333-4444-555555555555/shared/a.jpg'), P.companyOfPath('c1/shared/a.jpg'), P.companyOfPath('')], ['11111111-2222-3333-4444-555555555555', null, null], 'Firma aus dem ersten Ordner (nur echte ID)');

// ---------- Anzeige: Gesamtstand ----------
const T = new Date('2026-12-10T09:00:00Z').getTime();
const R = (o) => ({ id: 1, kind: 'auto', by_name: null, started_at: '2026-12-10T01:20:00Z', finished_at: '2026-12-10T01:21:00Z', ok: true, db_path: 'd', db_bytes: 1, tables: 1, rows: 1,
  files_total: 1, files_bytes: 1, files_new: 0, files_pending: 0, files_deleted: 0, note: null, error: null, ...o });
eq(B.backupStatus([], T).state, 'keine', 'Ohne Lauf: «keine»');
eq(B.backupStatus([R({})], T).state, 'ok', 'Heute Nacht erfolgreich: ok');
eq(B.backupStatus([R({ started_at: '2026-12-08T01:20:00Z', finished_at: '2026-12-08T01:21:00Z' })], T).state, 'warnung', 'Seit über 36 Stunden keine erfolgreiche: Warnung');
const failed = B.backupStatus([R({ id: 2, started_at: '2026-12-10T01:20:00Z', ok: false, error: 'x' }), R({ id: 1, started_at: '2026-12-09T01:20:00Z', finished_at: '2026-12-09T01:21:00Z' })], T);
eq([failed.state, failed.lastOk?.id], ['fehler', 1], 'Neuester Lauf misslungen: Fehler, die letzte erfolgreiche bleibt sichtbar');
eq(B.backupStatus([R({ started_at: new Date(T - 60e3).toISOString(), finished_at: null, ok: null })], T).state, 'laeuft', 'Gerade gestartet: läuft');
const stale = R({ started_at: new Date(T - 20 * 60e3).toISOString(), finished_at: null, ok: null });
eq([B.runState(stale, T), B.backupStatus([stale], T).state], ['abgebrochen', 'fehler'], 'Länger als 15 Minuten ohne Ende: abgebrochen');

// ---------- Anzeige: Grössen und Namen ----------
eq([B.fmtBytes(0), B.fmtBytes(850), B.fmtBytes(12 * 1024), B.fmtBytes(6.4 * 1024 * 1024), B.fmtBytes(1.25 * 1024 ** 3), B.fmtBytes(null)],
  ['0 B', '850 B', '12 KB', '6.4 MB', '1.3 GB', '0 B'], 'Grössen lesbar');
eq(B.fileLabel('c1/shared/1b4e28ba-2fa1-11d2-883f-0016d3cca427-Plan_Hotel.jpg'), 'Plan_Hotel.jpg', 'Dateiname ohne ID vom Hochladen');
eq(B.fileLabel('c1/shared/n42abcd-foto.jpg'), 'foto.jpg', 'Dateiname ohne ID der Demo');
eq(B.fileLabel('c1/logo.png'), 'logo.png', 'Dateiname ohne ID bleibt');
eq(B.companyOfPath('c1/shared/a.jpg'), 'c1', 'Firma aus dem Pfad');

console.log(fails ? `\n${fails} Prüfung(en) fehlgeschlagen` : '\nAlles ok');
process.exit(fails ? 1 : 0);
