// Push-Nachrichten: im Benutzermenü ein- und ausschalten, Test senden, letzte Mitteilungen ansehen (0031_push.sql).
// Auf der Übersicht ein Hinweis, solange Push auf diesem Gerät aus ist.
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMe } from '../auth/AuthContext';
import { ErrorBox, Modal, toast } from '../components/ui';
import { Icon } from '../components/Icon';
import { backend } from '../lib/backend';
import { dateTimeCH } from '../lib/format';
import { canUse } from '../lib/modules';
import { disablePush, enablePush, pushState, serverKey, testPush, type PushState } from '../lib/push';
import { render, type PushMsg } from '../../supabase/functions/trick2-push/compose';

interface OutboxRow extends PushMsg { id: number; created_at: string; sent_at: string | null; result: string | null }

/** Wer Push-Nachrichten bekommen kann: Einsätze, Schichten oder Zonenpläne (Dokumente) */
export const pushUseful = (me: ReturnType<typeof useMe>) =>
  me.profile.role !== 'superadmin' && (canUse(me, 'einsatzplanung') || canUse(me, 'personalplanung') || canUse(me, 'mitarbeiterbereich'));

const STATE_TEXT: Record<PushState, string> = {
  on: 'Eingeschaltet auf diesem Gerät.',
  off: 'Auf diesem Gerät ausgeschaltet.',
  denied: 'Mitteilungen sind für Trick2 in den Einstellungen dieses Geräts blockiert. Erlauben Sie Mitteilungen für trick2.com '
    + '(im Browser bei den Website-Einstellungen, auf dem iPhone unter Einstellungen → Mitteilungen → Trick2) und öffnen Sie diesen Dialog erneut.',
  'ios-install': 'Auf dem iPhone und iPad kommen Push-Nachrichten, wenn Trick2 auf dem Home-Bildschirm liegt: in Safari auf «Teilen» tippen, '
    + '«Zum Home-Bildschirm» wählen, Trick2 von dort öffnen und hier einschalten (ab iOS 16.4).',
  unsupported: 'Dieser Browser unterstützt keine Push-Nachrichten. Verwenden Sie Chrome, Edge, Firefox oder Safari (auf dem iPhone über den Home-Bildschirm).',
  demo: 'In der Demo werden keine Push-Nachrichten versendet. Unten sehen Sie, was das Handy erhalten würde.'
};

function useKey(state: PushState | null) {
  // Schlüssel des Servers vorab holen: Beim Antippen von «Einschalten» darf zwischen Erlaubnis und Anmeldung nichts warten
  const [key, setKey] = useState<string | null>(null);
  useEffect(() => { if (state === 'off' || state === 'on') void serverKey().then(setKey, () => setKey(null)); }, [state]);
  return key;
}

