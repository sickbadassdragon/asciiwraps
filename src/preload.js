'use strict';
/* The main window's preload. It runs in its own isolated world before the
   page's scripts; the page cannot see or call it. Six jobs, nothing else:

   1. The app's own Ctrl+Shift shortcuts. Its listener on the window is the
      first to see a key press. A press of exactly Ctrl+Shift+<one of the
      app's keys> (no Alt, no Meta) is kept from the page, with its release,
      and the app is told which key; every other key event is left alone and
      never leaves the page.

   2. Files dropped onto the window. Only drags that carry files (their
      dataTransfer.types includes "Files") are looked at; the game's own drag
      and drop (items, never files) is left alone. A dropped file never opens
      in the window. The paths of dropped .theme, .asciisound, .zip and
      .asciimod files and of dropped folders go to the app, which checks them
      again and asks before installing anything.

   3. The bridge for script mods (scriptmods.js, scriptmod-runtime.js). The
      app passes the installed mods' ids and isolated world ids in
      --asciiwraps-scriptmods=; each world gets its own __asciimodBridge,
      with that mod's id built in, so one mod can never ask in another's
      name, and the game's own world gets nothing. The mod's prelude takes
      it and deletes the global. Every call goes to the app's broker
      (mod-broker.js), which checks the mod, its signature and the address
      again; a mod that is off, unapproved or unsigned gets an error
      (storage, asciimod:storage, is for every mod that runs, signed or not;
      share links, asciimod:share-*, only for an official mod that declares
      "share"). The global is a function that gives the bridge once, to the prelude,
      and null after that.

   4. Photos from the screenshot-camera mod
      (builtin-mods/screenshot-camera/CAMERA.md):
      on the game page only, window.__asciiwrapsPhoto.save(bytes) in the
      page's main world (the mod's page script runs there) hands PNG bytes to
      the app's one photo channel (photo-save.js), which checks the sender,
      that screenshot-camera runs and that the bytes are a whole PNG, and writes it
      into Pictures\Asciilands under a name of its own. Nothing else.

   5. The screenshot camera's keys (screenshot-camera 1.1.0). While the camera
      is up its keys are its own, even those bound to the game's world
      controls, which may see a key before the camera does. The mod's page
      script lists them in the data-asciiwraps-camera-keys attribute of the
      page's root element (only while the camera is up). A listed key with no
      Ctrl, Alt or Meta held, outside a text field, is kept from the page here,
      with its release, and handed back to the page as an
      asciiwraps-camera-key event on the document (the code and whether it
      repeats in the data-asciiwraps-camera-key attribute). Only key codes
      (letters and digits) are taken from the page; nothing goes to the app.

   6. The app's version: on the game page only, window.__asciiwrapsVersion
      (a read-only string such as "1.3.0", from --asciiwraps-version=), which
      the asciiwraps-report system mod adds to the user agent line of
      /fpsreport. Nothing else reads it, and it opens nothing. */
const { ipcRenderer, webUtils, contextBridge } = require('electron');

// ---------------------------------------------------------------- shortcuts
const arg = (process.argv || []).find(a => a.startsWith('--asciiwraps-shortcuts='));
const KEYS = new Set(arg ? arg.slice('--asciiwraps-shortcuts='.length).split(',').filter(Boolean) : ['m']);
const held = new Set();             // codes of kept presses, until released

const keyOf = event => {
  const key = String(event.key || '').toLowerCase();
  if (KEYS.has(key)) return key;
  // With Shift held, a digit's key is its symbol; the code still says which.
  const m = /^(?:Key([A-Z])|Digit([0-9]))$/.exec(event.code || '');
  const byCode = m ? (m[1] || m[2]).toLowerCase() : '';
  return KEYS.has(byCode) ? byCode : '';
};

window.addEventListener('keydown', event => {
  if (!event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey || !event.isTrusted) return;
  const key = keyOf(event);
  if (!key) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  held.add(event.code);
  if (!event.repeat) ipcRenderer.send('asciiwraps-shortcut', key);
}, true);

