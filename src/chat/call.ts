// Voice calls between clinic staff (Phase 7, docs/CLOUD-PLAN.md). The audio goes straight between the two devices
// (WebRTC, encrypted end to end by the browser engine); the clinic server only passes the set-up messages along the
// live connection (server/calls.mjs). One call at a time per person; every call leaves a line in the 1:1 chat.
import { useSyncExternalStore } from 'react';
import { apiCall, currentUserId, liveOpen, onLive, sendLive } from '../sync/engine';
import { getUser } from '../db/repo';
import { platform } from '../lib/platform';
import { hangupSound, ringback, ringtone, stopTones } from './sounds';

export type CallPhase = 'idle' | 'outgoing' | 'incoming' | 'connecting' | 'active' | 'ended';
export type EndReason = 'ended' | 'declined' | 'busy' | 'unavailable' | 'timeout' | 'cancelled' | 'missed' | 'failed' | 'nomic' | 'offline';
/** An owner calling the clinic from their page (28 Nov 2026): who it is, so staff see the name, pets and record. */
export interface OwnerCaller { kind: 'owner'; owner_id: string; name: string; phone: string | null; pets: string[] }
export interface CallState {
  phase: CallPhase; callId: string | null; peerId: string | null; direction: 'out' | 'in' | null;
  ringing: boolean; connectedAt: number | null; muted: boolean; reason: EndReason | null;
  /** Set when the caller is a pet owner, not a colleague. */
  caller: OwnerCaller | null;
}
const IDLE: CallState = { phase: 'idle', callId: null, peerId: null, direction: null, ringing: false, connectedAt: null, muted: false, reason: null, caller: null };

let st: CallState = IDLE;
const listeners = new Set<() => void>();
function set(p: Partial<CallState>) {
  st = { ...st, ...p };
  listeners.forEach((l) => l());
}
export function useCall(): CallState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => st,
  );
}
export const callState = () => st;
const busy = () => st.phase !== 'idle' && st.phase !== 'ended';

let pc: RTCPeerConnection | null = null;
let local: MediaStream | null = null;
let remote: HTMLAudioElement | null = null;
let offerSdp: string | null = null;
let inIce: RTCIceCandidateInit[] = []; // from the other side, before we can use them
let outIce: RTCIceCandidateInit[] = []; // ours, before the other side knows the call exists
let signalled = false;
let endTimer: ReturnType<typeof setTimeout> | null = null;
let dropTimer: ReturnType<typeof setTimeout> | null = null;
let ice: RTCIceServer[] | null = null;

async function iceServers(): Promise<RTCIceServer[]> {
  if (ice) return ice;
  try {
    ice = (await apiCall<{ iceServers: RTCIceServer[] }>('/api/chat/ice')).iceServers;
  } catch {
    ice = [];
  }
  return ice;
}

async function microphone(): Promise<MediaStream> {
  if ((await platform.micAccess()) === 'denied') throw new Error('nomic');
  return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
}

const signal = (action: string, extra: Record<string, unknown> = {}) => !!st.callId && sendLive({ type: 'call', action, callId: st.callId, ...extra });

function makePeer(servers: RTCIceServer[]) {
  const p = new RTCPeerConnection({ iceServers: servers });
  p.onicecandidate = (e) => {
    if (!e.candidate || p !== pc) return;
    const c = e.candidate.toJSON();
    if (signalled) signal('ice', { candidate: c });
    else outIce.push(c);
  };
  p.ontrack = (e) => {
    remote ??= new Audio();
    remote.autoplay = true;
    remote.srcObject = e.streams[0] ?? new MediaStream([e.track]);
    void remote.play().catch(() => {});
  };
  p.onconnectionstatechange = () => {
    if (p !== pc) return;
    const s = p.connectionState;
    if (s === 'connected') {
      if (dropTimer) clearTimeout(dropTimer);
      dropTimer = null;
      if (st.phase !== 'active') {
        stopTones();
        set({ phase: 'active', connectedAt: Date.now(), ringing: false });
      }
    } else if (s === 'failed') hangup('failed');
    else if (s === 'disconnected') {
      // Wi-Fi blips recover on their own; give it 10 s.
      dropTimer ??= setTimeout(() => {
        dropTimer = null;
        if (pc === p && p.connectionState !== 'connected') hangup('failed');
      }, 10_000);
    }
  };
  return p;
}
function flushOutIce() {
  signalled = true;
  for (const c of outIce) signal('ice', { candidate: c });
  outIce = [];
}
async function useInIce() {
  if (!pc?.remoteDescription) return;
  for (const c of inIce) await pc.addIceCandidate(c).catch(() => {});
  inIce = [];
}

function cleanup() {
  stopTones();
  if (dropTimer) clearTimeout(dropTimer);
  dropTimer = null;
  pc?.close();
  pc = null;
  local?.getTracks().forEach((t) => t.stop());
  local = null;
  if (remote) {
    remote.pause();
    remote.srcObject = null;
  }
  remote = null;
  offerSdp = null;
  inIce = [];
  outIce = [];
  signalled = false;
}
function end(reason: EndReason) {
  const wasLive = st.phase === 'active';
  cleanup();
  if (wasLive || reason === 'declined' || reason === 'busy') hangupSound();
  set({ phase: 'ended', reason, ringing: false });
  if (endTimer) clearTimeout(endTimer);
  endTimer = setTimeout(() => {
    if (st.phase === 'ended') set(IDLE);
  }, reason === 'nomic' || reason === 'failed' ? 7000 : 3000);
}

