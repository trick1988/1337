// Qualitätskontrolle: Arten und Bewertungen wie in 0043_qualitaet.sql, Bewertung in Prozent (wie qc_score und das Demo), Zähler,
// Anzeige der Bewertung und der Mängel, Ergebnis, Mängelliste und Text für die Nacharbeit, Listen aus Text, neue Kontrolle mit Räumen
// aus dem Objektbuch, Bewerten (nochmals tippen hebt auf), Rest in Ordnung, Räume dazu und entfernen, Abschliessen, Standardvorlagen,
// Kennzahlen, Verlauf pro Objekt, Filter und CSV (Excel, keine Formeln) – wie in der Oberfläche und im Demo.
// Start: node tests/qualitaet.test.mjs
import ts from 'typescript';
import { readFileSync } from 'node:fs';

const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const js = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const format = url(js(src('../src/lib/format.ts')));
const shared = url(js(src('../src/modules/shared.ts')).replace(/'\.\.\/lib\/format(\.ts)?'/g, `'${format}'`));
const wachbuch = url(js(src('../src/modules/wachbuch/wachbuch.ts')));
const zaehler = url(js(src('../src/modules/zaehler/zaehler.ts')).replace(/'\.\.\/wachbuch\/wachbuch(\.ts)?'/g, `'${wachbuch}'`));
const objektbuch = url(js(src('../src/modules/objektbuch/objektbuch.ts'))
  .replace(/'\.\.\/\.\.\/lib\/format(\.ts)?'/g, `'${format}'`).replace(/'\.\.\/shared(\.ts)?'/g, `'${shared}'`)
  .replace(/'\.\.\/zaehler\/zaehler(\.ts)?'/g, `'${zaehler}'`));
const Q = await import(url(js(src('../src/modules/qualitaet/qualitaet.ts'))
  .replace(/'\.\.\/\.\.\/lib\/format(\.ts)?'/g, `'${format}'`).replace(/'\.\.\/shared(\.ts)?'/g, `'${shared}'`)
  .replace(/'\.\.\/zaehler\/zaehler(\.ts)?'/g, `'${zaehler}'`).replace(/'\.\.\/objektbuch\/objektbuch(\.ts)?'/g, `'${objektbuch}'`)));
