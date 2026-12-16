// Beispieldaten der Module für die Demo-Firma «Muster Schädlingsbekämpfung AG» (c1).
// Alle Firmen, Personen und Adressen sind erfunden.
import { localISO } from './format';
import type { ExpenseClaim, Invoice, LeaveEntry, PaySettings, Payslip, Row, TimeEntry } from './data';
import { buildPayslip, ymAdd } from '../modules/buchhaltung/payroll';
import { totals } from '../modules/buchhaltung/invoice';
import { addDays as addD, addMonths as addM, endOfMonth } from '../modules/vertraege/contract';
import { CATALOG, catalogRow } from '../modules/objektbuch/objektbuch';
import { STANDARD, roomsFromBook, score as qcScore, stdRow } from '../modules/qualitaet/qualitaet';
import type { QcArea, QcRating } from './data';

const svgUrl = (svg: string) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);

/** Eigene Artikel der Demo-Firma (Schädlingsbekämpfung). Andere und neue Firmen starten ohne Artikel (0032). */
export function defaultArticles(company: string): Row[] {
  const a = (key: string, name: string, prefix: string, color: string, shape: string, sort: number): Row =>
    ({ id: `art-${company}-${key}`, company_id: company, created_at: '2026-01-10T09:00:00Z', key, name, prefix, color, shape, sort, active: true });
  return [
    a('kbk', 'Köderbox klein', 'KBK', '#2563EB', 'square', 10), a('kbm', 'Köderbox mittel', 'KBM', '#1d4ed8', 'square', 20),
    a('kbg', 'Köderbox gross', 'KBG', '#12294A', 'square', 30), a('tunnel', 'Tunnelfalle', 'TF', '#0e7490', 'diamond', 40),
    a('trexk', 'T-Rex klein', 'TRK', '#c2410c', 'circle', 50), a('trexg', 'T-Rex gross', 'TRG', '#9a3412', 'circle', 60)
  ];
}

// Beispielfoto einer Falle (gezeichnet, keine echte Aufnahme)
function photoSvg(code: string, date: string, tone: number) {
  const bg = ['#5b6573', '#6d6252', '#4f5d52'][tone % 3];
  return svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600">
<rect width="800" height="600" fill="${bg}"/><rect y="420" width="800" height="180" fill="#3b3f45"/>
<rect x="230" y="250" width="340" height="200" rx="18" fill="#1f2937"/><rect x="230" y="250" width="340" height="40" rx="18" fill="#374151"/>
<rect x="300" y="380" width="70" height="70" fill="#111827"/><rect x="430" y="380" width="70" height="70" fill="#111827"/>
<text x="400" y="340" font-family="Arial" font-size="34" font-weight="700" fill="#e5e7eb" text-anchor="middle">${code}</text>
<text x="30" y="570" font-family="Arial" font-size="24" fill="#f9fafb">Beispielfoto · ${date.split('-').reverse().join('.')}</text>
</svg>`);
}

// Beispielbilder für die gestaltete Offerte (gezeichnet, keine echten Aufnahmen)
function offerSvg(kind: 'dach' | 'storen') {
  const nest = (x: number, y: number, r: number) => `<ellipse cx="${x}" cy="${y}" rx="${r}" ry="${r * 1.25}" fill="#b08d57"/>`
    + Array.from({ length: 6 }, (_, i) => `<path d="M${x - r * 0.95} ${y - r + i * r * 0.42} q${r * 0.95} ${r * 0.18} ${r * 1.9} 0" stroke="#7c5c2e" stroke-width="5" fill="none"/>`).join('')
    + `<circle cx="${x}" cy="${y + r * 0.9}" r="${r * 0.16}" fill="#3b2a14"/>`;
  const body = kind === 'dach'
    ? `<rect width="800" height="600" fill="#cfe3f5"/><path d="M0 0h800v170L0 250z" fill="#7a4b3a"/><path d="M0 250L800 170v24L0 274z" fill="#5c3a2c"/><rect y="274" width="800" height="326" fill="#efe6d6"/>`
      + `<rect x="520" y="330" width="170" height="150" fill="#9fb8cf" stroke="#fff" stroke-width="10"/>${nest(250, 330, 62)}`
    : `<rect width="800" height="600" fill="#e8e2d6"/><rect x="170" y="90" width="460" height="70" fill="#9ca3af"/><rect x="170" y="160" width="460" height="300" fill="#cbd5e1"/>`
      + Array.from({ length: 9 }, (_, i) => `<rect x="170" y="${170 + i * 32}" width="460" height="22" fill="#94a3b8"/>`).join('') + nest(560, 130, 44);
  const label = kind === 'dach' ? 'Wespennest unter dem Dachvorsprung' : 'Hornissennest im Rollladenkasten';
  return svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600">${body}
<rect y="540" width="800" height="60" fill="rgba(18,41,74,.78)"/><text x="24" y="580" font-family="Arial" font-size="26" fill="#fff">${label} · Beispielbild</text></svg>`);
}

