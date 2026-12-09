import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { ErrorBox, Spinner, Toggle, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import { MODULES } from '../../lib/modules';
import { chf, dateCH } from '../../lib/format';
import { LICENSE_PRICE, type AuditEntry, type Company } from '../../lib/types';
import { AuditList, TeamManager } from '../admin/Team';
import { statusOf } from './Overview';
import { LicenseRequests } from './LicenseRequests';
import { T2CompanyCard } from './Trick2Invoices';

export default function CompanyDetail() {
  const { id = '' } = useParams();
  const [c, setC] = useState<Company | null>(null);
  const [log, setLog] = useState<AuditEntry[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [form, setForm] = useState({ status: 'aktiv' as Company['status'], license_count: 1, subscription_until: '', price_per_license: LICENSE_PRICE });
  const [k, setK] = useState(0); // lädt Mitarbeiterliste neu

  const load = async () => {
    try {
      const co = await backend.getCompany(id);
      setC(co); setForm({ status: co.status, license_count: co.license_count, subscription_until: co.subscription_until ?? '', price_per_license: co.price_per_license });
      setLog(await backend.listAudit(id));
    } catch (x) { setErr((x as Error).message); }
  };
  useEffect(() => { void load(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    try {
      await backend.updateCompany(id, { ...form, subscription_until: form.subscription_until || null });
      toast('Gespeichert.'); await load(); setK(k + 1);
    } catch (x) { toast((x as Error).message, true); }
  }
  async function mod(key: (typeof MODULES)[number]['key'], on: boolean) {
    try { await backend.setCompanyModule(id, key, on); await load(); setK(k + 1); }
    catch (x) { toast((x as Error).message, true); }
  }

  return (
    <AppShell title={c?.name ?? 'Unternehmen'} back="/superadmin" full>
      <ErrorBox msg={err} />
      {!c && !err && <Spinner />}
      {c && (
        <>
          <div className="cohead">
            <span className={'pill ' + statusOf(c)[1]}>{statusOf(c)[0]}</span>
            <span className="muted">{c.branch ?? ''}{c.address ? ` · ${c.address}` : ''} · Kunde seit {dateCH(c.created_at)}</span>
          </div>
          <div className="cogrid">
            <section className="card">
              <h2>Abo &amp; Lizenzen</h2>
              <div className="form">
                <div className="row2">
                  <div className="fl"><label htmlFor="d-s">Status</label><select id="d-s" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as Company['status'] })}><option value="aktiv">Aktiv</option><option value="test">Testphase</option><option value="gesperrt">Gesperrt</option></select></div>
                  <div className="fl"><label htmlFor="d-u">Abo bis</label><input id="d-u" type="date" value={form.subscription_until} onChange={(e) => setForm({ ...form, subscription_until: e.target.value })} /></div>
                </div>
                <div className="row2">
                  <div className="fl"><label htmlFor="d-l">Lizenzen ({c.used} genutzt)</label><input id="d-l" type="number" min={Math.max(1, c.used)} value={form.license_count} onChange={(e) => setForm({ ...form, license_count: Number(e.target.value) })} /></div>
                  <div className="fl"><label htmlFor="d-p">Preis pro Lizenz und Monat (Fr.)</label><input id="d-p" type="number" min={0} step={1} value={form.price_per_license} onChange={(e) => setForm({ ...form, price_per_license: Number(e.target.value) })} /></div>
                </div>
                <p className="muted small">Monatsbetrag: <b>{chf(form.license_count * form.price_per_license)}</b> · pro Jahr {chf(form.license_count * form.price_per_license * 12)}. Gesperrte Firmen können sich nicht anmelden; ihre Daten bleiben erhalten.</p>
                <div><button className="btn pri" onClick={() => void save()}>Speichern</button></div>
              </div>
              <h3 className="lreqh">Anfragen für weitere Lizenzen</h3>
              <LicenseRequests companyId={c.id} companies={[c]} onChanged={() => { void load(); setK((x) => x + 1); }} />
            </section>
            <section className="card">
              <h2>Module &amp; Funktionen</h2>
              <p className="muted small">Abgeschaltete Module verschwinden bei allen Benutzern dieser Firma.</p>
              <div className="modlist">
                {MODULES.map((m) => (
                  <label key={m.key} className="row"><Toggle on={c.modules.includes(m.key)} label={m.label} onChange={(v) => void mod(m.key, v)} /><Icon d={m.icon} size={18} />{m.label}</label>
                ))}
              </div>
            </section>
          </div>
          <T2CompanyCard company={c} />
          <h2 className="sec">Mitarbeiter &amp; Rechte</h2>
          <TeamManager key={k} companyId={c.id} />
          <section className="card">
            <h2>Protokoll</h2>
            <AuditList rows={log.slice(0, 15)} />
          </section>
        </>
      )}
    </AppShell>
  );
}
