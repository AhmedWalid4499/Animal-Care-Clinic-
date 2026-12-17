// "How to use" videos on the clinic server (change request, 15 Dec 2026). The help_videos rows sync like any
// table; each video file lives here on the volume, next to the X-rays (FILES_DIR/videos/<clinic>/<id>).
// Uploads stream straight to disk (a video can be hundreds of MB), and playback supports HTTP ranges so a phone
// can seek without downloading the whole file. Videos are not in the nightly backup: the Admin keeps the
// originals, and every desktop app keeps a copy.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { filesDir } from './files.mjs';

export const MAX_VIDEO = Number(process.env.MAX_VIDEO_MB || 1024) * 1024 * 1024;
const dirOf = (clinicId) => path.join(filesDir(), 'videos', clinicId);
const fileOf = (clinicId, id) => path.join(dirOf(clinicId), id);

export const hasVideo = (clinicId, id) => fs.existsSync(fileOf(clinicId, id));

/** Ids of the videos whose files are here, with their sizes. */
export function videoSizes(clinicId) {
  const dir = dirOf(clinicId);
  if (!fs.existsSync(dir)) return {};
  const out = {};
  for (const n of fs.readdirSync(dir)) if (!n.endsWith('.tmp')) out[n] = fs.statSync(path.join(dir, n)).size;
  return out;
}

/** Stream the request body into the video's file (replacing it). Rejects with status 413 over the limit. */
export async function saveVideo(clinicId, id, req, max = MAX_VIDEO) {
  const file = fileOf(clinicId, id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  let size = 0;
  const limit = new Transform({
    transform(chunk, _enc, cb) {
      size += chunk.length;
      if (size > max) cb(Object.assign(new Error(`video larger than ${Math.round(max / 1048576)} MB`), { status: 413 }));
      else cb(null, chunk);
    },
  });
  try {
    await pipeline(req, limit, fs.createWriteStream(tmp));
    if (!size) throw Object.assign(new Error('empty video'), { status: 400 });
    fs.renameSync(tmp, file);
    return size;
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

/** Remove the files of videos the Admin took off the list (or that no longer have a record). */
export function pruneVideos(clinicId, activeIds) {
  const dir = dirOf(clinicId);
  if (!fs.existsSync(dir)) return 0;
  let n = 0;
  for (const name of fs.readdirSync(dir)) {
    if (name.endsWith('.tmp') || activeIds.has(name)) continue;
    fs.rmSync(path.join(dir, name), { force: true });
    n++;
  }
  return n;
}

// Built-in videos (the lab module guides in docs/how-to/, 15 Dec 2026): part of the code, served to anyone signed in
// or not at /how-to/<file> (they show only the demo clinic). Only the .mp4 files of that folder.
const BUILTIN_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'how-to');
const BUILTIN_NAME = /^[a-z0-9][a-z0-9-]*\.mp4$/;
/** Answer GET/HEAD /how-to/<file>; false if it isn't one of the built-in videos. */
export function sendBuiltinVideo(req, res, name) {
  if (!BUILTIN_NAME.test(name) || (req.method !== 'GET' && req.method !== 'HEAD')) return false;
  const file = path.join(BUILTIN_DIR, name);
  if (!fs.existsSync(file)) return false;
  sendFile(req, res, file, 'video/mp4', { 'Cache-Control': 'public, max-age=86400' });
  return true;
}

/** Send the file, or the byte range the player asked for. */
export function sendVideo(req, res, clinicId, id, mime, headers) {
  sendFile(req, res, fileOf(clinicId, id), mime, headers);
}
function sendFile(req, res, file, mime, headers) {
  const size = fs.statSync(file).size;
  const base = { 'Content-Type': mime || 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff', ...headers };
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || '').trim());
  if (m && (m[1] || m[2])) {
    let start;
    let end;
    if (m[1]) {
      start = Number(m[1]);
      end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    } else {
      start = Math.max(0, size - Number(m[2]));
      end = size - 1;
    }
    if (start >= size || start > end) {
      res.writeHead(416, { ...base, 'Content-Range': `bytes */${size}` });
      return res.end();
    }
    res.writeHead(206, { ...base, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
    if (req.method === 'HEAD') return res.end();
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...base, 'Content-Length': size });
  if (req.method === 'HEAD') return res.end();
  return fs.createReadStream(file).pipe(res);
}
