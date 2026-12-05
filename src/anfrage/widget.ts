// Anfrageformular für Kundinnen und Kunden: ohne Login, auf trick2.com/anfrage/<firma> oder als eine Zeile auf der Firmen-Website:
//   <script src="https://trick2.com/anfrage.js" data-firma="muster"></script>
// Dieselbe Datei läuft in der App (Seite /anfrage/…, Vorschau in «Formular und Link») und, beim Bauen nur übersetzt
// (nicht verkleinert), als trick2.com/anfrage.js auf fremden Websites. Darum ohne React und ohne weitere Abhängigkeiten.
// Das Formular steckt in einem Shadow DOM: Die Gestaltung der Website verändert es nicht und es verändert die Website nicht.
import { HEARD, TRACK_PARAMS, detectSource, telling, trackParams, type Source, type Touch } from './source';

/** Adresse der Edge Function trick2-anfrage (beim Bauen eingesetzt, leer im Demo-Modus) */
declare const __TRICK2_API__: string;
const API: string = typeof __TRICK2_API__ === 'string' ? __TRICK2_API__ : '';

export interface PublicForm {
  company: string; logo: string | null; title: string; intro: string | null; problems: string[];
  privacy_url: string | null; phone: string | null; website: string | null; confirm: boolean;
}
export interface LeadPayload {
  firma: string; problem: string; description: string; name: string; org: string; phone: string; email: string;
  street: string; zip: string; city: string; wish: string; source: Source; source_detail: string;
  /** Fotos als JPEG (Base64 ohne «data:») */
  photos: string[];
  /** Falle für Spam-Programme: Menschen sehen das Feld nicht und lassen es leer */
  website: string;
  /** Millisekunden zwischen Öffnen und Absenden (Programme senden sofort) */
  t: number;
}
export interface FormApi {
  load(slug: string): Promise<PublicForm | null>;
  submit(p: LeadPayload): Promise<void>;
}
export interface MountOptions {
  slug: string;
  api?: FormApi;
  /** im eigenen Fenster auf trick2.com (false) oder auf der Firmen-Website (true) */
  embedded?: boolean;
  /** Vorschau in der App: «Absenden» sendet nichts */
  preview?: boolean;
  /** Formular statt vom Server (Vorschau mit ungespeicherten Änderungen) */
  form?: PublicForm;
}

const STORE = 't2-herkunft';
const KEEP_DAYS = 30;
const MAX_PHOTOS = 3;
const EMAIL = /^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/;

/** Verbindung zur Edge Function trick2-anfrage */
export function httpApi(base = API): FormApi {
  const fail = async (r: Response) => {
    const j = await r.json().catch(() => null) as { error?: string } | null;
    throw new Error(j?.error || 'Die Anfrage konnte nicht gesendet werden. Bitte später nochmals versuchen oder anrufen.');
  };
  return {
    async load(slug) {
      if (!base) return null;
      const r = await fetch(`${base}?firma=${encodeURIComponent(slug)}`);
      if (r.status === 404) return null;
      if (!r.ok) await fail(r);
      return (await r.json()) as PublicForm;
    },
    async submit(p) {
      if (!base) throw new Error('Das Formular ist nicht verbunden.');
      const r = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(p) });
      if (!r.ok) await fail(r);
    }
  };
}

