'use strict';
/* Small, local changes to the official client's own code, applied as it
   loads. Each belongs to one switch in the Performance menu (its group), and
   each one:
     - finds its target by exact text or by name, and when the target is not
       there (the game changed) does nothing at all, with one console note;
     - only changes work the page does for itself. Nothing that is sent to the
       game's server, and no game state, is changed.

   Game performance patches (group gamePatches, on by default):
   1. game_web_app.js, structure updates. For every structure in a state
      message the client compares the old and new copy with
          JSON.stringify(previousStructure) !== JSON.stringify(st)
      which turns both into text every time. The patch asks a structural
      comparison instead (window.__asciilandsSameJson, appended to the same
      script). It only says "same" when the two would give exactly the same
      JSON (same keys in the same order, same values); anything unusual
      counts as "different", which is what the game did anyway.
   2. page/hud-dedup.js: Module.hudOverlay display setters called again with
      exactly the arguments of their last call, while what they show is still
      as they left it, are skipped, and the floating labels write only what
      differs. Pure display code only; see that file.
   3. browserlands/interiors.js, the interior view's update() (every 50 ms):
      "interior-view"   Dollhouse zoom and the room cutaway switch on or off
                        only after 4 agreeing updates (150 ms); the first is
                        at once. Under a roofed market the room was found and
                        lost on alternate updates, and each switch resized the
                        whole render target.
      "interior-cache"  which pieces to hide (and the sight-line wedges, the
                        circle split and the change key) are worked out again
                        only when the town's pieces, the room, the view mode or
                        the position (in half units) or facing (in half
                        degrees) change, or after a second.
      "interior-hide"   when the hidden set changes, the ids go to the engine
                        in ascending order, one direct call each. The engine
                        keeps them sorted, so this appends instead of moving
                        the list for every id. Only up to its 8192 limit, so
                        the same ids are kept.
      "interior-mask"   the dark mask reuses its pixel buffer while its size
                        stays the same (every pixel is written each time).
      "interior-shapes" the Dollhouse mask, drawn every frame: hidden ids are
                        looked up in a Set (made again when the list is
                        replaced), the room's open edges are worked out once
                        per room, engine calls with numbers only go to the
                        export directly, and the room picture and the finished
                        mask are reused while the room's shapes (as projected,
                        in cells), the grid, the view, the fade and the tone
                        are the same as last frame.
   4. browserlands/ui-game.js "hud-tidy": the label tidy after each frame's
      labels asks page/hud-dedup.js first, which says to skip it when no label
      moved or changed since the last one, less than 500 ms ago.
   5. game_web_app.js "menu-close": closing the game menu ran seven window
      closers. One whose window is already closed and hidden (and whose
      refresh would only hide it again) is skipped. The town and settings
      closers always run: they also reset other things.
   6. browserlands/game-menu.js:
      "menu-focus"      after the menu closes, giving the focus back (which
                        makes the page work out its layout at once) waits for
                        the next frame, when the page does that anyway.
      "menu-refresh"    the refresh every 150 ms rebuilt the Use and Rest
                        buttons and the cursor hint; they are rebuilt only
                        when what they show changes.
   7. game_web_app.js "lazy-state": each state change is published to about
      26 listeners with a full copy of the game's state, which none of them
      reads from the message (they ask for what they need). The copy is made
      the first time something reads it, from the same state.
   8. browserlands/zone-boundary.js "zone-rect": the region-edge guide asked
      the canvas for its position every frame; it uses the game's own cached
      copy (akCanvasRect), as the rest of the game does.
   10. browserlands/world-effects.js "effects-emitters": every glyph of a
      fire asked the engine for its own depth test. A fire's flame, smoke and
      sparks now share one test above the flame (as torches already do), and its
      low glow shares the fire's own ground test. Projections are unchanged.
   11. browserlands/world-effects.js "rune-glow": the glow around carved runes
      used a canvas shadow blur; it is drawn as wide faint strokes instead.
   12. browserlands/ground-wear.js "ground-wear-diff": while a footstep trail
      fades, sync() runs every frame and copied and compared the region's whole
      worn-ground map each time. That part is done again only when the region's
      cells or the map changed (its version or the map key); the result is the
      same empty difference.
   13. game_web_app.js "discovery-cache": every position update (every frame)
      runs syncIdentityToWS(), which read the discovered-regions list from
      localStorage, merged it and wrote it back. That block is skipped while
      everything it reads is the same as when it last ran (including the stored
      text), so its result would be the same.
   14. game_web_app.js "travel-push": the region state that arrives with a
      crossing put every structure and resource node into the engine, and the
      map load that follows clears them and puts them all in again. When a map
      load follows, the first set is left out; when none follows (or something
      goes wrong) they are put in as the game does.
   15. browserlands/ground-wear.js "ground-wear-slices": a large batch of worn
      ground (a whole region, on arrival) goes to the engine in slices over the
      next frames, in the same order; later batches wait behind it.
   16. game_web_app.js "minimap-defer": a minimap rebuild asked for by the zone
      panel (thousands of building marks on arrival) runs in the next frame.
   17. browserlands/react-shell.js, the forge screen (smithing):
      "forge-clock"     the screen's own tick function, which its 100 ms timer
                        calls, is also called once a frame. The Heat and Cool
                        buttons (and those of the hardening steps) were left
                        disabled for up to 100 ms after each new 250 ms tick
                        (clicks on them were lost); they now open within a
                        frame. The timer stays.
      "forge-keys"      the R (heat) and F (cool) keys, refused by that same
                        possibly stale tick, look at the current tick (the
                        same check the game makes before sending) instead.
                        Nothing else about the keys changes, and the message
                        sent is the game's own, built by its own code.
      "forge-portrait"  the drawing of the piece (an SVG of about 900 nodes,
                        set as HTML on every heat change and blow) is brought
                        to the new markup in place, node by node, instead of
                        being thrown away and parsed again. Same markup.
   Every part also checks window.__asciilandsPerfOff (set by the app when the
   switch goes off) and then does exactly what the game's own code does.

   Open panels instantly (group instantPanels, on by default):
   9. game_web_app.js, using a chest, crafting station or market stall. The
      game asks the server first (station_visit) and opens the window only on
      its answer. Two one-line hooks tell page/instant-panels.js when that
      question has been sent and when its answer has been handled, after the
      game's own code in both places; that script shows a "loading" copy of
      the game's menu window in between. Both hooks or neither: one without
      the other is never applied.
   Nothing else is patched. */

