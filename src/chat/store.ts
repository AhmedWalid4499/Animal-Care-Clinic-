// Chat on the device (Phase 7, docs/CLOUD-PLAN.md). The chat lives on the clinic server, not in this device's clinic
// records: chats are loaded at sign-in, and every new message, edit, "seen", typing and presence change arrives
// over the live connection the sync engine already keeps open. A message shows at once with "Sending…", goes out in
// the background, and is sent again by itself when the connection comes back.
import { useSyncExternalStore } from 'react';
import { ApiError, apiBytes, apiCall, clockOffsetMs, currentUserId, isOnlineLinked, onLive, sendLive } from '../sync/engine';

export const MAX_CHAT_FILE = 25 * 1024 * 1024; // same as the server (server/files.mjs MAX_FILE)
export const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;

/** duration: seconds, for a voice message (recorded audio often reports no length of its own). */
export interface ChatFile { id: string; name: string; mime: string | null; size: number; width?: number; height?: number; duration?: number }
export type MessageKind = 'text' | 'file' | 'call' | 'system';
export interface ChatMessage {
  id: string; conversation_id: string; seq: number; sender_id: string; kind: MessageKind; body: string | null; file: ChatFile | null;
  reactions: Record<string, string[]>; created_at: string; edited_at: string | null; deleted_at: string | null;
  /** @-mentions: user ids, or '*' for everyone in the chat. */
  mentions?: string[];
  /** Only on this device, while the server hasn't got it yet. */
  status?: 'sending' | 'failed';
}
export interface ChatMember { user_id: string; last_read_seq: number; last_read_at: string | null; joined_at: string }
export type ConversationKind = 'direct' | 'group' | 'clinic';
export interface Conversation {
  id: string; kind: ConversationKind; title: string | null; created_by: string | null; created_at: string; last_seq: number;
  members: ChatMember[]; last_message: ChatMessage | null; unread: number;
  /** Unread messages that @-mention me (or everyone): the "@" on the chat in the list. */
  mention_unread?: number;
}
export interface Presence { state: 'online' | 'away' | 'offline'; in_call: boolean; last_seen: string | null }
export interface Thread { list: ChatMessage[]; more: boolean; loading: boolean; loaded: boolean }

const S = {
  ready: false,
  error: null as string | null,
  conversations: new Map<string, Conversation>(),
  threads: new Map<string, Thread>(),
  typing: new Map<string, Map<string, number>>(), // conversation → user → until (ms)
  presence: new Map<string, Presence>(),
};
const EMPTY_THREAD: Thread = { list: [], more: false, loading: false, loaded: false };

// ---------------------------------------------------------------- React binding
const activity = (c: Conversation) => c.last_message?.created_at ?? c.created_at;
function build() {
  const conversations = [...S.conversations.values()].sort((a, b) => (activity(a) < activity(b) ? 1 : activity(a) > activity(b) ? -1 : 0));
  const now = Date.now();
  const typing = new Map<string, string[]>();
  for (const [c, m] of S.typing) {
    const who = [...m].filter(([, until]) => until > now).map(([u]) => u);
    if (who.length) typing.set(c, who);
  }
  return {
    ready: S.ready, error: S.error, conversations, byId: new Map(S.conversations), threads: new Map(S.threads),
    presence: new Map(S.presence), typing, unread: conversations.reduce((n, c) => n + (c.unread || 0), 0),
  };
}
export type ChatSnapshot = ReturnType<typeof build>;
let snap = build();
const listeners = new Set<() => void>();
function emit() {
  snap = build();
  listeners.forEach((l) => l());
}
export function useChat(): ChatSnapshot {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => snap,
  );
}
export const chatSnapshot = () => snap;
export const threadOf = (s: ChatSnapshot, id: string) => s.threads.get(id) ?? EMPTY_THREAD;

// New messages from others, as they arrive (the announcer shows a toast / system notification and plays a sound).
const arrivals = new Set<(m: ChatMessage, c: Conversation) => void>();
export function onChatArrival(h: (m: ChatMessage, c: Conversation) => void) {
  arrivals.add(h);
  return () => {
    arrivals.delete(h);
  };
}

