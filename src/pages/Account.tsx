// Eigenes Konto: Passwort ändern (alle Rollen, auch Superadmin) und neues Passwort nach «Passwort vergessen»
import { useState, type FormEvent } from 'react';
import { useAuth, useMe } from '../auth/AuthContext';
import { LogoMark } from '../components/Logo';
import { ErrorBox, Modal, toast } from '../components/ui';
import { backend } from '../lib/backend';

/** Prüft die Eingabe, gibt eine Fehlermeldung oder null zurück */
function checkNew(next: string, repeat: string) {
  if (next.length < 8) return 'Das neue Passwort braucht mindestens 8 Zeichen.';
  if (next !== repeat) return 'Die beiden neuen Passwörter stimmen nicht überein.';
  return null;
}

function NewFields({ next, repeat, setNext, setRepeat }: { next: string; repeat: string; setNext: (v: string) => void; setRepeat: (v: string) => void }) {
  return (
    <>
      <div className="fl"><label htmlFor="pw-n">Neues Passwort</label>
        <input id="pw-n" type="password" autoComplete="new-password" required value={next} onChange={(e) => setNext(e.target.value)} />
        <span className="muted small">Mindestens 8 Zeichen, besser 12 oder mehr.</span></div>
      <div className="fl"><label htmlFor="pw-r">Neues Passwort wiederholen</label>
        <input id="pw-r" type="password" autoComplete="new-password" required value={repeat} onChange={(e) => setRepeat(e.target.value)} /></div>
    </>
  );
}

/** Dialog im Benutzermenü */
export function PasswordDialog({ onClose }: { onClose: () => void }) {
  const me = useMe();
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save(e: FormEvent) {
    e.preventDefault();
    const bad = !cur ? 'Bitte das bisherige Passwort eingeben.' : checkNew(next, repeat);
    if (bad) { setErr(bad); return; }
    setBusy(true); setErr(null);
    try { await backend.changeOwnPassword(cur, next); toast('Passwort geändert. Es gilt ab der nächsten Anmeldung auf allen Geräten.'); onClose(); }
    catch (x) { setErr((x as Error).message); setBusy(false); }
  }
  return (
    <Modal title="Passwort ändern" onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="pwf" disabled={busy}>Speichern</button></>}>
      <form id="pwf" className="form" onSubmit={(e) => void save(e)}>
        <p className="muted small">Angemeldet als <b>{me.profile.email}</b></p>
        <input type="email" autoComplete="username" value={me.profile.email} readOnly hidden />
        <div className="fl"><label htmlFor="pw-a">Bisheriges Passwort</label>
          <input id="pw-a" type="password" autoComplete="current-password" required value={cur} onChange={(e) => setCur(e.target.value)} /></div>
        <NewFields next={next} repeat={repeat} setNext={setNext} setRepeat={setRepeat} />
        <ErrorBox msg={err} />
      </form>
    </Modal>
  );
}

/** Ganze Seite nach dem Link «Passwort vergessen»: erst ein neues Passwort, dann weiter in die App */
export function RecoveryScreen() {
  const { me, endRecovery, signOut } = useAuth();
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save(e: FormEvent) {
    e.preventDefault();
    const bad = checkNew(next, repeat);
    if (bad) { setErr(bad); return; }
    setBusy(true); setErr(null);
    try { await backend.changeOwnPassword(null, next); toast('Neues Passwort gespeichert.'); endRecovery(); }
    catch (x) { setErr((x as Error).message); setBusy(false); }
  }
  return (
    <div className="boot">
      <LogoMark size={44} />
      <form className="card form recover" onSubmit={(e) => void save(e)}>
        <h1>Neues Passwort festlegen</h1>
        <p className="muted small">Für <b>{me?.profile.email}</b>. Danach geht es direkt weiter in Trick2.</p>
        <input type="email" autoComplete="username" value={me?.profile.email ?? ''} readOnly hidden />
        <NewFields next={next} repeat={repeat} setNext={setNext} setRepeat={setRepeat} />
        <ErrorBox msg={err} />
        <button className="btn pri" disabled={busy}>{busy ? 'Wird gespeichert …' : 'Passwort speichern'}</button>
        <button type="button" className="linkbtn" onClick={() => void signOut()}>Abbrechen und abmelden</button>
      </form>
    </div>
  );
}
