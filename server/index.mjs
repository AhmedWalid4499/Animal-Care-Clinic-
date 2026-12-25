// Animal Care Clinic sync server (docs/CLOUD-PLAN.md). Runs on Railway (railway.json) or locally:
//   DATABASE_URL=postgres://… ADMIN_EMAIL=… ADMIN_PASSWORD=… node server/index.mjs
// Serves the web app from dist-cloud/, the sync API under /api, and live change pings on /api/live.
import { CLINIC_ADDRESS, OLD_ADDRESS as OLD_PLACEHOLDER, redirectToSite } from './clinic.mjs';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { WebSocketServer } from 'ws';
import { createPool, migrate } from './db.mjs';
import { applyChanges, assignOwnerCodes, bootstrapRows, pullSince } from './sync.mjs';
import { callPushText, chatPushText, ownerCallPushText, pushTo, sendPush, setupPush } from './notify.mjs';
import { backupStatus, dump, restore, runBackup, scheduleBackups } from './backup.mjs';
import { MAX_FILE, fileBytes, readBody, saveFile, storageInfo, validFileId } from './files.mjs';
import { findOwner, handleOwnerPage, ownerPagesChanged } from './portal.mjs';
import { ownerCallsOpenNow, publicBookingApi } from './booking.mjs';
import { handleTag } from './tags.mjs';
import { handleClinicPage } from './clinic-page.mjs';
import { handleLab } from './lab.mjs';
import { runReminders, scheduleWhatsApp, sendTest, waStatus } from './whatsapp.mjs';
import * as chat from './chat.mjs';
import { createCalls } from './calls.mjs';
import { MAX_VIDEO, hasVideo, pruneVideos, saveVideo, sendBuiltinVideo, sendVideo, videoSizes } from './videos.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8080);
const STATIC_DIR = path.resolve(process.env.STATIC_DIR || path.join(here, '..', 'dist-cloud'));
const MAX_BODY = 30 * 1024 * 1024;

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set. On Railway: Variables → DATABASE_URL=${{Postgres.DATABASE_URL}}');
  process.exit(1);
}
const pool = createPool(process.env.DATABASE_URL);

// ---------------------------------------------------------------- startup
let vapidPublic = null;
let epoch = null; // changes when the database is restored from a backup (devices then resend what is newer)
async function bootstrapServer() {
  await migrate(pool);
  // Disaster recovery: an empty database and RESTORE_FROM=latest (or a date) → load the nightly backup first.
  const from = process.env.RESTORE_FROM?.trim();
  if (from && !(await pool.query('SELECT 1 FROM clinics LIMIT 1')).rowCount) await restore(pool, from);
  epoch = (await pool.query("SELECT value FROM server_meta WHERE key = 'epoch'")).rows[0]?.value ?? null;
  vapidPublic = await setupPush(pool);
  let clinic = (await pool.query('SELECT * FROM clinics ORDER BY created_at LIMIT 1')).rows[0];
  if (!clinic) {
    const id = crypto.randomUUID();
    await pool.query('INSERT INTO clinics (id, name) VALUES ($1, $2)', [id, process.env.CLINIC_NAME || 'Animal Care Clinic']);
    clinic = { id };
    console.log(`created clinic ${id}`);
  }
  const email = process.env.ADMIN_EMAIL?.trim();
  const password = process.env.ADMIN_PASSWORD;
  const admins = (await pool.query("SELECT 1 FROM rows WHERE clinic_id = $1 AND tbl = 'users' AND data->>'role' = 'ADMIN' AND NOT deleted", [clinic.id])).rowCount;
  if (!admins) {
    if (!email || !password || password.length < 8) {
      console.warn('No Admin yet: set ADMIN_EMAIL and ADMIN_PASSWORD (8+ characters) and restart to create the first one.');
    } else {
      const now = new Date().toISOString();
      const id = crypto.randomUUID();
      const data = { id, name: 'Admin', email, password_hash: bcrypt.hashSync(password, 10), role: 'ADMIN', locale: 'ar', is_active: 1, created_at: now, updated_at: now };
      const versions = Object.fromEntries(Object.keys(data).map((k) => [k, `${now}|server`]));
      await pool.query("INSERT INTO rows (clinic_id, tbl, id, data, versions, deleted, seq) VALUES ($1, 'users', $2, $3, $4, false, nextval('change_seq'))", [clinic.id, id, data, versions]);
      console.log(`created first Admin ${email}`);
    }
  }
  await adminRecovery(clinic.id, email);
  // The clinic's street address (14 Nov 2026) replaces the old seeded placeholder; devices receive it with their next pull.
  const OLD_ADDRESS = OLD_PLACEHOLDER;
  const ADDRESS = CLINIC_ADDRESS;
  const now = new Date().toISOString();
  const placeholder = await pool.query("SELECT clinic_id, versions FROM rows WHERE tbl = 'clinic_settings' AND NOT deleted AND (COALESCE(data->>'address', '') IN ('', $1))", [OLD_ADDRESS]);
  for (const r of placeholder.rows) {
    await pool.query("UPDATE rows SET data = data || jsonb_build_object('address', $2::text, 'updated_at', $3::text), versions = $4, seq = nextval('change_seq') WHERE clinic_id = $1 AND tbl = 'clinic_settings'",
      [r.clinic_id, ADDRESS, now, { ...r.versions, address: `${now}|server`, updated_at: `${now}|server` }]);
    console.log('clinic address set');
  }
  for (const { id } of (await pool.query('SELECT id FROM clinics')).rows) {
    const n = await assignOwnerCodes(pool, id);
    if (n) console.log(`gave ${n} owner(s) a customer ID`);
  }
}

/**
 * Lost Admin password: set ADMIN_RESET_PASSWORD (8+ characters) in Railway and restart. The account ADMIN_EMAIL
 * gets that password as a temporary one (the Admin must choose a new one at sign-in), is made an active Admin,
 * and is signed out everywhere. Each value is used once, so a later restart doesn't reset it again; remove the
 * variable afterwards.
 */
