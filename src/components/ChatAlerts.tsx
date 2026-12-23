// The parts of chat and calls that are on every screen (Phase 7): the call panel (ringing, in a call, mute, hang up),
// and the announcer for new messages and incoming calls: a toast and a sound in the app, a system notification and
// a flashing taskbar / bouncing Dock icon on the desktop when the window isn't in front. Do not disturb = silent.
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp, useQuery } from '../lib/app';
import { getUser, listUsers } from '../db/repo';
import { isDesktop, platform } from '../lib/platform';
import { mentionsMe, onChatArrival, useChat } from '../chat/store';
import { accept, decline, hangup, onIncomingCall, toggleMute, useCall } from '../chat/call';
import { messageSound } from '../chat/sounds';
import { conversationTitle, duration, messagePreview } from '../screens/Chat';
import { PersonAvatar } from './Person';
import { Icon } from './ui';

export function CallPanel() {
  const { t } = useApp();
  const s = useCall();
  const nav = useNavigate();
  const chat = useChat();
  const peer = useQuery(() => (s.peerId ? getUser(s.peerId) : undefined), [s.peerId]);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (s.phase !== 'active') return;
    const i = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(i);
  }, [s.phase]);
  if (s.phase === 'idle') return null;
  const owner = s.caller; // an owner calling from their page
  const name = owner?.name ?? peer?.name ?? '';
  const label = s.phase === 'incoming' ? (owner ? t('call.ownerCalling', { name }) : t('call.isCalling', { name }))
    : s.phase === 'outgoing' ? (s.ringing ? t('call.ringing') : t('call.calling'))
      : s.phase === 'connecting' ? t('call.connecting')
        : s.phase === 'active' ? `${duration((now - (s.connectedAt ?? now)) / 1000)}${s.muted ? `, ${t('call.mute')}` : ''}`
          : t(`call.end.${s.reason ?? 'ended'}`, { name });
  const openOwner = () => owner && nav(`/owners/${owner.owner_id}`);
  const openChat = () => {
    const dm = chat.conversations.find((c) => c.kind === 'direct' && c.members.some((m) => m.user_id === s.peerId));
    nav(dm ? `/chat/${dm.id}` : '/chat');
  };
  return (
    <div className={`call-panel phase-${s.phase} no-print`} role={s.phase === 'incoming' ? 'alertdialog' : 'status'} aria-live="assertive" aria-label={t('call.incoming')}>
      <PersonAvatar user={owner ? { name: owner.name, photo_url: null } : peer} size="lg" />
      <div className="call-who">
        {(s.phase === 'incoming' || owner) && <span className="call-kicker">{owner ? t('call.customerCall') : t('call.incoming')}</span>}
        <b>{name}</b>
        {owner && owner.pets.length > 0 && <span className="call-pets"><Icon name="paw" /> {owner.pets.join('، ')}</span>}
        <span className={`call-label ${s.phase === 'active' ? 'num' : ''}`}>{label}</span>
      </div>
      <div className="call-actions">
        {s.phase === 'incoming' && (
          <>
            <button className="btn call-btn bad" onClick={decline} aria-label={t('call.decline')} title={t('call.decline')}><span className="hang"><Icon name="phone" /></span></button>
            <button className="btn call-btn ok" onClick={() => void accept()} aria-label={t('call.accept')} title={t('call.accept')}><Icon name="phone" /></button>
          </>
        )}
        {s.phase === 'active' && (
          <>
            <button className={`btn call-btn ${s.muted ? 'on' : ''}`} onClick={toggleMute} aria-pressed={s.muted} aria-label={s.muted ? t('call.unmute') : t('call.mute')} title={s.muted ? t('call.unmute') : t('call.mute')}>
              <Icon name={s.muted ? 'micOff' : 'mic'} />
            </button>
            {owner
              ? <button className="btn call-btn" onClick={openOwner} aria-label={t('call.openOwner')} title={t('call.openOwner')}><Icon name="users" /></button>
              : <button className="btn call-btn" onClick={openChat} aria-label={t('call.openChat')} title={t('call.openChat')}><Icon name="chat" /></button>}
          </>
        )}
        {(s.phase === 'outgoing' || s.phase === 'connecting' || s.phase === 'active') && (
          <button className="btn call-btn bad" onClick={() => hangup()} aria-label={s.phase === 'active' ? t('call.hangup') : t('call.cancel')} title={s.phase === 'active' ? t('call.hangup') : t('call.cancel')}>
            <span className="hang"><Icon name="phone" /></span>
          </button>
        )}
      </div>
    </div>
  );
}

export function ChatAnnouncer() {
  const { t, toast, user } = useApp();
  const chat = useChat();
  const all = useQuery(listUsers);
  const users = useMemo(() => new Map(all.map((u) => [u.id, u])), [all]);
  useEffect(() => platform.setBadge(chat.unread), [chat.unread]);
  useEffect(
    () =>
      onChatArrival(async (m, c) => {
        if (!user || getUser(user.id)?.availability === 'DND') return;
        // "Sara mentioned you · Surgery team" when it @-mentions me (or everyone).
        const sender = users.get(m.sender_id)?.name ?? '';
        const who = mentionsMe(m, user.id) ? t('chat.mentionedYou', { name: sender }) : sender || t('chat.notifyTitle');
        const title = c.kind === 'direct' ? who : `${who}, ${conversationTitle(c, users, user.id, t)}`;
        const body = messagePreview(m, { ...c, kind: 'direct' }, users, user.id, t);
        const front = await platform.isForeground();
        if (front || !isDesktop) {
          // Browsers / phones in the background get Web Push from the server instead.
          if (front || document.visibilityState === 'visible') {
            toast(`${title}: ${body}`);
            messageSound();
          }
          return;
        }
        messageSound();
        platform.attention('message');
        if (typeof Notification !== 'undefined') {
          const n = new Notification(title, { body, tag: `chat-${c.id}` });
          n.onclick = () => {
            platform.showWindow();
            location.hash = `#/chat/${c.id}`;
          };
        }
      }),
    [t, toast, user, users],
  );
  useEffect(
    () =>
      onIncomingCall(async (s) => {
        if (!isDesktop || typeof Notification === 'undefined' || (await platform.isForeground())) return;
        const n = new Notification(t('call.incoming'), { body: s.caller ? t('call.ownerCalling', { name: s.caller.name }) : t('call.isCalling', { name: users.get(s.peerId ?? '')?.name ?? '' }), tag: `call-${s.callId}`, requireInteraction: true });
        n.onclick = () => platform.showWindow();
      }),
    [t, users],
  );
  return null;
}
