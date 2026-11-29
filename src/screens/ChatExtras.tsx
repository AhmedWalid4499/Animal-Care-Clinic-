// Chat pieces added 28 Nov 2026 (change requests): @-mentions (the picker in the message box, and mentions highlighted
// in messages) and voice messages (record in the message box, play in the chat).
import { Fragment, useEffect, useRef, useState } from 'react';
import { useApp, type T } from '../lib/app';
import type { User } from '../db/types';
import { platform } from '../lib/platform';
import { cachedFileUrl, fileUrl, type ChatFile, type Conversation } from '../chat/store';
import { Icon } from '../components/ui';
import { PersonAvatar } from '../components/Person';

type Users = Map<string, User>;
export const EVERYONE = '*';

/** Text with web links made clickable (they open in the browser). */
export function Linkified({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s<>()]+[^\s<>().,!?;:'"])/g);
  return (
    <>
      {parts.map((p, i) =>
        i % 2 ? <a key={i} href={p} onClick={(e) => { e.preventDefault(); platform.openExternal(p); }} className="ltr">{p}</a> : <Fragment key={i}>{p}</Fragment>,
      )}
    </>
  );
}

// ---------------------------------------------------------------- @-mentions
/** How a mention is written in the text: "@Sara Nabil", or "@everyone" / "@الجميع" (either language). */
export function mentionTokens(id: string, users: Users, t: T): string[] {
  if (id === EVERYONE) return [...new Set([`@${t('chat.everyone')}`, '@everyone', '@الجميع'])];
  const name = users.get(id)?.name;
  return name ? [`@${name}`] : [];
}
/** The mentions whose "@Name" is still in the text (the person may have deleted it before sending). */
export function mentionsIn(text: string, ids: string[], users: Users, t: T): string[] {
  return [...new Set(ids)].filter((id) => mentionTokens(id, users, t).some((tok) => text.includes(tok)));
}
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A message's text: mentions highlighted (yours more), links clickable. */
export function MentionText({ text, mentions, users, me }: { text: string; mentions?: string[]; users: Users; me?: string }) {
  const { t } = useApp();
  const tokens = (mentions ?? []).flatMap((id) => mentionTokens(id, users, t).map((tok) => ({ tok, id })));
  if (!tokens.length) return <Linkified text={text} />;
  const byToken = new Map(tokens.map((x) => [x.tok, x.id]));
  const re = new RegExp(`(${[...byToken.keys()].sort((a, b) => b.length - a.length).map(escape).join('|')})`, 'g');
  return (
    <>
      {text.split(re).map((part, i) => {
        const id = byToken.get(part);
        if (!id) return <Linkified key={i} text={part} />;
        return <span key={i} className={`mention ${id === me || id === EVERYONE ? 'me' : ''}`}>{part}</span>;
      })}
    </>
  );
}

export interface MentionOption { id: string; name: string; user?: User }
/** Who can be mentioned in this chat: its other members (and everyone, in groups and the clinic channel). */
export function mentionOptions(conv: Conversation, users: Users, me: string | undefined, query: string, t: T): MentionOption[] {
  const q = query.trim().toLowerCase();
  const people = conv.members
    .map((m) => users.get(m.user_id))
    .filter((u): u is User => !!u && !!u.is_active && u.id !== me && u.role !== 'LAB')
    .filter((u) => !q || u.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)) || u.name.toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((u) => ({ id: u.id, name: u.name, user: u }));
  const all = t('chat.everyone');
  const everyone = conv.kind !== 'direct' && (!q || all.toLowerCase().startsWith(q) || 'everyone'.startsWith(q)) ? [{ id: EVERYONE, name: all }] : [];
  return [...everyone, ...people].slice(0, 8);
}

