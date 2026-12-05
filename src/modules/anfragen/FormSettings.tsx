import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { mountLeadForm, type FormApi } from '../../anfrage/widget';
import { ErrorBox, Spinner, Toggle, toast } from '../../components/ui';
import { backend, isDemo } from '../../lib/backend';
import type { CompanySettings, LeadForm } from '../../lib/data';
import { useFileUrl, useRows } from '../../lib/hooks';
import { defaultProblems, privacyText, publicView, slugFrom, validSlug } from './lead';

/** Adresse, unter der Kundinnen und Kunden das Formular öffnen */
export function publicOrigin(): string {
  const h = location.hostname;
  if (/(^|\.)trick2\.(com|ch)$/.test(h) || h === 'localhost' || h === '127.0.0.1') return location.origin;
  return 'https://trick2.com';
}

/** In die Zwischenablage (mit Ersatz für ältere Browser) */
async function copy(text: string, what: string) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const t = Object.assign(document.createElement('textarea'), { value: text });
    document.body.appendChild(t); t.select();
    try { document.execCommand('copy'); } finally { t.remove(); }
  }
  toast(`${what} kopiert.`);
}

type Draft = Pick<LeadForm, 'slug' | 'enabled' | 'title' | 'intro' | 'problems' | 'notify_office' | 'notify_email' | 'confirm_customer' | 'privacy_url'>;
const draftOf = (f: LeadForm): Draft => ({ slug: f.slug, enabled: f.enabled, title: f.title, intro: f.intro, problems: f.problems, notify_office: f.notify_office, notify_email: f.notify_email, confirm_customer: f.confirm_customer, privacy_url: f.privacy_url });