// ---------------------------------------------------------------- helpers
const me = () => currentUserId();
const order = (a: ChatMessage, b: ChatMessage) => (a.status ? 1 : 0) - (b.status ? 1 : 0) || a.seq - b.seq || (a.created_at < b.created_at ? -1 : 1);
function setThread(id: string, patch: Partial<Thread>) {
  S.threads.set(id, { ...(S.threads.get(id) ?? EMPTY_THREAD), ...patch });
}
function merge(id: string, msgs: ChatMessage[]) {
  const t = S.threads.get(id) ?? EMPTY_THREAD;
  const byId = new Map(t.list.map((m) => [m.id, m]));
  for (const m of msgs) byId.set(m.id, m);
  setThread(id, { list: [...byId.values()].sort(order) });
}
/** The person on the other end of a 1:1 chat (yourself, for notes to self). */
export function otherMember(c: Conversation, myId = me()): string | null {
  if (c.kind !== 'direct') return null;
  return c.members.find((m) => m.user_id !== myId)?.user_id ?? myId;
}
/** Does this message @-mention me (by name, or everyone)? */
export const mentionsMe = (m: ChatMessage, myId = me()) => !!m.mentions?.length && !!myId && m.sender_id !== myId && (m.mentions.includes(myId) || m.mentions.includes('*'));
const callStatus = (m: ChatMessage) => {
  try {
    return (JSON.parse(m.body ?? '{}') as { status?: string }).status ?? null;
  } catch {
    return null;
  }
};

// ---------------------------------------------------------------- loading
let loading: Promise<void> | null = null;
let loadAgain = false;
/** All my chats with their last message and unread count, and who is online. */
export function loadChat(): Promise<void> {
  if (!isOnlineLinked()) return Promise.resolve();
  // Asked again while a load is on its way: its answer may be older than what was asked for, so load once more after.
  if (loading) {
    loadAgain = true;
    return loading;
  }
  loading = (async () => {
    try {
      const r = await apiCall<{ conversations: Conversation[]; presence: Record<string, Presence> }>('/api/chat/conversations');
      const next = new Map<string, Conversation>();
      for (const c of r.conversations) {
        // A message still on its way from this device stays the preview.
        const pending = (S.threads.get(c.id)?.list ?? []).filter((m) => m.status).pop();
        next.set(c.id, pending ? { ...c, last_message: pending } : c);
      }
      for (const id of S.threads.keys()) if (!next.has(id)) S.threads.delete(id);
      S.conversations = next;
      S.presence = new Map(Object.entries(r.presence));
      S.ready = true;
      S.error = null;
      emit();
      for (const [id, t] of S.threads) if (t.loaded) void catchUp(id);
      void resendPending();
    } catch (e) {
      S.error = (e as Error).message;
      emit();
    } finally {
      loading = null;
      if (loadAgain) {
        loadAgain = false;
        void loadChat();
      }
    }
  })();
  return loading;
}

/** The latest page of a chat (once), for when it is opened. */
export async function loadThread(id: string) {
  const t = S.threads.get(id);
  if (t?.loaded || t?.loading) return;
  setThread(id, { loading: true });
  emit();
  try {
    const r = await apiCall<{ messages: ChatMessage[]; more: boolean }>(`/api/chat/conversations/${id}/messages?limit=50`);
    merge(id, r.messages);
    setThread(id, { more: r.more, loaded: true, loading: false });
  } catch {
    setThread(id, { loading: false });
  }
  emit();
}
/** Earlier messages (scrolling up). */
export async function loadOlder(id: string) {
  const t = S.threads.get(id);
  if (!t || t.loading || !t.more) return;
  const oldest = t.list.find((m) => !m.status)?.seq;
  if (!oldest) return;
  setThread(id, { loading: true });
  emit();
  try {
    const r = await apiCall<{ messages: ChatMessage[]; more: boolean }>(`/api/chat/conversations/${id}/messages?before=${oldest}&limit=50`);
    merge(id, r.messages);
    setThread(id, { more: r.more, loading: false });
  } catch {
    setThread(id, { loading: false });
  }
  emit();
}
/** After a reconnect: whatever arrived in an open chat while this device was offline. */
async function catchUp(id: string) {
  for (let i = 0; i < 20; i++) {
    const t = S.threads.get(id);
    const last = Math.max(0, ...(t?.list ?? []).filter((m) => !m.status).map((m) => m.seq));
    try {
      const r = await apiCall<{ messages: ChatMessage[]; more: boolean }>(`/api/chat/conversations/${id}/messages?after=${last}&limit=200`);
      merge(id, r.messages);
      emit();
      if (!r.more) return;
    } catch {
      return;
    }
  }
}

