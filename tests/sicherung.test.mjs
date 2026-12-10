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

// ---------- «Alles herunterladen»: ZIP mit Datenbank-Stand und allen Dateien ----------
const Z = await import(url(js(src('../src/modules/buchhaltung/zip.ts'))));
/** ZIP lesen (gespeichert, ohne Kompression): Name → Bytes, dazu Prüfsummen und Reihenfolge */
function readZip(buf) {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength), dec = new TextDecoder();
  const out = new Map(), order = [];
  let o = 0, crcOk = true;
  while (o + 30 <= buf.length && v.getUint32(o, true) === 0x04034b50) {
    const crc = v.getUint32(o + 14, true), size = v.getUint32(o + 18, true), n = v.getUint16(o + 26, true), x = v.getUint16(o + 28, true);
    const name = dec.decode(buf.subarray(o + 30, o + 30 + n)), data = buf.subarray(o + 30 + n + x, o + 30 + n + x + size);
    if (Z.crc32(data) !== crc) crcOk = false;
    out.set(name, data); order.push(name);
    o += 30 + n + x + size;
  }
  return { out, order, crcOk };
}
eq(B.bundleName('trick2-sicherung-2026-12-10_0220.json.gz'), 'trick2-alles-2026-12-10_0220.zip', 'Name der ZIP aus dem Datenbank-Stand');
eq(B.bundleName('stand.json.gz'), 'trick2-alles-stand.zip', 'Name der ZIP ohne Datum');
eq(B.bundlePath('c1/shared/plan.jpg'), 'dateien/c1/shared/plan.jpg', 'Datei behält ihren Ordner unter «dateien/»');
eq(B.bundlePath('/c1/../../etc/./x\\y.jpg'), 'dateien/c1/etc/x_y.jpg', 'Kein «..», kein führender Schrägstrich, kein Backslash');

const enc = new TextEncoder();
const bytesOf = (t) => enc.encode(t);
const content = { 'u-db': bytesOf('GZ-DATENBANK'), 'u-a': bytesOf('PLAN-A'), 'u-b': bytesOf('FOTO-B'), 'u-c': bytesOf('LOGO-C') };
const bundle = {
  at: '2026-12-10T01:20:44Z',
  db: { name: 'trick2-sicherung-2026-12-10_0220.json.gz', url: 'u-db', size: 12 },
  files: [
    { path: 'c2/logo.png', url: 'u-c', size: 6, mime: 'image/png' },
    { path: 'c1/shared/plan.jpg', url: 'u-a', size: 6, mime: 'image/jpeg' },
    { path: 'c1/shared/foto.jpg', url: 'u-b', size: 6, mime: 'image/jpeg' }
  ]
};
const companies = [{ id: 'c1', name: 'Muster Schädlingsbekämpfung AG' }, { id: 'c2', name: 'Alpha Wachdienst GmbH' }];
let calls = {}, progress = [];
const flaky = new Set(['u-b']); // erster Versuch scheitert, der zweite klappt
const get = async (u) => { calls[u] = (calls[u] ?? 0) + 1; if (flaky.has(u) && calls[u] === 1) throw new Error('503'); if (!content[u]) throw new Error('404'); return content[u]; };
let res = await B.buildBundle(bundle, { get, zip: Z.zip, companies, now: new Date('2026-12-12T08:05:00Z'), onProgress: (d, t) => progress.push(`${d}/${t}`) });
let z = readZip(new Uint8Array(await res.blob.arrayBuffer()));
eq(res.name, 'trick2-alles-2026-12-10_0220.zip', 'ZIP-Name');
eq(z.order, ['LIESMICH.txt', 'datenbank/trick2-sicherung-2026-12-10_0220.json.gz', 'dateien/c1/shared/foto.jpg', 'dateien/c1/shared/plan.jpg', 'dateien/c2/logo.png'], 'Inhalt: LIESMICH, Datenbank-Stand, Dateien nach Pfad sortiert');
ok(z.crcOk, 'Prüfsummen aller Einträge stimmen');
eq(new TextDecoder().decode(z.out.get('dateien/c1/shared/plan.jpg')), 'PLAN-A', 'Datei unverändert in der ZIP');
eq(new TextDecoder().decode(z.out.get('datenbank/trick2-sicherung-2026-12-10_0220.json.gz')), 'GZ-DATENBANK', 'Datenbank-Stand unverändert (bleibt gepackt)');
eq(calls['u-b'], 2, 'Fehlgeschlagener Download wird ein zweites Mal versucht');
eq([res.files, res.bytes, res.missing], [3, 12 + 18, []], 'Anzahl, Grösse, nichts fehlt');
eq(progress.at(-1), '4/4', 'Fortschritt bis 4 von 4 (Datenbank-Stand und 3 Dateien)');
ok(progress.length === 4 && progress[0] === '1/4', 'Fortschritt nach jedem Download');
const readme = new TextDecoder().decode(z.out.get('LIESMICH.txt'));
const rb = z.out.get('LIESMICH.txt');
ok(rb[0] === 0xef && rb[1] === 0xbb && rb[2] === 0xbf && readme.includes('\r\n'), 'LIESMICH mit BOM (UTF-8) und Windows-Zeilenenden');
ok(readme.includes('Stand der Sicherung: 10.12.2026, 02:20 Uhr') && readme.includes('Heruntergeladen: 12.12.2026, 09:05 Uhr'), 'LIESMICH: Stand und Zeitpunkt in Zürcher Zeit');
ok(readme.includes('3 Dateien (18 B)') && readme.includes('datenbank/trick2-sicherung-2026-12-10_0220.json.gz'), 'LIESMICH: Anzahl und Grösse der Dateien, Name des Datenbank-Stands');
ok(readme.indexOf('- c2: Alpha Wachdienst GmbH') > 0 && readme.indexOf('- c2: Alpha') < readme.indexOf('- c1: Muster Schädlingsbekämpfung AG'), 'LIESMICH: Ordner der Firmen mit Namen, nach Name sortiert');
ok(readme.includes('nicht per E-Mail versenden') && readme.includes('WIEDERHERSTELLEN') && !readme.includes('FEHLENDE'), 'LIESMICH: Aufbewahren, Wiederherstellen, keine fehlenden Dateien');
ok(!/ß/.test(readme), 'LIESMICH ohne ß');

