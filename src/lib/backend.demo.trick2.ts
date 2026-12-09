// Demo: Rechnungen von Trick2 an die Firmen, dieselben Regeln wie 0021_trick2_rechnungen.sql. Der Versand ist nur simuliert.
import { LICENSE_PRICE, type Backend, type Trick2Billing, type Trick2Contact, type Trick2Invoice } from './types';
import { localISO } from './format';
import { validMail, validMailHost } from './data';

type T2Api = Pick<Backend, 'getTrick2Billing' | 'saveTrick2Billing' | 'setTrick2MailPassword' | 'trick2MailPasswordSet' | 'testTrick2Mail'
  | 'trick2BillingContact' | 'listTrick2Invoices' | 'createTrick2Invoice' | 'setTrick2InvoiceStatus' | 'sendTrick2Invoice'>;

export interface T2Store { billing: Trick2Billing; invoices: Trick2Invoice[]; pw: boolean }

interface Ctx {
  /** Speicher der Demo (wird beim ersten Gebrauch angelegt) */
  store: () => { t2?: T2Store; seq: number };
  isSuper: () => boolean;
  save: () => void;
  actor: () => string;
  /** Firma mit Lizenzen, Preis und Rechnungsadresse; wirft, wenn es sie nicht gibt */
  company: (id: string) => { id: string; name: string; license_count: number; price_per_license: number };
  contact: (id: string) => Trick2Contact;
  done: () => Promise<void>;
  wait: () => Promise<void>;
}

const fail = (m: string): never => { throw new Error(m); };
const r2 = (n: number) => Math.round(n * 100 + Number.EPSILON * 100) / 100;
const r05 = (n: number) => Math.round(n * 20 + Number.EPSILON * 20) / 20;
const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return localISO(d); };
/** Erster Tag des Monats und letzter Tag nach months Monaten */
function period(from: string, months: number) {
  const d = new Date(from + 'T12:00:00');
  const a = new Date(d.getFullYear(), d.getMonth(), 1, 12);
  const b = new Date(d.getFullYear(), d.getMonth() + months, 0, 12);
  return { from: localISO(a), to: localISO(b) };
}
const clean = (s: unknown, max: number) => String(s ?? '').replace(/[\u0000-\u001f\u007f<>]+/g, ' ').trim().slice(0, max);

/** Beispielangaben der Demo: erfundene Adresse, IBAN aus den Beispielen der Schweizer Banken */
const DEMO_BILLING: Trick2Billing = {
  name: 'Trick2', street: 'Beispielweg 1', zip: '8000', city: 'Zürich', email: 'info@trick2.com', phone: '', website: 'trick2.com',
  iban: 'CH9300762011623852957', vat_no: 'CHE-123.456.789 MWST', vat_rate: 8.1, payment_days: 30,
  smtp_host: 'asmtp.mail.hostpoint.ch', smtp_port: 465, smtp_user: 'info@trick2.com', mail_bcc: true
};

