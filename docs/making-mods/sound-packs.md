# Sound packs

A sound pack replaces game sounds, and music if you like, without changing the look. It works
with any theme or none. It needs no code and no signing.

> [!NOTE]
> An online sound creator is coming soon at https://asciiwraps.com/sound/. Until then, you make
> a pack by hand, as described here.

Start from [minimal-sound-pack](../../examples/minimal-sound-pack/sounds.json).

## The folder

```
my-pack\
  pack.json                  name and author
  sounds.json                which sounds to replace
  music.json                 optional: your music
  assets\theme\sounds\       the files sounds.json names
  assets\theme\music\        the files music.json names
  licences\                  licence texts
```

The folder's name is the pack's **id**: letters, digits, `.`, `_` and `-`, starting with a letter
or digit, at most 64 characters, not `none` or `original`. You need `pack.json` and at least one
of `sounds.json` and `music.json`.

Audio files must be `ogg`, `mp3`, `wav`, `m4a`, `aac`, `opus` or `flac`. File names may hold
letters, digits, `.`, `_` and `-` (no spaces), and may be in sub-folders.

## pack.json

```json
{
  "format": 1,
  "id": "my-pack",
  "name": "My Pack",
  "author": "you",
  "version": "1.0.0",
  "description": "One or two sentences shown to players.",
  "license": "CC0-1.0"
}
```

| Field | Meaning |
|---|---|
| `format` | `1`. |
| `id` | The folder it installs to. |
| `name` | Shown under **Sound pack**. The id if left out. |
| `author`, `version`, `description`, `license` | Shown to players. Optional. |

## sounds.json

```json
{
  "volume": 1,
  "sounds": {
    "ui_tick": "click.ogg",
    "wood": { "files": ["chop1.ogg", "chop2.ogg", "chop3.ogg"], "volume": 0.8, "rate": [0.9, 1.1] },
    "quill_stroke": { "files": ["s1.ogg", "s2.ogg"], "order": "sequence" },
    "beast_*": "roar.ogg",
    "denied": false
  }
}
```

`volume` at the top scales the whole file (0 to 4). Each entry in `sounds` is a **sound id** with
one of these:

| Value | Meaning |
|---|---|
| A file name | Play that file. |
| `false` or `null` | Keep the game's own sound. |
| An object | See below. |

| In the object | Meaning |
|---|---|
| `file`, `files` | One file, or a list. |
| `volume` | 0 to 4. |
| `rate` | Speed and pitch, 0.25 to 4: a number, or `[lowest, highest]` to vary it. |
| `order` | `"random"` (normal): any file but the last one. `"sequence"`: in the listed order, round and round. |

A key may end in `*` to cover every id that starts that way. An exact key wins, then the longest
`*` key. `"*"` alone covers everything except region changes.

The game's volume settings still apply.

## Sound ids

