// Clinic chat (Phase 7, docs/CLOUD-PLAN.md): 1:1 chats, group chats and the whole-clinic channel, with photos and
// files, edits, reactions, and "seen" read receipts. Everything here is checked against the conversation's members:
// a private chat is only ever sent to, or read by, the people in it.
import crypto from 'node:crypto';
import { inTx } from './db.mjs';

export const MAX_TEXT = 8000;
export const MAX_TITLE = 80;
export const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s) => typeof s === 'string' && UUID.test(s);
const fail = (status, message) => Object.assign(new Error(message), { status });

/** The clinic's users as the chat needs them (names for push text, who is active, Do not disturb). Lab accounts
 * (the lab extranet, schema v24) are not clinic staff: never in the chat. */
export async function clinicUsers(q, clinicId) {
  const r = await q.query(
    `SELECT id, data->>'name' AS name, COALESCE(data->>'locale', 'ar') AS locale, data->>'availability' AS availability,
            CASE WHEN data->>'role' = 'LAB' THEN 0 ELSE COALESCE((data->>'is_active')::int, 0) END AS active
       FROM rows WHERE clinic_id = $1 AND tbl = 'users' AND NOT deleted`,
    [clinicId],
  );
  return new Map(r.rows.map((u) => [u.id, u]));
}

export function messageOut(r) {
  const gone = !!r.deleted_at;
  return {
    id: r.id, conversation_id: r.conversation_id, seq: Number(r.seq), sender_id: r.sender_id, kind: r.kind,
    body: gone ? null : r.body, file: gone ? null : r.file, reactions: gone ? {} : r.reactions ?? {}, mentions: gone ? [] : r.mentions ?? [],
    created_at: r.created_at, edited_at: r.edited_at, deleted_at: r.deleted_at,
  };
}
const memberOut = (m) => ({ user_id: m.user_id, last_read_seq: Number(m.last_read_seq), last_read_at: m.last_read_at, joined_at: m.joined_at });

async function conversationOut(q, conv, userId) {
  const members = (await q.query('SELECT * FROM chat_members WHERE conversation_id = $1 AND left_at IS NULL ORDER BY joined_at', [conv.id])).rows;
  const last = (await q.query('SELECT * FROM chat_messages WHERE conversation_id = $1 ORDER BY seq DESC LIMIT 1', [conv.id])).rows[0];
  const me = members.find((m) => m.user_id === userId);
  const counts = me
    ? (await q.query(
      `SELECT COUNT(*) n, COUNT(*) FILTER (WHERE mentions ? $3 OR mentions ? '*') at FROM chat_messages
        WHERE conversation_id = $1 AND seq > $2 AND sender_id <> $3 AND deleted_at IS NULL`,
      [conv.id, me.last_read_seq, userId],
    )).rows[0]
    : { n: 0, at: 0 };
  const unread = Number(counts.n);
  const mentionUnread = Number(counts.at);
  return {
    id: conv.id, kind: conv.kind, title: conv.title, created_by: conv.created_by, created_at: conv.created_at, last_seq: Number(conv.last_seq),
    members: members.map(memberOut), last_message: last ? messageOut(last) : null, unread, mention_unread: mentionUnread,
  };
}

/** The conversation, if this person is in it (the whole-clinic channel: any active user). Throws 404 otherwise. */
export async function access(q, clinicId, userId, conversationId) {
  if (!isUuid(conversationId)) throw fail(404, 'no such chat');
  const conv = (await q.query('SELECT * FROM chat_conversations WHERE id = $1 AND clinic_id = $2', [conversationId, clinicId])).rows[0];
  if (!conv) throw fail(404, 'no such chat');
  if (conv.kind === 'clinic') {
    await joinClinicChannel(q, conv, userId);
    return conv;
  }
  const m = (await q.query('SELECT 1 FROM chat_members WHERE conversation_id = $1 AND user_id = $2 AND left_at IS NULL', [conv.id, userId])).rowCount;
  if (!m) throw fail(404, 'no such chat');
  return conv;
}

/** Everyone currently in a conversation (ids). */
export async function memberIds(q, conversationId) {
  return (await q.query('SELECT user_id FROM chat_members WHERE conversation_id = $1 AND left_at IS NULL', [conversationId])).rows.map((r) => r.user_id);
}