async function adminRecovery(clinicId, email) {
  const reset = process.env.ADMIN_RESET_PASSWORD;
  if (!reset) return;
  if (!email || reset.length < 8) return console.warn('ADMIN_RESET_PASSWORD needs ADMIN_EMAIL and at least 8 characters; nothing reset.');
  const fingerprint = sha256(`${email.toLowerCase()}|${reset}`);
  const used = (await pool.query("SELECT 1 FROM server_meta WHERE key = 'admin_reset_used' AND value = $1", [fingerprint])).rowCount;
  if (used) return console.log('ADMIN_RESET_PASSWORD was already used; remove it from the variables.');
  const now = new Date().toISOString();
  const found = (await pool.query("SELECT id, data, versions FROM rows WHERE clinic_id = $1 AND tbl = 'users' AND lower(data->>'email') = lower($2) AND NOT deleted", [clinicId, email])).rows[0];
  const patch = { password_hash: bcrypt.hashSync(reset, 10), must_change_password: 1, is_active: 1, role: 'ADMIN', updated_at: now };
  if (found) {
    const versions = { ...found.versions, ...Object.fromEntries(Object.keys(patch).map((k) => [k, `${now}|server`])) };
    await pool.query("UPDATE rows SET data = data || $3::jsonb, versions = $4, seq = nextval('change_seq') WHERE clinic_id = $1 AND tbl = 'users' AND id = $2", [clinicId, found.id, patch, versions]);
    await pool.query('DELETE FROM sessions WHERE clinic_id = $1 AND user_id = $2', [clinicId, found.id]);
  } else {
    const id = crypto.randomUUID();
    const data = { id, name: 'Admin', email, locale: 'ar', created_at: now, ...patch };
    const versions = Object.fromEntries(Object.keys(data).map((k) => [k, `${now}|server`]));
    await pool.query("INSERT INTO rows (clinic_id, tbl, id, data, versions, deleted, seq) VALUES ($1, 'users', $2, $3, $4, false, nextval('change_seq'))", [clinicId, id, data, versions]);
  }
  await pool.query("INSERT INTO server_meta (key, value) VALUES ('admin_reset_used', $1) ON CONFLICT (key) DO UPDATE SET value = excluded.value", [fingerprint]);
  console.log(`Admin password reset for ${email}: sign in with ADMIN_RESET_PASSWORD, choose a new password, then remove the variable.`);
}

// ---------------------------------------------------------------- helpers
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
function send(res, status, body, headers = {}) {
  const json = body === undefined ? '' : JSON.stringify(body);
  // X-Server-Time: devices measure how far their clock is off (edit times decide which of two edits wins).
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Server-Time': new Date().toISOString(), ...cors, ...headers });
  res.end(json);
}
// The desktop app calls from file:// (origin "null") and the web app from its own origin; auth is a bearer
// token, never a cookie, so allowing any origin does not expose a session.
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, Range', 'Access-Control-Allow-Methods': 'GET, HEAD, POST, PUT, OPTIONS', 'Access-Control-Expose-Headers': 'X-Server-Time, Content-Range, Accept-Ranges, Content-Length' };

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('body too large'), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        reject(Object.assign(new Error('invalid JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

async function findUserByEmail(email) {
  return (await pool.query("SELECT clinic_id, data FROM rows WHERE tbl = 'users' AND lower(data->>'email') = lower($1) AND NOT deleted LIMIT 1", [email])).rows[0];
}

/** Session from the bearer token; re-reads the user so role changes and deactivation apply at once. */
async function auth(req) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : new URL(req.url, 'http://x').searchParams.get('token');
  if (!token) return null;
  const s = (await pool.query('UPDATE sessions SET last_seen = now() WHERE token_hash = $1 RETURNING *', [sha256(token)])).rows[0];
  if (!s) return null;
  const u = (await pool.query("SELECT data FROM rows WHERE clinic_id = $1 AND tbl = 'users' AND id = $2 AND NOT deleted", [s.clinic_id, s.user_id])).rows[0];
  if (!u || !Number(u.data.is_active) || u.data.role === 'LAB') return null;
  return { clinicId: s.clinic_id, user: u.data, deviceId: s.device_id, tokenHash: s.token_hash };
}

// Brute-force brake on sign-in: 10 wrong passwords per 5 minutes per address. Only failures count, because
// every device of a clinic usually shares one internet address (any number of laptops signing in at 9am is fine).
const failures = new Map();
const recent = (ip) => (failures.get(ip) || []).filter((t) => Date.now() - t < 5 * 60_000);
function tooManyTries(ip) {
  return recent(ip).length >= 10;
}
function failedTry(ip) {
  const list = recent(ip);
  list.push(Date.now());
  failures.set(ip, list);
}

// ---------------------------------------------------------------- live pings
const sockets = new Map(); // clinicId -> Set<ws>
function broadcast(clinicId, msg, exceptDevice) {
  for (const ws of sockets.get(clinicId) || []) if (ws.readyState === 1 && ws.deviceId !== exceptDevice) ws.send(JSON.stringify(msg));
}
/** Sessions ended on the server (device signed out by the Admin, password reset, user deactivated): tell their open apps. */
function endSockets(tokenHashes) {
  const ended = new Set(tokenHashes);
  if (!ended.size) return;
  for (const set of sockets.values()) for (const ws of set) {
    if (!ended.has(ws.tokenHash)) continue;
    if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'revoked' }));
    ws.close();
  }
}
/**
 * After a push: a password that really changed, or a user who was deactivated, ends that person's sessions
 * (except the one that made the change). Resending a user row unchanged (e.g. after a restore) ends nothing.
 */
async function endSessionsAfter(s, userIds) {
  for (const id of userIds) {
    const r = await pool.query('DELETE FROM sessions WHERE clinic_id = $1 AND user_id = $2 AND token_hash <> $3 RETURNING token_hash', [s.clinicId, String(id), s.tokenHash]);
    endSockets(r.rows.map((x) => x.token_hash));
  }
}
/** Ping every open app (incl. desktop apps in the tray) of the people notified, then push to their phones/browsers. */
function deliver(clinicId, notifications) {
  if (!notifications.length) return;
  const users = new Set(notifications.map((n) => n.user_id));
  for (const ws of sockets.get(clinicId) || []) if (ws.readyState === 1 && users.has(ws.userId)) ws.send(JSON.stringify({ type: 'notify' }));
  sendPush(pool, notifications).catch((e) => console.warn('push', e.message));
}

