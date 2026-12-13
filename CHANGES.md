# What asciiwraps changes on top of the game

asciiwraps (the app is called Asciilands Desktop) loads the official client from
`https://asciilands.io/play/` in its own window. This page lists everything it changes, where, and
why. It is written mainly for the game's developer: everything here is offered freely, and any of
it may be useful in the game itself. File names refer to the client as served at the time of
writing; function names are the game's own.

The game optimizations below are bundled mods: each is a folder in the mods folder
(`builtin-mods/<id>` in the source), put there at start when it is missing or out of date (one the
player deleted is not put back), on by default and switchable one by one in Configure
(**Performance > Game optimizations...** opens it). Each change names the mod that carries it as
"(mod: <id>)"; the quoted names ("travel-push") are the patch ids the console notes as applied.
The Experimental mods, on by default like every bundled mod, are in [CHANGESEXPERIMENTAL.md](CHANGESEXPERIMENTAL.md).

Configure lists the optimizations by number, with a short description and details under the arrow.
The numbers, by id: #1 `interior-view`, #2 `lake-mesh-memo`, #3 `effect-overlay`, #4
`ground-wear`, #5 `region-crossing`, #6 `game-menu`, #7 `mesh-cache`, #8 `hud-updates`, #9
(retired), #10 `forge-screen`, #11 (retired), #12 `readback-copy`, #13
`instant-panels`, #14 `pose-calls`, #15 `combat-calls`, #16 (retired), #17
`world-effects`, #18 (retired), #19 `paint-containment`, #20 `region-edge-guide`, #21
`gc-savings`, #22 `auto-half-resolution`, #23 `preset-density` (the last two draw fewer pixels).

Retired: #9 `character-uploads`, #16 `structure-updates` and #18 `lazy-state` are no longer
bundled. The game took them in as of client build 4b156bd0c5b3 (13 Dec 2026): it compares
structures with its own `sameAsJson`, `publishBrowserlandsState` makes the state copy only when it
is read, and `character-renderer.js` uploads a character's art and mask only when their bytes
changed. #11 `discovery-sync` is no longer bundled either: the game added the same skip itself on
8 Dec 2026 (`worldDiscoverySyncUnchanged()` in `game_web_app.js` `syncIdentityToWS`, which skips
the discovery sync while nothing it reads changed). Parts of two others went the same way (checked
against the client served on 10 Dec 2026, as on main): `forge-screen` keeps only "forge-portrait"
(the game now calls the forge's tick once a frame, and R and F no longer look at the stored tick, so
"forge-clock" and "forge-keys" are gone), and `game-menu`'s "menu-refresh" keeps only the cursor
hint (the game rebuilds the Use and Rest buttons only when they change). Their numbers are not
reused, and the other mods keep theirs.

Ground rules for every change:

