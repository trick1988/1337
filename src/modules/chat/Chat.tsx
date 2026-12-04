import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { useMe } from '../../auth/AuthContext';
import { AppShell } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Empty, SearchBox, useConfirm } from '../../components/kit';
import { Avatar, Check, ErrorBox, Modal, Spinner, toast } from '../../components/ui';
import { backend } from '../../lib/backend';
import type { Channel, ChannelMember, Message } from '../../lib/data';
import { firstName, localISO } from '../../lib/format';
import { useNarrow, usePeople, useRows } from '../../lib/hooks';
import { after, countUnread, refreshUnread } from '../../lib/unread';
import type { ModProps } from '../../pages/ModulePage';
import { dayLabel, today, addDays } from '../shared';

export default function Chat(p: ModProps) {
  return (
    <Routes>
      <Route index element={<ChatPage {...p} />} />
      <Route path=":id" element={<ChatPage {...p} />} />
    </Routes>
  );
}

const ICON_GROUP = 'M16 21v-2a4 4 0 0 0-8 0v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M20 21v-2a3.5 3.5 0 0 0-2.5-3.4M16.5 3.3a4 4 0 0 1 0 7.4M4 21v-2a3.5 3.5 0 0 1 2.5-3.4M7.5 3.3a4 4 0 0 0 0 7.4';
const ICON_SEND = 'M4 12 20 4l-6 16-3-7zM11 13l9-9';
const localDay = (iso: string) => localISO(new Date(iso));
const clock = (iso: string) => new Date(iso).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' });
const when = (iso: string) => {
  const d = localDay(iso);
  return d === today() ? clock(iso) : d === addDays(today(), -1) ? 'Gestern' : new Date(iso).toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit' });
};
const dayTitle = (d: string) => (d === today() ? 'Heute' : d === addDays(today(), -1) ? 'Gestern' : dayLabel(d, true));

/** Links in Nachrichten anklickbar machen */
function linkify(text: string): ReactNode[] {
  return text.split(/(https?:\/\/[^\s]+)/g).map((part, i) => (i % 2 ? <a key={i} href={part} target="_blank" rel="noreferrer">{part}</a> : part));
}

interface Info { ch: Channel; title: string; members: string[]; mine?: ChannelMember; last?: Message; unread: number }

