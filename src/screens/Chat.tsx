// Chat (Phase 7, Teams style): the list of chats on one side, the open chat on the other (one at a time on a phone).
// 1:1 chats, group chats and the whole-clinic channel; photos and files; "Sent" / "Seen" on your messages; typing;
// edits, deletes and reactions; a voice call from any 1:1 chat. The chat lives on the clinic server (src/chat/store.ts).
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { NavLink, useNavigate, useParams } from 'react-router-dom';
import { useApp, useQuery, type Formatters, type T } from '../lib/app';
import { listPeople, listUsers } from '../db/repo';
import type { User } from '../db/types';
import { platform } from '../lib/platform';
import { useSyncStatus } from '../sync/engine';
import {
  MAX_CHAT_FILE, REACTIONS, cachedFileUrl, changeGroup, createGroup, deleteMessage, editMessage, fileBytes, fileUrl, loadChat, loadOlder,
  loadThread, mentionsMe, openDirect, otherMember, react, retry, seenBy, sendFile, sendText, setViewing, threadOf, typing, useChat,
  type ChatFile, type ChatMessage, type Conversation,
} from '../chat/store';
import { startCall, useCall } from '../chat/call';
import { Confirm, Dialog, Field, Icon } from '../components/ui';
import { PersonAvatar, ProfileCard, firstName, lastSeen, shownStatus, useLinked, type Shown } from '../components/Person';
import { MentionPicker, MentionText, RecordingBar, VoicePlayer, mentionOptions, mentionsIn, useVoiceRecorder, voiceClock, type MentionOption } from './ChatExtras';

