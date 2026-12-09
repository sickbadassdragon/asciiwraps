// Previews through Web Audio: one sound at a time, with volume and pitch the
// way the desktop app plays them (playbackRate, so pitch and speed change
// together, as in the game).

let context = null;
let current = null;
const buffers = new Map();   // library id -> Promise<AudioBuffer | null>

function ctx() {
  if (!context) context = new (window.AudioContext || window.webkitAudioContext)();
  if (context.state === 'suspended') context.resume().catch(() => {});
  return context;
}

// Decodes a Blob; resolves null when the browser cannot play it.
export function decode(id, blob) {
  if (!buffers.has(id)) {
    buffers.set(id, blob.arrayBuffer()
      .then(data => ctx().decodeAudioData(data))
      .catch(() => null));
  }
  return buffers.get(id);
}

export function forget(id) { buffers.delete(id); }

export function stop() {
  if (current) { try { current.stop(); } catch {} current = null; }
}

// Plays a decoded clip. level: volume multiplier; rate: [min, max].
// Resolves { rate } as played, or null when the clip cannot be decoded.
export async function play(id, blob, { level = 1, rate = [1, 1] } = {}) {
  const buffer = await decode(id, blob);
  if (!buffer) return null;
  stop();
  const ac = ctx();
  const source = ac.createBufferSource();
  const gain = ac.createGain();
  const r = rate[0] + Math.random() * (rate[1] - rate[0]);
  source.buffer = buffer;
  source.playbackRate.value = r;
  gain.gain.value = Math.max(0, level);
  source.connect(gain).connect(ac.destination);
  source.onended = () => { if (current === source) current = null; };
  source.start();
  current = source;
  return { rate: r, duration: buffer.duration / r };
}

// The pick the desktop app makes for a random list: any clip, but never the
// one played last (when there is more than one).
export function pickIndex(n, last) {
  if (n <= 1) return 0;
  if (!(Number.isInteger(last) && last >= 0 && last < n)) return Math.floor(Math.random() * n);
  const i = Math.floor(Math.random() * (n - 1));
  return i >= last ? i + 1 : i;
}