// ---------------------------------------------------------------- live messages
/** A message from the server (new, or an edit / delete / reaction of one already here). */
function receive(m: ChatMessage) {
  // Their message ends their "is typing…" (also in a chat this device hears about for the first time).
  S.typing.get(m.conversation_id)?.delete(m.sender_id);
  const c = S.conversations.get(m.conversation_id);
  if (!c) {
    void fetchConversation(m.conversation_id, m); // a chat this device didn't know about yet (someone started it, or added me)
    return;
  }
  const mine = m.sender_id === me();
  const isNew = m.seq > c.last_seq;
  if (S.threads.has(c.id)) merge(c.id, [m]);
  const next: Conversation = { ...c };
  if (isNew) {
    next.last_seq = m.seq;
    next.last_message = m;
    // Answered or declined calls were read by both people; a missed call stays unread for the one who missed it.
    const readAlready = m.kind === 'call' && callStatus(m) !== 'missed';
    if (mine || readAlready) next.members = c.members.map((x) => (x.user_id === me() ? { ...x, last_read_seq: m.seq } : x));
    else {
      next.unread = (c.unread || 0) + 1;
      if (mentionsMe(m)) next.mention_unread = (c.mention_unread || 0) + 1;
    }
  } else if (c.last_message?.id === m.id || (c.last_message?.status && mine)) {
    next.last_message = m;
  }
  S.conversations.set(c.id, next);
  emit();
  if (isNew && !mine) {
    if (viewing === c.id && pageVisible()) void markRead(c.id);
    else arrivals.forEach((h) => h(m, next));
  }
}

/** One chat from the server, with my unread count (the first message of a new chat, or being added to a group). */
const fetching = new Map<string, Promise<void>>();
function fetchConversation(id: string, first?: ChatMessage): Promise<void> {
  let p = fetching.get(id);
  if (!p) {
    p = (async () => {
      try {
        const r = await apiCall<{ conversation: Conversation }>(`/api/chat/conversations/${id}`);
        const old = S.conversations.get(id);
        S.conversations.set(id, old ? { ...old, ...r.conversation, unread: Math.max(old.unread, r.conversation.unread) } : r.conversation);
        if (first && S.threads.has(id)) merge(id, [first]);
        emit();
        if (first && first.sender_id !== me()) {
          const c = S.conversations.get(id)!;
          if (viewing === id && pageVisible()) void markRead(id);
          else arrivals.forEach((h) => h(first, c));
        }
      } catch {
        void loadChat();
      } finally {
        fetching.delete(id);
      }
    })();
    fetching.set(id, p);
  }
  return p;
}

function upsertConversation(c: Conversation, left?: string) {
  if (left && left === me()) {
    S.conversations.delete(c.id);
    S.threads.delete(c.id);
    emit();
    return;
  }
  const old = S.conversations.get(c.id);
  if (old) {
    const newer = c.last_seq >= old.last_seq;
    S.conversations.set(c.id, { ...old, title: c.title, members: c.members, ...(newer ? { last_seq: c.last_seq, last_message: c.last_message ?? old.last_message } : {}) });
  } else {
    // The server worked out "unread" for the person who made the change; for me it's whether its last line is new.
    const mine = c.members.find((x) => x.user_id === me());
    const lm = c.last_message;
    const unread = lm && lm.sender_id !== me() && lm.seq > (mine?.last_read_seq ?? 0) ? 1 : 0;
    S.conversations.set(c.id, { ...c, unread });
  }
  emit();
}

