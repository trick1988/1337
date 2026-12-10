/* Trick2 · Push-Nachrichten im Service Worker (lesbare Quelle, wird vom erzeugten sw.js mit importScripts geladen).
 * Die Nachricht kommt verschlüsselt über den Push-Dienst des Browsers; der Browser entschlüsselt sie und gibt sie hier
 * als JSON weiter: { title, body, url, tag } (siehe supabase/functions/trick2-push/compose.ts). */
self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = { body: event.data ? event.data.text() : '' }; }
  const title = d.title || 'Trick2';
  event.waitUntil(self.registration.showNotification(title, {
    body: d.body || '',
    tag: d.tag || undefined,
    renotify: !!d.tag,
    icon: '/pwa-192.png',
    badge: '/pwa-192.png',
    lang: 'de-CH',
    data: { url: typeof d.url === 'string' && d.url.startsWith('/') ? d.url : '/' }
  }));
});

/* Antippen: Trick2 öffnen (ein offenes Fenster wird genutzt) und direkt zum Einsatz, zur Schicht oder zu den Dokumenten */
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin).href;
  event.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const win = list.find((c) => c.url.startsWith(self.location.origin));
    if (win) {
      await win.focus();
      if ('navigate' in win) { try { await win.navigate(url); return; } catch (e) { /* nicht gesteuert: neues Fenster */ } }
    }
    await self.clients.openWindow(url);
  })());
});