const SQL = src('../supabase/migrations/0043_qualitaet.sql');
const DEMO = src('../src/lib/backend.demo.data.ts');

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)})`);

const row = (c, r = null, o = {}) => ({ c, r, n: '', p: null, ...o });
const area = (name, rows) => ({ name, rows });
let cn = 0;
const check = (o = {}) => ({
  id: 'q' + ++cn, company_id: 'c1', template_id: null, title: 'Kontrolle ' + cn, kind: 'reinigung', customer_id: 'k1', site_id: null, job_id: null,
  object_name: 'Geschäftshaus Altstadt', checked_on: '2026-12-01', inspector_id: 'p1', inspector_name: 'Sandra Meier', present: '', target: 85,
  items: [], status: 'abgeschlossen', score: 90, note: '', signer_name: '', sign_path: null, closed_at: null, closed_by: null,
  created_by: 'p1', created_at: '2026-12-01T08:00:00Z', updated_at: '2026-12-01T08:00:00Z', ...o
});

// ---------- Listen wie in der Datenbank ----------
const sqlList = (col) => [...new Set([...SQL.matchAll(new RegExp(`check \\(${col} in \\(([^)]*)\\)\\)`, 'g'))]
  .flatMap((x) => [...x[1].matchAll(/'([a-z_]*)'/g)].map((y) => y[1])))].sort();
eq([...Q.KINDS].sort(), sqlList('kind'), 'Drei Arten wie in der Datenbank');
ok(Q.KINDS.every((k) => Q.KIND[k]), 'Jede Art hat eine Bezeichnung');
eq([Q.KIND.reinigung, Q.KIND.abnahme, Q.KIND.allgemein], ['Reinigungskontrolle', 'Abnahme', 'Objektkontrolle'], 'Bezeichnungen der Arten');
eq(Q.RATINGS, ['ok', 'leicht', 'schwer', 'na'], 'Vier Bewertungen');
eq(Q.RATINGS.map((r) => Q.RATING[r].weight), [1, 0.5, 0, null], 'Gewichte: OK 1, leicht ½, schwer 0, n. v. zählt nicht');
eq(Q.RATINGS.map((r) => Q.RATING[r].cls), ['blue', 'amber', 'red', ''], 'Farben: blau, gelb, rot (kein Grün)');
ok(Q.isDefect('leicht') && Q.isDefect('schwer') && !Q.isDefect('ok') && !Q.isDefect('na') && !Q.isDefect(null), 'Mangel = leicht oder schwer');
ok(SQL.includes("when 'ok' then 1 when 'leicht' then 0.5 else 0"), 'qc_score: dieselben Gewichte in der Datenbank');
ok(SQL.includes('> 80') && SQL.includes('> 40') && SQL.includes('> 30') && SQL.includes('> 1500') && Q.MAX_AREAS === 80 && Q.MAX_ROWS === 40 && Q.MAX_CRITERIA === 30 && Q.MAX_POINTS === 1500,
  'Grenzen wie in der Datenbank (80 Räume, 40 Kriterien pro Raum, 30 pro Vorlage, 1500 Punkte)');

// ---------- Bewertung ----------
eq(Q.score([]), null, 'Keine Punkte: keine Bewertung');
eq(Q.score([area('A', [row('Boden'), row('Glas')])]), null, 'Nichts bewertet: keine Bewertung');
eq(Q.score([area('A', [row('Boden', 'na'), row('Glas', 'na')])]), null, 'Alles «nicht vorhanden»: keine Bewertung');
eq(Q.score([area('A', [row('Boden', 'ok'), row('Glas', 'ok')])]), 100, 'Alles in Ordnung: 100');
eq(Q.score([area('A', [row('Boden', 'ok'), row('Glas', 'leicht'), row('Wand', 'schwer'), row('Lift', 'na'), row('Tür')])]), 50, 'OK + leicht + schwer (n. v. und offen zählen nicht): 50');
eq(Q.score([area('A', [row('a', 'ok'), row('b', 'ok')]), area('B', [row('a', 'leicht')])]), 83.3, 'Über alle Räume, eine Stelle: 83.3');
eq(Q.score([row('a', 'ok'), row('b', 'schwer'), row('c', 'ok')]), 66.7, 'Auch für die Zeilen eines Raums: 66.7');
const big = [area('A', [...Array(7)].map((_, i) => row('k' + i, i < 6 ? 'ok' : 'leicht')))];
eq(Q.score(big), 92.9, '6 OK und 1 leicht: 92.9');
// Demo rechnet gleich
const demoScore = DEMO.match(/const qcScore = \(items: QcAreaD\[\]\) => \{[\s\S]*?\n  \};/)?.[0] ?? '';
ok(/'ok' \? 1 : r\.r === 'leicht' \? 0\.5 : r\.r === 'schwer' \? 0 : null/.test(demoScore) && demoScore.includes('Math.round((1000 *'), 'Demo: dieselben Gewichte und eine Stelle');

const cnt = Q.counts([area('A', [row('a', 'ok'), row('b', 'leicht'), row('c')]), area('B', [row('a', 'schwer'), row('b', 'na'), row('c', 'ok')])]);
eq(cnt, { total: 6, rated: 5, open: 1, ok: 2, leicht: 1, schwer: 1, na: 1 }, 'Zähler über alle Räume');
eq(Q.areaCounts(area('A', [row('a', 'ok'), row('b')])), { total: 2, rated: 1, open: 1, ok: 1, leicht: 0, schwer: 0, na: 0 }, 'Zähler eines Raums');

eq(Q.fmtScore(null), '–', 'Ohne Bewertung: Strich');
eq(Q.fmtScore(undefined), '–', 'Undefiniert: Strich');
eq(Q.fmtScore(92.5), '92.5 %', 'Prozent mit geschütztem Leerzeichen');
eq(Q.fmtScore(100), '100 %', '100 ohne Nachkommastelle');
eq(Q.fmtScore('80.6'), '80.6 %', 'Zahl als Text (numeric aus der Datenbank)');
eq([Q.defectsText(0), Q.defectsText(1), Q.defectsText(2)], ['0 Mängel', '1 Mangel', '2 Mängel'], 'Einzahl und Mehrzahl der Mängel');

eq([Q.passed(null, 85), Q.passed(85, 85), Q.passed(84.9, 85), Q.passed('90', 85)], [null, true, false, true], 'Ziel erreicht ab dem Zielwert');
eq(Q.result({ status: 'offen', score: null, target: 85 }), { text: 'Offen', cls: '' }, 'Ergebnis offen');
eq(Q.result({ status: 'abgeschlossen', score: 85, target: 85 }), { text: 'Ziel erreicht', cls: 'blue' }, 'Ergebnis erreicht (blau)');
eq(Q.result({ status: 'abgeschlossen', score: 80.6, target: 85 }), { text: 'Ziel verfehlt', cls: 'red' }, 'Ergebnis verfehlt (rot)');

// ---------- Mängel und Nacharbeit ----------
const items = [
  area('Empfang', [row('Boden', 'leicht', { n: 'Streifen' }), row('Glas', 'schwer', { p: 'c1/qc/glas.jpg' }), row('Abfall', 'ok')]),
  area('WC', [row('Spiegel', 'na'), row('Lavabo', 'leicht')])
];
eq(Q.defects(items).map((d) => `${d.area}/${d.c}/${d.r}`), ['Empfang/Glas/schwer', 'Empfang/Boden/leicht', 'WC/Lavabo/leicht'], 'Mängel nach Räumen, schwere zuerst');
eq(Q.defects(items)[0].p, 'c1/qc/glas.jpg', 'Mangel mit Foto');
eq(Q.defects(items)[1].n, 'Streifen', 'Mangel mit Bemerkung');
const notes = Q.reworkNotes({ title: 'Unterhaltsreinigung', checked_on: '2026-12-01', score: 62.5, items });
eq(notes.split('\n'), [
  'Nacharbeit aus «Unterhaltsreinigung» vom 01.12.2026 (Bewertung 62.5 %):',
  '- Empfang · Glas: schwerer mangel',
  '- Empfang · Boden: leichter mangel – Streifen',
  '- WC · Lavabo: leichter mangel'
], 'Text für den Auftrag «Nacharbeit»');
const many = [area('Grossraum', [...Array(40)].map((_, i) => row('Kriterium Nummer ' + i, 'schwer', { n: 'x'.repeat(60) })))];
const long = Q.reworkNotes({ title: 'T', checked_on: '2026-12-01', score: 0, items: many });
ok(long.length <= 1000 && long.endsWith('...'), `Nacharbeit höchstens 1000 Zeichen (${long.length})`);

// ---------- Listen aus Text ----------
eq(Q.parseLines('  Büro 1 \r\n\nBüro 2\nBüro 1\n  \nKüche'), ['Büro 1', 'Büro 2', 'Küche'], 'Eine Zeile pro Eintrag, ohne Leerzeichen, leere und doppelte');
eq(Q.parseLines(''), [], 'Leerer Text: leere Liste');
eq(Q.parseLines(null), [], 'Kein Text: leere Liste');
eq(Q.listError([], 'Kriterien', 30), 'Bitte mindestens ein Kriterium angeben.', 'Kriterien: mindestens eines');
eq(Q.listError([], 'Räume', 80), '', 'Räume dürfen leer sein');
eq(Q.listError(['x'.repeat(121)], 'Räume', 80), 'Räume: höchstens 120 Zeichen pro Eintrag.', 'Höchstens 120 Zeichen');
ok(SQL.includes("'%s: höchstens 120 Zeichen pro Eintrag.'") && DEMO.includes('`${what}: höchstens 120 Zeichen pro Eintrag.`'), 'Dieselbe Meldung in Datenbank und Demo');
eq(Q.listError([...Array(31)].map((_, i) => 'k' + i), 'Kriterien', 30), 'Höchstens 30 Kriterien.', 'Höchstens 30 Kriterien');
eq(Q.listError([...Array(80)].map((_, i) => 'r' + i), 'Räume', 80), '', '80 Räume sind erlaubt');

// ---------- Neue Kontrolle ----------
eq(Q.buildItems([], ['Boden', 'Glas']), [{ name: 'Gesamtes Objekt', rows: [row('Boden'), row('Glas')] }], 'Ohne Räume: «Gesamtes Objekt»');
eq(Q.WHOLE, 'Gesamtes Objekt', 'Name des Bereichs ohne Räume');
const built = Q.buildItems(['Büro', 'WC'], ['Boden']);
eq(built.map((a) => a.name), ['Büro', 'WC'], 'Ein Bereich pro Raum');
ok(built.every((a) => a.rows.length === 1 && a.rows[0].r === null && a.rows[0].n === '' && a.rows[0].p === null), 'Jedes Kriterium offen, ohne Bemerkung und Foto');
const rooms = [
  { id: 'r1', floor: '1. OG', name: 'Büro 2', sort: 2 }, { id: 'r2', floor: 'EG', name: 'Empfang', sort: 1 },
  { id: 'r3', floor: 'UG', name: 'Archiv', sort: 3 }, { id: 'r4', floor: '', name: 'Lift', sort: 4 }, { id: 'r5', floor: 'EG', name: 'Empfang', sort: 5 }
];
const fromBook = Q.roomsFromBook(rooms);
ok(fromBook.includes('EG · Empfang') && fromBook.includes('1. OG · Büro 2') && fromBook.includes('Lift'), 'Räume aus dem Objektbuch mit Geschoss');
ok(fromBook.indexOf('UG · Archiv') < fromBook.indexOf('EG · Empfang') && fromBook.indexOf('EG · Empfang') < fromBook.indexOf('1. OG · Büro 2'), 'Sortiert nach Geschoss (UG, EG, OG)');
eq(fromBook.filter((x) => x === 'EG · Empfang').length, 1, 'Gleicher Raum nur einmal');

// ---------- Bewerten ----------
const base = Q.buildItems(['Büro', 'WC'], ['Boden', 'Glas', 'Abfall']);
let it = Q.rate(base, 0, 1, 'leicht');
eq(it[0].rows[1].r, 'leicht', 'Bewerten');
eq(base[0].rows[1].r, null, 'Die alte Liste bleibt unverändert');
ok(it[1] === base[1] && it[0].rows[0] === base[0].rows[0], 'Andere Räume und Punkte bleiben dieselben Objekte');
it = Q.setNote(it, 0, 1, 'Fingerabdrücke');
it = Q.setPhoto(it, 0, 1, 'c1/qc/a.jpg');
eq([it[0].rows[1].n, it[0].rows[1].p], ['Fingerabdrücke', 'c1/qc/a.jpg'], 'Bemerkung und Foto');
eq(Q.setNote(it, 0, 1, 'y'.repeat(600))[0].rows[1].n.length, 500, 'Bemerkung höchstens 500 Zeichen');
it = Q.rate(it, 0, 1, 'leicht');
eq(it[0].rows[1].r, null, 'Nochmals dieselbe Bewertung hebt sie auf');
eq([it[0].rows[1].n, it[0].rows[1].p], ['Fingerabdrücke', 'c1/qc/a.jpg'], 'Bemerkung und Foto bleiben beim Aufheben');
it = Q.rate(it, 0, 1, 'schwer');
it = Q.rate(it, 0, 1, 'ok');
eq(it[0].rows[1].r, 'ok', 'Andere Bewertung ersetzt die alte');
eq(Q.setPhoto(it, 0, 1, null)[0].rows[1].p, null, 'Foto entfernen');
it = Q.rate(it, 0, 0, 'schwer');
it = Q.restOk(it, 0);
eq(it[0].rows.map((r) => r.r), ['schwer', 'ok', 'ok'], 'Rest in Ordnung: nur offene Punkte');
eq(it[1].rows.map((r) => r.r), [null, null, null], 'Rest in Ordnung: nur dieser Raum');

// ---------- Räume dazu und entfernen ----------
it = Q.addArea(it, '  Küche  ');
eq(it[2].name, 'Küche', 'Raum dazu (ohne Leerzeichen)');
eq(it[2].rows.map((r) => r.c), ['Boden', 'Glas', 'Abfall'], 'Mit den Kriterien des ersten Raums');
ok(it[2].rows.every((r) => r.r === null), 'Neuer Raum ist offen');
eq(Q.addArea([], 'Lager', ['Regale'])[0].rows.map((r) => r.c), ['Regale'], 'Mit übergebenen Kriterien');
eq(Q.addArea([], 'Lager')[0].rows, [], 'Ohne Räume und Kriterien: leer');
eq(Q.addArea([], 'z'.repeat(130))[0].name.length, 120, 'Name höchstens 120 Zeichen');
eq(Q.removeArea(it, 1).map((a) => a.name), ['Büro', 'Küche'], 'Raum entfernen');

// ---------- Abschliessen ----------
eq(Q.closeError([]), 'Die Kontrolle hat noch keine Räume.', 'Ohne Räume nicht abschliessen');
eq(Q.closeError(it), 'Bitte zuerst alle Punkte bewerten (6 offen).', 'Offene Punkte nennen');
eq(Q.closeError([area('A', [row('a', 'na')])]), 'Mindestens ein Punkt muss bewertet sein (nicht alles «nicht vorhanden»).', 'Nicht alles «nicht vorhanden»');
ok(DEMO.includes("'Mindestens ein Punkt muss bewertet sein (nicht alles «nicht vorhanden»).'"), 'Dieselbe Meldung im Demo');
eq(Q.closeError(Q.restOk(Q.restOk(Q.restOk(it, 0), 1), 2)), '', 'Alles bewertet: bereit');

// ---------- Standardvorlagen ----------
eq(Q.STANDARD.map((s) => [s.name, s.kind, s.target]), [
  ['Unterhaltsreinigung Büro', 'reinigung', 85], ['Sanitärreinigung', 'reinigung', 90],
  ['Treppenhaus und Allgemeinflächen', 'reinigung', 85], ['Wohnungsabnahme', 'abnahme', 95]
], 'Vier Standardvorlagen');
ok(Q.STANDARD.every((s) => s.criteria.length >= 1 && s.criteria.length <= 30 && s.areas.length <= 80 && s.target >= 50 && s.target <= 100
  && [...s.areas, ...s.criteria].every((x) => x.length <= 120) && s.notes.length <= 1000 && new Set(s.criteria).size === s.criteria.length), 'Standardvorlagen passen in die Datenbank');
ok(Q.STANDARD.every((s) => !/ß/.test(JSON.stringify(s))), 'Schweizer Schreibweise (kein ß)');
eq(Object.keys(Q.stdRow(Q.STANDARD[1])), ['name', 'kind', 'target', 'areas', 'criteria', 'notes'], 'Zeile für die Datenbank');
eq(Q.missingStd([{ name: 'sanitarreinigung' }, { name: 'Wohnungsabnahme' }, { name: 'Unterhaltsreinigung Büro' }]).map((s) => s.name), ['Treppenhaus und Allgemeinflächen'],
  'Fehlende Standardvorlagen (Gross/Klein und Umlaute egal)');
eq(Q.missingStd([]).length, 4, 'Ohne Vorlagen fehlen alle vier');

// ---------- Kennzahlen ----------
const list = [
  check({ checked_on: '2026-12-10', score: 95, target: 85 }),
  check({ checked_on: '2026-11-01', score: 80, target: 85 }),
  check({ checked_on: '2026-09-17', score: 70, target: 85 }), // genau 90 Tage zurück: nicht mehr dabei
  check({ checked_on: '2026-12-16', status: 'offen', score: null }),
  check({ checked_on: '2026-12-12', status: 'offen', score: null })
];
eq(Q.stats(list, '2026-12-16'), { count: 2, avg: 87.5, below: 1, open: 2 }, 'Kennzahlen der letzten 90 Tage');
eq(Q.stats(list, '2026-12-16', 365), { count: 3, avg: 81.7, below: 2, open: 2 }, 'Kennzahlen über ein Jahr');
eq(Q.stats([], '2026-12-16'), { count: 0, avg: null, below: 0, open: 0 }, 'Ohne Kontrollen');
eq(Q.stats([check({ checked_on: '2026-12-20' })], '2026-12-16').count, 0, 'Kontrollen in der Zukunft zählen nicht');

// ---------- Verlauf pro Objekt ----------
eq(Q.objectKey({ customer_id: 'k1', site_id: 's1', object_name: 'X' }), 'k1:s1', 'Objekt: Kunde und Liegenschaft');
eq(Q.objectKey({ customer_id: 'k1', site_id: null, object_name: 'X' }), 'k1:', 'Objekt: nur Kunde');
eq(Q.objectKey({ customer_id: null, site_id: null, object_name: 'Haus Müller' }), Q.objectKey({ customer_id: null, site_id: null, object_name: 'haus muller' }), 'Objekt ohne Kunde: Name (Gross/Klein egal)');
eq(Q.objectKey({ customer_id: null, site_id: null, object_name: '' }), 'ohne', 'Ohne Objekt');
const hist = [
  check({ customer_id: 'k1', site_id: 's1', object_name: 'Areal Nord', checked_on: '2026-11-01', score: 90, target: 85 }),
  check({ customer_id: 'k1', site_id: 's1', object_name: 'Areal Nord', checked_on: '2026-12-01', score: 80, target: 85 }),
  check({ customer_id: 'k1', site_id: 's1', object_name: 'Areal Nord', checked_on: '2026-10-01', score: 70, target: 85 }),
  check({ customer_id: 'k1', site_id: 's1', object_name: 'Areal Nord', checked_on: '2026-12-15', status: 'offen', score: null }),
  check({ customer_id: 'k2', site_id: null, object_name: 'Altstadt', checked_on: '2026-12-02', score: 96, target: 90 })
];
const tr = Q.trends(hist);
eq(tr.map((t) => t.name), ['Altstadt', 'Areal Nord'], 'Ein Verlauf pro Objekt, nach Name');
eq(tr[1].checks.map((c) => c.score), [70, 90, 80], 'Älteste zuerst, nur abgeschlossene');
eq([tr[1].avg, tr[1].delta, tr[1].below, tr[1].last.score], [80, -10, 2, 80], 'Durchschnitt, Veränderung, verfehlt, letzte');
eq([tr[0].delta, tr[0].below], [null, 0], 'Eine Kontrolle: keine Veränderung');
eq(Q.trends(hist, 2)[1].checks.map((c) => c.score), [90, 80], 'Höchstens die letzten n Kontrollen');
eq(Q.trends(hist, 2)[1].avg, 80, 'Durchschnitt über alle, nicht nur die gezeigten');
eq(Q.trends([check({ customer_id: null, object_name: '', score: 50 })])[0].name, 'Ohne Objekt', 'Ohne Objektname');

// ---------- Filter ----------
const fl = [
  check({ title: 'Unterhaltsreinigung', checked_on: '2026-12-01', score: 92, target: 85, created_at: '2026-12-01T08:00:00Z' }),
  check({ title: 'Sanitärreinigung', checked_on: '2026-12-03', score: 79.2, target: 90 }),
  check({ title: 'Büro Marco', checked_on: '2026-12-16', status: 'offen', score: null, inspector_name: 'Marco Keller' }),
  check({ title: 'Wohnungsabnahme', kind: 'abnahme', checked_on: '2026-12-01', score: 98, target: 95, created_at: '2026-12-01T09:00:00Z', object_name: 'Lindenstrasse 5–9' })
];
eq(Q.filterChecks(fl, '', 'alle').map((c) => c.title), ['Büro Marco', 'Sanitärreinigung', 'Wohnungsabnahme', 'Unterhaltsreinigung'], 'Neueste zuerst (gleicher Tag: zuletzt erfasst zuerst)');
eq(Q.filterChecks(fl, '', 'offen').map((c) => c.title), ['Büro Marco'], 'Nur offene');
eq(Q.filterChecks(fl, '', 'abgeschlossen').length, 3, 'Nur abgeschlossene');
eq(Q.filterChecks(fl, '', 'verfehlt').map((c) => c.title), ['Sanitärreinigung'], 'Nur Ziel verfehlt');
eq(Q.filterChecks(fl, 'SANITAR', 'alle').map((c) => c.title), ['Sanitärreinigung'], 'Suche ohne Umlaute und Gross/Klein');
eq(Q.filterChecks(fl, 'keller', 'alle').map((c) => c.title), ['Büro Marco'], 'Suche nach Prüfer');
eq(Q.filterChecks(fl, 'abnahme', 'alle').map((c) => c.title), ['Wohnungsabnahme'], 'Suche nach Art und Titel');
eq(Q.filterChecks(fl, 'linden', 'alle').length, 1, 'Suche nach Objekt');

// ---------- CSV ----------
const csvItems = [area('A', [row('a', 'leicht'), row('b', 'schwer'), row('c', 'schwer'), row('d', 'ok')])];
const out = Q.checksCsv([
  check({ title: '=HYPERLINK("x")', object_name: 'Haus; "Süd"', checked_on: '2026-12-01', score: 37.5, target: 85, items: csvItems }),
  check({ title: 'Offen', status: 'offen', score: null, items: [] })
]);
ok(out.startsWith('﻿Datum;Kontrolle;Art;Objekt;Prüfer;Status;Bewertung %;Zielwert %;Ergebnis;Leichte Mängel;Schwere Mängel\r\n'), 'CSV: BOM und Kopfzeile mit Strichpunkt');
const lines = out.slice(1).trimEnd().split('\r\n');
eq(lines[1], `01.12.2026;"'=HYPERLINK(""x"")";Reinigungskontrolle;"Haus; ""Süd""";Sandra Meier;Abgeschlossen;37.5;85;Ziel verfehlt;1;2`, 'CSV: keine Formeln, Anführungszeichen, Zähler');
ok(lines[2].includes(';Offen;;85;Offen;0;0'), 'CSV: offene Kontrolle ohne Bewertung');
eq(lines.length, 3, 'CSV: eine Zeile pro Kontrolle');
ok(out.endsWith('\r\n'), 'CSV endet mit Zeilenumbruch');

// ---------- Oberfläche und Demo ----------
const UI = src('../src/modules/qualitaet/Qualitaet.tsx') + src('../src/modules/qualitaet/dialogs.tsx');
ok(!/ß/.test(UI + src('../src/modules/qualitaet/qualitaet.ts') + src('../src/modules/qualitaet/qualitaetPdf.ts')), 'Oberfläche und PDF: kein ß');
ok(!/green|grün/i.test(src('../src/modules/qualitaet/Qualitaet.tsx')), 'Oberfläche: kein Grün');
ok(DEMO.includes("case 'qc_checks'") && DEMO.includes("case 'qc_templates'"), 'Demo: Rechte für beide Tabellen');
ok(DEMO.includes("['qc_checks', (x, p) => x.sign_path === p || JSON.stringify(x.items ?? []).includes(p)]") && SQL.includes('qc_checks x where x.sign_path = p or strpos(x.items::text, p) > 0'),
  'Unterschrift und Fotos sind Dateien der Kontrolle (Datenbank und Demo)');

console.log(fails ? `\n${fails} Fehler` : '\nAlles in Ordnung');
process.exit(fails ? 1 : 0);