const typingTimers = new Map<string, ReturnType<typeof setTimeout>>();
onLive((m) => {
  switch (m.type) {
    case 'connected':
      idleSent = null;
      checkIdle();
      void loadChat();
      break;
    case 'signedOut':
    case 'revoked':
      resetChat();
      break;
    case 'chat:message':
      receive(m.message as ChatMessage);
      break;
    case 'chat:conversation':
      upsertConversation(m.conversation as Conversation, m.left as string | undefined);
      break;
    case 'chat:read': {
      const c = S.conversations.get(String(m.conversationId));
      if (!c) break;
      const seq = Number(m.seq);
      const members = c.members.map((x) => (x.user_id === m.userId && x.last_read_seq < seq ? { ...x, last_read_seq: seq, last_read_at: String(m.at) } : x));
      // Read on another of my devices: no longer unread here either.
      const caughtUp = m.userId === me() && seq >= c.last_seq;
      S.conversations.set(c.id, { ...c, members, unread: caughtUp ? 0 : c.unread, mention_unread: caughtUp ? 0 : c.mention_unread });
      emit();
      break;
    }
    case 'chat:typing': {
      const cid = String(m.conversationId);
      const who = S.typing.get(cid) ?? new Map<string, number>();
      who.set(String(m.userId), Date.now() + 5000);
      S.typing.set(cid, who);
      emit();
      clearTimeout(typingTimers.get(cid));
      typingTimers.set(cid, setTimeout(emit, 5100));
      break;
    }
    case 'presence':
      S.presence.set(String(m.userId), { state: m.state as Presence['state'], in_call: !!m.in_call, last_seen: (m.last_seen as string) ?? null });
      emit();
      break;
    default:
  }
});

function resetChat() {
  S.ready = false;
  S.error = null;
  S.conversations = new Map();
  S.threads = new Map();
  S.typing = new Map();
  S.presence = new Map();
  for (const url of fileUrls.values()) URL.revokeObjectURL(url);
  fileUrls.clear();
  fileLoads.clear();
  pendingFiles.clear();
  emit();
}

// ---------------------------------------------------------------- reading
let viewing: string | null = null;
const pageVisible = () => typeof document === 'undefined' || document.visibilityState === 'visible';
/** The chat on screen right now (its new messages are read as they arrive). */
export function setViewing(id: string | null) {
  viewing = id;
  if (id && pageVisible()) void markRead(id);
}
/** I have read this chat up to its latest message ("Seen" for the others). */
export async function markRead(id: string) {
  const c = S.conversations.get(id);
  const my = c?.members.find((x) => x.user_id === me());
  if (!c || !my) return;
  if (my.last_read_seq >= c.last_seq) {
    if (c.unread || c.mention_unread) {
      S.conversations.set(id, { ...c, unread: 0, mention_unread: 0 });
      emit();
    }
    return;
  }
  const seq = c.last_seq;
  S.conversations.set(id, { ...c, unread: 0, mention_unread: 0, members: c.members.map((x) => (x.user_id === me() ? { ...x, last_read_seq: seq, last_read_at: new Date().toISOString() } : x)) });
  emit();
  await apiCall(`/api/chat/conversations/${id}/read`, { method: 'POST', body: JSON.stringify({ seq }) }).catch(() => {});
}
/** The others in the chat who have seen this message. */
export function seenBy(c: Conversation, m: ChatMessage, myId = me()): ChatMember[] {
  if (m.status) return [];
  return c.members.filter((x) => x.user_id !== myId && x.last_read_seq >= m.seq);
}

// ---------------------------------------------------------------- sending
const pendingFiles = new Map<string, { bytes: Uint8Array; uploaded: boolean }>(); // message id → bytes until sent
function draft(conversationId: string, p: { kind: MessageKind; body?: string | null; file?: ChatFile | null; mentions?: string[] }): ChatMessage {
  return {
    id: crypto.randomUUID(), conversation_id: conversationId, seq: 0, sender_id: me() ?? '', kind: p.kind, body: p.body ?? null, file: p.file ?? null,
    reactions: {}, mentions: p.mentions ?? [], created_at: new Date(Date.now() + clockOffsetMs()).toISOString(), edited_at: null, deleted_at: null, status: 'sending',
  };
}
function addPending(m: ChatMessage) {
  merge(m.conversation_id, [m]);
  const c = S.conversations.get(m.conversation_id);
  if (c) S.conversations.set(c.id, { ...c, last_message: m });
  emit();
}
function setStatus(m: ChatMessage, status: ChatMessage['status']) {
  const t = S.threads.get(m.conversation_id);
  const cur = t?.list.find((x) => x.id === m.id);
  if (!cur?.status) return; // already confirmed
  merge(m.conversation_id, [{ ...cur, status }]);
  emit();
}

