// "How to use" videos (change request, 15 Dec 2026): where each video file is and how it moves.
// The help_videos rows sync like any table. The files are far too big for the database (sql.js keeps the whole
// database in memory and rewrites it after every change), so they live beside it:
//  * desktop app: data/videos/<id>.<ext>, played through clinic-video://v/<id> (electron/main.cjs);
//  * clinic server: on its volume, /api/videos/<id> (server/videos.mjs), streamed with seeking to phones/browsers;
//  * browser prototype (no server): IndexedDB.
// A video the Admin adds on a laptop is copied into its videos folder and uploaded once its record is on the server;
// the other laptops download it in the background so it plays without a connection too; phones stream it.
import { useSyncExternalStore } from 'react';
import { all } from '../db/core';
import { listHelpVideos } from '../db/repo';
import { apiCall, isOnlineLinked, onLive, onSynced, serverUrl, sessionToken } from '../sync/engine';
import { desktopBridge as desktop } from './platform';
import type { VideoCategory } from '../db/types';

export const MAX_VIDEO_BYTES = 1024 * 1024 * 1024; // same as the server (MAX_VIDEO_MB, default 1024)
export const VIDEO_EXTENSIONS = ['mp4', 'm4v', 'mov', 'webm', 'mkv', 'ogv', 'avi'];
/** The phone / browser app keeps no copies (it streams from the server); the desktop and the prototype do. */
const keepsCopies = !!desktop || !__CLOUD__;

export interface PickedVideo { handle: string; name: string; size: number; mime: string }
export interface Transfer { dir: 'up' | 'down'; done: number; total: number }
export interface VideoFiles {
  /** Videos whose file is on this device. */
  local: ReadonlySet<string>;
  /** Videos the clinic server has (id → bytes); null when not connected to a server or not asked yet. */
  server: ReadonlyMap<string, number> | null;
  /** Uploads / downloads in progress. */
  transfers: ReadonlyMap<string, Transfer>;
  /** Last failed upload per video (shown to the Admin). */
  failed: ReadonlyMap<string, string>;
}

let state: VideoFiles = { local: new Set(), server: null, transfers: new Map(), failed: new Map() };
const listeners = new Set<() => void>();
function patch(p: Partial<VideoFiles>) {
  state = { ...state, ...p };
  listeners.forEach((l) => l());
}
function setTransfer(id: string, t: Transfer | null) {
  const m = new Map(state.transfers);
  if (t) m.set(id, t);
  else m.delete(id);
  patch({ transfers: m });
}
function setFailed(id: string, e: string | null) {
  const m = new Map(state.failed);
  if (e) m.set(id, e);
  else m.delete(id);
  patch({ failed: m });
}
export function useVideoFiles(): VideoFiles {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

// ---------------------------------------------------------------- browser: chosen files, prototype storage
const chosen = new Map<string, File>(); // handle → file the person picked
const toUpload = new Map<string, File>(); // video id → file waiting to go to the server (phone / browser app)
const blobUrls = new Map<string, string>();

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('animal-care-clinic-videos', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('files');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbDo<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  try {
    const db = await idb();
    return await new Promise<T | null>((resolve) => {
      const r = fn(db.transaction('files', mode).objectStore('files'));
      r.onsuccess = () => resolve(r.result ?? null);
      r.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

function pickInBrowser(): Promise<PickedVideo | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = `${VIDEO_EXTENSIONS.map((e) => `.${e}`).join(',')},video/*`;
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f) return resolve(null);
      const handle = crypto.randomUUID();
      chosen.set(handle, f);
      resolve({ handle, name: f.name, size: f.size, mime: f.type || 'video/mp4' });
    };
    input.click();
  });
}

// ---------------------------------------------------------------- what the screens use
export async function pickVideo(): Promise<PickedVideo | null> {
  return desktop ? desktop.videoPick() : pickInBrowser();
}

/** Keep the chosen file as video `id` on this device (or, on a phone, until it is uploaded). */
export async function keepVideo(id: string, picked: PickedVideo): Promise<void> {
  if (desktop) {
    if (!(await desktop.videoStore(id, picked.handle))) throw new Error('COPY_FAILED');
  } else {
    const f = chosen.get(picked.handle);
    if (!f) throw new Error('COPY_FAILED');
    chosen.delete(picked.handle);
    if (keepsCopies) await idbDo('readwrite', (s) => s.put(f, id));
    else toUpload.set(id, f);
  }
  await refreshLocal();
}

async function refreshLocal() {
  let ids: string[] = [];
  if (desktop) ids = await desktop.videoList();
  else if (keepsCopies) ids = ((await idbDo('readonly', (s) => s.getAllKeys())) ?? []).map(String);
  const prev = state.local;
  if (ids.length !== prev.size || ids.some((i) => !prev.has(i))) patch({ local: new Set(ids) });
}

/** A URL the <video> element can play, or null if the file is neither here nor reachable on the server. */
export async function videoSrc(id: string): Promise<string | null> {
  if (state.local.has(id)) {
    if (desktop) return `clinic-video://v/${id}`;
    const cached = blobUrls.get(id);
    if (cached) return cached;
    const blob = await idbDo<Blob>('readonly', (s) => s.get(id) as IDBRequest<Blob>);
    if (blob) {
      const url = URL.createObjectURL(blob);
      blobUrls.set(id, url);
      return url;
    }
  }
  const url = serverUrl();
  const token = sessionToken();
  // A <video> element can't send the sign-in header, so the token goes in the address (as for the live socket).
  if (url && token && state.server?.has(id)) return `${url}/api/videos/${encodeURIComponent(id)}?token=${encodeURIComponent(token)}`;
  return null;
}

