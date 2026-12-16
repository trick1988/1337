// Anlagen beim Kunden (0045_anlagen.sql): Hilfen der App (Art, Hersteller/Modell, Garantie), nächster Termin nach dem Wartungsauftrag
// (Monatsende wie in der Datenbank), dieselben Regeln und Meldungen in Datenbank und Demo, Rechte und Fremdschlüssel im Demo, kein Grün.
// Start: node tests/anlagen.test.mjs
import ts from 'typescript';
import { readFileSync } from 'node:fs';

const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const js = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const format = url(js(src('../src/lib/format.ts')));
const A = await import(url(js(src('../src/modules/flotte/anlagen.ts')).replace(/'\.\.\/\.\.\/lib\/format(\.ts)?'/g, `'${format}'`)));
const SQL = src('../supabase/migrations/0045_anlagen.sql');
const DEMO = src('../src/lib/backend.demo.data.ts');
const UI = src('../src/modules/flotte/Maschinen.tsx'), JOBDLG = src('../src/modules/einsatz/JobDialog.tsx'), KUNDE = src('../src/modules/kunden/Kunden.tsx');

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)})`);
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const inDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };

// ---------- Hilfen ----------
ok(A.isPlant({ customer_id: 'k1' }) && !A.isPlant({ customer_id: null }) && !A.isPlant({}), 'Anlage = hat einen Kunden; sonst eigenes Gerät');
eq(A.makerModel({ maker: 'Hoval', model: 'UltraGas 2 (250)' }), 'Hoval UltraGas 2 (250)', 'Hersteller und Modell');
eq(A.makerModel({ maker: null, model: 'PG 6' }), 'PG 6', 'Nur Modell');
eq(A.makerModel({ maker: null, model: null }), '', 'Ohne Angaben leer');
ok(A.PLANT_KINDS.includes('Heizung') && A.PLANT_KINDS.includes('Lift') && A.PLANT_KINDS.includes('Lüftung / Klima') && A.PLANT_KINDS.includes('Brandschutz / Feuerlöscher'),
  'Vorschläge: Heizung, Lift, Lüftung, Brandschutz');
ok(new Set(A.PLANT_KINDS).size === A.PLANT_KINDS.length && A.PLANT_KINDS.every((k) => !/ß/.test(k)), 'Vorschläge ohne Doppelte, ohne ß');
eq(A.warranty(null), null, 'Ohne Garantie: nichts');
{ const w = A.warranty(inDays(400)); ok(w.cls === 'blue' && w.text.startsWith('Garantie bis '), `Garantie gültig: blau (${w.text})`); }
{ const w = A.warranty(inDays(30)); ok(w.cls === 'amber', 'Garantie läuft in 60 Tagen ab: gelb'); }
{ const w = A.warranty(inDays(-1)); ok(w.cls === '' && w.text.startsWith('Garantie abgelaufen'), 'Garantie abgelaufen: neutral'); }

// ---------- Nächster Termin: Monatsende wie date + interval in PostgreSQL ----------
const plusSrc = DEMO.match(/const plusMonths = \(iso: string, n: number\) => \{[\s\S]*?\n  \};/)?.[0] ?? '';
ok(!!plusSrc, 'Demo: plusMonths gefunden');
const plusMonths = new Function(js(plusSrc.replace('const plusMonths =', 'return')))();
eq(plusMonths('2027-01-31', 1), '2027-02-28', '31. Januar + 1 Monat = 28. Februar');
eq(plusMonths('2028-01-31', 1), '2028-02-29', 'Schaltjahr: 29. Februar');
eq(plusMonths('2026-12-16', 6), '2027-06-16', '+ 6 Monate über den Jahreswechsel');
eq(plusMonths('2026-08-31', 6), '2027-02-28', '31. August + 6 Monate = 28. Februar');
eq(plusMonths('2026-03-15', 120), '2036-03-15', '+ 120 Monate');
ok(SQL.includes('nxt := (new.date + make_interval(months => m.interval_months))::date;'), 'Datenbank: Einsatz + Intervall');
const addSrc = src('../src/modules/flotte/common.tsx').match(/export const addMonths = \(iso: string, n: number\) => \{[\s\S]*?\n\};/)?.[0] ?? '';
const addMonths = new Function('localISO', js(addSrc.replace('export const addMonths =', 'return')))((d) => iso(d));
for (const [a, n] of [['2027-01-31', 1], ['2028-01-31', 1], ['2026-12-16', 6], ['2026-08-31', 6], ['2026-05-31', 12]]) eq(addMonths(a, n), plusMonths(a, n), `App (Wartung erfassen) und Auftrag gleich: ${a} + ${n}`);

// ---------- Datenbank und Demo: dieselben Meldungen ----------
for (const m of ['Kunde nicht gefunden.', 'Einsatzort nicht gefunden.', 'Der Einsatzort gehört zu einem anderen Kunden.', 'Anlage nicht gefunden.',
  'Die Anlage gehört zu einem anderen Kunden.', 'Der Auftrag wird beim Erledigen automatisch eingetragen.']) ok(SQL.includes(`'${m}'`) && DEMO.includes(`'${m}'`), `Meldung in Datenbank und Demo: «${m}»`);
ok(SQL.includes('check (built_year between 1900 and 2100)') && DEMO.includes('Number(x.built_year) >= 1900 && Number(x.built_year) <= 2100'), 'Baujahr 1900 bis 2100 in Datenbank und Demo');
ok(SQL.includes('length(maker) <= 120 and length(model) <= 120') && DEMO.includes("String(x.maker ?? '').length > 120"), 'Hersteller und Modell höchstens 120 Zeichen');
ok(UI.includes("by < 1900 || by > 2100") && UI.includes('maxLength={120}'), 'App prüft Baujahr und Länge schon im Dialog');
ok(SQL.includes("left('Auftrag: ' || new.title, 300)") && DEMO.includes("('Auftrag: ' + String(x.title)).slice(0, 300)"), 'Protokolleintrag «Auftrag: …» gleich');
ok(DEMO.includes("[...JOB_FIXED, 'contract_id', 'machine_id']") && /new\.machine_id is distinct from old\.machine_id\s+and not \(new\.machine_id is null and not exists \(select 1 from machines/.test(SQL),
  'Ohne «Aufträge bearbeiten» keine Anlage ändern (ausser die Anlage wurde gelöscht)');
ok(SQL.includes("public.has_module('maschinen') and public.asset_visible('maschinen', m.assignee_id, m.shared_with)") && DEMO.includes("has('maschinen') && assetVisible('maschinen', m)"),
  'Anlage verknüpfen nur, wer sie sieht');
ok(DEMO.includes('plantDone({ ...jb, status: wasStatus }, jb);') && DEMO.includes("if (t === 'jobs') plantDone(prev, x!);") && DEMO.includes("if (t === 'jobs') plantDone(null, x);"),
  'Demo: Wartungseintrag beim Abschliessen, Ändern und Erfassen');
ok(SQL.includes('create unique index if not exists service_logs_job_uq on public.service_logs(job_id) where job_id is not null')
  && DEMO.includes("if (rowsOf('service_logs').some((l) => l.job_id === x.id)) return;"), 'Ein Eintrag pro Auftrag');

// ---------- Fremdschlüssel im Demo wie in der Datenbank ----------
ok(DEMO.includes("['qc_checks', 'customer_id', 'null'], ['machines', 'customer_id', 'null']],") && SQL.includes('customer_id uuid references public.customers(id) on delete set null'), 'Kunde gelöscht: Anlage bleibt');
ok(DEMO.includes("['qc_checks', 'site_id', 'null'], ['machines', 'site_id', 'null']],") && SQL.includes('site_id uuid references public.sites(id) on delete set null'), 'Einsatzort gelöscht: Anlage bleibt');
ok(DEMO.includes("machines: [['service_logs', 'machine_id', 'del'], ['plan_items', 'machine_id', 'null'], ['jobs', 'machine_id', 'null']]")
  && SQL.includes('machine_id uuid references public.machines(id) on delete set null'), 'Anlage gelöscht: Auftrag bleibt');
ok(/jobs: \[[^\n]*\['service_logs', 'job_id', 'null'\]\]/.test(DEMO) && SQL.includes('job_id uuid references public.jobs(id) on delete set null'), 'Auftrag gelöscht: Protokoll bleibt');
ok(/has\('objektbuch'\) \|\| has\('qualitaet'\) \|\| has\('maschinen'\);/.test(DEMO) && (SQL.match(/or public\.has_module\('maschinen'\)\)\)/g) ?? []).length === 2,
  'Mit der Maschinenverwaltung Kunden und Einsatzorte lesen (Datenbank und Demo)');

// ---------- Oberfläche ----------
ok(!/green|(^|[^a-zäöü])grün/i.test(src('../src/modules/flotte/anlagen.ts')) && !/'green'|pill green/.test(UI), 'Kein Grün in den neuen Teilen');
ok(UI.includes("j.status === 'erledigt' ? 'blue'"), 'Erledigte Wartungsaufträge blau');
ok(UI.includes("plants.length ? [['eigene', 'Eigene Geräte'"), 'Filter für Anlagen nur, wenn es Anlagen gibt (sonst wie bisher)');
ok(KUNDE.includes('plants.length > 0 || (addPlants && usesPlants)'), 'Karte «Anlagen» beim Kunden nur, wenn Anlagen geführt werden');
ok(JOBDLG.includes("machine_id: machineId || null") && JOBDLG.includes('keepMachine(c.id)') && JOBDLG.includes('keepMachine(null)'), 'Auftrag: Anlage speichern, beim Kundenwechsel prüfen');
ok(!/ß/.test(UI + JOBDLG + KUNDE + SQL), 'Schweizer Schreibweise (ss)');

console.log(fails ? `\n${fails} FEHLER` : '\nAlle Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
