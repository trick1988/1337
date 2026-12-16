// Objektbuch: Raumarten, Bodenbeläge und Intervalle wie in 0042_objektbuch.sql, Intervall als Text und pro Jahr/Monat, Schnellwahl,
// Geschosse in der Reihenfolge des Gebäudes, Zeit pro Ausführung (feste Minuten je Raum, Fläche ÷ Leistungswert), Hinweise, Summen
// und Preis (auf 5 Rappen), Gruppen, Wochenplan, Standardleistungen, Räume aus Excel einfügen, CSV (Excel, keine Formeln), Liste
// und Titel der Kopie – wie in der Oberfläche und im Demo.
// Start: node tests/objektbuch.test.mjs
import ts from 'typescript';
import { readFileSync } from 'node:fs';

const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const js = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const format = url(js(src('../src/lib/format.ts')));
const shared = url(js(src('../src/modules/shared.ts')).replace(/'\.\.\/lib\/format(\.ts)?'/g, `'${format}'`));
const wachbuch = url(js(src('../src/modules/wachbuch/wachbuch.ts')));
const zaehler = url(js(src('../src/modules/zaehler/zaehler.ts')).replace(/'\.\.\/wachbuch\/wachbuch(\.ts)?'/g, `'${wachbuch}'`));
const O = await import(url(js(src('../src/modules/objektbuch/objektbuch.ts'))
  .replace(/'\.\.\/\.\.\/lib\/format(\.ts)?'/g, `'${format}'`).replace(/'\.\.\/shared(\.ts)?'/g, `'${shared}'`)
  .replace(/'\.\.\/zaehler\/zaehler(\.ts)?'/g, `'${zaehler}'`)));
