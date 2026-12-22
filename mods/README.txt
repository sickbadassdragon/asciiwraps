ASCIIWRAPS MODLOADER: MODS FOLDER
===============================

This folder is yours. The app reads it on every start and whenever you save
a file in it, and never overwrites what you put here.

The themes come with the app or are installed into the themes folder beside
this one, one folder each (themes\<id>\). This folder lies on top of them:

  - custom.css, palette.json and assets\ directly in this folder are your own
    layer: they apply on top of whichever theme is on, and win over it.
  - A file in themes\<id>\ here takes the place of that theme's file at the
    same path, for example
      themes\arcane\custom.css                replaces that theme's stylesheet
      themes\arcane\palette.json              replaces its panel colours
      themes\arcane\assets\theme\logo.png     adds or replaces a picture of it
    Your copy survives when a new version of the app (or of the theme)
    replaces the theme's own folder. Delete it to go back to the theme's.
  - A folder in themes\ here that is not in the themes folder (with a
    theme.json) is a theme of its own.

So if a game update breaks part of a theme, a fix can go in here. Usually
the easiest fix is a rule in custom.css here, which wins over the theme's.

Changes show up as soon as you save a file. Replaced images need a reload
(Ctrl+Shift+R).

Where this folder is: %APPDATA%\Asciilands Desktop\mods, beside the
installed themes (themes) and sound packs (sounds). Alt > Mods > Open mods
folder opens it. A new version of the app never changes anything you put
here; it only brings the mods it put here up to date while you have not
changed them.

In the world the game keeps Alt for itself (hold Alt to free the mouse), so
Ctrl+Shift+M opens the app's whole menu where the mouse is. The game never
sees that key combination.


What can be in this folder
--------------------------
  active-theme.json   which theme is on, written by Alt > Mods > Theme:
                        { "theme": "arcane" }   or   { "theme": "original" }
                      Without it, Original is on. "original" is the game
                      exactly as it comes, with no theme.
  custom.css          your own stylesheet, on top of the theme (made by
                      Alt > Mods > Edit custom.css if it is not there).
  palette.json        your own panel colour, used instead of the theme's.
  assets\             your own images, fonts and sounds (see below).
  themes\<id>\        files that replace a theme's own, at the same paths:
                      theme.json, custom.css, palette.json, sounds.json,
                      music.json, assets\...
  <mod id>\           an installed mod, one folder each (with its
                      manifest.json), and mods.json, which of them are on.
                      The game optimizations come with the app and are put
                      here when it starts; switch them on and off in
                      Configure themes and mods. A mod folder you delete is
                      not put back.
  README.txt          this file.


