// Kontrollrundgänge: Code aus QR-Inhalt oder Eingabe lesen, Etikett-Schreibweise, Adresse im QR-Code, Dauer, Auswertung eines
// Rundgangs (Reihenfolge, gelöschte Punkte, Mängel, manuell, Sollzeit) und Kurztext.
// Start: node tests/rundgaenge.test.mjs
import ts from 'typescript';
import { readFileSync } from 'node:fs';

const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const js = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const R = await import(url(js(src('../src/modules/rundgaenge/rundgaenge.ts'))));

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)})`);

// ---------- Codes ----------
eq(R.fmtCode('LZNTRA2345'), 'LZNTR-A2345', 'Etikett: ABCDE-FGHIJ');
eq(R.fmtCode('ABC'), 'ABC', 'Kurzer Text bleibt');
eq(R.readCode('LZNTR-A2345'), 'LZNTRA2345', 'Eingabe mit Bindestrich');
eq(R.readCode('  lzntr a2345 '), 'LZNTRA2345', 'Klein und mit Leerzeichen');
eq(R.readCode('https://trick2.com/#/k/LZNTRA2345'), 'LZNTRA2345', 'Adresse aus dem QR-Code');
eq(R.readCode('https://trick2.com/index.html#/m/rundgaenge?code=HTLKCH2345'), 'HTLKCH2345', 'Adresse mit ?code=');
eq([R.readCode('ABCDE-FGH10'), R.readCode('ABCDEFGHIO'), R.readCode('ABC'), R.readCode('ABCDEFGHJKL'), R.readCode('https://example.com/x')], [null, null, null, null, null],
  'Ungültig: 0, 1, I, O, zu kurz, zu lang, fremde Adresse');
eq(R.codeUrl('https://trick2.com/', 'LZNTRA2345'), 'https://trick2.com/#/k/LZNTRA2345', 'Adresse im QR-Code');
eq(R.codeUrl('http://localhost:4980/index.html#/m/rundgaenge?x=1', 'LZNTRA2345'), 'http://localhost:4980/index.html#/k/LZNTRA2345', 'Adresse mit index.html: ohne alten Teil nach #');
eq(R.codeUrl('https://example.ch/app', 'LZNTRA2345'), 'https://example.ch/app/#/k/LZNTRA2345', 'Unterordner ohne Schrägstrich');
eq(R.readCode(R.codeUrl('https://trick2.com', 'HTLDCH4567')), 'HTLDCH4567', 'Adresse und Lesen passen zusammen');

// ---------- Dauer und Zeit ----------
eq([R.dur(0), R.dur(59_000), R.dur(12 * 60000), R.dur(65 * 60000), R.dur(-5000)], ['0 Min.', '1 Min.', '12 Min.', '1 Std. 05 Min.', '0 Min.'], 'Dauer');
eq([R.hm('2026-12-14T22:05:00Z'), R.dmyOf('2026-12-14T23:30:00Z'), R.dayOf('2026-12-14T23:30:00Z')], ['23:05', '15.12.2026', '2026-12-15'], 'Uhrzeit und Datum in Schweizer Zeit');
eq(R.hm('2026-07-01T10:00:00Z'), '12:00', 'Sommerzeit');

// ---------- Auswertung ----------
const plan = [{ id: 'a', name: 'Tor', place: 'Ost', task: '' }, { id: 'b', name: 'Halle', place: '', task: '' }, { id: 'c', name: 'Keller', place: '', task: '' }];
const run = { id: 'r1', plan, in_order: true, minutes: 20, started_at: '2026-12-14T22:00:00Z', finished_at: null, status: 'laeuft' };
const sc = (id, cp, name, min, o = {}) => ({ id, run_id: 'r1', checkpoint_id: cp, cp_name: name, scanned_at: new Date(Date.parse(run.started_at) + min * 60000).toISOString(), method: 'qr', reason: '', result: 'ok', note: '', photo_path: null, ...o });
let s = R.runStats(run, [], Date.parse(run.started_at) + 5 * 60000);
eq([s.done, s.total, s.open.length, s.next?.point.id, s.overTime, s.ms], [0, 3, 3, 'a', false, 300000], 'Ohne Scans: nächster Punkt ist der erste');
s = R.runStats(run, [sc('s1', 'a', 'Tor', 2), sc('x', 'b', 'Halle', 3, { run_id: 'anderer' })], Date.parse(run.started_at) + 25 * 60000);
eq([s.done, s.next?.point.id, s.overTime], [1, 'b', true], 'Scans anderer Rundgänge zählen nicht; Sollzeit überschritten');
s = R.runStats({ ...run, in_order: false }, [sc('s1', 'a', 'Tor', 2)]);
eq(s.next, null, 'Freie Reihenfolge: kein «als Nächstes»');
s = R.runStats({ ...run, finished_at: '2026-12-14T22:18:00Z', status: 'abgeschlossen' },
  [sc('s1', 'a', 'Tor', 2), sc('s2', null, 'Halle', 9, { result: 'mangel', note: 'offen' }), sc('s3', 'c', 'Keller', 15, { method: 'manuell', reason: 'Etikett fehlt' })], Date.parse('2027-01-01'));
eq([s.done, s.defects, s.manual, s.ms, s.overTime, s.rows.map((r) => r.scan?.id ?? null)], [3, 1, 1, 18 * 60000, false, ['s1', 's2', 's3']],
  'Abgeschlossen: Dauer bis Ende, gelöschter Punkt über den Namen zugeordnet, Mangel und manuell gezählt');
eq(R.summary(s), '3 von 3 Punkten · 1 Mangel', 'Kurztext mit Mangel');
eq([R.summary({ done: 1, total: 1, defects: 0 }), R.summary({ done: 2, total: 6, defects: 3 })], ['1 von 1 Punkt', '2 von 6 Punkten · 3 Mängel'], 'Kurztext Einzahl und Mehrzahl');
eq(R.runStats({ ...run, plan: [] }, []).total, 0, 'Leerer Plan');

console.log(fails ? `\n${fails} Prüfung(en) fehlgeschlagen.` : '\nAlle Rundgang-Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
