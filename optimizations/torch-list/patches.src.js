'use strict';
/* torch-list: the source of patches.json (node scripts/build-optimizations.js
   writes it; never edit patches.json by hand).

   browserlands/world-effects.js "torch-list": to draw at most 16 torch
   flames, every frame the game asked its structure grid for everything within
   60 units (about 225 grid cells, each looked up by a text key) and went
   through all of it for torches. The patch keeps the torches of that area
   until the character reaches other grid cells or the game makes a new
   structure list; whether each is lit and not hidden is still tested every
   frame by the game's own line, which follows unchanged. */
const { OFF, lines } = require('../patch-helpers.js');

const FIND = '  const rows=(window.akStructuresNear?.(x,y,TORCH_RANGE)||[])';
const TYPES = "   .filter(s=>(s.structure_type==='torch_post'||s.structure_type==='wall_torch')&&Number(s.lit_until_ms)>clock&&!cut.has(s.id))";
const HEAD = ' function torchFlames(x,y,now,reducedMotion,hidden){';

const HELPER = lines(
  ' // asciiwraps "torch-list": the torches among akStructuresNear(x,y,TORCH_RANGE), in its order,',
  ' // kept while the game\'s structure list and the grid cells asked for stay the same.',
  ' const __alTorchCache={rows:null,x0:0,x1:0,y0:0,y1:0,list:null};',
  ' const __alTorches=(x,y)=>{',
  '  const near=window.akStructuresNear,all=window.akStructureRows;',
  `  if(${OFF('torchList')}||typeof near!=='function'||typeof all!=='function')return window.akStructuresNear?.(x,y,TORCH_RANGE)||[];`,
  '  const rows=all(),c=__alTorchCache;',
  '  const x0=Math.floor((x-TORCH_RANGE)/8),x1=Math.floor((x+TORCH_RANGE)/8),y0=Math.floor((y-TORCH_RANGE)/8),y1=Math.floor((y+TORCH_RANGE)/8);',
  '  if(c.list&&c.rows===rows&&c.x0===x0&&c.x1===x1&&c.y0===y0&&c.y1===y1)return c.list;',
  "  const list=(near(x,y,TORCH_RANGE)||[]).filter(s=>s.structure_type==='torch_post'||s.structure_type==='wall_torch');",
  '  c.rows=rows;c.x0=x0;c.x1=x1;c.y0=y0;c.y1=y1;c.list=list;',
  '  return list;',
  ' };',
);

module.exports = [
  {
    id: 'torch-list',
    file: 'browserlands/world-effects.js',
    edits: [
      { find: HEAD, replace: lines(HELPER, HEAD) },
      // The type test is copied in the helper: found here so that the patch is skipped if the game changes it.
      { find: lines(FIND, TYPES), replace: lines('  const rows=__alTorches(x,y)', TYPES) },
    ],
  },
];
