# Faster Asciilands in the browser: settings guide

For players who use the browser and not the desktop app. Every change here is an in-game setting
(**Options [O]**, mostly the Video tab) or a browser setting. None of them gives an advantage or changes what the
server sees. They are ordered by how much they help for how little they change the look.

## 1. Interior view: Roof only or Circle (the biggest win indoors)

**Options [O] > Gameplay > Interior view.** Dollhouse and Sight lines black out everything outside the room you
stand in. Working out that shape is expensive in big buildings. Roof only and Circle skip it.

| Mode | Cost | Looks like |
|---|---|---|
| **Roof only** | lowest | The roof lifts off; nothing is blacked out. |
| **Circle** | low | The roof opens in a circle around you; nothing is blacked out. |
| Dollhouse (default) | high in big buildings | Everything outside your room is black. |
| Sight lines | high | Like Dollhouse, plus what you can see through doors. |

Under a large market roof on a test PC: about **13 fps in Dollhouse** and **105-115 fps in Roof only**.
Outdoors the choice makes no difference.

## 2. Glyph density: Standard

**Video > Quality > Preset options > Glyph density.** Fine and Finest draw the world with more,
smaller characters. The game's own help says this "costs a lot of frame rate unless you play zoomed
in". It is a large part of why **High** (Fine) and **Ultra** (Finest) are slower than Medium. Keep it on **Standard**,
whatever preset you pick.

## 3. Medium preset, then a few options down

Start from **Preset: Medium** (Standard glyphs, 4 fire lights, effects at 30 fps), then open
**Preset options** and change these. Each is small to the eye:

| Option | Set to | What you lose |
|---|---|---|
| Effect frame rate | **20 fps** | Lighting and screen effects update a little less smoothly; the world itself still draws every frame. |
| Fire lights | **2** or **4** | Only the nearest campfires and torches light the ground. |
| Water reflections | **Off** | No reflections in water. Water itself still shimmers. |
| Water | **Low** or **Medium** | Less shimmer detail on water. |
| Smooth terrain shading | **Off** | Slight facets on hills (already off on Medium). |
| Object shadows | **Off** on slow PCs | Trees, rocks and small buildings stop casting shadows. This one is noticeable; keep it on if you can. |

The preset then shows as **Custom**. On a slow laptop, **Preset: Low** sets all of these at once.

## 4. Other Video options

- **Moving sun (experimental): off.** The game says it "costs some performance". Off is the default.
- **Rain and snow: Low** if storms drop your frame rate. Off removes falling weather entirely.
- **Reduce animated effects: on** if you like a calmer picture: no ripple, pulsing or flicker
  (it also stops rain and snow).
- **GPU renderer, GPU lighting, GPU terrain: leave on.** They move drawing to the graphics card.
- **Show frame rate** is cheap, so leave it on while you test.

## 5. The browser

- **Use a Chromium browser** (Chrome, Edge, Brave, Opera) and keep it up to date.
- **Hardware acceleration on.** In Chrome: Settings > System > *Use graphics acceleration when
  available*. In Edge: Settings > System and performance. Restart the browser after changing it.
  Without it, the game draws on the CPU and runs slowly.
- **On laptops:** plug in, use a performance power mode, and in Windows (Settings > Display >
  Graphics) set the browser to **High performance** so it uses the dedicated graphics card.
- **Close other heavy tabs**, especially video and other games. The game runs on one main thread,
  and anything else on the page slows it.
- **Turn off extensions on the game's site** that rewrite pages (test with them off once;
  extensions that restyle or translate pages are the usual culprits).
- **Fullscreen (F11)** can run smoother than a windowed browser.
- **Played in Discord?** The Activity runs inside Discord's own browser; the in-game settings above
  still apply, and the browser ones do not.

## Quick version

1. Interior view: **Roof only** (or **Circle**).
2. Preset **Medium**, Glyph density **Standard**.
3. Effect frame rate **20 fps**, Water reflections **Off**, Fire lights **4**.
4. Moving sun off. Browser hardware acceleration on.
