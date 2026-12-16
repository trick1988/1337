import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { backend } from '../lib/backend';
import { ICON_CHAT, ICON_GROUP, chatPreview, chatTitle, when } from '../lib/chatText';
import type { Channel, ChannelMember, Message } from '../lib/data';
import { usePeople } from '../lib/hooks';
import { countUnread, refreshUnread } from '../lib/unread';
import { Icon } from './Icon';
import { Avatar, Spinner } from './ui';

const SHOW = 6;

/**
 * Nachrichten-Symbol oben in der Kopfzeile: immer sichtbar mit Zahl der ungelesenen Nachrichten.
 * Ein Klick zeigt die neuesten Chats; die Daten werden erst beim Öffnen geladen.
 */
export function MsgMenu({ uid, unread, onOpen }: { uid: string; unread: number; onOpen?: () => void }) {
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => setOpen(false), [loc.pathname]);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); btn.current?.focus(); } };
    document.addEventListener('pointerdown', down);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key); };
  }, [open]);
  const label = unread > 0 ? `Nachrichten, ${unread} ungelesen` : 'Nachrichten';
  return (
    <div className="msgmenu" ref={box}>
      <button ref={btn} className="iconbtn msgbtn" onClick={() => { if (!open) onOpen?.(); setOpen(!open); }} aria-label={label} title={label} aria-expanded={open}>
        <Icon d={ICON_CHAT} size={21} />
        {unread > 0 && <span className="badge" aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && <MsgPanel uid={uid} />}
    </div>
  );
}

interface Item { ch: Channel; title: string; last?: Message; unread: number; at: string }

function MsgPanel({ uid }: { uid: string }) {
  const { name } = usePeople();
  const [data, setData] = useState<{ ch: Channel[]; mem: ChannelMember[]; msgs: Message[] } | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let live = true;
    const load = () => Promise.all([
      backend.list<Channel>('channels'),
      backend.list<ChannelMember>('channel_members'),
      backend.list<Message>('messages', { order: ['created_at', 'desc'], limit: 300 })
    ]).then(([ch, mem, msgs]) => { if (live) { setData({ ch, mem, msgs }); setErr(false); } }).catch(() => { if (live) setErr(true); });
    void load();
    void refreshUnread();
    const t = setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 15e3);
    return () => { live = false; clearInterval(t); };
  }, []);

  const items = useMemo<Item[]>(() => {
    if (!data) return [];
    const unread = countUnread(uid, data.mem, data.msgs);
    const mine = new Set(data.mem.filter((m) => m.profile_id === uid).map((m) => m.channel_id));
    return data.ch.filter((ch) => mine.has(ch.id)).map((ch) => {
      const last = data.msgs.find((m) => m.channel_id === ch.id);
      const ids = data.mem.filter((m) => m.channel_id === ch.id).map((m) => m.profile_id);
      return { ch, last, unread: unread[ch.id] ?? 0, at: last?.created_at ?? ch.created_at, title: chatTitle(ch, ids, uid, name) };
    }).sort((a, b) => b.at.localeCompare(a.at));
  }, [data, uid, name]);
  const total = items.reduce((a, i) => a + i.unread, 0);

  return (
    <section className="msgpop" aria-label="Neueste Nachrichten">
      <div className="mph">
        <b>Nachrichten</b>
        {total > 0 && <span className="pill blue">{total} ungelesen</span>}
      </div>
      <div className="mplist">
        {!data && !err && <Spinner />}
        {err && !data && <p className="muted pad">Nachrichten konnten nicht geladen werden.</p>}
        {data && !items.length && <p className="muted pad">Noch keine Chats.</p>}
        {items.slice(0, SHOW).map((i) => (
          <Link key={i.ch.id} to={`/m/nachrichten/${i.ch.id}`} className={'mpitem' + (i.unread ? ' unread' : '')}>
            {i.ch.kind === 'direkt' ? <Avatar name={i.title} small /> : <span className={'av sm grp' + (i.ch.kind === 'firma' ? ' firm' : '')}><Icon d={ICON_GROUP} size={15} /></span>}
            <span className="lmain">
              <b>{i.title}</b>
              <span className="muted small">{chatPreview(i.last, i.ch.kind, uid, name, true)}</span>
            </span>
            <span className="chmeta">{i.last && <span className="muted small">{when(i.last.created_at)}</span>}{i.unread > 0 && <span className="badge" aria-label={`${i.unread} ungelesen`}>{i.unread}</span>}</span>
          </Link>
        ))}
      </div>
      <Link to="/m/nachrichten" className="mpall">{items.length > SHOW ? `Alle ${items.length} Chats öffnen` : 'Alle Nachrichten öffnen'}</Link>
    </section>
  );
}
