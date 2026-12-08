'use strict';
/* The recolour, built once and kept.

   build(sheets, palette, context) returns what recolor.buildDetailed returns.
   A full build (no context) is first looked up on disk, under the profile's
   recolor-cache folder, by a hash of everything it depends on: the text of
   every stylesheet with its address and media, the palette, and the source of
   recolor.js and the css-tree version. The game's stylesheets rarely change,
   so after the first start the recolour is ready at once.

   A build that is not cached runs in a worker thread, so the app's main
   thread stays free. If a worker cannot be started it runs here instead. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CACHE_FILES = 8;              // newest entries kept
const sha = text => crypto.createHash('sha256').update(text).digest('hex');

const recolorSource = (() => {
  let text = '';
  try { text += fs.readFileSync(path.join(__dirname, 'recolor.js'), 'utf8'); } catch {}
  try { text += '\n' + require('css-tree/package.json').version; } catch {}
  return sha(text);
})();

let cacheDir = null;
let worker = null;
let workerBroken = false;
let nextId = 1;
const waiting = new Map();
const stats = { builds: 0, cacheHits: 0, workerBuilds: 0, inlineBuilds: 0, lastMs: 0 };

function setCacheDir(dir) { cacheDir = dir; }

function keyFor(sheets, palette) {
  const h = crypto.createHash('sha256');
  h.update(recolorSource + '\n' + JSON.stringify(palette) + '\n');
  for (const s of sheets) h.update((s.base || '') + '\0' + (s.media || '') + '\0' + sha(s.css || '') + '\n');
  return h.digest('hex').slice(0, 40);
}

function getWorker() {
  if (worker || workerBroken) return worker;
  try {
    const { Worker } = require('worker_threads');
    worker = new Worker(path.join(__dirname, 'recolor-worker.js'));
    worker.unref();
    worker.on('message', ({ id, result, error }) => {
      const job = waiting.get(id);
      if (!job) return;
      waiting.delete(id);
      if (error) job.fail(new Error(error)); else job.ok(result);
    });
    const broken = err => {
      console.error('recolor: worker stopped:', err && err.message || err);
      worker = null;
      workerBroken = true;
      for (const job of waiting.values()) job.fail(err || new Error('worker stopped'));
      waiting.clear();
    };
    worker.on('error', broken);
    worker.on('exit', code => { if (code !== 0 && worker) broken(new Error('exit ' + code)); });
  } catch (err) {
    console.error('recolor: no worker, building in the main process:', err.message);
    worker = null;
    workerBroken = true;
  }
  return worker;
}

function runBuild(sheets, palette, context) {
  const w = getWorker();
  if (!w) return Promise.resolve().then(() => require('./recolor.js').buildDetailed(sheets, palette, context));
  stats.workerBuilds++;
  return new Promise((ok, fail) => {
    const id = nextId++;
    waiting.set(id, { ok, fail });
    w.ref();
    w.postMessage({ id, sheets, palette, context });
  }).finally(() => { if (worker && !waiting.size) worker.unref(); })
    .catch(err => {
      if (!workerBroken) throw err;
      return require('./recolor.js').buildDetailed(sheets, palette, context);
    });
}

async function readCache(key) {
  if (!cacheDir) return null;
  try {
    const [css, meta] = await Promise.all([
      fs.promises.readFile(path.join(cacheDir, key + '.css'), 'utf8'),
      fs.promises.readFile(path.join(cacheDir, key + '.json'), 'utf8'),
    ]);
    const info = JSON.parse(meta);
    const now = new Date();
    fs.promises.utimes(path.join(cacheDir, key + '.json'), now, now).catch(() => {});
    return { ...info, css };
  } catch { return null; }
}

async function writeCache(key, result) {
  if (!cacheDir) return;
  try {
    await fs.promises.mkdir(cacheDir, { recursive: true });
    const { css, ...meta } = result;
    await fs.promises.writeFile(path.join(cacheDir, key + '.css'), css);
    await fs.promises.writeFile(path.join(cacheDir, key + '.json'), JSON.stringify(meta));
    // Keep the newest few.
    const entries = [];
    for (const name of await fs.promises.readdir(cacheDir)) {
      if (!name.endsWith('.json')) continue;
      try { entries.push({ key: name.slice(0, -5), t: (await fs.promises.stat(path.join(cacheDir, name))).mtimeMs }); } catch {}
    }
    entries.sort((a, b) => b.t - a.t);
    for (const old of entries.slice(CACHE_FILES)) {
      for (const ext of ['.css', '.json']) fs.promises.unlink(path.join(cacheDir, old.key + ext)).catch(() => {});
    }
  } catch (err) {
    console.error('recolor: could not save the cache:', err.message);
  }
}

// Full build, cached on disk.
async function build(sheets, palette) {
  const started = Date.now();
  const key = keyFor(sheets, palette);
  let result = await readCache(key);
  if (result) stats.cacheHits++;
  else {
    result = await runBuild(sheets, palette, null);
    stats.builds++;
    writeCache(key, result);
  }
  stats.lastMs = Date.now() - started;
  return result;
}

// Only some sheets, against the context of the last full build. Small, so
// not cached.
function buildMore(sheets, palette, context) {
  stats.inlineBuilds++;
  return runBuild(sheets, palette, context);
}

module.exports = { build, buildMore, setCacheDir, keyFor, stats };