async function joinClinicChannel(q, conv, userId) {
  // A new member starts with the history already read (it is visible, but not 99+ unread on day one).
  await q.query(
    `INSERT INTO chat_members (conversation_id, user_id, last_read_seq) VALUES ($1, $2, $3)
     ON CONFLICT (conversation_id, user_id) DO UPDATE SET left_at = NULL WHERE chat_members.left_at IS NOT NULL`,
    [conv.id, userId, conv.last_seq],
  );
}

async function clinicChannel(q, clinicId) {
  await q.query(
    `INSERT INTO chat_conversations (id, clinic_id, kind) VALUES ($1, $2, 'clinic') ON CONFLICT (clinic_id) WHERE kind = 'clinic' DO NOTHING`,
    [crypto.randomUUID(), clinicId],
  );
  return (await q.query("SELECT * FROM chat_conversations WHERE clinic_id = $1 AND kind = 'clinic'", [clinicId])).rows[0];
}

/** Every chat this person is in, newest activity first, with members, last message and unread count. */
export async function listConversations(pool, clinicId, userId) {
  const channel = await clinicChannel(pool, clinicId);
  await joinClinicChannel(pool, channel, userId);
  const convs = (await pool.query(
    `SELECT c.* FROM chat_conversations c JOIN chat_members m ON m.conversation_id = c.id AND m.user_id = $2 AND m.left_at IS NULL
      WHERE c.clinic_id = $1 AND (c.kind <> 'direct' OR c.last_seq > 0 OR c.created_by = $2)
      ORDER BY c.last_seq DESC, c.created_at DESC`,
    [clinicId, userId],
  )).rows;
  const out = [];
  for (const c of convs) out.push(await conversationOut(pool, c, userId));
  return out;
}

export async function getConversation(q, clinicId, userId, conversationId) {
  return conversationOut(q, await access(q, clinicId, userId, conversationId), userId);
}

