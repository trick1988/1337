// Vorschlag für Betreff und Text, wenn ein Beleg per E-Mail geht (Rechnung, Offerte, Zahlungserinnerung).
// Im Dialog frei änderbar.
import type { CompanySettings, Customer, Invoice, MailKind } from '../../lib/data';
import { chf, dateCH, localISO } from '../../lib/format';

/** Neue Frist der Zahlungserinnerung: 10 Tage ab heute (wie im PDF) */
export function remindDue(now = new Date()): string {
  return localISO(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 10));
}

/** Anrede: bei Privatkunden der Name, bei Firmen und Verwaltungen die Kontaktperson, sonst nur «Guten Tag» */
export function greeting(c: Pick<Customer, 'kind' | 'name' | 'contact'> | null): string {
  const who = !c ? '' : c.kind === 'privat' ? c.name : c.contact ?? '';
  return who.trim() ? `Guten Tag ${who.trim()}` : 'Guten Tag';
}

/** Dateiname des Anhangs, z. B. «Rechnung-R-2026-0042.pdf», «Zahlungserinnerung-…», «Mahnung-1-…» (1. Mahnung) */
export const mailFileName = (kind: MailKind, number: string, level = 1) =>
  `${kind === 'erinnerung' ? (level >= 2 ? `Mahnung-${level - 1}` : 'Zahlungserinnerung') : kind === 'offerte' ? 'Offerte' : 'Rechnung'}-${number}.pdf`;

/** Erinnerung oder Mahnung im E-Mail-Text: Stufe, neue Frist, Mahngebühren bis zu dieser Stufe, bereits bezahlt */
export interface MailDunning { level: 1 | 2 | 3; due: string; fees: number; paid: number }

export function mailDefaults(o: {
  kind: MailKind; inv: Pick<Invoice, 'number' | 'title' | 'date' | 'due_date'>; total: number;
  customer: Pick<Customer, 'kind' | 'name' | 'contact'> | null; settings: CompanySettings | null; company: string; now?: Date;
  dunning?: MailDunning | null;
}): { subject: string; text: string } {
  const { kind, inv } = o;
  const sender = (o.settings?.mail_name || o.company).trim();
  const sign = ['Freundliche Grüsse', sender, o.settings?.phone ?? ''].filter(Boolean).join('\n');
  const title = inv.title?.trim() ? ` – ${inv.title.trim()}` : '';
  const hello = greeting(o.customer);
  if (kind === 'erinnerung') {
    const d = o.dunning ?? { level: 1, due: remindDue(o.now), fees: 0, paid: 0 };
    const open = Math.round((o.total + d.fees - d.paid) * 100) / 100;
    const what = d.paid > 0 ? `Von unserer Rechnung ${inv.number} vom ${dateCH(inv.date)} über ${chf(o.total)} sind noch ${chf(open)} offen.` : `Unsere Rechnung ${inv.number} vom ${dateCH(inv.date)} über ${chf(o.total)} ist noch offen.`;
    const fee = d.fees > 0 ? ` (inklusive ${chf(d.fees)} Mahngebühren)` : '';
    const paidNote = 'Falls Sie bereits bezahlt haben, betrachten Sie diese E-Mail bitte als gegenstandslos.';
    if (d.level === 1) {
      return {
        subject: `Zahlungserinnerung zu Rechnung ${inv.number}`,
        text: `${hello}\n\n${what} Vielleicht ist sie untergegangen.\n\nBitte überweisen Sie den ${d.paid > 0 || d.fees > 0 ? `offenen Betrag von ${chf(open)}${fee}` : 'Betrag'} bis ${dateCH(d.due)}. Die Zahlungserinnerung mit dem QR-Zahlteil finden Sie im Anhang.\n\n${paidNote}\n\n${sign}`
      };
    }
    if (d.level === 2) {
      return {
        subject: `1. Mahnung zu Rechnung ${inv.number}`,
        text: `${hello}\n\nTrotz unserer Zahlungserinnerung ist die Rechnung ${inv.number} vom ${dateCH(inv.date)} über ${chf(o.total)} noch nicht bezahlt.\n\nBitte überweisen Sie den offenen Betrag von ${chf(open)}${fee} bis spätestens ${dateCH(d.due)}. Die Mahnung mit dem QR-Zahlteil finden Sie im Anhang.\n\n${paidNote}\n\n${sign}`
      };
    }
    return {
      subject: `2. Mahnung zu Rechnung ${inv.number}`,
      text: `${hello}\n\nLeider haben wir trotz Erinnerung und Mahnung noch keine Zahlung für die Rechnung ${inv.number} vom ${dateCH(inv.date)} erhalten.\n\nWir bitten Sie letztmals, den offenen Betrag von ${chf(open)}${fee} bis ${dateCH(d.due)} zu überweisen. Erhalten wir bis dahin keine Zahlung, leiten wir ohne weitere Mitteilung die Betreibung ein. Die Mahnung mit dem QR-Zahlteil finden Sie im Anhang.\n\n${paidNote}\n\n${sign}`
    };
  }
  if (kind === 'offerte') {
    return {
      subject: `Offerte ${inv.number}${title}`,
      text: `${hello}\n\nVielen Dank für Ihre Anfrage. Im Anhang erhalten Sie unsere Offerte ${inv.number}${inv.due_date ? `, gültig bis ${dateCH(inv.due_date)}` : ''}.\n\nGerne erwarten wir Ihre Rückmeldung. Bei Fragen sind wir für Sie da.\n\n${sign}`
    };
  }
  return {
    subject: `Rechnung ${inv.number}${title}`,
    text: `${hello}\n\nVielen Dank für Ihren Auftrag. Im Anhang erhalten Sie unsere Rechnung ${inv.number} über ${chf(o.total)}${inv.due_date ? `, zahlbar bis ${dateCH(inv.due_date)}` : ''}.\n\nBei Fragen sind wir gerne für Sie da.\n\n${sign}`
  };
}

/** Empfänger aus dem Eingabefeld: getrennt durch Komma, Strichpunkt oder Leerzeichen */
export const splitRecipients = (s: string) => [...new Set(s.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean))];
