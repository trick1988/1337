// «Meldung an …» nach dem Einsatz: Empfänger prüfen und E-Mail-Texte (trick2-mail/notify.ts), Push «Auftrag erledigt»
// (trick2-push/compose.ts) und E-Mail mit mehreren Anhängen (trick2-mail/smtp.ts: Rapport und Rechnung zusammen).
// Start: node tests/meldung.test.mjs
import ts from 'typescript';
import { readFileSync } from 'node:fs';

const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const js = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const N = await import(url(js(src('../supabase/functions/trick2-mail/notify.ts'))));
const C = await import(url(js(src('../supabase/functions/trick2-push/compose.ts'))));
const M = await import(url(js(src('../supabase/functions/trick2-mail/smtp.ts'))));

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)})`);

const P1 = '00000000-0000-0000-0000-000000000071', P2 = '00000000-0000-0000-0000-000000000072';
const info = (o = {}) => ({
  company_id: 'c1',
  job: { id: 'j1', title: 'Mäusebekämpfung', date: '2026-12-15', start_time: '08:00:00', end_time: '09:30:00', report: 'Köder ersetzt, Eingänge abgedichtet', billing: 'rechnung',
    contact_name: 'Frau Frischknecht', contact_email: 'filiale@frischknecht.example', crew: ['Marco Keller', 'Lea Brunner'] },
  customer: { id: 'k1', name: 'Bäckerei Frischknecht AG', email: 'buero@frischknecht.example' },
  site: { name: 'Filiale Altstadt', street: 'Marktgasse 4', zip: '8400', city: 'Winterthur' },
  central_email: 'zentrale@muster.example',
  mail_ready: true,
  rapport: { path: 'c1/shared/r.pdf', name: 'Rapport-2026-12-15-Marktgasse-4.pdf' },
  invoice: { id: 'i1', number: 'R-2026-0042', status: 'entwurf', lines: [{ qty: 1.5, price: 120 }, { qty: 1, price: 20 }] },
  ...o
});

// ---------- Hilfen ----------
eq(N.dayCH('2026-12-15'), 'Di 15.12.2026', 'Datum mit Wochentag und Jahr');
eq(N.dayCH('kein Datum'), '', 'Ungültiges Datum: leer');
eq(N.siteText(info().site), 'Filiale Altstadt, Marktgasse 4, 8400 Winterthur', 'Einsatzort mit Name, Strasse und Ort');
eq(N.siteText({ name: 'Marktgasse 4', street: 'Marktgasse 4', zip: '', city: 'Winterthur' }), 'Marktgasse 4, Winterthur', 'Name gleich Strasse: nur einmal');
eq(N.siteText(null), '', 'Ohne Einsatzort: leer');
ok(N.invoiceHasAmount(info().invoice), 'Rechnung mit Betrag');
ok(!N.invoiceHasAmount({ id: 'i', number: 'R', status: 'entwurf', lines: [{ qty: 1, price: 0 }] }), 'Rechnung mit Preis 0: ohne Betrag');
ok(!N.invoiceHasAmount(null), 'Keine Rechnung: ohne Betrag');
eq(N.firstName('  Marco   Keller '), 'Marco', 'Anrede mit Vorname');

// ---------- Empfänger prüfen ----------
const rt = (raw, o) => N.readTargets(raw, info(o));
eq(rt([]), 'Bitte mindestens einen Empfänger wählen.', 'Ohne Empfänger: Fehler (nichts ist vorgewählt)');
eq(rt(null), 'Bitte mindestens einen Empfänger wählen.', 'Keine Liste: Fehler');
eq(rt([{ type: 'zentrale', rapport: true }]), [{ type: 'zentrale', rapport: true }], 'Zentrale mit Rapport');
eq(rt([{ type: 'zentrale', rapport: false }], { central_email: '' }), 'Für die Zentrale ist keine E-Mail-Adresse hinterlegt. Der Admin trägt sie in den Einstellungen ein.', 'Zentrale ohne Adresse: Hinweis auf die Einstellungen');
eq(rt([{ type: 'zentrale' }, { type: 'zentrale' }]), 'Die Zentrale ist doppelt gewählt.', 'Zentrale nicht doppelt');
eq(rt([{ type: 'zentrale', rapport: 'ja' }]), [{ type: 'zentrale', rapport: false }], 'Anhang nur bei true');
eq(rt([{ type: 'person', id: P1, rapport: true }, { type: 'person', id: P1 }, { type: 'person', id: P2 }]),
  [{ type: 'person', id: P1, rapport: true }, { type: 'person', id: P2, rapport: false }], 'Personen: doppelte zählen einmal, Anhang je Person');
eq(rt([{ type: 'person', id: 'x y' }]), 'Unbekannte Person.', 'Person ohne gültige ID abgelehnt');
eq(rt([{ type: 'person', id: '' }]), 'Unbekannte Person.', 'Person ohne ID abgelehnt');
eq(rt(Array.from({ length: 11 }, (_, i) => ({ type: 'person', id: `00000000-0000-0000-0000-0000000001${String(i).padStart(2, '0')}` }))), 'Höchstens 10 Mitarbeitende pro Meldung.', 'Höchstens 10 Mitarbeitende');
eq(rt(Array.from({ length: 13 }, () => ({ type: 'zentrale' }))), 'Zu viele Empfänger.', 'Zu viele Einträge abgelehnt');
eq(rt([{ type: 'kunde', to: [' Buero@Frischknecht.example ', 'buero@frischknecht.example', 'filiale@frischknecht.example'], rapport: true, rechnung: true }]),
  [{ type: 'kunde', to: ['buero@frischknecht.example', 'filiale@frischknecht.example'], rapport: true, rechnung: true }], 'Kunde: Adressen bereinigt, Rapport und Rechnung');
eq(rt([{ type: 'kunde', to: ['buero@frischknecht.example'], rapport: false, rechnung: false }]), [{ type: 'kunde', to: ['buero@frischknecht.example'], rapport: false, rechnung: false }], 'Kunde ohne Anhang (nur Meldung)');
eq(rt([{ type: 'kunde', to: [] }]), 'Bitte die E-Mail-Adresse des Kunden angeben.', 'Kunde ohne Adresse abgelehnt');
eq(rt([{ type: 'kunde', to: ['a@b.ch', 'c@d.ch', 'e@f.ch', 'g@h.ch'] }]), 'Höchstens 3 Adressen für den Kunden.', 'Höchstens 3 Adressen');
eq(rt([{ type: 'kunde', to: ['kein-mail'] }]), '«kein-mail» ist keine gültige E-Mail-Adresse.', 'Ungültige Adresse abgelehnt');
eq(rt([{ type: 'kunde', to: ['müller@beispiel.ch'] }]), '«müller@beispiel.ch» ist keine gültige E-Mail-Adresse.', 'Adresse mit Umlaut abgelehnt (wie beim Belegversand)');
eq(rt([{ type: 'kunde', to: ['a@b.ch'] }], { customer: null }), 'Dieser Auftrag hat keinen Kunden.', 'Auftrag ohne Kunde: kein Kunde wählbar');
eq(rt([{ type: 'kunde', to: ['a@b.ch'], rechnung: true }], { invoice: null }), 'Zu diesem Auftrag gibt es keine Rechnung.', 'Rechnung ohne Rechnung abgelehnt');
eq(rt([{ type: 'kunde', to: ['a@b.ch'], rechnung: true }], { invoice: { id: 'i', number: 'R', status: 'entwurf', lines: [] } }),
  'Die Rechnung hat noch keinen Betrag. Bitte zuerst den Preis in der Buchhaltung eintragen.', 'Rechnung ohne Preis abgelehnt');
eq(rt([{ type: 'person', id: P1, rapport: true }], { rapport: null }), 'Zu diesem Auftrag gibt es keinen Rapport (PDF).', 'Rapport ohne PDF abgelehnt');
eq(rt([{ type: 'kunde', to: ['a@b.ch'] }, { type: 'kunde', to: ['c@d.ch'] }]), 'Der Kunde ist doppelt gewählt.', 'Kunde nicht doppelt');
eq(rt([{ type: 'chef' }]), 'Unbekannter Empfänger.', 'Unbekannte Art abgelehnt');
eq(rt([{ type: 'zentrale', rapport: true }, { type: 'person', id: P1, rapport: false }, { type: 'kunde', to: ['a@b.ch'], rapport: true, rechnung: false }]).map((t) => t.type), ['zentrale', 'person', 'kunde'], 'Alle drei zusammen, je mit eigenen Anhängen');

// ---------- E-Mail-Texte ----------
let m = N.internalMail(info(), { greet: 'Sandra', sender: 'Marco Keller', company: 'Muster AG', message: 'Schlüssel beim Hauswart abgegeben.', rapport: true });
eq(m.subject, 'Auftrag erledigt: Mäusebekämpfung (Di 15.12.2026)', 'Intern: Betreff mit Auftrag und Datum');
ok(m.text.startsWith('Guten Tag Sandra\n\nDer Auftrag «Mäusebekämpfung» ist erledigt.'), 'Intern: Anrede mit Vorname');
ok(m.text.includes('Datum: Di 15.12.2026, 08:00–09:30 Uhr\nKunde: Bäckerei Frischknecht AG\nEinsatzort: Filiale Altstadt, Marktgasse 4, 8400 Winterthur\nAusgeführt von: Marco Keller, Lea Brunner'), 'Intern: Datum, Kunde, Ort und Team');
ok(m.text.includes('Ausgeführte Arbeiten:\nKöder ersetzt, Eingänge abgedichtet'), 'Intern: ausgeführte Arbeiten aus dem Rapport');
ok(m.text.includes('Nachricht von Marco Keller:\nSchlüssel beim Hauswart abgegeben.'), 'Intern: Nachricht mit Absender');
ok(m.text.includes('Der Rapport liegt als PDF bei.') && m.text.endsWith('Freundliche Grüsse\nMarco Keller\nMuster AG'), 'Intern: Hinweis auf den Anhang und Gruss');
ok(!/ß/.test(m.text), 'Schweizer Schreibweise (ss)');
m = N.internalMail(info({ customer: null, site: null, job: { ...info().job, report: '', crew: [] } }), { greet: '', sender: 'Marco Keller', company: 'Muster AG', message: '', rapport: false });
ok(m.text.startsWith('Guten Tag\n') && !/Kunde:|Einsatzort:|Ausgeführt|Nachricht von|liegt als PDF/.test(m.text), 'Intern ohne Kunde, Ort, Team, Nachricht und Anhang: nur was es gibt');

const cm = (o) => N.customerMail(info(), { sender: 'Marco Keller', company: 'Muster AG', message: '', rapport: false, rechnung: false, ...o });
eq(cm({ rapport: true, rechnung: true }).subject, 'Rapport und Rechnung R-2026-0042 – Mäusebekämpfung', 'Kunde: Betreff Rapport und Rechnung');
eq(cm({ rechnung: true }).subject, 'Rechnung R-2026-0042 – Mäusebekämpfung', 'Kunde: Betreff nur Rechnung');
eq(cm({ rapport: true }).subject, 'Arbeitsrapport vom Di 15.12.2026 – Mäusebekämpfung', 'Kunde: Betreff nur Rapport');
eq(cm({}).subject, 'Auftrag erledigt – Mäusebekämpfung', 'Kunde: Betreff ohne Anhang');
ok(cm({ rapport: true, rechnung: true }).text.includes('Der Auftrag «Mäusebekämpfung» vom Di 15.12.2026 (Filiale Altstadt, Marktgasse 4, 8400 Winterthur) ist erledigt. Im Anhang finden Sie den Arbeitsrapport und die Rechnung R-2026-0042.'), 'Kunde: Text nennt die Anhänge');
ok(!cm({}).text.includes('Im Anhang'), 'Kunde ohne Anhang: kein Hinweis auf Anhänge');
ok(cm({ message: 'Bitte Tür im Lager prüfen lassen.' }).text.includes('\n\nBitte Tür im Lager prüfen lassen.\n\n'), 'Kunde: eigene Nachricht im Text');
ok(!cm({ rapport: true }).text.includes('Köder'), 'Kunde: interne Angaben (Arbeiten, Team) nicht im Text');
ok(cm({}).text.endsWith('Freundliche Grüsse\nMarco Keller\nMuster AG'), 'Kunde: Gruss mit Person und Firma');
ok(N.internalMail(info({ job: { ...info().job, title: 'x'.repeat(300) } }), { greet: '', sender: '', company: '', message: '', rapport: false }).subject.length <= 200, 'Betreff höchstens 200 Zeichen');

// ---------- Push «Auftrag erledigt» ----------
const done = (ref, at, data = {}) => ({ kind: 'job', op: 'done', ref, data: { title: 'Mäusebekämpfung', date: '2026-12-15', start: '08:00', end: '09:30', place: 'Filiale Altstadt, Winterthur', by: 'Marco Keller', ...data }, created_at: at });
eq(C.render(done('j1', '1')), { title: 'Auftrag erledigt', body: 'Mäusebekämpfung · Di 15.12. 08:00–09:30 · Filiale Altstadt, Winterthur · gemeldet von Marco Keller', url: '/m/einsatzplanung/auftrag/j1' }, 'Push: Titel, Auftrag, Zeit, Ort und Absender, Link zum Auftrag');
eq(C.render(done('j1', '1', { by: '' })).body, 'Mäusebekämpfung · Di 15.12. 08:00–09:30 · Filiale Altstadt, Winterthur', 'Push ohne Absender');
const chg = { kind: 'job', op: 'changed', ref: 'j1', data: { title: 'Mäusebekämpfung', date: '2026-12-15', start: '08:00', end: '09:30' }, created_at: '0' };
eq(C.merge([chg, done('j1', '1')]).map((x) => x.op), ['changed', 'done'], '«Erledigt» wird nicht mit einer Änderung am Einsatz zusammengefasst');
eq(C.merge([done('j1', '1'), done('j1', '2', { by: 'Lea Brunner' })]).map((x) => x.data.by), ['Lea Brunner'], 'Zweimal erledigt gemeldet: eine Mitteilung (die letzte)');
const two = C.compose([done('j1', '1'), done('j2', '2', { title: 'Wespennest' })]);
eq(two.title, '2 Aufträge erledigt', 'Mehrere Meldungen: «2 Aufträge erledigt»');
ok(two.body.includes('Auftrag erledigt: Mäusebekämpfung') && two.body.includes('Auftrag erledigt: Wespennest') && two.url === '/m/einsatzplanung', 'Mehrere Meldungen: beide Aufträge, Link zur Einsatzplanung');
eq(C.compose([done('j1', '1')]).tag, 'job-j1', 'Eine Meldung: Tag pro Auftrag');

// ---------- E-Mail mit mehreren Anhängen ----------
const rap = new Uint8Array(Buffer.concat([Buffer.from('%PDF-1.4 Rapport'), Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 256))]));
const rech = new Uint8Array(Buffer.concat([Buffer.from('%PDF-1.4 Rechnung'), Buffer.from(Array.from({ length: 3000 }, (_, i) => (i * 7) % 256))]));
const base = { fromName: 'Muster AG', from: 'info@muster.example', to: ['buero@frischknecht.example'], subject: 'Rapport und Rechnung R-2026-0042 – Mäusebekämpfung', text: 'Guten Tag' };
const parse = (raw) => {
  const [head, ...rest] = raw.split('\r\n\r\n');
  const h = {};
  head.replace(/\r\n\s+/g, ' ').split('\r\n').forEach((l) => { const i = l.indexOf(':'); h[l.slice(0, i).toLowerCase()] = l.slice(i + 1).trim(); });
  return { head: h, body: rest.join('\r\n\r\n') };
};
const partsOf = (raw) => {
  const p = parse(raw);
  const b = /boundary="([^"]+)"/.exec(p.head['content-type'])[1];
  return p.body.split('--' + b).slice(1, -1).map((x) => parse(x.replace(/^\r\n/, '')));
};
let parts = partsOf(M.buildMessage({ ...base, attachments: [{ name: 'Rapport.pdf', bytes: rap, type: 'application/pdf' }, { name: 'Rechnung-R-2026-0042.pdf', bytes: rech, type: 'application/pdf' }] }));
ok(parts.length === 3, 'Drei Teile: Text, Rapport, Rechnung');
ok(/filename="Rapport.pdf"/.test(parts[1].head['content-disposition']) && /filename="Rechnung-R-2026-0042.pdf"/.test(parts[2].head['content-disposition']), 'Beide Anhänge mit Dateinamen');
ok(Buffer.from(parts[1].body.replace(/\s+/g, ''), 'base64').equals(Buffer.from(rap)) && Buffer.from(parts[2].body.replace(/\s+/g, ''), 'base64').equals(Buffer.from(rech)), 'Beide PDF kommen Byte für Byte an');
parts = partsOf(M.buildMessage({ ...base, attachment: { name: 'Rapport.pdf', bytes: rap, type: 'application/pdf' }, attachments: [{ name: 'Rechnung.pdf', bytes: rech, type: 'application/pdf' }] }));
ok(parts.length === 3 && /Rapport.pdf/.test(parts[1].head['content-disposition']) && /Rechnung.pdf/.test(parts[2].head['content-disposition']), 'attachment und attachments zusammen: beide dabei');
const one = M.buildMessage({ ...base, attachment: { name: 'Rapport.pdf', bytes: rap, type: 'application/pdf' } });
ok(partsOf(one).length === 2 && /multipart\/mixed/.test(parse(one).head['content-type']), 'Ein Anhang wie bisher: Text und PDF');
const none = M.buildMessage({ ...base });
ok(!/multipart/.test(parse(none).head['content-type'] ?? ''), 'Ohne Anhang: nur Text');
ok(!none.split('\r\n').some((l) => l.length > 78) && !M.buildMessage({ ...base, attachments: [{ name: 'Rapport.pdf', bytes: rap, type: 'application/pdf' }] }).split('\r\n').some((l) => l.length > 78), 'Keine Zeile länger als 78 Zeichen');

console.log(fails ? `\n${fails} Fehler` : '\nAlle Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
