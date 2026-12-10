'use strict';
/* ground-wear: the source of patches.json (node scripts/build-optimizations.js
   writes it; never edit patches.json by hand).

   browserlands/ground-wear.js:
   "ground-wear-diff"   while a footstep trail fades, sync() copied and compared
                        the region's whole worn-ground map every frame. That part
                        is done again only when the region's cells or the map
                        changed; the result is the same empty difference.
                        offKey "groundWearDiff".
   "ground-wear-slices" a large batch of worn ground (a whole region, on
                        arrival) goes to the engine in slices over the next
                        frames, in the same order; later batches wait behind it.
                        offKey "groundWearSlices".

   Moved word for word from src/game-patches.js (GWD_*, GWS_*). */
const { OFF, lines } = require('../patch-helpers.js');

// ---- browserlands/ground-wear.js "ground-wear-diff". sync() runs every frame
// while any footstep trail cell fades (75 s after anyone nearby walks). Each run
// copied the region's worn cells into a new Map, compared it with what the engine
// was last given, and copied it again. Only receive() changes a region's cells,
// and it always bumps version; a new map changes appliedKey (and empties
// applied). So while appliedKey and version are the same as at the last full
// comparison, applied already equals the region's cells and the difference is
// empty: that part is skipped. The trail part runs as before.
const GWD_WANT_FIND = '  const want=new Map(zones.get(zone)||[]),traceWant=new Map();';
const GWD_WANT_REPLACE = lines(
  `  const __alSame=!${OFF('groundWearDiff')}&&sync.__alWear===appliedKey+'|'+version;`,
  '  const want=__alSame?null:new Map(zones.get(zone)||[]),traceWant=new Map();',
);
const GWD_LIST_FIND = lines(
  '  const list=changes(want,applied);',
  '  applied=new Map(want);',
);
const GWD_LIST_REPLACE = lines(
  '  const list=__alSame?[]:changes(want,applied);',
  '  if(!__alSame)applied=new Map(want);',
  `  sync.__alWear=${OFF('groundWearDiff')}?'':appliedKey+'|'+version;`,
);

// ---- browserlands/ground-wear.js "ground-wear-slices". On arrival in a region
// the zone-transfer listener sends every worn cell of the region in one engine
// call (184 ms in a busy town, inside the frame that already holds the map
// load). A batch over 2,048 cells is split into slices of 2,048 that go to the
// engine in the following frames, up to about 6 ms a frame, in the same order.
// While slices wait, any later batch waits behind them, so every cell ends with
// the level the game gave it last. Slices for a map that is no longer loaded are
// dropped: the game's own call would have gone to that map, which a new map
// replaces with fresh ground.
const GWS_HELPER_FIND = lines(
  ' function sync(){',
  '  const nowMs=Date.now();',
);
const GWS_HELPER_REPLACE = lines(
  ' // asciiwraps "ground-wear-slices": large batches of worn cells go to the engine in slices over the next frames.',
  ' const __alWq={items:[],key:\'\',raf:0,stats:{batches:0,slices:0,cells:0,ms:0,maxMs:0,dropped:0}};',
  ' globalThis.__asciilandsWearSlices=__alWq;',
  ' const __alWqSize=3*2048,__alWqBudget=6;',
  ' function __alWqSend(M,part){',
  '  const t=performance.now(),r=send(M,\'_AK_GroundWearApply\',part),d=performance.now()-t,s=__alWq.stats;',
  '  s.slices++;s.cells+=part.length/3;s.ms+=d;if(d>s.maxMs)s.maxMs=d;return r;',
  ' }',
  ' function __alWqDrain(M,budget){',
  '  const t=performance.now();let r=0;',
  '  do{r+=__alWqSend(M,__alWq.items.shift())|0;}while(__alWq.items.length&&performance.now()-t<budget);',
  '  return r;',
  ' }',
  ' function __alWqStep(){',
  '  __alWq.raf=0;',
  '  if(!__alWq.items.length)return;',
  '  const M=window.Module;',
  "  if(!M||!M._AK_TerrainGeneration||currentZone()+'|'+M._AK_TerrainGeneration()!==__alWq.key){__alWq.stats.dropped+=__alWq.items.length;__alWq.items.length=0;return;}",
  '  if(ready())__alWqDrain(M,__alWqBudget);',
  '  if(__alWq.items.length)__alWq.raf=requestAnimationFrame(__alWqStep);',
  ' }',
  ' function __alWearSend(M,list){',
  `  const off=${OFF('groundWearSlices')};`,
  '  if(__alWq.items.length&&__alWq.key!==appliedKey){__alWq.stats.dropped+=__alWq.items.length;__alWq.items.length=0;}',
  '  if(off&&__alWq.items.length)__alWqDrain(M,Infinity);',
  "  if(off||typeof requestAnimationFrame!=='function'||(!__alWq.items.length&&list.length<=__alWqSize))return send(M,'_AK_GroundWearApply',list);",
  '  __alWq.key=appliedKey;__alWq.stats.batches++;',
  '  for(let i=0;i<list.length;i+=__alWqSize)__alWq.items.push(list.slice(i,i+__alWqSize));',
  '  if(!__alWq.raf)__alWq.raf=requestAnimationFrame(__alWqStep);',
  '  return 0;',
  ' }',
  GWS_HELPER_FIND,
);
const GWS_SEND_FIND = "   const patches=send(M,'_AK_GroundWearApply',list);";
const GWS_SEND_REPLACE = '   const patches=__alWearSend(M,list);';

const FILE = 'browserlands/ground-wear.js';
module.exports = [
  {
    id: 'ground-wear-diff',
    file: FILE,
    edits: [{ find: GWD_WANT_FIND, replace: GWD_WANT_REPLACE }, { find: GWD_LIST_FIND, replace: GWD_LIST_REPLACE }],
  },
  {
    id: 'ground-wear-slices',
    file: FILE,
    edits: [{ find: GWS_HELPER_FIND, replace: GWS_HELPER_REPLACE }, { find: GWS_SEND_FIND, replace: GWS_SEND_REPLACE }],
  },
];
