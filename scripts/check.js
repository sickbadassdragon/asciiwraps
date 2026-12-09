'use strict';
/* npm run check: a syntax check (node --check) of every JavaScript file in
   src\, scripts\ and, when present, personal\ (optional local extras, not
   part of this repository). */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const files = [];
const walk = dir => {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory() && e.name !== 'node_modules') walk(full);
    else if (/\.(c|m)?js$/.test(e.name)) files.push(full);
  }
};
for (const dir of ['src', 'scripts', 'personal']) walk(path.join(ROOT, dir));

let failed = 0;
for (const file of files) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: ['ignore', 'ignore', 'pipe'] });
  } catch (err) {
    failed++;
    console.error('FAIL ' + path.relative(ROOT, file) + '\n' + String(err.stderr || err.message));
  }
}
console.log(`${files.length - failed} of ${files.length} files OK`);
process.exit(failed ? 1 : 0);