const SQL = src('../supabase/migrations/0042_objektbuch.sql');
const DEMO = src('../src/lib/backend.demo.data.ts');

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)})`);
const near = (a, b, msg, eps = 1e-6) => ok(a != null && Math.abs(a - b) < eps, `${msg} (${a})`);

let rn = 0, tn = 0;
const room = (o = {}) => ({ id: 'r' + ++rn, company_id: 'c1', book_id: 'b1', floor: 'EG', name: 'Raum ' + rn, kind: 'buero', area: 20, cover: 'teppich', notes: '', sort: rn, created_at: '2026-01-01T08:00:00Z', ...o });
const task = (o = {}) => ({
  id: 't' + ++tn, company_id: 'c1', book_id: 'b1', room_id: null, room_kind: null, title: 'Leistung ' + tn, freq: 'woche', times: 1, every: 1, days: [1],
  minutes: 0, perf: null, notes: '', sort: tn, created_at: '2026-01-01T08:00:00Z', updated_at: '2026-01-01T08:00:00Z', ...o
});
const book = (o = {}) => ({ id: 'b' + ++tn, company_id: 'c1', title: 'Unterhaltsreinigung', customer_id: null, site_id: null, object_name: 'Objekt', contact: '', access: '', work_hours: '',
  waste: '', storage: '', notes: '', active: true, created_by: 'p1', created_at: '2026-01-01T08:00:00Z', updated_at: '2026-01-01T08:00:00Z', ...o });

// ---------- Listen wie in der Datenbank und im Demo ----------
const sqlList = (col) => [...SQL.matchAll(new RegExp(`check \\(${col} in \\(([^)]*)\\)\\)`, 'g'))].flatMap((x) => [...x[1].matchAll(/'([a-z_]*)'/g)].map((y) => y[1]));
const demoList = (name) => [...(DEMO.match(new RegExp(`const ${name} = \\[([^\\]]*)\\]`))?.[1] ?? '').matchAll(/'([a-z_]*)'/g)].map((y) => y[1]);
eq([...O.ROOM_KINDS].sort(), [...new Set(sqlList('kind'))].sort(), '18 Raumarten wie in der Datenbank');
ok(O.ROOM_KINDS.length === 18 && O.ROOM_KINDS.every((k) => O.ROOM_KIND[k] && O.ROOM_KIND_PL[k]), 'Jede Raumart hat Einzahl und Mehrzahl');
eq([...O.ROOM_KINDS].sort(), [...demoList('OBJ_KINDS')].sort(), 'Raumarten wie im Demo');
eq(['', ...O.COVERS].sort(), sqlList('cover').sort(), 'Bodenbeläge wie in der Datenbank (leer erlaubt)');
eq([...O.COVERS].sort(), demoList('OBJ_COVERS').filter(Boolean).sort(), 'Bodenbeläge wie im Demo');
eq([...O.FREQS].sort(), sqlList('freq').sort(), 'Intervalle wie in der Datenbank');
eq([...O.FREQS].sort(), demoList('OBJ_FREQS').sort(), 'Intervalle wie im Demo');
ok(Object.keys(O.CATALOG).length === 19 && O.ROOM_KINDS.every((k) => O.CATALOG[k]?.length > 0) && O.CATALOG.objekt.length > 0, 'Standardleistungen für jede Raumart und das ganze Objekt');
ok(Object.values(O.CATALOG).flat().every((c) => c.title.length >= 2 && c.title.length <= 200 && O.FREQS.includes(c.freq) && ((c.minutes ?? 0) > 0 || (c.perf ?? 0) > 0)),
  'Jede Standardleistung hat Titel, Intervall und eine Zeit');
ok(!/ß/.test(src('../src/modules/objektbuch/objektbuch.ts') + src('../src/modules/objektbuch/Objektbuch.tsx') + src('../src/modules/objektbuch/dialogs.tsx') + src('../src/modules/objektbuch/objektbuchPdf.ts')),
  'Schweizer Schreibweise: kein ß');

// ---------- Intervall ----------
eq(O.dayList([1, 2, 3, 5]), 'Mo–Mi, Fr', 'Tage: Mo–Mi, Fr');
eq(O.dayList([4, 1, 1]), 'Mo, Do', 'Tage: sortiert und ohne Doppelte');
eq(O.dayList([6, 7]), 'Sa, So', 'Zwei Tage ohne Bereich');
eq(O.normInterval({ freq: 'woche', times: 1, every: 1, days: [5, 1, 5, 9] }), { freq: 'woche', times: 2, every: 1, days: [1, 5] }, 'Woche: Tage sortiert, Anzahl = Anzahl Tage, ungültige weg');
eq(O.normInterval({ freq: 'monat', times: 2, every: 3, days: [1] }), { freq: 'monat', times: 2, every: 3, days: [] }, 'Monat: ohne Wochentage');
eq(O.normInterval({ freq: 'bedarf', times: 4, every: 2, days: [1] }), { freq: 'bedarf', times: 1, every: 1, days: [] }, 'Nach Bedarf: ohne Anzahl');
eq(O.normInterval({ freq: 'jahr', times: 0, every: -1, days: [] }), { freq: 'jahr', times: 1, every: 1, days: [] }, 'Mindestens 1');
const F = (freq, times, every, days = []) => O.freqText({ freq, times, every, days });
eq(F('woche', 5, 1, [1, 2, 3, 4, 5]), 'täglich (Mo–Fr)', 'täglich (Mo–Fr)');
eq(F('woche', 6, 1, [1, 2, 3, 4, 5, 6]), 'täglich (Mo–Sa)', 'täglich (Mo–Sa)');
eq(F('woche', 7, 1, [1, 2, 3, 4, 5, 6, 7]), 'täglich', 'täglich');
eq(F('woche', 2, 1, [1, 4]), '2× pro Woche (Mo, Do)', '2× pro Woche (Mo, Do)');
eq(F('woche', 1, 2, [5]), 'alle 2 Wochen (Fr)', 'alle 2 Wochen (Fr)');
eq(F('woche', 3, 1), '3× pro Woche', 'ohne Tage: 3× pro Woche');
eq(F('woche', 2, 2), '2× alle 2 Wochen', 'ohne Tage: 2× alle 2 Wochen');
eq(F('monat', 1, 1), '1× pro Monat', '1× pro Monat');
eq(F('monat', 1, 2), 'alle 2 Monate', 'alle 2 Monate');
eq(F('quartal', 1, 1), '1× pro Quartal', '1× pro Quartal');
eq(F('jahr', 2, 1), '2× pro Jahr', '2× pro Jahr');
eq(F('jahr', 1, 3), 'alle 3 Jahre', 'alle 3 Jahre');
eq(F('bedarf', 1, 1), 'nach Bedarf', 'nach Bedarf');
eq(O.perYear({ freq: 'woche', times: 5, every: 1, days: [1, 2, 3, 4, 5] }), 260, 'täglich Mo–Fr: 260 pro Jahr');
eq(O.perYear({ freq: 'woche', times: 1, every: 2, days: [1] }), 26, 'alle 2 Wochen: 26 pro Jahr');
eq(O.perYear({ freq: 'monat', times: 1, every: 2, days: [] }), 6, 'alle 2 Monate: 6 pro Jahr');
eq(O.perYear({ freq: 'quartal', times: 1, every: 1, days: [] }), 4, 'Quartal: 4 pro Jahr');
eq(O.perYear({ freq: 'jahr', times: 2, every: 1, days: [] }), 2, '2× pro Jahr');
eq(O.perYear({ freq: 'bedarf', times: 1, every: 1, days: [] }), 0, 'nach Bedarf: zählt nicht');
near(O.perMonth({ freq: 'woche', times: 1, every: 1, days: [1] }), 52 / 12, '1× pro Woche: 4.33 pro Monat');
ok(O.PRESETS.length === 10 && O.PRESETS.every((p) => O.samePreset(p.v, O.normInterval(p.v))), 'Schnellwahl: 10 Intervalle, schon wie gespeichert');
ok(O.PRESETS.every((p) => O.freqText(p.v).replace(' (Mo)', '').replace('(Mo–Fr)', 'Mo–Fr').replace(' (Mo, Mi, Fr)', '').replace(' (Mo, Do)', '') === p.label), 'Schnellwahl heisst wie der Intervall-Text');
ok(O.samePreset({ freq: 'woche', times: 9, every: 1, days: [4, 1] }, O.PRESETS[2].v), 'Gleiches Intervall wird in der Schnellwahl markiert');

// ---------- Geschosse und Räume ----------
const floors = ['DG', '2. OG', '1. OG', 'EG', '1. UG', '2. UG', 'Annex', ''];
eq([...floors].sort((a, b) => O.floorRank(a) - O.floorRank(b)), ['2. UG', '1. UG', 'EG', '1. OG', '2. OG', 'DG', 'Annex', ''], 'Geschosse: UG, EG, OG, DG, Unbekanntes, ohne Geschoss');
eq([O.floorRank('Erdgeschoss'), O.floorRank('Parterre'), O.floorRank('OG2'), O.floorRank('3.Stock'), O.floorRank('Keller'), O.floorRank('Attika')], [0, 0, 2, 3, -1, 90], 'Schreibweisen der Geschosse');
const rs = [room({ floor: '1. OG', name: 'Büro 10', sort: 1 }), room({ floor: 'EG', name: 'Büro 2', sort: 0 }), room({ floor: 'EG', name: 'Büro 10', sort: 0 }), room({ floor: '', name: 'Treppenhaus', kind: 'treppe', sort: 0 })];
eq(O.sortRooms(rs).map(O.roomLabel), ['EG · Büro 2', 'EG · Büro 10', '1. OG · Büro 10', 'Treppenhaus'], 'Räume nach Geschoss und Nummer');
eq(O.sumArea([room({ area: 12.25 }), room({ area: null }), room({ area: 7.5 })]), 19.75, 'Fläche: Summe ohne leere');
eq([O.fmtArea(24.5), O.fmtArea(null), O.fmtArea(0), O.fmtArea(1234)], ['24.5 m²', '–', '–', '1’234 m²'], 'Fläche als Text');
const bf = O.byFloor(rs);
eq(bf.map((g) => [g.floor, g.rooms.length, g.area]), [['EG', 2, 40], ['1. OG', 1, 20], ['', 1, 20]], 'Geschosse mit Räumen und Fläche');
eq(O.byKind(rs).map((k) => [k.kind, k.count, k.area]), [['buero', 3, 60], ['treppe', 1, 20]], 'Raumarten mit Anzahl und Fläche');

// ---------- Zeit pro Ausführung ----------
rn = 0;
const R = [room({ id: 'a', name: 'Büro 1', area: 25 }), room({ id: 'b', name: 'Büro 2', area: 15 }), room({ id: 'w', name: 'WC', kind: 'sanitaer', area: 6, cover: 'stein' }),
  room({ id: 'k', name: 'Korridor', kind: 'korridor', area: null, cover: '' })];
eq(O.scopeText(task(), R), 'Ganzes Objekt', 'Geltung: ganzes Objekt');
eq(O.scopeText(task({ room_kind: 'buero' }), R), 'Alle Büros (2 Räume)', 'Geltung: alle Büros (2 Räume)');
eq(O.scopeText(task({ room_kind: 'sanitaer' }), R), 'Alle Sanitärräume (1 Raum)', 'Geltung: 1 Raum');
eq(O.scopeText(task({ room_id: 'w' }), R), 'EG · WC', 'Geltung: ein Raum mit Geschoss');
eq(O.scopeText(task({ room_id: 'x' }), R), 'Raum entfernt', 'Geltung: entfernter Raum');
eq([O.scopeKey(task()), O.scopeKey(task({ room_kind: 'buero' })), O.scopeKey(task({ room_id: 'a' }))], ['o', 'k:buero', 'r:a'], 'Schlüssel der Gruppen');
eq(O.execMinutes(task({ room_kind: 'buero', minutes: 3 }), R), 6, 'Raumart: 3 min je Raum × 2 Büros = 6 min');
eq(O.execMinutes(task({ room_kind: 'buero', perf: 240 }), R), 10, 'Raumart: 40 m² ÷ 240 m²/h = 10 min');
eq(O.execMinutes(task({ room_kind: 'buero', minutes: 1, perf: 240 }), R), 12, 'Feste Minuten und Fläche zusammen');
eq(O.execMinutes(task({ minutes: 10 }), R), 10, 'Ganzes Objekt: feste Minuten einmal');
eq(O.execMinutes(task({ perf: 276 }), R), 10, 'Ganzes Objekt: ganze Fläche (46 m²) ÷ Leistungswert');
eq(O.execMinutes(task({ room_id: 'w', minutes: 8 }), R), 8, 'Ein Raum: feste Minuten');
near(O.monthMinutes(task({ room_kind: 'buero', minutes: 3, freq: 'woche', days: [1, 2, 3, 4, 5] }), R), 6 * 260 / 12, 'Pro Monat: 6 min × 260 ÷ 12');
eq(O.monthMinutes(task({ minutes: 10, freq: 'bedarf' }), R), 0, 'Nach Bedarf: 0 pro Monat');
eq(O.taskWarn(task({ room_kind: 'buero', minutes: 3 }), R), '', 'Kein Hinweis bei Zeitangabe');
eq(O.taskWarn(task({ room_kind: 'buero' }), R), 'Ohne Zeitangabe: zählt nicht in die Stunden.', 'Hinweis: ohne Zeit');
eq(O.taskWarn(task({ room_kind: 'lift', minutes: 3 }), R), 'Im Objekt gibt es keine Räume der Art «Lift».', 'Hinweis: keine Räume dieser Art');
eq(O.taskWarn(task({ room_id: 'k', perf: 200 }), R), 'Leistungswert ohne Fläche: bitte die Fläche der Räume angeben.', 'Hinweis: Leistungswert ohne Fläche');
eq(O.taskWarn(task({ room_id: 'x', minutes: 5 }), R), 'Der Raum wurde entfernt.', 'Hinweis: Raum entfernt');
eq(O.taskWarn(task({ freq: 'bedarf' }), R), '', 'Nach Bedarf ohne Zeit: kein Hinweis');
eq([O.fmtMin(45), O.fmtMin(90), O.fmtMin(120), O.fmtMin(0.3), O.fmtMin(0), O.fmtMin(59.6)], ['45 min', '1 h 30 min', '2 h', '< 1 min', '0 min', '1 h'], 'Minuten als Text');
eq([O.fmtHours(150), O.fmtHours(2), O.fmtHours(0), O.fmtHours(3)], ['2.5 h', '< 0.1 h', '0 h', '0.1 h'], 'Stunden als Text');

// ---------- Summen und Preis ----------
const T = [task({ room_kind: 'buero', minutes: 3, freq: 'woche', times: 5, days: [1, 2, 3, 4, 5] }), task({ room_id: 'w', minutes: 12, freq: 'woche', days: [1, 2, 3, 4, 5] }),
  task({ perf: 276, freq: 'monat', days: [] }), task({ title: 'Gläser abräumen', minutes: 10, freq: 'bedarf', days: [] })];
const tot = O.totals(R, T);
near(tot.minMonth, (6 * 260 + 12 * 260 + 10 * 12) / 12, 'Minuten pro Monat (ohne nach Bedarf)');
eq([tot.rooms, tot.area, tot.tasks, tot.hMonth], [4, 46, 4, 6.67], 'Summen: Räume, Fläche, Leistungen, Stunden');
eq(tot.hWeek, Math.round(tot.minMonth / 60 / (52 / 12) * 100) / 100, 'Ø Stunden pro Woche');
const p = O.price({ rate: 50, extra_pct: 10, material: 80 }, 6 * 60, 120);
eq([p.hours, p.labor, p.extra, p.material, p.month, p.year, p.perM2, p.perHour], [6, 300, 30, 80, 410, 4920, 3.42, 68.33], 'Preis: 6 h × 50 + 10 % + 80 = 410');
eq(O.price({ rate: 47.35, extra_pct: 0, material: 0 }, 60, 0).month, 47.35, 'Preis auf 5 Rappen (47.35)');
eq(O.price({ rate: 47.33, extra_pct: 0, material: 0 }, 60, 0).month, 47.35, 'Preis auf 5 Rappen gerundet (47.33 → 47.35)');
eq(O.price({ rate: 50, extra_pct: -20, material: 0 }, 60, 0).month, 40, 'Abzug (−20 %)');
eq([O.round5(1.024), O.round5(1.025), O.round5(1.074)], [1, 1.05, 1.05], 'Rundung auf 5 Rappen');
const p0 = O.price(null, 0, 0);
ok(p0.month === 0 && p0.perM2 === null && p0.perHour === null, 'Ohne Kalkulation: Fr. 0, ohne Werte pro m² und Stunde');

// ---------- Gruppen und Wochenplan ----------
const T2 = [...T, task({ room_id: 'a', title: 'Pflanzen giessen', minutes: 2, freq: 'woche', days: [3] }), task({ room_id: 'x', title: 'Alt', minutes: 5 }),
  task({ room_kind: 'sanitaer', title: 'Wandplatten', minutes: 20, freq: 'quartal', days: [] }), task({ title: 'Glas Eingang', minutes: 5, freq: 'woche', times: 2, days: [] }),
  task({ title: 'Kühlschrank', minutes: 15, freq: 'woche', every: 2, days: [5] })];
const G = O.groupTasks(T2, R);
eq(G.map((g) => g.key), ['o', 'k:buero', 'k:sanitaer', 'r:a', 'r:w', 'r:-'], 'Gruppen: Objekt, Raumarten, Räume, entfernte zuletzt');
eq(G.map((g) => g.label), ['Ganzes Objekt', 'Alle Büros (2 Räume)', 'Alle Sanitärräume (1 Raum)', 'EG · Büro 1', 'EG · WC', 'Raum entfernt'], 'Gruppen heissen wie die Geltung');
eq(G[0].tasks.length, 4, 'Ganzes Objekt: 4 Leistungen');
const W = O.weekPlan(T2, R);
eq(W.days.map((d) => d.length), [3, 2, 3, 2, 3, 0, 0], 'Wochenplan: Arbeiten pro Tag');
ok(W.days[4].some((x) => x.task.title === 'Kühlschrank' && x.note === 'alle 2 Wochen (Fr)'), 'Alle 2 Wochen steht mit Hinweis am Freitag');
eq(W.dayMin[0], 6 + 12 + 5, 'Minuten am Montag');
eq(W.flex.map((x) => [x.task.title, x.note]), [['Glas Eingang', '2× pro Woche']], 'Ohne Tage: Tag frei wählbar');
eq(W.periodic.map((x) => x.task.title), ['Leistung ' + T[2].id.slice(1), 'Wandplatten'], 'Periodische Arbeiten: Monat vor Quartal');
eq(W.need.map((x) => x.task.title), ['Gläser abräumen'], 'Nach Bedarf');
ok(W.days[2].some((x) => x.task.title === 'Pflanzen giessen' && x.scope === 'EG · Büro 1'), 'Raum im Plan mit Geschoss');

// ---------- Standardleistungen ----------
const C = O.catalogFor(R, [task({ room_kind: 'buero', title: 'papierkörbe  leeren, Abfall trennen' })]);
eq(C.map((g) => g.key), ['objekt', 'buero', 'korridor', 'sanitaer'], 'Vorschläge für das Objekt und die Raumarten im Objekt');
ok(C[1].items.find((i) => i.title === 'Papierkörbe leeren, Abfall trennen')?.have === true && C[1].items.filter((i) => i.have).length === 1, 'Schon erfasst (Gross/Klein, Leerzeichen egal)');
ok(C[0].items.every((i) => !i.have), 'Leistung einer Raumart zählt nicht für das ganze Objekt');
const row = O.catalogRow('buero', O.CATALOG.buero[1], 7);
eq(row, { room_id: null, room_kind: 'buero', title: 'Böden saugen bzw. feucht wischen', freq: 'woche', times: 2, every: 1, days: [1, 4], minutes: 0, perf: 250, notes: '', sort: 7 }, 'Zeile zum Einfügen (wie gespeichert)');
eq(O.catalogRow('objekt', O.CATALOG.objekt[0], 1).room_kind, null, 'Ganzes Objekt: ohne Raumart');

// ---------- Räume einfügen ----------
eq([O.guessKind('WC Damen'), O.guessKind('Büro 3'), O.guessKind('Teeküche'), O.guessKind('Sitzungszimmer gross'), O.guessKind('Eingang'), O.guessKind('Garderobe Herren'),
  O.guessKind('Tiefgarage'), O.guessKind('Sanitär / WC'), O.guessKind('sanitaer'), O.guessKind('xyz'), O.guessKind('')],
['sanitaer', 'buero', 'kueche', 'sitzung', 'empfang', 'garderobe', 'garage', 'sanitaer', 'sanitaer', null, null], 'Raumart aus dem Namen erraten');
eq([O.guessCover('Teppich'), O.guessCover('Linoleum'), O.guessCover('Feinsteinzeug'), O.guessCover('Parkett'), O.guessCover('Epoxidharz'), O.guessCover('Glas'), O.guessCover('')],
  ['teppich', 'elastisch', 'stein', 'holz', 'beton', 'andere', ''], 'Bodenbelag erraten');
const pr = O.parseRooms('Geschoss\tRaum\tRaumart\tFläche\tBodenbelag\tBemerkung\nEG\tBüro 1\t\t24,5\tTeppich\tEcke\n\nEG\tWC Damen\tSanitär\t9 m²\tPlatten\n1. OG\t\tBüro\t20\n1. OG\tArchiv\tLager\tviel\n"DG";"Estrich";"";"";"";""\nFoyer');
eq(pr.rooms.map((r) => [r.floor, r.name, r.kind, r.area, r.cover, r.notes]), [['EG', 'Büro 1', 'buero', 24.5, 'teppich', 'Ecke'], ['EG', 'WC Damen', 'sanitaer', 9, 'stein', ''],
  ['DG', 'Estrich', 'lager', null, '', ''], ['', 'Foyer', 'empfang', null, '', '']], 'Räume aus Excel (Tabulator), Strichpunkt und nur Name');
eq(pr.errors, ['Zeile 5: Raumname fehlt.', 'Zeile 6: Fläche «viel» ist keine gültige Zahl.'], 'Fehler mit Zeilennummer');
eq(O.parseRooms('EG;Büro;Büro;0').errors, ['Zeile 1: Fläche «0» ist keine gültige Zahl.'], 'Fläche 0 ist ungültig (wie in der Datenbank)');
eq(O.parseRooms('Raum;Fläche\nBüro;12').rooms.length, 1, 'Kopfzeile wird übersprungen');
eq(O.parseRooms('EG;' + 'x'.repeat(121)).errors.length, 1, 'Zu langer Raumname');

// ---------- CSV ----------
const rc = O.roomsCsv([room({ floor: 'EG', name: '=SUMME(A1)', area: 12.5, cover: '', notes: 'Hinweis; "Ecke"' }), room({ floor: '1. UG', name: 'Keller', kind: 'lager', area: null })]);
ok(rc.startsWith('﻿Geschoss;Raum;Raumart;Fläche m²;Bodenbelag;Bemerkung\r\n'), 'Raumbuch-CSV: BOM, Strichpunkt, Kopfzeile');
ok(rc.includes("\r\n1. UG;Keller;Lager / Archiv;;Teppich;\r\n") && rc.indexOf('1. UG') < rc.indexOf('EG;'), 'Raumbuch-CSV: Geschosse sortiert');
ok(rc.includes(";'=SUMME(A1);") && rc.includes(';12.50;;"Hinweis; ""Ecke"""'), 'Raumbuch-CSV: keine Formeln, Anführungszeichen');
const tc = O.tasksCsv(T, R);
ok(tc.split('\r\n')[0] === '﻿Bereich;Leistung;Intervall;Minuten pro Ausführung;Ausführungen pro Monat;Stunden pro Monat;Bemerkung', 'Leistungen-CSV: Kopfzeile');
ok(tc.includes('Alle Büros (2 Räume);Leistung ' + T[0].id.slice(1) + ';täglich (Mo–Fr);6.0;21.67;2.17;'), 'Leistungen-CSV: Zeile mit Minuten, Ausführungen und Stunden');

// ---------- Liste und Kopie ----------
const L = [book({ title: 'Unterhaltsreinigung', object_name: 'Zürich, Bürohaus', contact: 'Frau Müller' }), book({ title: 'Bauendreinigung', object_name: 'Bern', active: false }),
  book({ title: 'Glasreinigung', object_name: 'Basel' })];
eq(O.filterBooks(L, '', false).map((b) => b.object_name), ['Basel', 'Zürich, Bürohaus'], 'Liste: nur aktive, nach Objekt');
eq(O.filterBooks(L, '', true).map((b) => b.object_name), ['Basel', 'Zürich, Bürohaus', 'Bern'], 'Inaktive zuletzt');
eq(O.filterBooks(L, 'zurich', false).length, 1, 'Suche ohne Umlaute');
eq(O.filterBooks(L, 'muller', false).length, 1, 'Suche im Kontakt');
eq(O.copyTitle('Unterhaltsreinigung', L), 'Unterhaltsreinigung (Kopie)', 'Kopie: «(Kopie)»');
eq(O.copyTitle('Unterhaltsreinigung (Kopie)', [...L, { title: 'Unterhaltsreinigung (Kopie)' }]), 'Unterhaltsreinigung (Kopie 2)', 'Kopie der Kopie: «(Kopie 2)»');
ok(O.copyTitle('x'.repeat(130), []).length <= 120, 'Kopie: Titel höchstens 120 Zeichen (wie in der Datenbank)');

console.log(fails ? `\n${fails} Prüfung(en) fehlgeschlagen.` : '\nAlle Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
