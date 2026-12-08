// Zahlungseingang aus der Bank: camt.054 (Gutschriftsanzeige), camt.053 (Kontoauszug) und camt.052 (Kontobericht)
// nach ISO 20022 / Swiss Payment Standards. Liest nur Gutschriften (CRDT) und ordnet sie über die Referenz
// (QR-Referenz oder RF-Referenz aus der Rechnungsnummer) den Rechnungen zu. Ohne Bibliothek, läuft im Browser und in Node.
import type { InvoiceLine } from '../../lib/data';
import { qrReference, scorReference, totals } from './invoice';

// ---------- Kleiner XML-Leser (nur was camt braucht: Elemente, Attribute, Text) ----------
export interface XNode { name: string; attrs: Record<string, string>; kids: XNode[]; text: string }
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) =>
  e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e.toLowerCase()] ?? _);
const local = (n: string) => n.slice(n.indexOf(':') + 1);

/** Liest wohlgeformtes XML; Namensräume werden weggelassen (camt.054.001.04 bis .08 haben dieselben Namen) */
export function parseXml(src: string): XNode {
  const root: XNode = { name: '#root', attrs: {}, kids: [], text: '' };
  const stack = [root];
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<(\/?)([^\s>/]+)([^>]*?)(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const top = stack[stack.length - 1];
    if (m[1] != null) { top.text += m[1]; continue; }
    if (m[6] != null) { top.text += unescape(m[6]); continue; }
    if (!m[3]) continue; // Kommentar, Verarbeitungsanweisung, DOCTYPE
    if (m[2]) {
      if (stack.length < 2 || local(m[3]) !== top.name) throw new Error('Die Datei ist kein gültiges XML.');
      stack.pop(); continue;
    }
    const attrs: Record<string, string> = {};
    m[4].replace(/([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g, (_, k: string, _v: string, a?: string, b?: string) => { attrs[local(k)] = unescape(a ?? b ?? ''); return ''; });
    const node: XNode = { name: local(m[3]), attrs, kids: [], text: '' };
    top.kids.push(node);
    if (!m[5]) stack.push(node);
  }
  if (stack.length !== 1) throw new Error('Die Datei ist kein gültiges XML.');
  return root;
}
/** Kind über einen Pfad «A/B/C» (erstes passendes) */
export function child(n: XNode | undefined, path: string): XNode | undefined {
  let cur = n;
  for (const p of path.split('/')) { cur = cur?.kids.find((k) => k.name === p); if (!cur) return undefined; }
  return cur;
}
export const all = (n: XNode | undefined, name: string) => (n?.kids ?? []).filter((k) => k.name === name);
const txt = (n: XNode | undefined, path: string) => child(n, path)?.text.trim() ?? '';
/** Alle Nachkommen mit diesem Namen (Tiefensuche) */
function deep(n: XNode, name: string, out: XNode[] = []) { for (const k of n.kids) { if (k.name === name) out.push(k); else deep(k, name, out); } return out; }

// ---------- camt lesen ----------
export interface BankCredit {
  key: string;           // eindeutig pro Gutschrift (gegen doppeltes Einlesen)
  date: string;          // Buchungsdatum JJJJ-MM-TT
  amount: number;
  currency: string;
  reference: string;     // QR- oder RF-Referenz ohne Leerzeichen, sonst ''
  refType: 'QRR' | 'SCOR' | '';
  debtor: string;        // Name der Zahlerin / des Zahlers
  message: string;       // Mitteilung (unstrukturiert)
  account: string;       // eigenes Konto (IBAN), falls angegeben
}
export interface CamtResult { kind: 'camt.054' | 'camt.053' | 'camt.052'; credits: BankCredit[]; skipped: number }

const cleanRef = (s: string) => s.replace(/\s+/g, '').toUpperCase();
const day = (n: XNode | undefined) => (txt(n, 'Dt') || txt(n, 'DtTm')).slice(0, 10);
const num = (s: string) => { const v = Number(s); return Number.isFinite(v) ? Math.round(v * 100) / 100 : NaN; };
function refType(ref: string, cd: string): BankCredit['refType'] {
  if (!ref) return '';
  if (/^RF\d{2}[0-9A-Z]{1,21}$/.test(ref) || cd === 'SCOR') return 'SCOR';
  if (/^\d{27}$/.test(ref) || cd === 'QRR') return 'QRR';
  return '';
}

/** Liest eine camt-Datei (054, 053 oder 052). Belastungen, vorgemerkte und stornierte Buchungen werden übersprungen. */
export function parseCamt(xml: string): CamtResult {
  const doc = parseXml(xml.replace(/^﻿/, ''));
  const top = child(doc, 'Document');
  const body = top?.kids[0];
  const kind = body?.name === 'BkToCstmrDbtCdtNtfctn' ? 'camt.054' : body?.name === 'BkToCstmrStmt' ? 'camt.053' : body?.name === 'BkToCstmrAcctRpt' ? 'camt.052' : null;
  if (!body || !kind) throw new Error('Das ist keine camt-Datei der Bank (camt.054, camt.053 oder camt.052).');
  const credits: BankCredit[] = [];
  let skipped = 0;
  for (const part of body.kids.filter((k) => k.name === 'Ntfctn' || k.name === 'Stmt' || k.name === 'Rpt')) {
    const account = cleanRef(txt(part, 'Acct/Id/IBAN'));
    all(part, 'Ntry').forEach((e, ei) => {
      const status = txt(e, 'Sts/Cd') || txt(e, 'Sts');
      const rev = txt(e, 'RvslInd') === 'true';
      if (txt(e, 'CdtDbtInd') !== 'CRDT' || (status && status !== 'BOOK') || rev) { skipped++; return; }
      const date = day(child(e, 'BookgDt')) || day(child(e, 'ValDt'));
      const entryAmt = child(e, 'Amt');
      const txs = deep(e, 'TxDtls');
      const entryRef = txt(e, 'AcctSvcrRef') || txt(e, 'NtryRef');
      const list = txs.length ? txs : [undefined];
      list.forEach((t, ti) => {
        if (t && txt(t, 'CdtDbtInd') === 'DBIT') { skipped++; return; }
        const amtNode = (t && (child(t, 'Amt') ?? child(t, 'AmtDtls/TxAmt/Amt') ?? child(t, 'AmtDtls/InstdAmt/Amt'))) || entryAmt;
        const amount = num(amtNode?.text.trim() ?? '');
        if (!(amount > 0)) { skipped++; return; }
        const cri = t ? deep(t, 'CdtrRefInf')[0] : undefined;
        const reference = cleanRef(txt(cri, 'Ref'));
        const cd = txt(cri, 'Tp/CdOrPrtry/Prtry') || txt(cri, 'Tp/CdOrPrtry/Cd');
        const dbtr = t ? (child(t, 'RltdPties/Dbtr/Pty') ?? child(t, 'RltdPties/Dbtr')) : undefined;
        const message = t ? all(child(t, 'RmtInf'), 'Ustrd').map((u) => u.text.trim()).filter(Boolean).join(' ') : '';
        const txRef = t ? (txt(t, 'Refs/AcctSvcrRef') || txt(t, 'Refs/EndToEndId').replace(/^NOTPROVIDED$/i, '')) : '';
        const key = [kind === 'camt.054' ? 'n' : 's', account, date, entryRef || `e${ei}`, txRef || `t${ti}`, amount.toFixed(2), reference].join('|');
        credits.push({
          key, date, amount, currency: amtNode?.attrs.Ccy ?? 'CHF', reference, refType: refType(reference, cd),
          debtor: txt(dbtr, 'Nm'), message: message || txt(e, 'AddtlNtryInf'), account
        });
      });
    });
  }
  return { kind, credits, skipped };
}

// ---------- Zuordnen ----------
export interface OpenInvoice { id: string; number: string; customer: string; lines: InvoiceLine[]; vat_rate: number; status: string; kind: string; paid: number; fees: number }
export interface Match { credit: BankCredit; invoice: OpenInvoice | null; how: 'referenz' | 'nummer' | 'betrag' | null; open: number; diff: number }

/** Offener Betrag einer Rechnung: Total mit MWST − bereits bezahlt + Mahngebühren */
export const openAmount = (i: Pick<OpenInvoice, 'lines' | 'vat_rate' | 'paid' | 'fees'>) =>
  Math.round((totals({ lines: i.lines, vat_rate: i.vat_rate } as never).total - i.paid + i.fees) * 100) / 100;
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Ordnet jede Gutschrift einer Rechnung zu: zuerst über die Referenz (QR oder RF, eindeutig),
 * dann über die Rechnungsnummer in der Mitteilung, zuletzt als Vorschlag über den genauen Betrag und den Namen.
 */
export function matchCredits(credits: BankCredit[], invoices: OpenInvoice[]): Match[] {
  const rech = invoices.filter((i) => i.kind === 'rechnung' && (i.status === 'versendet' || i.status === 'bezahlt'));
  const byRef = new Map<string, OpenInvoice>();
  for (const i of rech) { byRef.set(qrReference(i.number), i); byRef.set(scorReference(i.number), i); }
  return credits.map((c) => {
    let inv: OpenInvoice | null = null, how: Match['how'] = null;
    if (c.reference && byRef.has(c.reference)) { inv = byRef.get(c.reference)!; how = 'referenz'; }
    if (!inv && c.message) {
      const hit = rech.filter((i) => new RegExp(`(^|[^0-9A-Z-])${i.number.replace(/[-]/g, '[- ]?')}($|[^0-9])`, 'i').test(c.message));
      if (hit.length === 1) { inv = hit[0]; how = 'nummer'; }
    }
    if (!inv) {
      const same = rech.filter((i) => i.status === 'versendet' && Math.abs(openAmount(i) - c.amount) < 0.01);
      const named = same.filter((i) => c.debtor && norm(c.debtor) && (norm(i.customer).includes(norm(c.debtor)) || norm(c.debtor).includes(norm(i.customer))));
      const pick = named.length === 1 ? named[0] : same.length === 1 ? same[0] : null;
      if (pick) { inv = pick; how = 'betrag'; }
    }
    const open = inv ? openAmount(inv) : 0;
    return { credit: c, invoice: inv, how, open, diff: inv ? Math.round((c.amount - open) * 100) / 100 : 0 };
  });
}