custom.css
----------
Alt > Mods > Edit custom.css opens it. A plain rule competes with the game's
own rules on equal terms; a rule marked !important always wins, even over the
game's !important. Keep variable overrides under html:root (plain :root
loses to the game's own rules), for example:

  html:root { --hud-accent: #7fd4ff; }

Some ideas to copy in (each one on its own):

  /* Colour grading on the game world */
  #browserlands_canvas { filter: saturate(1.25) contrast(1.08) brightness(1.03); }

  /* Night-vision green, sepia, or greyscale: pick one */
  #browserlands_canvas { filter: grayscale(1) sepia(1) hue-rotate(60deg) saturate(2.2); }
  #browserlands_canvas { filter: sepia(0.7) contrast(1.05); }
  #browserlands_canvas { filter: grayscale(1) contrast(1.2); }

  /* CRT scanlines over the whole screen */
  html::after {
    content: ""; position: fixed; inset: 0; z-index: 2147483647;
    pointer-events: none;
    background: repeating-linear-gradient(to bottom, rgba(0,0,0,0) 0 2px, rgba(0,0,0,0.22) 2px 3px);
  }

  /* Interface colours: the game's panels read their colours from these.
       --hud-*    the in-world HUD: accent = highlights, ink = text,
                  bg = panel background, line = panel borders
       --menu-*   menus: surface = background, paper = text, muted = dim
                  text, gold = accent, edge = borders
     This example is a cold blue. */
  html:root {
    --hud-accent: #7fd4ff;  --hud-ink: #eaf6ff;
    --hud-bg: rgba(8, 14, 22, 0.90);  --hud-bg-strong: rgba(8, 14, 22, 0.97);
    --hud-line: rgba(127, 212, 255, 0.35);  --hud-line-strong: rgba(127, 212, 255, 0.7);
    --menu-surface: #16202c;  --menu-ink: #0e1520;  --menu-paper: #e4eef7;
    --menu-muted: #9fb2c4;  --menu-gold: #7fd4ff;  --menu-edge: #2f4257;
    --ui-accent: #7fd4ff;  --ui-accent-warm: #a8e4ff;  --g-gold: #7fd4ff;  --sf-gold: #7fd4ff;
  }

  /* Interface font */
  html:root { --menu-font: "Cascadia Mono", Consolas, monospace; }

  /* Hide, fade, resize or move parts of the HUD. Main pieces:
       #minimap-panel  #zone-panel  #ingame-compass-panel  #ui-action-bar
       #inventory-hotbar  #field-guide-dock  #resource-quick-panel
       #fps-counter  #player-tags */
  #field-guide-dock { display: none !important; }
  #minimap-panel { opacity: 0.55; transition: opacity 0.15s; }
  #minimap-panel:hover { opacity: 1; }
  #inventory-hotbar { transform: scale(1.15); transform-origin: bottom center; }
  #zone-panel { top: auto !important; bottom: 12px !important; }


palette.json
------------
Moves the game's green panels to another colour:

  { "enabled": true, "panelHue": 208, "panelSaturation": 1,
    "panelMinSaturation": 0.22, "panelLightness": 1, "brightHue": 165 }

panelHue is 0-360 on the colour wheel (130 is the game's own green). Set
"enabled" to false for the game's own colours even when the theme has a
palette. It is rebuilt from the game's current styles when they change, and
kept between starts.

"colors" swaps single game colours for others, on their own or together with
the hue fields above:

  { "colors": { "#111c16": "#3a1460", "#59664a": "rgba(208, 92, 255, 0.8)" } }

Each key is a colour the game's stylesheets use; each value is what to show
instead. Both may be written as #rgb, #rgba, #rrggbb, #rrggbbaa, rgb(...) or
rgba(...) (commas or spaces), or a colour name such as "black".
  - Keys match by red, green and blue only: "#111c16" also changes the
    game's rgba(17, 28, 22, 0.92). The game's own transparency is kept unless
    the value gives its own (#rrggbbaa, rgba(...)).
  - Swaps are made first. A swapped colour is not moved to the new hue again;
    every other colour still is, when the hue fields are used.
  - With only "colors" (no hue fields), nothing else changes. "hue": false
    turns the hue part off even when its fields are there; "hue": true turns
    it on with the default fields.
  - Fully transparent colours are never swapped. Entries that cannot be read
    are skipped with a warning in the log; at most 1000 are used.
  - Only colours written in the game's stylesheets change, not those its
    scripts set on single elements or draw on the canvas.
The theme creator's Colours tab (Game colours) writes this for you.


assets\
-------
A file here answers the game's request for the file at the same path under
https://asciilands.io/play/ , for example
  assets\fonts\cp437_16x16.png   for   .../play/fonts/cp437_16x16.png
Only these types are replaced: png webp jpg gif svg, woff woff2 ttf otf,
ogg mp3 wav m4a aac opus flac. Scripts and game data never are.

A theme's own pictures, sounds and music live under its assets\theme\
(the game never asks for /play/theme/...; the theme's stylesheet and sound
lists do). Fonts go in assets\modfonts\ and are named in custom.css with
  src: url("https://asciilands.io/play/modfonts/myfont.ttf");
Those two folders are always answered from disk: a file that is not there
gets "not found", and the game's server is never asked for it. A theme's
stylesheet may only load files from them (or data: URLs); see the theme
format document for the rule. Your own custom.css here is not limited.


Theme sounds and music
----------------------
A theme's sounds.json maps the game's sound ids to files in its
assets\theme\sounds\ ; its music.json lists tracks in assets\theme\music\ for
the title screen, towns, fights and each region's biome. The game's own
volume settings still apply. Alt > Mods > Theme sounds and music keeps a
theme's look without its audio.

  sounds.json   { "volume": 1, "sounds": { "ui_tick": "click.mp3",
                  "wood": { "files": ["a.mp3", "b.mp3"], "volume": 0.8 },
                  "quill_stroke": { "files": ["1.mp3", "2.mp3", "3.mp3"],
                                    "order": "sequence" },
                  "beast_*": "roar.mp3", "denied": false } }
  music.json    { "volume": 1, "gap": [20, 60], "menu": ["title.m4a"],
                  "fallback": ["wander.m4a"], "town": ["town.m4a"],
                  "biomes": { "forest": ["forest.m4a"] } }

An entry with several files plays one each time. "order" picks which:
"random" (the default) is any file but the one played last; "sequence"
plays them in the order listed, round and round, for each sound id.

To change one of these, put a complete copy of the theme's file at
themes\<id>\sounds.json or music.json here; it replaces the theme's own.


Sound packs
-----------
A sound pack replaces sounds (and, if it has music.json, the music) on top
of whichever theme is on, or with no theme. Packs live in the "sounds"
folder beside this one, one folder each. Alt > Mods > Sound pack picks one;
"None" turns it off. For every sound id the pack lists, its sound plays
instead of the theme's; the rest stay the theme's (or the game's).
Alt > Mods > Theme sounds and music switches off only the theme's audio.
The format is described at
https://github.com/sickbadassdragon/asciiwraps/blob/modloader/docs/making-mods/sound-packs.md


Installing themes and sound packs
---------------------------------
Alt > Mods > Install theme, sound pack or script mod... (or Add files... in
Configure themes and mods) opens a .theme, .asciisound or .zip file. You can
also drop one (or a theme or pack folder) onto the game window. The app
shows the name, author, version, size and where it will go, and asks first;
an installed one with the same id can be replaced. Only pictures, fonts,
sounds, stylesheets and text files are installed; anything else is left out
and listed. Then it offers to switch to it.

Themes go to the themes folder, packs to the sounds folder, both beside
this one in %APPDATA%\Asciilands Desktop.

Make your own with Alt > Mods > Open theme creator or Open sound editor
(web pages, in your browser).


Position readout
----------------
A line under the minimap with your region and your position in it:

  Region 20, -11 · x 312 y -46

It reads your own position and region and nothing else, and shows only while
you are in the world. Alt > Mods > Position readout switches it off and on.
To move or restyle it, add rules to custom.css, for example:

  #position-readout { top: auto; bottom: 120px; right: 16px; }
  #position-readout { --position-readout-size: 14px;
                      --position-readout-color: #ffffff; }


Turning it all off
------------------
Alt > Mods > Enable mods turns off the theme and your own files together
(and the theme's audio, the sound pack and the position readout).
Alt > Mods > Theme > Original turns off just the theme. Alt > Mods > Theme
sounds and music turns off just the theme's audio, and Alt > Mods > Sound
pack > None just the sound pack. The frame rate limit has its own switch in
the Performance menu. The game optimizations (the mods that come with the
app, each in its own folder here) are switched one by one in Configure
(Alt > Performance > Game optimizations... opens it).
