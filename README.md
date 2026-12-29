<p align="center"><img src="docs/banner.png" alt="asciiwraps" width="640"></p>

# Asciiwraps Modloader

Play [Asciilands](https://asciilands.io/play/) in its own Windows app, with themes, sound packs and
mods you can switch on and off.

> [!IMPORTANT]
> **New here? Start with the [install guide](https://asciiwraps.com/install/).**
> It shows what to download and what to do when Windows warns you.

> [!NOTE]
> The Modloader is still experimental. Its version numbers start with **1**. Main, our simpler app
> that only makes the game faster, starts with **2**. They are separate apps, so Modloader 1.x is not
> an old version of Main. [Which one should I get?](https://github.com/sickbadassdragon/asciiwraps#readme)

## What you can do

- **Change the look.** Themes restyle the menus and HUD, and most changes show while you play.
- **Change the sound.** Sound packs replace the game's sounds and music, and work with any theme.
- **Add mods** from the list in the app:
  - **Waypoint Notebook**: save as many waypoints as you like and share one with a link.
  - **Alchemy Notebook** (by iamgooze): mark your best stopping points on the grind bar.
  - **Far terrain**: see distant land, towns and the night sky through the telescope.
  - **Screenshot camera**: take large, sharp pictures without the HUD.
- **Play more smoothly.** The same speed fixes as Main are included, each with its own switch.
- **Get settings that suit your PC.** **Recommended settings** suggests video settings, and nothing
  changes until you press **Apply**.

## Installing

Get the newest **Asciiwraps Modloader** (version 1.x) from the
[releases page](https://github.com/sickbadassdragon/asciiwraps/releases):

- **Installer** (`Asciiwraps-Modloader-Setup-….exe`), the easiest. It adds shortcuts and doesn't
  need admin rights.
- **Portable** (`Asciiwraps-Modloader-…-portable.exe`): one file that runs from anywhere.
- **Zip** (`Asciiwraps-Modloader-…-win-x64.zip`): extract all of it, then run `Asciilands Desktop.exe`.

You need 64-bit Windows 10 or 11. Windows may say it "protected your PC", because the app isn't
code-signed. Choose **More info**, then **Run anyway**. Only do that for a copy from this GitHub page.

## Using it

The launcher opens first. Press **Play** to start the game, or **Themes and mods…** to change things.

| I want to... | Do this |
| --- | --- |
| Get a mod | **Themes and mods…** > **Browse mods** > **Download** |
| Get a theme or sound pack | **Themes and mods…** > **Browse themes/soundpacks** > **Download** |
| Add a file someone sent me | Drop the `.asciimod`, `.theme` or `.asciisound` file on the game window, or press **Add files…** |
| Change things while playing | Press **Ctrl+Shift+M** and open **Mods** |
| Play full screen | Press **F11** |
| Go back to the normal look | **Ctrl+Shift+M** > **Mods** > **Theme** > **Original** |

Mods start when the game loads, so the app offers to reload the game after you switch one.

## Questions

**Is this official?** No. It's fan-made and not affiliated with the Asciilands developers. It opens
the real game from asciilands.io, and the game belongs to them.

**Are mods safe?** Mods marked **Verified** have been checked and signed by us, and can only connect
to the addresses they list. Any other mod stays off until you turn on **Allow unsigned mods** and
approve it. An unsigned mod can't reach the internet, apart from the game's public information, but
it can still change what you see and click things in the game. Only allow ones you trust.

**How do I update?** When a new version is out, the launcher shows an **Update** button. Most
updates only download the part that changed. Mods, themes and sound packs you got from the list
update by themselves; you can turn that off under **Themes and mods…**.

**Will I lose my things when I update?** No. Your settings, logins, themes and mods are kept apart
from the app, in `%APPDATA%\Asciilands Desktop`.

**Can I use it with Main?** Yes. They share your Asciilands sign-in, and nothing else.

**How do I remove it?** Press **Uninstall…** in the launcher. It lists what it will delete, your
settings and mods included, and asks first. To keep those, use **Settings > Apps** (installer), or
delete the exe (portable) or the app's folder (zip).

**Something is broken.** [Tell us on GitHub](https://github.com/sickbadassdragon/asciiwraps/issues/new),
with the version number at the bottom of the launcher. If it might be a mod, switch your mods off and
try again first.

## Make your own

The **[mod creator documentation](docs/making-mods/README.md)** starts from zero:

- [Your first mod](docs/making-mods/first-mod.md), step by step
- [Themes](docs/making-mods/themes.md) and [sound packs](docs/making-mods/sound-packs.md), no code needed
- [Everything a mod can use](docs/making-mods/api.md), with [examples](examples/README.md)
- [Getting your mod signed](docs/making-mods/signing.md) and into the in-app list

## More documentation

[All documentation](docs/README.md), including [building it yourself](docs/app/building.md),
[what the app changes in the game](docs/app/game-changes.md) and
[faster settings for playing in a browser](docs/players/browser-settings.md).

The code is public domain ([Unlicense](LICENSE)). Asciilands and its content belong to their developers.
