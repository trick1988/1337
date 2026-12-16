// Öffentliche Seite trick2.com/melden/<schluessel>: Mangel per QR-Code melden, ohne Anmeldung (für Mieter, Nutzer und Besucher eines Objekts).
// Die Meldung landet als «neu» in den Mängelmeldungen der Firma. Server: Edge Function trick2-meldung, 0046_qr_meldung.sql.
import { useEffect, useRef, useState } from 'react';
import { Icon } from '../components/Icon';
import { FileButton } from '../components/kit';
import { LogoMark } from '../components/Logo';
import { ErrorBox, Spinner } from '../components/ui';
import { backend } from '../lib/backend';
import { preparePhoto } from '../lib/files';
import { MAX_PHOTOS, formError, type QrForm } from '../modules/maengel/qr';

interface Photo { key: string; b64: string; url: string }
const msg = (e: unknown) => (e as Error).message;

/** Foto verkleinern (höchstens 1600 Pixel, JPEG) und als Base64 ohne «data:»-Vorspann */
async function toPhoto(f: File): Promise<Photo> {
  const p = await preparePhoto(f);
  const data = await new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(new Error('Foto konnte nicht gelesen werden.'));
    r.readAsDataURL(p.blob);
  });
  if (data.length > 2_000_000) throw new Error('Das Foto ist zu gross. Bitte ein anderes wählen.');
  return { key: Math.random().toString(36).slice(2), b64: data.slice(data.indexOf(',') + 1), url: data };
}