// ---------------------------------------------------------------- shared text helpers
type Users = Map<string, User>;
function useUsers(): Users {
  const all = useQuery(listUsers);
  return useMemo(() => new Map(all.map((u) => [u.id, u])), [all]);
}
export function conversationTitle(c: Conversation, users: Users, me: string | undefined, t: T): string {
  if (c.kind === 'clinic') return c.title || t('chat.clinicChannel');
  if (c.kind === 'direct') return users.get(otherMember(c, me) ?? '')?.name ?? '…';
  if (c.title) return c.title;
  return c.members.filter((m) => m.user_id !== me).map((m) => firstName(users.get(m.user_id)?.name)).join('، ') || t('chat.group');
}
const isImage = (f: ChatFile | null | undefined) => !!f && /^image\/(png|jpe?g|gif|webp|bmp|avif)$/i.test(f.mime ?? '');
const isAudio = (f: ChatFile | null | undefined) => !!f && /^audio\//i.test(f.mime ?? '');
export function duration(seconds: number) {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
function parse<X>(s: string | null): X | null {
  try {
    return s ? (JSON.parse(s) as X) : null;
  } catch {
    return null;
  }
}
function callLine(m: ChatMessage, me: string | undefined, t: T) {
  const c = parse<{ status: string; seconds: number }>(m.body);
  if (!c) return '';
  if (c.status === 'completed') return t('chat.calls.completed', { duration: duration(c.seconds) });
  if (c.status === 'declined') return t('chat.calls.declined');
  return m.sender_id === me ? t('chat.calls.missedOut') : t('chat.calls.missed');
}
function systemLine(m: ChatMessage, users: Users, me: string | undefined, t: T) {
  const s = parse<{ event: string; title?: string | null; users?: string[] }>(m.body);
  if (!s) return '';
  const by = m.sender_id === me ? t('chat.you') : users.get(m.sender_id)?.name ?? '';
  const names = (s.users ?? []).map((u) => (u === me ? t('chat.you') : users.get(u)?.name ?? '')).filter(Boolean).join('، ');
  if (s.event === 'created') return s.title ? t('chat.sys.createdNamed', { by, title: s.title }) : t('chat.sys.created', { by });
  if (s.event === 'renamed') return s.title ? t('chat.sys.renamed', { by, title: s.title }) : t('chat.sys.renamedClear', { by });
  if (s.event === 'added') return t('chat.sys.added', { by, users: names });
  if (s.event === 'left') return t('chat.sys.left', { by });
  return '';
}
/** One line of text for a message (chat list, notifications). */
export function messagePreview(m: ChatMessage | null, c: Conversation, users: Users, me: string | undefined, t: T): string {
  if (!m) return '';
  if (m.deleted_at) return t('chat.deleted');
  if (m.kind === 'call') return `📞 ${callLine(m, me, t)}`;
  if (m.kind === 'system') return systemLine(m, users, me, t);
  const who = m.sender_id === me ? t('chat.youPrefix') : c.kind !== 'direct' ? `${firstName(users.get(m.sender_id)?.name)}: ` : '';
  const text = m.body ?? (m.file ? (isImage(m.file) ? `📷 ${t('chat.photo')}` : isAudio(m.file) ? `🎤 ${t('chat.voice')}${m.file.duration ? ` (${voiceClock(m.file.duration)})` : ''}` : `📎 ${m.file.name}`) : '');
  return who + text.replace(/\s+/g, ' ');
}
function listTime(iso: string, t: T, fmt: Formatters) {
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return fmt.time(iso);
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return t('chat.yesterday');
  if (now.getTime() - d.getTime() < 6 * 86400_000) return fmt.weekday(iso);
  return fmt.date(iso);
}
function dayLabel(iso: string, t: T, fmt: Formatters) {
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return t('common.today');
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return t('chat.yesterday');
  return fmt.date(iso);
}
function fileSize(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
const MIME: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', bmp: 'image/bmp',
  pdf: 'application/pdf', txt: 'text/plain', csv: 'text/csv', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav',
  mp4: 'video/mp4', mov: 'video/quicktime', zip: 'application/zip', dcm: 'application/dicom',
};
const mimeOf = (name: string) => MIME[name.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';
// ---------------------------------------------------------------- page
export function ChatPage() {
  const { id } = useParams();
  const { t } = useApp();
  const linked = useLinked();
  const chat = useChat();
  useEffect(() => {
    if (linked && !chat.ready) void loadChat();
  }, [linked, chat.ready]);
  if (!linked) {
    return (
      <div className="page narrow">
        <h1>{t('chat.title')}</h1>
        <p className="note" style={{ marginTop: 14 }}>{t('chat.needServer')}</p>
        <NavLink to="/people">{t('nav.people')} →</NavLink>
      </div>
    );
  }
  const conv = id ? chat.byId.get(id) : undefined;
  return (
    <div className={`chat ${id ? 'has-open' : ''}`}>
      <ChatList activeId={id} />
      <section className="chat-pane">
        {conv ? <ConversationView key={conv.id} conv={conv} /> : (
          <div className="chat-blank">
            <Icon name="chat" />
            <p>{id && chat.ready ? t('common.notFound') : !chat.ready ? t('chat.loading') : t('chat.pick')}</p>
          </div>
        )}
      </section>
    </div>
  );
}

function ChatList({ activeId }: { activeId?: string }) {
  const { t, fmt, user } = useApp();
  const chat = useChat();
  const users = useUsers();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [newChat, setNewChat] = useState(false);
  const sync = useSyncStatus();
  const list = chat.conversations.filter((c) => !q.trim() || conversationTitle(c, users, user?.id, t).toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <aside className="chat-list">
      <header className="chat-list-head">
        <h1>{t('chat.title')}</h1>
        <span className="spacer" />
        <NavLink className="btn ghost sm" to="/people" title={t('chat.people')} aria-label={t('chat.people')}><Icon name="idcard" /></NavLink>
        <button className="btn primary sm" onClick={() => setNewChat(true)} title={t('chat.newChat')}><Icon name="edit" /> <span className="hide-sm">{t('chat.newChat')}</span></button>
      </header>
      <div className="searchbox chat-search">
        <Icon name="search" />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('chat.search')} aria-label={t('chat.search')} />
      </div>
      {sync.state === 'offline' && <p className="note warn small chat-offline">{t('chat.offline')}</p>}
      <ul className="chat-items">
        {chat.ready && list.length === 0 && <li className="empty-note">{t('chat.noChats')}</li>}
        {list.map((c) => {
          const other = c.kind === 'direct' ? users.get(otherMember(c, user?.id) ?? '') : undefined;
          const status = other ? shownStatus(other, chat.presence.get(other.id)) : null;
          const typingNow = (chat.typing.get(c.id) ?? []).filter((u) => u !== user?.id);
          return (
            <li key={c.id}>
              <button type="button" className={`chat-item ${c.id === activeId ? 'on' : ''} ${c.unread ? 'unread' : ''}`} onClick={() => nav(`/chat/${c.id}`)}>
                {c.kind === 'direct' ? <PersonAvatar user={other} size="md" status={status} /> : <span className={`pavatar s-md group ${c.kind}`}><Icon name={c.kind === 'clinic' ? 'home' : 'users'} /></span>}
                <span className="ci-main">
                  <span className="ci-top">
                    <b>{conversationTitle(c, users, user?.id, t)}</b>
                    <span className="ci-time">{listTime(c.last_message?.created_at ?? c.created_at, t, fmt)}</span>
                  </span>
                  <span className="ci-bottom">
                    <span className={`ci-preview ${typingNow.length ? 'typing' : ''}`}>
                      {typingNow.length ? t('chat.typing1', { name: firstName(users.get(typingNow[0])?.name) }) : c.last_message ? messagePreview(c.last_message, c, users, user?.id, t) : c.kind === 'clinic' ? t('chat.clinicChannelSub') : ''}
                    </span>
                    {(c.mention_unread ?? 0) > 0 && <span className="ci-at" title={t('chat.mentionedYouShort')} aria-label={t('chat.mentionedYouShort')}>@</span>}
                    {c.unread > 0 && <span className="ci-count">{c.unread > 99 ? '99+' : c.unread}</span>}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {newChat && <NewChatDialog onClose={() => setNewChat(false)} />}
    </aside>
  );
}

// ---------------------------------------------------------------- one chat
const drafts = new Map<string, string>();

function ConversationView({ conv }: { conv: Conversation }) {
  const { t, fmt, user } = useApp();
  const chat = useChat();
  const users = useUsers();
  const call = useCall();
  const nav = useNavigate();
  const me = user?.id;
  const thread = threadOf(chat, conv.id);
  const other = conv.kind === 'direct' ? users.get(otherMember(conv, me) ?? '') : undefined;
  const status: Shown | null = other ? shownStatus(other, chat.presence.get(other.id)) : null;
  const [card, setCard] = useState<string | null>(null);
  const [details, setDetails] = useState(false);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    void loadThread(conv.id);
    setViewing(conv.id);
    return () => setViewing(null);
  }, [conv.id]);
  useEffect(() => {
    if (conv.unread) setViewing(conv.id); // marks read
  }, [conv.unread, conv.id]);

  const typingNow = (chat.typing.get(conv.id) ?? []).filter((u) => u !== me);
  const typingText = typingNow.length === 0 ? '' : typingNow.length === 1 ? t('chat.typing1', { name: firstName(users.get(typingNow[0])?.name) })
    : typingNow.length === 2 ? t('chat.typing2', { a: firstName(users.get(typingNow[0])?.name), b: firstName(users.get(typingNow[1])?.name) }) : t('chat.typingMany');
  const subtitle = conv.kind === 'direct'
    ? status ? `${t(`status.${status}`)}${status === 'offline' ? ` · ${lastSeen(chat.presence.get(other?.id ?? ''), t, fmt)}` : ''}${other?.status_note ? ` · ${other.status_note}` : ''}` : ''
    : conv.kind === 'clinic' ? t('chat.clinicChannelSub') : t('chat.members', { n: conv.members.length });
  const canCall = conv.kind === 'direct' && !!other && other.id !== me;

  const dropFiles = async (files: FileList | File[]) => {
    for (const f of Array.from(files)) {
      const r = await sendFile(conv.id, { name: f.name || 'image.png', bytes: new Uint8Array(await f.arrayBuffer()), mime: f.type || mimeOf(f.name) });
      if (r === 'too-big') alertTooBig(t);
    }
  };

  return (
    <div
      className={`conv ${dragging ? 'dragging' : ''}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true); } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false); }}
      onDrop={(e) => { e.preventDefault(); setDragging(false); if (e.dataTransfer.files.length) void dropFiles(e.dataTransfer.files); }}
    >
      <header className="conv-head">
        <button className="btn ghost sm conv-back" onClick={() => nav('/chat')} aria-label={t('app.back')}><Icon name="back" /></button>
        <button type="button" className="conv-who" onClick={() => (other ? setCard(other.id) : setDetails(true))}>
          {conv.kind === 'direct' ? <PersonAvatar user={other} size="md" status={status} /> : <span className={`pavatar s-md group ${conv.kind}`}><Icon name={conv.kind === 'clinic' ? 'home' : 'users'} /></span>}
          <span>
            <b>{conversationTitle(conv, users, me, t)}</b>
            <span className="muted small">{subtitle}</span>
          </span>
        </button>
        <span className="spacer" />
        {canCall && (
          <button className="btn conv-call" title={t('chat.call')} aria-label={t('chat.call')} disabled={call.phase !== 'idle' && call.phase !== 'ended'} onClick={() => void startCall(other!.id)}>
            <Icon name="phone" /> <span className="hide-sm">{t('people.call')}</span>
          </button>
        )}
        {conv.kind !== 'direct' && <button className="btn ghost sm" onClick={() => setDetails(true)} aria-label={t('chat.details')} title={t('chat.details')}><Icon name="users" /></button>}
      </header>
      <MessageList conv={conv} users={users} onPerson={setCard} />
      <div className="typing-line" aria-live="polite">{typingText}</div>
      <Composer conv={conv} users={users} onFiles={dropFiles} />
      {dragging && <div className="drop-hint"><Icon name="paperclip" /> {t('chat.dropHere')}</div>}
      {card && <ProfileCard userId={card} onClose={() => setCard(null)} />}
      {details && <GroupDetails conv={conv} users={users} onClose={() => setDetails(false)} onPerson={(id) => { setDetails(false); setCard(id); }} />}
      {thread.loading && !thread.loaded && <div className="conv-loading muted small">{t('chat.loading')}</div>}
    </div>
  );
}
function alertTooBig(t: T) {
  window.alert(t('chat.fileTooBig'));
}

function MessageList({ conv, users, onPerson }: { conv: Conversation; users: Users; onPerson: (id: string) => void }) {
  const { t, fmt, user } = useApp();
  const chat = useChat();
  const me = user?.id;
  const thread = threadOf(chat, conv.id);
  const ref = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const firstSeq = useRef<string | null>(null);
  const prevHeight = useRef(0);
  const list = thread.list;

  // Keep the newest message in view (unless you scrolled up to read), and keep your place when older ones load.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const first = list[0]?.id ?? null;
    if (firstSeq.current && first !== firstSeq.current && prevHeight.current) {
      el.scrollTop += el.scrollHeight - prevHeight.current; // older messages were added above
    } else if (atBottom.current || list[list.length - 1]?.status === 'sending') {
      el.scrollTop = el.scrollHeight;
    }
    firstSeq.current = first;
    prevHeight.current = el.scrollHeight;
  }, [list]);
  // Photos load after the text; stay at the bottom while they do.
  const keepBottom = () => {
    const el = ref.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
    if (el) prevHeight.current = el.scrollHeight;
  };
  const onScroll = () => {
    const el = ref.current;
    if (!el) return;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    prevHeight.current = el.scrollHeight;
    if (el.scrollTop < 60 && thread.more && !thread.loading) void loadOlder(conv.id);
  };

  // "Seen": the others' read marks. On your newest message, as text.
  const lastMine = [...list].reverse().find((m) => m.sender_id === me && (m.kind === 'text' || m.kind === 'file') && !m.deleted_at);
  const others = conv.members.filter((m) => m.user_id !== me);

  const rows: ReactNode[] = [];
  let prev: ChatMessage | null = null;
  for (const m of list) {
    const day = new Date(m.created_at).toDateString();
    if (!prev || new Date(prev.created_at).toDateString() !== day) rows.push(<div key={`d-${m.id}`} className="day-rule"><span>{dayLabel(m.created_at, t, fmt)}</span></div>);
    if (m.kind === 'system' || m.kind === 'call') {
      rows.push(<EventLine key={m.id} m={m} conv={conv} users={users} />);
      prev = m;
      continue;
    }
    const grouped = !!prev && prev.sender_id === m.sender_id && (prev.kind === 'text' || prev.kind === 'file')
      && new Date(m.created_at).getTime() - new Date(prev.created_at).getTime() < 5 * 60_000 && new Date(prev.created_at).toDateString() === day;
    const seen = seenBy(conv, m, me);
    rows.push(
      <MessageItem
        key={m.id} m={m} conv={conv} users={users} mine={m.sender_id === me} grouped={grouped} onPerson={onPerson} onMedia={keepBottom}
        seen={seen.length > 0} seenAll={others.length > 0 && seen.length >= others.length} showReceipt={m === lastMine} seenCount={seen.length}
        seenAt={conv.kind === 'direct' ? seen[0]?.last_read_at ?? null : null}
      />,
    );
    prev = m;
  }
  return (
    <div className="msgs" ref={ref} onScroll={onScroll} role="log" aria-label={t('chat.title')}>
      {thread.more && <button className="btn ghost sm older" disabled={thread.loading} onClick={() => void loadOlder(conv.id)}>{thread.loading ? t('chat.loading') : t('chat.loadOlder')}</button>}
      {thread.loaded && list.length === 0 && <div className="chat-blank small"><p>{t('chat.empty')}</p></div>}
      {rows}
    </div>
  );
}

function EventLine({ m, conv, users }: { m: ChatMessage; conv: Conversation; users: Users }) {
  const { t, fmt, user } = useApp();
  const call = useCall();
  if (m.kind === 'system') return <div className="event-line"><span>{systemLine(m, users, user?.id, t)}</span> <time className="faint">{fmt.time(m.created_at)}</time></div>;
  const c = parse<{ status: string }>(m.body);
  const missedByMe = c?.status === 'missed' && m.sender_id !== user?.id;
  const other = otherMember(conv, user?.id);
  return (
    <div className={`event-line call ${missedByMe ? 'missed' : ''}`}>
      <Icon name="phone" /> <span>{callLine(m, user?.id, t)}</span> <time className="faint">{fmt.time(m.created_at)}</time>
      {missedByMe && other && other !== user?.id && (
        <button className="linkbtn" disabled={call.phase !== 'idle' && call.phase !== 'ended'} onClick={() => void startCall(other)}>{t('chat.calls.callBack')}</button>
      )}
    </div>
  );
}

function MessageItem({ m, conv, users, mine, grouped, onPerson, onMedia, seen, seenAll, showReceipt, seenCount, seenAt }: {
  m: ChatMessage; conv: Conversation; users: Users; mine: boolean; grouped: boolean; onPerson: (id: string) => void; onMedia: () => void;
  seen: boolean; seenAll: boolean; showReceipt: boolean; seenCount: number; seenAt: string | null;
}) {
  const { t, fmt, user } = useApp();
  const sender = users.get(m.sender_id);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(m.body ?? '');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [tools, setTools] = useState(false);
  const pending = !!m.status;
  const gone = !!m.deleted_at;
  const fullTime = `${fmt.date(m.created_at)} · ${fmt.time(m.created_at)}`;

  const receipt = pending ? (m.status === 'failed'
    ? <span className="rcpt failed">{t('chat.failed')} · <button className="linkbtn" onClick={() => retry(m)}>{t('chat.retry')}</button></span>
    : <span className="rcpt" title={t('chat.sending')}><Icon name="clock" /></span>)
    : mine && !gone ? <span className={`rcpt ${seen ? 'seen' : ''}`} title={seen ? (conv.kind === 'direct' ? t('chat.seen') : t('chat.seenBy', { n: seenCount })) : t('chat.sent')}><Icon name={seen ? 'eye' : 'check'} /></span> : null;

  return (
    <div className={`msg ${mine ? 'mine' : 'theirs'} ${grouped ? 'grouped' : ''} ${tools ? 'tools-open' : ''} ${mentionsMe(m, user?.id) ? 'mentions-me' : ''}`} data-id={m.id}>
      {!mine && (grouped ? <span className="msg-gutter" /> : (
        <button type="button" className="msg-gutter" onClick={() => onPerson(m.sender_id)} aria-label={sender?.name}>
          <PersonAvatar user={sender} size="sm" status={null} />
        </button>
      ))}
      <div className="msg-body">
        {!grouped && (
          <div className="msg-head">
            {!mine && <button type="button" className="msg-name" onClick={() => onPerson(m.sender_id)}>{sender?.name ?? '…'}</button>}
            <time dateTime={m.created_at} title={fullTime}>{fmt.time(m.created_at)}</time>
            {m.edited_at && !gone && <span className="faint">{t('chat.edited')}</span>}
          </div>
        )}
        <div className="bubble-row">
          <div
            className={`bubble ${gone ? 'gone' : ''} ${m.file && isImage(m.file) && !m.body ? 'media' : ''} ${isAudio(m.file) ? 'voice-bubble' : ''}`}
            title={grouped ? fullTime : undefined}
            onClick={() => setTools((x) => !x)}
          >
            {gone ? <i>{t('chat.deleted')}</i> : editing ? (
              <form className="edit-box" onSubmit={(e) => { e.preventDefault(); void editMessage(m, text, mentionsIn(text, m.mentions ?? [], users, t)).then(() => setEditing(false)); }} onClick={(e) => e.stopPropagation()}>
                <textarea value={text} onChange={(e) => setText(e.target.value)} autoFocus rows={Math.min(8, text.split('\n').length + 1)}
                  onKeyDown={(e) => { if (e.key === 'Escape') setEditing(false); if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }} />
                <div className="row end"><button type="button" className="btn sm" onClick={() => setEditing(false)}>{t('common.cancel')}</button><button className="btn sm primary">{t('common.save')}</button></div>
              </form>
            ) : (
              <>
                {m.file && (isImage(m.file) ? <ChatImage file={m.file} onLoad={onMedia} /> : isAudio(m.file) ? <VoicePlayer file={m.file} /> : <FileChip file={m.file} />)}
                {m.body && <div className="msg-text"><MentionText text={m.body} mentions={m.mentions} users={users} me={user?.id} /></div>}
                {grouped && m.edited_at && <span className="faint small"> {t('chat.edited')}</span>}
              </>
            )}
          </div>
          {receipt}
          {!gone && !pending && !editing && (
            <div className="msg-tools" onClick={(e) => e.stopPropagation()}>
              {REACTIONS.map((r) => <button key={r} type="button" title={t('chat.react')} onClick={() => { setTools(false); void react(m, r); }}>{r}</button>)}
              {mine && m.kind === 'text' && <button type="button" title={t('chat.edit')} aria-label={t('chat.edit')} onClick={() => { setText(m.body ?? ''); setEditing(true); setTools(false); }}><Icon name="edit" /></button>}
              {mine && <button type="button" title={t('chat.delete')} aria-label={t('chat.delete')} onClick={() => setConfirmDelete(true)}><Icon name="trash" /></button>}
            </div>
          )}
        </div>
        {Object.keys(m.reactions).length > 0 && !gone && (
          <div className="reactions">
            {Object.entries(m.reactions).map(([r, who]) => (
              <button key={r} type="button" className={who.includes(user?.id ?? '') ? 'on' : ''} title={who.map((u) => users.get(u)?.name ?? '').join('، ')} onClick={() => void react(m, r)}>
                {r} <span>{who.length}</span>
              </button>
            ))}
          </div>
        )}
        {showReceipt && !pending && (
          <div className="msg-seen">
            {seen
              ? conv.kind === 'direct'
                ? seenAt ? t('chat.seenAt', { time: fmt.time(seenAt) }) : t('chat.seen')
                : seenAll ? t('chat.seenByAll') : t('chat.seenBy', { n: seenCount })
              : t('chat.sent')}
          </div>
        )}
        {pending && m.status === 'sending' && <div className="msg-seen">{t('chat.sending')}</div>}
      </div>
      {confirmDelete && <Confirm title={t('chat.delete')} body={t('chat.deleteConfirm')} danger confirmLabel={t('chat.delete')} onConfirm={() => void deleteMessage(m)} onClose={() => setConfirmDelete(false)} />}
    </div>
  );
}

function useFileUrl(f: ChatFile, enabled = true) {
  const [url, setUrl] = useState<string | null>(() => cachedFileUrl(f.id));
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (url || !enabled) return;
    let live = true;
    void fileUrl(f).then((u) => {
      if (!live) return;
      if (u) setUrl(u);
      else setFailed(true);
    });
    return () => {
      live = false;
    };
  }, [f, url, enabled]);
  return { url, failed };
}

function ChatImage({ file, onLoad }: { file: ChatFile; onLoad: () => void }) {
  const { t } = useApp();
  const { url, failed } = useFileUrl(file);
  const [big, setBig] = useState(false);
  const ratio = file.width && file.height ? `${file.width} / ${file.height}` : undefined;
  return (
    <>
      <button type="button" className="chat-img" style={{ aspectRatio: ratio }} onClick={(e) => { e.stopPropagation(); if (url) setBig(true); }} aria-label={file.name}>
        {url ? <img src={url} alt={file.name} onLoad={onLoad} /> : <span className="muted small">{failed ? t('chat.fileGone') : t('chat.loading')}</span>}
      </button>
      {big && url && (
        <div className="overlay lightbox" onMouseDown={(e) => e.target === e.currentTarget && setBig(false)} role="dialog" aria-label={file.name}>
          <img src={url} alt={file.name} />
          <div className="row lightbox-bar">
            <span className="small">{file.name}</span>
            <span className="spacer" />
            <FileButtons file={file} />
            <button className="btn sm" onClick={() => setBig(false)}><Icon name="x" /> {t('common.close')}</button>
          </div>
        </div>
      )}
    </>
  );
}

function FileButtons({ file }: { file: ChatFile }) {
  const { t, toast } = useApp();
  const [busy, setBusy] = useState(false);
  const get = async () => {
    setBusy(true);
    try {
      const b = await fileBytes(file);
      if (!b) toast(t('chat.fileGone'));
      return b;
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button type="button" className="btn sm" disabled={busy} onClick={async (e) => { e.stopPropagation(); const b = await get(); if (b) await platform.openFile(file.name, b, file.mime ?? mimeOf(file.name)); }}>
        <Icon name="eye" /> {busy ? t('chat.downloading') : t('chat.openFile')}
      </button>
      <button type="button" className="btn sm ghost" disabled={busy} onClick={async (e) => { e.stopPropagation(); const b = await get(); if (b) await platform.saveFile(file.name, b, file.mime ?? mimeOf(file.name)); }}>
        <Icon name="download" /> {t('chat.saveFile')}
      </button>
    </>
  );
}

function FileChip({ file }: { file: ChatFile }) {
  return (
    <div className="file-chip" onClick={(e) => e.stopPropagation()}>
      <span className="fc-icon"><Icon name="file" /></span>
      <span className="fc-main"><b>{file.name}</b><span className="muted small">{fileSize(file.size)}</span></span>
      <span className="row"><FileButtons file={file} /></span>
    </div>
  );
}

function Composer({ conv, users, onFiles }: { conv: Conversation; users: Users; onFiles: (f: File[]) => Promise<void> }) {
  const { t, user, toast } = useApp();
  const [text, setText] = useState(() => drafts.get(conv.id) ?? '');
  const ref = useRef<HTMLTextAreaElement>(null);
  const coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
  // @-mentions: who was picked in this draft, and the open picker ("@sa" typed before the caret).
  const [picked, setPicked] = useState<string[]>([]);
  const [query, setQuery] = useState<{ start: number; end: number; q: string } | null>(null);
  const [active, setActive] = useState(0);
  const options = query && conv.kind !== 'direct' ? mentionOptions(conv, users, user?.id, query.q, t) : [];
  const recorder = useVoiceRecorder(() => void finishVoice(true));
  useEffect(() => {
    drafts.set(conv.id, text);
    const el = ref.current;
    if (el) {
      // Grow with the text up to 160 px; a scroll bar only beyond that.
      el.style.height = 'auto';
      el.style.height = `${Math.min(160, el.scrollHeight + 2)}px`;
      el.style.overflowY = el.scrollHeight > 160 ? 'auto' : 'hidden';
    }
  }, [text, conv.id]);
  useEffect(() => {
    if (!coarse) ref.current?.focus();
  }, [conv.id, coarse]);
  const findQuery = (value: string, caret: number) => {
    const m = /(?:^|\s)@([^\s@]{0,24})$/.exec(value.slice(0, caret));
    setQuery(m ? { start: caret - m[1].length - 1, end: caret, q: m[1] } : null);
    setActive(0);
  };
  const pick = (o: MentionOption) => {
    if (!query) return;
    const insert = `@${o.name} `;
    const next = text.slice(0, query.start) + insert + text.slice(query.end);
    setText(next);
    setPicked((p) => [...new Set([...p, o.id])]);
    setQuery(null);
    const caret = query.start + insert.length;
    requestAnimationFrame(() => ref.current?.setSelectionRange(caret, caret));
  };
  const send = () => {
    if (!text.trim()) return;
    sendText(conv.id, text, mentionsIn(text, picked, users, t));
    setText('');
    setPicked([]);
    setQuery(null);
    drafts.delete(conv.id);
    ref.current?.focus();
  };
  const attach = async () => {
    const f = await platform.pickFile([{ name: 'All files', extensions: ['*'] }]);
    if (!f) return;
    if (f.bytes.length > MAX_CHAT_FILE) return alertTooBig(t);
    await sendFile(conv.id, { name: f.name, bytes: f.bytes, mime: mimeOf(f.name) });
  };
  async function startVoice() {
    if (!(await recorder.start())) toast(t('call.end.nomic'));
  }
  async function finishVoice(keep: boolean) {
    const r = await recorder.stop(keep);
    if (r) await sendFile(conv.id, r);
  }
  if (recorder.recording) {
    return (
      <div className="composer">
        <RecordingBar startedAt={recorder.recording.startedAt} onCancel={() => void finishVoice(false)} onSend={() => void finishVoice(true)} />
      </div>
    );
  }
  return (
    <form className="composer" onSubmit={(e) => { e.preventDefault(); send(); }}>
      {options.length > 0 && <MentionPicker options={options} active={Math.min(active, options.length - 1)} onPick={pick} />}
      <button type="button" className="btn ghost attach" onClick={() => void attach()} title={t('chat.attach')} aria-label={t('chat.attach')}><Icon name="paperclip" /></button>
      <textarea
        ref={ref}
        rows={1}
        value={text}
        placeholder={conv.kind === 'direct' ? t('chat.typeMessage') : t('chat.typeMessageAt')}
        aria-label={t('chat.typeMessage')}
        onChange={(e) => {
          setText(e.target.value);
          findQuery(e.target.value, e.target.selectionStart ?? e.target.value.length);
          if (e.target.value.trim()) typing(conv.id);
        }}
        onKeyDown={(e) => {
          if (options.length) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length);
              return;
            }
            if ((e.key === 'Enter' || e.key === 'Tab') && !e.nativeEvent.isComposing) {
              e.preventDefault();
              pick(options[Math.min(active, options.length - 1)]);
              return;
            }
            if (e.key === 'Escape') {
              e.preventDefault();
              setQuery(null);
              return;
            }
          }
          if (e.key === 'Enter' && !e.shiftKey && !coarse && !e.nativeEvent.isComposing) {
            e.preventDefault();
            send();
          }
        }}
        onBlur={() => setQuery(null)}
        onPaste={(e) => {
          const files = Array.from(e.clipboardData.files);
          if (files.length) {
            e.preventDefault();
            void onFiles(files);
          }
        }}
      />
      {text.trim()
        ? <button className="btn primary send" title={t('chat.send')} aria-label={t('chat.send')}><Icon name="send" /></button>
        : <button type="button" className="btn primary send mic" onClick={() => void startVoice()} title={t('chat.record')} aria-label={t('chat.record')}><Icon name="mic" /></button>}
    </form>
  );
}

// ---------------------------------------------------------------- new chat, group details
function PeoplePicker({ selected, onChange, exclude = [] }: { selected: string[]; onChange: (ids: string[]) => void; exclude?: string[] }) {
  const { t, user } = useApp();
  const people = useQuery(listPeople);
  const chat = useChat();
  const [q, setQ] = useState('');
  const list = people.filter((p) => p.id !== user?.id && !exclude.includes(p.id) && (!q.trim() || `${p.name} ${p.job_title ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())));
  return (
    <div className="people-pick">
      <div className="searchbox">
        <Icon name="search" />
        <input type="search" value={q} autoFocus onChange={(e) => setQ(e.target.value)} placeholder={t('people.search')} />
      </div>
      <ul>
        {list.length === 0 && <li className="empty-note">{t('people.noPeople')}</li>}
        {list.map((p) => (
          <li key={p.id}>
            <label className="check">
              <input type="checkbox" checked={selected.includes(p.id)} onChange={(e) => onChange(e.target.checked ? [...selected, p.id] : selected.filter((x) => x !== p.id))} />
              <PersonAvatar user={p} size="sm" status={shownStatus(p, chat.presence.get(p.id))} />
              <span><b>{p.name}</b> <span className="muted small">{p.job_title || t(`roles.${p.role}`)}</span></span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

function NewChatDialog({ onClose }: { onClose: () => void }) {
  const { t, toast } = useApp();
  const nav = useNavigate();
  const [ids, setIds] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setBusy(true);
    try {
      const id = ids.length === 1 ? await openDirect(ids[0]) : await createGroup(title, ids);
      onClose();
      nav(`/chat/${id}`);
    } catch {
      toast(t('chat.offline'));
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={t('chat.newChat')}
      onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" disabled={!ids.length || busy} onClick={() => void start()}>{t('chat.start')}</button></>}
    >
      <p className="small muted" style={{ marginTop: 0 }}>{t('chat.pickHint')}</p>
      <PeoplePicker selected={ids} onChange={setIds} />
      {ids.length > 1 && (
        <Field label={t('chat.groupName')} hint={t('chat.groupNameHint')} optional className="group-name">
          <input type="text" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} />
        </Field>
      )}
    </Dialog>
  );
}

function GroupDetails({ conv, users, onClose, onPerson }: { conv: Conversation; users: Users; onClose: () => void; onPerson: (id: string) => void }) {
  const { t, user, toast } = useApp();
  const chat = useChat();
  const nav = useNavigate();
  const [mode, setMode] = useState<'view' | 'add' | 'rename' | 'leave'>('view');
  const [ids, setIds] = useState<string[]>([]);
  const [title, setTitle] = useState(conv.title ?? '');
  const run = async (fn: () => Promise<void>) => {
    try {
      await fn();
      setMode('view');
    } catch {
      toast(t('chat.offline'));
    }
  };
  const members = conv.members.map((m) => users.get(m.user_id)).filter((u): u is User => !!u && !!u.is_active);
  if (mode === 'leave') {
    return <Confirm title={t('chat.leave')} body={t('chat.leaveConfirm')} danger confirmLabel={t('chat.leave')} onClose={() => setMode('view')} onConfirm={() => void run(async () => { await changeGroup(conv.id, { leave: true }); onClose(); nav('/chat'); })} />;
  }
  return (
    <Dialog
      title={mode === 'add' ? t('chat.addPeople') : mode === 'rename' ? t('chat.rename') : conversationTitle(conv, users, user?.id, t)}
      onClose={onClose}
      footer={mode === 'add' ? <><button className="btn" onClick={() => setMode('view')}>{t('common.cancel')}</button><button className="btn primary" disabled={!ids.length} onClick={() => void run(() => changeGroup(conv.id, { add: ids }))}>{t('common.add')}</button></>
        : mode === 'rename' ? <><button className="btn" onClick={() => setMode('view')}>{t('common.cancel')}</button><button className="btn primary" onClick={() => void run(() => changeGroup(conv.id, { title }))}>{t('common.save')}</button></>
          : conv.kind === 'group' ? <>
            <button className="btn danger" onClick={() => setMode('leave')}><Icon name="leave" /> {t('chat.leave')}</button>
            <span className="spacer" />
            <button className="btn" onClick={() => setMode('rename')}><Icon name="edit" /> {t('chat.rename')}</button>
            <button className="btn primary" onClick={() => setMode('add')}><Icon name="userPlus" /> {t('chat.addPeople')}</button>
          </> : undefined}
    >
      {mode === 'add' ? <PeoplePicker selected={ids} onChange={setIds} exclude={conv.members.map((m) => m.user_id)} />
        : mode === 'rename' ? <Field label={t('chat.groupName')} optional><input type="text" value={title} maxLength={80} autoFocus onChange={(e) => setTitle(e.target.value)} /></Field>
          : (
            <ul className="list">
              {members.map((u) => (
                <li key={u.id} className="link" onClick={() => onPerson(u.id)}>
                  <PersonAvatar user={u} size="sm" status={shownStatus(u, chat.presence.get(u.id))} />
                  <div className="main-col"><b>{u.name}</b> {u.id === user?.id && <span className="muted small">{t('people.you')}</span>}<div className="sub">{u.job_title || t(`roles.${u.role}`)}</div></div>
                </li>
              ))}
            </ul>
          )}
    </Dialog>
  );
}
