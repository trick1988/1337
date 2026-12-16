// Zählerstände: Zahlen lesen und schreiben (Schweizer Schreibweise), Verbrauch pro Ablesung mit Wandlerfaktor, Zählerwechsel und beim
// Füllstand mit Lieferungen, Ausreisser (Vorjahr, sonst Median, nicht bei Wärme/Gas/PV), Vorschau beim Erfassen (Fehler wie in der
// Datenbank), Monate und Jahre für die Grafik (Schweizer Zeit), Fälligkeit, Eichfrist, Tank, Kennzahlen, Filter, Gruppen, Bericht mit
// Vorjahr, CSV (Excel, keine Formeln), QR-Adresse und Lesen von QR-Code oder Nummer – wie in 0041_zaehler.sql und im Demo.
// Start: node tests/zaehler.test.mjs
import ts from 'typescript';
import { readFileSync } from 'node:fs';

const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const js = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const wachbuch = url(js(src('../src/modules/wachbuch/wachbuch.ts')));
const Z = await import(url(js(src('../src/modules/zaehler/zaehler.ts')).replace(/'\.\.\/wachbuch\/wachbuch(\.ts)?'/g, `'${wachbuch}'`)));
const SQL = src('../supabase/migrations/0041_zaehler.sql');

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)})`);
const near = (a, b, msg, eps = 1e-6) => ok(a != null && Math.abs(a - b) < eps, `${msg} (${a})`);

const DAY = 864e5;
let n = 0, rn = 0;
const meter = (o = {}) => ({
  id: 'm' + ++n, company_id: 'c1', no: n, label: 'Messstelle ' + n, kind: 'strom', mode: 'zaehler', unit: 'kWh', factor: 1, meter_no: '', customer_id: null, site_id: null,
  object_name: '', location: '', cycle: 'monat', capacity: null, calib_until: null, notes: '', active: true, last_value: null, last_at: null, created_by: 'p1',
  created_at: '2025-01-01T08:00:00Z', updated_at: '2025-01-01T08:00:00Z', ...o
});
const rd = (m, at, value, o = {}) => ({
  id: 'r' + ++rn, company_id: 'c1', meter_id: m.id, kind: 'ablesung', read_at: typeof at === 'number' ? new Date(at).toISOString() : at, value, old_value: null, new_meter_no: '',
  photo_path: null, note: '', profile_id: 'p1', person_name: 'Reto Meier', created_at: '2026-01-01T08:00:00Z', updated_at: null, ...o
});
const CH = (local) => Z.fromLocalInput(local); // Schweizer Ortszeit → ISO (UTC)

// ---------- Bezeichnungen wie in der Datenbank ----------
const sqlList = (col) => [...SQL.matchAll(new RegExp(`check \\(${col} in \\(([^)]*)\\)\\)`, 'g'))].flatMap((x) => [...x[1].matchAll(/'([a-z_]+)'/g)].map((y) => y[1]));
eq(Z.fmtMeter(12), 'Z-12', 'Nummer Z-12');
eq([...Z.KINDS].sort(), sqlList('kind').filter((k) => !['ablesung', 'wechsel', 'lieferung'].includes(k)).sort(), 'Neun Arten wie in der Datenbank');
ok(Z.KINDS.length === 9 && Z.KINDS.every((k) => typeof Z.KIND[k] === 'string' && Z.KIND[k].length > 2 && typeof Z.UNIT[k] === 'string'), 'Jede Art hat Bezeichnung und Einheit');
eq([...Z.CYCLES].sort(), sqlList('cycle').sort(), 'Intervalle wie in der Datenbank');
ok(Z.CYCLES.every((c) => Z.CYCLE[c]), 'Jedes Intervall hat eine Bezeichnung');
eq(Object.keys(Z.READING), ['ablesung', 'wechsel', 'lieferung'], 'Drei Arten von Einträgen');
eq([Z.UNIT.strom, Z.UNIT.wasser, Z.UNIT.oel, Z.UNIT.pv, Z.KIND_MODE.oel, Z.KIND_MODE.strom], ['kWh', 'm³', 'l', 'kWh', 'bestand', 'zaehler'], 'Einheit und Messart je nach Art (Öl: Füllstand)');
eq([Z.useWord('pv'), Z.useWord('wasser')], ['Produktion', 'Verbrauch'], 'PV produziert, alles andere verbraucht');

// ---------- Zahlen ----------
eq([Z.fmtNum(1234567.5), Z.fmtNum(12), Z.fmtNum(0.125), Z.fmtNum(1000), Z.fmtNum(0)], ['1’234’567.5', '12', '0.125', '1’000', '0'], 'Zahlen wie in der Datenbank (meter_num)');
eq([Z.fmtNum(-1234.5), Z.fmtNum(-0.0001), Z.fmtNum(1234.56, 1), Z.fmtNum(null), Z.fmtNum(NaN)], ['−1’234.5', '0', '1’234.6', '–', '–'], 'Minus, keine «−0», gerundet, leer');
eq([Z.fmtQty(1234.5, 'kWh'), Z.fmtQty(null, 'kWh'), Z.fmtQty(5, '')], ['1’234.5 kWh', '–', '5'], 'Menge mit Einheit');
eq([Z.smartDigits(1500), Z.smartDigits(15), Z.smartDigits(1.5)], [0, 1, 2], 'Nachkommastellen je nach Grösse');
eq(["12'345,6", '12 345.6', '12’345', '1,234.5', '0,125', '1.23456', '  42  '].map(Z.parseNum), [12345.6, 12345.6, 12345, 1234.5, 0.125, 1.235, 42], 'Eingabe lesen: Apostroph, Leerschlag, Komma');
eq(['', 'abc', '-5', '1,2,3', '1e5', '1000000000000', '12.3.4'].map(Z.parseNum), [null, null, null, null, null, null, null], 'Ungültige Eingaben → null');

// ---------- Verbrauch: Faktor, Wechsel, Füllstand ----------
{
  const m = meter({ factor: 40 });
  const s = Z.series(m, [rd(m, '2026-03-01T08:00:00Z', 130), rd(m, '2026-01-01T08:00:00Z', 100), rd(m, '2026-02-01T08:00:00Z', 110)]);
  eq(s.intervals.map((iv) => iv.use), [400, 800], 'Wandlerfaktor 40: Verbrauch = Differenz × 40 (auch unsortiert)');
  eq(s.pts.map((p) => p.c), [0, 400, 1200], 'Summenkurve');
  eq([s.intervals[0].days, s.intervals[1].days], [31, 28], 'Tage zwischen den Ablesungen');
  near(s.intervals[0].perDay, 400 / 31, 'Verbrauch pro Tag');
}
{
  const m = meter();
  const s = Z.series(m, [rd(m, '2026-01-01T08:00:00Z', 1000), rd(m, '2026-02-01T08:00:00Z', 5, { kind: 'wechsel', old_value: 1100, new_meter_no: 'NEU-1' }), rd(m, '2026-03-01T08:00:00Z', 55)]);
  eq(s.intervals.map((iv) => [iv.end.kind, iv.use]), [['wechsel', 100], ['ablesung', 50]], 'Zählerwechsel: bis zum Endstand des alten, dann ab dem Anfangsstand des neuen');
  eq(s.pts.map((p) => p.c), [0, 100, 150], 'Summe läuft über den Wechsel weiter');
}
{
  const m = meter({ kind: 'oel', mode: 'bestand', unit: 'l', capacity: 8000 });
  const s = Z.series(m, [rd(m, '2026-01-01T08:00:00Z', 5000), rd(m, '2026-01-10T08:00:00Z', 3000, { kind: 'lieferung' }), rd(m, '2026-02-01T08:00:00Z', 6000),
    rd(m, '2026-03-01T08:00:00Z', 6500)]);
  eq(s.intervals.map((iv) => [iv.use, iv.delivered, iv.flag]), [[2000, 3000, ''], [-500, 0, 'minus']], 'Füllstand: Stand davor + Lieferung − Stand jetzt; gestiegen ohne Lieferung → «minus»');
  eq(Z.flagText(s.intervals[1], 'oel'), 'Füllstand gestiegen: Lieferung fehlt?', 'Text bei gestiegenem Füllstand');
  eq(s.pts.length, 3, 'Lieferungen sind keine Punkte der Kurve');
}

// ---------- Ausreisser ----------
const steady = (m, perDay, last) => {
  const t0 = Date.parse('2026-01-01T08:00:00Z');
  const r = [0, 1, 2, 3, 4].map((i) => rd(m, t0 + i * 30 * DAY, perDay * 30 * i));
  return [...r, rd(m, t0 + 5 * 30 * DAY, perDay * 120 + last)];
};
{
  const m = meter();
  let s = Z.series(m, steady(m, 10, 600));
  const lastIv = s.intervals[s.intervals.length - 1];
  eq([lastIv.refKind, lastIv.ref, lastIv.ratio, lastIv.flag], ['median', 300, 2, 'hoch'], 'Doppelter Verbrauch gegenüber dem Median der letzten Ablesungen → hoch');
  eq(s.intervals.map((iv) => iv.flag), ['', '', '', '', 'hoch'], 'Erst ab drei früheren Ablesungen verglichen; gleichmässig → unauffällig');
  eq(Z.flagText(lastIv, 'strom'), 'Verbrauch 2-mal so hoch wie üblich', 'Text: hoch gegenüber üblich');
  s = Z.series(m, steady(m, 10, 100));
  eq([s.intervals[4].flag, Z.flagText(s.intervals[4], 'strom')], ['tief', 'Verbrauch nur 33 % des Üblichen'], 'Ein Drittel → tief');
  s = Z.series(m, steady(m, 10, 0));
  eq([Z.flagText(s.intervals[4], 'strom'), Z.flagText(s.intervals[4], 'pv')], ['Kein Verbrauch: Zähler prüfen', 'Keine Produktion: Anlage prüfen'], 'Null → Zähler bzw. Anlage prüfen');
  s = Z.series(m, steady(m, 10, 450));
  eq([s.intervals[4].flag, Z.flagText(s.intervals[4], 'strom')], ['', ''], '1.5-fach ist noch unauffällig');
  const w = meter({ kind: 'waerme' });
  s = Z.series(w, steady(w, 10, 600));
  eq([s.intervals[4].flag, s.intervals[4].ref], ['', null], 'Wärme: ohne Vorjahr kein Vergleich (Jahreszeit)');
  const short = steady(m, 10, 300);
  short.push(rd(m, Date.parse(short[short.length - 1].read_at) + 2 * 3600e3, 5000));
  s = Z.series(m, short);
  eq([s.intervals[5].flag, s.intervals[5].ref], ['', null], 'Zwei Ablesungen kurz nacheinander (unter einem Tag): kein Hinweis');
}
const yearly = (m, lastFactor) => {
  const t0 = Date.UTC(2025, 0, 1, 8);
  const r = Array.from({ length: 14 }, (_, i) => { const t = Date.UTC(2025, i, 1, 8); return rd(m, t, Math.round(((t - t0) / DAY) * 10)); });
  const prev = r[r.length - 1], t = Date.UTC(2026, 2, 1, 8);
  return [...r, rd(m, t, prev.value + Math.round(((t - Date.parse(prev.read_at)) / DAY) * 10 * lastFactor))];
};
{
  const m = meter({ kind: 'waerme', unit: 'kWh', cycle: 'monat' });
  const s = Z.series(m, yearly(m, 3));
  const last = s.intervals[s.intervals.length - 1], jan = s.intervals[s.intervals.length - 2];
  eq([last.refKind, last.ref, last.flag, Z.flagText(last, 'waerme')], ['vorjahr', 280, 'hoch', 'Verbrauch 3-mal so hoch wie im Vorjahr'], 'Wärme mit Vorjahr: dreifach → hoch');
  eq([jan.refKind, jan.ratio, jan.flag], ['vorjahr', 1, ''], 'Gleich viel wie im Vorjahr → unauffällig');
  eq(s.intervals.slice(0, 12).every((iv) => iv.refKind === null), true, 'Im ersten Jahr kein Vorjahr');
  const t = Z.series(m, yearly(m, 0.25));
  eq(Z.flagText(t.intervals[t.intervals.length - 1], 'waerme'), 'Verbrauch nur 25 % des Vorjahres', 'Text: tief gegenüber dem Vorjahr');
}

// ---------- Vorschau beim Erfassen ----------
{
  const m = meter();
  const list = [rd(m, '2026-01-01T08:00:00Z', 100), rd(m, '2026-03-01T08:00:00Z', 200)];
  eq(Z.preview(m, list, { kind: 'ablesung', value: 50, read_at: '2026-02-01T08:00:00Z' }),
    { error: 'Der Stand 50 ist kleiner als die Ablesung vom 01.01.2026 09:00 (100). Ein Zählwerk läuft nicht rückwärts. Bei einem neuen Zähler «Zählerwechsel» wählen.' },
    'Kleiner als die Ablesung davor → Fehler (Schweizer Zeit) mit Hinweis auf den Zählerwechsel');
  eq(Z.preview(m, list, { kind: 'ablesung', value: 250, read_at: '2026-02-01T08:00:00Z' }), { error: 'Der Stand 250 ist grösser als die spätere Ablesung vom 01.03.2026 09:00 (200).' },
    'Grösser als eine spätere Ablesung → Fehler');
  eq(Z.preview(m, list, { kind: 'ablesung', value: 150, read_at: '2026-01-01T08:00:00Z' }), { error: 'Für diesen Zeitpunkt gibt es schon eine Ablesung.' }, 'Gleicher Zeitpunkt → Fehler');
  eq(Z.preview(m, list, { kind: 'ablesung', value: 150, read_at: 'kein Datum' }), { error: 'Bitte einen gültigen Zeitpunkt angeben.' }, 'Ungültiger Zeitpunkt → Fehler');
  eq(Z.preview(m, list, { kind: 'ablesung', value: 150, read_at: '2026-02-01T08:00:00Z' }).interval.use, 50, 'Dazwischen: Verbrauch seit der Ablesung davor');
  eq(Z.preview(m, list, { kind: 'ablesung', value: 260, read_at: '2026-03-01T08:00:00Z', id: list[1].id }).interval.use, 160, 'Korrektur: die Ablesung selbst zählt nicht');
  ok(!/Zählerwechsel/.test(Z.preview(m, list, { kind: 'wechsel', value: 0, old_value: 90, read_at: '2026-04-01T08:00:00Z' }).error), 'Wechsel mit zu kleinem Endstand: Fehler ohne Hinweis auf den Wechsel');
  eq(Z.preview(m, list, { kind: 'wechsel', value: 3, old_value: 230, read_at: '2026-04-01T08:00:00Z' }).interval.use, 30, 'Wechsel: Verbrauch bis zum Endstand des alten Zählers');
  eq(Z.preview(m, list, { kind: 'lieferung', value: 500, read_at: '2026-04-01T08:00:00Z' }), { interval: null }, 'Lieferung: keine Vorschau');
  eq(Z.preview(m, [], { kind: 'ablesung', value: 5, read_at: '2026-04-01T08:00:00Z' }), { interval: null }, 'Erste Ablesung: noch kein Verbrauch');
  const tank = meter({ kind: 'oel', mode: 'bestand', unit: 'l' });
  eq(Z.preview(tank, [rd(tank, '2026-01-01T08:00:00Z', 3000)], { kind: 'ablesung', value: 2500, read_at: '2026-02-01T08:00:00Z' }).interval.use, 500, 'Füllstand: tieferer Stand ist erlaubt (Verbrauch)');
  const tl = [rd(tank, '2026-01-01T08:00:00Z', 1290), rd(tank, '2026-02-01T08:00:00Z', 5000, { kind: 'lieferung' })];
  const same = Z.preview(tank, tl, { kind: 'ablesung', value: 6200, read_at: '2026-02-01T08:00:00Z' }).interval;
  eq([same.use, same.delivered], [90, 5000], 'Füllstand gleich nach der Lieferung (gleiche Minute): erlaubt, Lieferung zählt mit');
  eq(Z.preview(tank, tl, { kind: 'lieferung', value: 100, read_at: '2026-02-01T08:00:00Z' }), { error: 'Für diesen Zeitpunkt gibt es schon eine Ablesung.' }, 'Zwei Lieferungen zur selben Zeit: Fehler');
}

// ---------- Monate und Jahre (Schweizer Zeit) ----------
{
  const m = meter();
  const s = Z.series(m, [rd(m, CH('2026-01-01T00:00'), 0), rd(m, CH('2026-03-01T00:00'), 590)]);
  const mo = Z.monthly(s.pts, 2026);
  eq(mo.slice(0, 3), [{ value: 310, partial: false }, { value: 280, partial: false }, { value: null, partial: false }], 'Monate: gleichmässig auf die Tage verteilt (Januar 31, Februar 28 Tage)');
  eq(Z.monthly(s.pts, 2025).every((p) => p.value === null), true, 'Vorjahr ohne Ablesungen: leer');
  eq(Z.yearly(s.pts), [{ year: 2026, value: 590, partial: true }], 'Jahr: nur teilweise abgedeckt');
  const t = Z.series(m, [rd(m, CH('2026-01-15T00:00'), 0), rd(m, CH('2026-02-15T00:00'), 310)]);
  eq(Z.monthly(t.pts, 2026).slice(0, 2).map((p) => p.partial), [true, true], 'Angebrochene Monate sind «teilweise»');
  eq(Z.MONTHS.length + Z.MONTHS_LONG.length, 24, 'Zwölf Monatsnamen kurz und lang');
  eq(Z.yearly([]), [], 'Ohne Ablesungen keine Jahre');
}

// ---------- Fällig, Eichung, Tank ----------
const TODAY = '2026-12-16';
eq(Z.dueDay({ cycle: 'monat', last_at: '2026-01-31T09:00:00Z', active: true }), '2026-02-28', 'Monatlich ab 31. Januar → 28. Februar');
eq(Z.dueDay({ cycle: 'quartal', last_at: '2026-11-30T09:00:00Z', active: true }), '2027-02-28', 'Quartal ab 30. November → 28. Februar');
eq(Z.dueDay({ cycle: 'jahr', last_at: '2024-02-29T09:00:00Z', active: true }), '2025-02-28', 'Jährlich ab 29. Februar → 28. Februar');
eq(Z.dueDay({ cycle: 'halbjahr', last_at: '2026-08-31T09:00:00Z', active: true }), '2027-02-28', 'Halbjährlich');
eq(Z.dueDay({ cycle: 'woche', last_at: '2026-12-10T23:30:00Z', active: true }), '2026-12-18', 'Wöchentlich, Tag in Schweizer Zeit (00:30 am 11.12. → 18.12.)');
eq([Z.dueDay({ cycle: 'keins', last_at: '2026-12-10T09:00:00Z', active: true }), Z.dueDay({ cycle: 'monat', last_at: null, active: true }), Z.dueDay({ cycle: 'monat', last_at: '2026-12-10T09:00:00Z', active: false })],
  [null, null, null], 'Kein Termin: nach Bedarf, nie abgelesen, stillgelegt');
const wk = (last, o = {}) => ({ cycle: 'woche', last_at: last, active: true, ...o });
eq([Z.dueState(wk('2026-12-01T09:00:00Z'), TODAY), Z.dueState(wk('2026-12-10T09:00:00Z'), TODAY), Z.dueState(wk('2026-12-14T09:00:00Z'), TODAY), Z.dueState(wk(null), TODAY),
  Z.dueState(wk('2026-12-01T09:00:00Z', { cycle: 'keins' }), TODAY), Z.dueState(wk('2026-12-01T09:00:00Z', { active: false }), TODAY)],
  ['faellig', 'bald', 'ok', 'faellig', 'keins', 'keins'], 'Fällig, bald (3 Tage), ok, nie abgelesen = fällig, nach Bedarf, stillgelegt');
eq([Z.dueText(wk('2026-12-01T09:00:00Z'), TODAY), Z.dueText(wk('2026-12-09T09:00:00Z'), TODAY), Z.dueText(wk('2026-12-14T09:00:00Z'), TODAY), Z.dueText(wk(null), TODAY),
  Z.dueText(wk('2026-12-01T09:00:00Z', { cycle: 'keins' }), TODAY), Z.dueText(wk('2026-12-01T09:00:00Z', { active: false }), TODAY)],
  ['Ablesung fällig seit 08.12.2026', 'Ablesung heute fällig', 'Nächste Ablesung am 21.12.2026', 'Noch nie abgelesen', 'Ablesen nach Bedarf', 'Stillgelegt'], 'Fälligkeit in Worten');
eq(['2026-12-15', '2027-03-16', '2027-03-17', null].map((d) => Z.calibState({ calib_until: d }, TODAY)), ['abgelaufen', 'bald', 'ok', null], 'Eichung: abgelaufen, bald (90 Tage), ok, ohne Datum');
eq([Z.tankPct({ mode: 'bestand', capacity: 8000, last_value: 1290 }), Z.tankPct({ mode: 'zaehler', capacity: 8000, last_value: 1290 }), Z.tankPct({ mode: 'bestand', capacity: null, last_value: 1290 }),
  Z.tankPct({ mode: 'bestand', capacity: 8000, last_value: null })], [16, null, null, null], 'Tank in Prozent (nur Füllstand mit Inhalt)');

// ---------- Kennzahlen, Filter, Gruppen ----------
{
  const a = meter({ label: 'Allgemeinstrom', object_name: 'Hotel Seeblick AG', customer_id: 'k1', last_at: '2026-12-15T08:00:00Z', last_value: 10, meter_no: 'EKZ 41' });
  const b = meter({ label: 'Wärmezähler Heizung', kind: 'waerme', object_name: 'Hotel Seeblick AG', customer_id: 'k1', last_at: '2026-10-01T08:00:00Z', calib_until: '2026-12-01' });
  const c = meter({ label: 'Heizöltank', kind: 'oel', mode: 'bestand', unit: 'l', capacity: 8000, last_value: 1000, last_at: '2026-12-15T08:00:00Z', object_name: 'MFH Bahnhofstrasse', customer_id: 'k2' });
  const d = meter({ label: 'Baustrom', active: false, last_at: '2025-01-01T08:00:00Z' });
  const e = meter({ label: 'Kaltwasser', kind: 'wasser', unit: 'm³', last_at: '2026-12-14T08:00:00Z', calib_until: '2027-02-01', location: 'Keller' });
  const list = [a, b, c, d, e];
  const infos = new Map(list.map((m) => [m.id, { last: null }]));
  infos.set(e.id, { last: { flag: 'hoch', ratio: 2, refKind: 'median' } });
  eq(Z.meterStats(list, infos, TODAY), { active: 4, due: 1, soon: 0, odd: 2, calib: 2 }, 'Kennzahlen: aktiv, fällig, auffällig (Ausreisser und Tank unter 20 %), Eichung');
  const f = (o) => Z.filterMeters(list, { ...Z.NO_FILTER, ...o }, infos, TODAY).map((m) => m.label);
  eq(f({}), ['Allgemeinstrom', 'Wärmezähler Heizung', 'Heizöltank', 'Kaltwasser'], 'Standard: alle aktiven');
  eq(f({ status: 'faellig' }), ['Wärmezähler Heizung'], 'Filter fällig');
  eq(f({ status: 'auffaellig' }), ['Heizöltank', 'Kaltwasser'], 'Filter auffällig');
  eq(f({ status: 'eichung' }), ['Wärmezähler Heizung', 'Kaltwasser'], 'Filter Eichung (abgelaufen oder bald)');
  eq(f({ status: 'stillgelegt' }), ['Baustrom'], 'Filter stillgelegt');
  eq(f({ status: 'alle' }).length, 5, 'Alle, auch stillgelegte');
  eq(f({ object: 'k1' }), ['Allgemeinstrom', 'Wärmezähler Heizung'], 'Filter Objekt');
  eq(f({ object: 'ohne' }), ['Kaltwasser'], 'Filter ohne Objekt');
  eq(f({ kind: 'oel' }), ['Heizöltank'], 'Filter Art');
  eq([f({ q: 'warme' }), f({ q: 'Z-' + c.no }), f({ q: 'ekz 41' }), f({ q: 'keller wasser' }), f({ q: 'seeblick heiz' })],
    [['Wärmezähler Heizung'], ['Heizöltank'], ['Allgemeinstrom'], ['Kaltwasser'], ['Wärmezähler Heizung']], 'Suche: ohne Umlaute, Nummer, Zählernummer, mehrere Wörter, Objekt');
  const g = Z.byObject(list);
  eq(g.map((x) => [x.object, x.meters.map((m) => m.label)]), [['Hotel Seeblick AG', ['Allgemeinstrom', 'Wärmezähler Heizung']], ['MFH Bahnhofstrasse', ['Heizöltank']], ['', ['Baustrom', 'Kaltwasser']]],
    'Gruppen nach Objekt, «Ohne Objekt» am Schluss, innerhalb nach Nummer');
  eq(Z.STATUS_FILTERS.map(([k]) => k), ['aktiv', 'faellig', 'auffaellig', 'eichung', 'stillgelegt', 'alle'], 'Sechs Status-Filter');
}

// ---------- Bericht ----------
{
  const m = meter({ kind: 'waerme', label: 'Wärme; Haus A', object_name: 'Hotel Seeblick AG', meter_no: 'W-1' });
  const r = yearly(m, 1);
  r[13].note = '=HYPERLINK("http://x")';
  const rows = Z.report([m], r, '2026-01-01', '2026-02-28');
  const x = rows[0];
  eq([x.first.read_at, x.last.read_at, x.use, x.prev, Z.changeText(Z.change(x.use, x.prev))], ['2026-01-01T08:00:00.000Z', '2026-02-01T08:00:00.000Z', 310, 310, '±0 %'],
    'Bericht: erste und letzte Ablesung im Zeitraum, Verbrauch und Vorjahr');
  eq(x.rows.map((y) => y.iv?.use), [310, 310], 'Jede Ablesung mit ihrem Verbrauch');
  const empty = Z.report([m], r, '2027-01-01', '2027-12-31')[0];
  eq([empty.first, empty.use, empty.prev, empty.rows.length], [null, null, null, 0], 'Zeitraum ohne Ablesungen: leer');
  const one = Z.report([m], r, '2026-02-01', '2026-02-28')[0];
  eq([one.use, one.rows.length], [null, 1], 'Nur eine Ablesung im Zeitraum: kein Verbrauch');
  const last = Z.report([m], [...r, rd(m, CH('2026-02-28T23:30'), 99999)], '2026-02-01', '2026-02-28')[0];
  eq(last.rows.length, 2, 'Der letzte Tag zählt ganz (bis Mitternacht Schweizer Zeit)');
  eq([Z.changeText(Z.change(120, 100)), Z.changeText(Z.change(80, 100)), Z.changeText(Z.change(5, 0)), Z.changeText(Z.change(null, 100))], ['+20 %', '−20 %', '–', '–'], 'Veränderung zum Vorjahr');
  eq([Z.readingText(rd(m, '2026-01-01T08:00:00Z', 5, { kind: 'wechsel', old_value: 1100, new_meter_no: 'X-2' }), 'kWh'), Z.readingText(rd(m, '2026-01-01T08:00:00Z', 3000, { kind: 'lieferung' }), 'l'),
    Z.readingText(rd(m, '2026-01-01T08:00:00Z', 1234.5), 'kWh')],
  ['Zählerwechsel: alter Zähler 1’100 kWh, neuer Zähler ab 5 kWh (Nr. X-2)', 'Lieferung + 3’000 l', '1’234.5 kWh'], 'Eintrag in Worten');
  const csv = Z.readingsCsv(rows);
  const lines = csv.split('\r\n');
  ok(csv.startsWith('﻿Nr.;Messstelle;Objekt;Art;Zählernummer;Einheit;Datum;Zeit;Eintrag;Stand'), 'CSV mit BOM und Semikolon');
  eq(lines.length, 4, 'CSV: Kopf, zwei Ablesungen, Zeilenende');
  ok(lines[1].startsWith(`Z-${m.no};"Wärme; Haus A";Hotel Seeblick AG;Wärme;W-1;kWh;01.01.2026;09:00;Ablesung;3650;;;310;31;10;`), 'CSV-Zeile: Feld mit Semikolon in Anführungszeichen, Zahlen ohne Tausendertrennung');
  ok(lines[2].endsWith(`;Reto Meier;"'=HYPERLINK(""http://x"")"`), 'CSV: Notiz mit «=» wird nicht zur Formel');
}

// ---------- QR-Code ----------
const U = '1b4e28ba-2fa1-11d2-883f-0016d3cca427';
eq([Z.meterUrl('https://trick2.com/#/m/zaehler?id=x', U), Z.meterUrl('http://localhost:4966/index.html?x=1#/m', 'd1'), Z.meterUrl('https://trick2.com/app', 'd1')],
  [`https://trick2.com/#/z/${U}`, 'http://localhost:4966/index.html#/z/d1', 'https://trick2.com/app/#/z/d1'], 'QR-Adresse #/z/ID');
eq([Z.readMeter(`https://trick2.com/#/z/${U}`), Z.readMeter('http://localhost/index.html#/z/N12ABCD'), Z.readMeter(U.toUpperCase()), Z.readMeter('Z-12'), Z.readMeter(' z 7 '), Z.readMeter('12')],
  [{ id: U }, { id: 'n12abcd' }, { id: U }, { no: 12 }, { no: 7 }, { no: 12 }], 'QR-Code oder Nummer lesen');
eq([Z.readMeter('S-12'), Z.readMeter('https://evil.example/'), Z.readMeter(''), Z.readMeter('#/s/abc'), Z.readMeter('Z-1234567')], [null, null, null, null, null], 'Fremde Codes → nichts');

console.log(fails ? `\n${fails} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen bestanden');
process.exit(fails ? 1 : 0);
