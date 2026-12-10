'use strict';
/* interior-view: the source of patches.json (node scripts/build-optimizations.js
   writes it; never edit patches.json by hand).

   browserlands/interiors.js, the interior view's update() (every 50 ms) and
   the Dollhouse mask (every frame):
   "interior-view"   Dollhouse zoom and the room cutaway switch on or off only
                     after 4 agreeing updates (150 ms); the first is at once.
   "interior-cache"  which pieces to hide (and the sight-line wedges, the
                     circle split and the change key) are worked out again only
                     when the town's pieces, the room, the view mode or the
                     position or facing change, or after a second.
   "interior-hide"   the hidden ids go to the engine in ascending order, one
                     direct call each (up to its 8192 limit).
   "interior-mask"   the dark mask reuses its pixel buffer while its size stays
                     the same.
   "interior-shapes" the Dollhouse mask: hidden ids looked up in a Set, a room's
                     open edges worked out once per room, direct engine calls,
                     and the room picture and finished mask reused while
                     nothing that shapes them changed.
   offKey "interior": set, every part runs the game's own code.

   Moved word for word from src/game-patches.js (IV_*, IC_*, IH_*, IM_*, IS_*). */
const { OFF, lines } = require('../patch-helpers.js');

// ---------------------------------------------------------------- interiors.js update()
// The game's own lines, kept word for word as the fallback in each patch.
const IV_FIND = lines(
  "    if(!!next!==!!active)console.debug('[debug] interior '+(next?'enter':'leave')+' mode='+mode+' zone='+snap?.currentZoneId);",
  '    root.akSetInteriorView?.(!!next&&!!settings.zoom);',
  '    active=next;',
);
const IV_REPLACE = lines(
  `    if(${OFF('interior')}){`,
  IV_FIND,
  '    }else{',
  // The zoom and the room take effect after 4 agreeing updates spanning 150 ms;
  // the very first, and any while not in the world, at once.
  '    const s=update.__asciilandsView||(update.__asciilandsView={zoom:undefined,has:false,cand:\'\',n:0,at:0});',
  '    const zoom=!!next&&!!settings.zoom,has=!!next,t=performance.now();',
  '    if(s.zoom===undefined||!ready||!p||(zoom===s.zoom&&has===s.has)){s.zoom=zoom;s.has=has;s.cand=\'\';s.n=0;}',
  '    else{const c=zoom+\':\'+has;if(c!==s.cand){s.cand=c;s.n=1;s.at=t;}else s.n++;if(s.n>=4&&t-s.at>=150){s.zoom=zoom;s.has=has;s.cand=\'\';s.n=0;}}',
  '    const shown=s.has?(next||active):null;',
  "    if(!!shown!==!!active)console.debug('[debug] interior '+(shown?'enter':'leave')+' mode='+mode+' zone='+snap?.currentZoneId);",
  '    root.akSetInteriorView?.(s.zoom);',
  '    active=shown;',
  '    }',
);

const IC_FIND = lines(
  '    const all=hiddenMembers(rows,active,ready?p:null,{mode,previous:new Set(hidden.concat(circle))});',
  '    ({always:hidden,circle}=settings.circle?circleSplit(active,all):{always:all,circle:[]});',
  '    wedges=settings.sight?sightWedges(rows,active,p):[];',
  "    const nextKey=mode+':'+(snap?.currentZoneId||'')+':'+hidden.slice().sort().join(',')+'|'+circle.slice().sort().join(',')+':'+JSON.stringify(active?.tiles.map(tile=>[tile.x,tile.y,top(tile),tile.yaw])||[]);",
);
const IC_REPLACE = lines(
  '    let nextKey;{',
  '    const c=update.__asciilandsHidden||(update.__asciilandsHidden={rows:null,key:null,at:0});',
  '    const q=ready&&p?p:null,t=performance.now();',
  // Same town (the row list is only replaced when a piece changes), same room,
  // mode and region, and the position within half a unit, facing within half a degree.
  `    const key=${OFF('interior')}?null:[mode,rows.length,snap?.currentZoneId||'',active?active.base+'/'+active.tiles.map(r=>r.id).join(','):'-',`,
  "      q?Math.round(q.x*2)+','+Math.round(q.y*2)+','+Math.round(q.z*2)+','+Math.round((Number(q.yaw)||0)*2):'-'].join('|');",
  '    if(key!==null&&c.rows===rows&&c.key===key&&t-c.at<1000){hidden=c.hidden;circle=c.circle;wedges=c.wedges;nextKey=c.nextKey;}',
  '    else{',
  IC_FIND.replace('    const nextKey=', '    nextKey='),
  '    if(key!==null){c.rows=rows;c.key=key;c.at=t;c.hidden=hidden;c.circle=circle;c.wedges=wedges;c.nextKey=nextKey;}else{c.rows=null;c.key=null;}',
  '    }}',
);

