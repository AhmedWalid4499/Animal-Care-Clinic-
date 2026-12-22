// Platform bridge: the desktop app (Electron preload, Windows/macOS) or the browser prototype.
type Filter = { name: string; extensions: string[] };

// Mirrors `state` in electron/updater.cjs.
export interface UpdateState {
  current: string;
  auto: boolean;
  supported: boolean;
  reason: null | 'dev' | 'portable' | 'mac-move' | 'mac-permission' | 'platform' | 'web';
  status: 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'error';
  version: string | null;
  progress: number;
  error: string | null;
  releasesUrl: string;
  appPath?: string | null;
}

/** What the desktop app found when it asked a server address directly (electron/certs.cjs). */
export interface ServerProbe { ok: boolean; status?: number; code?: string }

interface DesktopBridge {
  config(): Promise<{ seedDemo: boolean; dataDir: string; dbPath: string; backupDir: string; exportDir: string; version: string; platform: string; deviceName?: string }>;
  backupNow(label: string): Promise<string | null>;
  showWindow(): Promise<void>;
  isForeground(): Promise<boolean>;
  getBackground(): Promise<boolean>;
  setBackground(on: boolean): Promise<boolean>;
  loginItemStatus(): Promise<string | null>;
  openLoginItemsSettings(): Promise<void>;
  exportFile(name: string, bytes: Uint8Array): Promise<string>;
  showItem(file: string): Promise<void>;
  loadDb(): Promise<Uint8Array | null>;
  saveDb(bytes: Uint8Array): Promise<boolean>;
  saveFile(name: string, bytes: Uint8Array, filters?: Filter[]): Promise<boolean>;
  pickFile(filters?: Filter[]): Promise<{ name: string; bytes: Uint8Array } | null>;
  openFile(name: string, bytes: Uint8Array): Promise<true | string>;
  openExternal(url: string): Promise<void>;
  showDataFolder(): Promise<void>;
  print(): Promise<void>;
  savePdf(name: string, pageSize: 'A4' | 'A5'): Promise<string | null>;
  pdf(pageSize: 'A4' | 'A5'): Promise<Uint8Array | null>;
  probe(url: string): Promise<ServerProbe>;
  micAccess(): Promise<'granted' | 'denied'>;
  attention(kind: 'call' | 'message'): Promise<void>;
  setBadge(n: number): Promise<void>;
  updateGet(): Promise<UpdateState>;
  updateCheck(): Promise<UpdateState>;
  updateInstall(): Promise<boolean>;
  updateSetAuto(on: boolean): Promise<UpdateState>;
  updateOpenReleases(): Promise<void>;
  updateMoveToApplications(): Promise<boolean>;
  onUpdateState(cb: (s: UpdateState) => void): () => void;
  // "How to use" videos (src/lib/videos.ts)
  videoPick(): Promise<{ handle: string; name: string; size: number; mime: string } | null>;
  videoStore(id: string, handle: string): Promise<boolean>;
  videoList(): Promise<string[]>;
  videoRemove(id: string): Promise<boolean>;
  videoOpenExternal(id: string): Promise<true | string>;
  videoUpload(id: string, url: string, token: string): Promise<{ ok: boolean; status: number; error?: string }>;
  videoDownload(id: string, name: string, url: string, token: string): Promise<{ ok: boolean; status: number; error?: string }>;
  onVideoProgress(cb: (p: { id: string; dir: 'up' | 'down'; done: number; total: number }) => void): () => void;
}

declare global {
  interface Window {
    clinicDesktop?: DesktopBridge;
  }
  const __WEB_DEMO__: boolean;
}

const desktop = typeof window !== 'undefined' ? window.clinicDesktop : undefined;
export const isDesktop = !!desktop;
/** The desktop bridge itself, for modules with their own platform layer (src/lib/videos.ts). */
export const desktopBridge = desktop;

// ---- which device the web app runs on (cloud build: phone, Chromebook, any browser) ----
export type DeviceKind = 'desktop' | 'chromebook' | 'android' | 'iphone' | 'ipad' | 'browser';
export function detectDevice(ua: string, uaPlatform?: string): Exclude<DeviceKind, 'desktop'> {
  // Chromebooks say "CrOS" in the user agent (kept by Chrome's reduced user agent) and "Chrome OS" in userAgentData.
  if (/\bCrOS\b/.test(ua) || /chrome ?os/i.test(uaPlatform ?? '')) return 'chromebook';
  if (/Android/.test(ua)) return 'android';
  if (/iPhone|iPod/.test(ua)) return 'iphone';
  if (/iPad/.test(ua)) return 'ipad';
  return 'browser';
}
export const deviceKind: DeviceKind =
  desktop ? 'desktop'
  : typeof navigator === 'undefined' ? 'browser'
  : detectDevice(navigator.userAgent, (navigator as { userAgentData?: { platform?: string } }).userAgentData?.platform);
