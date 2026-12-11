'use strict';
/* interior-geometry: the source of patches.json (node scripts/build-optimizations.js
   writes it; never edit patches.json by hand).

   browserlands/interiors.js "interior-geometry" (off key "interiorGeometry"). To paint the mask the game
   goes through the room on every frame the view moves: for every floor tile,
   step face, open edge and wall it works out the corners in the world (the
   piece's kind, its turn, sines and cosines) and asks the engine where each
   corner is on screen. In a hall that is thousands of corners a frame, and
   neighbouring pieces share most of them.

   The corners in the world only change when the room or the hidden pieces
   do. The patch runs the game's own roomShapes once with a project() that
   writes down the corners it is asked for and a draw() that writes down the
   shapes, and keeps that list while
     - the room is the same object and every tile and member of it has the
       type, place, height and turn it had (compared every frame), and
     - the hidden ids are the same list, id for id.
   On the other frames each different corner is asked from the engine once,
   with the same numbers the game would pass, and the shapes are handed to
   draw() in the game's order. Doors and posts, whose corners come from the
   engine itself, are done by the game's own line every frame. */
const { OFF, lines } = require('../patch-helpers.js');

const GEO_DOOR = "      draw(hull(Array.from({length:8},(_,corner)=>project(...[0,1,2].map(axis=>native('AK_BuildVisualCorner','number',['number','number','number'],[id,corner,axis]))))));";
const GEO_FIND = '  function roomShapes(draw){';
const GEO_REPLACE = lines(
  '  // asciiwraps "interior-geometry": the room\'s shapes in the world, kept while the room and the hidden pieces are the same.',
  '  const __alGeo={room:null,sig:null,hid:null,list:null,pts:null,stats:{built:0,used:0,checked:0,wrong:0}};',
  "  if(typeof window!=='undefined')window.__asciiwrapsMaskGeometry=__alGeo.stats;",
  '  const __alGeoSig=room=>{const v=[room.base,room.tiles.length,room.members.length];for(const list of [room.tiles,room.members])for(const r of list)v.push(r,r.structure_type,r.x,r.y,r.z,r.yaw);return v;};',
  '  const __alGeoSame=(room,v)=>{',
  '    if(!v||v[0]!==room.base||v[1]!==room.tiles.length||v[2]!==room.members.length)return false;',
  '    let i=3;',
  '    for(const list of [room.tiles,room.members])for(const r of list){if(v[i]!==r||v[i+1]!==r.structure_type||v[i+2]!==r.x||v[i+3]!==r.y||v[i+4]!==r.z||v[i+5]!==r.yaw)return false;i+=6;}',
  '    return true;',
  '  };',
  '  function __alGeoBuild(){',
  '    const G=__alGeo,pts=[],list=[],seen=new Map();',
  "    const name=v=>Object.is(v,-0)?'-0':String(v);",
  '    // project() while writing down: the number of the corner; the same corner gets the same number.',
  "    const note=(x,y,z)=>{const k=name(x)+','+name(y)+','+name(z);let i=seen.get(k);if(i===undefined){i=pts.length/3;pts.push(x,y,z);seen.set(k,i);}return i;};",
  '    note.__alDoor=row=>{list.push(row);};',
  '    __alRoomShapesGame(shape=>{list.push(Int32Array.from(shape));},note);',
  '    G.room=active;G.sig=__alGeoSig(active);G.hid=hidden.slice();G.list=list;G.pts=pts;G.stats.built++;',
  '  }',
  '  function roomShapes(draw){',
  `    if(${OFF('interiorGeometry')}||!active)return __alRoomShapesGame(draw,project);`,
  '    const G=__alGeo;',
  '    let same=G.room===active&&__alGeoSame(active,G.sig)&&G.hid.length===hidden.length;',
  '    for(let i=0;same&&i<hidden.length;i++)same=G.hid[i]===hidden[i];',
  '    if(!same)__alGeoBuild();else G.stats.used++;',
  '    const pts=G.pts,at=new Array(pts.length/3),out=globalThis.__asciiwrapsGeoCheck?[]:null;',
  '    for(const s of G.list){',
  '      let shape;',
  '      if(s instanceof Int32Array){',
  '        shape=new Array(s.length);',
  '        for(let k=0;k<s.length;k++){const i=s[k];shape[k]=at[i]||(at[i]=project(pts[i*3],pts[i*3+1],pts[i*3+2]));}',
  '      }else{',
  "        const row=s,id=Number(String(row.id).replace(/^st-/,''));",
  "        shape=hull(Array.from({length:8},(_,corner)=>project(...[0,1,2].map(axis=>native('AK_BuildVisualCorner','number',['number','number','number'],[id,corner,axis])))));",
  '      }',
  '      if(out)out.push(shape.map(q=>[q[0],q[1]]));',
  '      draw(shape);',
  '    }',
  '    // A check for tests (window.__asciiwrapsGeoCheck): the same shapes as the game\'s own code gives now.',
  '    if(out){',
  '      const game=[];__alRoomShapesGame(shape=>{game.push(shape);},project);',
  '      let ok=game.length===out.length;',
  '      for(let i=0;ok&&i<game.length;i++){ok=game[i].length===out[i].length;for(let k=0;ok&&k<game[i].length;k++)ok=Object.is(game[i][k][0],out[i][k][0])&&Object.is(game[i][k][1],out[i][k][1]);}',
  '      G.stats.checked++;if(!ok)G.stats.wrong++;',
  '    }',
  '  }',
  '  function __alRoomShapesGame(draw,project){',
);
const GEO_DOOR_REPLACE = "      if(project.__alDoor)project.__alDoor(row);else draw(hull(Array.from({length:8},(_,corner)=>project(...[0,1,2].map(axis=>native('AK_BuildVisualCorner','number',['number','number','number'],[id,corner,axis]))))));";

module.exports = [
  {
    id: 'interior-geometry',
    file: 'browserlands/interiors.js',
    edits: [{ find: GEO_FIND, replace: GEO_REPLACE }, { find: GEO_DOOR, replace: GEO_DOOR_REPLACE }],
  },
];