window.addEventListener('keyup', event => {
  if (!held.has(event.code)) return;
  held.delete(event.code);
  event.preventDefault();
  event.stopImmediatePropagation();
}, true);

window.addEventListener('blur', () => held.clear());

// ---------------------------------------------------------------- the screenshot camera's keys
const cameraHeld = new Set();       // codes of camera presses kept from the page, until released
const cameraKeys = () => {
  const el = document.documentElement;
  const v = el ? el.getAttribute('data-asciiwraps-camera-keys') : null;
  return v ? v.split(' ').filter(k => /^[A-Za-z0-9]{1,24}$/.test(k)) : [];
};
window.addEventListener('keydown', event => {
  if (event.ctrlKey || event.altKey || event.metaKey || !event.isTrusted) return;
  const code = String(event.code || '');
  if (!code || !cameraKeys().includes(code)) return;
  const t = event.target;
  if (t && t.closest && t.closest('input,select,textarea,[contenteditable="true"]')) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  cameraHeld.add(code);
  const el = document.documentElement;
  el.setAttribute('data-asciiwraps-camera-key', code + ' ' + (event.repeat ? 1 : 0));
  document.dispatchEvent(new Event('asciiwraps-camera-key'));
}, true);
window.addEventListener('keyup', event => {
  if (!cameraHeld.has(event.code)) return;
  cameraHeld.delete(event.code);
  event.preventDefault();
  event.stopImmediatePropagation();
}, true);
window.addEventListener('blur', () => cameraHeld.clear());

// ---------------------------------------------------------------- dropped files
const carriesFiles = event => {
  const types = event.dataTransfer && event.dataTransfer.types;
  return !!types && Array.prototype.includes.call(types, 'Files');
};
const INSTALLABLE = /\.(theme|asciisound|zip|asciimod)$/i;

// dragover must be cancelled for a drop to arrive at all; with "copy" the
// pointer shows that something will happen.
const allowDrop = event => {
  if (!carriesFiles(event)) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
};
window.addEventListener('dragenter', allowDrop, true);
window.addEventListener('dragover', allowDrop, true);

window.addEventListener('drop', event => {
  if (!carriesFiles(event)) return;
  event.preventDefault();             // never opened in the window
  const paths = [];
  for (const file of Array.from(event.dataTransfer.files || []).slice(0, 8)) {
    let p = '';
    try { p = webUtils.getPathForFile(file); } catch {}
    // A file the page made itself has no path. A folder has no type and
    // usually no extension; the app looks at what the path really is.
    if (p && (INSTALLABLE.test(p) || !file.type)) paths.push(p);
  }
  if (paths.length) ipcRenderer.send('asciiwraps-install', paths);
}, true);

