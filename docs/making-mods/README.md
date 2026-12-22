# Making mods for Asciiwraps

Asciiwraps is an unofficial app for playing Asciilands that can load mods. These pages show you
how to make your own.

## What you can make

| You want to... | Make a | Code? | Needs signing? |
|---|---|---|---|
| Change colours, fonts, pictures or music | [Theme](themes.md) (`.theme`) | No (some CSS helps) | No |
| Change the game's sounds | [Sound pack](sound-packs.md) (`.asciisound`) | No | No |
| Show your own box or panel over the game, use your position, read the game's public API | [Script mod](first-mod.md) (`.asciimod`) | JavaScript | No |
| Talk to your own server | Script mod with [`network`](api.md#your-own-server-verified-mods) | JavaScript | Yes |
| Let players send each other things by link | Script mod with [`share`](share-links.md) | JavaScript | Yes |
| Change the game's own code or page | Script mod, [format 2](game-code.md) | JavaScript, CSS | Yes |

A **script mod** is a small program that runs while you play. A **signed** mod carries the
maintainer's digital signature, which shows it was read and checked. The app calls it
**Verified**. An **unsigned** mod runs only for players who switch on **Allow unsigned mods**
and approve it.

Themes and sound packs can never contain scripts.

## The house rules

The game's developer allows client-side mods, including ones that change how the game plays.
Two things are never allowed, signed or not:

- **AFK resource automation.** Nothing that gathers, crafts, trades or fights for a player who
  isn't playing.
- **Harming the game's economy.** No duplication, money glitches, or anything else that creates
  items or money the game didn't give out.

A mod that does either is never signed, and is removed from the mod list if it was.

## Read in this order

1. [Your first mod](first-mod.md): from an empty folder to a running mod.
2. [The manifest](manifest.md): the file that describes a mod, and the `.asciimod` file.
3. [What a mod can use](api.md): everything on the `asciiwraps` object.
4. [Share links](share-links.md).
5. [Changing the game's code](game-code.md).
6. [Signing](signing.md): approval, getting signed and listed, developer mode.
7. [Themes](themes.md).
8. [Sound packs](sound-packs.md).
9. [Troubleshooting](troubleshooting.md).

Ready-made code to copy is in the [examples](../../examples/README.md).

## Writing a good description

Players read your description in a list. Use one short sentence that says what the mod does for
them, not how it works.

- Good: "See distant land, towns and the night sky through the telescope."
- Not this: "Hooks the mesh pass to render a heightfield on the GPU."

Put keys, settings and other help in `details` (format 2), or in your own page.

Next: [Your first mod](first-mod.md)