// Grundriss Bäckerei (1200 × 800)
function floorPlan() {
  const room = (x: number, y: number, w: number, h: number, name: string, fill = '#fff') =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" stroke="#1f2937" stroke-width="6"/>` +
    `<text x="${x + w / 2}" y="${y + h / 2}" font-family="Arial" font-size="24" fill="#6b7280" text-anchor="middle">${name}</text>`;
  const door = (x: number, y: number, w: number, h: number) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff"/>`;
  return svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800">
<rect width="1200" height="800" fill="#f8fafc"/>
<g stroke="#e5e7eb" stroke-width="1">${Array.from({ length: 24 }, (_, i) => `<line x1="${i * 50}" y1="0" x2="${i * 50}" y2="800"/>`).join('')}${Array.from({ length: 16 }, (_, i) => `<line x1="0" y1="${i * 50}" x2="1200" y2="${i * 50}"/>`).join('')}</g>
${room(60, 60, 620, 420, 'Produktion')}${room(680, 60, 260, 220, 'Mehllager')}${room(940, 60, 200, 220, 'Kühlraum', '#eef6ff')}
${room(680, 280, 460, 200, 'Anlieferung / Rampe')}${room(60, 480, 380, 260, 'Verkauf')}${room(440, 480, 240, 260, 'Büro')}
${room(680, 480, 220, 260, 'Garderobe')}${room(900, 480, 240, 260, 'Abfall / Entsorgung')}
${door(300, 474, 70, 12)}${door(674, 150, 12, 60)}${door(800, 274, 80, 12)}${door(934, 140, 12, 60)}${door(520, 474, 60, 12)}${door(740, 474, 70, 12)}${door(1134, 360, 12, 80)}${door(150, 734, 120, 12)}
<rect x="100" y="110" width="240" height="80" fill="#e5e7eb" stroke="#9ca3af"/><text x="220" y="158" font-family="Arial" font-size="18" fill="#6b7280" text-anchor="middle">Backofen</text>
<rect x="400" y="110" width="220" height="60" fill="#e5e7eb" stroke="#9ca3af"/><text x="510" y="146" font-family="Arial" font-size="18" fill="#6b7280" text-anchor="middle">Teigmaschine</text>
<rect x="120" y="300" width="420" height="70" fill="#e5e7eb" stroke="#9ca3af"/><text x="330" y="342" font-family="Arial" font-size="18" fill="#6b7280" text-anchor="middle">Arbeitstisch</text>
<text x="60" y="790" font-family="Arial" font-size="16" fill="#9ca3af">Bäckerei Frischknecht AG · Erdgeschoss · Massstab 1:100 (Beispiel)</text>
</svg>`);
}

// Luftbild-ähnliche Karte eines Areals (1400 × 900)
function areaMap() {
  const trees = Array.from({ length: 46 }, (_, i) => {
    const x = (i * 197) % 1380 + 10, y = i % 2 ? 40 + ((i * 53) % 120) : 760 + ((i * 37) % 120);
    return `<circle cx="${x}" cy="${y}" r="${16 + (i % 4) * 4}" fill="#4d7c3a" opacity=".85"/>`;
  }).join('');
  const b = (x: number, y: number, w: number, h: number, c = '#b8b2a7') => `<rect x="${x + 8}" y="${y + 8}" width="${w}" height="${h}" fill="#000" opacity=".18"/><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${c}" stroke="#8a8478" stroke-width="2"/>`;
  const park = Array.from({ length: 14 }, (_, i) => `<line x1="${860 + i * 30}" y1="560" x2="${860 + i * 30}" y2="620" stroke="#fff" stroke-width="2"/>`).join('');
  return svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="900" viewBox="0 0 1400 900">
<rect width="1400" height="900" fill="#a9c58f"/>
<path d="M0 230 C300 210 500 260 1400 240 L1400 300 C500 320 300 270 0 290Z" fill="#8f8f8f"/>
<path d="M0 260 C300 240 500 290 1400 270" stroke="#e8e8e8" stroke-width="3" stroke-dasharray="24 18" fill="none"/>
<rect x="160" y="330" width="1100" height="380" fill="#c9c6bf"/>
<path d="M1300 0 C1260 300 1340 600 1290 900" stroke="#6aa6c9" stroke-width="22" fill="none"/>
${b(220, 380, 420, 240, '#c2b8a8')}${b(700, 380, 260, 140)}${b(1010, 380, 200, 140, '#a9a39a')}
<rect x="840" y="550" width="420" height="80" fill="#9e9e9e"/>${park}
${trees}
<text x="430" y="505" font-family="Arial" font-size="26" fill="#3f3a33" text-anchor="middle">Lagerhalle A</text>
<text x="830" y="455" font-family="Arial" font-size="22" fill="#3f3a33" text-anchor="middle">Halle B</text>
<text x="1110" y="455" font-family="Arial" font-size="20" fill="#3f3a33" text-anchor="middle">Büro</text>
<text x="20" y="885" font-family="Arial" font-size="16" fill="#1f2937">Logistikzentrum Nord AG · Areal (Beispielkarte)</text>
</svg>`);
}

/** Beispiel-Kassenzettel einer Tankstelle oder eines Parkhauses */
const receiptSvg = (head: string, lines: [string, string][], total: string, date: string) => {
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const h = 300 + lines.length * 26;
  return svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="360" height="${h}"><rect width="360" height="${h}" fill="#fff"/><rect x="0" y="0" width="360" height="${h}" fill="none" stroke="#e2e8f0" stroke-width="2"/>`
    + `<text x="180" y="46" text-anchor="middle" font-family="Courier New, monospace" font-size="22" font-weight="bold" fill="#111">${esc(head)}</text>`
    + `<text x="180" y="72" text-anchor="middle" font-family="Courier New, monospace" font-size="14" fill="#333">Quittung · ${date.split('-').reverse().join('.')}</text>`
    + `<line x1="20" y1="92" x2="340" y2="92" stroke="#111" stroke-dasharray="4 4"/>`
    + lines.map(([l, r], i) => `<text x="24" y="${124 + i * 26}" font-family="Courier New, monospace" font-size="15" fill="#111">${esc(l)}</text><text x="336" y="${124 + i * 26}" text-anchor="end" font-family="Courier New, monospace" font-size="15" fill="#111">${esc(r)}</text>`).join('')
    + `<line x1="20" y1="${112 + lines.length * 26}" x2="340" y2="${112 + lines.length * 26}" stroke="#111" stroke-dasharray="4 4"/>`
    + `<text x="24" y="${146 + lines.length * 26}" font-family="Courier New, monospace" font-size="18" font-weight="bold" fill="#111">TOTAL CHF</text><text x="336" y="${146 + lines.length * 26}" text-anchor="end" font-family="Courier New, monospace" font-size="18" font-weight="bold" fill="#111">${total}</text>`
    + `<text x="180" y="${h - 40}" text-anchor="middle" font-family="Arial" font-size="13" fill="#64748b">Beispielbeleg · Demo</text></svg>`);
};
const docSvg = (title: string) => svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="380"><rect width="600" height="380" rx="18" fill="#fde8e8"/><rect x="24" y="24" width="552" height="60" rx="8" fill="#e11d48" opacity=".85"/><text x="44" y="64" font-family="Arial" font-size="24" fill="#fff">${title}</text><rect x="44" y="120" width="140" height="180" rx="8" fill="#cbd5e1"/><g fill="#94a3b8">${[130, 170, 210, 250].map((y) => `<rect x="210" y="${y}" width="${300 - y / 3}" height="16" rx="4"/>`).join('')}</g><text x="44" y="350" font-family="Arial" font-size="16" fill="#64748b">Beispieldokument · Demo</text></svg>`);

export function seedModuleData(): { data: Record<string, Row[]>; files: Record<string, string> } {
  const C = 'c1';
  const now = new Date();
  const mon = new Date(now); mon.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  const day = (n: number) => { const d = new Date(mon); d.setDate(mon.getDate() + n); return localISO(d); };
  const today = localISO(now);
  const ts = (d: string, t = '08:00') => new Date(`${d}T${t}:00`).toISOString();
  let n = 0;
  const r = (o: Record<string, unknown>, created = ts(day(-7))): Row => ({ id: 'd' + ++n, company_id: C, created_at: created, ...o });

  const customers = [
    r({ name: 'Bäckerei Frischknecht AG', kind: 'firma', contact: 'Urs Frischknecht', street: 'Marktgasse 12', zip: '8400', city: 'Winterthur', email: 'info@baeckerei-frischknecht.example', phone: '052 555 01 10', notes: 'Monitoring nach HACCP, 12 Kontrollen pro Jahr' }),
    r({ name: 'Hotel Seeblick AG', kind: 'firma', contact: 'Claudia Weber', street: 'Seestrasse 88', zip: '8002', city: 'Zürich', email: 'technik@hotel-seeblick.example', phone: '044 555 02 20', notes: null }),
    r({ name: 'Wohnbaugenossenschaft Lindenhof', kind: 'liegenschaft', contact: 'Peter Graf', street: 'Lindenstrasse 5', zip: '8500', city: 'Frauenfeld', email: 'verwaltung@wbg-lindenhof.example', phone: '052 555 03 30', notes: 'Genossenschaft mit mehreren Liegenschaften' }),
    r({ name: 'Restaurant Sonne GmbH', kind: 'firma', contact: 'Marco Rossi', street: 'Hauptstrasse 3', zip: '8472', city: 'Seuzach', email: 'kueche@sonne-seuzach.example', phone: '052 555 04 40', notes: null }),
    r({ name: 'Schulgemeinde Hegi', kind: 'liegenschaft', contact: 'Hauswart Toni Kälin', street: 'Schulweg 1', zip: '8409', city: 'Winterthur', email: 'hauswart@schule-hegi.example', phone: '052 555 05 50', notes: null }),
    r({ name: 'Logistikzentrum Nord AG', kind: 'firma', contact: 'Sabine Frei', street: 'Industriestrasse 40', zip: '8404', city: 'Winterthur', email: 'facility@lz-nord.example', phone: '052 555 06 60', notes: 'Areal mit Aussenbereich, Kontrollflächen' }),
    r({ name: 'Immobilien Verwaltung Beispiel AG', kind: 'liegenschaft', contact: 'Sandra Keller, Bewirtschaftung', street: 'Bahnhofplatz 2', zip: '8400', city: 'Winterthur', email: 'bewirtschaftung@ivb.example', phone: '052 555 07 70', notes: 'Rechnungen immer an die Verwaltung, Einsatzort = Liegenschaft' }),
    r({ name: 'Erika Beispiel', kind: 'privat', contact: null, street: 'Rosenweg 7', zip: '8405', city: 'Winterthur', email: 'erika.beispiel@mail.example', phone: '079 555 08 80', notes: null })
  ];
  const [cB, cH, cW, cR, cS, cL, cV, cP] = customers.map((c) => c.id);
  const sites = [
    r({ customer_id: cB, name: 'Produktion Marktgasse', street: 'Marktgasse 12', zip: '8400', city: 'Winterthur', contact_name: 'Urs Frischknecht', contact_phone: '079 555 11 10', contact_email: null, notes: 'Eingang Hinterhof, Schlüssel beim Verkauf' }),
    r({ customer_id: cH, name: 'Hauptgebäude', street: 'Seestrasse 88', zip: '8002', city: 'Zürich', contact_name: 'Claudia Weber', contact_phone: '079 555 22 20', contact_email: 'technik@hotel-seeblick.example', notes: null }),
    r({ customer_id: cH, name: 'Personalhaus', street: 'Seestrasse 90', zip: '8002', city: 'Zürich', contact_name: 'Hauswart Kurt Brun', contact_phone: '079 555 22 21', contact_email: null, notes: null }),
    r({ customer_id: cW, name: 'Liegenschaft Lindenstrasse 5–9', street: 'Lindenstrasse 5', zip: '8500', city: 'Frauenfeld', contact_name: 'Peter Graf', contact_phone: '079 555 33 30', contact_email: null, notes: 'Keller und Tiefgarage' }),
    r({ customer_id: cR, name: 'Restaurant Sonne', street: 'Hauptstrasse 3', zip: '8472', city: 'Seuzach', contact_name: 'Marco Rossi', contact_phone: '079 555 44 40', contact_email: null, notes: 'Nur vor 10 Uhr, danach Küchenbetrieb' }),
    r({ customer_id: cS, name: 'Schulhaus Hegi', street: 'Schulweg 1', zip: '8409', city: 'Winterthur', contact_name: 'Toni Kälin', contact_phone: '079 555 55 50', contact_email: null, notes: null }),
    r({ customer_id: cL, name: 'Areal Industriestrasse', street: 'Industriestrasse 40', zip: '8404', city: 'Winterthur', contact_name: 'Sabine Frei', contact_phone: '079 555 66 60', contact_email: 'facility@lz-nord.example', notes: 'Anmeldung beim Empfang Halle B' }),
    r({ customer_id: cW, name: 'Liegenschaft Bachweg 3', street: 'Bachweg 3', zip: '8500', city: 'Frauenfeld', contact_name: 'Hauswart Ivo Lang', contact_phone: '079 555 33 31', contact_email: null, notes: null }),
    r({ customer_id: cV, name: 'MFH Schaffhauserstrasse 120', street: 'Schaffhauserstrasse 120', zip: '8400', city: 'Winterthur', contact_name: 'Hauswart Beat Moser', contact_phone: '079 555 77 71', contact_email: null, notes: 'Schlüssel im Schlüsselsafe, Code bei der Verwaltung' }),
    r({ customer_id: cV, name: 'Überbauung Wiesenpark', street: 'Wiesenstrasse 14', zip: '8406', city: 'Winterthur', contact_name: 'Hauswartung Clean AG', contact_phone: '079 555 77 72', contact_email: null, notes: 'Tiefgarage und Müllraum' }),
    r({ customer_id: cV, name: 'Geschäftshaus Altstadt', street: 'Steinberggasse 9', zip: '8400', city: 'Winterthur', contact_name: 'Frau Huber (Mieterin EG)', contact_phone: '079 555 77 73', contact_email: null, notes: null }),
    r({ customer_id: cP, name: 'Wohnadresse', street: 'Rosenweg 7', zip: '8405', city: 'Winterthur', contact_name: 'Erika Beispiel', contact_phone: '079 555 08 80', contact_email: null, notes: null })
  ];
  const [sB, sH, sP, sW, sR, sS, sL, sW2, sV1, sV2, sV3, sPr] = sites.map((s) => s.id);
  const site = (id: string) => sites.find((s) => s.id === id)!;
  const job = (title: string, cust: string, st: string, who: string, d: number, from: string, to: string, notes: string | null = null, team: string[] = []) => {
    const s = site(st);
    const status = day(d) < today ? 'erledigt' : 'geplant';
    return r({ title, customer_id: cust, site_id: st, contact_name: s.contact_name, contact_email: s.contact_email, contact_phone: s.contact_phone, assignee_id: who, team_ids: team, date: day(d), start_time: from, end_time: to, status, notes, report: status === 'erledigt' ? 'Kontrolle durchgeführt, keine Auffälligkeiten.' : null, billing: cust === cS ? 'ohne' : 'rechnung', done_at: status === 'erledigt' ? ts(day(d), to) : null, created_by: 'e1' });
  };
  const jobs = [
    job('Monitoring-Kontrolle Köderboxen', cB, sB, 'e2', 0, '07:30', '09:00', 'Alle Boxen gemäss Plan kontrollieren'),
    job('Schabenbekämpfung Küche', cR, sR, 'e2', 0, '09:30', '11:00', 'Gelbehandlung, Küche vorher informieren'),
    job('Wespennest Dachrinne', cW, sW, 'e3', 0, '10:00', '11:00'),
    job('Erstinspektion Mäuse', cH, sP, 'e4', 1, '08:00', '10:00'),
    job('Kontrolle Kontrollflächen Areal', cL, sL, 'e5', 1, '13:00', '15:30', 'T-Rex und Tunnelfallen aussen'),
    job('Monitoring Schulhaus', cS, sS, 'e3', 2, '07:00', '08:30', 'Vor Schulbeginn fertig'),
    job('Taubenabwehr Montage', cH, sH, 'e2', 2, '09:00', '12:00', 'Hebebühne reserviert, Montage zu zweit', ['e4']),
    job('Nachkontrolle Schaben', cR, sR, 'e2', 3, '08:00', '09:00'),
    job('Mäusebekämpfung Lagerhalle', cL, sL, 'e4', 3, '10:00', '12:00'),
    job('Monitoring-Kontrolle Köderboxen', cH, sH, 'e5', 4, '08:00', '10:00'),
    job('Offertbesichtigung Keller', cW, sW, 'e1', 4, '14:00', '15:00'),
    job('Monitoring-Kontrolle Köderboxen', cB, sB, 'e2', 7, '07:30', '09:00'),
    job('Ameisen Spielplatz', cS, sS, 'e3', 8, '13:00', '14:30'),
    job('Wespennest Balkon', cP, sPr, 'e3', 1, '16:00', '17:00', 'Balkon 2. OG, Zugang über Treppenhaus'),
    job('Mäuse im Keller', cV, sV1, 'e4', 2, '13:30', '15:00'),
    job('Schaben Müllraum', cV, sV2, 'e5', 3, '07:30', '08:30')
  ];
  // Rapporte der erledigten Einsätze liegen beim Kunden unter «Dokumente»
  const done = jobs.filter((j) => j.status === 'erledigt');
  const rapportFiles: Record<string, string> = {};
  const customer_documents = done.map((j) => {
    const s = site(j.site_id as string), d = String(j.date).split('-').reverse().join('.');
    const path = `${C}/shared/demo-rapport-${j.id}.pdf`;
    rapportFiles[path] = miniPdf(['Muster Schädlingsbekämpfung AG', '', 'ARBEITSRAPPORT', '', `Datum: ${d}, ${String(j.start_time)}–${String(j.end_time)}`,
      `Einsatzort: ${String(s.street)}, ${String(s.zip)} ${String(s.city)}`, `Auftrag: ${String(j.title)}`, '', 'Ausgeführte Arbeiten:', String(j.report), '', '(Beispiel-Rapport der Demo)']);
    return r({ customer_id: j.customer_id, site_id: j.site_id, job_id: j.id, kind: 'rapport', title: `Rapport ${String(s.street)} – ${d}`, file_path: path, file_name: `Rapport-${String(j.date)}.pdf`, created_by: j.assignee_id }, j.done_at as string);
  });

  // Pläne
  const fp = `${C}/shared/demo-grundriss.svg`, mp = `${C}/shared/demo-areal.svg`;
  const plans = [
    r({ customer_id: cB, site_id: sB, name: 'Bäckerei Frischknecht – Erdgeschoss', kind: 'plan', file_path: fp, width: 1200, height: 800 }),
    r({ customer_id: cL, site_id: sL, name: 'Logistikzentrum Nord – Areal', kind: 'karte', file_path: mp, width: 1400, height: 900 })
  ];
  const [pB, pL] = plans.map((p) => p.id);
  const checked = ts(day(0), '08:10');
  const it = (plan: string, article: string, code: string, x: number, y: number, lx: number, ly: number, status: string | null = 'ok', note: string | null = null) =>
    r({ plan_id: plan, article, code, x, y, lx, ly, note, status, checked_at: status ? checked : null });
  const plan_items = [
    it(pB, 'kbk', 'KBK001', 80, 90, 30, 70), it(pB, 'kbk', 'KBK002', 660, 90, -150, 60), it(pB, 'kbk', 'KBK003', 80, 450, 40, -60),
    it(pB, 'kbm', 'KBM001', 700, 90, 50, 90, 'befall', 'Frassspuren, Köder ersetzt'), it(pB, 'kbm', 'KBM002', 920, 250, -60, 60),
    it(pB, 'tunnel', 'TF001', 965, 90, 20, 70), it(pB, 'trexk', 'TRK001', 1120, 300, -170, 40, 'ok'),
    it(pB, 'kbg', 'KBG001', 1120, 720, -170, -40, 'defekt', 'Deckel gebrochen, neue Box mitnehmen'), it(pB, 'trexk', 'TRK002', 420, 720, 40, -50, null),
    it(pL, 'kbg', 'KBG001', 215, 375, -60, -70), it(pL, 'kbg', 'KBG002', 645, 375, 40, -70), it(pL, 'kbg', 'KBG003', 215, 625, -40, 70),
    it(pL, 'kbg', 'KBG004', 645, 625, 40, 70, 'befall', 'Ratte gesichtet'), it(pL, 'trexg', 'TRG001', 960, 380, 40, -80), it(pL, 'tunnel', 'TF001', 1210, 520, -160, 60)
  ];
  // Eigener Artikel der Firma und eine Falle damit
  const plan_articles = [...defaultArticles(C), r({ key: 'ademoinsekt1', name: 'Insektenmonitor', prefix: 'IM', color: '#9333ea', shape: 'triangle', sort: 70, active: true })];
  plan_items.push(it(pB, 'ademoinsekt1', 'IM001', 560, 620, 60, 70, 'ok'));
  // Fotos mit Datum: zwei Kontrollen bei KBM001 (Verlauf), eine bei KBG001
  const kbm = plan_items.find((i) => i.plan_id === pB && i.code === 'KBM001')!, kbg = plan_items.find((i) => i.plan_id === pB && i.code === 'KBG001')!;
  const photoFiles: Record<string, string> = {};
  const photo = (item: Row, d: string, k: number, note: string | null = null) => {
    const path = `${C}/shared/demo-foto-${String(item.code)}-${d}-${k}.svg`;
    photoFiles[path] = photoSvg(String(item.code), d, k);
    return r({ item_id: item.id, plan_id: item.plan_id, file_path: path, taken_on: d, note, created_by: 'e2' }, ts(d, '09:00'));
  };
  const plan_item_photos = [photo(kbm, day(-84), 0), photo(kbm, day(-84), 1), photo(kbm, day(0), 2, 'Frassspuren, Köder ersetzt'), photo(kbg, day(0), 0, 'Deckel gebrochen')];
  const plan_areas = [
    r({ plan_id: pL, name: 'Kontrollfläche Rampe', color: '#2563EB', points: [[830, 540], [1270, 540], [1270, 640], [830, 640]], note: 'Wöchentlich kontrollieren' }),
    r({ plan_id: pL, name: 'Bachufer Ost', color: '#c2410c', points: [[1240, 60], [1340, 60], [1360, 860], [1230, 860], [1250, 450]], note: 'Rattenbau-Verdacht, Köder nur in gesicherten Boxen' })
  ];

  // Zeiterfassung (Marco und Lea)
  const time_entries: Row[] = [];
  for (let d = -7; d < 5; d++) {
    if (d === -2 || d === -1) continue;
    if (day(d) >= today) break;
    for (const who of ['e2', 'e3']) {
      time_entries.push(r({ profile_id: who, date: day(d), start_time: '07:15', end_time: '12:00', break_min: 0, job_id: null, note: null }, ts(day(d), '12:00')));
      time_entries.push(r({ profile_id: who, date: day(d), start_time: '12:45', end_time: who === 'e2' ? '17:10' : '16:30', break_min: 0, job_id: null, note: null }, ts(day(d), '17:00')));
    }
  }
  // Marco ist seit gut zwei Stunden eingestempelt (nur wenn das noch heute war)
  const st = new Date(Date.now() - 135 * 60e3); st.setMinutes(st.getMinutes() - (st.getMinutes() % 5));
  if (localISO(st) === today) {
    const hhmm = `${String(st.getHours()).padStart(2, '0')}:${String(st.getMinutes()).padStart(2, '0')}`;
    time_entries.push(r({ profile_id: 'e2', date: today, start_time: hhmm, end_time: null, break_min: 0, job_id: null, note: null }, st.toISOString()));
  }

  // Lager
  const stock = (name: string, sku: string, unit: string, qty: number, min_qty: number, location: string, price: number | null) => r({ name, sku, unit, qty, min_qty, location, price, notes: null });
  const stock_items = [
    stock('Köderblock 25 ppm, 10 kg', 'KB-25-10', 'Eimer', 6, 4, 'Regal A1', 89),
    stock('Köderbox klein', 'BOX-K', 'Stk.', 48, 30, 'Regal B1', 7.5),
    stock('Köderbox mittel', 'BOX-M', 'Stk.', 22, 20, 'Regal B2', 11.9),
    stock('Köderbox gross', 'BOX-G', 'Stk.', 6, 10, 'Regal B3', 24.5),
    stock('Tunnelfalle', 'TF-01', 'Stk.', 14, 10, 'Regal B4', 18),
    stock('T-Rex Schlagfalle klein', 'TR-K', 'Stk.', 35, 20, 'Regal C1', 4.9),
    stock('T-Rex Schlagfalle gross', 'TR-G', 'Stk.', 8, 12, 'Regal C2', 9.8),
    stock('Schabengel 30 g', 'SG-30', 'Tube', 17, 10, 'Giftschrank', 24),
    stock('Wespenschaum 500 ml', 'WS-500', 'Dose', 3, 12, 'Regal D1', 14.5),
    stock('Nitril-Handschuhe Gr. L', 'HS-L', 'Box', 9, 5, 'Regal E1', 12)
  ];
  const stock_moves = [
    r({ item_id: stock_items[0].id, qty: -1, note: 'Einsatz Bäckerei Frischknecht', job_id: jobs[0].id, profile_id: 'e2' }, ts(day(0), '09:05')),
    r({ item_id: stock_items[8].id, qty: -2, note: 'Wespennest Lindenhof', job_id: null, profile_id: 'e3' }, ts(day(-3), '11:00')),
    r({ item_id: stock_items[1].id, qty: 50, note: 'Lieferung', job_id: null, profile_id: 'e1' }, ts(day(-5), '14:00'))
  ];

  // Fahrzeuge & Maschinen
  const inDays = (k: number) => { const d = new Date(); d.setDate(d.getDate() + k); return localISO(d); };
  const vehicles = [
    r({ plate: 'ZH 555 101', make: 'VW', model: 'Crafter Kastenwagen', driver_id: 'e2', shared_with: ['e4'], mfk_date: inDays(210), service_date: inDays(45), km: 84250, insurance: 'Flottenpolice 2026', notes: null, doc_path: `${C}/shared/demo-fahrzeugausweis.svg` }),
    r({ plate: 'ZH 555 102', make: 'Renault', model: 'Kangoo E-Tech', driver_id: 'e3', mfk_date: inDays(24), service_date: inDays(12), km: 31800, insurance: 'Flottenpolice 2026', notes: 'Ladekabel im Kofferraum', doc_path: null }),
    r({ plate: 'TG 555 103', make: 'Dacia', model: 'Duster 4x4', driver_id: 'e8', shared_with: ['e2'], mfk_date: inDays(-5), service_date: inDays(80), km: 112400, insurance: 'Flottenpolice 2026', notes: 'Pikettfahrzeug', doc_path: null })
  ];
  const machines = [
    r({ name: 'Kaltvernebler', kind: 'ULV-Gerät', serial: 'KV-2291-A', location: 'Werkstatt', assignee_id: null, service_date: inDays(60), interval_months: 12, notes: null, doc_path: null }),
    r({ name: 'Rückensprühgerät 15 l', kind: 'Sprühgerät', serial: 'RS-15-0042', location: 'Fahrzeug ZH 555 101', assignee_id: 'e2', service_date: inDays(9), interval_months: 12, notes: 'Dichtungen prüfen', doc_path: null }),
    r({ name: 'Hebebühne Teleskop', kind: 'Hebebühne', serial: 'HB-T12-77', location: 'Lager', assignee_id: null, service_date: inDays(-12), interval_months: 12, notes: 'Jährliche Prüfung durch Hersteller', doc_path: null }),
    r({ name: 'Wärmebildkamera', kind: 'Messgerät', serial: 'WK-640-19', location: 'Büro', assignee_id: 'e5', service_date: null, interval_months: null, notes: null, doc_path: null }),
    // Anlagen bei Kunden (0045_anlagen.sql): Heizung, Lift, Lüftung, Feuerlöscher
    r({ name: 'Heizung Lindenstrasse 5–9', kind: 'Heizung', serial: 'HV-UG2-88341', location: 'Heizraum UG', assignee_id: null, service_date: inDays(18), interval_months: 12, notes: 'Gas-Brennwertkessel, Schlüssel beim Hauswart', doc_path: null,
      customer_id: cW, site_id: sW, maker: 'Hoval', model: 'UltraGas 2 (250)', built_year: 2016, warranty_until: null }),
    r({ name: 'Personenlift Haus A', kind: 'Lift', serial: 'SL-3300-40117', location: 'Treppenhaus A', assignee_id: null, service_date: inDays(-3), interval_months: 6, notes: 'Notruf auf Zentrale aufgeschaltet', doc_path: null,
      customer_id: cV, site_id: sV1, maker: 'Schindler', model: '3300', built_year: 2019, warranty_until: null }),
    r({ name: 'Lüftung Tiefgarage', kind: 'Lüftung / Klima', serial: 'TV-FR-2210', location: 'Technikraum Tiefgarage', assignee_id: null, service_date: inDays(75), interval_months: 12, notes: 'Filter F7, Ersatz im Lager', doc_path: null,
      customer_id: cV, site_id: sV2, maker: 'Systemair', model: 'Topvex FR', built_year: 2021, warranty_until: inDays(150) }),
    r({ name: 'Feuerlöscher (8 Stück)', kind: 'Brandschutz / Feuerlöscher', serial: null, location: 'Alle Geschosse, je 2 pro Stock', assignee_id: null, service_date: inDays(40), interval_months: 24, notes: null, doc_path: null,
      customer_id: cH, site_id: sH, maker: 'Minimax', model: 'PG 6', built_year: 2020, warranty_until: null })
  ];
  const [v1, v2, v3] = vehicles, [m1, , m3, , aHeat, aLift] = machines;
  // Wartungsauftrag für den fälligen Lift (erledigt = Eintrag im Protokoll der Anlage)
  jobs.push({ ...job('Wartung: Personenlift Haus A', cV, sV1, 'e4', 9, '13:00', '14:00', 'Halbjährliche Wartung, Lift ca. 1 Stunde ausser Betrieb'), machine_id: aLift.id });
  const service_logs = [
    r({ vehicle_id: v1.id, kind: 'service', date: inDays(-320), km: 69800, cost: 680, note: 'Grosser Service, Bremsbeläge vorne' }),
    r({ vehicle_id: v2.id, kind: 'service', date: inDays(-353), km: 18400, cost: 290, note: null }),
    r({ vehicle_id: v2.id, kind: 'reparatur', date: inDays(-40), km: 30950, cost: 140, note: 'Winterreifen montiert' }),
    r({ vehicle_id: v3.id, kind: 'mfk', date: inDays(-735), km: 88100, cost: 75, note: 'Ohne Beanstandung' }),
    r({ machine_id: m1.id, kind: 'pruefung', date: inDays(-305), km: null, cost: 180, note: 'Düsen ersetzt' }),
    r({ machine_id: m3.id, kind: 'pruefung', date: inDays(-377), km: null, cost: 420, note: 'Prüfprotokoll beim Hersteller' }),
    r({ machine_id: aHeat.id, kind: 'service', date: inDays(-347), km: null, cost: 380, note: 'Jahresservice, Abgasmessung in Ordnung' }),
    r({ machine_id: aLift.id, kind: 'service', date: inDays(-186), km: null, cost: 260, note: 'Halbjährliche Wartung' })
  ];

  // Tankbelege und Quittungen (im persönlichen Ordner der Person, wie in 0009_fahrzeug_belege.sql)
  const rp = (who: string, f: string) => `${C}/personal/${who}/demo-${f}.svg`;
  const rcpt = (who: string, v: Row, kind: string, d: string, km: number, amount: number, note: string | null, f: string) =>
    r({ vehicle_id: v.id, plate: v.plate, profile_id: who, kind, date: d, km, amount, note, file_path: rp(who, f), file_name: `${f}.svg` }, ts(d, '17:30'));
  const vehicle_receipts = [
    rcpt('e2', v1, 'tankkarte', inDays(-2), 84250, 112.35, null, 'tank-1'),
    rcpt('e2', v1, 'quittung', inDays(-9), 83990, 6, 'Parkhaus beim Hotel Seeblick', 'park-1'),
    rcpt('e2', v1, 'tankkarte', inDays(-16), 83610, 98.8, null, 'tank-2'),
    rcpt('e3', v2, 'quittung', inDays(-5), 31800, 18.4, 'Schnellladestation Autobahn', 'laden-1'),
    rcpt('e8', v3, 'tanken', inDays(-25), 112400, 140.1, 'Tankkarte vergessen, bar bezahlt', 'tank-3')
  ];
  const receiptFiles: Record<string, string> = {
    [rp('e2', 'tank-1')]: receiptSvg('TANKSTELLE WINTERTHUR', [['Säule 4 Diesel', ''], ['55.62 l x 2.02', '112.35'], ['Tankkarte Flotte', '**** 4711']], '112.35', inDays(-2)),
    [rp('e2', 'park-1')]: receiptSvg('PARKHAUS SEEBLICK', [['Einfahrt 08:12', ''], ['Ausfahrt 10:40', ''], ['Parkgebühr', '6.00']], '6.00', inDays(-9)),
    [rp('e2', 'tank-2')]: receiptSvg('TANKSTELLE OBERWINTERTHUR', [['Säule 2 Diesel', ''], ['48.67 l x 2.03', '98.80'], ['Tankkarte Flotte', '**** 4711']], '98.80', inDays(-16)),
    [rp('e3', 'laden-1')]: receiptSvg('SCHNELLLADEN A1', [['Ladepunkt 3', ''], ['28.3 kWh x 0.65', '18.40']], '18.40', inDays(-5)),
    [rp('e8', 'tank-3')]: receiptSvg('TANKSTELLE FRAUENFELD', [['Säule 1 Benzin 95', ''], ['72.97 l x 1.92', '140.10'], ['Barzahlung', '']], '140.10', inDays(-25))
  };

  // Mitarbeiterbereich
  const dk = `${C}/personal/e2/demo-fuehrerausweis.svg`, ds = `${C}/personal/e2/demo-strafregister.svg`, ds3 = `${C}/personal/e3/demo-strafregister.svg`;
  const documents = [
    r({ profile_id: 'e2', kind: 'fuehrerausweis', file_path: dk, file_name: 'Fuehrerausweis.jpg', valid_until: null, note: 'Kat. B und BE' }),
    r({ profile_id: 'e2', kind: 'strafregister', file_path: ds, file_name: 'Strafregisterauszug.pdf', valid_until: inDays(240), note: null }),
    r({ profile_id: 'e3', kind: 'strafregister', file_path: ds3, file_name: 'Strafregisterauszug.pdf', valid_until: inDays(-20), note: null })
  ];

  // Nachrichten
  const users = ['a1', 'e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', 'e8'];
  const chF = r({ kind: 'firma', name: 'Firmenchat', created_by: null });
  const chA = r({ kind: 'gruppe', name: 'Techniker', created_by: 'a1' });
  const chD = r({ kind: 'direkt', name: null, created_by: 'e1' });
  const channels = [chF, chA, chD];
  const ago = (min: number) => new Date(Date.now() - min * 60e3).toISOString();
  const old = ago(26 * 60);
  const channel_members = [
    ...users.map((u) => r({ channel_id: chF.id, profile_id: u, last_read: old })),
    ...['a1', 'e1', 'e2', 'e3', 'e4', 'e5'].map((u) => r({ channel_id: chA.id, profile_id: u, last_read: old })),
    ...['e1', 'e2'].map((u) => r({ channel_id: chD.id, profile_id: u, last_read: old }))
  ];
  const msg = (ch: string, who: string, body: string, at: string) => r({ channel_id: ch, sender_id: who, body }, at);
  const messages = [
    msg(chF.id, 'a1', 'Guten Morgen zusammen! Ab heute läuft die Einsatzplanung über Trick2. Bitte Status der Aufträge direkt in der App melden.', ago(190)),
    msg(chF.id, 'e7', 'Rechnungen für November sind alle raus.', ago(145)),
    msg(chA.id, 'e1', 'Marco, bitte heute noch 2 grosse Köderboxen für die Bäckerei mitnehmen, KBG001 ist defekt.', ago(180)),
    msg(chA.id, 'e2', 'Alles klar, nehme ich mit 👍', ago(173)),
    msg(chA.id, 'e5', 'Wespenschaum ist fast leer im Lager. Wer bestellt?', ago(155)),
    msg(chD.id, 'e1', 'Kannst du morgen um 8 die Erstinspektion im Hotel übernehmen falls Daniel ausfällt?', ago(35))
  ];

  // Buchhaltung
  const L = (text: string, qty: number, unit: string, price: number) => ({ text, qty, unit, price });
  const invoices = [
    r({ kind: 'rechnung', number: 'R-2026-041', title: 'Schädlingsmonitoring Oktober', customer_id: cH, job_id: null, date: day(-30), due_date: day(0), status: 'bezahlt', lines: [L('Monitoring-Kontrolle Hauptgebäude', 1, 'Pauschal', 380), L('Köderbox mittel inkl. Montage', 4, 'Stk.', 32)], vat_rate: 8.1, notes: null, sent_at: day(-30), paid_at: day(-6), seller_id: 'e1' }),
    r({ kind: 'rechnung', number: 'R-2026-042', title: 'Monitoring HACCP November', customer_id: cB, job_id: null, date: day(-8), due_date: day(22), status: 'versendet', lines: [L('Monitoring-Kontrolle gemäss Plan', 1, 'Pauschal', 290), L('Köderblock Nachfüllung', 1.5, 'kg', 28)], vat_rate: 8.1, notes: null, sent_at: day(-8), seller_id: 'e2' }),
    r({ kind: 'rechnung', number: 'R-2026-038', title: 'Wespenbekämpfung', customer_id: cW, job_id: null, date: day(-45), due_date: day(-15), status: 'versendet', lines: [L('Wespennest entfernen inkl. Anfahrt', 1, 'Pauschal', 220)], vat_rate: 8.1, notes: null, sent_at: day(-45), seller_id: 'e3' }),
    r({ kind: 'offerte', number: 'O-2026-017', title: 'Schädlingsmonitoring Areal 2027', customer_id: cL, job_id: null, date: day(-2), due_date: day(28), status: 'entwurf', lines: [L('Erstinstallation Köderboxen gross', 12, 'Stk.', 58), L('Monitoring-Kontrolle', 12, 'Besuch', 240), L('Dokumentation und Plan', 1, 'Pauschal', 180)], vat_rate: 8.1, notes: 'Gültig 30 Tage' }),
    // Frei gestaltete Offerte (0012_offerte_gestalten.sql): zwei Seiten, Abschnitte mit Bildern und Preisen
    r({ kind: 'offerte', number: 'O-2026-018', title: 'Wespen- und Hornissennester Lindenstrasse 5', customer_id: cW, job_id: null, date: day(-1), due_date: day(29), status: 'entwurf',
      lines: [{ ...L('Wespennest unter dem Dachvorsprung entfernen', 1, 'Pauschal', 290), sec: 'demomassnahmen' }, { ...L('Hornissennest im Rollladenkasten umsiedeln', 1, 'Pauschal', 350), sec: 'demomassnahmen' }, L('Anfahrtspauschale', 1, 'Pauschal', 45)],
      vat_rate: 8.1, notes: 'Arbeiten bei trockenem Wetter, Termin nach Absprache.',
      layout: { pages: [
        { id: 'demoseite1', sections: [
          { id: 'demoausgang', kind: 'text', title: 'Ausgangslage', text: 'Bei der Besichtigung haben wir zwei Nester festgestellt: ein Wespennest unter dem Dachvorsprung auf der Südseite und ein Hornissennest im Rollladenkasten im 1. Stock. Beide liegen nahe an Fenstern und am Hauseingang.', images: [{ path: `${C}/shared/demo-offerte-dach.svg`, w: 800, h: 600 }, { path: `${C}/shared/demo-offerte-storen.svg`, w: 800, h: 600 }], cols: 2 },
          { id: 'demomassnahmen', kind: 'text', title: 'Massnahmen und Preise', text: 'Das Wespennest entfernen wir mit Schutzausrüstung und behandeln die Stelle nach. Hornissen sind geschützt: Wir siedeln das Nest fachgerecht um und verschliessen den Rollladenkasten danach insektendicht.' },
          { id: 'demototal', kind: 'total' }
        ] },
        { id: 'demoseite2', sections: [
          { id: 'demogarantie', kind: 'text', title: 'Hinweise und Garantie', text: 'Bitte halten Sie Fenster in der Nähe der Nester am Einsatztag geschlossen. Kinder und Haustiere sollten sich während der Arbeiten nicht im Garten aufhalten.\n\nFliegen innert 14 Tagen erneut Tiere ein, kommen wir kostenlos nochmals vorbei.' }
        ] }
      ] } })
  ];
  // Vorlagen für Offerten und Rechnungen (0028_vorlagen.sql): MWST und Frist leer = Standard aus den Einstellungen
  const tp = (o: Record<string, unknown>) => r({ title: null, vat_rate: null, due_days: null, notes: null, layout: null, updated_at: ts(day(-7)), ...o });
  const doc_templates = [
    tp({ kind: 'rechnung', name: 'Monitoring monatlich', title: 'Schädlingsmonitoring', created_by: 'e7',
      lines: [L('Monitoring-Kontrolle gemäss Plan', 1, 'Pauschal', 290), L('Köderblock Nachfüllung', 1, 'kg', 28)], notes: 'Leistung gemäss Rapport. Vielen Dank für Ihr Vertrauen.' }),
    tp({ kind: 'rechnung', name: 'Wespennest Pauschal', title: 'Wespenbekämpfung', created_by: 'e1', due_days: 10,
      lines: [L('Wespennest entfernen inkl. Anfahrt', 1, 'Pauschal', 290)] }),
    tp({ kind: 'offerte', name: 'Monitoring Jahresvertrag', title: 'Schädlingsmonitoring Jahresvertrag', created_by: 'e7', due_days: 60,
      lines: [L('Erstinstallation Köderboxen gross', 12, 'Stk.', 58), L('Monitoring-Kontrolle', 12, 'Besuch', 240), L('Dokumentation und Plan', 1, 'Pauschal', 180)], notes: 'Preise gültig für 12 Kontrollen pro Jahr.' }),
    tp({ kind: 'offerte', name: 'Wespen und Hornissen (gestaltet)', title: 'Wespen- und Hornissennester', created_by: 'e1',
      lines: [{ ...L('Wespennest entfernen', 1, 'Pauschal', 290), sec: 'vmassnahmen' }, { ...L('Hornissennest umsiedeln', 1, 'Pauschal', 350), sec: 'vmassnahmen' }, L('Anfahrtspauschale', 1, 'Pauschal', 45)],
      notes: 'Arbeiten bei trockenem Wetter, Termin nach Absprache.',
      layout: { pages: [
        { id: 'vseite1', sections: [
          { id: 'vausgang', kind: 'text', title: 'Ausgangslage', text: 'Bei der Besichtigung haben wir Nester von Wespen und Hornissen festgestellt. Sie liegen nahe an Fenstern und Eingängen.', images: [{ path: `${C}/shared/demo-vorlage-dach.svg`, w: 800, h: 600 }, { path: `${C}/shared/demo-vorlage-storen.svg`, w: 800, h: 600 }], cols: 2 },
          { id: 'vmassnahmen', kind: 'text', title: 'Massnahmen und Preise', text: 'Wespennester entfernen wir mit Schutzausrüstung und behandeln die Stelle nach. Hornissen sind geschützt: Wir siedeln das Nest fachgerecht um.' },
          { id: 'vtotal', kind: 'total' }
        ] },
        { id: 'vseite2', sections: [
          { id: 'vgarantie', kind: 'text', title: 'Hinweise und Garantie', text: 'Bitte halten Sie Fenster in der Nähe der Nester am Einsatztag geschlossen.\n\nFliegen innert 14 Tagen erneut Tiere ein, kommen wir kostenlos nochmals vorbei.' }
        ] }
      ] } })
  ];
  const company_settings = [r({ iban: 'CH93 0076 2011 6238 5295 7', email: 'info@muster-sb.example', phone: '052 555 00 00', vat_no: 'CHE-123.456.789 MWST', website: 'muster-sb.example', invoice_text: 'Vielen Dank für Ihren Auftrag.', central_email: 'zentrale@muster-sb.example', payment_days: 30, weekly_hours: 42, report_invoice: true, hour_cost: 68, hourly_rate: 125, travel_fee: 45, vat_rate: 8.1, bill_mode: 'pauschal',
    km_rate: 0.7, exp_receipt_min: 0, exp_limits: { verpflegung: 30, uebernachtung: 180 }, exp_flats: [{ label: 'Mittagessen auswärts', amount: 20 }, { label: 'Pikett-Nachtessen', amount: 25 }] })];
  // Pauschalen nach dem Einsatz (0010_pauschalen.sql): der Kunde sieht den Namen ohne Klammern; ohne Preis trägt ihn die Technikerin vor Ort ein
  const fr = (name: string, price: number | null, sort: number, label: string | null = null) => r({ name, label, price, sort });
  const flat_rates = [
    fr('Wespennest (klein)', 290, 1), fr('Wespennest (gross)', 350, 2), fr('Hornissennest umsiedeln', 420, 3),
    fr('Ameisen Erstbehandlung (Wohnung)', 180, 4), fr('Bettwanzen Behandlung (nach Besichtigung)', null, 5, 'Bettwanzen Behandlung')
  ];

  // Personalplanung: Sandra Meier leitet Gruppe A, Lea Brunner Gruppe B
  const brk = (start: string, minutes: number) => ({ start, minutes });
  const shift_types = [
    r({ name: 'Frühschicht', code: 'F', start_time: '06:00', end_time: '14:30', color: '#2563EB', breaks: [brk('10:00', 30)] }),
    r({ name: 'Spätschicht', code: 'S', start_time: '13:30', end_time: '22:00', color: '#F59E0B', breaks: [brk('18:00', 30)] }),
    r({ name: 'Nachtschicht', code: 'N', start_time: '22:00', end_time: '06:00', color: '#12294A', breaks: [brk('02:00', 30)] }),
    r({ name: 'Tagdienst', code: 'T', start_time: '07:30', end_time: '17:00', color: '#16A34A', breaks: [brk('09:30', 15), brk('12:00', 45)] })
  ];
  const [tF, tS, tN, tT] = shift_types;
  const shift_groups = [
    r({ name: 'Gruppe A', color: '#2563EB', leader_id: 'e1' }),
    r({ name: 'Gruppe B', color: '#F59E0B', leader_id: 'e3' })
  ];
  const [gA, gB] = shift_groups.map((g) => g.id);
  const shift_group_members = [
    ...['e2', 'e4', 'e5'].map((p) => r({ group_id: gA, profile_id: p })),
    ...['e3', 'e6', 'e7'].map((p) => r({ group_id: gB, profile_id: p }))
  ];
  const sh = (p: string, d: number, t: Row | null, by: string, extra: Record<string, unknown> = {}) =>
    r({ profile_id: p, type_id: t?.id ?? null, date: day(d), start_time: t?.start_time, end_time: t?.end_time, label: null, note: null, breaks: t?.breaks ?? [], created_by: by, ...extra });
  const shifts = [
    // diese Woche (Mo–Fr) und nächste Woche mit Wechsel Früh/Spät
    ...[0, 1, 2, 3, 4].flatMap((d) => [sh('e2', d, tF, 'e1'), sh('e4', d, tF, 'e1'), sh('e5', d, tS, 'e1'), sh('e3', d, tT, 'e3')]),
    ...[7, 8, 9, 10, 11].flatMap((d) => [sh('e2', d, tS, 'e1'), sh('e4', d, tS, 'e1'), sh('e5', d, tF, 'e1'), sh('e3', d, tT, 'e3')]),
    ...[0, 1, 2, 3, 7, 8, 9, 10].map((d) => sh('e6', d, tT, 'e3', { note: d === 0 || d === 7 ? 'Freitag Berufsschule' : null })),
    ...[0, 1, 2, 7, 8, 9].map((d) => sh('e7', d, tT, 'e3')),
    sh('e4', 5, tN, 'e1', { note: 'Wochenend-Pikett Logistikzentrum' }),
    sh('e3', 5, null, 'e3', { start_time: '08:00', end_time: '12:00', label: 'Pikett', breaks: [] })
  ];

  // Tageskarte: heute eine volle Tour für Marco Keller (Frühschicht, Pause 10:00) und Lea Brunner (Tagdienst, Pausen 9:30 und 12:00).
  // Nur Termine, die sich am heutigen Wochentag nicht mit den Aufträgen oben überschneiden. Am Schluss, damit die IDs oben gleich bleiben.
  const ti = (now.getDay() + 6) % 7;
  const tour: [string, string, string, string, string, string, string, string[]?][] = [
    ['Kontrolle Köderboxen Küche', cR, sR, 'e2', '06:30', '07:15', 'Vor dem Küchenbetrieb'],
    ['Monitoring-Kontrolle Köderboxen', cV, sV3, 'e2', '09:00', '09:45', ''],
    ['Mäuse im Keller, Nachkontrolle', cV, sV1, 'e2', '10:45', '11:45', ''],
    ['Rattenbekämpfung Müllraum', cV, sV2, 'e2', '12:15', '13:00', ''],
    ['Kontrollgang Aussenbereich', cL, sL, 'e2', '13:30', '14:15', ''],
    ['Monitoring Schulhaus', cS, sS, 'e3', '08:00', '09:15', ''],
    ['Wespennest Gartenhaus', cP, sPr, 'e3', '09:45', '10:45', ''],
    ['Kontrolle Keller und Tiefgarage', cW, sW2, 'e3', '11:00', '11:45', ''],
    ['Mäusebekämpfung Waschküche', cW, sW, 'e3', '13:00', '14:00', 'Zu zweit: Daniel hilft', ['e4']],
    ['Offertbesichtigung Dachstock', cH, sH, 'e3', '14:45', '15:45', '']
  ];
  const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  for (const [title, cust, st, who, from, to, note, team = []] of tour) {
    const busy = jobs.some((j) => [who, ...team].some((p) => j.assignee_id === p || (j.team_ids as string[]).includes(p)) && j.date === day(ti) && mins(String(j.start_time)) < mins(to) && mins(from) < mins(String(j.end_time)));
    if (!busy) jobs.push(job(title, cust, st, who, ti, from, to, note || null, team));
  }

  // Löhne: Sandra mit Provision 15 % über Fr. 20'000 pro Monat (erst bei Zahlung, monatlich),
  // Marco mit Provision 5 % über Fr. 5'000 (schon bei Rechnung, alle 2 Monate), Daniel und Ana im Stundenlohn.
  // Am Schluss, damit die IDs oben gleich bleiben.
  const cur = today.slice(0, 7), prev = ymAdd(cur, -1), on = (m: string, d: number) => `${m}-${String(d).padStart(2, '0')}`;
  const big = (number: string, title: string, cust: string, seller: string, date: string, status: string, lines: ReturnType<typeof L>[], paid_at: string | null = null) =>
    r({ kind: 'rechnung', number, title, customer_id: cust, job_id: null, date, due_date: null, status, lines, vat_rate: 8.1, notes: null, sent_at: date, paid_at, seller_id: seller }, ts(date));
  invoices.push(
    big('R-2026-030', 'Taubenabwehr Dach und Rampe', cL, 'e1', on(prev, 3), 'bezahlt', [L('Taubenabwehr-Netz inkl. Montage', 320, 'm²', 38), L('Spikes Dachrand', 140, 'm', 18.5)], on(prev, 18)),
    big('R-2026-033', 'Jahresvertrag Monitoring 2027', cH, 'e1', on(prev, 10), 'bezahlt', [L('Monitoring-Kontrolle', 24, 'Besuch', 380)], on(prev, 27)),
    big('R-2026-036', 'Erstinstallation Monitoring Areal', cV, 'e1', on(cur, 1), 'versendet', [L('Köderbox gross inkl. Montage', 140, 'Stk.', 58), L('Dokumentation und Plan', 1, 'Pauschal', 1400)]),
    big('R-2026-034', 'Rattenbekämpfung Areal Nord', cL, 'e2', on(prev, 14), 'versendet', [L('Rattenbekämpfung Aussenbereich', 1, 'Pauschal', 4800), L('Köderbox gross inkl. Montage', 40, 'Stk.', 58)])
  );
  const P = (o: Partial<PaySettings>) => r({ pay_type: 'monat', monthly_salary: 0, hourly_rate: 0, workload: 100, holiday_pct: 0, thirteenth: 'dezember', vacation_days: 25, commission: false, comm_threshold: 0, comm_rate: 0, comm_basis: 'zahlung', comm_interval: 1, comm_start: `${ymAdd(cur, -6)}-01`, comm_gross: false, bvg_amount: 0, qst_pct: 0, ahv_no: null, iban: null, note: null, updated_at: ts(day(-30)), ...o }) as PaySettings;
  const pay_settings = [
    P({ profile_id: 'e1', monthly_salary: 6200, commission: true, comm_threshold: 20000, comm_rate: 15, bvg_amount: 310, ahv_no: '756.1234.5678.97', iban: 'CH93 0076 2011 6238 5295 7'.replace(/ /g, '') }),
    P({ profile_id: 'e2', monthly_salary: 5600, commission: true, comm_threshold: 5000, comm_rate: 5, comm_basis: 'rechnung', comm_interval: 2, comm_start: `${ymAdd(cur, -3)}-01`, bvg_amount: 260 }),
    P({ profile_id: 'e3', monthly_salary: 4480, workload: 80, thirteenth: 'monatlich', bvg_amount: 190 }),
    P({ profile_id: 'e4', pay_type: 'stunde', hourly_rate: 32.5, holiday_pct: 8.33, thirteenth: 'monatlich' }),
    P({ profile_id: 'e5', pay_type: 'stunde', hourly_rate: 30, holiday_pct: 10.64, vacation_days: 25, qst_pct: 8.5, note: 'Quellensteuer Tarif A0' }),
    P({ profile_id: 'e6', monthly_salary: 950, vacation_days: 30, note: 'Lehrvertrag 2. Lehrjahr' }),
    P({ profile_id: 'e7', monthly_salary: 4300, workload: 60, bvg_amount: 150 })
  ];
  const pay_company = [r({ ahv_pct: 5.3, alv_pct: 1.1, alv_max: 148200, nbu_pct: 1.2, ktg_pct: 0.5, slip_text: 'Fragen zur Lohnabrechnung beantwortet Beat Hug, Buchhaltung.', updated_at: ts(day(-30)) })];
  // Stundenlohn: Daniel und Ana erfassen ihre Zeit ab Anfang Vormonat (Mo–Fr, bis gestern)
  for (let d = new Date(`${prev}-01T12:00:00`); localISO(d) < today; d.setDate(d.getDate() + 1)) {
    if (d.getDay() % 6 === 0) continue;
    const iso = localISO(d);
    for (const who of ['e4', 'e5']) {
      time_entries.push(r({ profile_id: who, date: iso, start_time: '07:30', end_time: '12:00', break_min: 0, job_id: null, note: null }, ts(iso, '12:00')));
      time_entries.push(r({ profile_id: who, date: iso, start_time: '12:45', end_time: who === 'e4' ? '16:45' : '16:15', break_min: 0, job_id: null, note: null }, ts(iso, '16:45')));
    }
  }
  const LV = (profile_id: string, kind: LeaveEntry['kind'], date: string, amount: number, note: string | null = null, date_to: string | null = null) =>
    r({ profile_id, kind, date, date_to: kind === 'ferien' ? date_to ?? date : null, amount, note, created_by: 'e7' }, ts(date)) as LeaveEntry;
  const leave_entries = [
    LV('e2', 'ferien', on(prev, 8), 3, 'Herbstferien', on(prev, 10)),
    LV('e2', 'ueberstunden', on(prev, 28), 6.5, 'Pikett-Einsätze Vormonat'),
    LV('e3', 'ferien_korrektur', `${cur.slice(0, 4)}-01-01`, 2, 'Übertrag Vorjahr'),
    LV('e3', 'ferien', on(prev, 20), 2, null, on(prev, 21)),
    LV('e1', 'ueberstunden', on(prev, 28), 4, 'Quartalsabschluss'),
    LV('e1', 'ueberstunden', on(cur, 1), -2, 'Kompensiert')
  ];
  // Spesen (0017_spesen.sql): offen, genehmigt, abgelehnt, ausbezahlt mit dem Lohn des Vormonats oder separat.
  // Eigene IDs, damit die IDs der übrigen Beispieldaten gleich bleiben.
  let sn = 0;
  const sp = (who: string, d: string, category: string, text: string, amount: number, vat_rate: number, o: Record<string, unknown> = {}): Row => {
    const created = ts(d, '18:10');
    return { id: 'sp' + ++sn, company_id: C, profile_id: who, date: d, category, text, amount, vat_rate, km: null, km_rate: null, job_id: null, customer_id: null,
      file_path: null, file_name: null, status: 'offen', reason: null, decided_by: null, decided_at: null, payout: null, payslip_id: null, paid_at: null,
      created_at: created, updated_at: created, ...o };
  };
  const spf = (who: string, f: string) => ({ file_path: `${C}/personal/${who}/demo-${f}.svg`, file_name: `${f}.svg` });
  const ok = (by: string, d: string) => ({ status: 'genehmigt', decided_by: by, decided_at: ts(d, '09:15') });
  // im laufenden Monat (am Monatsanfang alle am 1.), damit sie noch auf keiner Lohnabrechnung stehen
  const cm = (k: number) => { const d = inDays(-k); return d < `${cur}-01` ? `${cur}-01` : d; };
  const expense_claims: Row[] = [
    sp('e2', cm(1), 'verpflegung', 'Mittagessen Baustelle Hotel Seeblick', 38.5, 8.1, { ...spf('e2', 'spesen-essen'), customer_id: cH }),
    sp('e2', cm(2), 'km', 'Winterthur – Frauenfeld und zurück (Lieferwagen in der Garage)', 25.2, 0, { km: 36, km_rate: 0.7 }),
    sp('e2', cm(4), 'parkieren', 'Parkhaus Altstadt Frauenfeld', 8, 8.1, spf('e2', 'spesen-park')),
    sp('e3', cm(6), 'material', 'Arbeitshandschuhe Baumarkt', 24.9, 8.1, { ...spf('e3', 'spesen-handschuhe'), status: 'abgelehnt', reason: 'Handschuhe bitte im Lager beziehen, sie sind vorrätig.', decided_by: 'e1', decided_at: ts(cm(5), '08:40') }),
    sp('e3', cm(3), 'oev', 'Bus Frauenfeld Bahnhof – Lindenhof und zurück', 8.8, 8.1, spf('e3', 'spesen-bus')),
    sp('e2', cm(8), 'pauschale', 'Mittagessen auswärts', 20, 0, ok('e1', cm(7))),
    sp('e3', cm(9), 'km', 'Winterthur – Schaffhausen und zurück', 43.4, 0, { km: 62, km_rate: 0.7, ...ok('a1', cm(8)) }),
    sp('e1', cm(2), 'telefon', 'Guthaben Pikett-Handy', 20, 8.1, spf('e1', 'spesen-handy')),
    // Vormonat: mit dem Lohn ausbezahlt (in der Abrechnung unten) und einmal separat bar ausbezahlt
    sp('e2', on(prev, 12), 'oev', 'Zugbillett Winterthur – Bern (Weiterbildung)', 47.6, 8.1, { ...spf('e2', 'spesen-zug'), ...ok('e1', on(prev, 13)) }),
    sp('e2', on(prev, 18), 'pauschale', 'Mittagessen auswärts', 20, 0, ok('e1', on(prev, 19))),
    sp('e3', on(prev, 5), 'uebernachtung', 'Hotel Kurs Fachbewilligung Bern', 145, 3.8, { ...spf('e3', 'spesen-hotel'), ...ok('a1', on(prev, 6)), status: 'ausbezahlt', payout: 'separat', paid_at: on(prev, 9) })
  ];
  const spesenFiles: Record<string, string> = {
    [spf('e2', 'spesen-essen').file_path]: receiptSvg('RESTAURANT SEEBLICK', [['2 x Tagesmenü', '33.00'], ['2 x Mineral', '5.50'], ['inkl. MWST 8.1 %', '2.89']], '38.50', cm(1)),
    [spf('e2', 'spesen-park').file_path]: receiptSvg('PARKHAUS ALTSTADT', [['Einfahrt 13:05', ''], ['Ausfahrt 16:50', ''], ['Parkgebühr', '8.00']], '8.00', cm(4)),
    [spf('e3', 'spesen-handschuhe').file_path]: receiptSvg('BAUMARKT BEISPIEL', [['Arbeitshandschuhe Gr. 8', '24.90'], ['inkl. MWST 8.1 %', '1.87']], '24.90', cm(6)),
    [spf('e3', 'spesen-bus').file_path]: receiptSvg('STADTBUS FRAUENFELD', [['Einzelbillett 2. Kl.', '4.40'], ['Einzelbillett 2. Kl.', '4.40']], '8.80', cm(3)),
    [spf('e1', 'spesen-handy').file_path]: receiptSvg('KIOSK BAHNHOF', [['Guthaben Prepaid', '20.00'], ['inkl. MWST 8.1 %', '1.50']], '20.00', cm(2)),
    [spf('e2', 'spesen-zug').file_path]: receiptSvg('SBB BILLETT', [['Winterthur – Bern', ''], ['Halbtax, retour 2. Kl.', '47.60']], '47.60', on(prev, 12)),
    [spf('e3', 'spesen-hotel').file_path]: receiptSvg('HOTEL BAHNHOF BERN', [['1 Nacht Einzelzimmer', '135.00'], ['Kurtaxe', '10.00'], ['inkl. MWST 3.8 %', '5.33']], '145.00', on(prev, 5))
  };

  // Vormonat: freigegebene Abrechnungen (im Mitarbeiterbereich sichtbar), mit den genehmigten Spesen des Monats
  const earlier: Payslip[] = [];
  const prevEnd = endOfMonth(`${prev}-01`);
  const payslips = pay_settings.map((s) => {
    const claims = expense_claims.filter((c) => c.profile_id === s.profile_id && c.status === 'genehmigt' && String(c.date) <= prevEnd && String(c.date) >= `${prev}-01`) as unknown as ExpenseClaim[];
    const b = buildPayslip({ month: prev, s, co: pay_company[0] as never, times: time_entries as TimeEntry[], invoices: invoices as Invoice[], earlier, leave: leave_entries, claims });
    const p = r({ profile_id: s.profile_id, month: `${prev}-01`, status: 'freigegeben', ...b, released_at: ts(on(prev, 25), '17:00'), created_by: 'e7', updated_at: ts(on(prev, 25), '17:00') }, ts(on(prev, 25), '16:00')) as Payslip;
    for (const c of claims) Object.assign(c, { payslip_id: p.id, payout: 'lohn', status: 'ausbezahlt', paid_at: on(prev, 25) });
    earlier.push(p);
    return p;
  });

  // Anfragen (0013_anfragen.sql): Formular, Werbekosten und Anfragen der letzten Monate. Am Schluss, damit die IDs oben gleich bleiben.
  const lead_forms = [r({ slug: 'muster', enabled: true, title: 'Wobei dürfen wir helfen?', intro: null, problems: ['Wespen / Hornissen', 'Mäuse / Ratten', 'Schaben', 'Bettwanzen', 'Ameisen', 'Tauben', 'Monitoring-Vertrag'],
    notify_office: true, notify_email: 'info@muster-sb.example', confirm_customer: true, privacy_url: 'https://muster-sb.example/datenschutz', updated_at: ts(day(-30)) }, ts(day(-60)))];
  const mAgo = (k: number) => ymAdd(cur, -k);
  const ad_costs = [
    r({ month: `${mAgo(0)}-01`, source: 'google_ads', amount: 500 }), r({ month: `${mAgo(0)}-01`, source: 'facebook', amount: 120 }),
    r({ month: `${mAgo(1)}-01`, source: 'google_ads', amount: 480 }), r({ month: `${mAgo(1)}-01`, source: 'facebook', amount: 100 }),
    r({ month: `${mAgo(2)}-01`, source: 'google_ads', amount: 450 })
  ];
  // Zeitpunkt im Monat (k Monate zurück), nie in der Zukunft
  const at = (k: number, d: number, t = '09:30') => {
    const m = mAgo(k), max = k === 0 ? now.getDate() : 28;
    return ts(on(m, Math.max(1, Math.min(d, max))), t);
  };
  const plus = (k: number) => { const d = new Date(now); d.setDate(d.getDate() + k); return localISO(d); };
  const minsAgo = (x: number) => new Date(now.getTime() - x * 60000).toISOString();
  const offerOf = (num: string) => invoices.find((i) => i.number === num)!;
  const LD = (o: Record<string, unknown>, created: string) => r({ status: 'neu', sort: -Math.round(Date.parse(created) / 1000), problem: '', description: null, org: null, phone: null, email: null,
    street: null, zip: null, city: null, wish: null, source: 'website', source_detail: null, value: null, customer_id: null, invoice_id: null, job_id: null, follow_up: null, note: null,
    photos: [], lost_reason: null, created_by: null, status_at: created, won_at: o.status === 'gewonnen' ? created : null, ...o }, created);
  const o18 = offerOf('O-2026-018'), o17 = offerOf('O-2026-017');
  const leads = [
    LD({ name: 'Erika Muster', problem: 'Wespen / Hornissen', description: 'Grosses Nest unter dem Dachvorsprung über dem Balkon. Die Kinder spielen dort.', phone: '079 555 12 34', email: 'erika.muster@mail.example',
      street: 'Rosenweg 12', zip: '8405', city: 'Winterthur', wish: 'so bald wie möglich', source: 'google_ads', source_detail: 'Klick auf eine Google-Anzeige · Kampagne «Wespen Winterthur»', value: 290,
      photos: [`${C}/shared/demo-anfrage-wespen.svg`] }, minsAgo(4)),
    LD({ name: 'Marco Rossi', org: 'Restaurant Sonne GmbH', problem: 'Mäuse / Ratten', description: 'Spuren im Lager hinter der Küche.', phone: '052 555 04 40', email: 'kueche@sonne-seuzach.example',
      street: 'Hauptstrasse 3', zip: '8472', city: 'Seuzach', source: 'website', source_detail: 'Formular auf muster-sb.example', customer_id: cR }, minsAgo(65)),
    LD({ name: 'Stefan Korn', org: 'Bäckerei Korn', problem: 'Schaben', description: 'Einzelne Schaben in der Backstube, vor allem nachts.', phone: '052 555 21 21', street: 'Zürcherstrasse 50', zip: '8500', city: 'Frauenfeld',
      wish: 'Montag früh vor 6 Uhr', source: 'google_ads', source_detail: 'Klick auf eine Google-Anzeige', value: 450 }, at(0, now.getDate() - 1, '18:40')),
    LD({ status: 'kontaktiert', name: 'Ruedi Huber', org: 'Garage Huber', problem: 'Mäuse / Ratten', description: 'Ratten im Altreifenlager.', phone: '052 555 31 31', street: 'Landstrasse 8', zip: '8450', city: 'Andelfingen',
      source: 'website', source_detail: 'Formular auf muster-sb.example', value: 600, follow_up: today, note: 'Ruft zurück, sobald er den Chef erreicht hat.' }, at(0, now.getDate() - 2)),
    LD({ status: 'kontaktiert', name: 'Monika Frei', org: 'Schule Rietberg', problem: 'Wespen / Hornissen', description: 'Nest beim Veloständer.', phone: '044 555 41 41', email: 'hauswart@rietberg.example',
      street: 'Rietbergstrasse 2', zip: '8600', city: 'Dübendorf', source: 'facebook', source_detail: 'Facebook-Anzeige · Kampagne «Wespen-Saison»', value: 380 }, at(0, now.getDate() - 3)),
    LD({ status: 'besichtigung', name: 'Thomas Brunner', org: 'Verwaltung Seeblick AG', problem: 'Tauben', description: 'Tauben auf dem Flachdach und an der Fassade, Kot auf den Balkonen.', phone: '044 555 51 51',
      email: 'brunner@seeblick-verwaltung.example', street: 'Seeweg 14', zip: '8610', city: 'Uster', source: 'empfehlung', source_detail: 'Angabe im Formular: Empfehlung', value: 2400,
      note: 'Besichtigung mit Hauswart vereinbaren.' }, at(0, now.getDate() - 4)),
    LD({ status: 'offerte', name: 'Peter Graf', org: 'Wohnbaugenossenschaft Lindenhof', problem: 'Wespen / Hornissen', description: 'Zwei Nester an der Lindenstrasse 5.', phone: '052 555 03 30',
      email: 'verwaltung@wbg-lindenhof.example', street: 'Lindenstrasse 5', zip: '8500', city: 'Frauenfeld', source: 'website', source_detail: 'Formular auf muster-sb.example',
      customer_id: cW, invoice_id: o18.id, value: totals(o18 as unknown as Invoice).total, follow_up: plus(3) }, at(0, now.getDate() - 5)),
    LD({ status: 'offerte', name: 'Sabine Frei', org: 'Logistikzentrum Nord AG', problem: 'Monitoring-Vertrag', description: 'Monitoring für das ganze Areal ab nächstem Jahr.', phone: '052 555 06 60',
      email: 'facility@lz-nord.example', street: 'Industriestrasse 40', zip: '8404', city: 'Winterthur', source: 'google_ads', source_detail: 'Klick auf eine Google-Anzeige · Kampagne «Monitoring Firmen»',
      customer_id: cL, invoice_id: o17.id, value: totals(o17 as unknown as Invoice).total }, at(1, 20)),
    LD({ status: 'offerte', name: 'Anna Meier', org: 'Kita Sonnenschein', problem: 'Ameisen', description: 'Ameisenstrasse im Spielzimmer.', phone: '052 555 61 61', street: 'Sonnenweg 3', zip: '8404', city: 'Winterthur',
      source: 'website', source_detail: 'Formular auf muster-sb.example', value: 680 }, at(0, now.getDate() - 6)),
    LD({ status: 'gewonnen', name: 'Familie Keller', problem: 'Wespen / Hornissen', phone: '079 555 71 71', street: 'Bergstrasse 9', zip: '8472', city: 'Seuzach', source: 'google_ads', source_detail: 'Klick auf eine Google-Anzeige', value: 313.5 }, at(0, 2)),
    LD({ status: 'gewonnen', name: 'Nicole Baumann', org: 'Tankstellenshop Rietli', problem: 'Monitoring-Vertrag', phone: '071 555 81 81', street: 'Rietlistrasse 1', zip: '9500', city: 'Wil', source: 'empfehlung', source_detail: 'Angabe im Formular: Empfehlung', value: 2270.1 }, at(0, 1)),
    LD({ status: 'verloren', name: 'Hans Gerber', problem: 'Mäuse / Ratten', phone: '079 555 91 91', zip: '8400', city: 'Winterthur', source: 'google_ads', source_detail: 'Klick auf eine Google-Anzeige', value: 290, lost_reason: 'Zu teuer' }, at(0, 3)),
    // Vormonat und früher: entschieden
    ...([
      [1, 3, 'google_ads', 'gewonnen', 'Wespen / Hornissen', 'Seuzach', 313.5], [1, 5, 'google_ads', 'gewonnen', 'Mäuse / Ratten', 'Winterthur', 486.45], [1, 8, 'google', 'gewonnen', 'Bettwanzen', 'Winterthur', 1189.1],
      [1, 11, 'facebook', 'verloren', 'Wespen / Hornissen', 'Elgg', 290], [1, 14, 'website', 'gewonnen', 'Schaben', 'Frauenfeld', 702.65], [1, 17, 'google_ads', 'verloren', 'Ameisen', 'Winterthur', 250],
      [1, 22, 'empfehlung', 'gewonnen', 'Tauben', 'Winterthur', 1945.8], [2, 4, 'google_ads', 'gewonnen', 'Mäuse / Ratten', 'Wiesendangen', 540.5], [2, 9, 'website', 'gewonnen', 'Wespen / Hornissen', 'Winterthur', 313.5],
      [2, 15, 'google_ads', 'gewonnen', 'Schaben', 'Winterthur', 648.6], [2, 21, 'telefon', 'verloren', 'Bettwanzen', 'Wil', 900], [3, 6, 'website', 'gewonnen', 'Ameisen', 'Seuzach', 378.35],
      [3, 12, 'empfehlung', 'gewonnen', 'Monitoring-Vertrag', 'Frauenfeld', 2594.4], [3, 24, 'telefon', 'gewonnen', 'Wespen / Hornissen', 'Winterthur', 313.5], [4, 7, 'website', 'gewonnen', 'Mäuse / Ratten', 'Elgg', 432.4],
      [4, 19, 'telefon', 'verloren', 'Tauben', 'Uster', 1800], [5, 10, 'empfehlung', 'gewonnen', 'Schaben', 'Winterthur', 594.55], [5, 25, 'website', 'gewonnen', 'Wespen / Hornissen', 'Winterthur', 313.5]
    ] as [number, number, string, string, string, string, number][]).map(([k, d, source, status, problem, city, value], i) => LD({
      status, name: ['Lukas Weber', 'Sarah Schmid', 'Daniel Fischer', 'Laura Meyer', 'Simon Keller', 'Julia Huber', 'Thomas Wyss', 'Nina Graf', 'Michael Frei',
        'Andrea Müller', 'Patrick Brunner', 'Claudia Steiner', 'Reto Baumann', 'Sandra Moser', 'Martin Zürcher', 'Karin Bachmann', 'Beat Kunz', 'Petra Suter'][i],
      problem, city, source, value, source_detail: source === 'google_ads' ? 'Klick auf eine Google-Anzeige' : null, lost_reason: status === 'verloren' ? 'Anderer Anbieter' : null,
      phone: `079 555 ${String(10 + i).padStart(2, '0')} ${String(20 + i).padStart(2, '0')}`
    }, at(k, d)))
  ];

  // Serviceverträge (0014_vertraege.sql): laufend, Kündigungsfrist bald, gekündigt, beendet. Am Schluss, damit die IDs oben gleich bleiben.
  const y = now.getFullYear(), mFirst = `${today.slice(0, 7)}-01`;
  const qStart = `${y}-${String(Math.floor(now.getMonth() / 3) * 3 + 1).padStart(2, '0')}-01`;
  const hotelEnd = endOfMonth(addM(today, 3));
  const schoolBill = today >= `${y}-08-01` ? `${y + 1}-08-01` : `${y}-08-01`;
  const CT = (o: Record<string, unknown>) => r({ site_id: null, status: 'aktiv', end_date: null, renew_months: 12, notice_months: 3, cancel_date: null, visit_every: 6, visit_unit: 'woche',
    next_visit: null, visit_time: '08:00', visit_minutes: 60, assignee_id: null, bill_every: 'jahr', price: 0, bill_text: null, next_bill: null, notes: null, created_by: 'e1', updated_at: ts(day(-20)), ...o }, ts(day(-20)));
  const contracts = [
    CT({ customer_id: cB, site_id: sB, title: 'Monitoring HACCP', start_date: `${y - 1}-01-01`, end_date: `${y - 1}-12-31`, visit_every: 1, visit_unit: 'monat', next_visit: addM(day(0), 1),
      visit_time: '07:30', visit_minutes: 90, assignee_id: 'e2', bill_every: 'quartal', price: 480, bill_text: 'Schädlingsmonitoring nach HACCP', next_bill: addM(qStart, 3), notes: 'Bericht jeweils an die Qualitätssicherung (Frau Frischknecht).' }),
    CT({ customer_id: cR, site_id: sR, title: 'Schädlingskontrolle Küche', start_date: addM(mFirst, -9), end_date: null, renew_months: 0, notice_months: 3, visit_every: 6, next_visit: day(-3),
      visit_time: '07:00', visit_minutes: 60, assignee_id: 'e2', bill_every: 'monat', price: 95, next_bill: mFirst, notes: 'Nur vor 10 Uhr, danach Küchenbetrieb.' }),
    CT({ customer_id: cH, site_id: sH, title: 'Taubenabwehr Kontrolle', start_date: addM(addD(hotelEnd, 1), -12), end_date: hotelEnd, visit_every: 3, visit_unit: 'monat', next_visit: day(10),
      visit_time: '09:00', visit_minutes: 120, assignee_id: 'e4', bill_every: 'halbjahr', price: 1200, next_bill: addD(hotelEnd, 1) }),
    CT({ customer_id: cL, site_id: sL, title: 'Monitoring Areal', start_date: `${y - 1}-01-01`, end_date: `${y - 1}-12-31`, visit_every: 2, next_visit: day(15),
      visit_time: '13:00', visit_minutes: 150, assignee_id: 'e5', bill_every: 'einsatz', price: 380, bill_text: 'Monitoring-Kontrolle Areal' }),
    CT({ customer_id: cS, site_id: sS, title: 'Monitoring Schulhaus', start_date: `${y - 2}-08-01`, end_date: `${y - 1}-07-31`, visit_every: 2, visit_unit: 'monat', next_visit: day(9),
      visit_time: '07:00', visit_minutes: 90, assignee_id: 'e3', bill_every: 'jahr', price: 1800, next_bill: schoolBill }),
    CT({ customer_id: cW, site_id: sW2, title: 'Mäusekontrolle Keller', status: 'gekuendigt', cancel_date: endOfMonth(addM(today, 1)), start_date: `${y - 1}-01-01`, end_date: `${y - 1}-12-31`,
      visit_every: 3, visit_unit: 'monat', next_visit: day(4), assignee_id: 'e3', bill_every: 'quartal', price: 210, next_bill: addM(qStart, 3), notes: 'Gekündigt per Brief der Verwaltung.' }),
    CT({ customer_id: cV, site_id: sV2, title: 'Schaben-Monitoring Müllraum', start_date: `${y - 2}-03-01`, end_date: addD(`${y - 1}-03-01`, -1), renew_months: 0, visit_every: 8, next_visit: null,
      assignee_id: 'e5', bill_every: 'jahr', price: 650, next_bill: `${y - 1}-03-01` })
  ];
  const [vB, , , vL] = contracts.map((c) => c.id);
  // Erledigte Einsätze aus Verträgen: einer schon verrechnet (Abo), einer wartet auf die Rechnung pro Einsatz
  const cjob = (title: string, cust: string, st: string, who: string, d: number, from: string, to: string, contract: string) => {
    const s0 = site(st);
    return r({ title, customer_id: cust, site_id: st, contact_name: s0.contact_name, contact_email: s0.contact_email, contact_phone: s0.contact_phone, assignee_id: who, team_ids: [],
      date: day(d), start_time: from, end_time: to, status: 'erledigt', notes: null, report: 'Kontrolle gemäss Vertrag durchgeführt, keine Auffälligkeiten.', billing: 'ohne', bill_mode: null,
      done_at: ts(day(d), to), created_by: 'e1', contract_id: contract }, ts(day(d - 7)));
  };
  jobs.push(cjob('Monitoring HACCP', cB, sB, 'e2', -28, '07:30', '09:00', vB), cjob('Monitoring Areal', cL, sL, 'e5', -12, '13:00', '15:30', vL));

  // Cockpit (0015_cockpit.sql): Verlauf der letzten zwei Jahre für Umsatz, Kosten und Vorjahresvergleich.
  // Sammelrechnungen ohne Verkäufer (keine Provision), Nummern nur aus Lücken der Nummernfolge, damit die nächste Nummer gleich bleibt.
  // Am Schluss, damit die IDs oben gleich bleiben.
  const MON = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
  const SEASON = [0.8, 0.78, 0.9, 1.0, 1.1, 1.25, 1.32, 1.3, 1.12, 1.0, 0.92, 0.85];
  const FREE = [...Array.from({ length: 29 }, (_, i) => i + 1), 31, 32, 35, 37, 39, 40];
  const usedNo = new Map<string, number>();
  const numberIn = (y: string) => {
    const i = usedNo.get(y) ?? 0; usedNo.set(y, i + 1);
    return `R-${y}-${String(i < FREE.length ? FREE[i] : 100 + i).padStart(3, '0')}`;
  };
  const dayIn = (m: string, d: number) => on(m, Math.min(d, 28));
  const paidAfter = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + n); return localISO(d); };
  const hist = (title: string, cust: string, date: string, lines: ReturnType<typeof L>[], job_id: string | null = null, pay = 18) =>
    r({ kind: 'rechnung', number: numberIn(date.slice(0, 4)), title, customer_id: cust, job_id, date, due_date: paidAfter(date, 30), status: 'bezahlt', lines, vat_rate: 8.1, notes: null,
      sent_at: date, paid_at: paidAfter(date, pay), seller_id: null }, ts(date));
  const monitorCust = [cH, cB, cL, cV, cW, cR, cS];
  const jobCust: [string, string][] = [[cL, sL], [cW, sW], [cR, sR], [cV, sV1], [cH, sH], [cP, sPr]];
  for (let k = 23; k >= 1; k--) {
    const m = mAgo(k), mi = Number(m.slice(5, 7)) - 1, y = m.slice(0, 4);
    const target = 58000 * SEASON[mi] * (k >= 12 ? 0.92 : 1) * (1 + (((k * 37) % 9) - 4) / 100);
    if (k === 1) {
      // Vormonat: eine Sammelrechnung zusätzlich zu den Rechnungen oben
      invoices.push(hist(`Sammelrechnung Monitoring ${MON[mi]} ${y}`, cV, dayIn(m, 5), [L('Monitoring-Kontrolle gemäss Vertrag', 80, 'Einsatz', 240), L('Köderblock Nachfüllung', 60, 'kg', 28)]));
      continue;
    }
    const visits = Math.round((target * 0.48) / 240);
    invoices.push(hist(`Sammelrechnung Monitoring ${MON[mi]} ${y}`, monitorCust[k % monitorCust.length], dayIn(m, 5), [L('Monitoring-Kontrolle gemäss Vertrag', visits, 'Einsatz', 240)], null, 12 + (k % 9)));
    const rest = target - visits * 240;
    const wasps = mi >= 4 && mi <= 8 ? Math.round((rest * 0.3) / 290) : Math.round((rest * 0.06) / 290);
    const hours = Math.round((rest * 0.32) / 125), trips = Math.round(hours / 2.5);
    const boxes = Math.max(0, Math.round((rest - wasps * 290 - hours * 125 - trips * 45) * 0.7 / 58));
    const bait = Math.max(0, Math.round((rest - wasps * 290 - hours * 125 - trips * 45 - boxes * 58) / 28));
    invoices.push(hist(`Sammelrechnung Einsätze ${MON[mi]} ${y}`, monitorCust[(k + 3) % monitorCust.length], dayIn(m, 26), [
      L('Arbeitszeit Techniker', hours, 'Std', 125), L('Anfahrtspauschale', trips, 'Pauschal', 45), L('Wespennest (klein)', wasps, 'Pauschal', 290),
      L('Köderbox gross inkl. Montage', boxes, 'Stk.', 58), L('Köderblock Nachfüllung', bait, 'kg', 28)
    ].filter((l) => l.qty > 0), null, 10 + (k % 13)));
  }
  // Verrechnete Einzelaufträge der letzten drei Monate (für «Gewinn pro Auftrag» und die Auslastung)
  const hjob = (title: string, cust: string, st: string, who: string, date: string, from: string, to: string, team: string[] = []) => {
    const s0 = site(st);
    return r({ title, customer_id: cust, site_id: st, contact_name: s0.contact_name, contact_email: s0.contact_email, contact_phone: s0.contact_phone, assignee_id: who, team_ids: team,
      date, start_time: from, end_time: to, status: 'erledigt', notes: null, report: 'Arbeiten gemäss Auftrag ausgeführt.', billing: 'rechnung', bill_mode: null,
      done_at: ts(date, to), created_by: 'e1', contract_id: null }, ts(paidAfter(date, -5)));
  };
  const single: [string, number, string, string, string, string[], ReturnType<typeof L>[]][] = [
    ['Rattenbekämpfung Lagerhalle', 3, 'e4', '07:30', '12:00', ['e5'], [L('Arbeitszeit Techniker', 9, 'Std', 125), L('Anfahrtspauschale', 1, 'Pauschal', 45), L('Köderbox gross inkl. Montage', 18, 'Stk.', 58)]],
    ['Wespennest Estrich', 3, 'e3', '13:00', '14:00', [], [L('Wespennest (gross)', 1, 'Pauschal', 350), L('Anfahrtspauschale', 1, 'Pauschal', 45)]],
    ['Schabenbekämpfung Personalküche', 2, 'e2', '06:30', '09:30', [], [L('Arbeitszeit Techniker', 3, 'Std', 125), L('Anfahrtspauschale', 1, 'Pauschal', 45), L('Schaben-Gel und Fallen', 1, 'Pauschal', 180)]],
    ['Taubenabwehr Innenhof', 2, 'e2', '08:00', '16:30', ['e4'], [L('Arbeitszeit Techniker', 15, 'Std', 125), L('Taubenabwehr-Netz inkl. Montage', 24, 'm²', 38)]],
    ['Bettwanzen Behandlung Zimmer 12', 1, 'e5', '09:00', '12:30', [], [L('Bettwanzen Behandlung', 1, 'Pauschal', 980), L('Anfahrtspauschale', 1, 'Pauschal', 45)]],
    ['Mäusebekämpfung Keller', 1, 'e3', '13:30', '17:30', [], [L('Arbeitszeit Techniker', 4, 'Std', 125), L('Köderbox klein inkl. Montage', 6, 'Stk.', 32)]]
  ];
  single.forEach(([title, k, who, from, to, team, lines], i) => {
    const [cust, st] = jobCust[i % jobCust.length], date = dayIn(mAgo(k), 6 + i * 3);
    const j = hjob(title, cust, st, who, date, from, to, team);
    jobs.push(j);
    invoices.push(hist(title, cust, paidAfter(date, 1), lines, String(j.id), 14));
  });
  // Ausgaben (Belege ohne Lohn): Miete, Telefon, Büro, Fahrzeuge, Material, Versicherung, Treuhand, Gebühren
  const EX = (date: string, category: string, supplier: string, text: string, amount: number, vat_rate: number) =>
    r({ date, category, supplier, text, amount, vat_rate, file_path: null, file_name: null, created_by: 'e7' }, ts(date, '17:00'));
  const expenses: Row[] = [];
  for (let k = 23; k >= 0; k--) {
    const m = mAgo(k), mi = Number(m.slice(5, 7)) - 1, last = k === 0 ? now.getDate() : 28;
    const add = (d: number, ...a: [string, string, string, number, number]) => { if (d <= last) expenses.push(EX(on(m, d), ...a)); };
    const w = 1 + (((k * 53) % 11) - 5) / 50;
    add(1, 'miete', 'Immobilien Tössfeld AG', 'Miete Büro und Lager', 3200, 0);
    add(1, 'fahrzeug', 'Leasing Beispiel AG', 'Leasing 3 Lieferwagen', 1485, 8.1);
    add(3, 'gebuehren', 'Bank Beispiel', 'Kontoführung und Zahlungsverkehr', 42, 0);
    add(5, 'telefon', 'Kommunikation Nord AG', 'Telefon und Internet', Math.round(296 * w * 20) / 20, 8.1);
    add(12, 'material', 'Schädlingsbedarf Grosshandel AG', 'Köder, Gel und Insektizide', Math.round(2350 * SEASON[mi] * w * 20) / 20, 8.1);
    add(18, 'fahrzeug', 'Tankkarte Muster', 'Treibstoff Tankkarte', Math.round(980 * SEASON[mi] * w * 20) / 20, 8.1);
    if (k % 2 === 0) add(20, 'buero', 'Papeterie Zentrum GmbH', 'Büromaterial und Druckerpatronen', Math.round(240 * w * 20) / 20, 8.1);
    if (mi === 0) add(10, 'versicherung', 'Versicherung Beispiel AG', 'Betriebs- und Haftpflichtversicherung', 4860, 0);
    if (mi % 3 === 0) add(15, 'beratung', 'Treuhand Muster GmbH', 'Treuhand Quartalsabschluss', 1650, 8.1);
    if (mi % 4 === 1) add(22, 'unterhalt', 'Reinigung Blitz GmbH', 'Reinigung Lager und Fahrzeuge', 380, 8.1);
    if (mi === 2 || mi === 9) add(24, 'weiterbildung', 'Kurszentrum Schädlingsbekämpfung', 'Weiterbildung Fachbewilligung', 950, 0);
    if (mi === 3) add(8, 'werbung', 'Druckerei Beispiel AG', 'Flyer und Fahrzeugbeschriftung', 1240, 8.1);
  }
  // Werbekosten früherer Monate (die letzten drei Monate stehen oben bei den Anfragen)
  for (let k = 23; k >= 3; k--) {
    ad_costs.push(r({ month: `${mAgo(k)}-01`, source: 'google_ads', amount: 380 + ((k * 41) % 180) }));
    if (k % 3 !== 0) ad_costs.push(r({ month: `${mAgo(k)}-01`, source: 'facebook', amount: 60 + ((k * 17) % 70) }));
  }

  // Biozid-Nachweis (0027_biozid.sql): Mittel mit Sicherheitsdatenblatt, Einsätze und Fachbewilligungen (Beispielnummern, frei erfunden)
  const sds = (name: string) => `${C}/shared/demo-sdb-${name}.pdf`;
  const bio = (name: string, approval_no: string | null, active_substance: string, product_type: string, unit: string, stock_item_id: string | null, sdsKey: string | null, active = true) =>
    r({ name, approval_no, active_substance, product_type, unit, stock_item_id, sds_path: sdsKey && sds(sdsKey), sds_name: sdsKey && `Sicherheitsdatenblatt ${name}.pdf`, sds_date: sdsKey && `${today.slice(0, 4)}-01-15`, notes: null, active }, ts(day(-90)));
  const biocides = [
    bio('Köderblock Difenacoum 25 ppm', 'CHZB9001', 'Difenacoum 0.0025 %', 'PT14 Rodentizide', 'g', null, 'koederblock'),
    bio('Schabengel Imidacloprid', 'CHZB9002', 'Imidacloprid 2.15 %', 'PT18 Insektizide, Akarizide', 'g', null, 'schabengel'),
    bio('Wespenschaum 500 ml', 'CHZN9003', 'Permethrin 0.25 %', 'PT18 Insektizide, Akarizide', 'Dose', stock_items[8].id, 'wespenschaum'),
    bio('Pyrethrum-Spray', 'CHZB9004', 'Pyrethrine 0.2 %', 'PT18 Insektizide, Akarizide', 'ml', null, null, false)
  ];
  const PEOPLE: Record<string, string> = { e1: 'Sandra Meier', e2: 'Marco Keller', e3: 'Lea Brunner', e4: 'Daniel Steiner', e5: 'Ana Gashi' };
  const placeOf = (cid: string, sid: string | null) => {
    const c = customers.find((x) => x.id === cid)!, st = sid ? site(sid) : null;
    const sn = st ? [st.name !== st.street ? st.name : null, st.street, `${String(st.zip)} ${String(st.city)}`].filter(Boolean).join(', ') : '';
    return [c.name, sn || null].filter(Boolean).join(', ');
  };
  const use = (d: number, b: Row, q: number, cid: string, sid: string | null, who: string, location: string, pest: string, method: string, o: Record<string, unknown> = {}) =>
    r({ date: day(d), biocide_id: b.id, product: b.name, approval_no: b.approval_no, active_substance: b.active_substance, qty: q, unit: b.unit, job_id: null, customer_id: cid, site_id: sid,
      place: placeOf(cid, sid), location, pest, method, profile_id: who, applicator: PEOPLE[who], note: null, stock_move_id: null, created_by: who, ...o }, ts(day(d), '16:00'));
  const [bK, bS, bW] = biocides;
  const biocide_uses = [
    use(0, bK, 150, cB, sB, 'e2', 'Lager hinten, Köderstationen K1–K6', 'Hausmaus', 'Köderstation', { job_id: jobs[0].id, note: 'Fressspuren bei K3, Köder ersetzt' }),
    use(-3, bW, 2, cW, sW, 'e3', 'Dachrand Ostseite', 'Wespen', 'Schaum', { stock_move_id: stock_moves[1].id }),
    use(-10, bS, 12, cH, sH, 'e2', 'Gastroküche, unter den Geräten', 'Deutsche Schabe', 'Gelköder'),
    use(-17, bS, 8, cR, sR, 'e5', 'Küche und Kühlraum', 'Deutsche Schabe', 'Gelköder', { created_by: 'e1' }),
    use(-24, bK, 400, cL, sL, 'e2', 'Aussenbereich, Köderstationen A1–A10', 'Wanderratte', 'Köderstation'),
    use(-31, bK, 120, cB, sB, 'e2', 'Lager hinten, Köderstationen K1–K6', 'Hausmaus', 'Köderstation'),
    use(-38, bK, 80, cS, sS, 'e3', 'Keller, Heizungsraum', 'Hausmaus', 'Köderbox'),
    use(-45, bS, 6, cH, sP, 'e4', 'Personalküche', 'Deutsche Schabe', 'Gelköder', { created_by: 'e1', note: 'Nachkontrolle in 3 Wochen' })
  ];
  const qual = (profile_id: string, kind: string, title: string, number: string | null, issued_on: string | null, valid_until: string | null) =>
    r({ profile_id, kind, title, number, issued_on, valid_until, file_path: null, file_name: null, note: null }, ts(day(-60)));
  const plusDaysISO = (k: number) => { const d = new Date(now); d.setDate(d.getDate() + k); return localISO(d); };
  const qualifications = [
    qual('e2', 'fachbewilligung', 'Fachbewilligung Schädlingsbekämpfung', 'SB-2019-0412', '2019-05-14', null),
    qual('e2', 'schulung', 'Weiterbildung Rodentizide', null, plusDaysISO(-1055), plusDaysISO(40)),
    qual('e3', 'fachbewilligung', 'Fachbewilligung Schädlingsbekämpfung', 'SB-2021-0877', '2021-09-30', null),
    qual('e3', 'schulung', 'Erste Hilfe', null, plusDaysISO(-750), plusDaysISO(-20)),
    qual('e5', 'fachbewilligung', 'Fachbewilligung Schädlingsbekämpfung', 'SB-2022-0153', '2022-03-01', null),
    qual('e1', 'ausweis', 'Staplerausweis', 'ST-55871', '2023-04-20', plusDaysISO(400))
  ];


  // Kontrollrundgänge (0036_rundgaenge.sql): Kontrollpunkte mit Code, zwei Rundgänge und Protokolle (Beispiele, frei erfunden)
  const cp = (customer_id: string, name: string, place: string, task: string, code: string) => ({ row: r({ customer_id, name, place, task, active: true, created_by: 'a1' }, ts(day(-40))), code });
  const cpL = [
    cp(cL, 'Tor 1 Einfahrt', 'Pförtnerhaus, Aussenseite', 'Tor geschlossen, Schranke unten', 'LZNTRA2345'),
    cp(cL, 'Laderampe 3', 'Rampe Ost, Pfeiler rechts', 'Rolltor zu, keine Ware draussen', 'LZNRMP3456'),
    cp(cL, 'Halle B', 'Rolltor innen, links', 'Rolltor verriegelt, Licht aus', 'LZNHBL4567'),
    cp(cL, 'Technikraum', 'Untergeschoss, Türe links', 'Türe verschlossen, keine Störungsmeldung', 'LZNTEC5678'),
    cp(cL, 'Notausgang West', 'Fluchttüre Halle A', 'Fluchtweg frei, Türe zu', 'LZNWST6789'),
    cp(cL, 'Abfallplatz Nord', 'Container, Zaun innen', 'Container zu, keine Fremdablagerung', 'LZNCNT7892')
  ];
  const cpH = [
    cp(cH, 'Küche Kühlraum', 'Hauptgebäude, UG', 'Türe zu, Temperaturanzeige unter 5 Grad', 'HTLKCH2345'),
    cp(cH, 'Lager Keller', 'Hauptgebäude, UG, Gang hinten', 'Türe verschlossen, Fallen kontrollieren', 'HTLKLR3456'),
    cp(cH, 'Dachterrasse', 'Hauptgebäude, 6. OG', 'Türe zu, Sonnenschirme eingezogen', 'HTLDCH4567')
  ];
  const checkpoints = [...cpL, ...cpH].map((x) => x.row);
  const checkpoint_codes = [...cpL, ...cpH].map((x) => ({ id: x.row.id, checkpoint_id: x.row.id, company_id: C, code: x.code, created_at: x.row.created_at }));
  const routeL = r({ customer_id: cL, name: 'Nachtrunde Logistikzentrum', notes: 'Schlüssel im Schlüsseltresor beim Pförtner, Code bei der Disposition.', points: cpL.map((x) => x.row.id), in_order: true, minutes: 30, active: true, created_by: 'a1' }, ts(day(-40)));
  const routeH = r({ customer_id: cH, name: 'Kontrollgang Hotel Seeblick', notes: '', points: cpH.map((x) => x.row.id), in_order: false, minutes: 20, active: true, created_by: 'a1' }, ts(day(-40)));
  const patrol_routes = [routeL, routeH];
  const dAgo = (k: number) => { const d = new Date(now); d.setDate(d.getDate() - k); return localISO(d); };
  const addMin = (iso: string, min: number) => new Date(Date.parse(iso) + min * 60000).toISOString();
  const planOf = (l: typeof cpL) => l.map((x) => ({ id: x.row.id, name: x.row.name, place: x.row.place, task: x.row.task }));
  const patrol_runs: Row[] = [], patrol_scans: Row[] = [];
  /** Rundgang mit Scans: [Minuten nach Start, Punkt, Art, Ergebnis, Bemerkung, Grund, Foto] */
  const run = (route: Row, l: typeof cpL, who: string, start: string, end: number | null, status: string, note: string,
    scans: [number, number, string, ('ok' | 'mangel')?, string?, string?, string?][]) => {
    const x = r({ route_id: route.id, route_name: route.name, customer_id: route.customer_id, customer_name: customers.find((c) => c.id === route.customer_id)!.name,
      profile_id: who, person_name: who === 'a1' ? 'Reto Meier' : PEOPLE[who], plan: planOf(l), in_order: route.in_order, minutes: route.minutes,
      started_at: start, finished_at: end === null ? null : addMin(start, end), status, note, closed_by: end === null ? null : who }, start);
    patrol_runs.push(x);
    for (const [m, i, method, result = 'ok', n = '', reason = '', photo] of scans) {
      patrol_scans.push(r({ run_id: x.id, checkpoint_id: l[i].row.id, cp_name: l[i].row.name, cp_place: l[i].row.place, scanned_at: addMin(start, m), method, reason,
        result, note: n, photo_path: photo ?? null }, addMin(start, m)));
    }
  };
  const rolltor = `${C}/shared/demo-rundgang-rolltor.svg`;
  run(routeL, cpL, 'e2', ts(dAgo(1), '22:05'), 34, 'abgeschlossen', '', [[0, 0, 'qr'], [6, 1, 'qr'], [11, 2, 'qr', 'mangel', 'Rolltor Halle B war nicht verriegelt. Verriegelt und Disposition informiert.', '', rolltor],
    [18, 3, 'manuell', 'ok', '', 'Etikett beschädigt, Türe von Hand geprüft'], [25, 4, 'qr'], [33, 5, 'qr']]);
  run(routeL, cpL, 'e2', ts(dAgo(2), '22:10'), 27, 'abgeschlossen', '', [[0, 0, 'qr'], [5, 1, 'qr'], [10, 2, 'qr'], [15, 3, 'qr'], [21, 4, 'code'], [26, 5, 'qr']]);
  run(routeH, cpH, 'e1', ts(dAgo(4), '06:40'), 16, 'abgeschlossen', 'Alles in Ordnung.', [[0, 1, 'qr'], [7, 0, 'qr'], [15, 2, 'qr', 'ok', 'Ein Sonnenschirm war offen, eingezogen.']]);
  run(routeL, cpL, 'a1', ts(dAgo(6), '23:00'), 9, 'abgebrochen', 'Alarm bei einem anderen Kunden, Rundgang abgebrochen.', [[0, 0, 'qr'], [8, 1, 'qr']]);
  run(routeL, cpL, 'e2', ts(dAgo(9), '22:00'), 29, 'abgeschlossen', '', [[0, 0, 'qr'], [5, 1, 'qr'], [11, 2, 'qr'], [16, 3, 'qr'], [22, 4, 'qr'], [28, 5, 'qr']]);
  // läuft gerade (Sandra Meier, seit 12 Minuten, 2 von 3 Punkten)
  run(routeH, cpH, 'e1', new Date(now.getTime() - 12 * 60000).toISOString(), null, 'laeuft', '', [[1, 0, 'qr'], [8, 1, 'qr']]);

  // Mängelmeldungen (0037_maengel.sql): Meldungen mit Fotos, Verlauf und Kategorien (Beispiele, frei erfunden)
  const defects: Row[] = [], defect_photos: Row[] = [], defect_events: Row[] = [];
  const who = (id: string) => (id === 'a1' ? 'Reto Meier' : PEOPLE[id] ?? '');
  const ev = (d: Row, at: string, pid: string, kind: string, text: string) =>
    defect_events.push(r({ defect_id: d.id, profile_id: pid, person_name: who(pid), kind, text }, at));
  const STATUS_TXT: Record<string, string> = { in_arbeit: 'In Arbeit', erledigt: 'Erledigt', abgelehnt: 'Abgelehnt' };
  /** Mangel: [Titel, Beschreibung, Kategorie, Priorität, Kunde, Ort, Breite, Länge, gemeldet von, vor Tagen (Uhrzeit), zugeteilt, Frist in Tagen, Status, Bemerkung] */
  const defect = (no: number, title: string, description: string, category: string, priority: string, customer_id: string | null, place: string,
    lat: number | null, lng: number | null, by: string, ago: number, at: string, assignee: string | null, due: number | null, status: string, note = '',
    extra: Record<string, unknown> = {}) => {
    const created = ts(dAgo(ago), at);
    const doneAt = status === 'erledigt' || status === 'abgelehnt' ? addMin(created, 60 * 26) : null;
    const doneBy = status === 'abgelehnt' ? 'a1' : assignee;
    const d = r({ no, title, description, category, priority, status, customer_id, place, lat, lng, assignee_id: assignee, due_on: due === null ? null : plusDaysISO(due),
      source: 'intern', patrol_scan_id: null, job_id: null, done_note: note, done_at: doneAt, done_by: doneAt ? doneBy : null, created_by: by,
      updated_at: doneAt ?? created, ...extra }, created);
    defects.push(d);
    ev(d, created, by, 'erfasst', d.source === 'rundgang' ? 'aus einem Kontrollrundgang' : '');
    if (assignee) ev(d, addMin(created, 35), 'e1', 'zuteilung', who(assignee));
    if (due !== null) ev(d, addMin(created, 36), 'e1', 'frist', plusDaysISO(due).split('-').reverse().join('.'));
    if (status !== 'neu') ev(d, addMin(created, status === 'in_arbeit' ? 90 : 60 * 26), status === 'abgelehnt' ? 'a1' : assignee ?? 'e1', 'status', STATUS_TXT[status] + (note ? ': ' + note : ''));
    return d;
  };
  const dPhoto = (d: Row, path: string, phase: string, by: string, at: string) => defect_photos.push(r({ defect_id: d.id, path, phase, created_by: by }, at));
  const mangelScan = patrol_scans.find((x) => x.result === 'mangel')!;
  const d1x = defect(1, 'Mangel bei «Halle B»', 'Rolltor Halle B war nicht verriegelt. Verriegelt und Disposition informiert.\n\nKontrollrundgang «Nachtrunde Logistikzentrum» vom '
    + dAgo(1).split('-').reverse().join('.') + ' 22:16 Uhr, Marco Keller', 'Gebäude', 'hoch', cL, 'Rolltor innen, links', 47.5212, 8.7419, 'e2', 1, '22:20', 'e2', 2, 'in_arbeit', '',
    { source: 'rundgang', patrol_scan_id: mangelScan.id });
  dPhoto(d1x, rolltor, 'meldung', 'e2', ts(dAgo(1), '22:20'));
  const parkPhoto = `${C}/shared/demo-mangel-kandelaber.svg`, contPhoto = `${C}/shared/demo-mangel-container.svg`, contDone = `${C}/shared/demo-mangel-container-neu.svg`,
    graffiti = `${C}/shared/demo-mangel-graffiti.svg`;
  const d2x = defect(2, 'Beleuchtung Parkplatz defekt', 'Kandelaber 4 beim Parkplatz Ost bleibt dunkel, die Ecke ist nachts unbeleuchtet.', 'Elektro / Beleuchtung', 'normal', cL,
    'Parkplatz Ost, Kandelaber 4', 47.5205, 8.7433, 'e2', 3, '21:40', null, null, 'neu');
  dPhoto(d2x, parkPhoto, 'meldung', 'e2', ts(dAgo(3), '21:41'));
  ev(d2x, ts(dAgo(2), '07:55'), 'e1', 'kommentar', 'Elektriker ist angefragt, Termin folgt.');
  const d3x = defect(3, 'Graffiti an der Fassade', 'Neues Graffiti an der Nordfassade, ca. 2 × 1 m, beim Lieferanteneingang.', 'Vandalismus / Graffiti', 'tief', cH,
    'Nordfassade, Lieferanteneingang', 47.4989, 8.7241, 'e1', 1, '09:15', null, null, 'neu');
  dPhoto(d3x, graffiti, 'meldung', 'e1', ts(dAgo(1), '09:16'));
  defect(4, 'Kühlraumtüre: Dichtung beschädigt', 'Die Türdichtung am Kühlraum ist unten eingerissen, die Türe schliesst nicht mehr dicht.', 'Haustechnik', 'dringend', cH,
    'Küche Kühlraum, Hauptgebäude UG', null, null, 'e1', 4, '06:55', 'e2', -1, 'in_arbeit');
  const d5x = defect(5, 'Abfallcontainer beschädigt', 'Deckel des grünen Containers ist gebrochen, Möwen holen den Abfall heraus.', 'Abfall / Littering', 'normal', cL,
    'Abfallplatz Nord', 47.5221, 8.7408, 'e2', 9, '22:31', 'e2', 5, 'erledigt', 'Deckel ersetzt, Container wieder dicht.');
  dPhoto(d5x, contPhoto, 'meldung', 'e2', ts(dAgo(9), '22:32'));
  dPhoto(d5x, contDone, 'erledigt', 'e2', ts(dAgo(8), '23:50'));
  defect(6, 'Wasserfleck an der Kellerdecke', 'Brauner Fleck an der Decke im Lager Keller, ca. 30 cm, trocken.', 'Sanitär / Wasser', 'normal', cH,
    'Lager Keller, Gang hinten', null, null, 'e1', 12, '07:10', null, null, 'abgelehnt', 'Sache der Liegenschaftsverwaltung, Hotel hat sie informiert.');
  defect(7, 'Schlagloch in der Zufahrt', 'Schlagloch bei der Einfahrt Tor 1, etwa 40 cm breit und 10 cm tief, Gefahr für Stapler.', 'Strasse / Weg', 'hoch', cL,
    'Zufahrt Tor 1', 47.5217, 8.7401, 'a1', 0, '07:30', null, 3, 'neu');
  // Meldepunkte mit QR-Code (0046_qr_meldung.sql): Mieter und Nutzer melden ohne Anmeldung (Beispiele, frei erfunden)
  const siteAreal = sites.find((x) => x.name === 'Areal Industriestrasse')!, sitePers = sites.find((x) => x.name === 'Personalhaus')!;
  const defect_points = [
    r({ token: 'hxpkr4wdgm2tqa7c', name: 'Logistikzentrum – Garderoben und WC', customer_id: cL, site_id: siteAreal.id, place: 'Industriestrasse 40, 8404 Winterthur',
      lat: 47.49696, lng: 8.75961, category: '', active: true, created_by: 'e1', updated_at: ts(day(-20)) }, ts(day(-20))),
    r({ token: 'w9mbt5kfqv3znh8e', name: 'Personalhaus – Waschküche', customer_id: cH, site_id: sitePers.id, place: 'Seestrasse 90, 8002 Zürich',
      lat: 47.35935, lng: 8.53194, category: 'Haustechnik', active: true, created_by: 'e1', updated_at: ts(day(-14)) }, ts(day(-14)))
  ];
  const d8x = defect(8, 'Händetrockner im Herren-WC defekt', 'Der Händetrockner beim Eingang läuft nicht mehr an, Papiertücher hat es auch keine.', 'Sanitär / Wasser', 'normal', cL,
    'Industriestrasse 40, 8404 Winterthur – Garderobe Erdgeschoss', 47.49696, 8.75961, 'a1', 0, '06:42', null, null, 'neu', '',
    { source: 'qr', created_by: null, point_id: defect_points[0].id, reporter_name: 'Sandra Huber', reporter_contact: '079 555 12 34' });
  Object.assign(defect_events.find((x) => x.defect_id === d8x.id)!, { profile_id: null, person_name: 'Sandra Huber', text: 'per QR-Code «Logistikzentrum – Garderoben und WC»' });
  const defect_settings = [r({ categories: ['Gebäude', 'Haustechnik', 'Elektro / Beleuchtung', 'Sanitär / Wasser', 'Strasse / Weg', 'Grünanlage', 'Abfall / Littering',
    'Spielplatz', 'Vandalismus / Graffiti', 'Sicherheit', 'Winterdienst', 'Sonstiges'], updated_at: ts(day(-40)) }, ts(day(-40)))];

  // Wachbuch (0038_wachbuch.sql): Einträge zweier Objekte, die letzte Schicht (relativ zu jetzt), Nachträge, «Gelesen» und Dienstanweisungen (frei erfunden)
  const guard_entries: Row[] = [], guard_entry_photos: Row[] = [], guard_entry_notes: Row[] = [], guard_orders: Row[] = [], guard_order_acks: Row[] = [];
  const siteH = sites.find((x) => x.name === 'Hauptgebäude')!.id, siteHP = sites.find((x) => x.name === 'Personalhaus')!.id, siteL = sites.find((x) => x.name === 'Areal Industriestrasse')!.id;
  const OBJ: Record<string, string> = { [siteH]: 'Hotel Seeblick AG · Hauptgebäude', [siteHP]: 'Hotel Seeblick AG · Personalhaus', [siteL]: 'Logistikzentrum Nord AG · Areal Industriestrasse' };
  let wNo = 0;
  /** Eintrag: [Art, Titel, Text, Kategorie, Priorität, Einsatzort, von, Zeitpunkt, beigezogen, Extras] */
  const wEntry = (kind: string, title: string, body: string, category: string, priority: string, site: string, by: string, at: string, services: string[] = [],
    extra: Record<string, unknown> = {}) => {
    const e = r({ no: ++wNo, kind, category, priority, title, body, customer_id: site === siteL ? cL : cH, site_id: site, object_name: OBJ[site], occurred_at: at, services,
      lat: null, lng: null, customer_visible: !['info', 'uebergabe'].includes(kind), created_by: by, person_name: who(by), voided_at: null, voided_by: null, void_reason: '', ...extra },
      String(extra.created_at ?? at));
    guard_entries.push(e);
    return e;
  };
  const wNote = (e: Row, kind: string, by: string, at: string, text = '') => guard_entry_notes.push(r({ entry_id: e.id, profile_id: by, person_name: who(by), kind, text }, at));
  const notausgang = `${C}/shared/demo-wache-notausgang.svg`, wPerson = `${C}/shared/demo-wache-abfallplatz.svg`, alarmplan = `${C}/shared/demo-dienstanweisung-alarmplan.pdf`;
  // Hotel Seeblick, Tagdienst von Sandra Meier vor drei und zwei Tagen
  wEntry('dienstbeginn', 'Dienstbeginn', 'Badge, Schlüsselbund H-2 und Funkgerät 1 übernommen.', '', 'normal', siteH, 'e1', ts(dAgo(3), '07:00'));
  const bma = wEntry('vorkommnis', 'Brandmeldealarm Küche', 'Brandmeldeanlage hat in der Küche ausgelöst (Melder 12). Ursache: Dampf beim Abwaschen.\nFeuerwehr vor Ort 09:31, Anlage um 09:45 zurückgestellt.',
    'Alarm ausgelöst', 'kritisch', siteH, 'e1', ts(dAgo(3), '09:20'), ['feuerwehr'], { created_at: ts(dAgo(3), '09:26') });
  wNote(bma, 'nachtrag', 'a1', ts(dAgo(3), '11:05'), 'Haustechnik prüft die Melder in der Küche bis Ende Woche.');
  wNote(bma, 'gelesen', 'a1', ts(dAgo(3), '11:02'));
  wEntry('info', 'Getränkelieferung erst um 19 Uhr', 'Der Lieferant kommt heute ausnahmsweise um 19:00 an die Rampe. Bitte Tor 2 öffnen und danach wieder schliessen.', '', 'normal', siteH, 'e1', ts(dAgo(3), '15:30'));
  const ueb1 = wEntry('uebergabe', 'Übergabe', 'Ruhiger Tag. Brandmeldealarm Küche ist zurückgestellt (Melder 12 wird geprüft). Getränkelieferung um 19:00 an der Rampe, Tor 2.',
    '', 'normal', siteH, 'e1', ts(dAgo(3), '15:56'));
  wNote(ueb1, 'gelesen', 'e2', ts(dAgo(3), '16:04')); wNote(ueb1, 'gelesen', 'a1', ts(dAgo(3), '17:30'));
  wEntry('dienstende', 'Dienstende', 'Schlüssel und Funkgerät abgegeben.', '', 'normal', siteH, 'e1', ts(dAgo(3), '16:00'));
  const fw = wEntry('feststellung', 'Notausgang verstellt', 'Notausgang im Personalhaus mit zwei Wäschewagen verstellt. Weggeräumt, Hauswart Kurt Brun informiert.', 'Sonstiges', 'wichtig',
    siteHP, 'e1', ts(dAgo(2), '10:05'));
  guard_entry_photos.push(r({ entry_id: fw.id, path: notausgang, created_by: 'e1' }, ts(dAgo(2), '10:06')));
  const dbl = wEntry('feststellung', 'Notausgang verstellt', 'Notausgang Personalhaus verstellt.', 'Sonstiges', 'normal', siteHP, 'e1', ts(dAgo(2), '10:07'),
    [], { voided_at: ts(dAgo(2), '10:15'), voided_by: 'e1', void_reason: 'Doppelt erfasst, siehe Eintrag davor.' });
  wNote(dbl, 'storno', 'e1', ts(dAgo(2), '10:15'), 'Doppelt erfasst, siehe Eintrag davor.');
  // Logistikzentrum, die letzte Schicht von Marco Keller: vor 9 Stunden begonnen, vor einer Stunde übergeben
  const sStart = now.getTime() - 9 * 36e5, atS = (min: number) => new Date(sStart + min * 6e4).toISOString();
  wEntry('dienstbeginn', 'Dienstbeginn', 'Schlüsselbund LZ-1, Funkgerät 2 und Fahrzeug ZH 555 101 übernommen.', '', 'normal', siteL, 'e2', atS(0));
  wEntry('feststellung', 'Tor 3 offen angetroffen', 'Tor 3 an der Westseite war nicht verschlossen. Geschlossen, keine Spuren eines Eindringens.', 'Türe / Fenster offen', 'wichtig',
    siteL, 'e2', atS(48));
  const pers = wEntry('vorkommnis', 'Unbekannte Person beim Abfallplatz', 'Person beim Abfallplatz Nord ohne Berechtigung angetroffen. Angesprochen, hat das Areal ruhig verlassen.\nPolizei zur Sicherheit informiert, Patrouille kurz vor Ort.',
    'Verdächtige Person / Fahrzeug', 'kritisch', siteL, 'e2', atS(112), ['polizei'], { lat: 47.5221, lng: 8.7408 });
  guard_entry_photos.push(r({ entry_id: pers.id, path: wPerson, created_by: 'e2' }, atS(113)));
  wNote(pers, 'nachtrag', 'e2', atS(140), 'Polizei hat die Personalien aufgenommen. Keine weiteren Massnahmen nötig.');
  wEntry('info', 'Licht Halle C brennt', 'In Halle C brennt die ganze Nacht Licht, laut Disposition gewollt (Inventur).', '', 'normal', siteL, 'e2', atS(260));
  wEntry('uebergabe', 'Übergabe', 'Tor 3 war offen, ist wieder zu. Unbekannte Person beim Abfallplatz weggewiesen, Polizei informiert. In Halle C bleibt das Licht an (Inventur). Funkgerät 2: Akku schwach.',
    '', 'normal', siteL, 'e2', atS(475));
  wEntry('dienstende', 'Dienstende', 'Schlüssel, Funkgerät und Fahrzeug abgegeben.', '', 'normal', siteL, 'e2', atS(480));
  // Dienstanweisungen pro Objekt: die für das Logistikzentrum gibt es in der 2. Fassung (Sandra Meier hat nur die 1. bestätigt)
  const oL = r({ customer_id: cL, site_id: siteL, title: 'Nachtdienst Logistikzentrum', version: 2, created_by: 'a1', updated_by: 'e1', updated_at: ts(dAgo(5), '14:10'),
    body: 'Dienstzeit: 22:00 bis 06:00 Uhr, Fahrzeug ZH 555 101.\n\nAufgaben\n– Zwei Kontrollrundgänge pro Nacht (22:00 und 02:00) mit allen Kontrollpunkten.\n– Tore 1 bis 4 und Rolltore der Hallen auf Verschluss prüfen.\n– Mängel sofort als Mängelmeldung erfassen.\n\nBei Alarm\n– Einbruchalarm: Polizei 117, dann Sabine Frei (052 555 06 60).\n– Brandalarm: Feuerwehr 118, Areal nicht allein betreten.\n\nSchlüssel: Schlüsselbund LZ-1, nur im Tresor der Zentrale aufbewahren.',
    file_path: alarmplan, file_name: 'Alarmplan Logistikzentrum.pdf' }, ts(day(-60), '09:00'));
  const oH = r({ customer_id: cH, site_id: siteH, title: 'Tagdienst Hotel Seeblick', version: 1, created_by: 'a1', updated_by: 'a1', updated_at: ts(day(-30), '10:00'),
    body: 'Dienstzeit: 07:00 bis 16:00 Uhr.\n\nAufgaben\n– Empfang beim Personaleingang besetzen, Lieferanten begleiten.\n– Fluchtwege und Notausgänge jede Stunde kontrollieren.\n– Brandmeldealarm: Feuerwehr 118 und Haustechnik (Claudia Weber, 079 555 22 20).',
    file_path: null, file_name: null }, ts(day(-30), '10:00'));
  guard_orders.push(oL, oH);
  const ack = (o: Row, pid: string, version: number, atIso: string) => guard_order_acks.push({ order_id: o.id, company_id: C, profile_id: pid, version, person_name: who(pid), acked_at: atIso } as unknown as Row);
  ack(oL, 'e1', 1, ts(day(-59), '08:00')); ack(oL, 'e2', 1, ts(day(-58), '21:50')); ack(oL, 'e2', 2, ts(dAgo(4), '21:52'));
  ack(oH, 'e1', 1, ts(day(-29), '07:05')); ack(oH, 'a1', 1, ts(day(-30), '10:05'));

  // Schlüssel (0039_schluessel.sql): Schlüssel der Kunden pro Objekt, im Tresor, ausgegeben (einer überfällig), verloren und beim Kunden, mit Verlauf (frei erfunden)
  const key_items: Row[] = [], key_moves: Row[] = [];
  const siteOf = (name: string) => sites.find((x) => x.name === name)!;
  const hAgo = (h: number) => new Date(now.getTime() - h * 36e5).toISOString();
  let kNo = 0, kBatch = 0;
  const kMove = (k: Row, kind: string, by: string, at: string, o: Record<string, unknown> = {}) => key_moves.push(r({ key_id: k.id, batch: null, kind, to_id: null, to_name: '',
    from_name: '', due_at: null, note: '', sign_path: null, signer: '', profile_id: by, person_name: who(by), ...o }, at));
  /** Schlüssel: [Bezeichnung, Art, Einsatzort (Name) oder null, Angaben, erfasst am]; mit «Erfasst» im Verlauf */
  const kItem = (label: string, kind: string, site: string | null, o: Record<string, unknown>, created: string) => {
    const st = site ? siteOf(site) : null, cu = st ? customers.find((c) => c.id === st.customer_id)! : null;
    const k = r({ no: ++kNo, label, kind, qty: 1, customer_id: cu?.id ?? null, site_id: st?.id ?? null, object_name: st ? `${String(cu!.name)} · ${String(st.name)}` : '',
      storage: '', notes: '', photo_path: null, status: 'da', holder_id: null, holder_name: '', out_at: null, due_at: null, checked_at: null, created_by: 'a1', updated_at: created, ...o }, created);
    key_items.push(k);
    kMove(k, 'neu', 'a1', created);
    return k;
  };
  const kb = () => `kb${++kBatch}`;
  const k1 = kItem('Schlüsselbund H-2 (Haupteingang, Technik, Küche)', 'bund', 'Hauptgebäude', { storage: 'Schlüsseltresor Büro, Fach 2', checked_at: ts(dAgo(10), '17:10') }, ts(day(-45), '09:00'));
  const b1 = kb();
  kMove(k1, 'vom_kunden', 'a1', ts(day(-45), '09:05'), { batch: b1, from_name: 'Claudia Weber', signer: 'Claudia Weber', note: 'Übergabe bei Vertragsbeginn' });
  kMove(k1, 'ausgabe', 'e1', ts(dAgo(3), '06:55'), { batch: kb(), to_id: 'e1', to_name: who('e1'), due_at: ts(dAgo(3), '16:30') });
  kMove(k1, 'rueckgabe', 'e1', ts(dAgo(3), '16:02'), { from_name: who('e1') });
  kMove(k1, 'kontrolle', 'a1', ts(dAgo(10), '17:10'), { batch: 'kc1' });
  const k2 = kItem('Badge Personaleingang', 'badge', 'Personalhaus', { qty: 2, status: 'aus', holder_id: 'e1', holder_name: who('e1'), out_at: ts(dAgo(2), '06:50'),
    due_at: ts(day(9), '18:00'), storage: 'Schlüsseltresor Büro, Fach 3' }, ts(day(-45), '09:00'));
  kMove(k2, 'vom_kunden', 'a1', ts(day(-45), '09:05'), { batch: b1, from_name: 'Claudia Weber', signer: 'Claudia Weber', note: 'Übergabe bei Vertragsbeginn' });
  kMove(k2, 'ausgabe', 'a1', ts(dAgo(2), '06:50'), { batch: kb(), to_id: 'e1', to_name: who('e1'), due_at: ts(day(9), '18:00'), note: 'Tagdienst Hotel Seeblick' });
  kItem('Zutrittskarte Technikraum', 'karte', 'Hauptgebäude', { storage: 'Schlüsseltresor Büro, Fach 2' }, ts(day(-20), '14:00'));
  // Logistikzentrum: Schlüsselbund LZ-1 für die letzte Schicht (wie im Wachbuch), die Fernbedienung für Tor 3 ist überfällig
  const k4 = kItem('Schlüsselbund LZ-1 (Tore 1–4, Hallen A–C)', 'bund', 'Areal Industriestrasse', { storage: 'Schlüsseltresor Zentrale, Fach 7', checked_at: ts(dAgo(10), '17:12') }, ts(day(-60), '10:00'));
  kMove(k4, 'ausgabe', 'e2', hAgo(9.1), { batch: kb(), to_id: 'e2', to_name: who('e2'), due_at: hAgo(0.5), note: 'Nachtdienst Logistikzentrum' });
  kMove(k4, 'rueckgabe', 'e2', hAgo(0.95), { from_name: who('e2') });
  kMove(k4, 'kontrolle', 'a1', ts(dAgo(10), '17:12'), { batch: 'kc1' });
  const k5 = kItem('Fernbedienung Tor 3', 'fernbedienung', 'Areal Industriestrasse', { status: 'aus', holder_id: 'e2', holder_name: who('e2'), out_at: ts(dAgo(3), '21:40'),
    due_at: ts(dAgo(1), '07:00'), storage: 'Schlüsseltresor Zentrale, Fach 7' }, ts(day(-60), '10:00'));
  kMove(k5, 'ausgabe', 'e1', ts(dAgo(3), '21:40'), { batch: kb(), to_id: 'e2', to_name: who('e2'), due_at: ts(dAgo(1), '07:00'), note: 'Tor 3 klemmt, Fernbedienung für die Nacht' });
  // Immobilienverwaltung: Hauseingang bei einer externen Firma, Badge Tiefgarage verloren, Ladenlokal dem Kunden zurückgegeben
  const k6 = kItem('Hauseingang und Keller', 'schluessel', 'MFH Schaffhauserstrasse 120', { qty: 2, status: 'aus', holder_name: 'Elektro Meier AG, Herr Kunz', out_at: ts(dAgo(1), '07:30'),
    due_at: ts(day(10), '17:00'), storage: 'Schlüsseltresor Büro, Fach 5', notes: 'Öffnet Haupteingang und Velokeller, nicht den Estrich.' }, ts(day(-90), '08:00'));
  kMove(k6, 'ausgabe', 'e1', ts(dAgo(1), '07:30'), { batch: kb(), to_name: 'Elektro Meier AG, Herr Kunz', due_at: ts(day(10), '17:00'), note: 'Unterhalt Liftanlage',
    signer: '' });
  const k7 = kItem('Badge Tiefgarage', 'badge', 'Überbauung Wiesenpark', { status: 'verloren', storage: 'Schlüsseltresor Büro, Fach 6' }, ts(day(-90), '08:00'));
  kMove(k7, 'ausgabe', 'e1', ts(dAgo(6), '07:10'), { batch: kb(), to_id: 'e2', to_name: who('e2'), due_at: ts(dAgo(6), '17:00') });
  kMove(k7, 'verloren', 'e2', ts(dAgo(5), '08:20'), { from_name: who('e2'), note: 'Beim Müllraum aus der Jackentasche gefallen, nicht mehr gefunden. Verwaltung informiert.' });
  const k8 = kItem('Ladenlokal EG', 'schluessel', 'Geschäftshaus Altstadt', { status: 'kunde', holder_name: 'Frau Huber', out_at: ts(day(-14), '11:00') }, ts(day(-120), '08:00'));
  kMove(k8, 'an_kunde', 'a1', ts(day(-14), '11:00'), { batch: kb(), to_name: 'Frau Huber', signer: 'Frau Huber', note: 'Auftrag beendet' });
  kItem('Hintereingang Produktion', 'schluessel', 'Produktion Marktgasse', { storage: 'Schlüsseltresor Büro, Fach 4', checked_at: ts(dAgo(10), '17:15') }, ts(day(-30), '08:00'));
  kItem('Ersatzschlüssel Büro Tössfeldstrasse', 'schluessel', null, { storage: 'Schlüsseltresor Büro, Fach 1', notes: 'Nur für Notfälle.' }, ts(day(-200), '08:00'));

  // Zählerstände (0041_zaehler.sql): Messstellen der Verwaltung und des Logistikzentrums mit gut einem Jahr Ablesungen (frei erfunden):
  // Wasser mit Ausreisser, Öltank fast leer mit Lieferungen, Wärmezähler mit abgelaufener Eichung, Strom überfällig, PV mit Zählerwechsel
  const meters: Row[] = [], meter_readings: Row[] = [];
  const zPhoto = `${C}/shared/demo-zaehler-wasser.svg`;
  /** gleicher Tag k Monate früher (Monatsende beachtet) */
  const monthsAgo = (d: string, k: number) => {
    const [y, m, dd] = d.split('-').map(Number), f = new Date(Date.UTC(y, m - 1 - k, 1));
    const last = new Date(Date.UTC(f.getUTCFullYear(), f.getUTCMonth() + 1, 0)).getUTCDate();
    return `${f.getUTCFullYear()}-${String(f.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(dd, last)).padStart(2, '0')}`;
  };
  const month = (d: string) => Number(d.slice(5, 7)) - 1;
  const HEAT = [1.8, 1.6, 1.3, 0.8, 0.4, 0.2, 0.15, 0.15, 0.35, 0.8, 1.3, 1.7], SUN = [0.3, 0.5, 0.9, 1.2, 1.5, 1.6, 1.7, 1.5, 1.1, 0.7, 0.35, 0.25];
  const LIGHT = [1.25, 1.2, 1.1, 1, 0.9, 0.85, 0.85, 0.85, 0.9, 1, 1.15, 1.25];
  const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;
  let zNo = 0;
  const meter = (site: string, o: Record<string, unknown>) => {
    const st = siteOf(site), cu = customers.find((c) => c.id === st.customer_id)!;
    const m = r({ no: ++zNo, kind: 'strom', mode: 'zaehler', unit: 'kWh', factor: 1, meter_no: '', customer_id: cu.id, site_id: st.id, object_name: `${String(cu.name)} · ${String(st.name)}`,
      location: '', cycle: 'monat', capacity: null, calib_until: null, notes: '', active: true, last_value: null, last_at: null, created_by: 'a1', updated_at: ts(day(-500), '08:00'), ...o }, ts(day(-500), '08:00'));
    meters.push(m);
    return m;
  };
  const reading = (m: Row, at: string, value: number, by: string, o: Record<string, unknown> = {}) =>
    meter_readings.push(r({ meter_id: m.id, kind: 'ablesung', read_at: at, value, old_value: null, new_meter_no: '', photo_path: null, note: '', profile_id: by, person_name: who(by), updated_at: null, ...o }, at));
  /** Ablesungen alle `step` Monate, die letzte vor `lastAgo` Tagen; use(Tag, i) = Verbrauch bis zu diesem Tag (Zählwerk) */
  const readSeries = (m: Row, n: number, step: number, lastAgo: number, start: number, use: (d: string, i: number) => number, by: (i: number) => string, extra?: (d: string, i: number, v: number) => number) => {
    const last = dAgo(lastAgo);
    let v = start;
    for (let i = n; i >= 0; i--) {
      const d = monthsAgo(last, i * step);
      if (i < n) v = round(v + use(d, i), 1);
      if (extra) v = extra(d, i, v);
      reading(m, ts(d, i % 2 ? '07:40' : '08:15'), v, by(i));
    }
  };
  const noise = (i: number, k: number) => 1 + 0.05 * Math.sin(i * 1.7 + k);
  // MFH Schaffhauserstrasse 120
  const zS = meter('MFH Schaffhauserstrasse 120', { label: 'Allgemeinstrom Treppenhaus und Keller', meter_no: 'EKZ 41 552 093', location: 'Keller, Elektroverteilung', calib_until: '2031-12-31' });
  readSeries(zS, 15, 1, 9, 48210, (d, i) => 205 * LIGHT[month(d)] * noise(i, 1), (i) => (i % 3 ? 'e2' : 'e1'));
  const zW = meter('MFH Schaffhauserstrasse 120', { label: 'Kaltwasser Hauptzähler', kind: 'wasser', unit: 'm³', meter_no: 'WZ 2019-88731', location: 'Keller, Wasserzählerraum', calib_until: '2029-06-30',
    notes: 'Absperrhahn links neben dem Zähler.' });
  readSeries(zW, 15, 1, 3, 3120.5, (_d, i) => (i === 0 ? 2.3 : 1) * 94 * noise(i, 2), (i) => (i % 3 ? 'e2' : 'e1'));
  Object.assign(meter_readings[meter_readings.length - 1], { photo_path: zPhoto, note: 'Viel höher als sonst: WC im 2. OG läuft dauernd. Verwaltung informiert.' });
  const zO = meter('MFH Schaffhauserstrasse 120', { label: 'Heizöltank', kind: 'oel', mode: 'bestand', unit: 'l', capacity: 8000, location: 'Tankraum UG', notes: 'Lieferant: Brennstoffe Winterthur AG, 052 555 09 90' });
  {
    // Füllstand rückwärts gerechnet: heute 1’290 l (16 %); eine Lieferung à 5’000 l, sobald der Tank davor über 6’000 l hätte
    const last = dAgo(6), dates = Array.from({ length: 16 }, (_, j) => monthsAgo(last, 15 - j));
    const used = dates.map((d, j) => (j === 0 ? 0 : round(620 * HEAT[month(d)] * noise(j, 3), 0)));
    const deliv = new Set<number>();
    let lvl = 1290;
    const lv: number[] = [];
    for (let j = 15; j >= 0; j--) {
      lv[j] = lvl;
      if (j === 0) break;
      lvl += used[j];
      if (lvl > 6000) { deliv.add(j); lvl -= 5000; }
    }
    dates.forEach((d, j) => {
      // Lieferung 5 Tage vor der Ablesung
      const at = new Date(Date.parse(ts(d, '10:30')) - 5 * 864e5).toISOString();
      if (deliv.has(j)) meter_readings.push(r({ meter_id: zO.id, kind: 'lieferung', read_at: at, value: 5000, old_value: null,
        new_meter_no: '', photo_path: null, note: `Lieferschein Nr. 24${j}17`, profile_id: 'a1', person_name: who('a1'), updated_at: null }, at));
      reading(zO, ts(d, '08:05'), lv[j], j % 2 ? 'e2' : 'e1');
    });
  }
  // Überbauung Wiesenpark: Wärme quartalsweise, Eichung abgelaufen
  const zH = meter('Überbauung Wiesenpark', { label: 'Wärmezähler Heizzentrale', kind: 'waerme', unit: 'MWh', meter_no: 'Kamstrup 603 · 7712045', location: 'Heizzentrale UG', cycle: 'quartal',
    calib_until: day(-61), notes: 'Eichung abgelaufen: Ersatz beim Lieferanten bestellt.' });
  readSeries(zH, 8, 3, 20, 1184.2, (d) => [-2, -1, 0].reduce((s, k) => s + 9.5 * HEAT[(month(d) + 12 + k) % 12], 0), () => 'e1');
  // Geschäftshaus Altstadt: Strom überfällig, Baustrom stillgelegt
  const zA = meter('Geschäftshaus Altstadt', { label: 'Allgemeinstrom', meter_no: 'EKZ 41 118 450', location: 'Keller, Raum 2' });
  readSeries(zA, 13, 1, 47, 12840, (d, i) => 96 * LIGHT[month(d)] * noise(i, 4), () => 'e2');
  const zB = meter('Geschäftshaus Altstadt', { label: 'Baustrom Umbau Ladenlokal', meter_no: 'Provisorium 7', location: 'Hof', active: false, notes: 'Umbau abgeschlossen, Zähler ausgebaut.' });
  readSeries(zB, 4, 1, 120, 0, (_d, i) => 410 * noise(i, 5), () => 'e1');
  // Logistikzentrum: PV mit Zählerwechsel, Wandlerzähler (Faktor 40), Eichung bald fällig
  const zP = meter('Areal Industriestrasse', { label: 'PV-Anlage Dach Halle A', kind: 'pv', meter_no: 'PV-2024-1108', location: 'Halle A, Wechselrichterraum' });
  {
    const last = dAgo(12);
    let v = 15320;
    for (let i = 15; i >= 0; i--) {
      const d = monthsAgo(last, i);
      if (i < 15) v = round(v + 3900 * SUN[month(d)] * noise(i, 6), 0);
      if (i === 5) {
        // Zählerwechsel: alter Zähler bis v, neuer Zähler startet bei 0
        meter_readings.push(r({ meter_id: zP.id, kind: 'wechsel', read_at: ts(d, '09:30'), value: 0, old_value: v, new_meter_no: 'PV-2025-2231', photo_path: null,
          note: 'Zähler vom Elektriker getauscht (Garantie).', profile_id: 'e1', person_name: who('e1'), updated_at: null }, ts(d, '09:30')));
        v = 0;
        continue;
      }
      reading(zP, ts(d, '08:20'), v, i % 2 ? 'e2' : 'e1');
    }
    zP.meter_no = 'PV-2025-2231';
  }
  const zL = meter('Areal Industriestrasse', { label: 'Strom Hallen B und C (Wandlerzähler)', factor: 40, meter_no: 'EKZ W 200/5 · 553 210', location: 'Trafostation',
    calib_until: day(45), notes: 'Wandler 200/5 A: Anzeige × 40 = kWh.' });
  readSeries(zL, 15, 1, 11, 21450.4, (_d, i) => (3100 / 40) * noise(i, 7), (i) => (i % 2 ? 'e2' : 'e1'));
  // letzter Stand wie in der Datenbank
  for (const m of meters) {
    const last = meter_readings.filter((x) => x.meter_id === m.id && x.kind !== 'lieferung').sort((a, b) => String(b.read_at).localeCompare(String(a.read_at)))[0];
    m.last_value = last ? last.value : null; m.last_at = last ? last.read_at : null;
  }
  // Objektbuch (0042_objektbuch.sql): Unterhaltsreinigung mit Raumbuch, Standardleistungen und Kalkulation (frei erfunden)
  const obj_books: Row[] = [], obj_rooms: Row[] = [], obj_tasks: Row[] = [], obj_calc: Row[] = [];
  const book = (site: string, o: Record<string, unknown>) => {
    const st = siteOf(site), cu = customers.find((c) => c.id === st.customer_id)!;
    const b = r({ title: 'Unterhaltsreinigung', customer_id: cu.id, site_id: st.id, object_name: `${String(cu.name)} · ${String(st.name)}`, contact: '', access: '', work_hours: '',
      waste: '', storage: '', notes: '', active: true, created_by: 'a1', updated_at: ts(day(-60), '08:00'), ...o }, ts(day(-60), '08:00'));
    obj_books.push(b);
    return b;
  };
  const rooms = (b: Row, list: [string, string, string, number | null, string][]) => list.map(([floor, name, kind, area, cover], k) => {
    const x = r({ book_id: b.id, floor, name, kind, area, cover, notes: '', sort: k + 1 }, ts(day(-60), '08:10'));
    obj_rooms.push(x);
    return x;
  });
  const standard = (b: Row, keys: (keyof typeof CATALOG)[], skip: string[] = []) => {
    for (const k of keys) for (const c of CATALOG[k]) {
      if (skip.includes(c.title)) continue;
      obj_tasks.push(r({ ...catalogRow(k, c, obj_tasks.filter((t) => t.book_id === b.id).length + 1), book_id: b.id, updated_at: ts(day(-60), '08:20') }, ts(day(-60), '08:20')));
    }
  };
  const oA = book('Geschäftshaus Altstadt', { title: 'Unterhaltsreinigung Büros', work_hours: 'Mo–Fr ab 18 Uhr, Sitzungszimmer nach 19 Uhr',
    contact: 'Frau Huber (Mieterin EG), 079 555 77 73', access: 'Badge und Schlüssel im Schlüsseltresor, Fach 7. Alarmanlage beim Eingang links ausschalten.',
    waste: 'Container im Hinterhof, Karton gefaltet daneben. Altpapier gebündelt am Dienstag an die Strasse.', storage: 'Putzraum UG neben der Waschküche, Wasser und Ausguss vorhanden.',
    notes: 'Teppich in den Büros: einmal pro Jahr Sprühextraktion separat offerieren.' });
  const rA = rooms(oA, [['EG', 'Empfang', 'empfang', 32, 'stein'], ['EG', 'Büro 1', 'buero', 24.5, 'teppich'], ['EG', 'Büro 2', 'buero', 18, 'teppich'],
    ['EG', 'Sitzungszimmer', 'sitzung', 28, 'holz'], ['EG', 'Korridor', 'korridor', 40, 'elastisch'], ['EG', 'WC Damen', 'sanitaer', 9, 'stein'], ['EG', 'WC Herren', 'sanitaer', 8, 'stein'],
    ['EG', 'Teeküche', 'kueche', 12, 'elastisch'], ['1. OG', 'Büro 3', 'buero', 30, 'teppich'], ['1. OG', 'Büro 4', 'buero', 22, 'teppich'], ['1. OG', 'Archiv', 'lager', 15, 'elastisch'],
    ['', 'Treppenhaus', 'treppe', 36, 'stein']]);
  standard(oA, ['objekt', 'empfang', 'buero', 'sitzung', 'korridor', 'sanitaer', 'kueche', 'lager', 'treppe'], ['Kühlschrank leeren und reinigen']);
  obj_tasks.push(r({ book_id: oA.id, room_id: rA[3].id, room_kind: null, title: 'Gläser abräumen, Tische nach Anlässen reinigen', freq: 'bedarf', times: 1, every: 1, days: [],
    minutes: 10, perf: null, notes: 'Auf Meldung von Frau Huber', sort: 90, updated_at: ts(day(-50), '09:00') }, ts(day(-50), '09:00')));
  obj_tasks.push(r({ book_id: oA.id, room_id: null, room_kind: 'kueche', title: 'Kühlschrank leeren und reinigen', freq: 'woche', times: 1, every: 2, days: [5],
    minutes: 15, perf: null, notes: 'Abgelaufenes entsorgen, Mieter vorher informieren', sort: 91, updated_at: ts(day(-50), '09:00') }, ts(day(-50), '09:00')));
  obj_calc.push(r({ book_id: oA.id, rate: 52, extra_pct: 10, material: 85, notes: 'Offerte vom Herbst, Verbrauchsmaterial inbegriffen', updated_by: 'a1', updated_at: ts(day(-50), '09:10') }, ts(day(-50), '09:10')));
  const oLz = book('Areal Industriestrasse', { title: 'Unterhaltsreinigung Büro und Sozialräume', work_hours: 'Mo–Fr 17–20 Uhr', contact: 'Sabine Frei, Facility, 052 555 06 60',
    access: 'Badge am Empfang abholen, abends über Tor 2.', waste: 'Presscontainer bei Rampe 3', storage: 'Putzraum hinter der Garderobe Herren' });
  rooms(oLz, [['EG', 'Büro Disposition', 'buero', 45, 'elastisch'], ['EG', 'Korridor Verwaltung', 'korridor', 55, 'elastisch'], ['EG', 'Aufenthaltsraum', 'aufenthalt', 60, 'stein'],
    ['EG', 'Garderobe Damen', 'garderobe', 18, 'stein'], ['EG', 'Garderobe Herren', 'garderobe', 22, 'stein'], ['EG', 'WC-Anlage', 'sanitaer', 14, 'stein']]);
  standard(oLz, ['objekt', 'buero', 'korridor', 'aufenthalt', 'garderobe', 'sanitaer']);
  book('Liegenschaft Lindenstrasse 5–9', { title: 'Bauendreinigung Neubau', active: false, notes: 'Abgeschlossen im Frühling.' });

  // Qualitätskontrolle (0043_qualitaet.sql): drei Vorlagen (Treppenhaus fehlt noch), Verlauf im Geschäftshaus Altstadt mit Nacharbeit als Auftrag,
  // Sanitärkontrolle mit verfehltem Ziel (Nacharbeit noch offen), angefangene Kontrolle von Marco, Wohnungsabnahme mit Unterschrift (frei erfunden)
  const qc_templates: Row[] = [], qc_checks: Row[] = [];
  const qT = (name: string) => {
    const t = r({ ...stdRow(STANDARD.find((x) => x.name === name)!), active: true, created_by: 'a1', updated_at: ts(day(-130), '09:00') }, ts(day(-130), '09:00'));
    qc_templates.push(t);
    return t;
  };
  const tBuero = qT('Unterhaltsreinigung Büro'), tSan = qT('Sanitärreinigung'), tWhg = qT('Wohnungsabnahme');
  const QC_NOTES: Record<string, string[]> = {
    'Boden': ['Ecken nicht gesaugt', 'Streifen nach dem Feuchtwischen', 'Krümel unter den Stühlen'],
    'Tische und Arbeitsflächen': ['Kaffeeränder', 'Staub unter dem Bildschirm'],
    'Oberflächen und Ablagen': ['Fensterbank staubig', 'Regal oben nicht abgestaubt'],
    'Türen und Griffe': ['Fingerabdrücke an der Glastür', 'Griffe nicht desinfiziert'],
    'Abfall und Recycling': ['Papierkorb nicht geleert', 'PET-Sammlung voll'],
    'Fenster und Glas (innen)': ['Schlieren an der Trennwand', 'Glas beim Eingang verschmiert'],
    'WC und Urinal': ['Urinsteinrand im Urinal'], 'Lavabo und Armaturen': ['Kalk an den Armaturen'], 'Spiegel': ['Spritzer'], 'Wände und Plättli': ['Fugen verschmutzt'],
    'Verbrauchsmaterial aufgefüllt': ['Seife leer', 'Papierhandtücher fehlen'], 'Abfall': ['Hygienebehälter nicht geleert'], 'Geruch': ['Geruch aus dem Ablauf']
  };
  /** Bewertung: [Raum, Kriterium, Bewertung, Bemerkung?, Foto?]; alle anderen Punkte «in Ordnung» (oder offen) */
  type QcMark = [number, number, QcRating, string?, string?];
  const qcBuild = (areas: string[], criteria: string[], marks: QcMark[], rest: QcRating | null = 'ok'): QcArea[] => areas.map((name, ai) => ({
    name, rows: criteria.map((c, ri) => { const m = marks.find((x) => x[0] === ai && x[1] === ri); return { c, r: m ? m[2] : rest, n: m?.[3] ?? '', p: m?.[4] ?? null }; })
  }));
  /** L leichte und S schwere Mängel, gleichmässig verteilt (immer gleich), mit passender Bemerkung */
  const qcSpread = (areas: number, crit: string[], L: number, S: number, k: number): QcMark[] => {
    const pos = Array.from({ length: areas * crit.length }, (_, i) => i).sort((a, b) => ((a * 37 + k * 11) % 97) - ((b * 37 + k * 11) % 97)).slice(0, L + S);
    return pos.map((i, j) => {
      const ri = i % crit.length, notes = QC_NOTES[crit[ri]] ?? [''];
      return [Math.floor(i / crit.length), ri, j < S ? 'schwer' : 'leicht', notes[(i + k) % notes.length]];
    });
  };
  const qC = (tpl: Row, site: string, d: number, by: string, items: QcArea[], o: Record<string, unknown> = {}) => {
    const st = siteOf(site), cu = customers.find((c) => c.id === st.customer_id)!;
    const c = r({ template_id: tpl.id, title: tpl.name, kind: tpl.kind, customer_id: cu.id, site_id: st.id, object_name: `${String(cu.name)} · ${String(st.name)}`, checked_on: day(d),
      inspector_id: by, inspector_name: who(by), present: '', target: tpl.target, items, status: 'abgeschlossen', score: qcScore(items), note: '', signer_name: '', sign_path: null,
      closed_at: ts(day(d), '17:40'), closed_by: by, job_id: null, created_by: by, updated_at: ts(day(d), '17:40'), ...o }, ts(day(d), '16:30'));
    if (c.status === 'offen') Object.assign(c, { score: null, closed_at: null, closed_by: null });
    qc_checks.push(c);
    return c;
  };
  const altRooms = roomsFromBook(rA as never), bc = tBuero.criteria as string[];
  const qcGlas = `${C}/shared/demo-qk-glastuer.svg`, qcDusche = `${C}/shared/demo-qk-dusche.svg`, qcSign = `${C}/shared/demo-qk-unterschrift.svg`;
  const altSite = siteOf('Geschäftshaus Altstadt');
  const rework = job('Nacharbeit: Unterhaltsreinigung Büro', String(altSite.customer_id), String(altSite.id), 'e3', -110, '18:00', '19:30',
    'Nacharbeit aus der Qualitätskontrolle: Böden in den Ecken, Glas Trennwand, Papierkörbe.');
  Object.assign(rework, { billing: 'ohne', report: 'Nacharbeit erledigt, mit Frau Huber kontrolliert.' });
  jobs.push(rework);
  qC(tBuero, 'Geschäftshaus Altstadt', -112, 'e1', qcBuild(altRooms, bc, qcSpread(altRooms.length, bc, 10, 9, 1)),
    { job_id: rework.id, present: 'Frau Huber (Mieterin EG)', note: 'Mehrere Böden und Glasflächen ungenügend. Nacharbeit mit Lea vereinbart.' });
  qC(tBuero, 'Geschäftshaus Altstadt', -84, 'e1', qcBuild(altRooms, bc, qcSpread(altRooms.length, bc, 8, 4, 2)));
  qC(tBuero, 'Geschäftshaus Altstadt', -56, 'e1', qcBuild(altRooms, bc, qcSpread(altRooms.length, bc, 6, 2, 3)));
  const lastMarks = qcSpread(altRooms.length, bc, 4, 1, 4);
  lastMarks[0] = [lastMarks[0][0], 3, 'schwer', 'Fingerabdrücke an der Glastür', qcGlas];
  qC(tBuero, 'Geschäftshaus Altstadt', -21, 'e1', qcBuild(altRooms, bc, lastMarks), { present: 'Frau Huber (Mieterin EG)', note: 'Deutlich besser. Glastür beim Empfang täglich reinigen.' });
  const sanAreas = ['WC-Anlage EG', 'Garderobe Damen', 'Garderobe Herren'], sc = tSan.criteria as string[];
  qC(tSan, 'Areal Industriestrasse', -40, 'e1', qcBuild(sanAreas, sc, [[0, 5, 'leicht', 'Seife leer'], [2, 3, 'leicht', 'Spritzer']]));
  qC(tSan, 'Areal Industriestrasse', -3, 'e1', qcBuild(sanAreas, sc, [[2, 4, 'schwer', 'Kalk und Schimmel in den Duschen', qcDusche], [2, 7, 'schwer', 'Geruch aus dem Ablauf'],
    [0, 1, 'schwer', 'Urinsteinrand im Urinal'], [0, 5, 'leicht', 'Papierhandtücher fehlen'], [1, 6, 'leicht', 'Hygienebehälter nicht geleert'], [1, 2, 'leicht', 'Kalk an den Armaturen'],
    [2, 0, 'leicht', 'Ecken nicht gereinigt']]), { present: 'Sabine Frei (Facility)', note: 'Duschen Herren entkalken und Ablauf spülen. Nacharbeit diese Woche.' });
  qC(tBuero, 'Areal Industriestrasse', 0, 'e2', qcBuild(['EG · Büro Disposition', 'EG · Korridor Verwaltung', 'EG · Aufenthaltsraum'], bc,
    [[0, 0, 'ok'], [0, 1, 'ok'], [0, 2, 'leicht', 'Regal oben nicht abgestaubt'], [0, 3, 'ok'], [0, 4, 'ok'], [0, 5, 'na']], null), { status: 'offen', checked_on: today });
  const wa = tWhg.areas as string[], wc = tWhg.criteria as string[];
  qC(tWhg, 'Liegenschaft Lindenstrasse 5–9', -9, 'a1', qcBuild(wa, wc, [[2, 5, 'leicht', 'Silikonfuge Badewanne verfärbt'], [3, 0, 'leicht', 'Kratzer beim Fenster (Parkett)'],
    [6, 4, 'na'], [6, 5, 'na'], [7, 2, 'na'], [7, 5, 'na']]), { title: 'Wohnungsabnahme 2. OG links', present: 'Peter Graf (Verwaltung), Mieterin',
    note: 'Wohnung sauber übergeben. Silikonfuge ersetzt die Verwaltung.', signer_name: 'Peter Graf', sign_path: qcSign });
  // Ferien und Abwesenheiten (0044_abwesenheiten.sql): Marcos Herbstferien (gebucht), Daniels bewilligte Ferien mit Buchung bei den Löhnen,
  // Ana krank gemeldet (von Sandra erfasst, Schichten noch eingeplant), offene Anträge von Marco, Nina und Sandra, Beat im WK, abgelehnter Antrag von Daniel.
  // Eigene IDs, damit die IDs der übrigen Beispieldaten gleich bleiben.
  let an = 0;
  const ab = (who: string, kind: string, from: string, to: string, days: number, status: string, o: Record<string, unknown> = {}): Row => {
    const created = (o.created_at as string) ?? ts(from < today ? from : day(-2), '07:40');
    const x = { id: 'ab' + ++an, company_id: C, profile_id: who, kind, date_from: from, date_to: to, days, note: '', status, reply: '',
      decided_by: null, decided_at: null, leave_id: null, created_by: who, created_at: created, updated_at: created, ...o } as Row;
    if (status !== 'offen' && !o.decided_at) x.decided_at = created;
    if (status === 'bewilligt' && kind === 'ferien' && !x.leave_id) {
      const le = { id: 'le-' + x.id, company_id: C, profile_id: who, kind: 'ferien', date: from, date_to: to, amount: days,
        note: 'Ferien bewilligt' + (x.note ? `: ${String(x.note)}` : ''), created_by: x.decided_by, created_at: x.decided_at } as LeaveEntry;
      leave_entries.push(le);
      x.leave_id = le.id;
    }
    return x;
  };
  const absences: Row[] = [
    ab('e2', 'ferien', on(prev, 8), on(prev, 10), 3, 'bewilligt', { note: 'Herbstferien', decided_by: 'e1', leave_id: leave_entries[0].id, created_at: ts(on(prev, 1), '08:10') }),
    ab('e4', 'ferien', day(14), day(18), 5, 'bewilligt', { note: 'Familienbesuch', decided_by: 'e1', reply: 'Schöne Ferien!', created_at: ts(day(-12), '16:20') }),
    ab('e5', 'krank', day(2), day(3), 2, 'bewilligt', { created_by: 'e1', decided_by: 'e1', created_at: ts(day(2) < today ? day(2) : day(-1), '06:55') }),
    ab('e2', 'ferien', day(21), day(25), 5, 'offen', { note: 'Skiferien', created_at: ts(day(-1), '19:05') }),
    ab('e6', 'frei', day(9), day(9), 0.5, 'offen', { note: 'Zahnarzt am Nachmittag', created_at: ts(day(-1), '12:30') }),
    ab('e1', 'ferien', day(35), day(39), 5, 'offen', { created_at: ts(day(-3), '10:15') }),
    ab('e7', 'militaer', day(28), day(32), 5, 'bewilligt', { note: 'WK', decided_by: 'a1', created_at: ts(day(-40), '09:00') }),
    ab('e4', 'ferien', day(-30), day(-28), 3, 'abgelehnt', { decided_by: 'e1', reply: 'Inventur in dieser Woche, bitte eine andere Woche wählen.', created_at: ts(day(-45), '17:30') })
  ];
  const qcFiles = {
    [qcGlas]: photoSvg('Glastür Empfang', day(-21), 0), [qcDusche]: photoSvg('Duschen Herren', day(-3), 2),
    [qcSign]: svgUrl('<svg xmlns="http://www.w3.org/2000/svg" width="560" height="176" viewBox="0 0 560 176"><rect width="560" height="176" fill="#fff"/>'
      + '<path d="M40 120c30-60 50-70 60-40s-10 50 10 30 30-70 50-60-10 70 20 50 40-40 70-30 20 30 50 10 60-50 90-40" fill="none" stroke="#12294A" stroke-width="3" stroke-linecap="round"/></svg>')
  };


  return {
    data: { customers, sites, jobs, plans, plan_items, plan_areas, plan_articles, plan_item_photos, time_entries, stock_items, stock_moves, vehicles, machines, service_logs, documents, channels, channel_members, messages, invoices, company_settings, customer_documents, shift_types, shift_groups, shift_group_members, shifts, pay_settings, pay_company, leave_entries, payslips, vehicle_receipts, flat_rates, leads, lead_forms, ad_costs, contracts, expenses, expense_claims, biocides, biocide_uses, qualifications, doc_templates, checkpoints, checkpoint_codes, patrol_routes, patrol_runs, patrol_scans, defects, defect_photos, defect_events, defect_settings, defect_points,
      guard_entries, guard_entry_photos, guard_entry_notes, guard_orders, guard_order_acks, key_items, key_moves, meters, meter_readings,
      obj_books, obj_rooms, obj_tasks, obj_calc, qc_templates, qc_checks, absences },
    files: {
      ...rapportFiles, ...photoFiles, ...receiptFiles, ...spesenFiles, ...qcFiles, [rolltor]: photoSvg('Halle B', dAgo(1), 1),
      [parkPhoto]: photoSvg('Kandelaber 4', dAgo(3), 0), [graffiti]: photoSvg('Nordfassade', dAgo(1), 2),
      [contPhoto]: photoSvg('Container', dAgo(9), 1), [contDone]: photoSvg('Neuer Deckel', dAgo(8), 2),
      [notausgang]: photoSvg('Notausgang', dAgo(2), 0), [zPhoto]: photoSvg('Wasserzähler', dAgo(3), 0), [wPerson]: photoSvg('Abfallplatz', localISO(new Date(sStart)), 1),
      [alarmplan]: miniPdf(['Muster Schädlingsbekämpfung AG', '', 'Alarmplan Logistikzentrum (Beispiel)', 'Einbruch: Polizei 117', 'Brand: Feuerwehr 118', 'Facility: Sabine Frei, 052 555 06 60']),
      [`${C}/shared/demo-offerte-dach.svg`]: offerSvg('dach'), [`${C}/shared/demo-offerte-storen.svg`]: offerSvg('storen'),
      [`${C}/shared/demo-anfrage-wespen.svg`]: offerSvg('dach'),
      [`${C}/shared/demo-vorlage-dach.svg`]: offerSvg('dach'), [`${C}/shared/demo-vorlage-storen.svg`]: offerSvg('storen'),
      [fp]: floorPlan(), [mp]: areaMap(),
      [`${C}/shared/demo-fahrzeugausweis.svg`]: docSvg('Fahrzeugausweis ZH 555 101'),
      [dk]: docSvg('Führerausweis'), [ds]: docSvg('Strafregisterauszug'), [ds3]: docSvg('Strafregisterauszug'),
      ...Object.fromEntries(biocides.filter((b) => b.sds_path).map((b) => [b.sds_path as string, miniPdf(['Muster Schädlingsbekämpfung AG', '', `Sicherheitsdatenblatt (Beispiel)`, String(b.name), `Wirkstoff: ${String(b.active_substance)}`, `Zulassung: ${String(b.approval_no)}`, 'Demo-Dokument, keine echten Angaben.'])]))
    }
  };
}

/** Kleines, gültiges PDF (eine Seite, Helvetica) für Beispiel-Rapporte */
function miniPdf(lines: string[]) {
  const esc = (t: string) => Array.from(t).map((ch) => {
    const c = ch.charCodeAt(0);
    if (ch === '(' || ch === ')' || ch === '\\') return '\\' + ch;
    if (ch === '–') return '-';
    return c > 126 ? (c < 256 ? '\\' + c.toString(8).padStart(3, '0') : '?') : ch;
  }).join('');
  const text = lines.map((l, i) => `BT /F1 ${i === 2 ? 16 : 11} Tf 56 ${780 - i * 18} Td (${esc(l)}) Tj ET`).join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`
  ];
  let out = '%PDF-1.4\n';
  const offs: number[] = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return 'data:application/pdf;base64,' + btoa(out);
}
