/**
 * Neue Version der App (Service Worker): Sobald die neue Version übernimmt, lädt die Seite neu,
 * damit niemand mit einer alten Version weiterarbeitet. Nie mitten in einer Eingabe, in einem offenen
 * Dialog oder während der Tab unsichtbar ist (z. B. während der Bildauswahl auf dem Handy).
 */
export function watchForUpdates() {
  if (!('serviceWorker' in navigator) || import.meta.env.MODE === 'demo') return;
  const sw = navigator.serviceWorker;
  const hadVersion = !!sw.controller;   // beim allerersten Besuch nicht neu laden
  let pending = false;
  const busy = () => {
    // Eingabefeld auch in einem eigenen Bereich (Shadow DOM) finden, z. B. im Anfrageformular
    let a = document.activeElement;
    while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
    return document.visibilityState !== 'visible' || !!document.querySelector('.modal, .recover')
      || !!document.querySelector('.pubform')   // öffentliches Anfrageformular: nie von selbst neu laden
      || (a instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable));
  };
  const tryReload = () => { if (pending && !busy()) location.reload(); };
  sw.addEventListener('controllerchange', () => { if (!hadVersion || pending) return; pending = true; tryReload(); });
  setInterval(tryReload, 2000);
  // Regelmässig und beim Zurückkehren in den Tab nach einer neuen Version fragen
  void sw.ready.then((r) => {
    const check = () => { void r.update().catch(() => undefined); };
    setInterval(check, 30 * 60 * 1000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
  });
}