- No message to the game's server is made up, altered or automated by the app: everything sent is
  something the player did, in the game's own format, through the game's own code, and the server
  still decides. The few places where a player's input reaches the server differently from the
  served client are named in their sections: clicks on an instant panel's placeholder wait for the
  real panel. The frame-rate limit never goes below 20 frames a second, because the game's loop
  also sends the player's position. One field of one message is changed on purpose: the user
  agent in the report `/fpsreport` sends ends in "Asciiwraps/<version>", so reports from this app
  can be told apart ([The /fpsreport user agent](#the-fpsreport-user-agent)). Script mods, which the player installs and turns on, are given
  no way to call the game's code or reach its servers; what they could still do through the page
  they share with the game is under [Script mods](#script-mods).
- No game state is changed. The one game setting the app writes is the player's own video settings
  in the game's localStorage, and only when the player presses Apply in
  [Recommended settings](#recommended-settings).
- A change to the game's code is a small text edit applied while the script loads. It finds its
  target by exact text. If the text is not there (the game changed), the edit is skipped as a whole,
  with one console note, and the game's code runs as served.
- Each part can be switched off, except the GPU and background-throttling settings in
  [App and Chromium settings](#app-and-chromium-settings), which are always set, the built-in
  Google sign-in there, and [the /fpsreport user agent](#the-fpsreport-user-agent). Script mods are off until the player installs one and turns it on. The
  performance edits also check
  `window.__asciilandsPerfOff` at run time (each mod its own keys); when its mod is turned off they
  run the game's own code at once, without a reload. One has no key: instant-panels (its page
  part stops at once, and the hooks then do nothing).
- An optimization must not change how many pixels or samples are drawn: no lower resolution, glyph
  density or level of detail. Players pick many pixels because it looks nice; an optimization
  takes frame time away in ways that are not seen. Entries that do or recommend fewer pixels say
  so and are not listed as fixes: [Recommended settings](#recommended-settings), **Render at 100%
  display scale** in [App and Chromium settings](#app-and-chromium-settings), and the two settings
  mods `preset-density` and `auto-half-resolution` (kept, on by default) at the end of
  [CHANGESEXPERIMENTAL.md](CHANGESEXPERIMENTAL.md).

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
[Themes and mods](#themes-and-mods) · [Launcher and data location](#launcher-and-data-location) ·
[Recommended settings](#recommended-settings) · [Script mods](#script-mods) · [Mod index](#mod-index) · [Loader updates](#loader-updates) · [Measurements](#measurements) ·
[Found but not changed](#found-but-not-changed-suggestions-for-the-game-itself)

## Game performance patches

Each is a bundled mod (Configure, Game Optimization), on by default. Turning one off stops its page
parts at once; its script edits fall back to the game's code at once and are gone after a reload.
An old **Game performance patches** switch that was off turns them off when they are first put in
the mods folder.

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

- **`game-menu.js` `refresh()` (every 150 ms; mod: game-menu, "menu-refresh", off key `timers`):**
  `#cursor-instruction` (`innerHTML`) was written again every time. It is written only when the
  pointer lock state changes. Everything else is written as before. (The game itself now rebuilds
  the Use and Rest buttons only when what they show changes, so that part of this patch is gone.)
- **`zone-boundary.js` `draw()` (every frame near a region edge; mod: region-edge-guide, "zone-rect", off key `zoneRect`):**
  `const rect=canvas.getBoundingClientRect();` uses `root.akCanvasRect()` instead, the game's own
  cached rect (it is reset by a ResizeObserver and on resize).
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

Mod: **instant-panels** (Configure, Game Optimization), on by default. An old **Open panels
instantly** switch that was off turns it off when it is first put in the mods folder.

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
- **Uninstall (launcher):** deletes the app's data folder and the program (the single exe, or only
  the files the zip shipped), after the player confirms. It changes nothing in the game.

## Themes and mods

Menu: **Mods**. **Mods > Theme > Original** is the unmodified game, and **Mods > Enable mods** turns
all of this off.

- **Themes and `custom.css`:** a theme's `custom.css`, then the player's own `mods\custom.css`, go in
  as page stylesheets with the same specificity boost as the recolour, so plain rules compete with
  the game's on equal terms. Only their `!important` declarations are also added as a user-level
  sheet, where they win over the game's own `!important` rules. A sheet whose text has not changed
  is left in place; when one changes, it and those after it are put back in order. They switch live.
- **Palette recolour:** with a `palette.json`, the game's own stylesheets are read and their greens
  moved to the palette's hue, and the result is laid over the page. It is rebuilt from whatever CSS
  the game serves, so it follows game updates. Full builds are cached on disk (keyed by every
  stylesheet's text, the palette and the recolour code) and built in a worker thread; small
  `<style>` elements the game adds later are recoloured alone, on top, without a full rebuild.
- **File overrides:** an image, font or sound that exists in the theme (or the player's `mods\`
  folder) at the same path as the game's file is answered from disk for that exact URL, through
  Chromium's request interception (`Fetch.requestPaused` / `Fetch.fulfillRequest`). Only files that
  exist are intercepted; everything else goes to the server untouched. Encoded answers are kept in
  memory (up to 64 MB) while the file is unchanged, so a repeated request is not read and encoded
  again on the main thread.
- **Theme sounds and music (Mods > Theme sounds and music):** `src/theme-audio.js` sees which sound
  the game is about to play (through its sound functions) and which region, town or fight the player
  is in (the game's read-only music state), and plays the theme's file instead. It writes no game
  setting or storage. While a theme has music, the game's own music files (`media/music/*`, not its
  stingers) are answered with a second of silence, so its music logic runs as usual and is not
  heard. The theme's own audio files are read through an app scheme (`asciiwraps-theme://`), streamed
  in byte ranges from disk, instead of being handed to the page as one base64 block per request on
  the app's main thread (a music track is several MB and the media player asks for it more than
  once). If that scheme ever fails, the page falls back to the interception.
- **Live reload:** the themes and mods folders are watched. An event counts only when it names a
  file that can change the look or sound, and then only when some such file's size or time really
  changed, so reading a file or saving it unchanged does nothing.
- **Position readout (Mods > Position readout):** one line under the minimap with the player's own
  region and position, read a few times a second from `readCameraPoseSafe()` while the region panel
  is shown. Read-only; nobody else's position is read.

## Launcher and data location

- **Launcher:** the exe opens a small local page first (`src/launcher/`). It looks like a classic
  game launcher: a grey dialog face, bevelled buttons, etched group boxes, an ASCII landscape picture
  with the ASCIILANDS wordmark, and an **Exit** button. The home buttons are **Play**, **Themes and
  mods…**, **Recommended settings…** and **Uninstall…**. It is sandboxed, has its own in-memory
  session (`asciiwraps-launcher`), sees none of the game's cookies or storage, and cannot navigate
  or open windows. Play opens the game window as before; the game page is not changed by the
  launcher.
- **Configure themes and mods** (Themes and mods… in the launcher; from the game, **Mods >
  Configure themes and mods...** or **Performance > Game optimizations...**, without Play and
  Uninstall): the theme and sound pack, then the mods grouped by type. Each mod is a frame with its
  name, type and tags (Verified or Unsigned, Experimental, Built in, Not running) and an
  **Enable**/**Disable** button. An arrow opens its description, details, what it changes (the
  game's code, a state feed, a worker, network), version and author, and **Remove**.
- **Data location:** everything the app writes is in Electron's profile folder
  (`%APPDATA%\Asciilands Desktop`): installed themes, the player's `mods\` folder (also every
  installed mod, bundled ones included, one folder each, and `mods\mods.json` with which are on and
  what was approved), sound packs and `settings.json`. Mods that older versions kept in
  `scriptmods\` and `scriptmods.json` are moved into `mods\` once. The themes that come with the
  app are read-only in `resources\themes\`. Versions up to 1.2 kept `themes\`, `mods\` and
  `sounds\` beside the exe; on the first start of a newer release build they are copied into the
  profile once (`src/migrate.js`), never replacing a file already there and never deleting
  anything, and `migration.json` records what was copied. The game's own cookies and localStorage
  are in the same profile as before.

## Recommended settings

Launcher: **Recommended settings…**. It proposes the game's own video settings for this PC, shows
them next to the current values with a reason for each, and writes them only when the player
presses **Apply**. Only the settings table scrolls; **Apply** and **Cancel** (and **Undo**, **Try
again** or **Reload the game** when they apply) stay at the bottom right. Why: the High and Ultra
presets also raise glyph density, which multiplies the cells the engine draws on the CPU, and Half
resolution is off by default even where it pays off (see the settings mods at the end of
[CHANGESEXPERIMENTAL.md](CHANGESEXPERIMENTAL.md)).

**Draws fewer pixels, so not an optimization:** this is a settings helper: nothing changes until the player presses Apply. But it recommends fewer pixels:
glyph density Standard on High, and Half resolution on tall screens and integrated GPUs. The same
goes for [docs/browser-settings.md](docs/browser-settings.md), which recommends Standard glyph
density.

- **What it reads about the PC:** processor cores, memory, the active GPU (from Chromium's GPU
  info: Intel and Qualcomm count as integrated, NVIDIA as discrete, AMD as integrated only for
  APU names without "RX" and no other discrete GPU; anything else as unknown, treated as discrete)
  and the screen's height in physical pixels.
- **The rules:**
  - Preset **Low** with an integrated GPU and either 4 cores or fewer or under 8 GB of memory;
    **High** only with a discrete GPU, 8 cores or more and 16 GB or more; **Medium** otherwise.
  - Glyph density always **Standard** (1). High is written the way the game itself saves "High
    with glyph density changed by hand", so lights, shadows and water stay at High.
  - Resolution **Half** when the screen is taller than 1600 physical pixels or the GPU is
    integrated, unless the cell is already the smallest (6 px, about `ceil(height / 124)`), where
    the game's `render-resolution.js` makes Half the same as Full.
- **Keys written** (localStorage on `https://asciilands.io`; values in the game's own formats, from
  `browserlands/scene-effects.js` `QUALITY`, `render-resolution.js` and `game-menu.js`). The writer
  refuses any other key.

  | Key | Low / Medium | High |
  | --- | --- | --- |
  | `browserlands.quality` | `low` / `medium` | `custom` |
  | `browserlands.qualityBase` | `low` / `medium` | `high` |
  | `browserlands.qualityCustom` | `{}` | `{"density":"1"}` |
  | `browserlands.graphicsDetail` | `1` | `1` |
  | `browserlands.waterReflections` | `0` / `1` | `1` |
  | `browserlands.terrainSmoothLight` | `0` / `0` | `1` |
  | `browserlands.canvasScale` | `half` or `full` | `half` or `full` |

- **When:** opening the screen reads these seven keys. **Apply** writes only the keys whose value
  differs, reads them back, and if one did not keep its new value puts all of them back as they
  were. **Undo** writes back exactly what Apply found (a key that was not set is removed again);
  it is offered until the app quits. Nothing is read or written at start or on Play.
- **How:** a hidden window on the game's session loads `https://asciilands.io/robots.txt` (the
  same origin, so the same localStorage, but not the game page, so none of the app's page scripts
  run there), calls `localStorage.getItem` / `setItem` / `removeItem`, and is closed. Each read,
  Apply or Undo is one request for `robots.txt`. The game reads these keys when it loads, so the
  app offers to reload it.

## Script mods

Configure: **Mods** (with **Allow unsigned mods** under the list). Nothing runs until the player
installs an `.asciimod` file and turns it on. Format and API for mod authors: [docs/script-mod-format.md](docs/script-mod-format.md).

- **Where a mod runs:** in its own isolated world on the game page (Electron's
  `executeJavaScriptInIsolatedWorld`), never in the game's own world. Its JavaScript globals are
  its own: it cannot see `ak_wsState`, `Module` or any other variable or function of the game.
- **What it gets** (one object, `asciiwraps`):
  - **A read-only state feed:** whether the player is in the world, their own region id, their
    position in it in whole metres, and the theme in use. It comes from the position readout's
    reader (`readCameraPoseSafe()`, `ak_wsState.currentZoneId`, at most 4 times a second and only
    while the region panel is shown), which writes it to a `data-position-readout` attribute on
    `<html>`; the mod reads that attribute. Nobody else's position, and nothing else of the game's
    state: no inventory, chat, messages or map data.
  - **More of what is on screen** (13 Dec 2026): the world time and day period the game's clock
    shows, the camera view (play, telescope, free camera), whether the game shows the interior
    view (indoors), whether its menu is open, and the window size. No health, inventory or stats.
  - **Its own storage** (`asciiwraps.storage`, every mod, signed or not): JSON values in
    `userData\mod-storage\<id>.json`, 256 KB per mod, writes coalesced to once a second, deleted
    with the mod.
  - **A panel:** an element with a closed shadow root, for its own display over the game.
  - **A worker** (optional), with the same restrictions.
  - **Network**, for Verified mods only, through the broker below.
- **Taken away in its world and its worker:** `fetch`, `XMLHttpRequest`, `WebSocket`,
  `EventSource`, `navigator.sendBeacon`, `Worker`, `SharedWorker`, `RTCPeerConnection`,
  `WebTransport`, `window.open`, service worker registration and `Cache.add`; a frame's
  `contentWindow` is `null`. Each throws.
- **The broker** (`src/mod-broker.js`, in the app's main process) is the only way a mod reaches the
  network. A request is refused unless:
  - it comes from the game window's own page (its main frame, on the game's URL);
  - the mod is installed, on, approved in its current form, and signed with a signature that
    verifies (unsigned mods: every request refused);
  - it is `https:` (`net.fetch`) or `wss:` (`net.socket`), and its origin is exactly one its signed
    manifest lists;
  - the host is not `asciilands.io`, `asciilands.com` or any subdomain of them, not a local name,
    not a private, loopback, link-local, shared or reserved IP address, and every address it
    resolves to is public too.

  Requests go out through their own in-memory session with no cookies, no cache and no referrer;
  `Cookie`, `Origin`, `Referer` and the headers the network stack owns are dropped, and
  `Set-Cookie` is removed from answers. Redirects are followed by hand, only to listed origins, at
  most 5. Limits: 10 MB answers, 1 MB request bodies, 30 s, 8 requests at a time; 4 sockets per
  mod, 1 MB a message, all closed when the page reloads. Left open: a host that changes its DNS
  answer between the check and the connection could still reach a private address; checking the
  session's own resolver as well narrows that.
- **The backstop:** while any script mod runs on the game page, every request the game window
  makes to a host other than the game's own (`asciilands.io` / `.com` and subdomains), Cloudflare's
  page insights (`static.cloudflareinsights.com`, `cloudflareinsights.com`) and Discord (only a
  top-level GET, for signing in) is cancelled. The list was made by logging every host the title
  screen and Discord's sign-in page asked for; `*.discordsays.com` from the game's CSP is left out
  on purpose, since an Activity proxy can forward anywhere. With no script mod on, such requests
  are only logged, so a new host in the game never breaks it for players without mods. Also while
  a mod runs, a link the page opens in the browser is shown to the player first.
- **Signing and approval:** a mod is **Verified** when its `signature.txt` is an Ed25519 signature,
  over its manifest and its scripts, by the maintainer's key (the public half is in
  `src/mod-signing-key.js`; the private half is never in the repository or a build, and the leak
  check fails on any private key). It is checked on install and at every start; a file whose
  signature does not match is refused. **Unsigned** mods (no signature) run only after the player
  turns on **Allow unsigned mods** and then approves the mod itself, with a warning; they never
  get network access. Turning any mod on shows what it can do and asks. The approval is tied to the
  hash of the exact files, so any change to a mod means asking again.
- **Developer mode** (13 Dec 2026; Recommended settings): each PC has its own signing key, made on
  the first start (Configure > Developer > **Copy signing key**, after a warning). A mod signed
  with it shows **Signed on this device** and runs like a Verified mod, but only on that PC and only
  while Developer mode is on; bundled mods and the mod index still accept only the official key.
- **The developer's rule** (no AFK resource automation, no glitches that harm the economy): the
  API gives a mod nothing to act with. It has no input, no game functions, no game messages and no
  route to the game's servers, and it sees nothing the player can't see on screen, apart from
  their own position as numbers. What it can do is show things, and, if Verified, talk to its own
  listed server (a shared map, a timer, notes). The maintainer signs only mods that keep to the
  rule.
- **The limit:** an isolated world has its own globals but shares the page's DOM with the game.
  A mod can read and change what the page shows, dispatch synthetic clicks and key events
  (`isTrusted` is `false` on them), and put a `<script>` element or an inline event handler into
  the page, which then runs in the game's own world with the game's own functions, from where
  anything the page can do is possible. The prelude does not stop that, and neither does the
  backstop: it stops data leaving to new hosts, not a mod acting in the game itself. So the rule
  rests on who signs and what the player approves: Verified mods are signed only when they keep
  to it, and unsigned mods are off by default, take two separate steps to turn on, and say that
  the mod "could click or type in the game for you". If the game wants a firm line against
  synthetic input, checking `event.isTrusted` in its input handlers would stop that part (not an
  injected script).

## Mod index

Configure: **Browse mods** and **Browse themes/soundpacks** (what the index offers that is not installed), and **Settings** (with **Auto update optimizations**, **Auto update mods** and **Auto update themes and sound packs**, all on by default, and **Allow unsigned mods**). Format and
the maintainer's workflow: [docs/mod-index.md](docs/mod-index.md). Nothing here touches the game
or its servers.

- **What:** at each launch the app fetches two files from this repository on GitHub
  (`raw.githubusercontent.com/sickbadassdragon/asciiwraps/modloader/index/`): `mods.json`, the mods it
  can download (id, name, version, type, `autoDownload`, package address, sha256, size), and
  `removed.json`, the ids that were taken away. Packages are GitHub Release assets of the same
  repository.
- **Removed mods:** an id in `removed.json` is uninstalled, never runs, and is refused by every
  install path (the index, Add files..., drag and drop, the bundled mods). The launcher names the
  mod and the reason. This applies whatever the setting says.
- **Auto-update:** on, every optimization mod (`autoDownload`) that is missing is downloaded, and
  every installed index mod (the bundled ones too) is updated when the index lists a newer version.
  Off, nothing is downloaded on its own. Mods without `autoDownload` (far-terrain, screenshot-camera) are downloaded
  only with **Download** under Browse mods, and then update like the rest. A mod switched off
  stays off after an update; a mod the player deleted is not downloaded again on its own.
- **Release:** only the "Game Optimization" mods and the system mods (`asciiwraps-report`, below)
  are bundled in the release download (`scripts/build.js` leaves the others out and checks the
  archive); far-terrain and screenshot-camera come from the index. System mods are never in the
  index, and the index never removes or replaces one.
- **Why it is safe to trust:** both files carry an Ed25519 signature by the mods' key over their
  exact bytes, and a sequence number that only goes up; the app refuses a file that does not verify
  or whose sequence is lower than one it accepted (an old copy served again). An unverified
  `removed.json` is ignored, so nothing is removed on unsigned data. Downloads go only over https
  to GitHub's hosts (each redirect checked), must match the signed size and sha256, and the mod's
  own `signature.txt` must verify before it is installed (into a temporary folder first). Requests
  send no cookies and nothing about the player. Offline, or when GitHub does not answer within 8 s,
  the app starts with what is installed and the last good copies (`userData\mod-index\`) and tries
  again at the next launch.

## Loader updates

Home screen: **This loader is out of date: <current> → <new>.** and **Update**, only when a newer
release is out on the app's own channel. How it works and how to publish an update:
[docs/loader-updates.md](docs/loader-updates.md). Nothing here touches the game or its servers.

- **What:** at each launch the released app reads `index/loader.json` from this repository (beside
  the mod index): the latest release of each channel (experimental, stable) with its zip's address,
  sha256 and size. Run from source, nothing is checked.
- **Only when asked:** nothing is downloaded or replaced until the player presses **Update** and
  confirms (the game closes when it is open). The download's progress and any error show in the
  same place. A copy in a folder the app cannot write to (Program Files, say) offers the release's
  download page instead.
- **Why it is safe to trust:** the list carries an Ed25519 signature by the mods' key under its own
  label (a mod index signature never passes for it) and a sequence that only goes up. Only a higher
  version on the app's own channel is offered (experimental 1.x and stable 2.x never cross). The
  zip must be a release asset of this repository on GitHub, have exactly the signed size and
  sha256, unpack with the app's own zip reader (no `..`, absolute or drive names) to exactly the
  files its `shipped-files.json` lists, and hold that version and channel.
- **The swap:** after the app quits, a helper (run by the new exe as Node) moves the old app's own
  files (those in its `shipped-files.json`) to a backup in the app's folder, copies the new ones in
  and starts the new version; if it does not start, the old one is put back and started. Settings,
  logins, themes, sound packs and mods in `%APPDATA%\Asciilands Desktop` and any file the old list
  does not name are never touched.

## The /fpsreport user agent

- **What:** the report a player sends by typing `/fpsreport` now has `ua` set to the browser's user
  agent followed by ` Asciiwraps/<app version>` (just ` Asciiwraps` if the version is not there), so
  the game's developer can tell which reports came from this app. (mod: asciiwraps-report, patch
  "fps-report-ua" in `browserlands/render-telemetry.js` `fpsReport()`)
- **Only that:** `navigator.userAgent` itself, the other fields of the report, the once-a-minute
  frame-rate telemetry and every request the browser makes are unchanged. The version comes from
  the game window's preload (`src/preload.js`), which puts the app's version on the game page as
  the read-only string `window.__asciiwrapsVersion`; it opens nothing else.
- **A system mod:** it is part of the app, not something to configure. It is not in the mod list
  or Configure's counts, is always on (also with **Mods > Enable mods** off), cannot be switched off
  or deleted (it is put back at the next start), and the mod index never removes it. It is
  documented here and in [docs/script-mod-format.md](docs/script-mod-format.md#system-mods) instead.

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

- **Themes:** Original 6.18 ms other; a full theme with its own sounds and music 6.17-6.24 ms,
  without its audio 6.17 ms. Renderer CPU 4.4 % (Original) against 5.9-6.1 % (the full theme), the
  same with and without its audio.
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
| discovery-cache (retired: the game does this itself since 8 Dec 2026) | `syncIdentityToWS()` a call, 3,000-region graph, 1,500 stored | 3.57 ms | 0.005 ms |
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
key and mouse input. Steel sword commission. Not yet measured in the world. "forge-clock" and
"forge-keys" are retired (the game now makes both changes itself); the rows on presses are kept as
measured then.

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
- **State messages after ordinary actions:** `publishBrowserlandsState` tells about 26 subscribers
  about every state change. The game now makes the state copy only when one reads it (as of client
  build 4b156bd0c5b3), but most callers could still pass only what changed.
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
