// Narrow, typed bridge between the React UI and the main process. Nothing else from Node is exposed.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('clinicDesktop', {
  config: () => ipcRenderer.invoke('app:config'),
  loadDb: () => ipcRenderer.invoke('db:load'),
  saveDb: (bytes) => ipcRenderer.invoke('db:save', bytes),
  saveFile: (name, bytes, filters) => ipcRenderer.invoke('file:save', { name, bytes, filters }),
  exportFile: (name, bytes) => ipcRenderer.invoke('file:export', { name, bytes }),
  showItem: (file) => ipcRenderer.invoke('shell:showItem', file),
  pickFile: (filters) => ipcRenderer.invoke('file:pick', { filters }),
  openFile: (name, bytes) => ipcRenderer.invoke('file:open', { name, bytes }),
  openExternal: (url) => ipcRenderer.invoke('shell:external', url),
  showDataFolder: () => ipcRenderer.invoke('shell:showData'),
  backupNow: (label) => ipcRenderer.invoke('db:backupNow', label),
  showWindow: () => ipcRenderer.invoke('app:showWindow'),
  isForeground: () => ipcRenderer.invoke('app:isForeground'),
  getBackground: () => ipcRenderer.invoke('app:getBackground'),
  setBackground: (on) => ipcRenderer.invoke('app:setBackground', !!on),
  loginItemStatus: () => ipcRenderer.invoke('app:loginItemStatus'),
  openLoginItemsSettings: () => ipcRenderer.invoke('app:openLoginItemsSettings'),
  print: () => ipcRenderer.invoke('app:print'),
  savePdf: (name, pageSize) => ipcRenderer.invoke('pdf:save', { name: String(name), pageSize: pageSize === 'A4' ? 'A4' : 'A5' }),
  pdf: (pageSize) => ipcRenderer.invoke('app:pdf', pageSize),
  probe: (url) => ipcRenderer.invoke('app:probe', url),
  // Chat and voice calls (Phase 7)
  micAccess: () => ipcRenderer.invoke('media:mic'),
  attention: (kind) => ipcRenderer.invoke('app:attention', kind === 'call' ? 'call' : 'message'),
  setBadge: (n) => ipcRenderer.invoke('app:badge', Number(n) || 0),
  // "How to use" videos (files in the data folder, played through clinic-video://v/<id>)
  videoPick: () => ipcRenderer.invoke('video:pick'),
  videoStore: (id, handle) => ipcRenderer.invoke('video:store', { id, handle }),
  videoList: () => ipcRenderer.invoke('video:list'),
  videoRemove: (id) => ipcRenderer.invoke('video:remove', id),
  videoOpenExternal: (id) => ipcRenderer.invoke('video:openExternal', id),
  videoUpload: (id, url, token) => ipcRenderer.invoke('video:upload', { id, url, token }),
  videoDownload: (id, name, url, token) => ipcRenderer.invoke('video:download', { id, name, url, token }),
  onVideoProgress: (cb) => {
    const fn = (_e, p) => cb(p);
    ipcRenderer.on('video:progress', fn);
    return () => ipcRenderer.removeListener('video:progress', fn);
  },
  // Automatic updates (electron/updater.cjs)
  updateGet: () => ipcRenderer.invoke('update:get'),
  updateCheck: () => ipcRenderer.invoke('update:check'),
  updateInstall: () => ipcRenderer.invoke('update:install'),
  updateSetAuto: (on) => ipcRenderer.invoke('update:setAuto', !!on),
  updateOpenReleases: () => ipcRenderer.invoke('update:openReleases'),
  updateMoveToApplications: () => ipcRenderer.invoke('update:moveToApplications'),
  onUpdateState: (cb) => {
    const fn = (_e, st) => cb(st);
    ipcRenderer.on('update:state', fn);
    return () => ipcRenderer.removeListener('update:state', fn);
  },
});