| Group | Ids |
|---|---|
| Interface | `ui_tick` `ui_slot` `ui_stamp` `ui_ready` `ui_open` `ui_close` `ui_click` `ui_confirm` `denied` `empty` `objective` `tutorial_pip` `tutorial_complete` `tutorial_prompt` `loot_pop` `pickup` |
| Gathering, farming, fishing | `wood` `stone` `fiber` `hand_wood` `hand_stone` `tree_fall` `meteor_chip` `meteor_chunk` `pan_swish` `fishing_bite` `farm_plant` `farm_harvest` `torch_light` `torch_snuff` `eat` |
| Combat | `swing` `heavy_swing` `punch` `bow` `heavy_armed` `bow_draw` `guard` `parry` `impact_fist` `impact_weapon` `hurt` `down` `collapse` `yip` `hit` |
| Movement | `jump` |
| Status | `low_stamina` `stamina_recovered` `low_health` `swim_breath` `swim_drowning` `status_burning` `status_poisoned` `status_wet` `status_slow` `status_ward` `status_renewing` `status_cleansed` |
| Building and stations | `build` `build_wood` `build_stone` `chest` `workbench_open` `stonecutter_open` `forge_open` `smelter_open` `anvil_open` `campfire_open` `camp_open` `house_open` `market_stall_open` `loom_open` |
| Crafting | `craft` `smith_light` `smith_heavy` `smith_cold` `smith_heat` `smith_cool` `smith_finish` `rune_up` `rune_down` `rune_carved` `grind_pass` `grind_dip` `grind_strop` `grind_gouge` `grind_tick` `grind_lift` `grind_gleam` `grind_stamp` `grind_dull` `grind_soft` `alch_clink` `alch_unclink` `alch_grind` `alch_skid` `alch_due` `alch_bubble` `alch_pour` `alch_cork` `alch_band` `alch_sip` `alch_done` `loom_shuttle` `loom_pull` `loom_beat` `loom_miss` `loom_row` `loom_done` `quill_tap` `quill_back` `quill_stroke` `quill_check` `quill_glyph` `quill_written` `quill_refused` `equip_metal` `equip_leather` `unequip_metal` `unequip_leather` |
| Named spells | `magic_spark_launch` `magic_spark` `magic_starburst` `magic_nova` `magic_mend` `magic_renewal` `magic_purify` `magic_hashguard` `magic_crosshatch` `magic_bastion` `magic_tildewash` `magic_breaker` `magic_maelstrom` |
| Creatures | `beast_step` `beast_roar` `beast_bellow` `beast_snarl` `beast_snort` `beast_hiss` `beast_rumble` `beast_rattle` `beast_quills` `beast_stomp` `beast_hurt` `beast_death` `beast_dazed` `beast_notice` `beast_bite` `beast_maul` `beast_ram` `beast_pierce` `beast_buzz` `beast_zap` |
| Instruments | `note:pluck` `note:breath` `note:drum` |
| Thunder | `thunder` |
| Spell voices | `spell:<step>:<kind>`, where step is `charge`, `release` or `impact`, and kind is `fire`, `wind`, `water`, `ward`, `life` or `venom` |
| Spell cues | `spell-cue:tick` `spell-cue:steam` `spell-cue:gust` `spell-cue:bloom` `spell-cue:chip` `spell-cue:shatter` `spell-cue:reap` `spell-cue:char` `spell-cue:link` |
| Title screen | `title:blip` |
| Region change | `zone:change` `zone:change:combat` |
| Building actions | `build:toggle_door` `build:toggle_door:open` `build:toggle_door:close` `build:rotate` `build:refinish` `build:repair` `build:delete` `build:door_setting` `build:takedown_preview` `build:takedown_start` `build:takedown_cancel` `build:takedown_finish` |

The app keeps this list in [audio-catalog.js](../../src/audio-catalog.js).

- `jump` and `ui_click` can't be replaced.
- `farm_tend` uses your `farm_plant` entry, and `pickup` your `hit` entry, unless you map them.
- A note file plays higher or lower with the note played. Make it a middle C (MIDI note 60).
- `zone:change` plays on arriving in a region; `zone:change:combat` when another player is
  fighting you. Only keys starting `zone:` count here.
- A `build:` entry is used for that action; other building actions use `build`.

## music.json

While a `music.json` is in use, the game's own music is silent and yours plays.

```json
{
  "volume": 1,
  "gap": [20, 60],
  "fade": { "in": 4, "out": 3 },
  "menu": ["title.ogg"],
  "town": ["town.ogg"],
  "fallback": ["wander1.ogg", "wander2.ogg"],
  "biomes": {
    "forest": { "day": ["forest_day.ogg"], "night": ["forest_night.ogg"] }
  }
}
```

A **slot** is a place for tracks: `menu`, `fallback`, `town`, `boss`, `pvp`, or one biome under
`biomes`. Its value is a file name, a list, or an object by time of day with `dawn`, `day`,
`dusk`, `night` and `any`. A missing time borrows: dawn uses day, dusk uses night then day, and
all of them fall back to `any`.