const SAME_JSON = `
;(function () {
  'use strict';
  // True only when JSON.stringify(a) === JSON.stringify(b) is certain.
  function same(a, b, depth) {
    if (a === b) return true;
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object' || depth > 64) return false;
    var arr = Array.isArray(a);
    if (arr !== Array.isArray(b)) return false;
    if (arr) {
      if (a.length !== b.length) return false;
      for (var i = 0; i < a.length; i++) if (!same(a[i], b[i], depth + 1)) return false;
      return true;
    }
    var pa = Object.getPrototypeOf(a), pb = Object.getPrototypeOf(b);
    if (pa !== Object.prototype || pb !== Object.prototype) return false;
    if (typeof a.toJSON === 'function' || typeof b.toJSON === 'function') return false;
    var ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (var k = 0; k < ka.length; k++) {
      if (ka[k] !== kb[k]) return false;
      if (!same(a[ka[k]], b[ka[k]], depth + 1)) return false;
    }
    return true;
  }
  window.__asciilandsSameJson = function (a, b) { return same(a, b, 0); };
})();
`;

// The page half of instant panels (page/instant-panels.js) defines this. When
// it is missing or switched off, the hooks do nothing; an error in it never
// reaches the game's code.
const PANEL_HOOK = name => `if (window.__asciilandsPanelOpen) try { window.__asciilandsPanelOpen.${name}; } catch (panelHookErr) {}`;

const GAME_WEB_APP = /\/play\/game_web_app\.js(\?|$)/;
const script = name => new RegExp('/play/browserlands/' + name.replace(/[.-]/g, '\\$&') + '(\\?|$)');

// True when the app has switched a part off at run time (the switch in the
// Performance menu, or a measurement). Then the game's own code runs.
const OFF = part => `(globalThis.__asciilandsPerfOff&&(globalThis.__asciilandsPerfOff.all||globalThis.__asciilandsPerfOff.${part}))`;
const lines = (...l) => l.join('\n');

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

// ---------------------------------------------------------------- game_web_app.js
// Close menus: a closer is skipped only when its window's flag is off and its
// element is already hidden, so all it would do is hide it again (and sync the
// backdrop, which the always-run closers at the end do).
const MC_FIND = lines(
  '              closeInventoryModal(); closeBuildModal(); closeStationCraftModal();',
  '              closeGovernanceModal(); closeTravelModal(); closeMarketModal(); closeSettingsModal();',
);
const hiddenEl = id => `(function(n){return !n||n.hidden;})(document.getElementById('${id}'))`;
const MC_REPLACE = lines(
  `              if (${OFF('menuClose')}) { closeInventoryModal(); closeBuildModal(); closeStationCraftModal(); }`,
  '              else {',
  `                if (ak_uiState.inventoryOpen || !${hiddenEl('inventory-panel')} || !${hiddenEl('inventory-modal')}) closeInventoryModal();`,
  `                if (ak_uiState.buildOpen || !${hiddenEl('build-modal')}) closeBuildModal();`,
  `                if (ak_uiState.stationCraftOpen || ak_uiState.stationCraftType !== '' || !${hiddenEl('station-craft-modal')}) closeStationCraftModal();`,
  '              }',
  `              closeGovernanceModal();`,
  `              if (${OFF('menuClose')} || ak_uiState.travelOpen || !${hiddenEl('travel-modal')}) closeTravelModal();`,
  `              if (${OFF('menuClose')} || ak_uiState.marketOpen) closeMarketModal();`,
  '              closeSettingsModal();',
);

// The published state copy, made when first read. Defined in the same order
// as the game's object literal, so its keys list the same.
const LS_FIND = lines(
  '        var payload = {',
  "          reason: String(reason || 'state'),",
  '          snapshot: window.Browserlands.state.snapshot()',
  '        };',
);
const LS_REPLACE = lines(
  `        var payload;`,
  `        if (${OFF('lazyState')}) payload = {`,
  "          reason: String(reason || 'state'),",
  '          snapshot: window.Browserlands.state.snapshot()',
  '        };',
  '        else {',
  "          payload = { reason: String(reason || 'state') };",
  '          (function (api, target) {',
  '            var value, made = false;',
  "            Object.defineProperty(target, 'snapshot', { enumerable: true, configurable: true,",
  '              get: function () { if (!made) { made = true; value = api.snapshot(); } return value; },',
  '              set: function (next) { made = true; value = next; } });',
  '          })(window.Browserlands.state, payload);',
  '        }',
);

// ---------------------------------------------------------------- game-menu.js
const MF_FIND = lines(
  '      if (previousFocus && previousFocus !== document.body && previousFocus.isConnected && !menu.contains(previousFocus)) previousFocus.focus();',
  '      else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();',
);
const MF_REPLACE = lines(
  `      if (${OFF('menuClose')}) {`,
  MF_FIND,
  '      } else {',
  // In the next frame, unless the menu has opened again by then.
  '        const back = previousFocus;',
  '        requestAnimationFrame(() => {',
  '          if (!menu.hidden) return;',
  '          if (back && back !== document.body && back.isConnected && !menu.contains(back)) back.focus();',
  '          else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();',
  '        });',
  '      }',
);