export default function PublicDefect({ token }: { token: string }) {
  const api = useRef(backend.publicDefectApi()).current;
  const opened = useRef(Date.now());
  const [form, setForm] = useState<QrForm | null | undefined>(undefined);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [f, setF] = useState({ title: '', description: '', category: '', room: '', name: '', contact: '', website: '' });
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<{ no: number | null } | null>(null);

  useEffect(() => {
    document.title = 'Mangel melden';
    let live = true;
    api.load(token).then((x) => {
      if (!live) return;
      setForm(x);
      if (x) setF((o) => ({ ...o, category: x.category }));
    }, (e) => live && setLoadErr(msg(e)));
    return () => { live = false; };
  }, [api, token]);

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF((o) => ({ ...o, [k]: e.target.value }));

  async function add(files: File[]) {
    setErr(null);
    try {
      const room = MAX_PHOTOS - photos.length;
      if (files.length > room) setErr(`Höchstens ${MAX_PHOTOS} Fotos.`);
      const list: Photo[] = [];
      for (const x of files.slice(0, room)) list.push(await toPhoto(x));
      setPhotos((o) => [...o, ...list]);
    } catch (e) { setErr(msg(e)); }
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const payload = { p: token, ...f, photos: photos.map((x) => x.b64), t: Date.now() - opened.current };
    const fe = formError(payload);
    if (fe) { setErr(fe); return; }
    setErr(null); setBusy(true);
    try { setSent(await api.submit(payload)); window.scrollTo(0, 0); } catch (x) { setErr(msg(x)); } finally { setBusy(false); }
  }

  const head = form && (
    <header className="qrhead">
      {form.logo ? <img src={form.logo} alt={`Logo ${form.company}`} className="qrlogo" /> : <b className="qrco">{form.company}</b>}
      <div>
        <h1>Mangel melden</h1>
        <p className="muted"><b>{form.name}</b>{form.place && form.place !== form.name ? ` · ${form.place}` : ''}</p>
      </div>
    </header>
  );

  return (
    <main className="pubform">
      <div className="pubin">
        {form === undefined && !loadErr && <div className="card qrcard"><Spinner /></div>}
        {loadErr && <div className="card qrcard"><ErrorBox msg={loadErr} /></div>}
        {form === null && (
          <div className="card qrcard" role="alert">
            <h1>QR-Code nicht aktiv</h1>
            <p>Dieser QR-Code ist nicht (mehr) aktiv. Bitte melden Sie den Mangel direkt bei der Verwaltung oder dem Hauswart.</p>
          </div>
        )}

        {form && sent && (
          <div className="card qrcard qrdone" role="status">
            {head}
            <div className="qrok"><Icon name="check" size={28} /></div>
            <h2>Vielen Dank für Ihre Meldung!</h2>
            {sent.no != null && <p>Ihre Meldung ist unter der Nummer <b>M-{sent.no}</b> eingegangen.</p>}
            <p className="muted">{form.company} kümmert sich darum. {f.contact.trim() ? 'Bei Rückfragen melden wir uns bei Ihnen.' : ''}</p>
            <button className="btn" onClick={() => {
              setSent(null); setPhotos([]); setF((o) => ({ ...o, title: '', description: '', room: '', category: form.category }));
              opened.current = Date.now();
            }}>Weiteren Mangel melden</button>
          </div>
        )}

        {form && !sent && (
          <form className="card qrcard" onSubmit={(e) => void send(e)} noValidate>
            {head}
            <p className="qrlead">Ohne Anmeldung: Beschreiben Sie kurz, was defekt ist, und hängen Sie wenn möglich ein Foto an.</p>
            <div className="fl"><label htmlFor="qr-title">Was ist defekt? *</label>
              <input id="qr-title" value={f.title} onChange={set('title')} maxLength={120} placeholder="z. B. Licht im Treppenhaus brennt nicht" required /></div>
            <div className="fl"><label htmlFor="qr-room">Wo genau?</label>
              <input id="qr-room" value={f.room} onChange={set('room')} maxLength={80} placeholder="z. B. 2. Stock, Waschküche, Eingang B" /></div>
            <div className="fl"><label htmlFor="qr-desc">Beschreibung</label>
              <textarea id="qr-desc" value={f.description} onChange={set('description')} rows={3} maxLength={2000} placeholder="Seit wann? Wie gross? Besteht eine Gefahr?" /></div>
            {form.categories.length > 0 && (
              <div className="fl"><label htmlFor="qr-cat">Art des Mangels</label>
                <select id="qr-cat" value={f.category} onChange={set('category')}>
                  <option value="">Weiss nicht</option>
                  {[...new Set([form.category, ...form.categories].filter(Boolean))].map((c) => <option key={c} value={c}>{c}</option>)}
                </select></div>
            )}
            <div className="fl"><span className="lbl">Fotos ({photos.length} von {MAX_PHOTOS})</span>
              <div className="dfphotos">
                {photos.map((p, i) => (
                  <span key={p.key} className="dfthumb">
                    <span className="dfimg"><img src={p.url} alt={`Foto ${i + 1}`} /></span>
                    <button type="button" className="dfx" onClick={() => setPhotos((o) => o.filter((x) => x.key !== p.key))} aria-label={`Foto ${i + 1} entfernen`}><Icon name="x" size={14} /></button>
                  </span>
                ))}
                {photos.length < MAX_PHOTOS && (
                  <span className="dfadd">
                    <FileButton accept="image/*" capture="environment" onFile={(x) => void add([x])}><Icon name="camera" size={18} />Foto aufnehmen</FileButton>
                    <FileButton accept="image/*" multiple onFiles={(x) => void add(x)}>Bild wählen</FileButton>
                  </span>
                )}
              </div></div>
            <fieldset className="qrwho">
              <legend>Ihre Angaben <span className="muted">(freiwillig, für Rückfragen)</span></legend>
              <div className="row2">
                <div className="fl"><label htmlFor="qr-name">Name</label>
                  <input id="qr-name" value={f.name} onChange={set('name')} maxLength={80} autoComplete="name" /></div>
                <div className="fl"><label htmlFor="qr-contact">Telefon oder E-Mail</label>
                  <input id="qr-contact" value={f.contact} onChange={set('contact')} maxLength={120} autoComplete="email" inputMode="email" /></div>
              </div>
            </fieldset>
            {/* verstecktes Feld: Programme füllen es aus, Menschen sehen es nicht */}
            <div className="qrhp" aria-hidden="true">
              <label htmlFor="qr-web">Website</label>
              <input id="qr-web" tabIndex={-1} autoComplete="off" value={f.website} onChange={set('website')} />
            </div>
            <ErrorBox msg={err} />
            <button className="btn pri qrsend" type="submit" disabled={busy}>{busy ? 'Wird gesendet …' : 'Meldung senden'}</button>
            <p className="small muted qrnote">
              Bei Gefahr (Feuer, Wasser, Gas, Verletzte) bitte sofort den Notruf wählen{form.phone ? <> oder {form.company} anrufen: <a href={`tel:${form.phone.replace(/[^\d+]/g, '')}`}>{form.phone}</a></> : ''}.
              Ihre Angaben gehen nur an {form.company}.
            </p>
          </form>
        )}
        <p className="qrby small muted"><LogoMark size={16} /> Meldung über Trick2</p>
      </div>
    </main>
  );
}