const inFlight = new Set<string>();
async function deliver(m: ChatMessage) {
  if (inFlight.has(m.id)) return;
  inFlight.add(m.id);
  setStatus(m, 'sending');
  try {
    const f = pendingFiles.get(m.id);
    if (m.file && f && !f.uploaded) {
      const q = `conversation=${encodeURIComponent(m.conversation_id)}&name=${encodeURIComponent(m.file.name)}`;
      await apiBytes(`/api/chat/files/${m.file.id}?${q}`, { method: 'PUT', body: f.bytes as BodyInit, headers: { 'Content-Type': m.file.mime || 'application/octet-stream' } });
      f.uploaded = true;
    }
    const r = await apiCall<{ message: ChatMessage }>(`/api/chat/conversations/${m.conversation_id}/messages`, {
      method: 'POST',
      body: JSON.stringify({ id: m.id, body: m.body, mentions: m.mentions ?? [], file: m.file ? { id: m.file.id, width: m.file.width, height: m.file.height, duration: m.file.duration } : null }),
    });
    pendingFiles.delete(m.id);
    receive(r.message);
  } catch (e) {
    setStatus(m, 'failed');
    if (e instanceof ApiError && e.status === 404) S.error = e.message;
  } finally {
    inFlight.delete(m.id);
  }
}
/** Messages that didn't go out (no connection): send them again, oldest first. */
async function resendPending() {
  for (const t of S.threads.values()) for (const m of t.list) if (m.status) await deliver(m);
}
export function retry(m: ChatMessage) {
  void deliver(m);
}

export function sendText(conversationId: string, text: string, mentions: string[] = []) {
  const body = text.replace(/\s+$/, '');
  if (!body.trim()) return;
  const m = draft(conversationId, { kind: 'text', body, mentions });
  addPending(m);
  void deliver(m);
}

async function imageSize(blob: Blob): Promise<{ width?: number; height?: number }> {
  try {
    const bmp = await createImageBitmap(blob);
    const r = { width: bmp.width, height: bmp.height };
    bmp.close();
    return r;
  } catch {
    return {};
  }
}
/** A photo or file: shown at once (photos from this device's copy), uploaded, then sent. */
export async function sendFile(conversationId: string, file: { name: string; bytes: Uint8Array; mime: string; duration?: number }, caption = ''): Promise<'ok' | 'too-big'> {
  if (file.bytes.length > MAX_CHAT_FILE) return 'too-big';
  const id = crypto.randomUUID();
  const mime = file.mime || 'application/octet-stream';
  const blob = new Blob([file.bytes as BlobPart], { type: mime });
  const dims = mime.startsWith('image/') ? await imageSize(blob) : {};
  fileUrls.set(id, URL.createObjectURL(blob));
  const m = draft(conversationId, { kind: 'file', body: caption.trim() ? caption : null, file: { id, name: file.name, mime, size: file.bytes.length, ...dims, ...(file.duration ? { duration: file.duration } : {}) } });
  pendingFiles.set(m.id, { bytes: file.bytes, uploaded: false });
  addPending(m);
  void deliver(m);
  return 'ok';
}

// Typing: at most every 2.5 s per chat; the others show "… is typing" for 5 s.
const lastTyping = new Map<string, number>();
export function typing(conversationId: string) {
  const t = lastTyping.get(conversationId) ?? 0;
  if (Date.now() - t < 2500) return;
  lastTyping.set(conversationId, Date.now());
  sendLive({ type: 'typing', conversationId });
}

// ---------------------------------------------------------------- edit, delete, react
export async function editMessage(m: ChatMessage, body: string, mentions: string[] = m.mentions ?? []) {
  const r = await apiCall<{ message: ChatMessage }>(`/api/chat/messages/${m.id}`, { method: 'POST', body: JSON.stringify({ body, mentions }) });
  receive(r.message);
}
export async function deleteMessage(m: ChatMessage) {
  const r = await apiCall<{ message: ChatMessage }>(`/api/chat/messages/${m.id}`, { method: 'POST', body: JSON.stringify({ delete: true }) });
  receive(r.message);
}
export async function react(m: ChatMessage, emoji: string) {
  const myId = me() ?? '';
  const who = new Set(m.reactions[emoji] ?? []);
  if (who.has(myId)) who.delete(myId);
  else who.add(myId);
  const reactions = { ...m.reactions, [emoji]: [...who] };
  if (!who.size) delete reactions[emoji];
  receive({ ...m, reactions }); // at once; the server's answer follows
  const r = await apiCall<{ message: ChatMessage }>(`/api/chat/messages/${m.id}`, { method: 'POST', body: JSON.stringify({ react: emoji }) }).catch(() => null);
  receive(r?.message ?? m);
}

