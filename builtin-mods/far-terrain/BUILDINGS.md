# Far-terrain buildings (1.5.0), lights (1.6.0), clearings (1.6.1) and torches (1.7.0)

The players' bases of the other regions, drawn in the telescope with the far
land. The terrain tiles are in TILES.md; this file covers the buildings: where
they come from, how the app fetches and bakes them, the baked format, and how
page.js draws them; the always-lit lights baked with them (Lights); the
clearings the far canopy leaves around them (Clearings); and the torches
predicted to be lit (Torches).

## The feed

`https://wiki.asciilands.io/api/map?realm=<realm>` (public, no sign-in) gives
one JSON object per realm:

    { realm, recordedAt, pieces, zones: [[id, name, biome, q, r, count, at], ...],
      types: [67 type names], s: [zoneIdx, typeIdx, x, y, z, yawDeg, ...] }

x and y are region-local metres (the tile frame: (0, 0) is the region's
centre), z is metres above the base's floor (storeys of 6 m), yaw in degrees.
A piece's position is its centre; its base stands at z. No colours, no
absolute heights. `&since=<recordedAt>` answers 204 when nothing is newer.
New data comes about once an hour; a realm is about 2.4 MB with brotli.

## Fetching (the app: src/far-buildings.js)

- **Only the app fetches**, in the main process, never the game page or the
  mod's script. Mods get no network permission: page.js reads the baked file
  through the mod data scheme, at
  `asciiwraps-theme://mod/far-terrain/buildings/<realm>.bin`, served (by
  src/mods.js) only to the game page, only while far-terrain's game code runs.
  It is the only route of its kind and only for this mod.
- **Realm:** the game page's own `BROWSERLANDS_RUNTIME.realm` (`eu`, `na`,
  `ap`; checked in-game: the realm picker's ids are the same). page.js sends a
  HEAD request for `<realm>.bin` once per page load, which tells the app the
  realm; only that realm is ever fetched (`/^[a-z]{2,8}$/`).
- **Schedule:** at most once an hour while the app runs; at start once (15 s
  after it) if the cached copy is over an hour old. With a copy it asks
  `&since=<recordedAt>` (204: nothing new). Errors back off 1, 2, 4, 8 h (then
  8 h). The request sends a plain generic User-Agent
  (`Mozilla/5.0 (compatible; far-terrain)`), no cookies (`credentials: 'omit'`),
  no personal data; a 120 s timeout.
- **Cache:** `<user data>/far-buildings/`: `<realm>.json.br` (the raw feed,
  brotli), `<realm>.ftb` (baked), `state.json` (realm, recordedAt, last try,
  last success, failures, bake version, tiles key). Written atomically.
  Offline or a failed fetch: the cached copy. No copy: no buildings. A new
  bake version or new tiles re-bake from the raw copy without a fetch.
- **Bake** in a worker thread (src/far-buildings-bake.js, `worker_threads`
  from the module's source, so it works from the asar), never in the main
  thread or the render thread: EU 1.4 s (1.5 to 1.9 s with torches).
- **Towns and the torch record (1.7.0):** see Torches, below.

## The bake (src/far-buildings-bake.js)

1. Pieces kept: foundations, floors, flat roofs, roofs (and inner/outer
   corners), stairs, walls, window walls, doorways, gables, doors, posts,
   town halls, market stalls. Small stations, furniture, fences, plots are
   left out. Footprints from the piece's size and yaw (along axis
   (cos yaw, -sin yaw)); a roof rises toward (sin yaw, cos yaw).