/**
 * Videos that come with the app: the lab module guides (docs/how-to/, recorded by npm run lab-video), one file per
 * language. Not in help_videos, so nobody can remove them; the desktop app plays its own copy (clinic-video://builtin/,
 * extraResources in package.json), the phone / browser app streams it from the clinic server (/how-to/<file>).
 */
export const BUILTIN_VIDEOS = [
  { key: 'labGuide', category: 'LAB' as VideoCategory, files: { ar: 'lab-module-guide-ar.mp4', en: 'lab-module-guide-en.mp4' } },
];
export type BuiltinVideo = (typeof BUILTIN_VIDEOS)[number];
/** Where a built-in video plays from; null in the browser prototype (no server, nothing shipped). */
export function builtinSrc(file: string): string | null {
  if (desktop) return `clinic-video://builtin/${file}`;
  if (__CLOUD__) return `/how-to/${file}`;
  return null;
}
export const hasBuiltinVideos = !!desktop || __CLOUD__;

/** Free this device's copy (the video was taken off the list). */
export async function forgetVideo(id: string) {
  if (desktop) await desktop.videoRemove(id);
  else if (keepsCopies) await idbDo('readwrite', (s) => s.delete(id));
  toUpload.delete(id);
  const u = blobUrls.get(id);
  if (u) URL.revokeObjectURL(u);
  blobUrls.delete(id);
  await refreshLocal();
}

/** Desktop: open the file in the computer's own player (for a format the app can't play). */
export async function openInPlayer(id: string): Promise<true | string> {
  return desktop ? desktop.videoOpenExternal(id) : 'desktop only';
}

/** Is a file waiting on this phone/browser to be uploaded (lost if the page is closed first)? */
export const waitingUpload = (id: string) => toUpload.has(id);

// ---------------------------------------------------------------- moving files to / from the clinic server
function putFromBrowser(url: string, token: string, id: string, file: File): Promise<{ ok: boolean; status: number }> {
  return new Promise((resolve) => {
    const x = new XMLHttpRequest();
    x.open('PUT', `${url}/api/videos/${encodeURIComponent(id)}`);
    x.setRequestHeader('Authorization', `Bearer ${token}`);
    x.setRequestHeader('Content-Type', file.type || 'video/mp4');
    x.upload.onprogress = (e) => setTransfer(id, { dir: 'up', done: e.loaded, total: e.total || file.size });
    x.onload = () => resolve({ ok: x.status >= 200 && x.status < 300, status: x.status });
    x.onerror = () => resolve({ ok: false, status: 0 });
    x.send(file);
  });
}

async function upload(id: string, url: string, token: string) {
  setTransfer(id, { dir: 'up', done: 0, total: 0 });
  try {
    const file = toUpload.get(id);
    const r = desktop ? await desktop.videoUpload(id, url, token) : file ? await putFromBrowser(url, token, id, file) : { ok: false, status: 0 };
    if (r.ok) {
      toUpload.delete(id);
      setFailed(id, null);
      const server = new Map(state.server ?? []);
      server.set(id, file?.size ?? 0);
      patch({ server });
    } else setFailed(id, r.status === 413 ? 'TOO_LARGE' : r.status === 403 ? 'ADMIN_ONLY' : r.status ? `HTTP ${r.status}` : 'OFFLINE');
  } finally {
    setTransfer(id, null);
  }
}

async function download(id: string, name: string, url: string, token: string) {
  if (!desktop) return;
  setTransfer(id, { dir: 'down', done: 0, total: 0 });
  try {
    await desktop.videoDownload(id, name, url, token);
  } finally {
    setTransfer(id, null);
    await refreshLocal();
  }
}

let running = false;
let again = false;
/**
 * Bring this device's video files in line with the list: free the copies of videos taken off it, and (with a
 * clinic server) upload what only this device has, then download what it lacks (desktop). One file at a time.
 */
export async function syncVideos(): Promise<void> {
  if (running) {
    again = true;
    return;
  }
  running = true;
  try {
    await refreshLocal();
    const rows = listHelpVideos(true);
    for (const v of rows) if (v.status !== 'ACTIVE' && (state.local.has(v.id) || toUpload.has(v.id))) await forgetVideo(v.id);
    const url = serverUrl();
    const token = sessionToken();
    if (!url || !token || !isOnlineLinked()) {
      if (state.server) patch({ server: null });
      return;
    }
    const r = await apiCall<{ videos: Record<string, number> }>('/api/videos');
    patch({ server: new Map(Object.entries(r.videos)) });
    // A record still waiting to be sent: its file can't go up before it.
    const queued = new Set(all<{ row_id: string }>("SELECT row_id FROM sync_outbox WHERE tbl = 'help_videos'").map((x) => x.row_id));
    for (const v of rows) {
      if (v.status !== 'ACTIVE' || queued.has(v.id)) continue;
      const onServer = state.server?.has(v.id);
      if (!onServer && (state.local.has(v.id) || toUpload.has(v.id))) await upload(v.id, url, token);
      else if (onServer && desktop && !state.local.has(v.id)) await download(v.id, v.file_name, url, token);
    }
  } catch {
    /* offline or signed out: the next sync tries again */
  } finally {
    running = false;
    if (again) {
      again = false;
      void syncVideos();
    }
  }
}

// After every sync, and when another device has uploaded a video.
onSynced(() => void syncVideos());
onLive((m) => {
  if (m.type === 'videos') void syncVideos();
});
desktop?.onVideoProgress((p) => {
  if (state.transfers.has(p.id)) setTransfer(p.id, { dir: p.dir, done: p.done, total: p.total });
});
