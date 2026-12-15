// Electron main process — Animal Care Clinic desktop app (Windows and macOS, same code).
// Owns the disk: the SQLite database file, daily backups, file save/open dialogs.
// The renderer (React) never touches Node; it talks to this file through electron/preload.cjs.
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, Tray, nativeImage, Notification, protocol } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const updater = require('./updater.cjs');

const isSmoke = process.argv.includes('--smoke');
const isMac = process.platform === 'darwin';
const seedDemo = process.env.SEED_DEMO === '1' || process.argv.includes('--seed-demo');

// Data lives in %APPDATA%\Animal Care Clinic\ on Windows and ~/Library/Application Support/Animal Care Clinic/ on macOS.
// CLINIC_DATA_DIR overrides it (tests, portable USB use).
const dataDir = process.env.CLINIC_DATA_DIR || path.join(app.getPath('userData'), 'data');
// With an explicit data dir, keep the browser profile (UI language, theme, visit drafts) beside it too.
if (process.env.CLINIC_DATA_DIR) app.setPath('userData', path.join(dataDir, 'profile'));
const dbPath = path.join(dataDir, 'clinic.sqlite');
const backupDir = path.join(dataDir, 'backups');
// "How to use" videos: one file per video (<id>.<ext>), never inside the database (see src/lib/videos.ts).
const videoDir = path.join(dataDir, 'videos');
// One-click exports land here (Documents\Animal Care Clinic\Exports) without a save dialog.
const exportDir = process.env.CLINIC_EXPORT_DIR || path.join(app.getPath('documents'), 'Animal Care Clinic', 'Exports');
const KEEP_BACKUPS = 14;

// Day-first date pickers (dd/mm/yyyy) regardless of the system display language.
app.commandLine.appendSwitch('lang', 'en-GB');

// clinic-video://v/<id> plays a video from the videos folder, with seeking (HTTP ranges). Must be declared before ready.
protocol.registerSchemesAsPrivileged([{ scheme: 'clinic-video', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } }]);

function ensureDirs() {
  fs.mkdirSync(backupDir, { recursive: true });
}

// One copy per day, taken on first launch of the day; keep the last 14.
function dailyBackup() {
  if (!fs.existsSync(dbPath)) return;
  const stamp = new Date().toISOString().slice(0, 10);
  const target = path.join(backupDir, `clinic-${stamp}.sqlite`);
  if (!fs.existsSync(target)) fs.copyFileSync(dbPath, target);
  const files = fs.readdirSync(backupDir).filter((f) => /^clinic-\d{4}-\d{2}-\d{2}\.sqlite$/.test(f)).sort();
  for (const old of files.slice(0, Math.max(0, files.length - KEEP_BACKUPS))) fs.rmSync(path.join(backupDir, old));
}

function writeAtomic(file, bytes) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, bytes);
  fs.renameSync(tmp, file);
}

function isExternal(url) {
  return /^(https?:|mailto:|tel:|whatsapp:)/i.test(url);
}

// ---- background mode: keep running in the tray so notifications keep coming (docs/CLOUD-PLAN.md, Phase 3)
const ICON = path.join(__dirname, '..', 'build', 'icon.png');
const settingsFile = () => path.join(app.getPath('userData'), 'desktop-settings.json');
function readSettings() {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
  } catch {
    return {};
  }
}
function writeSettings(patch) {
  const next = { ...readSettings(), ...patch };
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(next));
}
let background = false; // set when the app is ready (needs userData)
let quitting = false;
let tray = null;
let mainWin = null;
const startHidden = process.argv.includes('--hidden');
app.on('before-quit', () => {
  quitting = true;
});
function showMain() {
  if (!mainWin) return;
  if (mainWin.isMinimized()) mainWin.restore();
  mainWin.show();
  mainWin.focus();
}
function applyLoginItem() {
  // Start with Windows / macOS (hidden, straight to the tray). Only for the installed app.
  if (!app.isPackaged || process.platform === 'linux' || process.env.PORTABLE_EXECUTABLE_DIR) return;
  app.setLoginItemSettings({ openAtLogin: background, openAsHidden: true, args: ['--hidden'] });
}
function syncTray() {
  if (!background) {
    tray?.destroy();
    tray = null;
    return;
  }
  if (tray) return;
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
  tray.setToolTip('Animal Care Clinic');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Animal Care Clinic · فتح', click: showMain },
    { type: 'separator' },
    { label: 'Quit · خروج', click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on('click', showMain);
}
function hideToTray(win) {
  win.hide();
  if (!readSettings().hideNoticeShown && Notification.isSupported()) {
    new Notification({ title: 'Animal Care Clinic', body: 'Still running in the tray; notifications keep coming. · يعمل في الخلفية وتستمر الإشعارات.' }).show();
    writeSettings({ hideNoticeShown: true });
  }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 380,
    minHeight: 600,
    title: 'Animal Care Clinic',
    backgroundColor: '#ffffff',
    autoHideMenuBar: true,
    show: !isSmoke && !startHidden,
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  // wa.me, tel:, mailto: and any web link open in the system (WhatsApp Desktop, browser, dialer).
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isExternal(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) {
      e.preventDefault();
      if (isExternal(url)) shell.openExternal(url);
    }
  });

  win.on('close', (e) => {
    if (!quitting && background) {
      e.preventDefault();
      hideToTray(win);
    }
  });

  win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  return win;
}

