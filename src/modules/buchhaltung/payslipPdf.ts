// Lohnabrechnung als PDF (A4). jsPDF wird erst hier geladen. Entsteht im Browser aus der gespeicherten Abrechnung.
import type { CompanySettings, PaySettings, Payslip } from '../../lib/data';
import { dateCH, localISO } from '../../lib/format';
import type { Logo } from '../../lib/logo';
import { ADDRESS_Y, letterhead } from '../../lib/pdfHead';
import { intervalLabel, monthLabel, monthShort, ym } from './payroll';

export interface PayslipPdfInput {
  slip: Payslip;
  person: { full_name: string; job_title?: string | null };
  settings?: Pick<PaySettings, 'ahv_no' | 'iban'> | null;
  company: { name: string; address: string | null };
  cs?: CompanySettings | null;
  logo?: Logo | null;
}

// Standardschrift von jsPDF kennt nur WinAnsi: Minus als «-», Tausender mit «’»
const money = (n: number) => { const [i, f] = Math.abs(n).toFixed(2).split('.'); return `${n < 0 ? '-' : ''}${i.replace(/\B(?=(\d{3})+(?!\d))/g, '’')}.${f}`; };
const num = (n: number) => n.toLocaleString('de-CH', { maximumFractionDigits: 2 }).replace(/’/g, '’');
const plain = (s: string) => s.replace(/−/g, '-').replace(/[–—]/g, '-');
const NAVY: [number, number, number] = [18, 41, 74], MUTED: [number, number, number] = [90, 105, 125];