// Eine Datei fehlt auch beim zweiten Versuch, eine Firma gibt es nicht mehr
calls = {};
const b2 = { ...bundle, files: [...bundle.files, { path: 'c9/weg.pdf', url: 'u-weg', size: 5, mime: 'application/pdf' }] };
res = await B.buildBundle(b2, { get, zip: Z.zip, companies, parallel: 2 });
z = readZip(new Uint8Array(await res.blob.arrayBuffer()));
eq(res.missing, ['c9/weg.pdf'], 'Datei, die sich nicht laden lässt, fehlt in der Liste');
eq(calls['u-weg'], 2, 'Auch sie wird zweimal versucht');
ok(!z.out.has('dateien/c9/weg.pdf') && z.out.size === 5, 'Sie fehlt in der ZIP, alles andere ist da');
const readme2 = new TextDecoder().decode(z.out.get('LIESMICH.txt'));
ok(readme2.includes('FEHLENDE DATEIEN (1') && readme2.includes('- c9/weg.pdf'), 'LIESMICH nennt die fehlende Datei');
ok(!readme2.includes('c9:'), 'Ordner ohne enthaltene Datei nicht in der Firmenliste');

// Ohne Datenbank-Stand keine ZIP
let thrown = '';
try { await B.buildBundle({ ...bundle, db: { ...bundle.db, url: 'u-fehlt' } }, { get, zip: Z.zip, companies }); } catch (e) { thrown = e.message; }
ok(/Datenbank-Stand liess sich nicht laden/.test(thrown), 'Datenbank-Stand fehlt: Meldung, keine ZIP');
// Keine Dateien: nur LIESMICH und Datenbank-Stand
res = await B.buildBundle({ ...bundle, files: [] }, { get, zip: Z.zip, companies: [] });
eq(readZip(new Uint8Array(await res.blob.arrayBuffer())).order, ['LIESMICH.txt', 'datenbank/trick2-sicherung-2026-12-10_0220.json.gz'], 'Ohne Dateien: LIESMICH und Datenbank-Stand');
// Firma unbekannt
const r3 = B.bundleReadme({ at: bundle.at, created: new Date(), dbName: 'x.json.gz', files: [{ path: 'c7/a.jpg', size: 1 }], missing: [], companies: [] });
ok(r3.includes('- c7: Firma nicht mehr vorhanden') && r3.includes('1 Datei (1 B)'), 'Unbekannte Firma und Einzahl «1 Datei»');

console.log(fails ? `\n${fails} Prüfung(en) fehlgeschlagen` : '\nAlles ok');
process.exit(fails ? 1 : 0);
