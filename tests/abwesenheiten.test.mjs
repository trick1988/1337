// Ferien und Abwesenheiten: Arten und Status wie in 0044_abwesenheiten.sql, Anzeige (beantragt/gemeldet, bewilligt/bestätigt),
// Tage vorschlagen (Mo–Fr), Prüfung wie in der Datenbank, Überschneidungen, Anzeige im Schichtplan («abwesend» ohne Grund),
// Sortierung – und dass Datenbank und Demo dieselben Regeln und Meldungen haben.
// Start: node tests/abwesenheiten.test.mjs
import ts from 'typescript';
import { readFileSync } from 'node:fs';

const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const js = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const format = url(js(src('../src/lib/format.ts')));
const invoice = url(js(src('../src/modules/buchhaltung/invoice.ts')).replace("'../../lib/format'", `'${format}'`));
const spesen = url(js(src('../src/modules/spesen/spesen.ts')).replace("'../../lib/format'", `'${format}'`));
const payroll = url(js(src('../src/modules/buchhaltung/payroll.ts')).replace("'./invoice'", `'${invoice}'`).replace("'../spesen/spesen'", `'${spesen}'`));
const A = await import(url(js(src('../src/modules/personal/absences.ts'))
  .replace(/'\.\.\/\.\.\/lib\/format(\.ts)?'/g, `'${format}'`).replace(/'\.\.\/buchhaltung\/payroll(\.ts)?'/g, `'${payroll}'`)));