// ---------------------------------------------------------------- chat, presence, calls (Phase 7)
function sendTo(ws, msg) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
}
function socketsOf(clinicId, userId) {
  return [...(sockets.get(clinicId) || [])].filter((ws) => ws.readyState === 1 && ws.userId === userId);
}
/** Send a live message to every open app of these people. */
function toUsers(clinicId, userIds, msg) {
  const ids = new Set(userIds);
  const json = JSON.stringify(msg);
  for (const ws of sockets.get(clinicId) || []) if (ws.readyState === 1 && ids.has(ws.userId)) ws.send(json);
}
/** Someone is "active" on a device when it is open and they used it in the last few minutes (the app says when idle). */
const activeSomewhere = (clinicId, userId) => socketsOf(clinicId, userId).some((ws) => !ws.idle);

// Presence: online (an app open and in use), away (open but idle / in the tray / hidden), offline; plus "in a call".
const presence = new Map(); // `${clinic}|${user}` → { state, in_call, last_seen }
function presenceNow(clinicId, userId) {
  const open = socketsOf(clinicId, userId);
  const state = open.some((ws) => !ws.idle) ? 'online' : open.length ? 'away' : 'offline';
  return { state, in_call: calls.inCall(clinicId, userId) };
}
function updatePresence(clinicId, userIds) {
  for (const userId of new Set(userIds)) {
    const key = `${clinicId}|${userId}`;
    const prev = presence.get(key);
    const next = { ...presenceNow(clinicId, userId), last_seen: new Date().toISOString() };
    if (prev && prev.state === 'offline' && next.state === 'offline') continue;
    presence.set(key, next);
    if (!prev || prev.state !== next.state || prev.in_call !== next.in_call) broadcast(clinicId, { type: 'presence', userId, ...next });
  }
}
async function presenceList(clinicId) {
  const seen = (await pool.query('SELECT user_id, MAX(last_seen) AS at FROM sessions WHERE clinic_id = $1 GROUP BY user_id', [clinicId])).rows;
  const out = {};
  for (const r of seen) out[r.user_id] = { state: 'offline', in_call: false, last_seen: r.at };
  for (const [key, p] of presence) {
    const [c, u] = key.split('|');
    if (c === clinicId) out[u] = { ...p, ...presenceNow(clinicId, u), last_seen: p.state === 'offline' ? p.last_seen : new Date().toISOString() };
  }
  return out;
}

/**
 * A new or changed chat message: to every open app of the chat's members at once (that is what makes chat feel
 * instant), and as Web Push to members who aren't using the app anywhere right now (phone in the pocket).
 */
async function deliverChat(clinicId, { message, members, conversation, isNew = true, newConversation = null }) {
  if (newConversation) toUsers(clinicId, members, { type: 'chat:conversation', conversation: newConversation });
  toUsers(clinicId, members, { type: 'chat:message', message });
  if (!isNew || message.kind === 'system' || message.kind === 'call') return;
  const users = await chat.clinicUsers(pool, clinicId);
  const sender = users.get(message.sender_id)?.name ?? '';
  for (const id of members) {
    const u = users.get(id);
    if (id === message.sender_id || !u?.active || u.availability === 'DND' || activeSomewhere(clinicId, id)) continue;
    const mentioned = (message.mentions ?? []).includes(id) || (message.mentions ?? []).includes('*');
    pushTo(pool, id, chatPushText({ locale: u.locale, sender, conversation, message, mentioned }), 6 * 3600).catch((e) => console.warn('chat push', e.message));
  }
}

const calls = createCalls({
  socketsOf,
  sendTo,
  isActiveUser: async (clinicId, userId) => !!(await chat.clinicUsers(pool, clinicId)).get(userId)?.active,
  answerers: (clinicId) => customerCallAnswerers(clinicId),
  onChange: updatePresence,
  onRinging: async (call) => {
    if (call.kind === 'owner') return ownerCallRinging(call);
    if (activeSomewhere(call.clinicId, call.to)) return;
    const users = await chat.clinicUsers(pool, call.clinicId);
    const callee = users.get(call.to);
    if (!callee?.active) return;
    pushTo(pool, call.to, callPushText({ locale: callee.locale, caller: users.get(call.from)?.name ?? '', callId: call.id }), 60).catch(() => {});
  },
  onFinished: async (call, status, seconds) => {
    if (call.kind === 'owner') return ownerCallFinished(call, status).catch((e) => console.warn('owner call record', e.message));
    try {
      const r = await chat.recordCall(pool, call.clinicId, call.from, call.to, status, seconds);
      await deliverChat(call.clinicId, { message: r.message, members: r.members, conversation: r.conversation, newConversation: r.created ? r.conversation : null });
      if (status === 'missed' && !activeSomewhere(call.clinicId, call.to)) {
        const users = await chat.clinicUsers(pool, call.clinicId);
        const callee = users.get(call.to);
        if (callee?.active) await pushTo(pool, call.to, callPushText({ locale: callee.locale, caller: users.get(call.from)?.name ?? '', callId: call.id, conversationId: r.conversation.id, missed: true }));
      }
    } catch (e) {
      console.warn('call record', e.message);
    }
  },
});