/** Call someone at the clinic. */
export async function startCall(peerId: string) {
  if (busy()) return;
  if (endTimer) clearTimeout(endTimer);
  const callId = crypto.randomUUID();
  set({ ...IDLE, phase: 'outgoing', callId, peerId, direction: 'out' });
  if (!liveOpen()) return end('offline');
  try {
    local = await microphone();
  } catch {
    return end('nomic');
  }
  if (st.callId !== callId) return void local?.getTracks().forEach((t) => t.stop()); // hung up meanwhile
  pc = makePeer(await iceServers());
  local.getTracks().forEach((t) => pc!.addTrack(t, local!));
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  if (st.callId !== callId) return cleanup();
  if (!signal('invite', { to: peerId, sdp: offer.sdp })) return end('offline');
  flushOutIce();
}

/** Answer the call that is ringing. */
export async function accept() {
  if (st.phase !== 'incoming' || !offerSdp) return;
  const callId = st.callId;
  stopTones();
  set({ phase: 'connecting', ringing: false });
  try {
    local = await microphone();
  } catch {
    signal('decline');
    return end('nomic');
  }
  if (st.callId !== callId) return cleanup();
  pc = makePeer(await iceServers());
  local.getTracks().forEach((t) => pc!.addTrack(t, local!));
  await pc.setRemoteDescription({ type: 'offer', sdp: offerSdp });
  await useInIce();
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  if (st.callId !== callId) return cleanup();
  signal('accept', { sdp: answer.sdp });
  flushOutIce();
}

export function decline() {
  if (st.phase !== 'incoming') return;
  signal('decline');
  cleanup();
  set(IDLE);
}

/** Hang up (or cancel a call that hasn't been answered yet). */
export function hangup(reason: EndReason = 'ended') {
  if (!busy()) return;
  if (st.phase === 'incoming') return decline();
  signal(st.phase === 'outgoing' && st.direction === 'out' ? 'cancel' : 'end');
  end(reason === 'ended' && st.phase === 'outgoing' ? 'cancelled' : reason);
}

export function toggleMute() {
  const muted = !st.muted;
  local?.getAudioTracks().forEach((t) => (t.enabled = !muted));
  set({ muted });
}

// A call to me rings on every device I'm signed in on; answering on one stops the others ("taken").
const incomingHandlers = new Set<(s: CallState) => void>();
export function onIncomingCall(h: (s: CallState) => void) {
  incomingHandlers.add(h);
  return () => {
    incomingHandlers.delete(h);
  };
}

onLive((m) => {
  if (m.type === 'signedOut' || m.type === 'revoked') {
    if (busy()) hangup();
    return;
  }
  if (m.type !== 'call') return;
  const callId = String(m.callId ?? '');
  if (m.action === 'invite') {
    if (busy() || callId === st.callId) return; // in a call on this device already (the server tells the caller "busy")
    if (endTimer) clearTimeout(endTimer);
    cleanup();
    offerSdp = String(m.sdp ?? '');
    const caller = (m.caller as OwnerCaller | undefined)?.kind === 'owner' ? (m.caller as OwnerCaller) : null;
    set({ ...IDLE, phase: 'incoming', callId, peerId: String(m.from ?? ''), direction: 'in', ringing: true, caller });
    if (getUser(currentUserId() ?? '')?.availability !== 'DND') ringtone(); // Do not disturb: the call shows, quietly
    platform.attention('call');
    incomingHandlers.forEach((h) => h(st));
    return;
  }
  if (callId !== st.callId) return;
  switch (m.action) {
    case 'ringing':
      if (st.phase === 'outgoing') {
        set({ ringing: true });
        ringback();
      }
      break;
    case 'answer':
      if (pc && st.direction === 'out') {
        stopTones();
        set({ phase: 'connecting', ringing: false });
        void pc.setRemoteDescription({ type: 'answer', sdp: String(m.sdp ?? '') }).then(useInIce).catch(() => hangup('failed'));
      }
      break;
    case 'ice': {
      const c = m.candidate as RTCIceCandidateInit;
      if (pc?.remoteDescription) void pc.addIceCandidate(c).catch(() => {});
      else inIce.push(c);
      break;
    }
    case 'taken': // answered on another of my devices
      if (st.phase === 'incoming') {
        cleanup();
        set(IDLE);
      }
      break;
    case 'timeout':
      end(st.direction === 'in' ? 'missed' : 'timeout');
      break;
    case 'cancelled':
      end(st.phase === 'incoming' ? 'missed' : 'ended');
      break;
    case 'declined':
    case 'busy':
    case 'unavailable':
    case 'ended':
      end(m.action as EndReason);
      break;
    default:
  }
});
