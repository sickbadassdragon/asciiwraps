# asciiwraps

> [!WARNING]
> **This branch is deprecated and no longer updated.** Its successor is the
> [`modloader`](https://github.com/sickbadassdragon/asciiwraps/tree/modloader) branch, which has the
> current version of the loader with themes, sound packs and mods. Please use that one instead.

An unofficial Windows desktop app for [Asciilands](https://asciilands.io/play/). It loads the official
game from asciilands.io and adds themes, a custom CSS layer and performance fixes. Once installed,
the app is called **Asciilands Desktop**.

> [!NOTE]
> Fan-made. Not made by or affiliated with the Asciilands developers. The game and its content
> belong to them.

## Features

- A launcher: Play, Configure themes and mods, Recommended settings, Uninstall
- Its own window with F11 full screen, running on your dedicated GPU
- Themes for the menus and HUD (fonts, colours, images, sounds, music) that switch live
- Sound packs that replace game sounds and music, on top of any theme
- A Configure screen with the theme, the sound pack, script mods and their warnings in one place
- Recommended settings: the game's own video settings chosen for your PC, written only when you
  press Apply, with Undo
- Script mods (`.asciimod`): small add-ons that run apart from the game's code, with a read-only
  feed of your own region and position. Verified ones are signed by the maintainer and may reach
  only the addresses they list, never the game's servers; unsigned ones are off by default and
  never get network access
- Install a `.theme`, `.asciisound` or `.asciimod` file from the Mods menu, the Configure screen
  or by dropping it onto the window; make your own themes and sound packs with the
  [theme creator](https://sickbadassdragon.github.io/asciiwraps/theme/) and
  [sound editor](https://sickbadassdragon.github.io/asciiwraps/sound/)
- `custom.css` in your mods folder for your own tweaks, applied as soon as you save
- Position readout under the minimap
- Frame rate cap in even steps of your refresh rate (never below 20 fps: the game's loop also sends
  your position, 20 times a second)
- Game optimizations (interior view and Dollhouse mask, HUD and timer updates, menu closing,
  world effects, worn ground, region crossings, the forge screen), each a bundled mod in your mods
  folder, with no change to anything sent to the server and switchable one by one in Configure
  (Performance > Game optimizations...), listed as Optimization Mod #1 to #23 (see CHANGES.md for
  which is which). Crossing into a large town froze for about 1.1 s; now about 0.5 s
- Larger JS memory nursery on PCs with 8 GB of RAM or more, for fewer garbage-collection pauses
- Chests, stations and market stalls open instantly while the server responds (the instant-panels mod, Optimization Mod #13)
- **Ctrl+Shift+M** opens the app menu anywhere
- An Uninstall button that removes the program and its data folder, and nothing else

## Build it yourself

Requirements: Windows 10/11 (64-bit) and [Node.js LTS](https://nodejs.org/) (default install options).

1. Get the code: **Code > Download ZIP** and extract it, or
   `git clone https://github.com/sickbadassdragon/asciiwraps.git`.
2. Run `build.bat`. The first run downloads Electron and the build tools (~300 MB, a few minutes).
3. The output is `dist\Asciilands-Desktop-<version>-win-x64-local.zip`, with its checksum in
   `dist\SHA256SUMS.txt`.

`build.bat --public` builds exactly what is published on Releases (only the themes in this repo),
named `Asciilands-Desktop-<version>-win-x64.zip`. A build without `--public` takes every theme in
your `themes\` folder, including ones you may not share, so its name ends in `-local`.
Your own build's checksum will differ from the release's, because zips record file times.

Troubleshooting:

- **`node` or `npm` not recognized:** open a new terminal, or restart after installing Node.js.
- **Odd path errors:** move the folder to a short path outside OneDrive, e.g. `C:\asciiwraps`.
- **Download errors:** delete `node_modules` and run `build.bat` again.

> [!TIP]
> **Prefer the prebuilt app?** From [Releases](../../releases), download either
> `Asciilands-Desktop.exe` (one file, nothing to extract) or the zip (extract it and run
> `Asciilands Desktop.exe`). Your themes, mods, sound packs and script mods live in `%APPDATA%\Asciilands Desktop`.
> Windows may show "Windows protected your PC" because the app isn't code-signed: choose **More info > Run anyway**.

## Using the app

The app folder holds only the program. Everything of yours is in `%APPDATA%\Asciilands Desktop`:

```
Asciilands Desktop\                the app folder (or just Asciilands-Desktop.exe)
  Asciilands Desktop.exe
  resources\themes\                the themes that come with the app (read-only)
  resources\shipped-files.json     every file the zip shipped, for Uninstall

%APPDATA%\Asciilands Desktop\
  themes\           installed themes, one folder each
  sounds\           installed sound packs, one folder each
  mods\             your custom.css and file overrides, and the mods,
                    one folder each (the game optimizations come with the app)
  mods\mods.json    which mods are on, and what you approved
  settings.json     settings
                    (logins and caches are here too)
```

An installed theme with the same id as one that comes with the app takes its place. Versions up to
1.2 kept `themes\`, `mods\` and `sounds\` beside the exe: on the first start of a newer version the
app copies them here once, never replacing a file that is already here. The old folders are left
alone; delete them yourself when you like.

**The launcher** opens first: **Play** opens the game, **Themes and mods** (Configure themes and mods),
**Recommended settings** and **Uninstall** are below, in the style of a classic game launcher. **Exit**, or
closing it without Play, quits.

**Configure themes and mods** (in the launcher, or Alt > Mods > Configure themes and mods... from
the game) picks the theme and the sound pack, switches script mods on and off, removes them, adds
files, and lists every warning (unsigned mods, and the addresses each mod can connect to).

- **Theme:** Alt > Mods > Theme, or Configure. **Original** is the unmodified game.
- **Sound pack:** Alt > Mods > Sound pack, or Configure. Its sounds replace the theme's for the
  sounds it lists; **None** turns it off.
- **Installing:** Alt > Mods > Install theme, sound pack or script mod..., **Add files...** in
  Configure, or drop a `.theme`, `.asciisound`, `.zip` or `.asciimod` file (or a theme or pack
  folder) onto the game window. The app shows what it is and where it goes, and asks first. Only
  pictures, fonts, sounds, stylesheets and text are installed from themes and packs.
- **Your CSS:** Alt > Mods > Edit custom.css. It applies on top of any theme.
- **Overriding a theme's file:** put a file at `mods\themes\<theme>\<same path>`.
- **Turning things off:** Alt > Mods > Enable mods turns off the theme, your CSS and file overrides,
  theme audio, the sound pack and the position readout. Script mods have their own switches in
  Configure, and so do the game optimizations (the bundled mods, Performance > Game
  optimizations...). The frame rate cap has its own switch in the Performance menu.
- **Mods and sounds folders:** Alt > Mods > Open mods folder (or Sound pack > Open sounds folder)
  opens them.

**Script mods** are `.asciimod` files. Each one runs in the game page in its own isolated world,
apart from the game's code, and gets a read-only feed of your region, position and theme. It can
add its own display over the game. The app gives it no way to call the game's code or to reach
the game's servers. It does share the page with the game, so it can read and change what the page
shows; that is why unsigned mods need your approval.

- **Verified:** signed with the maintainer's key. It may connect only to the addresses its signed
  manifest lists (https or wss, never the game's servers, never addresses on your own network),
  and only through the app, without your cookies.
- **Unsigned:** nobody has checked it. It runs only after you turn on **Allow unsigned mods** in
  Configure and then approve it, and it never gets network access.

Installing a mod doesn't turn it on. Turning it on shows what it can do and asks; if the mod
changes in any way (a new version, an edited file), it is off until you approve it again. Mods
start and stop when the game page loads, so the app offers to reload the game. While a mod is on,
links the game page opens are shown to you before they open, and the game window can reach only
the hosts the game itself uses (and Discord to sign in). Format and API:
[docs/script-mod-format.md](docs/script-mod-format.md).

**Recommended settings** (in the launcher) reads your PC's processor cores, memory, graphics card
and screen, and the game's current video settings, and shows a table: each setting now, the
recommended value and why. Nothing is written until you press **Apply**; it then writes the
game's own video settings (preset, glyph density, water reflections, smooth terrain lighting,
resolution) where the game keeps them. **Undo** puts back exactly what was there before, until
the app quits. The game reads these when it loads, so the app offers to reload it.

**Updating:** replace the app folder with the new zip's (delete the old folder first, or extract
over it), or replace the single exe. Nothing of yours is in it, so everything is kept. Extracting
over the old folder can leave files the old version had and the new one doesn't; Uninstall
leaves those too.

**Uninstalling:** launcher > **Uninstall**. It lists what it will delete and asks; Cancel is the
default. It deletes:

- `%APPDATA%\Asciilands Desktop`: installed themes, mods, sound packs, script mods, settings,
  logins and caches
- the program: the single exe, or for the zip, only the files the zip shipped (listed in
  `resources\shipped-files.json`). Other files in that folder are kept, and the folder itself goes
  only if it ends up empty.

The app then quits, and a console window shows "Uninstalling... Please wait." while a `.bat` in
`%TEMP%` deletes the rest; the `.bat` deletes itself last. If any path fails the safety checks
(a protected folder such as your home, Documents or Program Files, a drive root, a link), nothing
is deleted and it says why. Old `themes\`, `mods\` and `sounds\` folders from versions up to 1.2
are not deleted.

## Development

| Command | What it does |
|---|---|
| `play.bat` (or `npm start`) | Run from source: the repo's `themes\` are the bundled themes; your data is in the profile folder (`--user-data-dir=<folder>` for a test profile) |
| `npm run check` | Syntax-check every script, then run the install, recolour, script mod, recommended settings and uninstaller tests |
| `npm run sign-mod -- <mod folder> [out.asciimod]` | Sign a script mod and write its `.asciimod` (needs the private key; see [docs/script-mod-format.md](docs/script-mod-format.md)) |
| `npm run leak-check:repo` | Check every file git would share against the optional local term list (passes without one), and for private keys |
| `build.bat` | Build a release zip (both leak checks included) |

Run from source, `ASCIIWRAPS_TEST_MOD_PUBKEY=<file>` also trusts a test public key for script mods,
and `ASCIIWRAPS_UNINSTALL_DRY_RUN=1` makes Uninstall write its `.bat` without starting it.

| Path | Contents |
|---|---|
| `src\main.js` | window, menus, settings |
| `src\paths.js`, `src\migrate.js` | where the folders are; the one-time copy of the old beside-the-exe folders |
| `src\launcher\` | the launcher and the Configure screen |
| `src\mods.js`, `src\themes.js` | theme loading, file overrides, live reload |
| `src\recolor*.js` | palette recolouring (worker thread, disk cache) |
| `src\theme-audio*.js`, `src\sound-packs.js` | theme sounds and music, sound packs |
| `src\pack-install.js` | installing `.theme` / `.asciisound` files (its own zip reader) |
| `src\scriptmods.js`, `src\scriptmod-format.js`, `src\scriptmod-runtime.js` | script mods: installing, approval, the `.asciimod` format and signature, what a mod runs with |
| `src\mod-broker.js`, `src\mod-policy.js`, `src\mod-signing-key.js` | script mods' network broker and backstop, the address rules, the public key |
| `src\recommend.js` | Recommended settings: the rules and the writer |
| `src\uninstall.js`, `src\uninstall-plan.js` | the uninstaller and its path checks |
| `src\game-patches.js`, `builtin-mods\` | the patch engine; the game optimizations as bundled mods (each `patches.json` is made from its `patches.src.js`) |
| `src\page\` | the frame-rate limit's page script |
| `scripts\` | build, zip, checks, tests, signing |

Playing in the browser instead? [docs/browser-settings.md](docs/browser-settings.md) lists the in-game and browser settings that help most.

Theme format: [docs/theme-format.md](docs/theme-format.md). Sound pack format:
[docs/sound-pack-format.md](docs/sound-pack-format.md). Script mod format:
[docs/script-mod-format.md](docs/script-mod-format.md). Only include assets you're allowed to share,
with their licences in the theme's or pack's `licences\` folder.

## Licence

[Unlicense](LICENSE) (public domain). It covers this repository's code only. Asciilands, its assets and
the game client belong to the Asciilands developers.

---

Every change asciiwraps makes on top of the game, with measurements: [CHANGES.md](CHANGES.md).
