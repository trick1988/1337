// Zahlungseingang: camt.054 / camt.053 / camt.052 lesen (Gutschriften, Referenzen, Sammelbuchungen, Stornos)
// und den Rechnungen zuordnen (QR-Referenz, RF-Referenz, Nummer in der Mitteilung, Betrag und Name).
// Start: node tests/camt.test.mjs
import ts from 'typescript';
import { readFileSync } from 'node:fs';

const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const js = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const format = url(js(src('../src/lib/format.ts')));
const invoice = url(js(src('../src/modules/buchhaltung/invoice.ts')).replace("'../../lib/format'", `'${format}'`));
const C = await import(url(js(src('../src/modules/buchhaltung/camt.ts')).replace("'./invoice'", `'${invoice}'`)));
const I = await import(invoice);

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log(c ? 'ok  ' : 'FAIL', msg); };
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg} (${JSON.stringify(a)})`);
const throws = (f, re, msg) => { try { f(); ok(false, msg + ' (kein Fehler)'); } catch (e) { ok(re.test(e.message), `${msg} (${e.message})`); } };

const qrr = I.qrReference('R-2026-041'), rf = I.scorReference('R-2026-042');
ok(/^\d{27}$/.test(qrr) && /^RF\d{2}R2026042$/.test(rf), 'Referenzen aus der Rechnungsnummer: ' + qrr + ' / ' + rf);

// ---------- camt.054 (Version 04, wie Schweizer Banken) ----------
const tx = (o) => `<TxDtls>
  <Refs><AcctSvcrRef>${o.ref}</AcctSvcrRef><EndToEndId>NOTPROVIDED</EndToEndId></Refs>
  <Amt Ccy="CHF">${o.amt}</Amt><CdtDbtInd>${o.cd ?? 'CRDT'}</CdtDbtInd>
  <RltdPties><Dbtr><Nm>${o.name}</Nm></Dbtr></RltdPties>
  <RmtInf>${o.ustrd ? `<Ustrd>${o.ustrd}</Ustrd>` : ''}${o.cref ? `<Strd><CdtrRefInf><Tp><CdOrPrtry><${o.tp === 'SCOR' ? 'Cd' : 'Prtry'}>${o.tp}</${o.tp === 'SCOR' ? 'Cd' : 'Prtry'}></CdOrPrtry></Tp><Ref>${o.cref}</Ref></CdtrRefInf></Strd>` : ''}</RmtInf>
</TxDtls>`;
const camt054 = `﻿<?xml version="1.0" encoding="UTF-8"?>
<!-- Beispiel einer Bank -->
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.054.001.04" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
 <BkToCstmrDbtCdtNtfctn>
  <GrpHdr><MsgId>MSG-1</MsgId><CreDtTm>2026-12-07T06:00:00</CreDtTm></GrpHdr>
  <Ntfctn>
   <Id>N-1</Id>
   <Acct><Id><IBAN>CH93 0076 2011 6238 5295 7</IBAN></Id></Acct>
   <Ntry>
    <NtryRef>E-1</NtryRef><Amt Ccy="CHF">914.60</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>BOOK</Sts>
    <BookgDt><Dt>2026-12-04</Dt></BookgDt><ValDt><Dt>2026-12-04</Dt></ValDt><AcctSvcrRef>BANK-E-1</AcctSvcrRef>
    <NtryDtls>
     <Btch><NbOfTxs>2</NbOfTxs></Btch>
     ${tx({ ref: 'T-1', amt: '549.15', name: 'Hotel Seeblick AG', cref: qrr, tp: 'QRR' })}
     ${tx({ ref: 'T-2', amt: '365.45', name: 'Bäckerei Frischknecht AG', cref: rf.replace(/(.{4})/g, '$1 ').trim(), tp: 'SCOR' })}
    </NtryDtls>
   </Ntry>
   <Ntry>
    <Amt Ccy="CHF">237.80</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><DtTm>2026-12-05T10:15:00</DtTm></BookgDt><AcctSvcrRef>BANK-E-2</AcctSvcrRef>
    <NtryDtls>${tx({ ref: 'T-3', amt: '237.80', name: 'Wohnbaugenossenschaft Lindenhof', ustrd: 'Rechnung R-2026-038 Wespen &amp; Hornissen' })}</NtryDtls>
   </Ntry>
   <Ntry>
    <Amt Ccy="CHF">50.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>2026-12-05</Dt></BookgDt>
   </Ntry>
   <Ntry>
    <Amt Ccy="CHF">80.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>PDNG</Sts><BookgDt><Dt>2026-12-06</Dt></BookgDt>
   </Ntry>
   <Ntry>
    <Amt Ccy="CHF">99.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><RvslInd>true</RvslInd><Sts>BOOK</Sts><BookgDt><Dt>2026-12-06</Dt></BookgDt>
   </Ntry>
   <Ntry>
    <Amt Ccy="CHF">120.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>2026-12-06</Dt></BookgDt><AcctSvcrRef>BANK-E-4</AcctSvcrRef>
    <AddtlNtryInf>Gutschrift ohne Details</AddtlNtryInf>
   </Ntry>
  </Ntfctn>
 </BkToCstmrDbtCdtNtfctn>