export function PushDialog({ onClose }: { onClose: () => void }) {
  const me = useMe();
  const uid = me.profile.id;
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [rows, setRows] = useState<OutboxRow[] | null>(null);
  const key = useKey(state);
  const load = useCallback(() => {
    void pushState(uid).then(setState, () => setState('unsupported'));
    backend.list<OutboxRow>('push_outbox', { eq: { profile_id: uid }, order: ['created_at', 'desc'], limit: 30 }).then(setRows, () => setRows([]));
  }, [uid]);
  useEffect(load, [load]);

  async function run(f: () => Promise<unknown>, done?: string) {
    setBusy(true); setErr(null);
    try { await f(); if (done) toast(done); } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); load(); }
  }
  const on = () => void run(() => enablePush(uid, key), 'Push-Nachrichten auf diesem Gerät eingeschaltet.');
  const off = () => void run(disablePush, 'Push-Nachrichten auf diesem Gerät ausgeschaltet.');
  const test = () => void run(async () => { const n = await testPush(); toast(n > 1 ? `Testnachricht an ${n} Geräte unterwegs.` : 'Testnachricht unterwegs.'); });

  return (
    <Modal title="Push-Nachrichten" onClose={onClose} footer={<button className="btn" onClick={onClose}>Schliessen</button>}>
      <div className="form pushdlg">
        <p className="muted small">Trick2 meldet sich auf diesem Gerät, sobald Sie einen neuen Einsatz oder eine neue Schicht erhalten, wenn Ihre Termine verschoben, geändert oder gelöscht werden und wenn Ihnen ein Zonenplan zugestellt wird.</p>
        {state === null ? <p className="muted">Wird geprüft …</p> : (
          <div className="pushstate">
            <span className={'pill' + (state === 'on' ? ' blue' : state === 'denied' ? ' red' : '')}>{state === 'on' ? 'Eingeschaltet' : state === 'demo' ? 'Demo' : state === 'denied' ? 'Blockiert' : 'Ausgeschaltet'}</span>
            <span className="muted small">{STATE_TEXT[state]}</span>
          </div>
        )}
        {(state === 'off' || state === 'on') && (
          <div className="row wrap">
            {state === 'off' && <button className="btn pri" disabled={busy} onClick={on}><Icon name="bell" size={18} />Einschalten</button>}
            {state === 'on' && <button className="btn" disabled={busy} onClick={test}>Testnachricht senden</button>}
            {state === 'on' && <button className="btn" disabled={busy} onClick={off}>Ausschalten</button>}
          </div>
        )}
        <ErrorBox msg={err} />
        <h3>Letzte Mitteilungen</h3>
        {rows === null ? <p className="muted small">Wird geladen …</p> : rows.length === 0 ? <p className="muted small">Noch keine Mitteilungen.</p> : (
          <ul className="plain pushlist">
            {rows.map((r) => {
              const t = render(r);
              return (
                <li key={r.id}>
                  <Link to={t.url} onClick={onClose}><b>{t.title}</b></Link>
                  <span>{t.body}</span>
                  <span className="muted small">{dateTimeCH(r.created_at)} · {r.sent_at ? r.result ?? 'gesendet' : 'wird gesendet …'}</span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Modal>
  );
}

/** Hinweis auf der Übersicht, solange Push auf diesem Gerät aus ist (lässt sich wegklicken) */
export function PushHint() {
  const me = useMe();
  const uid = me.profile.id;
  const hideKey = 'trick2-push-hint-' + uid;
  const [state, setState] = useState<PushState | null>(null);
  const [hidden, setHidden] = useState(() => { try { return !!localStorage.getItem(hideKey); } catch { return true; } });
  const [busy, setBusy] = useState(false);
  const useful = pushUseful(me);
  useEffect(() => { if (useful && !hidden) void pushState(uid).then(setState, () => undefined); }, [uid, useful, hidden]);
  const key = useKey(state);
  if (!useful || hidden || (state !== 'off' && state !== 'ios-install')) return null;
  const hide = () => { try { localStorage.setItem(hideKey, '1'); } catch { /* egal */ } setHidden(true); };
  async function on() {
    setBusy(true);
    try { await enablePush(uid, key); toast('Push-Nachrichten auf diesem Gerät eingeschaltet.'); setState('on'); }
    catch (e) { toast((e as Error).message, true); void pushState(uid).then(setState, () => undefined); }
    finally { setBusy(false); }
  }
  return (
    <section className="card pushhint" aria-label="Push-Nachrichten">
      <span className="tic"><Icon name="bell" size={20} /></span>
      <div>
        <b>Push-Nachrichten einschalten</b>
        <p className="muted small">{state === 'ios-install' ? STATE_TEXT['ios-install']
          : 'Neue und geänderte Einsätze, Schichten und Zonenpläne sofort auf diesem Gerät erfahren. Jederzeit im Benutzermenü unter «Push-Nachrichten» änderbar.'}</p>
      </div>
      <div className="row">
        {state === 'off' && <button className="btn pri" disabled={busy} onClick={() => void on()}>Einschalten</button>}
        <button className="btn" onClick={hide}>{state === 'off' ? 'Nicht jetzt' : 'Verstanden'}</button>
      </div>
    </section>
  );
}