// ---- "How to use" videos ---------------------------------------------------------------------
const VIDEO_ID = /^[A-Za-z0-9-]{8,64}$/;
const VIDEO_EXTS = ['mp4', 'm4v', 'mov', 'webm', 'mkv', 'ogv', 'avi'];
// Chromium plays H.264 .mov/.m4v files when told they are MP4.
const VIDEO_MIME = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', webm: 'video/webm', mkv: 'video/x-matroska', ogv: 'video/ogg', avi: 'video/x-msvideo' };
const videoExt = (name) => {
  const e = path.extname(String(name || '')).slice(1).toLowerCase();
  return VIDEO_EXTS.includes(e) ? e : 'mp4';
};
function videoFile(id) {
  if (!VIDEO_ID.test(String(id))) return null;
  if (!fs.existsSync(videoDir)) return null;
  const f = fs.readdirSync(videoDir).find((n) => n.startsWith(`${id}.`) && !n.endsWith('.part') && VIDEO_EXTS.includes(n.slice(id.length + 1)));
  return f ? path.join(videoDir, f) : null;
}
/** Parse "bytes=a-b" against a size: {start,end} | null (no/invalid range) | 'bad' (unsatisfiable). */
function byteRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || '').trim());
  if (!m || (!m[1] && !m[2])) return null;
  let start;
  let end;
  if (m[1]) {
    start = Number(m[1]);
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  } else {
    start = Math.max(0, size - Number(m[2]));
    end = size - 1;
  }
  return start >= size || start > end ? 'bad' : { start, end };
}
function serveVideo(req) {
  const id = new URL(req.url).pathname.replace(/^\/+/, '');
  const file = videoFile(id);
  if (!file) return new Response('not found', { status: 404 });
  const size = fs.statSync(file).size;
  const headers = { 'Content-Type': VIDEO_MIME[videoExt(file)], 'Accept-Ranges': 'bytes' };
  const r = byteRange(req.headers.get('range'), size);
  if (r === 'bad') return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } });
  if (r) {
    return new Response(Readable.toWeb(fs.createReadStream(file, r)), {
      status: 206,
      headers: { ...headers, 'Content-Range': `bytes ${r.start}-${r.end}/${size}`, 'Content-Length': String(r.end - r.start + 1) },
    });
  }
  return new Response(Readable.toWeb(fs.createReadStream(file)), { status: 200, headers: { ...headers, 'Content-Length': String(size) } });
}

const pickedVideos = new Map(); // handle → path chosen in the file dialog (the renderer never sees or sends a path)
const videoTransfers = new Set(); // ids being uploaded or downloaded
function progressReporter(sender, id, dir, total) {
  let done = 0;
  let last = 0;
  return new Transform({
    transform(chunk, _enc, cb) {
      done += chunk.length;
      const now = Date.now();
      if (now - last > 250 || done === total) {
        last = now;
        if (!sender.isDestroyed()) sender.send('video:progress', { id, dir, done, total });
      }
      cb(null, chunk);
    },
  });
}
const validServer = (url) => typeof url === 'string' && /^https?:\/\/[^\s/]+(:\d+)?$/i.test(url);

// ---- IPC -------------------------------------------------------------------------------------
ipcMain.handle('app:config', () => ({
  seedDemo,
  dataDir,
  dbPath,
  backupDir,
  exportDir,
  version: app.getVersion(),
  platform: process.platform,
  deviceName: os.hostname(),
}));

