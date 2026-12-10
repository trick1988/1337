// Push-Nachrichten auf diesem Gerät (0031_push.sql und Edge Function supabase/functions/trick2-push).
// Der Browser meldet sich beim Push-Dienst seines Herstellers an (Google, Apple, Mozilla, Microsoft) und gibt Trick2 eine
// Adresse und zwei Schlüssel. Trick2 verschlüsselt jede Nachricht für genau dieses Gerät. Ein- und ausschalten pro Gerät
// und Person; beim Abmelden erhält das Gerät keine Nachrichten dieser Person mehr.
import { backend } from './backend';

export type PushState = 'demo' | 'unsupported' | 'ios-install' | 'denied' | 'off' | 'on';

/** Auf diesem Gerät eingeschaltet für die Person mit dieser ID */
const KEY = 'trick2-push';
const stored = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
const store = (v: string | null) => { try { if (v) localStorage.setItem(KEY, v); else localStorage.removeItem(KEY); } catch { /* ohne Speicher eben nicht */ } };

const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export const DENIED_TEXT = 'Mitteilungen sind für Trick2 in den Einstellungen dieses Geräts blockiert. Erlauben Sie Mitteilungen für trick2.com '
  + '(im Browser bei den Website-Einstellungen, auf dem iPhone unter Einstellungen → Mitteilungen → Trick2) und versuchen Sie es nochmals.';

function b64u(buf: ArrayBuffer | null | undefined): string {
  if (!buf) return '';
  let s = '';
  new Uint8Array(buf).forEach((b) => { s += String.fromCharCode(b); });
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function unb64u(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Name des Geräts in der Liste der Geräte, z. B. «iPhone · Safari» */
function deviceName(): string {
  const ua = navigator.userAgent;
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? 'iPad'
    : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Gerät';
  const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return [os, br].filter(Boolean).join(' · ');
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  const r = await navigator.serviceWorker.getRegistration();
  if (r) return r;
  return Promise.race([navigator.serviceWorker.ready, new Promise<null>((res) => setTimeout(() => res(null), 5000))]);
}

/** Öffentlicher Schlüssel des Servers (null: Push ist auf dem Server noch nicht eingerichtet) */
export async function serverKey(): Promise<string | null> {
  if (backend.mode === 'demo') return null;
  return (await backend.rpc<string | null>('push_public_key', {})) || null;
}

export async function pushState(uid: string): Promise<PushState> {
  if (backend.mode === 'demo') return 'demo';
  if (!supported()) return isIOS() && !standalone() ? 'ios-install' : 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await registration();
  if (!reg) return 'unsupported';
  const sub = await reg.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' && stored() === uid ? 'on' : 'off';
}

async function register(sub: PushSubscription) {
  const j = sub.toJSON();
  await backend.rpc('push_subscribe', { p_endpoint: j.endpoint, p_p256dh: j.keys?.p256dh ?? '', p_auth: j.keys?.auth ?? '', p_device: deviceName() });
}

async function subscription(reg: ServiceWorkerRegistration, key: string): Promise<PushSubscription> {
  let sub = await reg.pushManager.getSubscription();
  // mit einem anderen Schlüssel angemeldet (Server neu eingerichtet): neu anmelden
  if (sub && b64u(sub.options.applicationServerKey) !== key) { await sub.unsubscribe().catch(() => undefined); sub = null; }
  return sub ?? reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64u(key) });
}

/**
 * Einschalten (nur nach einem Antippen: der Browser fragt dann um Erlaubnis).
 * key: vorher mit serverKey() geholt, damit zwischen Antippen und Anmeldung nichts wartet (Safari verlangt das).
 */
export async function enablePush(uid: string, key: string | null): Promise<void> {
  if (backend.mode === 'demo') throw new Error('In der Demo werden keine Push-Nachrichten versendet.');
  if (!supported()) throw new Error(isIOS() ? 'Auf dem iPhone und iPad zuerst Trick2 zum Home-Bildschirm hinzufügen und von dort öffnen.' : 'Dieser Browser unterstützt keine Push-Nachrichten.');
  const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (perm !== 'granted') throw new Error(perm === 'denied' ? DENIED_TEXT : 'Mitteilungen wurden nicht erlaubt.');
  const k = key ?? (await serverKey());
  if (!k) throw new Error('Push-Nachrichten sind auf dem Server noch nicht eingerichtet. Bitte später nochmals versuchen.');
  const reg = await registration();
  if (!reg) throw new Error('Die App ist auf diesem Gerät noch nicht vollständig geladen. Bitte die Seite neu laden und nochmals versuchen.');
  const sub = await subscription(reg, k);
  await register(sub);
  store(uid);
}

/** Ausschalten: dieses Gerät erhält keine Push-Nachrichten mehr */
export async function disablePush(): Promise<void> {
  store(null);
  if (backend.mode === 'demo' || !supported()) return;
  const sub = await (await registration())?.pushManager.getSubscription();
  if (!sub) return;
  await backend.rpc('push_unsubscribe', { p_endpoint: sub.endpoint }).catch(() => undefined);
  await sub.unsubscribe().catch(() => undefined);
}

/** Testnachricht an alle eigenen Geräte; liefert die Anzahl Geräte */
export const testPush = () => backend.rpc<number>('push_test', {});

let synced = '';
/**
 * Beim Start still nachführen: Die Browser erneuern ihre Push-Adresse ab und zu; der Server soll immer die aktuelle haben.
 * Fragt nie um Erlaubnis.
 */
export async function resyncPush(uid: string): Promise<void> {
  if (synced === uid || backend.mode === 'demo' || !supported() || Notification.permission !== 'granted' || stored() !== uid) return;
  synced = uid;
  const key = await serverKey();
  const reg = key ? await registration() : null;
  if (!key || !reg) return;
  await register(await subscription(reg, key));
}

/** Beim Abmelden: dieses Gerät erhält keine Nachrichten dieser Person mehr (beim nächsten Anmelden derselben Person wieder) */
export async function pushSignOut(): Promise<void> {
  synced = '';
  if (backend.mode === 'demo' || !supported() || !stored()) return;
  const sub = await (await registration())?.pushManager.getSubscription();
  if (sub) await backend.rpc('push_unsubscribe', { p_endpoint: sub.endpoint });
}