</Document>`;
const r = C.parseCamt(camt054);
eq([r.kind, r.credits.length, r.skipped], ['camt.054', 4, 3], 'camt.054: 4 Gutschriften, Belastung, vorgemerkte und stornierte Buchung übersprungen');
const [a, b, c, d] = r.credits;
eq([a.date, a.amount, a.currency, a.reference, a.refType, a.debtor, a.account], ['2026-12-04', 549.15, 'CHF', qrr, 'QRR', 'Hotel Seeblick AG', 'CH9300762011623852957'], 'Sammelbuchung, 1. Zahlung: QR-Referenz, Name, Konto ohne Leerzeichen');
eq([b.amount, b.reference, b.refType, b.debtor], [365.45, rf, 'SCOR', 'Bäckerei Frischknecht AG'], 'Sammelbuchung, 2. Zahlung: RF-Referenz ohne Leerzeichen, Umlaute');
eq([c.date, c.reference, c.message], ['2026-12-05', '', 'Rechnung R-2026-038 Wespen & Hornissen'], 'Datum aus DtTm, Mitteilung mit Sonderzeichen');
eq([d.amount, d.message, d.debtor], [120, 'Gutschrift ohne Details', ''], 'Buchung ohne Details: Betrag der Buchung');
ok(new Set(r.credits.map((x) => x.key)).size === 4, 'Jede Gutschrift hat einen eigenen Schlüssel');
eq(C.parseCamt(camt054).credits.map((x) => x.key), r.credits.map((x) => x.key), 'Gleiche Datei → gleiche Schlüssel (kein doppeltes Einlesen)');

// ---------- camt.054 Version 08 (Dbtr/Pty, Sts/Cd) und camt.053 ----------
const v8 = `<?xml version="1.0"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.054.001.08"><BkToCstmrDbtCdtNtfctn><GrpHdr/><Ntfctn>
<Acct><Id><IBAN>CH5604835012345678009</IBAN></Id></Acct>
<Ntry><Amt Ccy="CHF">10.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts><BookgDt><Dt>2026-12-01</Dt></BookgDt>
<NtryDtls><TxDtls><Refs><AcctSvcrRef>X1</AcctSvcrRef></Refs><AmtDtls><TxAmt><Amt Ccy="CHF">10.00</Amt></TxAmt></AmtDtls>
<RltdPties><Dbtr><Pty><Nm>Erika Beispiel</Nm></Pty></Dbtr></RltdPties><RmtInf><Strd><CdtrRefInf><Tp><CdOrPrtry><Prtry>QRR</Prtry></CdOrPrtry></Tp><Ref>${qrr}</Ref></CdtrRefInf></Strd></RmtInf></TxDtls></NtryDtls></Ntry>
</Ntfctn></BkToCstmrDbtCdtNtfctn></Document>`;
const r8 = C.parseCamt(v8);
eq([r8.credits[0].amount, r8.credits[0].debtor, r8.credits[0].refType], [10, 'Erika Beispiel', 'QRR'], 'Version 08: Betrag aus AmtDtls, Name aus Dbtr/Pty, Status mit Cd');
const s053 = `<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.04"><BkToCstmrStmt><GrpHdr/><Stmt><Acct><Id><IBAN>CH9300762011623852957</IBAN></Id></Acct>
<Ntry><Amt Ccy="EUR">75.50</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>BOOK</Sts><ValDt><Dt>2026-11-30</Dt></ValDt><AcctSvcrRef>S1</AcctSvcrRef></Ntry>
</Stmt></BkToCstmrStmt></Document>`;
const r53 = C.parseCamt(s053);
eq([r53.kind, r53.credits[0].amount, r53.credits[0].currency, r53.credits[0].date], ['camt.053', 75.5, 'EUR', '2026-11-30'], 'camt.053: Kontoauszug, Währung, Datum aus Valuta');
throws(() => C.parseCamt('<Document><pain.001/></Document>'), /keine camt-Datei/, 'Andere ISO-Datei abgelehnt');
throws(() => C.parseCamt('<Document><BkToCstmrStmt>'), /kein gültiges XML/, 'Kaputtes XML abgelehnt');
throws(() => C.parseCamt('kein xml'), /keine camt-Datei/, 'Text ohne XML abgelehnt');

// ---------- Zuordnen ----------
const L = (qty, price) => ({ text: 'x', qty, unit: 'Stk.', price });
const inv = (number, customer, lines, o = {}) => ({ id: number, number, customer, lines, vat_rate: 8.1, status: 'versendet', kind: 'rechnung', paid: 0, fees: 0, ...o });
const invoices = [
  inv('R-2026-041', 'Hotel Seeblick AG', [L(1, 508)]),           // 549.15
  inv('R-2026-042', 'Bäckerei Frischknecht AG', [L(1, 338.06)]),  // 365.45
  inv('R-2026-038', 'Wohnbaugenossenschaft Lindenhof', [L(1, 220)]), // 237.80
  inv('R-2026-050', 'Restaurant Sonne GmbH', [L(1, 111.01)]),     // 120.00
  inv('O-2026-001', 'Hotel Seeblick AG', [L(1, 111.01)], { kind: 'offerte' })
];
eq(invoices.slice(0, 4).map((i) => C.openAmount(i)), [549.15, 365.45, 237.8, 120], 'Offene Beträge mit MWST, auf 5 Rappen');
eq(C.openAmount({ ...invoices[0], paid: 49.15, fees: 20 }), 520, 'Offen = Total − bezahlt + Mahngebühren');
const m = C.matchCredits(r.credits, invoices);
eq(m.map((x) => [x.invoice?.number ?? null, x.how, x.diff]), [['R-2026-041', 'referenz', 0], ['R-2026-042', 'referenz', 0], ['R-2026-038', 'nummer', 0], ['R-2026-050', 'betrag', 0]], 'QR-Referenz, RF-Referenz, Nummer in der Mitteilung, genauer Betrag');
const part = C.matchCredits([{ ...a, amount: 500 }], invoices)[0];
eq([part.invoice.number, part.open, part.diff], ['R-2026-041', 549.15, -49.15], 'Teilzahlung: Differenz angezeigt');
const twice = C.matchCredits([{ ...d, debtor: '' }], [...invoices, inv('R-2026-051', 'Andere AG', [L(1, 111.01)])])[0];
eq([twice.invoice, twice.how], [null, null], 'Gleicher Betrag bei zwei Rechnungen ohne Namen: keine Zuordnung');
const named = C.matchCredits([{ ...d, debtor: 'RESTAURANT SONNE' }], [...invoices, inv('R-2026-051', 'Andere AG', [L(1, 111.01)])])[0];
eq(named.invoice?.number, 'R-2026-050', 'Gleicher Betrag, Name passt: Vorschlag');
const paidAlready = C.matchCredits([a], [inv('R-2026-041', 'Hotel Seeblick AG', [L(1, 508)], { status: 'bezahlt', paid: 549.15 })])[0];
eq([paidAlready.invoice?.number, paidAlready.diff], ['R-2026-041', 549.15], 'Schon bezahlte Rechnung: über die Referenz gefunden, ganze Zahlung als Differenz');
const noOffer = C.matchCredits([{ ...a, reference: I.qrReference('O-2026-001') }], invoices)[0];
ok(noOffer.invoice === null || noOffer.invoice.kind === 'rechnung', 'Offerten werden nie zugeordnet');
ok(!C.matchCredits([{ ...c, message: 'Rechnung R-2026-0380' }], invoices)[0].invoice || C.matchCredits([{ ...c, message: 'Rechnung R-2026-0380' }], invoices)[0].how !== 'nummer', 'Längere Nummer in der Mitteilung passt nicht');

console.log(fails ? `\n${fails} Prüfungen fehlgeschlagen` : '\nAlle Prüfungen zum Zahlungseingang bestanden.');
process.exit(fails ? 1 : 0);