// ---------- Herkunft merken (auf der Firmen-Website, 30 Tage) ----------
/** Parameter der Adresse; in der Demo (Adresse mit #/anfrage/…?gclid=…) stehen sie hinter dem # */
const query = () => location.search || (location.hash.includes('?') ? location.hash.slice(location.hash.indexOf('?')) : '');
const nowTouch = (): Touch => ({ params: trackParams(query()), referrer: document.referrer || '' });
function readStored(): Touch | null {
  try {
    const x = JSON.parse(localStorage.getItem(STORE) || 'null') as (Touch & { at: number }) | null;
    return x && Date.now() - x.at < KEEP_DAYS * 864e5 ? { params: x.params ?? {}, referrer: x.referrer ?? '' } : null;
  } catch { return null; }
}
/** Besuch mit Herkunft (Anzeige, Google, Facebook …) merken, damit sie auch auf der Kontaktseite noch bekannt ist */
export function remember() {
  try {
    const t = nowTouch();
    if (telling(t, location.hostname.replace(/^www\./, ''))) localStorage.setItem(STORE, JSON.stringify({ ...t, at: Date.now() }));
  } catch { /* privat-Modus */ }
}
/** Links zum Formular auf trick2.com erhalten die Herkunft (z. B. gclid der Anzeige) */
export function decorateLinks(origin: string) {
  const t = nowTouch(), s = readStored();
  const params = { ...(s?.params ?? {}), ...t.params };
  if (!Object.keys(params).length) return;
  document.querySelectorAll<HTMLAnchorElement>('a[href*="/anfrage/"]').forEach((a) => {
    try {
      const u = new URL(a.href);
      if (u.origin !== origin) return;
      for (const k of TRACK_PARAMS) if (params[k] && !u.searchParams.has(k)) u.searchParams.set(k, params[k]);
      a.href = u.toString();
    } catch { /* fremder Link */ }
  });
}

// ---------- Fotos verkleinern ----------
async function shrink(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error('Dieses Bild kann nicht gelesen werden. Bitte ein JPG- oder PNG-Foto wählen.'));
      i.src = url;
    });
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.82).replace(/^data:[^,]*,/, '');
  } finally { URL.revokeObjectURL(url); }
}

// ---------- Darstellung ----------
const CSS = `
:host{all:initial;display:block}
*{box-sizing:border-box}
.f{font:15px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#12294A;background:#fff;border:1px solid #DCE5EF;border-radius:16px;max-width:560px;margin:0 auto;overflow:hidden;text-align:left}
.hd{display:flex;align-items:center;gap:12px;padding:16px 20px;border-bottom:1px solid #E7EEF6}
.hd img{max-height:44px;max-width:140px;object-fit:contain}
.ini{width:40px;height:40px;border-radius:10px;background:#EAF2FE;color:#2563EB;display:grid;place-items:center;font-weight:700;flex:none}
.hd b{font-size:16px;line-height:1.25}
.bd{padding:18px 20px 20px;display:grid;gap:14px}
h2{font-size:21px;line-height:1.25;margin:0}
p{margin:0}
.mut{color:#5A6B82;font-size:13.5px}
.chips{display:flex;flex-wrap:wrap;gap:8px}
.chip{font:inherit;font-size:14.5px;border:1px solid #C9D6E6;background:#fff;color:#12294A;border-radius:999px;padding:8px 14px;cursor:pointer;min-height:40px}
.chip[aria-pressed="true"]{border-color:#2563EB;background:#EAF2FE;color:#1d4ed8;font-weight:600}
label{display:grid;gap:5px;font-size:13.5px;font-weight:600;color:#33475f}
label i{font-style:normal;font-weight:400;color:#7a8aa0}
input,textarea,select{font:inherit;font-size:16px;color:#12294A;border:1px solid #C9D6E6;border-radius:10px;padding:10px 12px;background:#fff;width:100%;min-height:44px}
textarea{min-height:88px;resize:vertical}
input:focus,textarea:focus,select:focus,.chip:focus-visible,button:focus-visible{outline:2px solid #2563EB;outline-offset:1px}
.row{display:grid;grid-template-columns:110px 1fr;gap:10px}
.two{display:grid;grid-template-columns:1fr 1fr;gap:10px}
@media (max-width:460px){.two{grid-template-columns:1fr}}
fieldset{border:0;padding:0;margin:0;display:grid;gap:10px}
legend{font-weight:700;font-size:15px;padding:0;margin-bottom:8px}
.ph{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.ph figure{position:relative;margin:0;width:72px;height:72px;border-radius:10px;overflow:hidden;border:1px solid #DCE5EF}
.ph figure img{width:100%;height:100%;object-fit:cover}
.ph figure button{position:absolute;top:2px;right:2px;width:26px;height:26px;border-radius:50%;border:0;background:rgba(18,41,74,.75);color:#fff;font-size:16px;line-height:1;cursor:pointer}
.add{display:inline-flex;align-items:center;gap:6px;border:1px dashed #9db3cf;border-radius:10px;padding:10px 14px;color:#2563EB;font-weight:600;cursor:pointer;position:relative;min-height:44px}
.add input{position:absolute;inset:0;opacity:0;cursor:pointer;min-height:0}
.hp{position:absolute!important;left:-9999px!important;width:1px;height:1px;overflow:hidden}
.err{background:#FEF2F2;color:#B42318;border-radius:10px;padding:10px 12px;font-size:14px}
.note{background:#FFF7E6;color:#8a5a00;border-radius:10px;padding:10px 12px;font-size:13.5px}
.go{font:inherit;font-weight:700;font-size:16px;background:#2563EB;color:#fff;border:0;border-radius:12px;padding:13px 16px;cursor:pointer;min-height:48px}
.go[disabled]{opacity:.6;cursor:default}
.lnk{font:inherit;background:none;border:0;color:#2563EB;font-weight:600;cursor:pointer;padding:0}
a{color:#2563EB}
.ok{text-align:center;padding:26px 20px 28px;display:grid;gap:10px;justify-items:center}
.ok .ic{width:56px;height:56px;border-radius:50%;background:#E8F7EE;color:#15803d;display:grid;place-items:center;font-size:30px}
.ft{padding:10px 20px 14px;color:#8a99ad;font-size:12px;text-align:center}
`;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string | boolean | undefined> = {}, ...kids: (Node | string | null | false | undefined)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k === 'text') e.textContent = String(v); else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids) if (k) e.append(k);
  return e;
}
const initials = (s: string) => s.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || 'T2';

