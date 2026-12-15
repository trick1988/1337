import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth, useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Avatar, Check, ErrorBox, LicenseMeter, Modal, Spinner, Toggle, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import { MODULES, SCOPE_LABEL, isPersonModule, newPerm } from '../../lib/modules';
import { chf, dateCH, dateTimeCH, firstName, randomPassword } from '../../lib/format';
import type { Machine, Vehicle } from '../../lib/data';
import type { AuditEntry, Company, Employee, LicenseRequest, ModuleKey, Perm, Scope } from '../../lib/types';

// «Personalplanung: Zugriff» = sieht den eigenen Schichtplan; «bearbeiten» = plant Schichten (eigene Gruppen oder freigegebene Personen)
// Ohne Angabe sieht die Person in den persönlichen Modulen nur die eigenen Einträge («all» = Einträge aller).
type Preset = { label: string; on: ModuleKey[]; edit: ModuleKey[]; del?: ModuleKey[]; all?: ModuleKey[] };
const PRESETS: Record<string, Preset> = {
  tech: { label: 'Techniker/in', on: ['einsatzplanung', 'monitoring', 'zeiterfassung', 'personalplanung', 'lager', 'fahrzeuge', 'nachrichten', 'mitarbeiterbereich'], edit: ['monitoring', 'zeiterfassung'] },
  lead: { label: 'Teamleiter/in (plant Gruppen und Schichten)', on: ['einsatzplanung', 'monitoring', 'zeiterfassung', 'personalplanung', 'lager', 'fahrzeuge', 'nachrichten', 'mitarbeiterbereich'], edit: ['personalplanung', 'monitoring', 'zeiterfassung'], del: ['personalplanung'] },
  dispo: { label: 'Disposition', on: ['einsatzplanung', 'monitoring', 'kunden', 'zeiterfassung', 'personalplanung', 'lager', 'fahrzeuge', 'maschinen', 'nachrichten', 'mitarbeiterbereich', 'buchhaltung'], edit: ['einsatzplanung', 'monitoring', 'kunden', 'lager', 'buchhaltung'], del: ['einsatzplanung', 'kunden', 'lager'], all: ['einsatzplanung', 'zeiterfassung', 'personalplanung', 'fahrzeuge', 'maschinen'] },
  buch: { label: 'Buchhaltung', on: ['kunden', 'buchhaltung', 'zeiterfassung', 'personalplanung', 'nachrichten', 'mitarbeiterbereich'], edit: ['kunden', 'buchhaltung'], del: ['buchhaltung'], all: ['zeiterfassung', 'personalplanung'] },
  security: { label: 'Security (Kontrollflächen)', on: ['einsatzplanung', 'monitoring', 'zeiterfassung', 'personalplanung', 'nachrichten', 'mitarbeiterbereich'], edit: ['zeiterfassung'] },
  basic: { label: 'Nur Grundfunktionen', on: ['zeiterfassung', 'personalplanung', 'nachrichten', 'mitarbeiterbereich'], edit: [] }
};
/** Was «Bearbeiten» im jeweiligen Modul bedeutet (nur wo es nicht selbsterklärend ist) */
const EDIT_HINT: Partial<Record<ModuleKey, string>> = {
  personalplanung: 'bearbeiten = Schichten planen',
  spesen: 'bearbeiten = Spesen freigeben',
  mitarbeiterbereich: 'bearbeiten = Dokumente ablegen'
};

