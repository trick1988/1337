// QR-Codes, die Trick2 öffnen (Falle, Kontrollpunkt, Schlüssel, Messstelle), und Weiterleitung für alle ohne Zugriff:
// Hilfen im Browser (src/lib/qrlink.ts) gegen die Regeln der Datenbank (0047_qr_fallen.sql).
// Start: node tests/qrfallen.test.mjs
import ts from 'typescript';
import { readFileSync } from 'node:fs';

const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const js = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const Q = await import(url(js(src('../src/lib/qrlink.ts'))));
const SQL = src('../supabase/migrations/0047_qr_fallen.sql');
const APP = src('../src/App.tsx'), MAIN = src('../src/main.tsx'), DEMO = src('../src/lib/backend.demo.data.ts'), SUPA = src('../src/lib/backend.supabase.ts');
const EDIT = src('../src/modules/monitoring/PlanEditor.tsx'), TRAP = src('../src/modules/monitoring/TrapQr.tsx'), PAGE = src('../src/pages/QrLink.tsx');
const SET = src('../src/pages/admin/Settings.tsx'), LBL = src('../src/modules/rundgaenge/labelsPdf.ts'), PTS = src('../src/modules/maengel/QrPoints.tsx');

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)})`);

// ---------- Codes und Pfade ----------
const C = 'KBX7Q2MN9P', ID = '3f2b8c1e-7a4d-4e9b-9c2f-1d5e6a7b8c9d';
ok(Q.QR_CODE_RE.test(C), 'Code mit 10 Zeichen wird erkannt');
ok(!Q.QR_CODE_RE.test('KBX7Q2MN9') && !Q.QR_CODE_RE.test('KBX7Q2MN9PP') && !Q.QR_CODE_RE.test('KBX7Q2MN0P') && !Q.QR_CODE_RE.test('KBX7Q2MNIP') && !Q.QR_CODE_RE.test('kbx7q2mn9p'),
  'Falsche Länge, 0, I und Kleinbuchstaben sind kein Code');
ok(SQL.includes("'^[A-HJ-NP-Z2-9]{10}$'") && String(Q.QR_CODE_RE) === '/^[A-HJ-NP-Z2-9]{10}$/', 'Browser und Datenbank prüfen den Code gleich');
ok(SQL.includes("'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'"), 'Datenbank: Codes ohne verwechselbare Zeichen (I, O, 0, 1)');
eq(Q.normCode(' kbx7q-2mn9p '), C, 'Code mit Strich, Leerzeichen und klein geschrieben wird vereinheitlicht');
eq(Q.qrLinkOf('/f/' + C), { kind: 'f', code: C }, 'Pfad einer Falle');
eq(Q.qrLinkOf('/f/kbx7q-2mn9p/'), { kind: 'f', code: C }, 'Pfad einer Falle mit Strich, klein und Schrägstrich am Ende');
eq(Q.qrLinkOf('/k/' + C), { kind: 'k', code: C }, 'Pfad eines Kontrollpunkts');
eq(Q.qrLinkOf('/s/' + ID), { kind: 's', code: ID }, 'Pfad eines Schlüssels');
eq(Q.qrLinkOf('/z/' + ID.toUpperCase()), { kind: 'z', code: ID }, 'Pfad einer Messstelle (Kennung klein gemacht)');
eq(Q.qrLinkOf('/f/ABC'), { kind: 'f', code: '' }, 'Ungültiger Code: Seite «nicht gültig», keine Abfrage');
eq(Q.qrLinkOf('/s/keine-id'), { kind: 's', code: '' }, 'Ungültige Kennung: Seite «nicht gültig», keine Abfrage');
eq(Q.qrLinkOf('/s/d123'), { kind: 's', code: 'd123' }, 'Kurze Kennung der Demo');
eq(Q.qrLinkOf('/z/<script>'), { kind: 'z', code: '' }, 'Zeichen wie < > sind keine Kennung');
ok(PAGE.includes("(kind === 's' || kind === 'z') && !isDemo && !isUuid(code)"), 'Server: Schlüssel und Messstellen nur mit UUID abfragen');
eq(Q.qrLinkOf('/m/monitoring'), null, 'Andere Seiten sind kein QR-Code');
eq(Q.qrLinkOf('/f/' + C + '/x'), null, 'Pfad mit Zusatz ist kein QR-Code');
eq(Q.qrLinkOf('/x/' + C), null, 'Unbekannte Art ist kein QR-Code');

// ---------- Adresse im QR-Code ----------
eq(Q.qrUrl('https://trick2.com/', 'f', C), 'https://trick2.com/#/f/' + C, 'Adresse im Etikett einer Falle');
eq(Q.qrUrl('https://trick2.com', 'k', C), 'https://trick2.com/#/k/' + C, 'Ohne Schrägstrich am Ende');
eq(Q.qrUrl('http://localhost:4958/index.html#/m/monitoring?x=1', 'f', C), 'http://localhost:4958/index.html#/f/' + C, 'Demo mit index.html: ohne alten Teil nach #');
eq(Q.readTrapCode(Q.qrUrl('https://trick2.com/', 'f', C)), C, 'Adresse und Lesen passen zusammen');
eq(Q.readTrapCode('kbx7q-2mn9p'), C, 'Eingetippter Code einer Falle');
eq(Q.readTrapCode('https://trick2.com/#/k/' + C), null, 'Code eines Kontrollpunkts ist keine Falle');
eq(Q.readTrapCode('Hallo'), null, 'Anderer Text ist kein Code');
ok(MAIN.includes("location.hash.startsWith('#/')") && MAIN.includes('history.replaceState(null, \'\', location.hash.slice(1))') && MAIN.includes('Router === BrowserRouter'),
  'trick2.com: …/#/f/CODE führt zur Adresse /f/CODE (auch alte Etiketten der Kontrollpunkte, Schlüssel, Messstellen)');
ok(LBL.includes("qrUrl(o.base, o.kind ?? 'k', p.code)") && LBL.includes("p.heading ?? 'Kontrollpunkt'"), 'Etiketten: Kontrollpunkte wie bisher, Fallen mit #/f/ und Artikel als Überschrift');

// ---------- Weiterleitung ----------
eq(Q.readQrUrl(''), { url: null }, 'Leeres Feld: Website der Firma');
eq(Q.readQrUrl('  https://www.firma.ch/kontakt  '), { url: 'https://www.firma.ch/kontakt' }, 'Adresse mit https wird übernommen');
eq(Q.readQrUrl('firma.ch'), { url: 'https://firma.ch' }, 'Adresse ohne https:// erhält https://');
ok('error' in Q.readQrUrl('javascript:alert(1)'), 'javascript: wird abgelehnt');
ok('error' in Q.readQrUrl('https://firma.ch/<script>'), 'Spitze Klammern werden abgelehnt');
ok('error' in Q.readQrUrl('https://firma ch'), 'Leerzeichen werden abgelehnt');
ok('error' in Q.readQrUrl('https://firma.ch/' + 'x'.repeat(290)), 'Höchstens 300 Zeichen');
ok('error' in Q.readQrUrl('Hallo Welt'), 'Text ohne Adresse wird abgelehnt');
eq(Q.qrTargetUrl({ qr_url: 'https://a.ch/qr', website: 'https://b.ch' }), 'https://a.ch/qr', 'Eigene Adresse geht vor der Website');
eq(Q.qrTargetUrl({ qr_url: null, website: 'https://b.ch' }), 'https://b.ch', 'Sonst die Website');
eq(Q.qrTargetUrl({ qr_url: '', website: 'www.b.ch' }), 'https://www.b.ch', 'Website ohne https:// erhält https://');
eq(Q.qrTargetUrl({ qr_url: null, website: 'Bitte anrufen' }), null, 'Keine brauchbare Website: keine Weiterleitung');
eq(Q.qrTargetUrl(undefined), null, 'Ohne Einstellungen: keine Weiterleitung');
ok(SQL.includes(`'^https?://[^\\s<>"]+$'`) && String(Q.QR_URL_RE) === '/^https?:\\/\\/[^\\s<>"]+$/i', 'Browser und Datenbank prüfen die Adresse gleich');
ok(SQL.includes('length(qr_url) <= 300'), 'Datenbank: höchstens 300 Zeichen');
ok(SQL.includes("'https://' || btrim(s.website)"), 'Datenbank: Website ohne https:// erhält https://');

// ---------- Rechte in der Datenbank ----------
ok(/grant execute on function public\.qr_landing\(text, text\) to anon, authenticated/.test(SQL), 'Weiterleitung auch ohne Login abrufbar');
ok(/revoke all on function public\.qr_target_url\(uuid\) from public, anon, authenticated/.test(SQL), 'Ziel der Weiterleitung nicht direkt abrufbar');
ok(/revoke all on function public\.plan_item_new_qr\(\) from public, anon, authenticated/.test(SQL), 'Code-Erzeuger nicht direkt aufrufbar');
ok(/grant execute on function public\.plan_item_qr\(uuid, text\), public\.plan_qr_all\(uuid\), public\.defect_point_new_token\(uuid\) to authenticated/.test(SQL)
  && /revoke all on function public\.plan_item_qr\(uuid, text\), public\.plan_qr_all\(uuid\), public\.defect_point_new_token\(uuid\) from public, anon/.test(SQL),
  'Codes erstellen, erneuern, löschen nur angemeldet');
ok(SQL.includes("public.has_module('monitoring', true)") && SQL.includes("'Keine Berechtigung für die Monitoringpläne.'"), 'Codes der Fallen nur mit «Monitoring bearbeiten»');
ok(SQL.includes("current_setting('trick2.plan_item_qr', true)"), 'Code einer Falle nur über plan_item_qr (nicht direkt setzbar)');
ok(SQL.includes("jsonb_build_object('company', (select name from companies where id = co), 'url', public.qr_target_url(co))"),
  'Weiterleitung verrät nur Firma und Website, nichts über die Falle');

// ---------- App ----------
for (const k of ['f', 'k', 's', 'z']) ok(APP.includes(`<Route path="/${k}/:`) , `Route /${k}/ angemeldet`);
ok(APP.includes('const ql = qrLinkOf(pathname);') && APP.includes('<QrGate key={pathname} link={ql}'), 'Ohne Anmeldung: Seite mit Weiterleitung statt nur Login');
ok(APP.includes('localStorage.setItem(KNOWN_KEY'), 'Gerät mit früherer Anmeldung wird gemerkt (Mitarbeitende sehen zuerst «Anmelden»)');
ok(PAGE.includes("canUse(me, 'monitoring')") && PAGE.includes("canUse(me, 'rundgaenge')") && PAGE.includes("canUse(me, 'schluessel')") && PAGE.includes("canUse(me, 'zaehler')"),
  'Angemeldet: nur mit Zugriff aufs passende Modul direkt hinein');
