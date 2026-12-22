'use strict';
/* The launcher page's preload (sandboxed). It gives the page one object,
   window.launcher, with a fixed set of calls to the app (main.js,
   registerLauncherIpc) and nothing else: no ipcRenderer, no Node. main.js
   answers only the launcher page in the launcher's own windows, and checks
   every argument again. */
const { contextBridge, ipcRenderer } = require('electron');

const call = (channel, ...args) => ipcRenderer.invoke('launcher:' + channel, ...args);
const idOrNull = v => (typeof v === 'string' ? v : null);
const id = v => String(v);

contextBridge.exposeInMainWorld('launcher', {
  state: () => call('state'),
  play: () => call('play'),
  setTheme: themeId => call('setTheme', idOrNull(themeId)),
  setSoundPack: packId => call('setSoundPack', idOrNull(packId)),
  setModEnabled: (modId, on) => call('setModEnabled', id(modId), on === true),
  removeMod: modId => call('removeMod', id(modId)),
  removeTheme: themeId => call('removeTheme', id(themeId)),
  removeSoundPack: packId => call('removeSoundPack', id(packId)),
  setAllowUnsigned: on => call('setAllowUnsigned', on === true),
  // Developer mode and this PC's signing key: the key itself never comes
  // here (main.js copies it to the clipboard after its own warning).
  setDeveloperMode: on => call('setDeveloperMode', on === true),
  copySigningKey: () => call('copySigningKey'),
  newSigningKey: () => call('newSigningKey'),
  setAutoUpdate: (which, on) => call('setAutoUpdate', ['optimizations', 'mods', 'looks'].includes(which) ? which : 'mods', on === true),
  downloadIndexMod: modId => call('downloadIndexMod', id(modId)),
  downloadIndexLook: (kind, lookId) => call('downloadIndexLook', kind === 'pack' ? 'pack' : 'theme', id(lookId)),
  addFiles: () => call('addFiles'),
  reloadGame: () => call('reloadGame'),
  restartApp: () => call('restartApp'),
  uninstall: () => call('uninstall'),
  // The loader's own update (home screen): main.js asks first, then downloads and swaps.
  updateLoader: () => call('updateLoader'),
  openLoaderDownloadPage: () => call('openLoaderDownloadPage'),
  proposeSettings: () => call('proposeSettings'),
  applySettings: () => call('applySettings'),
  undoSettings: () => call('undoSettings'),
  setView: view => call('setView', String(view)),
  // fn() is called whenever themes, packs, mods or the game window change.
  onChanged: fn => {
    if (typeof fn !== 'function') return;
    ipcRenderer.on('launcher:changed', () => { try { fn(); } catch {} });
  },
  // fn() when the app wants Browse mods shown (a share link for a mod the player lacks).
  onOpenBrowse: fn => {
    if (typeof fn !== 'function') return;
    ipcRenderer.on('launcher:open-browse', () => { try { fn(); } catch {} });
  },
});