2. Bases: pieces grouped by 6 m buckets (8 neighbours, union-find).
3. Floor: per 6 m bucket the highest ground (shipped tile, 16 m points,
   bilinear, not below sea level) under the base's ground-level pieces; a
   piece takes the highest within one bucket (then two; else the base's).
   A hillside town keeps each house on its own ground (a single floor per
   base lifted some to 500 m).
4. Columns: each footprint (shrunk 0.5 m a side) on a 4 m grid (512 x 512
   cells a region). A cell keeps its highest top, the top piece's kind (roof,
   wedge and its direction, stone) and the material of the highest non-roof
   piece. Bottom: the lowest ground at its corners less 1 m. Flag *hidden*:
   the top is under the far canopy around it (raw ground + 0.45 x canopy x
   foliage at the 4 surrounding 16 m points, less 1 m). Since 1.6.1 page.js
   no longer uses this flag: the canopy is cleared around every run
   (Clearings), so none is under it.
5. Runs: cells joined along x, then y (same flags, tops within 0.5 m, not
   across a roof's rise).
6. Lights (bake version 2): see Lights. Every land region's tile (with
   pieces or not) is scanned for lava points; placed pieces of a type in
   LIGHT_TYPES (empty) would light on their floor (step 3).
7. Torches (bake version 3): the torches predicted lit, as lights on their
   floor (step 3); see Torches.

EU, 10 Dec feed: 613,644 pieces, 489,948 used, 21,217 bases, 517,372 cells,
109,300 runs (33,279 with a roof slope, 10,867 hidden) in 575 regions;
1,211,532 bytes raw, 560,923 deflated. Column heights: median 10.4 m, 90 %
22.8 m, 99 % 31.5 m, highest 136 m. Raven Bracken Heights (21,-12): 151 bases,
955 runs, tallest 74 m.

## FTB1 (deflated)

    0   'FTB1'
    4   u16 version (BAKE_VERSION, 3; 2 had no litAt, brightness or
        facing; 1 had no light section)
    8   f64 recordedAt (ms)
    16  u32 R regions
    20  u32 T runs
    24  char[4] realm
    28  u32 offset of the light section (0 in version 1)
    32  R x 16 B: i16 q, i16 r, u32 first run, u32 run count, u16 bases,
        u8 tallest (m), u8 0
    ..  T runs, by column: u16 i[T], u16 j[T] (4 m cell from the region's
        south-west corner), u16 bottom[T], u16 top[T] (game units, 1/16 m),
        u8 len[T], u8 rows[T] (cells along x, y), u8 flags[T]
    ..  lights: u32 LR regions, u32 L lights, f64 litAt (ms: the time the
        torches are lit for; version 3); LR x 12 B: i16 q, i16 r, u32 first,
        u32 count; then by column: u16 x[L], u16 y[L] (quarter metres from
        the region's south-west corner), u16 floor[L], u16 up[L] (game
        units), u8 kind[L] (colour class | intensity class << 4),
        u8 bright[L] (0..255), u8 face[L] (yaw / 2, 0..179; 255 all sides)
        (the last two version 3; version 2 reads as 255, 255)

Flags: 1 body stone, 2 top is a roof, 4 top stone, 8 roof slope (wedge),
16-48 the slope's rise (0 +x, 1 +y, 2 -x, 3 -y), 64 hidden.

## Drawing (page.js)

- The worker reads the file (re-checks every 10 min; every 30 s while none
  came), gives each region of the layout its slice of one instance buffer
  in the land's band and bearing-sector order, and fills a slice when it
  builds that region (nearest and in view first). Runs inside the game's
  own square are left out; until 1.6.0 hidden runs were too, past the first
  ring.
- **Far coarsening:** from 3.5 km (bands 2 and 3) a region's runs are put on
  8 m cells, past 15 km 16 m cells (a cell: the highest run's top and flags,
  the lowest bottom), and joined again with tops within 2 m. There a 4 m cell
  is well under a pixel even in the telescope. In the dense view it cut the
  boxes drawn from 20,800 to 13,300, and 320 pixels of 1.9 million changed.
