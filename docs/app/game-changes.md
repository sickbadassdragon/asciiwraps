# What the app changes on top of the game

Asciilands Desktop (asciiwraps) loads the official client from `https://asciilands.io/play/` in its
own window. This page lists what it changes there, for the game's developer and for curious players.
Everything here is offered freely to the game.

Related pages: [measurements](measurements.md) ·
[suggestions for the game](suggestions-for-the-game.md) · [making mods](../making-mods/manifest.md)

## Ground rules

- **Nothing made up or automated is sent.** Everything sent to the game's server is something the
  player did, in the game's own format, through the game's own code. The server still decides. The
  one field changed on purpose is the user agent in the [`/fpsreport` report](#the-fpsreport-user-agent).
- **No game state is changed.** The only game settings the app writes are the player's own video
  settings, and only when they press Apply in [Recommended settings](#recommended-settings).
- **Edits are skipped when the text isn't found.** A change to the game's code is a small text edit
  made as the script loads. Each target must occur exactly once. If it does not (the game changed),
  the whole patch is left out, the console notes it, and the game's code runs as served.
- **Off switches.** Each optimization is a mod that can be switched off in Configure
  (**Performance > Game optimizations...**). Its code also checks `window.__asciilandsPerfOff.<key>`
  (or `.all`), so switching it off runs the game's own code at once. The patch itself is gone after a
  reload. Exceptions: the GPU and background-throttling switches, the built-in sign-in dialog and the
  `/fpsreport` line are always on.
- **No fewer pixels.** An optimization never lowers resolution, glyph density or detail. The things
  that do draw less are [listed apart](#settings-that-draw-fewer-pixels) and say so.

## Optimizations

Bundled mods, on by default. Configure lists them by number. Patch ids, in quotes, are the names the
console notes. Script names without a folder are in `browserlands/`, except `game_web_app.js` and
`index.js`. "In the stable app" means the same patch measured on 10 or 11 Dec 2026 in the app built
from branch `main`; see [measurements](measurements.md#each-optimization-in-the-world).

### #1 `interior-view`: Interior view and Dollhouse

- **Game:** under a roofed market the room was found and lost on alternate updates, and each change
  reallocated the render target, up to 20 times a second. The hidden pieces and the Dollhouse mask
  were worked out again while nothing moved.
- **Mod:** a change between indoors and outdoors needs 4 agreeing updates over 150 ms
  ("interior-view"). Hidden pieces are reused while room, position and facing are unchanged, for at
  most 1 s ("interior-cache"). Ids go to the engine in ascending order ("interior-hide"). The mask
  reuses its buffer, keeps hidden ids in a `Set`, works out open edges once per room and redraws only
  when its shapes change ("interior-mask", "interior-shapes").
- **Evidence:** offline, a mask paint under a large roof went from 14.2 ms to about 2 ms, with
  identical pixels.
- **Off key:** `interior`.

### #2 `lake-mesh-memo`: Lakes

- **Game:** with a lake in view the engine draws the world a second time for the reflection, with two
  more GPU mesh passes and blocking readbacks a frame, also while nothing moves.
- **Mod:** a mesh pass whose inputs are byte for byte the last ones gets the kept result. Passes with
  GPU terrain are never reused. The larger part of the lake cost is in the engine and is untouched.
  With the game's Async readback on, there is rarely a result to reuse.
- **Evidence:** measured in the world: 39.7 to 45.8 fps standing still by a lake with buildings.
- **Off key:** `lakeMeshMemo`.

### #3 `effect-overlay`: Effect overlay

- **Game:** fires, sky treasures and the target lock made the full-screen effect overlay clear, draw
  and upload every frame, even with nothing to show.
- **Mod:** an empty overlay is not cleared or uploaded again ("overlay-skip"). Sky treasures are
  active only in range ("sky-treasures-range"). The target lock repaints only when its marks move
  ("target-lock-stamp").
- **Evidence:** read in the game's code. No clear difference on the PC measured.
- **Off key:** `effectOverlay`.

### #4 `ground-wear`: Worn ground

- **Game:** `ground-wear.js` `sync()` copied and compared the region's whole worn-ground map every
  frame while a trail faded. On arrival the whole region went to the engine in one call.
- **Mod:** the comparison is skipped unless the region's cells or the map changed
  ("ground-wear-diff"). Large batches go in slices of 2,048 over the next frames, in the same order
  ("ground-wear-slices"). Worn paths so appear a moment after arrival. It is more work in all, for a
  shorter longest frame.
- **Evidence:** measured in the world.
- **Off keys:** `groundWearDiff`, `groundWearSlices`.

### #5 `region-crossing`: Crossing into a region

- **Game:** a crossing put every structure and node into the engine, then the map load cleared them
  and put them all in again. The minimap's building marks were built in the same arrival frame.
- **Mod:** when a map load will follow, the first push is held and dropped at the map-ready reapply
  ("travel-push"). If the crossing fails or 10 s pass, the held pieces go in from the current state.
  The minimap rebuild runs one frame later ("minimap-defer").
- **Visible:** under the crossing fade the old map shows no structures, instead of the new region's
  pieces in the wrong places.
- **Evidence:** measured in the world; the engine calls were compared with the game's offline.
- **Off keys:** `travelPush`, `minimapDefer`.

### #6 `game-menu`: Game menu

- **Game:** closing the menu ran every window closer and moved focus at once, forcing a layout. The
  cursor hint was written again every 150 ms.
- **Mod:** closers of closed windows are skipped ("menu-close"), focus goes back in the next frame
  ("menu-focus"), and the hint is written when the pointer lock changes ("menu-refresh").
- **Evidence:** a player's report of 89 ms per close. No clear difference on the PC measured.
- **Off keys:** `menuClose`, `timers`.

### #7 `mesh-cache`: Built meshes

- **Game:** a mesh unused for 600 passes was dropped: 5 s at 120 Hz, half that near water. Turning
  around in a town rebuilt many at once.
- **Mod:** meshes are dropped after 60 s unused. It uses a little more graphics memory.
- **Evidence:** read in the game's code; rebuild times measured offline.
- **Off key:** `meshCache`.

### #8 `hud-updates`: HUD

- **Game:** the engine calls the `Module.hudOverlay` setters every frame, and they rewrote the same
  text and styles. Floating labels were reset and measured every frame.
- **Mod:** a setter call that would change nothing is skipped, labels write only what differs, and
  "hud-tidy" skips measuring them when none changed (at most 500 ms).
- **Evidence:** 90-94 % of setter calls change nothing; 59 ms less a second standing, in the stable
  app.
- **Off key:** `hud`.

### #10 `forge-screen`: Forge

- **Game:** every heat change parsed the piece's whole SVG again (400 to 1,100 nodes).
- **Mod:** the same markup is applied to the live nodes, changing only what differs
  ("forge-portrait").
- **Evidence:** offline: 31 % less style work while forging, same pixels in 171 states.
- **Off key:** `forgePortrait`.

### #13 `instant-panels`: Chests, stations and stalls

See [Instant panels](#instant-panels).

### #14 `pose-calls`: Player poses

- **Game:** each pose received made `ccall`s that converted arguments every time. Your own pose was
  turned into JSON every frame, only to compare it with the last one sent.
- **Mod:** the engine is called directly ("pose-receive"), and the last JSON text is reused while the
  pose is unchanged ("pose-send-key"). Whether, when and what is sent is unchanged.
- **Evidence:** the saving is small; at the edge of the noise when measured.
- **Off key:** `poseCalls`.

### #15 `combat-calls`: Creatures

- **Game:** a `ccall` per creature per frame, and the body collider list cleared and rebuilt every
  frame.
- **Mod:** direct calls ("creature-calls"), and the list is rebuilt only when something moved, came
  or went ("body-colliders").
- **Evidence:** read in the game's code and engine. No clear difference with 3 creatures in view.
- **Off key:** `combatCalls`.

### #17 `world-effects`: Fires and runes

- **Game:** every glyph of a fire asked for its own depth test (25 to 30 a fire a frame). Each rune
  glow stroke was a canvas blur pass.
- **Mod:** one depth test per fire, so a fire shows or hides as a whole, as torches do
  ("effects-emitters"). The glow is three faint strokes with no blur ("rune-glow").
- **Evidence:** offline only; the spot measured in the world had no fire or rune.
- **Off key:** `effects`.

### #19 `paint-containment`: Label layers

- **Game:** labels, harvest popups and name tags change every frame in full-window layers.
- **Mod:** CSS containment on those layers, only while each is checked to fill the window exactly. No
  game code changes.
- **Evidence:** no clear difference on the PC measured.
- **Off key:** `contain`.

### #20 `region-edge-guide`: Region edge

- **Game:** `zone-boundary.js` asked the canvas for its position every frame.
- **Mod:** it uses the game's own cached copy, `akCanvasRect()` ("zone-rect").
- **Evidence:** no clear difference on the PC measured.
- **Off key:** `zoneRect`.

### #21 `gc-savings`: Garbage

- **Game:** the frame-rate telemetry made new arrays every frame, and each mesh draw made a temporary
  view.
- **Mod:** one reused ring ("telemetry-ring") and a plain copy ("mesh-instance-copy"). The numbers in
  `/fpsreport` are the same.
- **Evidence:** the copy was measured offline; the gain is small.
- **Off key:** `gcSavings`.

### #25 `interior-geometry`: Indoor mask

- **Game:** every frame the view moved, the corners of every floor tile, step, edge and wall were
  worked out and asked from the engine one by one.
- **Mod:** the corners in the world are kept while the room and hidden pieces are the same, and each
  different corner is asked once. Doors and posts go the game's way.
- **Evidence:** about 61 to 68 fps walking in a hall, in the stable app.
- **Off key:** `interiorGeometry`.

### #26 `sign-paths`: Signs

- **Game:** the test for walls between you and a sign went through every structure in the region.
- **Mod:** it takes the structures around that line from the game's own 8-unit grid.
- **Evidence:** sign drawing went from 136 to 25 ms of every second, in the stable app.
- **Off key:** `signPaths`.

### #27 `torch-list`: Torch flames

- **Game:** every frame, everything within 60 units was searched for torches.
- **Mod:** the list is kept until you reach other grid cells or a structure changes. Whether each is
  lit or hidden is still tested every frame.
- **Evidence:** 11.9 to 6.5 ms of every second, in the stable app.
- **Off key:** `torchList`.

### #28 `room-early`: Which room you are in

- **Game:** every half step went through all the region's structures to find the room, or that there
  is none.
- **Mod:** outdoors the answer comes from the pieces next to you. Indoors the room found is kept per
  floor tile, for at most a second.
- **Evidence:** one update outdoors went from 1.48 to 0.20 ms, and walking in a hall from 56 to
  61 fps, in the stable app.
- **Off keys:** `roomEarly`, `roomMemo`.

### #29 `structure-kinds`: Structure kinds

- **Game:** a structure's kind was worked out and kept per structure.
- **Mod:** it is kept per type name ("kind-by-type").
- **Evidence:** one room update went from 1.80 to 1.51 ms, in the stable app.
- **Off key:** `structureKinds`.

### #30 `key-handlers`: Keys and wheel

- **Game:** key and wheel handlers copied the whole game state to read one field, and searched the
  page for an open trade dialog on every key event.
- **Mod:** they ask for the one field ("key-state") and look the dialog up by id and class
  ("key-dialog").
- **Evidence:** about 14 ms less a second with a key held, at the edge of the noise.
- **Off key:** `keyChecks`.

## Instant panels

Using a chest, station or stall waits a server round trip before anything appears. The
`instant-panels` mod adds two hooks after the game's own code in `game_web_app.js`. Its page script
then shows a copy of the game's menu window with a loading line. It only shows something: it sends
nothing, has no contents and drops every click. It goes when the real window opens, when the answer
opens nothing, when the game's menu opens another way, on a region change, or after 3 s. It has no
off key; switching the mod off stops it.

## Settings that draw fewer pixels

These change how much is drawn, so they are not optimizations. The two mods are on by default.
Switch them off in Configure to keep every pixel.

- **#22 `auto-half-resolution`** (off key `autoHalf`): if you never picked a Resolution, the game's
  own Half is used when the drawing buffer is over 1600 px tall or the GPU is integrated. That is
  about a quarter to a third of the pixels. The Resolution box shows Half while this applies, your
  own choice always wins, and nothing is stored. Switching it off takes effect at the next resize.
- **#23 `preset-density`** (off key `presetDensity`): a Quality preset never raises Glyph density.
  The High and Ultra presets also set density 1.5 and 2, which multiplies the cells the engine draws
  on the CPU. Everything else in the preset still applies.

  | Screen | Medium (1) | High (1.5) | Ultra (2) |
  | --- | --- | --- | --- |
  | 1080p | 192×108 | 320×180 (2.78×) | 320×180 (2.78×) |
  | 1440p | 213×120 | 320×180 (2.25×) | 426×240 (4.0×) |
  | 4K | 213×120 | 320×180 (2.25×) | 384×216 (3.25×) |

- **Render at 100% display scale** (Performance menu): off by default, and only ever the player's
  choice.
- **Recommended settings** proposes Standard glyph density, and Half resolution on some PCs.

## Retired optimizations

Retired mods are removed from players' mods folders through the signed removal list
([mod index](mod-index.md)). Their numbers are not reused.

| # | Id | Why |
| --- | --- | --- |
| 9 | `character-uploads` | The game uploads character art only when it changed (client build 4b156bd0c5b3, 13 Dec 2026). |
| 11 | `discovery-sync` | The game added the same skip (8 Dec 2026). |
| 12 | `readback-copy` | The game took the tighter copy loop (client build 98d0a34ba3ac, 17 Dec 2026). |
| 16 | `structure-updates` | The game compares structures itself (13 Dec 2026). |
| 18 | `lazy-state` | The game copies its state only when read (13 Dec 2026). |
| 24 | `lake-render-cache` | It changed one engine build only (13 Dec 2026), so it did nothing on later ones. |

## Other mods that change the game

- **[Far terrain](../../builtin-mods/far-terrain/README.md)** and
  **[Screenshot camera](../../builtin-mods/screenshot-camera/CAMERA.md)** add to what is drawn. They
  are downloaded from Browse mods, not bundled.
- **[Waypoint Notebook](../../builtin-mods/waypoint-notebook/README.md)** and **Alchemy Notebook** (by
  iamgooze) are script mods: they show things and change no game code.

## Script mods

Mods a player installs run in their own isolated world on the game page. They get a small read-only
state feed, their own display and storage, and no game functions, input or game messages. Network
access is only for Verified mods, to the addresses their signed manifest lists, never to the game's
servers (except its public API) or to a local or private address. While one runs, the app cancels the
window's requests to other hosts. The rules are in [making mods](../making-mods/api.md) and
[signing](../making-mods/signing.md).

**The limit:** an isolated world still shares the page with the game. A mod could create synthetic
clicks and keys, or add a script to the page. So unsigned mods are off until the player takes two
separate steps, and mods that act in the game are not signed.

## Sign-in

Google refuses to sign in inside an embedded browser, so Google and Discord sign-in use the game's
own code sign-in: the game shows a 6-digit code, and its `signin.html` page in the normal browser
asks for it. This is built in (`src/game-patches.js`, "google-signin" on `account-entry.js`), not a
mod. The app's dialog shows the steps and the code with a **Copy code** button. **Open sign-in page**
unlocks after 3 seconds, nothing opens before it is pressed, and the dialog says when the code has
expired (180 s). What the game sends is unchanged.

## The /fpsreport user agent

The report sent by typing `/fpsreport` has ` Asciiwraps/<app version>` added to its `ua` field, so
the developer can tell which reports came from this app. `navigator.userAgent`, the rest of the
report, the once-a-minute telemetry and every request are unchanged. It is a
[system mod](mod-internals.md) (`asciiwraps-report`, "fps-report-ua" on `render-telemetry.js`): part
of the app and always on.

## Frame rate limit

**Performance > Frame rate limit** follows the screen by default, with V-Sync on. The numbers offered
are the screen's refresh rate divided by 1 to 4, so each frame stays up for the same number of
refreshes. A limit under 20 is never applied, because the game's loop also sends your position.
`src/page/frame-cap.js` wraps the game's `AsciickerLoop` and lets a frame through when its time has
come. **Unlimited** turns V-Sync off, needs a restart and is not recommended.

## App and Chromium settings

- **Window:** the dedicated GPU is used, the GPU blocklist is ignored, and the game is not throttled
  in the background. Always set.
- **Larger JS memory nursery** (Performance menu): V8 `--max-semi-space-size=64`, for fewer garbage
  collection pauses. Decided once on the first start: on with at least 8 GB of memory. Needs a
  restart.
- **Shortcut:** Ctrl+Shift+M opens the app menu at the mouse, also in the world. The other keys go to
  the game directly.
- **Links:** the game's pages and Discord's stay in the app; others open in the normal browser.
  Permissions (fullscreen, pointer lock, keyboard lock, clipboard write, notifications) are allowed
  for the game's own pages only.
- **Data:** everything the app writes is in `%APPDATA%\Asciilands Desktop`. Uninstall in the launcher
  removes it and the program, and changes nothing in the game. See also
  [running beside the stable app](side-by-side.md) and [updates](updates.md).

## Themes, sounds and the position readout

- **Themes and `custom.css`** add stylesheets, recolour the game's own, or answer an image, font or
  sound from disk. See [themes](../making-mods/themes.md) and
  [sound packs](../making-mods/sound-packs.md). **Mods > Theme > Original** is the unmodified game.
- **Theme music** plays instead of the game's: the game's music files are answered with silence, so
  its music logic runs as usual. No game setting is written.
- **Position readout** (Mods menu) shows your own region and position under the minimap, read only.

## Recommended settings

In the launcher. It proposes the game's own video settings for this PC, shows each next to the
current value with a reason, and writes them only when the player presses **Apply**.

- **Reads:** processor cores, memory, the active GPU and the screen height.
- **Rules:** preset Low with an integrated GPU and 4 cores or fewer or under 8 GB; High only with a
  discrete GPU, 8 cores and 16 GB or more; Medium otherwise. Glyph density Standard. Resolution Half
  over 1600 px tall or on an integrated GPU, unless the glyph cell is already the smallest.
- **Writes** (localStorage on `https://asciilands.io`): `browserlands.quality`, `qualityBase`,
  `qualityCustom`, `graphicsDetail`, `waterReflections`, `terrainSmoothLight` and `canvasScale`, and
  `browserlands.etched` (the Etched world style's copy) when the game has made it.
- **How:** a hidden window loads the game site's `robots.txt` (same storage, no game page). If a
  value does not stick, all are put back. **Undo** restores what Apply found, until the app quits.