const SQL = src('../supabase/migrations/0044_abwesenheiten.sql');
const DEMO = src('../src/lib/backend.demo.data.ts');

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)})`);

// ---------- Arten und Status wie in der Datenbank ----------
const sqlList = (col) => [...SQL.match(new RegExp(`check \\(${col} in \\(([^)]*)\\)\\)`))[1].matchAll(/'([a-z_]*)'/g)].map((y) => y[1]).sort();
eq(A.ABSENCE_KINDS.map((k) => k.key).sort(), sqlList('kind'), 'Acht Arten wie in der Datenbank');
eq(['offen', 'bewilligt', 'abgelehnt', 'zurueckgezogen'].sort(), sqlList('status'), 'Vier Status wie in der Datenbank');
const DATA = src('../src/lib/data.ts');
eq(DATA.match(/export type AbsenceKind = ([^;]*);/)[1].match(/'([a-z]*)'/g).map((x) => x.slice(1, -1)).sort(), sqlList('kind'), 'Typ AbsenceKind wie in der Datenbank');
eq(A.ABSENCE_KINDS.filter((k) => k.report).map((k) => k.key), ['krank', 'unfall'], 'Gemeldet (nicht beantragt): Krankheit und Unfall');
eq(new Set(A.ABSENCE_KINDS.map((k) => k.code)).size, A.ABSENCE_KINDS.length, 'Jede Art hat ein eigenes Kürzel für den Monatsplan');
ok(A.ABSENCE_KINDS.every((k) => k.code.length <= 2), 'Kürzel höchstens zwei Zeichen');
eq([A.kindLabel('ferien'), A.kindShort('militaer'), A.kindCode('krank')], ['Ferien', 'Militär', 'Kr'], 'Bezeichnung, Kurzform, Kürzel');
eq([A.kindLabel('abwesend'), A.kindShort('abwesend'), A.kindCode('abwesend')], ['Abwesend', 'Abwesend', 'Ab'], 'Ohne Grund: «Abwesend»');
ok(A.isReport('krank') && A.isReport('unfall') && !A.isReport('ferien') && !A.isReport('frei'), 'isReport');

// ---------- Status-Anzeige (kein Grün) ----------
eq(A.statusOf({ kind: 'ferien', status: 'offen' }), { text: 'Beantragt', cls: 'amber' }, 'Ferien offen: Beantragt (gelb)');
eq(A.statusOf({ kind: 'ferien', status: 'bewilligt' }), { text: 'Bewilligt', cls: 'blue' }, 'Ferien bewilligt: Bewilligt (blau)');
eq(A.statusOf({ kind: 'krank', status: 'offen' }), { text: 'Gemeldet', cls: 'amber' }, 'Krankheit offen: Gemeldet');
eq(A.statusOf({ kind: 'unfall', status: 'bewilligt' }), { text: 'Bestätigt', cls: 'blue' }, 'Unfall bewilligt: Bestätigt');
eq(A.statusOf({ kind: 'ferien', status: 'abgelehnt' }), { text: 'Abgelehnt', cls: 'red' }, 'Abgelehnt (rot)');
eq(A.statusOf({ kind: 'ferien', status: 'zurueckgezogen' }), { text: 'Zurückgezogen', cls: '' }, 'Zurückgezogen (grau)');

// ---------- Tage ----------
eq(A.calendarDays('2027-01-04', '2027-01-08'), 5, 'Kalendertage Mo–Fr: 5');
eq(A.calendarDays('2026-12-28', '2027-01-03'), 7, 'Kalendertage über den Jahreswechsel: 7');
eq(A.calendarDays('2027-02-27', '2027-03-01'), 3, 'Kalendertage über Ende Februar: 3');
eq(A.calendarDays('2027-01-08', '2027-01-04'), 0, 'Ende vor Beginn: 0');
eq(A.calendarDays('', '2027-01-04'), 0, 'Ohne Datum: 0');
eq(A.suggestDays('2027-01-04', '2027-01-15'), 10, 'Vorschlag zwei Wochen: 10 Arbeitstage');
eq(A.suggestDays('2027-01-08', '2027-01-11'), 2, 'Vorschlag Fr–Mo: 2 (Wochenende zählt nicht)');
eq(A.suggestDays('2027-01-09', '2027-01-10'), 2, 'Nur Wochenende (Schichtbetrieb): Kalendertage');
eq(A.suggestDays('2027-01-10', '2027-01-09'), 0, 'Ende vor Beginn: kein Vorschlag');
eq([A.daysText(1), A.daysText(0.5), A.daysText(4.5), A.daysText(10)], ['1 Tag', '0.5 Tage', '4.5 Tage', '10 Tage'], 'Tage als Text');
eq(A.rangeText('2027-01-04', '2027-01-04'), '04.01.2027', 'Ein Tag');
eq(A.rangeText('2027-01-04', '2027-01-08'), '04.01. – 08.01.2027', 'Zeitraum im selben Jahr');
eq(A.rangeText('2026-12-28', '2027-01-01'), '28.12.2026 – 01.01.2027', 'Zeitraum über den Jahreswechsel');

// ---------- Prüfung wie in der Datenbank ----------
const f = (o = {}) => ({ kind: 'ferien', date_from: '2027-01-04', date_to: '2027-01-08', days: 5, note: '', ...o });
eq(A.checkAbsence(f()), null, 'Gültiger Antrag');
eq(A.checkAbsence(f({ kind: 'urlaub' })), 'Bitte die Art wählen.', 'Unbekannte Art');
eq(A.checkAbsence(f({ date_to: '' })), 'Bitte Beginn und Ende angeben.', 'Ohne Ende');
eq(A.checkAbsence(f({ date_to: '2027-01-03' })), 'Das Enddatum liegt vor dem Beginn.', 'Ende vor Beginn');
ok(SQL.includes("'Das Enddatum liegt vor dem Beginn.'") && DEMO.includes("'Das Enddatum liegt vor dem Beginn.'"), 'Dieselbe Meldung in Datenbank und Demo');
eq(A.checkAbsence(f({ date_from: '2027-01-01', date_to: '2028-01-02', days: 1 })), null, 'Genau 367 Kalendertage (Differenz 366) erlaubt');
eq(A.checkAbsence(f({ date_from: '2027-01-01', date_to: '2028-01-03', days: 1 })), 'Eine Abwesenheit dauert höchstens ein Jahr.', 'Länger als ein Jahr');
ok(SQL.includes('new.date_to - new.date_from > 366') && DEMO.includes('b - a > 366'), 'Grenze ein Jahr in Datenbank und Demo');
eq(A.checkAbsence(f({ days: 0 })), 'Bitte die Tage angeben (ganze oder halbe Tage, z. B. 0.5).', '0 Tage');
eq(A.checkAbsence(f({ days: 0.3 })), 'Bitte die Tage angeben (ganze oder halbe Tage, z. B. 0.5).', '0.3 Tage');
eq(A.checkAbsence(f({ days: Number.NaN })), 'Bitte die Tage angeben (ganze oder halbe Tage, z. B. 0.5).', 'Keine Zahl');
eq(A.checkAbsence(f({ days: 4.5 })), null, 'Halbe Tage erlaubt');
eq(A.checkAbsence(f({ date_to: '2027-01-04', days: 0.5 })), null, 'Halber Tag');
eq(A.checkAbsence(f({ days: 6 })), 'Höchstens 5 Tage in diesem Zeitraum.', 'Mehr Tage als Kalendertage');
ok(SQL.includes('days * 2 = floor(days * 2)') && SQL.includes('days <= date_to - date_from + 1'), 'Datenbank: halbe Tage, höchstens Kalendertage');
eq(A.checkAbsence(f({ note: 'x'.repeat(301) })), 'Die Bemerkung ist zu lang (höchstens 300 Zeichen).', 'Bemerkung zu lang');
eq(A.checkAbsence(f({ note: 'x'.repeat(300) })), null, '300 Zeichen erlaubt');
ok(SQL.includes('length(note) <= 300') && DEMO.includes("'Die Bemerkung ist zu lang (höchstens 300 Zeichen).'"), 'Grenze Bemerkung in Datenbank und Demo');

// ---------- Überschneidungen ----------
const ab = (id, o = {}) => ({ id, profile_id: 'p1', date_from: '2027-01-04', date_to: '2027-01-08', status: 'offen', ...o });
const list = [ab('a1'), ab('a2', { date_from: '2027-02-01', date_to: '2027-02-05', status: 'abgelehnt' }), ab('a3', { profile_id: 'p2', date_from: '2027-03-01', date_to: '2027-03-05', status: 'bewilligt' })];
eq(A.overlap(list, { profile_id: 'p1', date_from: '2027-01-08', date_to: '2027-01-12' })?.id, 'a1', 'Überschneidung am letzten Tag');
eq(A.overlap(list, { profile_id: 'p1', date_from: '2027-01-09', date_to: '2027-01-12' }), null, 'Direkt danach: keine Überschneidung');
eq(A.overlap(list, { id: 'a1', profile_id: 'p1', date_from: '2027-01-05', date_to: '2027-01-06' }), null, 'Beim Ändern zählt der eigene Antrag nicht');
eq(A.overlap(list, { profile_id: 'p1', date_from: '2027-02-02', date_to: '2027-02-03' }), null, 'Abgelehnte zählen nicht');
eq(A.overlap(list, { profile_id: 'p1', date_from: '2027-03-02', date_to: '2027-03-03' }), null, 'Andere Person zählt nicht');
eq(A.overlap(list, { profile_id: 'p2', date_from: '2027-02-20', date_to: '2027-03-01' })?.id, 'a3', 'Bewilligte zählen');
ok(SQL.includes("status in ('offen', 'bewilligt')") && DEMO.includes("['offen', 'bewilligt'].includes(String(y.status))"), 'Datenbank und Demo: nur offene und bewilligte');

// ---------- Anzeige im Schichtplan und in der Einsatzplanung ----------
const ap = (o) => ({ id: 'x', profile_id: 'p1', kind: 'ferien', date_from: '2027-01-04', date_to: '2027-01-08', days: 5, status: 'bewilligt', ...o });
const people = [ap({ id: 'o', status: 'offen', date_from: '2027-01-06', date_to: '2027-01-06', kind: 'frei' }), ap({ id: 'b' }), ap({ id: 'c', profile_id: 'p2', kind: 'abwesend' })];
eq(A.absentOn(people, 'p1', '2027-01-06')?.id, 'b', 'Am selben Tag gilt die bewilligte zuerst');
eq(A.absentOn(people, 'p1', '2027-01-09'), null, 'Danach nicht mehr abwesend');
eq(A.absentOn(people, 'p2', '2027-01-04')?.id, 'c', 'Andere Person');
eq(A.absentText(ap({})), 'Ferien (bewilligt)', 'Text: Ferien (bewilligt)');
eq(A.absentText(ap({ status: 'offen' })), 'Ferien (beantragt)', 'Text: Ferien (beantragt)');
eq(A.absentText(ap({ kind: 'abwesend' })), 'abwesend', 'Ohne Grund: nur «abwesend»');
eq(A.absentText(ap({ kind: 'abwesend', status: 'offen' })), 'abwesend (beantragt)', 'Ohne Grund, beantragt');
eq(A.absentPhrase(ap({})), 'abwesend (Ferien)', 'Satz: abwesend (Ferien)');
eq(A.absentPhrase(ap({ kind: 'krank', status: 'offen' })), 'abwesend (Krank, beantragt)', 'Satz: abwesend (Krank, beantragt)');
eq(A.absentPhrase(ap({ kind: 'abwesend' })), 'abwesend', 'Satz ohne Grund: abwesend');
ok(SQL.includes("else 'abwesend' end") || SQL.includes("'abwesend'"), 'Datenbank: Grund wird als «abwesend» verdeckt');

// ---------- Sortierung ----------
const s = A.sortAbsences([
  { id: 'alt', date_from: '2026-10-01', date_to: '2026-10-02' }, { id: 'spaet', date_from: '2027-03-01', date_to: '2027-03-02' },
  { id: 'laeuft', date_from: '2026-12-14', date_to: '2026-12-18' }, { id: 'neuer', date_from: '2026-11-01', date_to: '2026-11-02' }
], '2026-12-16');
eq(s.map((x) => x.id), ['laeuft', 'spaet', 'neuer', 'alt'], 'Laufende und kommende zuerst (aufsteigend), dann vergangene (neueste zuerst)');

// ---------- Datenbank: Rechte und Buchung ----------
ok(SQL.includes('create or replace function public.can_plan_person') && SQL.includes('leads_person(pid)') && SQL.includes("can_person('personalplanung', pid, 'bearbeiten')"),
  'Planen dürfen: Admin, Teamleitung der Gruppe oder wer die Person in der Personalplanung bearbeitet');
ok(SQL.includes('pid <> auth.uid()'), 'Niemand bewilligt sich selbst (ausser der Admin)');
ok(SQL.includes("coalesce(current_setting('trick2.absence_decide', true), '') = 'on'"), 'Status nur über absence_decide (mit coalesce)');
ok(SQL.includes('pg_trigger_depth() > 1'), 'Fremdschlüssel (set null) bleiben möglich');
ok(SQL.includes("'Ferien bewilligt'") && DEMO.includes("'Ferien bewilligt'"), 'Bewilligte Ferien werden bei den Löhnen gebucht (Datenbank und Demo)');
ok(SQL.includes('delete from leave_entries where id = old.leave_id'), 'Widerruf oder Löschen entfernt die gebuchten Ferientage');
eq(['absences_read', 'absences_ins', 'absences_upd', 'absences_del'].filter((p) => SQL.includes(`create policy ${p}`)), ['absences_read', 'absences_ins', 'absences_upd', 'absences_del'], 'Vier Regeln (RLS)');
ok(/revoke all on function public\.absences_guard\(\) from public, anon, authenticated/.test(SQL) || SQL.includes('absences_guard() from'), 'Triggerfunktionen nicht direkt aufrufbar');

// ---------- Dieselben Meldungen in Datenbank und Demo ----------
const msgs = [...SQL.matchAll(/raise exception '([^'%]+)'/g)].map((m) => m[1]);
ok(msgs.length >= 14, `Meldungen der Datenbank gefunden (${msgs.length})`);
const missing = msgs.filter((m) => !DEMO.includes(`'${m}'`));
eq(missing, [], 'Jede Meldung der Datenbank steht auch im Demo');
ok(DEMO.includes('Für diese Zeit gibt es schon eine Abwesenheit (${absCh(o.date_from)} – ${absCh(o.date_to)}).') && SQL.includes("'Für diese Zeit gibt es schon eine Abwesenheit (%s – %s).'"),
  'Überschneidung: dieselbe Meldung mit Datum');
ok(DEMO.includes("case 'absences'") && DEMO.includes("'absence_decide'") && DEMO.includes("'absent_people'"), 'Demo: Rechte, Bewilligen und Abwesende');
ok(DEMO.includes("leave_entries: [['absences', 'leave_id', 'null']]") && SQL.includes('references public.leave_entries(id) on delete set null'), 'Gelöschter Ferieneintrag: Verweis wird leer (Datenbank und Demo)');

// ---------- Oberfläche ----------
const UI = src('../src/modules/personal/Abwesenheiten.tsx') + src('../src/modules/personal/absences.ts');
ok(!/ß/.test(UI + SQL), 'Oberfläche und Datenbank: kein ß');
ok(!/green|(^|[^a-zäöü])grün/i.test(UI), 'Oberfläche: kein Grün («Begründung» zählt nicht)');
ok(!/Aussendienst/i.test(UI + SQL), 'Kein «Aussendienst»');

console.log(fails ? `\n${fails} Fehler` : '\nAlles in Ordnung');
process.exit(fails ? 1 : 0);