/** The list that opens above the message box after "@". */
export function MentionPicker({ options, active, onPick }: { options: MentionOption[]; active: number; onPick: (o: MentionOption) => void }) {
  const { t } = useApp();
  if (!options.length) return null;
  return (
    <ul className="mention-pick" role="listbox" aria-label={t('chat.mentionSomeone')}>
      {options.map((o, i) => (
        <li key={o.id} role="option" aria-selected={i === active}>
          {/* mousedown, not click: the message box keeps the focus and the caret. */}
          <button type="button" className={i === active ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); onPick(o); }}>
            {o.id === EVERYONE ? <span className="pavatar s-sm group clinic"><Icon name="users" /></span> : <PersonAvatar user={o.user} size="sm" />}
            <span><b>{o.name}</b>{o.id === EVERYONE && <span className="muted small"> · {t('chat.everyoneHint')}</span>}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- voice messages
export const MAX_VOICE_SECONDS = 5 * 60;
/** A format this browser engine can record (Chromium / Electron: WebM Opus; Safari: MP4 AAC). */
function recordingType(): { mime: string; ext: string } {
  const options = [
    { type: 'audio/webm;codecs=opus', mime: 'audio/webm', ext: 'webm' },
    { type: 'audio/ogg;codecs=opus', mime: 'audio/ogg', ext: 'ogg' },
    { type: 'audio/mp4', mime: 'audio/mp4', ext: 'm4a' },
  ];
  const ok = options.find((o) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(o.type));
  return ok ? { mime: ok.type, ext: ok.ext } : { mime: '', ext: 'webm' };
}
export interface Recording { name: string; bytes: Uint8Array; mime: string; duration: number }

/** Records from the microphone until stopped (or 5 minutes). */
export function useVoiceRecorder(onLimit: () => void) {
  const [recording, setRecording] = useState<{ startedAt: number } | null>(null);
  const rec = useRef<{ mr: MediaRecorder; stream: MediaStream; chunks: Blob[]; startedAt: number; ext: string } | null>(null);
  const limit = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cleanup = () => {
    if (limit.current) clearTimeout(limit.current);
    rec.current?.stream.getTracks().forEach((t) => t.stop());
    rec.current = null;
    setRecording(null);
  };
  useEffect(() => () => {
    if (rec.current?.mr.state === 'recording') rec.current.mr.stop();
    rec.current?.stream.getTracks().forEach((t) => t.stop());
  }, []);
  async function start(): Promise<boolean> {
    if (rec.current) return true;
    try {
      if ((await platform.micAccess()) === 'denied') return false;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const { mime, ext } = recordingType();
      const mr = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32_000 } : undefined);
      const chunks: Blob[] = [];
      mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      mr.start(250);
      const startedAt = Date.now();
      rec.current = { mr, stream, chunks, startedAt, ext };
      setRecording({ startedAt });
      limit.current = setTimeout(onLimit, MAX_VOICE_SECONDS * 1000);
      return true;
    } catch {
      cleanup();
      return false;
    }
  }
  /** Stop; keep = the recording, or null when cancelled (or too short to be a message). */
  function stop(keep: boolean): Promise<Recording | null> {
    const r = rec.current;
    if (!r) return Promise.resolve(null);
    return new Promise((resolve) => {
      r.mr.onstop = async () => {
        const duration = Math.min(MAX_VOICE_SECONDS, (Date.now() - r.startedAt) / 1000);
        const type = (r.mr.mimeType || r.chunks[0]?.type || 'audio/webm').split(';')[0];
        cleanup();
        if (!keep || duration < 0.7) return resolve(null);
        const bytes = new Uint8Array(await new Blob(r.chunks, { type }).arrayBuffer());
        const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '');
        resolve({ name: `voice-${stamp}.${r.ext}`, bytes, mime: type, duration: Math.round(duration * 10) / 10 });
      };
      if (r.mr.state === 'recording') r.mr.stop();
      else r.mr.onstop?.(new Event('stop'));
    });
  }
  return { recording, start, stop };
}

const clock = (s: number) => {
  const v = Math.max(0, Math.floor(s));
  return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')}`;
};
export { clock as voiceClock };

/** The bar that replaces the message box while recording: time, cancel, send. */
export function RecordingBar({ startedAt, onCancel, onSend }: { startedAt: number; onCancel: () => void; onSend: () => void }) {
  const { t } = useApp();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const i = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(i);
  }, []);
  return (
    <div className="rec-bar" role="status" aria-live="polite">
      <button type="button" className="btn ghost rec-cancel" onClick={onCancel} title={t('chat.cancelRecording')} aria-label={t('chat.cancelRecording')}><Icon name="trash" /></button>
      <span className="rec-dot" aria-hidden />
      <span className="rec-time num">{clock((now - startedAt) / 1000)}</span>
      <span className="muted small rec-label">{t('chat.recording')}</span>
      <span className="spacer" />
      <button type="button" className="btn primary send rec-send" onClick={onSend} title={t('chat.sendVoice')} aria-label={t('chat.sendVoice')}><Icon name="send" /></button>
    </div>
  );
}

/** A voice message in the chat: play / pause, progress you can tap to jump, the time. */
export function VoicePlayer({ file }: { file: ChatFile }) {
  const { t } = useApp();
  const [url, setUrl] = useState<string | null>(() => cachedFileUrl(file.id));
  const [failed, setFailed] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(0);
  const [length, setLength] = useState(file.duration ?? 0);
  const audio = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    if (url) return;
    let live = true;
    void fileUrl(file).then((u) => live && (u ? setUrl(u) : setFailed(true)));
    return () => {
      live = false;
    };
  }, [file, url]);
  const toggle = () => {
    const a = audio.current;
    if (!a) return;
    if (a.paused) void a.play().catch(() => setPlaying(false));
    else a.pause();
  };
  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const a = audio.current;
    if (!a || !length) return;
    const box = e.currentTarget.getBoundingClientRect();
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
    const x = rtl ? box.right - e.clientX : e.clientX - box.left;
    a.currentTime = Math.max(0, Math.min(length, (x / box.width) * length));
    setPos(a.currentTime);
  };
  const share = length ? Math.min(1, pos / length) : 0;
  return (
    <div className="voice" onClick={(e) => e.stopPropagation()}>
      <button type="button" className="voice-play" onClick={toggle} disabled={!url} aria-label={playing ? t('chat.pause') : t('chat.play')} title={playing ? t('chat.pause') : t('chat.play')}>
        <Icon name={playing ? 'pause' : 'play'} />
      </button>
      <div className="voice-track" onClick={seek} role="slider" aria-label={t('chat.voice')} aria-valuemin={0} aria-valuemax={Math.round(length)} aria-valuenow={Math.round(pos)}>
        <span style={{ width: `${share * 100}%` }} />
      </div>
      <span className="voice-time num">{failed ? t('chat.fileGone') : clock(playing || pos ? pos : length)}</span>
      {url && (
        <audio
          ref={audio}
          src={url}
          preload="metadata"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => { setPlaying(false); setPos(0); }}
          onTimeUpdate={(e) => setPos(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => { const d = e.currentTarget.duration; if (!file.duration && Number.isFinite(d)) setLength(d); }}
        />
      )}
    </div>
  );
}