// ---------------------------------------------------------------- owners calling the clinic (28 Nov 2026)
/** The staff the Admin chose to answer customer calls (Settings → Users), active, not on Do not disturb. */
async function customerCallAnswerers(clinicId) {
  const r = await pool.query(
    `SELECT id FROM rows WHERE clinic_id = $1 AND tbl = 'users' AND NOT deleted AND COALESCE((data->>'is_active')::int, 0) = 1
       AND COALESCE((data->>'answers_calls')::int, 0) = 1 AND COALESCE(data->>'role', '') <> 'LAB' AND COALESCE(data->>'availability', '') <> 'DND'`,
    [clinicId],
  );
  return r.rows.map((x) => x.id);
}
/** Ringing: answerers who aren't using the app right now get a phone push. */
async function ownerCallRinging(call) {
  const users = await chat.clinicUsers(pool, call.clinicId);
  for (const id of call.targets) {
    const u = users.get(id);
    if (!u?.active || activeSomewhere(call.clinicId, id)) continue;
    pushTo(pool, id, ownerCallPushText({ locale: u.locale, owner: call.owner.name, callId: call.id, ownerId: call.owner.id }), 60).catch(() => {});
  }
}
/** Nobody answered (or all declined): a "missed call from <owner>" in the answerers' bell and on their phones. */
async function ownerCallFinished(call, status) {
  if (status === 'completed') return;
  const users = await chat.clinicUsers(pool, call.clinicId);
  const data = { owner_id: call.owner.id, owner: call.owner.name, phone: call.owner.phone, pets: call.owner.pets.join('، ') };
  const out = [];
  for (const id of call.targets) {
    const u = users.get(id);
    if (!u?.active) continue;
    const n = { id: crypto.randomUUID(), user_id: id, locale: u.locale || 'ar', kind: 'ownercall', event: 'missed', data };
    await pool.query('INSERT INTO notifications (id, clinic_id, user_id, kind, event, data) VALUES ($1,$2,$3,$4,$5,$6)', [n.id, call.clinicId, n.user_id, n.kind, n.event, n.data]);
    out.push(n);
  }
  deliver(call.clinicId, out);
}
/** The live connection of an owner's page while it calls the clinic (/o/<token>/call). Not in `sockets`: never sees clinic data. */
async function ownerCallSocket(req, socket, head, token) {
  const owner = await findOwner(pool, token).catch(() => null);
  if (!owner) {
    socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
    return socket.destroy();
  }
  const pets = (await pool.query(
    "SELECT data->>'name' AS name FROM rows WHERE clinic_id = $1 AND tbl = 'pets' AND NOT deleted AND data->>'owner_id' = $2 AND COALESCE(data->>'status', 'ACTIVE') = 'ACTIVE' ORDER BY data->>'name' LIMIT 6",
    [owner.clinic_id, owner.id],
  )).rows.map((p) => p.name);
  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.clinicId = owner.clinic_id;
    ws.owner = { id: owner.id, name: owner.data.full_name ?? '', phone: owner.data.phone ?? null, pets };
    ws.alive = true;
    ws.on('pong', () => (ws.alive = true));
    ownerSockets.add(ws);
    ws.on('close', () => {
      ownerSockets.delete(ws);
      calls.socketClosed(ws);
    });
    ws.on('message', (raw) => {
      let m;
      try {
        m = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (m?.type !== 'call') return;
      // Limited to opening hours (OWNER_CALLS_HOURS_ONLY): checked when the owner presses Call, not only when the page was opened.
      if (m.action === 'invite' && !ownerCallsOpenNow(Date.now(), ws.clinicId)) return sendTo(ws, { type: 'call', action: 'closed', callId: m.callId });
      calls.handle(ws, m).catch((e) => console.warn('owner call', e.message));
    });
    sendTo(ws, { type: 'hello', iceServers: iceServers(), open: ownerCallsOpenNow(Date.now(), ws.clinicId) });
  });
}
const ownerSockets = new Set();

// Members of a chat, for typing indicators (asked a few times a second at most; kept for 30 s).
const memberCache = new Map();
async function cachedMembers(clinicId, userId, conversationId) {
  const hit = memberCache.get(conversationId);
  if (hit && Date.now() - hit.at < 30_000 && hit.clinicId === clinicId) return hit.members.includes(userId) ? hit.members : null;
  try {
    await chat.access(pool, clinicId, userId, conversationId);
  } catch {
    return null;
  }
  const members = await chat.memberIds(pool, conversationId);
  memberCache.set(conversationId, { clinicId, members, at: Date.now() });
  return members;
}

/** Messages an app sends up the live connection: idle / active, typing, and call set-up. */
async function onClientMessage(ws, m) {
  if (!m || typeof m.type !== 'string') return;
  if (m.type === 'idle') {
    ws.idle = !!m.idle;
    updatePresence(ws.clinicId, [ws.userId]);
  } else if (m.type === 'typing' && chat.isUuid(m.conversationId)) {
    const members = await cachedMembers(ws.clinicId, ws.userId, m.conversationId);
    if (members) toUsers(ws.clinicId, members.filter((u) => u !== ws.userId), { type: 'chat:typing', conversationId: m.conversationId, userId: ws.userId });
  } else if (m.type === 'call') {
    await calls.handle(ws, m);
  }
}

/** Where calls find each other: STUN (public address) always; a TURN relay when one is set in Railway (TURN_URL…). */
function iceServers() {
  if (process.env.ICE_SERVERS) {
    try {
      return JSON.parse(process.env.ICE_SERVERS);
    } catch {
      console.warn('ICE_SERVERS is not valid JSON; using the default STUN servers');
    }
  }
  const list = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
  if (process.env.TURN_URL) list.push({ urls: process.env.TURN_URL.split(',').map((s) => s.trim()).filter(Boolean), username: process.env.TURN_USERNAME, credential: process.env.TURN_CREDENTIAL });
  return list;
}

