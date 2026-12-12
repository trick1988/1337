import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { ErrorBox, Modal, Spinner, Toggle, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import { MODULES } from '../../lib/modules';
import { chf, dateCH } from '../../lib/format';
import type { AuditEntry, Company, CompanyPatch, ModulePackage } from '../../lib/types';
import { AuditList, TeamManager } from '../admin/Team';
import { statusOf } from './Overview';
import { LicenseRequests } from './LicenseRequests';
import { ApplyPackage, PackagePicker } from './Packages';
import { T2CompanyCard } from './Trick2Invoices';

export default function CompanyDetail() {
  const { id = '' } = useParams();
  const [c, setC] = useState<Company | null>(null);
  const [log, setLog] = useState<AuditEntry[]>([]);
  const [err, setErr] = useState<string | null>(null);
  // Nur geänderte Abofelder senden. Eine Paketzuweisung lädt die Firma neu.
  const [draft, setDraft] = useState<CompanyPatch>({});
  const [k, setK] = useState(0); // lädt Mitarbeiterliste neu
  const [pkg, setPkg] = useState<ModulePackage | null>(null);
  const [askOff, setAskOff] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const co = await backend.getCompany(id);
      setC(co);
      setErr(null);
      setLog(await backend.listAudit(id));
    } catch (x) { setErr((x as Error).message); }
  };
  useEffect(() => { setC(null); setDraft({}); setPkg(null); setAskOff(false); void load(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    try {
      if (Object.keys(draft).length) await backend.updateCompany(id, draft);
      setDraft({});
      toast('Gespeichert.'); await load(); setK(k + 1);
    } catch (x) { toast((x as Error).message, true); }
  }
  async function mod(key: (typeof MODULES)[number]['key'], on: boolean) {
    setBusy(true);
    try { await backend.setCompanyModule(id, key, on); await load(); setK(k + 1); }
    catch (x) { toast((x as Error).message, true); } finally { setBusy(false); }
  }
  /** alle Module freischalten (true) oder alle abschalten (false) */
  async function allMods(on: boolean) {
    setBusy(true);
    try {
      await backend.setCompanyModules(id, on ? MODULES.map((m) => m.key) : []);
      toast(on ? 'Alle Module sind freigeschaltet.' : 'Alle Module sind abgeschaltet. Schalten Sie die gewünschten Module einzeln ein.');
      setAskOff(false); await load(); setK(k + 1);
    } catch (x) { toast((x as Error).message, true); } finally { setBusy(false); }
  }

  const form = c && { ...c, ...draft };
  return (
    <AppShell title={c?.name ?? 'Unternehmen'} back="/superadmin" full>
      <ErrorBox msg={err} />
      {!c && !err && <Spinner />}
      {c && form && (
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
                  <div className="fl"><label htmlFor="d-s">Status</label><select id="d-s" value={form.status} onChange={(e) => setDraft({ ...draft, status: e.target.value as Company['status'] })}><option value="aktiv">Aktiv</option><option value="test">Testphase</option><option value="gesperrt">Gesperrt</option></select></div>
                  <div className="fl"><label htmlFor="d-u">Abo bis</label><input id="d-u" type="date" value={form.subscription_until ?? ''} onChange={(e) => setDraft({ ...draft, subscription_until: e.target.value || null })} /></div>
                </div>
                <div className="row2">
                  <div className="fl"><label htmlFor="d-l">Lizenzen ({c.used} genutzt)</label><input id="d-l" type="number" min={Math.max(1, c.used)} value={form.license_count} onChange={(e) => setDraft({ ...draft, license_count: Number(e.target.value) })} /></div>
                  <div className="fl"><label htmlFor="d-p">Preis pro Lizenz und Monat (Fr.)</label><input id="d-p" type="number" min={0} step={1} value={form.price_per_license} onChange={(e) => setDraft({ ...draft, price_per_license: Number(e.target.value) })} /></div>
                </div>
                <p className="muted small">Monatsbetrag: <b>{chf(form.license_count * form.price_per_license)}</b> · pro Jahr {chf(form.license_count * form.price_per_license * 12)}. Gesperrte Firmen können sich nicht anmelden; ihre Daten bleiben erhalten.</p>
                <div><button className="btn pri" onClick={() => void save()}>Speichern</button></div>
              </div>
              <h3 className="lreqh">Anfragen für weitere Lizenzen</h3>
              <LicenseRequests companyId={c.id} companies={[c]} onChanged={() => { void load(); setK((x) => x + 1); }} />
            </section>
            <section className="card">
              <h2>Module &amp; Funktionen</h2>
              <h3>Branchenpaket anwenden</h3>
              <PackagePicker onPick={setPkg} disabled={busy} current={c.modules} />
              <p className="muted small">Abgeschaltete Module verschwinden bei allen Benutzern dieser Firma.</p>
              <div className="modbar">
                <span>{c.modules.length === MODULES.length ? <><b>Alle {MODULES.length}</b> Module freigeschaltet</> : <><b>{c.modules.length} von {MODULES.length}</b> Modulen freigeschaltet</>}</span>
                <button className="btn sm" disabled={busy || c.modules.length === MODULES.length} onClick={() => void allMods(true)}>Alle freischalten</button>
                <button className="btn sm" disabled={busy || c.modules.length === 0} onClick={() => setAskOff(true)}>Alle abschalten</button>
              </div>
              <div className="modlist">
                {MODULES.map((m) => (
                  <label key={m.key} className="row"><Toggle disabled={busy} on={c.modules.includes(m.key)} label={m.label} onChange={(v) => void mod(m.key, v)} /><Icon d={m.icon} size={18} />{m.label}</label>
                ))}
              </div>
            </section>
          </div>
          {pkg && <ApplyPackage company={c} pkg={pkg} onClose={() => setPkg(null)} onDone={async () => {
            setPkg(null); setBusy(true); await load(); setK((n) => n + 1); setBusy(false);
          }} />}
          {askOff && (
            <Modal title="Alle Module abschalten?" onClose={() => setAskOff(false)} footer={<><button className="btn" onClick={() => setAskOff(false)}>Abbrechen</button>
              <button className="btn pri" disabled={busy} onClick={() => void allMods(false)}>Alle abschalten</button></>}>
              <p>Bei {c.name} sehen danach alle Benutzer keine Module mehr. Die Rechte der Mitarbeitenden in den Modulen werden entfernt, die Daten der Firma bleiben erhalten.</p>
              <p className="muted small">Danach schalten Sie die gewünschten Module einzeln ein, zum Beispiel nur die Zeiterfassung.</p>
            </Modal>
          )}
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
