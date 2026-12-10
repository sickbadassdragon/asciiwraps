'use strict';
/* room-early: the source of patches.json (node scripts/build-optimizations.js
   writes it; never edit patches.json by hand).

   browserlands/interiors.js "room-early": on every half-step the room code
   went through all the region's structures several times, to find in the end
   that no floor is under the character and no roof above it. Every one of
   those tests can only pass for a structure within 4.4 units of the character
   (the game's own contains()). The patch first asks the game's own 8-unit
   structure grid (akStructuresInBox) for the pieces that close, runs the
   game's same tests on those, and answers "no room" / "nothing to hide" at
   once when they find nothing. Anything else goes the game's own way.

   The tests are copies of the game's lines, so each copied line is also a
   "find" here (replaced by itself plus a note): when the game changes one of
   them, the whole patch is skipped. */
const { OFF, lines } = require('../patch-helpers.js');

const NOTE = ' // asciiwraps room-early: copied above; both must change together';
const keep = line => ({ find: line, replace: line + NOTE });

const ON_ROOF_1 = "    return rows.some(r=>['roof','roof_inner','roof_outer'].includes(kind(r))&&contains(r,p.x,p.y,.1)&&p.z>=roofHeight(r,p.x,p.y)-8&&p.z<roofHeight(r,p.x,p.y)+72)";
const ON_ROOF_2 = "      &&!rows.some(r=>['roof','roof_inner','roof_outer','floor','flat_roof'].includes(kind(r))&&contains(r,p.x,p.y,.1)&&roofHeight(r,p.x,p.y)>p.z+72);";
const STAIRS = "    const onStairs=rows.find(r=>kind(r)==='stairs'&&contains(r,p.x,p.y)&&p.z>=r.z-8&&p.z<r.z+104);";
const FLOORS = "    let floors=rows.filter(r=>FLOORS.includes(kind(r)) && p.z>=top(r)-(onStairs?16:8) && p.z<top(r)+(onStairs?112:192));";
const WELL_1 = "    for(const r of rows)if(kind(r)==='stairs'&&p.z>=r.z+80&&p.z<r.z+176)";
const WELL_2 = "      floors.push({...r,id:r.id+'-well',structure_type:'wood_floor',z:r.z+96});";
const START = "    const start=floors.filter(f=>contains(f,p.x,p.y)).sort((a,b)=>top(b)-top(a))[0];if(!start)return null;";
const ROOFS = "      const roofs=rows.filter(r=>['roof','roof_inner','roof_outer','floor','flat_roof'].includes(kind(r))&&r.z>p.z+16&&r.z<=p.z+TALL+32);";
const ROOF_START = "      const start=roofs.filter(r=>contains(r,p.x,p.y,.1)).sort((a,b)=>a.z-b.z)[0];";

const HELPERS = lines(
  '  // asciiwraps "room-early": the structures close enough to p for contains() to pass',
  '  // (reach 3.1*1.415 = 4.39), from the game\'s own grid; null when that cannot be used.',
  '  const __alLocal=(rows,p)=>{',
  `    if(${OFF('roomEarly')})return null;`,
  "    const box=root.akStructuresInBox,all=root.akStructureRows;",
  "    if(typeof box!=='function'||typeof all!=='function'||all()!==rows)return null;",
  '    const x=Number(p.x),y=Number(p.y);if(!Number.isFinite(x)||!Number.isFinite(y))return null;',
  '    const near=box(x-4.5,y-4.5,x+4.5,y+4.5);',
  '    return near.length<rows.length?near:null;',
  '  };',
  '  // True when resolveRows(rows,p) returns null before it looks past p: on a roof, or no floor at p.',
  '  const __alNoFloor=(rows,p)=>{',
  '    if(onRoof(rows,p))return true;',
  STAIRS,
  FLOORS,
  WELL_1,
  WELL_2,
  '    return !floors.some(f=>contains(f,p.x,p.y));',
  '  };',
  '  // True when hiddenMembers(rows,null,p) has no roof over p to start from.',
  "  const __alNoCanopy=(rows,p)=>onRoof(rows,p)||!rows.some(r=>['roof','roof_inner','roof_outer','floor','flat_roof'].includes(kind(r))&&r.z>p.z+16&&r.z<=p.z+TALL+32&&contains(r,p.x,p.y,.1));",
);

module.exports = [
  {
    id: 'room-early',
    file: 'browserlands/interiors.js',
    edits: [
      // First, while each copied line is still there once.
      keep(ON_ROOF_1), keep(ON_ROOF_2), keep(STAIRS), keep(FLOORS), keep(WELL_1), keep(WELL_2), keep(START), keep(ROOFS), keep(ROOF_START),
      {
        find: lines('  function resolve(rows,p){', '    if(!p)return null;', '    const near='),
        replace: lines(HELPERS, '  function resolve(rows,p){', '    if(!p)return null;',
          '    {const local=__alLocal(rows,p);if(local&&__alNoFloor(local,p))return null;}', '    const near='),
      },
      {
        find: "      if(!p||options.mode==='off'||onRoof(rows,p))return [];",
        replace: lines("      if(!p||options.mode==='off')return [];",
          '      {const local=__alLocal(rows,p);if(local&&__alNoCanopy(local,p))return [];}',
          '      if(onRoof(rows,p))return [];'),
      },
    ],
  },
];