- **Ground:** each run is moved onto its region's level of detail of the
  ground (by how much that differs from the 16 m ground at its centre, the
  mesh's own triangle split), its bottom 2 m under the lowest of its corners.
- **Instances**, 16 B: f32 x, y (world m, south-west corner); u16 bottom, top;
  u8 len, rows, flags, shade. Read with `vertexAttribIPointer` (integers
  are not converted).
- **Shader:** 18 vertices an instance: the x side and the y side that face the
  eye and the top (a roof slope tilts the top and its normal). Lit as the game
  lights a mesh face (its light word and sun term), colour by class:

  | class                      | colour        | measured on a real base |
  |----------------------------|---------------|-------------------------|
  | wood side                  | 136, 93, 55   | wood walls 126-139, 81-95, 43-56 |
  | stone side                 | 120, 126, 109 | stone walls 119-127, 126-134, 109-116 |
  | wood top (floor)           | 125, 92, 57   | wood floors 127, 93, 57 |
  | stone top (floor, found.)  | 124, 129, 111 | stone floors 121-127, 127-133, 109-114 |
  | wood roof                  | 146, 92, 54   | wood roof kits 127,93,57 to 179,87,49 |
  | stone roof                 | 140, 132, 100 | stone roof kits 121,127,109 to 178,149,72 |

  Measured Dec 10 near explore-p20-m11 from the game's own mesh colours in
  the pass (area-weighted per mesh, top- and side-facing faces apart). A
  shade of 0.92 to 1.08 per run breaks up flat towns. The fragment shader
  is the trees' (haze, fog depth = the map edge's, sky fade, square discard).
- Draws: per band the land's sector spans in view, abutting ranges merged:
  one draw call a band (5 in the dense view).

## Lights (1.6.0)

The user's rule: only sources that are always lit, since from across the
map there is no telling whether a fire is burning. Checked Dec 10 in the
game's client (scene-effects.js, world-effects.js, game_web_app.js,
game-menu) and in the world (region 20,-11):

