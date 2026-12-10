import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMe } from '../auth/AuthContext';
import { AppShell } from '../components/AppShell';
import { Icon } from '../components/Icon';
import { ICON_ADMIN, ICON_SETTINGS, visibleModules } from '../lib/modules';
import { greeting } from '../lib/format';
import { useUnread } from '../lib/unread';
import { useNewLeads } from '../lib/newLeads';
import { useReminders } from '../lib/reminders';
import { NextShiftCard } from '../modules/planung/NextShift';
import { PushHint } from './Push';

export default function Home() {
  const me = useMe();
  const mods = visibleModules(me);
  const admin = me.profile.role === 'admin';
  const unread = useUnread(me.profile.id, mods.some((m) => m.key === 'nachrichten'));
  const leads = useNewLeads(me.profile.id, mods.some((m) => m.key === 'anfragen'));
  const rem = useReminders(me);
  const [allRem, setAllRem] = useState(false);
  return (
    <AppShell title="Übersicht">
      <div className="hello">
        <span className="muted">{greeting()}</span>
        <h2 className="h-big">{me.profile.full_name}</h2>
        <span className="muted small">{me.company?.name}</span>
      </div>
      <PushHint />
      {mods.some((m) => m.key === 'personalplanung') && <NextShiftCard uid={me.profile.id} />}
      {rem.length > 0 && (
        <section className="card remind home" aria-label="Erinnerungen">
          <h2>Fällig</h2>
          <ul className="plain">
            {(allRem ? rem : rem.slice(0, 5)).map((r) => (
              <li key={r.key}><Link to={r.to}><b>{r.text}</b></Link> <span className={'pill ' + (r.level === 3 ? 'red' : 'amber')}>{r.when}</span></li>
            ))}
          </ul>
          {rem.length > 5 && !allRem && <p className="muted small"><button type="button" className="linkbtn" onClick={() => setAllRem(true)}>und {rem.length - 5} weitere anzeigen</button></p>}
        </section>
      )}
      {mods.length === 0 && !admin ? (
        <div className="empty">Für Sie sind noch keine Module freigegeben. Bitte wenden Sie sich an Ihre Administration.</div>
      ) : (
        <div className="tiles">
          {mods.map((m) => (
            <Link key={m.key} to={`/m/${m.key}`} className="tile">
              <span className="tic"><Icon d={m.icon} size={20} />{m.key === 'nachrichten' && unread > 0 && <span className="badge">{unread}</span>}{m.key === 'anfragen' && leads > 0 && <span className="badge" aria-label={`${leads} neue Anfragen`}>{leads}</span>}</span>
              <span className="tl">{m.short}</span>
              <span className="td">{m.desc}</span>
            </Link>
          ))}
          {admin && (
            <Link to="/verwaltung" className="tile admin">
              <span className="tic"><Icon d={ICON_ADMIN} size={20} /></span>
              <span className="tl">Mitarbeiter & Rechte</span>
              <span className="td">Zugänge, Rechte pro Modul, Lizenzen</span>
            </Link>
          )}
          {admin && (
            <Link to="/einstellungen" className="tile admin">
              <span className="tic"><Icon d={ICON_SETTINGS} size={20} /></span>
              <span className="tl">Einstellungen</span>
              <span className="td">Rapport mit/ohne Rechnung, Ansätze, Rechnungsangaben</span>
            </Link>
          )}
        </div>
      )}
      <p className="muted small">Sie sehen nur die Module, die Ihre Administration für Sie freigegeben hat.</p>
    </AppShell>
  );
}