// The Use button: rebuilt when its target, label or hold progress changes.
const MU_FIND = lines(
  "      use.hidden=!target||target.kind==='offer';use.replaceChildren();",
  "      if(target){const key=document.createElement('kbd');key.textContent='F';",
  '        // Work held on F (target.progress above 0) shows as a ring round the key cap.',
  "        use.append(target.progress>0?window.BrowserlandsHoldRing.wrap(key,target.progress):key,document.createTextNode(' '+target.label));}",
);
const MU_REPLACE = lines(
  "      use.hidden=!target||target.kind==='offer';",
  `      const useSig=target?(target.progress>0?'r'+target.progress:'k')+'|'+target.label:'',useKeep=!${OFF('timers')}&&use.__asciilandsSig===useSig&&use.childNodes.length===(target?2:0);`,
  '      if(!useKeep){use.__asciilandsSig=useSig;use.replaceChildren();',
  "      if(target){const key=document.createElement('kbd');key.textContent='F';",
  '        // Work held on F (target.progress above 0) shows as a ring round the key cap.',
  "        use.append(target.progress>0?window.BrowserlandsHoldRing.wrap(key,target.progress):key,document.createTextNode(' '+target.label));}}",
);
// The Rest button: rebuilt when resting starts or stops or its numbers change.
const MR_FIND = lines(
  '      rest.replaceChildren();',
  "      const restKey = document.createElement('kbd'); restKey.textContent = 'Z';",
  '      if (resting) {',
  "        const pips = document.createElement('span'); pips.className = 'rest-cozy';",
  "        pips.textContent = '●'.repeat(resting.cozy) + '○'.repeat(Math.max(0, resting.max - resting.cozy));",
  "        rest.append(restKey, document.createTextNode(' Stand up, Cozy '), pips, document.createTextNode(' +' + resting.health_per_sec + ' HP/s'));",
);
const MR_REPLACE = lines(
  `      const restSig = resting ? [resting.cozy, resting.max, resting.health_per_sec].join('|') : '-', restKeep = !${OFF('timers')} && rest.__asciilandsSig === restSig && rest.childNodes.length === (resting ? 4 : 2);`,
  '      if (!restKeep) { rest.__asciilandsSig = restSig; rest.replaceChildren(); }',
  "      const restKey = document.createElement('kbd'); restKey.textContent = 'Z';",
  '      if (resting) {',
  "        const pips = document.createElement('span'); pips.className = 'rest-cozy';",
  "        pips.textContent = '●'.repeat(resting.cozy) + '○'.repeat(Math.max(0, resting.max - resting.cozy));",
  "        if (!restKeep) rest.append(restKey, document.createTextNode(' Stand up, Cozy '), pips, document.createTextNode(' +' + resting.health_per_sec + ' HP/s'));",
);
const MS_FIND = "        rest.append(restKey, document.createTextNode(' Sit and rest'));";
const MS_REPLACE = "        if (!restKeep) rest.append(restKey, document.createTextNode(' Sit and rest'));";
// The cursor hint: written when the pointer lock changes.
const MN_FIND = "      if (note) note.innerHTML = document.pointerLockElement ? '<span><kbd>Tab / Esc</kbd> release cursor</span><span><kbd>Alt</kbd> hold cursor</span>' : '<span>Click world to look</span><span><kbd>Alt</kbd> cursor</span>';";
const MN_REPLACE = lines(
  `      const noteLock = !!document.pointerLockElement, noteKeep = !!note && !${OFF('timers')} && note.__asciilandsLock === noteLock && note.childNodes.length === 2;`,
  '      if (note && !noteKeep) note.__asciilandsLock = noteLock;',
  '      if (note && !noteKeep) note.innerHTML = document.pointerLockElement ? \'<span><kbd>Tab / Esc</kbd> release cursor</span><span><kbd>Alt</kbd> hold cursor</span>\' : \'<span>Click world to look</span><span><kbd>Alt</kbd> cursor</span>\';',
);

// ---- browserlands/world-effects.js "effects-emitters": one depth test per fire
// instead of one per glyph, as torches already do. Each glyph of a fire called
// point(), which asked the engine for a depth test (_AK_EffectVisible) and then
// projected it. The fire's flame, smoke and sparks now share one test just above
// the flame, and its low glow shares the game's own ground test (which also sets
// its depth for characters in front). Every glyph is still projected exactly as
// before. The engine's projection returns the centre of a character cell, so a
// frame fitted to a few projections could not place glyphs within half a pixel
// of the game's own; projections are not touched. (Re-setting ctx.font was looked
// at too: each emitter sets two different sizes in turn, so it is never set to
// the text it already holds.)
const FX_POINT_FIND = lines(
  ' function point(x,y,z,seen){',
  '  if(!seen&&!Module._AK_EffectVisible?.(x,y,z))return null;',
);
const FX_POINT_REPLACE = lines(
  ' const __fx={on:false,vis:false,lowVis:false,lowZ:0,stats:{fires:0}};',
  ' globalThis.__asciilandsFx=__fx;',
  ' function __fxBegin(vis,lowVis,lowZ){',
  `  __fx.on=!${OFF('effects')};if(!__fx.on)return;`,
  '  __fx.vis=vis;__fx.lowVis=lowVis;__fx.lowZ=lowZ;__fx.stats.fires++;',
  ' }',
  ' function point(x,y,z,seen){',
  '  if(__fx.on&&!seen){if(!(z<=__fx.lowZ?__fx.lowVis:__fx.vis))return null;seen=true;}',
  '  if(!seen&&!Module._AK_EffectVisible?.(x,y,z))return null;',
);
const FX_FIRE_FIND = lines(
  '   const ground=point(fire.x,fire.y,fire.z),depth=ground?ground[1]:-1e9;',
  "   const base=fire.z+(meteor?64:lava?8:fire.structure_type==='stove'?58:big?128:24),intensity=meteor?.38:lava?.9:busy?1:.65;",
);
const FX_FIRE_REPLACE = lines(
  '   __fx.on=false;',
  FX_FIRE_FIND,
  '   __fxBegin(!!Module._AK_EffectVisible?.(fire.x,fire.y,base+8),!!ground,fire.z+8);',
);
const FX_CALLS_FIND = lines(
  '  }ctx.globalAlpha=1;',
  '  torchFlames(x,y,now,reducedMotion,hidden);',
);
const FX_CALLS_REPLACE = lines(
  '  }__fx.on=false;ctx.globalAlpha=1;',
  '  torchFlames(x,y,now,reducedMotion,hidden);',
);
const FX_DRAW_FIND = "draw(c,f){ctx=c;canvas=f;frame(f.now,f.reducedMotion);}";
const FX_DRAW_REPLACE = 'draw(c,f){ctx=c;canvas=f;__fx.on=false;try{frame(f.now,f.reducedMotion);}finally{__fx.on=false;}}';

// ---- browserlands/world-effects.js "rune-glow": the soft glow around a carved
// rune was a stroke with a canvas shadow blur of 7 line widths, and the mark
// itself had a blur of 2. A canvas blur is a separate filter pass for every
// stroke drawn. The glow is drawn instead as three wide, faint strokes under
// the original glow stroke, with no blur; colours, the breathing and the
// underwater fade are unchanged.
// The three wide strokes, widest first: width in line widths and share of the glow's
// alpha. Fitted to the blurred original in an offline render (mean difference 0.5 of
// 255 per channel, against 1.4 with no glow at all).
const RG_GLOW = [[12, 0.06], [8, 0.06], [5, 0.12]];
const RG_FIND = lines(
  "      ctx.globalAlpha=memo.alpha*breathe*.8*depth;stroke(paths,'rgba('+tint+',.6)',w*2.6,w*7);   // the soft glow",
  "      ctx.globalAlpha=memo.alpha*breathe*depth;stroke(paths,'rgba('+tint+',.85)',w,w*2);       // the mark",
);
const RG_REPLACE = lines(
  `      if(${OFF('effects')}){`,
  RG_FIND,
  '      }else{const glow=memo.alpha*breathe*.8*depth;',
  ...RG_GLOW.map(([width, share]) => "      ctx.globalAlpha=glow*" + share + ";stroke(paths,'rgba('+tint+',.9)',w*" + width + ",0);"),
  "      ctx.globalAlpha=glow;stroke(paths,'rgba('+tint+',.6)',w*2.6,0);",
  "      ctx.globalAlpha=memo.alpha*breathe*depth;stroke(paths,'rgba('+tint+',.85)',w,0);}",
);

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

