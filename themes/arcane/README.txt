ARCANE MOONLIGHT
================
A theme for Asciilands Desktop: midnight-violet panels, glowing gold
lettering, pixel-fantasy fonts and a bloom effect on the world.

To use it: Alt > Mods > Theme > Arcane Moonlight (or Ctrl+Shift+M in the
world). It lives in the themes folder beside the app: themes\arcane\ .

Files
  theme.json               the theme's name, author and version.
  custom.css               glow, fonts, world effects. Settings are at the top.
  palette.json             turns the game's green panels violet.
  assets\modfonts\*.ttf    the two fonts (see Fonts below).

To tune: the first block of custom.css lists the settings:
  --arc-bloom              world glow: var(--arc-bloom-soft),
                           var(--arc-bloom-strong), or brightness(1) for off
  --arc-world-saturation   how colourful the world is
  --arc-vignette           dark violet screen edges
  the glow colours
Put the ones you want to change in your own custom.css (Alt > Mods > Edit
custom.css) inside
  html:root { ... }
Yours wins over the theme's.

To change the panel colour: put a palette.json in the mods folder (see the
mods folder's README.txt) with your own "panelHue" (0-360; this theme uses
252). That one is used instead of the theme's.

Any of the theme's files can also be replaced as a whole: a file in the mods
folder at themes\arcane\<same path> takes the place of the theme's own, so
your change survives when a new version of the app replaces this folder.

If the game feels slower, set --arc-bloom to brightness(1). The world glow is
the only part of the theme that costs graphics power every frame.

Fonts
  The theme uses two pixel fonts by Hewett Tsoi, from dafont.com:
    Alagard    https://www.dafont.com/alagard.font
    Romulus    https://www.dafont.com/romulus.font
  They are marked "100% Free" there and the author asks for credit, but they
  come without a licence file, so they are not part of the source code. If
  they are missing, download both and put alagard.ttf and romulus.ttf (lower
  case) in themes\arcane\assets\modfonts\ . Without them the theme still
  works, with a plain serif font for headings.

Credits
  Alagard and Romulus fonts by Hewett Tsoi.
