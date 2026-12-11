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
   them, the whole patch is skipped.

   The room cache (off key "roomMemo"). Indoors the game found the room again
   on every half-step: resolveRows over the structures within 150 units, and
   in a room that reaches the edge of that window once more over every
   structure in the region (about 150 ms of every second walking in a large
   market hall). What resolveRows returns depends on the character only
   through
     - the floor tile it stands on (start) and the stairs it is on,
     - which of the heights compared with p.z and p.z+8 lie below it,
     - one last test, beyondWall, of its exact position against the walls.
   So the result is kept under those: the tile and stairs are found with the
   game's own lines among the pieces next to the character (in the list's
   order, as the game finds them), the heights are counted in two sorted
   lists made once per structure list, and beyondWall is asked again every
   time. An entry is used only while the game's structure list is the same
   one, no boat (the only rows that move in place) has changed, and for at
   most a second. A miss runs the game's resolveRows, which also reports the
   tile it started from; the result is kept only if that is the same tile.

   resolve() itself is unchanged: it still asks first for the structures
   within 150 units and then, when the room reaches the edge of that window,
   for all of them. Both questions go through the cache. The one for the
   window is kept together with the window's list of structures and used
   again only while the next window holds exactly the same structures in the
   same order, so it is the answer resolveRows would give. */
const { OFF, lines } = require('../patch-helpers.js');

const OUT = 'if(__alOut){__alOut.start=start;__alOut.stairs=onStairs;}';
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
  '  // asciiwraps "room-early" room cache: what resolveRows(rows,p) returned for the same floor tile,',
  '  // stairs and heights around p.z, while the structure list and the boats are unchanged.',
  '  const __alRoom={rows:null,len:-1,index:null,za:null,zb:null,boats:null,sig:null,map:new Map(),near:new Map(),stats:{hits:0,misses:0,unchecked:0}};',
  "  if(typeof window!=='undefined')window.__asciiwrapsRoomMemo=__alRoom.stats;",
  '  // How many of the sorted values lie below v, and how many at or below it.',
  '  const __alBelow=(a,v)=>{let lo=0,hi=a.length;while(lo<hi){const m=(lo+hi)>>1;if(a[m]<v)lo=m+1;else hi=m;}let up=lo;while(up<a.length&&a[up]===v)up++;return lo+\':\'+up;};',
  '  const __alBoatSig=list=>{const v=[];for(const r of list)v.push(r,r.structure_type,r.x,r.y,r.z,r.yaw);return v;};',
  '  // The tile resolveRows(rows,p) starts from and the stairs it finds, from the pieces next to p in the list\'s order.',
  '  const __alStart=(rows,p)=>{',
  STAIRS,
  FLOORS,
  WELL_1,
  WELL_2,
  '    const start=floors.filter(f=>contains(f,p.x,p.y)).sort((a,b)=>top(b)-top(a))[0];',
  '    return start?{start,onStairs}:null;',
  '  };',
  '  // resolveRows(list,p), from the cache when it holds the same question.',
  '  // rows is the game\'s whole list; list is what resolveRows is asked about (rows, or the pieces within 150 units).',
  '  const __alRoomAt=(rows,list,p)=>{',
  `    if(${OFF('roomMemo')}||typeof p.z!=='number'||!Number.isFinite(p.z))return resolveRows(list,p);`,
  '    const local=__alLocal(rows,p);if(!local)return resolveRows(list,p);',
  '    const M=__alRoom;',
  '    if(M.rows!==rows||M.len!==rows.length){',
  '      const index=new Map(),za=[],zb=[],boats=[];let ok=true;',
  '      for(let i=0;i<rows.length;i++){',
  '        const r=rows[i];if(!r||typeof r.z!==\'number\'){ok=false;break;}',
  '        index.set(r,i);',
  '        if(r.boat||!Number.isFinite(Number(r.x))||!Number.isFinite(Number(r.y)))boats.push(r);',
  '        if(!Number.isFinite(r.z))continue;',
  '        const t=top(r);za.push(t-16,t-8,t+112,t+192,r.z+80,r.z+176);zb.push(r.z);',
  '      }',
  '      M.near.clear();M.rows=rows;M.len=rows.length;M.index=ok?index:null;M.za=Float64Array.from(za).sort();M.zb=Float64Array.from(zb).sort();M.boats=boats;M.sig=__alBoatSig(boats);M.map.clear();',
  '    }',
  '    if(!M.index)return resolveRows(list,p);',
  '    for(const r of local)if(!M.index.has(r))return resolveRows(list,p);',
  '    const sig=__alBoatSig(M.boats);',
  '    if(sig.length!==M.sig.length||sig.some((v,i)=>v!==M.sig[i])){M.sig=sig;M.map.clear();M.near.clear();}',
  '    const at=__alStart(local.slice().sort((a,b)=>M.index.get(a)-M.index.get(b)),p);',
  '    if(!at)return resolveRows(list,p);',
  "    const key=at.start.id+'|'+(at.onStairs?at.onStairs.id:'')+'|'+__alBelow(M.za,p.z)+'|'+__alBelow(M.zb,p.z+8);",
  '    const whole=list===rows,map=whole?M.map:M.near;',
  '    const now=performance.now(),hit=map.get(key);',
  '    let same=!!hit&&hit.stairs===at.onStairs&&now-hit.at<1000;',
  '    if(same&&!whole){same=hit.list.length===list.length;for(let i=0;same&&i<list.length;i++)same=hit.list[i]===list[i];}',
  '    if(same){M.stats.hits++;return hit.walls&&beyondWall(hit.walls,hit.tiles,hit.base,p)?null:hit.room;}',
  '    const out={},room=resolveRows(list,p,out);',
  '    if(out.start&&out.start.id===at.start.id&&out.stairs===at.onStairs){',
  '      M.stats.misses++;if(map.size>=(whole?48:12))map.clear();',
  '      map.set(key,{at:now,room,stairs:at.onStairs,walls:out.walls,tiles:out.tiles,base:out.base,list:whole?null:list});',
  '    }else M.stats.unchecked++;',
  '    return out.walls&&out.bw?null:room;',
  '  };',
);