// ---- game_web_app.js "discovery-cache". syncIdentityToWS() runs before every
// position update the engine sends (Module.linkEnsureInit, every frame). Its
// world-discovery block read the discovered-regions list from localStorage
// (thousands of regions), merged it with the server's copy, marked the current
// region and its neighbours, and wrote it back. Run again with the same inputs
// it gives an equal list and writes the same text. It is skipped while all of
// these are the same objects or values as right after it last ran: the world
// graph (and its node list and length), the state object and its
// worldDiscovery, the discovery object it produced (and its zones object), the
// storage key, the current region, the neighbour list (and its length), and the
// stored text itself (read from localStorage each time and compared).
const DC_FIND = lines(
  '        configureFieldGuide();',
  '        if (ak_worldGraphState.data)',
  '        {',
  '          ak_worldGraphState.discovery = mergeWorldDiscoveryStates(',
  '            (ak_wsState.authoritativeState && ak_wsState.authoritativeState.worldDiscovery) || null,',
  '            loadWorldDiscoveryState()',
  '          );',
  '          updateWorldDiscoveryFromCurrentZone();',
  '          persistWorldDiscoveryState();',
  '        }',
);
const DC_REPLACE = lines(
  '        configureFieldGuide();',
  '        if (ak_worldGraphState.data)',
  '        {',
  '          var alDcLook = null;',
  `          if (!${OFF('discoveryCache')}) try {`,
  '            var alDcGraph = ak_worldGraphState.data, alDcStore = worldDiscoveryStorageKey(alDcGraph.world_id), alDcState = ak_wsState.authoritativeState || null;',
  '            alDcLook = { graph: alDcGraph, nodes: alDcGraph.nodes, nodeCount: Array.isArray(alDcGraph.nodes) ? alDcGraph.nodes.length : -1,',
  '              state: alDcState, auth: (alDcState && alDcState.worldDiscovery) || null, key: alDcStore, zone: String(ak_wsState.currentZoneId || \'\'),',
  '              neighbors: ak_wsState.zoneNeighbors, neighborCount: Array.isArray(ak_wsState.zoneNeighbors) ? ak_wsState.zoneNeighbors.length : -1,',
  '              raw: window.localStorage ? window.localStorage.getItem(alDcStore) : null };',
  '          } catch (alDcErr) { alDcLook = null; }',
  '          var alDcLast = window.__asciilandsDiscoveryMemo, alDcOut = ak_worldGraphState.discovery;',
  '          if (!(alDcLook && alDcLast && alDcOut && alDcLast.out === alDcOut && alDcLast.zones === alDcOut.zones &&',
  '            alDcLast.graph === alDcLook.graph && alDcLast.nodes === alDcLook.nodes && alDcLast.nodeCount === alDcLook.nodeCount &&',
  '            alDcLast.state === alDcLook.state && alDcLast.auth === alDcLook.auth && alDcLast.key === alDcLook.key && alDcLast.zone === alDcLook.zone &&',
  '            alDcLast.neighbors === alDcLook.neighbors && alDcLast.neighborCount === alDcLook.neighborCount && alDcLast.raw === alDcLook.raw))',
  '          {',
  '          window.__asciilandsDiscoveryMemo = null;',
  '          ak_worldGraphState.discovery = mergeWorldDiscoveryStates(',
  '            (ak_wsState.authoritativeState && ak_wsState.authoritativeState.worldDiscovery) || null,',
  '            loadWorldDiscoveryState()',
  '          );',
  '          updateWorldDiscoveryFromCurrentZone();',
  '          persistWorldDiscoveryState();',
  '          // What this block read and made, as it is now that it has run.',
  '          if (alDcLook) try {',
  '            var alDcNow = ak_wsState.authoritativeState || null, alDcMade = ak_worldGraphState.discovery;',
  '            alDcLook.state = alDcNow; alDcLook.auth = (alDcNow && alDcNow.worldDiscovery) || null;',
  '            alDcLook.out = alDcMade; alDcLook.zones = alDcMade && alDcMade.zones;',
  '            alDcLook.raw = window.localStorage ? window.localStorage.getItem(alDcLook.key) : null;',
  '            window.__asciilandsDiscoveryMemo = alDcMade ? alDcLook : null;',
  '          } catch (alDcErr2) { window.__asciilandsDiscoveryMemo = null; }',
  '          }',
  '        }',
);

