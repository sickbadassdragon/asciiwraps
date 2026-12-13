'use strict';
/* Photos from the screenshot-camera mod (builtin-mods/screenshot-camera/CAMERA.md): the
   one IPC channel "asciiwraps:save-photo". The game page's main world gets
   window.__asciiwrapsPhoto.save(bytes) from the preload (preload.js, only on
   the game page); this side checks and writes. It takes PNG bytes and nothing
   else: no path, name, folder or format comes from the page.

   Refused (an { error } answer, nothing written):
     - a sender that is not the game window's own page (its main frame, on the
       game's address);
     - while screenshot-camera's game code does not run (off, unapproved or
       not Verified): the camera is that mod's (it was far-terrain's until
       far-terrain 2.0.0);
     - anything but a Uint8Array/Buffer of at most MAX_BYTES that is a whole
       PNG: the signature, an IHDR first (13 bytes, its CRC right, width and
       height 1 to MAX_SIDE each and at most MAX_PIXELS, 8 bits a channel,
       RGB or RGBA, no interlace) and an IEND last;
     - a second photo while one is being written, or more than one a second.
   Written to <Pictures>\Asciilands\Asciilands_<date>_<time>.png (local time;
   _2, _3, ... if that name is taken; never overwritten), the folder made if
   needed. Run from source, ASCIIWRAPS_PHOTO_DIR (a test switch; a packaged
   app never reads it) names the folder instead. The answer is
   { ok, name, width, height, bytes }: the file name only, never a path. */
const fs = require('fs');
const path = require('path');

const MAX_BYTES = 256 * 1024 * 1024, MAX_SIDE = 16384, MAX_PIXELS = 120e6, MIN_GAP_MS = 1000;
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const IEND = Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);

let crcTable = null;
function crc32(buf) {
  if (!crcTable) {
    crcTable = new Int32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c; }
  }
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

// { ok: true, width, height, buffer } or { ok: false, reason }.
function checkPng(data) {
  if (!(data instanceof Uint8Array)) return { ok: false, reason: 'not bytes' };
  const b = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (b.length > MAX_BYTES) return { ok: false, reason: 'larger than 256 MB' };
  if (b.length < SIGNATURE.length + 25 + IEND.length || !b.subarray(0, 8).equals(SIGNATURE)) return { ok: false, reason: 'not a PNG' };
  if (b.readUInt32BE(8) !== 13 || b.toString('latin1', 12, 16) !== 'IHDR') return { ok: false, reason: 'no PNG header' };
  if (crc32(b.subarray(12, 29)) !== b.readUInt32BE(29)) return { ok: false, reason: 'PNG header damaged' };
  const width = b.readUInt32BE(16), height = b.readUInt32BE(20), depth = b[24], colour = b[25], interlace = b[28];
  if (width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS) return { ok: false, reason: `size ${width} x ${height} not allowed` };
  if (depth !== 8 || (colour !== 2 && colour !== 6) || b[26] !== 0 || b[27] !== 0 || interlace !== 0) return { ok: false, reason: 'not an 8-bit RGB or RGBA PNG' };
  if (!b.subarray(b.length - IEND.length).equals(IEND)) return { ok: false, reason: 'PNG not complete' };
  return { ok: true, width, height, buffer: b };
}

const two = n => String(n).padStart(2, '0');
// Asciilands_2026-12-11_14-03-22.png (n > 1: _n before the extension). Local time; nothing else in it.
function photoName(date, n = 1) {
  const d = date instanceof Date && !isNaN(date) ? date : new Date();
  const stamp = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}_${two(d.getHours())}-${two(d.getMinutes())}-${two(d.getSeconds())}`;
  return `Asciilands_${stamp}${n > 1 ? '_' + n : ''}.png`;
}

// The folder: <Pictures>\Asciilands, or ASCIIWRAPS_PHOTO_DIR from source (tests).
function photoDir(app, env = process.env) {
  if (app && !app.isPackaged && env.ASCIIWRAPS_PHOTO_DIR) return path.resolve(env.ASCIIWRAPS_PHOTO_DIR);
  return path.join(app.getPath('pictures'), 'Asciilands');
}

// The names to try in turn (the write itself refuses a taken one: flag wx).
const NAME_TRIES = 99;
async function writePhoto(dir, buffer, now = new Date()) {
  await fs.promises.mkdir(dir, { recursive: true });
  for (let n = 1; n <= NAME_TRIES; n++) {
    const name = photoName(now, n);
    try {
      await fs.promises.writeFile(path.join(dir, name), buffer, { flag: 'wx' });
      return name;
    } catch (err) {
      if (err && err.code === 'EEXIST') continue;
      throw err;
    }
  }
  throw new Error('no free file name');
}

let registered = false;
const stats = { saved: 0, refused: 0, bytes: 0 };
// ctx: { app, getGameContents, isGamePage, runs } (runs: screenshot-camera's game code runs).
function register(ctx) {
  if (registered) return;
  registered = true;
  const { ipcMain } = require('electron');
  let busy = false, last = 0;
  const refuse = reason => { stats.refused++; console.warn('photos: refused a photo: ' + reason); return { error: reason }; };
  ipcMain.handle('asciiwraps:save-photo', async (event, data) => {
    const contents = ctx.getGameContents();
    const frame = event.senderFrame;
    if (!contents || contents.isDestroyed() || event.sender !== contents || !frame || frame !== contents.mainFrame || !ctx.isGamePage(frame.url)) return refuse('not from the game page');
    if (!ctx.runs()) return refuse('screenshot-camera is not running');
    if (busy) return refuse('a photo is still being saved');
    if (Date.now() - last < MIN_GAP_MS) return refuse('one photo a second at most');
    const png = checkPng(data);
    if (!png.ok) return refuse(png.reason);
    busy = true;
    try {
      const name = await writePhoto(photoDir(ctx.app), png.buffer);
      last = Date.now();
      stats.saved++; stats.bytes += png.buffer.length;
      console.log(`photos: saved ${name} (${png.width} x ${png.height}, ${png.buffer.length} bytes)`);
      return { ok: true, name, width: png.width, height: png.height, bytes: png.buffer.length };
    } catch (err) {
      return refuse('could not write it: ' + (err && err.code || err && err.message || err));
    } finally {
      busy = false;
    }
  });
}

module.exports = { register, checkPng, photoName, photoDir, writePhoto, crc32, stats, MAX_BYTES, MAX_SIDE, MAX_PIXELS };
