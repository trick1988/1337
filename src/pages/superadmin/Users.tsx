import { useCallback, useEffect, useMemo, useState, type ChangeEvent } from 'react';
import { Link } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Avatar, ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import { randomPassword } from '../../lib/format';
import type { Profile } from '../../lib/types';

const ROLE = { superadmin: 'Superadmin', admin: 'Admin', mitarbeiter: 'Mitarbeiter/in' } as const;
type U = Profile & { company_name: string | null };

export default function Users() {
  const me = useMe();
  const [rows, setRows] = useState<U[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [add, setAdd] = useState(false);
  const [pwFor, setPwFor] = useState<U | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => backend.listAllUsers().then(setRows).catch((x) => setErr((x as Error).message)), []);
  useEffect(() => { void load(); }, [load]);
  const shown = useMemo(() => (rows ?? []).filter((u) => !q || `${u.full_name} ${u.email} ${u.company_name}`.toLowerCase().includes(q.toLowerCase())), [rows, q]);
  const supers = (rows ?? []).filter((u) => u.role === 'superadmin');
  const activeSupers = supers.filter((u) => u.active).length;

  async function toggle(u: U) {
    setBusy(true);
    try {
      await backend.updateEmployee(u.id, { active: !u.active });
      toast(u.active ? `${u.full_name} ist deaktiviert und kann sich nicht mehr anmelden.` : `${u.full_name} ist wieder aktiv.`);
      await load();
    } catch (x) { toast((x as Error).message, true); }
    finally { setBusy(false); }
  }

  return (
    <AppShell title="Alle Benutzer" actions={<button className="btn pri" onClick={() => setAdd(true)}><Icon name="plus" size={18} /><span className="hide-s">Superadmin</span></button>}>
      <ErrorBox msg={err} />
      {!rows && !err && <Spinner />}
      {rows && (
        <>
          <section className="card supers" aria-label="Superadmins">
            <h2>Superadmins</h2>
            <p className="muted small">Haben Zugriff auf alle Firmen, Lizenzen und Module. Es bleibt immer mindestens ein aktiver Superadmin bestehen.</p>
            <ul className="salist">
              {supers.map((u) => (
                <li key={u.id}>
                  <Avatar name={u.full_name} small />
                  <span className="lmain"><b>{u.full_name}{u.id === me.profile.id ? ' (Sie)' : ''}</b><span className="muted small">{u.email}</span></span>
                  <span className={'pill ' + (u.active ? 'blue' : '')}>{u.active ? 'aktiv' : 'deaktiviert'}</span>
                  {u.id !== me.profile.id && (
                    <span className="row">
                      <button className="btn sm" disabled={busy} onClick={() => setPwFor(u)} aria-label={`Neues Passwort für ${u.full_name}`}>Passwort</button>
                      <button className="btn sm" disabled={busy} onClick={() => void toggle(u)}>{u.active ? 'Deaktivieren' : 'Aktivieren'}</button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {activeSupers < 2 && <p className="warn">Es gibt nur einen aktiven Superadmin. Legen Sie eine Stellvertretung an, damit der Zugang nicht verloren geht, falls ein Passwort vergessen wird.</p>}
            <p className="muted small">Das eigene Passwort ändern Sie oben rechts im Benutzermenü unter «Passwort ändern».</p>
          </section>

          <div className="search"><Icon name="search" size={18} /><label htmlFor="u-q" className="sr">Suche</label><input id="u-q" placeholder="Name, E-Mail oder Firma" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <p className="muted small">{shown.length} von {rows.length} Benutzern</p>
          <div className="tw">
            <table className="t stack">
              <thead><tr><th>Name</th><th>Firma</th><th>Rolle</th><th>Status</th></tr></thead>
              <tbody>
                {shown.map((u) => (
                  <tr key={u.id}>
                    <td data-l="Name"><span className="cellname"><Avatar name={u.full_name} small /><span><b>{u.full_name}</b><br /><span className="muted small">{u.email}</span></span></span></td>
                    <td data-l="Firma">{u.company_id ? <Link to={`/superadmin/firma/${u.company_id}`}>{u.company_name}</Link> : '–'}</td>
                    <td data-l="Rolle">{ROLE[u.role]}</td>
                    <td data-l="Status"><span className={'pill ' + (u.active ? 'blue' : '')}>{u.active ? 'aktiv' : 'deaktiviert'}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {add && <NewSuperadmin onClose={() => setAdd(false)} onDone={() => { setAdd(false); void load(); }} />}
      {pwFor && <SetPassword user={pwFor} onClose={() => setPwFor(null)} />}
    </AppShell>
  );
}

/** Weiteren Superadmin anlegen, z. B. als Stellvertretung */
function NewSuperadmin({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ full_name: '', email: '', password: randomPassword() });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: ChangeEvent<HTMLInputElement>) => setF((o) => ({ ...o, [k]: e.target.value }));
  async function save() {
    setErr(null);
    if (f.full_name.trim().length < 2 || !f.email.includes('@')) { setErr('Bitte Name und E-Mail angeben.'); return; }
    if (f.password.length < 10) { setErr('Das Passwort für einen Superadmin braucht mindestens 10 Zeichen.'); return; }
    setBusy(true);
    try { await backend.createSuperadmin(f); toast(`Superadmin ${f.full_name.trim()} angelegt. Geben Sie das Passwort persönlich weiter.`); onDone(); }
    catch (x) { setErr((x as Error).message); setBusy(false); }
  }
  return (
    <Modal title="Superadmin anlegen" onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="saf" disabled={busy}>Anlegen</button></>}>
      <form id="saf" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="fl"><label htmlFor="sa-n">Name</label><input id="sa-n" required value={f.full_name} onChange={set('full_name')} placeholder="Vorname Nachname" /></div>
        <div className="fl"><label htmlFor="sa-e">E-Mail (Login)</label><input id="sa-e" type="email" required value={f.email} onChange={set('email')} placeholder="name@trick2.ch" /></div>
        <div className="fl"><label htmlFor="sa-p">Erstes Passwort</label><input id="sa-p" required value={f.password} onChange={set('password')} />
          <span className="muted small">Mindestens 10 Zeichen. Die Person ändert es nach der ersten Anmeldung unter «Passwort ändern».</span></div>
        <p className="note">Ein Superadmin sieht alle Firmen und kann Lizenzen, Module und Zugänge ändern. Nur an vertrauenswürdige Personen vergeben.</p>
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}

/** Neues Passwort für einen anderen Superadmin (falls vergessen) */
function SetPassword({ user, onClose }: { user: U; onClose: () => void }) {
  const [pw, setPw] = useState(randomPassword());
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save() {
    if (pw.length < 10) { setErr('Mindestens 10 Zeichen.'); return; }
    setBusy(true); setErr(null);
    try { await backend.setEmployeePassword(user.id, pw); toast(`Neues Passwort für ${user.full_name} gesetzt. Bitte persönlich weitergeben.`); onClose(); }
    catch (x) { setErr((x as Error).message); setBusy(false); }
  }
  return (
    <Modal title={`Passwort für ${user.full_name}`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" disabled={busy} onClick={() => void save()}>Passwort setzen</button></>}>
      <div className="fl"><label htmlFor="sp-p">Neues Passwort</label><input id="sp-p" value={pw} onChange={(e) => setPw(e.target.value)} minLength={10} /></div>
      <ErrorBox msg={err} />
    </Modal>
  );
}
