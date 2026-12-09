// Übersicht zum Treuhand-Export (A4): Zeitraum, Kennzahlen, MWST, Hinweise, Konten und Inhalt des ZIP. jsPDF wird erst hier geladen.
import type { CompanySettings } from '../../lib/data';
import type { Logo } from '../../lib/logo';
import { letterhead } from '../../lib/pdfHead';
import { ACCOUNTS, dmy, type Accounts, type Totals, type VatSummary } from './treuhand';

export interface TreuhandPdfInput {
  company: { name: string; address: string | null }; cs: CompanySettings | null; logo: Logo | null;
  from: string; to: string; label: string; by: string; created: string;
  totals: Totals; vat: VatSummary; notes: string[]; accounts: Accounts; usedAccounts: string[];
  files: [string, string][]; withFiles: boolean;
}

// Standardschrift von jsPDF kennt nur WinAnsi: Minus als «-», Tausender mit «’»
const money = (n: number) => { const [i, f] = Math.abs(n).toFixed(2).split('.'); return `${n < 0 ? '-' : ''}${i.replace(/\B(?=(\d{3})+(?!\d))/g, '’')}.${f}`; };
const plain = (s: string) => s.replace(/−/g, '-').replace(/[–—]/g, '-').replace(/[«»]/g, '"');
const NAVY: [number, number, number] = [18, 41, 74], MUTED: [number, number, number] = [90, 105, 125], SKY: [number, number, number] = [234, 242, 254];
const L = 20, R = 190;

export async function buildTreuhandPdf(o: TreuhandPdfInput): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  const cs = o.cs;
  const contact = [o.company.address, [cs?.phone, cs?.email].filter(Boolean).join(' · '), cs?.vat_no ? `MWST ${cs.vat_no}` : null].filter(Boolean) as string[];
  letterhead(doc, L, o.company, contact, o.logo);

  doc.setFont('helvetica', 'bold'); doc.setFontSize(20); doc.setTextColor(...NAVY); doc.text('Treuhand-Export', L, 84);
  doc.setFontSize(12); doc.text(plain(`${o.label} (${dmy(o.from)} bis ${dmy(o.to)})`), L, 91);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...MUTED);
  doc.text(plain(`Erstellt am ${o.created} von ${o.by} mit Trick2`), L, 97);

  let y = 108;
  const page = (need = 10) => { if (y > 282 - need) { doc.addPage(); y = 22; } };
  const head = (t: string) => { page(18); doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(...NAVY); doc.text(t, L, y); y += 6; };
  /** Tabelle mit Kopfzeile, Spalten rechtsbündig ausser der ersten */
  const table = (cols: { t: string; x: number }[], rows: string[][], bold: number[] = []) => {
    page(16);
    doc.setFillColor(...SKY); doc.rect(L, y - 4.4, R - L, 6.6, 'F');
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(...NAVY);
    cols.forEach((c, k) => doc.text(c.t, k ? c.x : L + 2, y, k ? { align: 'right' } : undefined));
    y += 6.4;
    rows.forEach((r, ri) => {
      page(); doc.setFont('helvetica', bold.includes(ri) ? 'bold' : 'normal'); doc.setFontSize(9.5);
      r.forEach((v, k) => { doc.setTextColor(...(k ? NAVY : NAVY)); doc.text(plain(v), k ? cols[k].x : L + 2, y, k ? { align: 'right' } : undefined); });
      doc.setDrawColor(226, 232, 240); doc.setLineWidth(0.2); doc.line(L, y + 2, R, y + 2);
      y += 6;
    });
    y += 4;
  };

  const t = o.totals;
  head('Zusammenfassung');
  const rows: string[][] = [
    ['Rechnungen', String(t.invoices.n), money(t.invoices.net), money(t.invoices.vat), money(t.invoices.total)],
    ['Zahlungseingänge', String(t.payments.n), '', '', money(t.payments.total)],
    [`Offene Posten per ${dmy(o.to)}`, String(t.open.n), '', '', money(t.open.total)],
    ['Ausgaben', String(t.expenses.n), money(t.expenses.net), money(t.expenses.vat), money(t.expenses.total)],
    ['Spesen ausbezahlt', String(t.claims.n), '', '', money(t.claims.total)],
    ['Löhne (freigegeben)', String(t.payslips.n), `Brutto ${money(t.payslips.gross)}`, `Abzüge ${money(t.payslips.deductions)}`, money(t.payslips.net)],
    ['Fahrzeugbelege', String(t.receipts.n), '', '', money(t.receipts.total)]
  ];
  table([{ t: 'Bereich', x: 0 }, { t: 'Anzahl', x: 88 }, { t: 'Netto', x: 124 }, { t: 'MWST', x: 156 }, { t: 'Total CHF', x: R - 2 }], rows);

  head('MWST (vereinbartes Entgelt, effektive Methode)');
  const v = o.vat;
  const vr: string[][] = [
    ...v.sales.map((r) => [`Umsatz ${r.rate} %`, money(r.base), money(r.tax)]),
    ...(v.salesFree ? [['Umsatz ohne MWST', money(v.salesFree), money(0)]] : []),
    ...v.input.map((r) => [`Vorsteuer ${r.rate} % (Ausgaben, Spesen)`, money(r.base), money(r.tax)]),
    ['Steuer abzüglich Vorsteuer', '', money(v.due)]
  ];
  table([{ t: 'Art', x: 0 }, { t: 'Betrag netto', x: 150 }, { t: 'Steuer CHF', x: R - 2 }], vr, [vr.length - 1]);
  page(10); doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...MUTED);
  const vatNote = doc.splitTextToSize('Mit Saldosteuersatz gilt nur der Umsatz. Vorsteuer aus Fahrzeugbelegen und Lieferantenrechnungen, die nicht als Ausgabe erfasst sind, fehlt hier.', R - L) as string[];
  doc.text(vatNote, L, y); y += vatNote.length * 4 + 6;

  head('Hinweise');
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(...NAVY);
  for (const n of o.notes) {
    const lines = doc.splitTextToSize(plain(n), R - L - 6) as string[];
    page(lines.length * 4.6 + 2);
    doc.setFillColor(37, 99, 235); doc.circle(L + 1.2, y - 1.2, 0.8, 'F');
    doc.text(lines, L + 5, y); y += lines.length * 4.6 + 1.6;
  }
  y += 4;

  head('Inhalt des ZIP');
  table([{ t: 'Datei', x: 0 }, { t: 'Inhalt', x: R - 2 }], o.files.map(([f, d]) => [f, d]));
  if (!o.withFiles) { doc.setFontSize(8.5); doc.setTextColor(...MUTED); doc.text('Ohne Belegdateien exportiert.', L, y); y += 8; }

  head('Konten im Buchungsjournal');
  const used = ACCOUNTS.filter((a) => o.usedAccounts.includes(a.key));
  table([{ t: 'Konto', x: 0 }, { t: 'Bezeichnung', x: R - 2 }], used.map((a) => [o.accounts[a.key], a.label]));

  const pages = doc.getNumberOfPages();
  for (let k = 1; k <= pages; k++) {
    doc.setPage(k); doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...MUTED);
    doc.text(plain(`${o.company.name} · Treuhand-Export ${o.label}`), L, 290); doc.text(`Seite ${k} von ${pages}`, R, 290, { align: 'right' });
  }
  return doc.output('blob');
}
