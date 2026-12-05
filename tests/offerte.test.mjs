// Offerte frei gestalten (offerLayout.ts): Seiten hinzufügen und entfernen, Abschnitte verschieben (auch über den Seitenrand),
// Block «Positionen und Total» genau einmal, Preise der Abschnitte im Total, Speichern, Kopie, Prüfungen.
// Start: node tests/offerte.test.mjs
import ts from 'typescript';
import { readFileSync } from 'node:fs';

const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const js = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const O = await import(url(js(src('../src/modules/buchhaltung/offerLayout.ts'))));
const format = url(js(src('../src/lib/format.ts')));
const inv = await import(url(js(src('../src/modules/buchhaltung/invoice.ts')).replace("'../../lib/format'", `'${format}'`)));

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)})`);
const kinds = (l) => l.pages.map((p) => p.sections.map((s) => (s.kind === 'total' ? 'T' : s.title ?? s.id)));

// ---------- Grundform ----------
const d = O.defaultLayout();
eq(kinds(d), [['T']], 'Neue Offerte: eine Seite mit «Positionen und Total»');
ok(O.isPlain(d) && O.isPlain(null) && O.isPlain(undefined), 'Ohne Abschnitte und mit einer Seite: wie bisher (isPlain)');
eq(O.storedLayout(d), null, 'Wie bisher → gespeichert wird null (PDF unverändert)');
ok(/^[A-Za-z0-9]{12}$/.test(O.newId()) && O.newId() !== O.newId(), 'Kennungen: 12 Zeichen, eindeutig');

// normLayout: Block «Positionen und Total» genau einmal
eq(kinds(O.normLayout({ pages: [{ id: 'a', sections: [] }] })), [['T']], 'Fehlender Block «Positionen und Total» kommt ans Ende');
eq(kinds(O.normLayout({ pages: [{ id: 'a', sections: [{ id: 't1', kind: 'total' }] }, { id: 'b', sections: [{ id: 't2', kind: 'total' }] }] })), [['T'], []], 'Doppelter Block wird entfernt');
eq(kinds(O.normLayout(null)), [['T']], 'Leere Gestaltung → eine Seite');

// ---------- Seiten ----------
let l = O.addPage(d);
eq(l.pages.length, 2, '+ Seite: 2 Seiten');
ok(d.pages.length === 1, 'Alte Gestaltung bleibt unverändert (kein Überschreiben)');
ok(!O.isPlain(l), 'Zwei Seiten = gestaltet');
let r = O.addSection(l, 1, { title: 'Garantie' }); l = r.layout;
eq(kinds(l), [['T'], ['Garantie']], 'Abschnitt auf Seite 2');
r = O.addSection(l, 0, { title: 'Ausgangslage' }); l = r.layout; const sA = r.id;
eq(kinds(l), [['Ausgangslage', 'T'], ['Garantie']], 'Neuer Abschnitt kommt vor «Positionen und Total», wenn der Block zuunterst steht');
r = O.addSection(l, 0, { title: 'Massnahmen' }); l = r.layout; const sM = r.id;
eq(kinds(l), [['Ausgangslage', 'Massnahmen', 'T'], ['Garantie']], 'Zweiter Abschnitt ebenfalls vor dem Total');

// Verschieben, auch über den Seitenrand
const tot = l.pages[0].sections.find((s) => s.kind === 'total').id;
const gid = l.pages[1].sections[0].id;
ok(!O.canMove(l, sA, -1) && O.canMove(l, sA, 1), 'Erster Abschnitt: nicht nach oben, aber nach unten');
ok(!O.canMove(l, gid, 1) && O.canMove(l, gid, -1), 'Letzter Abschnitt: nicht nach unten, aber nach oben');
let m = O.moveSection(l, tot, 1);
eq(kinds(m), [['Ausgangslage', 'Massnahmen'], ['T', 'Garantie']], 'Total nach unten: auf Seite 2 zuoberst');
m = O.moveSection(m, gid, -1);
eq(kinds(m), [['Ausgangslage', 'Massnahmen'], ['Garantie', 'T']], 'Innerhalb der Seite tauschen');
m = O.moveSection(m, gid, -1);
eq(kinds(m), [['Ausgangslage', 'Massnahmen', 'Garantie'], ['T']], 'Nach oben über den Seitenrand: ans Ende von Seite 1');
eq(O.moveSection(m, sA, -1), m, 'Ganz oben: nichts passiert');

// Seite entfernen: Abschnitte fallen weg, das Total rückt auf die Nachbarseite
let rp = O.removePage(l, 1);
eq(kinds(rp.layout), [['Ausgangslage', 'Massnahmen', 'T']], 'Seite 2 entfernt');
eq(rp.removed.map((s) => s.title), ['Garantie'], 'Gelöschte Abschnitte werden gemeldet (Bilder und Preise aufräumen)');
rp = O.removePage(m, 1);
eq(kinds(rp.layout), [['Ausgangslage', 'Massnahmen', 'Garantie', 'T']], 'Seite mit dem Total entfernt: Total rückt ans Ende der vorherigen Seite');
eq(rp.removed, [], 'Das Total selbst wird nie entfernt');
rp = O.removePage(m, 0);
eq(kinds(rp.layout), [['T']], 'Seite 1 entfernt: Seite 2 wird Seite 1');
eq(rp.removed.length, 3, '… mit den drei Abschnitten von Seite 1');
eq(O.removePage(d, 0).layout, d, 'Die letzte Seite bleibt');

// Abschnitt entfernen, Total nicht
eq(kinds(O.removeSection(l, sM).layout), [['Ausgangslage', 'T'], ['Garantie']], 'Abschnitt entfernt');
eq(O.removeSection(l, tot).removed, null, '«Positionen und Total» lässt sich nicht entfernen');

// Grenzen
let many = O.defaultLayout(); for (let i = 0; i < 25; i++) many = O.addPage(many);
eq(many.pages.length, 20, 'Höchstens 20 Seiten');

// ---------- Preise der Abschnitte ----------
const lines = [
  { text: 'Anfahrt', qty: 1, unit: 'Pauschal', price: 45 },
  { text: 'Hornissennest', qty: 1, unit: 'Pauschal', price: 350, sec: sM },
  { text: 'Wespennest', qty: 1, unit: 'Pauschal', price: 290, sec: sA },
  { text: 'Verwaist', qty: 1, unit: 'Stk.', price: 10, sec: 'gibtsnicht' }
];
eq(O.orderedLines(lines, l).map((x) => x.text), ['Wespennest', 'Hornissennest', 'Anfahrt', 'Verwaist'], 'Reihenfolge: Preise der Abschnitte von oben nach unten, dann die übrigen (unbekannter Abschnitt = normale Position)');
eq(inv.totals({ lines, vat_rate: 8.1 }).net, 695, 'Total enthält die Preise der Abschnitte (MWST, Liste, Provision ohne Sonderfall)');
eq(O.plainLines(lines, l).map((x) => 'sec' in x), [false, false, false, false], 'Rechnung aus der Offerte: Positionen ohne Bezug zu Abschnitten');
eq(O.plainLines(lines, l).map((x) => x.text), ['Wespennest', 'Hornissennest', 'Anfahrt', 'Verwaist'], '… in derselben Reihenfolge wie im PDF');
eq(O.orderedLines(lines, null), lines, 'Ohne Gestaltung: Positionen unverändert');

// ---------- Bilder ----------
const withImg = O.patchSection(l, sA, () => ({ images: [{ path: 'c/shared/a.jpg', w: 1600, h: 1200 }, { path: 'c/shared/b.jpg', w: 1200, h: 1600 }] }));
eq(O.layoutImages(withImg), ['c/shared/a.jpg', 'c/shared/b.jpg'], 'Bilder der Offerte (zum Aufräumen und Kopieren)');
eq(O.colsOf(withImg.pages[0].sections[0]), 2, 'Mehrere Bilder: standardmässig 2 nebeneinander');
eq(O.colsOf({ id: 'x', kind: 'text', images: [{ path: 'p', w: 1, h: 1 }] }), 1, 'Ein Bild: gross');
eq(O.colsOf({ id: 'x', kind: 'text', images: [], cols: 3 }), 3, 'Gewählte Anordnung zählt');
const map = new Map([['c/shared/a.jpg', 'c/shared/a2.jpg'], ['c/shared/b.jpg', 'c/shared/b2.jpg']]);
eq(O.layoutImages(O.remapImages(withImg, map)), ['c/shared/a2.jpg', 'c/shared/b2.jpg'], 'Kopie: Bilder zeigen auf die eigenen Kopien');
eq(O.patchSection(l, 'gibtsnicht', () => ({ title: 'x' })), l, 'Unbekannter Abschnitt: nichts geändert');
eq(O.patchSection(l, sA, () => ({ kind: 'total', id: 'neu' })).pages[0].sections[0].kind, 'text', 'Art und Kennung lassen sich nicht überschreiben');

// ---------- Speichern ----------
const st = O.storedLayout(O.patchSection(withImg, sM, () => ({ title: '  Massnahmen  ', text: '\nZeile 1\n\nZeile 2   \n' })));
const sm = st.pages[0].sections.find((s) => s.id === sM);
eq([sm.title, sm.text], ['Massnahmen', 'Zeile 1\n\nZeile 2'], 'Speichern: Titel ohne Leerraum, Absätze bleiben');
ok(!('images' in sm) && !('cols' in sm), 'Leere Felder werden nicht gespeichert');
eq(st.pages[0].sections.find((s) => s.kind === 'total'), { id: tot, kind: 'total' }, 'Total nur mit Kennung');
eq(O.hasContent(st.pages[1].sections[0], []), true, 'Abschnitt mit Titel hat Inhalt (Nachfrage vor dem Löschen)');
eq(O.hasContent({ id: 'leer', kind: 'text', title: ' ', text: '' }, []), false, 'Leerer Abschnitt: ohne Nachfrage löschen');
eq(O.hasContent({ id: 'p', kind: 'text' }, [{ text: 'x', qty: 1, unit: '', price: 1, sec: 'p' }]), true, 'Abschnitt mit Preis hat Inhalt');

// ---------- Prüfungen ----------
eq(O.layoutProblem(l, lines), null, 'Gültige Offerte');
eq(O.layoutProblem(l, [{ text: ' ', qty: 1, unit: '', price: 80, sec: sM }]), 'Abschnitt «Massnahmen»: Bitte jedem Preis eine Beschreibung geben.', 'Preis ohne Beschreibung: Meldung mit Abschnitt');
eq(O.layoutProblem(l, [{ text: 'x', qty: 'abc', unit: '', price: 80, sec: sM }]), 'Abschnitt «Massnahmen»: Bitte Mengen und Preise prüfen.', 'Ungültige Menge');
eq(O.layoutProblem(O.patchSection(l, sA, () => ({ text: 'x'.repeat(5001) })), []), 'Abschnitt «Ausgangslage»: Der Text ist zu lang (höchstens 5000 Zeichen).', 'Text zu lang');
const tooMany = O.patchSection(l, sA, () => ({ images: Array.from({ length: 13 }, (_, i) => ({ path: `c/shared/${i}.jpg`, w: 1, h: 1 })) }));
eq(O.layoutProblem(tooMany, []), 'Abschnitt «Ausgangslage»: Höchstens 12 Bilder.', 'Mehr als 12 Bilder pro Abschnitt');
eq(O.layoutProblem(null, []), null, 'Ohne Gestaltung: keine Prüfung');

console.log(fails ? `\n${fails} Fehler` : '\nAlle Prüfungen bestanden');
process.exit(fails ? 1 : 0);
