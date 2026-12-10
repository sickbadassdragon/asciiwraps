# What asciiwraps changes on top of the game

> [!NOTE]
> **2.0.0: just the game, with its optimizations.** The app now opens the game directly and applies
> all 23 game optimizations, always on. The launcher, themes, sound packs, `custom.css`, script mods
> and the mods folder, the position readout, the telescope's far terrain, Recommended settings and
> the Uninstall button are gone, and so is the theme and sound kit website. Everything from 1.x
> lives on in the `deprecated` branch. The Experimental notes (formerly `CHANGESEXPERIMENTAL.md`)
> are now [Experimental optimizations](#experimental-optimizations) at the end of this page.

asciiwraps (the app is called Asciilands Desktop) loads the official client from
`https://asciilands.io/play/` in its own window. This page lists everything it changes, where, and
why. It is written mainly for the game's developer: everything here is offered freely, and any of
it may be useful in the game itself. File names refer to the client as served at the time of
writing; function names are the game's own.

The game optimizations below are built into the app and always applied: each is a folder in
`optimizations/<id>` in the source. They were bundled mods in 1.x, switchable one by one; since
2.0 there is no mod system, and every one of them is on. Each change names the optimization that
carries it as "(mod: <id>)"; the quoted names ("travel-push") are the patch ids the console notes
as applied. The Experimental ones are under [Experimental optimizations](#experimental-optimizations).

Ground rules for every change:

- No message to the game's server is made up, altered or automated by the app: everything sent is
  something the player did, in the game's own format, through the game's own code, and the server
  still decides. The few places where a player's input reaches the server differently from the
  served client are named in their sections: forge presses the client wrongly held back now go
  through (`forge-clock`, `forge-keys`), and clicks on an instant panel's placeholder wait for the
  real panel. The frame-rate limit never goes below 20 frames a second, because the game's loop
  also sends the player's position.
- No game state is changed, and the app writes none of the game's settings or storage.
- A change to the game's code is a small text edit applied while the script loads. It finds its
  target by exact text. If the text is not there (the game changed), the edit is skipped as a whole,
  with one console note, and the game's code runs as served.
- The optimizations are always on. The performance edits still check
  `window.__asciilandsPerfOff` at run time (each optimization its own keys), as they did when they
  could be switched off: nothing in the app sets it, but setting it (or `.all`) by hand runs the
  game's own code at once, without a reload, for comparing.
- An optimization must not change how many pixels or samples are drawn: no lower resolution, glyph
  density or level of detail. Players pick many pixels because it looks nice; an optimization
  takes frame time away in ways that are not seen. Entries that do or recommend fewer pixels say
  so and are not listed as fixes: **Render at 100% display scale** in
  [App and Chromium settings](#app-and-chromium-settings), and the two settings optimizations
  `preset-density` and `auto-half-resolution` (kept, always on) at the end of
  [Experimental optimizations](#experimental-optimizations).

## In short

Measured on one PC (RTX 3070, 120 Hz with V-Sync, medium preset, GPU light) in a busy town of
about 6,000-7,000 pieces. Details and method under [Measurements](#measurements).

| | The game as served | With asciiwraps |
| --- | --- | --- |
| Walking | 76.7 fps (half the frames 16.6 ms) | 85.5 fps (half the frames 8.4 ms) |
| Game menu open: main thread busy | 11.7 s of 15 s | 5.2 s of 15 s |
| Crossing into a large town: longest frame | 1,084 ms | 470 ms |
| Under a large roofed market, Roof only | 105-112 fps | 115 fps |
| Garbage-collection scavenges in 20 s | 158 | 23 (larger JS nursery) |
| Dollhouse mask under a large roof | about 54 ms a frame | 14.2 to about 2 ms a frame in an offline hall about a quarter as heavy; not yet measured in the world |

What would help most if done in the game itself, roughly in order of time saved for the effort:

1. **`ground-wear.js` `sync()`** copies and compares the region's whole worn-ground map every frame
   while any trail cell fades (about 3 ms a frame while walking; 38 % of the main thread with the
   menu open). Skipping it when `appliedKey` and `version` are unchanged gives the same result.
   See [Worn ground while a trail fades](#worn-ground-while-a-trail-fades-browserlandsground-wearjs-ground-wear-diff-mod-ground-wear).
2. **Crossing into a region** pushes every structure into the engine at `travel_result`, then the
   map load clears them and the map-ready reapply pushes them all again (about 250 ms of the freeze
   in a large town). See [Crossing into a region](#crossing-into-a-region-the-first-structure-push-game_web_appjs-travel-push-mod-region-crossing).
3. **The Dollhouse mask** looks every room piece up in the hidden list with `includes` (about 6,700
   ids under a large roof), works out `openEdges` from scratch every frame, and redraws the mask even
   when nothing moved. See [Interior view](#interior-view-browserlandsinteriorsjs-update-every-50-ms-the-dollhouse-mask-every-frame-mod-interior-view).
4. **`_AK_GroundWearApply`** costs about 12 ms per call whatever its size, and a whole region on
   arrival takes 184 ms in one call; a cheaper apply in the engine would shorten every crossing.
5. **`syncIdentityToWS()`** reads, parses, merges and writes the discovered-regions list in
   localStorage on every position update, i.e. every frame (about 0.4 ms a frame).
6. **HUD bridge setters** (`Module.hudOverlay`) rewrite the DOM every frame with unchanged values;
   90-94 % of the calls change nothing.

The rest is under [Found but not changed](#found-but-not-changed-suggestions-for-the-game-itself).

Contents: [In short](#in-short) · [Game performance patches](#game-performance-patches) ·
[Open panels instantly](#open-panels-instantly) · [App and Chromium settings](#app-and-chromium-settings) ·
[Data location](#data-location) · [Measurements](#measurements) ·
[Found but not changed](#found-but-not-changed-suggestions-for-the-game-itself) ·
[Experimental optimizations](#experimental-optimizations)

## Game performance patches

Each is an optimization (`optimizations/<id>`), always on.

### Structure comparison (`game_web_app.js`) (mod: structure-updates)

- **What:** for each structure in a state message the client compared the old and new copy with
  `JSON.stringify(previousStructure) !== JSON.stringify(st)`. That one expression is replaced by a
  structural comparison (`window.__asciilandsSameJson`, appended to the same script). It says
  "same" only when both objects would give exactly the same JSON (same keys in the same order, same
  values); anything unusual counts as "different", which is what the game did anyway.
- **Why:** two full serialisations per structure per message in a large town.

### HUD overlay, part 1: setters called with the same values (`index.js`, `Module.hudOverlay`) (mod: hud-updates)

- **What:** the engine calls these every frame. A call is skipped when its arguments equal the last
  call's and everything the method writes is still on the page exactly as that call left it:
  `setScale`, `applyChatLayout`, `updateStatusBars`, `updateInventory`, `updateHarvestCooldown`,
  `updateTopStatus` (the region name it reads from the state counts as one more argument),
  `updateMenu(..., false)` only while the menu panel is already hidden and empty, and
  `updateBuilding(..., false)` only while both its parts are already hidden. The methods are wrapped
  at run time (the hud-updates mod's `page.js`); `stop()` puts the game's own back.
- **Why:** each call rewrote the same text and styles, which makes the page redo style work and
  wakes every observer, even when nothing changed.

### HUD overlay, part 2: floating labels and harvest popups (`index.js`) (mod: hud-updates)

- **What:** `Module.hudOverlay.buildings.begin/append/finish` and `harvest.begin/append/finish` run
  every frame. The game's `append` resets each label's `className`, assigns a new `onclick`, and
  writes position, texts and display again; `begin` hides the layer and `append` shows it again.
  The replacements write the same values, but only those that differ from what is on the page:
  the class string is compared as a whole, one shared click handler is kept while a label stays a
  hall label, and the layer's `display` is decided once, in `finish`. The labels end up exactly as
  the game's own code leaves them, and `akHallLabel` is still asked each frame. They are installed
  only when the game's methods hash to the source text they were written against.
- **Also, `browserlands/ui-game.js` (`tidy()`, "hud-tidy"):** after every `buildings.finish()` the game measures
  every visible label with `getBoundingClientRect()` to hide those under a HUD panel. The edit:
  `try { tidy(this.pool || [], this.active | 0); } catch (e) {}` becomes
  `try { if (!(window.__asciilandsHudTidy && window.__asciilandsHudTidy.skip(this))) tidy(...); } ...`.
  It is skipped only when no label moved, changed, appeared or went since the last tidy, the window
  kept its size, and the last tidy was under 500 ms ago (the panel list is refreshed at the same
  rate).
- **Why:** estimated 0.5-2 ms a frame in towns (class-list churn, text node replacement and a forced
  layout per frame).

### Interior view (`browserlands/interiors.js`: `update()` every 50 ms, the Dollhouse mask every frame) (mod: interior-view)

Five edits, each applied on its own:

| Edit | Find (abridged) | Change |
|---|---|---|
| `interior-view` | `root.akSetInteriorView?.(!!next&&!!settings.zoom); active=next;` | A change between "in a room" and "not in a room" (and of the Dollhouse zoom) takes effect after 4 agreeing updates spanning 150 ms. The first call, and any while not in the world, are immediate. |
| `interior-cache` | `const all=hiddenMembers(rows,active,...)` to `const nextKey=...` | `hiddenMembers`, `circleSplit`, `sightWedges` and the change key are reused while the row list (same array), the row count, region, mode, room (base and tile ids), position (to 0.5 units, z included) and facing (to 0.5°) are unchanged, and for at most 1 s. |
| `interior-hide` | `for(const id of hidden)native('AK_InteriorHide',...)` | When the hidden set changes, the ids go to `Module._AK_InteriorHide` directly, in ascending order. Only with at most 8,192 ids (the engine's limit), so exactly the same ids are kept; otherwise the original loop. |
| `interior-mask` | `image=outG.createImageData(cols,rows)` in `paintBlack` | The ImageData is reused while the grid size is the same (every pixel is written each time). |
| `interior-shapes` | nine places in the mask code, all or none (below) | The Dollhouse mask: a `Set` for the hidden ids, `openEdges` once per room, direct engine calls, and the room picture and finished mask reused while the room's projected shapes, the grid, the view, the fade and the tone are unchanged. |

- **Why, `interior-view`:** `akSetInteriorView` → `setZoom` → `akApplyViewZoom` → `Resize(null)`
  reallocates the render texture and GPU buffers. Under a roofed market the room is found and lost on
  alternate updates, so this ran up to 20 times a second (estimated 20-150 ms each). It matched a
  player's report of spikes that went away with Interior view Off.
- **Why, `interior-cache`:** `hiddenMembers` took 0.5-5.4 ms per call for 1.5k-6k pieces, and the
  change key sorts every hidden id as strings, 20 times a second, while standing still.
- **Why, `interior-hide`:** `AK_InteriorHide` keeps a sorted array and inserts with a memmove; in
  ascending order each insert is an append. 0.3-1.8 ms saved per change, plus `ccall`'s overhead.
- **`interior-shapes`, the Dollhouse mask (`paintBlack()`, `roomShapes()`, every frame).** Under a
  large roofed market (about 6,700 pieces hidden) the game ran at 13 fps in Dollhouse and 115 fps
  in Roof only, with `interiors_mask_ms` about 54 ms a frame. A 10 s CPU profile there put
  `roomShapes` and what it calls at 60 % of all main-thread time: `openEdges()` 19 % (every tile's
  four edges against every wall and every other tile of the room, each frame), and
  `hidden.includes(id)` for each room piece, a scan of the 6,700-id list, in `roomShapes` (23 %),
  `maskFloors` (10 %) and `ghostFloors` (4 %). The edits:
  - `hidden.includes(...)` in `maskFloors`, `ghostFloors` and the member loop of `roomShapes` asks a
    `Set` of the same list instead. The `Set` is made again when the list is replaced (another array,
    or another length).
  - `openEdges(room)` keeps its result per room object (a `WeakMap`, as `stepFaces` already does),
    checked each call against the room's base and its tiles and members in order with the values it
    reads (type, x, y, z, yaw); anything different works them out again. A room resolved again from
    the same rows (each half-unit step while walking) reuses the last result. The game's function is
    kept as it is under another name.
  - `native(...)`: a call whose arguments and result are numbers goes to `Module['_'+name]`
    directly, which is all `ccall` does with it (it only converts strings and arrays).
  - `paintBlack()` first collects the room's shapes (`roomShapes`, converted to cells as before)
    instead of filling them at once. The engine's `AK_ProjectInteriorPoint` returns whole cells, so a
    few reference points cannot show that the camera has not moved; the shapes themselves are
    compared, number by number, with the last frame's, together with the grid size and the view
    rectangle. When they are equal the room picture is the same, and the fill and `getImageData` are
    skipped. Doors (and posts) take their corners from the engine each frame, so a swinging door
    still redraws. Without sight lines, when also the fade (`alpha`) and the tone are the same, the
    last mask is still on the `out` canvas and is drawn again with the same `drawImage` call; the
    pixel loop and `putImageData` are skipped too. With sight lines only the room picture is reused.
    Switched off, `paintBlack` runs the game's own lines and the kept picture is dropped.
  - Offline (the bench below, Electron, a real canvas): median ms per `paint()` under a walled market
    hall of 280 tiles and 826 pieces in a 7,290-piece town, 6,780 ids hidden, Dollhouse:
    standing still 14.2 before, 1.8-2.1 after; walking (about 5 units a second, turning) 14.2 before,
    2.3 after. Standing still, about 1 ms of what is left is the stand-in engine answering the
    projections that the comparison needs (3,520 projections and 1,392 corner calls a frame);
    `roomShapes` without drawing went from 12.6 to 1.8 ms, `openEdges` from 3.9 ms to under 0.1,
    `maskFloors` from 1.7, and `ghostFloors` from 0.9, to under 0.1.
  - **Pixels:** the four builds (the game's file; with the earlier interior edits; with this one;
    with this one switched off at run time) drawn in lockstep for 1,640 frames: entering and the
    fade-in, standing, walking and turning, a door swinging, Sight lines standing and walking and
    back, the switch off and on again, leaving through a gap in the wall and coming back in (a
    second fade-in), and a changed view rectangle. Every frame of the whole 1600 x 900 overlay was
    the same with and without this edit, and the same switched off as the game's own file. Over
    the sequence the edit skipped 610 of 1,577 `getImageData` reads and 550 of 1,457 mask rebuilds
    (`putImageData`), with 41 % fewer polygon fills.
- Bench (the game's `interiors.js` run with stand-ins for the page and engine, synthetic towns,
  median ms per `update()`): see [Measurements](#measurements).

### Closing the game menu (`game_web_app.js`, `browserlands/game-menu.js`) (mod: game-menu)

Runtime switch: `__asciilandsPerfOff.menuClose`.

- **`close-menus` command ("menu-close"):** it ran `closeInventoryModal(); closeBuildModal(); closeStationCraftModal();
  closeGovernanceModal(); closeTravelModal(); closeMarketModal(); closeSettingsModal();`. Now the
  inventory, build, station, travel and market closers run only when their `ak_uiState` flag is on
  or their element is not hidden (otherwise all they do is hide it again). The town and settings
  closers always run: they also reset other state (remote town, key capture, settings view) and sync
  the backdrop and pointer policy.
- **`close()` in `game-menu.js` ("menu-focus"):** `previousFocus.focus()` / `document.activeElement.blur()` moves
  into the next `requestAnimationFrame` (and is skipped if the menu has opened again by then). Moving
  focus right after hiding the menu forces a full style and layout pass in the same task; in the
  next frame it shares the pass the page does anyway.
- **Why:** 89 ms per menu close in a player's report.

### Timers that rewrite the same DOM

- **`game-menu.js` `refresh()` (every 150 ms; mod: game-menu, "menu-refresh", off key `timers`):** the Use button (`use.replaceChildren()` and its
  `<kbd>`), the Rest button (`rest.replaceChildren()` and its parts) and `#cursor-instruction`
  (`innerHTML`) were rebuilt every time. They are rebuilt only when what they show changes: the
  target, its label and hold progress; resting or not and its numbers; the pointer lock state. Titles
  and everything else are still written as before.
- **`zone-boundary.js` `draw()` (every frame near a region edge; mod: region-edge-guide, "zone-rect", off key `zoneRect`):**
  `const rect=canvas.getBoundingClientRect();` uses `root.akCanvasRect()` instead, the game's own
  cached rect (it is reset by a ResizeObserver and on resize).
- **`game_web_app.js` `publishBrowserlandsState()` (mod: lazy-state):** each state change builds a payload holding a
  full copy of the state (from `Browserlands.state`) and publishes it to about 26 listeners. None of
  them reads that copy from the message; each asks `Browserlands.state` for what it needs. The copy
  is now made the first time something reads that property (a getter, defined in the same key
  order), and not at all if nothing does.
- **Not changed:** `combat.js` `render()` calls `labels.replaceChildren()` every 50 ms. Without
  combat labels that is already a no-op; with them, labels follow moving actors every frame and the
  loot pops measure them mid-render, so a change check would mean rewriting the function.

### World effects (`browserlands/world-effects.js`) (mod: world-effects)

Runtime switch: `__asciilandsPerfOff.effects`; when it is set, the game's own code runs.

- **Fires: one depth test each ("effects-emitters").** In `frame()`, every glyph of a fire (its
  12 glow points, flame, smoke and sparks) went through `point()`, which asked the engine for a
  depth test (`Module._AK_EffectVisible`) before projecting it: about 25 to 30 tests per fire a
  frame. Torches already make one test per torch, just above the flame. Fires now do the same: their
  flame, smoke and sparks share one test just above the flame (`base + 8`), and their low glow
  (at `fire.z + 8` and below) uses the fire's own ground test, which the game already makes and
  which also sets the depth for characters standing in front.
  - Every glyph is still projected exactly as before, so positions are unchanged.
  - **Trade-off:** a fire is hidden or shown as a whole (as torches already are).
  - Edits: a small helper before `function point(...)` (a glyph of the current fire skips its own
    test and uses the fire's), one line after the fire's `ground`/`base` lines, and the fire's
    setting is cleared after the fires loop and around `draw(c,f)`.
  - **Looked at and left alone:** placing glyphs from a few projections per emitter (anchor plus
    unit steps). `_AK_ProjectWorldNormX/Y` return the centre of the character cell a point falls
    in (`(cell + 0.5) / columns`), so differences of a few projections are whole cells and a
    frame fitted to them would be off by up to a cell, not under half a pixel. Re-setting
    `ctx.font` only when it changes was also looked at: each torch sets two different sizes in
    turn, so the font is never set to the text it already holds.
- **Rune glow without a canvas blur ("rune-glow").** In `placedRunes()`, the soft glow was a
  stroke with `shadowBlur = w*7` and the mark had `shadowBlur = w*2`. Every blurred stroke is a
  separate blur pass. The glow is now three wide, faint strokes (widths w·12, w·8 and w·5 at 0.06,
  0.06 and 0.12 of the glow's alpha, fitted to the blurred glow in an offline render), then the
  original w·2.6 stroke, all without blur; the mark has no blur. Colours, the breathing and the underwater fade are unchanged.

### Worn ground while a trail fades (`browserlands/ground-wear.js`, "ground-wear-diff") (mod: ground-wear)

Runtime switch: `__asciilandsPerfOff.groundWearDiff`.

- **What:** while any trail cell fades (75 s after each step, every frame), `sync()` copied the
  region's worn cells into a new Map (`new Map(zones.get(zone))`), compared it cell by cell with what
  the engine has (`changes(want, applied)`) and copied it again (`applied = new Map(want)`): about
  40,000 cells in a busy region, three times a frame. The worn cells change only when a
  `ground_wear` message arrives (`version` goes up) or the map changes (`appliedKey`), so when
  `appliedKey|version` is the same as at the last `sync()`, that comparison is skipped: it would
  give an empty list. The trail cells (`traceWant`) are worked out every time, as before.
- **Why:** about 3 ms a frame while walking or for 75 s after (in the world), and 5.7 s of a 15 s
  menu block.
- **Checked offline:** a scripted session (arrival with 40,000 cells, a 200-step walk, ground_wear
  messages while the trail fades, a map reload, a crossing, the trail fading out) makes the same 117
  engine calls, call for call, with the same cells, as the game's code. See
  [Measurements](#walking-crossings-and-the-menu-offline).

### Discovered regions on every position update (`game_web_app.js` `syncIdentityToWS`, "discovery-cache") (mod: discovery-sync)

Runtime switch: `__asciilandsPerfOff.discoveryCache`.

- **What:** `syncIdentityToWS()` runs before every position update the engine sends (every frame).
  Its world-discovery block read the discovered-regions list from `localStorage`, merged it with the
  server's copy, marked the current region and its neighbours, and wrote it back. That block is
  skipped while everything it reads is the same as right after it last ran: the world graph (the
  object, its node list and its length), the state object and its `worldDiscovery`, the discovery
  object it made (and its `zones`), the storage key, the current region, the neighbour list (the
  array and its length), and the stored text itself (read from `localStorage` each time and
  compared as a string). Run again with those the same, the block gives an equal list, redraws
  nothing and writes the text that is already stored.
- **Why:** 0.35-0.4 ms a frame in the world.
- **Checked offline:** the game's own discovery functions (extracted from the client) with the
  original and the patched `syncIdentityToWS`, through 19 kinds of change (new neighbour list, region
  change, a server discovery payload, another tab writing the stored list, the list cleared, a state
  shape pass, a region marked elsewhere, a new state object, profile and session changes, the graph
  reloaded, a node pushed into the graph, the graph gone and back, a neighbour pushed in place):
  after each of 76 calls the discovery object, the state, the stored text, map redraws and the
  minimap revision are identical. 78 storage writes became 24; each one skipped wrote the value
  already stored (which changes nothing and fires no `storage` event).

### Crossing into a region: the first structure push (`game_web_app.js`, "travel-push") (mod: region-crossing)

Runtime switch: `__asciilandsPerfOff.travelPush`.

- **What:** a crossing's `travel_result` carries the new region's state.
  `applyAuthoritativeStatePayload(msg.state, true)` clears the engine's structures and resource
  nodes and puts every one in again; then the map load is asked for. The load itself empties the
  engine's building instances, and when it finishes `akOnLoadReady` runs
  `reapplyAuthoritativeStateToWasm('map-ready')`, which clears them all again and puts every one in
  again. So the first set is never seen (it is under the crossing fade, on the old map). With this
  part:
  - Before applying that state it works out whether a map load will follow, with the same tests
    `maybeRequestZoneMapLoad` makes, on the map and region the message names (as
    `applyZoneStateFromMessage` will set them), without side effects. If none will, nothing changes:
    the game's path runs as it is.
  - If one will, the structure and node pushes made while it is applied are kept in a list (the
    state itself is set exactly as before; only these engine calls wait). After
    `maybeRequestZoneMapLoad('travel_result')`: if a load was asked for or is waiting (download,
    biome assets), the list waits; the next clear of the engine's structures or nodes (the map-ready
    reapply, or any other full state message) drops it, because everything in it is put in again from the
    state then. If no load was asked for after all (the load call failed), the list is put in at
    once, in the same task.
  - If applying it throws, what it got to is put in at once, as the game would have left it.
  - If the crossing ends without that clear (`browserlands-zone-transfer` with `active: false`: a
    failed crossing, a disconnect), or 10 s pass, the list is put in from the current state: each
    id's current row, skipping ids removed since and ids a later state message already pushed
    itself. Nodes are pushed with the map name the game had when it pushed them (a node's look comes
    from `ak_biomeAssets.get(currentMapRel)`).
  - Another crossing before the map is ready drops the old list (applying its state clears the engine).
- **Visible difference (approved):** between `travel_result` and the map being ready, under the
  crossing fade, the old map shows no structures or resource nodes instead of the new region's
  pieces at the old map's positions. `minimapStructureRevision` goes up fewer times (it still goes up
  when the state is applied and with the reapply).
- **Why:** 233 ms (structures) and 16 ms (nodes) of the 1.09 s crossing freeze in the world.
- **Checked offline:** the game's own `handleTravelResult`, `applyAuthoritativeStatePayload`,
  push/clear/remove functions, `refreshHallTiers`, `maybeRequestZoneMapLoad`,
  `applyZoneStateFromMessage` and `reapplyAuthoritativeStateToWasm`, original and patched, against a
  model engine that records every call (structures by id with type, place, owner, appearance and
  banner; nodes with look; claim chunks; building wear). In 12 scenarios (a new map; the same map in
  a new region; the map still downloading; two crossings before the map is ready; a disconnect and a
  10 s wait before the load, with adds, updates and removals in between; a state message that
  throws part-way; a failed load call; three cases with no load; a failed crossing), and with the load
  clearing nodes too or not, the final engine state and the game state are the same as the game's.
  With no load (and for a failed crossing), the calls are identical, call for call; after a throw or
  a failed load call the pushes are the same, with the same arguments in the same order. Switched
  off, every scenario makes identical calls.
- **Native calls on missing pieces:** in the cases where the list is put in later, the hall-banner
  refresh at the end of applying the state runs before the halls are in. `AK_SetHallBannerDesign` and
  `AK_SetStructureAppearance` look the piece up and do nothing if it is not there (checked in the
  wasm), and the push of each hall and banner piece clears its cached banner key and refreshes it, so
  it ends up dressed. A banner piece that also carried a `boat` field would not; the server never
  sends one.

### Worn ground on arrival, in slices (`browserlands/ground-wear.js`, "ground-wear-slices") (mod: ground-wear)

Runtime switch: `__asciilandsPerfOff.groundWearSlices`.

- **What:** on arrival the whole region's worn ground went to the engine in one
  `_AK_GroundWearApply` call. A list of more than 2,048 cells now goes in slices of 2,048, starting in
  the next frame, as many slices a frame as fit in 6 ms (at least one), in the same order. Later
  lists wait behind them, so the engine gets every cell in the same order as before. Slices wait
  while the ground is not ready (`ready()`, as the game checks), and are dropped when the region or
  the terrain generation changes (the next `sync()` then sends the whole region to the fresh ground,
  as the game does). Lists of up to 2,048 cells go at once as before. Stats:
  `__asciilandsWearSlices.stats` (batches, slices, cells, ms, maxMs, dropped).
- **Visible difference (approved):** worn paths appear over the first frames after arrival instead
  of in the arrival frame.
- **Why:** 184 ms in one call inside `setZoneTransferActive(false)` on arrival.
- **Checked offline:** the same scripted session as above, with both ground-wear parts: the same
  cells in the same order (as one stream), identical trace calls, the same final engine state, no call
  over 2,048 cells; the map changing while slices wait; the ground not ready while slices wait.
- **Measured in the world:** the engine has a fixed cost of about 12 ms per call, so the slices
  took 484 ms in all (25 slices, at most 34 ms each) against 184 ms in one call. See
  [the measurements](#walking-crossings-and-the-menu-in-the-world); this part trades one long
  frame for about 25 slower ones and more work in all.

### Minimap rebuild on arrival (`game_web_app.js`, "minimap-defer") (mod: region-crossing)

Runtime switch: `__asciilandsPerfOff.minimapDefer`.

- **What:** `refreshZonePanel()` ends with `refreshZoneMinimap(show)`, which on arrival (or after a
  building change) builds a mark for every building (about 6,000 SVG elements). When that call would
  rebuild the buildings (shown, past its 200 ms throttle, and the buildings changed or the layers
  are new), it runs in the next frame instead, once for any number of asks, with `show` worked out
  as the game's own minimap timer does. A call that hides the map cancels the wait and runs at once.
  Every other call runs at once.
- **Visible difference (approved):** the minimap's buildings appear one frame later.
- **Why:** 142 ms inside the map-ready frame. The work is not smaller; it moves out of the frame
  that already holds the reapply and the arrival.
- **Checked offline:** deferred once, joined by later asks in the same frame, cancelled when hidden,
  `show` read again in the frame, at once inside the throttle, when nothing changed, and when
  switched off.

### The forge screen's tick (`browserlands/react-shell.js`, "forge-clock") (mod: forge-screen)

Runtime switch: `__asciilandsPerfOff.forgeClock`.

- **What:** the forge screen (smithing) keeps the current 250 ms tick in React state, updated by
  `setInterval(mt, 100)`. Its Heat and Cool buttons, the buttons of the hardening steps, and the R
  and F keys are gated on that state (`et`): while it says the tick of the last action has not
  passed, the buttons are disabled and the keys do nothing. The state can be up to 100 ms old, so
  for up to 100 ms after every new tick a press was dropped by the page itself, although the
  game's own check before sending (`ht()`, with a fresh `mt()`) and the server would have taken
  it. The patch also calls the game's own `mt()` once a frame while that timer runs (the timer
  stays), so the state is at most a frame old. `mt()` works out the tick and cools the piece to it;
  the game calls it again on every action anyway.
- **What changes on the wire:** presses that the served client dropped (its gate read a tick up to
  100 ms old) now reach the game's own send path, `ht()`, which decides as it always did. The
  message is the game's own: same contents, same `seen_tick` (taken by `ht()` from `mt()` at the
  press, as before), same revision; the one-request-in-flight rule and the queue of three are
  unchanged. Nothing is sent that the player did not press, nothing is sent sooner than the game's
  own check allows, and the server still decides.
- **Why:** losing a heat or cool press just after a tick began is easy to do when working fast
  (one action per tick on iron, steel, blacksteel, star iron and jadesteel).
- **Measured offline** (the game's own forge component in a harness with a simulated server; see
  [the forge screen, offline](#the-forge-screen-offline)): heat and cool presses 5-90 ms after a new
  tick, following an action in the tick before: 23 of 48 sent by the served code, 48 of 48 with the
  patch, every one accepted. With the switch off the patched script behaves as served (30 of 48).
- **Checked offline:** a fixed script of 37 inputs (keys, clicks on Heat, Cool and the anvil,
  strength and direction changes, and two inputs in one tick, of which the game refuses the
  second), each at the same tick and time into the tick: the served code and the patched code send
  the same 24 messages, field for field (kind, revision, `seen_tick`, command, the same payload
  keys), and draw the same screen.

### Heat and cool keys at the forge (`browserlands/react-shell.js`, "forge-keys") (mod: forge-screen)

Runtime switch: `__asciilandsPerfOff.forgeKeys`.

- **What:** with the tick above updated once a frame, a key pressed in the first few milliseconds
  of a tick can still meet the state of the frame before. When that state refuses R (heat) or F
  (cool), the patch asks the same question with the tick as it is now: the same check the game makes
  in `ht()` before it sends (`z || n >= ve || !!t && !ue || Ge && n < x.current.next`, with
  `n = mt()`). The key is refused only when both say so. Buttons need nothing: a disabled button
  takes no click, and the clock above re-enables it within a frame.
- **What changes on the wire:** as for the tick above: an R or F press that the served client would
  have dropped (its gate read an old tick) reaches the game's own `ht()`, which builds and sends the
  game's own message or refuses it. Message contents, the one-in-flight rule, the queue and
  `seen_tick` are unchanged; nothing is sent that the player did not press, and the server still
  decides.
- **Measured offline:** R or F 0-35 ms after a new tick, following a strike in the tick before (64
  presses): served code 0 sent, the tick above alone 60, with this part 64; all accepted, every
  `seen_tick` the tick the key was pressed in.

### The forge portrait (`browserlands/react-shell.js`, "forge-portrait") (mod: forge-screen)

Runtime switch: `__asciilandsPerfOff.forgePortrait`.

- **What:** the forge screen shows the piece as an SVG from
  `BrowserlandsForgedBlades.portraitSVG(piece, heat)`, set with `dangerouslySetInnerHTML`. Every heat
  change recolours every cell (the glow is mixed into each colour), so while working React threw
  away and parsed again about 400-1,100 SVG nodes several times a second, and the page restyled them
  all. The portrait's element gets a `ref`; the helper (appended to the same script) gives that one
  element its own `innerHTML` setter, which parses the new markup into a `<template>` and brings
  the live nodes to it: changed attributes and text are set, added or removed nodes are added or
  removed, and nodes that did not change are left alone. The first markup, and any error, go
  through the browser's own setter.
- **Why:** it caused nearly all of the forge screen's style work while working, and all of its
  frames over 16 ms in the first offline measurement.
- **Checked offline:** 171 portrait states (78 recorded from the forge screen while working, plus
  the heat paths of the hardening steps, every finish, seven metals, nine shapes and kinds with
  different node counts, stressed and marked edges, a full cool-down, and ten states with the switch
  off): after each, the patched element's nodes equal what the browser's own `innerHTML` builds
  (`isEqualNode`, and the same `innerHTML` text), and the two look the same pixel for pixel at full
  size and small (64 px).
- **Measured offline:** style work while working 50.6 to 34.7 ms a second (-31 %), script +17 ms a
  second, the main thread about the same in all. Tasks of 16 ms or more: 10 and 10 in two 8 s runs
  of the served code, 0 and 8 patched; in the first measurement, on a busier machine, 34-42 against
  6-8.

### CSS containment (injected stylesheet; mod: paint-containment, its `page.js` and `style.css`)

- `contain: strict` on `#hud-root .hud-floating-layer`, `#hud-root .hud-harvest-layer` and
  `#player-tags`; `contain: layout style` on `.hud-floating-label`, `.hud-harvest-popup` and
  `#player-tags .player-tag`. No `will-change`.
- Only while each layer is checked to be absolutely or fixed positioned and exactly the size of the
  window (on appearance, on resize and every 4 s), so the clip that `contain: paint` adds is the
  window's edge and the layer's size never came from its contents.
- **Why:** these layers change every frame; containment tells the page their changes cannot affect
  anything outside them.

## Open panels instantly

Optimization: **instant-panels**, always on.

- **What (`game_web_app.js`):** two one-line hooks, after the game's own code:
  `pendingStationOpen = {id:String(station.id), at:Date.now()};` gets
  `window.__asciilandsPanelOpen.sent(station)` after it, and
  `if (kind === 'station_visit') finishStationOpen(msg);` becomes
  `try { finishStationOpen(msg); } finally { ...settled(msg) }`. Both or neither.
- Its `page.js` then shows a copy of the game's menu window (its heading, its section
  list and the page the game will open) with one "Opening the chest..." line until the server
  answers. It only shows something: every click on it is dropped and keys are left to the game. It
  goes when the answer is handled, the real window opens, the region changes or after 3 s.
- **Why:** using a chest, station or stall waits a full round trip before anything appears.

## App and Chromium settings

- **Window:** dedicated GPU (`force_high_performance_gpu`), `ignore-gpu-blocklist`, and no background
  throttling (`disable-background-timer-throttling`, `disable-renderer-backgrounding`,
  `disable-backgrounding-occluded-windows`, `backgroundThrottling: false`).
- **Frame rate limit (Performance > Frame rate limit):** "Default (follow the screen, V-Sync on)" is
  the default. The
  numbers offered are the refresh rate of the screen the window is on divided by 1, 2, 3 and 4, so
  every frame stays on screen for the same number of refreshes; a saved limit that does not divide
  the rate moves to the nearest one that does. `src/page/frame-cap.js` wraps the game's
  `AsciickerLoop` (the rAF loop) and passes a frame only when its time has come; V-Sync stays on.
  Unlimited turns V-Sync off with Chromium switches, needs a restart and is marked as not
  recommended.
- **Larger JS memory nursery (Performance menu), V8 `--max-semi-space-size=64`:** a larger young
  generation, so fewer scavenges. Decided once, on the first start: on with at least 8 GB of memory
  (7.5 GiB as the system reports it), off below; saved, and never re-checked automatically. Needs a
  restart. Numbers: see [Measurements](#measurements).
- **Render at 100% display scale (Performance menu):** `force-device-scale-factor=1`, off by default.
  **Draws fewer pixels, so not an optimization:** on a high-DPI screen it renders at 100% scale. It
  stays as a choice the player makes (off by default, never turned on by the app).
- **Shortcuts:** Ctrl+Shift+M opens the app menu at the mouse, also in the world where the game
  keeps Alt. It is caught by a keydown listener in the window's preload (its own isolated world),
  which keeps only that exact key combination (and its release) from the page and tells the app by
  a message. Every other key goes to the game directly; earlier, every key event waited for the app's
  main process (`before-input-event`), which can be busy.
- **Links:** the game's own pages and the Discord sign-in stay in the app; other links, and the
  game's `signin.html` (Google sign-in, below), open in the normal browser. The game's permission requests (fullscreen, pointer lock, keyboard lock, clipboard
  write, notifications) are allowed for the game's own pages only; "leave this page?" prompts are
  answered by closing the window.
- **Google sign-in (`browserlands/account-entry.js`, "google-signin"; built in and always on, not a
  mod: `BUILTIN_PATCHES` in `src/game-patches.js`):** Google refuses to sign in inside an embedded
  browser ("This browser or app may not be secure"), so Google sign-in happens in the player's
  normal browser, through the game's own sign-in for frames (itch.io): its
  `/play/browserlands/signin.html` asks for a code shown in the game, signs in, and the game
  continues by itself. For Google, the sign-in dialog shows only the Google steps: the 6-digit code
  in large semi-bold type with a **Copy code** button, an **Open sign-in page** button that is
  greyed out with a 3-second countdown so the steps are read before it is pressed, and **Back to
  other sign-in options**. Nothing opens until the player presses it; `main.js` opens that page in
  the normal browser. A sign-in without the code was tried live and dropped: the game's server
  sets a `browserlands_oauth_*` cookie when a sign-in starts, which ties it to the browser that
  started it. Every other sign-in, and everything the game sends, is unchanged.
- **Start-up log:** whether Chromium's accessibility support is on is written to the log once. It is
  never changed.
## Data location

Everything the app writes is in Electron's profile folder (`%APPDATA%\Asciilands Desktop`):
`settings.json`, and the game's own cookies and localStorage. Versions up to 1.2 kept `themes\`,
`mods\` and `sounds\` beside the exe; on the first start of a release build they are copied into
the profile once (`src/migrate.js`), never replacing a file already there and never deleting
anything, and `migration.json` records what was copied. This version does not read them.

## Measurements

Busy town, RTX 3070, the game's own frame report before these changes: native render 1.3-4.6 ms a
frame, "other" (game scripts, compositor, waits) 11.9-21.6 ms a frame.

### Interior view, offline (the game's own `interiors.js` `update()` in a harness, 6,024-piece town)

Median ms per `update()` call (every 50 ms), the game's code against the patched code:

| Case | Game | Patched |
| --- | --- | --- |
| Standing still inside, Dollhouse | 2.21 | 0.50 |
| Standing still inside, Roof only | 5.65 | 0.52 |
| Standing still inside, Sight lines | 6.47 | 0.46 |
| Standing still inside, Circle | 5.65 | 0.52 |
| Standing still under the market roof, Dollhouse | 3.01 | 0.003 |
| Walking inside, Dollhouse | 2.41 | 0.57 |
| Zoom flickering at a doorway (100 s) | 199 view flips, 600,700 hide calls | 0 flips, 900 hide calls |

The 1,512- and 3,016-piece towns scale the same way. The hidden pieces are the same in every case.

### In the world (RTX 3070, 120 Hz with V-Sync, standing still next to a roofed market)

30 s blocks; "other" is the game's own frame report (`other_ms`), the main-thread time outside
native rendering. Repeated blocks of the same setting differ by about 0.1 ms.

| Where | All changes on | All off | Notes |
| --- | --- | --- | --- |
| Outside the market | 119.9 fps, other 6.19-6.34 ms | 115.6-119.9 fps, other 6.14-6.29 ms | Capped by V-Sync; no measurable difference. One "off" block had 7 frames over 20 ms. |
| Under the roof, Roof only (interior part on/off) | 115.0-115.7 fps, other 6.18-6.25 ms, p95 8.4 ms | 105.3-112.4 fps, other 6.64-7.01 ms, p95 16.6 ms | 836 pieces hidden |
| Under the roof, Dollhouse (interior part on/off) | 13.4-13.5 fps, other 72.5-73.2 ms | 13.1-13.3 fps, other 73.8-74.7 ms | 6,692 pieces hidden; measured before `interior-shapes` (see [Interior view](#interior-view-browserlandsinteriorsjs-update-every-50-ms-the-dollhouse-mask-every-frame-mod-interior-view)), not yet measured in the world with it |

Each part alone outside (interior, HUD, timers, containment): 119.7-119.9 fps, other 6.11-6.17 ms;
all inside the noise there. The HUD changes skipped 26,000-27,000 of about 28,800 setter calls a
30 s block (90-94 %).

- **World effects:** five alternating 30 s blocks with the effects parts on and off: other
  6.64-6.71 ms against 6.69 ms. There was no fire in view (torches only, which already made one
  depth test each) and no rune, so this spot does not exercise them. Offline (the game's
  `world-effects.js` with stand-in engine calls): five fires, 16 torches, a wheel and a still made
  134 depth tests a frame, 26 with the change, with every glyph in the same place; 120 walls of runes
  (160 marks) took 29.4 ms a frame with the blurred glow and 14.4 ms without, waiting for the GPU
  (1.0 against 1.2 ms of script time).
- **Larger JS nursery:** with it on, a 20 s memory trace had 23 scavenges (17.6 ms in all) and no
  full collection; with it off, 158 scavenges (59.1 ms), 2 full collections (8.1 ms, the longest
  4.5 ms) and 63 incremental marking steps. "Other" was 6.19-6.34 ms with it on and 6.65-6.74 ms
  with it off.

### Walking, crossings and the menu, offline

Before these parts, in the world (RTX 3070, 120 Hz, 15 s blocks): standing still 119.8 fps (other
5.88 ms); walking 76.7 fps (p50 16.6 ms, other 7.01 ms); menu open 119.2 fps; one crossing froze the
page for 1.09 s (travel_result 337 ms, of which structures 233 ms and nodes 16 ms; native load about
100 ms; map ready 629 ms: reapply 285 ms, worn ground 184 ms, minimap 142 ms).

The game's code against the patched code, in Node with the game's own functions:

| Part | Case | Game | Patched |
| --- | --- | --- | --- |
| ground-wear-diff | `sync()` a frame while walking, 40,000 worn cells | 9.53 ms (p95 13.1) | 0.042 ms (p95 0.058) |
| ground-wear-diff | `sync()` a frame while a trail fades out | 8.61 ms (p95 11.1) | 0.017 ms (p95 0.019) |
| discovery-cache | `syncIdentityToWS()` a call, 3,000-region graph, 1,500 stored | 3.57 ms | 0.005 ms |
| travel-push | the `travel_result` task, 6,000 structures and 1,500 nodes, engine calls stubbed | 91.8 ms | 6.3 ms |
| travel-push | engine pushes in a crossing (300 structures, 120 nodes, deltas) | 902 structures, 343 nodes | 611, 223 |
| ground-wear-slices | arrival with 40,000 cells at the traced 4.6 µs a cell | one 174 ms block | 9.4 ms at most a frame, over 19 frames |

Node runs slower than the game's page here (the per-frame costs in the world were about 3 ms and
0.4 ms); the ratios are what carries over. The travel-push row leaves out the engine's own time for
the pushes it skips (233 ms and 16 ms in the world).

### Walking, crossings and the menu, in the world

The same player, machine, settings (medium, GPU light, Dollhouse), town and crossing
(explore-p20-m12 to explore-p21-m12, 5,970 structures) as the "before" numbers above, one session
each. The traced numbers are JavaScript self time from the sampling profiler over 15 s.

| | Before | With these parts |
| --- | --- | --- |
| Walking, 15 s untraced | 76.7 fps, p50 16.6 ms, other 7.01 ms | 85.5 fps, p50 8.4 ms |
| Walking, traced: ground-wear and discovery script time | 3,308 ms (ground-wear `sync` 2,783 ms in all, `syncIdentityToWS` 599 ms) | 60 ms |
| Walking, same session, 15 s each: the two parts on / off | | 61.2 / 57.0 fps, other 5.8 / 8.5 ms |
| Menu open, 15 s untraced | 119.2 fps, other 6.18 ms, renderer CPU 2.2 % | 117.2 fps, other 3.97 ms, renderer CPU 1.8 % |
| Menu open, traced: main thread busy | 11.7 s of 15 s (ground-wear `sync` 5.7 s) | 5.2 s (ground-wear 0.14 s) |
| Crossing: longest frame | 1,084 ms | 470 ms, then 235 ms |
| `handleTravelResult` | 337 ms | 57 ms |
| `akOnLoadReady` | 629 ms | 306 ms (the reapply 287 ms) |
| `setZoneTransferActive(false)` on arrival | 193 ms (worn ground 184 ms) | 14 ms |
| Minimap rebuild | 142 ms in the map-ready frame | 140 ms in the next frame |
| Worn ground on arrival | one call, 184 ms | 25 slices (50,123 cells), 484 ms in all, 34 ms at most, about 19 ms each |

The walking blocks moved between 57 and 85 fps with where the player walked; the on/off pair was
taken back to back on the same route. The menu block had one 142 ms frame (not traced). The crossing
pushed the structures once (5,978 structure pushes, all at the map-ready reapply; the list kept at
`travel_result` was dropped there).

**Worn-ground slices cost more in all.** Each `_AK_GroundWearApply` call has a fixed cost of about
12 ms, whatever its size, so 25 calls took 484 ms against 184 ms for one. The longest frame from it
went from 184 ms to 34 ms, but the slices keep about 25 frames near 20-35 ms after arrival. Bigger
slices would not get under one frame (12 ms fixed plus about 3.5 µs a cell). It is kept: a
shorter longest frame was the goal, and the extra work falls in the half second after arrival. It
can be switched off on its own (`__asciilandsPerfOff.groundWearSlices`). The offline test above modelled the engine as costing the same
per cell in any call, which this measurement shows is not so.

### The forge screen, offline

The game's own forge component (`react-shell.js`, the served text and the patched text as the app
patches it) in an Electron harness, with the game's stylesheets, a host that behaves like the
game's Workshop (one request in flight, a fresh commission every render, a 600 ms re-render) and a
simulated server (revision check, one action per 250 ms tick for steel, 80 ms round trip). Real
key and mouse input. Steel sword commission. Not yet measured in the world.

| | Served | Patched |
| --- | --- | --- |
| Heat/cool 5-90 ms after a new tick (48 presses, keys and clicks) | 23 sent | 48 sent |
| Same, switches off | | 30 sent |
| R/F 0-35 ms after a new tick (64 presses) | 0 sent | 64 sent (60 with forge-clock alone) |
| Fixed 37-input script: messages | 24 | 24, field for field the same |
| Server refusals in all of the above | 0 | 0 |
| Working (an input every 300 ms), main thread | 183-186 ms/s | 188-196 ms/s |
| Same: style / script | 50.5-50.7 / 35-36 ms/s | 32.7-36.8 / 50-55 ms/s |
| Same: tasks of 16 ms or more in 8 s | 10, 10 | 0, 8 |
| Forge open, idle, main thread | 28.3 ms/s | 29.3 ms/s |
| Portrait states with the same nodes and pixels | | 171 of 171 |

Paired presses on Heat (the second press Δ after the first; the share of second presses the server
would have taken that the page dropped), served code, from the first measurement: Δ 150 ms 13 %
(mouse) / 22 % (R), Δ 200 ms 6 % / 24 %, Δ 250 ms 4 % / 3 %, 300 ms and more 0.
Patched (all three parts, 30 pairs per Δ and input): 0 % at every Δ, mouse and R, 0 refusals.
Strikes (Space) in bursts every 60-300 ms behave as before (strikes never used the old gate): at
most one sent per tick, the others held back by the game's own one-action-per-tick check.

### Looking at buildings, in the world (9 Dec 2026)

One PC: RTX 3070, 3840x2160 at 175 %, Ultra preset, canvas 2304x1222, all mods on.

- Looking at a group of buildings (about 665-720 mesh draws in about 100 batches): 120 fps drops to
  15-25 fps. Looking away, or zoomed in, it is 120 fps.
- The game's phase timer (`Module._AK_RenderPhaseMs`): the "post" phase (phase 4: `post_ms` in
  `render-telemetry.js`; the debug panel in `game_web_app.js` calls it "lakes") goes from 0.3 ms to
  28-52 ms; meshes 1-7 ms; the GPU mesh pass about 3-6 ms in all.
- An 8 s CPU profile while looking at them, inside the engine's render function: about 21 % the GPU
  mesh pass (16 % the `gl.readPixels` stall, 3 % the readback copy), about 21 % one recursive engine
  function (`wasm-function[284]`, a tree walk) and about 16 % one hot engine leaf
  (`wasm-function[177]`).

## Found but not changed (suggestions for the game itself)

These cost time too, but changing them from outside would be guesswork or risky, so they are left
as they are:

- **Full structure reapply after small actions:** `build_delete`, the harvest resync and a denied
  build call `reapplyAuthoritativeStateToWasm`, which reapplies every structure; an incremental
  `removeStructureFromWasm(id)` (or re-adding one) would do.
- **The map-ready reapply in one task** (285 ms on a crossing into a large town): splitting it over
  frames from outside was tried offline and left out. With state messages arriving between the
  parts, the engine ends with the same pieces (if each part reads the current rows), but the order
  of engine calls differs from the game's; holding the messages' engine calls back is not possible,
  because the game's code uses their return values at once (a capacity error, the wear note, the
  resource node handle). And `akOnLoadReady` replays the join before the reapply, so the engine
  would run frames with only part of the buildings while the player is in the world (someone
  standing on a built floor or dock), and the position it sends could change. Inside the game, the
  reapply could skip pieces whose row has not changed since the last push, or the native load could
  keep them.
- **Full state copies after ordinary actions:** `publishBrowserlandsState` copies the whole state for
  about 26 subscribers (made lazy here, but most callers could pass only what changed).
- **Synchronous `gl.readPixels` every frame** for the mesh readback, which stalls the CPU until the
  GPU has finished; an async readback (PBO + fence) or reading every few frames would avoid it.
  Looking at buildings it was about 16 % of the engine's render function in a CPU profile.
- **HUD bridge calls rewrite the DOM every frame** without change checks (`Module.hudOverlay`
  setters, floating labels, harvest popups); a check in each setter, or in the engine before calling,
  would do what part 1 and 2 above do.
- **Character sprite sheets are authored synchronously** on the main thread, with a CRC32 in
  JavaScript; a worker, a cache, or a native/streamed CRC would keep frames free.
- **The Dollhouse zoom resizes the render target** (`Resize(null)`) on each enter and leave; keeping
  the allocation and changing only the view, or debouncing as above, would avoid the reallocation.
- **`close-menus` runs every closer**, each of which syncs the backdrop and refreshes its panel;
  checking the open flags first (as above) and syncing once would do.
- **Many small timers** (50-150 ms `setInterval`s and per-module rAF loops) each do a little DOM work;
  one scheduler with change checks would cut wake-ups.
- **The native interior hide list is capped** (`AK_InteriorHide` stops inserting once 8,192 ids are
  listed; it refuses when the count is over 8,191), so in very large towns some pieces may not be hidden in Dollhouse; a larger or growable list,
  or hiding by "not in room" instead of listing every outside piece, would avoid it.
- **The forge drops a fourth press silently.** While one forge request is in flight, `ht()` queues
  further actions, at most three (`at.current.length >= 3` returns false); a fourth press does
  nothing and says nothing. A short note ("waiting for the forge") or a visible queue would tell
  the player the press was not taken. Left as it is here: changing the queue would change what is
  sent.
- **One refused forge action clears the queue.** When the server refuses an action (other than the
  "no confirmation yet" cases), every queued press is thrown away (`at.current = []`), so up to
  three presses made after it vanish without a word. That is probably the safe choice, since they
  were aimed at a state that did not happen, but a line such as "2 queued actions dropped" would
  explain the missing blows. Left as it is here for the same reason.
- **Building pieces in view cost per-frame engine work.** Looking at a group of buildings takes
  120 fps down to 15-25 fps, mostly in the engine's "post" phase (see
  [Looking at buildings](#looking-at-buildings-in-the-world-9-dec-2026)). Under investigation.
- **The forge gates its buttons on a tick up to 100 ms old** (see "forge-clock" above); gating on a
  fresh `mt()`, as `ht()` already does, would make the two patches above unnecessary.

## Experimental optimizations

These were built on the `Experimental` branch as Experimental mods, and like every optimization
they are **always on**. **None of them is measured in the world yet.** Two of them draw fewer
pixels, so they are not listed as fixes: see
[Settings mods that draw fewer pixels](#settings-mods-that-draw-fewer-pixels-not-fixes) at the end.
Each entry says which optimization it is and exactly what was built, and what was left out. Once a
change is measured, its entry is rewritten in the format above (what, why, edits, measured).

Changes that only the game's developer can realistically make are in
[docs/developer-fixes.md](docs/developer-fixes.md).

The same ground rules as above apply:
- Nothing sent to the server changes.
- Each edit is skipped with a console note if the game's code has changed.
- Each change has its own off key (`window.__asciilandsPerfOff`), which only a hand-set value
  switches off.
- An optimization must not change how many pixels or samples are drawn: no lower resolution,
  glyph density or level of detail. Fixes 3 to 9 draw the same pixels. The two that don't
  (formerly fixes 1 and 2) are kept and always on, as the user decided, but they are settings,
  not fixes, and are listed apart at the end.

Matching uses short, stable anchors (setting keys, function names) wherever possible, so that
small game updates don't break the edits.

**Evidence levels:**
- **measured:** timed in the game or offline.
- **verified in live code:** read in the client served on 9 Dec 2026, or in its decompiled engine.
- **estimate:** reasoned from the code, not timed.

None of the gains below were measured in the game. The figures marked "Node" are offline timings of
the game's own JavaScript loops, and are upper bounds.

### Big fixes

#### 3. Effect overlay: don't redraw and upload when there is nothing new
- **Built as:** `effect-overlay` ("Effect overlay redraws only when needed"), all three parts. The
  overlay's drawing calls (fill, stroke, fillRect, strokeRect, fillText, strokeText, drawImage,
  putImageData, drawFocusIfNeeded) note that something drew; a paint of a surface that is still empty
  and was sent empty to the same texture skips the clear, and if nothing draws, the upload. Sky
  treasures are active only while a node is within the range its own draw() uses. Target lock has a
  stamp made of the rounded screen positions and colour of its marks (the fading x of a broken lock
  still repaints every frame).
- **Problem:** the effect overlay is a 2D canvas, up to 1920×1200, that the effect layers draw
  into. It is uploaded to the GPU every time it repaints (`paint()` in
  `browserlands/scene-effects.js`). Three things make it repaint far more often than needed:
  - **The `fires` layer is always active** (`active: s => s.active`), so the overlay repaints on
    every moving frame, and at `paintMs` while standing still (33 ms on Medium, 16 ms on
    High/Ultra), even with no fire in sight.
  - **`sky-treasures`** is registered with `everyFrame: true` and no `stamp`. Its range check is
    inside `draw()`, not `active()`. Any star sap, comet dust or eclipse glass node anywhere in the
    region forces a full clear, draw and upload every frame, even when it is far out of range.
  - **`target-lock`** (`everyFrame: true`) does the same while a lock is held.

  The developer's own comment measured an every-frame surface at 5 ms a frame in Firefox at
  2560×1314.
- **Proposed fix:**
  - Skip the clear and the upload when no layer drew anything this paint or the last one. The GPU
    keeps the previous, empty texture.
  - Move the `sky-treasures` range check into `active()`.
  - Give `target-lock` a `stamp`, so it repaints only when the lock moves.
- **Why it helps:** it removes a full-canvas clear, draw pass and texture upload from most frames
  where no effect is on screen. The gain is medium on Firefox, integrated GPUs and large windows,
  and small on Chrome with a discrete GPU.
- **Size:** small (three short edits).
- **Evidence:** verified in live code; the cost is the developer's figure.

---

### Smaller but good to have

#### 4. Characters: skip uploads that haven't changed
- **Built as:** `character-uploads` ("Character textures sent only when changed"). Each slot keeps a
  copy of the art and mask bytes it last sent and skips the upload (and the mask rebuild) when the
  engine's bytes are the same. The comparison is **full, byte for byte**, not the planned sampled
  checksum, which could miss a change. **Left out:** the R8 mask: the game uses RGBA on purpose
  (single-channel formats are emulated on some backends) and may run on WebGL 1, so that shader
  change could not be shown to draw exactly the same.
- **Problem:** every frame, for every visible character, `browserlands/character-renderer.js`
  `draw()` does all of the following, with no check whether anything changed:
  - uploads the character's art texture
  - rebuilds an RGBA mask in a JavaScript loop
  - uploads that mask
- **Proposed fix:**
  - Keep a cheap checksum (size plus a few sampled words) per slot, and skip both uploads when it
    matches.
  - Upload the mask as a single-channel (R8) texture straight from the engine's memory, so the
    JavaScript loop goes away.
- **Why it helps:** the cost grows with the number of players and creatures on screen, so this
  matters in busy towns and at events.
- **Size:** small to medium (the mask format change touches the shader).
- **Evidence:** verified in live code; cost estimate 0.5–2 ms a frame in a busy town.

#### 5. Mesh pass: a tighter readback copy
- **Built as:** `readback-copy` ("Tighter mesh readback copy"). **Left out:** the whole-row `set()`
  copy: the readback has 4 words a pixel and the samples 2 (sun and fog depth go to other arrays), so
  no layout is ever the same. **Built instead:** the same copy with its two per-sample checks made once
  a row (four specialised loops that write exactly what the game's loop writes); offline at 384x216:
  about 0.37 to 0.28 ms, and 0.19 to 0.11 ms for a reflection pass. "Skip untouched samples" is left
  out too: which samples the pass touched is not known without reading them.
- **Problem:** after the blocking readback (already noted in CHANGES.md), `browserlands/gpu-renderer.js` `pass()` copies the result back into the engine's memory in a per-sample JavaScript loop that writes up to 4 values per sample. This copy is separate from the stall itself.
- **Proposed fix:** where the layouts allow, copy whole rows with typed-array `set()`, and skip the
  samples the mesh pass didn't touch.
- **Why it helps:** the loop took 0.40 / 0.85 / 1.08 ms a frame in Node at density 1 / 1.5 / 2.
  Near water it runs twice, because the reflection pass goes through it too.
- **Size:** small to medium (the copy must stay exact).
- **Evidence:** measured (Node); doubled near water: verified in live code.

#### 6. Mesh cache: evict by time, not by passes
- **Built as:** `mesh-cache` ("Mesh cache kept for a minute"). Each mesh remembers the start time of
  the last pass that drew it, and `evict()` drops it after 60 s unused. No memory budget.
- **Problem:** `evict()` in `browserlands/gpu-renderer.js` drops mesh types unused for 600 passes.
  That is 5 s at 120 Hz, and half that near water, because reflection passes also count.
  Turning around in a town can bring back about 100 mesh types at once, which causes a hitch of
  about 5–25 ms.
- **Proposed fix:** evict by time (60 s unused), or only when over a memory budget.
- **Why it helps:** fewer rebuild hitches when looking around in towns.
- **Size:** one line.
- **Evidence:** verified in live code; rebuild time measured (Node: 0.02 / 0.08 / 0.5 ms for a
  50 / 300 / 2,000-face mesh).

#### 7. Network poses: cheaper calls into the engine
- **Built as:** `pose-calls` ("Cheaper pose calls"). `handleRemotePose` and `applyPeerBoat` call
  `Module._AK_CoopReceivePose` and `Module._AK_SetPeerVessel/Sail/Deck` directly (the engine's
  `ccall` does only that for number-only calls; its `cwrap` returns the same function). `sendPose`
  keeps the field names and plain values of the pose last sent; when the new pose has the same names in
  the same order and the same values, the JSON text kept from that send is used instead of making it
  again. No send is skipped, added or changed.
- **Problem:** in `game_web_app.js`:
  - Each remote pose in a `pose_batch` (20 a second) makes 4 `Module.ccall`s plus tag and wear
    updates. That is about 4,000 `ccall`s a second with 50 players nearby, and `ccall` converts
    its arguments generically on every call.
  - On the sending side, `linkSendPose` builds a snapshot and a `JSON.stringify` key every frame,
    even when nothing is sent.
- **Proposed fix:**
  - Bind the hot calls once with `cwrap`, or call `Module._AK_*` directly.
  - Compare the pose fields before building the string key.
- **Why it helps:** it cuts a steady 1–3% of a core in crowded places, and some garbage.
- **Size:** small.
- **Evidence:** verified in live code; cost estimate.

#### 8. Combat: per-frame engine calls
- **Built as:** `combat-calls` ("Cheaper creature and collider calls"). `AK_CombatActor` is called
  directly. The body colliders are worked out as before, and the engine's list is rebuilt only when
  that sequence of numbers differs from the last one built (a creature or player moved, came or went).
  Checked in the engine (`index.wasm` of 9 Dec): clearing sets a count to 0, adding appends; nothing else
  writes the list, and the movement code only reads it.
- **Problem:** in `browserlands/combat.js`, the per-frame `wildlife-motion` task does two things:
  - Makes one `ccall` per creature with a freshly built argument-type array and a copied position.
  - Clears and re-adds every body collider each frame.
- **Proposed fix:**
  - Use bound functions for the per-creature call.
  - Rebuild the colliders only when a creature or peer moved.
- **Why it helps:** the work grows with the number of creatures and peers, so it matters most in
  hunts and crowds.
- **Size:** small.
- **Evidence:** verified in live code; cost estimate.

#### 9. Small garbage-collection savings
- **Built as:** `gc-savings` ("Less garbage in telemetry and the mesh pass"). Telemetry frames go into
  one reused `Float64Array` ring (same numbers, same order, same 30 s rule); the list the game reads
  for /fpsreport is made from it only when read, so that report is the same. The instance copy is a
  word-by-word 32-bit copy through one view a pass (bit for bit what `set()` gives).
- **Problem:**
  - `browserlands/render-telemetry.js` runs its own `requestAnimationFrame` loop. Every frame it
    makes about 20 engine calls and pushes a new array into a 30-second buffer.
  - The mesh loop's `inst.set(f32.subarray(...))` creates a temporary view for every draw.
- **Proposed fix:**
  - Reuse a ring buffer of typed arrays for telemetry.
  - Replace the subarray with a plain copy loop.
- **Why it helps:** less garbage collection. The gain is small: all scavenges together already cost
  only about 0.3% of frame time with the larger nursery.
- **Size:** small.
- **Evidence:** the subarray cost was measured (Node: 0.10 ms against 0.06 ms for 2,000 draws); the
  telemetry cost is an estimate.

---

#### 10. Lake in view: mesh passes reused while nothing changes
- **Built as:** `lake-mesh-memo` ("Lake mesh passes reused while still"). In
  `browserlands/gpu-renderer.js` `pass()`: before the upload, the frame record, the draw list with
  each mesh's serial, the starting samples and the sun bytes are compared with the last call for the
  same sample buffer; when all are the same, the kept result is written back and the upload, draws
  and `readPixels` are skipped. Passes with GPU terrain are never reused; up to 4 results are kept.
  `window.__asciiwrapsMeshMemo` counts hits and misses; with `verify = true` nothing is skipped and
  every would-be reuse is drawn for real and compared. **Left out:** the terrain walk and the cell
  fitting of the lake render (in index.wasm), which are the larger part.
- **Problem:** the building lag is the lake, not the number of pieces. With a lake in view the
  engine (wasm func 277) renders the world a second time at the lake's level (phase 4 of
  `AK_RenderPhaseMs`, labelled "lakes" in the game's debug panel), full screen as soon as a lake
  cell shows a reflection, which buildings beside the lake cause, and without any of the
  still-camera caches of the main render. Per frame: terrain walk ~9-10 ms, two mesh passes ~8 ms,
  cell fitting ~7.7 ms.
- **Why it helps:** removes two blocking readbacks a frame while standing still. Nothing while
  moving (0.02 ms added a pass).
- **Measured in the world** (9 Dec 2026, Ultra, 4K, standing still facing a lake with buildings):
  39.7 fps (25.2 ms a frame, lake stage 15.2 ms) with the mod off, **45.8 fps** (21.8 ms, lake stage
  12.0 ms) with it on; 2 reuses a frame. Verify mode for 10 s: 688 passes compared, 0 differences.
  For comparison, Water reflections off (a visual choice, not part of the mod): 52.3 fps.
- **Evidence:** cause and cost split measured (CPU profile in the game, decompiled engine); reuse
  exactness tested offline (3000 frames, heap compared byte for byte) and in the world.

### Checked and dropped

- **Turning water reflections off automatically when no water is nearby.** The game's engine
  already does this: before the reflection pass it scans for underwater samples and skips the
  pass when there are none (verified in the decompiled engine). A mod would save almost nothing on
  land. The game also reapplies the Water reflections setting every 100 ms from `scene-effects.js`,
  so any future change here should go through that line rather than call the engine directly.
- **A smaller effect overlay** (lowering its 1920×1200 cap). Fix 3 removes most of the redraws
  instead, without lowering the overlay's quality; a smaller overlay would also break the pixel
  rule.
- **Character texture slots that only grow.** The slots are only a few KB; fix 4 deals with the real
  cost, the uploads.

---

### Settings mods that draw fewer pixels (not fixes)

These two change how much is drawn rather than how fast the same picture is drawn, so under the
pixel rule they are not optimizations. They are kept and always on like the others, as the user
decided.

#### Presets keep glyph density (`preset-density`, formerly fix 1)
- **Draws fewer pixels:** it keeps glyph density at 1 for
  High and Ultra, so the world is drawn with fewer, larger cells than the player's preset asks for.
- **Built as:** `preset-density` ("Presets keep glyph density"). One edit to the Quality preset's
  change handler in `scene-effects.js`: a preset never *raises* Glyph density; when its density is
  above the current one, the density select is left alone. Everything else the preset sets still
  applies, a preset that keeps or lowers density does what the game does, and a Fine or Finest
  density picked by hand is never changed. **Left out:** the grid readout under Glyph density, and a
  separate menu toggle.
- **Problem:** the High and Ultra presets (`browserlands/scene-effects.js`, `QUALITY`) also set Glyph
  density to 1.5 and 2. The engine draws every cell on the CPU, and the number of cells grows with
  density (`Resize` and `akSnapCell` in `play.html`). With glyph snap on, which is the default:

  | Screen | Medium (1) | High (1.5) | Ultra (2) |
  | --- | --- | --- | --- |
  | 1080p | 192×108 | 320×180 (2.78×) | 320×180 (2.78×, same as High) |
  | 1440p | 213×120 | 320×180 (2.25×) | 426×240 (4.0×) |
  | 4K | 213×120 | 320×180 (2.25×) | 384×216 (3.25×) |

  Players choosing "High" for nicer lighting and water also triple the engine's per-cell work,
  without knowing it. Low and Medium both use density 1, so dropping from Medium to Low saves almost
  no CPU.
- **Proposed fix:**
  - A Performance menu toggle, "Presets keep standard glyph density", **on by default**. With it on,
    the presets keep everything else (lights, shadows, water detail, effect frame rate) but leave
    density at 1. Glyph density stays a setting of its own, so it can still be raised by hand.
  - Under the Glyph density setting, show the real grid ("320×180 cells, 2.8× Medium").
- **Why it helps:**
  - Everything that runs once per sample or per cell scales with the grid: clearing the sample
    buffer, terrain rasterising, water fitting, the light map, the sample upload and the mesh
    readback copy.
  - The readback copy loop alone took 0.40 / 0.85 / 1.08 ms a frame in Node at density 1 / 1.5 / 2.
  - Native render time at Medium on the RTX 3070 PC is 1.3–4.6 ms (CHANGES.md), so High/Ultra
    likely cost 2–3× that. Weak CPUs feel this most.
- **Size:** small (one edit to `QUALITY` behind a runtime switch, plus one label).
- **Evidence:**
  - Presets and grid sizes: verified in live code.
  - CPU scaling: estimate.
  - Readback loop: measured (Node).

#### Half resolution where it pays off (`auto-half-resolution`, formerly fix 2)
- **Draws fewer pixels:** it chooses Half resolution for
  players who never picked one, so the world is drawn with about a quarter to a third of the
  pixels.
- **Built as:** `auto-half-resolution` ("Half resolution where it pays off"). In
  `render-resolution.js` `ratio()`: while no `browserlands.canvasScale` key exists, the game's own Half
  step is used when the buffer is taller than 1600 px or the game's own WebGL context (`ak_ctx`, no
  second context) reports an integrated GPU (`UNMASKED_RENDERER_WEBGL`: Intel HD/UHD/Iris, Radeon(TM)
  Graphics, Radeon Vega Graphics, Adreno; Intel Arc A/B, Radeon RX/Pro/R9/VII and NVIDIA are ruled
out; an unknown name counts as not integrated). The 6 px case
  is the game's own check. The key is never written, the rule is worked out again each load and
  resize, and the `scale` value the game's /fpsreport reads stays the stored one. In `game-menu.js`
  the Resolution box shows Half while it applies, so picking Full stores the player's choice in one step.
- **Problem:** the world is drawn into a scene texture at full drawing-buffer size, then composited
  at full size again. On 4K/high-DPI screens and integrated GPUs, that fill rate is the limit. The
  game has a fix (Resolution: Half, `browserlands.canvasScale`), but it is off by default. The
  developer's own comment gives 40 fps at Full and 55–72 fps at Half in Firefox at 4K.
- **Proposed fix:** if the player has never picked a Resolution, use Half when the drawing buffer is
  taller than 1600 px, or when the GPU is an integrated one. Skip this when the cell is already
  6 px (the smallest font), because Half does nothing there. A player's own choice always wins.
- **Why it helps:** about 64–75% fewer pixels in both full-screen passes. It doesn't change the cell
  grid, so it saves GPU time only, not CPU time.
- **Size:** small (`browserlands/render-resolution.js`).
- **Evidence:** verified in live code; the gain is the developer's own figure.
