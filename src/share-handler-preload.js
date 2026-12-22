'use strict';
/* The preload of a share handler's page (share-handler.js; the rules:
   share-handler-rules.js). Sandboxed, so it has only ipcRenderer and
   contextBridge; it gives the page one global, asciiwraps:

     asciiwraps.share.onSignal(fn)   fn({ from, data, gameOpen }) once, for
                                     the link the player accepted; may return
                                     a promise. Call it when the file runs.
     asciiwraps.storage              the mod's own saved data, the same as
                                     in the game (get, set, remove, keys,
                                     clear; JSON values; all async)
     asciiwraps.game.open            whether the game is open with this mod
                                     running in it
     asciiwraps.game.post(message)   a JSON value to the mod in the game
                                     (asciiwraps.share.onMessage there);
                                     refused when the game is not open

   The app knows which mod a call is for from the page that sends it, never
   from anything the page says. When fn has run (or failed), the app is told
   and destroys the page. */
const { contextBridge, ipcRenderer } = require('electron');

const ARG = '--asciiwraps-share-handler=';
let config = {};
try {
  const arg = (process.argv || []).find(a => typeof a === 'string' && a.startsWith(ARG));
  config = arg ? JSON.parse(decodeURIComponent(arg.slice(ARG.length))) : {};
} catch { config = {}; }

const unwrap = result => {
  if (!result || typeof result !== 'object') throw new Error('no answer from the app');
  if (result.error) throw new Error(String(result.error));
  return result.value;
};
const storageKey = key => {
  if (typeof key !== 'string' || !key.length || key.length > 128) throw new TypeError('a storage key is text of 1 to 128 characters');
  return key;
};
async function storageOp(op, key, value) {
  let json;
  if (op === 'set') {
    try { json = JSON.stringify(value); } catch (err) { throw new TypeError('the value must be JSON: ' + (err && err.message)); }
    if (json === undefined) throw new TypeError('the value must be JSON (not undefined or a function)');
  }
  return unwrap(await ipcRenderer.invoke('asciiwraps-handler:storage', op, key, json));
}

let listener = null;
let signalled = false;
const done = (ok, error) => ipcRenderer.invoke('asciiwraps-handler:done', ok === true, ok === true ? '' : String(error && error.message || error || 'the handler failed').slice(0, 300)).catch(() => {});

contextBridge.exposeInMainWorld('asciiwraps', {
  id: typeof config.id === 'string' ? config.id : '',
  share: {
    onSignal(fn) {
      if (typeof fn !== 'function') throw new TypeError('onSignal takes a function');
      if (listener) throw new Error('onSignal can be called only once');
      listener = fn;
    },
  },
  storage: {
    async get(key) { const v = await storageOp('get', storageKey(key)); return typeof v === 'string' ? JSON.parse(v) : undefined; },
    async set(key, value) { await storageOp('set', storageKey(key), value); },
    async remove(key) { await storageOp('remove', storageKey(key)); },
    async keys() { const v = await storageOp('keys'); return Array.isArray(v) ? v.slice() : []; },
    async clear() { await storageOp('clear'); },
  },
  game: {
    open: config.gameOpen === true,
    async post(message) {
      let json;
      try { json = JSON.stringify(message); } catch (err) { throw new TypeError('the message must be JSON: ' + (err && err.message)); }
      if (json === undefined) throw new TypeError('the message must be JSON (not undefined or a function)');
      unwrap(await ipcRenderer.invoke('asciiwraps-handler:post', json));
    },
  },
});

ipcRenderer.on('asciiwraps-handler:signal', async (_event, signal) => {
  if (signalled) return;
  signalled = true;
  if (!listener) { done(false, 'the handler did not call asciiwraps.share.onSignal'); return; }
  const s = signal && typeof signal === 'object' ? signal : {};
  try {
    await listener({ from: typeof s.from === 'string' ? s.from : null, data: s.data, gameOpen: s.gameOpen === true });
    done(true);
  } catch (err) { done(false, err); }
});
