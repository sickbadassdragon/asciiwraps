# Asciilands Desktop: patches

Asciilands Desktop is a Windows wrapper for [Asciilands](https://asciilands.io/play/). It loads the
game from `https://asciilands.io/play/` and applies the patches below, all always on except
`readback-async`, which needs a start-up flag. Measurements
are logged in [MEASUREMENTS.md](MEASUREMENTS.md). The full reasoning for each patch is in its
`optimizations/<id>/patches.src.js` and `manifest.json`.

## Ground rules

- **Nothing sent changes.** No message to the game's server is made up, altered or automated, no
  game state is changed, and the app writes none of the game's settings or storage.
- **Small text edits.** A patch edits the game's script as it loads, finding its target by exact
  text. If the target is not there exactly once (the game changed), the whole patch is skipped with
  one console note and the game's code runs as served.
- **Off switch for comparing.** Each patch checks `window.__asciilandsPerfOff.<key>` (or `.all`) at
  run time. Nothing in the app sets it; set by hand, the game's own code runs at once.
- **No fewer pixels.** An optimization never lowers resolution, glyph density or detail. The two
  entries that do draw fewer pixels are listed apart and say so.

## Optimizations

Patch ids (the names the console notes as applied) are in quotes.

| Optimization | Game file | What it does |
|---|---|---|
| `hud-updates` | `index.js`, `ui-game.js` | HUD setters called every frame are skipped when they would write what is already on the page; floating labels and harvest popups write only what differs; "hud-tidy" skips the label measuring when no label changed. |
| `interior-view` | `interiors.js` | Five patches against flicker and repeated work in interiors and Dollhouse. See below. |
| `interior-geometry` | `interiors.js` | The corners the indoor mask is painted from are worked out once and kept while the room and the hidden pieces are the same, instead of on every frame the view moves. See below. |
| `sign-paths` | `signs.js` | The test for walls between the character and a sign looks at the structures around that line (the game's own grid) instead of every structure in the region. |
| `torch-list` | `world-effects.js` | The torches whose flames may be drawn are found again only when the character reaches other grid cells or a structure changes; lit and hidden are still tested every frame. |
| `room-early` | `interiors.js` | Outdoors, "no room" and "nothing to hide" are answered from the few structures next to the character (the game's own grid and tests) instead of several passes over the region on every half-step. Indoors, the room found for the floor tile the character stands on is kept between steps (the room cache, see below). Skipped as a whole if the game changes a line it copies. |
| `structure-kinds` | `interiors.js` | "kind-by-type": a structure's kind is looked up by its type text instead of once per structure, which makes every pass of the room code over a town cheaper. |
| `game-menu` | `game_web_app.js`, `game-menu.js` | "menu-close": closers of windows that are not open are skipped. "menu-focus": focus goes back in the next frame. "menu-refresh": the cursor hint is written only when the pointer lock changes. |
| `region-edge-guide` | `zone-boundary.js` | "zone-rect": the game's cached canvas rect instead of a layout query every frame. |
| `world-effects` | `world-effects.js` | "effects-emitters": one depth test per fire instead of 25-30, so a fire is hidden or shown as a whole (as torches already are). "rune-glow": the glow is drawn with three faint strokes instead of a canvas blur. |
| `ground-wear` | `ground-wear.js` | "ground-wear-diff": the region's worn cells are not copied and compared every frame while a trail fades. "ground-wear-slices": on arrival they go to the engine in slices of 2,048. See below. |
| `region-crossing` | `game_web_app.js` | "travel-push": structures are not pushed into the engine twice on a crossing. "minimap-defer": the minimap rebuild runs one frame later. See below. |
| `forge-screen` | `react-shell.js` | "forge-portrait": the piece's SVG (about 900 nodes) is updated in place instead of parsed again on every heat change. Same markup. |
| `paint-containment` | injected CSS | CSS containment on the full-screen label layers, only while each is checked to fill the window exactly. |
| `instant-panels` | `game_web_app.js` | A chest, station or stall window appears at once with a loading line until the server answers. It only shows something: clicks on it are dropped. |
| `effect-overlay` | `scene-effects.js`, `sky-treasures.js`, `combat.js` | "overlay-skip": an empty effect overlay is not cleared and uploaded again. "sky-treasures-range" and "target-lock-stamp": these two layers repaint only when their picture changes. |
| `readback-copy` | `gpu-renderer.js` | The mesh readback copy makes its checks once a row instead of once a sample. Same writes, same order. |
| `readback-async` | `gpu-renderer.js` | Off unless the app is started with `--async-readback`. The mesh pass is read back without stopping the main thread; the engine gets the pass before. See below. |
| `mesh-cache` | `gpu-renderer.js` | Meshes are dropped after 60 s unused instead of 600 passes (5 s at 120 Hz). Costs some graphics memory. |
| `pose-calls` | `game_web_app.js` | "pose-receive": direct engine calls for other players' poses. "pose-send-key": the own pose is not turned into JSON again when unchanged. No send is skipped or changed. |
| `combat-calls` | `combat.js` | "creature-calls": direct engine call per creature. "body-colliders": the collider list is rebuilt only when something moved. |
| `gc-savings` | `render-telemetry.js`, `gpu-renderer.js` | "telemetry-ring": one reused buffer for telemetry frames. "mesh-instance-copy": no temporary view per mesh draw. |
| `key-handlers` | `game-menu.js` | Key and wheel handlers ask the game state for the one field they use, and find an open trade dialog by id and class instead of searching the whole page on every key event. |
| `lake-mesh-memo` | `gpu-renderer.js` | Lake reflection mesh passes are reused while camera and buildings are still. See below. |

### Retired: now in the game

The game took these in as of client build `4b156bd0c5b3` (13 Dec 2026), so they were removed from
the app. Their measurements stay in [MEASUREMENTS.md](MEASUREMENTS.md), marked retired.

- **`structure-updates`** ("structure-compare"): the game compares structures with its own
  `sameAsJson` instead of two `JSON.stringify` calls.
- **`lazy-state`**: the game's `publishBrowserlandsState` makes the state copy only when it is read.
- **`character-uploads`**: `character-renderer.js` uploads character art and mask only when their
  bytes changed.

### Details

- **`interior-view`.** "interior-view": entering or leaving a room takes effect after 4 agreeing
  updates over 150 ms, because each change reallocates the render target and under a roofed market
  it flipped up to 20 times a second. "interior-cache": the hidden-piece work is reused while
  position, facing and room are unchanged (at most 1 s). "interior-hide": ids go to the engine in
  ascending order, directly. "interior-mask": the mask's ImageData is reused. "interior-shapes":
  the Dollhouse mask uses a `Set` for hidden ids, works out open edges once per room, and reuses
  the room picture and finished mask while nothing moved. Offline, under a large market roof, a
  mask paint went from 14.2 ms to about 2 ms; 1,640 frames compared pixel for pixel were identical.
- **`interior-geometry`.** To paint the mask the game went through the room on
  every frame the view moves: the corners of every floor tile, step face, open edge and wall, worked
  out in the world and then asked from the engine one by one. The patch runs the game's own code
  once to write the corners down and keeps the list while the room, its pieces and the hidden ids
  are the same (compared every frame). On the other frames each different corner is asked from the
  engine once, with the same numbers, and the shapes are drawn in the game's order. Doors and posts
  still go through the game's own line every frame. Walking in a hall, 61 to 68 fps; at 429 paints
  the shapes were the same as the game's own code gave. Comparison switch: `interiorGeometry`.
- **`region-crossing`, "travel-push".** The crossing's state pushed every structure and resource
  node into the engine, then the map load cleared them and pushed them all again. When a map load
  will follow, the first push is held back and dropped at the map-ready reapply. If the crossing
  fails or 10 s pass, the held pieces are put in from the current state. Visible difference: under
  the crossing fade, the old map shows no structures instead of the new region's pieces in the
  wrong place. It was about 250 ms of a 1.09 s crossing freeze.
- **`ground-wear`, "ground-wear-slices".** Visible difference: worn paths appear over the first
  frames after arrival. It trades one 184 ms call for about 25 short ones and more work in all
  (the engine costs about 12 ms per call); the goal is a shorter longest frame.
- **`lake-mesh-memo`.** With a lake in view the engine renders the world a second time for the
  reflection, which took 120 fps down to 15-25 fps beside buildings. While nothing changes, the
  kept result is written back and the upload, draws and blocking readback are skipped. Passes with
  GPU terrain are never reused. In the world, 688 reused passes were compared with real ones: no
  differences. The larger part of the lake cost is in the engine and is not touched.
- **`room-early`, the room cache.** Indoors the game found the room again on every half-step:
  among the structures within 150 units and, in a room that reaches the edge of that window, once
  more among every structure in the region. The result depends on the character only through the
  floor tile and stairs it stands on, which of the heights compared with its own lie below it, and
  one last test of its exact position against the walls. The patch keeps the result under those
  and asks only the last test again. An entry is used while the game's structure list is the same
  one, no boat has moved, and for at most a second; the answer for the 150-unit window only while
  the next window holds exactly the same structures. The game's two-step search is unchanged.
  Walking in a hall, 56 to 61 fps; the same rooms at 445 positions in the world and 4,303 offline.
  Comparison switch: `roomMemo`.
- **`readback-async`.** Loaded only when the app is started with `--async-readback`
  (`"Asciilands Desktop.exe" --async-readback`, or `npm start -- --async-readback`). After drawing
  the mesh pass the game calls `gl.readPixels`, which stops the main thread until the graphics
  card has finished (27% of the main thread while walking through a town, see
  [DeveloperNote.md](DeveloperNote.md)). The patch reads into a pixel buffer object, which does not
  wait, and gives the engine the result of the pass before, fetched at the start of the next pass.
  The first pass and a pass at a new frame size use the game's own blocking read. When the view
  stops, the patch turns the camera by 0.002 degrees once (alternating direction), so the engine
  draws once more, and the next pass uses the game's own blocking read: the picture left standing
  is the game's own. (Until 2026-12-11 that pass took the earlier result; after letting go of the
  telescope the picture then stayed the telescope's until the player moved.) The first pass after a
  frame without one, and every pass while the telescope or photo view is up, also use the game's
  blocking read. Measured on the game's test
  server: about 1.5 to 1.9 ms less per frame with the camera turning. Not tried against mouse look
  or held turn keys; with it on, `lake-mesh-memo` rarely has a result to reuse.

  **Warning:** with this patch on, the rendered picture of the world (terrain and buildings) is
  always one frame behind. The higher frame rate could make up for that, since each frame is then
  shorter, but this has not been confirmed: it should be tested on a low-end device before it is
  turned on by default.

## Settings that draw fewer pixels

These change how much is drawn, so they are not optimizations under the pixel rule. They are also
always on.

- **`preset-density`** (`scene-effects.js`): a Quality preset never raises Glyph density. The High
  and Ultra presets also set density 1.5 and 2, which draws 2.25 to 4 times as many cells on the
  CPU. Everything else the preset sets still applies, and a density picked by hand is never changed.
- **`auto-half-resolution`** (`render-resolution.js`, `game-menu.js`): the game's own Half
  resolution is used when the player never picked one and the buffer is taller than 1600 px or the
  GPU is integrated. The Resolution box shows Half while it applies, and the player's own choice
  always wins. Nothing is stored.

## App and Chromium settings

- **Window:** dedicated GPU, GPU blocklist ignored, no background throttling.
- **Frame rate limit (Performance menu):** follows the screen by default. The numbers offered are
  the screen's refresh rate divided by 1 to 4, never below 20 (the game's loop also sends the
  player's position). Unlimited turns V-Sync off and needs a restart.
- **Larger JS memory nursery (Performance menu):** V8 `--max-semi-space-size=64`, so fewer garbage
  collection pauses. Decided once on the first start: on with at least 8 GB of memory.
- **Render at 100% display scale (Performance menu):** off by default. It draws fewer pixels, so it
  is the player's choice only.
- **Shortcut:** Ctrl+Shift+M opens the app menu at the mouse, also in the world.
- **Links:** the game's other pages (the terms) open in an app window; everything else opens in the
  normal browser. Discord's own pages may load in the game window (linking a Discord account
  goes there and back). Permission requests are allowed for the game's own pages only.

## Signing in

Signing in with Google or Discord happens in the player's normal browser, never in an app window
(Google refuses to sign in inside one). It uses the game's own sign-in with a code: the game shows
a 6-digit code, its own page `signin.html` asks for that code and signs in, and the game window
collects the session by itself. The code lasts 180 seconds and works once.

- **Link rule (`src/main.js`):** `signin.html` (any hash) and `https://asciilands.io/play/`, asked
  for as a new window, go to the normal browser with the address exactly as given.
- **"desktop-signin"** (`account-entry.js`): makes the game take the code path when the user agent
  has `Electron/` or `AsciilandsDesktop/`. The game is specified to make this test itself from
  client 0.5.13; the client served on 2026-12-10 did not yet. Once it does, this patch can go.
- **"google-signin"** (`account-entry.js`): the dialog, built on the game's own. It shows the
  steps, the code in large type with **Copy code**, **Open sign-in page**, **Back to other sign-in
  options** and **Play as guest**. The sign-in page never opens by itself: only the button opens
  it, and the button is locked for the first 3 seconds with a countdown. After 180 seconds the
  dialog says the code has expired.
- **Staying signed in:** the login is a cookie in the app's profile
  (`%APPDATA%\Asciilands Desktop`), written out when the window closes.
- **Checked live (2026-12-10, clean profiles):** Google and Discord each signed in, and the app was
  still signed in after closing and reopening.

## Suggestions for the game itself

Fixes in the game would help every player. Most are worked around above.

1. `ground-wear.js` `sync()` copies and compares the whole worn-ground map every frame while a
   trail fades; skipping it when `appliedKey` and `version` are unchanged gives the same result.
2. A region crossing pushes every structure, clears them on map load, and pushes them all again.
3. The Dollhouse mask scans the hidden list with `includes`, recomputes open edges every frame and
   redraws when nothing moved.
4. `_AK_GroundWearApply` costs about 12 ms per call whatever its size.
5. HUD setters rewrite the DOM every frame; 90-94 % of the calls change nothing.
6. The mesh readback uses a blocking `gl.readPixels` every frame, twice near water. An async
   readback, or drawing reflections in the same pass, would remove the stall. `readback-async`
   above tries the first from outside; in the engine it could be done without the one-frame lag.
7. Small actions (`build_delete`, harvest resync, a denied build) reapply every structure.
8. The High and Ultra presets raise Glyph density without saying so.
9. Water shimmer is Perlin noise on the CPU for every water cell every frame (up to 4 octaves).
10. The native interior hide list stops at 8,192 ids, so very large towns may not hide every piece.
11. The forge drops a fourth queued press, and clears the queue on a refusal, without telling the
    player.

## Not an optimization: `--redirect-reports`

Only when the app is started with `--redirect-reports`, one more patch is applied
(`redirect-reports`, `render-telemetry.js`): the line of the `/fpsreport` chat command that sends the
report to the game's server hands it to the app instead, which saves it as a text file next to the
exe, or copies it to the clipboard if no file can be written. Without the flag the game's own line
runs. See [README.md](README.md).
