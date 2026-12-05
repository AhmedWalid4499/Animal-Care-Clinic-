// People (Phase 7): everyone at the clinic as Teams-style cards: photo, live status, job title, status message, and
// Chat / Call in one click. Your own card is edited from here or from your name in the sidebar.
import { useState } from 'react';
import { useApp, useQuery } from '../lib/app';
import { listPeople } from '../db/repo';
import type { User } from '../db/types';
import { PageHead } from '../components/Layout';
import { Icon } from '../components/ui';
import { EditCardDialog, PersonAvatar, ProfileCard, shownStatus, useChatWith, useLinked } from '../components/Person';
import { useChat } from '../chat/store';
import { startCall, useCall } from '../chat/call';

export function People() {
  const { t, user } = useApp();
  const people = useQuery(listPeople);
  const chat = useChat();
  const call = useCall();
  const linked = useLinked();
  const chatWith = useChatWith();
  const [q, setQ] = useState('');
  const [card, setCard] = useState<string | null>(null);
  const [edit, setEdit] = useState<User | null>(null);
  const me = people.find((p) => p.id === user?.id);
  const needle = q.trim().toLowerCase();
  const list = people.filter((p) => !needle || `${p.name} ${p.job_title ?? ''} ${p.email} ${t(`roles.${p.role}`)}`.toLowerCase().includes(needle));
  const inCall = call.phase !== 'idle' && call.phase !== 'ended';
  return (
    <div className="page">
      <PageHead title={t('people.title')} sub={t('people.sub')}>
        {me && <button className="btn" onClick={() => setEdit(me)}><Icon name="idcard" /> {t('people.myCard')}</button>}
      </PageHead>
      {!linked && <p className="note">{t('people.standalone')}</p>}
      <div className="searchbox" style={{ maxWidth: 420, marginBottom: 18 }}>
        <Icon name="search" />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('people.search')} />
      </div>
      {list.length === 0 && <div className="empty">{t('people.noPeople')}</div>}
      <ul className="people-grid">
        {list.map((p) => {
          const status = linked ? shownStatus(p, chat.presence.get(p.id)) : null;
          const self = p.id === user?.id;
          return (
            <li key={p.id} className="person-tile" data-user={p.id}>
              <button type="button" className="pt-open" onClick={() => setCard(p.id)} aria-label={p.name}>
                <PersonAvatar user={p} size="lg" status={status} />
                <span className="pt-text">
                  <b>{p.name} {self && <span className="muted small">{t('people.you')}</span>}</b>
                  <span className="muted small">{p.job_title || t(`roles.${p.role}`)}</span>
                  {status && <span className={`pt-status st-${status}`}>{t(`status.${status}`)}</span>}
                  {p.status_note && <span className="pt-note">“{p.status_note}”</span>}
                </span>
              </button>
              {linked && (
                <div className="pt-actions">
                  <button className="btn sm" onClick={() => void chatWith(p.id)}><Icon name="chat" /> {t('people.chat')}</button>
                  {!self && <button className="btn sm" disabled={inCall} onClick={() => void startCall(p.id)}><Icon name="phone" /> {t('people.call')}</button>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {card && <ProfileCard userId={card} onClose={() => setCard(null)} />}
      {edit && <EditCardDialog user={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}
