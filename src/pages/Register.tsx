import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { LogoMark } from '../components/Logo';
import { Icon } from '../components/Icon';
import { ErrorBox } from '../components/ui';
import { MaskPicker } from '../components/MaskPicker';
import { backend } from '../lib/backend';
import type { NewRegistration } from '../lib/types';

/** Öffentlich: trick2.com/#/registrieren. Die Firma wählt nur ihre Maske (Branche); welche Module sie erhält, sieht und
 *  bestimmt nur Trick2 beim Freischalten (0034_registrierung.sql). Es entsteht noch kein Login. Die ersten 30 Tage sind
 *  kostenlos (Testphase, beim Freischalten vorgewählt). */
export default function Register() {
  const [f, setF] = useState<NewRegistration>({ company_name: '', address: '', phone: '', mask: '', licenses: 5, admin_name: '', admin_email: '', note: '', website: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  useEffect(() => { document.title = 'Firma registrieren · Trick2'; return () => { document.title = 'Trick2'; }; }, []);
  const set = (k: keyof NewRegistration) => (e: { target: { value: string } }) => setF({ ...f, [k]: k === 'licenses' ? Number(e.target.value) : e.target.value });

  async function send(e: FormEvent) {
    e.preventDefault(); setErr(null);
    if (!f.mask) { setErr('Bitte wählen Sie Ihre Branche.'); document.getElementById('r-mask')?.scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
    if (!(f.licenses >= 1 && f.licenses <= 500)) { setErr('Bitte 1 bis 500 Mitarbeitende angeben.'); return; }
    setBusy(true);
    try { await backend.registerCompany(f); setSent(f.admin_email.trim().toLowerCase()); window.scrollTo({ top: 0 }); }
    catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }

  return (
    <div className="login">
      <section className="lbrand">
        <div className="lmark"><LogoMark size={56} /><span>Trick2</span></div>
        <p className="lclaim">30 Tage kostenlos testen. Wählen Sie Ihre Branche, Trick2 richtet alles für Sie ein.</p>
        <ul className="lpoints">
          <li><Icon name="check" size={18} />Die ersten 30 Tage sind kostenlos</li>
          <li><Icon name="check" size={18} />Branche wählen, Trick2 erledigt den Rest</li>
          <li><Icon name="check" size={18} />Auf Handy und Computer, für Ihr ganzes Team</li>
          <li><Icon name="check" size={18} />Nach der Freischaltung legen Sie Ihr Passwort selbst fest</li>
        </ul>
      </section>
      <section className="lform">
        {sent ? (
          <div className="card regcard regdone">
            <span className="tic"><Icon name="check" size={26} /></span>
            <h1>Vielen Dank!</h1>
            <p>Ihre Anmeldung ist bei Trick2 eingegangen. Wir prüfen sie und schalten Ihre Firma frei.</p>
            <p className="regfree-s">Ab der Freischaltung testen Sie Trick2 30 Tage kostenlos.</p>
            <p className="muted">Danach erhalten Sie eine E-Mail an <b>{sent}</b>, mit der Sie Ihr Passwort festlegen.</p>
            <Link className="btn" to="/">Zur Anmeldung</Link>
          </div>
        ) : (
          <form className="card form regcard" onSubmit={send} noValidate={false}>
            <h1>Firma registrieren</h1>
            <div className="regfree" id="r-free">
              <span className="rfic" aria-hidden="true"><Icon name="check" size={18} /></span>
              <span className="rftx"><b>30 Tage kostenlos testen</b><span>Mit der Registrierung entstehen Ihnen keine Kosten.</span></span>
            </div>
            <p className="muted">Wählen Sie Ihre Branche. Trick2 richtet alles Weitere für Sie ein.</p>
            <h2>Branche *</h2>
            <MaskPicker id="r-mask" name="r-mask" label="Branche" value={f.mask || null} onChange={(m) => { setF({ ...f, mask: m.key }); setErr(null); }} />
            <h2>Firma</h2>
            <div className="fl"><label htmlFor="r-c">Name der Firma *</label><input id="r-c" required minLength={2} maxLength={120} autoComplete="organization" value={f.company_name} onChange={set('company_name')} /></div>
            <div className="row2">
              <div className="fl"><label htmlFor="r-a">Adresse</label><input id="r-a" maxLength={200} autoComplete="street-address" value={f.address} onChange={set('address')} placeholder="Strasse Nr., PLZ Ort" /></div>
              <div className="fl"><label htmlFor="r-t">Telefon</label><input id="r-t" type="tel" maxLength={40} autoComplete="tel" value={f.phone} onChange={set('phone')} /></div>
            </div>
            <div className="fl"><label htmlFor="r-l">Wie viele Personen arbeiten mit Trick2?</label><input id="r-l" type="number" min={1} max={500} value={Number.isNaN(f.licenses) ? '' : f.licenses} onChange={set('licenses')} /></div>
            <h2>Wer verwaltet Trick2 in Ihrer Firma?</h2>
            <div className="row2">
              <div className="fl"><label htmlFor="r-n">Vor- und Nachname *</label><input id="r-n" required minLength={2} maxLength={120} autoComplete="name" value={f.admin_name} onChange={set('admin_name')} /></div>
              <div className="fl"><label htmlFor="r-e">E-Mail (Login) *</label><input id="r-e" type="email" required maxLength={200} autoComplete="email" value={f.admin_email} onChange={set('admin_email')} placeholder="name@firma.ch" /></div>
            </div>
            <div className="fl"><label htmlFor="r-m">Nachricht an Trick2</label><textarea id="r-m" rows={3} maxLength={1000} value={f.note} onChange={set('note')} placeholder="Was möchten Sie mit Trick2 erledigen? (freiwillig)" /></div>
            <div className="hp" aria-hidden="true"><label htmlFor="r-w">Website</label><input id="r-w" tabIndex={-1} autoComplete="off" value={f.website} onChange={set('website')} /></div>
            <ErrorBox msg={err} />
            <button className="btn pri" disabled={busy}>{busy ? 'Wird gesendet …' : 'Anmeldung senden'}</button>
            <p className="lreg">Ihre Firma nutzt Trick2 schon? <Link to="/">Anmelden</Link></p>
          </form>
        )}
      </section>
    </div>
  );
}
