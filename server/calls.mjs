// Voice calls (Phase 7, docs/CLOUD-PLAN.md). The audio goes straight between the two devices (WebRTC); the server
// only passes the call set-up messages along a live connection and keeps track of who is in a call:
//   caller: invite (offer) → the callee's devices ring → one of them: accept (answer) → the others stop ringing
//   either side: ice (network candidates) · decline · cancel (before answer) · end
// Two kinds of call:
//   staff → staff (/api/live): rings one person; it leaves a line in the two people's chat (missed / declined / length).
//   owner → clinic (28 Nov 2026, from the owner page over /o/<token>/call): rings everyone the Admin chose to answer
//   customer calls (users.answers_calls); the first to answer takes it; a call nobody answers becomes a "missed call"
//   notification for them. Staff sockets have ws.userId; an owner's socket has ws.owner instead.
import { isUuid } from './chat.mjs';

export const RING_MS = 45_000;
const MAX_SDP = 64 * 1024;

function cleanCandidate(c) {
  if (!c || typeof c !== 'object' || typeof c.candidate !== 'string' || c.candidate.length > 2000) return null;
  return {
    candidate: c.candidate,
    sdpMid: typeof c.sdpMid === 'string' ? c.sdpMid.slice(0, 64) : null,
    sdpMLineIndex: Number.isInteger(c.sdpMLineIndex) ? c.sdpMLineIndex : null,
    usernameFragment: typeof c.usernameFragment === 'string' ? c.usernameFragment.slice(0, 256) : undefined,
  };
}

/**
 * @param {{
 *   socketsOf: (clinicId: string, userId: string) => any[],
 *   sendTo: (ws: any, msg: object) => void,
 *   isActiveUser: (clinicId: string, userId: string) => Promise<boolean>,
 *   answerers: (clinicId: string) => Promise<string[]>,
 *   onRinging: (call: object) => void,
 *   onFinished: (call: object, status: 'missed'|'declined'|'completed', seconds: number) => void,
 *   onChange: (clinicId: string, userIds: string[]) => void,
 * }} io
 */
