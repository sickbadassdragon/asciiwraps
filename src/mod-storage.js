'use strict';
/* Per-mod storage: asciiwraps.storage (scriptmod-runtime.js), for every mod,
   signed or not. Kept free of Electron, so scripts/device-signing-tests.js
   can check it with plain node.

   Each mod's data is one JSON object { key: value } in
   userData\mod-storage\<id>.json, never in the game's localStorage, so the
   game and other mods cannot see it and a mod cannot see the game's or
   another mod's. The broker (mod-broker.js) calls this only for a mod that
   runs, from the game page, with the mod's id taken from its own bridge.

   Limits: keys are 1 to 128 characters; values are JSON (the prelude sends
   JSON text, parsed here); a mod holds at most 256 KB in all (the size of
   each key and value as JSON, in UTF-8). Writes to disk are coalesced: the
   file is written at most once a second per mod (and at once by flush(),
   at quit), so a mod that writes often costs memory, not disk.

   The data is deleted with the mod (Delete in Configure, or removal by the
   mod index: scriptmods.js calls deleteMod) and kept when the mod is
   switched off or updated. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const LIMITS = { bytes: 256 * 1024, key: 128, valueText: 256 * 1024 };
const ID = /^[a-z0-9][a-z0-9_-]{1,47}$/;

class StorageError extends Error {}
const refuse = message => { throw new StorageError(message); };

function create({ dir, delayMs = 1000, log = console } = {}) {
  if (!dir) throw new Error('mod-storage: no folder');
  const mods = new Map();           // id -> { data: Map key -> json text, size, timer, dirty }

  const fileOf = id => path.join(dir, id + '.json');
  const sizeOf = (key, json) => Buffer.byteLength(JSON.stringify(key)) + Buffer.byteLength(json) + 2;
  const checkId = id => { if (typeof id !== 'string' || !ID.test(id)) refuse('bad mod id'); };
  const checkKey = key => {
    if (typeof key !== 'string' || !key.length) refuse('a storage key must be text that is not empty');
    if (key.length > LIMITS.key) refuse(`a storage key is at most ${LIMITS.key} characters`);
  };

  function load(id) {
    checkId(id);
    if (mods.has(id)) return mods.get(id);
    const rec = { data: new Map(), size: 2, timer: null, dirty: false };
    let saved = null;
    try { saved = JSON.parse(fs.readFileSync(fileOf(id), 'utf8')); }
    catch (err) { if (err.code !== 'ENOENT') log.warn(`mod-storage: ${id}: the saved data could not be read (${err.message}); starting empty`); }
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
      for (const [key, value] of Object.entries(saved)) {
        if (typeof key !== 'string' || !key.length || key.length > LIMITS.key || value === undefined) continue;
        const json = JSON.stringify(value);
        const size = sizeOf(key, json);
        if (rec.size + size > LIMITS.bytes) break;
        rec.data.set(key, json);
        rec.size += size;
      }
    }
    mods.set(id, rec);
    return rec;
  }

  function writeNow(id) {
    const rec = mods.get(id);
    if (!rec) return;
    if (rec.timer) { clearTimeout(rec.timer); rec.timer = null; }
    if (!rec.dirty) return;
    rec.dirty = false;
    try {
      fs.mkdirSync(dir, { recursive: true });
      if (!rec.data.size) { fs.rmSync(fileOf(id), { force: true }); return; }
      const text = '{' + [...rec.data].map(([k, v]) => JSON.stringify(k) + ':' + v).join(',') + '}';
      const temp = fileOf(id) + '.' + crypto.randomBytes(3).toString('hex') + '.tmp';
      fs.writeFileSync(temp, text);
      fs.renameSync(temp, fileOf(id));
    } catch (err) {
      log.error(`mod-storage: ${id}: could not be saved: ${err.message}`);
    }
  }
  function schedule(id) {
    const rec = mods.get(id);
    rec.dirty = true;
    if (!rec.timer) {
      rec.timer = setTimeout(() => writeNow(id), delayMs);
      if (rec.timer.unref) rec.timer.unref();
    }
  }

  // value: JSON text. Returns undefined.
  function set(id, key, json) {
    checkKey(key);
    if (typeof json !== 'string' || json.length > LIMITS.valueText) refuse('the value is larger than 256 KB');
    let value;
    try { value = JSON.parse(json); } catch { refuse('the value must be JSON (text, numbers, true/false, null, lists and objects)'); }
    const clean = JSON.stringify(value);
    const rec = load(id);
    const before = rec.data.has(key) ? sizeOf(key, rec.data.get(key)) : 0;
    const after = sizeOf(key, clean);
    if (rec.size - before + after > LIMITS.bytes) refuse('the mod\'s storage is full (256 KB per mod)');
    rec.data.set(key, clean);
    rec.size += after - before;
    schedule(id);
  }
  // The value as JSON text, or undefined.
  function get(id, key) {
    checkKey(key);
    return load(id).data.get(key);
  }
  function remove(id, key) {
    checkKey(key);
    const rec = load(id);
    if (!rec.data.has(key)) return;
    rec.size -= sizeOf(key, rec.data.get(key));
    rec.data.delete(key);
    schedule(id);
  }
  const keys = id => [...load(id).data.keys()];
  function clear(id) {
    const rec = load(id);
    if (!rec.data.size) return;
    rec.data.clear();
    rec.size = 2;
    schedule(id);
  }
  const usage = id => ({ bytes: load(id).size, keys: load(id).data.size, limit: LIMITS.bytes });

  // The mod was deleted: its data goes too (pending writes are dropped).
  function deleteMod(id) {
    checkId(id);
    const rec = mods.get(id);
    if (rec && rec.timer) clearTimeout(rec.timer);
    mods.delete(id);
    try { fs.rmSync(fileOf(id), { force: true }); return true; }
    catch (err) { log.error(`mod-storage: ${id}: its data could not be deleted: ${err.message}`); return false; }
  }
  // Writes every pending change now (at quit).
  function flush() { for (const id of [...mods.keys()]) writeNow(id); }

  // For the broker: one call from a mod's bridge. Returns { value } or { error }.
  function call(id, op, key, json) {
    try {
      switch (op) {
        case 'get': return { value: get(id, key) === undefined ? null : get(id, key) };
        case 'set': set(id, key, json); return { value: true };
        case 'remove': remove(id, key); return { value: true };
        case 'keys': return { value: keys(id) };
        case 'clear': clear(id); return { value: true };
        default: return { error: 'no such storage call' };
      }
    } catch (err) {
      if (err instanceof StorageError) return { error: err.message };
      throw err;
    }
  }

  return { get, set, remove, keys, clear, usage, deleteMod, flush, call, fileOf, dir };
}

module.exports = { create, LIMITS, StorageError };