async function chatApi(req, res, url, s) {
  const p = url.pathname;
  const me = s.user;
  if (me.role === 'LAB') return send(res, 403, { error: 'the chat is for clinic staff' });
  if (p === '/api/chat/conversations' && req.method === 'GET') {
    return send(res, 200, { conversations: await chat.listConversations(pool, s.clinicId, me.id), presence: await presenceList(s.clinicId) });
  }
  if (p === '/api/chat/conversations' && req.method === 'POST') {
    const b = await readJson(req);
    if (b.kind === 'direct') {
      const { conv, created } = await chat.ensureDirect(pool, s.clinicId, me.id, String(b.user_id ?? ''));
      const conversation = await chat.getConversation(pool, s.clinicId, me.id, conv.id);
      if (created) toUsers(s.clinicId, [me.id], { type: 'chat:conversation', conversation });
      return send(res, 200, { conversation });
    }
    if (b.kind === 'group') {
      const r = await chat.createGroup(pool, s.clinicId, me, b.title, b.user_ids);
      await deliverChat(s.clinicId, { message: r.message, members: r.members, conversation: r.conversation, newConversation: r.conversation });
      return send(res, 200, { conversation: r.conversation });
    }
    return send(res, 400, { error: 'kind must be direct or group' });
  }
  if (p === '/api/chat/presence' && req.method === 'GET') return send(res, 200, { presence: await presenceList(s.clinicId) });
  if (p === '/api/chat/ice' && req.method === 'GET') return send(res, 200, { iceServers: iceServers() });

  let m = /^\/api\/chat\/conversations\/([^/]+)(\/messages|\/read)?$/.exec(p);
  if (m) {
    const id = decodeURIComponent(m[1]);
    if (!m[2] && req.method === 'GET') return send(res, 200, { conversation: await chat.getConversation(pool, s.clinicId, me.id, id) });
    if (!m[2] && req.method === 'POST') {
      const r = await chat.updateGroup(pool, s.clinicId, me, id, await readJson(req));
      memberCache.delete(id);
      for (const msg of r.messages) await deliverChat(s.clinicId, { message: msg, members: r.members, conversation: r.conversation });
      toUsers(s.clinicId, r.members, { type: 'chat:conversation', conversation: r.conversation, left: r.left ? me.id : undefined });
      return send(res, 200, { conversation: r.conversation });
    }
    if (m[2] === '/messages' && req.method === 'GET') {
      return send(res, 200, await chat.listMessages(pool, s.clinicId, me.id, id, { before: url.searchParams.get('before'), after: url.searchParams.get('after'), limit: url.searchParams.get('limit') }));
    }
    if (m[2] === '/messages' && req.method === 'POST') {
      const r = await chat.postMessage(pool, s.clinicId, me, id, await readJson(req));
      if (!r.duplicate) await deliverChat(s.clinicId, { message: r.message, members: r.members, conversation: r.conversation });
      return send(res, 200, { message: r.message });
    }
    if (m[2] === '/read' && req.method === 'POST') {
      const { seq } = await readJson(req);
      const r = await chat.markRead(pool, s.clinicId, me.id, id, seq);
      if (r) toUsers(s.clinicId, r.members, { type: 'chat:read', conversationId: id, userId: me.id, seq: r.seq, at: r.at });
      return send(res, 200, { ok: true, ...(r ? { seq: r.seq, at: r.at } : {}) });
    }
  }
  m = /^\/api\/chat\/messages\/([^/]+)$/.exec(p);
  if (m && req.method === 'POST') {
    const b = await readJson(req);
    const r = await chat.changeMessage(pool, s.clinicId, me, decodeURIComponent(m[1]), { body: b.body, remove: !!b.delete, react: b.react, mentions: b.mentions });
    if (!r.unchanged) toUsers(s.clinicId, r.members, { type: 'chat:message', message: r.message });
    return send(res, 200, { message: r.message });
  }
  m = /^\/api\/chat\/files\/([^/]+)$/.exec(p);
  if (m) {
    const id = decodeURIComponent(m[1]);
    if (!chat.isUuid(id) || !validFileId(id)) return send(res, 400, { error: 'bad file id' });
    if (req.method === 'PUT') {
      const conversationId = url.searchParams.get('conversation') ?? '';
      await chat.access(pool, s.clinicId, me.id, conversationId); // before reading the bytes
      const bytes = await readBody(req, MAX_FILE);
      if (!bytes.length) return send(res, 400, { error: 'empty file' });
      await chat.registerFile(pool, s.clinicId, me, { id, conversationId, name: url.searchParams.get('name'), mime: req.headers['content-type'], size: bytes.length });
      const saved = await saveFile(pool, s.clinicId, id, bytes);
      return send(res, 200, { ok: true, ...saved });
    }
    if (req.method === 'GET') {
      const f = await chat.fileAccess(pool, s.clinicId, me.id, id);
      const bytes = f ? fileBytes(s.clinicId, id) : null;
      if (!bytes) return send(res, 404, { error: 'file not found' });
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': bytes.length, 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff', 'X-Server-Time': new Date().toISOString(), ...cors });
      return res.end(bytes);
    }
  }
  return send(res, 404, { error: 'not found' });
}