// ---- game_web_app.js "travel-push". A crossing's travel_result carries the new
// region's state. applyAuthoritativeStatePayload(msg.state, true) clears the
// engine's structures and resource nodes and puts in every one of the new
// region's (5,970 structures took 233 ms). Then the map load is requested; when
// it finishes, akOnLoadReady runs reapplyAuthoritativeStateToWasm('map-ready'),
// which clears them all again and puts every one in again (the load itself also
// empties the engine's building instances). With this patch, when a map load
// will follow (worked out before the state is applied, from the map and region the
// message names, with the same tests maybeRequestZoneMapLoad makes), the pushes
// made while it is applied are kept in a list instead; when none will follow,
// nothing is kept and the game's own path runs unchanged. A kept list:
//   - when, after maybeRequestZoneMapLoad('travel_result'), a map load is
//     requested or pending, waits; the next clear of the engine's
//     structures or nodes (the map-ready reapply, or any other full state message)
//     drops it, since everything in it is put in again from the state then;
//   - when no map load was asked for after all (the load call failed), is put
//     in at once, in the same task;
//   - if applying it throws, is put in at once, as far as it got;
//   - if the crossing ends without such a clear (failure, disconnect), or 10 s
//     pass, is put in from the current state (each id's current row; ids
//     removed since, and ids a later state message pushed itself, are skipped).
// Only the engine calls (and what pushAuthoritative*ToWasm does with them) move;
// the state itself is set exactly as before.
const TP_APPLY_FIND = lines(
  '          applyAuthoritativeStatePayload(msg.state, true);',
  '        if (!msg || !msg.ok)',
);
const TP_APPLY_REPLACE = lines(
  '        {',
  '          var alTp = msg.ok && window.__asciilandsTravelPush ? window.__asciilandsTravelPush.begin(msg) : null, alTpDone = false;',
  '          try { applyAuthoritativeStatePayload(msg.state, true); alTpDone = true; }',
  '          finally { if (alTp) alTp.hold(!alTpDone); }',
  '        }',
  '        if (!msg || !msg.ok)',
);
const TP_DECIDE_FIND = "        maybeRequestZoneMapLoad('travel_result');";
const TP_DECIDE_REPLACE = lines(
  TP_DECIDE_FIND,
  '        if (window.__asciilandsTravelPush) window.__asciilandsTravelPush.decide();',
);
const TP_NODE_FIND = lines(
  '              pushAuthoritativeNodeToWasm(node);',
  '          }',
  '        }',
  '        for (const removed of statePayload.removed_structures || []) {',
);
const TP_NODE_REPLACE = lines(
  "              (window.__asciilandsTravelPush && window.__asciilandsTravelPush.keep(node, 'node')) || pushAuthoritativeNodeToWasm(node);",
  '          }',
  '        }',
  '        for (const removed of statePayload.removed_structures || []) {',
);
const TP_STRUCT_FIND = lines(
  '            pushAuthoritativeStructureToWasm(st);',
  '        }',
  '        var towns = Array.isArray(statePayload.towns) ? statePayload.towns : [];',
);
const TP_STRUCT_REPLACE = lines(
  "            (window.__asciilandsTravelPush && window.__asciilandsTravelPush.keep(st, 'structure')) || pushAuthoritativeStructureToWasm(st);",
  '        }',
  '        var towns = Array.isArray(statePayload.towns) ? statePayload.towns : [];',
);
const TP_RESET_S_FIND = lines(
  '      function resetAuthoritativeStructuresInWasm()',
  '      {',
);
const TP_RESET_S_REPLACE = lines(
  TP_RESET_S_FIND,
  "        if (window.__asciilandsTravelPush) window.__asciilandsTravelPush.cleared('structure');",
);
const TP_RESET_N_FIND = lines(
  '      function resetAuthoritativeNodesInWasm()',
  '      {',
);
const TP_RESET_N_REPLACE = lines(
  TP_RESET_N_FIND,
  "        if (window.__asciilandsTravelPush) window.__asciilandsTravelPush.cleared('node');",
);
const TRAVEL_PUSH = `
;(function () {
  'use strict';
  // asciiwraps "travel-push": see game-patches.js.
  var off = function () { var o = globalThis.__asciilandsPerfOff; return !!(o && (o.all || o.travelPush)); };
  var list = { structure: [], node: [] }, taking = false, timer = 0, rel = null;
  // Ids a later state message pushed itself while the list waited (the engine has those
  // as the game left them, so they are not put in again).
  var since = { structure: {}, node: {} };
  function drop() { list = { structure: [], node: [] }; since = { structure: {}, node: {} }; stopTimer(); }
  var stats = { held: 0, notHeld: 0, dropped: 0, pushedNow: 0, pushedLater: 0, last: '' };
  function stopTimer() { if (timer) { clearTimeout(timer); timer = 0; } }
  // Whether maybeRequestZoneMapLoad('travel_result') will ask for a map load (or wait
  // for one), worked out before the state is applied as it will be after it: the same tests on
  // the map and region the message names (applyZoneStateFromMessage), read without
  // side effects. When it says no, nothing is kept and the game's path runs unchanged.
  function loadFollows(msg) {
    try {
      if (typeof RequestMapLoad !== 'function') return false;
      var target = normalizeRuntimeAssetRel(msg && msg.map_rel ? String(msg.map_rel) : (ak_wsState.currentMapRel || ''));
      if (!target.length) return false;
      var loaded = typeof GetCurrentMapRel === 'function' ? String(GetCurrentMapRel() || '') : '';
      if (loaded !== target) return true;
      var zone = msg && msg.zone_id ? String(msg.zone_id) : (msg && msg.destination_zone_id ? String(msg.destination_zone_id) : String(ak_wsState.currentZoneId || ''));
      return !!ak_wsState.loadedZoneId && !!zone && ak_wsState.loadedZoneId !== zone && typeof Module._AK_ForceNextMapLoad === 'function';
    } catch (err) { return false; }
  }
  // Puts the kept rows in: the rows themselves (same task), or each id's current row.
  function putIn(current, why) {
    var nodes = list.node, structures = list.structure, pushed = since;
    drop();
    if (!nodes.length && !structures.length) return;
    stats.last = why + ':' + nodes.length + '/' + structures.length;
    var state = ak_wsState.authoritativeState || {};
    // A node's look comes from the map named in currentMapRel when it is pushed; the
    // game pushed these before the message moved currentMapRel to the new map.
    var nowRel = ak_wsState.currentMapRel, swap = rel !== null && rel !== nowRel;
    if (swap) ak_wsState.currentMapRel = rel;
    try {
      for (var i = 0; i < nodes.length; i++) {
        var nid = String(nodes[i].id || '');
        var node = !current ? nodes[i] : pushed.node[nid] ? null : (state.resourceNodes || {})[nid];
        if (node) pushAuthoritativeNodeToWasm(node);
      }
    } finally { if (swap && ak_wsState.currentMapRel === rel) ak_wsState.currentMapRel = nowRel; }
    for (var j = 0; j < structures.length; j++) {
      var sid = String(structures[j].id || '');
      var row = !current ? structures[j] : pushed.structure[sid] ? null : (state.structures || {})[sid];
      if (row) pushAuthoritativeStructureToWasm(row);
    }
    if (current) stats.pushedLater++; else stats.pushedNow++;
  }
  var api = {
    stats: stats,
    pending: function () { return list.structure.length + list.node.length; },
    // Before the travel_result state is applied: keep its engine pushes, when a map load will follow.
    begin: function (msg) {
      if (off()) return null;
      // A list still waiting from an earlier crossing: applying this state clears the engine's
      // structures and nodes and puts its own in, so the old list has nothing left to do.
      if (list.structure.length || list.node.length) { stats.dropped++; drop(); }
      if (!loadFollows(msg)) { stats.notHeld++; return null; }
      taking = true;
      rel = ak_wsState.currentMapRel;
      return api;
    },
    // Called for every structure or node push from a state message: kept while taking,
    // otherwise only noted (when a list waits) and pushed by the game as usual.
    keep: function (row, kind) {
      if (!taking) { if (list[kind].length) since[kind][String((row && row.id) || '')] = true; return false; }
      list[kind].push(row);
      return true;
    },
    // After the state is applied. If it threw, what it got to goes in now.
    hold: function (threw) {
      taking = false;
      if (threw) { putIn(false, 'error'); return; }
      if (list.structure.length || list.node.length) { stopTimer(); timer = setTimeout(function () { timer = 0; putIn(true, 'timeout'); }, 10000); }
    },
    // After maybeRequestZoneMapLoad: without a map load to follow, in now.
    decide: function () {
      if (!list.structure.length && !list.node.length) return;
      if (off() || !(ak_wsState.mapLoadRequestedRel || ak_wsState.pendingMapReload)) putIn(false, 'no-load');
      else stats.held++;
    },
    // The engine's structures (or nodes) were cleared: what was kept goes in again from the state anyway.
    cleared: function (kind) {
      if (taking || !list[kind].length) return;
      stats.dropped++;
      stats.last = 'cleared:' + kind + ':' + list[kind].length;
      list[kind] = []; since[kind] = {};
      if (!list.structure.length && !list.node.length) stopTimer();
    },
  };
  window.__asciilandsTravelPush = api;
  // A crossing that ends without the map-ready clear (failed, disconnected).
  window.addEventListener('browserlands-zone-transfer', function (event) {
    if (event.detail && event.detail.active) return;
    if (list.structure.length || list.node.length) putIn(true, 'transfer-end');
  });
})();
`;

