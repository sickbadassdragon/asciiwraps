<p align="center"><img src="docs/banner.png" alt="asciiwraps" width="640"></p>

Play [Asciilands](https://asciilands.io/play/) in its own Windows app instead of a browser tab, and
make it run faster or look and sound the way you like.

> [!IMPORTANT]
> **New here? Start with the [install guide](https://asciiwraps.com/install/).**
> It shows which download to pick and what to do when Windows warns you.

## Two apps: pick one, or use both

| | **Main** | **Modloader** |
| --- | --- | --- |
| **What it is** | The normal game, made faster | The game with themes, sound packs and mods |
| **Best for** | Just playing | Changing how the game looks and sounds, or adding features |
| **Speed fixes** | 24, always on | The same ones, and you can switch each off |
| **State** | Finished and stable | Experimental: still being worked on |
| **Version numbers** | Start with **2** | Start with **1** |
| **Download** | [Latest Main release](https://github.com/sickbadassdragon/asciiwraps/releases/latest) | [Newest 1.x on the releases page](https://github.com/sickbadassdragon/asciiwraps/releases) |
| **Read more** | This page | [Modloader page](https://github.com/sickbadassdragon/asciiwraps/tree/modloader#readme) |

> [!NOTE]
> The two are separate apps with their own version numbers. Modloader 1.x is **not** an old version
> of Main 2.x, and neither one updates into the other.

You can have both installed. They share your Asciilands sign-in, and nothing else.

Both need 64-bit Windows 10 or 11, and both are free.

## Installing Main

Main shows up on your PC as **Asciilands Desktop**. Get one of these from the
[latest release](https://github.com/sickbadassdragon/asciiwraps/releases/latest):

- **Installer** (`Asciilands-Desktop-Setup-….exe`), the easiest. It adds Start menu and desktop
  shortcuts and doesn't need admin rights.
- **Portable** (`…-portable.exe`): one file that runs from anywhere.
- **Zip** (`…-win-x64.zip`): extract it, then run `Asciilands Desktop.exe`.

Windows may say it "protected your PC", because the apps aren't code-signed. Choose **More info**,
then **Run anyway**. Only do that for a copy from this GitHub page.

## Questions

**Is this official?** No. It's fan-made and not affiliated with the Asciilands developers. It opens
the real game from asciilands.io, and the game belongs to them.

**How do I sign in?** Press Google or Discord in the game, then **Open sign-in page**. It opens in
your own browser. Enter the code the app shows, and you stay signed in from then on.

**How do I update?** Main checks each time it starts and asks before it changes anything. Most
updates are under 1 MB and take a few seconds.

**How much faster is it?** On one fast PC, walking through a busy town went from 56 to 77 frames a
second on 10 December 2026. The game has added some of these fixes itself since then, so expect a
smaller difference now. If the game already runs as fast as your screen can show, you may not notice
one. [All measurements](docs/measurements.md)

**Does it change my game or look worse?** No. The fixes never lower the picture's resolution or
detail, and what the game sends to its server stays the same.

**How do I remove it?** With the installer: **Settings > Apps**. Portable or zip: delete it. Your
settings stay in `%APPDATA%\Asciilands Desktop Stable`; delete that folder too if you want them gone.

**Something is broken.** [Tell us on GitHub](https://github.com/sickbadassdragon/asciiwraps/issues/new),
with the version number and what you were doing. The version is at the bottom of the **Help** menu
(press **Ctrl+Shift+M** in the game).

## Making mods, themes and sound packs

Everything you need is in the Modloader's
**[mod creator documentation](https://github.com/sickbadassdragon/asciiwraps/blob/modloader/docs/making-mods/README.md)**:
a first mod step by step, every function a mod can use, themes, sound packs, examples, and how to get
your mod into the in-app list.

## For developers

This branch, `main`, holds the Main app. The Modloader is on the
[`modloader`](https://github.com/sickbadassdragon/asciiwraps/tree/modloader) branch, and the website
is on `gh-pages`.

- [PATCHES.md](PATCHES.md): what each speed fix does
- [docs/building.md](docs/building.md): build or run it yourself
- [docs/updates.md](docs/updates.md): how updates work and how to publish one
- [docs/side-by-side.md](docs/side-by-side.md): how the two apps share a PC and a sign-in
- [docs/whats-left.md](docs/whats-left.md): what could still be made faster, for the game's developer

The code is public domain ([Unlicense](LICENSE)). Asciilands and its content belong to their developers.