// ---------------------------------------------------------------- photos
// The screenshot-camera mod saves its photos through the app (photo-save.js checks everything again,
// including that screenshot-camera's game code runs).
if (/^https:\/\/(www\.)?asciilands\.io\/play(?:[/?#]|$)/.test(location.href)) {
  try {
    contextBridge.exposeInMainWorld('__asciiwrapsPhoto', Object.freeze({
      save: bytes => (bytes instanceof Uint8Array ? ipcRenderer.invoke('asciiwraps:save-photo', bytes) : Promise.resolve({ error: 'not bytes' })),
    }));
  } catch (err) { console.error('photo bridge failed:', err && err.message); }
}

// ---------------------------------------------------------------- the app's version
// For the asciiwraps-report system mod's /fpsreport line (job 6 above).
{
  const versionArg = (process.argv || []).find(a => a.startsWith('--asciiwraps-version='));
  const version = versionArg ? versionArg.slice('--asciiwraps-version='.length) : '';
  if (/^[0-9A-Za-z.+-]{1,32}$/.test(version) && /^https:\/\/(www\.)?asciilands\.io\/play(?:[/?#]|$)/.test(location.href)) {
    try { contextBridge.exposeInMainWorld('__asciiwrapsVersion', version); }
    catch (err) { console.error('version for the game page failed:', err && err.message); }
  }
}

// ---------------------------------------------------------------- script mod bridge
const modArg = (process.argv || []).find(a => a.startsWith('--asciiwraps-scriptmods='));
let modList = [];
try { modList = modArg ? JSON.parse(atob(modArg.slice('--asciiwraps-scriptmods='.length))) : []; }
catch { modList = []; }
const themeListeners = new Set();
const socketListeners = new Map();          // mod id -> Set of callbacks
const shareListeners = new Map();           // mod id -> Set of callbacks
const shareMessageListeners = new Map();    // mod id -> Set of callbacks
ipcRenderer.on('asciimod:theme', (_event, id) => {
  for (const fn of themeListeners) { try { fn(typeof id === 'string' ? id : null); } catch {} }
});
ipcRenderer.on('asciimod:socket-event', (_event, modId, socketEvent) => {
  for (const fn of socketListeners.get(modId) || []) { try { fn(socketEvent); } catch {} }
});
// Only "something is waiting for this mod": the mod's prelude then takes it.
ipcRenderer.on('asciimod:share', (_event, modId) => {
  for (const fn of shareListeners.get(modId) || []) { try { fn(); } catch {} }
});
// A message from the mod's share handler (JSON text, checked by the app).
ipcRenderer.on('asciimod:share-message', (_event, modId, json) => {
  if (typeof json !== 'string') return;
  for (const fn of shareMessageListeners.get(modId) || []) { try { fn(json); } catch {} }
});
const bridgeFor = modId => ({
  fetch: (url, init) => ipcRenderer.invoke('asciimod:fetch', modId, url, init),
  socketOpen: url => ipcRenderer.invoke('asciimod:socket-open', modId, url),
  socketSend: (id, data) => ipcRenderer.invoke('asciimod:socket-send', modId, id, data),
  socketClose: (id, code, reason) => ipcRenderer.invoke('asciimod:socket-close', modId, id, code, reason),
  onSocketEvent: fn => {
    if (typeof fn !== 'function') return;
    if (!socketListeners.has(modId)) socketListeners.set(modId, new Set());
    socketListeners.get(modId).add(fn);
  },
  theme: () => ipcRenderer.invoke('asciimod:theme'),
  // asciiwraps.storage: op is get, set, remove, keys or clear; json is the value as JSON text (set).
  storage: (op, key, json) => ipcRenderer.invoke('asciimod:storage', modId, String(op), typeof key === 'string' ? key : undefined, typeof json === 'string' ? json : undefined),
  onTheme: fn => { if (typeof fn === 'function') themeListeners.add(fn); },
  // asciiwraps.share: what was accepted for this mod (taken out of the app's
  // inbox), its link for data (copy: put on the clipboard by the app instead).
  shareTake: () => ipcRenderer.invoke('asciimod:share-take', modId),
  shareLink: (data, copy) => ipcRenderer.invoke('asciimod:share-link', modId, data, copy === true),
  onShare: fn => {
    if (typeof fn !== 'function') return;
    if (!shareListeners.has(modId)) shareListeners.set(modId, new Set());
    shareListeners.get(modId).add(fn);
  },
  // asciiwraps.share.onMessage: what the mod's share handler posts.
  onShareMessage: fn => {
    if (typeof fn !== 'function') return;
    if (!shareMessageListeners.has(modId)) shareMessageListeners.set(modId, new Set());
    shareMessageListeners.get(modId).add(fn);
  },
});
for (const entry of Array.isArray(modList) ? modList.slice(0, 64) : []) {
  const id = entry && entry.id;
  const world = entry && entry.world;
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_-]{1,47}$/.test(id)) continue;
  if (!Number.isInteger(world) || world < 1300 || world > 1999) continue;
  // A global contextBridge defines cannot be deleted, so it is a function
  // that hands the bridge over once (to the prelude) and null after that.
  let taken = false;
  const take = () => { if (taken) return null; taken = true; return bridgeFor(id); };
  try { contextBridge.exposeInIsolatedWorld(world, '__asciimodBridge', take); }
  catch (err) { console.error('asciimod bridge for', id, 'failed:', err && err.message); }
}