// ---- game_web_app.js "minimap-defer". refreshZonePanel() ends with
// refreshZoneMinimap(show), which on arrival in a region (or after a building
// change) builds a mark for every building on the minimap (about 6,000 SVG
// elements, 142 ms, inside the map-ready frame). When that call would rebuild
// the buildings (the map is shown, its 200 ms throttle has passed, and the
// buildings changed or the map's layers are new), it runs in the next frame
// instead, once for any number of asks; whether the map is shown is then worked
// out as the game's own minimap timer does. Every other call runs at once.
const MD_FIND = lines(
  '        refreshBuildModeDock(show);',
  '        refreshZoneMinimap(show);',
);
const MD_REPLACE = lines(
  '        refreshBuildModeDock(show);',
  `        if (${OFF('minimapDefer')} || !window.__asciilandsMinimapDefer || !window.__asciilandsMinimapDefer(show)) refreshZoneMinimap(show);`,
);
const MINIMAP_DEFER = `
;(function () {
  'use strict';
  // asciiwraps "minimap-defer": see game-patches.js.
  var raf = 0, stats = { deferred: 0, asks: 0, ran: 0 };
  function run() {
    raf = 0;
    stats.ran++;
    refreshZoneMinimap(isRuntimePlayable() && !ak_uiState.inGameMenuVisible);
  }
  window.__asciilandsMinimapDefer = function (show) {
    if (raf) {
      // Hidden now: cancel and let this call hide it at once.
      if (!show) { cancelAnimationFrame(raf); raf = 0; return false; }
      stats.asks++;
      return true;
    }
    if (!show || typeof requestAnimationFrame !== 'function') return false;
    var panel = document.getElementById('minimap-panel'), svg = document.getElementById('minimap-svg');
    if (!panel || !svg) return false;
    if (svg._mapRefreshAt && performance.now() - svg._mapRefreshAt < 200) return false;
    var cache = svg._mapLayers;
    if (cache && cache.structureRevision === minimapStructureRevision && cache.buildings && cache.buildings.parentNode === svg) return false;
    stats.deferred++;
    raf = requestAnimationFrame(run);
    return true;
  };
  window.__asciilandsMinimapDefer.stats = stats;
})();
`;

// ---------------------------------------------------------------- react-shell.js, the forge screen
// The forge screen keeps the current 250 ms tick in its state, updated by
//     let e=setInterval(mt,100);return()=>clearInterval(e)
// and disables Heat, Cool and the hardening steps' buttons (and ignores R and F) while that
// state says the tick of the last action has not passed. The state can be up
// to 100 ms old, so a click just after a new tick began was lost, although
// the game's own check before sending (in ht(), with a fresh mt()) and the
// server would take it. mt() is the game's own: it works out the tick and
// cools the piece to it, and is called again by every action anyway.
const FC_FIND = 'let e=setInterval(mt,100);return()=>clearInterval(e)';
const FC_REPLACE = 'let e=setInterval(mt,100),asciilandsClock=window.__asciilandsForgeClock?.(mt);return()=>{clearInterval(e);asciilandsClock?.()}';
const FORGE_CLOCK = `
;(function () {
  'use strict';
  // asciiwraps "forge-clock": see game-patches.js. Calls the forge's own tick
  // function once a frame while the forge screen's timer runs; the returned
  // function stops it. Switched off, the frames pass without a call.
  var off = function () { var o = globalThis.__asciilandsPerfOff; return !!(o && (o.all || o.forgeClock)); };
  var stats = { started: 0, calls: 0 };
  window.__asciilandsForgeClock = function (tick) {
    if (typeof tick !== 'function' || typeof requestAnimationFrame !== 'function') return null;
    var raf = 0, live = true;
    var step = function () {
      if (!live) return;
      raf = requestAnimationFrame(step);
      if (off()) return;
      stats.calls++;
      try { tick(); } catch (e) {}      // the game's own timer still calls it and reports
    };
    stats.started++;
    raf = requestAnimationFrame(step);
    return function () { live = false; cancelAnimationFrame(raf); };
  };
  window.__asciilandsForgeClock.stats = stats;
})();
`;

// "forge-keys": the same state also gates R and F. Next to it, the same
// check with the tick as it is now (the one ht() makes before it sends);
// R and F are refused only when both say so. In file order.
const FK_GATE_FIND = 'et=z||$e||!!t&&!ue||Ge&&S<x.current.next,';
const FK_GATE_REPLACE = FK_GATE_FIND + 'asciilandsGate=()=>{let n=mt();return z||n>=ve||!!t&&!ue||Ge&&n<x.current.next},';
const FK_HEAT_FIND = 'if(et||!ht([`h`]))return;';
const FK_HEAT_REPLACE = `if(et&&(${OFF('forgeKeys')}||asciilandsGate())||!ht([\`h\`]))return;`;
const FK_COOL_FIND = 'if(et||!b.current.heat||!ht([`c`]))return;';
const FK_COOL_REPLACE = `if(et&&(${OFF('forgeKeys')}||asciilandsGate())||!b.current.heat||!ht([\`c\`]))return;`;