module.exports = [
  {
    id: 'room-early',
    file: 'browserlands/interiors.js',
    edits: [
      // First, while each copied line is still there once.
      keep(ON_ROOF_1), keep(ON_ROOF_2), keep(STAIRS), keep(FLOORS), keep(WELL_1), keep(WELL_2), { find: START, replace: START + OUT + NOTE }, keep(ROOFS), keep(ROOF_START),
      {
        find: lines('  function resolve(rows,p){', '    if(!p)return null;', '    const near='),
        replace: lines(HELPERS, '  function resolve(rows,p){', '    if(!p)return null;',
          '    {const local=__alLocal(rows,p);if(local&&__alNoFloor(local,p))return null;}', '    const near='),
      },
      { find: '    if(near.length===rows.length)return resolveRows(rows,p);', replace: '    if(near.length===rows.length)return __alRoomAt(rows,rows,p);' },
      { find: '    const room=resolveRows(near,p);', replace: '    const room=__alRoomAt(rows,near,p);' },
      {
        find: '    if(room&&room.tiles.some(t=>Math.abs(t.x-p.x)>NEAR-12||Math.abs(t.y-p.y)>NEAR-12))return resolveRows(rows,p);',
        replace: '    if(room&&room.tiles.some(t=>Math.abs(t.x-p.x)>NEAR-12||Math.abs(t.y-p.y)>NEAR-12))return __alRoomAt(rows,rows,p);',
      },
      // The room cache: resolveRows can hand back where it started and its beyondWall test.
      { find: '  function resolveRows(rows,p){', replace: '  function resolveRows(rows,p,__alOut){' },
      {
        find: '    if(beyondWall(sideWalls,tiles,base,p))return null;',
        replace: '    {const __alBw=beyondWall(sideWalls,tiles,base,p);if(__alOut){__alOut.bw=__alBw;__alOut.walls=sideWalls;__alOut.tiles=tiles;__alOut.base=base;}else if(__alBw)return null;}',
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