// ---------------------------------------------------------------- routes
async function api(req, res, url) {
  const p = url.pathname;
  // The public booking page /book (no sign-in, server/booking.mjs): opening times and guest requests.
  if (p.startsWith('/api/public/')) {
    return publicBookingApi(pool, req, res, url, {
      send, readJson,
      after: (clinicId, notifications) => {
        broadcast(clinicId, { type: 'changed' }); // devices pull the request
        deliver(clinicId, notifications); // bell, tray, phones
      },
    });
  }
  if (p === '/api/login' && req.method === 'POST') {
    const ip = req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket.remoteAddress;
    if (tooManyTries(ip)) return send(res, 429, { error: 'Too many attempts. Wait a few minutes.' });
    const { email, password, deviceId, deviceName } = await readJson(req);
    const found = email && password ? await findUserByEmail(String(email).trim()) : null;
    // A lab account (schema v24) signs in only to the lab extranet (/lab), never here: it would receive every record.
    if (!found || found.data.role === 'LAB' || !Number(found.data.is_active) || !bcrypt.compareSync(String(password), String(found.data.password_hash))) {
      failedTry(ip);
      return send(res, 401, { error: 'Wrong email or password' });
    }
    const token = crypto.randomBytes(32).toString('base64url');
    const dev = typeof deviceId === 'string' && deviceId.length <= 64 ? deviceId : crypto.randomUUID();
    await pool.query('INSERT INTO sessions (token_hash, clinic_id, user_id, device_id, device_name) VALUES ($1,$2,$3,$4,$5)', [sha256(token), found.clinic_id, found.data.id, dev, deviceName ? String(deviceName).slice(0, 80) : null]);
    const clinic = (await pool.query('SELECT id, name, bootstrapped FROM clinics WHERE id = $1', [found.clinic_id])).rows[0];
    const seq = Number((await pool.query('SELECT COALESCE(MAX(seq), 0) AS s FROM rows WHERE clinic_id = $1', [found.clinic_id])).rows[0].s);
    const { password_hash: _ph, ...user } = found.data;
    return send(res, 200, { token, deviceId: dev, user, clinic: { id: clinic.id, name: clinic.name }, needsBootstrap: !clinic.bootstrapped, seq });
  }

  const s = await auth(req);
  if (!s) return send(res, 401, { error: 'Signed out. Sign in again.' });

  if (p === '/api/me' && req.method === 'GET') return send(res, 200, { user: s.user, clinicId: s.clinicId });
  if (p.startsWith('/api/chat/')) return chatApi(req, res, url, s);
  if (p === '/api/logout' && req.method === 'POST') {
    await pool.query('DELETE FROM sessions WHERE token_hash = $1', [s.tokenHash]);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/sync/push' && req.method === 'POST') {
    const { changes, cursor } = await readJson(req);
    if (!Array.isArray(changes) || changes.length > 2000) return send(res, 400, { error: 'changes must be an array of at most 2000' });
    const seenSeq = Number.isFinite(Number(cursor)) && cursor !== undefined && cursor !== null ? Number(cursor) : null;
    const r = await applyChanges(pool, { clinicId: s.clinicId, user: s.user, deviceId: s.deviceId, changes, seenSeq });
    if (r.seq) {
      broadcast(s.clinicId, { type: 'changed', seq: r.seq }, s.deviceId);
      ownerPagesChanged(s.clinicId); // owners' pages open on their phones fetch again (Phase 6)
    }
    deliver(s.clinicId, r.notifications);
    await endSessionsAfter(s, r.endSessions);
    return send(res, 200, { rejected: r.rejected, reverts: r.reverts, failed: r.failed, seq: r.seq });
  }
  if (p === '/api/sync/pull' && req.method === 'GET') {
    const since = Math.max(0, Number(url.searchParams.get('since') || 0));
    const limit = Math.min(2000, Math.max(1, Number(url.searchParams.get('limit') || 1000)));
    return send(res, 200, { ...(await pullSince(pool, s.clinicId, since, limit)), epoch });
  }
  if (p === '/api/sync/bootstrap' && req.method === 'POST') {
    if (s.user.role !== 'ADMIN') return send(res, 403, { error: 'admins only' });
    const { rows, done } = await readJson(req);
    if (!Array.isArray(rows)) return send(res, 400, { error: 'rows must be an array' });
    const r = await bootstrapRows(pool, { clinicId: s.clinicId, deviceId: s.deviceId, rows, done: !!done });
    if (r.error) return send(res, 409, r);
    if (done) {
      await assignOwnerCodes(pool, s.clinicId);
      broadcast(s.clinicId, { type: 'changed' });
      ownerPagesChanged(s.clinicId);
    }
    return send(res, 200, r);
  }
  if (p === '/api/notifications' && req.method === 'GET') {
    const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit') || 50)));
    const items = (await pool.query(
      'SELECT id, kind, event, data, created_at, read_at FROM notifications WHERE clinic_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT $3',
      [s.clinicId, s.user.id, limit],
    )).rows;
    const unread = Number((await pool.query('SELECT COUNT(*) n FROM notifications WHERE clinic_id = $1 AND user_id = $2 AND read_at IS NULL', [s.clinicId, s.user.id])).rows[0].n);
    return send(res, 200, { items, unread });
  }
  if (p === '/api/notifications/read' && req.method === 'POST') {
    const { ids, all } = await readJson(req);
    if (all) await pool.query('UPDATE notifications SET read_at = now() WHERE clinic_id = $1 AND user_id = $2 AND read_at IS NULL', [s.clinicId, s.user.id]);
    else if (Array.isArray(ids) && ids.length) await pool.query('UPDATE notifications SET read_at = now() WHERE clinic_id = $1 AND user_id = $2 AND id = ANY($3::uuid[]) AND read_at IS NULL', [s.clinicId, s.user.id, ids.slice(0, 500)]);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/push/key' && req.method === 'GET') return send(res, 200, { publicKey: vapidPublic });
  if (p === '/api/push/subscribe' && req.method === 'POST') {
    const { subscription } = await readJson(req);
    const endpoint = subscription?.endpoint;
    if (typeof endpoint !== 'string' || !/^https?:\/\//.test(endpoint) || !subscription.keys?.p256dh || !subscription.keys?.auth) return send(res, 400, { error: 'invalid subscription' });
    await pool.query(
      'INSERT INTO push_subscriptions (endpoint, clinic_id, user_id, keys) VALUES ($1,$2,$3,$4) ON CONFLICT (endpoint) DO UPDATE SET clinic_id = EXCLUDED.clinic_id, user_id = EXCLUDED.user_id, keys = EXCLUDED.keys',
      [endpoint, s.clinicId, s.user.id, { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth }],
    );
    return send(res, 200, { ok: true });
  }
  // Files (Phase 4): the bytes of an attachment row, kept on the volume.
  const fm = /^\/api\/files\/([^/]+)$/.exec(p);
  if (fm) {
    const id = decodeURIComponent(fm[1]);
    if (!validFileId(id)) return send(res, 400, { error: 'bad file id' });
    const row = (await pool.query("SELECT deleted FROM rows WHERE clinic_id = $1 AND tbl = 'attachments' AND id = $2", [s.clinicId, id])).rows[0];
    if (req.method === 'PUT') {
      if (!row) return send(res, 409, { error: 'send the attachment record first' });
      const bytes = await readBody(req, MAX_FILE);
      const saved = await saveFile(pool, s.clinicId, id, bytes);
      broadcast(s.clinicId, { type: 'files', id }, s.deviceId); // other devices can fetch it now
      return send(res, 200, { ok: true, ...saved });
    }
    if (req.method === 'GET') {
      const bytes = row && !row.deleted ? fileBytes(s.clinicId, id) : null;
      if (!bytes) return send(res, 404, { error: 'file not on the server (yet)' });
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': bytes.length, 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Server-Time': new Date().toISOString(), ...cors });
      return res.end(bytes);
    }
  }
  // "How to use" videos: which files the server has, upload (streamed to the volume), and playback with seeking.
  // The record (help_videos, Admin only) comes first through sync. Only the Admin may replace a file; anyone signed in
  // may send a video's first copy (an Admin's video added offline on a laptop someone else signs in to later).
  if (p === '/api/videos' && req.method === 'GET') {
    const active = new Set((await pool.query(
      "SELECT id FROM rows WHERE clinic_id = $1 AND tbl = 'help_videos' AND NOT deleted AND data->>'status' = 'ACTIVE'", [s.clinicId],
    )).rows.map((r) => r.id));
    pruneVideos(s.clinicId, active);
    const videos = Object.fromEntries(Object.entries(videoSizes(s.clinicId)).filter(([id]) => active.has(id)));
    return send(res, 200, { videos, max: MAX_VIDEO });
  }
  const vm = /^\/api\/videos\/([^/]+)$/.exec(p);
  if (vm) {
    const id = decodeURIComponent(vm[1]);
    if (!validFileId(id)) return send(res, 400, { error: 'bad video id' });
    const row = (await pool.query("SELECT data, deleted FROM rows WHERE clinic_id = $1 AND tbl = 'help_videos' AND id = $2", [s.clinicId, id])).rows[0];
    const active = !!row && !row.deleted && row.data.status === 'ACTIVE';
    if (req.method === 'PUT') {
      if (!active) return send(res, 409, { error: 'send the video record first' });
      if (s.user.role !== 'ADMIN' && hasVideo(s.clinicId, id)) return send(res, 403, { error: 'admins only' });
      const size = await saveVideo(s.clinicId, id, req);
      broadcast(s.clinicId, { type: 'videos', id }, s.deviceId); // other devices can fetch it now
      return send(res, 200, { ok: true, size });
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (!active || !hasVideo(s.clinicId, id)) return send(res, 404, { error: 'video not on the server (yet)' });
      return sendVideo(req, res, s.clinicId, id, row.data.mime_type, { 'X-Server-Time': new Date().toISOString(), ...cors });
      }
    }
  // Automatic WhatsApp reminders (schema v22, server/whatsapp.mjs): status, "Send due reminders now", a test (Admin only).
  if (p.startsWith('/api/whatsapp/')) {
    if (s.user.role !== 'ADMIN') return send(res, 403, { error: 'admins only' });
    if (p === '/api/whatsapp/status' && req.method === 'GET') return send(res, 200, await waStatus(pool, s.clinicId));
    if (p === '/api/whatsapp/run' && req.method === 'POST') {
      const r = await runReminders(pool, s.clinicId, { force: true });
      if (r.changed) broadcast(s.clinicId, { type: 'changed' });
      return send(res, 200, { ...r, status: await waStatus(pool, s.clinicId) });
    }
    if (p === '/api/whatsapp/test' && req.method === 'POST') {
      const { phone } = await readJson(req);
      const r = await sendTest(pool, s.clinicId, typeof phone === 'string' ? phone : '');
      broadcast(s.clinicId, { type: 'changed' });
      return send(res, 200, r);
    }
  }
  // Backups (Phase 4): status, "Back up now", and a copy to keep (Admin only).
  if (p.startsWith('/api/backup/')) {
    if (s.user.role !== 'ADMIN') return send(res, 403, { error: 'admins only' });
    if (p === '/api/backup/status' && req.method === 'GET') return send(res, 200, await backupStatus(pool));
    if (p === '/api/backup/run' && req.method === 'POST') return send(res, 200, { ...(await runBackup(pool)), status: await backupStatus(pool) });
    if (p === '/api/backup/download' && req.method === 'GET') {
      const gz = await dump(pool);
      res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Length': gz.length, 'Content-Disposition': `attachment; filename="clinic-server-backup-${new Date().toISOString().slice(0, 10)}.json.gz"`, 'Cache-Control': 'no-store', ...cors });
      return res.end(gz);
    }
  }
  // Devices (Phase 5): every signed-in laptop / phone / browser of the clinic; the Admin can sign one out.
  if (p === '/api/devices' && req.method === 'GET') {
    if (s.user.role !== 'ADMIN') return send(res, 403, { error: 'admins only' });
    const live = new Set();
    for (const ws of sockets.get(s.clinicId) || []) if (ws.readyState === 1) live.add(ws.tokenHash);
    const rows = (await pool.query(
      `SELECT x.token_hash, x.device_id, x.device_name, x.created_at, x.last_seen, x.user_id, u.data->>'name' AS user_name, u.data->>'role' AS role
         FROM sessions x LEFT JOIN rows u ON u.clinic_id = x.clinic_id AND u.tbl = 'users' AND u.id = x.user_id
        WHERE x.clinic_id = $1 ORDER BY x.last_seen DESC`,
      [s.clinicId],
    )).rows;
    return send(res, 200, {
      devices: rows.map((r) => ({
        id: r.token_hash, device_id: r.device_id, device_name: r.device_name, user_id: r.user_id, user_name: r.user_name, role: r.role,
        created_at: r.created_at, last_seen: r.last_seen, online: live.has(r.token_hash), current: r.token_hash === s.tokenHash,
      })),
    });
  }
  if (p === '/api/devices/revoke' && req.method === 'POST') {
    if (s.user.role !== 'ADMIN') return send(res, 403, { error: 'admins only' });
    const { id } = await readJson(req);
    const r = await pool.query('DELETE FROM sessions WHERE clinic_id = $1 AND token_hash = $2 RETURNING token_hash', [s.clinicId, String(id ?? '')]);
    endSockets(r.rows.map((x) => x.token_hash));
    return send(res, 200, { ok: true, signedOut: r.rowCount });
  }
  if (p === '/api/push/unsubscribe' && req.method === 'POST') {
    const { endpoint } = await readJson(req);
    await pool.query('DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2', [String(endpoint ?? ''), s.user.id]);
    return send(res, 200, { ok: true });
  }
  return send(res, 404, { error: 'not found' });
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon' };
function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || !path.extname(rel)) rel = '/index.html';
  const file = path.join(STATIC_DIR, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(STATIC_DIR) || !fs.existsSync(file)) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end(fs.existsSync(STATIC_DIR) ? 'Not found' : 'Web app not built (npm run build:cloud)');
  }
  const immutable = rel.startsWith('/assets/');
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  fs.createReadStream(file).pipe(res);
}