export const isChromebook = deviceKind === 'chromebook';
/** A full-size screen with a keyboard: the desktop app, a Chromebook or a computer's browser (not a phone). */
export const isLaptopLike = deviceKind === 'desktop' || deviceKind === 'chromebook' || deviceKind === 'browser';
const DEVICE_NAMES: Record<DeviceKind, string> = { desktop: 'Desktop app', chromebook: 'Chromebook', android: 'Android phone', iphone: 'iPhone', ipad: 'iPad', browser: 'Browser' };
/** Opened from its own icon (installed web app) rather than in a browser tab. */
export const isInstalledApp = () =>
  typeof window !== 'undefined' &&
  (window.matchMedia?.('(display-mode: standalone)').matches || window.matchMedia?.('(display-mode: window-controls-overlay)').matches || (navigator as { standalone?: boolean }).standalone === true);

// ---- browser fallback (prototype): IndexedDB holds the database bytes ----
const IDB_NAME = 'animal-care-clinic';
// Bump when the demo seed changes so prototype viewers get the new demo data instead of their old copy.
const DEMO_DB_KEY = 'db-v2';
function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbGet(key: string): Promise<Uint8Array | null> {
  try {
    const db = await idb();
    return await new Promise((resolve) => {
      const r = db.transaction('kv').objectStore('kv').get(key);
      r.onsuccess = () => resolve((r.result as Uint8Array) ?? null);
      r.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}
async function idbSet(key: string, value: Uint8Array) {
  try {
    const db = await idb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    /* private window: data lives for this tab only */
  }
}

function download(name: string, bytes: Uint8Array, mime = 'application/octet-stream') {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function pickInBrowser(accept: string): Promise<{ name: string; bytes: Uint8Array } | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return resolve(null);
      resolve({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
    };
    input.click();
  });
}

export const platform = {
  async config() {
    if (desktop) return desktop.config();
    return { seedDemo: __WEB_DEMO__, dataDir: '', dbPath: '', backupDir: '', exportDir: '', version: __APP_VERSION__, platform: deviceKind === 'chromebook' ? 'chromeos' : 'web', deviceName: DEVICE_NAMES[deviceKind] };
  },
  async loadDb() {
    if (desktop) {
      const b = await desktop.loadDb();
      return b ? new Uint8Array(b) : null;
    }
    return idbGet(DEMO_DB_KEY);
  },
  async saveDb(bytes: Uint8Array) {
    if (desktop) await desktop.saveDb(bytes);
    else await idbSet(DEMO_DB_KEY, bytes);
  },
  async saveFile(name: string, bytes: Uint8Array, mime: string, filters?: Filter[]) {
    if (desktop) return desktop.saveFile(name, bytes, filters);
    download(name, bytes, mime);
    return true;
  },
  /** One-click export: desktop writes straight to the Exports folder and returns the full path; web downloads. */
  async exportFile(name: string, bytes: Uint8Array, mime: string): Promise<string> {
    if (desktop) return desktop.exportFile(name, bytes);
    download(name, bytes, mime);
    return name;
  },
  showItem(file: string) {
    desktop?.showItem(file);
  },
  async pickFile(filters: Filter[]) {
    if (desktop) {
      const r = await desktop.pickFile(filters);
      return r ? { name: r.name, bytes: new Uint8Array(r.bytes) } : null;
    }
    return pickInBrowser(filters.flatMap((f) => f.extensions.map((e) => (e === '*' ? '*' : `.${e}`))).join(','));
  },
  async openFile(name: string, bytes: Uint8Array, mime: string) {
    if (desktop) return desktop.openFile(name, bytes);
    const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
    window.open(url, '_blank');
    return true;
  },
  openExternal(url: string) {
    if (desktop) desktop.openExternal(url);
    else window.open(url, '_blank', 'noopener');
  },
  /** Desktop: bring the window back from the tray (a notification was clicked). */
  showWindow() {
    if (desktop) void desktop.showWindow();
    else window.focus();
  },
  /** Is the window on screen and in front? (Hidden in the tray, minimised or behind another app = no.) */
  async isForeground() {
    if (desktop) return desktop.isForeground();
    return !document.hidden && document.hasFocus();
  },
  /** Desktop: keep running in the tray when the window is closed, and start with the computer. */
  async getBackground() {
    return desktop ? desktop.getBackground() : false;
  },
  /** macOS only: 'requires-approval' when the login item waits for the user in System Settings; null elsewhere. */
  async loginItemStatus(): Promise<string | null> {
    return desktop ? desktop.loginItemStatus() : null;
  },
  openLoginItemsSettings() {
    void desktop?.openLoginItemsSettings();
  },
  async setBackground(on: boolean) {
    return desktop ? desktop.setBackground(on) : false;
  },
  /** Desktop: copy the database file into the backups folder now. Browser: no-op. */
  async backupNow(label: string) {
    return desktop ? desktop.backupNow(label) : null;
  },
  showDataFolder() {
    desktop?.showDataFolder();
  },
  print() {
    if (desktop) desktop.print();
    else window.print();
  },
  /**
   * "Save As PDF" for a printed document, named after the client, pet and document (see pdfName).
   * Desktop: renders the page as Print lays it out (A5 or A4) and opens a save dialog → saved path, or null if cancelled.
   * Browser: opens the print dialog with the page title set to the name, which the "Save as PDF"
   * destination uses as the file name → null (the browser does the saving).
   */
  async savePdf(name: string, pageSize: 'A4' | 'A5' = 'A5'): Promise<string | null> {
    if (desktop) return desktop.savePdf(name, pageSize);
    const title = document.title;
    document.title = name;
    const restore = () => {
      document.title = title;
      window.removeEventListener('afterprint', restore);
    };
    window.addEventListener('afterprint', restore);
    window.print();
    setTimeout(restore, 1000);
    return null;
  },
  /** Desktop: why a server address doesn't answer (see electron/certs.cjs probe). Browser: null. */
  async probe(url: string): Promise<ServerProbe | null> {
    return desktop?.probe ? desktop.probe(url) : null;
  },
  /** Desktop: the page on screen as a PDF, laid out as Print does. Browser: not available (null). */
  canPdf: !!desktop,
  async pdf(pageSize: 'A4' | 'A5'): Promise<Uint8Array | null> {
    if (!desktop?.pdf) return null;
    const b = await desktop.pdf(pageSize);
    return b ? new Uint8Array(b) : null;
  },
  /** Before a call: may the app use the microphone? (macOS asks the person the first time.) */
  async micAccess(): Promise<'granted' | 'denied'> {
    return desktop ? desktop.micAccess() : 'granted';
  },
  /** A chat message or a call while the window isn't in front: flash the taskbar / bounce the Dock. */
  attention(kind: 'call' | 'message') {
    if (desktop) void desktop.attention(kind);
  },
  /** Unread chat messages on the app icon (macOS Dock). */
  setBadge(n: number) {
    if (desktop) void desktop.setBadge(n);
  },
};

/** File name for a generated document: "<client> - <pet> - <document>" (no pet part when there is no pet). */
export function pdfName(owner: string | null | undefined, pet: string | null | undefined, doc: string) {
  return [owner, pet, doc].map((s) => (s ?? '').trim()).filter(Boolean).join(' - ') || 'document';
}

const WEB_UPDATE_STATE: UpdateState = {
  current: __APP_VERSION__, auto: false, supported: false, reason: 'web', status: 'idle', version: null, progress: 0, error: null, releasesUrl: '',
};

// Automatic updates — desktop only; the browser prototype reports "not supported".
export const updates = {
  get: (): Promise<UpdateState> => (desktop ? desktop.updateGet() : Promise.resolve(WEB_UPDATE_STATE)),
  check: (): Promise<UpdateState> => (desktop ? desktop.updateCheck() : Promise.resolve(WEB_UPDATE_STATE)),
  install: (): Promise<boolean> => (desktop ? desktop.updateInstall() : Promise.resolve(false)),
  setAuto: (on: boolean): Promise<UpdateState> => (desktop ? desktop.updateSetAuto(on) : Promise.resolve(WEB_UPDATE_STATE)),
  openReleases: () => desktop?.updateOpenReleases(),
  moveToApplications: (): Promise<boolean> => (desktop ? desktop.updateMoveToApplications() : Promise.resolve(false)),
  subscribe: (cb: (s: UpdateState) => void): (() => void) => (desktop ? desktop.onUpdateState(cb) : () => {}),
};
