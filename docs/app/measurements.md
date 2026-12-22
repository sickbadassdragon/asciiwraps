# Measurements

The numbers behind [the game changes](game-changes.md). Far terrain's and the camera's are in their
own pages ([far terrain](../../builtin-mods/far-terrain/README.md#evidence),
[camera](../../builtin-mods/screenshot-camera/CAMERA.md#evidence)).

All from one PC: RTX 3070, 120 Hz screen with V-Sync. A different PC will give different numbers.
"Offline" means the game's own functions run outside the game (Node or an Electron harness) with
stand-ins for the engine; ratios carry over better than times.

## Each optimization in the world

Measured 10 Dec 2026 (rows marked 11 Dec: the day after) in the **stable app** (branch `main`), whose
`patches.json` files for these optimizations are the same as this app's. They were not measured again
here. One region with about 7,370 structures and no other players, preset medium, GPU renderer on,
2134x1131 canvas. Each patch was switched off and on in the running game, three alternating rounds of
6 s each way, with every other patch on. Client build not recorded.

Differences under about 15 ms of main-thread time per second, or 4 fps, are noise.

| Optimization | What was measured | Off | On |
| --- | --- | --- | --- |
| `ground-wear` | Walking, fps | 52.7 | 71.8 |
| `region-crossing` | Crossing into a town of 7,367 structures: longest frame, ms | 697 | 414 |
| | The same: total frozen time, ms | 773 | 534 |
| `hud-updates` | Standing, main thread ms/s | 724 | 665 |
| `interior-view` | Standing, ms/s | 708 | 670 |
| `interior-geometry` (11 Dec) | Walking in a hall, fps | about 61 | about 68 |
| `room-early`, outdoors | One room update, ms (offline on the town's real structures) | 1.48 | 0.20 |
| `room-early`, indoors (11 Dec) | Walking in a hall, fps | about 56 | about 61 |
| `structure-kinds` | One room update, ms (same data) | 1.80 | 1.51 |
| `sign-paths` | Sign drawing while walking past 3 or 4 signs, ms/s in CPU profiles | 136 | 25 |
| `torch-list` | Torch flames, 10 to 17 lit torches near, ms/s | 11.9 | 6.5 |
| `lake-mesh-memo` | Standing, ms/s | 652 | 622 |
| `forge-screen` | Working a piece, fps | 110.6 | 112.7 |
| `key-handlers` | A key held down, ms/s | 598 | 585 |
| `pose-calls` | Standing, ms/s | 606 | 591 |

No clear difference: `combat-calls` (3 creatures in view), `effect-overlay`, `game-menu`,
`gc-savings`, `mesh-cache`, `paint-containment`, `region-edge-guide`, `world-effects` (the spot may not
have had what they act on). Not measured: `instant-panels`, `auto-half-resolution`, `preset-density`.

There is no current figure for all of them together: the totals taken so far included optimizations
the game has since taken in.

## Lakes

Measured in the world, 9 Dec 2026, client served that day, Ultra, 4K, standing still facing a lake
with buildings.

| | Frame rate | Frame time | Lake stage |
| --- | --- | --- | --- |
| `lake-mesh-memo` off | 39.7 fps | 25.2 ms | 15.2 ms |
| On (2 reuses a frame) | 45.8 fps | 21.8 ms | 12.0 ms |
| Water reflections off, for comparison | 52.3 fps | | |

With the mod's verify mode on, 688 reused passes were compared with real ones: no differences. Per
frame the lake view cost about 9-10 ms of terrain walk, 8 ms of two mesh passes and 7.7 ms of cell
fitting.

## Crossing, walking and the menu

Measured in the world, 8 Dec 2026 (client build not recorded), medium preset, GPU light, Dollhouse,
crossing into a town of 5,970 structures. One session each.

| As the game served it | |
| --- | --- |
| One crossing's freeze | 1,084 ms: `travel_result` 337 (structures 233, nodes 16), native load about 100, map ready 629 (reapply 285, worn ground 184, minimap 142) |
| Menu open, main thread busy | 11.7 s of 15 s, of which `ground-wear.js` `sync()` 5.7 s (5.2 s busy with `ground-wear`) |

**Worn-ground slices cost more in all.** `_AK_GroundWearApply` has a fixed cost of about 12 ms a call,
whatever its size. 25 slices of 50,123 cells took 484 ms against 184 ms for one call. The longest
frame from it fell from 184 ms to 34 ms, with about 25 frames near 20-35 ms after arrival.

Offline, the game's code against the patched code:

| Part | Case | Game | Patched |
| --- | --- | --- | --- |
| `ground-wear-diff` | `sync()` a frame while walking, 40,000 worn cells | 9.53 ms | 0.042 ms |
| `ground-wear-diff` | the same while a trail fades out | 8.61 ms | 0.017 ms |
| `travel-push` | the `travel_result` task, 6,000 structures and 1,500 nodes, engine stubbed | 91.8 ms | 6.3 ms |

## Interior view

In the world, 8 Dec 2026, standing still by a roofed market, 30 s blocks:

| Where | `interior-view` on | Off |
| --- | --- | --- |
| Under the roof, Roof only (836 pieces hidden) | 115.0-115.7 fps | 105.3-112.4 fps |

Under the same roof in Dollhouse (6,692 pieces hidden) the game ran at 13 fps, about 54 ms a frame in
the mask. The mask fix has not been measured in the world there. Offline, in a
hall about a quarter as heavy (280 tiles, 6,780 ids hidden), a mask paint went from 14.2 ms to
1.8-2.3 ms, and every frame of 1,640 matched pixel for pixel.

Offline, median ms per `update()` (every 50 ms), a 6,024-piece town:

| Case | Game | Patched |
| --- | --- | --- |
| Standing inside, Dollhouse | 2.21 | 0.50 |
| Standing inside, Roof only, Sight lines or Circle | 5.65-6.47 | 0.46-0.52 |
| Walking inside, Dollhouse | 2.41 | 0.57 |
| 100 s of flicker at a doorway | 199 view flips, 600,700 hide calls | 0 flips, 900 calls |

## Forge portrait

Offline, 8 Dec 2026, the game's forge component in a harness with a simulated server: style work while
working fell from 50.6 to 34.7 ms a second, script rose 17 ms a second. 171 portrait states were
identical to the browser's own result, node for node and pixel for pixel. Not yet measured in the
world.

## Smaller items

- **Larger JS memory nursery** (in the world, 8 Dec 2026), 20 s: 23 scavenges (17.6 ms) with it on,
  158 (59.1 ms) and 2 full collections with it off. The game's "other" time was 6.19-6.34 ms a frame
  on, 6.65-6.74 off.
- **Themes** (8 Dec 2026): a full theme with sounds and music costs no measurable frame time; renderer
  CPU 5.9-6.1 % against 4.4 % for Original.
- **HUD setters:** 90-94 % of calls change nothing.
- **World effects** (offline): five fires, 16 torches, a wheel and a still made 134 depth tests a
  frame, 26 with the mod. 120 walls of runes took 29.4 ms a frame blurred, 14.4 ms without.
- **Mesh rebuild** (offline): 0.02 / 0.08 / 0.5 ms for a 50 / 300 / 2,000-face mesh.
- **Mesh instance copy** (offline): 0.10 to 0.06 ms for 2,000 draws.
