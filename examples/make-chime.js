'use strict';
/* Writes the minimal sound pack's one sound, made from scratch (a short, fading
   sine tone), so no one else's audio is used. Run: node examples/make-chime.js */
const fs = require('fs');
const path = require('path');

const RATE = 22050;                 // samples per second
const SECONDS = 0.25;
const PITCH = 880;                  // Hz
const count = Math.round(RATE * SECONDS);

const wav = Buffer.alloc(44 + count * 2);
wav.write('RIFF', 0); wav.writeUInt32LE(36 + count * 2, 4); wav.write('WAVE', 8);
wav.write('fmt ', 12); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(RATE, 24); wav.writeUInt32LE(RATE * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
wav.write('data', 36); wav.writeUInt32LE(count * 2, 40);
for (let i = 0; i < count; i++) {
  const t = i / RATE;
  const fade = Math.min(1, i / 200) * (1 - i / count) ** 2;   // no click at either end
  wav.writeInt16LE(Math.round(Math.sin(2 * Math.PI * PITCH * t) * fade * 0.4 * 32767), 44 + i * 2);
}

const out = path.join(__dirname, 'minimal-sound-pack', 'assets', 'theme', 'sounds', 'chime.wav');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, wav);
console.log('wrote', out);