function ChatPage(_: ModProps) {
  const { id } = useParams();
  const me = useMe();
  const uid = me.profile.id;
  const isAdmin = me.profile.role === 'admin';
  const nav = useNavigate();
  const narrow = useNarrow(900);
  const { name, active } = usePeople();
  const channels = useRows<Channel>('channels');
  const members = useRows<ChannelMember>('channel_members');
  const [latest, setLatest] = useState<Message[]>([]);
  const [dlg, setDlg] = useState<null | 'direct' | 'group' | Info>(null);

  const loadLatest = useCallback(async () => {
    try { setLatest(await backend.list<Message>('messages', { order: ['created_at', 'desc'], limit: 300 })); } catch { /* nächster Versuch */ }
  }, []);
  useEffect(() => {
    void loadLatest();
    const t = setInterval(() => { if (document.visibilityState === 'visible') void loadLatest(); }, 10e3);
    return () => clearInterval(t);
  }, [loadLatest]);

  const infos = useMemo<Info[]>(() => {
    if (!channels.rows || !members.rows) return [];
    const unread = countUnread(uid, members.rows, latest);
    return channels.rows.map((ch) => {
      const mem = members.rows!.filter((m) => m.channel_id === ch.id);
      const ids = mem.map((m) => m.profile_id);
      const other = ids.find((x) => x !== uid);
      return {
        ch, members: ids, mine: mem.find((m) => m.profile_id === uid), unread: unread[ch.id] ?? 0,
        title: ch.kind === 'direkt' ? (other ? name(other) : 'Direktchat') : ch.name ?? 'Gruppe',
        last: latest.find((m) => m.channel_id === ch.id)
      };
    }).sort((a, b) => (a.ch.kind === 'firma' ? -1 : b.ch.kind === 'firma' ? 1 : (b.last?.created_at ?? b.ch.created_at).localeCompare(a.last?.created_at ?? a.ch.created_at)));
  }, [channels.rows, members.rows, latest, uid, name]);

  const cur = infos.find((i) => i.ch.id === id);
  const reloadAll = () => { void channels.reload(); void members.reload(); void loadLatest(); };
  const markRead = useCallback((m: ChannelMember, at: string) => {
    members.setRows((rows) => rows?.map((x) => (x.id === m.id ? { ...x, last_read: at } : x)) ?? rows);
    void backend.update('channel_members', m.id, { last_read: at }).then(refreshUnread).catch(() => undefined);
  }, [members]);

  const list = (
    <div className="chlist">
      <div className="chtools">
        <button className="btn sm pri" onClick={() => setDlg('direct')}><Icon name="plus" size={16} />Neuer Chat</button>
        {isAdmin && <button className="btn sm" onClick={() => setDlg('group')}><Icon d={ICON_GROUP} size={16} />Neue Gruppe</button>}
      </div>
      <ErrorBox msg={channels.err ?? members.err} />
      {(!channels.rows || !members.rows) && !channels.err && <Spinner />}
      {channels.rows && !infos.length && <p className="muted pad">Noch keine Chats.</p>}
      {infos.map((i) => (
        <Link key={i.ch.id} to={`/m/nachrichten/${i.ch.id}`} replace={!narrow && !!id} className={'chitem' + (i.ch.id === id ? ' on' : '') + (i.unread ? ' unread' : '')}>
          {i.ch.kind === 'direkt' ? <Avatar name={i.title} /> : <span className={'av grp' + (i.ch.kind === 'firma' ? ' firm' : '')}><Icon d={ICON_GROUP} size={18} /></span>}
          <span className="lmain">
            <b>{i.title}</b>
            <span className="muted small">{i.last ? `${i.last.sender_id === uid ? 'Sie' : i.ch.kind === 'direkt' ? '' : firstName(name(i.last.sender_id))}${i.last.sender_id === uid || i.ch.kind !== 'direkt' ? ': ' : ''}${i.last.body}` : i.mine ? 'Noch keine Nachrichten' : 'Sie sind nicht Mitglied'}</span>
          </span>
          <span className="chmeta">{i.last && <span className="muted small">{when(i.last.created_at)}</span>}{i.unread > 0 && <span className="badge">{i.unread}</span>}</span>
        </Link>
      ))}
    </div>
  );

  const conv = cur
    ? <Conv key={cur.ch.id} info={cur} narrow={narrow} onRead={markRead} onSent={loadLatest} onManage={isAdmin && cur.ch.kind !== 'direkt' ? () => setDlg(cur) : undefined}
        onJoin={async () => { try { await backend.insert('channel_members', { channel_id: cur.ch.id, profile_id: uid }); reloadAll(); } catch (e) { toast((e as Error).message, true); } }} />
    : id && channels.rows ? <Empty>Chat nicht gefunden.</Empty> : <div className="convph"><Icon d="M4 5h16v11H8l-4 4z" size={34} /><p>Wählen Sie links einen Chat.</p></div>;

  return (
    <AppShell title={narrow && cur ? cur.title : 'Interne Nachrichten'} back={narrow && id ? '/m/nachrichten' : '/'} fill>
      <div className={'chat' + (id ? ' open' : '')}>
        {(!narrow || !id) && list}
        {(!narrow || id) && conv}
      </div>
      {dlg === 'direct' && <DirectDialog people={active.filter((p) => p.id !== uid)} onClose={() => setDlg(null)}
        onPick={async (pid) => {
          try { const ch = await backend.rpc<string>('start_direct_chat', { other: pid }); setDlg(null); reloadAll(); nav(`/m/nachrichten/${ch}`); }
          catch (e) { toast((e as Error).message, true); }
        }} />}
      {dlg && typeof dlg === 'object' && <GroupDialog info={dlg} onClose={() => setDlg(null)} onDone={(ch) => { setDlg(null); reloadAll(); if (!ch) nav('/m/nachrichten'); }} />}
      {dlg === 'group' && <GroupDialog onClose={() => setDlg(null)} onDone={(ch) => { setDlg(null); reloadAll(); if (ch) nav(`/m/nachrichten/${ch}`); }} />}
    </AppShell>
  );
}