/** The one 1:1 chat between two people (made the first time either opens it). */
export async function ensureDirect(q, clinicId, userId, otherId) {
  const users = await clinicUsers(q, clinicId);
  if (!users.get(otherId)?.active) throw fail(404, 'no such person');
  const key = [userId, otherId].sort().join('|');
  const ins = await q.query(
    `INSERT INTO chat_conversations (id, clinic_id, kind, direct_key, created_by) VALUES ($1, $2, 'direct', $3, $4)
     ON CONFLICT (clinic_id, direct_key) WHERE direct_key IS NOT NULL DO NOTHING RETURNING id`,
    [crypto.randomUUID(), clinicId, key, userId],
  );
  const conv = (await q.query('SELECT * FROM chat_conversations WHERE clinic_id = $1 AND direct_key = $2', [clinicId, key])).rows[0];
  for (const u of new Set([userId, otherId])) {
    await q.query('INSERT INTO chat_members (conversation_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [conv.id, u]);
  }
  return { conv, created: ins.rowCount > 0 };
}

async function insertMessage(c, { clinicId, conversationId, id = crypto.randomUUID(), senderId, kind, body = null, file = null, mentions = [] }) {
  const r = await c.query(
    `INSERT INTO chat_messages (id, clinic_id, conversation_id, sender_id, kind, body, file, mentions) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (id) DO NOTHING RETURNING *`,
    [id, clinicId, conversationId, senderId, kind, body, file, JSON.stringify(mentions)],
  );
  if (!r.rowCount) return null;
  const m = r.rows[0];
  await c.query('UPDATE chat_conversations SET last_seq = GREATEST(last_seq, $2) WHERE id = $1', [conversationId, m.seq]);
  // Your own message counts as read by you.
  await c.query('UPDATE chat_members SET last_read_seq = GREATEST(last_read_seq, $3), last_read_at = now() WHERE conversation_id = $1 AND user_id = $2', [conversationId, senderId, m.seq]);
  return m;
}

/** A new group chat with a name; the creator is always in it. */
export async function createGroup(pool, clinicId, user, title, userIds) {
  const users = await clinicUsers(pool, clinicId);
  const ids = [...new Set([user.id, ...(Array.isArray(userIds) ? userIds.map(String) : [])])].filter((id) => users.get(id)?.active);
  if (ids.length < 2) throw fail(400, 'a group needs at least one other person');
  const name = typeof title === 'string' && title.trim() ? title.trim().slice(0, MAX_TITLE) : null;
  return inTx(pool, async (c) => {
    const id = crypto.randomUUID();
    await c.query("INSERT INTO chat_conversations (id, clinic_id, kind, title, created_by) VALUES ($1, $2, 'group', $3, $4)", [id, clinicId, name, user.id]);
    for (const u of ids) await c.query('INSERT INTO chat_members (conversation_id, user_id) VALUES ($1, $2)', [id, u]);
    const msg = await insertMessage(c, { clinicId, conversationId: id, senderId: user.id, kind: 'system', body: JSON.stringify({ event: 'created', title: name, users: ids.filter((u) => u !== user.id) }) });
    return { conversation: await conversationOut(c, (await c.query('SELECT * FROM chat_conversations WHERE id = $1', [id])).rows[0], user.id), message: messageOut(msg), members: ids };
  });
}

/**
 * Group changes: rename, add people, or leave. Each one leaves a line in the chat ("Sara added Mona").
 * Returns { conversation, messages, members (everyone who should hear about it) }.
 */
export async function updateGroup(pool, clinicId, user, conversationId, { title, add, leave }) {
  return inTx(pool, async (c) => {
    const conv = await access(c, clinicId, user.id, conversationId);
    if (conv.kind !== 'group') throw fail(400, 'only group chats can be changed');
    const before = await memberIds(c, conv.id);
    const messages = [];
    const say = async (body) => messages.push(messageOut(await insertMessage(c, { clinicId, conversationId: conv.id, senderId: user.id, kind: 'system', body: JSON.stringify(body) })));
    if (typeof title === 'string') {
      const name = title.trim().slice(0, MAX_TITLE) || null;
      if (name !== conv.title) {
        await c.query('UPDATE chat_conversations SET title = $2 WHERE id = $1', [conv.id, name]);
        await say({ event: 'renamed', title: name });
      }
    }
    if (Array.isArray(add) && add.length) {
      const users = await clinicUsers(c, clinicId);
      const fresh = [...new Set(add.map(String))].filter((u) => users.get(u)?.active && !before.includes(u));
      for (const u of fresh) {
        await c.query(
          `INSERT INTO chat_members (conversation_id, user_id, last_read_seq) VALUES ($1, $2, (SELECT last_seq FROM chat_conversations WHERE id = $1))
           ON CONFLICT (conversation_id, user_id) DO UPDATE SET left_at = NULL, joined_at = now()`,
          [conv.id, u],
        );
      }
      if (fresh.length) await say({ event: 'added', users: fresh });
    }
    if (leave) {
      await say({ event: 'left' });
      await c.query('UPDATE chat_members SET left_at = now() WHERE conversation_id = $1 AND user_id = $2', [conv.id, user.id]);
    }
    const after = await memberIds(c, conv.id);
    const fresh = (await c.query('SELECT * FROM chat_conversations WHERE id = $1', [conv.id])).rows[0];
    return { conversation: await conversationOut(c, fresh, user.id), messages, members: [...new Set([...before, ...after])], left: !!leave };
  });
}

export async function listMessages(pool, clinicId, userId, conversationId, { before, after, limit = 50 }) {
  const conv = await access(pool, clinicId, userId, conversationId);
  const n = Math.min(200, Math.max(1, Number(limit) || 50));
  if (after !== undefined && after !== null && after !== '') {
    const r = (await pool.query('SELECT * FROM chat_messages WHERE conversation_id = $1 AND seq > $2 ORDER BY seq LIMIT $3', [conv.id, Number(after) || 0, n + 1])).rows;
    return { messages: r.slice(0, n).map(messageOut), more: r.length > n };
  }
  const r = before
    ? (await pool.query('SELECT * FROM chat_messages WHERE conversation_id = $1 AND seq < $2 ORDER BY seq DESC LIMIT $3', [conv.id, Number(before) || 0, n + 1])).rows
    : (await pool.query('SELECT * FROM chat_messages WHERE conversation_id = $1 ORDER BY seq DESC LIMIT $2', [conv.id, n + 1])).rows;
  return { messages: r.slice(0, n).reverse().map(messageOut), more: r.length > n };
}

/**
 * Send a message. The id comes from the sending device, so sending again after a lost reply never makes a
 * second copy. A file must have been uploaded to this conversation first (PUT /api/chat/files/:id).
 */
/** @-mentions: only people in the chat (never yourself); '*' = everyone, in groups and the clinic channel. */
async function cleanMentions(c, conv, senderId, mentions) {
  if (!Array.isArray(mentions) || !mentions.length) return [];
  const members = new Set(await memberIds(c, conv.id));
  const out = new Set();
  for (const m of mentions.slice(0, 50)) {
    if (m === '*' && conv.kind !== 'direct') out.add('*');
    else if (typeof m === 'string' && m !== senderId && members.has(m)) out.add(m);
  }
  return [...out];
}

export async function postMessage(pool, clinicId, user, conversationId, { id, body, file, mentions }) {
  if (!isUuid(id)) throw fail(400, 'message id must be a uuid');
  const text = typeof body === 'string' ? body.replace(/\s+$/, '').slice(0, MAX_TEXT) : '';
  return inTx(pool, async (c) => {
    const conv = await access(c, clinicId, user.id, conversationId);
    let meta = null;
    if (file && typeof file === 'object') {
      if (!isUuid(file.id)) throw fail(400, 'bad file');
      const f = (await c.query('SELECT * FROM chat_files WHERE id = $1 AND conversation_id = $2 AND uploaded_by = $3', [file.id, conv.id, user.id])).rows[0];
      if (!f) throw fail(409, 'upload the file first');
      const dim = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.min(100_000, Math.round(Number(v))) : undefined);
      // A voice message (28 Nov 2026) carries its length: recorded audio often has no readable duration of its own.
      const secs = Number(file.duration);
      const duration = /^audio\//.test(f.mime ?? '') && Number.isFinite(secs) && secs > 0 ? Math.min(3600, Math.round(secs * 10) / 10) : undefined;
      meta = { id: f.id, name: f.name, mime: f.mime, size: f.size, width: dim(file.width), height: dim(file.height), duration };
    }
    if (!text.trim() && !meta) throw fail(400, 'empty message');
    const tagged = text.trim() ? await cleanMentions(c, conv, user.id, mentions) : [];
    const m = await insertMessage(c, { clinicId, conversationId: conv.id, id, senderId: user.id, kind: meta ? 'file' : 'text', body: text.trim() ? text : null, file: meta, mentions: tagged });
    if (!m) {
      // Sent before (the reply was lost): hand back the stored copy.
      const old = (await c.query('SELECT * FROM chat_messages WHERE id = $1', [id])).rows[0];
      if (!old || old.conversation_id !== conv.id || old.sender_id !== user.id) throw fail(409, 'message id already used');
      return { message: messageOut(old), members: await memberIds(c, conv.id), conversation: conv, duplicate: true };
    }
    return { message: messageOut(m), members: await memberIds(c, conv.id), conversation: conv, duplicate: false };
  });
}