// A named copy of the database right now (e.g. before this laptop joins a clinic server and its local
// records are replaced by the clinic's).
ipcMain.handle('db:backupNow', (_e, label) => {
  if (!fs.existsSync(dbPath)) return null;
  fs.mkdirSync(backupDir, { recursive: true });
  const safe = String(label || 'manual').replace(/[^a-z0-9-]/gi, '_').slice(0, 40);
  const target = path.join(backupDir, `clinic-${safe}-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`);
  fs.copyFileSync(dbPath, target);
  return target;
});

ipcMain.handle('app:showWindow', () => showMain());
ipcMain.handle('app:isForeground', () => !!mainWin && mainWin.isVisible() && !mainWin.isMinimized() && mainWin.isFocused());
ipcMain.handle('app:getBackground', () => background);
ipcMain.handle('app:setBackground', (_e, on) => {
  background = !!on;
  writeSettings({ background });
  syncTray();
  applyLoginItem();
  return background;
});

ipcMain.handle('db:load', () => (fs.existsSync(dbPath) ? fs.readFileSync(dbPath) : null));

ipcMain.handle('db:save', (_e, bytes) => {
  writeAtomic(dbPath, Buffer.from(bytes));
  return true;
});

ipcMain.handle('file:save', async (e, { name, bytes, filters }) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    defaultPath: path.join(app.getPath('documents'), name),
    filters: filters || [{ name: 'All files', extensions: ['*'] }],
  });
  if (canceled || !filePath) return false;
  fs.writeFileSync(filePath, Buffer.from(bytes));
  return true;
});