function Conv({ info, narrow, onRead, onSent, onManage, onJoin }: {
  info: Info; narrow: boolean; onRead: (m: ChannelMember, at: string) => void; onSent: () => void; onManage?: () => void; onJoin: () => void;
}) {
  const me = useMe();
  const uid = me.profile.id;
  const { name } = usePeople();
  const [msgs, setMsgs] = useState<Message[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  const stick = useRef(true);
  const { confirm, dialog } = useConfirm();
  const chId = info.ch.id;
  const member = !!info.mine;

  const merge = (add: Message[]) => setMsgs((old) => {
    const m = new Map((old ?? []).map((x) => [x.id, x]));
    add.forEach((x) => m.set(x.id, x));
    return [...m.values()].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  });
  // Erst die letzten 200, dann alle 4 s nur Neues
  useEffect(() => {
    if (!member) { setMsgs([]); return; }
    let live = true;
    backend.list<Message>('messages', { eq: { channel_id: chId }, order: ['created_at', 'desc'], limit: 200 })
      .then((l) => { if (live) { setMsgs(l.reverse()); setErr(null); } }).catch((e) => live && setErr((e as Error).message));
    return () => { live = false; };
  }, [chId, member]);
  const lastAt = msgs?.[msgs.length - 1]?.created_at;
  useEffect(() => {
    if (!member || !msgs) return;
    const t = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      backend.list<Message>('messages', { eq: { channel_id: chId }, ...(lastAt ? { gte: ['created_at', lastAt] as [string, string] } : {}), order: ['created_at', 'asc'], limit: 100 })
        .then((l) => { if (l.some((x) => !msgs.some((y) => y.id === x.id))) merge(l); }).catch(() => undefined);
    }, 4e3);
    return () => clearInterval(t);
  }, [chId, member, msgs, lastAt]);
  // Gelesen markieren, wenn Neues von anderen sichtbar ist
  useEffect(() => {
    if (!info.mine || !msgs?.length) return;
    const newest = msgs[msgs.length - 1].created_at;
    if (msgs.some((m) => m.sender_id !== uid && after(m.created_at, info.mine!.last_read)) && document.visibilityState === 'visible') {
      onRead(info.mine, after(newest, new Date().toISOString()) ? newest : new Date().toISOString());
    }
  }, [msgs, info.mine, uid, onRead]);
  // Nach unten scrollen, wenn man unten war
  useLayoutEffect(() => { const b = box.current; if (b && stick.current) b.scrollTop = b.scrollHeight; }, [msgs]);
  const onScroll = () => { const b = box.current; if (b) stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 80; };
  // Eingabefeld wächst mit (max. 5 Zeilen)
  useLayoutEffect(() => { const t = ta.current; if (t) { t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 130) + 'px'; } }, [text]);

  async function send() {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      const m = await backend.insert<Message>('messages', { channel_id: chId, body });
      stick.current = true; merge([m]); setText(''); onSent();
      if (info.mine) onRead(info.mine, m.created_at);
    } catch (e) { toast((e as Error).message, true); } finally { setSending(false); ta.current?.focus(); }
  }
  async function del(m: Message) {
    if (!(await confirm('Nachricht für alle löschen?'))) return;
    try { await backend.remove('messages', m.id); setMsgs((l) => l?.filter((x) => x.id !== m.id) ?? l); setSel(null); onSent(); } catch (e) { toast((e as Error).message, true); }
  }

  const direct = info.ch.kind === 'direkt';
  return (
    <div className="conv">
      <div className="convhead">
        {direct ? <Avatar name={info.title} small /> : <span className="av sm grp"><Icon d={ICON_GROUP} size={15} /></span>}
        <span className="lmain">{!narrow && <b>{info.title}</b>}<span className="muted small">{direct ? 'Direktnachricht' : `${info.members.length} Mitglieder`}</span></span>
        {onManage && <button className="btn sm" onClick={onManage}>Mitglieder</button>}
      </div>
      {!member ? (
        <div className="convph"><p>Sie sind nicht Mitglied dieses Chats und sehen deshalb keine Nachrichten.</p><button className="btn pri" onClick={onJoin}>Beitreten</button></div>
      ) : (
        <>
          <div className="msgs" ref={box} onScroll={onScroll} aria-live="polite">
            <ErrorBox msg={err} />
            {!msgs && !err && <Spinner />}
            {msgs && !msgs.length && <p className="muted center">Noch keine Nachrichten. Schreiben Sie die erste.</p>}
            {msgs?.map((m, i) => {
              const prev = msgs[i - 1];
              const newDay = !prev || localDay(prev.created_at) !== localDay(m.created_at);
              const mine = m.sender_id === uid;
              const head = !mine && !direct && (newDay || prev.sender_id !== m.sender_id);
              return (
                <Fragment key={m.id}>
                  {newDay && <div className="daysep"><span>{dayTitle(localDay(m.created_at))}</span></div>}
                  <div className={'msg' + (mine ? ' me' : '') + (head ? ' first' : '')}>
                    <div className="bubble" onClick={() => mine && setSel(sel === m.id ? null : m.id)}>
                      {head && <b className="from">{name(m.sender_id)}</b>}
                      <span className="body">{linkify(m.body)}</span>
                      <span className="at">{clock(m.created_at)}</span>
                    </div>
                    {mine && sel === m.id && <button className="linkbtn small" onClick={() => void del(m)}>Löschen</button>}
                  </div>
                </Fragment>
              );
            })}
          </div>
          <form className="compose" onSubmit={(e) => { e.preventDefault(); void send(); }}>
            <label htmlFor="c-t" className="sr">Nachricht</label>
            <textarea id="c-t" ref={ta} rows={1} value={text} onChange={(e) => setText(e.target.value)} placeholder={`Nachricht an ${info.title}`} maxLength={4000}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !matchMedia('(pointer: coarse)').matches) { e.preventDefault(); void send(); } }} />
            <button className="btn pri send" disabled={!text.trim() || sending} aria-label="Senden"><Icon d={ICON_SEND} size={20} /></button>
          </form>
        </>
      )}
      {dialog}
    </div>
  );
}

