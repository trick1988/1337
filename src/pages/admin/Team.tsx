import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth, useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Avatar, Check, ErrorBox, LicenseMeter, Modal, Spinner, Toggle, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import { MODULES } from '../../lib/modules';
import { chf, dateTimeCH, firstName, randomPassword } from '../../lib/format';
import type { AuditEntry, Company, Employee, ModuleKey } from '../../lib/types';

// «Personalplanung: Zugriff» = sieht den eigenen Schichtplan; «bearbeiten» = Teamleiter/in (plant die eigenen Gruppen)
const PRESETS: Record<string, { label: string; on: ModuleKey[]; edit: ModuleKey[] }> = {
  tech: { label: 'Techniker/in (Aussendienst)', on: ['einsatzplanung', 'monitoring', 'zeiterfassung', 'personalplanung', 'lager', 'fahrzeuge', 'nachrichten', 'mitarbeiterbereich'], edit: ['monitoring', 'zeiterfassung'] },
  lead: { label: 'Teamleiter/in (plant Gruppen und Schichten)', on: ['einsatzplanung', 'monitoring', 'zeiterfassung', 'personalplanung', 'lager', 'fahrzeuge', 'nachrichten', 'mitarbeiterbereich'], edit: ['personalplanung', 'monitoring', 'zeiterfassung'] },
  dispo: { label: 'Disposition', on: ['einsatzplanung', 'monitoring', 'kunden', 'zeiterfassung', 'personalplanung', 'lager', 'fahrzeuge', 'maschinen', 'nachrichten', 'mitarbeiterbereich', 'buchhaltung'], edit: ['einsatzplanung', 'monitoring', 'kunden', 'lager', 'buchhaltung'] },
  buch: { label: 'Buchhaltung', on: ['kunden', 'buchhaltung', 'zeiterfassung', 'personalplanung', 'nachrichten', 'mitarbeiterbereich'], edit: ['kunden', 'buchhaltung'] },
  security: { label: 'Security (Kontrollflächen)', on: ['einsatzplanung', 'monitoring', 'zeiterfassung', 'personalplanung', 'nachrichten', 'mitarbeiterbereich'], edit: ['zeiterfassung'] },
  basic: { label: 'Nur Grundfunktionen', on: ['zeiterfassung', 'personalplanung', 'nachrichten', 'mitarbeiterbereich'], edit: [] }
};