// The public booking page: one self-contained file, read once.
const BOOK_HTML = fs.readFileSync(path.join(here, 'book.html'));
function serveBookingPage(res) {
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; form-action 'self'",
  });
  res.end(BOOK_HTML);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'OPTIONS') return send(res, 204);
    if (url.pathname === '/health') {
      await pool.query('SELECT 1');
      return send(res, 200, { ok: true });
    }
    // A public page opened on the Railway address goes to the same page on the clinic's domain (server/clinic.mjs).
    if (redirectToSite(req, res, url)) return;
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    // The public booking page for people with no owner page yet (server/book.html). Public.
    if (url.pathname === '/book' || url.pathname === '/book/') return serveBookingPage(res);
    // The built-in How to use videos (the lab module guides, server/videos.mjs). Public, like the app's own files.
    if (url.pathname.startsWith('/how-to/') && sendBuiltinVideo(req, res, url.pathname.slice('/how-to/'.length))) return;
    // An owner's page from their QR code (server/portal.mjs): public, the link itself is the key.
    if ((url.pathname.startsWith('/o/') || url.pathname.startsWith('/o-font/') || url.pathname.startsWith('/o-img/')) && (await handleOwnerPage(pool, req, res, url, {
      // An owner booked online (server/booking.mjs): devices pull the appointment, open owner pages refresh, staff are told.
      afterBooking: (clinicId, notifications) => {
        broadcast(clinicId, { type: 'changed' });
        ownerPagesChanged(clinicId);
        deliver(clinicId, notifications);
      },
      // An owner sent back a signed consent form (schema v26): devices pull it and its file, staff are told to check it.
      afterConsent: (clinicId, notifications, fileId) => {
        broadcast(clinicId, { type: 'changed' });
        if (fileId) broadcast(clinicId, { type: 'files', id: fileId });
        ownerPagesChanged(clinicId);
        deliver(clinicId, notifications);
      },
    }))) return;
    // The lab extranet (server/lab.mjs): the lab doctor's own sign-in; uploads reach every device, the owner's page and the vets.
    if ((url.pathname === '/lab' || url.pathname.startsWith('/lab/')) && (await handleLab(pool, req, res, url, {
      afterUpload: (clinicId, notifications, fileId) => {
        broadcast(clinicId, { type: 'changed' });
        if (fileId) broadcast(clinicId, { type: 'files', id: fileId });
        ownerPagesChanged(clinicId);
        deliver(clinicId, notifications);
      },
    }))) return;
    // The clinic's own page (server/clinic-page.mjs): the QR on every printed document opens it. Public.
    if (url.pathname.startsWith('/clinic') && (await handleClinicPage(pool, req, res, url))) return;
    // A pet's collar tag (server/tags.mjs): public; a finder's Alert becomes a found report everyone at the clinic sees.
    if (url.pathname.startsWith('/t/') && (await handleTag(pool, req, res, url, {
      afterReport: (clinicId, notifications) => {
        broadcast(clinicId, { type: 'changed' }); // devices pull the report into Lost & found
        ownerPagesChanged(clinicId); // the owner's open page shows the alert
        deliver(clinicId, notifications); // bell, tray, phones
      },
    }))) return;
    return serveStatic(req, res, url);
  } catch (e) {
    // A refusal (404 not yours, 403, 409…) is one line; anything else is a real error with its stack.
    if (e.status && e.status < 500) console.warn(req.method, url.pathname, e.status, e.message);
    else console.error(req.method, url.pathname, e);
    if (!res.headersSent) send(res, e.status || 500, { error: e.status ? e.message : 'server error' });
  }
});