/** Edit or delete your own message, or toggle a reaction on anyone's. */
export async function changeMessage(pool, clinicId, user, messageId, { body, remove, react, mentions }) {
  if (!isUuid(messageId)) throw fail(404, 'no such message');
  return inTx(pool, async (c) => {
    const m = (await c.query('SELECT * FROM chat_messages WHERE id = $1 AND clinic_id = $2 FOR UPDATE', [messageId, clinicId])).rows[0];
    if (!m) throw fail(404, 'no such message');
    await access(c, clinicId, user.id, m.conversation_id);
    if (m.deleted_at) throw fail(409, 'the message was deleted');
    let r;
    if (react !== undefined) {
      if (!REACTIONS.includes(react) || m.kind === 'system') throw fail(400, 'unknown reaction');
      const reactions = { ...(m.reactions ?? {}) };
      const who = new Set(reactions[react] ?? []);
      if (who.has(user.id)) who.delete(user.id);
      else who.add(user.id);
      if (who.size) reactions[react] = [...who];
      else delete reactions[react];
      r = (await c.query('UPDATE chat_messages SET reactions = $2 WHERE id = $1 RETURNING *', [m.id, reactions])).rows[0];
    } else {
      if (m.sender_id !== user.id || (m.kind !== 'text' && m.kind !== 'file')) throw fail(403, 'only your own messages');
      if (remove) {
        r = (await c.query('UPDATE chat_messages SET deleted_at = now(), body = NULL, file = NULL, reactions = \'{}\', mentions = \'[]\' WHERE id = $1 RETURNING *', [m.id])).rows[0];
      } else {
        const text = typeof body === 'string' ? body.replace(/\s+$/, '').slice(0, MAX_TEXT) : '';
        if (!text.trim() && !m.file) throw fail(400, 'empty message');
        if ((text.trim() ? text : null) === m.body) return { message: messageOut(m), members: await memberIds(c, m.conversation_id), unchanged: true };
        const conv = (await c.query('SELECT * FROM chat_conversations WHERE id = $1', [m.conversation_id])).rows[0];
        const tagged = text.trim() ? await cleanMentions(c, conv, user.id, mentions) : [];
        r = (await c.query('UPDATE chat_messages SET body = $2, edited_at = now(), mentions = $3 WHERE id = $1 RETURNING *', [m.id, text.trim() ? text : null, JSON.stringify(tagged)])).rows[0];
      }
    }
    return { message: messageOut(r), members: await memberIds(c, m.conversation_id) };
  });
}