/** «Formular und Link»: Link und Einbau-Zeile, Probleme zur Auswahl, Texte, Benachrichtigung, Datenschutz, Vorschau */
export function FormSettings({ edit, onLead }: { edit: boolean; onLead: () => void }) {
  const me = useMe();
  const forms = useRows<LeadForm>('lead_forms');
  const settings = useRows<CompanySettings>('company_settings');
  const st = settings.rows?.[0] ?? null;
  const row = forms.rows?.[0] ?? null;
  const [d, setD] = useState<Draft | null>(null);
  const [add, setAdd] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const making = useRef(false);
  const company = me.company?.name ?? 'Ihre Firma';
  const logo = useFileUrl(st?.logo_path);

  useEffect(() => { if (row) setD(draftOf(row)); }, [row]);
  // Erstes Mal: Formular mit Link-Name aus dem Firmennamen und Problemen passend zur Branche anlegen
  useEffect(() => {
    if (!edit || !forms.rows || forms.rows.length || !settings.rows || making.current) return;
    making.current = true;
    void (async () => {
      const base = slugFrom(company);
      for (let i = 0; i < 6; i++) {
        const slug = i === 0 ? base : `${base.slice(0, 34)}-${i === 5 ? Math.random().toString(36).slice(2, 6) : i + 1}`;
        try {
          await backend.insert('lead_forms', { slug, problems: defaultProblems(me.company?.branch), notify_email: st?.email ?? null });
          await forms.reload();
          return;
        } catch (x) {
          const m = (x as Error).message;
          if (/company_id|schon eingerichtet/i.test(m)) { await forms.reload(); return; } // in einem anderen Fenster gleichzeitig angelegt
          if (!/vergeben|duplicate|unique|exist/i.test(m)) { setErr(m); return; }
        }
      }
      setErr('Kein freier Link-Name gefunden. Bitte unten einen eigenen wählen.');
    })();
  }, [edit, forms.rows, settings.rows]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = !!(row && d && JSON.stringify(draftOf(row)) !== JSON.stringify(d));
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((o) => (o ? { ...o, [k]: v } : o));
  const slug = row?.slug ?? '';
  const origin = publicOrigin();
  const link = `${origin}/anfrage/${slug}`;
  const embed = `<script src="${origin}/anfrage.js" data-firma="${slug}"></script>`;
  const keep = `<script src="${origin}/anfrage.js" data-firma="${slug}" data-modus="merken"></script>`;

  async function save() {
    if (!row || !d) return;
    setErr(null);
    const s = d.slug.trim().toLowerCase();
    if (!validSlug(s)) { setErr('Link-Name: 3 bis 40 Zeichen, nur Kleinbuchstaben, Ziffern und einzelne Bindestriche, nicht am Anfang oder Ende.'); return; }
    if (d.notify_office && d.notify_email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.notify_email.trim())) { setErr('Bitte die E-Mail-Adresse für die Benachrichtigung prüfen.'); return; }
    if (d.privacy_url && !/^https:\/\/\S+$/.test(d.privacy_url.trim())) { setErr('Die Datenschutzerklärung muss mit https:// beginnen.'); return; }
    if (!d.problems.length) { setErr('Bitte mindestens ein Problem zur Auswahl angeben.'); return; }
    setBusy(true);
    try {
      await backend.update('lead_forms', row.id, { ...d, slug: s, title: d.title.trim() || 'Wobei dürfen wir helfen?', intro: d.intro?.trim() || null, notify_email: d.notify_email?.trim() || null, privacy_url: d.privacy_url?.trim() || null });
      await forms.reload();
      toast(s !== row.slug ? `Gespeichert. Der Link lautet jetzt ${origin}/anfrage/${s}.` : 'Gespeichert.');
    } catch (x) { setErr(/duplicate|unique|exist/i.test((x as Error).message) ? 'Dieser Link-Name ist schon vergeben.' : (x as Error).message); }
    finally { setBusy(false); }
  }
  function addProblem() {
    const p = add.trim().slice(0, 60);
    if (!d || !p) return;
    if (d.problems.some((x) => x.toLowerCase() === p.toLowerCase())) { toast('Dieses Problem steht schon in der Liste.', true); return; }
    if (d.problems.length >= 20) { toast('Höchstens 20 Probleme.', true); return; }
    set('problems', [...d.problems, p]); setAdd('');
  }

  // Vorschau mit den ungespeicherten Änderungen. In der Demo wird die Anfrage wirklich erfasst (im Browser).
  const view = useMemo(() => (d ? publicView({ ...d, intro: d.intro, privacy_url: d.privacy_url, confirm_customer: d.confirm_customer }, company, logo, st?.phone ?? null, st?.website ?? null) : null), [d, company, logo, st]);
  const prevRef = useRef<HTMLDivElement>(null);
  const onLeadRef = useRef(onLead);
  onLeadRef.current = onLead;
  const key = JSON.stringify(view);
  useEffect(() => {
    if (!view || !prevRef.current) return;
    const base = backend.publicLeadApi();
    const api: FormApi = { load: base.load, submit: async (p) => { await base.submit(p); onLeadRef.current(); } };
    return mountLeadForm(prevRef.current, { slug, form: view, preview: !isDemo || dirty, api, embedded: false });
  }, [key, slug, dirty]); // eslint-disable-line react-hooks/exhaustive-deps

  if (forms.err) return <ErrorBox msg={forms.err} />;
  if (!forms.rows || (edit && !row && !err)) return <Spinner label="Formular wird eingerichtet …" />;
  if (!row || !d) return <><ErrorBox msg={err} />{!err && <p className="muted">Das Anfrageformular ist noch nicht eingerichtet. Das kann eine Person mit Bearbeitungsrecht für «Anfragen» tun.</p>}</>;

  return (
    <div className="leadform">
      <div className="leadform-main">
        <section className="card">
          <div className="sechead"><h2>Ihr Anfrage-Link</h2>
            <span className="row">{edit ? <Toggle on={d.enabled} onChange={(v) => set('enabled', v)} label="Formular ist online" /> : null}<span className={'pill ' + (row.enabled ? 'green' : '')}>{row.enabled ? 'Online' : 'Ausgeschaltet'}</span></span></div>
          <p className="muted small">Für den Knopf «Jetzt anfragen» auf Ihrer Website, bei Google (Unternehmensprofil) und auf Facebook.</p>
          <div className="copyrow"><code className="code">{link}</code><button className="btn" onClick={() => void copy(link, 'Link')}>Kopieren</button><a className="btn" href={link} target="_blank" rel="noreferrer">Öffnen</a></div>
          <p className="muted small">Oder das Formular direkt in Ihre Website einbauen (eine Zeile für Ihren Webdesigner, an der Stelle, wo das Formular erscheinen soll):</p>
          <div className="copyrow"><code className="code">{embed}</code><button className="btn" onClick={() => void copy(embed, 'Einbau-Zeile')}>Kopieren</button></div>
          <details className="more">
            <summary>Werbung richtig zuordnen (Google Ads, Facebook, local.ch)</summary>
            <p className="muted small">Trick2 erkennt die Herkunft automatisch: Klick auf eine Google-Anzeige, Google-Suche, Facebook, Instagram, local.ch und search.ch sowie Ihre Website. Für Links, die Sie selbst setzen, gibt es eigene Adressen:</p>
            {([['facebook', 'Facebook'], ['instagram', 'Instagram'], ['verzeichnis', 'local.ch / search.ch'], ['google', 'Google-Unternehmensprofil']] as const).map(([q, l]) => (
              <div className="copyrow sm" key={q}><span className="clbl">{l}</span><code className="code">{`${link}?quelle=${q}`}</code><button className="btn sm" onClick={() => void copy(`${link}?quelle=${q}`, `Link für ${l}`)}>Kopieren</button></div>
            ))}
            <p className="muted small">Wenn das Formular nicht auf der Seite steht, auf der die Anzeige landet (z. B. Startseite, dann Kontaktseite): diese Zeile auf allen Seiten der Website einbauen. Sie zeigt nichts an und merkt sich nur die Herkunft für 30 Tage im Browser, ohne Cookies.</p>
            <div className="copyrow"><code className="code">{keep}</code><button className="btn sm" onClick={() => void copy(keep, 'Zeile')}>Kopieren</button></div>
          </details>
          {edit && (
            <details className="more">
              <summary>Link-Name ändern</summary>
              <div className="fl"><label htmlFor="lf-slug">Link-Name</label><input id="lf-slug" value={d.slug} maxLength={40} onChange={(e) => set('slug', e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))} />
                <span className="muted small">Achtung: Der bisherige Link und die Einbau-Zeile funktionieren danach nicht mehr.</span></div>
            </details>
          )}
        </section>

        <section className="card">
          <h2>Probleme zur Auswahl</h2>
          <div className="chips">
            {d.problems.map((p) => (
              <span key={p} className="chip">{p}{edit && <button type="button" className="chipx" aria-label={`${p} entfernen`} onClick={() => set('problems', d.problems.filter((x) => x !== p))}>×</button>}</span>
            ))}
            {edit && (
              <span className="chip add">
                <input aria-label="Problem hinzufügen" value={add} maxLength={60} placeholder="+ hinzufügen" onChange={(e) => setAdd(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addProblem(); } }} onBlur={addProblem} />
              </span>
            )}
          </div>
          <p className="muted small">«Anderes» steht im Formular immer zur Wahl.</p>
          {edit && (
            <div className="form">
              <div className="fl"><label htmlFor="lf-t">Überschrift</label><input id="lf-t" value={d.title} maxLength={80} onChange={(e) => set('title', e.target.value)} /></div>
              <div className="fl"><label htmlFor="lf-i">Einleitung (freiwillig)</label><textarea id="lf-i" rows={2} maxLength={300} value={d.intro ?? ''} onChange={(e) => set('intro', e.target.value)} placeholder="z. B. Wir melden uns innert 2 Stunden. Bei Wespen meist noch am selben Tag." /></div>
            </div>
          )}
        </section>

        <section className="card">
          <h2>Benachrichtigung</h2>
          <div className="swrow"><span>Neue Anfragen erscheinen sofort im Eingang, mit Zahl im Menü</span><span className="pill green">Immer</span></div>
          <div className="swrow"><span>Mail an {d.notify_email || st?.email || 'die Firmenadresse'}</span>{edit ? <Toggle on={d.notify_office} onChange={(v) => set('notify_office', v)} label="Mail bei neuer Anfrage" /> : <span className="pill">{d.notify_office ? 'Ein' : 'Aus'}</span>}</div>
          {edit && d.notify_office && <div className="fl"><label htmlFor="lf-m">An diese Adresse</label><input id="lf-m" type="email" value={d.notify_email ?? ''} maxLength={200} placeholder={st?.email ?? 'info@ihre-firma.ch'} onChange={(e) => set('notify_email', e.target.value)} /></div>}
          <div className="swrow"><span>Bestätigung an den Kunden senden</span>{edit ? <Toggle on={d.confirm_customer} onChange={(v) => set('confirm_customer', v)} label="Bestätigung an den Kunden" /> : <span className="pill">{d.confirm_customer ? 'Ein' : 'Aus'}</span>}</div>
          {st?.mail_mode !== 'smtp' && (d.notify_office || d.confirm_customer) && (
            <p className="warn small">Mails gehen über Ihr eigenes Postfach. Bitte unter {me.profile.role === 'admin' ? <Link to="/einstellungen">Einstellungen</Link> : 'Einstellungen'} «E-Mail-Versand» auf «Direkt aus Trick2» stellen, sonst kommen die Anfragen nur im Eingang an.</p>
          )}
        </section>

        <section className="card">
          <h2>Datenschutz</h2>
          <p className="muted small">Im Formular steht ein kurzer Hinweis zum Datenschutz. Fügen Sie diesen Abschnitt in die Datenschutzerklärung Ihrer Website ein und verlinken Sie sie hier.</p>
          <textarea className="code" readOnly rows={7} value={privacyText(company)} aria-label="Textbaustein Datenschutz" />
          <div className="row wrap"><button className="btn sm" onClick={() => void copy(privacyText(company), 'Text')}>Text kopieren</button></div>
          {edit && <div className="fl"><label htmlFor="lf-p">Link zu Ihrer Datenschutzerklärung</label><input id="lf-p" type="url" value={d.privacy_url ?? ''} maxLength={300} placeholder="https://www.ihre-firma.ch/datenschutz" onChange={(e) => set('privacy_url', e.target.value)} /></div>}
        </section>

        <ErrorBox msg={err} />
        {edit && (
          <div className={'savebar' + (dirty ? ' on' : '')}>
            <span className="muted small">{dirty ? 'Ungespeicherte Änderungen' : 'Alles gespeichert'}</span>
            {dirty && <button className="btn" onClick={() => setD(draftOf(row))} disabled={busy}>Verwerfen</button>}
            <button className="btn pri" onClick={() => void save()} disabled={busy || !dirty}>Speichern</button>
          </div>
        )}
      </div>

      <aside className="leadform-prev" aria-label="Vorschau">
        <p className="muted small">Vorschau, wie Ihre Kunden es sehen{isDemo && !dirty ? ' (in der Demo wird die Anfrage wirklich erfasst)' : ''}</p>
        <div className="leadphone"><div ref={prevRef} className="leadphone-in" /></div>
      </aside>
    </div>
  );
}