export function createCalls(io) {
  // callId → { id, kind: 'user'|'owner', clinicId, from, to, targets[], declined:Set, fromWs, toWs, owner, sdp, ice[], answeredAt, timer }
  const calls = new Map();
  /** The call a staff member is in (answered, or ringing them from a colleague). */
  const callOf = (clinicId, userId) => {
    for (const c of calls.values()) {
      if (c.clinicId !== clinicId) continue;
      if (c.kind === 'user' && (c.from === userId || c.to === userId)) return c;
      if (c.kind === 'owner' && c.to === userId) return c;
    }
    return null;
  };
  const say = (ws, callId, action, extra = {}) => ws && io.sendTo(ws, { type: 'call', action, callId, ...extra });
  /** The devices that ring (or the one that answered). */
  const calleeSockets = (call) => {
    if (call.toWs) return [call.toWs];
    const users = call.kind === 'owner' ? call.targets.filter((u) => !call.declined.has(u)) : [call.to];
    return users.flatMap((u) => io.socketsOf(call.clinicId, u));
  };
  const staffOf = (call) => (call.kind === 'owner' ? [...new Set([...(call.to ? [call.to] : []), ...call.targets])] : [call.from, call.to]);
  const inviteExtra = (call) => (call.kind === 'owner'
    ? { from: call.from, sdp: call.sdp, caller: { kind: 'owner', owner_id: call.owner.id, name: call.owner.name, phone: call.owner.phone, pets: call.owner.pets } }
    : { from: call.from, sdp: call.sdp });

  /** End a call for everyone in it (except the socket that ended it) and record it. */
  function finish(call, reason, byWs = null) {
    if (!calls.has(call.id)) return;
    calls.delete(call.id);
    clearTimeout(call.timer);
    for (const s of [call.fromWs, ...calleeSockets(call)]) if (s !== byWs) say(s, call.id, reason);
    // Staff who declined an owner's call already stopped ringing; the others are told above.
    const status = call.answeredAt ? 'completed' : reason === 'declined' ? 'declined' : 'missed';
    io.onFinished(call, status, call.answeredAt ? (Date.now() - call.answeredAt) / 1000 : 0);
    io.onChange(call.clinicId, staffOf(call));
  }

  function ring(call, targets) {
    call.timer = setTimeout(() => finish(call, 'timeout'), RING_MS);
    calls.set(call.id, call);
    for (const t of targets) say(t, call.id, 'invite', inviteExtra(call));
    say(call.fromWs, call.id, 'ringing');
    io.onRinging(call);
    io.onChange(call.clinicId, staffOf(call));
  }

  async function invite(ws, id, m) {
    if (calls.has(id)) return;
    const sdp = String(m.sdp ?? '').slice(0, MAX_SDP);
    if (ws.owner) {
      // An owner calling the clinic: one call at a time per owner.
      for (const c of calls.values()) if (c.kind === 'owner' && c.from === ws.owner.id) return say(ws, id, 'busy');
      const base = { id, kind: 'owner', clinicId: ws.clinicId, from: ws.owner.id, to: null, owner: ws.owner, fromWs: ws, toWs: null, declined: new Set(), ice: [], answeredAt: null, sdp };
      // Everyone chosen to answer who isn't in a call already, on any device that is open now.
      const free = (await io.answerers(ws.clinicId)).filter((u) => !callOf(ws.clinicId, u));
      const targets = free.flatMap((u) => io.socketsOf(ws.clinicId, u));
      base.targets = [...new Set(targets.map((t) => t.userId))];
      if (!targets.length) {
        say(ws, id, 'unavailable');
        return io.onFinished({ ...base, targets: await io.answerers(ws.clinicId) }, 'missed', 0);
      }
      return ring(base, targets);
    }
    const to = typeof m.to === 'string' ? m.to : '';
    if (!to || to === ws.userId) return;
    const base = { id, kind: 'user', clinicId: ws.clinicId, from: ws.userId, to, targets: [to], declined: new Set(), fromWs: ws, toWs: null, ice: [], answeredAt: null, sdp };
    if (!(await io.isActiveUser(ws.clinicId, to))) return say(ws, id, 'unavailable');
    if (callOf(ws.clinicId, ws.userId)) return say(ws, id, 'busy');
    if (callOf(ws.clinicId, to)) {
      say(ws, id, 'busy');
      return io.onFinished(base, 'missed', 0);
    }
    const targets = io.socketsOf(ws.clinicId, to);
    if (!targets.length) {
      // Not signed in anywhere right now: the call can't ring. It shows as a missed call in their chat.
      say(ws, id, 'unavailable');
      return io.onFinished(base, 'missed', 0);
    }
    ring(base, targets);
  }

  async function handle(ws, m) {
    const id = m.callId;
    if (!isUuid(id) || typeof m.action !== 'string') return;
    if (m.action === 'invite') return invite(ws, id, m);
    const call = calls.get(id);
    if (!call || call.clinicId !== ws.clinicId) return;
    const isCaller = ws === call.fromWs;
    const rung = !!ws.userId && call.targets.includes(ws.userId) && !call.declined.has(ws.userId);
    const isCallee = !isCaller && rung && (!call.toWs || call.toWs === ws);
    if (!isCaller && !isCallee) return;
    switch (m.action) {
      case 'ice': {
        const candidate = cleanCandidate(m.candidate);
        if (!candidate) return;
        if (isCaller) {
          if (!call.toWs && call.ice.length < 60) call.ice.push(candidate); // for a device that opens the app while it rings
          for (const s of calleeSockets(call)) say(s, id, 'ice', { candidate });
        } else say(call.fromWs, id, 'ice', { candidate });
        return;
      }
      case 'accept':
        if (!isCallee || call.toWs) return;
        call.to = ws.userId;
        call.toWs = ws;
        call.answeredAt = Date.now();
        clearTimeout(call.timer);
        call.ice = [];
        say(call.fromWs, id, 'answer', { sdp: String(m.sdp ?? '').slice(0, MAX_SDP) });
        // Every other device that was ringing stops (the person's other devices; for an owner's call, the colleagues).
        for (const u of call.targets) for (const s of io.socketsOf(call.clinicId, u)) if (s !== ws) say(s, id, 'taken');
        io.onChange(call.clinicId, staffOf(call));
        return;
      case 'decline':
        if (!isCallee || call.toWs) return;
        if (call.kind === 'owner') {
          // One colleague can't take it: it keeps ringing for the others; when all decline, the owner is told.
          call.declined.add(ws.userId);
          for (const s of io.socketsOf(call.clinicId, ws.userId)) say(s, id, 'taken');
          if (call.targets.every((u) => call.declined.has(u))) finish(call, 'declined', ws);
          return;
        }
        finish(call, 'declined', ws);
        return;
      case 'cancel':
      case 'end':
        finish(call, call.answeredAt ? 'ended' : isCaller ? 'cancelled' : 'declined', ws);
        return;
      default:
    }
  }

  /** A device lost its connection: a call it was in ends. */
  function socketClosed(ws) {
    for (const call of [...calls.values()]) {
      if (call.fromWs === ws) finish(call, call.answeredAt ? 'ended' : 'cancelled', ws);
      else if (call.toWs === ws) finish(call, 'ended', ws);
    }
  }

  /** A device that connects while a call to its person is ringing rings too (e.g. the phone app opened from the push). */
  function socketOpened(ws) {
    if (!ws.userId) return;
    for (const call of calls.values()) {
      if (call.clinicId !== ws.clinicId || call.toWs || !call.targets.includes(ws.userId) || call.declined.has(ws.userId)) continue;
      say(ws, call.id, 'invite', inviteExtra(call));
      for (const candidate of call.ice) say(ws, call.id, 'ice', { candidate });
    }
  }

  return { handle, socketClosed, socketOpened, inCall: (clinicId, userId) => !!callOf(clinicId, userId) };
}
