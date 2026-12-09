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
  setAllowUnsigned: on => call('setAllowUnsigned', on === true),
  addFiles: () => call('addFiles'),
  reloadGame: () => call('reloadGame'),
  restartApp: () => call('restartApp'),
  uninstall: () => call('uninstall'),
  proposeSettings: () => call('proposeSettings'),
  applySettings: () => call('applySettings'),
  undoSettings: () => call('undoSettings'),
  // fn() is called whenever themes, packs, mods or the game window change.
  onChanged: fn => {
    if (typeof fn !== 'function') return;
    ipcRenderer.on('launcher:changed', () => { try { fn(); } catch {} });
  },
});
