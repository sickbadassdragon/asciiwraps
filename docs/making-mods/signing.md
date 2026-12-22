# Signing, approval and listing

## The three kinds of mod

| Badge | What it means | What it can do |
|---|---|---|
| **Unsigned** | Nobody has checked it. | Panels, state, storage, workers, the public API. Runs only with **Allow unsigned mods** on. |
| **Verified** | Read and signed by the maintainer. | Also its `network` addresses, [share links](share-links.md) and [game code](game-code.md). |
| **Signed on this device** | Signed with your own PC's key, for testing. | As Verified, except share links. Only on your PC. |

A **signature** is a small file, `signature.txt`, made with a secret key. If any signed file
changes, the signature no longer matches.

## Approval

Turning a mod on shows what it can do, and asks. That covers what it reads, its own display, its
saved data, a worker, the addresses it connects to, what it receives by link, and whether it
changes the game's code. Installing never turns a mod on.

The approval belongs to that exact copy. A mod is switched off until approved again if its
manifest or a file changes, if a signature is added or removed, or if a different key signed it.

Mods that come with the app are already approved. So are mods downloaded from the app's list
under **Browse mods**.

## Get your mod signed and listed

Verified mods run without **Allow unsigned mods**, and can be added to the mod list, so players
find them under **Browse mods** and get updates on their own.

To ask, [open an issue on GitHub](https://github.com/sickbadassdragon/asciiwraps/issues/new). Add
your mod's files (the manifest and everything it names) and a few lines on what it does. Say if
it uses share links. Every file is read before signing.

It will not be signed if it:

- breaks a [house rule](README.md#the-house-rules);
- plays for the player (gathers, crafts, trades, fights, walks or chats by itself);
- puts its own `<script>` into the game's page;
- sends anything about the player anywhere they would not expect;
- is obfuscated or minified, so it can't be read.

Every new version is read and signed again.

## Sign on your own PC (developer mode)

Use this to test `network` or game code before you ask for signing.

1. In the launcher, open **Recommended settings…**. Switch on **Developer mode**, read the box and
   press **Turn on**.
2. Open **Themes and mods…**. At the bottom, under **Developer**, press **Copy signing key**. Read
   the warning and press **Copy key**.
3. Paste it into a new text file that only you can read, such as `C:\Users\you\my-key.pem`.
4. Signing needs [Node.js](https://nodejs.org/) and the Asciiwraps source code. In Command Prompt,
   in the source folder:

   ```bat
   set ASCIIWRAPS_MOD_KEY=C:\Users\you\my-key.pem
   npm run sign-mod -- C:\path\to\your-mod-folder
   ```

   It writes `<id>-<version>.asciimod` next to your folder and says the key is a device key.
5. Install that file with **Add files…** and turn it on. It shows **Signed on this device**.

A mod signed this way works only on the PC whose key signed it, and only while Developer mode is
on. It never counts as Verified.

> [!WARNING]
> **Never share this key**, and never send the key file with your mod. Anyone who has it can make
> mods that run on your PC with full access: read and change the game page, act in the game as
> you, send data to any address the mod lists, and change the game's code. Anyone who asks you
> for it is trying to take over your game.

If someone may have seen the key, press **Make a new key**. Mods signed with the old one stop
running. Sign your own again.

## The signature format

You only need this if you write your own signing tool.

The signature is Ed25519 over this UTF-8 text:

```
asciimod-v1
<sha256 of the canonical manifest>
<file name><tab><sha256 of the file's bytes>
...
```

- The first line is `asciimod-v2` for a format 2 manifest.
- Every line ends with a newline, the last one too. Hashes are lower-case hex.
- The **canonical manifest** is `manifest.json` with the keys of every object sorted (by UTF-16
  code unit) and no spaces. Arrays keep their order. Text and numbers are written as
  JavaScript's `JSON.stringify` writes them.
- One line for every file the manifest names (`main`, `worker`, `patches`, `page`, `css`,
  `share.handler`), sorted by name. With a data folder, one line for each file in it too, named
  `<folder>/<file>`.

`signature.txt` holds the 64-byte signature as base64: 88 characters ending in `==`. Spaces
around it are ignored.

The app checks it when the mod is installed and at every start. A file with a signature that
doesn't match is refused; it is not treated as unsigned. An installed mod whose signature stops
matching is switched off.

## Removing mods

A player removes a mod with **Delete** in **Themes and mods…**. Its saved data is deleted too.

The maintainer can remove a mod from the list, for breaking a rule or doing harm. Players then
lose it at their next start and can't install it again, and the reason is shown under **Logs**.

Next: [Themes](themes.md)
