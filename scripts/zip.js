'use strict';
/* A small zip writer: one folder in, one .zip out, with the folder's own
   name as the top folder inside. Needs nothing but Node. Files that are
   already compressed (pictures, sounds, fonts) are stored; the rest are
   deflated. No zip64, so each file and the whole zip must stay under 4 GB. */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const STORE_TYPES = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.mp3', '.m4a', '.ogg', '.opus', '.aac', '.flac', '.woff', '.woff2', '.zip']);

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buf) >>> 0;
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosTime(date) {
  const d = new Date(Math.max(date.getTime(), new Date(1980, 0, 1).getTime()));
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

function listFiles(dir, prefix = '') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name);
    const rel = prefix + entry.name;
    if (entry.isDirectory()) {
      out.push({ rel: rel + '/', full, dir: true });
      out.push(...listFiles(full, rel + '/'));
    } else if (entry.isFile()) {
      out.push({ rel, full, dir: false });
    }
  }
  return out;
}

// Writes items ({ name, dir, mtime, read() -> Buffer }) to outFile.
function writeZip(outFile, items) {
  const fd = fs.openSync(outFile, 'w');
  let offset = 0;
  const central = [];
  const write = buf => { fs.writeSync(fd, buf); offset += buf.length; };
  try {
    for (const entry of items) {
      const name = Buffer.from(entry.name, 'utf8');
      const { time, date } = dosTime(entry.mtime || new Date());
      let data = Buffer.alloc(0), method = 0, crc = 0, size = 0;
      if (!entry.dir) {
        const raw = entry.read();
        size = raw.length;
        crc = crc32(raw);
        if (STORE_TYPES.has(path.extname(entry.name).toLowerCase()) || !raw.length) { data = raw; method = 0; }
        else {
          const packed = zlib.deflateRawSync(raw, { level: 6 });
          if (packed.length < raw.length) { data = packed; method = 8; } else { data = raw; method = 0; }
        }
      }
      if (offset + data.length > 0xfffffff0) throw new Error('zip too large (over 4 GB)');
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(20, 4);               // version needed
      local.writeUInt16LE(0x0800, 6);           // UTF-8 names
      local.writeUInt16LE(method, 8);
      local.writeUInt16LE(time, 10);
      local.writeUInt16LE(date, 12);
      local.writeUInt32LE(crc, 14);
      local.writeUInt32LE(data.length, 18);
      local.writeUInt32LE(size, 22);
      local.writeUInt16LE(name.length, 26);
      local.writeUInt16LE(0, 28);
      const at = offset;
      write(local); write(name); if (data.length) write(data);
      const head = Buffer.alloc(46);
      head.writeUInt32LE(0x02014b50, 0);
      head.writeUInt16LE(20, 4);                // made by: MS-DOS / FAT
      head.writeUInt16LE(20, 6);
      head.writeUInt16LE(0x0800, 8);
      head.writeUInt16LE(method, 10);
      head.writeUInt16LE(time, 12);
      head.writeUInt16LE(date, 14);
      head.writeUInt32LE(crc, 16);
      head.writeUInt32LE(data.length, 20);
      head.writeUInt32LE(size, 24);
      head.writeUInt16LE(name.length, 28);
      head.writeUInt16LE(0, 30);
      head.writeUInt16LE(0, 32);
      head.writeUInt16LE(0, 34);
      head.writeUInt16LE(0, 36);
      head.writeUInt32LE(entry.dir ? 0x10 : 0x20, 38);   // directory / archive attribute
      head.writeUInt32LE(at, 42);
      central.push(Buffer.concat([head, name]));
    }
    const start = offset;
    for (const c of central) write(c);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(central.length, 8);
    end.writeUInt16LE(central.length, 10);
    end.writeUInt32LE(offset - start, 12);
    end.writeUInt32LE(start, 16);
    write(end);
  } finally {
    fs.closeSync(fd);
  }
  return { files: items.filter(e => !e.dir).length, bytes: offset };
}

// zipFolder('dist/stage/Asciilands Desktop', 'dist/x.zip'): entries are
// "Asciilands Desktop/...".
function zipFolder(folder, outFile) {
  const top = path.basename(folder) + '/';
  const entries = [{ rel: '', full: folder, dir: true }, ...listFiles(folder)];
  return writeZip(outFile, entries.map(entry => ({
    name: top + entry.rel,
    dir: entry.dir,
    mtime: fs.statSync(entry.full).mtime,
    read: () => fs.readFileSync(entry.full),
  })));
}

// zipEntries([{ name, data }], 'x.zip'): files as given (a name may hold
// "/" for a file in a folder). mtime: one time for every entry (the mod
// index's packages use a fixed one, so the same files make the same bytes).
function zipEntries(entries, outFile, { mtime = null } = {}) {
  const now = mtime || new Date();
  return writeZip(outFile, entries.map(e => ({ name: e.name, dir: false, mtime: now, read: () => Buffer.from(e.data) })));
}

module.exports = { zipFolder, zipEntries };
