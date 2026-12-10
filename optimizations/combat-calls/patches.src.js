'use strict';
/* combat-calls (CHANGES.md, Experimental optimizations fix 8): the source of patches.json
   (node scripts/build-optimizations.js writes it; never edit patches.json by
   hand). Experimental, off by default. offKey "combatCalls" for both.

   browserlands/combat.js, the per-frame "wildlife-motion" task:
   "creature-calls" drawCreatures() placed each creature with
   native('AK_CombatActor', ...), a Module.ccall with a new list of seven
   'number' types and a new list of arguments each time. With only numbers in
   and no value back, ccall only looks up Module._AK_CombatActor and calls it
   with those arguments (index.js), so the mod calls it directly, with the
   same arguments. Where it is missing, the game's call runs as before.
   "body-colliders" updateColliders() cleared the engine's body colliders and
   added every creature's and other player's body again, every frame. The
   engine keeps them as a plain list (index.wasm: AK_ClearBodyColliders sets
   its count to 0, AK_AddBodyCollider appends one if its five numbers are
   finite and the list has room; nothing else in the engine writes that
   list, which the local movement only reads). The mod works out the same
   bodies the same way, in the same order, and rebuilds the engine's list
   only when that sequence of numbers differs from the one it last built
   (a creature or player moved, came or went; 0 and -0 count as different).
   The same list is left in place otherwise, exactly as a rebuild would make
   it. Turned off, the game's code clears and adds every frame, and the next
   time it is on the list is built again. */
const { OFF, lines } = require('../patch-helpers.js');
const off = OFF('combatCalls');

const ACTOR = "native('AK_CombatActor','void',['number','number','number','number','number','number','number'],";
const RETIRE_FIND = `      ${ACTOR}[i,0,0,0,0,-1,0]);`;
const RETIRE_REPLACE = `      if(!${off}&&typeof Module._AK_CombatActor==='function')Module._AK_CombatActor(i,0,0,0,0,-1,0);else ${ACTOR}[i,0,0,0,0,-1,0]);`;
const PLACE_FIND = `      ${ACTOR}[i,p.x,p.y,p.z,p.h,state,frame]);`;
const PLACE_REPLACE = `      if(!${off}&&typeof Module._AK_CombatActor==='function')Module._AK_CombatActor(i,p.x,p.y,p.z,p.h,state,frame);else ${ACTOR}[i,p.x,p.y,p.z,p.h,state,frame]);`;

// Exported for the tests: the list kept and compared.
const BODIES = lines(
  '  const asciiwrapsBodies={a:new Float64Array(160),n:0,b:new Float64Array(160),last:-1};',
  '  function asciiwrapsNoClear(){}',
  '  function asciiwrapsBody(x,y,z,r,h){const B=asciiwrapsBodies;if(B.n+5>B.a.length){const g=new Float64Array(B.a.length*2);g.set(B.a);B.a=g;}const a=B.a,n=B.n;a[n]=x;a[n+1]=y;a[n+2]=z;a[n+3]=r;a[n+4]=h;B.n=n+5;}',
  '  function asciiwrapsCommit(clear,add){const B=asciiwrapsBodies,a=B.a,n=B.n;',
  '    if(B.last===n){const b=B.b;let i=0;for(;i<n;i++){const u=a[i],v=b[i];if(u!==v||(u===0&&1/u!==1/v))break;}if(i===n)return false;}',
  '    clear();for(let i=0;i<n;i+=5)add(a[i],a[i+1],a[i+2],a[i+3],a[i+4]);',
  '    if(B.b.length<a.length)B.b=new Float64Array(a.length);B.b.set(a.subarray(0,n));B.last=n;return true;}',
);

const COLLIDERS_FIND = lines(
  '  function updateColliders(){',
  '    if(!Module._AK_ClearBodyColliders)return;',
  '    Module._AK_ClearBodyColliders();',
);
const COLLIDERS_REPLACE = lines(
  '  // asciiwraps combat-calls: the engine\'s body list is rebuilt only when the bodies changed.',
  BODIES,
  '  function updateColliders(){',
  '    if(!Module._AK_ClearBodyColliders)return;',
  `    if(${off}){asciiwrapsBodies.last=-1;asciiwrapsColliders(Module._AK_ClearBodyColliders,Module._AK_AddBodyCollider);return;}`,
  '    asciiwrapsBodies.n=0;',
  '    asciiwrapsColliders(asciiwrapsNoClear,asciiwrapsBody);',
  '    asciiwrapsCommit(Module._AK_ClearBodyColliders,Module._AK_AddBodyCollider);',
  '  }',
  // The game's own updateColliders, with its two engine calls passed in.
  '  function asciiwrapsColliders(clear,add){',
  '    clear();',
);
const CREATURE_FIND = '      Module._AK_AddBodyCollider(p.x,p.y,p.z,Number(row.solid_radius)||Math.max(1,(Number(row.body_radius)||2.5)*.7),Number(row.body_height)||80);';
const CREATURE_REPLACE = '      add(p.x,p.y,p.z,Number(row.solid_radius)||Math.max(1,(Number(row.body_radius)||2.5)*.7),Number(row.body_height)||80);';
const PEER_FIND = '      Module._AK_AddBodyCollider(p.x,p.y,p.z,1.0,90);';
const PEER_REPLACE = '      add(p.x,p.y,p.z,1.0,90);';

module.exports = [
  {
    id: 'creature-calls',
    file: 'browserlands/combat.js',
    edits: [
      { find: RETIRE_FIND, replace: RETIRE_REPLACE },
      { find: PLACE_FIND, replace: PLACE_REPLACE },
    ],
  },
  {
    id: 'body-colliders',
    file: 'browserlands/combat.js',
    edits: [
      { find: COLLIDERS_FIND, replace: COLLIDERS_REPLACE },
      { find: CREATURE_FIND, replace: CREATURE_REPLACE },
      { find: PEER_FIND, replace: PEER_REPLACE },
    ],
  },
];
// For scripts/optimizations-tests.js (not part of patches.json).
Object.defineProperty(module.exports, 'BODIES', { value: BODIES, enumerable: false });
