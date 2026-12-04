import { useEffect, useState } from 'react';
import { useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { ErrorBox, Spinner, Toggle, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { CompanySettings } from '../../lib/data';
import { useRows } from '../../lib/hooks';

const num = (s: string) => Number(String(s).replace(',', '.'));

/** Firmeneinstellungen (nur Admin): Rapport & Rechnung, Ansätze, Angaben für Rechnungen, Arbeitszeit */
export default function Settings() {
  const me = useMe();
  const { rows, err, reload } = useRows<CompanySettings>('company_settings');
  const cur = rows?.[0];
  const [f, setF] = useState<Record<string, string> | null>(null);
  const [inv, setInv] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    if (!rows) return;
    const c = rows[0];
    setInv(c?.report_invoice ?? true);
    setF({
      hourly_rate: String(c?.hourly_rate ?? 120), travel_fee: String(c?.travel_fee ?? 0), vat_rate: String(c?.vat_rate ?? 8.1), payment_days: String(c?.payment_days ?? 30),
      weekly_hours: String(c?.weekly_hours ?? 42), iban: c?.iban ?? '', vat_no: c?.vat_no ?? '', email: c?.email ?? '', phone: c?.phone ?? '', website: c?.website ?? '', invoice_text: c?.invoice_text ?? ''
    });
  }, [rows]);
  const set = (k: string) => (e: { target: { value: string } }) => setF((o) => ({ ...o!, [k]: e.target.value }));

  async function save() {
    if (!f) return;
    setMsg(null);
    const nums = ['hourly_rate', 'travel_fee', 'vat_rate', 'payment_days', 'weekly_hours'].map((k) => [k, num(f[k])] as const);
    if (nums.some(([, v]) => !Number.isFinite(v) || v < 0)) { setMsg('Bitte die Zahlen prüfen.'); return; }
    if (num(f.weekly_hours) > 80) { setMsg('Höchstens 80 Stunden pro Woche.'); return; }
    setBusy(true);
    try {
      const row = { ...Object.fromEntries(nums), report_invoice: inv, ...Object.fromEntries(['iban', 'vat_no', 'email', 'phone', 'website', 'invoice_text'].map((k) => [k, f[k].trim() || null])) };
      if (cur) await backend.update('company_settings', cur.id, row); else await backend.insert('company_settings', row);
      toast('Einstellungen gespeichert.'); void reload();
    } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <AppShell title="Einstellungen" back="/">
      <ErrorBox msg={err} />
      {!f ? <Spinner /> : (
        <form className="settings" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <section className="card">
            <h2>Rapport und Rechnung nach dem Einsatz</h2>
            <p className="muted">Wenn ein Einsatz erledigt ist, legt Trick2 den Rapport als PDF beim Kunden unter «Dokumente» ab (mit Strasse und Datum). Hier bestimmen Sie, ob dazu automatisch ein Rechnungsentwurf entsteht.</p>
            <div className="setrow">
              <span><b>Standard: Rapport mit Rechnung</b><span className="muted small">{inv ? 'Neue Aufträge erzeugen nach «Erledigt» einen Rechnungsentwurf mit Arbeitszeit, Anfahrt und Material.' : 'Neue Aufträge legen nur den Rapport ab, ohne Rechnung.'} Pro Auftrag änderbar.</span></span>
              <Toggle on={inv} onChange={setInv} label="Standard: Rapport mit Rechnung" />
            </div>
            <div className="row3">
              <div className="fl"><label htmlFor="s-h">Stundenansatz (Fr.)</label><input id="s-h" inputMode="decimal" value={f.hourly_rate} onChange={set('hourly_rate')} /></div>
              <div className="fl"><label htmlFor="s-t">Anfahrtspauschale (Fr.)</label><input id="s-t" inputMode="decimal" value={f.travel_fee} onChange={set('travel_fee')} /><span className="muted small">0 = keine</span></div>
              <div className="fl"><label htmlFor="s-v">MWST (%)</label><input id="s-v" inputMode="decimal" value={f.vat_rate} onChange={set('vat_rate')} /></div>
            </div>
          </section>
          <section className="card">
            <h2>Angaben auf Rechnungen</h2>
            <p className="muted small">{me.company?.name}{me.company?.address ? ` · ${me.company.address}` : ''}</p>
            <div className="row2">
              <div className="fl"><label htmlFor="s-i">IBAN (für QR-Rechnung)</label><input id="s-i" value={f.iban} onChange={set('iban')} placeholder="CH.. .... .... .... .... ." /></div>
              <div className="fl"><label htmlFor="s-u">MWST-Nummer</label><input id="s-u" value={f.vat_no} onChange={set('vat_no')} placeholder="CHE-123.456.789 MWST" /></div>
            </div>
            <div className="row3">
              <div className="fl"><label htmlFor="s-e">E-Mail</label><input id="s-e" type="email" value={f.email} onChange={set('email')} /></div>
              <div className="fl"><label htmlFor="s-p">Telefon</label><input id="s-p" type="tel" value={f.phone} onChange={set('phone')} /></div>
              <div className="fl"><label htmlFor="s-w">Website</label><input id="s-w" value={f.website} onChange={set('website')} /></div>
            </div>
            <div className="row2">
              <div className="fl"><label htmlFor="s-d">Zahlungsfrist (Tage)</label><input id="s-d" inputMode="numeric" value={f.payment_days} onChange={set('payment_days')} /></div>
              <div className="fl"><label htmlFor="s-x">Schlusstext</label><input id="s-x" value={f.invoice_text} onChange={set('invoice_text')} placeholder="Vielen Dank für Ihren Auftrag." /></div>
            </div>
          </section>
          <section className="card">
            <h2>Arbeitszeit</h2>
            <div className="fl narrow"><label htmlFor="s-a">Sollzeit pro Woche (Stunden, Mo–Fr)</label><input id="s-a" inputMode="decimal" value={f.weekly_hours} onChange={set('weekly_hours')} /></div>
          </section>
          <ErrorBox msg={msg} />
          <div><button className="btn pri" disabled={busy}>{busy ? 'Wird gespeichert …' : 'Einstellungen speichern'}</button></div>
        </form>
      )}
    </AppShell>
  );
}