/** Formular in ein Element einsetzen. Liefert eine Funktion zum Entfernen. */
export function mountLeadForm(el: HTMLElement, o: MountOptions): () => void {
  const api = o.api ?? httpApi();
  const root: ShadowRoot | HTMLElement = el.shadowRoot ?? (el.attachShadow ? el.attachShadow({ mode: 'open' }) : el);
  root.replaceChildren(h('style', { text: CSS }), h('div', { class: 'f' }, h('div', { class: 'bd' }, h('p', { class: 'mut', text: 'Formular wird geladen …' }))));
  let alive = true;
  let opened = Date.now();   // Zeit seit dem Öffnen (Spam-Schutz), bei «Weitere Anfrage senden» neu
  const embedded = o.embedded ?? false;
  const stored = embedded ? readStored() : null;
  const now = nowTouch();

  const show = (...kids: Node[]) => { if (alive) root.replaceChildren(h('style', { text: CSS }), ...kids); };
  const fail = (msg: string) => show(h('div', { class: 'f' }, h('div', { class: 'bd' }, h('p', { class: 'err', text: msg }))));

  const start = (form: PublicForm) => {
    opened = Date.now();
    const st = { problem: '', photos: [] as string[], busy: false };
    const head = h('div', { class: 'hd' },
      form.logo ? h('img', { src: form.logo, alt: form.company }) : h('span', { class: 'ini', text: initials(form.company), 'aria-hidden': 'true' }),
      h('b', { text: form.company }));

    // Problem wählen (ein Knopf pro Problem, nochmals tippen = abwählen)
    const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Problem wählen' });
    const all = [...form.problems.filter((p) => p.trim()), ...(form.problems.some((p) => /^anderes$/i.test(p.trim())) ? [] : ['Anderes'])];
    for (const p of all) {
      const b = h('button', { type: 'button', class: 'chip', 'aria-pressed': 'false', text: p });
      b.addEventListener('click', () => {
        st.problem = st.problem === p ? '' : p;
        chips.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x.textContent === st.problem)));
      });
      chips.append(b);
    }
    const field = (name: string, label: string, extra: Record<string, string | boolean> = {}, hint = '') =>
      h('label', {}, h('span', { text: label }, hint ? h('i', { text: ' ' + hint }) : null), h('input', { name, ...extra }));
    const desc = h('textarea', { name: 'description', maxlength: '2000', placeholder: 'Was ist los, wo genau, seit wann?' });

    // Fotos (höchstens 3, im Browser verkleinert)
    const thumbs = h('div', { class: 'ph' });
    const pick = h('input', { type: 'file', accept: 'image/*', multiple: true, 'aria-label': 'Foto hinzufügen' });
    const addBtn = h('label', { class: 'add' }, '+ Foto hinzufügen', pick);
    const drawPhotos = () => {
      thumbs.replaceChildren(...st.photos.map((b64, i) => {
        const x = h('button', { type: 'button', 'aria-label': `Foto ${i + 1} entfernen`, text: '×' });
        x.addEventListener('click', () => { st.photos.splice(i, 1); drawPhotos(); });
        return h('figure', {}, h('img', { src: 'data:image/jpeg;base64,' + b64, alt: `Foto ${i + 1}` }), x);
      }), ...(st.photos.length < MAX_PHOTOS ? [addBtn] : []));
    };
    pick.addEventListener('change', async () => {
      const files = [...(pick.files ?? [])].slice(0, MAX_PHOTOS - st.photos.length);
      pick.value = '';
      for (const f of files) {
        try { st.photos.push(await shrink(f)); } catch (e) { setErr((e as Error).message); }
      }
      drawPhotos();
    });
    drawPhotos();

    const heard = h('select', { name: 'heard' }, h('option', { value: '', text: 'Bitte wählen (freiwillig)' }), ...HEARD.map(([k, t]) => h('option', { value: k, text: t })));
    const err = h('p', { class: 'err', role: 'alert' }); err.hidden = true;
    const setErr = (m: string) => { err.textContent = m; err.hidden = !m; if (m) err.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }); };
    const go = h('button', { type: 'submit', class: 'go', text: 'Anfrage senden' });
    const privacy = h('p', { class: 'mut' }, `Mit dem Absenden sind Sie einverstanden, dass ${form.company} Ihre Angaben zur Bearbeitung der Anfrage speichert und Sie kontaktiert.`,
      form.privacy_url ? h('span', {}, ' ', h('a', { href: form.privacy_url, target: '_blank', rel: 'noopener', text: 'Datenschutzerklärung' })) : null);

    const f = h('form', { class: 'bd', novalidate: true },
      h('h2', { text: form.title || 'Wobei dürfen wir helfen?' }),
      form.intro ? h('p', { class: 'mut', text: form.intro }) : null,
      o.preview ? h('p', { class: 'note', text: 'Vorschau: So sehen Ihre Kundinnen und Kunden das Formular.' }) : null,
      chips,
      h('label', {}, h('span', { text: 'Beschreibung' }), desc),
      thumbs,
      h('fieldset', {}, h('legend', { text: 'Adresse des Einsatzorts' }),
        field('street', 'Strasse und Nr.', { autocomplete: 'street-address', maxlength: '120' }),
        h('div', { class: 'row' }, field('zip', 'PLZ', { inputmode: 'numeric', autocomplete: 'postal-code', maxlength: '10' }), field('city', 'Ort', { autocomplete: 'address-level2', maxlength: '80' }))),
      h('fieldset', {}, h('legend', { text: 'Ihre Angaben' }),
        field('name', 'Name', { autocomplete: 'name', required: true, maxlength: '120' }),
        field('org', 'Firma, Verwaltung', { autocomplete: 'organization', maxlength: '120' }, '(freiwillig)'),
        h('div', { class: 'two' },
          field('phone', 'Telefon', { type: 'tel', autocomplete: 'tel', maxlength: '40' }),
          field('email', 'E-Mail', { type: 'email', autocomplete: 'email', maxlength: '200' })),
        h('p', { class: 'mut', text: 'Telefon oder E-Mail, damit wir Sie erreichen.' })),
      field('wish', 'Wunschtermin', { maxlength: '200', placeholder: 'z. B. so bald wie möglich, Dienstag vormittags' }, '(freiwillig)'),
      h('label', {}, h('span', { text: 'Wie sind Sie auf uns aufmerksam geworden?' }), heard),
      h('div', { class: 'hp', 'aria-hidden': 'true' }, h('label', {}, 'Website', h('input', { name: 'website', tabindex: '-1', autocomplete: 'off' }))),
      err, privacy, go);

    const val = (n: string) => ((f.elements.namedItem(n) as HTMLInputElement | null)?.value ?? '').trim();
    f.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (st.busy) return;
      const name = val('name'), phone = val('phone'), email = val('email'), description = val('description');
      if (!st.problem && !description) return setErr('Bitte ein Problem wählen oder kurz beschreiben, worum es geht.');
      if (!name) return setErr('Bitte Ihren Namen angeben.');
      if (!phone && !email) return setErr('Bitte Telefon oder E-Mail angeben, damit wir Sie erreichen.');
      if (email && !EMAIL.test(email)) return setErr('Bitte die E-Mail-Adresse prüfen.');
      if (phone && phone.replace(/\D/g, '').length < 9) return setErr('Bitte die Telefonnummer prüfen (mit Vorwahl).');
      setErr('');
      const src = detectSource({ now, stored, pageHost: location.hostname.replace(/^www\./, ''), embedded, heard: val('heard'), siteHost: form.website ?? '' });
      const p: LeadPayload = {
        firma: o.slug, problem: st.problem, description, name, org: val('org'), phone, email,
        street: val('street'), zip: val('zip'), city: val('city'), wish: val('wish'),
        source: src.source, source_detail: src.detail, photos: st.photos, website: val('website'), t: Date.now() - opened
      };
      st.busy = true; go.disabled = true; go.textContent = 'Wird gesendet …';
      try {
        if (!o.preview) await api.submit(p);
        done(name, email);
      } catch (e) {
        setErr((e as Error).message);
      } finally { st.busy = false; go.disabled = false; go.textContent = 'Anfrage senden'; }
    });

    const done = (name: string, email: string) => {
      const again = h('button', { type: 'button', class: 'lnk', text: 'Weitere Anfrage senden' });
      again.addEventListener('click', () => start(form));
      show(h('div', { class: 'f' }, head,
        h('div', { class: 'ok', role: 'status' },
          h('span', { class: 'ic', 'aria-hidden': 'true', text: '✓' }),
          h('h2', { text: `Vielen Dank, ${name.split(' ')[0]}!` }),
          h('p', { text: o.preview ? 'Vorschau: Es wurde nichts gesendet. Echte Anfragen kommen über den Link oder Ihre Website.' : `Ihre Anfrage ist bei ${form.company} angekommen. Wir melden uns so bald wie möglich.` }),
          !o.preview && form.confirm && email ? h('p', { class: 'mut', text: `Eine Bestätigung ist unterwegs an ${email}.` }) : null,
          form.phone ? h('p', { class: 'mut' }, 'Dringend? Rufen Sie uns an: ', h('a', { href: 'tel:' + form.phone.replace(/[^\d+]/g, ''), text: form.phone })) : null,
          again)));
    };

    show(h('div', { class: 'f' }, head, f, h('div', { class: 'ft', text: 'Sicher übermittelt mit Trick2' })));
  };

  if (o.form) start(o.form);
  else {
    api.load(o.slug).then((form) => {
      if (!form) fail('Dieses Anfrageformular gibt es nicht oder es ist ausgeschaltet.');
      else start(form);
    }).catch(() => fail('Das Formular kann gerade nicht geladen werden. Bitte später nochmals versuchen.'));
  }
  return () => { alive = false; root.replaceChildren(); };
}

/** trick2.com/anfrage.js: Herkunft merken, Links ergänzen und das Formular dort einsetzen, wo die Zeile steht */
export function autoInit() {
  const me = (document.currentScript as HTMLScriptElement | null) ?? document.querySelector<HTMLScriptElement>('script[src*="anfrage.js"][data-firma]');
  remember();
  let origin = '';
  try { origin = new URL(me?.src ?? '').origin; } catch { /* ohne Adresse */ }
  const run = () => {
    if (origin) decorateLinks(origin);
    const slug = me?.dataset.firma?.trim().toLowerCase();
    if (!me || !slug || me.dataset.modus === 'merken' || !me.parentNode) return;
    const box = document.createElement('div');
    box.className = 'trick2-anfrage';
    me.parentNode.insertBefore(box, me.nextSibling);
    mountLeadForm(box, { slug, embedded: true });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();
}