export async function buildPayslipPdf(o: PayslipPdfInput): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  const { slip, cs } = o;
  const info = slip.info ?? {};
  const M = ym(slip.month);
  const L = 20, R = 190;

  // Absender: Logo oben links, Firmenname und Kontakt auf Höhe der Empfängeradresse
  const contact = [o.company.address, [cs?.phone, cs?.email].filter(Boolean).join(' · '), cs?.website].filter(Boolean) as string[];
  letterhead(doc, L, o.company, contact, o.logo);

  // Empfänger
  doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(...MUTED); doc.text('Persönlich / vertraulich', 118, ADDRESS_Y - 5);
  doc.setFontSize(10.5); doc.setTextColor(...NAVY); doc.setFont('helvetica', 'bold'); doc.text(o.person.full_name, 118, ADDRESS_Y);
  doc.setFont('helvetica', 'normal'); if (o.person.job_title) doc.text(o.person.job_title, 118, ADDRESS_Y + 5);

  // Titel und Angaben
  doc.setFont('helvetica', 'bold'); doc.setFontSize(20); doc.setTextColor(...NAVY); doc.text(`Lohnabrechnung ${monthLabel(M)}`, L, 88);
  doc.setFontSize(10); doc.setFont('helvetica', 'normal');
  const meta: [string, string][] = [
    ['Mitarbeiter/in', o.person.full_name],
    ['Lohnart', info.pay_type === 'stunde' ? `Stundenlohn${info.hourly_rate ? ` Fr. ${money(info.hourly_rate)}` : ''}` : 'Monatslohn'],
    ...(info.workload && info.workload < 100 ? [['Pensum', `${num(info.workload)} %`] as [string, string]] : []),
    ...(info.hours != null ? [['Arbeitsstunden', `${num(info.hours)} Std.`] as [string, string]] : []),
    ...(o.settings?.ahv_no ? [['AHV-Nr.', o.settings.ahv_no] as [string, string]] : []),
    ['Datum', dateCH(slip.released_at ?? localISO(new Date()))]
  ];
  let y = 96;
  for (const [k, v] of meta) { doc.setTextColor(...MUTED); doc.text(k, L, y); doc.setTextColor(...NAVY); doc.text(v, L + 38, y); y += 5; }

  // Zeilen
  y += 5;
  doc.setFillColor(234, 242, 254); doc.rect(L, y - 4.5, R - L, 7, 'F');
  doc.setFontSize(8.5); doc.setFont('helvetica', 'bold'); doc.setTextColor(...NAVY);
  doc.text('Bezeichnung', L + 2, y); doc.text('Basis', 132, y, { align: 'right' }); doc.text('Satz', 154, y, { align: 'right' }); doc.text('Betrag Fr.', R - 2, y, { align: 'right' });
  doc.setFont('helvetica', 'normal'); y += 7;
  const page = (need = 8) => { if (y > 280 - need) { doc.addPage(); y = 22; } };
  const row = (text: string, amount: number, base?: string, rate?: string) => {
    page(); doc.setFontSize(9.5); doc.setTextColor(...NAVY);
    const t = doc.splitTextToSize(plain(text), 88) as string[];
    doc.text(t, L + 2, y);
    doc.setTextColor(...MUTED); if (base) doc.text(base, 132, y, { align: 'right' }); if (rate) doc.text(rate, 154, y, { align: 'right' });
    doc.setTextColor(...NAVY); doc.text(money(amount), R - 2, y, { align: 'right' });
    y += Math.max(1, t.length) * 4.6 + 1;
  };
  const total = (label: string, amount: number, big = false) => {
    page(10); doc.setDrawColor(200, 210, 225); doc.setLineWidth(0.2); doc.line(L, y - 3.6, R, y - 3.6);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(big ? 12 : 10); doc.setTextColor(...NAVY);
    doc.text(label, L + 2, y + (big ? 1 : 0)); doc.text(money(amount), R - 2, y + (big ? 1 : 0), { align: 'right' });
    doc.setFont('helvetica', 'normal'); y += big ? 9 : 7.5;
  };
  const baseOf = (b?: number | null, unit?: string | null) => (b == null ? undefined : unit ? `${num(b)} ${unit}` : money(b));
  const rateOf = (r?: number | null, unit?: string | null) => (r == null ? undefined : unit ? money(r) : `${num(r)} %`);
  const lohn = slip.lines.filter((l) => l.kind === 'lohn'), abz = slip.lines.filter((l) => l.kind === 'abzug'), sp = slip.lines.filter((l) => l.kind === 'spesen');
  for (const l of lohn) row(l.text, l.amount, baseOf(l.base, l.unit), rateOf(l.rate, l.unit));
  total('Bruttolohn', slip.gross);
  for (const l of abz) row(l.text, -l.amount, baseOf(l.base, l.unit), rateOf(l.rate, l.unit));
  if (abz.length) total('Total Abzüge', -slip.deductions);
  if (sp.length) {
    total('Nettolohn', slip.gross - slip.deductions);
    for (const l of sp) row(l.text, l.amount);
  }
  y += 1;
  doc.setFillColor(234, 242, 254); doc.rect(L, y - 5.5, R - L, 9, 'F');
  total('Auszahlung', slip.net, true);
  if (o.settings?.iban) { doc.setFontSize(9); doc.setTextColor(...MUTED); doc.text(`Auszahlung auf ${o.settings.iban.replace(/(.{4})/g, '$1 ').trim()}`, L + 2, y - 2); y += 4; }

  // Provision im Detail
  const c = info.commission;
  if (c) {
    y += 4; page(30);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10.5); doc.setTextColor(...NAVY); doc.text('Provision', L, y); y += 5;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...MUTED);
    const rule = `${num(c.rate)} % auf dem Umsatz über Fr. ${money(c.threshold)} pro Monat (${c.gross ? 'mit' : 'ohne'} MWST), ${c.basis === 'zahlung' ? 'sobald der Kunde bezahlt hat' : 'ab Rechnungsstellung'}, Auszahlung ${intervalLabel(c.interval)}.`;
    const rl = doc.splitTextToSize(rule, R - L) as string[]; doc.text(rl, L, y); y += rl.length * 4 + 2;
    if (c.months.length) {
      doc.setFont('helvetica', 'bold'); doc.setTextColor(...NAVY);
      doc.text('Monat', L + 2, y); doc.text('Umsatz', 92, y, { align: 'right' }); doc.text('Provision', 122, y, { align: 'right' }); doc.text('bereits bezahlt', 156, y, { align: 'right' }); doc.text('jetzt', R - 2, y, { align: 'right' });
      doc.setFont('helvetica', 'normal'); y += 4.6;
      for (const m of c.months) {
        page(); doc.setTextColor(...NAVY);
        doc.text(monthShort(m.month), L + 2, y); doc.text(money(m.revenue), 92, y, { align: 'right' }); doc.text(money(m.commission), 122, y, { align: 'right' });
        doc.text(m.paid_before ? money(m.paid_before) : '–', 156, y, { align: 'right' }); doc.text(money(m.amount), R - 2, y, { align: 'right' });
        y += 4.4;
      }
    }
    if (c.accrued > 0) { doc.setTextColor(...MUTED); doc.text(`Aufgelaufen, noch nicht ausbezahlt: Fr. ${money(c.accrued)}${c.next_payout ? ` (Auszahlung mit dem Lohn ${monthLabel(c.next_payout)})` : ''}`, L + 2, y); y += 4.6; }
  }

  // Ferien und Überstunden
  if (info.vacation || info.overtime != null) {
    y += 4; page(16);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10.5); doc.setTextColor(...NAVY); doc.text('Ferien und Überstunden', L, y); y += 5;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
    const v = info.vacation;
    if (v) { doc.text(`Ferien ${v.year}: Anspruch ${num(v.entitlement + v.correction)} Tage, bezogen ${num(v.taken)} Tage, Rest ${num(v.rest)} Tage (Stand Ende ${monthLabel(M)})`, L + 2, y); y += 4.6; }
    if (info.overtime != null) { doc.text(`Überstunden-Saldo: ${num(info.overtime)} Std.`, L + 2, y); y += 4.6; }
  }
  if (info.text) {
    y += 4; page(12); doc.setFontSize(9); doc.setTextColor(...MUTED);
    const t = doc.splitTextToSize(plain(info.text), R - L) as string[]; doc.text(t, L, y); y += t.length * 4.2;
  }
  doc.setFontSize(7.5); doc.setTextColor(...MUTED); doc.text('Erstellt mit Trick2', L, 290);
  return doc.output('blob');
}
