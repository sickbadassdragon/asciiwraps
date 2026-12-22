#!/usr/bin/env node
'use strict';
/* Writes the website's uri/regions.json (gh-pages branch): every region's name by its hex (q, r), for the
   share page's "Region" row. From the wiki's map feed (its zones list:
   [id, name, biome, q, r, ...]); the wiki's feeds don't allow other sites to
   read them, so the page can't ask the wiki itself.

   Run again when the game adds lands:  node scripts/build-region-names.js <the site's folder>/uri/regions.json */
const fs = require('fs');
const path = require('path');

const FEED = 'https://wiki.asciilands.io/api/map?realm=eu';
const OUT = process.argv[2];

async function main() {
  if (!OUT) throw new Error('name the file to write: node scripts/build-region-names.js <site>/uri/regions.json');
  const res = await fetch(FEED, { headers: { 'user-agent': 'asciiwraps-region-names' } });
  if (!res.ok) throw new Error(`${FEED}: HTTP ${res.status}`);
  const zones = (await res.json()).zones;
  if (!Array.isArray(zones) || !zones.length) throw new Error('the feed has no zones');
  const rows = [];
  for (const z of zones) {
    const [id, name, , q, r] = z;
    if (typeof name !== 'string' || !name.trim() || !Number.isSafeInteger(q) || !Number.isSafeInteger(r)) continue;
    rows.push([q, r, name.trim().slice(0, 64)]);
  }
  rows.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = { format: 1, source: 'wiki.asciilands.io/api/map', generated: new Date().toISOString().slice(0, 10), regions: rows };
  fs.writeFileSync(OUT, JSON.stringify(out) + '\n');
  console.log(`${rows.length} regions -> ${path.relative(process.cwd(), OUT)} (${fs.statSync(OUT).size} bytes)`);
}
main().catch(e => { console.error(e.message); process.exit(1); });