| source | always lit? | evidence |
|--------|-------------|----------|
| lava (a region map's `.assets.json` effects) | yes | scene-effects collectFires lights every lava effect with no condition (radius 24, power 1, 8 units up); world-effects draws its glow (#ff9933) and embers |
| torch post, wall torch | no | lit only while `lit_until_ms` is ahead of the server clock ("Light torches" / "Hold to put out torch"); near 20,-11, 13 of 21 had burnt out (60 to 274 h before); the feed has no lit field |
| campfire, forge, smelter, stove, alchemy bench, still | no | lit only while in `active_stations` (cooking, smelting) |
| town hall, market stall, signs, rune bench, other pieces | no light | no light in scene-effects; a probe of the mesh pass (16 views, 5,003 structures) found forced glyph faces only on lit torch flames and crops |
| meteorites, sky treasures, spells | no | transient |

The feed has no lava, so it comes from the shipped tiles: points whose
colour is the lava material's (153, 36, 0). Against one region's lava
effects (27,-16, 389): every tile lava point lies within 15.2 m of an
effect (median 8.2 m); thin streams under a 16 m point are missed. EU, Dec
10: 1,921 lights in 27 regions (the volcanic fields NE of 20,-11), 0 from
pieces; the file grows 5.7 KB (565,963 bytes deflated), the bake 0.3 s
(1.8 s).

**Drawing:** the worker gives each region's lights (outside the game's
square) a slice of one vertex buffer in band and sector order, 16 B a
light: f32 x, y, z (floor + up, moved with the land's level of detail like
the buildings), u8 kind, u8 hash. One `POINTS` draw a run of the sector
spans in view, size 1: one sample a light, written as the game writes a lit
torch's flame face (full light, a forced glyph slot in the spare bits), so
the glyph pass draws a whole glyph in that cell and the light pass blooms
it after dark (gpu-light.js), where a plain bright sample would be
averaged away. Strength = night level x intensity class / 3 x
exp(-(distance past the map's edge) / 24 km), gone by the land's sky fade:
from 0.5 a '*', from 0.22 a '+', below that a plain sample of the colour
scaled down, and as it falls a stable share by hash is left out (down to a
fifth; none under 0.06). Depth as given (land, buildings and trees hide a
light), fog depth the map edge's, never inside the game's square.

**Night:** from the game's own day level (environment().day, which the
game's torches also use): 0 for day over 0.8, 1 under 0.2, smoothstep
between. By day there is no draw call at all. Checked with the client
clock set: noon and 07:00 no lights drawn; 06:30 (day 0.69) faint tints;
06:12 (day 0.44) '+' glyphs; midnight '*' glyphs.

## Clearings (1.6.1)

Until 1.6.0 the fake far canopy (TILES.md: canopy height x foliage density
per 16 m point) ran over town land as over any forest. In forested regions
it hid the towns (10,867 runs of the Dec 10 feed flagged hidden and left
out), and the
torch preview of Dec 11 found 30 of 131 torches in view under something 8
to 100 m above them, mostly that canopy. Real towns are clearings.

- **Mask:** per region, from its baked runs (all of them, hidden ones too),
  a weight per 16 m tile point: 1 within 8 m of a run (`CLEAR_IN`), falling
  by smoothstep to 0 at 24 m (`CLEAR_OUT`). page.js `clearingOf`, a pure
  function between the `// <clearing>` marks, tested in
  scripts/far-terrain-tests.js.
- **Applied in the worker, before it builds a region:** the region's
  foliage density x (1 - weight). The mesh's canopy height and colour, the
  detail texture's colour and light, and the noise's canopy share all come
  from that density, so all follow. At coarse levels (a vertex the mean of
  a block of points), a vertex keeps no canopy height if any point of its
  block has a weight (its colour keeps the block mean), so a small town far
  out is not under the canopy of the woods around it. No shader change.
- **Near trees:** none on or next to (within one 4 m cell of) a built cell,
  and fewer by the cut density around.
- **All runs drawn:** none is under the canopy now.
- **Timing:** the land waits up to 2 s (`B_WAIT`) for the first buildings
  read (a local file), so a region is built once with its clearings. A
  newer buildings version (or one later than 2 s) builds the regions again
  that had or have towns, and the near trees.
- **No buildings cache:** the tile's own foliage, exactly as 1.6.0 (checked
  offline: the same 209,109 surface points and 27,422 trees).

Measured Dec 11 (EU feed of Dec 11 00:32; page.js's worker run in node on
the shipped tiles; each run's top against the land surface over it):

| from | runs under the canopy surface, 1.6.0 | 1.6.1 |
|------|--------------------------------------|-------|
| Hearth Alder Snowfields (23,-17) | 25,324 of 108,398 (23 %); over 2 m: 17,061 | 4,542 (4.2 %); over 2 m: 1,015 |
| region 20,-11 | 22,554 of 107,008; over 2 m: 15,344 | 3,399; over 2 m: 516 |

Those still under are mostly within 2 m: coarse ground triangles against
the 16 m ground. Near trees around 20,-11: 27,422 -> 23,713.

## Torches (1.7.0)

The user's choice after the torch research of Dec 11 (FORMULA.md and the
reference lit-torches.js, asciiwraps-research/torch-lighting): show the
torches that are likely lit, in the formula's **dither** mode.

**What the game does:** a torch post or wall torch burns while its
`lit_until_ms` is ahead of the server clock, 72 h after it was placed or
relit (relighting is by hand, one torch at a time, with charcoal). The feed
has no such field and no age, and no static rule from the feed tells lit
from burnt out well (AUC 0.53 to 0.71). Ground truth (789 torches read in
29 regions, Dec 11): 98 % of torches under 72 h old were lit, 17 % of older
ones (all relit by hand), 35 % in all.

**The formula (bake, `litTorches`, ported from the reference and checked
against it on the EU feed: the same 588 torches, kinds and brightnesses):**

    p = 1 - (1 - pYoung) (1 - pRelit)        brightness = 0.35 + 0.65 p

- pYoung from the app's **first-seen record** (`trackTorches`): a torch first
  seen in feed T, the feed before it T0: 0.98 while now <= T0 + 72 h, 0 from
  T + 72 h, a straight fall in between (the app was off). In the first feed
  kept (age unknown): 0.98 x prior x (1 - (now - first feed) / 72 h); no
  record: 0.98 x prior. Prior: 0.12 posts, 0.33 wall torches.
- pRelit, the user's **wire model**: 16 m world cells with any structure are
  wires; each town hall of the towns feed is a source of sqrt(residents),
  running through neighbouring wire cells (8) for 4 + 2 x residents steps
  (at most 90), keeping 0.9 a step; a torch takes the strongest current I of
  its cell: none 0.03; else w x (0.15 + 0.65 smoothstep(2.5, 4, I)), w 1 for
  wall torches, 0.35 for posts.
- **Dither:** torches within 15 m are one group (they are lit and put out
  together: 96 % of such groups all lit or all out); a young torch is shown,
  and of the rest a stable share p (the group's mean) of the groups, by a
  hash of the group's place. EU, Dec 11: 588 of 1,965 torches shown (30 %;
  the game's own share was 35 %); first run 603, no towns 427. Measured
  against the ground truth: precision 0.71, recall 0.82 with the record
  (0.46 / 0.52 on a first run, rising over 72 h as the record fills).
- **Face or top:** the feed has no socket. A wall torch is on a wall face
  when a wall, doorway or window wall on the same line (yaw equal mod 180)
  has its centre line 0.85 m (+-0.2) behind it along -(facing) and its
  centre within 3 m along the wall (419 of 419 right in the game); its flame
  faces (-sin yaw, cos yaw). Else it is on a top (wall, railing, fence,
  post) and, like posts, seen from all sides.
- **Indoors:** a post with a floor or roof piece of its region 2 m or more
  over it (within its 6 m square) is left out.
- **Lights:** each shown torch a light on its floor (step 3), its flame 1.56 m
  (post), 0.63 m (face) or 0.81 m (top) over its own z; kind flame with
  intensity class 3 (the strength is brightness x facing, the v2 preview's
  look); brightness and facing bytes. EU: 588 torch lights, 2,509 in all; the
  file 565,036 -> 570,095 bytes deflated (+5 KB; 11 B a light raw).

**The app (src/far-buildings.js):**

- **Towns feed:** `https://wiki.asciilands.io/api/towns` (all realms in one,
  106 KB, about 32 KB compressed; `Cache-Control: max-age=60`), fetched inside
  a map check, after the map answered (200 or 204), when the cached copy is
  older than its max-age: so at most once a map check, never more often than
  the map feed. Same User-Agent, no cookies, nothing about the player, 60 s
  timeout; its own back-off (1, 2, 4, 8 h) after failures; none on a map
  failure. Cached as `towns.json` (written atomically; state.json keeps its
  okAt, attemptAt, failures, maxAge). Offline or failing: that copy; with
  none the wire model has no halls (young torches and priors only).
- **Record:** `torches-<realm>.json` beside the cache, `{ v, realm, since, at,
  seen: { key: [first seen, the feed before] } }`, key zone|w or p|x|y|z|yaw.
  The worker folds every feed it bakes into it (also a re-bake from the
  cached feed; the same or an older feed changes nothing) and the app
  writes it atomically. It survives restarts; a gap with the app off needs
  nothing special (a torch first seen after it keeps the last feed before
  the gap as its "before"). EU: 1,962 torches, 107 KB (13 KB deflated);
  `trackTorches` 3 ms. A broken file starts a new record.
- **Re-bake:** every new feed; on a 204 from the cached feed when the towns
  changed (a fingerprint of the realm's rows) or the lights are an hour old
  (young torches burn out); a new bake version or tiles as before. The
  served file's ETag carries litAt, and page.js reads a file again when its
  litAt changed.
- **Checked live** (Dec 11 04:56 UTC, a fresh profile with the cache of
  00:32 made an hour stale): one map request (`&since=`: 200, the feed of
  04:34) and one towns request (200, max-age 60 s), baked in the worker in
  1.65 s: 573 torches lit (560 outside the game's square from 20,-11),
  569,941 bytes; the record went on from the earlier feeds (1,966 torches,
  4 new since 00:32).

**Drawing (page.js):** through the light path's vertex shader (one `POINTS`
sample a light, night level, air and sky fade, the stable dither), the
strength times brightness / 255, and for a face torch times the facing
falloff, per point:

    d = dot(normalize(eye.xy - light.xy), (-sin yaw, cos yaw))
    visible = sqrt(clamp((d + 0.17365) x 0.85204, 0, 1))      // gone past 100 degrees

Placed where they can be seen against the columns drawn for their region at
its coarsening (4 m cells, from 3.5 km 8 m, past 15 km 16 m; `torchPlace`,
tested in scripts/far-terrain-tests.js):

- a face torch whose way out along its facing is clear within one cell is
  on an outer face: pushed out to clear the column, at least half a cell
  + 0.5 m;
- one deeper in a footprint, and a post or top torch inside a column, sits
  0.5 m over the column's top;
- every torch is raised 0.3 m a km of distance toward the eye (depth bias:
  a box top does not swallow it; ridges, tens to hundreds of metres, still
  hide it). Lava is drawn as in 1.6.0.

By day no draw call, as before. The vertex is 16 B as for lava (bytes 14
and 15 were spare: brightness and facing).

## Cost (timer queries around the mod's draw)

Region 20,-11, EU feed, telescope up, pitch 8, buildings on and off switched
every 30 frames.

| view | boxes drawn | off | on (median / mean) | added |
|------|-------------|-----|--------------------|-------|
| toward Raven Bracken Heights (yaw 30), first build: 5 faces, no coarsening | 20,815 | 0.051 | 0.097 / 0.209 (95 %: 1.15) | +0.16 mean |
| same, 3 faces | 20,815 | 0.051 | 0.087 / 0.149 (95 %: 0.73) | +0.10 mean |
| same, 3 faces + far coarsening (shipped) | 13,317 | 0.051 | 0.074 / 0.076 (95 %: 0.076) | +0.025 |
| looking south (yaw 150), shipped | 13,239 | 0.085 mean | 0.089 / 0.107 | +0.022 |

Lights (1.6.0), night, lights on and off every 30 frames, 1,200 frames each:

| view | lights drawn | off (median / mean) | on (median / mean) | added |
|------|--------------|---------------------|--------------------|-------|
| toward the lava fields (yaw 314) | 1,685 | 0.078 / 0.080 | 0.080 / 0.088 | +0.002 median |
| same, second run | 1,685 | 0.078 / 0.083 | 0.080 / 0.086 | +0.002 median |
| Raven Bracken Heights (yaw 30), no lava in view | 0 | 0.075 / 0.075 | 0.075 / 0.075 | 0 |

The means carry the odd 0.3 to 1.2 ms frame, seen with lights off too.

Clearings (1.6.1), region 18,-10, day, telescope pitch 8 toward the most
buildings (bearing 30), 1.6.0 and 1.6.1 alternated, 600 frames each:

| version | boxes / near trees drawn | median | mean | 95 % |
|---------|--------------------------|--------|------|------|
| 1.6.0 | 17,830 / 10,319 | 0.116, 0.116 | 0.200, 0.240 | 0.80, 0.87 |
| 1.6.1 | 18,890 / 8,912 | 0.112, 0.112 | 0.163, 0.197 | 0.48, 0.86 |

All in ms, 1,200 frames each (600 in the first two rows of buildings). Above about
15,000 boxes (some 300,000 vertices) one frame in ten took 0.3 to 1.5 ms on
this GPU; splitting into more draw calls did not help, fewer boxes did.

Torches (1.7.0), night (client clock at midnight), torches on and off every 30
frames (a test-only switch in a scratch copy sends torch vertices off screen in
the vertex shader; the shipped draw is otherwise the same), Dec 11:

| view | boxes / lights drawn | off (median / mean) | on (median / mean) | added |
|------|----------------------|---------------------|--------------------|-------|
| region 20,-11, bearing 30 (Raven Bracken Heights, lava fields) | 14,749 / 1,803 | 0.0799 / 0.155 | 0.0799 / 0.144 | 0.000 median |
| same, second run | 14,749 / 1,803 | 0.0799 / 0.162 | 0.0799 / 0.172 | 0.000 median |
| region 20,-11, bearing 330 | 14,607 / 169 | 0.0778 / 0.090 | 0.0778 / 0.090 | 0.000 |
| Hearth Alder Snowfields peak, bearing 175 (camera override, scratch copy) | 33,869 / 555 | 0.1403 / 0.333 | 0.1403 / 0.348 | 0.000 median |

1,190 frames each (590 in the last row); the means carry the odd 0.3 to 1.7 ms
frame both ways. One dot product and one sqrt a light point.

Torch glyphs (2 x 2 sample cells that torches add or raise, torches on against
off in the same frame), the Hearth Alder Snowfields peak, bearing 175, night,
EU feed of Dec 11 00:32 with the two-feed record (the v2 preview's inputs):
pitch 8 19 ('*' 7, '+' 9, tint 3), the v2 preview 21 (6, 12, 3); pitch 10 25
(10, 11, 4), the preview 27 (9, 15, 3). Region 20,-11, bearing 30: 1.

**As warm stars (1.8.1):** until 1.8.0 a torch was a forced '*' / '+' glyph
in the game's samples like lava, and the game's light pass blooms a forced
glyph's cell and the eight around it after dark (gpu-light.js `bloomCell`,
which the compositor shows at the raw, day-bright colour): each torch was a
lit 3 x 3 block, a bonfire. Now only lava goes into the game's samples (a lava
field glowing as a block reads right). Torches go, with the same vertex shader
and the same depth test (`GREATER`, not writing depth), into a mask: an RGBA8
target of the pass's size with the pass's own depth renderbuffer attached
(`torchMask`, `TORCH_FS`: red = strength). It is read into a pixel buffer with
a fence and taken when the fence has passed (`torchPoll`; a direct read cost
0.6 to 1 ms more a pass, a second round trip beside the engine's), kept per
light-map cell (`torchCells`, tested) and uploaded to the compositor
(`torchSky`, unit 11, only when it changed), which draws the cell's glyph over
the finished cell (patch `far-terrain-sky`, `awTorchInk`): '*' from strength
0.5, '+' from 0.22 (the old forced-glyph steps), bullet from 0.12, dot below,
in (1, 0.80, 0.42) times 0.42 + 0.75 s, a slow flicker of two sines a cell
(+-11 % at most). A moving camera's torches trail the land by about a frame.

Measured (Dec 11, guest, client clock at midnight, Hearth Alder Snowfields
peak bearing 175 by the camera override, old and new torch path every 30
frames by a test-only switch, about 595 passes each): 22 torch cells; the
mod's draw GPU median 0.139 -> 0.163 ms; the compositor's draw 0.94 -> 0.93
ms; the pass's CPU time (far-terrain's draw plus the engine's readback)
median 4.2 -> 4.2 ms, mean 4.50 -> 4.73 (the wait moves from the engine's
readback into the mask's read); frame interval the same (33.4 ms, a busy
machine).

## Not covered

- Buildings inside the game's own square are the game's; the feed's for the
  current region are never drawn.
- Lakes, creatures and players are not drawn; nor are fires and stations,
  which burn only in use. Torches are a prediction (Torches): about the right
  number, but in dither mode many are the wrong ones (precision 0.71 with a
  full record, 0.46 on the first run).
- The feed is the wiki's (hourly); a base built since shows at the next
  fetch.