ipcMain.handle('file:export', (_e, { name, bytes }) => {
  fs.mkdirSync(exportDir, { recursive: true });
  const file = path.join(exportDir, name.replace(/[\\/:*?"<>|]/g, '_'));
  writeAtomic(file, Buffer.from(bytes));
  return file;
});

ipcMain.handle('shell:showItem', (_e, file) => {
  if (typeof file === 'string' && file.startsWith(exportDir)) shell.showItemInFolder(file);
});

ipcMain.handle('file:pick', async (e, { filters }) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const { canceled, filePaths } = await dialog.showOpenDialog(win, { properties: ['openFile'], filters });
  if (canceled || !filePaths[0]) return null;
  return { name: path.basename(filePaths[0]), bytes: fs.readFileSync(filePaths[0]) };
});

// Attachments are stored inside the database; to view one we write a temp copy and let the OS open it.
ipcMain.handle('file:open', async (_e, { name, bytes }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-'));
  const file = path.join(dir, name.replace(/[\\/:*?"<>|]/g, '_'));
  fs.writeFileSync(file, Buffer.from(bytes));
  const err = await shell.openPath(file);
  return err || true;
});

// Videos: choose a file, keep it in the videos folder, upload it to / download it from the clinic server.
ipcMain.handle('video:pick', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const { canceled, filePaths } = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Video', extensions: VIDEO_EXTS }] });
  if (canceled || !filePaths[0]) return null;
  const handle = crypto.randomUUID();
  pickedVideos.set(handle, filePaths[0]);
  const ext = videoExt(filePaths[0]);
  return { handle, name: path.basename(filePaths[0]), size: fs.statSync(filePaths[0]).size, mime: VIDEO_MIME[ext] };
});
ipcMain.handle('video:store', async (_e, { id, handle }) => {
  const src = pickedVideos.get(handle);
  if (!src || !VIDEO_ID.test(String(id))) return false;
  fs.mkdirSync(videoDir, { recursive: true });
  const target = path.join(videoDir, `${id}.${videoExt(src)}`);
  await fs.promises.copyFile(src, `${target}.part`);
  fs.renameSync(`${target}.part`, target);
  pickedVideos.delete(handle);
  return true;
});
ipcMain.handle('video:list', () => {
  if (!fs.existsSync(videoDir)) return [];
  return fs.readdirSync(videoDir).filter((n) => !n.endsWith('.part')).map((n) => n.split('.')[0]).filter((id) => VIDEO_ID.test(id));
});
ipcMain.handle('video:remove', (_e, id) => {
  const file = videoFile(id);
  if (file) fs.rmSync(file, { force: true });
  return true;
});
ipcMain.handle('video:openExternal', async (_e, id) => {
  const file = videoFile(id);
  return file ? (await shell.openPath(file)) || true : 'not on this computer';
});
ipcMain.handle('video:upload', async (e, { id, url, token }) => {
  const file = videoFile(id);
  if (!file || !validServer(url) || typeof token !== 'string' || videoTransfers.has(id)) return { ok: false, status: 0 };
  videoTransfers.add(id);
  try {
    const size = fs.statSync(file).size;
    const body = fs.createReadStream(file).pipe(progressReporter(e.sender, id, 'up', size));
    const r = await fetch(`${url}/api/videos/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': VIDEO_MIME[videoExt(file)] },
      body: Readable.toWeb(body),
      duplex: 'half',
    });
    return { ok: r.ok, status: r.status };
  } catch (err) {
    return { ok: false, status: 0, error: String(err && err.message) };
  } finally {
    videoTransfers.delete(id);
  }
});
ipcMain.handle('video:download', async (e, { id, name, url, token }) => {
  if (!VIDEO_ID.test(String(id)) || !validServer(url) || typeof token !== 'string' || videoTransfers.has(id)) return { ok: false, status: 0 };
  if (videoFile(id)) return { ok: true, status: 200 };
  videoTransfers.add(id);
  const target = path.join(videoDir, `${id}.${videoExt(name)}`);
  try {
    const r = await fetch(`${url}/api/videos/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!r.ok || !r.body) return { ok: false, status: r.status };
    fs.mkdirSync(videoDir, { recursive: true });
    const total = Number(r.headers.get('content-length')) || 0;
    await pipeline(Readable.fromWeb(r.body), progressReporter(e.sender, id, 'down', total), fs.createWriteStream(`${target}.part`));
    fs.renameSync(`${target}.part`, target);
    return { ok: true, status: 200 };
  } catch (err) {
    fs.rmSync(`${target}.part`, { force: true });
    return { ok: false, status: 0, error: String(err && err.message) };
  } finally {
    videoTransfers.delete(id);
  }
});

ipcMain.handle('shell:external', (_e, url) => {
  if (isExternal(url)) shell.openExternal(url);
});

ipcMain.handle('shell:showData', () => shell.openPath(dataDir));

ipcMain.handle('app:print', (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  win.webContents.print({ printBackground: true });
});

// Minimal macOS menu: app (About/Hide/Quit), Edit (copy/paste/undo in text fields), Window. No reload/devtools.
function macMenu() {
  return [
    { role: 'appMenu' },
    { role: 'editMenu' },
    {
      label: 'File',
      submenu: [
        {
          label: 'Print…',
          accelerator: 'CmdOrCtrl+P',
          click: (_item, win) => win && win.webContents.print({ printBackground: true }),
        },
        { type: 'separator' },
        { role: 'close' },
      ],
    },
    { role: 'windowMenu' },
  ];
}

// ---- lifecycle -------------------------------------------------------------------------------
if (!app.requestSingleInstanceLock() && !isSmoke) {
  app.quit();
} else {
  app.whenReady().then(() => {
    ensureDirs();
    dailyBackup();
    protocol.handle('clinic-video', serveVideo);
    updater.init({ dataDir, dbPath, backupDir, noAutoCheck: isSmoke });
    // Windows: no menu bar. macOS always shows one, and without it ⌘C/⌘V/⌘Z/⌘A/⌘Q stop working.
    Menu.setApplicationMenu(isMac ? Menu.buildFromTemplate(macMenu()) : null);
    if (process.platform === 'win32') app.setAppUserModelId('com.animalcareclinic.tracker'); // needed for Windows notifications
    background = !isSmoke && process.env.CLINIC_BACKGROUND !== '0' && (readSettings().background ?? true);
    const win = createWindow();
    mainWin = win;
    syncTray();
    applyLoginItem();
    if (isSmoke) {
      // CI check: load the UI, wait for the login screen, exit 0.
      win.webContents.once('did-finish-load', () => {
        setTimeout(() => {
          win.webContents
            .executeJavaScript('document.body.innerText.length')
            .then((n) => app.exit(n > 0 ? 0 : 2))
            .catch(() => app.exit(3));
        }, 4000);
      });
    }
  });
  app.on('second-instance', () => showMain());
  app.on('activate', () => showMain()); // macOS: Dock icon click brings the hidden window back
  app.on('window-all-closed', () => app.quit());
}