export function demoTrick2(ctx: Ctx): T2Api {
  const st = (): T2Store => {
    const s = ctx.store();
    if (!s.t2) {
      s.t2 = { billing: { ...DEMO_BILLING }, invoices: [], pw: true };
      // Zwei frühere Rechnungen als Beispiel: Wachdienst (bezahlt) und Facility (versendet)
      const today = localISO(new Date());
      type To = Pick<Trick2Invoice, 'to_name' | 'to_contact' | 'to_street' | 'to_zip' | 'to_city' | 'to_email'>;
      const mk = (cid: string, to: To, n: number, back: number, months: number, lic: number, status: Trick2Invoice['status']) => {
        const date = addDays(today, -back), p = period(date, months);
        const net = r2(lic * LICENSE_PRICE * months), vat = r2(net * 8.1 / 100);
        s.t2!.invoices.push({ id: 't2i' + n, number: `T2-${date.slice(0, 4)}-00${n}`, company_id: cid, ...to, date, due_date: addDays(date, 30),
          period_from: p.from, period_to: p.to, months, licenses: lic, price: LICENSE_PRICE, vat_rate: 8.1, net, vat, total: r05(net + vat), status,
          sent_at: date + 'T09:12:00Z', sent_to: to.to_email, paid_at: status === 'bezahlt' ? addDays(date, 12) : null, created_by_name: 'Trick2 Inhaber', created_at: date + 'T09:10:00Z' });
      };
      mk('c2', { to_name: 'Wachdienst Beispiel GmbH', to_contact: 'Petra Kunz', to_street: 'Bahnhofstrasse 5', to_zip: '8400', to_city: 'Winterthur', to_email: 'petra.kunz@wachdienst-beispiel.ch' }, 1, 40, 12, 42, 'bezahlt');
      mk('c5', { to_name: 'Facility Demo AG', to_contact: 'Mirjam Arnold', to_street: 'Industriestrasse 12', to_zip: '8604', to_city: 'Volketswil', to_email: 'mirjam.arnold@facility-demo.ch' }, 2, 9, 3, 15, 'versendet');
      ctx.save();
    }
    return s.t2;
  };
  const sup = () => { if (!ctx.isSuper()) fail('Nicht erlaubt.'); };
  const mailReady = () => {
    const b = st().billing;
    if (!validMail(b.email)) fail('Bitte unter «Rechnungen» die Absender-E-Mail von Trick2 angeben.');
    if (!st().pw) fail(`Bitte unter «Rechnungen» das Passwort des Postfachs ${b.email} speichern.`);
    return b;
  };

  return {
    async getTrick2Billing() { await ctx.wait(); sup(); return { ...st().billing }; },
    async saveTrick2Billing(patch) {
      sup();
      const b = { ...st().billing, ...patch };
      b.iban = String(b.iban ?? '').replace(/\s+/g, '').toUpperCase();
      b.email = String(b.email ?? '').trim().toLowerCase();
      b.smtp_host = String(b.smtp_host ?? '').trim().toLowerCase();
      const texts = [b.name, b.street, b.zip, b.city, b.phone, b.website, b.vat_no];
      if (!b.name.trim() || b.name.length > 70 || b.street.length > 70 || b.zip.length > 16 || b.city.length > 35 || b.phone.length > 40 || b.website.length > 100 || b.vat_no.length > 40
        || texts.some((t) => /[\r\n<>]/.test(t))) fail('Bitte die Angaben von Trick2 prüfen (Name 1–70 Zeichen, keine Zeilenumbrüche).');
      if (!validMail(b.email)) fail('Bitte eine gültige E-Mail-Adresse angeben.');
      if (b.iban && !/^(CH|LI)\d{2}[0-9A-Z]{17}$/.test(b.iban)) fail('Bitte eine Schweizer IBAN angeben (CH oder LI, 21 Zeichen).');
      if (!(b.vat_rate >= 0 && b.vat_rate <= 30) || !(b.payment_days >= 0 && b.payment_days <= 120)) fail('MWST 0 bis 30 %, Zahlungsfrist 0 bis 120 Tage.');
      if (!validMailHost(b.smtp_host) || ![465, 587].includes(b.smtp_port) || !b.smtp_user.trim() || b.smtp_user.length > 200) fail('Bitte die Angaben zum Postfach prüfen.');
      st().billing = b;
      await ctx.done();
    },
    async setTrick2MailPassword(pw) {
      sup();
      if (pw && (pw.length > 200 || /[\r\n]/.test(pw))) fail('Das Passwort ist zu lang oder enthält einen Zeilenumbruch.');
      st().pw = !!pw;
      await ctx.done();
      return st().pw;
    },
    async trick2MailPasswordSet() { await ctx.wait(); return ctx.isSuper() && st().pw; },
    async testTrick2Mail() {
      sup(); const b = mailReady(); await ctx.wait();
      return { from: b.email, to: [b.email], bcc: false, demo: true };
    },
    async trick2BillingContact(cid) { await ctx.wait(); sup(); ctx.company(cid); return ctx.contact(cid); },
    async listTrick2Invoices(cid) {
      await ctx.wait(); sup();
      return st().invoices.filter((i) => !cid || i.company_id === cid).map((i) => ({ ...i }))
        .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number));
    },
    async createTrick2Invoice(i) {
      sup();
      const b = st().billing;
      if (!b.iban || !b.street.trim() || !b.zip.trim() || !b.city.trim()) fail('Bitte zuerst unter «Rechnungen» die Angaben von Trick2 erfassen: Adresse und IBAN (für den QR-Zahlteil).');
      const c = ctx.company(i.company_id);
      if (![1, 3, 6, 12].includes(i.months)) fail('Bitte 1, 3, 6 oder 12 Monate wählen.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(i.from)) fail('Bitte einen gültigen Beginn wählen.');
      const lic = i.licenses ?? c.license_count, pr = i.price ?? c.price_per_license;
      if (!Number.isInteger(lic) || lic < 1 || lic > 500) fail('Bitte 1 bis 500 Lizenzen verrechnen.');
      if (!(pr >= 0 && pr <= 10000)) fail('Bitte einen gültigen Preis angeben.');
      const to = { name: clean(i.to.name || c.name, 70), contact: clean(i.to.contact, 70), street: clean(i.to.street, 70), zip: clean(i.to.zip, 16), city: clean(i.to.city, 35), email: String(i.to.email ?? '').trim().toLowerCase() };
      if (!to.name) fail('Bitte den Namen der Firma angeben.');
      if (!to.street || !to.zip || !to.city) fail('Bitte die Rechnungsadresse der Firma vollständig angeben (Strasse, PLZ und Ort).');
      if (to.email && !validMail(to.email)) fail('Bitte eine gültige E-Mail-Adresse angeben.');
      const today = localISO(new Date()), y = today.slice(0, 4), p = period(i.from, i.months);
      const n = Math.max(0, ...st().invoices.filter((x) => x.number.startsWith(`T2-${y}-`)).map((x) => Number(x.number.slice(8)) || 0)) + 1;
      const net = r2(lic * pr * i.months), vat = r2(net * b.vat_rate / 100);
      const row: Trick2Invoice = {
        id: 't2i' + ++ctx.store().seq, number: `T2-${y}-${String(n).padStart(3, '0')}`, company_id: c.id,
        to_name: to.name, to_contact: to.contact, to_street: to.street, to_zip: to.zip, to_city: to.city, to_email: to.email,
        date: today, due_date: addDays(today, b.payment_days), period_from: p.from, period_to: p.to, months: i.months, licenses: lic, price: pr,
        vat_rate: b.vat_rate, net, vat, total: r05(net + vat), status: 'offen', sent_at: null, sent_to: null, paid_at: null,
        created_by_name: ctx.actor(), created_at: new Date().toISOString()
      };
      st().invoices.push(row);
      await ctx.done();
      return { ...row };
    },
    async setTrick2InvoiceStatus(id, status, paid) {
      sup();
      if (!['offen', 'versendet', 'bezahlt', 'storniert'].includes(status)) fail('Unbekannter Status.');
      const r = st().invoices.find((x) => x.id === id) ?? fail('Rechnung nicht gefunden.');
      r.status = status;
      r.paid_at = status === 'bezahlt' ? paid || localISO(new Date()) : null;
      await ctx.done();
    },
    async sendTrick2Invoice(input) {
      sup(); const b = mailReady();
      const r = st().invoices.find((x) => x.id === input.invoice_id) ?? fail('Rechnung nicht gefunden.');
      if (r.status === 'storniert') fail('Diese Rechnung ist storniert.');
      const to = [...new Set(input.to.map((x) => x.trim().toLowerCase()).filter(Boolean))];
      if (!to.length) fail('Bitte eine Empfänger-Adresse angeben.');
      if (to.length > 5) fail('Höchstens 5 Empfänger.');
      const bad = to.find((a) => !validMail(a));
      if (bad) fail(`«${bad}» ist keine gültige E-Mail-Adresse.`);
      if (!input.subject.trim() || input.subject.length > 200 || /[\r\n]/.test(input.subject)) fail('Bitte einen Betreff angeben (höchstens 200 Zeichen, eine Zeile).');
      if (!input.text.trim()) fail('Bitte eine Nachricht schreiben.');
      if (!input.pdf.size) fail('Das PDF fehlt.');
      await ctx.wait();
      Object.assign(r, { sent_at: new Date().toISOString(), sent_to: to.join(', '), status: r.status === 'offen' ? 'versendet' : r.status });
      await ctx.done();
      return { from: b.email, to, bcc: b.mail_bcc && !to.includes(b.email), demo: true };
    }
  };
}
