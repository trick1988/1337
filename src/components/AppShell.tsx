import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useMe, useAuth } from '../auth/AuthContext';
import { ICON_ADMIN, ICON_SETTINGS, visibleModules } from '../lib/modules';
import { backend } from '../lib/backend';
import { canUse } from '../lib/modules';
import { useUnread } from '../lib/unread';
import { useNewLeads } from '../lib/newLeads';
import { resetDemo } from '../lib/backend.demo';
import { Brand } from './Logo';
import { Icon } from './Icon';
import { Avatar } from './ui';
import { MsgMenu } from './MsgMenu';
import { PasswordDialog } from '../pages/Account';
import { PushDialog } from '../pages/Push';
import { resyncPush } from '../lib/push';

interface Props { title: string; back?: string; actions?: ReactNode; children: ReactNode; full?: boolean; fill?: boolean }

export function AppShell({ title, back, actions, children, full, fill }: Props) {
  const me = useMe();
  const { signOut } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [menu, setMenu] = useState(false);
  const [pwd, setPwd] = useState(false);
  const [push, setPush] = useState(false);
  const isSuper = me.profile.role === 'superadmin';
  const isAdmin = me.profile.role === 'admin';
  const unread = useUnread(me.profile.id, !isSuper && canUse(me, 'nachrichten'));
  const leads = useNewLeads(me.profile.id, !isSuper && canUse(me, 'anfragen'));
  useEffect(() => setMenu(false), [loc.pathname]);
  // Push-Nachrichten: Adresse dieses Geräts still nachführen (nur wenn hier eingeschaltet)
  useEffect(() => { if (!isSuper) void resyncPush(me.profile.id).catch(() => undefined); }, [me.profile.id, isSuper]);
  useEffect(() => { document.title = `${title} · Trick2`; }, [title]);

  const items: { to: string; label: string; icon: string; end?: boolean }[] = isSuper
    ? [
        { to: '/superadmin', label: 'Übersicht', icon: 'M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z', end: true },
        { to: '/superadmin/rechnungen', label: 'Rechnungen', icon: 'M14 3H6v18h12V7zM14 3v4h4M9 12h6M9 16h6' },
        { to: '/superadmin/benutzer', label: 'Alle Benutzer', icon: 'M16 21v-2a4 4 0 0 0-8 0v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M20 21v-2a3.5 3.5 0 0 0-2.5-3.4M16.5 3.3a4 4 0 0 1 0 7.4' },
        { to: '/superadmin/protokoll', label: 'Protokoll', icon: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01' },
        { to: '/superadmin/sicherung', label: 'Sicherung', icon: 'M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6zM8.5 12l2.5 2.5 4.5-5' }
      ]
    : [
        { to: '/', label: 'Übersicht', icon: 'M3.5 11 12 4l8.5 7M6 9.5V20h12V9.5M10 20v-5h4v5', end: true },
        ...visibleModules(me).map((m) => ({ to: `/m/${m.key}`, label: m.label, icon: m.icon })),
        ...(isAdmin ? [{ to: '/verwaltung', label: 'Mitarbeiter & Rechte', icon: ICON_ADMIN }, { to: '/einstellungen', label: 'Einstellungen', icon: ICON_SETTINGS }] : [])
      ];

  return (
    <div className="shell">
      <aside className="side" aria-label="Hauptnavigation">
        <Brand />
        {isSuper ? <span className="sabadge">Superadmin</span> : <span className="ten">{me.company?.name}</span>}
        <nav>
          {items.map((i) => (
            <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => 'nav' + (isActive ? ' on' : '')}>
              <Icon d={i.icon} size={19} />{i.label}{i.to === '/m/nachrichten' && unread > 0 && <span className="badge" aria-label={`${unread} ungelesen`}>{unread}</span>}{i.to === '/m/anfragen' && leads > 0 && <span className="badge" aria-label={`${leads} neue Anfragen`}>{leads}</span>}
            </NavLink>
          ))}
        </nav>
        <div className="me">
          <Avatar name={me.profile.full_name} />
          <span className="who"><b>{me.profile.full_name}</b><span>{me.profile.job_title ?? (isSuper ? 'Superadmin' : '')}</span></span>
          <button className="iconbtn" onClick={() => void signOut()} aria-label="Abmelden" title="Abmelden"><Icon name="out" /></button>
        </div>
      </aside>

      <div className={fill ? 'main fillmain' : 'main'}>
        <header className="top">
          {back ? (
            <button className="iconbtn" onClick={() => nav(back)} aria-label="Zurück"><Icon name="back" /></button>
          ) : (
            <span className="mbrand"><Brand size={26} /></span>
          )}
          <h1 className={back ? '' : 'top-title'}>{title}</h1>
          <span className="sp" />
          {actions}
          {!isSuper && canUse(me, 'nachrichten') && <MsgMenu uid={me.profile.id} unread={unread} onOpen={() => setMenu(false)} />}
          <div className="usermenu">
            <button className="avbtn" onClick={() => setMenu(!menu)} aria-label="Benutzermenü" aria-expanded={menu}><Avatar name={me.profile.full_name} /></button>
            {menu && (
              <div className="menu">
                <div className="mh"><b>{me.profile.full_name}</b><span>{me.profile.email}</span></div>
                <button onClick={() => { setMenu(false); setPwd(true); }}><Icon name="key" size={18} />Passwort ändern</button>
                {!isSuper && <button onClick={() => { setMenu(false); setPush(true); }}><Icon name="bell" size={18} />Push-Nachrichten</button>}
                <button onClick={() => void signOut()}><Icon name="out" size={18} />Abmelden</button>
                {backend.mode === 'demo' && <button onClick={resetDemo}><Icon name="refresh" size={18} />Demo-Daten zurücksetzen</button>}
              </div>
            )}
          </div>
        </header>
        <main className={'content' + (full || fill ? ' full' : '') + (fill ? ' fill' : '')}>{children}</main>
      </div>
      {pwd && <PasswordDialog onClose={() => setPwd(false)} />}
      {push && <PushDialog onClose={() => setPush(false)} />}
    </div>
  );
}