/** Mitarbeiter & Rechte für Firmen-Admins. Mit companyId nutzt sie auch der Superadmin. */
export function TeamManager({ companyId }: { companyId: string }) {
  const me = useMe();
  const { refresh } = useAuth();
  const [company, setCompany] = useState<Company | null>(null);
  const [emps, setEmps] = useState<Employee[] | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [dlg, setDlg] = useState<null | 'new' | 'lic' | 'req' | 'pw' | 'log' | 'close'>(null);
  const [reqs, setReqs] = useState<LicenseRequest[]>([]);
  // Lizenzen ändert nur der Superadmin; der Firmen-Admin fordert weitere bei Trick2 an
  const superView = me.profile.role === 'superadmin';
  const [pick, setPick] = useState<null | { mod: ModuleKey } | { asset: 'fahrzeuge' | 'maschinen' }>(null);
  const [fleet, setFleet] = useState<{ vehicles: Vehicle[]; machines: Machine[] }>({ vehicles: [], machines: [] });
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [c, e, r] = await Promise.all([backend.getCompany(companyId), backend.listEmployees(companyId),
        superView ? Promise.resolve([]) : backend.listLicenseRequests(companyId).catch(() => [])]);
      setCompany(c); setEmps(e); setReqs(r); setErr(null);
      setSel((s) => s && e.some((x) => x.id === s) ? s : (e.find((x) => x.role !== 'admin') ?? e[0])?.id ?? null);
    } catch (x) { setErr((x as Error).message); }
  }, [companyId, superView]);
  useEffect(() => { void load(); }, [load]);

  const cur = emps?.find((e) => e.id === sel) ?? null;
  const booked = useMemo(() => MODULES.filter((m) => company?.modules.includes(m.key)), [company]);
  // Fahrzeuge und Maschinen zuteilen kann nur der Admin der eigenen Firma (der Superadmin sieht fremde Flotten nicht)
  const own = companyId === me.company?.id;
  const loadFleet = useCallback(async () => {
    if (!own || !company) return;
    const [v, m] = await Promise.all([
      company.modules.includes('fahrzeuge') ? backend.list<Vehicle>('vehicles', { order: ['plate', 'asc'] }) : Promise.resolve([]),
      company.modules.includes('maschinen') ? backend.list<Machine>('machines', { order: ['name', 'asc'] }) : Promise.resolve([])
    ]);
    setFleet({ vehicles: v, machines: m });
  }, [own, company]);
  useEffect(() => { loadFleet().catch(() => undefined); }, [loadFleet]);

  async function run(fn: () => Promise<void>, ok?: string) {
    try { await fn(); if (ok) toast(ok); await load(); if (companyId === me.company?.id) await refresh(); }
    catch (x) { toast((x as Error).message, true); await load(); }
  }
  // Rechte sofort umschalten (optimistisch), dann speichern
  function setPerm(m: ModuleKey, perm: Perm | null) {
    if (!cur) return;
    const next = perm && !isPersonModule(m) ? { ...perm, scope: 'alle' as Scope, people: [] } : perm;
    setEmps((list) => list!.map((e) => e.id !== cur.id ? e : { ...e, perms: next ? { ...e.perms, [m]: next } : Object.fromEntries(Object.entries(e.perms).filter(([k]) => k !== m)) }));
    backend.setPermission(cur.id, m, next).catch((x) => { toast((x as Error).message, true); void load(); });
  }
  /** Anzahl Fahrzeuge bzw. Maschinen, die der Person zugeteilt oder freigegeben sind */
  function assetCount(k: 'fahrzeuge' | 'maschinen', id: string) {
    return k === 'fahrzeuge'
      ? fleet.vehicles.filter((v) => v.driver_id === id || (v.shared_with ?? []).includes(id)).length
      : fleet.machines.filter((x) => x.assignee_id === id || (x.shared_with ?? []).includes(id)).length;
  }
  const others = (emps ?? []).filter((e) => e.id !== cur?.id && e.role !== 'superadmin');
  const nameOf = (id: string) => emps?.find((e) => e.id === id)?.full_name ?? 'Gelöschte Person';

  if (err) return <ErrorBox msg={err} />;
  if (!company || !emps) return <Spinner />;
  const free = company.license_count - company.used;
  const openReq = reqs.find((r) => r.status === 'offen') ?? null;
  // Entscheid von Trick2 noch 14 Tage anzeigen
  const lastReq = !openReq && reqs[0] && reqs[0].status !== 'zurueckgezogen' && reqs[0].handled_at && Date.now() - Date.parse(reqs[0].handled_at) < 14 * 864e5 ? reqs[0] : null;
  const tiles = cur ? (cur.role === 'admin' ? booked : booked.filter((m) => cur.perms[m.key])) : [];

  return (
    <>
      <div className="teamhead">
        <LicenseMeter used={company.used} total={company.license_count} />
        <span className="sp" />
        <button className="btn" onClick={() => setDlg('log')}><Icon name="list" size={18} />Protokoll</button>
        {superView
          ? <button className="btn" onClick={() => setDlg('lic')}>Lizenzen anpassen</button>
          : <button className="btn" onClick={() => setDlg('req')}>Lizenzen anfordern</button>}
        <button className="btn pri" onClick={() => setDlg('new')}><Icon name="plus" size={18} />Mitarbeiter anlegen</button>
      </div>
      {openReq && (
        <div className="note licreq wait">
          <span>Ihre Anfrage über <b>{openReq.additional} weitere {openReq.additional === 1 ? 'Lizenz' : 'Lizenzen'}</b> vom {dateCH(openReq.created_at)} ist bei Trick2 in Bearbeitung. Nach der Bezahlung schaltet Trick2 die Lizenzen frei.</span>
          <button className="btn sm" onClick={() => setDlg('req')}>Ändern</button>
          <button className="btn sm" onClick={() => void run(() => backend.withdrawLicenseRequest(openReq.id), 'Anfrage zurückgezogen.')}>Zurückziehen</button>
        </div>
      )}
      {lastReq && (
        <div className={'note licreq' + (lastReq.status === 'abgelehnt' ? ' no' : '')}>
          <span>{lastReq.status === 'freigeschaltet'
            ? <>Trick2 hat am {dateCH(lastReq.handled_at)} <b>{lastReq.granted} weitere {lastReq.granted === 1 ? 'Lizenz' : 'Lizenzen'}</b> freigeschaltet.</>
            : <>Ihre Anfrage vom {dateCH(lastReq.created_at)} über {lastReq.additional} weitere Lizenzen hat Trick2 abgelehnt.</>}
            {lastReq.answer && <> «{lastReq.answer}»</>}</span>
        </div>
      )}

      <div className="team">
        <div className="card elist" role="listbox" aria-label="Mitarbeitende">
          {emps.map((e) => (
            <button key={e.id} role="option" aria-selected={e.id === sel} className={'emp' + (e.id === sel ? ' on' : '') + (e.active ? '' : ' off')} onClick={() => setSel(e.id)}>
              <Avatar name={e.full_name} />
              <span className="who"><b>{e.full_name}</b><span>{e.job_title ?? ''}{e.role === 'admin' ? ' · Admin' : ''}{e.active ? '' : ' · Konto geschlossen'}</span></span>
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
              <span className="pill blue">{cur.role === 'admin' ? (booked.length === MODULES.length ? 'Alle Module' : `Alle ${booked.length} gebuchten Module`) : `${Object.keys(cur.perms).filter((k) => company.modules.includes(k as ModuleKey)).length} von ${booked.length} Modulen`}</span>
            </div>
            <div className="rsettings">
              <label className="row"><Toggle on={cur.active} label="Zugang aktiv" disabled={cur.id === me.profile.id}
                onChange={(v) => { if (!v) { setDlg('close'); return; } void run(() => backend.updateEmployee(cur.id, { active: true }), `Das Konto von ${cur.full_name} ist wieder offen und belegt eine Lizenz.`); }} />Zugang aktiv</label>
              <label className="row"><Toggle on={cur.role === 'admin'} label="Administrator" disabled={cur.id === me.profile.id}
                onChange={(v) => void run(() => backend.updateEmployee(cur.id, { role: v ? 'admin' : 'mitarbeiter' }), v ? `${firstName(cur.full_name)} ist jetzt Admin.` : `${firstName(cur.full_name)} ist jetzt Mitarbeiter/in.`)} />Administrator</label>
              {cur.role !== 'admin' && company.modules.includes('buchhaltung') && (
                <label className="row" title={cur.perms.buchhaltung ? 'Sieht und bearbeitet in der Buchhaltung alle Löhne, Ferien und Überstunden' : 'Zuerst Zugriff auf die Buchhaltung geben'}>
                  <Toggle on={!!cur.payroll} label="Löhne verwalten" disabled={!cur.perms.buchhaltung && !cur.payroll}
                    onChange={(v) => { setEmps((list) => list!.map((e) => (e.id === cur.id ? { ...e, payroll: v } : e))); void run(() => backend.updateEmployee(cur.id, { payroll: v }), v ? `${firstName(cur.full_name)} darf jetzt Löhne verwalten.` : `${firstName(cur.full_name)} verwaltet keine Löhne mehr.`); }} />Löhne verwalten</label>
              )}
              {cur.role !== 'admin' && company.modules.includes('einsatzplanung') && (
                <label className="row" title={cur.perms.einsatzplanung ? 'Trägt beim Abschliessen eines Einsatzes Preise selbst ein: leere Pauschalen ausfüllen, Preise anpassen, eigene Pauschalen erfassen' : 'Zuerst Zugriff auf die Einsatzplanung geben'}>
                  <Toggle on={!!cur.price_free} label="Preise selbst eintragen" disabled={!cur.perms.einsatzplanung && !cur.price_free}
                    onChange={(v) => { setEmps((list) => list!.map((e) => (e.id === cur.id ? { ...e, price_free: v } : e))); void run(() => backend.updateEmployee(cur.id, { price_free: v }), v ? `${firstName(cur.full_name)} darf jetzt beim Abschliessen Preise selbst eintragen.` : `${firstName(cur.full_name)} übernimmt nur noch die Pauschalen mit festem Preis.`); }} />Preise selbst eintragen</label>
              )}
            </div>
            {!cur.active && (
              <p className="note closed"><b>Konto geschlossen{cur.closed_at ? ` seit ${dateCH(cur.closed_at)}` : ''}.</b> {firstName(cur.full_name)} kann sich nicht mehr anmelden und belegt keine Lizenz.
                Zeiten, Rapporte, Spesen und Dokumente bleiben gespeichert. Mit «Zugang aktiv» öffnen Sie das Konto wieder, sofern eine Lizenz frei ist.</p>
            )}
            {cur.role === 'admin' ? (
              <p className="note">Administratoren sehen alle gebuchten Module und verwalten Mitarbeitende, Rechte und Lizenzen.</p>
            ) : (
              <div className="rtable">
                <p className="muted small rintro">Zugriff zeigt das Modul. «Wessen Einträge» legt fest, ob {firstName(cur.full_name)} nur die eigenen Einträge sieht, die von ausgewählten Personen oder die aller. Bearbeiten und Löschen gelten für die sichtbaren Einträge.</p>
                <div className="rrow rh"><span>Modul</span><span>Zugriff</span><span>Wessen Einträge</span><span>Bearbeiten</span><span>Löschen</span></div>
                {booked.map((m) => {
                  const p = cur.perms[m.key];
                  const person = isPersonModule(m.key);
                  const asset = m.key === 'fahrzeuge' || m.key === 'maschinen' ? m.key : null;
                  return (
                    <div className="rrow" key={m.key}>
                      <span className="mname"><Icon d={m.icon} size={18} /><span>{m.label}
                        {EDIT_HINT[m.key] && <small className="rhint">{EDIT_HINT[m.key]}</small>}
                        {m.key === 'buchhaltung' && <small className="rhint">{cur.payroll ? 'mit Löhnen' : 'Löhne: Schalter oben'}</small>}
                        {m.key === 'einsatzplanung' && <small className="rhint">{cur.price_free ? 'mit eigenen Preisen' : 'Preise: Schalter oben'}</small>}
                        {asset && p && (p.scope === 'alle'
                          ? <small className="rhint">{asset === 'fahrzeuge' ? 'alle Fahrzeuge und Belege' : 'alle Maschinen'}</small>
                          : own ? <button type="button" className="linkbtn rhint rlink" onClick={() => setPick({ asset })}>{asset === 'fahrzeuge' ? 'Fahrzeuge' : 'Maschinen'} zuteilen ({assetCount(asset, cur.id)})</button>
                            : <small className="rhint">nur zugeteilte {asset === 'fahrzeuge' ? 'Fahrzeuge' : 'Maschinen'}</small>)}
                      </span></span>
                      <span><Toggle on={!!p} label={`${m.label}: Zugriff`} onChange={(v) => setPerm(m.key, v ? newPerm({ scope: person ? 'eigene' : 'alle' }) : null)} /></span>
                      <span className="rscope">
                        {!person ? <small className="muted">ganze Firma</small> : (
                          <>
                            <select aria-label={`${m.label}: wessen Einträge`} disabled={!p} value={p?.scope ?? 'eigene'}
                              onChange={(e) => {
                                const sc = e.target.value as Scope;
                                if (!p) return;
                                if (sc === 'personen') setPick({ mod: m.key });
                                else setPerm(m.key, { ...p, scope: sc, people: [] });
                              }}>
                              {(Object.keys(SCOPE_LABEL) as Scope[]).map((k) => <option key={k} value={k}>{SCOPE_LABEL[k]}</option>)}
                            </select>
                            {p?.scope === 'personen' && (
                              <button type="button" className="linkbtn" title={p.people.map(nameOf).join(', ')} aria-label={`${m.label}: Personen ändern`} onClick={() => setPick({ mod: m.key })}>
                                {p.people.length ? p.people.map((x) => firstName(nameOf(x))).join(', ') : 'Personen wählen'}</button>
                            )}
                          </>
                        )}
                      </span>
                      <span><Check on={!!p?.edit} disabled={!p} label={`${m.label}: bearbeiten`} onChange={(v) => p && setPerm(m.key, { ...p, edit: v })} /></span>
                      <span><Check on={!!p?.del} disabled={!p} label={`${m.label}: löschen`} onChange={(v) => p && setPerm(m.key, { ...p, del: v })} /></span>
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

      {dlg === 'new' && <NewEmployeeDialog company={company} free={free} superView={superView} pending={openReq?.additional ?? 0} onClose={() => setDlg(null)} onLicense={() => setDlg(superView ? 'lic' : 'req')}
        onSave={(input) => run(async () => { await backend.createEmployee(input); setDlg(null); }, `${input.full_name} ist angelegt.`)} />}
      {dlg === 'lic' && <LicenseDialog company={company} onClose={() => setDlg(null)}
        onSave={(n) => run(async () => { await backend.setLicenseCount(company.id, n); setDlg(null); }, `Jetzt ${n} Lizenzen.`)} />}
      {dlg === 'req' && <RequestDialog company={company} open={openReq} onClose={() => setDlg(null)}
        onSave={(n, note) => run(async () => { await backend.requestLicenses(n, note); setDlg(null); }, `Anfrage über ${n} weitere ${n === 1 ? 'Lizenz' : 'Lizenzen'} an Trick2 gesendet.`)} />}
      {dlg === 'pw' && cur && <PasswordDialog name={cur.full_name} onClose={() => setDlg(null)}
        onSave={(pw) => run(async () => { await backend.setEmployeePassword(cur.id, pw); setDlg(null); }, 'Neues Passwort gespeichert.')} />}
      {dlg === 'log' && <AuditDialog companyId={company.id} onClose={() => setDlg(null)} />}
      {dlg === 'close' && cur && (
        <Modal title="Konto schliessen?" onClose={() => setDlg(null)} footer={<><button className="btn" onClick={() => setDlg(null)}>Abbrechen</button>
          <button className="btn pri" onClick={() => void run(async () => { await backend.updateEmployee(cur.id, { active: false }); setDlg(null); },
            `Das Konto von ${cur.full_name} ist geschlossen. Die Lizenz ist frei für eine neue Person.`)}>Konto schliessen</button></>}>
          <p>Arbeitet {cur.full_name} nicht mehr bei {superView ? company.name : 'Ihnen'}? Nach dem Schliessen:</p>
          <ul className="closelist">
            <li><b>Kein Zugriff mehr:</b> {firstName(cur.full_name)} wird auf allen Geräten abgemeldet und kann sich nicht mehr anmelden.</li>
            <li><b>Lizenz frei:</b> Sie können damit sofort eine neue Person anlegen.</li>
            <li><b>Alles bleibt gespeichert:</b> Zeiten, Rapporte, Spesen, Lohnbelege und Dokumente. Das Konto wird nicht gelöscht.</li>
          </ul>
          <p className="muted small">Kommt {firstName(cur.full_name)} zurück, öffnen Sie das Konto mit «Zugang aktiv» wieder.</p>
        </Modal>
      )}
      {pick && 'mod' in pick && cur && cur.perms[pick.mod] && (
        <PeopleDialog who={cur.full_name} module={MODULES.find((x) => x.key === pick.mod)!.label} people={others}
          initial={cur.perms[pick.mod]!.scope === 'personen' ? cur.perms[pick.mod]!.people : []} onClose={() => setPick(null)}
          onSave={(ids) => { const p = cur.perms[pick.mod]!; setPerm(pick.mod, { ...p, scope: ids.length ? 'personen' : 'eigene', people: ids }); setPick(null); }} />
      )}
      {pick && 'asset' in pick && cur && (
        <AssetDialog kind={pick.asset} who={cur} vehicles={fleet.vehicles} machines={fleet.machines} nameOf={nameOf}
          onClose={() => setPick(null)} onChanged={loadFleet} />
      )}
    </>
  );
}

function NewEmployeeDialog({ company, free, superView, pending, onClose, onSave, onLicense }: {
  company: Company; free: number; superView: boolean; pending: number; onClose: () => void; onLicense: () => void;
  onSave: (i: Parameters<typeof backend.createEmployee>[0]) => Promise<void>;
}) {
  const [f, setF] = useState({ full_name: '', job_title: '', email: '', password: randomPassword(), role: 'mitarbeiter' as 'admin' | 'mitarbeiter', preset: 'tech' });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  if (free <= 0) {
    return (
      <Modal title="Alle Lizenzen vergeben" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Abbrechen</button>
        <button className="btn pri" onClick={onLicense}>{superView ? 'Lizenzen anpassen' : pending ? 'Anfrage ändern' : 'Lizenzen anfordern'}</button></>}>
        <p>{superView ? 'Die Firma nutzt' : 'Sie nutzen'} {company.used} von {company.license_count} Lizenzen. Für eine weitere Person braucht es eine zusätzliche Lizenz ({chf(company.price_per_license)} pro Monat). Geschlossene Konten belegen keine Lizenz.</p>
        <p className="note">Arbeitet jemand nicht mehr {superView ? 'in der Firma' : 'bei Ihnen'}? Schliessen Sie das Konto dieser Person (Schalter «Zugang aktiv»). Die Lizenz wird frei für die neue Person, alle Daten bleiben gespeichert.</p>
        {!superView && <p className="muted small">{pending ? `Ihre Anfrage über ${pending} weitere ${pending === 1 ? 'Lizenz' : 'Lizenzen'} ist bei Trick2 in Bearbeitung.` : 'Weitere Lizenzen fordern Sie bei Trick2 an. Nach der Bezahlung schaltet Trick2 sie frei.'}</p>}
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
          permissions: f.role === 'admin' || !p ? [] : p.on.filter((k) => company.modules.includes(k)).map((k) => ({ module_key: k, can_edit: p.edit.includes(k), can_delete: !!p.del?.includes(k), scope: !isPersonModule(k) || p.all?.includes(k) ? 'alle' : 'eigene' })) });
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
        {f.role === 'mitarbeiter' && p && <p className="muted small">Startet mit: {p.on.filter((k) => company.modules.includes(k)).map((k) => MODULES.find((m) => m.key === k)?.label).join(', ')}. In den persönlichen Modulen sieht die Person {p.all?.some((k) => company.modules.includes(k)) ? `die Einträge aller bei: ${p.all.filter((k) => company.modules.includes(k)).map((k) => MODULES.find((m) => m.key === k)?.label).join(', ')}, sonst nur die eigenen` : 'nur die eigenen Einträge'}. Danach einzeln anpassbar.</p>}
        <p className="muted small">Noch {free} freie {free === 1 ? 'Lizenz' : 'Lizenzen'}.</p>
      </form>
    </Modal>
  );
}

/** Personen wählen, deren Einträge die Person im Modul sieht (und je nach Recht bearbeitet und löscht) */
function PeopleDialog({ who, module, people, initial, onClose, onSave }: {
  who: string; module: string; people: Employee[]; initial: string[]; onClose: () => void; onSave: (ids: string[]) => void;
}) {
  const [ids, setIds] = useState<string[]>(initial.filter((x) => people.some((e) => e.id === x)));
  const flip = (id: string, v: boolean) => setIds((l) => (v ? [...l, id] : l.filter((x) => x !== id)));
  return (
    <Modal title={`${module}: Einträge von …`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn pri" onClick={() => onSave(people.filter((e) => ids.includes(e.id)).map((e) => e.id))}>Übernehmen</button></>}>
      <p className="muted small">{firstName(who)} sieht immer die eigenen Einträge. Zusätzlich die Einträge dieser Personen:</p>
      <div className="pickl">
        {people.map((e) => (
          <label key={e.id} className="row pickr"><Check on={ids.includes(e.id)} label={e.full_name} onChange={(v) => flip(e.id, v)} />
            <span><b>{e.full_name}</b>{e.job_title && <span className="muted small"> · {e.job_title}</span>}{!e.active && <span className="muted small"> · deaktiviert</span>}</span></label>
        ))}
        {!people.length && <p className="muted">Noch keine weiteren Mitarbeitenden.</p>}
      </div>
      <p className="muted small">Keine Person gewählt = nur eigene Einträge.</p>
    </Modal>
  );
}

/** Fahrzeuge oder Maschinen für eine Person freigeben. Wer als Fahrer/in bzw. zuständig eingetragen ist, sieht sie ohnehin. */
function AssetDialog({ kind, who, vehicles, machines, nameOf, onClose, onChanged }: {
  kind: 'fahrzeuge' | 'maschinen'; who: Employee; vehicles: Vehicle[]; machines: Machine[]; nameOf: (id: string) => string;
  onClose: () => void; onChanged: () => Promise<void>;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const list = kind === 'fahrzeuge'
    ? vehicles.map((v) => ({ id: v.id, title: v.plate, sub: [v.make, v.model].filter(Boolean).join(' '), owner: v.driver_id, shared: v.shared_with ?? [] }))
    : machines.map((m) => ({ id: m.id, title: m.name, sub: [m.kind, m.serial].filter(Boolean).join(' · '), owner: m.assignee_id, shared: m.shared_with ?? [] }));
  async function flip(id: string, shared: string[], v: boolean) {
    setBusy(id);
    try {
      await backend.update(kind === 'fahrzeuge' ? 'vehicles' : 'machines', id, { shared_with: v ? [...shared, who.id] : shared.filter((x) => x !== who.id) });
      await onChanged();
    } catch (x) { toast((x as Error).message, true); }
    setBusy(null);
  }
  const label = kind === 'fahrzeuge' ? 'Fahrzeuge' : 'Maschinen';
  return (
    <Modal title={`${label} für ${who.full_name}`} onClose={onClose} footer={<button className="btn pri" onClick={onClose}>Fertig</button>}>
      <p className="muted small">{firstName(who.full_name)} sieht nur die {label}, die hier angehakt sind{kind === 'fahrzeuge' ? ', samt deren Tankbelegen und Service' : ''}. Änderungen gelten sofort.</p>
      <div className="pickl">
        {list.map((a) => {
          const fixed = a.owner === who.id;
          return (
            <label key={a.id} className="row pickr"><Check on={fixed || a.shared.includes(who.id)} disabled={fixed || busy === a.id} label={a.title}
              onChange={(v) => void flip(a.id, a.shared, v)} />
              <span><b>{a.title}</b>{a.sub && <span className="muted small"> · {a.sub}</span>}<br />
                <span className="muted small">{fixed ? (kind === 'fahrzeuge' ? 'Fahrer/in: ' : 'Zuständig: ') + firstName(who.full_name) + ' (fest)' : a.owner ? (kind === 'fahrzeuge' ? 'Fahrer/in: ' : 'Zuständig: ') + nameOf(a.owner) : 'Niemand fest zugeteilt'}</span></span></label>
          );
        })}
        {!list.length && <p className="muted">Noch keine {label} erfasst.</p>}
      </div>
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
      <p className="muted small">Aktuell {company.used} aktive Benutzer. Weniger Lizenzen als aktive Benutzer sind nicht möglich.</p>
    </Modal>
  );
}

/** Firmen-Admin: weitere Lizenzen bei Trick2 anfordern (oder die offene Anfrage ändern). Bewusst ohne Plus/Minus:
 *  Die Firma fügt keine Lizenzen hinzu, sie nennt nur die gewünschte Anzahl; freischalten kann allein Trick2. */
function RequestDialog({ company, open, onClose, onSave }: { company: Company; open: LicenseRequest | null; onClose: () => void; onSave: (n: number, note: string) => Promise<void> }) {
  const max = Math.max(1, Math.min(200, 500 - company.license_count));
  const [v, setV] = useState(String(Math.min(max, open?.additional ?? 1)));
  const [note, setNote] = useState(open?.note ?? '');
  const [busy, setBusy] = useState(false);
  const n = /^\d+$/.test(v.trim()) ? Number(v.trim()) : NaN;
  const valid = Number.isInteger(n) && n >= 1 && n <= max;
  const p = company.price_per_license;
  return (
    <Modal title="Weitere Lizenzen bei Trick2 anfordern" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn pri" disabled={busy || !valid} onClick={async () => { setBusy(true); await onSave(n, note); setBusy(false); }}>{open ? 'Anfrage ändern' : 'Anfrage senden'}</button></>}>
      <p>Sie haben heute <b>{company.license_count} {company.license_count === 1 ? 'Lizenz' : 'Lizenzen'}</b> ({company.used} genutzt). Weitere Lizenzen schaltet nur Trick2 frei, nach der Bezahlung.</p>
      <div className="fl rqn"><label htmlFor="rq-n">Wie viele weitere Lizenzen möchten Sie anfordern?</label>
        <input id="rq-n" inputMode="numeric" autoComplete="off" value={v} onChange={(e) => setV(e.target.value.replace(/[^\d]/g, '').slice(0, 3))} aria-invalid={!valid} />
        {!valid && <span className="muted small">Bitte eine Zahl von 1 bis {max} eingeben.</span>}</div>
      {valid && <p className="lictotal small">Nach der Freischaltung durch Trick2: <b>{company.license_count + n} Lizenzen</b> · {chf((company.license_count + n) * p)} pro Monat <span className="muted">(+ {chf(n * p)})</span></p>}
      <div className="fl"><label htmlFor="rq-t">Bemerkung an Trick2 (freiwillig)</label>
        <textarea id="rq-t" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="z. B. ab wann Sie die Lizenzen brauchen" /></div>
      <p className="note">Mit der Anfrage ändert sich noch nichts: Sie behalten {company.license_count} {company.license_count === 1 ? 'Lizenz' : 'Lizenzen'}, bis Trick2 die weiteren freischaltet. Den Stand sehen Sie hier unter «Mitarbeiter &amp; Rechte».</p>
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
      {rows.map((a) => <li key={a.id}><span><b>{a.actor_name ?? 'System'}</b> {a.action}{a.by_owner && <> <span className="pill sky" title="Diesen Eintrag sieht die Firma nicht.">nur für Trick2</span></>}</span><time>{dateTimeCH(a.created_at)}</time></li>)}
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
