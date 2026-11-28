// Voice calls (Phase 7, docs/CLOUD-PLAN.md). The audio goes straight between the two devices (WebRTC); the server
// only passes the call set-up messages along the live connection (/api/live) and keeps track of who is in a call:
//   caller: invite (offer) → callee's devices ring → one of them: accept (answer) → the others stop ringing
//   either side: ice (network candidates) · decline · cancel (before answer) · end
// Every call leaves a line in the two people's chat (missed / declined / length), written by onFinished.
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
 *   onRinging: (call: object) => void,
 *   onFinished: (call: object, status: 'missed'|'declined'|'completed', seconds: number) => void,
 *   onChange: (clinicId: string, userIds: string[]) => void,
 * }} io
 */
export function createCalls(io) {
  const calls = new Map(); // callId → { id, clinicId, from, to, fromWs, toWs, sdp, ice[], answeredAt, timer }
  const callOf = (clinicId, userId) => {
    for (const c of calls.values()) if (c.clinicId === clinicId && (c.from === userId || c.to === userId)) return c;
    return null;
  };
  const say = (ws, callId, action, extra = {}) => ws && io.sendTo(ws, { type: 'call', action, callId, ...extra });
  const calleeSockets = (call) => (call.toWs ? [call.toWs] : io.socketsOf(call.clinicId, call.to));

  /** End a call for everyone in it (except the socket that ended it) and record it. */
  function finish(call, reason, byWs = null) {
    if (!calls.has(call.id)) return;
    calls.delete(call.id);
    clearTimeout(call.timer);
    for (const s of [call.fromWs, ...calleeSockets(call)]) if (s !== byWs) say(s, call.id, reason);
    const status = call.answeredAt ? 'completed' : reason === 'declined' ? 'declined' : 'missed';
    io.onFinished(call, status, call.answeredAt ? (Date.now() - call.answeredAt) / 1000 : 0);
    io.onChange(call.clinicId, [call.from, call.to]);
  }

  async function invite(ws, id, m) {
    const to = typeof m.to === 'string' ? m.to : '';
    if (calls.has(id) || !to || to === ws.userId) return;
    const base = { id, clinicId: ws.clinicId, from: ws.userId, to, fromWs: ws, toWs: null, ice: [], answeredAt: null };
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
    const call = { ...base, sdp: String(m.sdp ?? '').slice(0, MAX_SDP) };
    call.timer = setTimeout(() => finish(call, 'timeout'), RING_MS);
    calls.set(id, call);
    for (const t of targets) say(t, id, 'invite', { from: call.from, sdp: call.sdp });
    say(ws, id, 'ringing');
    io.onRinging(call);
    io.onChange(call.clinicId, [call.from, call.to]);
  }

  async function handle(ws, m) {
    const id = m.callId;
    if (!isUuid(id) || typeof m.action !== 'string') return;
    if (m.action === 'invite') return invite(ws, id, m);
    const call = calls.get(id);
    if (!call || call.clinicId !== ws.clinicId) return;
    const isCaller = ws === call.fromWs;
    const isCallee = !isCaller && ws.userId === call.to && (!call.toWs || call.toWs === ws);
    if (!isCaller && !isCallee) return;
    switch (m.action) {
      case 'ice': {
        const candidate = cleanCandidate(m.candidate);
        if (!candidate) return;
        if (isCaller) {
          if (!call.toWs && call.ice.length < 60) call.ice.push(candidate); // for a device of the callee that opens the app while it rings
          for (const s of calleeSockets(call)) say(s, id, 'ice', { candidate });
        } else say(call.fromWs, id, 'ice', { candidate });
        return;
      }
      case 'accept':
        if (!isCallee || call.toWs) return;
        call.toWs = ws;
        call.answeredAt = Date.now();
        clearTimeout(call.timer);
        call.ice = [];
        say(call.fromWs, id, 'answer', { sdp: String(m.sdp ?? '').slice(0, MAX_SDP) });
        // The person's other devices stop ringing.
        for (const s of io.socketsOf(call.clinicId, call.to)) if (s !== ws) say(s, id, 'taken');
        return;
      case 'decline':
        if (isCallee && !call.toWs) finish(call, 'declined', ws);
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
    for (const call of calls.values()) {
      if (call.clinicId !== ws.clinicId || call.to !== ws.userId || call.toWs) continue;
      say(ws, call.id, 'invite', { from: call.from, sdp: call.sdp });
      for (const candidate of call.ice) say(ws, call.id, 'ice', { candidate });
    }
  }

  return { handle, socketClosed, socketOpened, inCall: (clinicId, userId) => !!callOf(clinicId, userId) };
}
