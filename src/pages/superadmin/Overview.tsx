import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import { chf, dateCH, daysUntil, localISO, randomPassword } from '../../lib/format';
import { LICENSE_PRICE, type Company, type ModuleKey } from '../../lib/types';
import { INDUSTRIES } from '../../lib/packages';
import { ModuleChecks, PackagePicker } from './Packages';
import { MODULES } from '../../lib/modules';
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
    <AppShell title="Übersicht" actions={<>
      <Link className="btn pkg-mobile" to="/superadmin/pakete">Pakete</Link>
      <button className="btn pri" aria-label="Unternehmen" onClick={() => setAdd(true)}><Icon name="plus" size={18} /><span className="hide-s">Unternehmen</span></button>
    </>}>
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
    </AppShell>
  );
}

function NewCompanyDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const inYear = new Date(); inYear.setFullYear(inYear.getFullYear() + 1);
  const [f, setF] = useState({ name: '', branch: 'Schädlingsbekämpfung', address: '', license_count: 5, trial: true, admin_name: '', admin_email: '', admin_password: randomPassword() });
  const [pick, setPick] = useState(false); // false = alle Module, true = einzeln auswählen
  const [mods, setMods] = useState<ModuleKey[]>([]);
  const [price, setPrice] = useState(LICENSE_PRICE);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [selected, setSelected] = useState('');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: k === 'license_count' ? Number(e.target.value) : e.target.value });
  const until = (() => { const d = new Date(); d.setDate(d.getDate() + 30); return localISO(f.trial ? d : inYear); })();
  return (
    <Modal title="Neues Unternehmen" onClose={() => !busy && onClose()} wide footer={<><button className="btn" disabled={busy} onClick={onClose}>Abbrechen</button><button className="btn pri" form="newco" disabled={busy}>{busy ? 'Wird angelegt …' : 'Anlegen'}</button></>}>
      <form id="newco" className="form" onSubmit={async (e) => {
        e.preventDefault(); setErr(null);
        if (pick && !mods.length) { setErr('Bitte mindestens ein Modul auswählen oder «Alle Module» wählen.'); return; }
        if (!(price >= 0)) { setErr('Bitte einen gültigen Preis pro Lizenz eingeben.'); return; }
        setBusy(true);
        try {
          await backend.createCompany({ ...f, subscription_until: until, ...(pick ? { modules: MODULES.map((m) => m.key).filter((k) => mods.includes(k)) } : {}), ...(price !== LICENSE_PRICE ? { price_per_license: price } : {}) });
          toast(`${f.name} ist angelegt. Zugang für ${f.admin_name}: ${f.admin_email}`); onDone();
        }
        catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
      }}>
        <div className="row2">
          <div className="fl"><label htmlFor="c-n">Firmenname *</label><input id="c-n" required value={f.name} onChange={set('name')} /></div>
          <div className="fl"><label htmlFor="c-b">Branche</label><select id="c-b" value={f.branch} onChange={set('branch')}>{[...INDUSTRIES, 'Sicherheit', 'Gemeindeverwaltung', 'Werkhof', 'Hauswartung', 'Reinigung', 'Gartenbau', 'Andere'].map((b) => <option key={b}>{b}</option>)}</select></div>
        </div>
        <div className="row2">
          <div className="fl"><label htmlFor="c-a">Adresse</label><input id="c-a" value={f.address} onChange={set('address')} placeholder="Strasse Nr., PLZ Ort" /></div>
          <div className="fl"><label htmlFor="c-l">Lizenzen</label><input id="c-l" type="number" min={1} max={500} value={f.license_count} onChange={set('license_count')} /></div>
        </div>
        <label className="row"><input type="checkbox" checked={f.trial} onChange={(e) => setF({ ...f, trial: e.target.checked })} />30 Tage Testphase (sonst Abo für 1 Jahr)</label>
        <h3>Branchenpaket übernehmen</h3>
        <PackagePicker selected={pick ? selected : ''} disabled={busy} onPick={(pkg) => {
          setPick(true); setSelected(pkg.id); setMods(pkg.modules); setErr(null);
          if (INDUSTRIES.includes(pkg.name)) setF({ ...f, branch: pkg.name });
        }} />
        <h3>Module &amp; Preis</h3>
        <div className="modpick" role="radiogroup" aria-label="Module">
          <label className="row"><input type="radio" name="c-mods" checked={!pick} onChange={() => setPick(false)} />Alle Module ({MODULES.length})</label>
          <label className="row"><input type="radio" name="c-mods" checked={pick} onChange={() => setPick(true)} />Einzeln auswählen{pick ? ` (${mods.length} gewählt)` : ''}</label>
        </div>
        {pick && <ModuleChecks value={mods} onChange={(keys) => { setMods(keys); setSelected(''); }} />}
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
        <p className="muted small">Abo bis {dateCH(until)} · {chf(f.license_count * (price >= 0 ? price : 0))} pro Monat · {pick ? `${mods.length} von ${MODULES.length} Modulen` : `alle ${MODULES.length} Module`}. Anpassen jederzeit unter «Einsehen».</p>
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}