const IH_FIND = "      for(const id of hidden)native('AK_InteriorHide','void',['number'],[Number(String(id).replace(/^st-/,''))]);";
const IH_REPLACE = lines(
  `      {const f=!${OFF('interior')}&&hidden.length<=8192&&typeof Module==='object'&&typeof Module._AK_InteriorHide==='function'?Module._AK_InteriorHide:null;`,
  "      if(f){const ids=new Int32Array(hidden.length);for(let i=0;i<hidden.length;i++)ids[i]=Number(String(hidden[i]).replace(/^st-/,''));ids.sort();for(let i=0;i<ids.length;i++)f(ids[i]);}",
  '      else',
  IH_FIND,
  '      }',
);

const IM_FIND = "    const [out,outG]=cellCanvas('out',cols,rows),image=outG.createImageData(cols,rows),px=image.data;";
const IM_REPLACE = `    const [out,outG]=cellCanvas('out',cols,rows),image=(!${OFF('interior')}&&paintBlack.__asciilandsImage&&paintBlack.__asciilandsImage.width===cols&&paintBlack.__asciilandsImage.height===rows)?paintBlack.__asciilandsImage:(paintBlack.__asciilandsImage=outG.createImageData(cols,rows)),px=image.data;`;

// ---------------------------------------------------------------- interiors.js, the Dollhouse mask
// paintBlack() runs every frame. Under a large roofed market (about 6,700 ids hidden) it took
// about 54 ms a frame: roomShapes() looked each room piece up in the hidden list with
// hidden.includes (maskFloors and ghostFloors too), openEdges() compared every tile edge with
// every wall and every other tile, and the picture was filled, read back and written again.
// The engine's projection (AK_ProjectInteriorPoint) returns whole cells, so a few points cannot
// tell whether the camera moved: the shapes themselves are projected every frame (one direct
// call per number, as ccall makes it) and compared with the last frame's. When they, the grid
// and the view are the same, so is the room picture (and with the same fade and tone, the mask).
const IS_OFF = OFF('interior');
const IS_HELPERS_FIND = '  const kinds=new WeakMap(),turns=new WeakMap(),stepFaceCache=new WeakMap();';
const IS_HELPERS_REPLACE = lines(
  IS_HELPERS_FIND,
  '  // asciiwraps "interior-shapes": lookups and caches for the mask drawn every frame.',
  `  const __alOff=()=>!!${IS_OFF},__alNum=t=>t==='number';`,
  '  // The hidden ids as a Set, made again when the list is replaced.',
  '  let __alHidList=null,__alHidLen=-1,__alHidSet=null;',
  '  const __alHas=(list,id)=>{',
  '    if(__alOff())return list.includes(id);',
  '    if(list!==__alHidList||list.length!==__alHidLen){__alHidSet=new Set(list);__alHidList=list;__alHidLen=list.length;}',
  '    return __alHidSet.has(id);',
  '  };',
  '  // A room\'s base and rows in order, with the values openEdges reads from them.',
  '  const __alRoomRows=room=>{const v=[room.base,room.tiles.length,room.members.length];for(const list of [room.tiles,room.members])for(const r of list)v.push(r,r.structure_type,r.x,r.y,r.z,r.yaw);return v;};',
  '  const __alSameRoom=(room,v)=>{',
  '    if(!v||v[0]!==room.base||v[1]!==room.tiles.length||v[2]!==room.members.length)return false;',
  '    let i=3;',
  '    for(const list of [room.tiles,room.members])for(const r of list){if(v[i]!==r||v[i+1]!==r.structure_type||v[i+2]!==r.x||v[i+3]!==r.y||v[i+4]!==r.z||v[i+5]!==r.yaw)return false;i+=6;}',
  '    return true;',
  '  };',
  '  const __alEdges=new WeakMap();let __alEdgesLast=null;',
  '  // The mask\'s last room shapes (in cells), its room picture, and the fade and tone of its last output.',
  '  const __alMask={head:null,flat:null,room:null,alpha:NaN,tone:null};',
  '  const __alSameShapes=(shapes,f)=>{',
  '    if(!f)return false;let k=0;',
  '    for(const s of shapes){if(f[k++]!==s.length)return false;for(const q of s)if(f[k++]!==q[0]||f[k++]!==q[1])return false;}',
  '    return k===f.length;',
  '  };',
  '  function __alShapes(head,toCell){',
  '    const shapes=[],m=__alMask;',
  '    roomShapes(points=>{shapes.push(toCell(points));});',
  '    let hit=!!(m.head&&m.room)&&m.head.length===head.length;',
  '    for(let i=0;hit&&i<head.length;i++)hit=m.head[i]===head[i];',
  '    hit=hit&&__alSameShapes(shapes,m.flat);',
  '    if(!hit){const f=[];for(const s of shapes){f.push(s.length);for(const q of s)f.push(q[0],q[1]);}m.head=head;m.flat=f;m.room=null;m.tone=null;}',
  '    return {hit,shapes};',
  '  }',
);
const IS_MASKFLOORS_FIND = '    return active.members.filter(r=>FLOORS.includes(kind(r))&&!hidden.includes(r.id))';
const IS_MASKFLOORS_REPLACE = '    return active.members.filter(r=>FLOORS.includes(kind(r))&&!__alHas(hidden,r.id))';
const IS_GHOSTS_FIND = "    return active.members.filter(r=>kind(r)==='floor'&&hidden.includes(r.id)&&r.z>=p.z+16&&r.z<active.base+200);";
const IS_GHOSTS_REPLACE = "    return active.members.filter(r=>kind(r)==='floor'&&__alHas(hidden,r.id)&&r.z>=p.z+16&&r.z<active.base+200);";
const IS_NATIVE_FIND = '  const native=(name,result,types=[],args=[])=>Module.ccall(name,result,types,args);';
const IS_NATIVE_REPLACE = lines(
  '  const native=(name,result,types=[],args=[])=>{',
  // ccall passes number arguments through, calls Module['_'+name] and returns its result as it is.
  "    if(!__alOff()&&(result==='number'||result==='void')){const f=Module['_'+name];if(typeof f==='function'&&types.every(__alNum))return f(...args);}",
  '    return Module.ccall(name,result,types,args);',
  '  };',
);
const IS_EDGES_FIND = lines(
  '  function openEdges(room){',
  '    if(!room)return [];',
);
const IS_EDGES_REPLACE = lines(
  '  function openEdges(room){',
  '    if(!room)return [];',
  '    if(__alOff())return __alOpenEdges(room);',
  '    let hit=__alEdges.get(room);',
  '    if(!hit||!__alSameRoom(room,hit.rows)){',
  // A room found again from the same rows (each step while walking) has the same edges.
  '      hit=__alEdgesLast&&__alSameRoom(room,__alEdgesLast.rows)?__alEdgesLast:{rows:__alRoomRows(room),edges:__alOpenEdges(room)};',
  '      __alEdges.set(room,hit);',
  '    }',
  '    __alEdgesLast=hit;',
  '    return hit.edges;',
  '  }',
  '  function __alOpenEdges(room){',
  '    if(!room)return [];',
);
const IS_MEMBERS_FIND = "      if(hidden.includes(row.id)||!['wall','window_wall','doorway','door','stairs','railing','post'].includes(kind(row)))continue;";
const IS_MEMBERS_REPLACE = "      if(__alHas(hidden,row.id)||!['wall','window_wall','doorway','door','stairs','railing','post'].includes(kind(row)))continue;";
const IS_ROOM_FIND = lines(
  "    const [,roomG]=cellCanvas('room',cols,rows);",
  '    roomShapes(points=>polygon(toCell(points),roomG));',
  '    const room=roomG.getImageData(0,0,cols,rows).data;',
);
const IS_ROOM_REPLACE = lines(
  `    const alMask=${IS_OFF}?null:__alMask,alShapes=alMask?__alShapes([cols,rows,vx,vy,vw,vh],toCell):null;`,
  '    if(!alMask)__alMask.head=null;',
  '    let room;',
  '    if(alShapes&&alShapes.hit)room=alMask.room;',
  '    else{',
  "    const [,roomG]=cellCanvas('room',cols,rows);",
  '    if(alShapes)for(const shape of alShapes.shapes)polygon(shape,roomG);',
  '    else roomShapes(points=>polygon(toCell(points),roomG));',
  '    room=roomG.getImageData(0,0,cols,rows).data;',
  '    if(alMask)alMask.room=room;',
  '    }',
);
const IS_TONE_FIND = '    const tone=[3,6,5].map((dark,i)=>Math.round(dark+((sky[i]*.7+.3)*255-dark)*day));';
const IS_TONE_REPLACE = lines(
  IS_TONE_FIND,
  // Without sight lines the mask is the room picture, the fade and the tone only: the last one is
  // still on the out canvas.
  '    const alOut=cells.out;',
  '    if(alShapes&&alShapes.hit&&!sight&&alMask.alpha===alpha&&alMask.tone&&alMask.tone[0]===tone[0]&&alMask.tone[1]===tone[1]&&alMask.tone[2]===tone[2]&&alOut&&alOut.width===cols&&alOut.height===rows){',
  "      ctx.globalCompositeOperation='source-over';",
  '      const smooth=ctx.imageSmoothingEnabled;ctx.imageSmoothingEnabled=false;',
  '      ctx.drawImage(alOut,vx,vy,vw,vh);',
  '      ctx.imageSmoothingEnabled=smooth;',
  "      telemetry?.addStageMs('interiors_mask_ms',performance.now()-start);",
  '      return;',
  '    }',
  '    if(alMask)alMask.tone=null;',
);
const IS_PUT_FIND = '    outG.putImageData(image,0,0);';
const IS_PUT_REPLACE = lines(
  IS_PUT_FIND,
  '    if(alMask&&!sight){alMask.alpha=alpha;alMask.tone=tone;}',
);