// A video upload from a slow clinic connection can take many minutes; Node ends requests after 5 by default.
server.requestTimeout = 2 * 60 * 60 * 1000;

const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
server.on('upgrade', async (req, socket, head) => {
  const url = new URL(req.url, 'http://localhost');
  const ownerCall = /^\/o\/([A-Za-z0-9_-]{20,64})\/call$/.exec(url.pathname);
  if (ownerCall) return ownerCallSocket(req, socket, head, ownerCall[1]);
  if (url.pathname !== '/api/live') return socket.destroy();
  const s = await auth(req).catch(() => null);
  if (!s) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    return socket.destroy();
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.deviceId = s.deviceId;
    ws.userId = s.user.id;
    ws.clinicId = s.clinicId;
    ws.tokenHash = s.tokenHash;
    ws.idle = false;
    ws.alive = true;
    ws.on('pong', () => (ws.alive = true));
    const set = sockets.get(s.clinicId) || new Set();
    set.add(ws);
    sockets.set(s.clinicId, set);
    ws.on('close', () => {
      set.delete(ws);
      calls.socketClosed(ws);
      updatePresence(s.clinicId, [ws.userId]);
    });
    ws.on('message', (raw) => {
      let m;
      try {
        m = JSON.parse(String(raw));
      } catch {
        return;
      }
      onClientMessage(ws, m).catch((e) => console.warn('live message', e.message));
    });
    ws.send(JSON.stringify({ type: 'hello' }));
    updatePresence(s.clinicId, [ws.userId]);
    calls.socketOpened(ws);
  });
});
setInterval(() => {
  for (const set of [...sockets.values(), ownerSockets]) for (const ws of set) {
    if (!ws.alive) ws.terminate();
    else {
      ws.alive = false;
      ws.ping();
    }
  }
}, 30_000).unref();

bootstrapServer()
  .then(() => {
    const st = storageInfo();
    if (!st.persistent) console.warn(`FILES ARE NOT ON A VOLUME (${st.dir}): X-rays and backups are lost at the next deploy. Railway: add a Volume mounted at /data and set FILES_DIR=/data.`);
    scheduleBackups(pool);
    scheduleWhatsApp(pool, (clinicId) => broadcast(clinicId, { type: 'changed' }));
    server.listen(PORT, () => console.log(`clinic server on :${PORT} (web app from ${STATIC_DIR}, files in ${st.dir})`));
  })
  .catch((e) => {
    console.error('startup failed', e);
    process.exit(1);
  });
