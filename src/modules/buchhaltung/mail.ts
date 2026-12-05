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

/** Dateiname des Anhangs, z. B. «Rechnung-R-2026-0042.pdf» */
export const mailFileName = (kind: MailKind, number: string) =>
  `${kind === 'erinnerung' ? 'Zahlungserinnerung' : kind === 'offerte' ? 'Offerte' : 'Rechnung'}-${number}.pdf`;

export function mailDefaults(o: {
  kind: MailKind; inv: Pick<Invoice, 'number' | 'title' | 'date' | 'due_date'>; total: number;
  customer: Pick<Customer, 'kind' | 'name' | 'contact'> | null; settings: CompanySettings | null; company: string; now?: Date;
}): { subject: string; text: string } {
  const { kind, inv } = o;
  const sender = (o.settings?.mail_name || o.company).trim();
  const sign = ['Freundliche Grüsse', sender, o.settings?.phone ?? ''].filter(Boolean).join('\n');
  const title = inv.title?.trim() ? ` – ${inv.title.trim()}` : '';
  const hello = greeting(o.customer);
  if (kind === 'erinnerung') {
    return {
      subject: `Zahlungserinnerung zu Rechnung ${inv.number}`,
      text: `${hello}\n\nUnsere Rechnung ${inv.number} vom ${dateCH(inv.date)} über ${chf(o.total)} ist noch offen. Vielleicht ist sie untergegangen.\n\nBitte überweisen Sie den Betrag bis ${dateCH(remindDue(o.now))}. Die Zahlungserinnerung mit dem QR-Zahlteil finden Sie im Anhang.\n\nFalls Sie bereits bezahlt haben, betrachten Sie diese E-Mail bitte als gegenstandslos.\n\n${sign}`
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