| Field | Meaning | If left out |
|---|---|---|
| `volume` | 0 to 4. | 1 |
| `mode` | `"continuous"`: your gaps. `"game"`: tracks start when the game would start its own. Fight and title music ignore this. | `"continuous"` |
| `gap` | Seconds of quiet between tracks, 0 to 3600: a number or `[min, max]`. | `[20, 60]` |
| `fade` | Seconds, 0 to 60: a number, or `{ "in": 4, "out": 3 }`. | in 4, out 3 |
| `menu` | Title screen. | |
| `fallback` | Anywhere without its own tracks. | |
| `town` | In a town. | |
| `boss`, `pvp` | A boss fight; a fight with another player. | |
| `biomes` | Tracks by [biome](#biomes). | |
| `sea`, `indoors`, `underworld` | See below. | |

What plays, first match wins: fight, underworld, indoors, sea, town, biome, fallback. The title
screen uses `menu` only. Menu and fight music start at once, and one track loops.

### indoors

Music inside an enclosed room. Write a list, or:

```json
{ "indoors": { "tracks": ["hearth.ogg"], "hold": 4 } }
```

`hold` (0 to 120, normally 4) is how many seconds it must stay true before the music changes.

### sea

Music out on the water.

```json
{ "biomes": { "ocean": ["waves.ogg"] }, "sea": { "use": "ocean" } }
```

| In `sea` | Meaning | If left out |
|---|---|---|
| `tracks` | The sea's own tracks. | |
| `use` | Or: use a biome's tracks. | |
| `enter`, `leave` | How much of the area within 32 m must be water to start (0 to 1), and how little to stop. `leave` must be lower. | 0.7, 0.4 |
| `hold` | Seconds it must stay true, 0 to 120. | 6 |
| `sailing`, `swimming` | Whether being on a boat or swimming counts. | `true` |
| `island` | On dry land in an ocean region: `"fallback"`, `"ocean"` or a biome id. | `"fallback"` |

### underworld

The game doesn't mark underworld regions, so you name them by region id or by the name on screen.
`*` matches any text, but `*` alone is refused.

```json
{
  "underworld": {
    "zones": ["*cavern*"],
    "deepestZones": ["*abyss*"],
    "tracks": ["below.ogg"],
    "deepest": ["abyss.ogg"],
    "pvp": ["below_fight.ogg"]
  }
}
```

Without `zones` or `deepestZones` it never applies. There, biome music is not used.

### Biomes

| Id | Name in game |
|---|---|
| `volcanic_wastes` | Ashlands |
| `bamboo_forest` | Bamboo Forest |
| `cypress_swamp` | Swamp |
| `hot_sand_desert` | Desert |
| `tropical_coast` | Tropical Coast |
| `tropical_rainforest` | Jungle |
| `ocean` | Sea |
| `tundra` | Tundra |
| `mist_forest` | Mist Forest |
| `plains` | Plains |
| `forest` | Forest |
| `highlands` | Highlands |
| `limestone_karst` | Limestone Karst |
| `snow_alpine` | Snowfields |
| `savanna` | Savanna |
| `boreal_taiga` | Boreal Taiga |
| `red_rock_badlands` | Badlands |
| `salt_flat` | Salt Flats |
| `thorn_scrub` | Thorn Scrub |
| `oasis` | Oasis |
| `mangrove_swamp` | Mangroves |
| `mist_moor` | Mist Moor |

A bad entry in either file is skipped and the rest is used. A file that isn't valid JSON is
ignored.

## A pack and a theme together

- For each id your `sounds.json` covers, your entry wins over the theme's. `"beast_*"` also
  replaces a theme's `"beast_roar"`.
- Other ids keep the theme's sound, or the game's.
- Each side's `volume` applies only to its own entries.
- If your pack has `music.json`, it replaces the theme's music completely.
- **Theme sounds and music** off silences only the theme. **Enable mods** off silences both.

## Install, try and share

Drop your pack folder onto the game window. Then choose it in the game: **Ctrl+Shift+M**,
**Mods > Sound pack**. While you work, edit the installed copy in
`%APPDATA%\Asciilands Desktop\sounds\my-pack\`; changes apply when you save.

To share it, zip the contents of the folder (with `pack.json` at the top) and rename it
`my-pack.asciisound`. The same file types and zip limits apply as for
[themes](themes.md#share-your-theme).

> [!WARNING]
> Share only sounds you may share. Put each licence in `licences\` and give credit.

Next: [Troubleshooting](troubleshooting.md)
