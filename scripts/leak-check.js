'use strict';
/* Leak check: makes sure the packaged app contains nothing from the local,
   personal extras. It reads every file the app adds to Electron (the app
   archive, the themes and mods folders, any other file that is not part of
   Electron itself) and looks, case-insensitively, for their names. Electron's
   own files are skipped: they are the same for every Electron app.

   A match fails the build unless it is on the allowlist below: known, harmless
   uses such as the game's own function or sound names.

   Usage: node scripts/leak-check.js "<folder with Asciilands Desktop.exe>" */
const fs = require('fs');
const path = require('path');

// The names looked for and the known harmless matches come from a private
// file, personal/leak-config.js, that is never committed: { terms: [...],
// allow: [{ file: RegExp, line: string or RegExp, why }] }. Each term is
// matched with "-", "_", a space or nothing between its words. Without that
// file there is nothing to look for and the check passes.
let config = { terms: [], allow: [] };
try { config = require(path.join(__dirname, '..', 'personal', 'leak-config.js')); } catch {}
const TERMS = config.terms || [];
const termPattern = term => {
  const words = term.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[-_ ]+/).map(w => w.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'));
  return new RegExp(words.join('[-_ ]?'), 'gi');
};
const PATTERNS = TERMS.map(term => ({ term, re: termPattern(term) }));
const ALLOW = config.allow || [];
const allowed = (where, line) => ALLOW.find(a => a.file.test(where) && (typeof a.line === 'string' ? line.includes(a.line) : a.line.test(line)));

const TEXT_TYPES = new Set(['.js', '.cjs', '.mjs', '.json', '.css', '.txt', '.md', '.html', '.htm', '.yml', '.yaml', '.xml', '.bat', '.cmd', '.ps1', '.svg', '']);

// ---------------------------------------------------------------- app.asar
function readAsar(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const sizeBuf = Buffer.alloc(8);
    fs.readSync(fd, sizeBuf, 0, 8, 0);
    const headerSize = sizeBuf.readUInt32LE(4);
    const headerBuf = Buffer.alloc(headerSize);
    fs.readSync(fd, headerBuf, 0, headerSize, 8);
    const json = headerBuf.toString('utf8', 8, 8 + headerBuf.readUInt32LE(4));
    const header = JSON.parse(json);
    const base = 8 + headerSize;
    const out = [];
    const walk = (node, prefix) => {
      for (const [name, info] of Object.entries(node.files || {})) {
        const rel = prefix + name;
        if (info.files) walk(info, rel + '/');
        else if (info.unpacked) out.push({ rel, unpacked: true });
        else {
          const size = Number(info.size) || 0;
          const read = () => {
            const buf = Buffer.alloc(size);
            if (size) fs.readSync(fd, buf, 0, size, base + Number(info.offset));
            return buf;
          };
          out.push({ rel, read: size < 64 * 1024 * 1024 ? read() : null, size });
        }
      }
    };
    walk(header, '');
    return out;
  } finally {
    fs.closeSync(fd);
  }
}

// ---------------------------------------------------------------- Electron's own files
function electronFiles(projectRoot) {
  const dist = path.join(projectRoot, 'node_modules', 'electron', 'dist');
  const out = new Set();
  const walk = (dir, prefix) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const rel = prefix + e.name;
      if (e.isDirectory()) walk(path.join(dir, e.name), rel + '/'); else out.add(rel.toLowerCase());
    }
  };
  walk(dist, '');
  out.delete('electron.exe');
  out.delete('resources/default_app.asar');
  return out;
}

function listDir(dir, prefix = '') {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    const rel = prefix + e.name;
    if (e.isDirectory()) out.push(...listDir(full, rel + '/'));
    else out.push({ rel, full });
  }
  return out;
}

function scanText(where, text, findings) {
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const { term, re } of PATTERNS) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(line))) {
        const context = line.slice(Math.max(0, m.index - 60), m.index + m[0].length + 60);
        const allow = allowed(where, line);
        findings.push({ where: `${where}:${i + 1}`, term, match: m[0], context: context.trim(), allowed: allow ? allow.why : null });
      }
    }
  });
}

function scanName(where, findings) {
  for (const { term, re } of PATTERNS) {
    re.lastIndex = 0;
    const m = re.exec(where);
    if (m) {
      const allow = allowed(where, where);
      findings.push({ where: `${where} (file name)`, term, match: m[0], context: where, allowed: allow ? allow.why : null });
    }
  }
}

// appDir: the folder with "Asciilands Desktop.exe". Returns { findings, scanned }.
function check(appDir, projectRoot = path.join(__dirname, '..')) {
  const skip = electronFiles(projectRoot);
  const findings = [];
  let scanned = 0;
  for (const { rel, full } of listDir(appDir)) {
    const relPosix = rel.replace(/\\/g, '/');
    if (skip.has(relPosix.toLowerCase()) || /\.exe$/i.test(relPosix) && !relPosix.includes('/')) continue;
    if (relPosix.toLowerCase() === 'resources/app.asar') {
      for (const entry of readAsar(full)) {
        const where = 'app.asar/' + entry.rel;
        scanned++;
        scanName(where, findings);
        if (entry.unpacked || !entry.read) continue;
        if (TEXT_TYPES.has(path.extname(entry.rel).toLowerCase())) scanText(where, entry.read.toString('utf8'), findings);
      }
      continue;
    }
    scanned++;
    scanName(relPosix, findings);
    if (TEXT_TYPES.has(path.extname(relPosix).toLowerCase())) scanText(relPosix, fs.readFileSync(full, 'utf8'), findings);
  }
  return { findings, scanned };
}

function report({ findings, scanned }) {
  const bad = findings.filter(f => !f.allowed);
  const ok = findings.filter(f => f.allowed);
  const lines = [`Leak check: ${scanned} files scanned, ${bad.length} problem(s), ${ok.length} allowed match(es).`];
  for (const f of ok) lines.push(`  allowed  ${f.where}  "${f.match}"  (${f.allowed})`);
  for (const f of bad) lines.push(`  LEAK     ${f.where}  "${f.match}"  ...${f.context}...`);
  return { text: lines.join('\n'), failed: bad.length > 0 };
}

if (require.main === module) {
  const dir = process.argv[2];
  if (!dir || !fs.existsSync(dir)) { console.error('Usage: node scripts/leak-check.js "<app folder>"'); process.exit(2); }
  const result = report(check(path.resolve(dir)));
  console.log(result.text);
  process.exit(result.failed ? 1 : 0);
}

module.exports = { check, report, TERMS, ALLOW };
