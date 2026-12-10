'use strict';
/* sign-paths: the source of patches.json (node scripts/build-optimizations.js
   writes it; never edit patches.json by hand).

   browserlands/signs.js "sign-paths": for every sign in reading range, every
   frame, the game tests whether walls stand between the character and the
   sign. clearPath went through every structure of the region to skip all but
   those within 4.25 units of the line tested. The patch hands it the
   structures of that box from the game's own grid (akStructuresInBox); the
   game's loop and its tests follow unchanged. */
const { OFF, lines } = require('../patch-helpers.js');

const HEAD = '  function clearPath(structures,a,b,slabs=true){';
const LOOP = '    for(const row of structures){';
const SKIP = '      if(row.x<Math.min(a[0],b[0])-4.25||row.x>Math.max(a[0],b[0])+4.25||row.y<Math.min(a[1],b[1])-4.25||row.y>Math.max(a[1],b[1])+4.25)continue;';

const HELPER = lines(
  '  // asciiwraps "sign-paths": the structures clearPath does not skip (those within 4.25 of',
  '  // the line\'s box) are all in this list from the game\'s grid; null when it cannot be used.',
  '  const __alSignRows=(structures,a,b)=>{',
  `    if(${OFF('signPaths')})return null;`,
  '    const box=window.akStructuresInBox,all=window.akStructureRows;',
  "    if(typeof box!=='function'||typeof all!=='function'||all()!==structures)return null;",
  '    const x0=Math.min(a[0],b[0])-4.25,x1=Math.max(a[0],b[0])+4.25,y0=Math.min(a[1],b[1])-4.25,y1=Math.max(a[1],b[1])+4.25;',
  '    if(!(Number.isFinite(x0)&&Number.isFinite(x1)&&Number.isFinite(y0)&&Number.isFinite(y1)))return null;',
  '    const near=box(x0,y0,x1,y1);',
  '    return near.length<structures.length?near:null;',
  '  };',
);

module.exports = [
  {
    id: 'sign-paths',
    file: 'browserlands/signs.js',
    edits: [{
      // The skip test's 4.25 is what the helper's box is made from: part of the find.
      find: lines(HEAD, LOOP, SKIP),
      replace: lines(HELPER, HEAD, '    {const local=__alSignRows(structures,a,b);if(local)structures=local;}', LOOP, SKIP),
    }],
  },
];