// ---------------------------------------------------------------- starting chats, groups
/** The 1:1 chat with this person (made on the server the first time). Returns its id. */
export async function openDirect(userId: string): Promise<string> {
  const myId = me();
  for (const c of S.conversations.values()) {
    if (c.kind !== 'direct') continue;
    const ids = new Set(c.members.map((x) => x.user_id));
    if (userId === myId ? ids.size === 1 && ids.has(userId) : ids.has(userId) && ids.has(myId ?? '')) return c.id;
  }
  const r = await apiCall<{ conversation: Conversation }>('/api/chat/conversations', { method: 'POST', body: JSON.stringify({ kind: 'direct', user_id: userId }) });
  if (!S.conversations.has(r.conversation.id)) upsertConversation(r.conversation);
  return r.conversation.id;
}
export async function createGroup(title: string, userIds: string[]): Promise<string> {
  const r = await apiCall<{ conversation: Conversation }>('/api/chat/conversations', { method: 'POST', body: JSON.stringify({ kind: 'group', title, user_ids: userIds }) });
  if (!S.conversations.has(r.conversation.id)) upsertConversation({ ...r.conversation, unread: 0 });
  return r.conversation.id;
}
export async function changeGroup(id: string, change: { title?: string; add?: string[]; leave?: boolean }) {
  const r = await apiCall<{ conversation: Conversation }>(`/api/chat/conversations/${id}`, { method: 'POST', body: JSON.stringify(change) });
  if (change.leave) upsertConversation(r.conversation, me() ?? undefined);
  else upsertConversation(r.conversation);
}

// ---------------------------------------------------------------- files
const fileUrls = new Map<string, string>(); // file id → object URL (this device's copy)
const fileLoads = new Map<string, Promise<string | null>>();
export const cachedFileUrl = (id: string) => fileUrls.get(id) ?? null;
/** A chat file as something an <img> or a download can use; fetched once per sign-in. */
export function fileUrl(f: ChatFile): Promise<string | null> {
  const hit = fileUrls.get(f.id);
  if (hit) return Promise.resolve(hit);
  let p = fileLoads.get(f.id);
  if (!p) {
    p = (async () => {
      try {
        const r = await apiBytes(`/api/chat/files/${f.id}`);
        const url = URL.createObjectURL(new Blob([await r.arrayBuffer()], { type: f.mime ?? 'application/octet-stream' }));
        fileUrls.set(f.id, url);
        return url;
      } catch {
        return null;
      } finally {
        fileLoads.delete(f.id);
      }
    })();
    fileLoads.set(f.id, p);
  }
  return p;
}
export async function fileBytes(f: ChatFile): Promise<Uint8Array | null> {
  const url = await fileUrl(f);
  if (!url) return null;
  return new Uint8Array(await (await fetch(url)).arrayBuffer());
}

// ---------------------------------------------------------------- idle → "Away"
// The server shows someone as Away when every app of theirs is idle: hidden (in the tray, minimised, another tab)
// or untouched for 5 minutes.
let lastInput = Date.now();
let idleSent: boolean | null = null;
const IDLE_MS = 5 * 60_000;
function checkIdle() {
  if (typeof document === 'undefined') return;
  const idle = document.visibilityState === 'hidden' || Date.now() - lastInput > IDLE_MS;
  if (idle !== idleSent && sendLive({ type: 'idle', idle })) idleSent = idle;
}
if (typeof window !== 'undefined') {
  const touch = () => {
    lastInput = Date.now();
    if (idleSent) checkIdle();
  };
  for (const ev of ['mousemove', 'mousedown', 'keydown', 'touchstart', 'wheel']) window.addEventListener(ev, touch, { passive: true });
  document.addEventListener('visibilitychange', () => {
    checkIdle();
    if (viewing && pageVisible()) void markRead(viewing);
  });
  setInterval(checkIdle, 30_000);
}
