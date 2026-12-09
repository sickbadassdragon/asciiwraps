// Zip files in the browser, no dependencies: writes and reads the plain zips
// the app installs (.theme, .asciisound). Stored entries, or deflate through
// the browser's CompressionStream. No zip64 or encryption: a file over 4 GB
// or a pack with more than 65,535 files is refused.

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function toBytes(data) {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (typeof data === 'string') return new TextEncoder().encode(data);
  if (data instanceof Blob) return new Uint8Array(await data.arrayBuffer());
  throw new TypeError('zip: unsupported entry data');
}

async function pipe(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

// Entry names: forward slashes, no leading slash, no "..", no empty parts.
export function safeName(name) {
  const clean = String(name).replace(/\\/g, '/');
  if (!clean || clean.startsWith('/') || /^[a-zA-Z]:/.test(clean)) return null;
  const parts = clean.replace(/\/$/, '').split('/');
  if (parts.some(p => !p || p === '..' || p === '.')) return null;
  return clean;
}

// entries: [{ name, data: Uint8Array | ArrayBuffer | Blob | string, deflate?: boolean }]
// Returns a Blob (application/zip). Deflate is kept only when it saves space.
export async function makeZip(entries) {
  const enc = new TextEncoder();
  const parts = [], central = [];
  let offset = 0;
  if (entries.length > 0xffff) throw new Error('zip: too many files');
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const entry of entries) {
    const name = safeName(entry.name);
    if (!name || name.endsWith('/')) throw new Error(`zip: bad file name "${entry.name}"`);
    const raw = await toBytes(entry.data);
    if (raw.length > 0xfffffffe) throw new Error(`zip: ${name} is too large`);
    const crc = crc32(raw);
    let body = raw, method = 0;
    if (entry.deflate && typeof CompressionStream === 'function' && raw.length > 64) {
      const packed = await pipe(raw, new CompressionStream('deflate-raw'));
      if (packed.length < raw.length * 0.95) { body = packed; method = 8; }
    }
    const nameBytes = enc.encode(name);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true);
    local.setUint16(8, method, true); local.setUint16(10, dosTime, true); local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true); local.setUint32(18, body.length, true); local.setUint32(22, raw.length, true);
    local.setUint16(26, nameBytes.length, true); local.setUint16(28, 0, true);
    parts.push(local.buffer, nameBytes, body);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true); cd.setUint16(8, 0x0800, true);
    cd.setUint16(10, method, true); cd.setUint16(12, dosTime, true); cd.setUint16(14, dosDate, true);
    cd.setUint32(16, crc, true); cd.setUint32(20, body.length, true); cd.setUint32(24, raw.length, true);
    cd.setUint16(28, nameBytes.length, true); cd.setUint32(42, offset, true);
    central.push(cd.buffer, nameBytes);
    offset += 30 + nameBytes.length + body.length;
    if (offset > 0xfffffffe) throw new Error('zip: the file would be over 4 GB');
  }
  const cdSize = central.reduce((n, p) => n + p.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}

// Returns Map(name -> { name, size, bytes(): Promise<Uint8Array> }), directories
// left out. Entries with unsafe names (absolute, "..") are skipped.
export async function readZip(input) {
  const buf = input instanceof Blob ? new Uint8Array(await input.arrayBuffer())
    : input instanceof ArrayBuffer ? new Uint8Array(input) : input;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a zip file');
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const out = new Map();
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || view.getUint32(p, true) !== 0x02014b50) throw new Error('Damaged zip file');
    const method = view.getUint16(p + 10, true);
    const flags = view.getUint16(p + 8, true);
    const compSize = view.getUint32(p + 20, true), size = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true), extraLen = view.getUint16(p + 30, true), commentLen = view.getUint16(p + 32, true);
    const localAt = view.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    const safe = safeName(name);
    if (!safe || safe.endsWith('/')) continue;
    if (flags & 1) throw new Error(`${name} is encrypted`);
    if (method !== 0 && method !== 8) throw new Error(`${name} uses an unsupported compression method`);
    const start = localAt + 30 + view.getUint16(localAt + 26, true) + view.getUint16(localAt + 28, true);
    const body = buf.subarray(start, start + compSize);
    out.set(safe, {
      name: safe, size,
      async bytes() { return method === 0 ? body.slice() : pipe(body, new DecompressionStream('deflate-raw')); },
    });
  }
  return out;
}