// "forge-portrait": the piece's drawing is BrowserlandsForgedBlades.portraitSVG()
// set with dangerouslySetInnerHTML. Every heat change recolours every cell, so
// React set new HTML (about 900 SVG nodes) many times a second while working.
// The portrait's element gets a ref; the helper gives that one element its own
// innerHTML setter, which parses the new markup into a template and brings the
// live nodes to it (attributes, text, added or removed nodes). The result is
// the same markup; nodes that did not change are left alone.
const FP_FIND = 'className:`smith-portrait`+(a.small?` is-small`:``),dangerouslySetInnerHTML:p(s)';
const FP_REPLACE = 'className:`smith-portrait`+(a.small?` is-small`:``),ref:window.__asciilandsPortraitRef,dangerouslySetInnerHTML:p(s)';
const FORGE_PORTRAIT = `
;(function () {
  'use strict';
  // asciiwraps "forge-portrait": see game-patches.js. Switched off (or for the
  // first content, or on any error) the browser's own innerHTML setter runs.
  var off = function () { var o = globalThis.__asciilandsPerfOff; return !!(o && (o.all || o.forgePortrait)); };
  var native = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
  if (!native || !native.set || !native.get) return;
  var stats = { morphed: 0, native: 0, failed: 0 };
  var tpl = null;
  function syncAttrs(a, b) {
    var i, at;
    for (i = a.attributes.length - 1; i >= 0; i--) {
      at = a.attributes[i];
      if (!b.hasAttributeNS(at.namespaceURI, at.localName)) a.removeAttributeNS(at.namespaceURI, at.localName);
    }
    for (i = 0; i < b.attributes.length; i++) {
      at = b.attributes[i];
      if (a.getAttributeNS(at.namespaceURI, at.localName) !== at.value) a.setAttributeNS(at.namespaceURI, at.name, at.value);
    }
  }
  function same(a, b) {
    return a.nodeType === b.nodeType && (a.nodeType !== 1 || (a.namespaceURI === b.namespaceURI && a.localName === b.localName));
  }
  // Brings the children of the live node a to those of b (b's nodes may move into a).
  function sync(a, b) {
    var x = a.firstChild, y = b.firstChild, nx, ny;
    while (x && y) {
      nx = x.nextSibling; ny = y.nextSibling;
      if (!same(x, y)) a.replaceChild(y, x);
      else if (x.nodeType === 1) { syncAttrs(x, y); sync(x, y); }
      else if (x.nodeValue !== y.nodeValue) x.nodeValue = y.nodeValue;
      x = nx; y = ny;
    }
    while (x) { nx = x.nextSibling; a.removeChild(x); x = nx; }
    while (y) { ny = y.nextSibling; a.appendChild(y); y = ny; }
  }
  function set(html) {
    if (off() || !this.firstChild) { stats.native++; native.set.call(this, html); return; }
    try {
      tpl = tpl || document.createElement('template');
      native.set.call(tpl, html);
      sync(this, tpl.content);
      native.set.call(tpl, '');
      stats.morphed++;
    } catch (e) {
      stats.failed++;
      native.set.call(this, html);
    }
  }
  window.__asciilandsPortraitRef = function (el) {
    if (!el || Object.prototype.hasOwnProperty.call(el, 'innerHTML')) return;
    Object.defineProperty(el, 'innerHTML', { configurable: true, get: function () { return native.get.call(this); }, set: set });
  };
  window.__asciilandsPortraitRef.stats = stats;
})();
`;

const REACT_SHELL = script('react-shell.js');

// ---------------------------------------------------------------- account-entry.js Google sign-in
// Google refuses to sign in inside an app's own browser window ("This browser
// or app may not be secure"), whatever the user agent says. The game already
// has a way for that case: for game portals that frame it, it opens its own
// sign-in page (browserlands/signin.html) in a new tab, shows a short code,
// and collects the sign-in with a secret only it gave that tab
// (/v1/auth/portal/claim). Here Google sign-in takes that path too; main.js
// opens that page in the player's normal browser, where Google allows it.
// Discord still signs in inside the app as before.
const GS_FIND = 'if(window.BROWSERLANDS_RUNTIME?.activity)framed=false;';
const GS_REPLACE = GS_FIND + "if(provider==='google')framed=true;";

