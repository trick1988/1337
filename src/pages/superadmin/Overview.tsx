import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import { chf, dateCH, daysUntil, localISO, randomPassword } from '../../lib/format';
import { LICENSE_PRICE, type Company, type CompanyRegistration, type ModuleKey } from '../../lib/types';
import { MODULES } from '../../lib/modules';
import { BRANCHES, MASKS, maskByKey, maskModules, type MaskDef } from '../../lib/masks';
import { MaskPicker } from '../../components/MaskPicker';
import { Registrations } from './Registrations';
import { LicenseRequests } from './LicenseRequests';
import { BackupAlert } from './Backup';

export const STATUS: Record<Company['status'], [string, string]> = { aktiv: ['Aktiv', 'blue'], test: ['Test', 'sky'], gesperrt: ['Gesperrt', 'red'] };
export const statusOf = (c: Company): [string, string] =>
  c.status !== 'gesperrt' && daysUntil(c.subscription_until) <= 30 ? ['Verlängern', 'amber'] : STATUS[c.status];

export default function Overview() {
  const [list, setList] = useState<Company[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [add, setAdd] = useState(false);
  const [fromReg, setFromReg] = useState<CompanyRegistration | null>(null); // Firma aus einer Anmeldung anlegen
  const [regKey, setRegKey] = useState(0);
  const load = () => backend.listCompanies().then(setList).catch((x) => setErr((x as Error).message));
  useEffect(() => { void load(); }, []);

  const shown = useMemo(() => (list ?? []).filter((c) => !q || `${c.name} ${c.branch} ${c.admin_name}`.toLowerCase().includes(q.toLowerCase())), [list, q]);
  const active = (list ?? []).filter((c) => c.status !== 'gesperrt');
  const lic = active.reduce((s, c) => s + c.license_count, 0);
  const revenue = active.reduce((s, c) => s + c.license_count * c.price_per_license, 0);
  const renew = active.filter((c) => daysUntil(c.subscription_until) <= 30).length;

  async function toggleBlock(c: Company) {
    try {
      await backend.updateCompany(c.id, { status: c.status === 'gesperrt' ? 'aktiv' : 'gesperrt' });
      toast(c.status === 'gesperrt' ? `${c.name} ist wieder aktiv.` : `${c.name} ist gesperrt. Die Benutzer können sich nicht mehr anmelden.`);
      await load();
    } catch (x) { toast((x as Error).message, true); }
  }

  return (
    <AppShell title="Übersicht" actions={<button className="btn pri" onClick={() => setAdd(true)}><Icon name="plus" size={18} /><span className="hide-s">Unternehmen</span></button>}>
      <ErrorBox msg={err} />
      {!list && !err && <Spinner />}
      {list && (
        <>
          <BackupAlert />
          <div className="kpis">
            <div className="kpi"><span>Aktive Unternehmen</span><b>{active.length}</b></div>
            <div className="kpi"><span>Lizenzen total</span><b>{lic}</b></div>
            <div className="kpi"><span>Lizenzumsatz pro Monat ({lic} Lizenzen)</span><b>{chf(revenue)}</b></div>
            <div className="kpi"><span>Abos zur Verlängerung (30 Tage)</span><b className={renew ? 'amber' : ''}>{renew}</b></div>
          </div>
          <Registrations key={regKey} onCreate={(r) => setFromReg(r)} />
          <LicenseRequests companies={list} onChanged={() => void load()} />
          <div className="search"><Icon name="search" size={18} /><label htmlFor="sa-q" className="sr">Suche</label><input id="sa-q" placeholder="Firma, Branche oder Admin suchen" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <div className="tw">
            <table className="t stack">
              <thead><tr><th>Unternehmen</th><th>Branche</th><th className="num">Lizenzen</th><th>Abo bis</th><th>Status</th><th><span className="sr">Aktionen</span></th></tr></thead>
              <tbody>
                {shown.map((c) => {
                  const [s, tone] = statusOf(c);
                  return (
                    <tr key={c.id}>
                      <td data-l="Unternehmen"><b>{c.name}</b><br /><span className="muted small">Admin: {c.admin_name ?? '–'}</span></td>
                      <td data-l="Branche">{c.branch ?? '–'}</td>
                      <td data-l="Lizenzen" className="num">{c.used} / {c.license_count}</td>
                      <td data-l="Abo bis">{c.status === 'test' ? `Test bis ${dateCH(c.subscription_until)}` : dateCH(c.subscription_until)}</td>
                      <td data-l="Status"><span className={'pill ' + tone}>{s}</span></td>
                      <td className="acts">
                        <Link className="btn sm" to={`/superadmin/firma/${c.id}`}>Einsehen</Link>
                        <button className="btn sm" onClick={() => void toggleBlock(c)}>{c.status === 'gesperrt' ? 'Entsperren' : 'Sperren'}</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
      {add && <NewCompanyDialog onClose={() => setAdd(false)} onDone={() => { setAdd(false); void load(); }} />}
      {fromReg && <NewCompanyDialog reg={fromReg} onClose={() => setFromReg(null)} onDone={() => { setFromReg(null); setRegKey((k) => k + 1); void load(); }} />}
    </AppShell>
  );
}

function NewCompanyDialog({ reg, onClose, onDone }: { reg?: CompanyRegistration; onClose: () => void; onDone: () => void }) {
  const inYear = new Date(); inYear.setFullYear(inYear.getFullYear() + 1);
  const regMask = reg ? maskByKey(reg.mask) ?? null : null;
  const [f, setF] = useState({ name: reg?.company_name ?? '', branch: regMask ? regMask.branch || 'Andere' : '', address: reg?.address ?? '', license_count: reg?.licenses ?? 5, trial: true,
    admin_name: reg?.admin_name ?? '', admin_email: reg?.admin_email ?? '', admin_password: randomPassword() });
  const [mask, setMask] = useState<MaskDef | null>(regMask); // Pflicht: Branchenpaket mit passenden Modulen
  const [mods, setMods] = useState<ModuleKey[]>(regMask ? maskModules(regMask) : []);
  const [link, setLink] = useState(!!reg); // E-Mail «Passwort festlegen» an den Admin senden
  const [price, setPrice] = useState(LICENSE_PRICE);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const toggleMod = (k: ModuleKey, on: boolean) => setMods(on ? [...mods, k] : mods.filter((m) => m !== k));
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: k === 'license_count' ? Number(e.target.value) : e.target.value });
  const until = (() => { const d = new Date(); d.setDate(d.getDate() + 30); return localISO(f.trial ? d : inYear); })();
  function pickMask(m: MaskDef) {
    setMask(m); setMods(maskModules(m)); setErr(null);
    // Die Maske setzt die Branche; bei «Anderes» bleibt eine frei gewählte Branche stehen
    const own = f.branch && !MASKS.some((x) => x.branch === f.branch);
    setF({ ...f, branch: m.branch || (own ? f.branch : 'Andere') });
  }
  const fromMask = mask && mask.key !== 'anderes' ? maskModules(mask) : null;
  const changed = fromMask ? MODULES.filter((m) => fromMask.includes(m.key) !== mods.includes(m.key)).length : 0;
  return (
    <Modal title={reg ? 'Firma aus Anmeldung anlegen' : 'Neues Unternehmen'} onClose={onClose} wide footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="newco" disabled={busy}>{busy ? 'Wird angelegt …' : 'Anlegen'}</button></>}>
      <form id="newco" className="form" onSubmit={async (e) => {
        e.preventDefault(); setErr(null);
        if (!mask) { setErr('Bitte eine Maske wählen: Sie bestimmt die Module der Firma.'); document.getElementById('c-mask')?.scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
        if (!mods.length) { setErr('Bitte mindestens ein Modul auswählen.'); return; }
        if (!f.branch) { setErr('Bitte eine Branche wählen.'); return; }
        if (!(price >= 0)) { setErr('Bitte einen gültigen Preis pro Lizenz eingeben.'); return; }
        setBusy(true);
        try {
          const cid = await backend.createCompany({ ...f, subscription_until: until, ...(mods.length === MODULES.length ? {} : { modules: MODULES.map((m) => m.key).filter((k) => mods.includes(k)) }), ...(price !== LICENSE_PRICE ? { price_per_license: price } : {}) });
          if (reg) await backend.handleRegistration(reg.id, cid);
          let sent = '';
          if (link) {
            try { await backend.resetPassword(f.admin_email); sent = ` Die E-Mail zum Festlegen des Passworts ist an ${f.admin_email} unterwegs.`; }
            catch { sent = ' Die E-Mail zum Festlegen des Passworts konnte nicht gesendet werden: bitte das Startpasswort mitteilen.'; }
          }
          toast(`${f.name} ist angelegt (Maske ${mask.label}). Zugang für ${f.admin_name}: ${f.admin_email}.${sent}`); onDone();
        }
        catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
      }}>
        <div className="row2">
          <div className="fl"><label htmlFor="c-n">Firmenname *</label><input id="c-n" required value={f.name} onChange={set('name')} /></div>
          <div className="fl"><label htmlFor="c-b">Branche</label><select id="c-b" value={f.branch} onChange={set('branch')}>
            {!f.branch && <option value="">Zuerst Maske wählen</option>}
            {[...BRANCHES, ...(f.branch && !BRANCHES.includes(f.branch) ? [f.branch] : [])].map((b) => <option key={b}>{b}</option>)}</select></div>
        </div>
        <div className="row2">
          <div className="fl"><label htmlFor="c-a">Adresse</label><input id="c-a" value={f.address} onChange={set('address')} placeholder="Strasse Nr., PLZ Ort" /></div>
          <div className="fl"><label htmlFor="c-l">Lizenzen</label><input id="c-l" type="number" min={1} max={500} value={f.license_count} onChange={set('license_count')} /></div>
        </div>
        <label className="row"><input type="checkbox" checked={f.trial} onChange={(e) => setF({ ...f, trial: e.target.checked })} />30 Tage Testphase (sonst Abo für 1 Jahr)</label>
        <h3>Maske *</h3>
        <p className="muted small">{reg ? `Die Firma hat bei der Anmeldung die Maske «${regMask?.label ?? reg.mask}» gewählt. ` : ''}Die Maske gibt der Firma die passenden Module. Einzelne Module nehmen Sie unten dazu oder weg, auch später jederzeit unter «Einsehen».</p>
        <MaskPicker id="c-mask" name="c-mask" value={mask?.key ?? null} onChange={pickMask} />
        {mask && (
          <>
            <div className="modbar">
              <span><b>{mods.length} von {MODULES.length}</b> Modulen{fromMask ? (changed ? ` · ${changed} ${changed === 1 ? 'Änderung' : 'Änderungen'} zur Maske` : ' · wie die Maske') : ''}</span>
              {fromMask && changed > 0 && <button type="button" className="btn sm" onClick={() => setMods(fromMask)}>Wie Maske</button>}
              <button type="button" className="btn sm" disabled={mods.length === MODULES.length} onClick={() => setMods(MODULES.map((m) => m.key))}>Alle</button>
              <button type="button" className="btn sm" disabled={!mods.length} onClick={() => setMods([])}>Keine</button>
            </div>
            <div className="modlist" aria-label="Module auswählen">
              {MODULES.map((m) => (
                <label key={m.key} className="row"><input type="checkbox" checked={mods.includes(m.key)} onChange={(e) => toggleMod(m.key, e.target.checked)} /><Icon d={m.icon} size={18} />{m.label}</label>
              ))}
            </div>
          </>
        )}
        <div className="row2">
          <div className="fl"><label htmlFor="c-p">Preis pro Lizenz und Monat (Fr.)</label><input id="c-p" type="number" min={0} step={1} value={price} onChange={(e) => setPrice(e.target.value === '' ? NaN : Number(e.target.value))} /></div>
          <p className="muted small modhint">Zum Beispiel günstiger für ein Abo mit wenigen Modulen. Alles lässt sich später unter «Einsehen» ändern.</p>
        </div>
        <h3>Administrator/in der Firma</h3>
        <div className="row2">
          <div className="fl"><label htmlFor="c-an">Name *</label><input id="c-an" required value={f.admin_name} onChange={set('admin_name')} /></div>
          <div className="fl"><label htmlFor="c-ae">E-Mail (Login) *</label><input id="c-ae" type="email" required value={f.admin_email} onChange={set('admin_email')} /></div>
        </div>
        <div className="fl"><label htmlFor="c-ap">Startpasswort *</label><input id="c-ap" required minLength={8} value={f.admin_password} onChange={set('admin_password')} /></div>
        <label className="row"><input type="checkbox" checked={link} onChange={(e) => setLink(e.target.checked)} />E-Mail an {f.admin_email || 'den Admin'} senden: eigenes Passwort festlegen</label>
        <p className="muted small">Abo bis {dateCH(until)} · {chf(f.license_count * (price >= 0 ? price : 0))} pro Monat · {mask ? `Maske ${mask.label}, ${mods.length === MODULES.length ? `alle ${MODULES.length} Module` : `${mods.length} von ${MODULES.length} Modulen`}` : 'noch keine Maske gewählt'}. Anpassen jederzeit unter «Einsehen».</p>
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}