function DirectDialog({ people, onClose, onPick }: { people: { id: string; full_name: string; job_title: string | null }[]; onClose: () => void; onPick: (id: string) => void }) {
  const [q, setQ] = useState('');
  const shown = people.filter((p) => !q || p.full_name.toLowerCase().includes(q.toLowerCase())).sort((a, b) => a.full_name.localeCompare(b.full_name));
  return (
    <Modal title="Neuer Chat" onClose={onClose}>
      <SearchBox id="dc-q" value={q} onChange={setQ} placeholder="Person suchen" />
      <div className="pick">
        {shown.map((p) => (
          <button key={p.id} className="pickrow" onClick={() => onPick(p.id)}>
            <Avatar name={p.full_name} small /><span className="lmain"><b>{p.full_name}</b><span className="muted small">{p.job_title ?? ''}</span></span><Icon name="chev" size={18} />
          </button>
        ))}
        {!shown.length && <p className="muted">Niemand gefunden.</p>}
      </div>
    </Modal>
  );
}

/** Gruppe anlegen oder Mitglieder verwalten (nur Admin) */
function GroupDialog({ info, onClose, onDone }: { info?: Info; onClose: () => void; onDone: (channelId: string | null) => void }) {
  const me = useMe();
  const { active } = usePeople();
  const members = useRows<ChannelMember>('channel_members', { eq: { channel_id: info?.ch.id ?? '' } }, !!info);
  const [title, setTitle] = useState(info?.ch.name ?? '');
  const [sel, setSel] = useState<Set<string> | null>(info ? null : new Set([me.profile.id]));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { confirm, dialog } = useConfirm();
  useEffect(() => { if (info && members.rows && !sel) setSel(new Set(members.rows.map((m) => m.profile_id))); }, [info, members.rows, sel]);
  const toggle = (id: string, on: boolean) => setSel((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });

  async function save() {
    if (!sel) return;
    setErr(null);
    if (!title.trim()) { setErr('Bitte einen Namen eingeben.'); return; }
    setBusy(true);
    try {
      let chId = info?.ch.id;
      if (!chId) chId = (await backend.insert<Channel>('channels', { kind: 'gruppe', name: title.trim() })).id;
      else if (title.trim() !== info!.ch.name) await backend.update('channels', chId, { name: title.trim() });
      const had = members.rows ?? [];
      for (const pid of sel) if (!had.some((m) => m.profile_id === pid)) await backend.insert('channel_members', { channel_id: chId, profile_id: pid });
      for (const m of had) if (!sel.has(m.profile_id)) await backend.remove('channel_members', m.id);
      toast(info ? 'Gespeichert.' : `Gruppe «${title.trim()}» erstellt.`);
      onDone(chId);
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  async function del() {
    if (!info || !(await confirm(`Gruppe «${info.title}» mit allen Nachrichten löschen?`))) return;
    try { await backend.remove('channels', info.ch.id); toast('Gruppe gelöscht.'); onDone(null); } catch (e) { setErr((e as Error).message); }
  }
  return (
    <Modal title={info ? `Mitglieder · ${info.title}` : 'Neue Gruppe'} onClose={onClose}
      footer={<>{info?.ch.kind === 'gruppe' && <button className="btn danger" onClick={() => void del()}>Gruppe löschen</button>}<span className="sp" /><button className="btn" onClick={onClose}>Abbrechen</button><button className="btn pri" form="grp" disabled={busy || !sel}>{info ? 'Speichern' : 'Erstellen'}</button></>}>
      <form id="grp" className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="fl"><label htmlFor="g-n">Name</label><input id="g-n" required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="z. B. Aussendienst, Werkhof" /></div>
        <fieldset className="box"><legend>Mitglieder ({sel?.size ?? 0})</legend>
          {!sel ? <Spinner /> : (
            <div className="checks">
              {active.map((p) => <label key={p.id} className="ckrow"><Check on={sel.has(p.id)} onChange={(v) => toggle(p.id, v)} label={p.full_name} /><span>{p.full_name}{p.job_title && <span className="muted small"> · {p.job_title}</span>}</span></label>)}
            </div>
          )}
          {info?.ch.kind === 'firma' && <p className="muted small">Neue Mitarbeitende kommen automatisch in den Firmenchat.</p>}
        </fieldset>
        <ErrorBox msg={err} />
      </form>
      {dialog}
    </Modal>
  );
}
