// Tagesroute: Reihenfolge, Pausen, freie Zeit, 15-Minuten-Takt beim Verschieben, Spalten der Zeitachse
// Start: node tests/route.test.mjs
import ts from 'typescript';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/modules/einsatz/route.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const m = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)})`);

// 15-Minuten-Takt
eq([m.QUARTERS.length, m.QUARTERS[0], m.QUARTERS[1], m.QUARTERS[95]], [96, '00:00', '00:15', '23:45'], 'Auswahl 00:00, 00:15 … 23:45');
ok(['15:00', '15:15', '15:30', '15:45', '16:00'].every((t) => m.QUARTERS.includes(t)), '15:00 / 15:15 / 15:30 / 15:45 / 16:00 sind wählbar');
eq(['15:45', '15:50', '24:00', '9:15'].map(m.isQuarter), [true, false, false, false], 'Viertelstunde erkennen');
eq(m.moveTimes({ start_time: '08:00', end_time: '09:30' }, 14 * 60 + 8), { start_time: '14:15', end_time: '15:45' }, 'Verschieben auf 14:08 ergibt 14:15 (nächste Viertelstunde), Dauer 1½ Std. bleibt');
eq(m.moveTimes({ start_time: '08:00', end_time: '09:30' }, 14 * 60 + 7), { start_time: '14:00', end_time: '15:30' }, 'Verschieben auf 14:07 ergibt 14:00');
eq(m.moveTimes({ start_time: '08:00', end_time: '09:00' }, 14 * 60 + 53), { start_time: '15:00', end_time: '16:00' }, 'Verschieben auf 14:53 ergibt 15:00');
eq(m.moveTimes({ start_time: '08:00', end_time: '09:00' }, 23 * 60 + 40), { start_time: '22:45', end_time: '23:45' }, 'Spät am Abend: endet spätestens 23:45');
eq(m.moveTimes({ start_time: '08:00', end_time: '08:00' }, 600), { start_time: '10:00', end_time: '10:15' }, 'Termin ohne Dauer: mindestens 15 Minuten');
eq(m.moveTimes({ start_time: '10:10', end_time: '11:20' }), { start_time: '10:15', end_time: '11:30' }, 'Alte Zeiten werden beim Verschieben auf die Viertelstunde gesetzt');

// Pausen und Schicht
const tag = { start_time: '07:30', end_time: '17:00', breaks: [{ start: '12:00', minutes: 45 }, { start: '09:30', minutes: 15 }] };
eq(m.breaksOf([tag]), [{ from: 570, to: 585 }, { from: 720, to: 765 }], 'Pausen des Tagdiensts, nach Zeit sortiert');
eq(m.breaksOf([{ start_time: '22:00', end_time: '06:00', breaks: [{ start: '02:00', minutes: 30 }, { start: '23:00', minutes: 15 }] }]), [{ from: 1380, to: 1395 }], 'Nachtschicht: nur die Pause vor Mitternacht gehört zu diesem Tag');
eq(m.shiftSpan([tag]), { from: 450, to: 1020 }, 'Arbeitszeit 07:30–17:00');
eq(m.shiftSpan([{ start_time: '22:00', end_time: '06:00' }]), { from: 1320, to: 1440 }, 'Nachtschicht bis Mitternacht');
eq(m.shiftSpan([]), null, 'Ohne Schicht keine Arbeitszeit');

// Tagesablauf
const P = { a: { lat: 47.5, lng: 8.7 }, b: { lat: 47.52, lng: 8.74 }, c: { lat: 47.55, lng: 8.9 }, home: { lat: 47.49, lng: 8.71 } };
const job = (id, from, to, site, status = 'geplant') => ({ id, title: id, start_time: from, end_time: to, site_id: site, status });
const jobs = [job('Hegi', '08:00', '09:15', 'a'), job('Rosenweg', '09:45', '10:45', 'b'), job('Bachweg', '11:00', '11:45', 'c'), job('Linden', '13:00', '14:00', null), job('Abgesagt', '15:00', '16:00', 'a', 'abgesagt')];
const plan = m.planDay(jobs, m.breaksOf([tag]), (j) => P[j.site_id] ?? null, P.home);
eq(plan.stops.map((s) => s.kind === 'job' ? `${s.n}:${s.job.id}` : `${s.kind} ${m.hhmm(s.from)}–${m.hhmm(s.to)}`),
  ['1:Hegi', 'free 09:15–09:30', 'break 09:30–09:45', '2:Rosenweg', 'free 10:45–11:00', '3:Bachweg', 'free 11:45–12:00', 'break 12:00–12:45', 'free 12:45–13:00', '4:Linden'],
  'Vom ersten bis zum letzten Termin, mit Pausen und freier Zeit; abgesagte Termine fehlen');
eq({ lat: +plan.breaks[0].pt.lat.toFixed(5), lng: +plan.breaks[0].pt.lng.toFixed(5) }, { lat: 47.51, lng: 8.72 }, 'Pause 09:30 liegt auf der Karte zwischen dem Termin davor und danach');
eq(plan.breaks[1].pt, P.c, 'Pause 12:00 vor einem Termin ohne Adresse: beim letzten Ort');
eq(plan.line.length, 4, 'Linie: Firma und drei Termine mit Adresse');
ok(plan.km > 10 && plan.km < 30, `Luftlinie insgesamt ca. ${Math.round(plan.km)} km`);
ok(!plan.jobs.some((j) => j.clash || j.inBreak), 'Keine Überschneidungen');
const p2 = m.planDay([job('A', '09:00', '10:00', 'a'), job('B', '09:30', '10:30', 'b'), job('C', '12:15', '13:00', 'c')], m.breaksOf([tag]), (j) => P[j.site_id], null);
eq(p2.jobs.map((j) => [j.job.id, j.clash, j.inBreak]), [['A', true, true], ['B', true, true], ['C', false, true]], 'Überschneidung und Termin in der Pause (9:30 und 12:00) werden erkannt');
ok(!p2.stops.some((s) => s.kind === 'free' && s.from < 540), 'Keine freie Zeit vor dem ersten Termin');
ok(Math.abs(m.km({ lat: 47.4999, lng: 8.7303 }, { lat: 47.3779, lng: 8.5403 }) - 19.4) < 1.5, 'Luftlinie Winterthur–Zürich ca. 19 km');

// Spalten der Zeitachse
const l = m.lanes([{ id: 'A', from: 480, to: 540 }, { id: 'B', from: 510, to: 570 }, { id: 'C', from: 600, to: 660 }, { id: 'D', from: 520, to: 530 }]);
eq(['A', 'B', 'C', 'D'].map((k) => `${l.get(k).lane}/${l.get(k).of}`), ['0/3', '1/3', '0/1', '2/3'], 'Überschneidende Termine nebeneinander, andere in voller Breite');
eq(m.minutesText(105), '1 Std. 45 Min.', 'Dauer lesbar');

console.log(fails ? `\n${fails} Fehler` : '\nAlle Routen-Regeln bestanden.');
process.exit(fails ? 1 : 0);
