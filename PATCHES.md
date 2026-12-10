# Asciilands Desktop: patches

Asciilands Desktop is a Windows window for [Asciilands](https://asciilands.io/play/). It loads the
game from `https://asciilands.io/play/` in its own window and applies the performance patches
below, all of them always on. This page describes each patch as it is now: what it changes, where,
and why. File names refer to the game's client as served at the time of writing; function names
are the game's own. The measurement of each patch is logged in [MEASUREMENTS.md](MEASUREMENTS.md).

## Using the app

- **Run from source:** Windows 10/11 (64-bit) and [Node.js LTS](https://nodejs.org/) (default
  install options). Double-click `play.bat` (or run `npm start`). The first start installs what the
  app needs (1-3 minutes). `--user-data-dir=<folder>` uses a separate test profile.
- **Build:** run `build.bat`. The first run downloads Electron and the build tools (about 300 MB, a
  few minutes). The output is `dist\Asciilands-Desktop-<version>-win-x64.zip`, with its checksum in
  `dist\SHA256SUMS.txt`. Extract it and run `Asciilands Desktop.exe`. Windows may show "Windows
  protected your PC" because the app isn't code-signed: choose **More info > Run anyway**.
  If `node` or `npm` is not recognized, open a new terminal or restart after installing Node.js;
  with odd path errors, move the folder to a short path outside OneDrive; with download errors,
  delete `node_modules` and run `build.bat` again.
- **Menu:** the menu bar is hidden; press **Alt** (outside the world) or **Ctrl+Shift+M**
  (anywhere). **Game:** back to the game, reload, reload and clear the cache, full screen (F11),
  quit. **Performance:** the settings below. **Help:** the Asciilands wiki and terms.
- **Settings (Performance menu):** frame rate limit; larger JS memory nursery; render at 100%
  display scale. The last two need a restart. See [App and Chromium settings](#app-and-chromium-settings).
- **Data:** settings, logins and caches are in `%APPDATA%\Asciilands Desktop` (`settings.json`, and
  the game's own cookies and localStorage). The app folder holds only the program: to update,
  replace it with the new zip's; to uninstall, delete it, and `%APPDATA%\Asciilands Desktop` too if
  your settings and logins should go as well.

For development:

| Command | What it does |
|---|---|
| `play.bat` (or `npm start`) | Run from source; `--user-data-dir=<folder>` for a test profile |
| `npm run check` | Syntax-check every script, check that every optimization's `patches.json` is up to date, and run the optimization and Google sign-in tests |
| `npm run build-optimizations` | Write each `optimizations\<id>\patches.json` from its `patches.src.js` |
| `npm run leak-check:repo` | Check every file git would share against the optional local term list (passes without one), and for private keys |
| `build.bat` | Build the zip (both leak checks included) |

Run from source, `ASCIIWRAPS_QUIET=1` opens the game window small, unfocused and muted, for test
runs on a PC that is in use. `ASCIIWRAPS_CLIENT_DIR=<folder>` (a folder holding the game's client
scripts, never committed) makes `npm run check` also apply every patch to them.

| Path | Contents |
|---|---|
| `src\main.js` | window, menus, settings, link rules |
| `src\game-page.js` | what the app does to the game page: script patches as they load, page scripts, the frame-rate limit |
| `src\game-patches.js` | the patch engine, and the app's own Google sign-in patch |
| `src\optimizations.js`, `optimizations\` | the optimizations, one folder each: `manifest.json` (name, description, details, off key and which files it uses), `patches.src.js` and the `patches.json` made from it, and an optional `page.js` / `style.css` |
| `src\paths.js` | where the folders are |
| `src\page\` | the frame-rate limit's page script |
| `scripts\` | build, zip, checks, tests |

## Ground rules

Each optimization is a folder, `optimizations/<id>`, and is always applied. Each section below names
the optimization that carries it in brackets, for example "(region-crossing)"; the quoted names
("travel-push") are the patch ids the console notes as applied.

- No message to the game's server is made up, altered or automated by the app: everything sent is
  something the player did, in the game's own format, through the game's own code, and the server
  still decides. The few places where a player's input reaches the server differently from the
  served client are named in their sections: forge presses the client wrongly held back now go
  through (`forge-clock`, `forge-keys`), and clicks on an instant panel's placeholder wait for the
  real panel. The frame-rate limit never goes below 20 frames a second, because the game's loop
  also sends the player's position.
- No game state is changed, and the app writes none of the game's settings or storage.
- A change to the game's code is a small text edit applied while the script loads. It finds its
  target by exact text, using short, stable anchors (setting keys, function names) where possible.
  If the text is not there (the game changed), the edit is skipped as a whole, with one console
  note, and the game's code runs as served.
- The performance edits check `window.__asciilandsPerfOff` at run time (each optimization its own
  keys). Nothing in the app sets it, but setting it (or `.all`) by hand in the developer tools runs
  the game's own code at once, without a reload, for comparing.
- An optimization must not change how many pixels or samples are drawn: no lower resolution, glyph
  density or level of detail. Players pick many pixels because it looks nice; an optimization
  takes frame time away in ways that are not seen. Entries that draw fewer pixels say so:
  **Render at 100% display scale** in [App and Chromium settings](#app-and-chromium-settings), and
  `preset-density` and `auto-half-resolution` under
  [Settings that draw fewer pixels](#settings-that-draw-fewer-pixels).

Contents: [Game performance patches](#game-performance-patches) ·
[Open panels instantly](#open-panels-instantly) ·
[Rendering and engine-call patches](#rendering-and-engine-call-patches) ·
[Settings that draw fewer pixels](#settings-that-draw-fewer-pixels) ·
[App and Chromium settings](#app-and-chromium-settings) ·
[Found but not changed](#found-but-not-changed-suggestions-for-the-game-itself) ·
[Playing in a browser instead](#playing-in-a-browser-instead)

## Game performance patches

Each is an optimization (`optimizations/<id>`), always on.

### Structure comparison (`game_web_app.js`) (structure-updates)

- **What:** for each structure in a state message the client compared the old and new copy with
  `JSON.stringify(previousStructure) !== JSON.stringify(st)`. That one expression is replaced by a
  structural comparison (`window.__asciilandsSameJson`, appended to the same script). It says
  "same" only when both objects would give exactly the same JSON (same keys in the same order, same
  values); anything unusual counts as "different", which is what the game did anyway.
- **Why:** two full serialisations per structure per message in a large town.

### HUD overlay, part 1: setters called with the same values (`index.js`, `Module.hudOverlay`) (hud-updates)

- **What:** the engine calls these every frame. A call is skipped when its arguments equal the last
  call's and everything the method writes is still on the page exactly as that call left it:
  `setScale`, `applyChatLayout`, `updateStatusBars`, `updateInventory`, `updateHarvestCooldown`,
  `updateTopStatus` (the region name it reads from the state counts as one more argument),
  `updateMenu(..., false)` only while the menu panel is already hidden and empty, and
  `updateBuilding(..., false)` only while both its parts are already hidden. The methods are wrapped
  at run time (hud-updates' `page.js`); `stop()` puts the game's own back.
- **Why:** each call rewrote the same text and styles, which makes the page redo style work and
  wakes every observer, even when nothing changed.

### HUD overlay, part 2: floating labels and harvest popups (`index.js`) (hud-updates)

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

### Interior view (`browserlands/interiors.js`: `update()` every 50 ms, the Dollhouse mask every frame) (interior-view)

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
- Bench (the game's `interiors.js` run with stand-ins for the page and engine, a 6,024-piece
  synthetic town, median ms per `update()`): standing still inside, 2.2-6.5 ms before (by mode)
  and about 0.5 ms after; the hidden pieces are the same in every case.

### Closing the game menu (`game_web_app.js`, `browserlands/game-menu.js`) (game-menu)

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

- **`game-menu.js` `refresh()` (every 150 ms; game-menu, "menu-refresh", off key `timers`):** the Use button (`use.replaceChildren()` and its
  `<kbd>`), the Rest button (`rest.replaceChildren()` and its parts) and `#cursor-instruction`
  (`innerHTML`) were rebuilt every time. They are rebuilt only when what they show changes: the
  target, its label and hold progress; resting or not and its numbers; the pointer lock state. Titles
  and everything else are still written as before.
- **`zone-boundary.js` `draw()` (every frame near a region edge; region-edge-guide, "zone-rect", off key `zoneRect`):**
  `const rect=canvas.getBoundingClientRect();` uses `root.akCanvasRect()` instead, the game's own
  cached rect (it is reset by a ResizeObserver and on resize).
- **`game_web_app.js` `publishBrowserlandsState()` (lazy-state):** each state change builds a payload holding a
  full copy of the state (from `Browserlands.state`) and publishes it to about 26 listeners. None of
  them reads that copy from the message; each asks `Browserlands.state` for what it needs. The copy
  is now made the first time something reads that property (a getter, defined in the same key
  order), and not at all if nothing does.
- **Not changed:** `combat.js` `render()` calls `labels.replaceChildren()` every 50 ms. Without
  combat labels that is already a no-op; with them, labels follow moving actors every frame and the
  loot pops measure them mid-render, so a change check would mean rewriting the function.

### World effects (`browserlands/world-effects.js`) (world-effects)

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

### Worn ground while a trail fades (`browserlands/ground-wear.js`, "ground-wear-diff") (ground-wear)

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
  engine calls, call for call, with the same cells, as the game's code.

### Discovered regions on every position update (`game_web_app.js` `syncIdentityToWS`, "discovery-cache") (discovery-sync)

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

### Crossing into a region: the first structure push (`game_web_app.js`, "travel-push") (region-crossing)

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
- **Visible difference:** between `travel_result` and the map being ready, under the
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

### Worn ground on arrival, in slices (`browserlands/ground-wear.js`, "ground-wear-slices") (ground-wear)

Runtime switch: `__asciilandsPerfOff.groundWearSlices`.

- **What:** on arrival the whole region's worn ground went to the engine in one
  `_AK_GroundWearApply` call. A list of more than 2,048 cells now goes in slices of 2,048, starting in
  the next frame, as many slices a frame as fit in 6 ms (at least one), in the same order. Later
  lists wait behind them, so the engine gets every cell in the same order as before. Slices wait
  while the ground is not ready (`ready()`, as the game checks), and are dropped when the region or
  the terrain generation changes (the next `sync()` then sends the whole region to the fresh ground,
  as the game does). Lists of up to 2,048 cells go at once as before. Stats:
  `__asciilandsWearSlices.stats` (batches, slices, cells, ms, maxMs, dropped).
- **Visible difference:** worn paths appear over the first frames after arrival instead
  of in the arrival frame.
- **Why:** 184 ms in one call inside `setZoneTransferActive(false)` on arrival.
- **Checked offline:** the same scripted session as above, with both ground-wear parts: the same
  cells in the same order (as one stream), identical trace calls, the same final engine state, no call
  over 2,048 cells; the map changing while slices wait; the ground not ready while slices wait.
- **Measured in the world:** the engine has a fixed cost of about 12 ms per call, so the slices
  took 484 ms in all (25 slices, at most 34 ms each) against 184 ms in one call. This part trades
  one long frame for about 25 slower ones and more work in all; a shorter longest frame is the
  goal, and the extra work falls in the half second after arrival.

### Minimap rebuild on arrival (`game_web_app.js`, "minimap-defer") (region-crossing)

Runtime switch: `__asciilandsPerfOff.minimapDefer`.

- **What:** `refreshZonePanel()` ends with `refreshZoneMinimap(show)`, which on arrival (or after a
  building change) builds a mark for every building (about 6,000 SVG elements). When that call would
  rebuild the buildings (shown, past its 200 ms throttle, and the buildings changed or the layers
  are new), it runs in the next frame instead, once for any number of asks, with `show` worked out
  as the game's own minimap timer does. A call that hides the map cancels the wait and runs at once.
  Every other call runs at once.
- **Visible difference:** the minimap's buildings appear one frame later.
- **Why:** 142 ms inside the map-ready frame. The work is not smaller; it moves out of the frame
  that already holds the reapply and the arrival.
- **Checked offline:** deferred once, joined by later asks in the same frame, cancelled when hidden,
  `show` read again in the frame, at once inside the throttle, when nothing changed, and when
  switched off.

### The forge screen's tick (`browserlands/react-shell.js`, "forge-clock") (forge-screen)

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
- **Measured offline** (the game's own forge component in a harness with a simulated server): heat and cool presses 5-90 ms after a new
  tick, following an action in the tick before: 23 of 48 sent by the served code, 48 of 48 with the
  patch, every one accepted. With the switch off the patched script behaves as served (30 of 48).
- **Checked offline:** a fixed script of 37 inputs (keys, clicks on Heat, Cool and the anvil,
  strength and direction changes, and two inputs in one tick, of which the game refuses the
  second), each at the same tick and time into the tick: the served code and the patched code send
  the same 24 messages, field for field (kind, revision, `seen_tick`, command, the same payload
  keys), and draw the same screen.

### Heat and cool keys at the forge (`browserlands/react-shell.js`, "forge-keys") (forge-screen)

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

### The forge portrait (`browserlands/react-shell.js`, "forge-portrait") (forge-screen)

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

### CSS containment (injected stylesheet) (paint-containment: its `page.js` and `style.css`)

- `contain: strict` on `#hud-root .hud-floating-layer`, `#hud-root .hud-harvest-layer` and
  `#player-tags`; `contain: layout style` on `.hud-floating-label`, `.hud-harvest-popup` and
  `#player-tags .player-tag`. No `will-change`.
- Only while each layer is checked to be absolutely or fixed positioned and exactly the size of the
  window (on appearance, on resize and every 4 s), so the clip that `contain: paint` adds is the
  window's edge and the layer's size never came from its contents.
- **Why:** these layers change every frame; containment tells the page their changes cannot affect
  anything outside them.

## Open panels instantly

Optimization: **instant-panels**.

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

## Rendering and engine-call patches

Each entry gives its evidence level:
- **measured:** timed in the game or offline.
- **verified in live code:** read in the client served on 9 Dec 2026, or in its decompiled engine.
- **estimate:** reasoned from the code, not timed.

Figures marked "Node" are offline timings of the game's own JavaScript loops, and are upper bounds.
Apart from `lake-mesh-memo`, none of these is measured in the world yet.

### Effect overlay redraws only when needed (`browserlands/scene-effects.js`, `sky-treasures.js`, `combat.js`) (effect-overlay)

- **What:** the effect overlay is a 2D canvas, up to 1920×1200, that the effect layers draw into;
  `paint()` in `browserlands/scene-effects.js` clears it and uploads it to the GPU every time it
  repaints. Three edits, off key `effectOverlay`:
  - **"overlay-skip":** the overlay's drawing calls (fill, stroke, fillRect, strokeRect, fillText,
    strokeText, drawImage, putImageData, drawFocusIfNeeded) note that something drew. A paint of a
    surface that is still empty and was sent empty to the same texture skips the clear, and if
    nothing draws, the upload: the GPU keeps the previous, empty texture.
  - **"sky-treasures-range":** the `sky-treasures` layer is active only while a node is within the
    range its own `draw()` uses.
  - **"target-lock-stamp":** the target lock gets a stamp made of the rounded screen positions and
    colour of its marks, so it repaints only when the lock's picture changes (the fading x of a
    broken lock still repaints every frame).
- **Why:** three things made the overlay repaint far more often than needed. The `fires` layer is
  always active (`active: s => s.active`), so the overlay repainted on every moving frame, and at
  `paintMs` while standing still (33 ms on Medium, 16 ms on High/Ultra), even with no fire in
  sight. `sky-treasures` is registered with `everyFrame: true` and no `stamp`, with its range
  check inside `draw()`: any star sap, comet dust or eclipse glass node anywhere in the region
  forced a full clear, draw and upload every frame. `target-lock` (`everyFrame: true`) did the same
  while a lock was held. A comment in the game's own code measures an every-frame surface at 5 ms a
  frame in Firefox at 2560×1314. The gain is medium on Firefox, integrated GPUs and large windows,
  and small on Chrome with a discrete GPU.
- **Evidence:** verified in live code; the cost is the figure from the game's own comment.

### Character textures sent only when changed (`browserlands/character-renderer.js`) (character-uploads)

- **What:** every frame, for every visible character, `draw()` uploaded the character's art
  texture, rebuilt an RGBA mask in a JavaScript loop and uploaded that mask, with no check whether
  anything changed. Each slot now keeps a copy of the art and mask bytes it last sent and skips the
  upload (and the mask rebuild) when the engine's bytes are the same. The comparison is full, byte
  for byte, not a sampled checksum, which could miss a change. Off key `characterUploads`.
- **Left out:** a single-channel (R8) mask straight from the engine's memory. The game uses RGBA on
  purpose (single-channel formats are emulated on some backends) and may run on WebGL 1, so that
  shader change could not be shown to draw exactly the same.
- **Why:** the cost grows with the number of players and creatures on screen, so it matters in busy
  towns and at events.
- **Evidence:** verified in live code; cost estimate 0.5–2 ms a frame in a busy town.

### Tighter mesh readback copy (`browserlands/gpu-renderer.js`) (readback-copy)

- **What:** after the blocking readback, `pass()` copies the result back into the engine's memory
  in a per-sample JavaScript loop that checks, for every sample, whether the sun and fog-depth
  targets are there, and writes up to 4 values per sample. The same copy now makes its two checks
  once a row (four specialised loops that write exactly what the game's loop writes, in the same
  order, to the same places). Off key `readbackCopy`.
- **Left out:** a whole-row `set()` copy: the readback has 4 words a pixel and the samples 2 (sun
  and fog depth go to other arrays), so no layout is ever the same. Skipping untouched samples too:
  which samples the pass touched is not known without reading them.
- **Why:** the loop took 0.40 / 0.85 / 1.08 ms a frame in Node at density 1 / 1.5 / 2. Near water
  it runs twice, because the reflection pass goes through it too. Offline at 384x216 the copy went
  from about 0.37 to 0.28 ms, and from 0.19 to 0.11 ms for a reflection pass.
- **Evidence:** measured (Node); doubled near water: verified in live code.

### Mesh cache kept for a minute (`browserlands/gpu-renderer.js`) (mesh-cache)

- **What:** `evict()` dropped mesh types unused for 600 passes. Each mesh now remembers the start
  time of the last pass that drew it, and `evict()` drops it after 60 s unused. There is no memory
  budget. Off key `meshCache`.
- **Why:** 600 passes is 5 s at 120 Hz, and half that near water, because reflection passes also
  count. Turning around in a town could bring back about 100 mesh types at once, a hitch of about
  5–25 ms. A mesh is built from the same engine data whenever it is needed, so nothing on screen
  changes; the cost is graphics memory for the meshes of the last minute.
- **Evidence:** verified in live code; rebuild time measured (Node: 0.02 / 0.08 / 0.5 ms for a
  50 / 300 / 2,000-face mesh).

### Cheaper pose calls (`game_web_app.js`) (pose-calls)

- **What:** `handleRemotePose` and `applyPeerBoat` call `Module._AK_CoopReceivePose` and
  `Module._AK_SetPeerVessel/Sail/Deck` directly (the engine's `ccall` does only that for
  number-only calls; its `cwrap` returns the same function). `sendPose` keeps the field names and
  plain values of the pose last sent; when the new pose has the same names in the same order and
  the same values, the JSON text kept from that send is used instead of making it again. No send
  is skipped, added or changed. Off key `poseCalls`.
- **Why:** each remote pose in a `pose_batch` (20 a second) made 4 `Module.ccall`s plus tag and
  wear updates: about 4,000 `ccall`s a second with 50 players nearby, each converting its
  arguments generically. On the sending side, `linkSendPose` built a snapshot and a
  `JSON.stringify` key every frame, even when nothing was sent. It cuts a steady 1–3% of a core in
  crowded places, and some garbage.
- **Evidence:** verified in live code; cost estimate.

### Cheaper creature and collider calls (`browserlands/combat.js`) (combat-calls)

- **What:** in the per-frame `wildlife-motion` task, `AK_CombatActor` is called directly instead of
  through a `ccall` with a freshly built argument-type array for each creature. The body colliders
  are worked out as before, and the engine's list is rebuilt only when that sequence of numbers
  differs from the last one built (a creature or player moved, came or went). Checked in the engine
  (`index.wasm` of 9 Dec): clearing sets a count to 0, adding appends; nothing else writes the
  list, and the movement code only reads it. Off key `combatCalls`.
- **Why:** the work grows with the number of creatures and peers, so it matters most in hunts and
  crowds.
- **Evidence:** verified in live code; cost estimate.

### Less garbage in telemetry and the mesh pass (`browserlands/render-telemetry.js`, `gpu-renderer.js`) (gc-savings)

- **What:** `render-telemetry.js` runs its own `requestAnimationFrame` loop and pushed a new array
  into a 30-second buffer every frame. Telemetry frames now go into one reused `Float64Array` ring
  (same numbers, same order, same 30 s rule); the list the game reads for /fpsreport is made from
  it only when read, so that report is the same ("telemetry-ring"). The mesh loop's
  `inst.set(f32.subarray(...))` created a temporary view for every draw; the copy is now word by
  word, 32 bits at a time through one view a pass, bit for bit what `set()` gives
  ("mesh-instance-copy"). Off key `gcSavings`.
- **Why:** less garbage collection. The gain is small: all scavenges together already cost only
  about 0.3% of frame time with the larger nursery.
- **Evidence:** the subarray cost was measured (Node: 0.10 ms against 0.06 ms for 2,000 draws); the
  telemetry cost is an estimate.

### Lake mesh passes reused while still (`browserlands/gpu-renderer.js`) (lake-mesh-memo)

- **What:** in `pass()`, before the upload, the frame record, the draw list with each mesh's
  serial, the starting samples and the sun bytes are compared with the last call for the same
  sample buffer; when all are the same, the kept result is written back and the upload, draws and
  `readPixels` are skipped. Passes with GPU terrain are never reused; up to 4 results are kept.
  `window.__asciiwrapsMeshMemo` counts hits and misses; with `verify = true` nothing is skipped and
  every would-be reuse is drawn for real and compared. Off key `lakeMeshMemo`.
- **Left out:** the terrain walk and the cell fitting of the lake render (in `index.wasm`), which
  are the larger part.
- **Why:** looking at a group of buildings beside a lake took 120 fps down to 15-25 fps (RTX 3070,
  4K at 175 %, Ultra). The cause is the lake, not the number of pieces: with a lake in view the
  engine (wasm func 277) renders the world a second time at the lake's level (phase 4 of
  `AK_RenderPhaseMs`, labelled "lakes" in the game's debug panel, 28-52 ms), full screen as soon as
  a lake cell shows a reflection, which buildings beside the lake cause, and without any of the
  still-camera caches of the main render. Per frame: terrain walk ~9-10 ms, two mesh passes ~8 ms,
  cell fitting ~7.7 ms. This removes two blocking readbacks a frame while standing still; while
  moving it adds 0.02 ms a pass.
- **Evidence:** cause and cost split measured (CPU profile in the game, decompiled engine); reuse
  exactness tested offline (3000 frames, heap compared byte for byte) and in the world (verify
  mode for 10 s: 688 passes compared, 0 differences).

### Looked at and not changed

- **Turning water reflections off automatically when no water is nearby.** The game's engine
  already does this: before the reflection pass it scans for underwater samples and skips the
  pass when there are none (verified in the decompiled engine). A patch would save almost nothing
  on land. The game also reapplies the Water reflections setting every 100 ms from
  `scene-effects.js`, so any change here should go through that line rather than call the engine
  directly.
- **A smaller effect overlay** (lowering its 1920×1200 cap). `effect-overlay` removes most of the
  redraws instead, without lowering the overlay's quality; a smaller overlay would also break the
  pixel rule.
- **Character texture slots that only grow.** The slots are only a few KB; `character-uploads`
  deals with the real cost, the uploads.

## Settings that draw fewer pixels

These two change how much is drawn rather than how fast the same picture is drawn, so under the
pixel rule they are settings, not optimizations. Like the others they are always on, and like the
others they are not yet measured in the world.

### Presets keep glyph density (`browserlands/scene-effects.js`) (preset-density)

- **Draws fewer pixels:** it keeps glyph density at 1 for High and Ultra, so the world is drawn
  with fewer, larger cells than the player's preset asks for.
- **What:** one edit to the Quality preset's change handler: a preset never *raises* Glyph density;
  when its density is above the current one, the density select is left alone. Everything else the
  preset sets (lights, shadows, water detail, effect frame rate) still applies, a preset that keeps
  or lowers density does what the game does, and a Fine or Finest density picked by hand is never
  changed. Nothing is stored by the patch. Off key `presetDensity`.
- **Why:** the High and Ultra presets (`QUALITY`) also set Glyph density to 1.5 and 2. The engine
  draws every cell on the CPU, and the number of cells grows with density (`Resize` and
  `akSnapCell` in `play.html`). With glyph snap on, which is the default:

  | Screen | Medium (1) | High (1.5) | Ultra (2) |
  | --- | --- | --- | --- |
  | 1080p | 192×108 | 320×180 (2.78×) | 320×180 (2.78×, same as High) |
  | 1440p | 213×120 | 320×180 (2.25×) | 426×240 (4.0×) |
  | 4K | 213×120 | 320×180 (2.25×) | 384×216 (3.25×) |

  Players choosing "High" for nicer lighting and water also triple the engine's per-cell work,
  without knowing it. Low and Medium both use density 1. Everything that runs once per sample or
  per cell scales with the grid: clearing the sample buffer, terrain rasterising, water fitting,
  the light map, the sample upload and the mesh readback copy (0.40 / 0.85 / 1.08 ms a frame in
  Node at density 1 / 1.5 / 2). Native render time at Medium on an RTX 3070 PC is 1.3–4.6 ms, so
  High/Ultra likely cost 2–3× that. Weak CPUs feel this most.
- **Evidence:** presets and grid sizes verified in live code; CPU scaling an estimate; readback loop
  measured (Node).

### Half resolution where it pays off (`browserlands/render-resolution.js`, `game-menu.js`) (auto-half-resolution)

- **Draws fewer pixels:** it chooses Half resolution for players who never picked one, so the world
  is drawn with about a quarter to a third of the pixels.
- **What:** in `render-resolution.js` `ratio()`: while no `browserlands.canvasScale` key exists, the
  game's own Half step is used when the buffer is taller than 1600 px or the game's own WebGL
  context (`ak_ctx`, no second context) reports an integrated GPU (`UNMASKED_RENDERER_WEBGL`: Intel
  HD/UHD/Iris, Radeon(TM) Graphics, Radeon Vega Graphics, Adreno; Intel Arc A/B, Radeon
  RX/Pro/R9/VII and NVIDIA are ruled out; an unknown name counts as not integrated). Where the cell
  is already 6 px (the smallest font), the game's own check keeps Full, because Half does nothing
  there. The key is never written, the rule is worked out again each load and resize, and the
  `scale` value the game's /fpsreport reads stays the stored one. In `game-menu.js` the Resolution
  box shows Half while it applies, so picking Full stores the player's choice in one step. A
  player's own choice always wins. Off key `autoHalf`.
- **Why:** the world is drawn into a scene texture at full drawing-buffer size, then composited at
  full size again. On 4K/high-DPI screens and integrated GPUs, that fill rate is the limit. The game
  has the setting (Resolution: Half), but it is off by default; a comment in the game's code gives
  40 fps at Full and 55–72 fps at Half in Firefox at 4K. Half means about 64–75% fewer pixels in
  both full-screen passes. It doesn't change the cell grid, so it saves GPU time only.
- **Evidence:** verified in live code; the gain is the figure from the game's own comment.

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
  restart. In a 20 s memory trace: 23 scavenges with it on, 158 and 2 full collections with it off.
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
- **Google sign-in (`browserlands/account-entry.js`, "google-signin"; part of the app and always
  on: `APP_PATCHES` in `src/game-patches.js`):** Google refuses to sign in inside an embedded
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

## Found but not changed (suggestions for the game itself)

What would help most if done in the game itself, roughly in order of time saved for the effort
(most of these are worked around by the patches above, but a fix in the game helps every player):

1. **`ground-wear.js` `sync()`** copies and compares the region's whole worn-ground map every frame
   while any trail cell fades (about 3 ms a frame while walking; 38 % of the main thread with the
   menu open). Skipping it when `appliedKey` and `version` are unchanged gives the same result.
   See [Worn ground while a trail fades](#worn-ground-while-a-trail-fades-browserlandsground-wearjs-ground-wear-diff-ground-wear).
2. **Crossing into a region** pushes every structure into the engine at `travel_result`, then the
   map load clears them and the map-ready reapply pushes them all again (about 250 ms of the freeze
   in a large town). See [Crossing into a region](#crossing-into-a-region-the-first-structure-push-game_web_appjs-travel-push-region-crossing).
3. **The Dollhouse mask** looks every room piece up in the hidden list with `includes` (about 6,700
   ids under a large roof), works out `openEdges` from scratch every frame, and redraws the mask even
   when nothing moved. See [Interior view](#interior-view-browserlandsinteriorsjs-update-every-50-ms-the-dollhouse-mask-every-frame-interior-view).
4. **`_AK_GroundWearApply`** costs about 12 ms per call whatever its size, and a whole region on
   arrival takes 184 ms in one call; a cheaper apply in the engine would shorten every crossing.
5. **`syncIdentityToWS()`** reads, parses, merges and writes the discovered-regions list in
   localStorage on every position update, i.e. every frame (about 0.4 ms a frame).
6. **HUD bridge setters** (`Module.hudOverlay`) rewrite the DOM every frame with unchanged values;
   90-94 % of the calls change nothing.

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
- **Building pieces in view cost per-frame engine work.** Looking at a group of buildings beside a
  lake takes 120 fps down to 15-25 fps, mostly in the engine's "post" phase, the lake render (see
  `lake-mesh-memo`). In a CPU profile there, about 16 % of the engine's render function was the
  `gl.readPixels` stall and about 21 % one recursive engine function (`wasm-function[284]`, a tree
  walk).
- **The forge gates its buttons on a tick up to 100 ms old** (see "forge-clock" above); gating on a
  fresh `mt()`, as `ht()` already does, would make the two patches above unnecessary.

### Changes that need the game's own source

These need the engine (C++ built to `index.wasm`) or design choices in the game itself. They come
from reading the public client served on 9 Dec 2026, its decompiled engine, and the open-source
Asciicker engine it is based on; two separate reviews cross-checked each item. Nothing here was
measured inside the game: "Node" figures are offline timings of the same algorithms, and are upper
bounds for the WebAssembly build.

**Bigger ones:**

1. **Water noise at sea.** Water cells get their shimmer from Perlin noise, computed on the CPU for
   every water cell, every frame, inlined in the cell-resolve code (`$f198` in the decompiled
   build). The octave count comes from the Water setting: 1 on Low, 2 on Medium, 4 on High/Ultra
   (`AK_SetWaterDetail`). Water cells stay on the CPU even with the GPU glyph pass.
   - **Fix, cheapest first:** evaluate the noise once per 2×2 cells, or at a lower rate, and
     interpolate; cache a tiling noise texture and scroll it; or compute the shimmer in the glyph
     shader, from the cell's world position and time.
   - **Why:** 57 / 110 / 255 ns per call at 1 / 2 / 4 octaves (Node). With a screen full of water at
     High/Ultra cell counts, that is up to about 6 ms a frame at 2 octaves and 15–21 ms at 4
     (WebAssembly is perhaps 2–3× faster). Sailing, coasts and lakes are exactly where players see
     drops. Medium effort; the shader option is the most work and gives the most gain.
2. **The reflection pass repeats the GPU round trip near water.** Near water the reflection pass goes
   through the GPU mesh pass a second time (`browserlands/gpu-renderer.js` `pass()`, the `refl`
   branches): a second upload of the whole sample buffer, a second blocking `readPixels`, and a
   second per-sample copy back into engine memory, every frame. (The engine already skips the pass
   when no water is on screen.)
   - **Fix:** draw reflected meshes in the same GPU pass as the main view, as a second viewport into
     the same render target, with one readback; or reuse the main pass's samples mirrored, at lower
     detail.
   - **Why:** it halves the mesh-pass cost near water on discrete GPUs: one stall instead of two, and
     one 0.4–1.1 ms copy instead of two. Medium effort.

**Smaller ones:**

3. **Upload the sample buffer once, not twice.** Each frame the mesh pass uploads the whole sample
   buffer to its own hidden WebGL2 context, and the GPU glyph pass (`browserlands/gpu-glyphs.js`
   `uploadSamples`) uploads a sample buffer again, to the main context. Running the mesh pass in the
   main WebGL context lets both passes share one texture, and allows an async readback later. One
   fewer large upload per frame, growing with Glyph density. Medium effort.
4. **A change flag for character draws.** The engine gives `character-renderer.js` the full art and
   mask of every visible character every frame, so the renderer cannot tell whether anything
   changed. A version counter per character draw record (bumped when the sprite, frame or tint
   changes), and the mask as one byte per pixel, would let it skip both uploads cheaply; a
   client-side patch can only compare the bytes (as `character-uploads` does). Small.
5. **Sun-shadow time budget on High/Ultra.** `AK_UpdateSunShadows` gets a per-frame budget of 0.8 /
   1.2 / 1.6 / 2 ms by preset (`scene-effects.js`). If shadows converge, spending the budget only
   while the sun or the camera moves, or spreading the work over more frames, could save 1–2 ms a
   frame on High/Ultra. Unconfirmed: the engine side wasn't read; measure first. Small.
6. **Push environment settings only when they change.** Every 100 ms `scene-effects.js` re-sends
   every environment setting to the engine (water reflections, water detail, fog and others). It
   costs little, but it overwrites any outside change within 100 ms, so a patch that adjusts a
   setting has to change that code instead of calling the engine. Remembering the last value sent
   and calling the engine only on a change means fewer engine calls and an easier time for future
   automatic quality features. Small.
7. **A SIMD build for the hottest loops.** The live build has no WebAssembly SIMD (0 `v128`
   instructions). The flag alone does little for this branchy code, but hand-written
   `wasm_simd128.h` loops for the 2–3 per-sample loops (the sample-buffer clear, water, the light
   map) need `-msimd128`. Every current browser supports it, Safari since 16.4. These loops scale
   with cell count, which is 2–4× higher on High/Ultra. Medium to large; the flag itself is one
   line.

**Checked, not needed** (worth fixing in the upstream Asciicker code, but the live build already
handles them): rasterizer edge functions (the live rasterizers, `$f439` terrain and `$f463` meshes,
already step them by addition per pixel); integer divides in the cell resolve (746 of 995 are by
constants, all 63 by 255 or 400, which browsers turn into multiply-shift); 8-corner culling in
double (branch-free and cheap); float/double conversions (about 1,200 in the wasm, no measurable
cost on this path); `qsort` for sprites and the initial memory size (negligible per frame);
skipping reflections when no water is on screen (already done by the engine).

## Playing in a browser instead

The game's own settings that help most, none of which gives an advantage or changes what the server
sees:

1. **Options [O] > Gameplay > Interior view: Roof only** (or **Circle**). Dollhouse and Sight lines
   black out everything outside the room, which is expensive in big buildings: under a large market
   roof on a test PC, about 13 fps in Dollhouse and 105-115 fps in Roof only.
2. **Video > Quality: Preset Medium, Glyph density Standard.** Fine and Finest draw the world with
   more, smaller characters; that is a large part of why High (Fine) and Ultra (Finest) are slower.
3. **Preset options:** Effect frame rate **20 fps**, Water reflections **Off**, Fire lights **2** or
   **4**; on slow PCs Object shadows off. On a slow laptop, Preset **Low** sets these at once.
4. **Moving sun off**, Rain and snow **Low** if storms drop the frame rate; leave GPU renderer, GPU
   lighting and GPU terrain on.
5. **The browser:** a current Chromium browser with hardware acceleration on; on laptops, plugged in
   and set to **High performance** under Windows Settings > Display > Graphics; heavy tabs closed;
   extensions that rewrite pages off on the game's site; full screen (F11) can run smoother.
