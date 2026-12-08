// Bestelllisten einlesen: Text (aus Foto, PDF, CSV, Excel oder eingefügt) in Positionen zerlegen und den Lagerartikeln zuordnen.
// Reine Funktionen ohne Datenbank und ohne Browser-Abhängigkeit (getestet in tests/importer.test.mjs).

export interface ImportRow { raw: string; qty: number; unit: string | null; sku: string | null; name: string; price: number | null }
export interface Candidate { id: string; name: string; sku: string | null; unit: string }
export interface AliasRef { item_id: string; alias: string }
export interface Match { item: Candidate | null; score: number; how: 'nummer' | 'gelernt' | 'name' | null; sure: boolean }

// ---------- Zahlen und Einheiten ----------
const MONEY = /^-?(\d{1,3}(['’]\d{3})+|\d+)[.,]\d{2}-?$/;
const NUM = /^\d+([.,]\d{1,3})?$/;
const toNum = (s: string) => Number(s.replace(/['’]/g, '').replace(/-$/, '').replace(',', '.'));
const UNITS: [RegExp, string][] = [
  [/^(stk|stück|stueck|stck|st|pcs|pce|pc|x|×)\.?$/i, 'Stk.'],
  [/^(pak|pack|packung|packungen|pck|pkg|pkt|paket|pakete)\.?$/i, 'Pack'],
  [/^(krt|ktn|karton|kartons|kart)\.?$/i, 'Karton'],
  [/^(rolle|rollen|rl)\.?$/i, 'Rolle'],
  [/^(dose|dosen|ds)\.?$/i, 'Dose'],
  [/^(fl|flasche|flaschen)\.?$/i, 'Flasche'],
  [/^(sack|säcke|saecke)\.?$/i, 'Sack'],
  [/^(tube|tuben)\.?$/i, 'Tube'],
  [/^(box|boxen)\.?$/i, 'Box'],
  [/^(eimer|kessel)\.?$/i, 'Eimer'],
  [/^(kanister)\.?$/i, 'Kanister'],
  [/^(set|sets)\.?$/i, 'Set'],
  [/^(paar)\.?$/i, 'Paar'],
  [/^(kg|kilo)\.?$/i, 'kg'],
  [/^(l|lt|liter)\.?$/i, 'l'],
  [/^(m|meter|lfm)\.?$/i, 'm']
];
/** Einheit einer Menge («Stk», «Pak.», «Karton» …); g und ml gehören zur Artikelbezeichnung (z. B. «300 g») */
export const unitOf = (s: string | undefined | null) => (s ? UNITS.find(([r]) => r.test(s.trim()))?.[1] ?? null : null);

// Zeilen, die keine Position sind: Kopf, Summen, Adressen, Zahlungsangaben
const SKIP = /\b(total|summe|zwischensumme|subtotal|gesamt|mwst|mehrwertsteuer|ust|rabatt|skonto|versandkosten|porto|fracht|lieferkosten|rechnung|lieferschein|bestellung\s*(nr|nummer)|auftragsbest[aä]tigung|datum|seite|iban|telefon|tel|fax|e-?mail|kunden-?nr|kundennummer|zahlbar|uid|bank|konto|referenz|bezeichnung|artikelnummer|beschreibung|einzelpreis)\b|@|www\.|https?:|\bch\d{2}\s?\d{4}/i;
// Zusatzzeilen unter einer Position und Angaben im Kopf eines Lieferscheins (EAN, Charge, Zulassung, Rückstand, Versand …)
const DETAIL = /\b(ean|gtin|charge|charg|lot|los-?nr|zulassung|zulassungs-?nr|haltbar|mhd|verfall|verfalldatum|seriennummer|serien-?nr|r[uü]ckstand|rueckstand|nachlieferung|folgt|folgen|lieferdatum|liefertermin|versandart|sachbearbeiter(in)?|gewicht|bruttogewicht|nettogewicht|ihre|unsere|lieferadresse|rechnungsadresse|empf[aä]nger|absender|unterschrift|erhalten|beanstandung(en)?|agb|herr|frau|bitte|besten|vielen|danke|freundlichen?|gr[uü]ssen?|gruessen?|postfach|kommission|objekt|bemerkung(en)?)\b/i;
// «VE à 10 Stück», «Box à 100 Stück», «Inhalt 12 Stk»: Verpackungsangabe, keine eigene Position
const PACK_INFO = /^(\S+\s+)?((à|a|ä|zu|je)\s+|inhalt:?\s+)\d+([.,]\d+)?\s*(stk\.?|st[uü]ck|stueck|st\.?|ml|l|g|kg|m|x|tabletten|beutel)?\.?$/i;
const ADDRESS = /^((ch-)?\d{4}\s+[A-ZÄÖÜ][\wäöüéè.-]*(\s[A-ZÄÖÜ][\wäöüéè.-]*)?|.*(strasse|str\.|weg|gasse|platz|allee|rain|ring)\s+\d+[a-z]?)$/i;
// Absenderzeile «Firma, Strasse 4, 8400 Ort» oder «Postfach 12»
const ADDRESS_IN = /((strasse|str\.|weg|gasse|platz|allee)\s+\d+[a-z]?\b.*\b\d{4}\s+[A-ZÄÖÜ])|\bpostfach\b/i;
const SKU = /^((?=.*\d)[A-Za-z0-9][A-Za-z0-9\-./]{3,}|[A-Z0-9]+(-[A-Z0-9]+)+)$/;
const QTY_UNIT = /^(\d+([.,]\d+)?)(x|×|stk\.?|st\.?|pak\.?|pck\.?)$/i;
const COUNT = new Set(['Stk.', 'Pack', 'Karton', 'Rolle', 'Dose', 'Flasche', 'Sack', 'Eimer', 'Kanister', 'Set', 'Paar', 'Tube', 'Box']);
const SIZE = /^(gr\.?|grösse|groesse|grosse|size|typ|nr\.?|no\.?|modell|art\.?|ppm|stufe|klasse)$/i;
type Qty = { qty: number; unit: string | null; n: number; bare: boolean };

/** Eine Zeile einer Bestellliste. strict: nur Zeilen mit einer Zahl (für Fotos und PDFs, dort steht viel anderer Text) */
export function parseLine(line: string, strict = false): ImportRow | null {
  const s = line.replace(/[|¦_]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s || !/[a-zäöüéè]{2,}/i.test(s) || SKIP.test(s) || ADDRESS.test(s) || ADDRESS_IN.test(s)) return null;
  if (strict && (!/\d/.test(s) || DETAIL.test(s) || PACK_INFO.test(s) || DATE.test(s))) return null;
  const each = /(^|\s)(à|je|@|pro)\s/i.test(s); // «à CHF 24.00»: der eine Betrag ist der Einzelpreis
  const t = s.split(' ').filter((x) => !/^(chf|fr\.?|sfr\.?|à|je|@)$/i.test(x));
  // Beträge am Schluss (Preis, Betrag), Prozente (Rabatt, MWST)
  const money: number[] = [];
  let disc: number | null = null;
  while (t.length > 1) {
    const x = t[t.length - 1];
    if (MONEY.test(x)) money.unshift(toNum(t.pop()!));
    else if (/^\d+([.,]\d+)?%$/.test(x)) { t.pop(); if (money.length) disc = toNum(x.slice(0, -1)); }
    // Rabatt ohne %-Zeichen zwischen Preis und Betrag («38.00 10 171.00»)
    else if (money.length === 1 && disc == null && /^\d{1,2}$/.test(x) && t.length > 2 && MONEY.test(t[t.length - 2])) disc = toNum(t.pop()!);
    else break;
  }
  if (t.length > 1 && /^pos\.?$/i.test(t[0])) t.shift();
  // Lesefehler der Texterkennung vor der Positionsnummer oder Artikelnummer («X 10234 …», «| 2 SG-30 …»)
  if (t.length > 2 && /^[xXlIi|[\]:;.,'"`´~-]$/.test(t[0]) && (/^\d/.test(t[1]) || SKU.test(t[1]))) t.shift();
  if (t.length > 2 && /^\d{1,3}[.)]$/.test(t[0]) && /\d/.test(t[1])) t.shift(); // Positionsnummer «1.», «2)»
  let sku: string | null = null;
  if (t.length > 1 && /^(art\.?-?nr\.?|artikel-?nr\.?|art\.?|nr\.?):?$/i.test(t[0])) { t.shift(); if (t.length > 1) sku = t.shift()!; }
  const isNum = (x: string | undefined) => !!x && NUM.test(x);
  const isSku = (x: string | undefined, next?: string) => !!x && (SKU.test(x) || /^\d{4,}$/.test(x)) && !QTY_UNIT.test(x) && !MONEY.test(x) && !unitOf(x) && !(isNum(x) && (unitOf(next) || x.length < 4));
  if (!sku && t.length > 1 && isSku(t[0], t[1])) sku = t.shift()!;
  // Menge vorne: «5 Stk Köderbox», «5x Köderbox», «5 x Köderbox», «2 Karton …», «3 Köderboxen», «1 BOX-K …» (vielleicht Positionsnummer)
  let lead: Qty | null = null;
  const m0 = t[0]?.match(QTY_UNIT);
  if (m0 && t.length > 1) lead = { qty: toNum(m0[1]), unit: unitOf(m0[3]) ?? 'Stk.', n: 1, bare: false };
  else if (t.length > 1 && isNum(t[0])) {
    const u = unitOf(t[1]);
    if (u && t.length > 2) lead = { qty: toNum(t[0]), unit: u, n: 2, bare: false };
    else if (toNum(t[0]) <= 9999 && (/^[a-zäöüéè]/i.test(t[1]) || isSku(t[1], t[2]))) lead = { qty: toNum(t[0]), unit: null, n: 1, bare: true };
  }
  if (lead && /^(x|×)$/i.test(t[lead.n] ?? '') && t.length > lead.n + 1) { lead.n++; lead.unit ??= 'Stk.'; lead.bare = false; }
  // Menge hinten: «… 20 Stk», «… 5x», «… 5 x», Tabelle «Bezeichnung Menge Preis Betrag»
  let trail: Qty | null = null;
  const L = t.length, last = t[L - 1], prev = t[L - 2];
  const from = lead ? lead.n + (lead.bare && isSku(t[1], t[2]) ? 1 : 0) : 0;
  if (L - from > 2 && COUNT.has(unitOf(last) ?? '') && isNum(prev) && !SIZE.test(t[L - 3])) trail = { qty: toNum(prev), unit: unitOf(last), n: 2, bare: false };
  else if (L - from > 2 && /^(x|×)$/i.test(last) && isNum(prev)) trail = { qty: toNum(prev), unit: 'Stk.', n: 2, bare: false };
  else if (L - from > 1 && last?.match(QTY_UNIT)) { const m1 = last.match(QTY_UNIT)!; trail = { qty: toNum(m1[1]), unit: unitOf(m1[3]) ?? 'Stk.', n: 1, bare: false }; }
  else if (L - from > 1 && /^\d{1,5}([.,]\d{1,3})?$/.test(last) && !SIZE.test(prev) && !/[.,]$/.test(prev)) trail = { qty: toNum(last), unit: null, n: 1, bare: true };
  // Welche Zahl ist die Menge? Menge × Preis = Betrag entscheidet, sonst die mit Einheit, sonst vorne
  const price = money.length >= 2 ? money[money.length - 2] : null, total = money.length >= 2 ? money[money.length - 1] : null;
  const net = (q: Qty) => q.qty * (price ?? 0) * (1 - (disc ?? 0) / 100);
  const fits = (q: Qty | null) => !!q && price != null && total != null && Math.abs(net(q) - total) <= Math.max(0.051, total * 0.005);
  let use: 'lead' | 'trail' | null = lead ? 'lead' : trail ? 'trail' : null;
  if (lead && trail) {
    if (fits(trail) && !fits(lead)) use = 'trail';
    else if (fits(lead)) use = 'lead';
    else if (!lead.bare) use = 'lead';
    else if (!trail.bare || (sku && t[1] === sku) || isSku(t[1], t[2])) use = 'trail';
  }
  let q: Qty | null = null;
  if (use === 'lead') { q = lead; t.splice(0, lead!.n); }
  else if (use === 'trail') {
    q = trail; t.splice(L - trail!.n, trail!.n);
    if (lead && lead.bare && lead.n === 1) t.shift(); // vorne stand die Positionsnummer
  }
  if (!sku && t.length > 1 && isSku(t[0], t[1])) sku = t.shift()!; // «5 Stk 10234 Köderblock»
  // «400 mi» aus der Texterkennung ist «400 ml»
  const name = t.join(' ').replace(/^[-–:;,.*•]+\s*/, '').replace(/\s*[-–:;,*•]+$/, '').replace(/(\d)\s?mi\b/g, '$1 ml').trim();
  if (name.replace(/[^a-zäöüéè]/gi, '').length < 2) return null;
  // Foto und PDF: ohne Menge und ohne Preis ist es keine Position (Hinweis, Kopf- oder Zusatzzeile)
  if (strict && !q && !money.length) return null;
  const qty = q?.qty ?? 1;
  if (!(qty > 0) || qty > 100000) return null;
  // Mit Rabatt gilt der Nettopreis pro Stück (Betrag ÷ Menge) als Einstandspreis
  const unitPrice = price != null && total != null && disc && qty > 0 ? Math.round((total / qty) * 100) / 100 : price != null ? price : money.length === 1 ? (each || qty === 1 ? money[0] : Math.round((money[0] / qty) * 100) / 100) : null;
  return { raw: s, qty, unit: q?.unit ?? null, sku, name, price: unitPrice != null && unitPrice > 0 && unitPrice < 1e6 ? unitPrice : null };
}

/** Text (aus Foto, PDF oder eingefügt) in Positionen zerlegen */
export function parseText(text: string, strict = false): ImportRow[] {
  return text.split(/\r?\n/).map((l) => parseLine(l, strict)).filter((r): r is ImportRow => !!r);
}

// ---------- Lieferschein oder Rechnung als Ganzes (Foto, PDF) ----------
const DATE = /^\D{0,30}\b\d{1,2}\.\s?\d{1,2}\.\s?\d{2,4}\b\D{0,20}$/; // Zeile, die nur aus einem Datum mit Beschriftung besteht
const HEAD_WORD = /^(pos|position|art|art-?nr|artikel-?nr|artikelnummer|artikel|nr|bezeichnung|artikelbezeichnung|beschreibung|produkt|leistung|menge|anzahl|anz|me|einheit|eh|vpe|geliefert|liefermenge|bestellt|preis|einzelpreis|ep|betrag|total|gesamt|chf|rabatt|mwst|code|ean)$/i;
const HEAD_MAIN = /^(bezeichnung|artikelbezeichnung|beschreibung|produkt|artikel|leistung|menge|anzahl|liefermenge|geliefert)$/i;
const words = (l: string) => l.replace(/[|¦_]+/g, ' ').split(/\s+/).map((w) => w.replace(/^[^\wäöüÄÖÜ]+|[^\wäöüÄÖÜ]+$/g, '').replace(/\./g, '')).filter(Boolean);
/** Kopfzeile der Artikeltabelle: mindestens zwei Spaltennamen, darunter Bezeichnung oder Menge, kaum anderes */
function isHead(l: string) {
  const w = words(l);
  if (!w.length || w.length > 9) return false;
  const h = w.filter((x) => HEAD_WORD.test(x));
  return h.length >= 2 && h.length >= w.length * 0.6 && w.some((x) => HEAD_MAIN.test(x));
}
const TABLE_END = /^(zwischensumme|summe|total|warenwert|nettobetrag|netto|bruttobetrag|versandkosten|versand|porto|fracht|mwst|mehrwertsteuer|rundung|gesamttotal|gesamtbetrag|endbetrag|übertrag|uebertrag|ware\s|erhalten|unterschrift|bemerkung|bitte|besten dank|vielen dank|freundliche|wir danken|zahlbar|zahlungsbedingungen|lieferbedingungen|es gelten|seite \d)|\b(unterschrift|iban|mwst-?nr|uid|agb)\b/i;

export interface DocResult { rows: ImportRow[]; skipped: string[]; table: boolean }
/**
 * Lieferschein, Rechnung oder Bestellung aus Foto oder PDF: nur die Zeilen der Artikeltabelle (unter der Kopfzeile bis zur Summe,
 * auch über mehrere Seiten). Ohne erkennbare Kopfzeile alle Zeilen mit Menge oder Preis. Übergangene Zeilen mit Text kommen in «skipped».
 */
export function parseDoc(text: string): DocResult {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter((l) => /[a-zäöüéè]{2,}/i.test(l));
  const inTable: boolean[] = [], head = new Set<number>();
  let on = false;
  lines.forEach((l, i) => {
    // Kopfzeile, auch auf zwei Zeilen verteilt (schräges Foto: «Menge ME» rutscht über «Pos. Artikel-Nr. Bezeichnung»)
    const two = !head.has(i) && i + 1 < lines.length && words(l).length <= 3 && words(l).every((x) => HEAD_WORD.test(x)) && isHead(l + ' ' + lines[i + 1]);
    if (head.has(i) || isHead(l) || two) { head.add(i); if (two) head.add(i + 1); on = true; inTable.push(false); return; }
    if (on && TABLE_END.test(l)) on = false;
    inTable.push(on);
  });
  const rows: ImportRow[] = [], skipped: string[] = [];
  lines.forEach((l, i) => {
    if (head.has(i)) return;
    const r = !head.size || inTable[i] ? parseLine(l, true) : null;
    if (r) rows.push(r); else skipped.push(l);
  });
  // Kopfzeile gefunden, aber darunter nichts lesbar (z. B. Spalten falsch erkannt): alle Zeilen prüfen
  if (head.size && !rows.length) { const all = lines.map((l) => parseLine(l, true)); return { rows: all.filter((r): r is ImportRow => !!r), skipped: lines.filter((_, i) => !all[i]), table: false }; }
  return { rows, skipped, table: head.size > 0 };
}

// ---------- Tabellen (CSV, Excel) ----------
const H_QTY = /^(menge|anzahl|anz\.?|qty|quantity|bestellmenge|stk\.?|stück|liefermenge)$/i;
const H_SKU = /(art(ikel)?\.?\s*-?\s*nr|artikelnummer|art\.?-?nr|sku|ean|code|nummer)/i;
const H_NAME = /(bezeichnung|artikel|beschreibung|produkt|name|text|description|material)/i;
const H_UNIT = /^(einheit|me|vpe|unit|eh)$/i;
const H_PRICE = /(preis|^ep$|price)/i;
const H_TOTAL = /(gesamt|total|betrag|summe)/i;

/** Tabelle mit Kopfzeile (Menge, Bezeichnung, Artikelnummer, Einheit, Preis). Ohne erkennbare Kopfzeile: Zeile für Zeile wie Text. */
export function parseTable(rows: string[][]): ImportRow[] {
  const cells = rows.map((r) => r.map((c) => String(c ?? '').trim()));
  for (let h = 0; h < Math.min(10, cells.length); h++) {
    const head = cells[h];
    const find = (re: RegExp, not: number[] = []) => head.findIndex((c, i) => !not.includes(i) && re.test(c) && !(re !== H_TOTAL && H_TOTAL.test(c) && !H_PRICE.test(c)));
    const q = find(H_QTY);
    const sk = find(H_SKU);
    const n = find(H_NAME, [sk, q]);
    if (q < 0 || n < 0) continue;
    const u = find(H_UNIT, [q, n, sk]);
    const p = head.findIndex((c, i) => H_PRICE.test(c) && !/gesamt|total/i.test(c) && ![q, n, sk, u].includes(i));
    const out: ImportRow[] = [];
    for (const r of cells.slice(h + 1)) {
      const name = r[n] ?? '';
      if (!/[a-zäöü]{2,}/i.test(name) || SKIP.test(name) && !/[a-zäöü]{4,}\s+[a-zäöü]{4,}/i.test(name)) continue;
      const qty = NUM.test((r[q] ?? '').replace(/['’]/g, '')) ? toNum(r[q]) : NaN;
      if (!(qty > 0)) continue;
      const pr = p >= 0 && r[p] ? toNum(r[p].replace(/[^\d.,'’-]/g, '')) : NaN;
      out.push({ raw: r.filter(Boolean).join(' · '), qty, unit: u >= 0 ? unitOf(r[u]) ?? (r[u] || null) : null, sku: sk >= 0 ? r[sk] || null : null, name, price: Number.isFinite(pr) && pr > 0 ? pr : null });
    }
    return out;
  }
  return parseText(cells.map((r) => r.filter(Boolean).join(' ')).join('\n'));
}

/** CSV mit ; , oder Tabulator, Anführungszeichen erlaubt */
export function parseCsv(text: string): string[][] {
  const t = text.replace(/^﻿/, '');
  const first = t.split(/\r?\n/).slice(0, 5).join('\n');
  const sep = ([';', '\t', ','] as const).map((s) => [s, first.split(s).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) { if (ch === '"' && t[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && t[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

// ---------- Excel (.xlsx): ZIP mit XML, erste Tabelle ----------
async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw');
  const out = new Response(new Blob([data as BlobPart]).stream().pipeThrough(ds));
  return new Uint8Array(await out.arrayBuffer());
}
async function unzip(buf: ArrayBuffer, want: (name: string) => boolean): Promise<Map<string, string>> {
  const b = new Uint8Array(buf), v = new DataView(buf), files = new Map<string, string>();
  let e = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 66000); i--) if (v.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('Diese Excel-Datei lässt sich nicht lesen. Bitte als .xlsx oder CSV speichern.');
  const count = v.getUint16(e + 10, true);
  let p = v.getUint32(e + 16, true);
  const dec = new TextDecoder();
  for (let k = 0; k < count && v.getUint32(p, true) === 0x02014b50; k++) {
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true);
    const nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true), off = v.getUint32(p + 42, true);
    const name = dec.decode(b.subarray(p + 46, p + 46 + nl));
    p += 46 + nl + xl + cl;
    if (!want(name)) continue;
    const start = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true);
    const raw = b.subarray(start, start + size);
    files.set(name, dec.decode(method === 8 ? await inflate(raw) : raw));
  }
  return files;
}
const xmlText = (s: string) => s.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, '&');
const colIndex = (ref: string) => { let n = 0; for (const ch of ref.replace(/\d+/g, '')) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };

/** Erste Tabelle einer .xlsx-Datei als Zeilen mit Text */
export async function readXlsx(buf: ArrayBuffer): Promise<string[][]> {
  const f = await unzip(buf, (n) => n === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  const shared = [...(f.get('xl/sharedStrings.xml') ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => [...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => xmlText(x[1])).join(''));
  const sheet = [...f.keys()].filter((n) => n.startsWith('xl/worksheets/')).sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]))[0];
  if (!sheet) throw new Error('In dieser Excel-Datei ist keine Tabelle.');
  const rows: string[][] = [];
  for (const r of f.get(sheet)!.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row: string[] = [];
    for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1], body = c[2] ?? '';
      const ref = attrs.match(/\br="([A-Z]+)\d+"/)?.[1];
      const type = attrs.match(/\bt="(\w+)"/)?.[1];
      const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      const val = type === 's' ? shared[Number(v)] ?? '' : type === 'inlineStr' ? xmlText(body.match(/<is>([\s\S]*?)<\/is>/)?.[1] ?? '') : v != null ? xmlText(v) : '';
      row[ref ? colIndex(ref) : row.length] = val;
    }
    rows.push(Array.from(row, (x) => x ?? ''));
  }
  return rows.filter((r) => r.some((c) => c.trim()));
}

// ---------- Zuordnung zu Lagerartikeln ----------
/** Vergleichsschlüssel: klein, ohne Akzente, «ae/oe/ue» = «ä/ö/ü», Zahlen von Einheiten getrennt («300g» = «300 g») */
export const key = (s: string | null | undefined) => (s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss')
  .replace(/([aou])e/g, '$1').replace(/(\d)\s?mi\b/g, '$1 ml').replace(/(\d)([a-z])/g, '$1 $2').replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)[.,](\d)/g, '$1_$2').replace(/[^a-z0-9_]+/g, ' ').trim();
const skuKey = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const look = (k: string) => k.replace(/[il|]/g, '1').replace(/o/g, '0').replace(/s/g, '5').replace(/b/g, '8').replace(/z/g, '2').replace(/g/g, '6');
const VARIANTS = [new Set(['klein', 'mittel', 'gross', 'mini', 'maxi', 'xs', 'xl', 'xxl']), new Set(['schwarz', 'weiss', 'rot', 'blau', 'grun', 'gelb', 'braun', 'grau', 'transparent']), new Set(['links', 'rechts'])];
const STOP = new Set(['inkl', 'mit', 'und', 'fur', 'der', 'die', 'das', 'von', 'zu', 'ca', 'neu', 'art', 'nr', 'stk', 'stuck', 'st', 'x', 'je', 'pro', 'a']);
const tokens = (s: string) => key(s).split(' ').filter((t) => t && !STOP.has(t) && (t.length >= 2 || /\d/.test(t)));
function lev(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
const tokSim = (a: string, b: string) => {
  if (a === b) return 1;
  if (/\d/.test(a) || /\d/.test(b)) return 0;
  if (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a))) return 0.85; // «köderbox» = «köderboxen»
  if (a.length >= 5 && b.length >= 5) { const d = lev(a, b); if (d <= 1) return 0.85; if (d === 2 && a.length >= 8) return 0.7; } // Lesefehler im Foto
  return 0;
};
/** Ähnlichkeit zweier Bezeichnungen (0 bis 1). Verschiedene Zahlen (300 g ≠ 500 g) senken die Ähnlichkeit stark. */
export const similarity = (a: string, b: string) => simParts(a, b).score;
function simParts(a: string, b: string): { score: number; dice: number } {
  const A = tokens(a), B = tokens(b);
  if (!A.length || !B.length) return { score: 0, dice: 0 };
  const used = new Set<number>();
  let s = 0;
  for (const x of A) {
    let best = 0, bi = -1;
    B.forEach((y, i) => { if (!used.has(i)) { const v = tokSim(x, y); if (v > best) { best = v; bi = i; } } });
    if (bi >= 0) { used.add(bi); s += best; }
  }
  const dice = (2 * s) / (A.length + B.length);
  const cover = s / B.length; // wie viel vom Lagerartikel in der Zeile vorkommt
  let score = Math.max(dice, cover * 0.9 * Math.min(1, (B.length + 1) / 3));
  const NA = A.filter((t) => /\d/.test(t)), NB = B.filter((t) => /\d/.test(t));
  if (NA.length && NB.length && !NA.some((x) => NB.includes(x))) score *= 0.4;
  // Andere Grösse oder Farbe (klein ≠ mittel ≠ gross) ist ein anderer Artikel
  for (const g of VARIANTS) { const va = A.filter((t) => g.has(t)), vb = B.filter((t) => g.has(t)); if (va.length && vb.length && !va.some((x) => vb.includes(x))) score *= 0.4; }
  return { score: Math.min(1, score), dice };
}

/** Lagerartikel zu einer Zeile: Artikelnummer, gelernte Schreibweise, gleicher Name, dann der ähnlichste Name */
export function matchRow(row: Pick<ImportRow, 'name' | 'sku' | 'raw'>, items: Candidate[], aliases: AliasRef[] = []): Match {
  const none: Match = { item: null, score: 0, how: null, sure: false };
  if (!items.length) return none;
  const sk = skuKey(row.sku);
  if (sk.length >= 3) { const it = items.find((i) => skuKey(i.sku) === sk); if (it) return { item: it, score: 1, how: 'nummer', sure: true }; }
  // Lesefehler der Texterkennung in der Artikelnummer: «15-400» für «IS-400», «B0X-K» für «BOX-K» (eindeutig, aber bitte prüfen)
  if (sk.length >= 4) {
    const near = items.filter((i) => skuKey(i.sku).length >= 4 && look(skuKey(i.sku)) === look(sk));
    if (near.length === 1) return { item: near[0], score: 0.9, how: 'nummer', sure: false };
  }
  const rawTok = new Set(row.raw.split(/\s+/).map(skuKey));
  const bySku = items.find((i) => skuKey(i.sku).length >= 4 && rawTok.has(skuKey(i.sku)));
  if (bySku) return { item: bySku, score: 1, how: 'nummer', sure: true };
  const k = key(row.name);
  const al = aliases.find((a) => a.alias === k && items.some((i) => i.id === a.item_id));
  if (al) return { item: items.find((i) => i.id === al.item_id)!, score: 1, how: 'gelernt', sure: true };
  const same = items.find((i) => key(i.name) === k);
  if (same) return { item: same, score: 1, how: 'name', sure: true };
  const ranked = items.map((i) => ({ i, ...simParts(row.name, i.name) })).sort((a, b) => b.score - a.score);
  const [b1, b2] = ranked;
  if (!b1 || b1.score < 0.5) return none;
  // Sicher nur bei klarem Abstand zum Zweitbesten und ohne viele zusätzliche Wörter (z. B. «Köderbox Deckel» ist nicht «Köderbox»)
  return { item: b1.i, score: Math.round(b1.score * 100) / 100, how: 'name', sure: b1.score >= 0.72 && b1.dice >= 0.7 && (!b2 || b2.score < b1.score - 0.08) };
}

/** Gelernte Schreibweise: Schlüssel der Zeile (so wie er in stock_aliases gespeichert wird) */
export const aliasKey = (name: string) => key(name).slice(0, 200);