const FILE = 'browserlands/interiors.js';
module.exports = [
  { id: 'interior-view', file: FILE, edits: [{ find: IV_FIND, replace: IV_REPLACE }] },
  { id: 'interior-cache', file: FILE, edits: [{ find: IC_FIND, replace: IC_REPLACE }] },
  { id: 'interior-hide', file: FILE, edits: [{ find: IH_FIND, replace: IH_REPLACE }] },
  { id: 'interior-mask', file: FILE, edits: [{ find: IM_FIND, replace: IM_REPLACE }] },
  {
    id: 'interior-shapes',
    file: FILE,
    // In file order; each find occurs once in the game's text and in no replacement before it.
    edits: [
      { find: IS_HELPERS_FIND, replace: IS_HELPERS_REPLACE },
      { find: IS_MASKFLOORS_FIND, replace: IS_MASKFLOORS_REPLACE },
      { find: IS_GHOSTS_FIND, replace: IS_GHOSTS_REPLACE },
      { find: IS_NATIVE_FIND, replace: IS_NATIVE_REPLACE },
      { find: IS_EDGES_FIND, replace: IS_EDGES_REPLACE },
      { find: IS_MEMBERS_FIND, replace: IS_MEMBERS_REPLACE },
      { find: IS_ROOM_FIND, replace: IS_ROOM_REPLACE },
      { find: IS_TONE_FIND, replace: IS_TONE_REPLACE },
      { find: IS_PUT_FIND, replace: IS_PUT_REPLACE },
    ],
  },
];