/** Mitarbeiter & Rechte für Firmen-Admins. Mit companyId nutzt sie auch der Superadmin. */
export function TeamManager({ companyId }: { companyId: string }) {
  const me = useMe();
  const { refresh } = useAuth();
  const [company, setCompany] = useState<Company | null>(null);
  const [emps, setEmps] = useState<Employee[] | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [dlg, setDlg] = useState<null | 'new' | 'lic' | 'pw' | 'log'>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [c, e] = await Promise.all([backend.getCompany(companyId), backend.listEmployees(companyId)]);
      setCompany(c); setEmps(e); setErr(null);
      setSel((s) => s && e.some((x) => x.id === s) ? s : (e.find((x) => x.role !== 'admin') ?? e[0])?.id ?? null);
    } catch (x) { setErr((x as Error).message); }
  }, [companyId]);
  useEffect(() => { void load(); }, [load]);

  const cur = emps?.find((e) => e.id === sel) ?? null;
  const booked = useMemo(() => MODULES.filter((m) => company?.modules.includes(m.key)), [company]);

  async function run(fn: () => Promise<void>, ok?: string) {
    try { await fn(); if (ok) toast(ok); await load(); if (companyId === me.company?.id) await refresh(); }
    catch (x) { toast((x as Error).message, true); await load(); }
  }
  // Rechte sofort umschalten (optimistisch), dann speichern
  function setPerm(m: ModuleKey, access: boolean, edit: boolean) {
    if (!cur) return;
    setEmps((list) => list!.map((e) => e.id !== cur.id ? e : { ...e, perms: access ? { ...e.perms, [m]: { edit } } : Object.fromEntries(Object.entries(e.perms).filter(([k]) => k !== m)) }));
    backend.setPermission(cur.id, m, access, edit).catch((x) => { toast((x as Error).message, true); void load(); });
  }

  if (err) return <ErrorBox msg={err} />;
  if (!company || !emps) return <Spinner />;
  const free = company.license_count - company.used;
  const tiles = cur ? (cur.role === 'admin' ? booked : booked.filter((m) => cur.perms[m.key])) : [];

  return (
    <>
      <div className="teamhead">
        <LicenseMeter used={company.used} total={company.license_count} />
        <span className="sp" />
        <button className="btn" onClick={() => setDlg('log')}><Icon name="list" size={18} />Protokoll</button>
        <button className="btn" onClick={() => setDlg('lic')}>Lizenzen anpassen</button>
        <button className="btn pri" onClick={() => setDlg('new')}><Icon name="plus" size={18} />Mitarbeiter anlegen</button>
      </div>

      <div className="team">
        <div className="card elist" role="listbox" aria-label="Mitarbeitende">
          {emps.map((e) => (
            <button key={e.id} role="option" aria-selected={e.id === sel} className={'emp' + (e.id === sel ? ' on' : '') + (e.active ? '' : ' off')} onClick={() => setSel(e.id)}>
              <Avatar name={e.full_name} />
              <span className="who"><b>{e.full_name}</b><span>{e.job_title ?? ''}{e.role === 'admin' ? ' · Admin' : ''}{e.active ? '' : ' · deaktiviert'}</span></span>
            </button>
          ))}
        </div>

        {cur && (
          <div className="card rights">
            <div className="rhead">
              <div>
                <h2>{cur.full_name}</h2>
                <p className="muted small">Login: {cur.email} · <button className="linkbtn" onClick={() => setDlg('pw')}>Passwort zurücksetzen</button></p>
              </div>
              <span className="pill blue">{cur.role === 'admin' ? 'Alle Module' : `${Object.keys(cur.perms).filter((k) => company.modules.includes(k as ModuleKey)).length} von ${booked.length} Modulen`}</span>
            </div>
            <div className="rsettings">
              <label className="row"><Toggle on={cur.active} label="Zugang aktiv" disabled={cur.id === me.profile.id}
                onChange={(v) => void run(() => backend.updateEmployee(cur.id, { active: v }), v ? `${cur.full_name} ist wieder aktiv.` : `${cur.full_name} ist deaktiviert und braucht keine Lizenz mehr.`)} />Zugang aktiv</label>
              <label className="row"><Toggle on={cur.role === 'admin'} label="Administrator" disabled={cur.id === me.profile.id}
                onChange={(v) => void run(() => backend.updateEmployee(cur.id, { role: v ? 'admin' : 'mitarbeiter' }), v ? `${firstName(cur.full_name)} ist jetzt Admin.` : `${firstName(cur.full_name)} ist jetzt Mitarbeiter/in.`)} />Administrator</label>
              {cur.role !== 'admin' && company.modules.includes('buchhaltung') && (
                <label className="row" title={cur.perms.buchhaltung ? 'Sieht und bearbeitet in der Buchhaltung alle Löhne, Ferien und Überstunden' : 'Zuerst Zugriff auf die Buchhaltung geben'}>
                  <Toggle on={!!cur.payroll} label="Löhne verwalten" disabled={!cur.perms.buchhaltung && !cur.payroll}
                    onChange={(v) => { setEmps((list) => list!.map((e) => (e.id === cur.id ? { ...e, payroll: v } : e))); void run(() => backend.updateEmployee(cur.id, { payroll: v }), v ? `${firstName(cur.full_name)} darf jetzt Löhne verwalten.` : `${firstName(cur.full_name)} verwaltet keine Löhne mehr.`); }} />Löhne verwalten</label>
              )}
              {cur.role !== 'admin' && company.modules.includes('fahrzeuge') && (
                <label className="row" title={cur.perms.fahrzeuge ? 'Sieht bei den Fahrzeugen die Tankbelege und Quittungen aller Mitarbeitenden' : 'Zuerst Zugriff auf die Fahrzeuge geben'}>
                  <Toggle on={!!cur.fleet_all} label="Alle Fahrzeugbelege sehen" disabled={!cur.perms.fahrzeuge && !cur.fleet_all}
                    onChange={(v) => { setEmps((list) => list!.map((e) => (e.id === cur.id ? { ...e, fleet_all: v } : e))); void run(() => backend.updateEmployee(cur.id, { fleet_all: v }), v ? `${firstName(cur.full_name)} sieht jetzt die Fahrzeugbelege aller.` : `${firstName(cur.full_name)} sieht nur noch die eigenen Fahrzeugbelege.`); }} />Alle Fahrzeugbelege sehen</label>
              )}
              {cur.role !== 'admin' && company.modules.includes('einsatzplanung') && (
                <label className="row" title={cur.perms.einsatzplanung ? 'Trägt beim Abschliessen eines Einsatzes Preise selbst ein: leere Pauschalen ausfüllen, Preise anpassen, eigene Pauschalen erfassen' : 'Zuerst Zugriff auf die Einsatzplanung geben'}>
                  <Toggle on={!!cur.price_free} label="Preise selbst eintragen" disabled={!cur.perms.einsatzplanung && !cur.price_free}
                    onChange={(v) => { setEmps((list) => list!.map((e) => (e.id === cur.id ? { ...e, price_free: v } : e))); void run(() => backend.updateEmployee(cur.id, { price_free: v }), v ? `${firstName(cur.full_name)} darf jetzt beim Abschliessen Preise selbst eintragen.` : `${firstName(cur.full_name)} übernimmt nur noch die Pauschalen mit festem Preis.`); }} />Preise selbst eintragen</label>
              )}
            </div>
            {cur.role === 'admin' ? (
              <p className="note">Administratoren sehen alle gebuchten Module und verwalten Mitarbeitende, Rechte und Lizenzen.</p>
            ) : (
              <div className="rtable">
                <div className="rrow rh"><span>Modul</span><span>Zugriff</span><span>Darf bearbeiten</span></div>
                {booked.map((m) => {
                  const p = cur.perms[m.key];
                  return (
                    <div className="rrow" key={m.key}>
                      <span className="mname"><Icon d={m.icon} size={18} /><span>{m.label}{m.key === 'personalplanung' && <small className="rhint">bearbeiten = Teamleiter/in</small>}{m.key === 'spesen' && <small className="rhint">bearbeiten = Spesen aller freigeben</small>}{m.key === 'buchhaltung' && <small className="rhint">{cur.payroll ? 'mit Löhnen' : 'Löhne: Schalter oben'}</small>}{m.key === 'fahrzeuge' && <small className="rhint">{cur.fleet_all ? 'mit Belegen aller' : 'Belege aller: Schalter oben'}</small>}{m.key === 'einsatzplanung' && <small className="rhint">{cur.price_free ? 'mit eigenen Preisen' : 'Preise: Schalter oben'}</small>}</span></span>
                      <span><Toggle on={!!p} label={`${m.label}: Zugriff`} onChange={(v) => setPerm(m.key, v, false)} /></span>
                      <span><Check on={!!p?.edit} disabled={!p} label={`${m.label}: bearbeiten`} onChange={(v) => setPerm(m.key, true, v)} /></span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {cur && (
          <div className="preview" aria-label={`Vorschau: So sieht ${firstName(cur.full_name)} die App`}>
            <span className="muted small">So sieht {firstName(cur.full_name)} die App</span>
            <div className="phone"><div className="screen">
              <div><span className="muted small">Guten Tag</span><b className="pname">{cur.full_name}</b></div>
              <div className="ptiles">
                {tiles.map((m) => <div key={m.key} className="ptile"><span className="tic sm"><Icon d={m.icon} size={14} /></span><span>{m.short}</span></div>)}
              </div>
              {!tiles.length && <p className="muted small">Keine Module freigegeben.</p>}
            </div></div>
          </div>
        )}
      </div>

      {dlg === 'new' && <NewEmployeeDialog company={company} free={free} onClose={() => setDlg(null)} onLicense={() => setDlg('lic')}
        onSave={(input) => run(async () => { await backend.createEmployee(input); setDlg(null); }, `${input.full_name} ist angelegt.`)} />}
      {dlg === 'lic' && <LicenseDialog company={company} onClose={() => setDlg(null)}
        onSave={(n) => run(async () => { await backend.setLicenseCount(company.id, n); setDlg(null); }, `Jetzt ${n} Lizenzen.`)} />}
      {dlg === 'pw' && cur && <PasswordDialog name={cur.full_name} onClose={() => setDlg(null)}
        onSave={(pw) => run(async () => { await backend.setEmployeePassword(cur.id, pw); setDlg(null); }, 'Neues Passwort gespeichert.')} />}
      {dlg === 'log' && <AuditDialog companyId={company.id} onClose={() => setDlg(null)} />}
    </>
  );
}

function NewEmployeeDialog({ company, free, onClose, onSave, onLicense }: {
  company: Company; free: number; onClose: () => void; onLicense: () => void;
  onSave: (i: Parameters<typeof backend.createEmployee>[0]) => Promise<void>;
}) {
  const [f, setF] = useState({ full_name: '', job_title: '', email: '', password: randomPassword(), role: 'mitarbeiter' as 'admin' | 'mitarbeiter', preset: 'tech' });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  if (free <= 0) {
    return (
      <Modal title="Alle Lizenzen vergeben" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" onClick={onLicense}>Lizenzen anpassen</button></>}>
        <p>Sie nutzen {company.used} von {company.license_count} Lizenzen. Für eine weitere Person braucht es eine zusätzliche Lizenz ({chf(company.price_per_license)} pro Monat). Deaktivierte Zugänge belegen keine Lizenz.</p>
      </Modal>
    );
  }
  const p = PRESETS[f.preset];
  return (
    <Modal title="Mitarbeiter anlegen" onClose={onClose} wide footer={<>
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn pri" form="newemp" disabled={busy}>{busy ? 'Wird angelegt …' : 'Anlegen'}</button></>}>
      <form id="newemp" className="form" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true);
        await onSave({ company_id: company.id, full_name: f.full_name, email: f.email, password: f.password, job_title: f.job_title, role: f.role,
          permissions: f.role === 'admin' || !p ? [] : p.on.filter((k) => company.modules.includes(k)).map((k) => ({ module_key: k, can_edit: p.edit.includes(k) })) });
        setBusy(false);
      }}>
        <div className="row2">
          <div className="fl"><label htmlFor="n-n">Vor- und Nachname *</label><input id="n-n" required minLength={2} value={f.full_name} onChange={set('full_name')} /></div>
          <div className="fl"><label htmlFor="n-t">Funktion</label><input id="n-t" value={f.job_title} onChange={set('job_title')} placeholder="z. B. Techniker" /></div>
        </div>
        <div className="row2">
          <div className="fl"><label htmlFor="n-e">E-Mail (Login) *</label><input id="n-e" type="email" required value={f.email} onChange={set('email')} /></div>
          <div className="fl"><label htmlFor="n-p">Startpasswort *</label><input id="n-p" required minLength={8} value={f.password} onChange={set('password')} /><span className="muted small">Bitte der Person mitteilen. Sie kann es später ändern.</span></div>
        </div>
        <div className="row2">
          <div className="fl"><label htmlFor="n-r">Rolle</label><select id="n-r" value={f.role} onChange={set('role')}><option value="mitarbeiter">Mitarbeiter/in</option><option value="admin">Administrator/in</option></select></div>
          {f.role === 'mitarbeiter' && <div className="fl"><label htmlFor="n-v">Rechte-Vorlage</label><select id="n-v" value={f.preset} onChange={set('preset')}>{Object.entries(PRESETS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></div>}
        </div>
        {f.role === 'mitarbeiter' && p && <p className="muted small">Startet mit: {p.on.filter((k) => company.modules.includes(k)).map((k) => MODULES.find((m) => m.key === k)?.label).join(', ')}. Danach einzeln anpassbar.</p>}
        <p className="muted small">Noch {free} freie {free === 1 ? 'Lizenz' : 'Lizenzen'}.</p>
      </form>
    </Modal>
  );
}

function LicenseDialog({ company, onClose, onSave }: { company: Company; onClose: () => void; onSave: (n: number) => Promise<void> }) {
  const [n, setN] = useState(company.license_count);
  const min = Math.max(1, company.used);
  return (
    <Modal title="Lizenzen anpassen" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" onClick={() => void onSave(n)} disabled={n === company.license_count}>Speichern</button></>}>
      <div className="licedit">
        <button className="btn" onClick={() => setN(Math.max(min, n - 1))} aria-label="Eine Lizenz weniger" disabled={n <= min}><Icon name="minus" /></button>
        <label htmlFor="lic-n" className="sr">Anzahl Lizenzen</label>
        <input id="lic-n" type="number" min={min} max={500} value={n} onChange={(e) => setN(Math.max(min, Math.min(500, Number(e.target.value) || min)))} />
        <button className="btn" onClick={() => setN(Math.min(500, n + 1))} aria-label="Eine Lizenz mehr"><Icon name="plus" /></button>
      </div>
      <p className="lictotal"><b>{chf(n * company.price_per_license)}</b> pro Monat <span className="muted">({n} × {chf(company.price_per_license)})</span></p>
      <p className="muted small">Aktuell {company.used} aktive Benutzer. Weniger Lizenzen als aktive Benutzer sind nicht möglich. Die Abrechnung der Änderung folgt mit dem Modul Abo &amp; Rechnungen.</p>
    </Modal>
  );
}

function PasswordDialog({ name, onClose, onSave }: { name: string; onClose: () => void; onSave: (pw: string) => Promise<void> }) {
  const [pw, setPw] = useState(randomPassword());
  return (
    <Modal title={`Passwort für ${name}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" onClick={() => void onSave(pw)} disabled={pw.length < 8}>Passwort setzen</button></>}>
      <div className="fl"><label htmlFor="pw-n">Neues Passwort</label><input id="pw-n" value={pw} onChange={(e) => setPw(e.target.value)} minLength={8} /></div>
      <p className="muted small" style={{ marginTop: 8 }}>Mindestens 8 Zeichen. Teilen Sie es der Person persönlich mit.</p>
    </Modal>
  );
}

export function AuditDialog({ companyId, onClose }: { companyId?: string; onClose: () => void }) {
  const [rows, setRows] = useState<AuditEntry[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { backend.listAudit(companyId).then(setRows).catch((x) => setErr((x as Error).message)); }, [companyId]);
  return (
    <Modal title="Protokoll" onClose={onClose} wide>
      <ErrorBox msg={err} />
      {!rows && !err && <Spinner />}
      {rows && <AuditList rows={rows} />}
    </Modal>
  );
}

export function AuditList({ rows }: { rows: AuditEntry[] }) {
  if (!rows.length) return <p className="muted">Noch keine Einträge.</p>;
  return (
    <ul className="audit">
      {rows.map((a) => <li key={a.id}><span><b>{a.actor_name ?? 'System'}</b> {a.action}</span><time>{dateTimeCH(a.created_at)}</time></li>)}
    </ul>
  );
}

export default function Team() {
  const me = useMe();
  return (
    <AppShell title="Mitarbeiter & Rechte" back="/" full>
      {me.company ? <TeamManager companyId={me.company.id} /> : <ErrorBox msg="Keine Firma zugeordnet." />}
    </AppShell>
  );
}