const PATCHES = [
  { id: 'google-signin', group: 'signIn', file: 'browserlands/account-entry.js', match: script('account-entry.js'), edits: [{ find: GS_FIND, replace: GS_REPLACE }] },
  {
    id: 'structure-compare',
    group: 'gamePatches',
    file: 'game_web_app.js',
    match: GAME_WEB_APP,
    edits: [{
      find: 'JSON.stringify(previousStructure) !== JSON.stringify(st)',
      // Falls back to the game's own comparison if the helper is missing.
      replace: '!(window.__asciilandsSameJson ? window.__asciilandsSameJson(previousStructure, st) : JSON.stringify(previousStructure) === JSON.stringify(st))',
    }],
    append: SAME_JSON,
  },
  {
    id: 'instant-panels',
    group: 'instantPanels',
    file: 'game_web_app.js',
    match: GAME_WEB_APP,
    edits: [
      // openTargetedFrontierStation: the open request (station_visit) has just
      // been sent and the game has noted it as pending. The hook comes after.
      {
        find: 'pendingStationOpen = {id:String(station.id), at:Date.now()};',
        replace: 'pendingStationOpen = {id:String(station.id), at:Date.now()}; ' + PANEL_HOOK('sent(station)'),
      },
      // handleActionAck: the server's answer to it. The game opens the window
      // (or says why not) first; the hook runs after, even if that throws.
      {
        find: "if (kind === 'station_visit') finishStationOpen(msg);",
        replace: "if (kind === 'station_visit') try { finishStationOpen(msg); } finally { " + PANEL_HOOK('settled(msg)') + ' }',
      },
    ],
  },
  { id: 'interior-view', group: 'gamePatches', file: 'browserlands/interiors.js', match: script('interiors.js'), edits: [{ find: IV_FIND, replace: IV_REPLACE }] },
  { id: 'interior-cache', group: 'gamePatches', file: 'browserlands/interiors.js', match: script('interiors.js'), edits: [{ find: IC_FIND, replace: IC_REPLACE }] },
  { id: 'interior-hide', group: 'gamePatches', file: 'browserlands/interiors.js', match: script('interiors.js'), edits: [{ find: IH_FIND, replace: IH_REPLACE }] },
  { id: 'interior-mask', group: 'gamePatches', file: 'browserlands/interiors.js', match: script('interiors.js'), edits: [{ find: IM_FIND, replace: IM_REPLACE }] },
  {
    id: 'interior-shapes',
    group: 'gamePatches',
    file: 'browserlands/interiors.js',
    match: script('interiors.js'),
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
  {
    id: 'hud-tidy',
    group: 'gamePatches',
    file: 'browserlands/ui-game.js',
    match: script('ui-game.js'),
    edits: [{
      find: 'try { tidy(this.pool || [], this.active | 0); } catch (e) {}',
      replace: 'try { if (!(window.__asciilandsHudTidy && window.__asciilandsHudTidy.skip(this))) tidy(this.pool || [], this.active | 0); } catch (e) {}',
    }],
  },
  { id: 'menu-close', group: 'gamePatches', file: 'game_web_app.js', match: GAME_WEB_APP, edits: [{ find: MC_FIND, replace: MC_REPLACE }] },
  { id: 'lazy-state', group: 'gamePatches', file: 'game_web_app.js', match: GAME_WEB_APP, edits: [{ find: LS_FIND, replace: LS_REPLACE }] },
  { id: 'menu-focus', group: 'gamePatches', file: 'browserlands/game-menu.js', match: script('game-menu.js'), edits: [{ find: MF_FIND, replace: MF_REPLACE }] },
  {
    id: 'menu-refresh',
    group: 'gamePatches',
    file: 'browserlands/game-menu.js',
    match: script('game-menu.js'),
    edits: [
      { find: MU_FIND, replace: MU_REPLACE },
      { find: MR_FIND, replace: MR_REPLACE },
      { find: MS_FIND, replace: MS_REPLACE },
      { find: MN_FIND, replace: MN_REPLACE },
    ],
  },
  {
    id: 'zone-rect',
    group: 'gamePatches',
    file: 'browserlands/zone-boundary.js',
    match: script('zone-boundary.js'),
    edits: [{
      find: 'const rect=canvas.getBoundingClientRect();',
      replace: `const rect=(!${OFF('timers')}&&typeof root.akCanvasRect==='function'&&root.akCanvasRect())||canvas.getBoundingClientRect();`,
    }],
  },
  {
    id: 'effects-emitters',
    group: 'gamePatches',
    file: 'browserlands/world-effects.js',
    match: script('world-effects.js'),
    edits: [
      { find: FX_POINT_FIND, replace: FX_POINT_REPLACE },
      { find: FX_FIRE_FIND, replace: FX_FIRE_REPLACE },
      { find: FX_CALLS_FIND, replace: FX_CALLS_REPLACE },
      { find: FX_DRAW_FIND, replace: FX_DRAW_REPLACE },
    ],
  },
  { id: 'rune-glow', group: 'gamePatches', file: 'browserlands/world-effects.js', match: script('world-effects.js'), edits: [{ find: RG_FIND, replace: RG_REPLACE }] },
  {
    id: 'ground-wear-diff',
    group: 'gamePatches',
    file: 'browserlands/ground-wear.js',
    match: script('ground-wear.js'),
    edits: [{ find: GWD_WANT_FIND, replace: GWD_WANT_REPLACE }, { find: GWD_LIST_FIND, replace: GWD_LIST_REPLACE }],
  },
  { id: 'discovery-cache', group: 'gamePatches', file: 'game_web_app.js', match: GAME_WEB_APP, edits: [{ find: DC_FIND, replace: DC_REPLACE }] },
  {
    id: 'travel-push',
    group: 'gamePatches',
    file: 'game_web_app.js',
    match: GAME_WEB_APP,
    // In file order.
    edits: [
      { find: TP_APPLY_FIND, replace: TP_APPLY_REPLACE },
      { find: TP_DECIDE_FIND, replace: TP_DECIDE_REPLACE },
      { find: TP_RESET_S_FIND, replace: TP_RESET_S_REPLACE },
      { find: TP_RESET_N_FIND, replace: TP_RESET_N_REPLACE },
      { find: TP_NODE_FIND, replace: TP_NODE_REPLACE },
      { find: TP_STRUCT_FIND, replace: TP_STRUCT_REPLACE },
    ],
    append: TRAVEL_PUSH,
  },
  {
    id: 'ground-wear-slices',
    group: 'gamePatches',
    file: 'browserlands/ground-wear.js',
    match: script('ground-wear.js'),
    edits: [{ find: GWS_HELPER_FIND, replace: GWS_HELPER_REPLACE }, { find: GWS_SEND_FIND, replace: GWS_SEND_REPLACE }],
  },
  { id: 'minimap-defer', group: 'gamePatches', file: 'game_web_app.js', match: GAME_WEB_APP, edits: [{ find: MD_FIND, replace: MD_REPLACE }], append: MINIMAP_DEFER },
  { id: 'forge-clock', group: 'gamePatches', file: 'browserlands/react-shell.js', match: REACT_SHELL, edits: [{ find: FC_FIND, replace: FC_REPLACE }], append: FORGE_CLOCK },
  {
    id: 'forge-keys',
    group: 'gamePatches',
    file: 'browserlands/react-shell.js',
    match: REACT_SHELL,
    // In file order.
    edits: [
      { find: FK_GATE_FIND, replace: FK_GATE_REPLACE },
      { find: FK_HEAT_FIND, replace: FK_HEAT_REPLACE },
      { find: FK_COOL_FIND, replace: FK_COOL_REPLACE },
    ],
  },
  { id: 'forge-portrait', group: 'gamePatches', file: 'browserlands/react-shell.js', match: REACT_SHELL, edits: [{ find: FP_FIND, replace: FP_REPLACE }], append: FORGE_PORTRAIT },
];

const count = (text, find) => {
  let n = 0;
  for (let i = text.indexOf(find); i !== -1; i = text.indexOf(find, i + find.length)) n++;
  return n;
};

// isOn(group) says whether a group of patches is switched on.
const active = isOn => PATCHES.filter(p => !isOn || isOn(p.group));

// URL patterns (for the request interception) of every script a patch that
// is switched on changes.
const scriptPatterns = (root, isOn) => [...new Set(active(isOn).map(p => root + p.file + '*'))];

// The patches (switched on) for a script URL, in order.
const forUrl = (url, isOn) => active(isOn).filter(p => p.match.test(String(url).split('#')[0]));

// Applies one patch to a script's text. Every target must occur exactly once,
// or nothing of the patch is applied.
function apply(patch, text) {
  const counts = patch.edits.map(edit => count(text, edit.find));
  const bad = counts.findIndex(n => n !== 1);
  if (bad !== -1) {
    const n = counts[bad];
    return {
      found: counts, applied: false, text,
      note: `${patch.id}: target ${patch.edits.length > 1 ? (bad + 1) + ' ' : ''}${n ? 'found ' + n + ' times' : 'not found'} in ${patch.file}; left as it is`,
    };
  }
  let out = text;
  for (const edit of patch.edits) out = out.replace(edit.find, () => edit.replace);
  return { found: counts, applied: true, text: out + (patch.append || ''), note: `${patch.id}: applied` };
}

// Applies several patches in turn; each one is applied or skipped on its own.
function applyAll(patches, text) {
  const results = [];
  for (const patch of patches) {
    const out = apply(patch, text);
    results.push({ id: patch.id, found: out.found, applied: out.applied, note: out.note });
    text = out.text;
  }
  return { text, applied: results.some(r => r.applied), results };
}

module.exports = { PATCHES, scriptPatterns, forUrl, apply, applyAll, SAME_JSON };
