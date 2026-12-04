// Personalplanung: Arbeitszeit, Pausen, Überschneidungen (auch über Mitternacht) und Kalender
// Start: node tests/planung.test.mjs
import ts from 'typescript';
import { readFileSync } from 'node:fs';

process.env.TZ = 'Europe/Zurich'; // Sommerzeit-Wechsel wie bei den Kunden

const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const js = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const format = url(js(src('../src/lib/format.ts')));
const m = await import(url(js(src('../src/lib/shifts.ts')).replace("'./format'", `'${format}'`)));

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)})`);

const F = { start_time: '06:00', end_time: '14:30', breaks: [{ start: '10:00', minutes: 30 }] };
const N = { start_time: '22:00', end_time: '06:00', breaks: [{ start: '02:00', minutes: 30 }] };
const S = { start_time: '13:30:00', end_time: '22:00:00', breaks: [{ start: '18:00', minutes: 30 }] };

// Zeiten und Arbeitszeit
eq(m.span(F), [360, 870], 'Frühschicht in Minuten');
eq(m.span(N), [1320, 1800], 'Nachtschicht endet am Folgetag');
ok(m.overnight(N) && !m.overnight(F), 'Über Mitternacht erkannt');
eq(m.workMin(F), 480, 'Frühschicht: 8 Std. Arbeitszeit');
eq(m.workMin(N), 450, 'Nachtschicht: 7.5 Std. Arbeitszeit');
eq(m.workMin({ ...S, breaks: [...S.breaks, { start: '16:00', minutes: 15 }] }), 465, 'Zwei Pausen werden abgezogen');
eq(m.hoursText(480), '8 Std.', 'Stunden ganz');
eq(m.hoursText(465), '7.8 Std.', 'Stunden auf eine Stelle');
eq(m.timeText(S), '13:30–22:00', 'Zeiten aus der Datenbank (mit Sekunden)');
eq(m.breaksText(F.breaks), '10:00–10:30 (30 Min.)', 'Pause als Text');
eq(m.breaksText([]), 'keine Pause', 'Ohne Pause');
eq(m.fromMin(1470), '00:30', 'Minuten nach Mitternacht');

// Prüfung wie in der Datenbank (shifts_guard)
eq(m.checkShift(F), null, 'Frühschicht gültig');
eq(m.checkShift(N), null, 'Nachtschicht mit Pause nach Mitternacht gültig');
eq(m.checkShift({ ...N, breaks: [{ start: '23:30', minutes: 30 }] }), null, 'Nachtschicht mit Pause vor Mitternacht gültig');
eq(m.checkShift({ ...F, end_time: '06:00' }), 'Beginn und Ende dürfen nicht gleich sein.', 'Beginn = Ende');
eq(m.checkShift({ ...F, start_time: '' }), 'Bitte Beginn und Ende angeben.', 'Beginn fehlt');
eq(m.checkShift({ ...S, breaks: [{ start: '23:00', minutes: 15 }] }), 'Die Pause um 23:00 liegt ausserhalb der Schicht.', 'Pause nach Schichtende');
eq(m.checkShift({ ...N, breaks: [{ start: '05:45', minutes: 30 }] }), 'Die Pause um 05:45 liegt ausserhalb der Schicht.', 'Pause ragt über das Ende der Nachtschicht');
eq(m.checkShift({ ...F, breaks: [{ start: '10:00', minutes: 4 }] }), 'Eine Pause dauert 5 bis 240 Minuten.', 'Pause zu kurz');
eq(m.checkShift({ ...F, breaks: [{ start: '10:00', minutes: 241 }] }), 'Eine Pause dauert 5 bis 240 Minuten.', 'Pause zu lang');
eq(m.checkShift({ ...F, breaks: Array.from({ length: 7 }, (_, i) => ({ start: `0${6 + (i % 3)}:00`, minutes: 5 })) }), 'Höchstens 6 Pausen pro Schicht.', 'Höchstens 6 Pausen');
eq(m.checkShift({ start_time: '08:00', end_time: '09:00', breaks: [{ start: '08:00', minutes: 30 }, { start: '08:30', minutes: 30 }] }), 'Die Pausen sind länger als die Schicht.', 'Pausen so lang wie die Schicht');

// Überschneidungen
const at = (profile_id, date, s, id) => ({ id, profile_id, date, ...s });
const plan = [at('p1', '2026-12-05', N, 'n1'), at('p1', '2026-12-04', F, 'f1'), at('p2', '2026-12-04', S, 's2')];
eq(m.clash(at('p1', '2026-12-04', { start_time: '14:00', end_time: '18:00' }), plan)?.id, 'f1', 'Gleicher Tag überschneidet');
eq(m.clash(at('p1', '2026-12-04', { start_time: '14:30', end_time: '18:00' }), plan), null, 'Direkt anschliessend ist erlaubt');
eq(m.clash(at('p1', '2026-12-06', { start_time: '05:00', end_time: '10:00' }), plan)?.id, 'n1', 'Nachtschicht vom Vortag überschneidet am Morgen');
eq(m.clash(at('p1', '2026-12-06', { start_time: '06:00', end_time: '10:00' }), plan), null, 'Nach Ende der Nachtschicht frei');
eq(m.clash(at('p1', '2026-12-04', { start_time: '23:00', end_time: '07:00' }), [at('p1', '2026-12-05', { start_time: '06:00', end_time: '10:00' }, 'x')])?.id, 'x', 'Neue Nachtschicht ragt in die Schicht am Folgetag');
eq(m.clash(at('p3', '2026-12-04', F), plan), null, 'Andere Person: keine Überschneidung');
eq(m.clash(at('p1', '2026-12-04', { ...F, end_time: '15:00' }, 'f1'), plan), null, 'Beim Ändern zählt die eigene Schicht nicht');

// Pausen sortieren, nächste Schicht
eq(m.sortBreaks([{ start: '02:00', minutes: 30 }, { start: '23:30', minutes: 15 }], '22:00').map((b) => b.start), ['23:30', '02:00'], 'Pausen ab Schichtbeginn sortiert (über Mitternacht)');
const now = new Date(2026, 11, 6, 4, 0); // So 06.12.2026, 04:00
const mine = [at('p1', '2026-12-04', F, 'a'), at('p1', '2026-12-05', N, 'b'), at('p1', '2026-12-07', F, 'c')];
eq(m.nextShift(mine, now)?.id, 'b', 'Laufende Nachtschicht vom Vortag ist die nächste Schicht');
eq(m.nextShift(mine, new Date(2026, 11, 6, 7, 0))?.id, 'c', 'Nach Schichtende kommt die folgende');
eq(m.whenText('2026-12-05', now), 'Seit gestern', 'Seit gestern');
eq(m.whenText('2026-12-07', now), 'Morgen', 'Morgen');
eq(m.whenText('2026-12-10', now), 'Donnerstag, 10.12.2026', 'Wochentag und Datum');

// Kalender
eq(m.weekday('2026-12-04'), 4, 'Freitag = 4 (Montag = 0)');
eq(m.weekStart('2026-12-06'), '2026-11-30', 'Sonntag gehört zur Woche ab Montag');
eq(m.isoWeek('2026-12-04'), 49, 'KW 49');
eq(m.isoWeek('2027-01-01'), 53, '1.1.2027 liegt in KW 53 von 2026');
eq(m.isoWeek('2024-12-30'), 1, '30.12.2024 liegt in KW 1 von 2025');
eq(m.addDays('2026-03-28', 2), '2026-03-30', 'Tage zählen über den Sommerzeit-Wechsel');
eq(m.dayDiff('2026-10-24', '2026-10-26'), 2, 'Tagesabstand über den Winterzeit-Wechsel');
eq(m.range('monat', '2028-02-10'), ['2028-02-01', '2028-02-29'], 'Februar im Schaltjahr');
eq(m.shiftBy('monat', '2026-01-31', 1), '2026-02-01', 'Nächster Monat ab dem 31.');
eq(m.shiftBy('woche', '2026-12-04', -1), '2026-11-27', 'Vorherige Woche');
eq(m.rangeLabel('woche', '2026-12-04'), 'KW 49 · 30.11.–06.12.2026', 'Wochenbezeichnung');
eq(m.rangeLabel('tag', '2026-12-04'), 'Freitag, 4. Dezember 2026', 'Tagesbezeichnung');
eq(m.planDates('2026-11-30', '2026-12-13', [0, 1, 2, 3, 4]).length, 10, 'Zwei Wochen Mo–Fr = 10 Tage');
eq(m.planDates('2026-11-30', '2026-12-13', [5, 6]), ['2026-12-05', '2026-12-06', '2026-12-12', '2026-12-13'], 'Nur Wochenende');

// Lesbare Schrift auf den Farben
eq(m.ink('#2563EB'), '#fff', 'Blau: weisse Schrift');
eq(m.ink('#12294A'), '#fff', 'Marineblau: weisse Schrift');
eq(m.ink('#F59E0B'), '#12294A', 'Orange: dunkle Schrift');

console.log(fails ? `\n${fails} Fehler` : '\nAlle Planungs-Funktionen bestanden.');
process.exit(fails ? 1 : 0);