/** "Seen": this person has read the conversation up to seq. Returns the new read mark, or null if nothing moved. */
export async function markRead(pool, clinicId, userId, conversationId, seq) {
  const conv = await access(pool, clinicId, userId, conversationId);
  const upTo = Math.min(Number(seq) || 0, Number(conv.last_seq));
  const r = await pool.query(
    'UPDATE chat_members SET last_read_seq = $3, last_read_at = now() WHERE conversation_id = $1 AND user_id = $2 AND last_read_seq < $3 RETURNING last_read_seq, last_read_at',
    [conv.id, userId, upTo],
  );
  if (!r.rowCount) return null;
  return { seq: Number(r.rows[0].last_read_seq), at: r.rows[0].last_read_at, members: await memberIds(pool, conv.id) };
}

// ---------------------------------------------------------------- files
export async function registerFile(pool, clinicId, user, { id, conversationId, name, mime, size }) {
  if (!isUuid(id)) throw fail(400, 'file id must be a uuid');
  const conv = await access(pool, clinicId, user.id, conversationId);
  const existing = (await pool.query('SELECT * FROM chat_files WHERE id = $1', [id])).rows[0];
  if (existing && (existing.uploaded_by !== user.id || existing.conversation_id !== conv.id)) throw fail(409, 'file id already used');
  const safeName = String(name || 'file').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 180) || 'file';
  const safeMime = typeof mime === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(mime) ? mime.slice(0, 100) : 'application/octet-stream';
  await pool.query(
    `INSERT INTO chat_files (id, clinic_id, conversation_id, uploaded_by, name, mime, size) VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, mime = EXCLUDED.mime, size = EXCLUDED.size`,
    [id, clinicId, conv.id, user.id, safeName, safeMime, size],
  );
}

/** May this person open this chat file? (member of its chat, and the message with it isn't deleted). */
export async function fileAccess(pool, clinicId, userId, id) {
  if (!isUuid(id)) return null;
  const f = (await pool.query('SELECT * FROM chat_files WHERE id = $1 AND clinic_id = $2', [id, clinicId])).rows[0];
  if (!f) return null;
  try {
    await access(pool, clinicId, userId, f.conversation_id);
  } catch {
    return null;
  }
  if (f.uploaded_by !== userId) {
    const shown = (await pool.query("SELECT 1 FROM chat_messages WHERE conversation_id = $1 AND file->>'id' = $2 AND deleted_at IS NULL", [f.conversation_id, id])).rowCount;
    if (!shown) return null;
  }
  return f;
}

// ---------------------------------------------------------------- calls
/**
 * A call leaves a line in the two people's 1:1 chat: missed, declined, or the length of the call.
 * status: 'missed' | 'declined' | 'completed'.
 */
export async function recordCall(pool, clinicId, callerId, calleeId, status, seconds = 0) {
  return inTx(pool, async (c) => {
    const { conv, created } = await ensureDirect(c, clinicId, callerId, calleeId);
    const m = await insertMessage(c, { clinicId, conversationId: conv.id, senderId: callerId, kind: 'call', body: JSON.stringify({ status, seconds: Math.max(0, Math.round(seconds)) }) });
    // The callee took part in an answered or declined call; only a missed call stays unread for them.
    if (status !== 'missed') await c.query('UPDATE chat_members SET last_read_seq = GREATEST(last_read_seq, $3), last_read_at = now() WHERE conversation_id = $1 AND user_id = $2', [conv.id, calleeId, m.seq]);
    const fresh = (await c.query('SELECT * FROM chat_conversations WHERE id = $1', [conv.id])).rows[0];
    return { message: messageOut(m), conversation: await conversationOut(c, fresh, callerId), members: await memberIds(c, conv.id), created };
  });
}
