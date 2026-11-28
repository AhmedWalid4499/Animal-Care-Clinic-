// People at the clinic, Teams style (Phase 6): an avatar with a presence dot, the profile card (job title, status,
// contact, Chat / Call), and editing your own card. Cards are user rows, so they sync like everything else; who is
// online comes from the clinic server's live connection.
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp, useQuery, type T } from '../lib/app';
import { getUser, saveCard, setAvailability } from '../db/repo';
import { AVAILABILITY, type Availability, type User } from '../db/types';
import { platform } from '../lib/platform';
import { isOnlineLinked } from '../sync/engine';
import { openDirect, useChat, type Presence } from '../chat/store';
import { startCall, useCall } from '../chat/call';
import { Dialog, Field, Icon, imageToDataUrl } from './ui';

/** What the others see next to someone's name. */
export type Shown = 'available' | 'busy' | 'dnd' | 'brb' | 'away' | 'surgery' | 'call' | 'offline';
export function shownStatus(u: Pick<User, 'availability'> | undefined | null, p: Presence | undefined): Shown {
  if (!p || p.state === 'offline') return 'offline';
  if (p.in_call) return 'call';
  if (u?.availability) return u.availability.toLowerCase() as Shown;
  return p.state === 'away' ? 'away' : 'available';
}
export const initials = (name?: string | null) =>
  (name ?? '?').replace(/^(dr|د)\.?\s+/i, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
export const firstName = (name?: string | null) => (name ?? '').replace(/^(dr|د)\.?\s+/i, '').split(/\s+/)[0] || name || '';

/** Is this device linked to the clinic server (chat, calls, presence)? */
export const useLinked = () => useQuery(() => isOnlineLinked());

export function PersonAvatar({ user, size = 'md', status }: { user?: Pick<User, 'name' | 'photo_url'> | null; size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl'; status?: Shown | null }) {
  const { t } = useApp();
  return (
    <span className={`pavatar s-${size}`} aria-hidden={!status}>
      {user?.photo_url ? <img src={user.photo_url} alt="" /> : <span>{initials(user?.name)}</span>}
      {status && <i className={`pdot st-${status}`} title={t(`status.${status}`)} role="img" aria-label={t(`status.${status}`)} />}
    </span>
  );
}

/** Someone's live status, or null on a device without the clinic server. */
export function useStatus(user: Pick<User, 'id' | 'availability'> | undefined | null): Shown | null {
  const chat = useChat();
  const linked = useLinked();
  if (!linked || !user) return null;
  return shownStatus(user, chat.presence.get(user.id));
}

export function lastSeen(p: Presence | undefined, t: T, fmt: { time: (v: string) => string; date: (v: string) => string }) {
  if (!p?.last_seen || p.state !== 'offline') return '';
  const d = new Date(p.last_seen);
  const sameDay = d.toDateString() === new Date().toDateString();
  return t('chat.lastSeen', { when: sameDay ? fmt.time(p.last_seen) : fmt.date(p.last_seen) });
}

/** Chat with someone: opens (or starts) the 1:1 chat. */
export function useChatWith() {
  const nav = useNavigate();
  const { toast, t } = useApp();
  return async (userId: string) => {
    try {
      nav(`/chat/${await openDirect(userId)}`);
    } catch {
      toast(t('chat.offline'));
    }
  };
}

/** The profile card (Teams style): who they are, their status, how to reach them. */
export function ProfileCard({ userId, onClose }: { userId: string; onClose: () => void }) {
  const { t, fmt, user: me, isAdmin } = useApp();
  const u = useQuery(() => getUser(userId), [userId]);
  const chat = useChat();
  const call = useCall();
  const linked = useLinked();
  const chatWith = useChatWith();
  const [editing, setEditing] = useState(false);
  if (!u) return null;
  const status = linked ? shownStatus(u, chat.presence.get(u.id)) : null;
  const self = u.id === me?.id;
  if (editing) return <EditCardDialog user={u} onClose={() => setEditing(false)} />;
  return (
    <Dialog title={t('people.title')} onClose={onClose}>
      <div className="pcard">
        <PersonAvatar user={u} size="xl" status={status} />
        <div className="pcard-main">
          <h2>{u.name} {self && <span className="muted small">{t('people.you')}</span>}</h2>
          <div className="muted">{u.job_title || t(`roles.${u.role}`)}{u.job_title ? ` · ${t(`roles.${u.role}`)}` : ''}</div>
          {status && (
            <div className="pcard-status">
              <i className={`pdot inline st-${status}`} aria-hidden /> {t(`status.${status}`)}
              {status === 'offline' && <span className="muted small"> · {lastSeen(chat.presence.get(u.id), t, fmt)}</span>}
            </div>
          )}
          {u.status_note && <div className="pcard-note">“{u.status_note}”</div>}
        </div>
      </div>
      {self && linked && <StatusPicker user={u} />}
      <dl className="pcard-facts">
        <div><dt>{t('login.email')}</dt><dd><a className="ltr" href={`mailto:${u.email}`} onClick={(e) => { e.preventDefault(); platform.openExternal(`mailto:${u.email}`); }}>{u.email}</a></dd></div>
        {u.phone && <div><dt>{t('people.phone')}</dt><dd><a className="ltr" href={`tel:${u.phone}`} onClick={(e) => { e.preventDefault(); platform.openExternal(`tel:${u.phone}`); }}>{u.phone}</a></dd></div>}
      </dl>
      <div className="row pcard-actions">
        {linked && <button className="btn primary" onClick={() => { onClose(); void chatWith(u.id); }}><Icon name="chat" /> {t('people.chat')}</button>}
        {linked && !self && (
          <button className="btn" disabled={call.phase !== 'idle' && call.phase !== 'ended'} onClick={() => { onClose(); void startCall(u.id); }}>
            <Icon name="phone" /> {t('people.call')}
          </button>
        )}
        <span className="spacer" />
        {(self || isAdmin) && <button className="btn ghost" onClick={() => setEditing(true)}><Icon name="edit" /> {t('people.editCard')}</button>}
      </div>
      {!linked && <p className="small muted" style={{ marginBottom: 0 }}>{t('people.standalone')}</p>}
    </Dialog>
  );
}

/** Quick status for yourself: Automatic, Busy, Do not disturb, … */
export function StatusPicker({ user }: { user: User }) {
  const { t } = useApp();
  const value = user.availability ?? '';
  return (
    <label className="field status-pick">
      <span>{t('people.availability')}</span>
      <select value={value} onChange={(e) => setAvailability(user.id, (e.target.value || null) as Availability | null)}>
        <option value="">{t('status.automatic')}</option>
        {AVAILABILITY.map((a) => <option key={a} value={a}>{t(`status.${a.toLowerCase()}`)}</option>)}
      </select>
      <small className="hint">{value === 'DND' ? t('status.dndHint') : value ? '' : t('status.automaticHint')}</small>
    </label>
  );
}

export function EditCardDialog({ user, onClose }: { user: User; onClose: () => void }) {
  const { t, toast } = useApp();
  const [f, setF] = useState({
    job_title: user.job_title ?? '', phone: user.phone ?? '', photo_url: user.photo_url ?? null,
    availability: (user.availability ?? null) as Availability | null, status_note: user.status_note ?? '',
  });
  const pickPhoto = async () => {
    const picked = await platform.pickFile([{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif'] }]);
    if (!picked) return;
    const type = /\.png$/i.test(picked.name) ? 'image/png' : 'image/jpeg';
    setF((x) => ({ ...x, photo_url: null }));
    const url = await imageToDataUrl(new Blob([picked.bytes as BlobPart], { type }), 256).catch(() => null);
    setF((x) => ({ ...x, photo_url: url }));
  };
  const save = () => {
    saveCard(user.id, f);
    toast(t('app.saved'));
    onClose();
  };
  return (
    <Dialog
      title={`${t('people.editCard')} · ${user.name}`}
      onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" onClick={save}>{t('common.save')}</button></>}
    >
      <div className="grid">
        <div className="row" style={{ gap: 14 }}>
          <PersonAvatar user={{ name: user.name, photo_url: f.photo_url }} size="xl" />
          <div className="row">
            <button type="button" className="btn sm" onClick={() => void pickPhoto()}><Icon name="image" /> {t('people.photoChange')}</button>
            {f.photo_url && <button type="button" className="btn sm ghost" onClick={() => setF({ ...f, photo_url: null })}>{t('people.photoRemove')}</button>}
          </div>
        </div>
        <Field label={t('people.jobTitle')} hint={t('people.jobTitleHint')} optional>
          <input type="text" value={f.job_title} maxLength={60} onChange={(e) => setF({ ...f, job_title: e.target.value })} />
        </Field>
        <Field label={t('people.phone')} optional>
          <input type="tel" className="ltr" value={f.phone} maxLength={30} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        </Field>
        <Field label={t('people.availability')}>
          <select value={f.availability ?? ''} onChange={(e) => setF({ ...f, availability: (e.target.value || null) as Availability | null })}>
            <option value="">{t('status.automatic')}</option>
            {AVAILABILITY.map((a) => <option key={a} value={a}>{t(`status.${a.toLowerCase()}`)}</option>)}
          </select>
        </Field>
        <Field label={t('people.statusNote')} hint={t('people.statusNoteHint')} optional>
          <input type="text" name="status-note" value={f.status_note} maxLength={140} onChange={(e) => setF({ ...f, status_note: e.target.value })} />
        </Field>
      </div>
    </Dialog>
  );
}