ok(PAGE.includes('`/m/monitoring/${it.plan_id}?item=${it.id}`'), 'Falle: öffnet den Plan mit der Falle');
ok(PAGE.includes("if (!code) return '/m/rundgaenge?code=!';") && PAGE.includes("(await backend.qrLanding('k', code)) ? null : `/m/rundgaenge?code=${code}`"),
  'Kontrollpunkt: unbekannter Code meldet der Rundgang (läuft weiter), Code einer anderen Firma führt zur Weiterleitung');
ok(PAGE.includes('location.replace(res.url)') && PAGE.includes('QR_URL_RE.test(x.url)'), 'Weiterleitung nur auf geprüfte http(s)-Adressen');
ok(PAGE.includes('Mitarbeitende: anmelden') && PAGE.includes('Zurück zu Trick2') && PAGE.includes('QR-Code nicht gültig'), 'Knöpfe und Hinweise auf der Seite');
ok(EDIT.includes("sp.get('item')") && EDIT.includes("setSel({ t: 'item', id: it.id })"), 'Plan wählt die gescannte Falle aus');
ok(EDIT.includes('<TrapQr ') && EDIT.includes("'QR-Etiketten für alle (PDF)'") && EDIT.includes("'plan_qr_all'"), 'Plan: QR-Code bei jeder Falle und Etiketten für alle');
ok(TRAP.includes("'erstellen'") && TRAP.includes("'neu'") && TRAP.includes("'loeschen'") && TRAP.includes('Etikett (PDF)'), 'Falle: erstellen, neuer Code, löschen, Etikett');
ok(PTS.includes("'defect_point_new_token'") && PTS.includes('Neuen QR-Code erzeugen'), 'Mängel-Meldepunkt: neuer QR-Code');
ok(SET.includes('Weiterleitung für QR-Codes') && SET.includes('readQrUrl(') && SET.includes("booked('monitoring', 'rundgaenge', 'schluessel', 'zaehler')"), 'Einstellungen: Feld für die Weiterleitung');
ok(SUPA.includes("sb.rpc('qr_landing'") && SUPA.includes('QR_URL_RE.test(r.url)'), 'Server: Weiterleitung abfragen und Adresse prüfen');
ok(DEMO.includes('async qrLanding(kind, code)') && DEMO.includes("fn === 'plan_item_qr' || fn === 'plan_qr_all'") && DEMO.includes("fn === 'defect_point_new_token'"), 'Demo: gleiche Funktionen');
ok(DEMO.includes('if (!planQrSet) x.qr_code = old ? old.qr_code ?? null : null;'), 'Demo: Code einer Falle nicht direkt setzbar');
ok(DEMO.includes('QR_URL_RE.test(qr)'), 'Demo: Adresse der Weiterleitung geprüft');

// ---------- Schweizer Schreibweise ----------
const texts = [SQL, PAGE, TRAP, SET, src('../src/lib/qrlink.ts')].join('\n');
ok(!texts.includes('ß'), 'Schweizer Schreibweise (ss)');

console.log(fails ? `\n${fails} FEHLER` : '\nAlle Prüfungen bestanden.');
process.exit(fails ? 1 : 0);
